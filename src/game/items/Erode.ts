// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Erosion - trap.c erode_obj(), grease_protect(), mhitu.c erode_armor(),
 * zap.c burnarmor(), uhitm.c passive_obj(), objnam.c add_erosion_words(),
 * mkobj.c is_flammable()/is_rottable(), apply.c use_grease().
 */

import type { GameEngine } from '../GameEngine'
import type { GameMonster } from '../../types/gameMonster'
import { ObjectClass, ArmorType } from '../../types/objects'
import { EquipmentSlot } from '../../types/inventory'
import { objDef, xname, isFlammable, isRottable, isRustprone, isCorrodeable, type ItemInstance } from './Items'
export { isFlammable, isRottable, isRustprone, isCorrodeable, isDamageable, erosionWords } from './Items'
import { wornIn } from '../monsters/MonsterItems'
import { drainItem } from '../magic/Zap'
import { rnl } from '../actions/ItemActions'
import { DamageType as AD } from '../../data/generated/nethackConstants'

export const enum Erode { BURN, RUST, ROT, CORRODE }
export const enum ER { NOTHING, DAMAGED, DESTROYED, GREASED }
export const EF_GREASE = 1
export const EF_DESTROY = 2
export const EF_VERBOSE = 4

const MAX_ERODE = 3

/** weapon-tools (pick-axes, unicorn horns, ...) */
const isWeptool = (otyp: number) => objDef(otyp).objectClass === ObjectClass.TOOL_CLASS && (objDef(otyp).skill ?? 0) !== 0

/** trap.c erosion_matters() */
function erosionMatters(obj: ItemInstance): boolean {
  const c = objDef(obj.otyp).objectClass
  if (c === ObjectClass.TOOL_CLASS) return isWeptool(obj.otyp)
  return c === ObjectClass.WEAPON_CLASS || c === ObjectClass.ARMOR_CLASS || c === ObjectClass.BALL_CLASS || c === ObjectClass.CHAIN_CLASS
}

/** who holds an object: the hero, a monster, or nobody */
type Holder = 'hero' | GameMonster | null

function holderOf(g: GameEngine, obj: ItemInstance): Holder {
  if (g.w.hero.inv.getItems().includes(obj)) return 'hero'
  return null
}

/** trap.c grease_protect(); true if the grease wore off */
function greaseProtect(g: GameEngine, obj: ItemInstance, ostr: string | null, victim: Holder): boolean {
  const txt = 'protected by the layer of grease!'
  const vismon = victim && victim !== 'hero' && g.canSeeMonster(victim)
  const name = ostr ?? xname(obj, g.w.knowledge)
  const are = obj.quan > 1 ? 'are' : 'is'
  if (victim === 'hero') g.pline(`Your ${name} ${are} ${txt}`)
  else if (vismon) g.pline(`${g.monName(victim as GameMonster, true)}'s ${name} ${are} ${txt}`)
  if (!g.rng.rn2(2)) {
    obj.greased = false
    if (victim === 'hero') g.pline('The grease dissolves.')
    return true
  }
  return false
}

/**
 * trap.c erode_obj(): burn, rust, rot or corrode an object.  `victim` is who
 * holds it (found for the hero's own things when left out).
 */
export function erodeObj(g: GameEngine, obj: ItemInstance | undefined, ostrIn: string | null, type: Erode, flags: number, victimIn?: Holder): ER {
  if (!obj) return ER.NOTHING
  const victim = victimIn === undefined ? holderOf(g, obj) : victimIn
  const uvictim = victim === 'hero'
  const vismon = !!victim && victim !== 'hero' && g.canSeeMonster(victim)
  const visobj = !victim
  const action = ['smoulder', 'rust', 'rot', 'corrode'][type]
  const msg = ['burnt', 'rusted', 'rotten', 'corroded'][type]
  const bythe = ['heat', 'oxidation', 'decay', 'corrosion'][type]
  let vulnerable: boolean
  let checkGrease = (flags & EF_GREASE) !== 0
  const print = (flags & EF_VERBOSE) !== 0
  let primary = true
  switch (type) {
    case Erode.BURN: vulnerable = isFlammable(obj.otyp); checkGrease = false; break
    case Erode.RUST: vulnerable = isRustprone(obj.otyp); break
    case Erode.ROT: vulnerable = isRottable(obj.otyp); checkGrease = false; primary = false; break
    default: vulnerable = isCorrodeable(obj.otyp); primary = false
  }
  const erosion = (primary ? obj.oeroded : obj.oeroded2) ?? 0
  const ostr = ostrIn ?? xname({ ...obj, quan: 1 }, g.w.knowledge)
  const plural = obj.quan > 1 || /s$/.test(ostr) && /(boots|gloves|gauntlets|shoes)$/.test(ostr)
  const verb = (v: string) => (plural ? v : v === 'are' ? 'is' : `${v}s`)
  const whose = uvictim ? 'Your' : vismon ? `${g.monName(victim as GameMonster, true)}'s` : 'The'
  if (checkGrease && obj.greased) {
    greaseProtect(g, obj, ostr, victim)
    return ER.GREASED
  }
  if (!erosionMatters(obj)) return ER.NOTHING
  if (!vulnerable || (obj.erodeproof && obj.rknown)) {
    if (print && (uvictim || vismon)) g.pline(`${whose} ${ostr} ${verb('are')} not affected by ${bythe}.`)
    return ER.NOTHING
  }
  if (obj.erodeproof || (obj.blessed && !rnl(g, 4))) {
    if ((print || obj.erodeproof) && (uvictim || vismon || (visobj && g.cansee(g.heroPos.x, g.heroPos.y)))) {
      g.pline(`Somehow, ${uvictim ? 'your' : vismon ? `${g.monName(victim as GameMonster)}'s` : 'the'} ${ostr} ${verb('are')} not affected by the ${bythe}.`)
    }
    if (obj.erodeproof) obj.rknown = true
    return ER.NOTHING
  }
  if (erosion < MAX_ERODE) {
    const adverb = erosion + 1 === MAX_ERODE ? ' completely' : erosion ? ' further' : ''
    if (uvictim || vismon || visobj) g.pline(`${whose} ${ostr} ${verb(action)}${adverb}!`)
    if (primary) obj.oeroded = erosion + 1
    else obj.oeroded2 = erosion + 1
    return ER.DAMAGED
  }
  if (flags & EF_DESTROY) {
    if (uvictim || vismon || visobj) g.pline(`${whose} ${ostr} ${verb(action)} away!`)
    if (uvictim) {
      const h = g.w.hero
      if (h.inv.isWielded(obj)) h.inv.wield(null)
      h.inv.removeItem(obj)
    } else if (victim) victim.minvent = (victim.minvent ?? []).filter(o => o !== obj)
    return ER.DESTROYED
  }
  if (print) {
    if (uvictim) g.pline(`Your ${ostr} ${verb(g.heroBlind() ? 'feel' : 'look')} completely ${msg}.`)
    else if (vismon || visobj) g.pline(`${whose} ${ostr} ${verb('look')} completely ${msg}.`)
  }
  return ER.NOTHING
}

/** the armor worn in a slot, by the hero or a monster */
function armorOf(g: GameEngine, victim: 'hero' | GameMonster, slot: 'helm' | 'cloak' | 'suit' | 'shirt' | 'shield' | 'gloves' | 'boots'): ItemInstance | undefined {
  if (victim === 'hero') {
    const s = { helm: EquipmentSlot.HELMET, cloak: EquipmentSlot.CLOAK, suit: EquipmentSlot.SUIT, shirt: EquipmentSlot.SHIRT, shield: EquipmentSlot.SHIELD, gloves: EquipmentSlot.GLOVES, boots: EquipmentSlot.BOOTS }[slot]
    return g.w.hero.inv.getEquipped(s)
  }
  const t = { helm: ArmorType.ARM_HELM, cloak: ArmorType.ARM_CLOAK, suit: ArmorType.ARM_SUIT, shirt: ArmorType.ARM_SHIRT, shield: ArmorType.ARM_SHIELD, gloves: ArmorType.ARM_GLOVES, boots: ArmorType.ARM_BOOTS }[slot]
  return wornIn(victim, t)
}

/** mhitu.c erode_armor(): rust, corrosion or rot finds a piece of armor */
export function erodeArmor(g: GameEngine, victim: 'hero' | GameMonster, hurt: Erode): void {
  for (let tries = 0; tries < 50; tries++) {
    const name = (o: ItemInstance) => xname({ ...o, quan: 1 }, g.w.knowledge)
    switch (g.rng.rn2(5)) {
      case 0: {
        const t = armorOf(g, victim, 'helm')
        if (!t || erodeObj(g, t, name(t), hurt, EF_GREASE, victim) === ER.NOTHING) continue
        return
      }
      case 1: {
        // the body is always a target, whatever covers it
        const t = armorOf(g, victim, 'cloak') ?? armorOf(g, victim, 'suit') ?? armorOf(g, victim, 'shirt')
        if (t) erodeObj(g, t, name(t), hurt, EF_GREASE | EF_VERBOSE, victim)
        return
      }
      case 2: {
        const t = armorOf(g, victim, 'shield')
        if (!t || erodeObj(g, t, name(t), hurt, EF_GREASE, victim) === ER.NOTHING) continue
        return
      }
      case 3: {
        const t = armorOf(g, victim, 'gloves')
        if (!t || erodeObj(g, t, name(t), hurt, EF_GREASE, victim) === ER.NOTHING) continue
        return
      }
      default: {
        const t = armorOf(g, victim, 'boots')
        if (!t || erodeObj(g, t, name(t), hurt, EF_GREASE, victim) === ER.NOTHING) continue
        return
      }
    }
  }
}

/** zap.c burnarmor(): fire scorches a piece of armor; true if the body was hit */
export function burnarmor(g: GameEngine, victim: 'hero' | GameMonster): boolean {
  const burn = (o: ItemInstance | undefined, descr: string) => erodeObj(g, o, o ? descr : null, Erode.BURN, EF_GREASE, victim) !== ER.NOTHING
  const nm = (o: ItemInstance) => xname({ ...o, quan: 1 }, g.w.knowledge)
  for (let tries = 0; tries < 50; tries++) {
    switch (g.rng.rn2(5)) {
      case 0: {
        const o = armorOf(g, victim, 'helm')
        if (!o || !burn(o, nm(o))) continue
        return false
      }
      case 1: {
        const o = armorOf(g, victim, 'cloak') ?? armorOf(g, victim, 'suit') ?? armorOf(g, victim, 'shirt')
        if (o) burn(o, nm(o))
        return true
      }
      case 2: {
        const o = armorOf(g, victim, 'shield')
        if (!o || !burn(o, nm(o))) continue
        return false
      }
      case 3: {
        const o = armorOf(g, victim, 'gloves')
        if (!o || !burn(o, 'gloves')) continue
        return false
      }
      default: {
        const o = armorOf(g, victim, 'boots')
        if (!o || !burn(o, 'boots')) continue
        return false
      }
    }
  }
  return false
}

/** uhitm.c passive_obj(): what hitting a monster does to the weapon (or gloves) */
export function passiveObj(g: GameEngine, mon: GameMonster, obj: ItemInstance, adtyp: number): void {
  switch (adtyp) {
    case AD.AD_FIRE:
      if (!g.rng.rn2(6) && !mon.mcan && mon.monsterClass.name !== 'steam vortex') erodeObj(g, obj, null, Erode.BURN, 0)
      break
    case AD.AD_ACID:
      if (!g.rng.rn2(6)) erodeObj(g, obj, null, Erode.CORRODE, EF_GREASE)
      break
    case AD.AD_RUST:
      if (!mon.mcan) erodeObj(g, obj, null, Erode.RUST, EF_GREASE)
      break
    case AD.AD_CORR:
      if (!mon.mcan) erodeObj(g, obj, null, Erode.CORRODE, EF_GREASE)
      break
    case AD.AD_ENCH:
      if (!mon.mcan && drainItem(g, obj) && (obj.known || objDef(obj.otyp).objectClass === ObjectClass.ARMOR_CLASS)) {
        g.pline(`Your ${xname({ ...obj, quan: 1 }, g.w.knowledge)} ${obj.quan > 1 ? 'seem' : 'seems'} less effective.`)
      }
      break
  }
}
