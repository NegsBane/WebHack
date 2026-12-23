// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Pets - ports of NetHack 3.6.7:
 *   dog.c      makedog(), pet_type(), initedog(), tamedog(), dogfood(),
 *              abuse_dog(), wary_dog()
 *   dogmove.c  dog_move() (simplified goal search), dog_eat(),
 *              dog_hunger(), dog_nutrition(), dog_invent(), droppables()
 *   mon.c      can_carry() / max_mon_load() / curr_mon_load()
 *   mhitm.c    mattackm() / hitmm() / missmm() (pets fighting monsters)
 *   makemon.c  grow_up() / little_to_big()
 *   sounds.c   domonnoise() for #chat
 */

import type { GameEngine } from '../GameEngine'
import type { GameMonster } from '../../types/gameMonster'
import { MonsterAIState, MonsterDisposition } from '../../types/gameMonster'
import { MonsterSound } from '../../types/monsters'
import { MonsterAttackType as AT, MonsterResistance, MonsterFlags1, MonsterFlags2, MonsterFlags3 } from '../../data/generated/nethackConstants'
import { Terrain, IS_POOL, IS_LAVA, type Point } from '../world/Level'
import { ObjectClass } from '../../types/objects'
import { ObjectType, objDef, type ItemInstance } from '../items/Items'
import { night } from '../Moon'
import { MONSTER_LIST } from '../../data/monsters'
import { dismountSteed } from './Steed'
import { getCost, billUsedUp } from '../shops/Shops'
import { monsterManager } from '../../systems/monsterManager'
import { makemon } from './MonsterGen'
import * as MonFight from './MonFight'
import { humanoid, mpickobj, mDowear, monWieldItem } from './MonsterItems'
import { weight, allocOid, xname } from '../items/Items'
import { mintrap, monsterAvoidsTrap } from '../actions/TrapActions'
import { QUEST_ROLES } from '../../data/generated/questData'
import { demonTalk } from './Minion'
import { cuss } from '../quest/Endgame'

const questLeaderName = (g: GameEngine) => QUEST_ROLES[g.w.hero.player.role]?.leader

const O = ObjectType
const pm = (name: string) => MONSTER_LIST.findIndex(m => m.name === name)

/* dogfood() results */
export const DOGFOOD = 0
export const CADAVER = 1
export const ACCFOOD = 2
export const MANFOOD = 3
export const APPORT = 4
export const POISON = 5
export const UNDEF = 6
export const TABU = 7

const carnivorous = (mon: GameMonster) => (mon.monsterClass.flags1 & (MonsterFlags1.M1_CARNIVORE)) !== 0
const herbivorous = (mon: GameMonster) => (mon.monsterClass.flags1 & (MonsterFlags1.M1_HERBIVORE)) !== 0
const isDomestic = (mon: GameMonster) => (mon.monsterClass.flags2 & MonsterFlags2.M2_DOMESTIC) !== 0

/** dog.c dogfood(): how much a pet wants to eat obj */
export function dogfood(g: GameEngine, mon: GameMonster, obj: ItemInstance): number {
  const def = objDef(obj.otyp)
  const carni = carnivorous(mon)
  const herbi = herbivorous(mon)
  if (def.objectClass !== ObjectClass.FOOD_CLASS) {
    if (obj.otyp === O.AMULET_OF_STRANGULATION || obj.otyp === O.RIN_SLOW_DIGESTION) return TABU
    return obj.cursed ? TABU : APPORT
  }
  const fptr = (obj.otyp === O.CORPSE || obj.otyp === O.TIN || obj.otyp === O.EGG) && obj.corpsenm !== undefined ? MONSTER_LIST[obj.corpsenm] : null
  if (fptr && (obj.otyp === O.CORPSE || obj.otyp === O.EGG) && (fptr.name === 'cockatrice' || fptr.name === 'chickatrice') &&
    !(mon.monsterClass.resistances & MonsterResistance.MR_STONE)) return POISON
  if (!carni && !herbi) return obj.cursed ? UNDEF : APPORT
  const starving = !!mon.edog?.mhpmaxPenalty
  switch (obj.otyp) {
    case O.TRIPE_RATION:
    case O.MEATBALL:
    case O.MEAT_RING:
    case O.MEAT_STICK:
    case O.HUGE_CHUNK_OF_MEAT:
      return carni ? DOGFOOD : MANFOOD
    case O.EGG:
      return carni ? CADAVER : MANFOOD
    case O.CORPSE: {
      if (!fptr) return MANFOOD
      const old = obj.age + 50 <= g.w.turn && fptr.name !== 'lizard' && fptr.name !== 'lichen'
      const acidic = (fptr.flags1 & MonsterFlags1.M1_ACID) !== 0 && !(mon.monsterClass.resistances & MonsterResistance.MR_ACID)
      const poisonous = (fptr.flags1 & MonsterFlags1.M1_POIS) !== 0 && !(mon.monsterClass.resistances & MonsterResistance.MR_POISON)
      if (old || acidic || poisonous) return POISON
      const vegan = fptr.symbol === 'F' || fptr.symbol === 'j' || fptr.symbol === 'b' || fptr.symbol === 'P'
      if (vegan) return herbi ? CADAVER : MANFOOD
      if (humanoid(mon.monsterClass) && fptr.symbol === mon.monsterClass.symbol) return starving && carni ? ACCFOOD : TABU
      return carni ? CADAVER : MANFOOD
    }
    case O.CLOVE_OF_GARLIC:
      return herbi || starving ? ACCFOOD : MANFOOD
    case O.TIN:
      return (mon.monsterClass.flags1 & MonsterFlags1.M1_METALLIVORE) ? ACCFOOD : MANFOOD
    case O.APPLE:
    case O.CARROT:
      return herbi ? DOGFOOD : starving ? ACCFOOD : MANFOOD
    case O.BANANA:
      return mon.monsterClass.symbol === 'Y' && herbi ? DOGFOOD : herbi || starving ? ACCFOOD : MANFOOD
    default:
      if (starving) return ACCFOOD
      return obj.otyp > O.SLIME_MOLD ? (carni ? ACCFOOD : MANFOOD) : herbi ? ACCFOOD : MANFOOD
  }
}

/* ------------------------------------------------------------------ */
/* making and taming pets                                              */
/* ------------------------------------------------------------------ */

function initedog(g: GameEngine, mon: GameMonster): void {
  mon.mtame = isDomestic(mon) ? 10 : 5
  mon.disposition = MonsterDisposition.TAME
  mon.aiState = MonsterAIState.WANDERING
  mon.edog = {
    droptime: 0, dropdist: 10000, apport: 10, whistletime: 0, hungrytime: 1000 + g.w.turn,
    ogoal: { x: -1, y: -1 }, abuse: 0, revivals: 0, mhpmaxPenalty: 0, killedByU: false
  }
}

/** dog.c make_familiar() without a figurine (the spell): the role's pet kind a third of the time, else anything */
export function makeFamiliar(g: GameEngine, x: number, y: number): GameMonster | null {
  let mon: GameMonster | null = null
  for (let tries = 10; tries > 0 && !mon; tries--) {
    const spot = g.nearbyFree({ x, y })
    if (!spot) break
    const mndx = !g.rng.rn2(3) ? pm(petType(g)) : null
    mon = makemon(g.rng, mndx, spot.x, spot.y, g.level, g.heroForMonsters(), g.w.turn)
  }
  if (!mon) {
    g.pline('There seems to be nothing available for a familiar.')
    return null
  }
  initedog(g, mon)
  mon.aiState = MonsterAIState.WANDERING
  g.updateVision()
  return mon
}

/** dog.c pet_type() */
function petType(g: GameEngine): string {
  const role = g.w.hero.player.role
  const petByRole: Record<string, string> = { Caveman: 'little dog', Samurai: 'little dog', Wizard: 'kitten', Knight: 'pony', Ranger: 'little dog' }
  // the pettype option, when the role has no pet of its own
  const preferred = g.options.pettype
  return petByRole[role] ?? (preferred === 'cat' ? 'kitten' : preferred === 'dog' ? 'little dog' : g.rng.rn2(2) ? 'kitten' : 'little dog')
}

/**
 * dog.c mon_catchup_elapsed_time(): a monster left behind on a level catches
 * up on the turns the hero was away; pets grow less tame and may go wild.
 */
export function monCatchup(g: GameEngine, mon: GameMonster, imv: number): void {
  if (imv <= 0) return
  // might stop being afraid, blind or frozen (left at 1 for movemon() to finish)
  if (mon.mblindedTimer) mon.mblindedTimer = imv >= mon.mblindedTimer ? 1 : mon.mblindedTimer - imv
  if (mon.frozenTimer) mon.frozenTimer = imv >= mon.frozenTimer ? 1 : mon.frozenTimer - imv
  if (mon.fleeTimer) mon.fleeTimer = imv >= mon.fleeTimer ? 1 : mon.fleeTimer - imv
  if (mon.meating) mon.meating = imv > mon.meating ? 0 : mon.meating - imv
  if (mon.specUsed) mon.specUsed = imv > mon.specUsed ? 0 : mon.specUsed - imv
  // less tame for every 150 turns apart
  if (mon.mtame) {
    const wilder = Math.floor((imv + 75) / 150)
    if (mon.mtame > wilder) mon.mtame -= wilder
    else if (mon.mtame > g.rng.rn2(Math.max(1, wilder))) goWild(mon, false)
    else goWild(mon, true)
  }
  // a pet that would have starved goes wild instead
  if (mon.mtame && mon.edog && !mon.isminion && (carnivorous(mon) || herbivorous(mon))) {
    const e = mon.edog
    if ((g.w.turn > e.hungrytime + 500 && mon.currentHP < 3) || g.w.turn > e.hungrytime + 750) goWild(mon, true)
  }
  // lost hit points come back
  const heal = (mon.monsterClass.flags1 & 0x00800000 /* M1_REGEN */) ? imv : Math.floor(imv / 20)
  mon.currentHP = Math.min(mon.maxHP, mon.currentHP + heal)
}

/** no longer tame: peaceful, or hostile */
function goWild(mon: GameMonster, hostile: boolean): void {
  mon.mtame = 0
  mon.edog = undefined
  mon.mleashed = false
  mon.disposition = hostile ? MonsterDisposition.HOSTILE : MonsterDisposition.PEACEFUL
}

/** dogmove.c dog_move() for the steed: it eats (or picks up) what lies beneath you, and conflict may throw you */
export function steedMove(g: GameEngine, mon: GameMonster): void {
  if (!mon.edog) return
  if (dogHunger(g, mon)) return
  if (g.hasIntrinsic('conflict') && !g.resistRing(mon)) {
    dismountSteed(g, 'thrown')
    return
  }
  if (mon.aiState !== MonsterAIState.SLEEPING && !mon.frozenTimer) dogInvent(g, mon, 1)
}

/** dog.c makedog(): the starting pet */
export function makedog(g: GameEngine): GameMonster | null {
  if (g.options.pettype === 'none') return null
  const role = g.w.hero.player.role
  const name = petType(g)
  // the dogname, catname and horsename options, or the roles' traditional dog names
  let petname = name === 'little dog' ? g.options.dogname : name === 'pony' ? g.options.horsename : g.options.catname
  if (!petname && name === 'little dog') {
    const DOGNAMES: Record<string, string> = { Caveman: 'Slasher', Samurai: 'Hachi', Barbarian: 'Idefix', Ranger: 'Sirius' }
    petname = DOGNAMES[role] ?? ''
  }
  const spot = g.nearbyFree(g.heroPos)
  if (!spot) return null
  const mon = makemon(g.rng, pm(name), spot.x, spot.y, g.level, g.heroForMonsters(), g.w.turn, { noInventory: true, peaceful: true })
  if (!mon) return null
  // horses already wear a saddle
  if (name === 'pony') {
    const saddle = g.newObject(ObjectType.SADDLE, false)
    saddle.cursed = saddle.blessed = false
    saddle.bknown = saddle.rknown = true
    mon.minvent = [...(mon.minvent ?? []), saddle]
    mon.wornOids = [...(mon.wornOids ?? []), saddle.oid]
  }
  if (petname) mon.name = petname
  initedog(g, mon)
  return mon
}

/** dog.c tamedog(): try to tame a monster (food thrown at it, magic) */
export function tamedog(g: GameEngine, mon: GameMonster, food: ItemInstance | null): boolean {
  const m = mon.monsterClass
  // the Wizard, Medusa and the quest nemeses aren't even made peaceful
  if (m.name === 'Wizard of Yendor' || m.name === 'Medusa' || m.flags3 & MonsterFlags3.M3_WANTSARTI) return false
  // worst case, at least it'll be peaceful
  if (!mon.mtame) mon.disposition = MonsterDisposition.PEACEFUL
  // dogs howl at the full moon rather than come to heel
  if (!mon.mtame && g.moonphase === 4 /* FULL_MOON */ && night() && g.rng.rn2(6) && food && m.symbol === 'd') return false
  mon.fleeing = false
  mon.fleeTimer = 0
  if (mon.mtame) {
    // feeding a pet
    if (food && dogfood(g, mon, food) <= ACCFOOD) {
      dogEat(g, mon, food, mon.position.x, mon.position.y, false)
      return true
    }
    return false
  }
  // dothrow.c: only domestic animals are tamed by food
  if (food && !isDomestic(mon)) return false
  // monsters with conflicting structures cannot be tamed
  const human = (m.flags2 & MonsterFlags2.M2_HUMAN) !== 0
  const demon = (m.flags2 & MonsterFlags2.M2_DEMON) !== 0
  if ((mon.frozenTimer ?? 0) > 0 || mon.isshk || mon.isgd || mon.ispriest || mon.isminion || (m.flags3 & MonsterFlags3.M3_COVETOUS) ||
    human || (demon && !g.heroIsDemon()) || (food && dogfood(g, mon, food) >= MANFOOD)) return false
  if (m.name === questLeaderName(g)) return false
  initedog(g, mon)
  if (food && dogfood(g, mon, food) <= ACCFOOD) dogEat(g, mon, food, mon.position.x, mon.position.y, false)
  if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} looks friendly.`)
  return true
}

/** dog.c abuse_dog(): the hero hit their pet */
export function abuseDog(g: GameEngine, mon: GameMonster): void {
  if (!mon.mtame) return
  if (g.w.hero.player.attributes.charisma < 15) mon.mtame--
  else mon.mtame = Math.max(0, mon.mtame - 1)
  if (mon.edog) mon.edog.abuse++
  if (!mon.mtame) {
    mon.disposition = g.rng.rn2(2) ? MonsterDisposition.HOSTILE : MonsterDisposition.PEACEFUL
    mon.edog = undefined
    if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} ${mon.disposition === MonsterDisposition.HOSTILE ? 'turns on you' : 'is no longer your pet'}!`)
  } else if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} ${mon.monsterClass.symbol === 'd' ? 'yelps' : mon.monsterClass.symbol === 'f' ? 'yowls' : 'whimpers'}!`)
}

/* ------------------------------------------------------------------ */
/* eating                                                              */
/* ------------------------------------------------------------------ */

/** dogmove.c dog_nutrition() + dog_eat() */
function dogEat(g: GameEngine, mon: GameMonster, obj: ItemInstance, x: number, y: number, fromFloor: boolean): void {
  const def = objDef(obj.otyp)
  let nutrit: number
  if (obj.otyp === O.CORPSE && obj.corpsenm !== undefined) {
    const f = MONSTER_LIST[obj.corpsenm]
    mon.meating = 3 + (f.corpseWeight >> 6)
    nutrit = f.nutrition
  } else {
    mon.meating = def.delay ?? 1
    nutrit = def.nutrition ?? 0
  }
  const mult = [8, 6, 5, 4, 3, 2][Math.min(5, Math.max(0, mon.monsterClass.size))]
  nutrit *= mult
  if (mon.edog) {
    if (mon.edog.hungrytime < g.w.turn) mon.edog.hungrytime = g.w.turn
    mon.edog.hungrytime += nutrit
    if (mon.edog.mhpmaxPenalty) {
      mon.maxHP += mon.edog.mhpmaxPenalty
      mon.edog.mhpmaxPenalty = 0
      mon.confusedTimer = 0
    }
  }
  // a reward if it's DOGFOOD that the hero dropped or threw
  if (mon.edog && obj.fromHero && dogfood(g, mon, obj) === DOGFOOD) {
    mon.edog.apport += Math.floor(200 / Math.max(1, mon.edog.dropdist + g.w.turn - mon.edog.droptime))
  }
  if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} ${mon.edog?.mhpmaxPenalty ? 'devours' : 'eats'} ${g.itemName({ ...obj, quan: 1 })}.`)
  if (fromFloor) {
    if (obj.quan > 1) obj.quan--
    else g.level.removeObject(obj, x, y)
  }
  // dogmove.c dog_eat(): unpaid food the hero threw is the hero's to pay for
  if (obj.unpaid) {
    const price = getCost(g, obj, null)
    g.pline(`That ${xname({ ...obj, quan: 1 }, g.w.knowledge)} will cost you ${price} zorkmid${price === 1 ? '' : 's'}.`)
    billUsedUp(g, obj, 1)
  }
  g.updateVision()
}

/** dogmove.c dog_hunger(): true if the pet starved */
function dogHunger(g: GameEngine, mon: GameMonster): boolean {
  const e = mon.edog
  if (!e) return false
  if (g.w.turn > e.hungrytime + 500) {
    if (!carnivorous(mon) && !herbivorous(mon)) {
      e.hungrytime = g.w.turn + 500
    } else if (!e.mhpmaxPenalty) {
      const newmax = Math.floor(mon.maxHP / 3)
      mon.confusedTimer = 1000
      e.mhpmaxPenalty = mon.maxHP - newmax
      mon.maxHP = Math.max(1, newmax)
      if (mon.currentHP > mon.maxHP) mon.currentHP = mon.maxHP
      if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} is confused from hunger.`)
      else g.pline(`You feel worried about ${g.monName(mon)}.`)
      g.stopOccupation()
    } else if (g.w.turn > e.hungrytime + 750) {
      if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} starves.`)
      else g.pline('You feel sad for a moment.')
      g.killMonster(mon, false)
      return true
    }
  }
  return false
}

/* ------------------------------------------------------------------ */
/* fighting (mhitm.c)                                                  */
/* ------------------------------------------------------------------ */

const LITTLE_TO_BIG: Record<string, string> = {
  'little dog': 'dog', dog: 'large dog', kitten: 'housecat', housecat: 'large cat', pony: 'horse', horse: 'warhorse',
  'baby long worm': 'long worm', 'baby purple worm': 'purple worm', 'baby crocodile': 'crocodile', 'gnome': 'gnome lord',
  'gnome lord': 'gnome king', 'dwarf': 'dwarf lord', 'dwarf lord': 'dwarf king', 'hill orc': 'orc-captain',
  'kobold': 'large kobold', 'large kobold': 'kobold lord', 'jackal': 'jackal', soldier: 'sergeant', sergeant: 'lieutenant',
  lieutenant: 'captain', watchman: 'watch captain', 'mumak': 'mumak'
}

/** makemon.c grow_up(): a monster killed something and may level up */
export function growUp(g: GameEngine, mon: GameMonster, victim: GameMonster | null): void {
  const m = mon.monsterClass
  let hpThreshold = mon.level * 8
  if (!mon.level) hpThreshold = 4
  let levLimit = Math.floor((3 * m.level) / 2)
  const bigName = LITTLE_TO_BIG[m.name]
  const big = bigName ? MONSTER_LIST[pm(bigName)] : undefined
  if (big && big !== m && big.level > levLimit) levLimit = big.level
  let maxIncrease: number
  let curIncrease: number
  if (victim) {
    maxIncrease = g.rng.rnd(victim.level + 1)
    if (mon.maxHP + maxIncrease > hpThreshold + 1) maxIncrease = Math.max(hpThreshold + 1 - mon.maxHP, 0)
    curIncrease = maxIncrease > 1 ? g.rng.rn2(maxIncrease) : 0
  } else {
    // a wraith corpse or potion of gain level: always up a level
    maxIncrease = curIncrease = g.rng.rnd(8)
    hpThreshold = 0
    levLimit = 50
  }
  mon.maxHP += maxIncrease
  mon.currentHP += curIncrease
  if (mon.maxHP <= hpThreshold) return
  if (levLimit < 5) levLimit = 5
  else if (levLimit > 49) levLimit = 49
  mon.level++
  if (big && big !== m && mon.level >= big.level) {
    const seen = g.canSeeMonster(mon)
    const before = g.monName(mon, true)
    mon.monsterClass = big
    mon.mndx = pm(big.name)
    levLimit = mon.level
    if (seen) g.pline(`${before} grows up into ${/^[aeiou]/.test(big.name) ? 'an' : 'a'} ${big.name}.`)
  }
  if (mon.level > levLimit) {
    mon.level--
    if (mon.maxHP === hpThreshold + 1) mon.maxHP--
  }
  if (mon.currentHP > mon.maxHP) mon.currentHP = mon.maxHP
}

/* ------------------------------------------------------------------ */
/* movement (dogmove.c dog_move)                                      */
/* ------------------------------------------------------------------ */

const dist2 = (a: Point, b: Point) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2

/** One move for a pet; true if handled */
export function dogMove(g: GameEngine, mon: GameMonster): boolean {
  const L = g.level
  if (!mon.edog) return false
  if (dogHunger(g, mon)) return true
  if (mon.mtrapped) {
    const r = mintrap(g, mon)
    if (r) return true
  }
  const omx = mon.position.x
  const omy = mon.position.y
  const u = g.heroPos
  const udist = dist2({ x: omx, y: omy }, u)
  const hungry = g.w.turn >= mon.edog.hungrytime
  // dog_invent(): drop what it carries, or pick up what it stands on
  if (mon.aiState !== MonsterAIState.SLEEPING && !mon.frozenTimer && dogInvent(g, mon, udist)) return true
  // eat food it is standing on
  if (hungry || mon.edog.mhpmaxPenalty) {
    const food = L.objectsAt(omx, omy).find(o => dogfood(g, mon, o) <= (mon.edog!.mhpmaxPenalty ? ACCFOOD : CADAVER))
    if (food) {
      dogEat(g, mon, food, omx, omy, true)
      return true
    }
  }
  // fight adjacent hostiles (dog_move "kill" loop)
  for (let dx = -1; dx <= 1; dx++)
    for (let dy = -1; dy <= 1; dy++) {
      if (!dx && !dy) continue
      const x = omx + dx
      const y = omy + dy
      const m2 = monsterManager.getMonsterAt(x, y, L.key)
      if (!m2 || m2.mtame || m2.currentHP <= 0) continue
      const md = m2.monsterClass
      const mc = mon.monsterClass
      // dog_move(): what a pet won't attack
      if (m2.level >= mon.level + 2 ||
        (md.name === 'floating eye' && g.rng.rn2(10) && mon.mcansee !== false && !(mc.flags1 & MonsterFlags1.M1_NOEYES) && m2.mcansee !== false &&
          ((mc.flags1 & MonsterFlags1.M1_SEE_INVIS) || !m2.minvis)) ||
        (md.name === 'gelatinous cube' && g.rng.rn2(10)) ||
        MonFight.maxPassiveDmg(m2, mon) >= mon.currentHP ||
        ((mon.currentHP * 4 < mon.maxHP || md.sound === MonsterSound.MS_GUARDIAN || md.sound === MonsterSound.MS_LEADER) && m2.disposition === MonsterDisposition.PEACEFUL && !g.hasIntrinsic('conflict')) ||
        (MonFight.touchPetrifies(md) && !(mc.resistances & MonsterResistance.MR_STONE))) continue
      const res = MonFight.mattackm(g, mon, m2)
      if (res & MonFight.MM_AGR_DIED) return true
      if ((res & MonFight.MM_HIT) && !(res & MonFight.MM_DEF_DIED) && g.rng.rn2(4) && m2.mlstmv !== g.w.turn &&
        !g.onscary(omx, omy, m2) && Math.max(Math.abs(m2.position.x - omx), Math.abs(m2.position.y - omy)) <= 1) {
        // the victim fights back
        MonFight.mattackm(g, m2, mon)
      }
      return true
    }
  // dog_move(): ranged attacks at the best target in line
  {
    const hungryPet = g.w.turn > mon.edog.hungrytime + 300
    const mtarg = MonFight.bestTarget(g, mon)
    if (mtarg && mtarg !== 'hero' && (!hungryPet || !g.rng.rn2(5))) {
      const st = MonFight.mattackm(g, mon, mtarg)
      if (st & MonFight.MM_AGR_DIED) return true
      if ((st & MonFight.MM_HIT) && !(st & MonFight.MM_DEF_DIED) && g.rng.rn2(4) && mtarg.mcansee !== false && !(mtarg.monsterClass.flags1 & MonsterFlags1.M1_NOEYES)) {
        MonFight.mattackm(g, mtarg, mon)
        if (mon.currentHP <= 0) return true
      }
    }
  }
  // choose a goal: food nearby, otherwise the hero
  let goal: Point = u
  let appr = udist >= 9 ? 1 : mon.fleeing ? -1 : 0
  if (udist > 1 && (L.at(u.x, u.y).typ !== Terrain.ROOM || !g.rng.rn2(4))) appr = 1
  let best = CADAVER + 1
  if (hungry || !g.rng.rn2(3)) {
    for (let x = omx - 5; x <= omx + 5; x++)
      for (let y = omy - 5; y <= omy + 5; y++) {
        if (!L.isOk(x, y)) continue
        for (const o of L.objectsAt(x, y)) {
          const v = dogfood(g, mon, o)
          if (v < best && (hungry || v === DOGFOOD) && g.clearPath(omx, omy, x, y) && !L.shopAt(x, y)) {
            best = v
            goal = { x, y }
            appr = 1
          }
        }
      }
  }
  // dog_goal(): things worth fetching
  if (goal === u && !droppables(mon).length && mon.edog.apport > 0) {
    let bestD = Infinity
    for (let x = omx - 5; x <= omx + 5; x++)
      for (let y = omy - 5; y <= omy + 5; y++) {
        if (!L.isOk(x, y) || (x === omx && y === omy)) continue
        const o = L.objectsAt(x, y).find(it => !NOFETCH.includes(objDef(it.otyp).objectClass) && !it.cursed && canCarry(mon, it) > 0)
        if (!o || !g.clearPath(omx, omy, x, y)) continue
        if (g.rng.rn2(20) < mon.edog.apport + 3 && (g.rng.rn2(Math.max(1, udist)) || !g.rng.rn2(mon.edog.apport))) {
          const d = dist2({ x: omx, y: omy }, { x, y })
          if (d < bestD) {
            bestD = d
            goal = { x, y }
            appr = 1
          }
        }
      }
  }
  // a leashed pet stays close
  // don't wander too far from the hero
  if (goal === u && udist > 64) appr = 1
  // pick a square
  let nix = omx
  let niy = omy
  let bestD = dist2({ x: omx, y: omy }, goal)
  let chcnt = 0
  for (let dx = -1; dx <= 1; dx++)
    for (let dy = -1; dy <= 1; dy++) {
      if (!dx && !dy) continue
      const x = omx + dx
      const y = omy + dy
      if (!canPetEnter(g, mon, x, y)) continue
      if (mon.mleashed && dist2({ x, y }, u) > 4) continue
      // cursed objects on a square: the pet only moves there reluctantly
      if (L.objectsAt(x, y).some(o => o.cursed) && g.rng.rn2(4)) continue
      const d = dist2({ x, y }, goal)
      if (appr === 1 ? d < bestD : appr === -1 ? d > bestD : !g.rng.rn2(++chcnt)) {
        bestD = d
        nix = x
        niy = y
      }
    }
  if (nix === omx && niy === omy) return true
  monsterManager.moveMonster(mon.id, { x: nix, y: niy, z: L.key })
  if (mintrap(g, mon) === 2) return true
  g.updateVision()
  return true
}

/** objects a pet never fetches */
const NOFETCH = [ObjectClass.BALL_CLASS, ObjectClass.CHAIN_CLASS, ObjectClass.ROCK_CLASS]

/** dogmove.c droppables(): what the pet carries and would drop */
export function droppables(mon: GameMonster): ItemInstance[] {
  const worn = new Set(mon.wornOids ?? [])
  const isDigger = (mon.monsterClass.flags1 & MonsterFlags1.M1_NEEDPICK) !== 0
  let keptPick = false
  return (mon.minvent ?? []).filter(o => {
    if (o.oid === mon.mwOid || worn.has(o.oid)) return false
    if (isDigger && !keptPick && (o.otyp === O.PICK_AXE || o.otyp === O.DWARVISH_MATTOCK)) {
      keptPick = true
      return false
    }
    return true
  })
}

/** mon.c max_mon_load() */
function maxMonLoad(mon: GameMonster): number {
  const m = mon.monsterClass
  let maxload = m.corpseWeight ? Math.floor((1000 * m.corpseWeight) / 1450) : Math.floor((1000 * m.size) / 2)
  if (!(m.flags2 & MonsterFlags2.M2_STRONG)) maxload = Math.floor(maxload / 2)
  return Math.max(1, maxload)
}

/** mon.c can_carry(): how many of obj the monster can take */
export function canCarry(mon: GameMonster, obj: ItemInstance): number {
  const m = mon.monsterClass
  if (mon.isshk) return obj.quan
  if (mon.ridden) return 0
  if (m.flags1 & MonsterFlags1.M1_NOTAKE) return 0
  if (obj.otyp === O.CORPSE && obj.corpsenm !== undefined && ['cockatrice', 'chickatrice'].includes(MONSTER_LIST[obj.corpsenm].name) && !(m.resistances & MonsterResistance.MR_STONE)) return 0
  if ((obj.otyp === O.BOULDER || obj.otyp === O.STATUE) && !(m.flags2 & MonsterFlags2.M2_ROCKTHROW)) return 0
  // nohands monsters carry a single item in their mouth
  if (m.flags1 & MonsterFlags1.M1_NOHANDS && (mon.minvent ?? []).length) return 0
  const load = (mon.minvent ?? []).reduce((s, o) => s + weight(o), 0)
  const per = Math.max(1, weight({ ...obj, quan: 1 }))
  const room = maxMonLoad(mon) - load
  if (room < per) return 0
  return Math.min(obj.quan, Math.floor(room / per))
}

/** dogmove.c dog_invent(); true if the pet's move is used up */
function dogInvent(g: GameEngine, mon: GameMonster, udist: number): boolean {
  const L = g.level
  const e = mon.edog!
  const { x: omx, y: omy } = mon.position
  const drop = droppables(mon)
  if (drop.length) {
    if (!g.rng.rn2(udist + 1) || !g.rng.rn2(Math.max(1, e.apport))) {
      if (g.rng.rn2(10) < e.apport) {
        // relobj(): drop it all
        const seen = g.canSeeMonster(mon)
        for (const o of drop) {
          mon.minvent = (mon.minvent ?? []).filter(i => i !== o)
          L.placeObject(o, omx, omy)
          if (seen) g.pline(`${g.monName(mon, true)} drops ${g.itemName(o)}.`)
        }
        if (e.apport > 1) e.apport--
        e.dropdist = udist
        e.droptime = g.w.turn
        g.updateVision()
      }
    }
    return false
  }
  const pile = L.objectsAt(omx, omy)
  const obj = pile[pile.length - 1]
  if (!obj || NOFETCH.includes(objDef(obj.otyp).objectClass)) return false
  const edible = dogfood(g, mon, obj)
  if (edible <= CADAVER || (e.mhpmaxPenalty && edible === ACCFOOD)) {
    dogEat(g, mon, obj, omx, omy, true)
    return true
  }
  const carryamt = canCarry(mon, obj)
  if (carryamt > 0 && !obj.cursed && g.rng.rn2(20) < e.apport + 3) {
    if (g.rng.rn2(Math.max(1, udist)) || !g.rng.rn2(Math.max(1, e.apport))) {
      let take = obj
      if (carryamt < obj.quan) {
        obj.quan -= carryamt
        take = { ...obj, oid: allocOid(), quan: carryamt }
      } else L.removeObject(obj, omx, omy)
      if (g.cansee(omx, omy) && g.options.verbose) g.pline(`${g.monName(mon, true)} picks up ${g.itemName(take)}.`)
      mpickobj(mon, take)
      if (mon.monsterClass.attacks.some(a => a.attackType === AT.AT_WEAP)) monWieldItem(g, mon)
      mDowear(g, mon, false)
      g.updateVision()
    }
  }
  return false
}

function canPetEnter(g: GameEngine, mon: GameMonster, x: number, y: number): boolean {
  const L = g.level
  if (!L.isOk(x, y) || !L.isPassable(x, y)) return false
  if (x === g.heroPos.x && y === g.heroPos.y) return false
  if (monsterManager.getMonsterAt(x, y, L.key)) return false
  const { x: ox, y: oy } = mon.position
  if (x !== ox && y !== oy && (L.isDoorBlockingDiagonal(x, y) || L.isDoorBlockingDiagonal(ox, oy))) return false
  if (L.boulderAt(x, y)) return false
  const typ = L.at(x, y).typ
  const fly = (mon.monsterClass.flags1 & MonsterFlags1.M1_FLY) !== 0
  const swim = (mon.monsterClass.flags1 & (MonsterFlags1.M1_SWIM | MonsterFlags1.M1_AMPHIBIOUS)) !== 0
  if (IS_POOL(typ) && !fly && !swim) return false
  if (IS_LAVA(typ) && !fly) return false
  const t = L.trapAt(x, y)
  if (t && (t.tseen ? g.rng.rn2(40) : monsterAvoidsTrap(mon, t, !!L.flags.sokoban))) return false
  return true
}

/* ------------------------------------------------------------------ */
/* sounds.c domonnoise()                                               */
/* ------------------------------------------------------------------ */

export function domonnoise(g: GameEngine, mon: GameMonster): void {
  const m = mon.monsterClass
  const Mon = g.monName(mon, true)
  const hungry = mon.edog && g.w.turn > mon.edog.hungrytime
  const asleep = mon.aiState === MonsterAIState.SLEEPING || (mon.frozenTimer ?? 0) > 0
  if (asleep) {
    g.pline(`${Mon} seems not to notice you.`)
    return
  }
  switch (m.sound) {
    case MonsterSound.MS_BARK:
      g.pline(`${Mon} ${mon.mtame ? (hungry ? 'whines' : mon.mtame > 13 ? 'yips' : 'barks') : mon.disposition === MonsterDisposition.HOSTILE ? 'growls' : 'barks'}.`)
      break
    case MonsterSound.MS_MEW:
      g.pline(`${Mon} ${mon.mtame ? (hungry ? 'yowls' : mon.mtame > 13 ? 'purrs' : 'mews') : mon.disposition === MonsterDisposition.HOSTILE ? 'hisses' : 'mews'}.`)
      break
    case MonsterSound.MS_NEIGH:
      g.pline(`${Mon} ${mon.mtame ? (hungry ? 'whinnies' : 'neighs') : mon.disposition === MonsterDisposition.HOSTILE ? 'snorts' : 'neighs'}.`)
      break
    case MonsterSound.MS_GROWL: g.pline(`${Mon} ${mon.disposition === MonsterDisposition.HOSTILE ? 'growls' : 'snarls'}!`); break
    case MonsterSound.MS_ROAR: g.pline(`${Mon} roars!`); break
    case MonsterSound.MS_HISS: g.pline(`${Mon} hisses!`); break
    case MonsterSound.MS_BUZZ: g.pline(`${Mon} buzzes${mon.disposition === MonsterDisposition.HOSTILE ? ' angrily' : ''}.`); break
    case MonsterSound.MS_SQEEK: g.pline(`${Mon} squeaks.`); break
    case MonsterSound.MS_SQAWK: g.pline(`${Mon} squawks.`); break
    case MonsterSound.MS_GRUNT: g.pline(`${Mon} grunts.`); break
    case MonsterSound.MS_WAIL: g.pline(`${Mon} wails mournfully.`); break
    case MonsterSound.MS_GURGLE: g.pline(`${Mon} gurgles.`); break
    case MonsterSound.MS_BURBLE: g.pline(`${Mon} burbles.`); break
    case MonsterSound.MS_SHRIEK: g.pline(`${Mon} shrieks.`); break
    case MonsterSound.MS_LAUGH: g.pline(`${Mon} ${['giggles', 'chuckles', 'snickers', 'laughs'][g.rng.rn2(4)]}.`); break
    case MonsterSound.MS_MUMBLE: g.pline(`${Mon} mumbles incomprehensibly.`); break
    case MonsterSound.MS_HUMANOID:
      if (mon.disposition === MonsterDisposition.HOSTILE) g.pline(`${Mon} threatens you.`)
      else if (mon.mtame && hungry) g.pline(`${Mon} complains about the food.`)
      else g.pline(`${Mon} ${['talks about spellcraft', 'discusses dungeon exploration', 'talks about the weather'][g.rng.rn2(3)]}.`)
      break
    case MonsterSound.MS_SEDUCE: g.pline(`${Mon} murmurs sweet nothings.`); break
    case MonsterSound.MS_ORACLE: g.pline(`${Mon} speaks: "Wouldst thou consult the Oracle?  #chat with me, for a fee."`); break
    case MonsterSound.MS_DJINNI: g.pline(`${Mon} says "I am free!"`); break
    case MonsterSound.MS_BRIBE:
    case MonsterSound.MS_CUSS:
      if (m.sound === MonsterSound.MS_BRIBE && mon.disposition === MonsterDisposition.PEACEFUL && !mon.mtame) demonTalk(g, mon)
      else if (mon.disposition === MonsterDisposition.HOSTILE) cuss(g, mon)
      else if (mon.monsterClass.flags2 & MonsterFlags2.M2_MINION && mon.monsterClass.alignment > 0) g.pline('"It\'s not too late."')
      else g.pline('"We\'re all doomed."')
      break
    case MonsterSound.MS_SILENT:
    default:
      g.pline(`${Mon} doesn't seem to want to talk.`)
  }
}

export { MonsterDisposition }

/** dog.c wary_dog(): a pet back from the dead (or life-saved) may not trust you */
export function waryDog(g: GameEngine, mon: GameMonster, wasDead: boolean): void {
  mon.meating = 0
  if (!mon.mtame) return
  const e = !mon.isminion ? mon.edog : undefined
  if (e && e.mhpmaxPenalty) {
    mon.maxHP += e.mhpmaxPenalty
    mon.currentHP += e.mhpmaxPenalty
    e.mhpmaxPenalty = 0
  }
  let peaceful = mon.disposition === MonsterDisposition.PEACEFUL
  if (e && (e.killedByU || e.abuse > 2)) {
    mon.mtame = 0
    peaceful = e.abuse >= 0 && e.abuse < 10 && !g.rng.rn2(e.abuse + 1)
    if (!wasDead && g.cansee(mon.position.x, mon.position.y)) {
      g.pline(mon.monsterClass.flags1 & MonsterFlags1.M1_NOEYES ? `${g.monName(mon, true)} avoids your gaze.` : `${g.monName(mon, true)} ${peaceful ? 'seems unable' : 'refuses'} to look you in the eye.`)
    }
  } else {
    // chance it goes wild anyway - Pet Sematary
    mon.mtame = g.rng.rn2(mon.mtame + 1)
    if (!mon.mtame) peaceful = !!g.rng.rn2(2)
  }
  if (!mon.mtame) {
    mon.disposition = peaceful ? MonsterDisposition.PEACEFUL : MonsterDisposition.HOSTILE
    mon.edog = undefined
    if (!wasDead && g.canSpotMonster(mon)) g.pline(`${g.monName(mon, true)} ${peaceful ? 'is no longer tame' : 'has become feral'}.`)
    if (mon.mleashed) mon.mleashed = false
    if (mon.ridden) dismountSteed(g, 'thrown')
  } else if (e) {
    e.revivals++
    e.killedByU = false
    e.abuse = 0
    if (wasDead || e.hungrytime < g.w.turn + 500) e.hungrytime = g.w.turn + 500
    if (wasDead) {
      e.droptime = 0
      e.dropdist = 10000
      e.whistletime = 0
      e.apport = 5
    }
  }
}
