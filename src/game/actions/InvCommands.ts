// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Inventory listing commands - a port of NetHack 3.6.7 invent.c:
 *   doprwep ')', doprarm '[', doprring '=', dopramulet '"', doprtool '(',
 *   doprinuse '*', doprgold '$', dotypeinv 'I'; do_wear.c doddoremarm 'A'
 */

import type { GameEngine } from '../GameEngine'
import { ObjectClass } from '../../types/objects'
import { EquipmentSlot } from '../../types/inventory'
import { ObjectType as O, objDef, type ItemInstance } from '../items/Items'
import { MonsterFlags1 } from '../../data/generated/nethackConstants'

const cls = (o: ItemInstance) => objDef(o.otyp).objectClass

/** invent.c display_inventory(lets): one item is a message, more are a menu */
function displayItems(g: GameEngine, filter: (o: ItemInstance) => boolean, title = ''): void {
  const sections = g.w.hero.inv.sections(g.w.knowledge, filter)
  const lines = sections.flatMap(s => s.lines)
  if (lines.length === 1) {
    g.pline(`${lines[0].letter} - ${lines[0].text}.`)
    return
  }
  const entries = sections.flatMap(sec => [{ text: sec.heading, heading: true }, ...sec.lines.map(l => ({ letter: l.letter, text: l.text }))])
  g.menu(title, entries, 'none', () => undefined)
}

/** invent.c tool_in_use(): a worn blindfold, a lit lamp, a leash in use, a wielded tool */
export function toolInUse(g: GameEngine, o: ItemInstance): boolean {
  const h = g.w.hero
  if (h.blindfolded === o.oid) return true
  if (cls(o) !== ObjectClass.TOOL_CLASS) return false
  return h.inv.weapon === o || !!o.lamplit || (o.otyp === O.LEASH && !!o.leashmon)
}

/** invent.c doprwep(): ')' */
export function doprwep(g: GameEngine): void {
  const h = g.w.hero
  const inv = h.inv
  if (!inv.weapon) {
    const form = g.heroForm()
    g.pline(`You are ${inv.getEquipped(EquipmentSlot.GLOVES) ? 'empty handed' : form && (form.flags1 & MonsterFlags1.M1_NOHANDS) ? 'handless' : 'bare handed'}.`)
    return
  }
  const wep = inv.weapon
  const swap = inv.twoweap ? inv.swapWeapon : undefined
  displayItems(g, o => o === wep || o === swap)
}

const ARMOR_SLOTS = [EquipmentSlot.SHIRT, EquipmentSlot.SUIT, EquipmentSlot.CLOAK, EquipmentSlot.HELMET, EquipmentSlot.SHIELD, EquipmentSlot.GLOVES, EquipmentSlot.BOOTS]

/** invent.c doprarm(): '[' */
export function doprarm(g: GameEngine): void {
  const inv = g.w.hero.inv
  const worn = ARMOR_SLOTS.map(s => inv.getEquipped(s)).filter((o): o is ItemInstance => !!o)
  if (!worn.length) {
    g.pline('You are not wearing any armor.')
    return
  }
  displayItems(g, o => worn.includes(o))
}

/** invent.c doprring(): '=' */
export function doprring(g: GameEngine): void {
  const inv = g.w.hero.inv
  const rings = [inv.getEquipped(EquipmentSlot.LEFT_RING), inv.getEquipped(EquipmentSlot.RIGHT_RING)].filter((o): o is ItemInstance => !!o)
  if (!rings.length) {
    g.pline('You are not wearing any rings.')
    return
  }
  displayItems(g, o => rings.includes(o))
}

/** invent.c dopramulet(): '"' */
export function dopramulet(g: GameEngine): void {
  const amu = g.w.hero.inv.getEquipped(EquipmentSlot.AMULET)
  if (!amu) {
    g.pline('You are not wearing an amulet.')
    return
  }
  displayItems(g, o => o === amu)
}

/** invent.c doprtool(): '(' */
export function doprtool(g: GameEngine): void {
  if (!g.w.hero.inv.getItems().some(o => toolInUse(g, o))) {
    g.pline('You are not using any tools.')
    return
  }
  displayItems(g, o => toolInUse(g, o))
}

/** invent.c doprinuse(): '*' everything worn, wielded or in use */
export function doprinuse(g: GameEngine): void {
  const inv = g.w.hero.inv
  const inUse = (o: ItemInstance) => inv.isWorn(o) || inv.weapon === o || (inv.twoweap && inv.swapWeapon === o) || toolInUse(g, o)
  if (!inv.getItems().some(inUse)) {
    g.pline('You are not wearing or wielding anything.')
    return
  }
  displayItems(g, inUse)
}

/** invent.c doprgold(): '$' */
export function doprgold(g: GameEngine): void {
  const n = g.w.hero.inv.getItems().filter(o => o.otyp === O.GOLD_PIECE).reduce((s, o) => s + o.quan, 0)
  if (!n) g.pline('Your wallet is empty.')
  else g.pline(`Your wallet contains ${n} ${n === 1 ? 'zorkmid' : 'zorkmids'}.`)
}

const CLASS_NAMES: Array<[ObjectClass, string, string]> = [
  [ObjectClass.COIN_CLASS, '$', 'Coins'], [ObjectClass.AMULET_CLASS, '"', 'Amulets'], [ObjectClass.WEAPON_CLASS, ')', 'Weapons'],
  [ObjectClass.ARMOR_CLASS, '[', 'Armor'], [ObjectClass.FOOD_CLASS, '%', 'Comestibles'], [ObjectClass.SCROLL_CLASS, '?', 'Scrolls'],
  [ObjectClass.SPBOOK_CLASS, '+', 'Spellbooks'], [ObjectClass.POTION_CLASS, '!', 'Potions'], [ObjectClass.RING_CLASS, '=', 'Rings'],
  [ObjectClass.WAND_CLASS, '/', 'Wands'], [ObjectClass.TOOL_CLASS, '(', 'Tools'], [ObjectClass.GEM_CLASS, '*', 'Gems/Stones'],
  [ObjectClass.ROCK_CLASS, '`', 'Boulders/Statues'], [ObjectClass.BALL_CLASS, '0', 'Iron balls'], [ObjectClass.CHAIN_CLASS, '_', 'Chains']
]

/** invent.c dotypeinv(): 'I' an inventory of one kind of thing */
export function dotypeinv(g: GameEngine): void {
  const items = g.w.hero.inv.getItems()
  if (!items.length) {
    g.pline('Not carrying anything.')
    return
  }
  type Choice = { kind: 'class'; c: ObjectClass; name: string } | { kind: 'unpaid' } | { kind: 'buc'; b: 'B' | 'U' | 'C' | 'X' }
  const entries: Array<{ letter?: string; text: string; value?: Choice; heading?: boolean }> = []
  for (const [c, sym, name] of CLASS_NAMES) if (items.some(o => cls(o) === c)) entries.push({ letter: sym, text: name, value: { kind: 'class', c, name } })
  if (items.some(o => o.unpaid)) entries.push({ letter: 'u', text: 'Unpaid items', value: { kind: 'unpaid' } })
  const buc = (o: ItemInstance) => (!o.bknown ? 'X' : o.blessed ? 'B' : o.cursed ? 'C' : 'U')
  for (const [b, text] of [['B', 'Items known to be Blessed'], ['C', 'Items known to be Cursed'], ['U', 'Items known to be Uncursed'], ['X', 'Items of unknown Bless/Curse status']] as const) {
    if (items.some(o => buc(o) === b)) entries.push({ letter: b, text, value: { kind: 'buc', b } })
  }
  g.menu('What type of object do you want an inventory of?', entries, 'one', chosen => {
    if (!chosen.length) return
    const ch = chosen[0].value as Choice
    if (ch.kind === 'class') displayItems(g, o => cls(o) === ch.c)
    else if (ch.kind === 'unpaid') displayItems(g, o => !!o.unpaid)
    else displayItems(g, o => buc(o) === ch.b)
  })
}

/** do_wear.c doddoremarm(): 'A' take off several things */
export function doddoremarm(g: GameEngine): void {
  const h = g.w.hero
  const inv = h.inv
  const removable = (o: ItemInstance) => inv.isWorn(o) || inv.weapon === o || h.blindfolded === o.oid
  if (!inv.getItems().some(removable)) {
    g.pline("You're not wearing anything.")
    return
  }
  const entries = inv.sections(g.w.knowledge, removable).flatMap(sec => [
    { text: sec.heading, heading: true },
    ...sec.lines.map(l => ({ letter: l.letter, text: l.text, value: l.item }))
  ])
  g.menu('What would you like to take off?', entries, 'any', chosen => {
    if (!chosen.length) return
    g.timed(() => {
      let any = false
      let delay = 0
      for (const c of chosen) {
        const o = c.value as ItemInstance
        if (inv.weapon === o) {
          if (o.cursed && (cls(o) === ObjectClass.WEAPON_CLASS || (objDef(o.otyp).skill ?? 0) !== 0)) {
            g.pline(`${g.itemName(o).replace(/^./, s => s.toUpperCase())} is welded to your hand!`)
            continue
          }
          inv.wield(null)
          g.pline('You are empty handed.')
          any = true
          continue
        }
        if (h.blindfolded === o.oid) {
          h.blindfolded = undefined
          g.updateVision()
          g.pline(`You were wearing ${g.itemName(o)}.`)
          any = true
          continue
        }
        const c2 = cls(o)
        if (c2 === ObjectClass.RING_CLASS || c2 === ObjectClass.AMULET_CLASS) {
          const r = inv.remove(o)
          if (!r.success) { g.pline(r.message ?? "You can't remove that."); continue }
        } else {
          const r = inv.canTakeOff(o)
          if (!r.success) { g.pline(r.message ?? "You can't take that off."); continue }
          inv.takeOff(o)
          delay += objDef(o.otyp).delay ?? 0
        }
        if (g.options.verbose) g.pline(`You were wearing ${g.itemName(o)}.`)
        any = true
      }
      // taking off armor takes its delay (do_wear.c: multi = -delay)
      if (delay > 1) g.makeHelpless(delay - 1, 'taking off clothes', 'You finish taking off your clothes.')
      g.updateVision()
      return any
    })
  })
}
