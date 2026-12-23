// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * #invoke - a port of NetHack 3.6.7 artifact.c doinvoke() / arti_invoke():
 * the quest artifacts' powers.  Special powers (healing, energy boost,
 * untrap, charging, level teleport, creating a portal, enlightenment,
 * creating ammo) tire the artifact for rnz(100) turns; the properties
 * (invisibility, levitation, conflict) are switched on and off.
 */

import type { GameEngine } from '../GameEngine'
import type { ItemInstance } from '../items/Items'
import { ObjectType, xname } from '../items/Items'
import { getArtifact, SPFX } from '../items/Artifacts'
import { RUMORS_TRUE, RUMORS_FALSE } from '../../data/generated/textData'
import { heroTouchArtifact } from './NameActions'
import { rnz, recharge, isChargeable } from './ItemActions'
import { dountrap, levelTeleport, floatDown, Levitation } from './TrapActions'
import { inEndgame } from '../world/Dungeon'
import { levelKey } from '../world/Level'

/** the property an invoked artifact switches on (W_ARTI), as hasIntrinsic() names it */
export const INVOKED_PROPS: Record<string, string> = { invisibility: 'invisible', levitation: 'levitation', conflict: 'conflict' }

const the = (s: string) => (/^the /i.test(s) ? 'the' + s.slice(3) : `the ${s}`)

/** artifact.c arti_speak(): a speaking artifact whispers a rumor (true if blessed, false if cursed) */
export function artiSpeak(g: GameEngine, obj: ItemInstance): void {
  const oart = getArtifact(obj)
  if (!oart || !(oart.spfx & SPFX.SPEAK)) return
  const truth = obj.blessed ? 1 : obj.cursed ? -1 : g.rng.rn2(2) ? 1 : -1
  const list = truth > 0 ? RUMORS_TRUE : RUMORS_FALSE
  g.pline(`${the(xname(obj, g.w.knowledge)).replace(/^t/, 'T')} whispers:`)
  g.pline(`"${list[g.rng.rn2(list.length)] ?? 'NetHack rumors file closed for renovation.'}"`)
}

/** doinvoke() */
export function doinvoke(g: GameEngine): void {
  g.getobj('invoke', () => true, obj => {
    if (!obj) return
    if (obj.oartifact && !heroTouchArtifact(g, obj)) {
      g.endHeroTurn()
      return
    }
    if (artiInvoke(g, obj)) g.endHeroTurn()
  })
}

/** arti_invoke(); false if the hero changed their mind */
function artiInvoke(g: GameEngine, obj: ItemInstance): boolean {
  const oart = getArtifact(obj)
  const name = () => the(xname(obj, g.w.knowledge))
  if (!oart || !oart.inv) {
    if (obj.otyp === ObjectType.CRYSTAL_BALL) g.pline('You may look into the crystal ball by applying it.')
    else g.pline('Nothing happens.')
    return true
  }
  const prop = INVOKED_PROPS[oart.inv]
  if (!prop) {
    // a special power, not "just" a property
    if (obj.age > g.w.turn) {
      g.pline(`You feel that ${name()} ${obj.quan > 1 || /Eyes/.test(oart.name) ? 'are' : 'is'} ignoring you.`)
      obj.age += g.rng.dice(3, 10)
      return true
    }
    obj.age = g.w.turn + rnz(g, 100)
    return specialPower(g, obj, oart.inv, oart.role)
  }
  // switch the property
  const on = !obj.invoked
  if (on && obj.age > g.w.turn) {
    g.pline(`You feel that ${name()} ${/Eyes/.test(oart.name) ? 'are' : 'is'} ignoring you.`)
    obj.age += g.rng.dice(3, 10)
    return true
  }
  if (!on) obj.age = g.w.turn + rnz(g, 100)
  // from another source too?
  obj.invoked = false
  const already = prop === 'levitation' ? Levitation(g) : g.hasIntrinsic(prop)
  obj.invoked = on
  if (already) {
    g.pline('You feel a surge of power, but nothing seems to happen.')
    return true
  }
  switch (prop) {
    case 'conflict':
      g.pline(on ? 'You feel like a rabble-rouser.' : 'You feel the tension decrease around you.')
      break
    case 'levitation':
      if (on) {
        g.pline('You start to float in the air!')
        g.spoteffects()
      } else floatDown(g)
      break
    case 'invisible':
      if (g.heroBlind()) {
        g.pline('You feel a surge of power, but nothing seems to happen.')
        break
      }
      g.pline(on ? 'Your body takes on a strange transparency...' : 'Your body seems to unfade...')
      g.updateVision()
      break
  }
  return true
}

function nothingSpecial(g: GameEngine): boolean {
  g.pline('You feel a surge of power, but nothing seems to happen.')
  return true
}

function specialPower(g: GameEngine, obj: ItemInstance, power: string, role: string | null): boolean {
  const h = g.w.hero
  const p = h.player
  switch (power) {
    case 'healing': {
      const upolyd = h.upolyd !== undefined && h.mh !== undefined && h.mhmax !== undefined
      const healamt = upolyd ? Math.floor((h.mhmax! + 1 - h.mh!) / 2) : Math.floor((p.maxHitPoints + 1 - p.hitPoints) / 2)
      if (!healamt && !h.timeouts.sick && !h.timeouts.blind) return nothingSpecial(g)
      g.pline('You feel better.')
      if (healamt > 0) {
        if (upolyd) h.mh = Math.min(h.mhmax!, h.mh! + healamt)
        else p.hitPoints = Math.min(p.maxHitPoints, p.hitPoints + healamt)
      }
      if (h.timeouts.sick) {
        h.timeouts.sick = 0
        h.timeouts.sickFrom = ''
      }
      if (h.timeouts.blind) {
        h.timeouts.blind = 0
        g.updateVision()
      }
      return true
    }
    case 'energy boost': {
      let epboost = Math.floor((p.maxEnergy + 1 - p.energy) / 2)
      if (epboost > 120) epboost = 120
      else if (epboost < 12) epboost = p.maxEnergy - p.energy
      if (!epboost) return nothingSpecial(g)
      p.energy += epboost
      g.pline('You feel re-energized.')
      return true
    }
    case 'untrap':
      dountrap(g)
      return true
    case 'charge':
      g.getobj('charge', o => isChargeable(g, o), target => {
        if (!target) {
          obj.age = 0
          return
        }
        const bEffect = obj.blessed && (role === null || role === p.role)
        recharge(g, target, bEffect ? 1 : obj.cursed ? -1 : 0)
      })
      return true
    case 'level teleport':
      levelTeleport(g)
      return true
    case 'create portal':
      createPortal(g)
      return true
    case 'enlightening':
      g.enlightenment()
      return true
    case 'create ammo': {
      const arrows = g.newObject(ObjectType.ARROW, true)
      arrows.blessed = obj.blessed
      arrows.cursed = obj.cursed
      arrows.bknown = obj.bknown
      if (obj.blessed) {
        if (arrows.spe < 0) arrows.spe = 0
        arrows.quan += g.rng.rnd(10)
      } else if (obj.cursed) {
        if (arrows.spe > 0) arrows.spe = 0
      } else arrows.quan += g.rng.rnd(5)
      g.holdAnotherObject(arrows, `Suddenly ${g.itemName(arrows)} ${arrows.quan > 1 ? 'fall' : 'falls'} out.`)
      return true
    }
  }
  g.pline('Nothing happens.')
  return true
}

/** CREATE_PORTAL: a use-once portal to the nearest level of a dungeon already visited */
function createPortal(g: GameEngine): void {
  const layout = g.w.dungeon
  const reached = layout.dungeons.filter(d => d && [...g.w.levels.keys()].some(k => Math.floor(k / 64) === d.dnum))
  const go = (dnum: number) => {
    const d = layout.dungeons[dnum]
    const visited = [...g.w.levels.keys()].filter(k => Math.floor(k / 64) === dnum).map(k => k % 64)
    // the entry level, or the deepest level reached
    const entry = dnum === 2 ? 4 : 1
    const dlevel = d.depthStart >= g.w.depth ? entry : Math.max(...visited)
    const newlev = { dnum, dlevel }
    if (g.carryingAmulet() || inEndgame(g.w.uz) || inEndgame(newlev) || dnum === g.w.uz.dnum || !g.w.levels.has(levelKey(newlev))) {
      g.pline('You feel very disoriented for a moment.')
      return
    }
    g.pline(g.heroBlind() ? 'You feel weightless for a moment.' : 'You are surrounded by a shimmering sphere!')
    g.scheduleGoto(newlev, 'random')
  }
  if (reached.length > 1) {
    g.menu('Open a portal to which dungeon?', reached.map((d, i) => ({ letter: String.fromCharCode(97 + i), text: d.name, value: d.dnum })), 'one', chosen => {
      if (!chosen.length) {
        nothingSpecial(g)
        return
      }
      go(chosen[0].value as number)
    })
  } else if (reached.length) go(reached[0].dnum)
}
