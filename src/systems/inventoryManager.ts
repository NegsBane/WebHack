// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * WebHack Inventory Manager
 *
 * The hero's inventory, ported from NetHack 3.6.7:
 *   invent.c   addinv(), assigninvlet(), merged()/mergable(), useup(),
 *              splitobj(), display_inventory() class order and headings
 *   hack.c     weight_cap(), inv_weight(), calc_capacity()
 *   do_wear.c  armor slot rules (canwearobj, select_off) and find_ac()
 *   wield.c    ready_weapon() restrictions
 */

import { ObjectClass, ArmorType } from '../types/objects'
import {
  EquipmentSlot, Encumbrance, ENCUMBRANCE_NAMES,
  type InventoryResult, type CarryStats, type InventorySection
} from '../types/inventory'
import {
  objDef, canMerge, weight, doname, xname, ObjectType,
  type ItemInstance, type ObjectKnowledge
} from '../game/items/Items'

export { EquipmentSlot, Encumbrance, ENCUMBRANCE_NAMES }

const MAX_CARR_CAP = 1000
const NOINVSYM = '#'
const GOLD_SYM = '$'
const LETTERS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'

/** flags.inv_order default and display_inventory() class headings */
const INV_ORDER: Array<[ObjectClass, string]> = [
  [ObjectClass.COIN_CLASS, 'Coins'],
  [ObjectClass.AMULET_CLASS, 'Amulets'],
  [ObjectClass.WEAPON_CLASS, 'Weapons'],
  [ObjectClass.ARMOR_CLASS, 'Armor'],
  [ObjectClass.FOOD_CLASS, 'Comestibles'],
  [ObjectClass.SCROLL_CLASS, 'Scrolls'],
  [ObjectClass.SPBOOK_CLASS, 'Spellbooks'],
  [ObjectClass.POTION_CLASS, 'Potions'],
  [ObjectClass.RING_CLASS, 'Rings'],
  [ObjectClass.WAND_CLASS, 'Wands'],
  [ObjectClass.TOOL_CLASS, 'Tools'],
  [ObjectClass.GEM_CLASS, 'Gems/Stones'],
  [ObjectClass.ROCK_CLASS, 'Boulders/Statues'],
  [ObjectClass.BALL_CLASS, 'Iron balls'],
  [ObjectClass.CHAIN_CLASS, 'Chains'],
  [ObjectClass.VENOM_CLASS, 'Venoms']
]

const ARMOR_SLOT: Record<ArmorType, EquipmentSlot> = {
  [ArmorType.ARM_SUIT]: EquipmentSlot.SUIT,
  [ArmorType.ARM_SHIELD]: EquipmentSlot.SHIELD,
  [ArmorType.ARM_HELM]: EquipmentSlot.HELMET,
  [ArmorType.ARM_GLOVES]: EquipmentSlot.GLOVES,
  [ArmorType.ARM_BOOTS]: EquipmentSlot.BOOTS,
  [ArmorType.ARM_CLOAK]: EquipmentSlot.CLOAK,
  [ArmorType.ARM_SHIRT]: EquipmentSlot.SHIRT
}

/** attrib.c ACURRSTR: strength folded into the 3..25 range */
export function acurrstr(str: number): number {
  if (str <= 18) return str
  if (str <= 121) return 19 + Math.floor(str / 50)
  return str - 100
}

/** sortloot:full - inventory lists are sorted by name within each class */
let sortInventoryByName = false
export const setSortFull = (on: boolean) => { sortInventoryByName = on }

/** invent.c sortloot(): objects by class (inventory order), then by name if asked */
export function lootSections(objs: ItemInstance[], k: ObjectKnowledge, byName: boolean): Array<{ heading: string; items: ItemInstance[] }> {
  const out: Array<{ heading: string; items: ItemInstance[] }> = []
  for (const [cls, heading] of INV_ORDER) {
    const items = objs.filter(o => objDef(o.otyp).objectClass === cls)
    if (byName) items.sort((a, b) => xname({ ...a, quan: 1 }, k).localeCompare(xname({ ...b, quan: 1 }, k)))
    if (items.length) out.push({ heading, items })
  }
  return out
}

export class WebHackInventoryManager {
  private items: ItemInstance[] = []
  private worn = new Map<EquipmentSlot, number>() // slot -> oid
  /** uswapwep: the secondary weapon */
  private swapOid?: number
  /** uquiver: the readied ammunition */
  private quiverOid?: number
  /** u.twoweap: fighting with both weapons */
  twoweap = false
  private lastinvnr = 51 // 0..51; first letter assigned is 'a'

  /* ---------------- contents ---------------- */

  getItems(): ItemInstance[] {
    return [...this.items]
  }

  get size(): number {
    return this.items.length
  }

  findByLetter(letter: string): ItemInstance | undefined {
    return this.items.find(i => i.invlet === letter)
  }

  findById(oid: number): ItemInstance | undefined {
    return this.items.find(i => i.oid === oid)
  }

  /** invent.c assigninvlet() */
  private assignLetter(obj: ItemInstance): void {
    if (objDef(obj.otyp).objectClass === ObjectClass.COIN_CLASS) {
      obj.invlet = GOLD_SYM
      return
    }
    const inuse = new Array<boolean>(52).fill(false)
    for (const other of this.items) {
      if (other === obj || !other.invlet) continue
      const idx = LETTERS.indexOf(other.invlet)
      if (idx >= 0) inuse[idx] = true
      if (other.invlet === obj.invlet) obj.invlet = undefined
    }
    if (obj.invlet && LETTERS.includes(obj.invlet)) return
    let i = this.lastinvnr + 1
    for (; i !== this.lastinvnr; i++) {
      if (i === 52) {
        i = -1
        continue
      }
      if (!inuse[i]) break
    }
    obj.invlet = inuse[i] ? NOINVSYM : LETTERS[i]
    this.lastinvnr = i
  }

  /**
   * invent.c addinv(): merge into an existing stack when possible,
   * otherwise give the object a letter. Returns the stack it ended up in.
   */
  addItem(obj: ItemInstance, noMerge = false): ItemInstance {
    const stack = noMerge ? undefined : this.items.find(i => canMerge(i, obj))
    if (stack) {
      stack.quan += obj.quan
      // merged objects keep the older age (mkobj.c merged)
      stack.age = Math.min(stack.age, obj.age)
      return stack
    }
    this.assignLetter(obj)
    this.items.push(obj)
    return obj
  }

  /** Remove a whole stack from the inventory (freeinv). */
  removeItem(obj: ItemInstance): boolean {
    const i = this.items.indexOf(obj)
    if (i < 0) return false
    this.items.splice(i, 1)
    for (const [slot, oid] of this.worn) if (oid === obj.oid) this.worn.delete(slot)
    if (this.swapOid === obj.oid) this.setSwapWeapon(null)
    if (this.quiverOid === obj.oid) this.quiverOid = undefined
    return true
  }

  /** invent.c useup(): consume one (or n) of a stack */
  useUp(obj: ItemInstance, n = 1): void {
    if (obj.quan > n) obj.quan -= n
    else this.removeItem(obj)
  }

  /**
   * invent.c splitobj(): detach `count` objects from a stack and return
   * them as a new object (not in the inventory).
   */
  splitStack(obj: ItemInstance, count: number, newOid: number): ItemInstance {
    if (count <= 0 || count >= obj.quan) {
      this.removeItem(obj)
      return obj
    }
    obj.quan -= count
    return { ...obj, oid: newOid, quan: count, invlet: undefined }
  }

  /* ---------------- weight ---------------- */

  totalWeight(): number {
    return this.items.reduce((sum, i) => sum + weight(i), 0)
  }

  /** hack.c weight_cap() */
  weightCap(stats: CarryStats): number {
    let carrcap = 25 * (acurrstr(stats.strength) + stats.constitution) + 50
    if (stats.levitating || carrcap > MAX_CARR_CAP) carrcap = MAX_CARR_CAP
    return Math.max(0, carrcap)
  }

  /** hack.c calc_capacity(); extraWeight is what you are about to add */
  capacity(stats: CarryStats, extraWeight = 0): Encumbrance {
    const wc = this.weightCap(stats)
    const wt = this.totalWeight() + extraWeight - wc
    if (wt <= 0) return Encumbrance.UNENCUMBERED
    if (wc <= 1) return Encumbrance.OVERLOADED
    const cap = Math.floor((wt * 2) / wc) + 1
    return Math.min(cap, Encumbrance.OVERLOADED)
  }

  /* ---------------- equipment ---------------- */

  getEquipped(slot: EquipmentSlot): ItemInstance | undefined {
    const oid = this.worn.get(slot)
    return oid === undefined ? undefined : this.findById(oid)
  }

  slotOf(obj: ItemInstance): EquipmentSlot | undefined {
    for (const [slot, oid] of this.worn) if (oid === obj.oid) return slot
    return undefined
  }

  isWorn(obj: ItemInstance): boolean {
    const s = this.slotOf(obj)
    return s !== undefined && s !== EquipmentSlot.WEAPON
  }

  isWielded(obj: ItemInstance): boolean {
    return this.worn.get(EquipmentSlot.WEAPON) === obj.oid
  }

  get weapon(): ItemInstance | undefined {
    return this.getEquipped(EquipmentSlot.WEAPON)
  }

  /** uswapwep */
  get swapWeapon(): ItemInstance | undefined {
    return this.swapOid === undefined ? undefined : this.items.find(i => i.oid === this.swapOid)
  }

  /** setuswapwep() */
  setSwapWeapon(obj: ItemInstance | null): void {
    this.swapOid = obj ? obj.oid : undefined
    if (!obj) this.twoweap = false
  }

  /** uquiver */
  get quiver(): ItemInstance | undefined {
    return this.quiverOid === undefined ? undefined : this.items.find(i => i.oid === this.quiverOid)
  }

  /** setuqwep() */
  setQuiver(obj: ItemInstance | null): void {
    this.quiverOid = obj ? obj.oid : undefined
  }

  /** the WornState of an item, for doname() */
  wornState(item: ItemInstance): { worn: boolean; wielded: boolean; alternate: boolean; otherHand: boolean; quivered: boolean } {
    const swap = this.swapOid === item.oid
    return { worn: this.isWorn(item), wielded: this.isWielded(item), alternate: swap && !this.twoweap, otherHand: swap && this.twoweap, quivered: this.quiverOid === item.oid }
  }

  /** Which slot an armor piece occupies */
  static armorSlot(obj: ItemInstance): EquipmentSlot | undefined {
    const def = objDef(obj.otyp)
    if (def.objectClass !== ObjectClass.ARMOR_CLASS || def.armorType === undefined) return undefined
    return ARMOR_SLOT[def.armorType]
  }

  /** wield.c ready_weapon() (null = bare hands) */
  wield(obj: ItemInstance | null): InventoryResult {
    const current = this.weapon
    if (current && current.cursed && obj !== current) {
      current.bknown = true
      return { success: false, message: `Your ${objDef(current.otyp).name} is welded to your hand!` }
    }
    if (!obj) {
      this.worn.delete(EquipmentSlot.WEAPON)
      return { success: true, message: 'You are empty handed.' }
    }
    if (this.isWorn(obj)) return { success: false, message: 'You cannot wield something you are wearing.' }
    if (objDef(obj.otyp).big && this.getEquipped(EquipmentSlot.SHIELD)) {
      return { success: false, message: 'You cannot wield a two-handed weapon while wearing a shield.' }
    }
    this.worn.set(EquipmentSlot.WEAPON, obj.oid)
    if (obj.cursed && isWeaponish(obj)) obj.bknown = true
    return { success: true, item: obj }
  }

  /** do_wear.c canwearobj() */
  canWear(obj: ItemInstance): InventoryResult {
    const slot = WebHackInventoryManager.armorSlot(obj)
    if (!slot) return { success: false, message: 'You cannot wear that!' }
    if (this.slotOf(obj)) return { success: false, message: 'You are already wearing that!' }
    const occupied = this.getEquipped(slot)
    const which: Record<string, string> = {
      [EquipmentSlot.SUIT]: 'a suit of armor', [EquipmentSlot.CLOAK]: 'a cloak', [EquipmentSlot.HELMET]: 'a helmet',
      [EquipmentSlot.SHIELD]: 'a shield', [EquipmentSlot.GLOVES]: 'gloves', [EquipmentSlot.BOOTS]: 'boots',
      [EquipmentSlot.SHIRT]: 'a shirt'
    }
    if (occupied) return { success: false, message: `You are already wearing ${which[slot]}.` }
    if (slot === EquipmentSlot.SUIT && this.getEquipped(EquipmentSlot.CLOAK)) {
      return { success: false, message: 'You are wearing a cloak.' }
    }
    if (slot === EquipmentSlot.SHIRT && (this.getEquipped(EquipmentSlot.SUIT) || this.getEquipped(EquipmentSlot.CLOAK))) {
      return { success: false, message: `You are wearing ${this.getEquipped(EquipmentSlot.CLOAK) ? 'a cloak' : 'a suit of armor'}.` }
    }
    if (slot === EquipmentSlot.SHIELD) {
      const w = this.weapon
      if (w && objDef(w.otyp).big) return { success: false, message: 'You cannot wear a shield while wielding a two-handed weapon.' }
    }
    if (slot === EquipmentSlot.GLOVES) {
      const w = this.weapon
      if (w && w.cursed) return { success: false, message: 'You cannot wear gloves over your weapon.' }
    }
    return { success: true }
  }

  wear(obj: ItemInstance): InventoryResult {
    const check = this.canWear(obj)
    if (!check.success) return check
    if (this.isWielded(obj)) this.worn.delete(EquipmentSlot.WEAPON)
    this.worn.set(WebHackInventoryManager.armorSlot(obj)!, obj.oid)
    return { success: true, item: obj }
  }

  /** do_wear.c select_off(): can this be taken off right now? */
  canTakeOff(obj: ItemInstance): InventoryResult {
    const slot = this.slotOf(obj)
    if (!slot || slot === EquipmentSlot.WEAPON) return { success: false, message: 'You are not wearing that.' }
    if ((slot === EquipmentSlot.SUIT || slot === EquipmentSlot.SHIRT) && this.getEquipped(EquipmentSlot.CLOAK)) {
      return { success: false, message: 'You are wearing a cloak over it.' }
    }
    if (slot === EquipmentSlot.SHIRT && this.getEquipped(EquipmentSlot.SUIT)) {
      return { success: false, message: 'You are wearing a suit of armor over it.' }
    }
    if (obj.cursed) {
      obj.bknown = true
      return { success: false, message: "You can't. It is cursed." }
    }
    return { success: true }
  }

  takeOff(obj: ItemInstance): InventoryResult {
    const check = this.canTakeOff(obj)
    if (!check.success) return check
    this.worn.delete(this.slotOf(obj)!)
    return { success: true, item: obj }
  }

  /** Put on a ring or amulet (do_wear.c doputon) */
  putOn(obj: ItemInstance, preferRight = false): InventoryResult {
    const cls = objDef(obj.otyp).objectClass
    if (cls === ObjectClass.AMULET_CLASS) {
      if (this.getEquipped(EquipmentSlot.AMULET)) return { success: false, message: 'You are already wearing an amulet.' }
      this.worn.set(EquipmentSlot.AMULET, obj.oid)
      return { success: true, item: obj }
    }
    if (cls !== ObjectClass.RING_CLASS) return { success: false, message: "You can't put that on." }
    if (this.slotOf(obj)) return { success: false, message: 'You are already wearing that!' }
    const left = this.getEquipped(EquipmentSlot.LEFT_RING)
    const right = this.getEquipped(EquipmentSlot.RIGHT_RING)
    if (left && right) return { success: false, message: "You're already wearing two rings." }
    const slot = (preferRight && !right) || left ? EquipmentSlot.RIGHT_RING : EquipmentSlot.LEFT_RING
    this.worn.set(slot, obj.oid)
    return { success: true, item: obj }
  }

  remove(obj: ItemInstance): InventoryResult {
    const slot = this.slotOf(obj)
    if (slot !== EquipmentSlot.AMULET && slot !== EquipmentSlot.LEFT_RING && slot !== EquipmentSlot.RIGHT_RING) {
      return { success: false, message: 'You are not wearing that.' }
    }
    if (obj.cursed) {
      obj.bknown = true
      return { success: false, message: "You can't. It is cursed." }
    }
    this.worn.delete(slot)
    return { success: true, item: obj }
  }

  /** do_wear.c find_ac() for an unpolymorphed hero (base AC 10) */
  armorClass(baseAC = 10): number {
    let uac = baseAC
    for (const [slot, oid] of this.worn) {
      const obj = this.findById(oid)
      if (!obj) continue
      if (slot === EquipmentSlot.WEAPON) continue
      if (slot === EquipmentSlot.LEFT_RING || slot === EquipmentSlot.RIGHT_RING) {
        if (obj.otyp === ObjectType.RIN_PROTECTION) uac -= obj.spe
        continue
      }
      if (slot === EquipmentSlot.AMULET) continue
      uac -= (objDef(obj.otyp).armorClass ?? 0) + obj.spe
    }
    return uac
  }

  /* ---------------- display ---------------- */

  /** display_inventory(): lines grouped by class in NetHack's order */
  sections(k: ObjectKnowledge, filter?: (obj: ItemInstance) => boolean): InventorySection[] {
    const out: InventorySection[] = []
    for (const [cls, heading] of INV_ORDER) {
      const lines = this.items
        .filter(i => objDef(i.otyp).objectClass === cls && (!filter || filter(i)))
        .sort((a, b) => sortInventoryByName
          ? xname({ ...a, quan: 1 }, k).localeCompare(xname({ ...b, quan: 1 }, k))
          : (a.invlet ?? '').localeCompare(b.invlet ?? '', 'en', { caseFirst: 'lower' }))
        .map(item => ({
          letter: item.invlet ?? NOINVSYM,
          text: doname(item, k, this.wornState(item)),
          item
        }))
      if (lines.length) out.push({ heading, lines })
    }
    return out
  }

  /** "[abc or ?*]" style letter list for getobj prompts */
  letterList(filter: (obj: ItemInstance) => boolean): string {
    const letters = this.items.filter(filter).map(i => i.invlet ?? '').filter(Boolean).sort()
    if (!letters.length) return ''
    // compress runs: a b c d -> a-d
    const parts: string[] = []
    let i = 0
    while (i < letters.length) {
      let j = i
      while (j + 1 < letters.length && letters[j + 1].charCodeAt(0) === letters[j].charCodeAt(0) + 1) j++
      parts.push(j - i >= 2 ? `${letters[i]}-${letters[j]}` : letters.slice(i, j + 1).join(''))
      i = j + 1
    }
    return parts.join('')
  }

  /* ---------------- persistence ---------------- */

  serialize(): { items: ItemInstance[]; worn: Array<[EquipmentSlot, number]>; lastinvnr: number; swapOid?: number; quiverOid?: number; twoweap?: boolean } {
    return { items: this.items.map(i => ({ ...i })), worn: [...this.worn], lastinvnr: this.lastinvnr, swapOid: this.swapOid, quiverOid: this.quiverOid, twoweap: this.twoweap }
  }

  static deserialize(data: { items: ItemInstance[]; worn: Array<[EquipmentSlot, number]>; lastinvnr: number; swapOid?: number; quiverOid?: number; twoweap?: boolean }): WebHackInventoryManager {
    const inv = new WebHackInventoryManager()
    inv.items = data.items.map(i => ({ ...i }))
    inv.worn = new Map(data.worn)
    inv.lastinvnr = data.lastinvnr
    inv.swapOid = data.swapOid
    inv.quiverOid = data.quiverOid
    inv.twoweap = !!data.twoweap
    return inv
  }
}

function isWeaponish(obj: ItemInstance): boolean {
  const d = objDef(obj.otyp)
  return d.objectClass === ObjectClass.WEAPON_CLASS || (d.objectClass === ObjectClass.TOOL_CLASS && (d.skill ?? 0) !== 0)
}
