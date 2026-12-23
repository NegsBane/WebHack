// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Monsters eating what lies on the floor and acidic monsters dissolving iron
 * bars - a port of NetHack 3.6.7:
 *   mon.c      meatmetal() (rust monsters, rock moles), meatobj() (gelatinous cubes)
 *   monmove.c  m_move(): eating through iron bars, dissolve_bars()
 */

import type { GameEngine } from '../GameEngine'
import type { GameMonster } from '../../types/gameMonster'
import { MonsterFlags1, MonsterResistance, DamageType as AD } from '../../data/generated/nethackConstants'
import { ObjectClass, ObjectMaterial } from '../../types/objects'
import { ObjectType as O, objDef, weight, type ItemInstance } from '../items/Items'
import { Terrain } from '../world/Level'
import { MONSTER_LIST } from '../../data/monsters'
import { mpickobj } from './MonsterItems'
import { newcham, isRider } from './Shapeshift'
import { growUp } from './Pets'
import { monstone, touchPetrifies } from './MonFight'

const ofood = (o: ItemInstance) => o.otyp === O.CORPSE || o.otyp === O.EGG || o.otyp === O.TIN
const corpseOf = (o: ItemInstance) => (o.corpsenm !== undefined ? MONSTER_LIST[o.corpsenm] : undefined)
/** mon.c polyfodder(), mlevelgain(), mhealup(), mstoning() */
const polyfodder = (o: ItemInstance) => ofood(o) && ['chameleon', 'doppelganger', 'sandestin'].includes(corpseOf(o)?.name ?? '')
const mlevelgain = (o: ItemInstance) => ofood(o) && corpseOf(o)?.name === 'wraith'
const mhealup = (o: ItemInstance) => ofood(o) && corpseOf(o)?.name === 'nurse'
const mstoning = (o: ItemInstance) => ofood(o) && !!corpseOf(o) && (touchPetrifies(corpseOf(o)!) || corpseOf(o)!.name === 'Medusa')
const isMetallic = (o: ItemInstance) => { const m = objDef(o.otyp).material; return m >= ObjectMaterial.IRON && m <= ObjectMaterial.MITHRIL }
const isOrganic = (o: ItemInstance) => objDef(o.otyp).material <= ObjectMaterial.WOOD
/** zap.c obj_resists(o, 5, 95) */
const objResists = (g: GameEngine, o: ItemInstance) => g.rng.rn2(100) < (o.oartifact ? 95 : 5)

/** what eating the special corpse does; 2 if the eater died */
function afterEating(g: GameEngine, mon: GameMonster, o: ItemInstance): number {
  if (polyfodder(o)) newcham(g, mon, g.rng.rn2(MONSTER_LIST.length - 1), false)
  else if (mlevelgain(o)) growUp(g, mon, null)
  else if (mstoning(o)) {
    if (!(mon.monsterClass.resistances & MonsterResistance.MR_STONE)) {
      if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} turns to stone!`)
      monstone(g, mon)
      return 2
    }
  } else if (mhealup(o)) mon.currentHP = mon.maxHP
  return mon.currentHP > 0 ? 1 : 2
}

/** mon.c meatmetal(): a metallivore eats the top metal object here; 2 if it died */
export function meatmetal(g: GameEngine, mon: GameMonster): number {
  if (mon.mtame) return 0
  const L = g.level
  const { x, y } = mon.position
  const rustMonster = mon.monsterClass.name === 'rust monster'
  for (const o of [...L.objectsAt(x, y)].reverse()) {
    if ((rustMonster && objDef(o.otyp).material !== ObjectMaterial.IRON) || o.otyp === O.AMULET_OF_STRANGULATION || o.otyp === O.RIN_SLOW_DIGESTION) continue
    if (!isMetallic(o) || objResists(g, o)) continue
    const name = g.itemName(o)
    if (rustMonster && o.erodeproof) {
      if (g.canSeeMonster(mon) && g.options.verbose) g.pline(`${g.monName(mon, true)} eats ${name}!`)
      // the rustproofing is gone now
      o.erodeproof = false
      mon.stunned = true
      if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} spits ${name} out in disgust!`)
      return 0
    }
    if (g.cansee(x, y) && g.options.verbose) g.pline(`${g.monName(mon, true)} eats ${name}!`)
    else g.pline('You hear a crunching sound.')
    mon.meating = Math.floor(weight(o) / 2) + 1
    if (mon.currentHP < mon.maxHP) mon.currentHP = Math.min(mon.maxHP, mon.currentHP + objDef(o.otyp).weight)
    L.removeObject(o, x, y)
    if (afterEating(g, mon, o) === 2) return 2
    // left behind a pile?
    if (g.rng.rnd(25) < 3) L.placeObject(g.newObject(O.ROCK, true), x, y)
    g.updateVision()
    return 1
  }
  return 0
}

/** mon.c meatobj(): a gelatinous cube eats organic things and engulfs the rest; 2 if it died */
export function meatobj(g: GameEngine, mon: GameMonster): number {
  if (mon.mtame) return 0
  const L = g.level
  const { x, y } = mon.position
  const original = mon.monsterClass
  const stoneRes = (mon.monsterClass.resistances & MonsterResistance.MR_STONE) !== 0
  let count = 0
  let ecount = 0
  let buf = ''
  for (const o of [...L.objectsAt(x, y)].reverse()) {
    const c = corpseOf(o)
    if (o.otyp === O.CORPSE && c && isRider(c.name)) continue
    if ((o.otyp === O.CORPSE && c && touchPetrifies(c) && !stoneRes) || objDef(o.otyp).objectClass === ObjectClass.ROCK_CLASS || o.otyp === O.SCR_SCARE_MONSTER) continue
    const inedible = !isOrganic(o) || objResists(g, o) || o.otyp === O.AMULET_OF_STRANGULATION || o.otyp === O.RIN_SLOW_DIGESTION ||
      ((o.otyp === O.CORPSE || o.otyp === O.EGG || o.otyp === O.GLOB_OF_GREEN_SLIME) && c && ((touchPetrifies(c) && !stoneRes) || (c.name === 'green slime')))
    if (inedible) {
      // engulf it
      ecount++
      if (ecount === 1) buf = `${g.monName(mon, true)} engulfs ${g.itemName(o)}.`
      else if (ecount === 2) buf = `${g.monName(mon, true)} engulfs several objects.`
      L.removeObject(o, x, y)
      mpickobj(mon, o)
      continue
    }
    // devour it
    count++
    if (g.cansee(x, y)) {
      g.pline(`${g.monName(mon, true)} eats ${g.itemName(o)}!`)
      if (objDef(o.otyp).objectClass === ObjectClass.SCROLL_CLASS && g.w.knowledge.appearance(o.otyp) === 'YUM YUM') g.pline(`Yum${o.blessed ? '!' : '.'}`)
    } else g.pline('You hear a slurping sound.')
    if (mon.currentHP < mon.maxHP) mon.currentHP = Math.min(mon.maxHP, mon.currentHP + objDef(o.otyp).weight)
    // the contents of an eaten container are engulfed
    for (const inner of o.contents ?? []) mpickobj(mon, inner)
    o.contents = []
    L.removeObject(o, x, y)
    const eyes = o.otyp === O.CARROT
    const r = afterEating(g, mon, o)
    if ((eyes || mhealup(o)) && mon.mcansee === false) {
      mon.mcansee = true
      mon.mblindedTimer = 0
      if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} can see again.`)
    }
    if (r === 2) return 2
    if (mon.monsterClass !== original) return 1
  }
  if (ecount > 0) {
    if (g.cansee(x, y) && buf) g.pline(buf)
    else g.pline(`You hear ${ecount === 1 ? 'a' : 'several'} slurping sound${ecount === 1 ? '' : 's'}.`)
  }
  if (count || ecount) g.updateVision()
  return count || ecount ? 1 : 0
}

/** monmove.c m_move(): rusting and corroding monsters eat through iron bars they stand in */
export function eatBars(g: GameEngine, mon: GameMonster): void {
  const L = g.level
  const { x, y } = mon.position
  const loc = L.at(x, y)
  if (loc.typ !== Terrain.IRONBARS || loc.nondiggable) return
  if (!mon.monsterClass.attacks.some(a => a.damageType === AD.AD_RUST || a.damageType === AD.AD_CORR)) return
  if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} eats through the iron bars.`)
  // dissolve_bars()
  loc.typ = L.special || L.roomAt(x, y) ? Terrain.ROOM : Terrain.CORR
  g.updateVision()
}

/** the eating that follows a monster's move (m_move postmov) */
export function afterMonsterMove(g: GameEngine, mon: GameMonster): 0 | 2 {
  eatBars(g, mon)
  if ((mon.monsterClass.flags1 & MonsterFlags1.M1_METALLIVORE) && meatmetal(g, mon) === 2) return 2
  if (mon.monsterClass.name === 'gelatinous cube' && meatobj(g, mon) === 2) return 2
  return 0
}
