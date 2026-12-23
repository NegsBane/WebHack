// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Melee combat formulas, ported from NetHack 3.6.7:
 *
 *   uhitm.c   find_roll_to_hit(), the bare-handed / weapon damage of hmon
 *   weapon.c  abon(), dbon(), hitval(), dmgval(),
 *             weapon_hit_bonus(), weapon_dam_bonus()
 *   mhitu.c   to-hit roll of mattacku() and AC_VALUE()
 *   exper.c   experience(), newuexp()
 *   mon.c     corpse_chance()
 */

import type { MonsterClassData } from '../../types/monsters'
import { MonsterSize } from '../../types/monsters'
import { MonsterAttackType as AT, DamageType as AD, NetHackSkill as P, SkillLevel } from '../../data/generated/nethackConstants'
import { MonsterFlags1, MonsterFlags2, GenerationFlags } from '../../data/generated/nethackConstants'
import { ObjectClass, ObjectMaterial } from '../../types/objects'
import { ObjectType, objDef, type ItemInstance } from '../items/Items'
import type { RandomNumberGenerator } from '../../utils/rng'
import { ARTIFACTS, SPFX } from '../items/Artifacts'

export const NORMAL_SPEED = 12

/** STR18(x) encoding used for strength above 18 */
export const STR18 = (x: number) => 18 + x

export const bigmonst = (m: MonsterClassData) => m.size >= MonsterSize.MZ_LARGE
export const verysmall = (m: MonsterClassData) => m.size < MonsterSize.MZ_SMALL
export const isUndead = (m: MonsterClassData) => (m.flags2 & MonsterFlags2.M2_UNDEAD) !== 0
export const isDemon = (m: MonsterClassData) => (m.flags2 & MonsterFlags2.M2_DEMON) !== 0
export const thickSkinned = (m: MonsterClassData) => (m.flags1 & MonsterFlags1.M1_THICK_HIDE) !== 0
export const extraNasty = (m: MonsterClassData) => (m.flags2 & MonsterFlags2.M2_NASTY) !== 0
export const hatesSilver = (m: MonsterClassData) =>
  (m.flags2 & (MonsterFlags2.M2_WERE | MonsterFlags2.M2_DEMON | MonsterFlags2.M2_UNDEAD)) !== 0 ||
  m.symbol === 'i' // imps; vampires & shades are covered by undead

/** AC_VALUE(): negative AC gives a random reduction */
export function acValue(rng: RandomNumberGenerator, ac: number): number {
  return ac >= 0 ? ac : -rng.rnd(-ac)
}

/** abon(): strength/dexterity to-hit bonus */
export function abon(str: number, dex: number, ulevel: number): number {
  let sbon: number
  if (str < 6) sbon = -2
  else if (str < 8) sbon = -1
  else if (str < 17) sbon = 0
  else if (str <= STR18(50)) sbon = 1
  else if (str < STR18(100)) sbon = 2
  else sbon = 3
  sbon += ulevel < 3 ? 1 : 0
  if (dex < 4) return sbon - 3
  if (dex < 6) return sbon - 2
  if (dex < 8) return sbon - 1
  if (dex < 14) return sbon
  return sbon + dex - 14
}

/** dbon(): strength damage bonus */
export function dbon(str: number): number {
  if (str < 6) return -1
  if (str < 16) return 0
  if (str < 18) return 1
  if (str === 18) return 2
  if (str <= STR18(75)) return 3
  if (str <= STR18(90)) return 4
  if (str < STR18(100)) return 5
  return 6
}

const isWeptool = (otyp: number) => {
  const d = objDef(otyp)
  return d.objectClass === ObjectClass.TOOL_CLASS && (d.skill ?? 0) !== 0
}
const isWeaponLike = (obj: ItemInstance) => objDef(obj.otyp).objectClass === ObjectClass.WEAPON_CLASS || isWeptool(obj.otyp)

/** weapon_type(): the skill an object is used with */
export function weaponSkill(weapon: ItemInstance | null): number {
  if (!weapon) return P.P_BARE_HANDED_COMBAT
  const d = objDef(weapon.otyp)
  if (d.objectClass !== ObjectClass.WEAPON_CLASS && !isWeptool(weapon.otyp)) return P.P_NONE
  return Math.abs(d.skill ?? 0)
}

/** weapon_hit_bonus() for single-weapon and bare-handed fighting */
export function weaponHitBonus(skill: number, level: SkillLevel, martial: boolean): number {
  if (skill === P.P_NONE) return 0
  if (skill === P.P_BARE_HANDED_COMBAT) {
    const b = Math.max(level, SkillLevel.P_UNSKILLED) - 1
    return Math.floor(((b + 2) * (martial ? 2 : 1)) / 2)
  }
  switch (level) {
    case SkillLevel.P_BASIC: return 0
    case SkillLevel.P_SKILLED: return 2
    case SkillLevel.P_EXPERT: return 3
    default: return -4
  }
}

/** weapon_dam_bonus() */
export function weaponDamBonus(skill: number, level: SkillLevel, martial: boolean): number {
  if (skill === P.P_NONE) return 0
  if (skill === P.P_BARE_HANDED_COMBAT) {
    const b = Math.max(level, SkillLevel.P_UNSKILLED) - 1
    return Math.floor(((b + 1) * (martial ? 3 : 1)) / 2)
  }
  switch (level) {
    case SkillLevel.P_BASIC: return 0
    case SkillLevel.P_SKILLED: return 1
    case SkillLevel.P_EXPERT: return 2
    default: return -2
  }
}

/** hitval(): weapon's own to-hit bonus against a monster */
export function hitval(obj: ItemInstance, mon: MonsterClassData): number {
  const d = objDef(obj.otyp)
  let tmp = 0
  if (isWeaponLike(obj)) tmp += obj.spe
  tmp += d.hitBonus ?? 0
  if (isWeaponLike(obj) && obj.blessed && (isDemon(mon) || isUndead(mon))) tmp += 2
  const isSpear = Math.abs(d.skill ?? 0) === P.P_SPEAR
  if (isSpear && 'XDne'.includes(mon.symbol)) tmp += 2 // kebabable
  if (obj.otyp === ObjectType.TRIDENT && (mon.symbol === ';' || mon.symbol === 'S')) tmp += 2
  if (Math.abs(d.skill ?? 0) === P.P_PICK_AXE && (mon.flags1 & MonsterFlags1.M1_WALLWALK)) tmp += 2
  return tmp
}

/** dmgval(): weapon damage against a monster */
export function dmgval(rng: RandomNumberGenerator, obj: ItemInstance, mon: MonsterClassData): number {
  const d = objDef(obj.otyp)
  const t = obj.otyp
  let tmp = 0
  if (bigmonst(mon)) {
    if (d.largeDamage) tmp = rng.rnd(d.largeDamage)
    if ([ObjectType.IRON_CHAIN, ObjectType.CROSSBOW_BOLT, ObjectType.MORNING_STAR, ObjectType.PARTISAN,
      ObjectType.RUNESWORD, ObjectType.ELVEN_BROADSWORD, ObjectType.BROADSWORD].includes(t)) tmp++
    else if ([ObjectType.FLAIL, ObjectType.RANSEUR, ObjectType.VOULGE].includes(t)) tmp += rng.rnd(4)
    else if ([ObjectType.ACID_VENOM, ObjectType.HALBERD, ObjectType.SPETUM].includes(t)) tmp += rng.rnd(6)
    else if ([ObjectType.BATTLE_AXE, ObjectType.BARDICHE, ObjectType.TRIDENT].includes(t)) tmp += rng.dice(2, 4)
    else if ([ObjectType.TSURUGI, ObjectType.DWARVISH_MATTOCK, ObjectType.TWO_HANDED_SWORD].includes(t)) tmp += rng.dice(2, 6)
  } else {
    if (d.smallDamage) tmp = rng.rnd(d.smallDamage)
    if ([ObjectType.IRON_CHAIN, ObjectType.CROSSBOW_BOLT, ObjectType.MACE, ObjectType.WAR_HAMMER,
      ObjectType.FLAIL, ObjectType.SPETUM, ObjectType.TRIDENT].includes(t)) tmp++
    else if ([ObjectType.BATTLE_AXE, ObjectType.BARDICHE, ObjectType.BILL_GUISARME, ObjectType.GUISARME,
      ObjectType.LUCERN_HAMMER, ObjectType.MORNING_STAR, ObjectType.RANSEUR, ObjectType.BROADSWORD,
      ObjectType.ELVEN_BROADSWORD, ObjectType.RUNESWORD, ObjectType.VOULGE].includes(t)) tmp += rng.rnd(4)
    else if (t === ObjectType.ACID_VENOM) tmp += rng.rnd(6)
  }
  if (isWeaponLike(obj)) {
    tmp += obj.spe
    if (tmp < 0) tmp = 0
  }
  if (d.material <= ObjectMaterial.LEATHER && thickSkinned(mon)) tmp = 0
  // only silver (and undead-slaying artifacts) cut a shade
  if (mon.name === 'shade' && !shadeGlare(obj)) tmp = 0
  // erosion takes the edge off
  if (tmp > 0) {
    tmp -= Math.max(obj.oeroded ?? 0, obj.oeroded2 ?? 0)
    if (tmp < 1) tmp = 1
  }
  if (isWeaponLike(obj) || d.objectClass === ObjectClass.GEM_CLASS || d.objectClass === ObjectClass.BALL_CLASS ||
    d.objectClass === ObjectClass.CHAIN_CLASS) {
    let bonus = 0
    if (obj.blessed && (isUndead(mon) || isDemon(mon))) bonus += rng.rnd(4)
    if (Math.abs(d.skill ?? 0) === P.P_AXE && mon.symbol === "'" && mon.name.includes('wood')) bonus += rng.rnd(4)
    if (d.material === ObjectMaterial.SILVER && hatesSilver(mon)) bonus += rng.rnd(20)
    tmp += bonus
  }
  return tmp
}

/** artifact.c shade_glare(): silver, or an artifact that slays undead */
export function shadeGlare(obj: ItemInstance): boolean {
  if (objDef(obj.otyp).material === ObjectMaterial.SILVER) return true
  const a = obj.oartifact ? ARTIFACTS[obj.oartifact] : undefined
  return !!a && (a.spfx & SPFX.DFLAG2) !== 0 && a.mtype === MonsterFlags2.M2_UNDEAD
}

/** uhitm.c shade_aware(): things that really do affect a shade */
export function shadeAware(obj: ItemInstance | null | undefined): boolean {
  if (!obj) return false
  return [ObjectType.BOULDER, ObjectType.HEAVY_IRON_BALL, ObjectType.IRON_CHAIN, ObjectType.MIRROR, ObjectType.CLOVE_OF_GARLIC].includes(obj.otyp) ||
    objDef(obj.otyp).material === ObjectMaterial.SILVER
}

export interface HeroCombatStats {
  str: number
  dex: number
  ulevel: number
  luck: number
  weapon: ItemInstance | null
  skillLevel: SkillLevel   // with the weapon in use (or bare hands)
  martial: boolean         // Monk / Samurai
  wearingBodyArmor: boolean
  monk: boolean
  elf: boolean
  /** u.twoweap: skillLevel is then min(two-weapon skill, the weapon's skill) */
  twoweap?: boolean
  /** u.uhitinc and u.udaminc: rings of increase accuracy and damage */
  hitinc?: number
  daminc?: number
  /** uhitm.c special_dmgval(): extra bare-handed damage from blessed gloves or silver rings */
  specialDmg?: (mon: MonsterClassData) => number
}

/** weapon_hit_bonus() for P_TWO_WEAPON_COMBAT */
export function twoWeaponHitBonus(level: SkillLevel): number {
  return level === SkillLevel.P_BASIC ? -7 : level === SkillLevel.P_SKILLED ? -5 : level >= SkillLevel.P_EXPERT ? -3 : -9
}

/** weapon_dam_bonus() for P_TWO_WEAPON_COMBAT */
export function twoWeaponDamBonus(level: SkillLevel): number {
  return level === SkillLevel.P_BASIC ? -1 : level === SkillLevel.P_SKILLED ? 0 : level >= SkillLevel.P_EXPERT ? 1 : -3
}

export interface MonsterTargetState {
  ac: number
  sleeping: boolean
  canMove: boolean
  fleeing: boolean
  stunned: boolean
}

/** find_roll_to_hit(): you hit if result > rnd(20) */
export function findRollToHit(h: HeroCombatStats, mon: MonsterClassData, st: MonsterTargetState): number {
  let tmp = 1 + h.luck + abon(h.str, h.dex, h.ulevel) + st.ac + (h.hitinc ?? 0) + h.ulevel
  if (st.stunned) tmp += 2
  if (st.fleeing) tmp += 2
  if (st.sleeping) tmp += 2
  if (!st.canMove) tmp += 4
  if (h.monk) {
    if (h.wearingBodyArmor) tmp -= 20 // urole.spelarmr for Monks
    else if (!h.weapon) tmp += Math.floor(h.ulevel / 3) + 2
  }
  if (h.elf && (mon.flags2 & MonsterFlags2.M2_ORC)) tmp++
  if (h.weapon) tmp += hitval(h.weapon, mon)
  tmp += h.twoweap ? twoWeaponHitBonus(h.skillLevel) : weaponHitBonus(weaponSkill(h.weapon), h.skillLevel, h.martial)
  return tmp
}

/** Damage of a successful melee hit by the hero (hmon_hitmon, melee case). */
export function heroMeleeDamage(rng: RandomNumberGenerator, h: HeroCombatStats, mon: MonsterClassData,
  artifactHit?: (dmgval: number) => number): number {
  let tmp: number
  const usingWeapon = h.weapon && isWeaponLike(h.weapon)
  const shade = mon.name === 'shade'
  if (!h.weapon) {
    if (shade) tmp = 0
    else {
      tmp = rng.rnd(h.martial ? 4 : 2)
      if (h.martial) tmp += rng.rn2(Math.floor(h.dex / 3) + 1)
    }
    // special_dmgval(): blessed gloves and silver rings
    tmp += h.specialDmg?.(mon) ?? 0
  } else if (usingWeapon) {
    tmp = dmgval(rng, h.weapon, mon)
    // uhitm.c hmon_hitmon(): artifact_hit() comes right after dmgval()
    if (artifactHit) {
      tmp = artifactHit(tmp)
      if (tmp <= 0) return 0
    }
  } else {
    // hitting with a non-weapon object
    tmp = shade && !shadeAware(h.weapon) ? 0 : objDef(h.weapon.otyp).weight > 100 ? rng.rnd(4) : rng.rnd(2)
  }
  const getDmgBonus = tmp > 0
  if (tmp > 0) tmp += h.daminc ?? 0
  if (getDmgBonus) tmp += dbon(h.str)
  if (getDmgBonus && (!h.weapon || usingWeapon)) tmp += h.twoweap ? twoWeaponDamBonus(h.skillLevel) : weaponDamBonus(weaponSkill(h.weapon), h.skillLevel, h.martial)
  // negative adjustments can't boost the victim's hit points; a shade takes nothing
  if (tmp < 1) tmp = getDmgBonus && !shade ? 1 : 0
  return tmp
}

/** Monster to-hit base against the hero (mattacku): hit when > rnd(20 + i) */
export function monsterToHit(rng: RandomNumberGenerator, heroAC: number, mlevel: number, heroHelpless: boolean): number {
  let tmp = acValue(rng, heroAC) + 10
  tmp += mlevel
  if (heroHelpless) tmp += 4
  return tmp
}

/** exper.c experience(): points for killing a monster */
export function experienceFor(mon: MonsterClassData, mlevel: number, mac: number): number {
  let tmp = 1 + mlevel * mlevel
  if (mac < 3) tmp += (7 - mac) * (mac < 0 ? 2 : 1)
  if (mon.moveSpeed > NORMAL_SPEED) tmp += mon.moveSpeed > (3 * NORMAL_SPEED) / 2 ? 5 : 3
  for (const a of mon.attacks) {
    if (a.attackType > AT.AT_BUTT) {
      if (a.attackType === AT.AT_WEAP) tmp += 5
      else if (a.attackType === AT.AT_MAGC) tmp += 10
      else tmp += 3
    }
  }
  for (const a of mon.attacks) {
    const ad = a.damageType
    if (ad > AD.AD_PHYS && ad < AD.AD_BLND) tmp += 2 * mlevel
    else if (ad === AD.AD_DRLI || ad === AD.AD_STON || ad === AD.AD_SLIM) tmp += 50
    else if (ad !== AD.AD_PHYS) tmp += mlevel
    if (a.diceSides * a.diceNumber > 23) tmp += mlevel
  }
  if (extraNasty(mon)) tmp += 7 * mlevel
  if (mlevel > 8) tmp += 50
  return tmp
}

/** exper.c newuexp(): experience needed for the next level */
export function newuexp(lev: number): number {
  if (lev < 1) return 0
  if (lev < 10) return 10 * (1 << lev)
  if (lev < 20) return 10000 * (1 << (lev - 10))
  return 10000000 * (lev - 19)
}

/** mon.c corpse_chance() (ignoring special cases like Liches/Riders) */
export function corpseChance(rng: RandomNumberGenerator, mon: MonsterClassData): boolean {
  if (mon.generationFlags & GenerationFlags.G_NOCORPSE) return false
  if (bigmonst(mon) || mon.name === 'lizard') return true
  const freq = mon.generationFlags & GenerationFlags.G_FREQ
  return !rng.rn2(2 + (freq < 2 ? 1 : 0) + (verysmall(mon) ? 1 : 0))
}

/** hitmsg(): the verb for a monster's successful attack */
export function hitVerb(at: AT): string {
  switch (at) {
    case AT.AT_BITE: return 'bites!'
    case AT.AT_KICK: return 'kicks!'
    case AT.AT_STNG: return 'stings!'
    case AT.AT_BUTT: return 'butts!'
    case AT.AT_TUCH: return 'touches you!'
    case AT.AT_TENT: return 'tentacles suck you!'
    case AT.AT_EXPL:
    case AT.AT_BOOM: return 'explodes!'
    default: return 'hits!'
  }
}
