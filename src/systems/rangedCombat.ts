// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * NetHack Ranged Combat System
 *
 * Throwing and firing, ported from NetHack 3.6.7:
 *   dothrow.c  throw_obj() multishot volley size, throwit() range,
 *              thitmonst() to-hit, projectile breakage
 *   uhitm.c    hmon_hitmon() damage for thrown/fired objects
 *   obj.h      is_ammo / is_launcher / is_missile / ammo_and_launcher
 *
 * All randomness comes from the game's seeded RandomNumberGenerator.
 */

import type { MonsterClassData } from '../types/monsters'
import { MonsterSize } from '../types/monsters'
import { ObjectClass, ObjectMaterial, WeaponSkill } from '../types/objects'
import { SkillLevel } from '../data/generated/nethackConstants'
import { MonsterFlags2 } from '../data/generated/nethackConstants'
import { objDef, ObjectType, type ItemInstance } from '../game/items/Items'
import { dmgval, hitval, dbon, weaponHitBonus, weaponDamBonus, hatesSilver } from '../game/combat/Combat'
import { acurrstr } from './inventoryManager'
import type { RandomNumberGenerator } from '../utils/rng'

export { SkillLevel }

export const BOLT_LIM = 8

export const ROLE_NAMES = {
  PM_ARCHEOLOGIST: 'Archeologist', PM_BARBARIAN: 'Barbarian', PM_CAVEMAN: 'Caveman', PM_HEALER: 'Healer',
  PM_KNIGHT: 'Knight', PM_MONK: 'Monk', PM_PRIEST: 'Priest', PM_RANGER: 'Ranger', PM_ROGUE: 'Rogue',
  PM_SAMURAI: 'Samurai', PM_TOURIST: 'Tourist', PM_VALKYRIE: 'Valkyrie', PM_WIZARD: 'Wizard'
} as const

export const RACE_NAMES = {
  PM_HUMAN: 'Human', PM_ELF: 'Elf', PM_DWARF: 'Dwarf', PM_GNOME: 'Gnome', PM_ORC: 'Orc'
} as const

/** Direction of a throw */
export interface Direction {
  dx: number
  dy: number
  dz: number
}

/** What the ranged-combat rules need to know about the thrower */
export interface RangedCombatant {
  role: string
  race: string
  strength: number   // STR18 encoding (18/50 = 68)
  dexterity: number
  level: number
  luck: number
  /** current skill level for a skill (absolute NetHack skill number) */
  getSkillLevel(skill: number): SkillLevel
  hasStatus(status: 'confused' | 'stunned' | 'fumbling'): boolean
}

export interface MultishotResult {
  shots: number
  message: string
}

const skillOf = (obj: ItemInstance) => objDef(obj.otyp).skill ?? 0

/** obj.h is_ammo() */
export function isAmmo(obj: ItemInstance): boolean {
  const d = objDef(obj.otyp)
  const s = d.skill ?? 0
  return (d.objectClass === ObjectClass.WEAPON_CLASS || d.objectClass === ObjectClass.GEM_CLASS) &&
    s >= -WeaponSkill.P_CROSSBOW && s <= -WeaponSkill.P_BOW
}

/** obj.h is_launcher() */
export function isLauncher(obj: ItemInstance): boolean {
  const d = objDef(obj.otyp)
  const s = d.skill ?? 0
  return d.objectClass === ObjectClass.WEAPON_CLASS && s >= WeaponSkill.P_BOW && s <= WeaponSkill.P_CROSSBOW
}

/** obj.h is_missile(): darts, shuriken, boomerangs */
export function isMissile(obj: ItemInstance): boolean {
  const d = objDef(obj.otyp)
  const s = d.skill ?? 0
  return (d.objectClass === ObjectClass.WEAPON_CLASS || d.objectClass === ObjectClass.TOOL_CLASS) &&
    s >= -WeaponSkill.P_BOOMERANG && s <= -WeaponSkill.P_DART
}

/** obj.h ammo_and_launcher() */
export function ammoAndLauncher(obj: ItemInstance, launcher: ItemInstance | null): boolean {
  return isAmmo(obj) && !!launcher && skillOf(obj) === -skillOf(launcher)
}

/** dothrow.c throwing_weapon(): weapons meant to be thrown (not ammo) */
export function throwingWeapon(obj: ItemInstance): boolean {
  const d = objDef(obj.otyp)
  const s = Math.abs(d.skill ?? 0)
  const isSpear = s === WeaponSkill.P_SPEAR
  const isBlade = s >= WeaponSkill.P_DAGGER && s <= WeaponSkill.P_SABER
  const isSword = s >= WeaponSkill.P_SHORT_SWORD && s <= WeaponSkill.P_SABER
  const pierce = ((d.attackType ?? 0) & 1) !== 0
  return isMissile(obj) || isSpear || (isBlade && !isSword && pierce) ||
    obj.otyp === ObjectType.WAR_HAMMER || obj.otyp === ObjectType.AKLYS
}

export class RangedCombatSystem {
  /** dothrow.c throw_obj(): how many objects fly in one volley */
  static calculateMultishot(
    rng: RandomNumberGenerator,
    obj: ItemInstance,
    launcher: ItemInstance | null,
    attacker: RangedCombatant,
    shotLimit = 0,
    nameOf: (obj: ItemInstance, plural: boolean) => string = o => objDef(o.otyp).name
  ): MultishotResult {
    let multishot = 1
    const skill = skillOf(obj)
    const d = objDef(obj.otyp)
    if (obj.quan > 1 &&
      (isAmmo(obj) ? !!launcher && skill === -skillOf(launcher) : d.objectClass === ObjectClass.WEAPON_CLASS) &&
      !(attacker.hasStatus('confused') || attacker.hasStatus('stunned'))) {
      const weak = attacker.role === ROLE_NAMES.PM_WIZARD || attacker.role === ROLE_NAMES.PM_PRIEST ||
        (attacker.role === ROLE_NAMES.PM_HEALER && skill !== WeaponSkill.P_KNIFE) ||
        (attacker.role === ROLE_NAMES.PM_TOURIST && skill !== -WeaponSkill.P_DART) ||
        attacker.hasStatus('fumbling') || attacker.dexterity <= 6
      const level = attacker.getSkillLevel(Math.abs(skill))
      if (level >= SkillLevel.P_EXPERT) multishot++
      if (level >= SkillLevel.P_SKILLED && !weak) multishot++
      switch (attacker.role) {
        case ROLE_NAMES.PM_CAVEMAN:
          if (skill === -WeaponSkill.P_SLING || skill === WeaponSkill.P_SPEAR) multishot++
          break
        case ROLE_NAMES.PM_MONK:
          if (skill === -WeaponSkill.P_SHURIKEN) multishot++
          break
        case ROLE_NAMES.PM_RANGER:
          if (skill !== WeaponSkill.P_DAGGER) multishot++
          break
        case ROLE_NAMES.PM_ROGUE:
          if (skill === WeaponSkill.P_DAGGER) multishot++
          break
        case ROLE_NAMES.PM_SAMURAI:
          if (obj.otyp === ObjectType.YA && launcher?.otyp === ObjectType.YUMI) multishot++
          break
      }
      if (!weak) {
        if (attacker.race === RACE_NAMES.PM_ELF && obj.otyp === ObjectType.ELVEN_ARROW && launcher?.otyp === ObjectType.ELVEN_BOW) multishot++
        else if (attacker.race === RACE_NAMES.PM_ORC && obj.otyp === ObjectType.ORCISH_ARROW && launcher?.otyp === ObjectType.ORCISH_BOW) multishot++
        else if (attacker.race === RACE_NAMES.PM_GNOME && skill === -WeaponSkill.P_CROSSBOW) multishot++
      }
      if (multishot > 1 && skill === -WeaponSkill.P_CROSSBOW && ammoAndLauncher(obj, launcher) &&
        acurrstr(attacker.strength) < (attacker.race === RACE_NAMES.PM_GNOME ? 16 : 18)) {
        multishot = rng.rnd(multishot)
      }
      multishot = rng.rnd(multishot)
      if (multishot > obj.quan) multishot = obj.quan
      if (shotLimit > 0 && multishot > shotLimit) multishot = shotLimit
    }
    const shot = ammoAndLauncher(obj, launcher)
    const message = multishot > 1 || shotLimit > 0
      ? `You ${shot ? 'shoot' : 'throw'} ${multishot} ${nameOf(obj, multishot !== 1)}.`
      : ''
    return { shots: multishot, message }
  }

  /** dothrow.c throwit(): how far the object flies */
  static calculateRange(obj: ItemInstance, launcher: ItemInstance | null, attacker: RangedCombatant): number {
    const crossbowing = ammoAndLauncher(obj, launcher) && Math.abs(skillOf(launcher!)) === WeaponSkill.P_CROSSBOW
    const urange = Math.floor((crossbowing ? 18 : acurrstr(attacker.strength)) / 2)
    const owt = objDef(obj.otyp).weight * (obj.otyp === ObjectType.GOLD_PIECE ? 0 : 1)
    let range = obj.otyp === ObjectType.HEAVY_IRON_BALL ? urange - Math.floor(owt / 100) : urange - Math.floor(owt / 40)
    if (range < 1) range = 1
    if (isAmmo(obj)) {
      if (ammoAndLauncher(obj, launcher)) {
        if (crossbowing) range = BOLT_LIM
        else range++
      } else if (objDef(obj.otyp).objectClass !== ObjectClass.GEM_CLASS) {
        range = Math.floor(range / 2)
      }
    }
    return Math.max(1, range)
  }

  /**
   * dothrow.c thitmonst(): the to-hit number; the object hits if it is
   * >= rnd(20).
   */
  static calculateToHit(
    obj: ItemInstance,
    launcher: ItemInstance | null,
    attacker: RangedCombatant,
    target: { data: MonsterClassData; ac: number; sleeping: boolean; canMove: boolean },
    distance: number
  ): number {
    const d = objDef(obj.otyp)
    let tmp = -1 + attacker.luck + target.ac + attacker.level
    const dex = attacker.dexterity
    if (dex < 4) tmp -= 3
    else if (dex < 6) tmp -= 2
    else if (dex < 8) tmp -= 1
    else if (dex >= 14) tmp += dex - 14
    let disttmp = 3 - distance
    if (disttmp < -4) disttmp = -4
    tmp += disttmp
    // omon_adj()
    tmp += target.data.size - MonsterSize.MZ_MEDIUM
    if (target.sleeping) tmp += 2
    if (!target.canMove || !target.data.moveSpeed) tmp += 4
    if (obj.otyp === ObjectType.BOULDER) tmp += 6
    else if (d.objectClass === ObjectClass.WEAPON_CLASS || d.objectClass === ObjectClass.GEM_CLASS ||
      (d.objectClass === ObjectClass.TOOL_CLASS && (d.skill ?? 0) !== 0)) tmp += hitval(obj, target.data)
    if ((target.data.flags2 & MonsterFlags2.M2_ORC) && attacker.race === RACE_NAMES.PM_ELF) tmp++

    if (d.objectClass === ObjectClass.WEAPON_CLASS || d.objectClass === ObjectClass.GEM_CLASS ||
      (d.objectClass === ObjectClass.TOOL_CLASS && (d.skill ?? 0) !== 0)) {
      if (isAmmo(obj)) {
        if (!ammoAndLauncher(obj, launcher)) tmp -= 4
        else {
          tmp += launcher!.spe
          tmp += weaponHitBonus(Math.abs(skillOf(launcher!)), attacker.getSkillLevel(Math.abs(skillOf(launcher!))), false)
          if ((attacker.race === RACE_NAMES.PM_ELF || attacker.role === ROLE_NAMES.PM_SAMURAI) &&
            Math.abs(skillOf(launcher!)) === WeaponSkill.P_BOW) {
            tmp++
            if (attacker.race === RACE_NAMES.PM_ELF && launcher!.otyp === ObjectType.ELVEN_BOW) tmp++
            else if (attacker.role === ROLE_NAMES.PM_SAMURAI && launcher!.otyp === ObjectType.YUMI) tmp++
          }
        }
      } else {
        if (obj.otyp === ObjectType.BOOMERANG) tmp += 4
        else if (throwingWeapon(obj)) tmp += 2
        else tmp -= 2
        tmp += weaponHitBonus(Math.abs(skillOf(obj)), attacker.getSkillLevel(Math.abs(skillOf(obj))), false)
      }
    }
    return tmp
  }

  /** uhitm.c hmon_hitmon() damage for a thrown or fired object */
  static calculateDamage(
    rng: RandomNumberGenerator,
    obj: ItemInstance,
    launcher: ItemInstance | null,
    attacker: RangedCombatant,
    target: MonsterClassData
  ): number {
    const d = objDef(obj.otyp)
    const isWeaponLike = d.objectClass === ObjectClass.WEAPON_CLASS || d.objectClass === ObjectClass.GEM_CLASS ||
      (d.objectClass === ObjectClass.TOOL_CLASS && (d.skill ?? 0) !== 0)
    let tmp: number
    let validWeaponAttack = false
    if (!isWeaponLike) {
      // hurling some other object
      tmp = d.weight > 100 ? rng.rnd(4) : rng.rnd(2)
    } else if (isLauncher(obj) || (isAmmo(obj) && !ammoAndLauncher(obj, launcher))) {
      tmp = rng.rnd(2)
      if (d.material === ObjectMaterial.SILVER && hatesSilver(target)) tmp += rng.rnd(20)
    } else {
      tmp = dmgval(rng, obj, target)
      validWeaponAttack = tmp > 1
      if ((isAmmo(obj) || isMissile(obj)) && ammoAndLauncher(obj, launcher)) {
        if (attacker.role === ROLE_NAMES.PM_SAMURAI && obj.otyp === ObjectType.YA && launcher!.otyp === ObjectType.YUMI) tmp++
        else if (attacker.race === RACE_NAMES.PM_ELF && obj.otyp === ObjectType.ELVEN_ARROW && launcher!.otyp === ObjectType.ELVEN_BOW) tmp++
      }
    }
    if (tmp > 0 && !ammoAndLauncher(obj, launcher)) tmp += dbon(attacker.strength)
    if (validWeaponAttack) {
      const wep = ammoAndLauncher(obj, launcher) ? launcher! : obj
      const s = Math.abs(skillOf(wep))
      tmp += weaponDamBonus(s, attacker.getSkillLevel(s), false)
      // slings get a strength bonus
      if (ammoAndLauncher(obj, launcher) && Math.abs(skillOf(launcher!)) === WeaponSkill.P_SLING) tmp += dbon(attacker.strength)
    }
    return Math.max(tmp, 1)
  }

  /** dothrow.c: projectiles (not magic stones) sometimes break on a hit */
  static breaksOnHit(rng: RandomNumberGenerator, obj: ItemInstance, rnl: (n: number) => number): boolean {
    const d = objDef(obj.otyp)
    const s = d.skill ?? 0
    if (!(s < WeaponSkill.P_NONE && s > -WeaponSkill.P_BOOMERANG && !d.magic)) return false
    const chance = 3 - obj.spe
    let broken = chance > 1 ? rng.rn2(chance) !== 0 : !rng.rn2(4)
    if (obj.blessed && !rnl(4)) broken = false
    return broken
  }
}

export type { ItemInstance }
