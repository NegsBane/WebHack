// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Inventory system type definitions (NetHack invent.c / hack.c / do_wear.c)
 */

import type { ItemInstance } from '../game/items/Items'

/** Worn/wielded slots (NetHack W_* masks in prop.h) */
export enum EquipmentSlot {
  WEAPON = 'weapon',      // W_WEP
  SUIT = 'suit',          // W_ARM
  CLOAK = 'cloak',        // W_ARMC
  HELMET = 'helmet',      // W_ARMH
  SHIELD = 'shield',      // W_ARMS
  GLOVES = 'gloves',      // W_ARMG
  BOOTS = 'boots',        // W_ARMF
  SHIRT = 'shirt',        // W_ARMU
  LEFT_RING = 'left ring',   // W_RINGL
  RIGHT_RING = 'right ring', // W_RINGR
  AMULET = 'amulet'       // W_AMUL
}

/** hack.c calc_capacity() results */
export enum Encumbrance {
  UNENCUMBERED = 0,
  SLT_ENCUMBER = 1, // Burdened
  MOD_ENCUMBER = 2, // Stressed
  HVY_ENCUMBER = 3, // Strained
  EXT_ENCUMBER = 4, // Overtaxed
  OVERLOADED = 5
}

export const ENCUMBRANCE_NAMES: Record<Encumbrance, string> = {
  [Encumbrance.UNENCUMBERED]: '',
  [Encumbrance.SLT_ENCUMBER]: 'Burdened',
  [Encumbrance.MOD_ENCUMBER]: 'Stressed',
  [Encumbrance.HVY_ENCUMBER]: 'Strained',
  [Encumbrance.EXT_ENCUMBER]: 'Overtaxed',
  [Encumbrance.OVERLOADED]: 'Overloaded'
}

/** Result of an inventory operation */
export interface InventoryResult {
  success: boolean
  message?: string
  item?: ItemInstance
}

/** Attributes that determine carrying capacity */
export interface CarryStats {
  strength: number      // NetHack STR18 encoding (18/50 = 68)
  constitution: number
  levitating?: boolean
}

/** A group of inventory lines under a class heading (display_inventory) */
export interface InventorySection {
  heading: string
  lines: Array<{ letter: string; text: string; item: ItemInstance }>
}
