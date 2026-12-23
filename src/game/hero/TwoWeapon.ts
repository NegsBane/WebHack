// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * The secondary weapon and two-weapon combat - a port of NetHack 3.6.7
 * wield.c doswapweapon() (x), dotwoweapon() (X), can_twoweapon(),
 * untwoweapon(), drop_uswapwep().  The second swing itself is in
 * combat/Melee.ts heroAttack() (uhitm.c hitum()).
 */

import type { GameEngine } from '../GameEngine'
import type { ItemInstance } from '../items/Items'
import { objDef, xname, makeplural } from '../items/Items'
import { ObjectClass } from '../../types/objects'
import { EquipmentSlot } from '../../types/inventory'
import { MONSTER_LIST } from '../../data/monsters'
import { MonsterAttackType as AT } from '../../data/generated/nethackConstants'
import { heroForm } from './Polyself'

const isWeapon = (o: ItemInstance) => objDef(o.otyp).objectClass === ObjectClass.WEAPON_CLASS || (objDef(o.otyp).objectClass === ObjectClass.TOOL_CLASS && (objDef(o.otyp).skill ?? 0) !== 0)
const bimanual = (o: ItemInstance) => !!objDef(o.otyp).big && isWeapon(o)

/** could_twoweap(): the form (or role) has a second weapon attack */
function couldTwoweap(g: GameEngine): boolean {
  const form = heroForm(g) ?? MONSTER_LIST.find(m => m.name === g.w.hero.player.role.toLowerCase())
  return form?.attacks[1]?.attackType === AT.AT_WEAP
}

/** can_twoweapon() */
export function canTwoweapon(g: GameEngine): boolean {
  const h = g.w.hero
  const inv = h.inv
  const uwep = inv.weapon
  const swap = inv.swapWeapon
  if (!couldTwoweap(g)) {
    if (h.upolyd !== undefined) g.pline("You can't use two weapons in your current form.")
    else g.pline(`${makeplural(h.player.role)} aren't able to use two weapons at once.`)
  } else if (!uwep || !swap) {
    g.pline(`Your ${uwep ? 'left ' : swap ? 'right ' : ''}${!uwep && !swap ? 'hands are' : 'hand is'} empty.`)
  } else if (!isWeapon(uwep) || !isWeapon(swap)) {
    const o = !isWeapon(uwep) ? uwep : swap
    g.pline(`Your ${xname(o, g.w.knowledge)} ${o.quan > 1 ? "aren't weapons" : "isn't a weapon"}.`)
  } else if (bimanual(uwep) || bimanual(swap)) {
    g.pline(`Your ${xname(bimanual(uwep) ? uwep : swap, g.w.knowledge)} isn't one-handed.`)
  } else if (inv.getEquipped(EquipmentSlot.SHIELD)) {
    g.pline("You can't use two weapons while wearing a shield.")
  } else if (h.timeouts.glib || swap.cursed) {
    if (!h.timeouts.glib) swap.bknown = true
    dropUswapwep(g)
  } else return true
  return false
}

/** drop_uswapwep(): a cursed or slippery secondary weapon falls */
function dropUswapwep(g: GameEngine): void {
  const h = g.w.hero
  const swap = h.inv.swapWeapon
  if (!swap) return
  g.pline(`Your ${xname(swap, g.w.knowledge)} slips from your left hand.`)
  h.inv.removeItem(swap)
  g.level.placeObject(swap, g.heroPos.x, g.heroPos.y)
}

/** untwoweapon() */
export function untwoweapon(g: GameEngine): void {
  const inv = g.w.hero.inv
  if (inv.twoweap) {
    g.pline('You can no longer use two weapons at once.')
    inv.twoweap = false
  }
}

/** wield.c doswapweapon(): x swaps the primary and secondary weapons; true if it took time */
export function doswapweapon(g: GameEngine): boolean {
  const h = g.w.hero
  const inv = h.inv
  const form = heroForm(g)
  if (form && (form.flags1 & 0x00002000 /* M1_NOHANDS */)) {
    g.pline("Don't be ridiculous!")
    return false
  }
  const oldwep = inv.weapon ?? null
  if (oldwep?.cursed && isWeapon(oldwep)) {
    oldwep.bknown = true
    g.pline(`Your ${xname(oldwep, g.w.knowledge)} ${oldwep.quan > 1 ? 'are' : 'is'} welded to your hand!`)
    return false
  }
  const oldswap = inv.swapWeapon ?? null
  inv.setSwapWeapon(null)
  // ready_weapon(oldswap)
  if (oldswap) {
    const r = inv.wield(oldswap)
    if (!r.success) {
      g.pline(r.message ?? "You can't wield that.")
      inv.setSwapWeapon(oldswap)
      return false
    }
    g.pline(`${oldswap.invlet} - ${g.itemName(oldswap)}.`)
  } else {
    inv.wield(null)
    g.pline('You are empty handed.')
  }
  inv.setSwapWeapon(oldwep)
  if (oldwep) g.pline(`${oldwep.invlet} - ${g.itemName(oldwep)}.`)
  else g.pline('You have no secondary weapon readied.')
  if (inv.twoweap && !canTwoweapon(g)) untwoweapon(g)
  return true
}

/** wield.c dotwoweapon(): X toggles two-weapon combat; true if it took time */
export function dotwoweapon(g: GameEngine): boolean {
  const inv = g.w.hero.inv
  if (inv.twoweap) {
    g.pline('You switch to your primary weapon.')
    inv.twoweap = false
    return false
  }
  if (canTwoweapon(g)) {
    g.pline('You begin two-weapon combat.')
    inv.twoweap = true
    return g.rng.rnd(20) > g.w.hero.player.attributes.dexterity
  }
  return false
}
