// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Monster possessions - ports of NetHack 3.6.7:
 *   makemon.c  m_initweap(), m_initinv(), m_initthrow(), mongets(), mkmonmoney()
 *   muse.c     rnd_defensive_item(), rnd_offensive_item(), rnd_misc_item()
 *   weapon.c   select_hwep(), select_rwep(), mon_wield_item()
 *   worn.c     m_dowear() / find_mac()
 *   steal.c    mpickobj(), relobj()
 *   monmove.c  mpickstuff() and the "likes" tests (likes_gold, likes_objs, ...)
 */

import type { GameEngine } from '../GameEngine'
import type { GameMonster } from '../../types/gameMonster'
import type { MonsterClassData } from '../../types/monsters'
import type { LevelRef } from './MonsterGen'
import { MonsterFlags1, MonsterFlags2, MonsterAttackType as AT, GenerationFlags, MonsterSound } from '../../data/generated/nethackConstants'
import { ObjectClass, ArmorType, ObjectMaterial } from '../../types/objects'
import { ObjectType, objDef, mksobj, type ItemInstance } from '../items/Items'
import { MONSTER_LIST } from '../../data/monsters'

const O = ObjectType

/* ------------------------------------------------------------------ */
/* monster data predicates (mondata.h)                                 */
/* ------------------------------------------------------------------ */

const f1 = (m: MonsterClassData, f: number) => (m.flags1 & f) !== 0
const f2 = (m: MonsterClassData, f: number) => (m.flags2 & f) !== 0
export const isAnimal = (m: MonsterClassData) => f1(m, MonsterFlags1.M1_ANIMAL)
export const mindless = (m: MonsterClassData) => f1(m, MonsterFlags1.M1_MINDLESS)
export const humanoid = (m: MonsterClassData) => f1(m, MonsterFlags1.M1_HUMANOID)
export const nohands = (m: MonsterClassData) => f1(m, MonsterFlags1.M1_NOHANDS)
export const nolimbs = (m: MonsterClassData) => f1(m, MonsterFlags1.M1_NOLIMBS)
export const slithy = (m: MonsterClassData) => f1(m, MonsterFlags1.M1_SLITHY)
export const strongmonst = (m: MonsterClassData) => f2(m, MonsterFlags2.M2_STRONG)
export const isLord = (m: MonsterClassData) => f2(m, MonsterFlags2.M2_LORD)
export const isPrince = (m: MonsterClassData) => f2(m, MonsterFlags2.M2_PRINCE)
export const extraNasty = (m: MonsterClassData) => f2(m, MonsterFlags2.M2_NASTY)
export const likesGold = (m: MonsterClassData) => f2(m, MonsterFlags2.M2_GREEDY)
export const likesGems = (m: MonsterClassData) => f2(m, MonsterFlags2.M2_JEWELS)
export const likesObjs = (m: MonsterClassData) => f2(m, MonsterFlags2.M2_COLLECT) || isArmed(m)
export const likesMagic = (m: MonsterClassData) => f2(m, MonsterFlags2.M2_MAGIC)
export const isMercenary = (m: MonsterClassData) => f2(m, MonsterFlags2.M2_MERC)
export const isElf = (m: MonsterClassData) => f2(m, MonsterFlags2.M2_ELF)
export const isDwarf = (m: MonsterClassData) => f2(m, MonsterFlags2.M2_DWARF)
export const isDemon = (m: MonsterClassData) => f2(m, MonsterFlags2.M2_DEMON)
export const isGiant = (m: MonsterClassData) => f2(m, MonsterFlags2.M2_GIANT)
export const throwsRocks = (m: MonsterClassData) => f2(m, MonsterFlags2.M2_ROCKTHROW)
export const isArmed = (m: MonsterClassData) => m.attacks.some(a => a.attackType === AT.AT_WEAP)
export const verysmall = (m: MonsterClassData) => m.size < 1
export const bigmonst = (m: MonsterClassData) => m.size >= 3
const isWhirly = (m: MonsterClassData) => m.symbol === 'v'
const noncorporeal = (m: MonsterClassData) => m.symbol === ' '
const sliparm = (m: MonsterClassData) => isWhirly(m) || m.size <= 1 || noncorporeal(m)
const breakarm = (m: MonsterClassData) => (bigmonst(m) || (m.size > 1 && !humanoid(m)) || m.name === 'marilith' || m.name === 'winged gargoyle') && !sliparm(m)
export const cantweararm = (m: MonsterClassData) => breakarm(m) || sliparm(m)
const hasHorns = (m: MonsterClassData) => ['horned devil', 'minotaur', 'Asmodeus', 'balrog', 'ki-rin', 'white unicorn', 'gray unicorn', 'black unicorn'].includes(m.name) || m.symbol === 'u'

const pm = (name: string) => MONSTER_LIST.findIndex(m => m.name === name)

/* ------------------------------------------------------------------ */
/* giving things to monsters                                           */
/* ------------------------------------------------------------------ */

/** steal.c mpickobj(): put an object into a monster's inventory (gold merges) */
export function mpickobj(mon: GameMonster, obj: ItemInstance): void {
  mon.minvent = mon.minvent ?? []
  if (obj.otyp === O.GOLD_PIECE) {
    const gold = mon.minvent.find(o => o.otyp === O.GOLD_PIECE)
    if (gold) {
      gold.quan += obj.quan
      return
    }
  }
  const same = mon.minvent.find(o => o.otyp === obj.otyp && objDef(o.otyp).mergeable && o.spe === obj.spe &&
    o.blessed === obj.blessed && o.cursed === obj.cursed && o.corpsenm === obj.corpsenm && !!o.opoisoned === !!obj.opoisoned)
  if (same) same.quan += obj.quan
  else mon.minvent.push(obj)
}

function create(g: GameEngine, otyp: number): ItemInstance {
  return mksobj({ rng: g.rng, turn: g.w?.turn ?? 1, ulevel: g.w?.hero.player.level ?? 1, depth: g.w?.depth ?? 1 }, otyp, true)
}

/** makemon.c mongets(); returns the object (its spe for the armor bookkeeping) */
export function mongetsObj(g: GameEngine, mon: GameMonster, otyp: number): ItemInstance | null {
  if (!otyp) return null
  const otmp = create(g, otyp)
  const m = mon.monsterClass
  if (m.symbol === '&') {
    if (otmp.blessed) {
      otmp.blessed = false
      otmp.cursed = true
    }
  } else if (f2(m, MonsterFlags2.M2_MINION) && m.alignment > 0) {
    otmp.cursed = false
    if (otmp.spe < 0) otmp.spe = 0
    otmp.erodeproof = true
  }
  if (isPrince(m)) {
    const cls = objDef(otmp.otyp).objectClass
    if (cls === ObjectClass.WEAPON_CLASS && otmp.spe < 1) otmp.spe = 1
    else if (cls === ObjectClass.ARMOR_CLASS && otmp.spe < 0) otmp.spe = 0
  }
  mpickobj(mon, otmp)
  return otmp
}

const mongets = (g: GameEngine, mon: GameMonster, otyp: number) => mongetsObj(g, mon, otyp)?.spe ?? 0

/** makemon.c m_initthrow() */
function mInitThrow(g: GameEngine, mon: GameMonster, otyp: number, oquan: number): void {
  const otmp = create(g, otyp)
  otmp.quan = g.rng.rn1(oquan, 3)
  if (otyp === O.ORCISH_ARROW) otmp.opoisoned = true
  mpickobj(mon, otmp)
}

/** makemon.c mkmonmoney() */
export function mkmonmoney(g: GameEngine, mon: GameMonster, amount: number): void {
  const gold = create(g, O.GOLD_PIECE)
  gold.quan = amount
  mpickobj(mon, gold)
}

/* ------------------------------------------------------------------ */
/* muse.c random item choice                                           */
/* ------------------------------------------------------------------ */

const noItemUser = (mon: GameMonster) => {
  const m = mon.monsterClass
  return isAnimal(m) || m.attacks.some(a => a.attackType === AT.AT_EXPL) || mindless(m) || m.symbol === ' ' || m.symbol === 'K'
}

export function rndDefensiveItem(g: GameEngine, mon: GameMonster): number {
  if (noItemUser(mon)) return 0
  const difficulty = mon.monsterClass.difficulty
  let trycnt = 0
  for (;;) {
    switch (g.rng.rn2(8 + (difficulty > 3 ? 1 : 0) + (difficulty > 6 ? 1 : 0) + (difficulty > 8 ? 1 : 0))) {
      case 6:
      case 9:
        if (g.level?.flags.noteleport && ++trycnt < 2) continue
        if (!g.rng.rn2(3)) return O.WAN_TELEPORTATION
        return O.SCR_TELEPORTATION
      case 0:
      case 1:
        return O.SCR_TELEPORTATION
      case 8:
      case 10:
        if (!g.rng.rn2(3)) return O.WAN_CREATE_MONSTER
        return O.SCR_CREATE_MONSTER
      case 2:
        return O.SCR_CREATE_MONSTER
      case 3:
        return O.POT_HEALING
      case 4:
        return O.POT_EXTRA_HEALING
      case 5:
        return mon.monsterClass.name !== 'Pestilence' ? O.POT_FULL_HEALING : O.POT_SICKNESS
      case 7:
        if (mon.monsterClass.symbol === 'e' || mon.isshk || mon.isgd || mon.ispriest) return 0
        return O.WAN_DIGGING
    }
    return 0
  }
}

export function rndOffensiveItem(g: GameEngine, mon: GameMonster): number {
  if (noItemUser(mon)) return 0
  const difficulty = mon.monsterClass.difficulty
  if (difficulty > 7 && !g.rng.rn2(35)) return O.WAN_DEATH
  switch (g.rng.rn2(9 - (difficulty < 4 ? 1 : 0) + 4 * (difficulty > 6 ? 1 : 0))) {
    case 0: {
      const helmet = wornIn(mon, ArmorType.ARM_HELM)
      const m = mon.monsterClass
      if ((helmet && isMetallic(helmet)) || f1(m, MonsterFlags1.M1_AMORPHOUS) || f1(m, MonsterFlags1.M1_WALLWALK) || noncorporeal(m) || f1(m, MonsterFlags1.M1_UNSOLID)) return O.SCR_EARTH
      return O.WAN_STRIKING
    }
    case 1: return O.WAN_STRIKING
    case 2: return O.POT_ACID
    case 3: return O.POT_CONFUSION
    case 4: return O.POT_BLINDNESS
    case 5: return O.POT_SLEEPING
    case 6: return O.POT_PARALYSIS
    case 7:
    case 8: return O.WAN_MAGIC_MISSILE
    case 9: return O.WAN_SLEEP
    case 10: return O.WAN_FIRE
    case 11: return O.WAN_COLD
    case 12: return O.WAN_LIGHTNING
  }
  return 0
}

export function rndMiscItem(g: GameEngine, mon: GameMonster): number {
  if (noItemUser(mon)) return 0
  const m = mon.monsterClass
  if (m.difficulty < 6 && !g.rng.rn2(30)) return g.rng.rn2(6) ? O.POT_POLYMORPH : O.WAN_POLYMORPH
  if (!g.rng.rn2(40) && !(m.flags2 & MonsterFlags2.M2_UNDEAD)) return O.AMULET_OF_LIFE_SAVING
  switch (g.rng.rn2(3)) {
    case 0:
      if (mon.isgd) return 0
      return g.rng.rn2(6) ? O.POT_SPEED : O.WAN_SPEED_MONSTER
    case 1:
      if (mon.disposition !== -1 && !g.hasIntrinsic('see_invisible')) return 0
      return g.rng.rn2(6) ? O.POT_INVISIBILITY : O.WAN_MAKE_INVISIBLE
    case 2:
      return O.POT_GAIN_LEVEL
  }
  return 0
}

/* ------------------------------------------------------------------ */
/* makemon.c m_initweap / m_initinv                                    */
/* ------------------------------------------------------------------ */

function mInitWeap(g: GameEngine, mon: GameMonster): void {
  const m = mon.monsterClass
  const rn2 = (n: number) => g.rng.rn2(n)
  const get = (otyp: number) => mongets(g, mon, otyp)
  const name = m.name
  switch (m.symbol) {
    case 'H':
      if (rn2(2)) get(name !== 'ettin' ? O.BOULDER : O.CLUB)
      break
    case '@':
      if (isMercenary(m)) {
        let w1 = 0
        let w2 = 0
        switch (name) {
          case 'watchman':
          case 'soldier':
            if (!rn2(3)) {
              w1 = g.rng.rn1(O.BEC_DE_CORBIN - O.PARTISAN + 1, O.PARTISAN)
              w2 = rn2(2) ? O.DAGGER : O.KNIFE
            } else w1 = rn2(2) ? O.SPEAR : O.SHORT_SWORD
            break
          case 'sergeant': w1 = rn2(2) ? O.FLAIL : O.MACE; break
          case 'lieutenant': w1 = rn2(2) ? O.BROADSWORD : O.LONG_SWORD; break
          case 'captain':
          case 'watch captain': w1 = rn2(2) ? O.LONG_SWORD : O.SILVER_SABER; break
          default:
            if (!rn2(4)) w1 = O.DAGGER
            if (!rn2(7)) w2 = O.SPEAR
        }
        if (w1) get(w1)
        if (!w2 && w1 !== O.DAGGER && !rn2(4)) w2 = O.KNIFE
        if (w2) get(w2)
      } else if (isElf(m)) {
        if (rn2(2)) get(rn2(2) ? O.ELVEN_MITHRIL_COAT : O.ELVEN_CLOAK)
        if (rn2(2)) get(O.ELVEN_LEATHER_HELM)
        else if (!rn2(4)) get(O.ELVEN_BOOTS)
        if (rn2(2)) get(O.ELVEN_DAGGER)
        switch (rn2(3)) {
          case 0:
            if (!rn2(4)) get(O.ELVEN_SHIELD)
            if (rn2(3)) get(O.ELVEN_SHORT_SWORD)
            get(O.ELVEN_BOW)
            mInitThrow(g, mon, O.ELVEN_ARROW, 12)
            break
          case 1:
            get(O.ELVEN_BROADSWORD)
            if (rn2(2)) get(O.ELVEN_SHIELD)
            break
          case 2:
            if (rn2(2)) {
              get(O.ELVEN_SPEAR)
              get(O.ELVEN_SHIELD)
            }
            break
        }
        if (name === 'Elvenking') {
          if (rn2(3)) get(O.PICK_AXE)
          if (!rn2(50)) get(O.CRYSTAL_BALL)
        }
      } else if (m.sound === MonsterSound.MS_PRIEST) {
        const otmp = create(g, O.MACE)
        otmp.spe = g.rng.rnd(3)
        otmp.blessed = false
        otmp.cursed = !rn2(2)
        mpickobj(mon, otmp)
      } else if (name === 'ninja') {
        get(rn2(4) ? O.SHURIKEN : O.DART)
        get(rn2(4) ? O.SHORT_SWORD : O.AXE)
      } else if (m.sound === MonsterSound.MS_GUARDIAN) {
        // quest "guardians"
        switch (name) {
          case 'student': case 'attendant': case 'abbot': case 'acolyte': case 'guide': case 'apprentice':
            if (rn2(2)) get(rn2(3) ? O.DAGGER : O.KNIFE)
            if (rn2(5)) get(rn2(3) ? O.LEATHER_JACKET : O.LEATHER_CLOAK)
            if (rn2(3)) get(rn2(3) ? O.LOW_BOOTS : O.HIGH_BOOTS)
            if (rn2(3)) get(O.POT_HEALING)
            break
          case 'chieftain': case 'page': case 'roshi': case 'warrior':
            get(rn2(3) ? O.LONG_SWORD : O.SHORT_SWORD)
            get(rn2(3) ? O.CHAIN_MAIL : O.LEATHER_ARMOR)
            if (rn2(2)) get(rn2(2) ? O.LOW_BOOTS : O.HIGH_BOOTS)
            if (!rn2(3)) get(O.LEATHER_CLOAK)
            if (!rn2(3)) {
              get(O.BOW)
              mInitThrow(g, mon, O.ARROW, 12)
            }
            break
          case 'hunter':
            get(rn2(3) ? O.SHORT_SWORD : O.DAGGER)
            if (rn2(2)) get(rn2(2) ? O.LEATHER_JACKET : O.LEATHER_ARMOR)
            get(O.BOW)
            mInitThrow(g, mon, O.ARROW, 12)
            break
          case 'thug':
            get(O.CLUB)
            get(rn2(3) ? O.DAGGER : O.KNIFE)
            if (rn2(2)) get(O.LEATHER_GLOVES)
            get(rn2(2) ? O.LEATHER_JACKET : O.LEATHER_ARMOR)
            break
          case 'neanderthal':
            get(O.CLUB)
            get(O.LEATHER_ARMOR)
            break
        }
      }
      break
    case 'A':
      if (humanoid(m)) {
        const sword = create(g, O.LONG_SWORD)
        sword.blessed = true
        sword.cursed = false
        sword.erodeproof = true
        sword.spe = rn2(4)
        mpickobj(mon, sword)
        const shield = create(g, !rn2(4) || isLord(m) ? O.SHIELD_OF_REFLECTION : O.LARGE_SHIELD)
        shield.erodeproof = true
        shield.spe = 0
        shield.cursed = false
        mpickobj(mon, shield)
      }
      break
    case 'h':
      if (name === 'hobbit') {
        switch (rn2(3)) {
          case 0: get(O.DAGGER); break
          case 1: get(O.ELVEN_DAGGER); break
          case 2: get(O.SLING); break
        }
        if (!rn2(10)) get(O.ELVEN_MITHRIL_COAT)
        if (!rn2(10)) get(O.DWARVISH_CLOAK)
      } else if (isDwarf(m)) {
        if (rn2(7)) get(O.DWARVISH_CLOAK)
        if (rn2(7)) get(O.IRON_SHOES)
        if (!rn2(4)) {
          get(O.DWARVISH_SHORT_SWORD)
          if (rn2(2)) get(O.DWARVISH_MATTOCK)
          else {
            get(rn2(2) ? O.AXE : O.DWARVISH_SPEAR)
            get(O.DWARVISH_ROUNDSHIELD)
          }
          get(O.DWARVISH_IRON_HELM)
          if (!rn2(3)) get(O.DWARVISH_MITHRIL_COAT)
        } else get(!rn2(3) ? O.PICK_AXE : O.DAGGER)
      }
      break
    case 'K':
      if (!rn2(4)) mInitThrow(g, mon, O.CREAM_PIE, 2)
      if (!rn2(3)) get(rn2(2) ? O.CLUB : O.RUBBER_HOSE)
      break
    case 'o': {
      if (rn2(2)) get(O.ORCISH_HELM)
      const kind = name !== 'orc-captain' ? name : rn2(2) ? 'Mordor orc' : 'Uruk-hai'
      if (kind === 'Mordor orc') {
        if (!rn2(3)) get(O.SCIMITAR)
        if (!rn2(3)) get(O.ORCISH_SHIELD)
        if (!rn2(3)) get(O.KNIFE)
        if (!rn2(3)) get(O.ORCISH_CHAIN_MAIL)
      } else if (kind === 'Uruk-hai') {
        if (!rn2(3)) get(O.ORCISH_CLOAK)
        if (!rn2(3)) get(O.ORCISH_SHORT_SWORD)
        if (!rn2(3)) get(O.IRON_SHOES)
        if (!rn2(3)) {
          get(O.ORCISH_BOW)
          mInitThrow(g, mon, O.ORCISH_ARROW, 12)
        }
        if (!rn2(3)) get(O.URUK_HAI_SHIELD)
      } else if (name !== 'orc shaman' && rn2(2)) get(name === 'goblin' || rn2(2) === 0 ? O.ORCISH_DAGGER : O.SCIMITAR)
      break
    }
    case 'O':
      if (!rn2(name === 'ogre king' ? 3 : name === 'ogre lord' ? 6 : 12)) get(O.BATTLE_AXE)
      else get(O.CLUB)
      break
    case 'T':
      if (!rn2(2)) get([O.RANSEUR, O.PARTISAN, O.GLAIVE, O.SPETUM][rn2(4)])
      break
    case 'k':
      if (!rn2(4)) mInitThrow(g, mon, O.DART, 12)
      break
    case 'C':
      if (rn2(2)) {
        if (name === 'forest centaur') {
          get(O.BOW)
          mInitThrow(g, mon, O.ARROW, 12)
        } else {
          get(O.CROSSBOW)
          mInitThrow(g, mon, O.CROSSBOW_BOLT, 12)
        }
      }
      break
    case 'W':
      get(O.KNIFE)
      get(O.LONG_SWORD)
      break
    case 'Z':
      if (!rn2(4)) get(O.LEATHER_ARMOR)
      if (!rn2(4)) get(rn2(3) ? O.KNIFE : O.SHORT_SWORD)
      break
    case ':':
      if (name === 'salamander') get(rn2(7) ? O.SPEAR : rn2(3) ? O.TRIDENT : O.STILETTO)
      break
    case '&':
      switch (name) {
        case 'balrog': get(O.BULLWHIP); get(O.BROADSWORD); break
        case 'Orcus': get(O.WAN_DEATH); break
        case 'horned devil': get(rn2(4) ? O.TRIDENT : O.BULLWHIP); break
        case 'Dispater': get(O.WAN_STRIKING); break
        case 'Yeenoghu': get(O.FLAIL); break
      }
      // demons fall through to the general case
      if (isDemon(m)) genericWeapons(g, mon)
      break
    default:
      genericWeapons(g, mon)
  }
  if (mon.level > g.rng.rn2(75)) get(rndOffensiveItem(g, mon))
}

/** the general case of m_initweap(): some chance of a weapon for "normal" monsters */
function genericWeapons(g: GameEngine, mon: GameMonster): void {
  const m = mon.monsterClass
  const get = (otyp: number) => mongets(g, mon, otyp)
  const bias = (isLord(m) ? 1 : 0) + (isPrince(m) ? 2 : 0) + (extraNasty(m) ? 1 : 0)
  switch (g.rng.rnd(14 - 2 * bias)) {
    case 1:
      if (strongmonst(m)) get(O.BATTLE_AXE)
      else mInitThrow(g, mon, O.DART, 12)
      break
    case 2:
      if (strongmonst(m)) get(O.TWO_HANDED_SWORD)
      else {
        get(O.CROSSBOW)
        mInitThrow(g, mon, O.CROSSBOW_BOLT, 12)
      }
      break
    case 3:
      get(O.BOW)
      mInitThrow(g, mon, O.ARROW, 12)
      break
    case 4:
      if (strongmonst(m)) get(O.LONG_SWORD)
      else mInitThrow(g, mon, O.DAGGER, 3)
      break
    case 5:
      if (strongmonst(m)) get(O.LUCERN_HAMMER)
      else get(O.AKLYS)
      break
  }
}

function mInitInv(g: GameEngine, mon: GameMonster, lvl: LevelRef): void {
  const m = mon.monsterClass
  const rn2 = (n: number) => g.rng.rn2(n)
  const get = (otyp: number) => mongets(g, mon, otyp)
  const name = m.name
  switch (m.symbol) {
    case '@':
      if (isMercenary(m)) {
        let mac = ({ guard: -1, soldier: 3, sergeant: 0, lieutenant: -2, captain: -3, watchman: 3, 'watch captain': -2 } as Record<string, number>)[name] ?? 0
        if (mac < -1 && rn2(5)) mac += 7 + get(rn2(5) ? O.PLATE_MAIL : O.CRYSTAL_PLATE_MAIL)
        else if (mac < 3 && rn2(5)) mac += 6 + get(rn2(3) ? O.SPLINT_MAIL : O.BANDED_MAIL)
        else if (rn2(5)) mac += 3 + get(rn2(3) ? O.RING_MAIL : O.STUDDED_LEATHER_ARMOR)
        else mac += 2 + get(O.LEATHER_ARMOR)
        if (mac < 10 && rn2(3)) mac += 1 + get(O.HELMET)
        else if (mac < 10 && rn2(2)) mac += 1 + get(O.DENTED_POT)
        if (mac < 10 && rn2(3)) mac += 1 + get(O.SMALL_SHIELD)
        else if (mac < 10 && rn2(2)) mac += 2 + get(O.LARGE_SHIELD)
        if (mac < 10 && rn2(3)) mac += 1 + get(O.LOW_BOOTS)
        else if (mac < 10 && rn2(2)) mac += 2 + get(O.HIGH_BOOTS)
        if (mac < 10 && rn2(3)) mac += 1 + get(O.LEATHER_GLOVES)
        else if (mac < 10 && rn2(2)) mac += 1 + get(O.LEATHER_CLOAK)
        if (name === 'watchman') {
          if (rn2(3)) get(O.TIN_WHISTLE)
        } else if (name !== 'watch captain' && name !== 'guard') {
          if (!rn2(3)) get(O.K_RATION)
          if (!rn2(2)) get(O.C_RATION)
          if (name !== 'soldier' && !rn2(3)) get(O.BUGLE)
        }
      } else if (name === 'shopkeeper') {
        get(O.SKELETON_KEY)
        // the cases fall through in NetHack: 0 gets all four items, 3 only the last
        const k = rn2(4)
        if (k <= 0) get(O.WAN_MAGIC_MISSILE)
        if (k <= 1) get(O.POT_EXTRA_HEALING)
        if (k <= 2) get(O.POT_HEALING)
        get(O.WAN_STRIKING)
      } else if (m.sound === MonsterSound.MS_PRIEST) {
        get(rn2(7) ? O.ROBE : rn2(3) ? O.CLOAK_OF_PROTECTION : O.CLOAK_OF_MAGIC_RESISTANCE)
        get(O.SMALL_SHIELD)
        mkmonmoney(g, mon, g.rng.rn1(10, 20))
      }
      break
    case 'n':
      if (!rn2(2)) get(O.MIRROR)
      if (!rn2(2)) get(O.POT_OBJECT_DETECTION)
      break
    case 'H':
      if (name === 'minotaur') {
        if (!rn2(3)) get(O.WAN_DIGGING)
      } else if (isGiant(m)) {
        for (let cnt = rn2(Math.floor(mon.level / 2)); cnt; cnt--) {
          const otmp = create(g, g.rng.rn1(O.LUCKSTONE - 1 - O.DILITHIUM_CRYSTAL + 1, O.DILITHIUM_CRYSTAL))
          otmp.quan = g.rng.rn1(2, 3)
          mpickobj(mon, otmp)
        }
      }
      break
    case 'W':
      if (name === 'Nazgul') {
        const ring = create(g, O.RIN_INVISIBILITY)
        ring.cursed = true
        ring.blessed = false
        mpickobj(mon, ring)
      }
      break
    case 'M':
      if (rn2(7)) get(O.MUMMY_WRAPPING)
      break
    case 'Q':
      // Schroedinger's Box: a large box with a cat corpse that won't rot
      if (!rn2(20)) {
        const box = create(g, O.LARGE_BOX)
        const cat = create(g, O.CORPSE)
        cat.corpsenm = MONSTER_LIST.findIndex(p => p.name === 'housecat')
        box.spe = 1
        box.contents = [cat]
        mpickobj(mon, box)
      }
      break
    case 'l':
      mkmonmoney(g, mon, g.rng.dice(lvl.depth, 30))
      break
    case '&':
      if (name === 'ice devil' && !rn2(4)) get(O.SPEAR)
      else if (name === 'Asmodeus') {
        get(O.WAN_COLD)
        get(O.WAN_FIRE)
      }
      break
    case 'G':
      if (!rn2(lvl.key >> 6 === 1 ? 20 : 60)) {
        // gnomes in the Mines often carry a candle
        const candle = create(g, rn2(4) ? O.TALLOW_CANDLE : O.WAX_CANDLE)
        candle.quan = 1
        mpickobj(mon, candle)
      }
      break
  }
  if (name === 'soldier' && rn2(13)) return
  if (mon.level > rn2(50)) get(rndDefensiveItem(g, mon))
  if (mon.level > rn2(100)) get(rndMiscItem(g, mon))
  if (likesGold(m) && !(mon.minvent ?? []).some(o => o.otyp === O.GOLD_PIECE) && !rn2(5)) {
    mkmonmoney(g, mon, g.rng.dice(lvl.depth, mon.minvent?.length ? 5 : 10))
  }
}

/** makemon(): possessions for a new monster */
export function initMonsterInventory(g: GameEngine, mon: GameMonster, lvl: LevelRef): void {
  mon.minvent = mon.minvent ?? []
  if (isArmed(mon.monsterClass)) mInitWeap(g, mon)
  mInitInv(g, mon, lvl)
  // makemon(): Vlad carries the Candelabrum, the quest nemesis the Bell of Opening
  const special = mon.monsterClass.name === 'Vlad the Impaler' ? mongetsObj(g, mon, O.CANDELABRUM_OF_INVOCATION)
    : mon.monsterClass.sound === MonsterSound.MS_NEMESIS ? mongetsObj(g, mon, O.BELL_OF_OPENING) : null
  if (special) {
    special.blessed = special.cursed = false
    if (special.otyp === O.CANDELABRUM_OF_INVOCATION) {
      special.spe = 0
      special.lamplit = false
      special.lightTurns = undefined
    }
  }
  mDowear(g, mon, true)
  void GenerationFlags
}

/* ------------------------------------------------------------------ */
/* armor (worn.c)                                                       */
/* ------------------------------------------------------------------ */

const isMetallic = (o: ItemInstance) => {
  const mat = objDef(o.otyp).material
  return mat >= ObjectMaterial.IRON && mat <= ObjectMaterial.MITHRIL
}

export function wornIn(mon: GameMonster, slot: ArmorType): ItemInstance | undefined {
  const worn = new Set(mon.wornOids ?? [])
  return (mon.minvent ?? []).find(o => worn.has(o.oid) && objDef(o.otyp).objectClass === ObjectClass.ARMOR_CLASS && objDef(o.otyp).armorType === slot)
}

/** worn.c find_mac(): the monster's AC including its worn armor */
export function findMac(mon: GameMonster): number {
  let base = mon.monsterClass.armorClass
  const worn = new Set(mon.wornOids ?? [])
  for (const o of mon.minvent ?? []) {
    if (!worn.has(o.oid)) continue
    const def = objDef(o.otyp)
    if (def.objectClass === ObjectClass.ARMOR_CLASS) base -= (def.armorClass ?? 0) + o.spe - Math.min(def.armorClass ?? 0, o.oeroded ?? 0)
  }
  return base
}

/** worn.c m_dowear(): put on the best armor available for each slot */
export function mDowear(g: GameEngine, mon: GameMonster, creation: boolean): void {
  const m = mon.monsterClass
  if (verysmall(m) || nohands(m) || isAnimal(m)) return
  if (mindless(m) && (!creation || (m.symbol !== 'M' && m.symbol !== 'Z'))) return
  mon.wornOids = mon.wornOids ?? []
  const wield = wieldedWeapon(mon)
  const slots: Array<ArmorType | -1> = [-1] // -1: amulet
  if (!cantweararm(m)) slots.push(ArmorType.ARM_SHIRT)
  if (!cantweararm(m) || m.size <= 1) slots.push(ArmorType.ARM_CLOAK)
  slots.push(ArmorType.ARM_HELM)
  if (!wield || !objDef(wield.otyp).big) slots.push(ArmorType.ARM_SHIELD)
  slots.push(ArmorType.ARM_GLOVES)
  if (!slithy(m) && m.symbol !== 'C') slots.push(ArmorType.ARM_BOOTS)
  if (!cantweararm(m)) slots.push(ArmorType.ARM_SUIT)
  for (const slot of slots) {
    if (slot === -1) {
      const amulet = (mon.minvent ?? []).find(o => o.otyp === O.AMULET_OF_LIFE_SAVING)
      if (amulet && !mon.wornOids.includes(amulet.oid)) mon.wornOids.push(amulet.oid)
      continue
    }
    if (slot === ArmorType.ARM_HELM && hasHorns(m)) continue
    const cur = wornIn(mon, slot)
    if (cur?.cursed) continue
    let best = cur
    for (const o of mon.minvent ?? []) {
      const def = objDef(o.otyp)
      if (def.objectClass !== ObjectClass.ARMOR_CLASS || def.armorType !== slot || o === cur) continue
      if (slot === ArmorType.ARM_SUIT && wornIn(mon, ArmorType.ARM_CLOAK)) continue
      if (slot === ArmorType.ARM_SHIRT && (wornIn(mon, ArmorType.ARM_SUIT) || wornIn(mon, ArmorType.ARM_CLOAK))) continue
      const val = (d: ItemInstance) => (objDef(d.otyp).armorClass ?? 0) + d.spe
      if (!best || val(o) > val(best)) best = o
    }
    if (best && best !== cur) {
      if (cur) mon.wornOids = mon.wornOids.filter(id => id !== cur.oid)
      mon.wornOids.push(best.oid)
      if (!creation && g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} puts on ${g.itemName(best).replace(/^(a|an|the) /, 'a ')}.`)
    }
  }
  mon.currentAC = findMac(mon)
}

/* ------------------------------------------------------------------ */
/* weapons (weapon.c)                                                   */
/* ------------------------------------------------------------------ */

const HWEP = [O.TSURUGI, O.RUNESWORD, O.DWARVISH_MATTOCK, O.TWO_HANDED_SWORD, O.BATTLE_AXE, O.KATANA, O.UNICORN_HORN,
  O.CRYSKNIFE, O.TRIDENT, O.LONG_SWORD, O.ELVEN_BROADSWORD, O.BROADSWORD, O.SCIMITAR, O.SILVER_SABER, O.MORNING_STAR,
  O.ELVEN_SHORT_SWORD, O.DWARVISH_SHORT_SWORD, O.SHORT_SWORD, O.ORCISH_SHORT_SWORD, O.MACE, O.AXE, O.DWARVISH_SPEAR,
  O.SPEAR, O.ELVEN_SPEAR, O.JAVELIN, O.FLAIL, O.BULLWHIP, O.QUARTERSTAFF, O.AKLYS, O.CLUB, O.PICK_AXE, O.RUBBER_HOSE,
  O.WAR_HAMMER, O.SILVER_DAGGER, O.ELVEN_DAGGER, O.DAGGER, O.ORCISH_DAGGER, O.ATHAME, O.SCALPEL, O.KNIFE, O.WORM_TOOTH]

export const RWEP = [O.DWARVISH_SPEAR, O.SILVER_SPEAR, O.ELVEN_SPEAR, O.SPEAR, O.ORCISH_SPEAR, O.JAVELIN, O.SHURIKEN, O.YA,
  O.SILVER_ARROW, O.ELVEN_ARROW, O.ARROW, O.ORCISH_ARROW, O.CROSSBOW_BOLT, O.SILVER_DAGGER, O.ELVEN_DAGGER, O.DAGGER,
  O.ORCISH_DAGGER, O.KNIFE, O.FLINT, O.ROCK, O.LOADSTONE, O.LUCKSTONE, O.DART, O.CREAM_PIE]

export function wieldedWeapon(mon: GameMonster): ItemInstance | undefined {
  if (mon.mwOid === undefined) return undefined
  return (mon.minvent ?? []).find(o => o.oid === mon.mwOid)
}

/** weapon.c select_hwep(): the best melee weapon the monster carries */
export function selectHwep(mon: GameMonster): ItemInstance | undefined {
  const m = mon.monsterClass
  const inv = mon.minvent ?? []
  const shield = wornIn(mon, ArmorType.ARM_SHIELD)
  const strong = strongmonst(m)
  for (const otyp of HWEP) {
    const def = objDef(otyp)
    if (def.big && (!strong || shield)) continue
    const o = inv.find(i => i.otyp === otyp)
    if (o) return o
  }
  return undefined
}

/** launcher for an ammo type (ammo_and_launcher) */
export function launcherFor(mon: GameMonster, ammo: ItemInstance): ItemInstance | undefined {
  const skill = objDef(ammo.otyp).skill ?? 0
  if (skill >= 0) return undefined
  return (mon.minvent ?? []).find(o => (objDef(o.otyp).skill ?? 0) === -skill && objDef(o.otyp).objectClass === ObjectClass.WEAPON_CLASS && o !== ammo)
}

const isAmmoType = (otyp: number) => {
  const def = objDef(otyp)
  const skill = def.skill ?? 0
  // arrows, bolts and darts/shurikens: skill is negative
  return def.objectClass === ObjectClass.WEAPON_CLASS && skill < 0 && otyp !== O.DART && otyp !== O.SHURIKEN
}

/** weapon.c select_rwep(): something to throw or fire at the hero */
export function selectRwep(mon: GameMonster): { missile: ItemInstance; launcher?: ItemInstance } | null {
  const m = mon.monsterClass
  const inv = mon.minvent ?? []
  const egg = inv.find(o => o.otyp === O.EGG && o.corpsenm !== undefined && /^c(ock|hick)atrice$/.test(MONSTER_LIST[o.corpsenm]?.name ?? ''))
  if (egg) return { missile: egg }
  if (m.symbol === 'K') {
    const pie = inv.find(o => o.otyp === O.CREAM_PIE)
    if (pie) return { missile: pie }
  }
  if (throwsRocks(m)) {
    const boulder = inv.find(o => o.otyp === O.BOULDER)
    if (boulder) return { missile: boulder }
  }
  const wielded = wieldedWeapon(mon)
  for (const otyp of RWEP) {
    const o = inv.find(i => i.otyp === otyp && (i !== wielded || i.quan > 1))
    if (!o) continue
    if ((otyp === O.ROCK || otyp === O.FLINT || otyp === O.LUCKSTONE || otyp === O.LOADSTONE) && !inv.some(i => i.otyp === O.SLING)) continue
    if (isAmmoType(otyp) || otyp === O.ROCK || otyp === O.FLINT) {
      const launcher = otyp === O.ROCK || otyp === O.FLINT || otyp === O.LUCKSTONE ? inv.find(i => i.otyp === O.SLING) : launcherFor(mon, o)
      if (!launcher) continue
      return { missile: o, launcher }
    }
    return { missile: o }
  }
  return null
}

/** weapon.c mon_wield_item() for melee; true if it took the turn */
export function monWieldItem(g: GameEngine, mon: GameMonster): boolean {
  if (nohands(mon.monsterClass) || verysmall(mon.monsterClass)) return false
  const cur = wieldedWeapon(mon)
  const best = selectHwep(mon)
  if (!best || best === cur) return false
  if (cur?.cursed) return false
  mon.mwOid = best.oid
  if (g.canSeeMonster(mon)) {
    const nm = g.itemName({ ...best, quan: 1 })
    g.pline(`${g.monName(mon, true)} wields ${nm}!`)
    if (best.cursed) g.pline(`${/^[aeiou]/.test(nm) ? 'The' : 'The'} ${nm.replace(/^(a|an) /, '')} welds itself to ${g.monName(mon)}'s hand!`)
  }
  mDowear(g, mon, false)
  return true
}

/* ------------------------------------------------------------------ */
/* picking things up (monmove.c / steal.c)                              */
/* ------------------------------------------------------------------ */

/** Does this monster want the object? (searches_for_item / likes_*) */
export function monsterWants(mon: GameMonster, o: ItemInstance): boolean {
  const m = mon.monsterClass
  const def = objDef(o.otyp)
  if (mon.isshk || mon.ispriest || mon.mtame) return false
  if (f1(m, MonsterFlags1.M1_NOTAKE) || nohands(m)) {
    // only gold-lovers without hands can still take coins (leprechauns)
    return def.objectClass === ObjectClass.COIN_CLASS && likesGold(m) && m.symbol === 'l'
  }
  if (o.otyp === O.BOULDER) return throwsRocks(m)
  if (o.otyp === O.CORPSE || o.otyp === O.STATUE) return false
  switch (def.objectClass) {
    case ObjectClass.COIN_CLASS: return likesGold(m)
    case ObjectClass.GEM_CLASS: return likesGems(m) && def.material !== ObjectMaterial.MINERAL
    case ObjectClass.WEAPON_CLASS:
      return likesObjs(m) || (isArmed(m) && (HWEP.includes(o.otyp) || RWEP.includes(o.otyp)))
    case ObjectClass.ARMOR_CLASS: return likesObjs(m) && !cantweararm(m)
    case ObjectClass.WAND_CLASS:
    case ObjectClass.POTION_CLASS:
    case ObjectClass.SCROLL_CLASS:
    case ObjectClass.RING_CLASS:
    case ObjectClass.AMULET_CLASS:
    case ObjectClass.SPBOOK_CLASS:
      return likesMagic(m) || (likesObjs(m) && def.magic) || muselessUseful(o.otyp)
    case ObjectClass.TOOL_CLASS:
    case ObjectClass.FOOD_CLASS:
      return f2(m, MonsterFlags2.M2_COLLECT)
  }
  return false
}

/** items muse.c knows how to use (searches_for_item) */
function muselessUseful(otyp: number): boolean {
  return [O.WAN_DIGGING, O.WAN_TELEPORTATION, O.WAN_CREATE_MONSTER, O.WAN_STRIKING, O.WAN_MAGIC_MISSILE, O.WAN_SLEEP,
    O.WAN_FIRE, O.WAN_COLD, O.WAN_LIGHTNING, O.WAN_DEATH, O.WAN_SPEED_MONSTER, O.WAN_MAKE_INVISIBLE, O.WAN_POLYMORPH,
    O.POT_HEALING, O.POT_EXTRA_HEALING, O.POT_FULL_HEALING, O.POT_GAIN_LEVEL, O.POT_SPEED, O.POT_INVISIBILITY,
    O.POT_POLYMORPH, O.POT_ACID, O.POT_CONFUSION, O.POT_BLINDNESS, O.POT_SLEEPING, O.POT_PARALYSIS, O.SCR_TELEPORTATION,
    O.SCR_CREATE_MONSTER, O.SCR_EARTH, O.AMULET_OF_LIFE_SAVING].includes(otyp)
}

/** monmove.c mpickstuff(): pick up wanted objects where the monster stands */
export function mpickstuff(g: GameEngine, mon: GameMonster): boolean {
  const L = g.level
  const { x, y } = mon.position
  if (L.shopAt(x, y) && !mon.isshk) return false // shop goods stay put
  const pile = L.objectsAt(x, y)
  for (const o of [...pile].reverse()) {
    if (!monsterWants(mon, o)) continue
    // monsters don't carry more than they can (curr_mon_load vs max_mon_load)
    const load = (mon.minvent ?? []).reduce((s, i) => s + objDef(i.otyp).weight * (i.otyp === O.GOLD_PIECE ? 0 : i.quan), 0)
    const maxLoad = mon.monsterClass.corpseWeight ? Math.floor((mon.monsterClass.corpseWeight * (strongmonst(mon.monsterClass) ? 2 : 1)) / 2) + 50 : 300
    if (load + objDef(o.otyp).weight * o.quan > maxLoad && o.otyp !== O.GOLD_PIECE) continue
    L.removeObject(o, x, y)
    if (g.canSeeMonster(mon) && g.options.verbose) g.pline(`${g.monName(mon, true)} picks up ${g.itemName(o)}.`)
    mpickobj(mon, o)
    if (objDef(o.otyp).objectClass === ObjectClass.ARMOR_CLASS) mDowear(g, mon, false)
    g.updateVision()
    return true
  }
  return false
}

export { pm as pmIndexOf }
