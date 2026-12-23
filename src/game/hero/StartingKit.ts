// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/* eslint-disable no-dupe-else-if -- each !rng.rn2(n) is a fresh random roll, as in u_init.c */

/**
 * Starting inventory and skills - a port of NetHack 3.6.7 u_init.c
 * (the trobj tables, ini_inv(), knows_object/knows_class, inv_subs[])
 * and weapon.c skill_init() with the Skill_X tables.
 */

import type { PlayerRace, PlayerRole } from '../../types'
import { ObjectClass } from '../../types/objects'
import { NetHackSkill as P, SkillLevel as L } from '../../data/generated/nethackConstants'
import { OBJECT_LIST } from '../../data/generated/objectData'
import { ObjectType as O, mksobj, mkobj, rne, objDef, type ItemInstance, type CreateContext, ObjectKnowledge } from '../items/Items'

const UNDEF_TYP = 0
const UNDEF_SPE = 127
const UNDEF_BLESS = 2

interface Trobj {
  otyp: number
  spe: number
  cls: ObjectClass
  quan: number
  bless: number
}

const T = (otyp: number, spe: number, cls: ObjectClass, quan: number, bless: number): Trobj => ({ otyp, spe, cls, quan, bless })
const W = ObjectClass.WEAPON_CLASS, A = ObjectClass.ARMOR_CLASS, F = ObjectClass.FOOD_CLASS, TL = ObjectClass.TOOL_CLASS
const G = ObjectClass.GEM_CLASS, PO = ObjectClass.POTION_CLASS, SC = ObjectClass.SCROLL_CLASS, SB = ObjectClass.SPBOOK_CLASS
const WA = ObjectClass.WAND_CLASS, RI = ObjectClass.RING_CLASS

function roleTable(role: PlayerRole, rng: CreateContext['rng']): Trobj[] {
  switch (role) {
    case 'Archeologist': return [
      T(O.BULLWHIP, 2, W, 1, UNDEF_BLESS), T(O.LEATHER_JACKET, 0, A, 1, UNDEF_BLESS), T(O.FEDORA, 0, A, 1, UNDEF_BLESS),
      T(O.FOOD_RATION, 0, F, 3, 0), T(O.PICK_AXE, UNDEF_SPE, TL, 1, UNDEF_BLESS), T(O.TINNING_KIT, UNDEF_SPE, TL, 1, UNDEF_BLESS),
      T(O.TOUCHSTONE, 0, G, 1, 0), T(O.SACK, 0, TL, 1, 0)]
    case 'Barbarian': {
      const axe = rng.rn2(100) >= 50
      return [T(axe ? O.BATTLE_AXE : O.TWO_HANDED_SWORD, 0, W, 1, UNDEF_BLESS), T(axe ? O.SHORT_SWORD : O.AXE, 0, W, 1, UNDEF_BLESS),
        T(O.RING_MAIL, 0, A, 1, UNDEF_BLESS), T(O.FOOD_RATION, 0, F, 1, 0)]
    }
    case 'Caveman': return [
      T(O.CLUB, 1, W, 1, UNDEF_BLESS), T(O.SLING, 2, W, 1, UNDEF_BLESS), T(O.FLINT, 0, G, rng.rn1(11, 10), UNDEF_BLESS),
      T(O.ROCK, 0, G, 3, 0), T(O.LEATHER_ARMOR, 0, A, 1, UNDEF_BLESS)]
    case 'Healer': return [
      T(O.SCALPEL, 0, W, 1, UNDEF_BLESS), T(O.LEATHER_GLOVES, 1, A, 1, UNDEF_BLESS), T(O.STETHOSCOPE, 0, TL, 1, 0),
      T(O.POT_HEALING, 0, PO, 4, UNDEF_BLESS), T(O.POT_EXTRA_HEALING, 0, PO, 4, UNDEF_BLESS), T(O.WAN_SLEEP, UNDEF_SPE, WA, 1, UNDEF_BLESS),
      T(O.SPE_HEALING, 0, SB, 1, 1), T(O.SPE_EXTRA_HEALING, 0, SB, 1, 1), T(O.SPE_STONE_TO_FLESH, 0, SB, 1, 1), T(O.APPLE, 0, F, 5, 0)]
    case 'Knight': return [
      T(O.LONG_SWORD, 1, W, 1, UNDEF_BLESS), T(O.LANCE, 1, W, 1, UNDEF_BLESS), T(O.RING_MAIL, 1, A, 1, UNDEF_BLESS),
      T(O.HELMET, 0, A, 1, UNDEF_BLESS), T(O.SMALL_SHIELD, 0, A, 1, UNDEF_BLESS), T(O.LEATHER_GLOVES, 0, A, 1, UNDEF_BLESS),
      T(O.APPLE, 0, F, 10, 0), T(O.CARROT, 0, F, 10, 0)]
    case 'Monk': {
      const book = [O.SPE_HEALING, O.SPE_PROTECTION, O.SPE_SLEEP][Math.floor(rng.rn2(90) / 30)]
      return [T(O.LEATHER_GLOVES, 2, A, 1, UNDEF_BLESS), T(O.ROBE, 1, A, 1, UNDEF_BLESS), T(book, UNDEF_SPE, SB, 1, 1),
        T(UNDEF_TYP, UNDEF_SPE, SC, 1, UNDEF_BLESS), T(O.POT_HEALING, 0, PO, 3, UNDEF_BLESS), T(O.FOOD_RATION, 0, F, 3, 0),
        T(O.APPLE, 0, F, 5, UNDEF_BLESS), T(O.ORANGE, 0, F, 5, UNDEF_BLESS), T(O.FORTUNE_COOKIE, 0, F, 3, UNDEF_BLESS)]
    }
    case 'Priest': return [
      T(O.MACE, 1, W, 1, 1), T(O.ROBE, 0, A, 1, UNDEF_BLESS), T(O.SMALL_SHIELD, 0, A, 1, UNDEF_BLESS), T(O.POT_WATER, 0, PO, 4, 1),
      T(O.CLOVE_OF_GARLIC, 0, F, 1, 0), T(O.SPRIG_OF_WOLFSBANE, 0, F, 1, 0), T(UNDEF_TYP, UNDEF_SPE, SB, 2, UNDEF_BLESS)]
    case 'Ranger': return [
      T(O.DAGGER, 1, W, 1, UNDEF_BLESS), T(O.BOW, 1, W, 1, UNDEF_BLESS), T(O.ARROW, 2, W, rng.rn1(10, 50), UNDEF_BLESS),
      T(O.ARROW, 0, W, rng.rn1(10, 30), UNDEF_BLESS), T(O.CLOAK_OF_DISPLACEMENT, 2, A, 1, UNDEF_BLESS), T(O.CRAM_RATION, 0, F, 4, 0)]
    case 'Rogue': return [
      T(O.SHORT_SWORD, 0, W, 1, UNDEF_BLESS), T(O.DAGGER, 0, W, rng.rn1(10, 6), 0), T(O.LEATHER_ARMOR, 1, A, 1, UNDEF_BLESS),
      T(O.POT_SICKNESS, 0, PO, 1, 0), T(O.LOCK_PICK, 0, TL, 1, 0), T(O.SACK, 0, TL, 1, 0)]
    case 'Samurai': return [
      T(O.KATANA, 0, W, 1, UNDEF_BLESS), T(O.SHORT_SWORD, 0, W, 1, UNDEF_BLESS), T(O.YUMI, 0, W, 1, UNDEF_BLESS),
      T(O.YA, 0, W, rng.rn1(20, 26), UNDEF_BLESS), T(O.SPLINT_MAIL, 0, A, 1, UNDEF_BLESS)]
    case 'Tourist': return [
      T(O.DART, 2, W, rng.rn1(20, 21), UNDEF_BLESS), T(UNDEF_TYP, UNDEF_SPE, F, 10, 0), T(O.POT_EXTRA_HEALING, 0, PO, 2, UNDEF_BLESS),
      T(O.SCR_MAGIC_MAPPING, 0, SC, 4, UNDEF_BLESS), T(O.HAWAIIAN_SHIRT, 0, A, 1, UNDEF_BLESS),
      T(O.EXPENSIVE_CAMERA, UNDEF_SPE, TL, 1, 0), T(O.CREDIT_CARD, 0, TL, 1, 0)]
    case 'Valkyrie': return [
      T(O.LONG_SWORD, 1, W, 1, UNDEF_BLESS), T(O.DAGGER, 0, W, 1, UNDEF_BLESS), T(O.SMALL_SHIELD, 3, A, 1, UNDEF_BLESS),
      T(O.FOOD_RATION, 0, F, 1, 0)]
    case 'Wizard': return [
      T(O.QUARTERSTAFF, 1, W, 1, 1), T(O.CLOAK_OF_MAGIC_RESISTANCE, 0, A, 1, UNDEF_BLESS), T(UNDEF_TYP, UNDEF_SPE, WA, 1, UNDEF_BLESS),
      T(UNDEF_TYP, UNDEF_SPE, RI, 2, UNDEF_BLESS), T(UNDEF_TYP, UNDEF_SPE, PO, 3, UNDEF_BLESS), T(UNDEF_TYP, UNDEF_SPE, SC, 3, UNDEF_BLESS),
      T(O.SPE_FORCE_BOLT, 0, SB, 1, 1), T(UNDEF_TYP, UNDEF_SPE, SB, 1, UNDEF_BLESS)]
  }
}

const Tinopener = [T(O.TIN_OPENER, 0, TL, 1, 0)]
const Magicmarker = [T(O.MAGIC_MARKER, UNDEF_SPE, TL, 1, 0)]
const Lamp = [T(O.OIL_LAMP, 1, TL, 1, 0)]
const Blindfold = [T(O.BLINDFOLD, 0, TL, 1, 0)]
const Leash = [T(O.LEASH, 0, TL, 1, 0)]
const Towel = [T(O.TOWEL, 0, TL, 1, 0)]
const XtraFood = [T(UNDEF_TYP, UNDEF_SPE, F, 2, 0)]

/** u_init.c inv_subs[] */
const INV_SUBS: Array<[PlayerRace, number, number]> = [
  ['Elf', O.DAGGER, O.ELVEN_DAGGER], ['Elf', O.SPEAR, O.ELVEN_SPEAR], ['Elf', O.SHORT_SWORD, O.ELVEN_SHORT_SWORD],
  ['Elf', O.BOW, O.ELVEN_BOW], ['Elf', O.ARROW, O.ELVEN_ARROW], ['Elf', O.HELMET, O.ELVEN_LEATHER_HELM],
  ['Elf', O.CLOAK_OF_DISPLACEMENT, O.ELVEN_CLOAK], ['Elf', O.CRAM_RATION, O.LEMBAS_WAFER],
  ['Orc', O.DAGGER, O.ORCISH_DAGGER], ['Orc', O.SPEAR, O.ORCISH_SPEAR], ['Orc', O.SHORT_SWORD, O.ORCISH_SHORT_SWORD],
  ['Orc', O.BOW, O.ORCISH_BOW], ['Orc', O.ARROW, O.ORCISH_ARROW], ['Orc', O.HELMET, O.ORCISH_HELM],
  ['Orc', O.SMALL_SHIELD, O.ORCISH_SHIELD], ['Orc', O.RING_MAIL, O.ORCISH_RING_MAIL], ['Orc', O.CHAIN_MAIL, O.ORCISH_CHAIN_MAIL],
  ['Orc', O.CRAM_RATION, O.TRIPE_RATION], ['Orc', O.LEMBAS_WAFER, O.TRIPE_RATION],
  ['Dwarf', O.SPEAR, O.DWARVISH_SPEAR], ['Dwarf', O.SHORT_SWORD, O.DWARVISH_SHORT_SWORD], ['Dwarf', O.HELMET, O.DWARVISH_IRON_HELM],
  ['Dwarf', O.LEMBAS_WAFER, O.CRAM_RATION],
  ['Gnome', O.BOW, O.CROSSBOW], ['Gnome', O.ARROW, O.CROSSBOW_BOLT]
]

/** Skill maxima per role (u_init.c Skill_A ... Skill_W) */
const S = (pairs: Array<[number, L]>) => pairs
const ROLE_SKILLS: Record<PlayerRole, Array<[number, L]>> = {
  Archeologist: S([[P.P_DAGGER, L.P_BASIC], [P.P_KNIFE, L.P_BASIC], [P.P_PICK_AXE, L.P_EXPERT], [P.P_SHORT_SWORD, L.P_BASIC], [P.P_SCIMITAR, L.P_SKILLED], [P.P_SABER, L.P_EXPERT], [P.P_CLUB, L.P_SKILLED], [P.P_QUARTERSTAFF, L.P_SKILLED], [P.P_SLING, L.P_SKILLED], [P.P_DART, L.P_BASIC], [P.P_BOOMERANG, L.P_EXPERT], [P.P_WHIP, L.P_EXPERT], [P.P_UNICORN_HORN, L.P_SKILLED], [P.P_ATTACK_SPELL, L.P_BASIC], [P.P_HEALING_SPELL, L.P_BASIC], [P.P_DIVINATION_SPELL, L.P_EXPERT], [P.P_MATTER_SPELL, L.P_BASIC], [P.P_RIDING, L.P_BASIC], [P.P_TWO_WEAPON_COMBAT, L.P_BASIC], [P.P_BARE_HANDED_COMBAT, L.P_EXPERT]]),
  Barbarian: S([[P.P_DAGGER, L.P_BASIC], [P.P_AXE, L.P_EXPERT], [P.P_PICK_AXE, L.P_SKILLED], [P.P_SHORT_SWORD, L.P_EXPERT], [P.P_BROAD_SWORD, L.P_SKILLED], [P.P_LONG_SWORD, L.P_SKILLED], [P.P_TWO_HANDED_SWORD, L.P_EXPERT], [P.P_SCIMITAR, L.P_SKILLED], [P.P_SABER, L.P_BASIC], [P.P_CLUB, L.P_SKILLED], [P.P_MACE, L.P_SKILLED], [P.P_MORNING_STAR, L.P_SKILLED], [P.P_FLAIL, L.P_BASIC], [P.P_HAMMER, L.P_EXPERT], [P.P_QUARTERSTAFF, L.P_BASIC], [P.P_SPEAR, L.P_SKILLED], [P.P_TRIDENT, L.P_SKILLED], [P.P_BOW, L.P_BASIC], [P.P_ATTACK_SPELL, L.P_BASIC], [P.P_ESCAPE_SPELL, L.P_BASIC], [P.P_RIDING, L.P_BASIC], [P.P_TWO_WEAPON_COMBAT, L.P_BASIC], [P.P_BARE_HANDED_COMBAT, L.P_MASTER]]),
  Caveman: S([[P.P_DAGGER, L.P_BASIC], [P.P_KNIFE, L.P_SKILLED], [P.P_AXE, L.P_SKILLED], [P.P_PICK_AXE, L.P_BASIC], [P.P_CLUB, L.P_EXPERT], [P.P_MACE, L.P_EXPERT], [P.P_MORNING_STAR, L.P_BASIC], [P.P_FLAIL, L.P_SKILLED], [P.P_HAMMER, L.P_SKILLED], [P.P_QUARTERSTAFF, L.P_EXPERT], [P.P_POLEARMS, L.P_SKILLED], [P.P_SPEAR, L.P_EXPERT], [P.P_TRIDENT, L.P_SKILLED], [P.P_BOW, L.P_SKILLED], [P.P_SLING, L.P_EXPERT], [P.P_ATTACK_SPELL, L.P_BASIC], [P.P_MATTER_SPELL, L.P_SKILLED], [P.P_BOOMERANG, L.P_EXPERT], [P.P_UNICORN_HORN, L.P_BASIC], [P.P_BARE_HANDED_COMBAT, L.P_MASTER]]),
  Healer: S([[P.P_DAGGER, L.P_SKILLED], [P.P_KNIFE, L.P_EXPERT], [P.P_SHORT_SWORD, L.P_SKILLED], [P.P_SCIMITAR, L.P_BASIC], [P.P_SABER, L.P_BASIC], [P.P_CLUB, L.P_SKILLED], [P.P_MACE, L.P_BASIC], [P.P_QUARTERSTAFF, L.P_EXPERT], [P.P_POLEARMS, L.P_BASIC], [P.P_SPEAR, L.P_BASIC], [P.P_TRIDENT, L.P_BASIC], [P.P_SLING, L.P_SKILLED], [P.P_DART, L.P_EXPERT], [P.P_SHURIKEN, L.P_SKILLED], [P.P_UNICORN_HORN, L.P_EXPERT], [P.P_HEALING_SPELL, L.P_EXPERT], [P.P_BARE_HANDED_COMBAT, L.P_BASIC]]),
  Knight: S([[P.P_DAGGER, L.P_BASIC], [P.P_KNIFE, L.P_BASIC], [P.P_AXE, L.P_SKILLED], [P.P_PICK_AXE, L.P_BASIC], [P.P_SHORT_SWORD, L.P_SKILLED], [P.P_BROAD_SWORD, L.P_SKILLED], [P.P_LONG_SWORD, L.P_EXPERT], [P.P_TWO_HANDED_SWORD, L.P_SKILLED], [P.P_SCIMITAR, L.P_BASIC], [P.P_SABER, L.P_SKILLED], [P.P_CLUB, L.P_BASIC], [P.P_MACE, L.P_SKILLED], [P.P_MORNING_STAR, L.P_SKILLED], [P.P_FLAIL, L.P_BASIC], [P.P_HAMMER, L.P_BASIC], [P.P_POLEARMS, L.P_SKILLED], [P.P_SPEAR, L.P_SKILLED], [P.P_TRIDENT, L.P_BASIC], [P.P_LANCE, L.P_EXPERT], [P.P_BOW, L.P_BASIC], [P.P_CROSSBOW, L.P_SKILLED], [P.P_ATTACK_SPELL, L.P_SKILLED], [P.P_HEALING_SPELL, L.P_SKILLED], [P.P_CLERIC_SPELL, L.P_SKILLED], [P.P_RIDING, L.P_EXPERT], [P.P_TWO_WEAPON_COMBAT, L.P_SKILLED], [P.P_BARE_HANDED_COMBAT, L.P_EXPERT]]),
  Monk: S([[P.P_QUARTERSTAFF, L.P_BASIC], [P.P_SPEAR, L.P_BASIC], [P.P_CROSSBOW, L.P_BASIC], [P.P_SHURIKEN, L.P_BASIC], [P.P_ATTACK_SPELL, L.P_BASIC], [P.P_HEALING_SPELL, L.P_EXPERT], [P.P_DIVINATION_SPELL, L.P_BASIC], [P.P_ENCHANTMENT_SPELL, L.P_BASIC], [P.P_CLERIC_SPELL, L.P_SKILLED], [P.P_ESCAPE_SPELL, L.P_SKILLED], [P.P_MATTER_SPELL, L.P_BASIC], [P.P_BARE_HANDED_COMBAT, L.P_GRAND_MASTER]]),
  Priest: S([[P.P_CLUB, L.P_EXPERT], [P.P_MACE, L.P_EXPERT], [P.P_MORNING_STAR, L.P_EXPERT], [P.P_FLAIL, L.P_EXPERT], [P.P_HAMMER, L.P_EXPERT], [P.P_QUARTERSTAFF, L.P_EXPERT], [P.P_POLEARMS, L.P_SKILLED], [P.P_SPEAR, L.P_SKILLED], [P.P_TRIDENT, L.P_SKILLED], [P.P_LANCE, L.P_BASIC], [P.P_BOW, L.P_BASIC], [P.P_SLING, L.P_BASIC], [P.P_CROSSBOW, L.P_BASIC], [P.P_DART, L.P_BASIC], [P.P_SHURIKEN, L.P_BASIC], [P.P_BOOMERANG, L.P_BASIC], [P.P_UNICORN_HORN, L.P_SKILLED], [P.P_HEALING_SPELL, L.P_EXPERT], [P.P_DIVINATION_SPELL, L.P_EXPERT], [P.P_CLERIC_SPELL, L.P_EXPERT], [P.P_BARE_HANDED_COMBAT, L.P_BASIC]]),
  Ranger: S([[P.P_DAGGER, L.P_EXPERT], [P.P_KNIFE, L.P_SKILLED], [P.P_AXE, L.P_SKILLED], [P.P_PICK_AXE, L.P_BASIC], [P.P_SHORT_SWORD, L.P_BASIC], [P.P_MORNING_STAR, L.P_BASIC], [P.P_FLAIL, L.P_SKILLED], [P.P_HAMMER, L.P_BASIC], [P.P_QUARTERSTAFF, L.P_BASIC], [P.P_POLEARMS, L.P_SKILLED], [P.P_SPEAR, L.P_EXPERT], [P.P_TRIDENT, L.P_BASIC], [P.P_BOW, L.P_EXPERT], [P.P_SLING, L.P_EXPERT], [P.P_CROSSBOW, L.P_EXPERT], [P.P_DART, L.P_EXPERT], [P.P_SHURIKEN, L.P_SKILLED], [P.P_BOOMERANG, L.P_EXPERT], [P.P_WHIP, L.P_BASIC], [P.P_HEALING_SPELL, L.P_BASIC], [P.P_DIVINATION_SPELL, L.P_EXPERT], [P.P_ESCAPE_SPELL, L.P_BASIC], [P.P_RIDING, L.P_BASIC], [P.P_BARE_HANDED_COMBAT, L.P_BASIC]]),
  Rogue: S([[P.P_DAGGER, L.P_EXPERT], [P.P_KNIFE, L.P_EXPERT], [P.P_SHORT_SWORD, L.P_EXPERT], [P.P_BROAD_SWORD, L.P_SKILLED], [P.P_LONG_SWORD, L.P_SKILLED], [P.P_TWO_HANDED_SWORD, L.P_BASIC], [P.P_SCIMITAR, L.P_SKILLED], [P.P_SABER, L.P_SKILLED], [P.P_CLUB, L.P_SKILLED], [P.P_MACE, L.P_SKILLED], [P.P_MORNING_STAR, L.P_BASIC], [P.P_FLAIL, L.P_BASIC], [P.P_HAMMER, L.P_BASIC], [P.P_POLEARMS, L.P_BASIC], [P.P_SPEAR, L.P_BASIC], [P.P_CROSSBOW, L.P_EXPERT], [P.P_DART, L.P_EXPERT], [P.P_SHURIKEN, L.P_SKILLED], [P.P_DIVINATION_SPELL, L.P_SKILLED], [P.P_ESCAPE_SPELL, L.P_SKILLED], [P.P_MATTER_SPELL, L.P_SKILLED], [P.P_RIDING, L.P_BASIC], [P.P_TWO_WEAPON_COMBAT, L.P_EXPERT], [P.P_BARE_HANDED_COMBAT, L.P_EXPERT]]),
  Samurai: S([[P.P_DAGGER, L.P_BASIC], [P.P_KNIFE, L.P_SKILLED], [P.P_SHORT_SWORD, L.P_EXPERT], [P.P_BROAD_SWORD, L.P_SKILLED], [P.P_LONG_SWORD, L.P_EXPERT], [P.P_TWO_HANDED_SWORD, L.P_EXPERT], [P.P_SCIMITAR, L.P_BASIC], [P.P_SABER, L.P_BASIC], [P.P_FLAIL, L.P_SKILLED], [P.P_QUARTERSTAFF, L.P_BASIC], [P.P_POLEARMS, L.P_SKILLED], [P.P_SPEAR, L.P_SKILLED], [P.P_LANCE, L.P_SKILLED], [P.P_BOW, L.P_EXPERT], [P.P_SHURIKEN, L.P_EXPERT], [P.P_ATTACK_SPELL, L.P_BASIC], [P.P_DIVINATION_SPELL, L.P_BASIC], [P.P_CLERIC_SPELL, L.P_SKILLED], [P.P_RIDING, L.P_SKILLED], [P.P_TWO_WEAPON_COMBAT, L.P_EXPERT], [P.P_BARE_HANDED_COMBAT, L.P_MASTER]]),
  Tourist: S([[P.P_DAGGER, L.P_EXPERT], [P.P_KNIFE, L.P_SKILLED], [P.P_AXE, L.P_BASIC], [P.P_PICK_AXE, L.P_BASIC], [P.P_SHORT_SWORD, L.P_EXPERT], [P.P_BROAD_SWORD, L.P_BASIC], [P.P_LONG_SWORD, L.P_BASIC], [P.P_TWO_HANDED_SWORD, L.P_BASIC], [P.P_SCIMITAR, L.P_SKILLED], [P.P_SABER, L.P_SKILLED], [P.P_MACE, L.P_BASIC], [P.P_MORNING_STAR, L.P_BASIC], [P.P_FLAIL, L.P_BASIC], [P.P_HAMMER, L.P_BASIC], [P.P_QUARTERSTAFF, L.P_BASIC], [P.P_POLEARMS, L.P_BASIC], [P.P_SPEAR, L.P_BASIC], [P.P_TRIDENT, L.P_BASIC], [P.P_LANCE, L.P_BASIC], [P.P_BOW, L.P_BASIC], [P.P_SLING, L.P_BASIC], [P.P_CROSSBOW, L.P_BASIC], [P.P_DART, L.P_EXPERT], [P.P_SHURIKEN, L.P_BASIC], [P.P_BOOMERANG, L.P_BASIC], [P.P_WHIP, L.P_BASIC], [P.P_UNICORN_HORN, L.P_SKILLED], [P.P_DIVINATION_SPELL, L.P_BASIC], [P.P_ENCHANTMENT_SPELL, L.P_BASIC], [P.P_ESCAPE_SPELL, L.P_SKILLED], [P.P_RIDING, L.P_BASIC], [P.P_TWO_WEAPON_COMBAT, L.P_SKILLED], [P.P_BARE_HANDED_COMBAT, L.P_SKILLED]]),
  Valkyrie: S([[P.P_DAGGER, L.P_EXPERT], [P.P_AXE, L.P_EXPERT], [P.P_PICK_AXE, L.P_SKILLED], [P.P_SHORT_SWORD, L.P_SKILLED], [P.P_BROAD_SWORD, L.P_SKILLED], [P.P_LONG_SWORD, L.P_EXPERT], [P.P_TWO_HANDED_SWORD, L.P_EXPERT], [P.P_SCIMITAR, L.P_BASIC], [P.P_SABER, L.P_BASIC], [P.P_HAMMER, L.P_EXPERT], [P.P_QUARTERSTAFF, L.P_BASIC], [P.P_POLEARMS, L.P_SKILLED], [P.P_SPEAR, L.P_SKILLED], [P.P_TRIDENT, L.P_BASIC], [P.P_LANCE, L.P_SKILLED], [P.P_SLING, L.P_BASIC], [P.P_ATTACK_SPELL, L.P_BASIC], [P.P_ESCAPE_SPELL, L.P_BASIC], [P.P_RIDING, L.P_SKILLED], [P.P_TWO_WEAPON_COMBAT, L.P_SKILLED], [P.P_BARE_HANDED_COMBAT, L.P_EXPERT]]),
  Wizard: S([[P.P_DAGGER, L.P_EXPERT], [P.P_KNIFE, L.P_SKILLED], [P.P_AXE, L.P_SKILLED], [P.P_SHORT_SWORD, L.P_BASIC], [P.P_CLUB, L.P_SKILLED], [P.P_MACE, L.P_BASIC], [P.P_QUARTERSTAFF, L.P_EXPERT], [P.P_POLEARMS, L.P_SKILLED], [P.P_SPEAR, L.P_BASIC], [P.P_TRIDENT, L.P_BASIC], [P.P_SLING, L.P_SKILLED], [P.P_DART, L.P_EXPERT], [P.P_SHURIKEN, L.P_BASIC], [P.P_ATTACK_SPELL, L.P_EXPERT], [P.P_HEALING_SPELL, L.P_SKILLED], [P.P_DIVINATION_SPELL, L.P_EXPERT], [P.P_ENCHANTMENT_SPELL, L.P_SKILLED], [P.P_CLERIC_SPELL, L.P_SKILLED], [P.P_ESCAPE_SPELL, L.P_EXPERT], [P.P_MATTER_SPELL, L.P_EXPERT], [P.P_RIDING, L.P_BASIC], [P.P_BARE_HANDED_COMBAT, L.P_BASIC]])
}

/** the school of each role's special spell (role.c spelspec) */
const SPECIAL_SPELL_SCHOOL: Record<PlayerRole, number> = {
  Archeologist: P.P_DIVINATION_SPELL, Barbarian: P.P_ESCAPE_SPELL, Caveman: P.P_MATTER_SPELL, Healer: P.P_HEALING_SPELL,
  Knight: P.P_CLERIC_SPELL, Monk: P.P_HEALING_SPELL, Priest: P.P_CLERIC_SPELL, Ranger: P.P_ESCAPE_SPELL,
  Rogue: P.P_DIVINATION_SPELL, Samurai: P.P_DIVINATION_SPELL, Tourist: P.P_ENCHANTMENT_SPELL, Valkyrie: P.P_ATTACK_SPELL,
  Wizard: P.P_ATTACK_SPELL
}

export interface SkillState {
  level: L
  max: L
  advance: number   // practice points accumulated
}

export interface StartingKit {
  items: ItemInstance[]
  gold: number
  skills: SkillState[]          // indexed by NetHackSkill
}

const isAmmo = (otyp: number) => {
  const d = objDef(otyp)
  return (d.objectClass === ObjectClass.WEAPON_CLASS || d.objectClass === ObjectClass.GEM_CLASS) &&
    (d.skill ?? 0) >= -P.P_CROSSBOW && (d.skill ?? 0) <= -P.P_BOW
}

/** knows_class(): all non-magic objects of a class become known */
function knowsClass(k: ObjectKnowledge, cls: ObjectClass): void {
  for (const def of OBJECT_LIST) if (def.objectClass === cls && !def.magic) k.discover(def.id)
}

/** practice_needed_to_advance() */
export const practiceNeeded = (level: number) => level * level * 20

export function buildStartingKit(role: PlayerRole, race: PlayerRace, ctx: CreateContext, k: ObjectKnowledge): StartingKit {
  const { rng } = ctx
  const items: ItemInstance[] = []
  let gold = 0
  const noCreate = new Set<number>()

  const iniInv = (table: Trobj[]) => {
    for (const trop of table.map(t => ({ ...t }))) {
      while (trop.quan > 0) {
        let obj: ItemInstance
        if (trop.otyp !== UNDEF_TYP) {
          obj = mksobj(ctx, trop.otyp)
        } else {
          const rejected = (o: ItemInstance) => {
            const t = o.otyp
            const d = objDef(t)
            return t === O.WAN_WISHING || noCreate.has(t) || t === O.RIN_LEVITATION || t === O.POT_HALLUCINATION ||
              t === O.POT_ACID || t === O.SCR_AMNESIA || t === O.SCR_FIRE || t === O.SCR_BLANK_PAPER ||
              t === O.SPE_BLANK_PAPER || t === O.RIN_AGGRAVATE_MONSTER || t === O.RIN_HUNGER || t === O.WAN_NOTHING ||
              (t === O.RIN_POISON_RESISTANCE && race === 'Orc') || (t === O.SCR_ENCHANT_WEAPON && role === 'Monk') ||
              (t === O.SPE_FORCE_BOLT && role === 'Wizard') ||
              (d.objectClass === ObjectClass.SPBOOK_CLASS && ((d.spellLevel ?? 0) > 3 ||
                !ROLE_SKILLS[role].some(([s]) => s === d.skill)))
          }
          obj = mkobj(ctx, trop.cls)
          while (rejected(obj)) obj = mkobj(ctx, trop.cls)
          const d = objDef(obj.otyp)
          if (d.charged && obj.spe <= 0) obj.spe = rne(rng, 3, ctx.ulevel)
          if ([O.WAN_POLYMORPH, O.RIN_POLYMORPH, O.POT_POLYMORPH].includes(obj.otyp)) noCreate.add(O.RIN_POLYMORPH_CONTROL)
          if (obj.otyp === O.RIN_POLYMORPH_CONTROL) {
            noCreate.add(O.RIN_POLYMORPH)
            noCreate.add(O.SPE_POLYMORPH)
            noCreate.add(O.POT_POLYMORPH)
          }
          if (d.objectClass === ObjectClass.RING_CLASS || d.objectClass === ObjectClass.SPBOOK_CLASS) noCreate.add(obj.otyp)
        }
        // race-specific substitutions
        const sub = INV_SUBS.find(([r, from]) => r === race && from === obj.otyp)
        if (sub) obj.otyp = sub[2]

        const d = objDef(obj.otyp)
        if (d.usesKnown) obj.known = true
        obj.bknown = true
        obj.cursed = false
        if (d.objectClass === ObjectClass.WEAPON_CLASS || d.objectClass === ObjectClass.TOOL_CLASS) {
          obj.quan = trop.quan
          trop.quan = 1
        } else if (d.objectClass === ObjectClass.GEM_CLASS && obj.otyp !== O.FLINT &&
          [O.LUCKSTONE, O.LOADSTONE, O.TOUCHSTONE, O.FLINT].includes(obj.otyp)) {
          obj.quan = 1
        }
        if (trop.spe !== UNDEF_SPE) obj.spe = trop.spe
        if (trop.bless !== UNDEF_BLESS) obj.blessed = trop.bless === 1
        if (obj.known || !d.description) k.discover(obj.otyp)
        if (obj.otyp === O.OIL_LAMP) k.discover(O.POT_OIL)
        items.push(obj)
        trop.quan--
      }
    }
  }

  iniInv(roleTable(role, rng))
  switch (role) {
    case 'Archeologist':
      if (!rng.rn2(10)) iniInv(Tinopener)
      else if (!rng.rn2(4)) iniInv(Lamp)
      else if (!rng.rn2(10)) iniInv(Magicmarker)
      k.discover(O.SACK)
      k.discover(O.TOUCHSTONE)
      break
    case 'Barbarian':
      if (!rng.rn2(6)) iniInv(Lamp)
      knowsClass(k, ObjectClass.WEAPON_CLASS)
      knowsClass(k, ObjectClass.ARMOR_CLASS)
      break
    case 'Healer':
      gold = rng.rn1(1000, 1001)
      if (!rng.rn2(25)) iniInv(Lamp)
      k.discover(O.POT_FULL_HEALING)
      break
    case 'Knight':
      knowsClass(k, ObjectClass.WEAPON_CLASS)
      knowsClass(k, ObjectClass.ARMOR_CLASS)
      break
    case 'Monk':
      if (!rng.rn2(5)) iniInv(Magicmarker)
      else if (!rng.rn2(10)) iniInv(Lamp)
      knowsClass(k, ObjectClass.ARMOR_CLASS)
      k.discover(O.SHURIKEN)
      break
    case 'Priest':
      if (!rng.rn2(10)) iniInv(Magicmarker)
      else if (!rng.rn2(10)) iniInv(Lamp)
      k.discover(O.POT_WATER)
      break
    case 'Rogue':
      if (!rng.rn2(5)) iniInv(Blindfold)
      k.discover(O.SACK)
      break
    case 'Samurai':
      if (!rng.rn2(5)) iniInv(Blindfold)
      knowsClass(k, ObjectClass.WEAPON_CLASS)
      knowsClass(k, ObjectClass.ARMOR_CLASS)
      break
    case 'Tourist':
      gold = rng.rnd(1000)
      if (!rng.rn2(25)) iniInv(Tinopener)
      else if (!rng.rn2(25)) iniInv(Leash)
      else if (!rng.rn2(25)) iniInv(Towel)
      else if (!rng.rn2(25)) iniInv(Magicmarker)
      break
    case 'Valkyrie':
      if (!rng.rn2(6)) iniInv(Lamp)
      knowsClass(k, ObjectClass.WEAPON_CLASS)
      knowsClass(k, ObjectClass.ARMOR_CLASS)
      break
    case 'Wizard':
      if (!rng.rn2(5)) iniInv(Magicmarker)
      if (!rng.rn2(5)) iniInv(Blindfold)
      break
  }
  if (race === 'Orc' && role !== 'Wizard') iniInv(XtraFood)
  const raceKnows: Partial<Record<PlayerRace, number[]>> = {
    Elf: [O.ELVEN_SHORT_SWORD, O.ELVEN_ARROW, O.ELVEN_BOW, O.ELVEN_SPEAR, O.ELVEN_DAGGER, O.ELVEN_BROADSWORD,
      O.ELVEN_MITHRIL_COAT, O.ELVEN_LEATHER_HELM, O.ELVEN_SHIELD, O.ELVEN_BOOTS, O.ELVEN_CLOAK],
    Dwarf: [O.DWARVISH_SPEAR, O.DWARVISH_SHORT_SWORD, O.DWARVISH_MATTOCK, O.DWARVISH_IRON_HELM, O.DWARVISH_MITHRIL_COAT,
      O.DWARVISH_CLOAK, O.DWARVISH_ROUNDSHIELD],
    Orc: [O.ORCISH_SHORT_SWORD, O.ORCISH_ARROW, O.ORCISH_BOW, O.ORCISH_SPEAR, O.ORCISH_DAGGER, O.ORCISH_CHAIN_MAIL,
      O.ORCISH_RING_MAIL, O.ORCISH_HELM, O.ORCISH_SHIELD, O.URUK_HAI_SHIELD, O.ORCISH_CLOAK]
  }
  for (const otyp of raceKnows[race] ?? []) k.discover(otyp)
  if (race === 'Elf' && (role === 'Priest' || role === 'Wizard')) {
    const instruments = [O.WOODEN_FLUTE, O.TOOLED_HORN, O.WOODEN_HARP, O.BELL, O.BUGLE, O.LEATHER_DRUM]
    iniInv([T(instruments[rng.rn2(instruments.length)], 0, TL, 1, 0)])
  }

  // skill_init()
  const skills: SkillState[] = []
  for (let s = 0; s < P.P_NUM_SKILLS; s++) skills[s] = { level: L.P_ISRESTRICTED, max: L.P_ISRESTRICTED, advance: 0 }
  for (const obj of items) {
    if (isAmmo(obj.otyp)) continue
    const d = objDef(obj.otyp)
    const isWep = d.objectClass === ObjectClass.WEAPON_CLASS || (d.objectClass === ObjectClass.TOOL_CLASS && (d.skill ?? 0) !== 0)
    if (isWep) skills[Math.abs(d.skill ?? 0)].level = L.P_BASIC
  }
  if (role === 'Healer' || role === 'Monk') skills[P.P_HEALING_SPELL].level = L.P_BASIC
  else if (role === 'Priest') skills[P.P_CLERIC_SPELL].level = L.P_BASIC
  else if (role === 'Wizard') {
    skills[P.P_ATTACK_SPELL].level = L.P_BASIC
    skills[P.P_ENCHANTMENT_SPELL].level = L.P_BASIC
  }
  for (const [skill, max] of ROLE_SKILLS[role]) {
    skills[skill].max = max
    if (skills[skill].level === L.P_ISRESTRICTED) skills[skill].level = L.P_UNSKILLED
  }
  if (skills[P.P_BARE_HANDED_COMBAT].max > L.P_EXPERT) skills[P.P_BARE_HANDED_COMBAT].level = L.P_BASIC
  if (role === 'Knight') skills[P.P_RIDING].level = L.P_BASIC
  for (const sk of skills) {
    if (sk.level !== L.P_ISRESTRICTED) {
      if (sk.max < sk.level) sk.max = sk.level
      sk.advance = practiceNeeded(sk.level - 1)
    }
  }
  const special = skills[SPECIAL_SPELL_SCHOOL[role]]
  if (special.level === L.P_ISRESTRICTED) {
    special.level = L.P_UNSKILLED
    special.max = L.P_BASIC
  }
  return { items, gold, skills }
}
