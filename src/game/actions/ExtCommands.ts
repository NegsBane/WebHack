// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Extended commands - a port of NetHack 3.6.7 invent.c doorganize() (#adjust),
 * pray.c doturn() (#turn), do.c dowipe() (#wipe), apply.c dorub() (#rub) and
 * teleport.c dotele() (^T).
 */

import type { GameEngine } from '../GameEngine'
import { MonsterDisposition, MonsterAIState } from '../../types/gameMonster'
import { ObjectClass } from '../../types/objects'
import { Encumbrance } from '../../types/inventory'
import { ObjectType as O, objDef, canMerge, type ItemInstance } from '../items/Items'
import { MonsterFlags1, MonsterSound } from '../../data/generated/nethackConstants'
import { monsterManager } from '../../systems/monsterManager'
import { isUndead, isDemon } from '../combat/Combat'
import { monflee } from '../combat/Melee'
import { isVampshifter } from '../monsters/Shapeshift'
import { aggravate } from '../quest/Endgame'
import { breakConduct, conduct } from '../Conduct'
import { haluGname } from '../Hallucination'
import { castSpell, spellLevel } from '../magic/Spells'
import { wieldTool } from './ToolActions'
import { djinniFromBottle } from './ItemActions'
import { TrapType } from '../world/Level'
import { vaultTele } from '../monsters/Vault'
import { inHell } from '../world/Dungeon'

const cls = (o: ItemInstance) => objDef(o.otyp).objectClass
const LETTERS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'

/** invent.c prinv() with a prefix: "Moving: b - a dagger." */
const prinv = (g: GameEngine, prefix: string, o: ItemInstance) => g.pline(`${prefix} ${o.invlet} - ${g.itemName(o)}.`)

/** invent.c compactify(): "abcdefg" -> "a-g" */
function compactify(s: string): string {
  let out = ''
  for (let i = 0; i < s.length;) {
    let j = i
    while (j + 1 < s.length && s.charCodeAt(j + 1) === s.charCodeAt(j) + 1 && LETTERS.includes(s[j + 1])) j++
    out += j - i >= 2 ? `${s[i]}-${s[j]}` : s.slice(i, j + 1)
    i = j + 1
  }
  return out
}

/** invent.c doorganize(): #adjust an inventory letter */
export function doorganize(g: GameEngine): void {
  const inv = g.w.hero.inv
  const items = inv.getItems()
  if (!items.length || (items.length === 1 && cls(items[0]) === ObjectClass.COIN_CLASS && items[0].invlet === '$')) {
    g.pline(`You aren't carrying anything ${!items.length ? 'to adjust' : 'adjustable'}.`)
    return
  }
  g.getobj('adjust', () => true, obj => {
    if (!obj) return
    // the open letters, and those of stacks the object would merge with
    const used = new Set(inv.getItems().filter(o => o !== obj && !canMerge(o, obj)).map(o => o.invlet))
    let lets = (cls(obj) === ObjectClass.COIN_CLASS ? '$' : '') + [...LETTERS].filter(c => !used.has(c)).join('')
    if (lets.length > 5) lets = compactify(lets)
    const qbuf = `Adjust letter to what [${lets}] (? see used letters)?`
    const ask = (tries: number) => g.anyKey(qbuf, key => {
      if (key === '?' || key === '*') {
        g.textWindow('Inventory letters used:', [[...inv.getItems()].map(o => o.invlet).sort().join('')])
        return ask(tries)
      }
      if (key === 'Escape' || key === ' ' || key === 'Enter') return g.pline('Never mind.')
      if (key === '$' && cls(obj) !== ObjectClass.COIN_CLASS) return g.pline("Only gold coins may be moved into the '$' slot.")
      if (!(LETTERS.includes(key) && key.length === 1) && key !== '$') {
        if (tries >= 5) return g.pline('Never mind.')
        g.pline('Select an inventory slot letter.')
        return ask(tries + 1)
      }
      adjustTo(g, obj, key)
    })
    ask(1)
  })
}

function adjustTo(g: GameEngine, obj: ItemInstance, let_: string): void {
  const inv = g.w.hero.inv
  if (let_ === obj.invlet) {
    // collecting: merge compatible stacks (unnamed, or of the same name) into this one
    let adj = 'Collecting'
    for (const o of inv.getItems()) {
      if (o === obj || inv.slotOf(o) || inv.swapWeapon === o) continue
      if (o.oname && o.oname !== obj.oname) continue
      if (!canMerge({ ...o, oname: obj.oname }, obj)) continue
      obj.quan += o.quan
      obj.age = Math.min(obj.age, o.age)
      if (inv.quiver === o) inv.setQuiver(obj)
      inv.removeItem(o)
      adj = 'Merging:'
    }
    prinv(g, adj, obj)
    return
  }
  // moving: whatever is in the destination slot swaps letters with it
  const other = inv.findByLetter(let_)
  if (other) other.invlet = obj.invlet
  obj.invlet = let_
  prinv(g, other ? 'Swapping:' : 'Moving:', obj)
}

/** mondata.c can_chant() for the hero */
function canChant(g: GameEngine): boolean {
  const form = g.heroForm()
  if (g.w.hero.timeouts.strangled) return false
  return !(form && (form.sound === MonsterSound.MS_SILENT || form.sound === MonsterSound.MS_BUZZ ||
    form.sound === MonsterSound.MS_BURBLE || (form.flags1 & MonsterFlags1.M1_NOHEAD)))
}

/** zap.c resist() for a spell-like effect (attack level is the hero's level) */
function resist(g: GameEngine, mon: { level: number; monsterClass: { magicResistance: number } }, tell: boolean, name: string): boolean {
  const dlev = Math.max(1, Math.min(50, mon.level))
  const r = g.rng.rn2(100 + g.w.hero.player.level - dlev) < mon.monsterClass.magicResistance
  if (r && tell) g.pline(`${name} resists!`)
  return r
}

/** pray.c doturn(): #turn undead (Knights and Priests) */
export function doturn(g: GameEngine): void {
  const h = g.w.hero
  const role = h.player.role
  if (role !== 'Priest' && role !== 'Knight') {
    const sp = h.spells.find(s => s.otyp === O.SPE_TURN_UNDEAD)
    if (sp) return castSpell(g, sp)
    g.pline("You don't know how to turn undead!")
    return
  }
  breakConduct(g, 'gnostic')
  const gname = haluGname(g, g.heroAlign())
  if (!canChant(g)) {
    g.pline(`You are ${h.timeouts.strangled ? 'not able to call' : 'incapable of calling'} upon ${gname} to turn aside evilness.`)
    if (conduct(g).gnostic === 1) g.endHeroTurn()
    return
  }
  const form = g.heroForm()
  if ((g.heroAlign() !== -1 && form && (isDemon(form) || isUndead(form))) || (h.ugangr ?? 0) > 6) {
    g.pline(`For some reason, ${gname} seems to ignore you.`)
    aggravate(g)
    g.exercise('wisdom', false)
    return g.endHeroTurn()
  }
  if (inHell(g.w.dungeon, g.w.uz)) {
    g.pline(`Since you are in Gehennom, ${gname} ${gname === 'Moloch' ? "won't" : "can't"} help you.`)
    aggravate(g)
    return g.endHeroTurn()
  }
  g.pline(`Calling upon ${gname}, you chant an arcane formula.`)
  g.exercise('wisdom', true)
  const range = (8 + Math.floor(h.player.level / 5)) ** 2
  let once = 0
  for (const mon of monsterManager.getMonstersOnLevel(g.z)) {
    if (mon.currentHP <= 0 || !mon.position.x) continue
    const { x, y } = mon.position
    if (!g.couldsee(x, y) || (x - g.heroPos.x) ** 2 + (y - g.heroPos.y) ** 2 > range) continue
    if (mon.disposition === MonsterDisposition.PEACEFUL || mon.mtame) continue
    if (!(isUndead(mon.monsterClass) || isVampshifter(mon) || (isDemon(mon.monsterClass) && h.player.level > 15))) continue
    if (mon.aiState === MonsterAIState.SLEEPING) mon.aiState = MonsterAIState.WANDERING
    if (h.timeouts.confusion) {
      if (!once++) g.pline('Unfortunately, your voice falters.')
      mon.fleeing = false
      mon.frozenTimer = 0
      continue
    }
    if (resist(g, mon, true, g.monName(mon, true))) continue
    let xlev = 6
    const sym = mon.monsterClass.symbol
    // liches are tougher than zombies
    const steps = 'L VWMZ'.indexOf(sym)
    if (steps >= 0) {
      xlev += 2 * (5 - steps)
      if (h.player.level >= xlev && !resist(g, mon, false, '')) {
        if (g.heroAlign() === -1) mon.disposition = MonsterDisposition.PEACEFUL
        else {
          g.pline(`You ${isUndead(mon.monsterClass) ? 'destroy' : 'kill'} ${g.monName(mon)}!`)
          g.killMonster(mon, true)
        }
        continue
      }
    }
    monflee(g, mon, 0, true)
  }
  g.makeHelpless(5 - Math.floor((h.player.level - 1) / 6) - 1, 'trying to turn the monsters', 'You can move again.')
  g.endHeroTurn()
}

/** do.c dowipe(): #wipe your face */
export function dowipe(g: GameEngine): void {
  const h = g.w.hero
  if (!h.ucreamed) {
    g.pline('Your face is already clean.')
    return g.endHeroTurn()
  }
  g.setOccupation({
    name: 'wiping off your face',
    step: () => {
      const t = h.timeouts
      h.ucreamed = (h.ucreamed ?? 0) < 4 ? 0 : (h.ucreamed ?? 0) - 4
      t.blind = t.blind < 4 ? 0 : t.blind - 4
      if (!t.blind) {
        g.pline("You've got the glop off.")
        h.ucreamed = 0
        g.updateVision()
        if (!g.heroBlind()) g.pline('You can see again.')
        return false
      }
      if (!h.ucreamed) {
        g.pline('Your face feels clean now.')
        return false
      }
      return true
    }
  })
}

/** apply.c dorub(): #rub a lamp (or a gray stone) */
export function dorub(g: GameEngine): void {
  g.getobj('rub', o => cls(o) === ObjectClass.TOOL_CLASS || cls(o) === ObjectClass.GEM_CLASS, obj => {
    if (!obj) return
    if (cls(obj) === ObjectClass.GEM_CLASS) {
      if ([O.LUCKSTONE, O.LOADSTONE, O.TOUCHSTONE, O.FLINT].includes(obj.otyp)) {
        g.pline('You make scratch marks on the stone.')
        return g.endHeroTurn()
      }
      return g.pline("Sorry, I don't know how to use that.")
    }
    if (!wieldTool(g, obj, 'rub')) return
    g.timed(() => {
      if (obj.otyp === O.MAGIC_LAMP) {
        if (obj.spe > 0 && !g.rng.rn2(3)) {
          // the lamp becomes an oil lamp before the djinni comes out
          obj.otyp = O.OIL_LAMP
          obj.spe = 0
          obj.age = g.rng.rn1(500, 1000)
          djinniFromBottle(g, obj)
          g.w.knowledge.discover(O.MAGIC_LAMP)
        } else if (g.rng.rn2(2)) g.pline(`You ${!g.heroBlind() ? 'see a puff of' : 'smell'} smoke.`)
        else g.pline('Nothing happens.')
      } else if (obj.otyp === O.BRASS_LANTERN) {
        g.pline('Rubbing the electric lamp is not particularly rewarding.')
        g.pline('Anyway, nothing exciting happens.')
      } else g.pline('Nothing happens.')
      return true
    })
  })
}

/** teleport.c next_to_u(): leashed pets come along, unless a cursed leash snags */
function nextToU(g: GameEngine): boolean {
  const h = g.w.hero
  for (const mon of monsterManager.getMonstersOnLevel(g.z)) {
    if (!mon.mleashed) continue
    if (Math.max(Math.abs(mon.position.x - g.heroPos.x), Math.abs(mon.position.y - g.heroPos.y)) <= 1) continue
    const leash = h.inv.getItems().find(o => o.otyp === O.LEASH && o.leashmon === mon.id)
    if (leash?.cursed) return false
  }
  return true
}

/** teleport.c dotele(): ^T teleport at will */
export function dotele(g: GameEngine): void {
  const h = g.w.hero
  const p = h.player
  const here = g.level.trapAt(g.heroPos.x, g.heroPos.y)
  const trap = here && here.tseen && here.ttyp === TrapType.TELEP_TRAP ? here : undefined
  const go = (once: boolean, viaTrap: boolean) => {
    if (!nextToU(g)) {
      g.pline('You shudder for a moment.')
      return
    }
    if (once) {
      if (!vaultTele(g)) g.teleportHero()
    } else g.teleportHero()
    if (!viaTrap) {
      h.hunger -= 100
      g.newuhs(true)
    }
    g.endHeroTurn()
  }
  if (trap) {
    if (trap.once) {
      g.pline('This is a vault teleport, usable once only.')
      return g.yn('Jump in?', c => {
        if (c === 'n') return atWill()
        g.level.traps.delete(`${trap.x},${trap.y}`)
        g.pline('You jump onto the teleportation trap.')
        go(true, true)
      })
    }
    g.pline('You jump onto the teleportation trap.')
    return go(false, true)
  }
  atWill()
  function atWill() {
    const form = g.heroForm()
    const canTele = form ? !!(form.flags1 & MonsterFlags1.M1_TPORT) : false
    const sp = h.spells.find(s => s.otyp === O.SPE_TELEPORT_AWAY)
    let castit = false
    if (!g.hasIntrinsic('teleportitis') || (p.level < (p.role === 'Wizard' ? 8 : 12) && !canTele)) {
      castit = !!sp && !h.timeouts.confusion
      if (!castit) {
        g.pline(`You ${!g.hasIntrinsic('teleportitis') ? (sp ? "can't cast that spell" : "don't know that spell") : 'are not able to teleport at will'}.`)
        return
      }
    }
    const energy = 5 * spellLevel(O.SPE_TELEPORT_AWAY)
    const cantdoit = h.hunger <= 10 ? 'are too weak from hunger' : p.attributes.strength < 4 ? 'lack the strength' : energy > p.energy ? 'lack the energy' : ''
    if (cantdoit) {
      g.pline(`You ${cantdoit} ${castit ? 'for a teleport spell' : 'to teleport'}.`)
      return
    }
    if (h.inv.capacity(g.carryStats()) >= Encumbrance.EXT_ENCUMBER) {
      g.pline('Your concentration falters from carrying so much.')
      return g.endHeroTurn()
    }
    if (castit) {
      g.exercise('wisdom', true)
      return castSpell(g, sp!, true)
    }
    p.energy -= energy
    go(false, false)
  }
}
