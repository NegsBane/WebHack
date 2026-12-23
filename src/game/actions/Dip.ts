// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * #dip: potion.c dodip(), H2Opotion_dip(), mixtype().
 */

import type { GameEngine } from '../GameEngine'
import { hcolor } from '../Hallucination'
import { ObjectClass } from '../../types/objects'
import { MONSTER_LIST } from '../../data/monsters'
import { ObjectType, objDef, xname, allocOid, mkobj, type ItemInstance } from '../items/Items'
import { Terrain, IS_POOL } from '../world/Level'
import { dipfountain, waterDamage, ER } from './Fountains'
import { docall } from './NameActions'
import { wakeNearby } from './TrapActions'

const O = ObjectType

/** potion.c mixtype(): the result of mixing o1 into o2, or 0 */
export function mixtype(g: GameEngine, o1In: ItemInstance, o2In: ItemInstance): number {
  let o1 = o1In
  let o2 = o2In
  // cut down on the number of cases below
  if (objDef(o1.otyp).objectClass === ObjectClass.POTION_CLASS &&
    [O.POT_GAIN_LEVEL, O.POT_GAIN_ENERGY, O.POT_HEALING, O.POT_EXTRA_HEALING, O.POT_FULL_HEALING, O.POT_ENLIGHTENMENT, O.POT_FRUIT_JUICE].includes(o2.otyp)) {
    [o1, o2] = [o2, o1]
  }
  const a = o1.otyp
  const b = o2.otyp
  switch (a) {
    case O.POT_HEALING:
      if (b === O.POT_SPEED || b === O.POT_GAIN_LEVEL || b === O.POT_GAIN_ENERGY) return O.POT_EXTRA_HEALING
      break
    case O.POT_EXTRA_HEALING:
      if (b === O.POT_GAIN_LEVEL || b === O.POT_GAIN_ENERGY) return O.POT_FULL_HEALING
      break
    case O.POT_FULL_HEALING:
      if (b === O.POT_GAIN_LEVEL || b === O.POT_GAIN_ENERGY) return O.POT_GAIN_ABILITY
      break
    case O.UNICORN_HORN:
      if (b === O.POT_SICKNESS) return O.POT_FRUIT_JUICE
      if (b === O.POT_HALLUCINATION || b === O.POT_BLINDNESS || b === O.POT_CONFUSION) return O.POT_WATER
      break
    case O.AMETHYST: // "a-methyst" == "not intoxicated"
      if (b === O.POT_BOOZE) return O.POT_FRUIT_JUICE
      break
    case O.POT_GAIN_LEVEL:
    case O.POT_GAIN_ENERGY:
      switch (b) {
        case O.POT_CONFUSION: return g.rng.rn2(3) ? O.POT_BOOZE : O.POT_ENLIGHTENMENT
        case O.POT_HEALING: return O.POT_EXTRA_HEALING
        case O.POT_EXTRA_HEALING: return O.POT_FULL_HEALING
        case O.POT_FULL_HEALING: return O.POT_GAIN_ABILITY
        case O.POT_FRUIT_JUICE: return O.POT_SEE_INVISIBLE
        case O.POT_BOOZE: return O.POT_HALLUCINATION
      }
      break
    case O.POT_FRUIT_JUICE:
      switch (b) {
        case O.POT_SICKNESS: return O.POT_SICKNESS
        case O.POT_ENLIGHTENMENT:
        case O.POT_SPEED: return O.POT_BOOZE
        case O.POT_GAIN_LEVEL:
        case O.POT_GAIN_ENERGY: return O.POT_SEE_INVISIBLE
      }
      break
    case O.POT_ENLIGHTENMENT:
      switch (b) {
        case O.POT_LEVITATION: if (g.rng.rn2(3)) return O.POT_GAIN_LEVEL; break
        case O.POT_FRUIT_JUICE: return O.POT_BOOZE
        case O.POT_BOOZE: return O.POT_CONFUSION
      }
      break
  }
  return 0
}

const yname = (g: GameEngine, obj: ItemInstance) => `Your ${xname(obj, g.w.knowledge)}`
const verb = (obj: ItemInstance, v: string) => obj.quan > 1 ? v : v.replace(/(\w+)$/, w => w.endsWith('s') || w.endsWith('sh') || w.endsWith('ch') ? `${w}es` : `${w}s`)

/** potion.c H2Opotion_dip(): holy/unholy water, or plain water damage */
function h2oPotionDip(g: GameEngine, potion: ItemInstance, targ: ItemInstance): boolean {
  let func: (() => void) | null = null
  let glow = ''
  let altfmt = false
  if (potion.blessed) {
    if (targ.cursed) { func = () => { targ.cursed = false }; glow = 'amber' }
    else if (!targ.blessed) { func = () => { targ.blessed = true }; glow = 'light blue'; altfmt = true }
  } else if (potion.cursed) {
    if (targ.blessed) { func = () => { targ.blessed = false }; glow = 'brown' }
    else if (!targ.cursed) { func = () => { targ.cursed = true }; glow = 'black'; altfmt = true }
  } else {
    // dipping into uncursed water
    if (g.w.hero.inv.getItems().includes(targ) && waterDamage(g, targ, true) !== ER.NOTHING) return true
    return false
  }
  if (!func) return false
  if (!g.heroBlind()) {
    const phrase = `${yname(g, targ)} ${verb(targ, 'softly glow')}`
    const gc = hcolor(g, glow)
    g.pline(altfmt ? `${phrase} with ${/^[aeiou]/i.test(gc) ? 'an' : 'a'} ${gc} aura.` : `${phrase} ${gc}.`)
    targ.bknown = true
  }
  func()
  return true
}

/** potion.c dodip() */
export function dodip(g: GameEngine): void {
  const h = g.w.hero
  g.getobj('dip', () => true, obj => {
    if (!obj) return
    const L = g.level
    const { x, y } = g.heroPos
    const typ = L.at(x, y).typ
    const it = obj.quan > 1 ? 'them' : 'it'
    const intoPotion = () => g.getobj(`dip ${it} into`, o => objDef(o.otyp).objectClass === ObjectClass.POTION_CLASS, potion => {
      if (potion) g.timed(() => dipInto(g, obj, potion))
    })
    if (typ === Terrain.FOUNTAIN) {
      g.yn(`Dip ${it} into the fountain?`, c => {
        if (c === 'y') g.timed(() => { dipfountain(g, obj); return true })
        else intoPotion()
      })
      return
    }
    if (IS_POOL(typ)) {
      const pool = typ === Terrain.MOAT ? 'moat' : 'water'
      g.yn(`Dip ${it} into the ${pool}?`, c => {
        if (c !== 'y') return intoPotion()
        g.timed(() => {
          if (g.hasIntrinsic('levitation') || h.timeouts.levitation) g.pline(`You are floating high above the ${pool}.`)
          else if (waterDamage(g, obj, true) !== ER.DESTROYED && obj.otyp === O.POT_ACID) h.inv.useUp(obj)
          return true
        })
      })
      return
    }
    intoPotion()
  })
}

function dipInto(g: GameEngine, objIn: ItemInstance, potion: ItemInstance): boolean {
  const h = g.w.hero
  const k = g.w.knowledge
  let obj = objIn
  if (potion === obj && potion.quan === 1) {
    g.pline('That is a potion bottle, not a Klein bottle!')
    return false
  }
  const poof = () => {
    if (!k.isKnown(potion.otyp) && !k.calledName(potion.otyp)) docall(g, potion)
    h.inv.useUp(potion)
    return true
  }
  const objCls = objDef(obj.otyp).objectClass

  if (potion.otyp === O.POT_WATER) {
    if (h2oPotionDip(g, potion, obj)) return poof()
  } else if (obj.otyp === O.POT_POLYMORPH || potion.otyp === O.POT_POLYMORPH) {
    // object polymorph comes with polyself; until then nothing happens
    g.pline('Nothing happens.')
    return true
  } else if (objCls === ObjectClass.POTION_CLASS && obj.otyp !== potion.otyp) {
    let amt = obj.quan
    let qbuf = 'The'
    if (amt > (objDef(potion.otyp).magic ? 2 : 9)) {
      // dipping many potions affects only a few
      amt -= 1
      do amt = g.rng.rnd(amt)
      while (amt >= 8)
      amt += 1
      if (amt < obj.quan) {
        obj = h.inv.splitStack(obj, amt, allocOid())
        qbuf = `${obj.quan} of the`
      }
    }
    const simple = (o: ItemInstance) => xname({ ...o, oname: undefined }, k)
    g.pline(`${qbuf} ${simple(obj)} ${obj.quan > 1 ? 'mix' : 'mixes'} with ${potion.quan > 1 ? 'one of ' : ''}the ${xname({ ...potion, quan: 1 }, k)}...`)
    // mixing potions is dangerous; acid is particularly unstable
    if (obj.cursed || obj.otyp === O.POT_ACID || !g.rng.rn2(10)) {
      g.pline('BOOM!  They explode!')
      wakeNearby(g, g.heroPos.x, g.heroPos.y, 9 * 9)
      if (h.inv.getItems().includes(obj)) h.inv.useUp(obj, obj.quan)
      h.inv.useUp(potion)
      g.losehp(amt + g.rng.rnd(9), 'alchemic blast', 'killed by a')
      return true
    }
    obj.blessed = obj.cursed = obj.bknown = false
    const mixture = mixtype(g, obj, potion)
    if (mixture) obj.otyp = mixture
    else {
      switch (obj.odiluted ? 1 : g.rng.rnd(8)) {
        case 1: obj.otyp = O.POT_WATER; break
        case 2: case 3: obj.otyp = O.POT_SICKNESS; break
        case 4: obj.otyp = mkobj(g.ctxCreate(), ObjectClass.POTION_CLASS).otyp; break
        default:
          if (h.inv.getItems().includes(obj)) h.inv.useUp(obj, obj.quan)
          h.inv.useUp(potion)
          if (!g.heroBlind()) g.pline('The mixture glows brightly and evaporates.')
          return true
      }
    }
    obj.odiluted = obj.otyp !== O.POT_WATER
    if (obj.otyp === O.POT_WATER) g.pline('The mixture bubbles, then clears.')
    else if (!g.heroBlind()) g.pline(`The mixture looks ${hcolor(g, k.appearance(obj.otyp))}.`)
    h.inv.useUp(potion)
    if (!h.inv.getItems().includes(obj)) {
      // the split-off potions
      const stack = h.inv.addItem(obj)
      g.pline(`${stack.invlet} - ${g.itemName(stack)}.`)
    }
    return true
  }

  if (potion.otyp === O.POT_ACID && obj.otyp === O.CORPSE && MONSTER_LIST[obj.corpsenm ?? -1]?.name === 'lichen' && !g.heroBlind()) {
    g.pline(`The ${xname(obj, k)} ${obj.quan > 1 ? 'turn' : 'turns'} ${hcolor(g, potion.odiluted ? 'orange' : 'red')} around the edges.`)
    return true
  }

  // poisoning missiles
  const poisonable = objCls === ObjectClass.WEAPON_CLASS && (objDef(obj.otyp).skill ?? 0) <= -20 && (objDef(obj.otyp).skill ?? 0) >= -26 ||
    [O.ARROW, O.ELVEN_ARROW, O.ORCISH_ARROW, O.YA, O.CROSSBOW_BOLT, O.DART, O.SHURIKEN, O.DAGGER, O.ELVEN_DAGGER, O.ORCISH_DAGGER, O.SILVER_DAGGER, O.ATHAME].includes(obj.otyp) && objCls === ObjectClass.WEAPON_CLASS
  if (poisonable) {
    if (potion.otyp === O.POT_SICKNESS && !obj.opoisoned) {
      g.pline(`The ${xname({ ...potion, quan: 1 }, k)} forms a coating on the ${xname(obj, k)}.`)
      obj.opoisoned = true
      return poof()
    } else if (obj.opoisoned && (potion.otyp === O.POT_HEALING || potion.otyp === O.POT_EXTRA_HEALING || potion.otyp === O.POT_FULL_HEALING)) {
      g.pline(`A coating wears off the ${xname(obj, k)}.`)
      obj.opoisoned = false
      return poof()
    }
  }

  if (potion.otyp === O.POT_ACID) {
    // erode_obj(ERODE_CORRODE)
    const mat = objDef(obj.otyp).material
    if ([11 /* IRON */, 12 /* METAL */, 13 /* COPPER */].includes(mat ?? -1) && !obj.erodeproof && (obj.oeroded2 ?? 0) < 3) {
      obj.oeroded2 = (obj.oeroded2 ?? 0) + 1
      g.pline(`${yname(g, obj)} ${verb(obj, 'corrode')}${obj.oeroded2 > 1 ? ' further' : ''}!`)
      return poof()
    }
  }

  if (potion.otyp === O.POT_OIL) {
    const isWep = objCls === ObjectClass.WEAPON_CLASS || (objCls === ObjectClass.TOOL_CLASS && (objDef(obj.otyp).skill ?? 0) !== 0)
    if (potion.lamplit) {
      g.pline(`${yname(g, obj)} ${verb(obj, 'catch')} fire!`)
    } else if (potion.cursed) {
      g.pline('The potion spills and covers your fingers with oil.')
      h.timeouts.glib = (h.timeouts.glib ?? 0) + g.rng.dice(2, 10)
    } else if (!isWep) {
      // the following applies only to weapons; refilling lamps below
      if (obj.otyp === O.OIL_LAMP || obj.otyp === O.MAGIC_LAMP) {
        if (obj.otyp === O.MAGIC_LAMP && obj.spe === 0) {
          // not a refill: magic lamps can't be refilled
          g.pline('Nothing happens.')
          return true
        }
        if (obj.lamplit) {
          g.pline('You explode the lamp!')
          g.losehp(g.rng.rnd(10), 'exploding lamp', 'killed by a')
        } else {
          g.pline(`${yname(g, obj)} ${verb(obj, 'be')} full.`.replace(' bes ', ' is ').replace(' be ', ' are '))
          obj.lightTurns = Math.min(1500, (obj.lightTurns ?? 0) + 1500)
          if (obj.otyp === O.OIL_LAMP) obj.spe = 1
        }
        g.w.knowledge.discover(O.POT_OIL)
        h.inv.useUp(potion)
        return true
      }
      g.pline('Interesting...')
      return true
    } else if (!obj.oeroded && !obj.oeroded2) {
      g.pline(`${yname(g, obj)} ${verb(obj, 'gleam')} with an oily sheen.`)
    } else {
      g.pline(`${yname(g, obj)} ${obj.quan > 1 ? 'are' : 'is'} less ${obj.oeroded && obj.oeroded2 ? 'corroded and rusty' : obj.oeroded ? 'rusty' : 'corroded'}.`)
      if ((obj.oeroded ?? 0) > 0) obj.oeroded!--
      if ((obj.oeroded2 ?? 0) > 0) obj.oeroded2!--
    }
    g.w.knowledge.discover(O.POT_OIL)
    h.inv.useUp(potion)
    return true
  }

  if ((obj.otyp === O.UNICORN_HORN || obj.otyp === O.AMETHYST)) {
    const mixture = mixtype(g, obj, potion)
    if (mixture) {
      const oldColor = k.appearance(potion.otyp)
      const more = potion.quan > 1
      const single = more ? h.inv.splitStack(potion, 1, allocOid()) : potion
      single.otyp = mixture
      single.blessed = false
      if (mixture === O.POT_WATER) single.cursed = single.odiluted = false
      else single.cursed = obj.cursed
      single.bknown = false
      if (!g.heroBlind()) {
        g.pline(`The ${oldColor} potion${more ? ' that you dipped into' : ''} ${mixture === O.POT_WATER ? 'clears' : `turns ${k.appearance(mixture)}`}.`)
      }
      if (more) {
        const stack = h.inv.addItem(single)
        g.pline(`${stack.invlet} - ${g.itemName(stack)}.`)
      }
      return true
    }
  }
  g.pline('Interesting...')
  return true
}
