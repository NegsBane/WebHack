// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * What is in use - a port of NetHack 3.6.7 invent.c doprinuse() and
 * tool_in_use(), for the inventory panel's highlighting (the ) [ = " ( *
 * commands themselves are replaced by that panel)
 */

import type { GameEngine } from '../GameEngine'
import { ObjectClass } from '../../types/objects'
import { ObjectType as O, objDef, type ItemInstance } from '../items/Items'

const cls = (o: ItemInstance) => objDef(o.otyp).objectClass

/** invent.c tool_in_use(): a worn blindfold, a lit lamp, a leash in use, a wielded tool */
export function toolInUse(g: GameEngine, o: ItemInstance): boolean {
  const h = g.w.hero
  if (h.blindfolded === o.oid) return true
  if (cls(o) !== ObjectClass.TOOL_CLASS) return false
  return h.inv.weapon === o || !!o.lamplit || (o.otyp === O.LEASH && !!o.leashmon)
}

/**
 * invent.c doprinuse(): worn, wielded (including the alternate weapon and
 * the quiver, as is_worn() counts them) or in use; the inventory panel
 * highlights these
 */
export function itemInUse(g: GameEngine, o: ItemInstance): boolean {
  const inv = g.w.hero.inv
  return inv.isWorn(o) || inv.weapon === o || inv.swapWeapon === o || inv.quiver === o || toolInUse(g, o)
}
