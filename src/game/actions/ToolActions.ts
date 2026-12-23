// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Applying tools, containers and engraving - ports of NetHack 3.6.7:
 *   apply.c   doapply(): lamps and candles, whistles, mirrors, horns,
 *             stethoscope, unicorn horn, blindfold/towel, bells, drums,
 *             flutes and harps, figurines, bags of tricks, camera,
 *             traps set by the hero (land mines and bear traps)
 *   dig.c     use_pick_axe() / dig() / dighole() (pick-axes and mattocks)
 *   lock.c    pick_lock() (keys, lock picks, credit cards), doforce()
 *   pickup.c  doloot() / use_container() (#loot, applying containers)
 *   trap.c    chest_trap() (booby-trapped boxes)
 *   engrave.c doengrave() (E), wipe_engr_at(), engraving with wands
 *   light.c   candle_light_range() (light radius of a lit lamp or candle)
 */

import type { GameEngine } from '../GameEngine'
import { hcolor, rndmonnam } from '../Hallucination'
import { breakConduct } from '../Conduct'
import type { GameMonster } from '../../types/gameMonster'
import { MonsterAIState, MonsterDisposition } from '../../types/gameMonster'
import { Terrain, DoorState, TrapType, IS_POOL, isWall, type Engraving } from '../world/Level'
import { ObjectClass } from '../../types/objects'
import { EquipmentSlot, Encumbrance } from '../../types/inventory'
import { ObjectType, objDef, xname, weight, isContainer, isBox, type ItemInstance } from '../items/Items'
import { MONSTER_LIST } from '../../data/monsters'
import { MonsterFlags1, MonsterSound as MS } from '../../data/generated/nethackConstants'
import { monsterManager } from '../../systems/monsterManager'
import { makemon } from '../monsters/MonsterGen'
import { abon, dbon, weaponSkill, bigmonst } from '../combat/Combat'
import { verysmall, strongmonst } from '../monsters/MonsterItems'
import { SkillLevel, NetHackSkill } from '../../data/generated/nethackConstants'
import * as Melee from '../combat/Melee'
import { wieldedWeapon } from '../monsters/MonsterItems'
import { maketrap } from '../world/Traps'
import { canDigDown } from '../world/MakeLevel'
import * as Traps from './TrapActions'
import * as Shops from '../shops/Shops'
import { acurrstr, lootSections } from '../../systems/inventoryManager'
import { altarWrath, doaltarobj } from './Pray'
import { findDrawbridge, openDrawbridge, closeDrawbridge } from '../world/Drawbridge'
import { useLeash, useSaddle, kickSteed } from '../monsters/Steed'
import { rnl, zapNodir, pickupObjectAt } from './ItemActions'
import { useBell, useCandelabrum, useCandle } from '../quest/Endgame'
import { useTinningKit } from './Food'
import { doBreakWand, zapyourself } from '../magic/Zap'
import { artiSpeak } from './Invoke'
import { bhitm, litroom } from './ItemActions'
import { polyself } from '../hero/Polyself'
import { isVampshifter } from '../monsters/Shapeshift'

/** apply.c do_break_wand() with the hooks into the zap code */
function breakWand(g: GameEngine, obj: ItemInstance): void {
  const learn = (otyp: number) => g.w.knowledge.discover(otyp)
  doBreakWand(g, obj, {
    bhitm: mon => { if (mon) bhitm(g, mon, obj) },
    zapyourself: w => zapyourself(g, w, false, () => polyself(g, 0), () => learn(w.otyp)),
    digHole: (x, y, hole) => {
      const L = g.level
      if (L.trapAt(x, y)) return
      const t = maketrap(L, x, y, hole ? TrapType.HOLE : TrapType.PIT, g.rng)
      if (!t) return
      t.tseen = true
      if (x === g.heroPos.x && y === g.heroPos.y) {
        if (hole) g.fallThrough(false)
        else {
          g.pline('You dig a pit in the floor.')
          g.w.hero.utrap = g.rng.rn1(4, 2)
          g.w.hero.utraptype = 'pit'
        }
      } else {
        const mon = monsterManager.getMonsterAt(x, y, L.key)
        if (mon) Traps.mintrap(g, mon)
      }
    },
    litroom: () => litroom(g, true),
    makeknown: learn
  }, took => { if (took) g.endHeroTurn() })
}

const O = ObjectType
const cls = (o: ItemInstance) => objDef(o.otyp).objectClass

/* ------------------------------------------------------------------ */
/* light sources                                                       */
/* ------------------------------------------------------------------ */

export const isCandle = (otyp: number) => otyp === O.TALLOW_CANDLE || otyp === O.WAX_CANDLE

/** light.c candle_light_range() / begin_burn(): how far a lit object shines (0 if not lit) */
export function objLightRadius(o: ItemInstance): number {
  if (!o.lamplit) return 0
  if (o.otyp === O.CANDELABRUM_OF_INVOCATION) return o.spe < 4 ? 2 : o.spe < 7 ? 3 : 4
  if (isCandle(o.otyp)) {
    let n = o.quan
    let radius = 1
    do {
      radius++
      n = Math.floor(n / 7)
    } while (n > 0)
    return radius
  }
  if (o.otyp === O.POT_OIL) return 1
  return 3
}

/** the radius of the hero's own light */
export function heroLightRadius(g: GameEngine): number {
  return Math.max(0, ...g.w.hero.inv.getItems().map(objLightRadius))
}

/** mondata.h emits_light(): lights, spheres, fire vortices and fire elementals glow */
const emitsLight = (m: GameMonster) => {
  const d = m.monsterClass
  return d.symbol === 'y' || ['flaming sphere', 'shocking sphere', 'fire vortex', 'fire elemental'].includes(d.name) ? 1 : 0
}

/** light.c: the level's other light sources (lit things on the floor or carried by monsters, glowing monsters) */
export function otherLightSources(g: GameEngine): Array<{ x: number; y: number; r: number }> {
  const L = g.level
  const lights: Array<{ x: number; y: number; r: number }> = []
  for (const [k, list] of L.objects) {
    const r = Math.max(0, ...list.map(objLightRadius))
    if (!r) continue
    const [x, y] = k.split(',').map(Number)
    lights.push({ x, y, r })
  }
  for (const mon of monsterManager.getMonstersOnLevel(L.key)) {
    if (mon.currentHP <= 0 || !mon.position.x) continue
    const r = Math.max(emitsLight(mon), ...(mon.minvent ?? []).map(objLightRadius))
    if (r) lights.push({ x: mon.position.x, y: mon.position.y, r })
  }
  return lights
}

/** timeout.c burn_object() for lamps and candles on the floor or carried by monsters */
export function burnOtherLights(g: GameEngine): void {
  const L = g.level
  let changed = false
  const step = (o: ItemInstance, x: number, y: number, whose: string | null, gone: () => void) => {
    if (!o.lamplit || o.otyp === O.MAGIC_LAMP) return
    o.lightTurns = (o.lightTurns ?? 400) - 1
    const left = o.lightTurns
    const seen = !g.heroBlind() && g.cansee(x, y)
    const menorah = o.otyp === O.CANDELABRUM_OF_INVOCATION
    const many = menorah ? o.spe > 1 : o.quan > 1
    const name = xname(o, g.w.knowledge)
    const an = (s: string) => `${/^[aeiou]/i.test(s) ? 'an' : 'a'} ${s}`
    if (isCandle(o.otyp) || menorah) {
      if ((left === 75 || left === 15) && seen) {
        if (left === 75) g.pline(whose ? `${whose}${menorah ? "candelabrum's " : ''}candle${many ? 's are' : ' is'} getting short.` : `You see ${menorah ? "a candelabrum's " : many ? 'some ' : 'a '}candle${many ? 's' : ''} getting short.`)
        else g.pline(whose ? `${whose}${menorah ? "candelabrum's " : ''}candle${many ? "s'" : "'s"} flame${many ? 's' : ''} flicker${many ? '' : 's'} low!` : `You see ${menorah ? "a candelabrum's " : many ? 'some ' : 'a '}candle${many ? "s'" : "'s"} flame${many ? 's' : ''} flicker low!`)
      }
    } else if (o.otyp === O.OIL_LAMP && left === 25 && seen) {
      g.pline(whose ? `${whose}${name} seems about to go out.` : `You see ${an(name)} about to go out.`)
    }
    if (left > 0) return
    o.lamplit = false
    changed = true
    if (menorah) {
      if (seen) g.pline(whose ? `${whose}candelabrum's flame${many ? 's die' : ' dies'}.` : `You see a candelabrum's flame${many ? 's' : ''} die.`)
      o.spe = 0
      o.lightTurns = undefined
    } else if (isCandle(o.otyp)) {
      if (seen) {
        g.pline(whose ? `${whose}${name} ${many ? 'are' : 'is'} consumed!` : `You see ${many ? `some ${name}` : an(name)} consumed!`)
        g.pline(g.hallucinating() ? (many ? 'They shriek!' : 'It shrieks!') : many ? 'Their flames die.' : 'Its flame dies.')
      }
      gone()
    } else if (o.otyp === O.POT_OIL) {
      if (seen) g.pline(whose ? `${whose}potion of oil has burnt away.` : 'You see a burning potion of oil go out.')
      gone()
    } else {
      if (seen) {
        if (o.otyp === O.BRASS_LANTERN) g.pline(whose ? `${whose}lantern has run out of power.` : 'You see a lantern run out of power.')
        else g.pline(whose ? `${whose}${name} has gone out.` : `You see ${an(name)} go out.`)
      }
      o.spe = 0
    }
  }
  for (const [k, list] of [...L.objects]) {
    const [x, y] = k.split(',').map(Number)
    for (const o of [...list]) step(o, x, y, null, () => L.removeObject(o, x, y))
  }
  for (const mon of monsterManager.getMonstersOnLevel(L.key)) {
    const nm = g.monName(mon, true)
    const whose = `${nm}${nm.endsWith('s') ? "'" : "'s"} `
    for (const o of [...(mon.minvent ?? [])]) step(o, mon.position.x, mon.position.y, whose, () => { mon.minvent = (mon.minvent ?? []).filter(i => i !== o) })
  }
  if (changed) g.updateVision()
}

/** burn lamps and candles down by one turn (timeout.c burn_object) */
export function burnLights(g: GameEngine): void {
  const inv = g.w.hero.inv
  for (const o of inv.getItems()) {
    if (!o.lamplit || o.otyp === O.MAGIC_LAMP) continue
    o.lightTurns = (o.lightTurns ?? 400) - 1
    const left = o.lightTurns
    const name = xname(o, g.w.knowledge)
    if (left === 75 || left === 15) g.pline(isCandle(o.otyp) ? `Your ${name} ${o.quan > 1 ? 'are' : 'is'} getting short.` : `Your ${name} is getting dim.`)
    if (left <= 0) {
      o.lamplit = false
      if (o.otyp === O.CANDELABRUM_OF_INVOCATION) {
        g.pline(`Your ${name}'s ${o.spe > 1 ? 'candles consume themselves' : 'candle consumes itself'} completely!`)
        o.spe = 0
        o.lightTurns = undefined
      } else if (isCandle(o.otyp)) {
        g.pline(`Your ${name} ${o.quan > 1 ? 'consume themselves' : 'consumes itself'} completely!`)
        inv.removeItem(o)
      } else {
        g.pline(`Your ${name} has run out of power.`)
        o.spe = 0
      }
      g.updateVision()
    }
  }
}

function applyLamp(g: GameEngine, obj: ItemInstance): boolean {
  const name = xname(obj, g.w.knowledge)
  if (obj.lamplit) {
    obj.lamplit = false
    g.pline(`Your ${name} ${isCandle(obj.otyp) && obj.quan > 1 ? 'are' : 'is'} now off.`)
    g.updateVision()
    return true
  }
  if (IS_POOL(g.level.at(g.heroPos.x, g.heroPos.y).typ)) {
    g.pline('This is not a good place to light anything.')
    return false
  }
  if ((obj.otyp === O.OIL_LAMP || obj.otyp === O.BRASS_LANTERN) && (obj.lightTurns ?? 1) <= 0) {
    g.pline(obj.otyp === O.BRASS_LANTERN ? 'Your lamp has run out of power.' : 'This lamp has no oil.')
    return false
  }
  if (obj.cursed && !g.rng.rn2(2)) {
    g.pline(`Your ${name} flickers for a moment, then dies.`)
    return true
  }
  // apply.c use_lamp(): lighting an unpaid lamp costs
  if (obj.otyp === O.OIL_LAMP || obj.otyp === O.MAGIC_LAMP || obj.otyp === O.BRASS_LANTERN) Shops.checkUnpaidUsage(g, obj)
  obj.lamplit = true
  obj.lightTurns = obj.lightTurns ?? (isCandle(obj.otyp) ? 400 : 1500)
  g.pline(`Your ${name} ${isCandle(obj.otyp) && obj.quan > 1 ? 'are' : 'is'} now on.`)
  g.updateVision()
  return true
}

/* ------------------------------------------------------------------ */
/* containers (pickup.c)                                               */
/* ------------------------------------------------------------------ */

/** trap.c chest_trap() */
function chestTrap(g: GameEngine, box: ItemInstance): boolean {
  box.otrapped = false
  if (g.luckTotal() > -13 && g.rng.rn2(13 + g.luckTotal()) > 7) {
    g.pline(`You trigger a trap on the ${xname(box, g.w.knowledge)}!  But luckily it doesn't go off.`)
    return false
  }
  g.pline(`You trigger a trap on the ${xname(box, g.w.knowledge)}!`)
  switch (g.rng.rn2(20) ? (g.luckTotal() >= 13 ? 0 : g.rng.rn2(13 - g.luckTotal())) : g.rng.rn2(26)) {
    case 25: case 24: case 23: case 22: case 21:
      g.pline(`The ${xname(box, g.w.knowledge)} explodes!`)
      g.losehp(g.rng.dice(6, 6), 'exploding chest', 'killed by a')
      g.level.removeObject(box, g.heroPos.x, g.heroPos.y)
      return true
    case 20: case 19: case 18: case 17:
      g.pline('A cloud of noxious gas billows out of the box.')
      g.poisoned('gas cloud', 'strength', 'cloud of poison gas', 15)
      break
    case 16: case 15: case 14: case 13:
      g.pline('You feel a needle prick your finger.')
      g.poisoned('needle', 'constitution', 'poisoned needle', 10)
      break
    case 12: case 11: case 10: case 9:
      g.pline('A tower of flame erupts from the box!')
      if (!g.hasIntrinsic('fire_resistance')) g.losehp(g.rng.dice(4, 4), 'tower of flame', 'killed by a')
      break
    case 8: case 7: case 6:
      g.pline('You are jolted by a surge of electricity!')
      if (!g.hasIntrinsic('shock_resistance')) g.losehp(g.rng.dice(4, 4), 'electric shock', 'killed by a')
      break
    case 5: case 4: case 3:
      if (!g.hasIntrinsic('free_action')) {
        g.pline('Suddenly you are frozen in place!')
        g.makeHelpless(g.rng.rn1(5, 8), 'frozen by a trap', 'You can move again.')
      } else g.pline('You momentarily stiffen.')
      break
    case 2: case 1: case 0:
      g.pline('A cloud of colored smoke bursts out of the box!')
      g.w.hero.timeouts.stun += g.rng.rnd(10)
      break
  }
  return false
}

function containerName(g: GameEngine, box: ItemInstance): string {
  return xname(box, g.w.knowledge)
}

/** pickup.c use_container(): look in, take out, put in */
/** obj.h SchroedingersBox() */
export const isSchroedingersBox = (o: ItemInstance) => o.otyp === O.LARGE_BOX && o.spe === 1

/** pickup.c observe_quantum_cat(): the cat in the box is alive or dead, now that someone looks */
export function observeQuantumCat(g: GameEngine, box: ItemInstance, makecat: boolean, givemsg: boolean): void {
  const sc = "Schroedinger's Cat"
  const deadcat = (box.contents ?? []).find(o => o.otyp === O.CORPSE)
  const housecat = MONSTER_LIST.findIndex(m => m.name === 'housecat')
  if (!g.rng.rn2(2)) {
    const spot = makecat ? g.nearbyFree(g.heroPos) : null
    const livecat = spot ? makemon(g.rng, housecat, spot.x, spot.y, g.level, g.heroForMonsters(), g.w.turn, { noInventory: true, peaceful: true }) : null
    if (livecat) {
      if (givemsg) {
        if (!g.canSpotMonster(livecat)) g.pline('You think something brushed your foot.')
        else g.pline(`${g.monName(livecat, true)} inside the box is still alive!`)
      }
      livecat.name = sc
      if (deadcat) box.contents = (box.contents ?? []).filter(o => o !== deadcat)
      box.spe = 0
      g.updateVision()
    }
  } else {
    // now an ordinary box, with a cat corpse inside
    box.spe = 0
    if (deadcat) {
      deadcat.age = g.w.turn
      deadcat.corpsenm = housecat
      deadcat.oname = sc
    }
    if (givemsg) g.pline(`The ${g.hallucinating() ? rndmonnam(g) : 'housecat'} inside the box is dead!`)
  }
}

export function openContainer(g: GameEngine, box: ItemInstance, onFloor: boolean): boolean {
  const name = containerName(g, box)
  if (box.olocked) {
    g.pline(`Hmmm, it turns out to be locked.`)
    return false
  }
  if (box.otrapped && chestTrap(g, box)) return true
  box.contents = box.contents ?? []
  // pickup.c: opening Schroedinger's Box decides the cat's fate
  if (isSchroedingersBox(box)) observeQuantumCat(g, box, true, true)
  const h = g.w.hero
  // a cursed bag of holding can make things vanish
  if (box.otyp === O.BAG_OF_HOLDING && box.cursed) {
    for (const o of [...box.contents]) {
      if (!g.rng.rn2(13)) {
        box.contents = box.contents.filter(c => c !== o)
        g.pline(`You see ${g.itemName(o)} disappear!`)
      }
    }
  }
  const entries: Array<{ letter?: string; text: string; heading?: boolean; value?: unknown }> = []
  entries.push({ letter: 'o', text: `Take something out of the ${name}`, value: 'out' })
  entries.push({ letter: 'i', text: `Put something into the ${name}`, value: 'in' })
  entries.push({ letter: 'b', text: 'Both of the above', value: 'both' })
  if (!box.contents.length) g.pline(`Your ${name} is empty.`)
  else g.pline(`The ${name} contains ${box.contents.length} item${box.contents.length === 1 ? '' : 's'}.`)
  g.menu(`Do what with the ${name}?`, entries, 'one', chosen => {
    if (!chosen.length) return
    const what = chosen[0].value as string
    const takeOut = () => {
      if (!box.contents!.length) {
        g.pline(`The ${name} is empty.`)
        return
      }
      const letters = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'
      let li = 0
      const entries = lootSections(box.contents!, g.w.knowledge, g.options.sortloot !== 'none').flatMap(sec => [
        { text: sec.heading, heading: true },
        ...sec.items.map(o => ({ letter: letters[li++], text: g.itemName(o), value: o }))
      ])
      g.menu(`Take out what?`, entries, 'any', picked => {
        if (!picked.length) {
          if (what === 'both') putIn()
          return
        }
        g.timed(() => {
          for (const p of picked) {
            const o = p.value as ItemInstance
            const after = h.inv.capacity(g.carryStats(), weight(o))
            if (after >= Encumbrance.OVERLOADED) {
              g.pline(`You have a little trouble lifting ${g.itemName(o)}.`)
              continue
            }
            box.contents = box.contents!.filter(c => c !== o)
            const stack = h.inv.addItem(o)
            g.pline(`${stack.invlet} - ${g.itemName(stack)}.`)
          }
          return true
        })
        if (what === 'both') putIn()
      })
    }
    const putIn = () => {
      g.getobj('put in', o => o !== box && !h.inv.isWorn(o), obj => {
        if (!obj) return
        g.timed(() => {
          if (obj === box) {
            g.pline("That would be an interesting topological exercise.")
            return false
          }
          if (h.inv.isWorn(obj)) {
            g.pline('You cannot stash something you are wearing.')
            return false
          }
          if (h.inv.isWielded(obj)) {
            if (obj.cursed) {
              g.pline(`Your ${xname(obj, g.w.knowledge)} is welded to your hand!`)
              return false
            }
            h.inv.wield(null)
          }
          if (obj.otyp === O.BOULDER || obj.otyp === O.ICE_BOX || (isBox(obj.otyp)) || obj.otyp === O.STATUE) {
            g.pline(`You cannot fit ${g.itemName(obj)} into the ${name}.`)
            return false
          }
          // bags of holding and wands of cancellation don't mix
          const magicInMagic = box.otyp === O.BAG_OF_HOLDING && (obj.otyp === O.BAG_OF_HOLDING || obj.otyp === O.BAG_OF_TRICKS ||
            obj.otyp === O.WAN_CANCELLATION || (obj.contents ?? []).some(c => c.otyp === O.WAN_CANCELLATION || c.otyp === O.BAG_OF_HOLDING))
          h.inv.removeItem(obj)
          obj.invlet = undefined
          if (magicInMagic) {
            g.pline(`As you put ${g.itemName(obj)} inside, you are blasted by a magical explosion!`)
            if (onFloor) g.level.removeObject(box, g.heroPos.x, g.heroPos.y)
            else h.inv.removeItem(box)
            g.losehp(g.rng.dice(6, 6), 'magical explosion', 'killed by a')
            return true
          }
          box.contents!.push(obj)
          g.pline(`You put ${g.itemName(obj)} into the ${name}.`)
          return true
        })
      })
    }
    if (what === 'out' || what === 'both') takeOut()
    else putIn()
  })
  return false
}

/** pickup.c doloot(): #loot a container on the floor */
export function doloot(g: GameEngine): void {
  const L = g.level
  const { x, y } = g.heroPos
  if (Traps.Levitation(g)) {
    g.pline("You cannot reach the floor.")
    return
  }
  const boxes = L.objectsAt(x, y).filter(o => isContainer(o.otyp))
  if (!boxes.length) {
    g.pline("You don't find anything here to loot.")
    return
  }
  const ask = (i: number) => {
    if (i >= boxes.length) return
    const box = boxes[i]
    g.yn(`There is ${g.itemName(box)} here, loot it?`, c => {
      if (c === 'q') return
      if (c === 'y') {
        if (box.olocked) g.pline(`Hmmm, it turns out to be locked.`)
        else openContainer(g, box, true)
        return
      }
      ask(i + 1)
    }, 'ynq', 'q')
  }
  ask(0)
}

/* ------------------------------------------------------------------ */
/* locks (lock.c)                                                      */
/* ------------------------------------------------------------------ */

/** lock.c pick_lock(): unlock or lock a door or box with a tool */
function pickLock(g: GameEngine, tool: ItemInstance): boolean {
  const L = g.level
  const { x: ux, y: uy } = g.heroPos
  const dex = g.w.hero.player.attributes.dexterity
  const rogue = g.w.hero.player.role === 'Rogue'
  // a box here first
  const box = L.objectsAt(ux, uy).find(o => isBox(o.otyp))
  const chanceFor = (forDoor: boolean): number => {
    switch (tool.otyp) {
      case O.CREDIT_CARD: return forDoor ? 2 * dex + 20 * (rogue ? 1 : 0) : 2 * dex + 20 * (rogue ? 1 : 0)
      case O.LOCK_PICK: return forDoor ? 3 * dex + 30 * (rogue ? 1 : 0) : 4 * dex + 25 * (rogue ? 1 : 0)
      default: return forDoor ? 70 + dex : 75 + dex // skeleton key
    }
  }
  const work = (label: string, chance: number, done: () => void, pos?: { x: number; y: number }) => {
    let tries = 0
    g.setOccupation({
      name: label,
      pos,
      step: () => {
        if (++tries >= 50) {
          g.pline(`You give up your attempt at ${label}.`)
          return false
        }
        if (g.rng.rn2(100) >= chance) return true
        done()
        return false
      }
    })
  }
  if (box) {
    g.yn(`There is ${g.itemName(box)} here; ${box.olocked ? 'unlock' : 'lock'} it?`, c => {
      if (c !== 'y') return
      if (tool.otyp === O.CREDIT_CARD && !box.olocked) {
        g.pline("You can't lock a box with a credit card.")
        return
      }
      const verb = box.olocked ? 'unlocking the box' : 'locking the box'
      work(verb, chanceFor(false), () => {
        box.olocked = !box.olocked
        g.pline(`You succeed in ${box.olocked ? 'locking' : 'unlocking'} the box.`)
      })
    })
    return false
  }
  g.getdir('In what direction?', (dx, dy) => {
    const x = ux + dx
    const y = uy + dy
    if (!L.isOk(x, y)) return
    const loc = L.at(x, y)
    if (loc.typ !== Terrain.DOOR || loc.door === DoorState.NODOOR || loc.door === DoorState.BROKEN) {
      g.pline(loc.typ === Terrain.DOOR ? (loc.door === DoorState.BROKEN ? 'This door is broken.' : 'This doorway has no door.') : "You see no door there.")
      return
    }
    if (loc.door === DoorState.ISOPEN) {
      g.pline('You cannot lock an open door.')
      return
    }
    if (tool.otyp === O.CREDIT_CARD && loc.door !== DoorState.LOCKED) {
      g.pline("You can't lock a door with a credit card.")
      return
    }
    const locking = loc.door !== DoorState.LOCKED
    g.yn(`${locking ? 'Lock' : 'Unlock'} it?`, c => {
      if (c !== 'y') return
      work(locking ? 'locking the door' : 'unlocking the door', chanceFor(true), () => {
        loc.door = locking ? DoorState.LOCKED : DoorState.CLOSED
        g.pline(`You succeed in ${locking ? 'locking' : 'unlocking'} the door.`)
        // shopkeepers don't like their doors locked
        const shopDoor = L.rooms.some(r => r.rtype >= 14 && r.doors.some(d => d.x === x && d.y === y))
        if (shopDoor && locking) g.pline('"This shop appears to be deserted."')
      }, { x, y })
    })
  })
  return false
}

/** lock.c doforce(): #force a box open with a wielded weapon */
export function doforce(g: GameEngine): void {
  const h = g.w.hero
  const wep = h.inv.weapon
  if (!wep || cls(wep) !== ObjectClass.WEAPON_CLASS) {
    g.pline("You can't force anything without a proper weapon.")
    return
  }
  const box = g.level.objectsAt(g.heroPos.x, g.heroPos.y).find(o => isBox(o.otyp) && o.olocked)
  if (!box) {
    g.pline("You decide not to force the issue.")
    return
  }
  // is_blade(): daggers through sabers pry, everything else bashes
  const sk = objDef(wep.otyp).skill ?? 0
  const blunt = !(sk >= 1 && sk <= 10)
  const chance = (objDef(wep.otyp).largeDamage ?? 6) * 2 + wep.spe * 2
  g.yn(`There is ${g.itemName(box)} here; force its lock?`, c => {
    if (c !== 'y') return
    g.pline(`You force your ${xname(wep, g.w.knowledge)} into a crack and ${blunt ? 'bash' : 'pry'}.`)
    let tries = 0
    g.setOccupation({
      name: 'forcing the lock',
      step: () => {
        if (++tries > 50) {
          g.pline('You give up your attempt to force the lock.')
          return false
        }
        if (g.rng.rn2(100) >= chance) {
          if (!blunt && !wep.cursed && !g.rng.rn2(3) && wep.spe < 3 && !g.rng.rn2(Math.max(1, 1000 - objDef(wep.otyp).cost))) {
            g.pline(`Your ${xname(wep, g.w.knowledge)} broke!`)
            h.inv.useUp(wep, 1)
            return false
          }
          return true
        }
        g.pline('You succeed in forcing the lock.')
        box.olocked = false
        box.obroken = true
        if (blunt && !g.rng.rn2(3)) {
          g.pline('In fact, you\'ve totally destroyed the box.')
          const L = g.level
          L.removeObject(box, g.heroPos.x, g.heroPos.y)
          for (const o of box.contents ?? []) {
            if (cls(o) === ObjectClass.POTION_CLASS && g.rng.rn2(2)) continue
            L.placeObject(o, g.heroPos.x, g.heroPos.y)
          }
        }
        return false
      }
    })
  })
}

/* ------------------------------------------------------------------ */
/* digging (dig.c)                                                     */
/* ------------------------------------------------------------------ */

function digEffort(g: GameEngine, tool: ItemInstance): number {
  const p = g.w.hero.player
  let e = 10 + g.rng.rn2(5) + abon(p.attributes.strength, p.attributes.dexterity, p.level) + tool.spe - (tool.oeroded ?? 0) + dbon(p.attributes.strength)
  if (p.race === 'Dwarf') e *= 2
  return e
}

/** dig.c use_pick_axe2() */
function applyPickAxe(g: GameEngine, tool: ItemInstance): boolean {
  const h = g.w.hero
  if (h.inv.weapon !== tool) {
    const r = h.inv.wield(tool)
    if (!r.success) {
      g.pline(r.message ?? `You can't wield that.`)
      return false
    }
    g.pline(`You are now wielding ${g.itemName(tool)}.`)
  }
  g.getdir(`In what direction do you want to dig? [yuhjklbn><]`, (dx, dy, dz) => pickAxe2(g, tool, dx, dy, dz))
  return false
}

/** apply.c use_pick_axe2(): dig in a direction (also autodig) */
export function pickAxe2(g: GameEngine, tool: ItemInstance, dx: number, dy: number, dz: number): void {
  const L = g.level
  const { x: ux, y: uy } = g.heroPos
  if (dz < 0) {
    g.pline('You cannot reach the ceiling.')
    return
  }
  if (dz > 0) {
    digDown(g, tool)
    return
  }
  if (!dx && !dy) return
  const x = ux + dx
  const y = uy + dy
  if (!L.isOk(x, y)) return
  const loc = L.at(x, y)
  const mon = monsterManager.getMonsterAt(x, y, L.key)
  if (mon) {
    g.timed(() => g.attackWith(mon))
    return
  }
  if (L.flags.sokoban && !L.flags.sokobanSolved && (loc.typ <= Terrain.TRWALL || L.boulderAt(x, y))) {
    g.pline('The walls and boulders here are too hard to dig.')
    return
  }
  const boulder = L.boulderAt(x, y)
  const statue = L.objectsAt(x, y).find(o => o.otyp === O.STATUE)
  const isWall = loc.typ >= Terrain.VWALL && loc.typ <= Terrain.TRWALL
  const diggable = boulder || statue || loc.typ === Terrain.STONE || isWall || loc.typ === Terrain.SDOOR || loc.typ === Terrain.TREE ||
    (loc.typ === Terrain.DOOR && (loc.door === DoorState.CLOSED || loc.door === DoorState.LOCKED))
  if (!diggable) {
    g.pline(loc.typ === Terrain.IRONBARS ? "You can't dig through iron bars." : `You swing your ${xname(tool, g.w.knowledge)} through thin air.`)
    return
  }
  if ((isWall || loc.typ === Terrain.STONE) && loc.nondiggable) {
    g.pline(`This ${isWall ? 'wall' : 'rock'} is too hard to dig into.`)
    return
  }
  let effort = 0
  g.pline(`You start ${tool.otyp === O.DWARVISH_MATTOCK ? 'digging' : 'digging'}.`)
  g.setOccupation({
    name: 'digging',
    pos: { x, y },
    step: () => {
      effort += digEffort(g, tool)
      if (effort <= 100) return true
      if (boulder) {
        L.removeObject(boulder, x, y)
        const rocks = g.newObject(O.ROCK, false)
        rocks.quan = g.rng.rn1(60, 7)
        L.placeObject(rocks, x, y)
        g.pline('You hit the boulder with all your might.  The boulder falls apart.')
        if (L.flags.sokoban) Traps.sokobanGuilt(g)
      } else if (statue) {
        L.removeObject(statue, x, y)
        for (const o of statue.contents ?? []) L.placeObject(o, x, y)
        const rocks = g.newObject(O.ROCK, false)
        rocks.quan = g.rng.rn1(20, 3)
        L.placeObject(rocks, x, y)
        g.pline('The statue shatters.')
      } else if (loc.typ === Terrain.TREE) {
        loc.typ = Terrain.ROOM
        g.pline('You cut down the tree.')
      } else if (isWall) {
        // dig.c: a shop wall is damage the shopkeeper will want paid for
        const shopWall = Shops.shopWallsAt(L, x, y) >= 0
        if (shopWall) Shops.addDamage(g, x, y, 10 * acurrstr(g.w.hero.player.attributes.strength))
        if (L.flags.mazelike) loc.typ = Terrain.ROOM
        else {
          loc.typ = Terrain.DOOR
          loc.door = DoorState.NODOOR
        }
        g.pline('You dig through the wall.')
        if (shopWall) Shops.payForDamage(g, 'damage', false)
      } else if (loc.typ === Terrain.SDOOR) {
        loc.typ = Terrain.DOOR
        loc.door = DoorState.BROKEN
        g.pline('You break through a secret door!')
      } else if (loc.typ === Terrain.DOOR) {
        const shopDoor = Shops.shopRoomAt(L, x, y) >= 0
        if (shopDoor) Shops.addDamage(g, x, y, 400)
        loc.door = DoorState.BROKEN
        g.pline('You break through the door.')
        if (shopDoor) Shops.payForDamage(g, 'break', false)
      } else {
        loc.typ = Terrain.CORR
        g.pline('You succeed in cutting away some rock.')
      }
      g.updateVision()
      return false
    }
  })
}

/** dig.c dig() downwards and dighole() */
function digDown(g: GameEngine, tool: ItemInstance): void {
  const L = g.level
  const { x, y } = g.heroPos
  const loc = L.at(x, y)
  if (Traps.Levitation(g)) {
    g.pline("You can't reach the floor.")
    return
  }
  if (loc.typ === Terrain.UPSTAIR || loc.typ === Terrain.DNSTAIR) {
    g.pline('The stairs are too hard to dig in.')
    return
  }
  if (loc.typ === Terrain.THRONE || loc.typ === Terrain.ALTAR) {
    g.pline(`The ${loc.typ === Terrain.THRONE ? 'throne' : 'altar'} is too hard to break apart.`)
    return
  }
  if (IS_POOL(loc.typ)) {
    g.pline('You cannot stay under water long enough.')
    return
  }
  if (L.boulderAt(x, y)) {
    g.pline('There isn\'t enough room to dig here.')
    return
  }
  let effort = 0
  let madePit = false
  g.pline('You start digging downward.')
  if (Shops.insideShop(L, x, y) >= 0) Shops.shopdig(g, false)
  g.setOccupation({
    name: 'digging',
    step: () => {
      effort += digEffort(g, tool)
      if (loc.typ === Terrain.GRAVE && effort > 50) {
        digUpGrave(g, x, y)
        return false
      }
      if (effort > 250 || (L.trapAt(x, y)?.ttyp === TrapType.HOLE)) {
        if (!canDigDown(g, L)) {
          g.pline('The floor here is too hard to dig in.')
          return false
        }
        L.removeTrap(x, y)
        const t = maketrap(L, x, y, TrapType.HOLE, g.rng)
        if (t) t.madeByHero = true
        g.pline('You dig a hole through the floor.')
        g.w.hero.utrap = 0
        g.w.hero.utraptype = ''
        // the shopkeeper grabs your pack as you fall
        if (Shops.insideShop(L, x, y) >= 0) Shops.shopdig(g, true)
        Traps.fallThrough(g, true, true)
        return false
      }
      if (effort > 50 && !madePit) {
        const t = L.trapAt(x, y)
        if (!t) {
          const pit = maketrap(L, x, y, TrapType.PIT, g.rng)
          if (pit) {
            pit.madeByHero = true
            pit.tseen = true
          }
          g.pline('You dig a pit in the floor.')
          g.w.hero.utrap = g.rng.rn1(4, 2)
          g.w.hero.utraptype = 'pit'
          g.updateVision()
        }
        madePit = true
        if (!canDigDown(g, L)) {
          g.pline('The floor here is too hard to dig any deeper.')
          return false
        }
      }
      return true
    }
  })
}

/** dig.c dig_up_grave() */
function digUpGrave(g: GameEngine, x: number, y: number): void {
  const L = g.level
  const p = g.w.hero.player
  if (p.role === 'Archeologist') {
    g.pline("You feel like a despicable grave-robber!")
    g.adjalign(-3)
  } else if (p.role === 'Samurai') {
    g.pline('You disturb the honorable dead!')
    g.adjalign(-10)
  } else if (g.heroAlign() > 0) {
    g.pline('You have violated the sanctity of this grave!')
    g.adjalign(-1)
  }
  L.at(x, y).typ = Terrain.ROOM
  L.engravings.delete(`${x},${y}`)
  for (const o of L.buried.get(`${x},${y}`) ?? []) L.placeObject(o, x, y)
  L.buried.delete(`${x},${y}`)
  switch (g.rng.rn2(5)) {
    case 0:
    case 1:
      g.pline('You unearth a corpse.')
      L.placeObject(g.newObject(O.CORPSE, true), x, y)
      break
    case 2: {
      g.pline('You disturb a zombie!')
      const z = MONSTER_LIST.map((m, i) => ({ m, i })).filter(e => e.m.symbol === 'Z' && e.m.difficulty <= L.depth + 2)
      if (z.length) makemon(g.rng, z[g.rng.rn2(z.length)].i, x, y, L, g.heroForMonsters(), g.w.turn)
      break
    }
    case 3: {
      g.pline('You disturb a mummy!')
      const m = MONSTER_LIST.map((mm, i) => ({ m: mm, i })).filter(e => e.m.symbol === 'M' && e.m.difficulty <= L.depth + 2)
      if (m.length) makemon(g.rng, m[g.rng.rn2(m.length)].i, x, y, L, g.heroForMonsters(), g.w.turn)
      break
    }
    default:
      g.pline('The grave seems unused.  Strange....')
  }
  g.updateVision()
}

/* ------------------------------------------------------------------ */
/* the other tools (apply.c)                                           */
/* ------------------------------------------------------------------ */

function wakeNearby(g: GameEngine, dist: number): void {
  Traps.wakeNearby(g, g.heroPos.x, g.heroPos.y, dist)
}

function applyWhistle(g: GameEngine, obj: ItemInstance): boolean {
  if (obj.otyp === O.MAGIC_WHISTLE && !obj.cursed) {
    g.pline('You produce a strange whistling sound.')
    for (const mon of monsterManager.getMonstersOnLevel(g.z)) {
      if (!mon.mtame) continue
      const spot = g.nearbyFree(g.heroPos)
      if (spot) monsterManager.moveMonster(mon.id, { x: spot.x, y: spot.y, z: g.z })
    }
    g.w.knowledge.discover(obj.otyp)
    g.updateVision()
    return true
  }
  g.pline(obj.otyp === O.MAGIC_WHISTLE ? 'You produce a high-pitched humming noise.' : 'You produce a high whistling sound.')
  wakeNearby(g, g.w.hero.player.level * 20)
  return true
}

/** apply.c use_grease() */
function applyGrease(g: GameEngine, obj: ItemInstance): void {
  const h = g.w.hero
  const t = h.timeouts
  const name = xname({ ...obj, quan: 1 }, g.w.knowledge)
  const fingers = h.inv.getEquipped(EquipmentSlot.GLOVES) ? 'gloves' : 'fingers'
  const slip = () => {
    g.pline(`The ${name} slips from your ${fingers}.`)
    if (h.inv.isWielded(obj)) h.inv.wield(null)
    h.inv.removeItem(obj)
    obj.invlet = undefined
    g.level.placeObject(obj, g.heroPos.x, g.heroPos.y)
  }
  if (t.glib) {
    g.timed(() => { slip(); return true })
    return
  }
  if (obj.spe <= 0) {
    g.pline(obj.known ? `The ${name} is empty.` : `The ${name} seems to be empty.`)
    return
  }
  if ((obj.cursed || g.hasIntrinsic('fumbling')) && !g.rng.rn2(2)) {
    g.timed(() => {
      Shops.checkUnpaidUsage(g, obj)
      obj.spe--
      slip()
      return true
    })
    return
  }
  g.getobj('grease', () => true, target => {
    g.timed(() => {
      Shops.checkUnpaidUsage(g, obj)
      obj.spe--
      const oldglib = t.glib ?? 0
      if (target) {
        g.pline(`You cover ${target === obj ? 'your ' + name : 'your ' + xname({ ...target, quan: 1 }, g.w.knowledge)} with a thick layer of grease.`)
        target.greased = true
        if (obj.cursed && !((g.heroForm()?.flags1 ?? 0) & MonsterFlags1.M1_NOHANDS)) {
          t.glib = oldglib + g.rng.rn1(6, 10)
          g.pline(`Some of the grease gets all over your ${fingers}.`)
        }
      } else {
        t.glib = oldglib + g.rng.rn1(11, 5)
        g.pline(`You coat your ${fingers} with grease.`)
      }
      return true
    })
  }, true)
}

/** apply.c use_mirror() */
function applyMirror(g: GameEngine, obj: ItemInstance): boolean {
  g.getdir('In what direction do you want to look?', (dx, dy, dz) => {
    g.timed(() => {
      const h = g.w.hero
      const mirror = xname({ ...obj, quan: 1 }, g.w.knowledge)
      const invisMirror = g.hasIntrinsic('invisible')
      const useeit = !g.heroBlind() && (!invisMirror || g.hasIntrinsic('see_invisible'))
      const form = g.heroForm()
      const visage = h.player.attributes.charisma > 14 ? (h.female ? 'beautiful' : 'handsome') : 'ugly'
      if (obj.cursed && !g.rng.rn2(2)) {
        if (!g.heroBlind()) g.pline(`The ${mirror} fogs up and doesn't reflect!`)
        return true
      }
      if (!dx && !dy && !dz) {
        if (!useeit) g.pline(`You can't see your ${visage} face.`)
        else if (form?.name === 'floating eye') {
          if (g.hasIntrinsic('free_action')) g.pline('You stiffen momentarily under your gaze.')
          else {
            g.pline(g.hallucinating() ? `Yow!  The ${mirror} stares back!` : "Yikes!  You've frozen yourself!")
            if (!g.hallucinating() || !g.rng.rn2(4)) g.makeHelpless(g.rng.rnd(30 + 6 - h.player.level), 'gazing into a mirror', 'You can move again.')
          }
        } else if (form?.symbol === 'V') g.pline("You don't have a reflection.")
        else if (form?.name === 'umber hulk') {
          g.pline("Huh?  That doesn't look like you!")
          h.timeouts.confusion += g.rng.dice(3, 4)
        } else if (g.hallucinating()) g.pline(`You look ${hcolor(g)}.`)
        else if (h.timeouts.sick) g.pline('You look peaked.')
        else if (h.uhs >= 3 /* WEAK */) g.pline('You look undernourished.')
        else g.pline(`You look as ${visage} as ever.`)
        return true
      }
      if (h.uswallow) {
        const eng = h.ustuck ? monsterManager.getMonster(h.ustuck) : undefined
        if (useeit && eng) g.pline(`You reflect ${g.monName(eng)}'s stomach.`)
        return true
      }
      if (dz) {
        if (useeit) g.pline(`You reflect the ${dz > 0 ? 'floor' : 'ceiling'}.`)
        return true
      }
      // bhit(INVIS_BEAM): the first monster in that direction
      let mon: GameMonster | undefined
      for (let i = 1; i < 80; i++) {
        const x = g.heroPos.x + dx * i
        const y = g.heroPos.y + dy * i
        if (!g.level.isOk(x, y)) break
        mon = g.monsterAt(x, y)
        if (mon) break
        if (g.level.blocksSight(x, y)) break
      }
      if (!mon || mon.monsterClass.flags1 & MonsterFlags1.M1_NOEYES) return true
      const m = mon.monsterClass
      const vis = g.canSeeMonster(mon)
      const perceives = (m.flags1 & MonsterFlags1.M1_SEE_INVIS) !== 0
      const monable = !mon.mcan && (!mon.minvis || perceives)
      const name = () => g.monName(mon!, true)
      // pronoun_gender(): humanoids and uniques are he or she, the rest it
      const gendered = !(m.flags2 & 0x00040000 /* M2_NEUTER */) && ((m.flags1 & MonsterFlags1.M1_HUMANOID) !== 0 || (m.generationFlags & 0x1000) !== 0)
      const him = !gendered ? 'it' : mon.female ? 'her' : 'him'
      const his = !gendered ? 'its' : mon.female ? 'her' : 'his'
      const litOrClose = g.cansee(mon.position.x, mon.position.y)
      if (mon.aiState === MonsterAIState.SLEEPING) {
        if (vis) g.pline(`${name()} is too tired to look at your ${mirror}.`)
      } else if (mon.mcansee === false) {
        if (vis) g.pline(`${name()} can't see anything right now.`)
      } else if (invisMirror && !perceives) {
        if (vis) g.pline(`${name()} fails to notice your ${mirror}.`)
      } else if (vis && !litOrClose) {
        // seen only by infravision: no image in the mirror
        g.pline(`${name()} is too far away to see ${him}self in the dark.`)
      } else if (m.symbol === 'V' || m.symbol === ' ' || isVampshifter(mon)) {
        if (vis) g.pline(`${name()} doesn't have a reflection.`)
      } else if (monable && m.name === 'Medusa') {
        // mon_reflects(): a shield or amulet of reflection saves her
        const worn = (mon.minvent ?? []).filter(o => (mon!.wornOids ?? []).includes(o.oid))
        const refl = worn.find(o => o.otyp === O.SHIELD_OF_REFLECTION || o.otyp === O.AMULET_OF_REFLECTION)
        if (refl) {
          if (vis) g.pline(`The gaze is reflected away by ${his} ${refl.otyp === O.SHIELD_OF_REFLECTION ? 'shield' : 'medallion'}!`)
          return true
        }
        if (vis) g.pline(`${name()} is turned to stone!`)
        g.killMonster(mon, true)
      } else if (monable && m.name === 'floating eye') {
        let tmp = g.rng.dice(mon.level, m.attacks[0]?.diceSides || 70)
        if (!g.rng.rn2(4)) tmp = 120
        if (vis) g.pline(`${name()} is frozen by its reflection.`)
        else g.pline('You hear something stop moving.')
        mon.frozenTimer = Math.min(127, (mon.frozenTimer ?? 0) + tmp)
      } else if (monable && m.name === 'umber hulk') {
        if (vis) g.pline(`${name()} confuses itself!`)
        mon.confusedTimer = Math.max(mon.confusedTimer ?? 0, 1000)
      } else if (monable && (m.symbol === 'n' || m.name === 'succubus' || m.name === 'incubus')) {
        if (vis) {
          g.pline(`${name()} admires ${him}self in your ${mirror}.`)
          g.pline(`${!gendered ? 'It' : mon.female ? 'She' : 'He'} takes it!`)
        } else g.pline(`It steals your ${mirror}!`)
        if (h.inv.isWielded(obj)) h.inv.wield(null)
        h.inv.removeItem(obj)
        obj.invlet = undefined
        mon.minvent = [...(mon.minvent ?? []), obj]
        if (!g.level.flags.noteleport) g.rlocMonster(mon)
      } else if (!(m.symbol === 'u' && / unicorn$/.test(m.name)) && !(m.flags1 & MonsterFlags1.M1_HUMANOID) && (!mon.minvis || perceives) && g.rng.rn2(5)) {
        if (mon.frozenTimer) {
          if (vis) g.pline(`You discern no obvious reaction from ${g.monName(mon)}.`)
          else g.pline('You feel a bit silly gesturing the mirror in that direction.')
        } else {
          if (vis) g.pline(`${name()} is frightened by its reflection.`)
          mon.fleeing = true
          mon.fleeTimer = g.rng.dice(2, 4)
        }
      } else if (!g.heroBlind()) {
        if (mon.minvis && !g.hasIntrinsic('see_invisible')) {
          // nothing to see
        } else if (mon.minvis && !perceives) g.pline(`${name()} doesn't seem to notice ${his} reflection.`)
        else g.pline(`${name()} ignores ${his} reflection.`)
      }
      return true
    })
  })
  return false
}

function applyStethoscope(g: GameEngine): boolean {
  g.getdir('In what direction?', (dx, dy, dz) => {
    if (!dx && !dy && !dz) {
      const p = g.w.hero.player
      g.pline(`Status of ${p.name} (${p.alignment.toLowerCase()}): Level ${p.level} HP ${p.hitPoints}(${p.maxHitPoints}) AC ${g.heroAC()}.`)
      return
    }
    const mon = g.monsterAt(g.heroPos.x + dx, g.heroPos.y + dy)
    if (!mon) {
      const loc = g.level.isOk(g.heroPos.x + dx, g.heroPos.y + dy) ? g.level.at(g.heroPos.x + dx, g.heroPos.y + dy) : null
      if (loc && loc.typ === Terrain.SDOOR) {
        loc.typ = Terrain.DOOR
        loc.door = DoorState.CLOSED
        g.pline('You hear a hollow sound.  This must be a secret door!')
        g.updateVision()
      } else if (loc && loc.typ === Terrain.SCORR) {
        loc.typ = Terrain.CORR
        g.pline('You hear a hollow sound.  This must be a secret passage!')
        g.updateVision()
      } else g.pline('You hear nothing special.')
      return
    }
    const al = mon.monsterClass.alignment
    g.pline(`Status of ${g.monName(mon)} (${al > 0 ? 'lawful' : al < 0 ? 'chaotic' : 'neutral'}): Level ${mon.level} HP ${mon.currentHP}(${mon.maxHP}) AC ${mon.currentAC}${mon.mtame ? ', tame' : mon.disposition !== MonsterDisposition.HOSTILE ? ', peaceful' : ''}.`)
    if (mon.disguise) {
      mon.disguise = undefined
      g.updateVision()
    }
  })
  return false
}

/** apply.c use_unicorn_horn() */
function applyUnicornHorn(g: GameEngine, obj: ItemInstance): boolean {
  const t = g.w.hero.timeouts
  if (obj.cursed) {
    switch (g.rng.rn2(4)) {
      case 0: t.confusion += g.rng.rnd(100); g.pline('You feel somewhat dizzy.'); break
      case 1: t.stun += g.rng.rnd(100); g.pline('You feel a bit unsteady.'); break
      case 2: g.makeHallucinated((t.hallu ?? 0) + g.rng.rnd(100), true); break
      default: t.blind += g.rng.rnd(100); g.pline('It suddenly gets dark.')
    }
    return true
  }
  const troubles: Array<() => void> = []
  if (t.sick) troubles.push(() => { t.sick = 0; g.pline('What a relief!') })
  if (t.blind) troubles.push(() => { t.blind = 0; g.pline('You can see again.') })
  if (t.confusion) troubles.push(() => { t.confusion = 0; g.pline('You feel less confused now.') })
  if (t.stun) troubles.push(() => { t.stun = 0; g.pline('You feel a bit steadier now.') })
  if (t.hallu) troubles.push(() => g.makeHallucinated(0, true))
  if (t.vomiting) troubles.push(() => { t.vomiting = 0 })
  if (!troubles.length) {
    g.pline('Nothing seems to happen.')
    return true
  }
  const n = Math.min(troubles.length, g.rng.rnd(obj.blessed ? 4 : 2))
  for (let i = 0; i < n; i++) troubles.splice(g.rng.rn2(troubles.length), 1)[0]()
  g.updateVision()
  return true
}

function applyFigurine(g: GameEngine, obj: ItemInstance): boolean {
  g.getdir('Where do you want to place the figurine?', (dx, dy) => {
    g.timed(() => {
      const x = g.heroPos.x + dx
      const y = g.heroPos.y + dy
      const L = g.level
      if (!L.isOk(x, y) || !L.isDryPassable(x, y) || g.monsterAt(x, y) || (!dx && !dy)) {
        g.pline("You can't place a figurine there.")
        return false
      }
      g.w.hero.inv.useUp(obj, 1)
      g.pline('You set the figurine on the floor.  It transforms!')
      const mon = makemon(g.rng, obj.corpsenm ?? null, x, y, L, g.heroForMonsters(), g.w.turn, { noInventory: true })
      if (!mon) return true
      const roll = g.rng.rn2(10)
      // figurine_location_checks / make_familiar: blessed 80% tame, uncursed 10% hostile, cursed 80% hostile
      const tame = obj.blessed ? roll < 8 : obj.cursed ? roll >= 8 && roll < 9 : roll < 8 && roll >= 1
      if (tame) g.tamedog(mon, null)
      else if ((obj.cursed && roll < 8) || roll === 0) mon.disposition = MonsterDisposition.HOSTILE
      else mon.disposition = MonsterDisposition.PEACEFUL
      g.updateVision()
      return true
    })
  })
  return false
}

function applyHorn(g: GameEngine, obj: ItemInstance): boolean {
  if (obj.otyp === O.FROST_HORN || obj.otyp === O.FIRE_HORN) {
    if (obj.spe <= 0) {
      g.pline('You produce a frightful, grave sound.')
      wakeNearby(g, g.w.hero.player.level * 30)
      return true
    }
    g.getdir('In what direction?', (dx, dy, dz) => {
      g.timed(() => {
        Shops.checkUnpaidUsage(g, obj)
        obj.spe--
        const fake = g.newObject(obj.otyp === O.FROST_HORN ? O.WAN_COLD : O.WAN_FIRE, false)
        g.zapRayFrom(fake, dx, dy, dz, g.rng.rn1(6, 6), obj.otyp === O.FROST_HORN ? 'bolt of cold' : 'bolt of fire')
        return true
      })
    })
    return false
  }
  g.pline('You produce a frightful, grave sound.')
  wakeNearby(g, g.w.hero.player.level * 30)
  for (const mon of monsterManager.getMonstersOnLevel(g.z)) {
    const d = (mon.position.x - g.heroPos.x) ** 2 + (mon.position.y - g.heroPos.y) ** 2
    if (d < g.w.hero.player.level * 30 && !mon.mtame && g.rng.rn2(100) >= mon.monsterClass.magicResistance) {
      mon.fleeing = true
      mon.fleeTimer = g.rng.rnd(10)
    }
  }
  return true
}

/** music.c do_play_instrument(): improvise, or play a tune */
function playInstrument(g: GameEngine, obj: ItemInstance, improvise: () => boolean): void {
  const h = g.w.hero
  if (obj.otyp === O.LEATHER_DRUM || obj.otyp === O.DRUM_OF_EARTHQUAKE || h.timeouts.stun || h.timeouts.confusion) {
    g.timed(improvise)
    return
  }
  const play = (buf: string) => g.timed(() => playTune(g, obj, buf))
  const ask = () => g.getlin('What tune are you playing? [5 notes, A-G]', text => {
    if (text === null) return g.pline('Never mind.')
    play(text.replace(/s+/g, '').toUpperCase().replace(/H/g, 'B'))
  })
  g.yn('Improvise?', c => {
    if (c === 'q') return g.pline('Never mind.')
    if (c === 'y') return g.timed(improvise)
    if (h.uheardTune === 2) {
      g.yn('Play the passtune?', c2 => {
        if (c2 === 'q') g.pline('Never mind.')
        else if (c2 === 'y') play(g.castleTune())
        else ask()
      }, 'ynq')
    } else ask()
  }, 'ynq')
}

/** music.c: playing a tune; at the Castle it may work the drawbridge */
function playTune(g: GameEngine, obj: ItemInstance, buf: string): boolean {
  const h = g.w.hero
  const L = g.level
  g.pline(h.timeouts.deaf ? `You can feel the ${xname(obj, g.w.knowledge)} emitting vibrations.` : `You extract a strange sound from the ${xname(obj, g.w.knowledge)}!`)
  if (L.special !== 'castle') return true
  const tune = g.castleTune()
  const { x: ux, y: uy } = g.heroPos
  if (buf === tune) {
    for (let y = uy - 1; y <= uy + 1; y++)
      for (let x = ux - 1; x <= ux + 1; x++) {
        if (!L.isOk(x, y)) continue
        const db = findDrawbridge(g, x, y)
        if (db) {
          h.uheardTune = 2
          if (L.at(db.x, db.y).typ === Terrain.DRAWBRIDGE_DOWN) closeDrawbridge(g, db.x, db.y)
          else openDrawbridge(g, db.x, db.y)
          return true
        }
      }
    return true
  }
  if (h.timeouts.deaf) return true
  if ((h.uheardTune ?? 0) < 1) h.uheardTune = 1
  let near = false
  for (let y = uy - 1; y <= uy + 1 && !near; y++)
    for (let x = ux - 1; x <= ux + 1 && !near; x++) if (L.isOk(x, y) && findDrawbridge(g, x, y)) near = true
  if (!near) return true
  // Mastermind: tumblers for right notes in the wrong place, gears for right notes in the right place
  let tumblers = 0
  let gears = 0
  const matched = [false, false, false, false, false]
  for (let x = 0; x < buf.length && x < 5; x++) {
    if (buf[x] === tune[x]) {
      gears++
      matched[x] = true
    } else {
      for (let y = 0; y < 5; y++) {
        if (!matched[y] && buf[x] === tune[y] && buf[y] !== tune[y]) {
          tumblers++
          matched[y] = true
          break
        }
      }
    }
  }
  const pl = (n: number) => (n === 1 ? '' : 's')
  if (tumblers) {
    if (gears) g.pline(`You hear ${tumblers} tumbler${pl(tumblers)} click and ${gears} gear${pl(gears)} turn.`)
    else g.pline(`You hear ${tumblers} tumbler${pl(tumblers)} click.`)
  } else if (gears) {
    g.pline(`You hear ${gears} gear${pl(gears)} turn.`)
    if (gears === 5) h.uheardTune = 2
  }
  return true
}

function applyInstrument(g: GameEngine, obj: ItemInstance): boolean {
  switch (obj.otyp) {
    case O.MAGIC_FLUTE:
      if (obj.spe > 0) {
        Shops.checkUnpaidUsage(g, obj)
        obj.spe--
        g.pline('You produce soft music.')
        for (const mon of monsterManager.getMonstersOnLevel(g.z)) {
          const d = (mon.position.x - g.heroPos.x) ** 2 + (mon.position.y - g.heroPos.y) ** 2
          if (d < g.w.hero.player.level * 5 && g.rng.rn2(100) >= mon.monsterClass.magicResistance) mon.frozenTimer = (mon.frozenTimer ?? 0) + g.rng.dice(1, 10)
        }
        g.w.knowledge.discover(obj.otyp)
        return true
      }
      g.pline('You produce a high-pitched humming noise.')
      return true
    case O.MAGIC_HARP:
      if (obj.spe > 0) {
        Shops.checkUnpaidUsage(g, obj)
        obj.spe--
        g.pline('You produce very attractive music.')
        for (const mon of monsterManager.getMonstersOnLevel(g.z)) {
          const d = (mon.position.x - g.heroPos.x) ** 2 + (mon.position.y - g.heroPos.y) ** 2
          if (d < g.w.hero.player.level * 3) g.tamedog(mon, null)
        }
        g.w.knowledge.discover(obj.otyp)
        return true
      }
      g.pline('You produce a lilting melody.')
      return true
    case O.DRUM_OF_EARTHQUAKE:
      if (obj.spe > 0) {
        Shops.checkUnpaidUsage(g, obj)
        obj.spe--
        g.pline('You produce a heavy, thunderous rolling!')
        g.pline('The entire dungeon is shaking around you!')
        wakeNearby(g, 4000)
        return true
      }
      g.pline('You beat a deafening row!')
      wakeNearby(g, g.w.hero.player.level * 40)
      return true
    case O.LEATHER_DRUM:
      g.pline('You beat a deafening row!')
      wakeNearby(g, g.w.hero.player.level * 40)
      for (const mon of monsterManager.getMonstersOnLevel(g.z)) if (!mon.mtame && g.rng.rn2(3)) { mon.fleeing = true; mon.fleeTimer = g.rng.rnd(10) }
      return true
    case O.BUGLE:
      g.pline('You extract a loud noise from the bugle.')
      wakeNearby(g, g.w.hero.player.level * 30)
      return true
    default:
      g.pline(`You produce ${obj.otyp === O.WOODEN_HARP ? 'a lilting melody' : 'a high whistling sound'}.`)
      return true
  }
}

/** apply.c use_trap(): set a land mine or bear trap */
function applyTrap(g: GameEngine, obj: ItemInstance): boolean {
  const L = g.level
  const { x, y } = g.heroPos
  if (L.trapAt(x, y) || L.at(x, y).typ !== Terrain.ROOM && L.at(x, y).typ !== Terrain.CORR) {
    g.pline("You can't set a trap here.")
    return false
  }
  if (Traps.Levitation(g)) {
    g.pline('You cannot reach the floor.')
    return false
  }
  const ttyp = obj.otyp === O.LAND_MINE ? TrapType.LANDMINE : TrapType.BEAR_TRAP
  if (obj.cursed && !g.rng.rn2(3)) {
    g.pline(`You set it off!  Ouch!`)
    g.w.hero.inv.useUp(obj, 1)
    const t = maketrap(L, x, y, ttyp, g.rng)
    if (t) Traps.dotrap(g, t, { force: true })
    return true
  }
  g.w.hero.inv.useUp(obj, 1)
  const t = maketrap(L, x, y, ttyp, g.rng)
  if (t) {
    t.madeByHero = true
    t.tseen = true
  }
  g.pline(`You finish ${ttyp === TrapType.LANDMINE ? 'arming the land mine' : 'setting the bear trap'}.`)
  return true
}

function applyCamera(g: GameEngine, obj: ItemInstance): boolean {
  if (obj.spe <= 0) {
    g.pline('Nothing happens.')
    return true
  }
  g.getdir('In what direction?', (dx, dy) => {
    g.timed(() => {
      Shops.checkUnpaidUsage(g, obj)
      obj.spe--
      for (let i = 1; i <= 8; i++) {
        const mon = g.monsterAt(g.heroPos.x + dx * i, g.heroPos.y + dy * i)
        if (!mon) continue
        if (mon.monsterClass.flags1 & MonsterFlags1.M1_NOEYES) g.pline(`${g.monName(mon, true)} doesn't seem to notice.`)
        else {
          g.pline(`The flash of light blinds ${g.monName(mon)}!`)
          mon.mblindedTimer = g.rng.rnd(50)
          mon.mcansee = false
          if (!mon.mtame) {
            mon.fleeing = true
            mon.fleeTimer = g.rng.rnd(100)
          }
        }
        return true
      }
      g.pline('You take a picture of the dungeon.')
      return true
    })
  })
  return false
}

function applyBlindfold(g: GameEngine, obj: ItemInstance): boolean {
  const h = g.w.hero
  if (obj.otyp === O.TOWEL && !h.blindfolded) {
    g.pline('You wipe off your hands.')
    return true
  }
  if (h.blindfolded === obj.oid) {
    h.blindfolded = undefined
    g.pline('You remove the blindfold.')
    if (h.timeouts.blind <= 0) g.pline('You can see again.')
  } else {
    h.blindfolded = obj.oid
    g.pline(`You are now wearing ${g.itemName(obj)}.`)
    g.pline('You can\'t see any more.')
  }
  g.updateVision()
  return true
}

/** apply.c doapply() */
export function doapply(g: GameEngine): void {
  const applicable = (o: ItemInstance) => {
    const c = cls(o)
    if (c === ObjectClass.TOOL_CLASS || c === ObjectClass.WAND_CLASS) return true
    return o.otyp === O.POT_OIL || o.otyp === O.CREAM_PIE || o.otyp === O.EGG || o.otyp === O.TOUCHSTONE ||
      o.otyp === O.LUCKSTONE || o.otyp === O.FLINT || (c === ObjectClass.WEAPON_CLASS && (o.otyp === O.BULLWHIP || o.otyp === O.DWARVISH_MATTOCK || o.otyp === O.PICK_AXE || isPole(o)))
  }
  g.getobj('use or apply', applicable, obj => {
    if (!obj) return
    const o = O
    let r = false
    // apply.c: applying a wand breaks it
    if (cls(obj) === ObjectClass.WAND_CLASS) {
      breakWand(g, obj)
      return
    }
    // apply.c doapply(): polearms and lances reach two squares
    if (isPole(obj)) {
      usePole(g, obj)
      return
    }
    switch (obj.otyp) {
      case o.LARGE_BOX:
      case o.CHEST:
      case o.ICE_BOX:
      case o.SACK:
      case o.OILSKIN_SACK:
      case o.BAG_OF_HOLDING:
        openContainer(g, obj, false)
        return
      case o.BAG_OF_TRICKS: bagotricks(g, obj, false); r = true; break
      case o.HORN_OF_PLENTY: hornoplenty(g, obj, false); r = true; break
      case o.CAN_OF_GREASE: applyGrease(g, obj); return
      case o.PICK_AXE:
      case o.DWARVISH_MATTOCK:
        applyPickAxe(g, obj)
        return
      case o.GRAPPLING_HOOK:
        useGrapple(g, obj)
        return
      case o.BULLWHIP:
        useWhip(g, obj)
        return
      case o.SKELETON_KEY:
      case o.LOCK_PICK:
      case o.CREDIT_CARD:
        pickLock(g, obj)
        return
      case o.LEASH:
        useLeash(g, obj)
        return
      case o.SADDLE:
        useSaddle(g, obj)
        return
      case o.TINNING_KIT:
        useTinningKit(g, obj)
        return
      case o.OIL_LAMP:
      case o.MAGIC_LAMP:
      case o.BRASS_LANTERN:
      case o.TALLOW_CANDLE:
      case o.WAX_CANDLE:
        // use_candle(): onto the Candelabrum, if the hero has it
        useCandle(g, obj, () => { if (applyLamp(g, obj)) g.endHeroTurn() })
        return
      case o.POT_OIL:
        r = applyLamp(g, obj)
        break
      case o.TIN_WHISTLE:
      case o.MAGIC_WHISTLE: r = applyWhistle(g, obj); break
      case o.MIRROR: applyMirror(g, obj); return
      case o.STETHOSCOPE: applyStethoscope(g); return
      case o.UNICORN_HORN: r = applyUnicornHorn(g, obj); break
      case o.FIGURINE: applyFigurine(g, obj); return
      case o.TOOLED_HORN:
      case o.FROST_HORN:
      case o.FIRE_HORN:
        playInstrument(g, obj, () => applyHorn(g, obj))
        return
      case o.WOODEN_FLUTE:
      case o.MAGIC_FLUTE:
      case o.WOODEN_HARP:
      case o.MAGIC_HARP:
      case o.BUGLE:
      case o.LEATHER_DRUM:
      case o.DRUM_OF_EARTHQUAKE:
        playInstrument(g, obj, () => applyInstrument(g, obj))
        return
      case o.BELL:
      case o.BELL_OF_OPENING:
        useBell(g, obj)
        r = true
        break
      case o.CANDELABRUM_OF_INVOCATION:
        useCandelabrum(g, obj)
        r = true
        break
      case o.LAND_MINE:
      case o.BEARTRAP:
        r = applyTrap(g, obj)
        break
      case o.EXPENSIVE_CAMERA: r = applyCamera(g, obj); if (obj.spe >= 0) return; break
      case o.BLINDFOLD:
      case o.TOWEL:
      case o.LENSES:
        r = obj.otyp === o.LENSES ? (g.pline('You need to put those on.'), false) : applyBlindfold(g, obj)
        break
      case o.CRYSTAL_BALL:
        g.pline('You peer into the crystal ball.  You see only a blur.')
        r = true
        break
      case o.CREAM_PIE:
        g.pline('You give yourself a facial.')
        g.w.hero.timeouts.blind += g.rng.rnd(25)
        g.w.hero.inv.useUp(obj, 1)
        g.updateVision()
        r = true
        break
      case o.TOUCHSTONE:
      case o.LUCKSTONE:
      case o.FLINT:
        g.pline('You make scratch marks on the stone.')
        r = true
        break
      default:
        g.pline(`Sorry, I don't know how to use that.`)
        return
    }
    if (r) {
      // talking artifacts speak when used
      if (obj.oartifact) artiSpeak(g, obj)
      g.timed(() => true)
    }
  })
}

/* ------------------------------------------------------------------ */
/* engraving (engrave.c)                                               */
/* ------------------------------------------------------------------ */

/** engrave.c wipe_engr_at(): rub out part of an engraving */
export function wipeEngraving(g: GameEngine, x: number, y: number, cnt: number): void {
  const L = g.level
  const e = L.engravings.get(`${x},${y}`)
  if (!e || e.type === 'headstone' || e.type === 'burn') return
  if (e.type !== 'dust' && e.type !== 'blood' && g.rng.rn2(2)) return
  const chars = e.text.split('')
  for (let i = 0; i < cnt; i++) {
    const k = g.rng.rn2(Math.max(1, chars.length))
    if (chars[k] && chars[k] !== ' ') chars[k] = g.rng.rn2(2) ? '?' : ' '
  }
  e.text = chars.join('').replace(/\s+$/, '')
  if (!e.text.trim()) L.engravings.delete(`${x},${y}`)
}

/** engrave.c doengrave() (E) */
export function doengrave(g: GameEngine): void {
  const h = g.w.hero
  const L = g.level
  const { x, y } = g.heroPos
  if (Traps.Levitation(g)) {
    g.pline("You can't reach the floor!")
    return
  }
  if (IS_POOL(L.at(x, y).typ)) {
    g.pline("You can't write on the water!")
    return
  }
  const styluses = (o: ItemInstance) => {
    const c = cls(o)
    return c === ObjectClass.WAND_CLASS || c === ObjectClass.WEAPON_CLASS || c === ObjectClass.GEM_CLASS || c === ObjectClass.RING_CLASS ||
      o.otyp === O.MAGIC_MARKER || o.otyp === O.TOWEL
  }
  g.getobj('write with', styluses, stylus => {
    if (L.at(x, y).typ === Terrain.ALTAR) {
      g.pline(`You make a motion towards the altar with ${stylus ? `your ${xname(stylus, g.w.knowledge)}` : 'your fingertip'}.`)
      altarWrath(g, x, y)
      return
    }
    let type: Engraving['type'] = 'dust'
    let ptext = true
    let zapwand = false
    const existing = L.engravings.get(`${x},${y}`)
    let doblind = false
    if (stylus) {
      const c = cls(stylus)
      if (c === ObjectClass.WAND_CLASS) {
        if (stylus.spe <= 0 || (stylus.spe === 0 && g.rng.rn2(121))) {
          g.pline(`${xname(stylus, g.w.knowledge)}, you wrest one last charge... no, nothing happens.`.replace(/^./, s => s.toUpperCase()))
          zapwand = false
        } else {
          stylus.spe--
          zapwand = true
          // engrave.c: the wand identifies itself, then its effect shows
          const known = (wandName: string, msg: string) => {
            if (!g.w.knowledge.isKnown(stylus.otyp)) g.pline(`This ${xname(stylus, g.w.knowledge)} is a wand of ${wandName}.`)
            g.w.knowledge.discover(stylus.otyp)
            g.pline(msg)
          }
          switch (stylus.otyp) {
            case O.WAN_LIGHT:
            case O.WAN_SECRET_DOOR_DETECTION:
            case O.WAN_CREATE_MONSTER:
            case O.WAN_ENLIGHTENMENT:
            case O.WAN_WISHING:
              zapNodir(g, stylus)
              break
            case O.WAN_STRIKING:
              g.pline('The wand unsuccessfully fights your attempt to write!')
              break
            case O.WAN_SLOW_MONSTER:
              g.pline('The bugs on the floor slow down!')
              break
            case O.WAN_SPEED_MONSTER:
              g.pline('The bugs on the floor speed up!')
              break
            case O.WAN_POLYMORPH:
              if (existing) {
                existing.type = existing.type === 'burn' ? 'burn' : 'dust'
                existing.text = 'Elbereth'.split('').sort(() => g.rng.rn2(2) - 0.5).join('')
                g.pline('The engraving now reads something else.')
              }
              break
            case O.WAN_NOTHING:
            case O.WAN_UNDEAD_TURNING:
            case O.WAN_OPENING:
            case O.WAN_LOCKING:
            case O.WAN_PROBING:
              break
            case O.WAN_COLD:
              g.pline(existing ? 'A few ice cubes drop from the wand.  The engraving is covered with frost.' : 'A few ice cubes drop from the wand.')
              break
            case O.WAN_SLEEP:
            case O.WAN_DEATH:
              g.pline('The bugs on the floor stop moving!')
              break
            case O.WAN_CANCELLATION:
            case O.WAN_MAKE_INVISIBLE:
            case O.WAN_TELEPORTATION:
              if (existing) {
                g.pline(`The engraving on the floor vanishes!`)
                L.engravings.delete(`${x},${y}`)
              }
              break
            case O.WAN_DIGGING:
              type = 'engrave'
              known('digging', g.heroBlind() ? 'You hear drilling!' : L.at(x, y).typ === Terrain.GRAVE ? 'Chips fly out from the headstone.' : 'Gravel flies up from the floor.')
              break
            case O.WAN_FIRE:
              type = 'burn'
              known('fire', g.heroBlind() ? 'You feel the wand heat up.' : 'Flames fly from the wand.')
              break
            case O.WAN_LIGHTNING:
              type = 'burn'
              known('lightning', 'Lightning arcs from the wand.')
              if (!g.heroBlind()) g.pline('You are blinded by the flash!')
              doblind = true
              break
            case O.WAN_MAGIC_MISSILE:
              g.pline('The floor is riddled by bullet holes!')
              ptext = true
              break
          }
        }
      } else if (c === ObjectClass.WEAPON_CLASS) {
        const sk = objDef(stylus.otyp).skill ?? 0
        if (sk === 1 /* dagger */ || sk === 2 || sk === 5 || sk === 6 || sk === 7 || sk === 8 || sk === 9 || sk === 10 || stylus.otyp === O.ATHAME) {
          type = 'engrave'
          if (stylus.otyp !== O.ATHAME) {
            if (stylus.spe > -3 && !g.rng.rn2(3)) {
              stylus.spe--
              g.pline(`Your ${xname(stylus, g.w.knowledge)} dulls.`)
            }
          }
        }
      } else if (c === ObjectClass.GEM_CLASS || c === ObjectClass.RING_CLASS) {
        const hard = objDef(stylus.otyp).tough
        if (hard) type = 'engrave'
      } else if (stylus.otyp === O.MAGIC_MARKER) {
        type = 'mark'
        if (stylus.spe <= 0) {
          g.pline('Your marker has dried out.')
          return
        }
      } else if (stylus.otyp === O.TOWEL) {
        if (existing) {
          g.pline(`You wipe out the message that was written here.`)
          L.engravings.delete(`${x},${y}`)
          g.timed(() => true)
        } else g.pline("You can't write with a towel.")
        return
      }
    }
    void ptext
    if (zapwand && doblind) {
      h.timeouts.blind += g.rng.rnd(50)
      g.updateVision()
    }
    if (existing && type !== 'dust' && existing.type === 'dust') {
      g.pline('You wipe out the message that was written in the dust here.')
      L.engravings.delete(`${x},${y}`)
    } else if (existing) {
      g.pline(`Do you want to add to the current engraving?  (assuming yes)`)
    }
    const how = type === 'burn' ? 'burn into the floor here' : type === 'engrave' ? 'engrave in the floor here' : type === 'mark' ? 'scribble on the floor here' : 'write in the dust with your fingertip'
    g.getlin(`What do you want to ${how}?`, text => {
      if (!text || !text.trim()) {
        if (zapwand) g.timed(() => true)
        return
      }
      g.timed(() => {
        const cur = L.engravings.get(`${x},${y}`)
        const final = cur && cur.type === type ? `${cur.text} ${text}` : text
        let written = final
        // dust engravings come out a little smudged now and then
        if (type === 'dust') written = written.split('').map(ch => (ch !== ' ' && !g.rng.rn2(25) ? '?' : ch)).join('')
        if (type === 'mark' && stylus) stylus.spe = Math.max(0, stylus.spe - Math.ceil(text.length / 2))
        L.engravings.set(`${x},${y}`, { text: written, type })
        // a single x is the traditional signature of an illiterate person
        if (text !== 'x') breakConduct(g, 'literate')
        g.pline(`You ${type === 'burn' ? 'burn' : type === 'engrave' ? 'engrave' : type === 'mark' ? 'scribble' : 'write'} "${text}" into the floor here.`)
        // engraving with a blade takes time per character
        if (type === 'engrave' && text.length > 10) g.makeHelpless(Math.floor(text.length / 10), 'engraving', 'You finish engraving.')
        return true
      })
    })
  }, true)
}

export { rnl, MS, MonsterAIState, EquipmentSlot }
export type { GameMonster }

/** dig.c surface(): what's underfoot at (x,y) */
export function surface(g: GameEngine, x: number, y: number): string {
  const L = g.level
  const loc = L.at(x, y)
  if (L.special === 'air') return 'air'
  if (L.special === 'water' || L.isPoolAt(x, y)) return 'water'
  if (loc.typ === Terrain.ICE) return 'ice'
  if (L.isLavaAt(x, y)) return 'lava'
  if (loc.typ === Terrain.DRAWBRIDGE_DOWN) return 'bridge'
  if (loc.typ === Terrain.ALTAR) return 'altar'
  if (loc.typ === Terrain.GRAVE) return 'headstone'
  if (loc.typ === Terrain.FOUNTAIN) return 'fountain'
  if ((loc.typ >= Terrain.ROOM && L.special !== 'earth') || isWall(loc.typ) || loc.typ === Terrain.DOOR || loc.typ === Terrain.SDOOR) return 'floor'
  return 'ground'
}

/** wield.c wield_tool(): wield a tool to use it; false if that can't be done */
export function wieldTool(g: GameEngine, obj: ItemInstance, verb: string): boolean {
  const h = g.w.hero
  const inv = h.inv
  if (inv.weapon === obj) return true
  if (inv.getEquipped(EquipmentSlot.SHIELD) && objDef(obj.otyp).big) {
    g.pline(`You cannot ${verb} a two-handed ${cls(obj) === ObjectClass.WEAPON_CLASS ? 'weapon' : 'tool'} while wearing a shield.`)
    return false
  }
  const wep = inv.weapon
  if (wep && wep.cursed && (cls(wep) === ObjectClass.WEAPON_CLASS || (objDef(wep.otyp).skill ?? 0) !== 0)) {
    g.pline(`Since your weapon is welded to your ${objDef(wep.otyp).big ? 'hands' : 'hand'}, you cannot ${verb} ${obj.quan > 1 ? 'those' : 'that'} ${xname(obj, g.w.knowledge)}.`)
    return false
  }
  const form = g.heroForm()
  if (form && (form.flags1 & (MonsterFlags1.M1_NOHANDS | MonsterFlags1.M1_NOLIMBS))) {
    g.pline(`You can't hold ${obj.quan > 1 ? 'them' : 'it'} strongly enough.`)
    return false
  }
  if (inv.swapWeapon === obj) inv.setSwapWeapon(null)
  const name = g.itemName(obj)
  inv.wield(obj)
  g.pline(`You now wield ${name}.`)
  return true
}

/** apply.c use_grapple(): cast the hook at a spot to snag an object, a monster, or pull yourself along */
function useGrapple(g: GameEngine, obj: ItemInstance): void {
  const h = g.w.hero
  if (h.uswallow) {
    g.pline("You don't have enough room to maneuver.")
    return
  }
  let res = false
  if (h.inv.weapon !== obj) {
    if (!wieldTool(g, obj, 'cast')) return
    res = true
  }
  g.pline('Where do you want to hit?')
  g.getpos('the spot to hit', cc => {
    const done = (used: boolean) => { if (used) g.endHeroTurn() }
    if (!cc) return done(res)
    const typ = weaponSkill(obj)
    const lvl = typ ? (h.skills[typ]?.level ?? SkillLevel.P_ISRESTRICTED) : SkillLevel.P_ISRESTRICTED
    const maxRange = !typ || lvl <= SkillLevel.P_BASIC ? 4 : lvl === SkillLevel.P_SKILLED ? 5 : 8
    const { x: ux, y: uy } = g.heroPos
    if ((cc.x - ux) ** 2 + (cc.y - uy) ** 2 > maxRange) {
      g.pline('Too far!')
      return done(res)
    } else if (!g.cansee(cc.x, cc.y)) {
      g.pline("You won't hit anything if you can't see that spot.")
      return done(res)
    } else if (!g.clearPath(ux, uy, cc.x, cc.y)) {
      g.pline("You can't reach that spot from here.")
      return done(res)
    }
    const hitSurface = () => {
      const L = g.level
          if (L.special === 'air' || L.isPoolAt(cc.x, cc.y)) g.pline(`The hook slices through the ${surface(g, cc.x, cc.y)}.`)
          else {
            g.pline(`You are yanked toward the ${surface(g, cc.x, cc.y)}!`)
            // hurtle(): one square toward the spot
            const dx = Math.sign(cc.x - ux)
            const dy = Math.sign(cc.y - uy)
            const nx = ux + dx
            const ny = uy + dy
            if ((dx || dy) && L.isOk(nx, ny) && L.isPassable(nx, ny) && !monsterManager.getMonsterAt(nx, ny, L.key) && !L.boulderAt(nx, ny) &&
              !(dx && dy && (L.isDoorBlockingDiagonal(nx, ny) || L.isDoorBlockingDiagonal(ux, uy)))) {
              h.player.position = { x: nx, y: ny }
              g.afterHeroMoved({ x: ux, y: uy })
            }
          }
      done(true)
    }
    const hit = (tohit: number) => {
      // possibly scuff an engraving at your feet
      if (tohit === 2 || !g.rng.rn2(2)) wipeEngraving(g, ux, uy, g.rng.rnd(2))
      const L = g.level
      switch (tohit) {
        case 0: // a trap (not handled in NetHack either)
          break
        case 1: { // an object
          const pile = L.objectsAt(cc.x, cc.y)
          const top = pile[pile.length - 1]
          if (top) {
            g.pline(`You snag an object from the ${surface(g, cc.x, cc.y)}!`)
            pickupObjectAt(g, top, cc.x, cc.y)
            g.updateVision()
            return done(true)
          }
          break
        }
        case 2: { // a monster
          const mon = monsterManager.getMonsterAt(cc.x, cc.y, L.key)
          if (!mon) break
          const near = g.nearbyFree(g.heroPos)
          if (verysmall(mon.monsterClass) && !g.rng.rn2(4) && near) {
            g.pline(`You pull in ${g.monName(mon)}!`)
            mon.mundetected = false
            monsterManager.moveMonster(mon.id, { x: near.x, y: near.y, z: L.key })
            g.updateVision()
            return done(true)
          } else if ((!bigmonst(mon.monsterClass) && !strongmonst(mon.monsterClass)) || g.rng.rn2(4)) {
            // thitmonst() with the hook
            Melee.setBhitpos(cc.x, cc.y)
            Melee.heroAttack(g, mon, true)
            return done(true)
          }
          return hitSurface()
        }
        case 3:
          return hitSurface()
        default: // yourself (oops!)
          if (lvl <= SkillLevel.P_BASIC) {
            g.pline('You hook yourself!')
            const d = g.rng.rn1(10, 10)
            g.losehp(g.hasIntrinsic('half_physical_damage') ? Math.floor((d + 1) / 2) : d, 'a grappling hook', 'killed by')
            return done(true)
          }
      }
      g.pline('Nothing happens.')
      done(true)
    }
    if (typ && lvl >= SkillLevel.P_SKILLED) {
      const sfc = surface(g, cc.x, cc.y)
      const entries = [
        { letter: 'a', text: `an object on the ${sfc}`, value: 1 },
        { letter: 'b', text: 'a monster', value: 2 },
        { letter: 'c', text: `the ${sfc}`, value: 3 }
      ]
      g.menu('Aim for what?', entries, 'one', chosen => {
        let tohit = g.rng.rn2(4)
        if (chosen.length && g.rng.rn2(lvl > SkillLevel.P_SKILLED ? 20 : 2)) tohit = chosen[0].value as number
        hit(tohit)
      })
    } else hit(g.rng.rn2(5))
  })
}

/** obj.h is_pole(): polearms and lances */
export const isPole = (o: ItemInstance) => {
  const sk = Math.abs(objDef(o.otyp).skill ?? 0)
  return cls(o) === ObjectClass.WEAPON_CLASS && (sk === NetHackSkill.P_POLEARMS || sk === NetHackSkill.P_LANCE)
}

/** uhitm.c overexertion(): swinging a heavy weapon when heavily loaded; true if you passed out */
function overexertion(g: GameEngine): boolean {
  g.gethungry()
  const h = g.w.hero
  if (g.w.turn % 3 !== 0 && h.inv.capacity(g.carryStats()) >= Encumbrance.HVY_ENCUMBER) {
    const p = h.player
    if (p.hitPoints > 1) p.hitPoints--
    else {
      g.pline('You pass out from exertion!')
      g.makeHelpless(10, 'passed out from exertion', 'You regain consciousness.')
      return true
    }
  }
  return false
}

/** apply.c use_pole(): hit something two squares away with a polearm or lance */
function usePole(g: GameEngine, obj: ItemInstance): void {
  const h = g.w.hero
  if (h.uswallow) {
    g.pline("You don't have enough room to maneuver.")
    return
  }
  let res = false
  if (h.inv.weapon !== obj) {
    if (!wieldTool(g, obj, 'swing')) return
    res = true
  }
  // the pole's reach: orthogonal two steps; skilled adds the knight's jump, expert the diagonal
  const minRange = 4
  const typ = weaponSkill(obj)
  const lvl = typ ? (h.skills[typ]?.level ?? SkillLevel.P_ISRESTRICTED) : SkillLevel.P_ISRESTRICTED
  const maxRange = !typ || lvl <= SkillLevel.P_BASIC ? 4 : lvl === SkillLevel.P_SKILLED ? 5 : 8
  g.pline('Where do you want to hit?')
  g.getpos('the spot to hit', cc => {
    const done = (used: boolean) => { if (used) g.endHeroTurn() }
    if (!cc) return done(res)
    const { x: ux, y: uy } = g.heroPos
    const d = (cc.x - ux) ** 2 + (cc.y - uy) ** 2
    const L = g.level
    const mtmp = monsterManager.getMonsterAt(cc.x, cc.y, L.key)
    const shown = !!mtmp && g.canSpotMonster(mtmp)
    const statue = L.objectsAt(cc.x, cc.y).some(o => o.otyp === O.STATUE)
    if (d > maxRange) {
      g.pline('Too far!')
      return done(res)
    } else if (d < minRange) {
      g.pline('Too close!')
      return done(res)
    } else if (!g.cansee(cc.x, cc.y) && !shown && !statue) {
      g.pline("You won't hit anything if you can't see that spot.")
      return done(res)
    } else if (!g.clearPath(ux, uy, cc.x, cc.y)) {
      g.pline("You can't reach that spot from here.")
      return done(res)
    }
    const swing = () => {
      if (overexertion(g)) return done(true)
      Melee.setBhitpos(cc.x, cc.y)
      Melee.heroAttack(g, mtmp!, true)
      wipeEngraving(g, ux, uy, 2)
      done(true)
    }
    if (mtmp) {
      // attack_checks(): a peaceful monster needs confirming
      if (mtmp.disposition === MonsterDisposition.PEACEFUL && !mtmp.mtame && g.canSeeMonster(mtmp) && g.options.confirm && !h.timeouts.confusion) {
        g.paranoidQuery(g.paranoid('attack'), `Really attack ${g.monName(mtmp)}?`, yes => (yes ? swing() : done(res)))
        return
      }
      return swing()
    }
    if (statue) {
      const t = L.trapAt(cc.x, cc.y)
      if (t && t.ttyp === TrapType.STATUE_TRAP && Traps.activateStatueTrap(g, t, cc.x, cc.y)) {
        // animate_statue() said what happened
      } else {
        g.pline('Thump!  Your blow bounces harmlessly off the statue.')
        Traps.wakeNearby(g, cc.x, cc.y, 25)
      }
    } else g.pline('You miss; there is no one there to hit.')
    wipeEngraving(g, ux, uy, 2)
    done(true)
  })
}

/** dig.c ceiling(): what's overhead */
function ceiling(g: GameEngine, x: number, y: number): string {
  const L = g.level
  const loc = L.at(x, y)
  if (L.special === 'air') return 'sky'
  if (L.special === 'water') return 'water above'
  if (g.w.hero.uinwater) return "water's surface"
  if ((loc.typ >= Terrain.ROOM && L.special !== 'earth') || isWall(loc.typ) || loc.typ === Terrain.DOOR || loc.typ === Terrain.SDOOR) return 'ceiling'
  return 'rock cavern'
}

/** rm.h IS_FURNITURE() */
const isFurniture = (t: Terrain) => t >= Terrain.UPSTAIR && t <= Terrain.ALTAR

/** apply.c use_whip(): crack the bullwhip - disarm, snap at, or pull yourself out of a pit */
function useWhip(g: GameEngine, obj: ItemInstance): void {
  const h = g.w.hero
  let res = false
  if (h.inv.weapon !== obj) {
    if (!wieldTool(g, obj, 'lash')) return
    res = true
  }
  g.getdir('In what direction?', (dxIn, dyIn, dz) => {
    const L = g.level
    let dx = dxIn
    let dy = dyIn
    let mtmp: GameMonster | undefined
    let rx: number
    let ry: number
    if (h.uswallow) {
      mtmp = h.ustuck ? monsterManager.getMonster(h.ustuck) : undefined
      rx = mtmp?.position.x ?? g.heroPos.x
      ry = mtmp?.position.y ?? g.heroPos.y
    } else {
      if ((dx || dy) && (h.timeouts.stun || (h.timeouts.confusion && !g.rng.rn2(5)))) {
        // confdir()
        const dirs = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]]
        ;[dx, dy] = dirs[g.rng.rn2(8)]
      }
      rx = g.heroPos.x + dx
      ry = g.heroPos.y + dy
      if (!L.isOk(rx, ry)) {
        g.pline('You miss.')
        if (res) g.endHeroTurn()
        return
      }
      mtmp = monsterManager.getMonsterAt(rx, ry, L.key)
    }
    g.timed(() => {
      // fake some proficiency checks
      const dex = h.player.attributes.dexterity
      let proficient = 0
      if (h.player.role === 'Archeologist') proficient++
      if (dex < 6) proficient--
      else if (dex >= 14) proficient += dex - 14
      if (g.hasIntrinsic('fumbling')) proficient--
      proficient = Math.max(0, Math.min(3, proficient))
      const snap = () => g.pline('Snap!')
      const slips = () => g.pline('The bullwhip slips free.')
      const lash = (m: GameMonster) => {
        Melee.setBhitpos(m.position.x, m.position.y)
        return g.attackWith(m)
      }
      if (h.uswallow && mtmp) {
        lash(mtmp)
        g.pline('There is not enough room to flick your bullwhip.')
      } else if (h.uinwater) {
        g.pline('There is too much resistance to flick your bullwhip.')
      } else if (dz < 0) {
        g.pline(`You flick a bug off of the ${ceiling(g, g.heroPos.x, g.heroPos.y)}.`)
      } else if ((!dx && !dy) || dz > 0) {
        // sometimes you hit your steed by mistake
        if (h.usteed && !g.rng.rn2(proficient + 2)) {
          const steed = monsterManager.getMonster(h.usteed)
          if (steed) g.pline(`You whip ${g.monName(steed)}!`)
          kickSteed(g)
          return true
        }
        if (Traps.Levitation(g) || h.usteed) {
          // a shot at snaring something on the floor
          const pile = L.objectsAt(g.heroPos.x, g.heroPos.y)
          const top = pile[pile.length - 1]
          if (top && top.otyp === O.CORPSE && top.corpsenm !== undefined && MONSTER_LIST[top.corpsenm].name === 'horse') {
            g.pline('Why beat a dead horse?')
            return true
          }
          if (top && proficient) {
            const nm = xname({ ...top, quan: 1 }, g.w.knowledge)
            g.pline(`You wrap your bullwhip around ${/^[aeiou]/i.test(nm) ? 'an' : 'a'} ${nm} on the ${surface(g, g.heroPos.x, g.heroPos.y)}.`)
            if (rnl(g, 6) || !pickupObjectAt(g, top, g.heroPos.x, g.heroPos.y)) slips()
            return true
          }
        }
        let dam = g.rng.rnd(2) + dbon(h.player.attributes.strength) + obj.spe
        if (dam <= 0) dam = 1
        g.pline('You hit your foot with your bullwhip.')
        g.losehp(g.hasIntrinsic('half_physical_damage') ? Math.floor((dam + 1) / 2) : dam, `killed ${h.female ? 'her' : 'him'}self with ${h.female ? 'her' : 'his'} bullwhip`, 'killed by')
      } else if ((g.hasIntrinsic('fumbling') || h.timeouts.glib) && !g.rng.rn2(5)) {
        g.pline('The bullwhip slips out of your hand.')
        h.inv.wield(null)
        h.inv.removeItem(obj)
        L.placeObject(obj, g.heroPos.x, g.heroPos.y)
      } else if (h.utrap && h.utraptype === 'pit') {
        // in a pit: trying to get out (or to hit a small monster)
        let wrapped: string | null = null
        if (mtmp) {
          if (bigmonst(mtmp.monsterClass)) wrapped = g.monName(mtmp)
          else if (proficient) {
            if (lash(mtmp)) return true
            snap()
          }
        }
        if (!wrapped) {
          if (isFurniture(L.at(rx, ry).typ)) wrapped = 'something'
          else if (L.boulderAt(rx, ry)) wrapped = 'a boulder'
        }
        if (wrapped) {
          g.pline(`You wrap your bullwhip around ${wrapped}.`)
          if (proficient && g.rng.rn2(proficient + 2)) {
            const cc = mtmp ? g.nearbyFree({ x: rx, y: ry }) : { x: rx, y: ry }
            if (cc) {
              g.pline('You yank yourself out of the pit!')
              g.teleportHeroTo(cc.x, cc.y)
            }
          } else slips()
          if (mtmp && mtmp.aiState === MonsterAIState.SLEEPING) mtmp.aiState = MonsterAIState.WANDERING
        } else snap()
      } else if (mtmp) {
        if (!g.canSpotMonster(mtmp)) g.pline("A monster is there that you couldn't see.")
        const wep = wieldedWeapon(mtmp)
        if (wep) {
          let gotit = proficient > 0 && (!g.hasIntrinsic('fumbling') || !g.rng.rn2(10))
          const hand = objDef(wep.otyp).big ? 'hands' : 'hand'
          const yname = `${g.monName(mtmp)}${g.monName(mtmp).endsWith('s') ? "'" : "'s"} ${xname({ ...wep, quan: 1 }, g.w.knowledge)}`
          g.pline(`You wrap your bullwhip around ${yname}.`)
          // a welded weapon can't be pulled free
          if (gotit && wep.cursed) {
            g.pline(`${wep.quan === 1 ? 'It is' : 'They are'} welded to ${mtmp.female ? 'her' : 'his'} ${hand}${!wep.bknown ? '!' : '.'}`)
            wep.bknown = true
            gotit = false
          }
          if (gotit) {
            mtmp.minvent = (mtmp.minvent ?? []).filter(o => o !== wep)
            mtmp.mwOid = undefined
            switch (g.rng.rn2(proficient + 1)) {
              case 2:
                g.pline(`You yank ${yname} to the ${surface(g, g.heroPos.x, g.heroPos.y)}!`)
                L.placeObject(wep, g.heroPos.x, g.heroPos.y)
                break
              case 3:
                g.pline(`You snatch ${yname}!`)
                if (wep.otyp === O.CORPSE && wep.corpsenm !== undefined && /^c(ock|hick)atrice$/.test(MONSTER_LIST[wep.corpsenm].name) &&
                  !h.inv.getEquipped(EquipmentSlot.GLOVES) && !g.hasIntrinsic('stone_resistance')) {
                  g.pline(`Snatching a ${MONSTER_LIST[wep.corpsenm].name} corpse is a fatal mistake.`)
                  g.startStoning(`a ${MONSTER_LIST[wep.corpsenm].name} corpse`)
                }
                {
                  const stack = h.inv.addItem(wep)
                  g.pline(`${stack.invlet} - ${g.itemName(stack)}.`)
                }
                break
              default:
                g.pline(`You yank the ${xname({ ...wep, quan: 1 }, g.w.knowledge)} from ${g.monName(mtmp)}${g.monName(mtmp).endsWith('s') ? "'" : "'s"} ${hand}!`)
                L.placeObject(wep, mtmp.position.x, mtmp.position.y)
            }
            g.updateVision()
          } else slips()
          if (mtmp.aiState === MonsterAIState.SLEEPING) mtmp.aiState = MonsterAIState.WANDERING
          if (mtmp.disposition === MonsterDisposition.PEACEFUL && !mtmp.mtame) mtmp.disposition = MonsterDisposition.HOSTILE
        } else {
          if (mtmp.disguise) {
            mtmp.disguise = undefined
            g.pline(`Wait!  That's ${g.monName(mtmp).replace(/^the /, /^[aeiou]/i.test(mtmp.monsterClass.name) ? 'an ' : 'a ')}!`)
          } else g.pline(`You flick your bullwhip towards ${g.monName(mtmp)}.`)
          if (proficient) {
            if (lash(mtmp)) return true
            snap()
          }
        }
      } else if (L.special === 'air' || L.special === 'water') {
        g.pline('You snap your whip through thin air.')
      } else snap()
      return true
    })
  })
}

/** makemon.c bagotricks(): monsters out of a bag of tricks; returns how many */
export function bagotricks(g: GameEngine, bag: ItemInstance, tipping: boolean, seen?: { n: number }): number {
  let moncount = 0
  if (bag.spe < 1) {
    g.pline(tipping && g.w.knowledge.isKnown(bag.otyp) ? "It's empty." : 'Nothing happens.')
    return 0
  }
  if (!tipping) Shops.checkUnpaidUsage(g, bag)
  bag.spe--
  let creatcnt = 1 + (!g.rng.rn2(23) ? g.rng.rnd(7) : 0)
  let seecount = 0
  do {
    const s = g.nearbyFree(g.heroPos)
    const mon = s ? makemon(g.rng, null, s.x, s.y, g.level, g.heroForMonsters(), g.w.turn) : null
    if (mon) {
      moncount++
      g.updateVision()
      if (g.canSpotMonster(mon)) seecount++
    }
  } while (--creatcnt > 0)
  if (seecount) {
    if (seen) seen.n += seecount
    g.w.knowledge.discover(bag.otyp)
  } else if (!tipping) g.pline(!moncount ? 'Nothing happens.' : 'Nothing seems to happen.')
  return moncount
}

/** a dropped object lands at the hero's feet: on an altar, or "drops to the floor" */
function dropHere(g: GameEngine, obj: ItemInstance): void {
  const { x, y } = g.heroPos
  if (g.level.at(x, y).typ === Terrain.ALTAR && !g.w.hero.uswallow) doaltarobj(g, obj)
  else g.pline(`${g.itemName(obj).replace(/^./, c => c.toUpperCase())} ${obj.quan === 1 ? 'drops' : 'drop'} to the ${surface(g, x, y)}.`)
  g.level.placeObject(obj, x, y)
}

/** mkobj.c hornoplenty(): food (or a potion) out of a horn of plenty */
export function hornoplenty(g: GameEngine, horn: ItemInstance, tipping: boolean): number {
  if (horn.spe < 1) {
    g.pline('Nothing happens.')
    return 0
  }
  if (!tipping) Shops.checkUnpaidUsage(g, horn)
  horn.spe--
  let obj: ItemInstance
  let what: string
  if (!g.rng.rn2(13)) {
    obj = g.randomObject(ObjectClass.POTION_CLASS)
    if (objDef(obj.otyp).magic) {
      do obj.otyp = g.rng.rn1(O.POT_WATER - O.POT_BOOZE + 1, O.POT_BOOZE)
      while (obj.otyp === O.POT_SICKNESS)
    }
    what = obj.quan > 1 ? 'Some potions' : 'A potion'
  } else {
    obj = g.randomObject(ObjectClass.FOOD_CLASS)
    if (obj.otyp === O.FOOD_RATION && !g.rng.rn2(7)) obj.otyp = O.LUMP_OF_ROYAL_JELLY
    what = 'Some food'
  }
  g.pline(`${what} ${what === 'A potion' ? 'spills' : 'spill'} out.`)
  obj.blessed = horn.blessed
  obj.cursed = horn.cursed
  if (!tipping) {
    const L = g.level
    const typ = L.at(g.heroPos.x, g.heroPos.y).typ
    const oops = g.w.hero.uswallow ? 'out of your reach!' : L.special === 'air' || L.special === 'water' || typ < Terrain.IRONBARS || typ >= Terrain.ICE ? 'away from you!' : 'to the floor!'
    g.holdAnotherObject(obj, `Oops!  The ${xname(obj, g.w.knowledge)} ${obj.quan === 1 ? 'slips' : 'slip'} ${oops}`)
  } else dropHere(g, obj)
  g.w.knowledge.discover(O.HORN_OF_PLENTY)
  return 1
}

/** pickup.c tipcontainer(): empty a container onto the floor */
function tipcontainer(g: GameEngine, box: ItemInstance): void {
  const h = g.w.hero
  if (box.olocked) return g.pline("It's locked.")
  if (box.otrapped) {
    chestTrap(g, box)
    return
  }
  if (box.otyp === O.BAG_OF_TRICKS || box.otyp === O.HORN_OF_PLENTY) {
    const bag = box.otyp === O.BAG_OF_TRICKS
    const oldSpe = box.spe
    const seen = { n: 0 }
    do {
      if (!(bag ? bagotricks(g, box, true, seen) : hornoplenty(g, box, true))) break
    } while (box.spe > 0)
    if (box.spe < oldSpe) {
      if (bag) g.pline(seen.n === 0 ? 'Nothing seems to happen.' : seen.n === 1 ? 'A monster appears.' : 'Monsters appear!')
      box.spe = oldSpe
      Shops.checkUnpaidUsage(g, box, true)
      box.spe = 0
    }
    return
  }
  let emptyIt = false
  if (isSchroedingersBox(box)) {
    observeQuantumCat(g, box, true, true)
    if (!(box.contents ?? []).length) g.pline(`${h.inv.getItems().includes(box) ? 'Your ' : 'The '}box is now empty.`)
    else emptyIt = true
  } else if (!(box.contents ?? []).length) {
    g.pline("It's empty.")
  } else emptyIt = true
  if (!emptyIt) return
  const { x, y } = g.heroPos
  const altar = g.level.at(x, y).typ === Terrain.ALTAR && !h.uswallow
  const cursedMbag = box.otyp === O.BAG_OF_HOLDING && box.cursed
  let terse = !altar && !Shops.costlySpot(g, g.level, x, y)
  const contents = [...box.contents!]
  box.contents = []
  g.pline(`${contents.length > 1 ? 'Objects spill' : 'An object spills'} out${terse ? ':' : '.'}`)
  contents.forEach((o, i) => {
    if (cursedMbag && !g.rng.rn2(13)) {
      g.pline(`You see ${g.itemName(o)} disappear!`)
      terse = false
      return
    }
    if (altar) doaltarobj(g, o)
    else if (!terse) g.pline(`${g.itemName(o).replace(/^./, c => c.toUpperCase())} ${o.quan === 1 ? 'drops' : 'drop'} to the ${surface(g, x, y)}.`)
    else g.pline(`${g.itemName(o)}${i < contents.length - 1 ? ',' : '.'}`)
    g.level.placeObject(o, x, y)
  })
  g.updateVision()
}

/** pickup.c dotip(): #tip a container's contents onto the floor */
export function dotip(g: GameEngine): void {
  const h = g.w.hero
  const { x, y } = g.heroPos
  const boxes = g.level.objectsAt(x, y).filter(o => isContainer(o.otyp))
  const fromInvent = () => g.getobj('tip', o => cls(o) === ObjectClass.TOOL_CLASS, cobj => {
    if (!cobj) return
    if (isContainer(cobj.otyp) || cobj.otyp === O.HORN_OF_PLENTY) {
      tipcontainer(g, cobj)
      return g.endHeroTurn()
    }
    let spillage = ''
    if ((cobj.otyp === O.WAX_CANDLE || cobj.otyp === O.TALLOW_CANDLE) && cobj.lamplit) spillage = 'wax'
    else if ((cobj.otyp === O.POT_OIL && cobj.lamplit) || (cobj.otyp === O.OIL_LAMP && cobj.age !== 0) || (cobj.otyp === O.MAGIC_LAMP && cobj.spe !== 0)) spillage = 'oil'
    else if (cobj.otyp === O.CAN_OF_GREASE && cobj.spe > 0) spillage = 'grease'
    else if (cobj.otyp === O.FOOD_RATION || cobj.otyp === O.CRAM_RATION || cobj.otyp === O.LEMBAS_WAFER) spillage = 'crumbs'
    else if (cls(cobj) === ObjectClass.VENOM_CLASS) spillage = 'venom'
    if (spillage) {
      const plural = spillage === 'crumbs'
      const tail = g.level.isPoolAt(x, y) ? ` and gradually ${plural ? 'dissipate' : 'dissipates'}` : g.level.isLavaAt(x, y) ? ` and immediately ${plural ? 'burn' : 'burns'} away` : ''
      g.pline(`Some ${spillage} ${plural ? 'spill' : 'spills'} onto the ${surface(g, x, y)}${tail}.`)
      if (cobj.otyp === O.CAN_OF_GREASE && cobj.spe > 0) {
        Shops.checkUnpaidUsage(g, cobj)
        cobj.spe--
      }
      return g.endHeroTurn()
    }
    if (cls(cobj) === ObjectClass.POTION_CLASS) g.pline(`The ${xname(cobj, g.w.knowledge)} ${cobj.quan === 1 ? 'is' : 'are'} securely sealed.`)
    else if (cobj.otyp === O.STATUE) g.pline('Nothing interesting happens.')
    else g.pline('Nothing happens.')
  })
  if (boxes.length) {
    if (h.inv.capacity(g.carryStats()) >= Encumbrance.EXT_ENCUMBER) {
      g.pline(`You can't tip ${boxes.length > 1 ? 'one' : 'it'} while carrying so much.`)
      return fromInvent()
    }
    if (Traps.Levitation(g)) {
      g.pline(`You cannot reach the ${surface(g, x, y)}.`)
      return fromInvent()
    }
    if (boxes.length > 1) {
      const entries: Array<{ letter?: string; text: string; value?: unknown; selected?: boolean }> = boxes.map((b, i) => ({ letter: 'abcdefgh'[i], text: g.itemName(b), value: b }))
      if (h.inv.size) entries.push({ text: '' }, { letter: boxes.length <= 8 ? 'i' : undefined, text: 'tip something being carried', value: 'inv', selected: true })
      return g.menu('Tip which container?', entries, 'one', chosen => {
        if (!chosen.length) return
        if (chosen[0].value === 'inv') return fromInvent()
        tipcontainer(g, chosen[0].value as ItemInstance)
        g.endHeroTurn()
      })
    }
    const ask = (i: number): void => {
      if (i >= boxes.length) return fromInvent()
      g.yn(`There is ${g.itemName(boxes[i])} here, tip it?`, c => {
        if (c === 'q') return
        if (c === 'n') return ask(i + 1)
        tipcontainer(g, boxes[i])
        g.endHeroTurn()
      }, 'ynq', 'n')
    }
    return ask(0)
  }
  fromInvent()
}
