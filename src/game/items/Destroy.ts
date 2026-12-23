// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Destroying the hero's things - a port of NetHack 3.6.7:
 *   zap.c   destroy_item(): potions freeze, boil and explode; scrolls and
 *           spellbooks burn; rings and wands blow up in lightning
 *   worn.c  some_armor(), do_wear.c destroy_arm(): a piece of armor
 *           crumbles (destroy armor spell and scroll)
 */

import type { GameEngine } from '../GameEngine'
import { hcolor } from '../Hallucination'
import type { ItemInstance } from './Items'
import { ObjectType, objDef, xname, makeplural, weight } from './Items'
import { ObjectClass } from '../../types/objects'
import { EquipmentSlot } from '../../types/inventory'
import { DamageType as AD } from '../../data/generated/nethackConstants'

const O = ObjectType

const DESTROY_STRINGS: Array<[string, string, string]> = [
  ['freezes and shatters', 'freeze and shatter', 'shattered potion'],
  ['boils and explodes', 'boil and explode', 'boiling potion'],
  ['ignites and explodes', 'ignite and explode', 'exploding potion'],
  ['catches fire and burns', 'catch fire and burn', 'burning scroll'],
  ['catches fire and burns', 'catch fire and burn', 'burning book'],
  ['turns to dust and vanishes', 'turn to dust and vanish', ''],
  ['breaks apart and explodes', 'break apart and explode', 'exploding wand']
]

/** zap.c destroy_item(): the hero's objects of one class caught in fire, cold or lightning */
export function destroyItem(g: GameEngine, osym: ObjectClass, dmgtyp: number): void {
  const h = g.w.hero
  for (const obj of [...h.inv.getItems()]) {
    if (objDef(obj.otyp).objectClass !== osym || obj.oartifact) continue
    let skip = false
    let xresist = false
    let dmg = 0
    let dindx = 0
    const quan = obj.quan
    switch (dmgtyp) {
      case AD.AD_COLD:
        if (osym === ObjectClass.POTION_CLASS && obj.otyp !== O.POT_OIL) {
          dindx = 0
          dmg = g.rng.rnd(4)
        } else skip = true
        break
      case AD.AD_FIRE:
        xresist = g.hasIntrinsic('fire_resistance') && osym !== ObjectClass.POTION_CLASS && obj.otyp !== O.GLOB_OF_GREEN_SLIME
        if (obj.otyp === O.SCR_FIRE || obj.otyp === O.SPE_FIREBALL) skip = true
        if (obj.otyp === O.SPE_BOOK_OF_THE_DEAD) {
          skip = true
          if (!g.heroBlind()) g.pline(`The ${xname(obj, g.w.knowledge)} glows a strange ${hcolor(g, 'dark red')}, but remains intact.`)
        }
        switch (osym) {
          case ObjectClass.POTION_CLASS:
            dindx = obj.otyp !== O.POT_OIL ? 1 : 2
            dmg = g.rng.rnd(6)
            break
          case ObjectClass.SCROLL_CLASS: dindx = 3; dmg = 1; break
          case ObjectClass.SPBOOK_CLASS: dindx = 4; dmg = 1; break
          case ObjectClass.FOOD_CLASS:
            if (obj.otyp === O.GLOB_OF_GREEN_SLIME) {
              dindx = 1
              dmg = Math.floor((weight(obj) + 19) / 20)
            } else skip = true
            break
          default: skip = true
        }
        break
      case AD.AD_ELEC:
        xresist = g.hasIntrinsic('shock_resistance') && osym !== ObjectClass.RING_CLASS
        switch (osym) {
          case ObjectClass.RING_CLASS:
            if (obj.otyp === O.RIN_SHOCK_RESISTANCE) skip = true
            dindx = 5
            dmg = 0
            break
          case ObjectClass.WAND_CLASS:
            if (obj.otyp === O.WAN_LIGHTNING) skip = true
            dindx = 6
            dmg = g.rng.rnd(10)
            break
          default: skip = true
        }
        break
      default: skip = true
    }
    if (skip) continue
    let cnt = 0
    for (let i = 0; i < quan; i++) if (!g.rng.rn2(3)) cnt++
    if (!cnt) continue
    const mult = cnt === 1 ? (quan === 1 ? 0 : 1) : cnt < quan ? 2 : 3
    const name = xname(obj, g.w.knowledge, true)
    const subject = mult === 0 ? `Your ${name}` : `${mult === 1 ? 'One of' : mult === 2 ? 'Some of' : 'All of'} your ${makeplural(name)}`
    g.pline(`${subject} ${mult <= 1 ? DESTROY_STRINGS[dindx][0] : DESTROY_STRINGS[dindx][1]}!`)
    h.inv.useUp(obj, cnt)
    if (dmg) {
      if (xresist) g.pline("You aren't hurt!")
      else {
        const how = dmgtyp === AD.AD_FIRE && osym === ObjectClass.FOOD_CLASS ? 'exploding glob of slime' : DESTROY_STRINGS[dindx][2]
        g.losehp(dmg, cnt === 1 ? how : makeplural(how), cnt === 1 ? 'killed by a' : 'killed by')
      }
    }
  }
}

/** worn.c some_armor(): a random piece of the hero's armor, outer layers first */
export function someArmor(g: GameEngine): ItemInstance | null {
  const inv = g.w.hero.inv
  const at = (s: EquipmentSlot) => inv.getEquipped(s) ?? null
  let o = at(EquipmentSlot.CLOAK) ?? at(EquipmentSlot.SUIT) ?? at(EquipmentSlot.SHIRT)
  for (const s of [EquipmentSlot.HELMET, EquipmentSlot.GLOVES, EquipmentSlot.BOOTS, EquipmentSlot.SHIELD]) {
    const p = at(s)
    if (p && (!o || !g.rng.rn2(4))) o = p
  }
  return o
}

/** do_wear.c destroy_arm(): the armor crumbles; false if there was nothing to destroy */
export function destroyArm(g: GameEngine, atmp: ItemInstance | null): boolean {
  const inv = g.w.hero.inv
  if (!atmp) return false
  // artifacts usually resist
  if (atmp.oartifact && g.rng.rn2(100) < 90) return false
  const slot = Object.values(EquipmentSlot).find(s => inv.getEquipped(s as EquipmentSlot) === atmp) as EquipmentSlot | undefined
  const name = xname(atmp, g.w.knowledge)
  const msg: Partial<Record<EquipmentSlot, string>> = {
    [EquipmentSlot.CLOAK]: `Your ${name} crumbles and turns to dust!`,
    [EquipmentSlot.SUIT]: 'Your armor turns to dust and falls to the floor!',
    [EquipmentSlot.SHIRT]: 'Your shirt crumbles into tiny threads and falls apart!',
    [EquipmentSlot.HELMET]: 'Your helmet turns to dust and is blown away!',
    [EquipmentSlot.GLOVES]: 'Your gloves vanish!',
    [EquipmentSlot.BOOTS]: 'Your boots disintegrate!',
    [EquipmentSlot.SHIELD]: `Your ${name} crumbles away!`
  }
  g.pline((slot && msg[slot]) ?? `Your ${name} crumbles and turns to dust!`)
  inv.removeItem(atmp)
  return true
}
