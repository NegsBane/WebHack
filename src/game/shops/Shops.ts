// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Shops and shopkeepers - a port of the core of NetHack 3.6.7 shk.c and
 * shknam.c:
 *   shkinit() / nameshk()           making the shopkeeper
 *   u_entered_shop() / u_left_shop() greetings, "please pay before leaving"
 *   addtobill() / sub_one_frombill() picking things up
 *   sellobj()                       dropping things for sale
 *   dopay() / dopayobj()            the `p' command
 *   get_cost() / set_cost() / getprice()  prices
 *   rob_shop() / hot_pursuit() / rile_shk() / pacify_shk()
 *   shk_move()                      where the shopkeeper stands
 *   costly_spot(), inside_shop(), inhishop(), shkgone()
 * and hack.c check_special_room() for the other special rooms.
 *
 *   call_kops() / makekops() / kops_gone() / make_happy_shk()
 * Not ported: usage fees for unpaid tools and wands,
 * repairing shop damage, shop credit for gold dropped on the floor beyond
 * a simple credit counter.
 */

import type { GameEngine } from '../GameEngine'
import type { GameMonster, ShopkeeperState } from '../../types/gameMonster'
import { MonsterDisposition, MonsterAIState } from '../../types/gameMonster'
import { Level, RoomType, Terrain, DoorState, type Room, type Point } from '../world/Level'
import { ObjectClass, ObjectMaterial } from '../../types/objects'
import { EquipmentSlot } from '../../types/inventory'
import { objDef, ObjectType, xname, isContainer, canMerge, type ItemInstance } from '../items/Items'
import { makemon } from '../monsters/MonsterGen'
import { monsterManager } from '../../systems/monsterManager'
import { SHOPKEEPER_NAMES } from '../../data/generated/textData'
import { SHOP_TYPES, pmIndex, isShop, veggyType, type ShopType } from '../world/SpecialRooms'
import { artiCost } from '../items/Artifacts'
import { angryGuards, pacifyGuards } from '../monsters/Watch'
import { intemple } from './Temples'

/* ------------------------------------------------------------------ */
/* gold helpers                                                        */
/* ------------------------------------------------------------------ */

export function heroGold(g: GameEngine): number {
  return g.w.hero.inv.getItems().filter(i => i.otyp === ObjectType.GOLD_PIECE).reduce((s, i) => s + i.quan, 0)
}

export function monGold(mon: GameMonster): number {
  return (mon.minvent ?? []).filter(i => i.otyp === ObjectType.GOLD_PIECE).reduce((s, i) => s + i.quan, 0)
}

/** Move gold from the hero to a monster (or to nowhere if mon is null) */
export function heroPays(g: GameEngine, amount: number, mon: GameMonster | null): void {
  const inv = g.w.hero.inv
  const gold = inv.getItems().find(i => i.otyp === ObjectType.GOLD_PIECE)
  if (!gold || amount <= 0) return
  const n = Math.min(amount, gold.quan)
  inv.useUp(gold, n)
  if (mon) addMonGold(g, mon, n)
}

export function addMonGold(g: GameEngine, mon: GameMonster, n: number): void {
  if (n <= 0) return
  mon.minvent = mon.minvent ?? []
  const mg = mon.minvent.find(i => i.otyp === ObjectType.GOLD_PIECE)
  if (mg) mg.quan += n
  else {
    const gold = g.newObject(ObjectType.GOLD_PIECE, false)
    gold.quan = n
    mon.minvent.push(gold)
  }
}

function takeMonGold(mon: GameMonster, n: number): number {
  const mg = (mon.minvent ?? []).find(i => i.otyp === ObjectType.GOLD_PIECE)
  if (!mg) return 0
  const taken = Math.min(n, mg.quan)
  mg.quan -= taken
  if (mg.quan <= 0) mon.minvent = mon.minvent!.filter(i => i !== mg)
  return taken
}

/* ------------------------------------------------------------------ */
/* shop geometry                                                       */
/* ------------------------------------------------------------------ */

/** Index of the shop room the square belongs to (interior or its door), or -1 */
export function shopRoomAt(L: Level, x: number, y: number): number {
  const no = L.at(x, y).roomNo
  if (no >= 0 && isShop(L.rooms[no])) return no
  return L.rooms.findIndex(r => isShop(r) && r.doors.some(d => d.x === x && d.y === y))
}

/** hack.c in_rooms(x, y, SHOPBASE): the shop whose floor, door or walls this is */
export function shopWallsAt(L: Level, x: number, y: number): number {
  const no = shopRoomAt(L, x, y)
  if (no >= 0) return no
  return L.rooms.findIndex(r => isShop(r) && x >= r.lx - 1 && x <= r.hx + 1 && y >= r.ly - 1 && y <= r.hy + 1)
}

/** shk.c inside_shop(): strictly inside (not on the door) */
export function insideShop(L: Level, x: number, y: number): number {
  const no = L.at(x, y).roomNo
  return no >= 0 && isShop(L.rooms[no]) ? no : -1
}

export function shopkeeperOf(_g: GameEngine, L: Level, roomNo: number): GameMonster | undefined {
  if (roomNo < 0) return undefined
  return monsterManager.getMonstersOnLevel(L.key).find(m => m.isshk && m.isshk.shopRoom === roomNo && m.isshk.shopLevel === L.key)
}

/** shk.c inhishop() */
export function inhishop(L: Level, mon: GameMonster): boolean {
  const s = mon.isshk
  if (!s || s.shopLevel !== L.key) return false
  return shopRoomAt(L, mon.position.x, mon.position.y) === s.shopRoom
}

/** shk.c costly_spot(): merchandise here is for sale */
export function costlySpot(g: GameEngine, L: Level, x: number, y: number): GameMonster | undefined {
  const no = insideShop(L, x, y)
  if (no < 0) return undefined
  const shk = shopkeeperOf(g, L, no)
  if (!shk || !inhishop(L, shk)) return undefined
  if (x === shk.isshk!.pos.x && y === shk.isshk!.pos.y) return undefined
  return shk
}

export const shkName = (mon: GameMonster) => (mon.isshk ? mon.isshk.name.replace(/^[_\-+|=]/, '') : mon.monsterClass.name)
const angry = (mon: GameMonster) => mon.disposition === MonsterDisposition.HOSTILE

/* ------------------------------------------------------------------ */
/* shopkeeper creation                                                 */
/* ------------------------------------------------------------------ */

/** shknam.c nameshk() */
function nameshk(g: GameEngine, L: Level, shk: GameMonster, shp: ShopType): string {
  let nlp = SHOPKEEPER_NAMES[shp.names] ?? SHOPKEEPER_NAMES.shkgeneral
  if (shp.names === 'shklight' && L.flags.town) {
    shk.female = false
    return '+Izchak'
  }
  const nseed = Math.floor(g.w.gameSeed / 257)
  let nameWanted = L.depth + L.id.dnum * 30 + (nseed % 13) - (nseed % 5)
  if (nameWanted < 0) nameWanted += 13 + 5
  shk.female = !!(nameWanted & 1)
  let shname = ''
  const used = new Set(monsterManager.getMonstersOnLevel(L.key).filter(m => m.isshk && m !== shk).map(m => m.isshk!.name))
  for (let trycnt = 0; trycnt < 50; trycnt++) {
    if (shp.names === 'shktools') {
      shname = nlp[g.rng.rn2(nlp.length)]
      shk.female = false
    } else if (nameWanted < nlp.length) {
      shname = nlp[nameWanted]
    } else {
      const i = g.rng.rn2(nlp.length)
      if (i) shname = nlp[i - 1]
      else if (nlp !== SHOPKEEPER_NAMES.shkgeneral) {
        nlp = SHOPKEEPER_NAMES.shkgeneral
        continue
      } else shname = shk.female ? '-Lucrezia' : '+Dirk'
    }
    if (shname[0] === '_' || shname[0] === '-') shk.female = true
    else if (shname[0] === '|' || shname[0] === '+') shk.female = false
    if (!used.has(shname)) break
  }
  return shname
}

/** shknam.c shkinit(): put a shopkeeper just inside the shop door */
export function shkinit(g: GameEngine, L: Level, shp: ShopType, sroom: Room): GameMonster | null {
  const door = sroom.doors[0]
  if (!door) return null
  let sx = door.x
  let sy = door.y
  if (sx === sroom.lx - 1) sx++
  else if (sx === sroom.hx + 1) sx--
  else if (sy === sroom.ly - 1) sy++
  else if (sy === sroom.hy + 1) sy--
  else return null
  const occupant = monsterManager.getMonsterAt(sx, sy, L.key)
  if (occupant) monsterManager.destroyMonster(occupant.id)
  const shk = makemon(g.rng, pmIndex('shopkeeper'), sx, sy, L, g.heroForMonsters(), g.w.turn, { peaceful: true, noInventory: true })
  if (!shk) return null
  const roomNo = L.rooms.indexOf(sroom)
  shk.aiState = MonsterAIState.WANDERING
  shk.mtrapseen = ~0
  shk.isshk = {
    shopRoom: roomNo,
    shopType: sroom.rtype,
    shopLevel: L.key,
    door: { ...door },
    pos: { x: sx, y: sy },
    name: '',
    bill: [],
    usedUp: [],
    credit: 0,
    debit: 0,
    robbed: 0,
    following: false,
    surcharge: false,
    visitct: 0,
    customer: ''
  }
  sroom.resident = shk.id
  sroom.shopPos = { x: sx, y: sy }
  sroom.shopDoor = { ...door }
  addMonGold(g, shk, 1000 + 30 * g.rng.rnd(100))
  if (shp.names === 'shkrings') g.mongets(shk, ObjectType.TOUCHSTONE)
  // shopkeepers carry a wand of striking or similar in NetHack via m_initinv
  g.initMonsterInventory(shk, L)
  shk.isshk.name = nameshk(g, L, shk, shp)
  return shk
}

/* ------------------------------------------------------------------ */
/* prices                                                              */
/* ------------------------------------------------------------------ */

/** shk.c getprice() */
export function getprice(g: GameEngine, obj: ItemInstance, shkBuying: boolean): number {
  const def = objDef(obj.otyp)
  let tmp = def.cost
  if (obj.oartifact) {
    tmp = artiCost(obj, def.cost)
    if (shkBuying) tmp = Math.floor(tmp / 4)
  }
  switch (def.objectClass) {
    case ObjectClass.FOOD_CLASS:
      if (g.w.hero.uhs >= 2 && !shkBuying) tmp *= g.w.hero.uhs
      break
    case ObjectClass.WAND_CLASS:
      if (obj.spe === -1) tmp = 0
      break
    case ObjectClass.POTION_CLASS:
      if (obj.otyp === ObjectType.POT_WATER && !obj.blessed && !obj.cursed) tmp = 0
      break
    case ObjectClass.ARMOR_CLASS:
    case ObjectClass.WEAPON_CLASS:
      if (obj.spe > 0) tmp += 10 * obj.spe
      break
    case ObjectClass.TOOL_CLASS:
      if ((obj.otyp === ObjectType.WAX_CANDLE || obj.otyp === ObjectType.TALLOW_CANDLE) && (obj.lightTurns ?? 400) < 20 * def.cost) tmp = Math.floor(tmp / 2)
      break
  }
  return tmp
}

function heroLooksTouristy(g: GameEngine): boolean {
  const inv = g.w.hero.inv
  const p = g.w.hero.player
  const shirt = inv.getEquipped(EquipmentSlot.SHIRT)
  const suit = inv.getEquipped(EquipmentSlot.SUIT)
  const cloak = inv.getEquipped(EquipmentSlot.CLOAK)
  return (p.role === 'Tourist' && p.level < 15) || (!!shirt && !suit && !cloak)
}

const wearingDunceCap = (g: GameEngine) => g.w.hero.inv.getItems().some(i => i.otyp === ObjectType.DUNCE_CAP && g.w.hero.inv.isWorn(i))

function scale(tmp: number, multiplier: number, divisor: number): number {
  tmp *= multiplier
  if (divisor > 1) {
    tmp = Math.floor((Math.floor((tmp * 10) / divisor) + 5) / 10)
  }
  return tmp
}

/** shk.c get_cost(): what the shopkeeper charges for one of obj */
export function getCost(g: GameEngine, obj: ItemInstance, shk: GameMonster | null): number {
  let tmp = getprice(g, obj, false)
  if (!tmp) tmp = 5
  let multiplier = 1
  let divisor = 1
  const def = objDef(obj.otyp)
  if (!g.w.knowledge.isKnown(obj.otyp)) {
    if (def.objectClass === ObjectClass.GEM_CLASS && def.material === ObjectMaterial.GLASS) {
      // worthless glass is priced like a real gem of its color
      tmp = 3000
    } else if (obj.oid % 4 === 0) {
      multiplier *= 4
      divisor *= 3
    }
  }
  if (wearingDunceCap(g) || heroLooksTouristy(g)) {
    multiplier *= 4
    divisor *= 3
  }
  const cha = g.w.hero.player.attributes.charisma
  if (cha > 18) divisor *= 2
  else if (cha === 18) { multiplier *= 2; divisor *= 3 }
  else if (cha >= 16) { multiplier *= 3; divisor *= 4 }
  else if (cha <= 5) multiplier *= 2
  else if (cha <= 7) { multiplier *= 3; divisor *= 2 }
  else if (cha <= 10) { multiplier *= 4; divisor *= 3 }
  tmp = scale(tmp, multiplier, divisor)
  if (tmp <= 0) tmp = 1
  if (shk?.isshk?.surcharge) tmp += Math.floor((tmp + 2) / 3)
  return tmp
}

/** shk.c set_cost(): what the shopkeeper pays for obj (the whole stack) */
export function setCost(g: GameEngine, obj: ItemInstance, shk: GameMonster): number {
  let tmp = obj.quan * getprice(g, obj, true)
  let multiplier = 1
  let divisor = wearingDunceCap(g) || heroLooksTouristy(g) ? 3 : 2
  const def = objDef(obj.otyp)
  const shkId = parseInt(shk.id.replace(/\D/g, '').slice(-4) || '0', 10)
  if (!g.w.knowledge.isKnown(obj.otyp)) {
    if (def.objectClass === ObjectClass.GEM_CLASS) {
      if (def.material === ObjectMaterial.GEMSTONE || def.material === ObjectMaterial.GLASS) {
        tmp = (obj.otyp % (6 - (shkId % 3)) + 3) * obj.quan
        divisor = 1
      }
    } else if (tmp > 1 && !(shkId % 4)) {
      multiplier *= 3
      divisor *= 4
    }
  }
  if (tmp >= 1) {
    tmp = scale(tmp, multiplier, divisor)
    if (tmp < 1) tmp = 1
  }
  return tmp
}

/** shk.c saleable(): does this shop deal in obj? */
function saleable(shk: GameMonster, obj: ItemInstance): boolean {
  const shp = SHOP_TYPES[shk.isshk!.shopType - RoomType.SHOPBASE]
  if (!shp || shp.symb === ObjectClass.RANDOM_CLASS) return true
  const cls = objDef(obj.otyp).objectClass
  return shp.iprobs.some(([, t]) => (t === 1000 ? veggyType(obj.otyp) : t < 0 ? -t === obj.otyp : t === cls))
}

/** Price shown after an object's name: unpaid in inventory or for sale on the floor */
export function priceTag(g: GameEngine, obj: ItemInstance, carried: boolean): string {
  if (carried) {
    if (!obj.unpaid) return ''
    const shk = billingShk(g, obj)
    const entry = shk?.isshk!.bill.find(b => b.oid === obj.oid)
    const price = entry ? entry.price * obj.quan : getCost(g, obj, shk ?? null) * obj.quan
    return ` (unpaid, ${price} zorkmid${price === 1 ? '' : 's'})`
  }
  return ''
}

/** "(for sale, N zorkmids)" for an object on a costly floor square */
export function floorPriceTag(g: GameEngine, obj: ItemInstance, x: number, y: number): string {
  const L = g.level
  const shk = costlySpot(g, L, x, y)
  if (!shk || obj.noCharge || obj.otyp === ObjectType.GOLD_PIECE) return ''
  const price = getCost(g, obj, shk)
  return ` (for sale, ${price} zorkmid${price === 1 ? '' : 's'}${obj.quan > 1 ? ' each' : ''})`
}

function billingShk(g: GameEngine, obj: ItemInstance): GameMonster | undefined {
  return monsterManager.getMonstersOnLevel(g.z).find(m => m.isshk && m.isshk.bill.some(b => b.oid === obj.oid))
}

/* ------------------------------------------------------------------ */
/* billing                                                             */
/* ------------------------------------------------------------------ */

function honorific(g: GameEngine): string {
  const honored = ['good', 'honored', 'most gracious', 'esteemed']
  const h = honored[g.rng.rn2(honored.length)]
  const p = g.w.hero.player
  const female = (p as { gender?: string }).gender === 'female'
  if (p.race === 'Elf') return `${h} ${female ? 'hiril' : 'hir'}`
  if (p.race !== 'Human') return `${h} creature`
  return `${h} ${female ? 'lady' : 'sir'}`
}

/** shk.c addtobill(): the hero picks up merchandise (called before it joins the inventory) */
export function addtobill(g: GameEngine, obj: ItemInstance, x: number, y: number, silent = false): void {
  const L = g.level
  const shk = costlySpot(g, L, x, y)
  if (!shk) return
  const s = shk.isshk!
  if (obj.otyp === ObjectType.GOLD_PIECE) {
    // picking up the shopkeeper's gold puts the hero in debt
    s.debit += obj.quan
    if (!silent) g.pline(`${shkName(shk)} notes that you picked up some of the gold lying around.`)
    return
  }
  if (obj.noCharge) {
    obj.noCharge = false
    return
  }
  const price = getCost(g, obj, shk)
  obj.unpaid = true
  s.bill.push({ oid: obj.oid, price, quan: obj.quan })
  if (obj.contents) {
    for (const c of obj.contents) if (!c.noCharge && c.otyp !== ObjectType.GOLD_PIECE) {
      c.unpaid = true
      s.bill.push({ oid: c.oid, price: getCost(g, c, shk), quan: c.quan })
    }
  }
  if (silent) return
  const save = obj.quan
  obj.quan = 1
  const nm = xname(obj, g.w.knowledge)
  obj.quan = save
  const who = angry(shk) ? 'scum;' : `${honorific(g)}; only`
  g.pline(`"For you, ${who} ${price} zorkmid${price === 1 ? '' : 's'} ${save > 1 ? 'per' : 'for this'} ${nm}."`)
}

/**
 * invent.c addinv() for merchandise just put on the bill: it stacks only
 * with unpaid objects at the same price (mergable() same_price()), and
 * their bill lines become one.  Returns the stack it ended up in.
 */
export function addUnpaidToInventory(g: GameEngine, obj: ItemInstance): ItemInstance {
  const inv = g.w.hero.inv
  const shk = billingShk(g, obj)
  const bill = shk?.isshk!.bill
  const entry = bill?.find(b => b.oid === obj.oid)
  const target = entry && inv.getItems().find(i => i.unpaid && canMerge(i, obj) && bill!.find(b => b.oid === i.oid)?.price === entry.price)
  if (!shk || !entry || !target) return inv.addItem(obj, true)
  bill!.find(b => b.oid === target.oid)!.quan += entry.quan
  shk.isshk!.bill = bill!.filter(b => b !== entry)
  target.quan += obj.quan
  target.age = Math.min(target.age, obj.age)
  return target
}

/** shk.c sub_one_frombill(): an unpaid object goes back to the shop */
export function subfrombill(g: GameEngine, obj: ItemInstance, shk: GameMonster): void {
  const s = shk.isshk!
  s.bill = s.bill.filter(b => b.oid !== obj.oid)
  obj.unpaid = false
  for (const c of obj.contents ?? []) if (c.unpaid) subfrombill(g, c, shk)
}

/** The hero used up (ate, drank, read, ...) an unpaid object: it stays on the bill */
export function billUsedUp(g: GameEngine, obj: ItemInstance, n: number): void {
  if (!obj.unpaid) return
  const shk = billingShk(g, obj)
  if (!shk) return
  const s = shk.isshk!
  const entry = s.bill.find(b => b.oid === obj.oid)
  if (!entry) return
  const used = { ...obj, quan: n, unpaid: false, invlet: undefined }
  s.usedUp.push(used)
  s.debit += entry.price * n
  entry.quan -= n
  if (entry.quan <= 0) s.bill = s.bill.filter(b => b !== entry)
  g.pline(`You owe ${shkName(shk)} ${entry.price * n} zorkmid${entry.price * n === 1 ? '' : 's'}.`)
}

function billTotal(shk: GameMonster): number {
  return shk.isshk!.bill.reduce((s, b) => s + b.price * b.quan, 0)
}

/** what the hero owes (unpaid goods, used-up goods and debt) and has in credit at the shops on this level */
export function shopAccounts(g: GameEngine): Array<{ name: string; owe: number; credit: number }> {
  return monsterManager.getMonstersOnLevel(g.z).filter(m => m.isshk)
    .map(m => ({ name: shkName(m), owe: billTotal(m) + m.isshk!.debit, credit: m.isshk!.credit }))
    .filter(a => a.owe || a.credit)
}

/** shk.c setpaid(): forget the bill (items become the hero's) */
function setpaid(g: GameEngine, shk: GameMonster): void {
  const s = shk.isshk!
  const oids = new Set(s.bill.map(b => b.oid))
  const clear = (items: ItemInstance[]) => {
    for (const o of items) {
      if (oids.has(o.oid)) o.unpaid = false
      if (o.contents) clear(o.contents)
    }
  }
  clear(g.w.hero.inv.getItems())
  s.bill = []
  s.usedUp = []
  s.debit = 0
  s.credit = 0
}

/** shk.c rile_shk() */
export function rileShk(_g: GameEngine, shk: GameMonster): void {
  shk.disposition = MonsterDisposition.HOSTILE
  shk.aiState = MonsterAIState.WANDERING
  const s = shk.isshk
  if (!s || s.surcharge) return
  s.surcharge = true
  for (const b of s.bill) b.price += Math.floor((b.price + 2) / 3)
}

/** shk.c pacify_shk() */
export function pacifyShk(shk: GameMonster): void {
  shk.disposition = MonsterDisposition.PEACEFUL
  const s = shk.isshk
  if (!s || !s.surcharge) return
  s.surcharge = false
  for (const b of s.bill) {
    const reduction = Math.floor((b.price + 3) / 4)
    b.price -= reduction
  }
}

/** shk.c hot_pursuit() */
export function hotPursuit(g: GameEngine, shk: GameMonster): void {
  if (!shk.isshk) return
  rileShk(g, shk)
  shk.isshk.customer = g.w.hero.player.name
  shk.isshk.following = true
}

/** shk.c make_angry_shk() - the hero attacked or robbed the shopkeeper */
export function makeAngryShk(g: GameEngine, shk: GameMonster): void {
  const s = shk.isshk
  if (!s) return
  if (s.bill.length || s.debit || s.credit) {
    s.robbed += billTotal(shk) + s.debit - s.credit
    if (s.robbed < 0) s.robbed = 0
    setpaid(g, shk)
  }
  g.pline(`${shkName(shk)} ${angry(shk) ? 'is furious' : 'gets angry'}!`)
  hotPursuit(g, shk)
}

/** shk.c rob_shop(): the hero left with unpaid merchandise */
function robShop(g: GameEngine, shk: GameMonster): boolean {
  const s = shk.isshk!
  let total = billTotal(shk) + s.debit
  if (s.credit >= total) {
    g.pline(`Your credit of ${s.credit} zorkmid${s.credit === 1 ? '' : 's'} is used to cover your shopping bill.`)
    total = 0
  } else {
    g.pline('You escaped the shop without paying!')
    total -= s.credit
  }
  setpaid(g, shk)
  if (!total) return false
  s.robbed += total
  g.pline(`You stole ${total} zorkmid${total === 1 ? '' : 's'} worth of merchandise.`)
  if (g.w.hero.player.role !== 'Rogue') g.adjalign(-g.alignSign())
  hotPursuit(g, shk)
  return true
}

/* ------------------------------------------------------------------ */
/* entering and leaving shops (hack.c check_special_room)             */
/* ------------------------------------------------------------------ */

/** Called after the hero moved from `from` to the current position */
export function checkSpecialRoom(g: GameEngine, from: Point | null, leavingLevel = false): void {
  const L = g.level
  const here = g.heroPos
  const oldShop = from ? shopRoomAt(L, from.x, from.y) : -1
  const newShop = leavingLevel ? -1 : shopRoomAt(L, here.x, here.y)
  if (oldShop >= 0 && oldShop !== newShop) uLeftShop(g, L, oldShop, true, !leavingLevel && !!from && L.at(from.x, from.y).typ === Terrain.DOOR)
  else if (oldShop >= 0 && from && insideShop(L, from.x, from.y) >= 0 && insideShop(L, here.x, here.y) < 0) uLeftShop(g, L, oldShop, false)
  if (leavingLevel) return
  if (newShop >= 0 && newShop !== oldShop) uEnteredShop(g, L, newShop)

  // the other special rooms announce themselves once
  const roomNo = L.at(here.x, here.y).roomNo
  const oldRoom = from ? L.at(from.x, from.y).roomNo : -1
  if (roomNo < 0 || roomNo === oldRoom) return
  const room = L.rooms[roomNo]
  let rt = room.rtype
  switch (rt) {
    case RoomType.ZOO: g.pline("Welcome to David's treasure zoo!"); break
    case RoomType.SWAMP: g.pline('It looks rather muddy down here.'); break
    case RoomType.COURT: g.pline('You enter an opulent throne room!'); break
    case RoomType.LEPREHALL: g.pline('You enter a leprechaun hall!'); break
    case RoomType.MORGUE: g.pline('You have an uncanny feeling...'); break
    case RoomType.BEEHIVE: g.pline('You enter a giant beehive!'); break
    case RoomType.COCKNEST: g.pline('You enter a disgusting nest!'); break
    case RoomType.ANTHOLE: g.pline('You enter an anthole!'); break
    case RoomType.BARRACKS: {
      const soldiers = monsterManager.getMonstersOnLevel(L.key).some(m => L.at(m.position.x, m.position.y).roomNo === roomNo &&
        ['soldier', 'sergeant', 'lieutenant', 'captain'].includes(m.monsterClass.name))
      g.pline(soldiers ? 'You enter a military barracks!' : 'You enter an abandoned barracks.')
      break
    }
    case RoomType.DELPHI: {
      const oracle = monsterManager.getMonstersOnLevel(L.key).find(m => m.monsterClass.name === 'Oracle')
      if (oracle) {
        if (oracle.disposition === MonsterDisposition.HOSTILE) g.pline(`"You're in Delphi, ${g.w.hero.player.name}."`)
        else g.pline(`"Hello, ${g.w.hero.player.name}, welcome to Delphi!"`)
      }
      rt = RoomType.OROOM
      break
    }
    case RoomType.TEMPLE:
      intemple(g, L, roomNo)
      rt = RoomType.OROOM
      break
    default:
      rt = RoomType.OROOM
  }
  if (rt !== RoomType.OROOM) {
    room.rtype = RoomType.OROOM
    if (rt === RoomType.COURT || rt === RoomType.SWAMP || rt === RoomType.MORGUE || rt === RoomType.ZOO) {
      for (const mon of monsterManager.getMonstersOnLevel(L.key)) {
        if (!g.hasIntrinsic('stealth') && !g.rng.rn2(3)) mon.aiState = MonsterAIState.WANDERING
      }
    }
  }
}

/** shk.c u_entered_shop() */
function uEnteredShop(g: GameEngine, L: Level, roomNo: number): void {
  const shk = shopkeeperOf(g, L, roomNo)
  const room = L.rooms[roomNo]
  if (!shk || !inhishop(L, shk)) {
    const others = monsterManager.getMonstersOnLevel(L.key).filter(m => L.at(m.position.x, m.position.y).roomNo === roomNo)
    g.pline(`This shop ${others.length ? 'appears to be untended' : 'appears to be deserted'}.`)
    return
  }
  const s = shk.isshk!
  const plname = g.w.hero.player.name
  if (!s.visitct || s.customer !== plname) {
    s.visitct = 0
    s.following = false
    s.customer = plname
    pacifyShk(shk)
  }
  if (s.following) return
  const shopName = SHOP_TYPES[room.rtype - RoomType.SHOPBASE]?.name ?? 'shop'
  const possessive = `${shkName(shk)}'s`
  if (g.hasIntrinsic('invisible')) {
    g.pline(`${shkName(shk)} senses your presence.`)
    g.pline('"Invisible customers are not welcome!"')
    return
  }
  if (angry(shk)) g.pline(`"So, ${plname}, you dare return to ${possessive} ${shopName}?!"`)
  else if (s.robbed) g.pline(`${shkName(shk)} mutters imprecations against shoplifters.`)
  else g.pline(`"Hello, ${plname}!  Welcome${s.visitct++ ? ' again' : ''} to ${possessive} ${shopName}!"`)
  // a digging tool must be left outside
  const here = g.heroPos
  if (insideShop(L, here.x, here.y) < 0) {
    const picks = g.w.hero.inv.getItems().filter(i => i.otyp === ObjectType.PICK_AXE || i.otyp === ObjectType.DWARVISH_MATTOCK)
    if (picks.length) {
      const tool = picks.some(p => p.otyp === ObjectType.PICK_AXE) && picks.some(p => p.otyp === ObjectType.DWARVISH_MATTOCK)
        ? 'digging tool' : picks[0].otyp === ObjectType.PICK_AXE ? 'pick-axe' : 'mattock'
      const n = picks.reduce((s2, p) => s2 + p.quan, 0)
      g.pline(angry(shk) ? `"Leave the ${tool}${n > 1 ? 's' : ''} outside."` : `"Will you please leave your ${tool}${n > 1 ? 's' : ''} outside?"`)
      // the shopkeeper steps into the doorway's path
      moveShkTo(g, L, shk, s.pos)
    }
  }
}

/** shk.c u_left_shop(); nearshop: the hero just stepped out of the door */
function uLeftShop(g: GameEngine, L: Level, roomNo: number, outright: boolean, nearshop = false): void {
  const shk = shopkeeperOf(g, L, roomNo)
  if (!shk || !inhishop(L, shk)) return
  const s = shk.isshk!
  if (!s.bill.length && !s.debit) return
  if (!outright) {
    const plname = g.w.hero.player.name
    g.pline(angry(shk) ? `"${plname}!  Don't you leave without paying!"` : `"${plname}!  Please pay before leaving."`)
    return
  }
  if (robShop(g, shk)) callKops(g, shk, nearshop)
}

const KOPS = ['Keystone Kop', 'Kop Sergeant', 'Kop Lieutenant', 'Kop Kaptain']

/** shk.c makekops(): a swarm of Kops around a spot */
function makekops(g: GameEngine, mm: Point): void {
  const cnt = Math.abs(g.w.depth) + g.rng.rnd(5)
  const kCnt = [cnt, Math.floor(cnt / 3) + 1, Math.floor(cnt / 6), Math.floor(cnt / 9)]
  let at = { ...mm }
  for (let k = 0; k < 4; k++) {
    let n = kCnt[k]
    if (!n) break
    while (n--) {
      const spot = g.nearbyFree(at)
      if (!spot) break
      if (g.createMonsterAt(KOPS[k], spot.x, spot.y)) at = spot
    }
  }
}

/** shk.c call_kops() */
export function callKops(g: GameEngine, shk: GameMonster, nearshop: boolean): void {
  if (!g.w.hero.timeouts.deaf) g.pline('An alarm sounds!')
  angryGuards(g, !!g.w.hero.timeouts.deaf)
  if (nearshop) {
    // create swarm around you, if you merely "stepped out"
    g.pline('The Keystone Kops appear!')
    makekops(g, g.heroPos)
    return
  }
  g.pline('The Keystone Kops are after you!')
  // create swarm near down staircase (hinders return to level)
  const L = g.level
  if (L.dnstair) makekops(g, L.dnstair)
  // create swarm near shopkeeper (hinders return to shop)
  makekops(g, shk.position)
}

/** shk.c kops_gone() */
export function kopsGone(g: GameEngine, silent: boolean): void {
  let cnt = 0
  for (const m of monsterManager.getMonstersOnLevel(g.z)) {
    if (m.monsterClass.symbol !== 'K') continue
    if (g.canSeeMonster(m)) cnt++
    monsterManager.destroyMonster(m.id)
  }
  if (cnt && !silent) g.pline(`The Kop${cnt === 1 ? '' : 's'} (disappointed) vanish${cnt === 1 ? 'es' : ''} into thin air.`)
}

/** shk.c make_happy_shk() */
export function makeHappyShk(g: GameEngine, shk: GameMonster, silentkops: boolean): void {
  const s = shk.isshk!
  const wasmad = angry(shk)
  pacifyShk(shk)
  s.following = false
  s.robbed = 0
  if (g.w.hero.player.role !== 'Rogue') g.adjalign(g.alignSign())
  if (!inhishop(g.level, shk)) {
    const vanished = g.canSeeMonster(shk)
    if (s.shopLevel === g.z) {
      moveShkTo(g, g.level, shk, s.pos)
      if (vanished && !g.canSeeMonster(shk)) g.pline(`Satisfied, ${shkName(shk)} suddenly disappears!`)
    }
  } else if (wasmad) g.pline(`${shkName(shk)} calms down.`)
  // make_happy_shoppers()
  const angryLeft = monsterManager.getMonstersOnLevel(g.z).some(m => m.isshk && angry(m))
  if (!angryLeft) {
    kopsGone(g, silentkops)
    pacifyGuards(g)
  }
}

/** The hero is leaving the level (stairs, trap door, level teleport) */
export function heroLeavingLevel(g: GameEngine): void {
  checkSpecialRoom(g, g.heroPos, true)
}

/* ------------------------------------------------------------------ */
/* the hero picks up / drops things in a shop                          */
/* ------------------------------------------------------------------ */

interface PendingSale { obj: ItemInstance; shk: GameMonster; offer: number }
const pendingSales: PendingSale[] = []
let sellResponse: string | null = null

/** shk.c sellobj(): an object was just dropped at x,y */
export function sellobj(g: GameEngine, obj: ItemInstance, x: number, y: number): void {
  const L = g.level
  const shk = costlySpot(g, L, x, y)
  if (!shk) return
  if (obj.unpaid && !obj.contents?.length && obj.otyp !== ObjectType.GOLD_PIECE) {
    subfrombill(g, obj, shk)
    return
  }
  const s = shk.isshk!
  if (obj.otyp === ObjectType.GOLD_PIECE) {
    // gold dropped in a shop pays off debt, then becomes credit
    let amt = obj.quan
    L.removeObject(obj, x, y)
    addMonGold(g, shk, amt)
    if (s.debit) {
      const pay = Math.min(s.debit, amt)
      s.debit -= pay
      amt -= pay
      g.pline(s.debit ? `Your debt is reduced by ${pay} zorkmids.` : 'Your debt is paid off.')
    }
    if (amt > 0) {
      s.credit += amt
      g.pline(`You have ${s.credit} zorkmid${s.credit === 1 ? '' : 's'} credit at ${shkName(shk)}'s shop.`)
    }
    return
  }
  if (obj.unpaid) subfrombill(g, obj, shk)
  const offer = saleable(shk, obj) ? setCost(g, obj, shk) : 0
  if (!offer || angry(shk)) {
    obj.noCharge = true
    g.pline(`${shkName(shk)} seems uninterested.`)
    return
  }
  pendingSales.push({ obj, shk, offer })
}

/** Ask about each dropped item the shopkeeper wants to buy (after the drop command) */
export function processPendingSales(g: GameEngine): void {
  const sale = pendingSales.shift()
  if (!sale) {
    sellResponse = null
    return
  }
  const { obj, shk, offer } = sale
  const shkMoney = monGold(shk)
  const pay = Math.min(offer, shkMoney)
  const finish = (c: string) => {
    if (c === 'a') sellResponse = 'y'
    if (c === 'q') sellResponse = 'n'
    if (c === 'y' || c === 'a') {
      takeMonGold(shk, pay)
      const gold = g.newObject(ObjectType.GOLD_PIECE, false)
      gold.quan = pay
      if (pay > 0) g.w.hero.inv.addItem(gold)
      obj.noCharge = false
      g.pline(`You sold ${g.itemName(obj)} for ${pay} gold piece${pay === 1 ? '' : 's'}.`)
    } else obj.noCharge = true
    processPendingSales(g)
  }
  if (shkMoney <= 0) {
    g.pline(`${shkName(shk)} cannot pay you at present.`)
    obj.noCharge = true
    processPendingSales(g)
    return
  }
  if (sellResponse) {
    finish(sellResponse)
    return
  }
  const one = obj.quan === 1
  g.yn(`${shkName(shk)} offers${offer > shkMoney ? ' only' : ''} ${pay} gold piece${pay === 1 ? '' : 's'} for your ${xname(obj, g.w.knowledge)}.  Sell ${one ? 'it' : 'them'}?`, finish, 'ynaq', 'y')
}

/* ------------------------------------------------------------------ */
/* paying                                                              */
/* ------------------------------------------------------------------ */

/** shk.c dopay() */
export function dopay(g: GameEngine): boolean {
  const L = g.level
  const shks = monsterManager.getMonstersOnLevel(L.key).filter(m => m.isshk)
  const here = g.heroPos
  const near = (m: GameMonster) => Math.max(Math.abs(m.position.x - here.x), Math.abs(m.position.y - here.y)) <= 1
  let shk = shks.find(m => angry(m) && near(m))
  if (!shk) {
    if (!shks.length) {
      g.pline('There appears to be no shopkeeper here to receive your payment.')
      return false
    }
    const room = shopRoomAt(L, here.x, here.y)
    shk = shks.find(m => m.isshk!.shopRoom === room && inhishop(L, m)) ?? shks.find(near)
    if (!shk) {
      g.pline(`${shkName(shks[0])} is not near enough to receive your payment.`)
      return false
    }
  }
  const s = shk.isshk!
  const umoney = heroGold(g)
  if (angry(shk)) {
    const ltmp = s.robbed || 1000
    if (umoney + s.credit < ltmp) {
      g.pline(`But in order to appease ${shkName(shk)},`)
      g.pline(`you will have to pay ${ltmp} zorkmids.  Besides, you don't have enough to interest ${shk.female ? 'her' : 'him'}.`)
      return true
    }
    heroPays(g, ltmp, shk)
    g.pline(`You try to appease ${shkName(shk)} by giving ${shk.female ? 'her' : 'him'} ${ltmp} gold pieces.`)
    makeHappyShk(g, shk, false)
    return true
  }
  if (!s.bill.length && !s.debit) {
    g.pline(s.robbed ? `${shkName(shk)} mutters about shoplifters.` : `You do not owe ${shkName(shk)} anything.`)
    if (s.following) {
      s.following = false
      g.pline(`"Hello, ${g.w.hero.player.name}!  I was looking for ${s.customer}."`)
    }
    return true
  }
  // debit first (used-up items, gold picked up)
  if (s.debit) {
    const dtmp = s.debit
    if (umoney + s.credit < dtmp) {
      g.pline(`You don't have enough money to pay your debt of ${dtmp} zorkmids.`)
      return true
    }
    const fromCredit = Math.min(s.credit, dtmp)
    s.credit -= fromCredit
    heroPays(g, dtmp - fromCredit, shk)
    for (const used of s.usedUp) g.pline(`You paid for ${g.itemName(used)}.`)
    s.usedUp = []
    s.debit = 0
    g.pline(`You pay ${shkName(shk)} ${dtmp} zorkmid${dtmp === 1 ? '' : 's'}.`)
  }
  // then each unpaid object, cheapest first
  const items = g.w.hero.inv.getItems().flatMap(i => [i, ...(i.contents ?? [])])
  const entries = [...s.bill].sort((a, b) => a.price * a.quan - b.price * b.quan)
  let bought = 0
  for (const entry of entries) {
    const obj = items.find(i => i.oid === entry.oid)
    if (!obj) continue
    const cost = entry.price * entry.quan
    if (heroGold(g) + s.credit < cost) {
      g.pline(`You don't have gold enough to pay for ${xname(obj, g.w.knowledge)}.`)
      continue
    }
    const fromCredit = Math.min(s.credit, cost)
    s.credit -= fromCredit
    heroPays(g, cost - fromCredit, shk)
    obj.unpaid = false
    s.bill = s.bill.filter(b => b !== entry)
    bought++
    g.pline(`You bought ${g.itemName(obj)} for ${cost} gold piece${cost === 1 ? '' : 's'}.`)
  }
  if (bought && !s.bill.length) g.pline(`"Thank you for shopping in ${shkName(shk)}'s ${SHOP_TYPES[s.shopType - RoomType.SHOPBASE]?.name ?? 'shop'}!"`)
  return true
}

/* ------------------------------------------------------------------ */
/* shopkeeper movement (shk.c shk_move)                                */
/* ------------------------------------------------------------------ */

function moveShkTo(g: GameEngine, L: Level, shk: GameMonster, p: Point): void {
  if (shk.position.x === p.x && shk.position.y === p.y) return
  const occupant = monsterManager.getMonsterAt(p.x, p.y, L.key)
  if (occupant || (g.heroPos.x === p.x && g.heroPos.y === p.y)) return
  monsterManager.moveMonster(shk.id, { x: p.x, y: p.y, z: L.key })
}

/**
 * One move for a shopkeeper. Returns true if it acted (moved or attacked),
 * false to let the ordinary monster AI handle it (following / angry outside
 * its shop).
 */
export function shkMove(g: GameEngine, shk: GameMonster): boolean {
  const L = g.level
  const s = shk.isshk!
  const u = g.heroPos
  const omx = shk.position.x
  const omy = shk.position.y
  const udist = (omx - u.x) ** 2 + (omy - u.y) ** 2
  if (udist < 3 && angry(shk)) return false // attacks through the normal AI
  if (s.following) {
    if (udist < 3 && g.w.turn % 5 === 0) {
      g.pline(`"Hello, ${g.w.hero.player.name}!  Didn't you forget to pay?"`)
      if (!g.rng.rn2(9)) {
        g.pline(`${shkName(shk)} doesn't like customers who don't pay.`)
        rileShk(g, shk)
      }
    }
    return false
  }
  if (angry(shk) || s.shopLevel !== L.key) return false
  repairDamage(g, shk)
  // stay in the shop
  const gx = s.pos.x
  const gy = s.pos.y
  const satdoor = gx === omx && gy === omy
  const uondoor = u.x === s.door.x && u.y === s.door.y
  const inShop = shopRoomAt(L, u.x, u.y) === s.shopRoom
  let appr = 1
  if (uondoor) {
    const badinv = g.w.hero.inv.getItems().some(i => i.otyp === ObjectType.PICK_AXE || i.otyp === ObjectType.DWARVISH_MATTOCK)
    if (satdoor && badinv) return true
    if (!badinv && satdoor) appr = 0 // let the customer in
  } else if (!s.bill.length && !s.debit && !s.robbed && (inShop || (omx - gx) ** 2 + (omy - gy) ** 2 < 3)) {
    // nothing owed: wander around near the door
    if (satdoor || inShop) appr = 0
  }
  // choose a square inside the shop
  let best: Point | null = null
  let bestD = appr === 1 ? (omx - gx) ** 2 + (omy - gy) ** 2 : 0
  let cnt = 0
  for (let dx = -1; dx <= 1; dx++)
    for (let dy = -1; dy <= 1; dy++) {
      if (!dx && !dy) continue
      const nx = omx + dx
      const ny = omy + dy
      if (!L.isOk(nx, ny) || insideShop(L, nx, ny) !== s.shopRoom) continue
      if (!L.isPassable(nx, ny) || monsterManager.getMonsterAt(nx, ny, L.key) || (nx === u.x && ny === u.y)) continue
      if (appr === 0 && nx === s.pos.x && ny === s.pos.y && uondoor) continue
      if (appr === 1) {
        const d = (nx - gx) ** 2 + (ny - gy) ** 2
        if (d < bestD) {
          bestD = d
          best = { x: nx, y: ny }
        }
      } else if (!g.rng.rn2(++cnt)) best = { x: nx, y: ny }
    }
  if (appr === 0 && g.rng.rn2(3)) return true // mostly stand still
  if (best) monsterManager.moveMonster(shk.id, { x: best.x, y: best.y, z: L.key })
  return true
}

/** shk.c shkgone(): the shopkeeper died or left for good */
export function shkgone(g: GameEngine, shk: GameMonster): void {
  const s = shk.isshk
  if (!s) return
  const L = g.w.levels.get(s.shopLevel)
  if (L) {
    const room = L.rooms[s.shopRoom]
    if (room) room.resident = undefined
  }
  // anything on the bill now belongs to the hero
  setpaid(g, shk)
}

/** A shopkeeper standing on its spot blocks the door; is (x,y) such a block? */
export function blocksShopDoor(g: GameEngine, x: number, y: number): boolean {
  const L = g.level
  return L.at(x, y).typ === Terrain.DOOR && shopRoomAt(L, x, y) >= 0
}

/** Shop containers: is something inside unpaid? */
export function hasUnpaidContents(obj: ItemInstance): boolean {
  return !!obj.contents?.some(c => c.unpaid || hasUnpaidContents(c))
}

export { isContainer, type ShopkeeperState }

/* ------------------------------------------------------------------ */
/* usage fees, damage and repairs (shk.c)                              */
/* ------------------------------------------------------------------ */

/** shk.c cad(): what an affronted shopkeeper calls you */
function cad(g: GameEngine, cap: boolean): string {
  const h = g.w.hero
  const form = g.heroForm()
  const res = form && form.flags2 & 0x100 /* M2_DEMON */ ? 'fiend' : h.female ? 'minx' : 'cad'
  return cap ? `${res[0].toUpperCase()}${res.slice(1)}!  ` : res
}

/** the shopkeeper of the shop the hero is in (u.ushops), if at home */
function heroShopkeeper(g: GameEngine): GameMonster | undefined {
  const L = g.level
  const shk = shopkeeperOf(g, L, insideShop(L, g.heroPos.x, g.heroPos.y))
  return shk && inhishop(L, shk) ? shk : undefined
}

/** shk.c cost_per_charge() */
function costPerCharge(g: GameEngine, shk: GameMonster, obj: ItemInstance, altusage: boolean): number {
  const O = ObjectType
  const cls = objDef(obj.otyp).objectClass
  let tmp = getCost(g, obj, shk)
  if (obj.otyp === O.MAGIC_LAMP) tmp = altusage ? tmp + Math.floor(tmp / 3) : objDef(O.OIL_LAMP).cost
  else if (obj.otyp === O.MAGIC_MARKER) tmp = Math.floor(tmp / 2)
  else if (obj.otyp === O.BAG_OF_TRICKS || obj.otyp === O.HORN_OF_PLENTY) {
    if (!altusage) tmp = Math.floor(tmp / 5)
  } else if (obj.otyp === O.CRYSTAL_BALL || obj.otyp === O.OIL_LAMP || obj.otyp === O.BRASS_LANTERN ||
    (obj.otyp >= O.MAGIC_FLUTE && obj.otyp <= O.DRUM_OF_EARTHQUAKE) || cls === ObjectClass.WAND_CLASS) {
    if (obj.spe > 1) tmp = Math.floor(tmp / 4)
  } else if (cls === ObjectClass.SPBOOK_CLASS) tmp -= Math.floor(tmp / 5)
  else if (obj.otyp === O.CAN_OF_GREASE || obj.otyp === O.TINNING_KIT || obj.otyp === O.EXPENSIVE_CAMERA) tmp = Math.floor(tmp / 10)
  else if (obj.otyp === O.POT_OIL) tmp = Math.floor(tmp / 5)
  return tmp
}

/** shk.c check_unpaid_usage(): using up an unpaid item's charges costs a fee */
export function checkUnpaidUsage(g: GameEngine, obj: ItemInstance, altusage = false): void {
  if (!obj.unpaid || (obj.spe <= 0 && objDef(obj.otyp).charged)) return
  const shk = heroShopkeeper(g)
  if (!shk) return
  const tmp = costPerCharge(g, shk, obj, altusage)
  if (!tmp) return
  const s = shk.isshk!
  const zm = `zorkmid${tmp === 1 ? '' : 's'}`
  let msg: string
  if (objDef(obj.otyp).objectClass === ObjectClass.SPBOOK_CLASS) {
    msg = `${g.rng.rn2(2) ? `This is no free library, ${cad(g, false)}!  ` : ''}You owe${s.debit > 0 ? ' an additional' : ''} ${tmp} ${zm}.`
  } else if (obj.otyp === ObjectType.POT_OIL) msg = `That will cost you ${tmp} ${zm} (Yendorian Fuel Tax).`
  else if (altusage && (obj.otyp === ObjectType.BAG_OF_TRICKS || obj.otyp === ObjectType.HORN_OF_PLENTY)) {
    msg = `${!g.rng.rn2(3) ? 'Watch it!  ' : ''}Emptying that will cost you ${tmp} ${zm}.`
  } else msg = `${!g.rng.rn2(3) ? 'Hey!  ' : ''}${!g.rng.rn2(3) ? 'Ahem.  ' : ''}Usage fee, ${tmp} ${zm}.`
  g.pline(`"${msg}"`)
  g.exercise('wisdom', true)
  s.debit += tmp
}

/** shk.c add_damage(): the hero broke part of a shop; it will be repaired */
export function addDamage(g: GameEngine, x: number, y: number, cost: number): void {
  const L = g.level
  const loc = L.at(x, y)
  if (loc.typ === Terrain.DOOR) {
    // only a real shop entrance is repaired
    if (!monsterManager.getMonstersOnLevel(L.key).some(m => m.isshk && m.isshk.door.x === x && m.isshk.door.y === y)) return
  }
  const list = L.flags.shopDamage ?? (L.flags.shopDamage = [])
  const old = list.find(d => d.x === x && d.y === y)
  if (old) {
    old.cost += cost
    old.when = g.w.turn
    return
  }
  list.push({ x, y, typ: loc.typ, cost, when: g.w.turn })
}

/** shk.c pay_for_damage(): the shopkeeper wants the damage paid for */
export function payForDamage(g: GameEngine, dmgstr: string, cantMollify: boolean): void {
  const L = g.level
  const dugwall = dmgstr === 'dig into' || dmgstr === 'damage'
  let shk: GameMonster | undefined
  let at: Point | null = null
  let cost = 0
  for (const d of L.flags.shopDamage ?? []) {
    if (d.when !== g.w.turn || !d.cost) continue
    cost += d.cost
    const k = shopkeeperOf(g, L, shopWallsAt(L, d.x, d.y))
    if (k && inhishop(L, k) && !shk) {
      shk = k
      at = { x: d.x, y: d.y }
    }
  }
  if (!cost || !shk || !at) return
  const keeper = shk
  const s = keeper.isshk!
  s.customer = g.w.hero.player.name
  if (angry(keeper) || s.following) {
    hotPursuit(g, keeper)
    return
  }
  const uinshp = insideShop(L, g.heroPos.x, g.heroPos.y) >= 0
  const dist = (p: Point) => Math.max(Math.abs(p.x - g.heroPos.x), Math.abs(p.y - g.heroPos.y))
  let pursue = false
  if (uinshp) {
    if (dist(keeper.position) > 1 && dist(keeper.position) <= 3) {
      g.pline(`${shkName(keeper)} leaps towards you!`)
      const spot = g.nearbyFree(g.heroPos)
      if (spot) monsterManager.moveMonster(keeper.id, { x: spot.x, y: spot.y, z: L.key })
    }
    pursue = dist(keeper.position) > 1
  } else {
    // the shopkeeper shows up at the door
    const spot = monsterManager.getMonsterAt(at.x, at.y, L.key) ? g.nearbyFree(at) : at
    if (spot && !(spot.x === g.heroPos.x && spot.y === g.heroPos.y)) monsterManager.moveMonster(keeper.id, { x: spot.x, y: spot.y, z: L.key })
  }
  const what = dugwall ? 'shop' : 'door'
  if (pursue || (dist(at) > 1 && !uinshp) || cantMollify || heroGold(g) + s.credit < cost || !g.rng.rn2(50)) {
    if (pursue || uinshp || dist(at) <= 1) g.pline(`"How dare you ${dmgstr} my ${what}?"`)
    else {
      g.pline(`${shkName(keeper)} shouts:`)
      g.pline(`"Who dared ${dmgstr} my ${what}?"`)
    }
    hotPursuit(g, keeper)
    g.updateVision()
    return
  }
  g.yn(`"${cad(g, true)}You did ${cost} zorkmid${cost === 1 ? '' : 's'} worth of damage!"  Pay?`, c => {
    if (c !== 'n') {
      let owe = cost
      const fromCredit = Math.min(s.credit, owe)
      s.credit -= fromCredit
      owe -= fromCredit
      if (owe > 0) heroPays(g, owe, keeper)
      g.pline(`Mollified, ${shkName(keeper)} accepts your restitution.`)
      moveShkTo(g, L, keeper, s.pos)
      pacifyShk(keeper)
    } else {
      g.pline("\"Oh, yes!  You'll pay!\"")
      hotPursuit(g, keeper)
      g.adjalign(-alignSign(g))
    }
  })
  g.updateVision()
}

const REPAIR_DELAY = 5

/** shk.c remove_damage()/repair_damage(): a calm shopkeeper at home mends what was broken */
export function repairDamage(g: GameEngine, shk: GameMonster): void {
  const L = g.level
  const s = shk.isshk!
  const list = L.flags.shopDamage
  if (!list?.length || s.following || angry(shk) || shk.aiState === MonsterAIState.SLEEPING || (shk.frozenTimer ?? 0) > 0) return
  let walls = 0
  let door = false
  let floor = false
  let incantation = true
  for (const d of [...list]) {
    if (shopWallsAt(L, d.x, d.y) !== s.shopRoom) continue
    if (g.w.turn - d.when < REPAIR_DELAY) continue
    const { x, y } = d
    const roomy = d.typ === Terrain.ROOM
    const heroThere = x === g.heroPos.x && y === g.heroPos.y && !g.hasIntrinsic('passes_walls')
    if (!roomy && (heroThere || (x === shk.position.x && y === shk.position.y) || monsterManager.getMonsterAt(x, y, L.key))) continue
    const trap = L.trapAt(x, y)
    if (trap && heroThere) continue
    if (incantation) {
      const close = (shk.position.x - g.heroPos.x) ** 2 + (shk.position.y - g.heroPos.y) ** 2 <= 16
      if (g.canSeeMonster(shk)) g.pline(`${shkName(shk)} whispers ${close ? 'an incantation' : 'something'}.`)
      else if (close) g.pline('You hear someone muttering an incantation.')
      incantation = false
    }
    const seen = g.cansee(x, y)
    if (trap) {
      L.removeTrap(x, y)
      if (seen) floor = true
    }
    const loc = L.at(x, y)
    const intact = d.typ === loc.typ && (d.typ !== Terrain.DOOR || loc.door === DoorState.CLOSED || loc.door === DoorState.LOCKED)
    if (!roomy && !intact) {
      loc.typ = d.typ
      if (d.typ === Terrain.DOOR) loc.door = DoorState.CLOSED
      // boulders and rocks merge into the wall; other things move into the shop
      for (const o of [...L.objectsAt(x, y)]) {
        L.removeObject(o, x, y)
        if (o.otyp === ObjectType.BOULDER || o.otyp === ObjectType.ROCK) continue
        const spots = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]]
          .map(([dx, dy]) => ({ x: x + dx, y: y + dy })).filter(p => L.isOk(p.x, p.y) && insideShop(L, p.x, p.y) === s.shopRoom)
        const p = spots.length ? spots[g.rng.rn2(spots.length)] : { x, y }
        L.placeObject(o, p.x, p.y)
      }
      if (seen) {
        if (d.typ === Terrain.DOOR) door = true
        else walls++
      }
    }
    list.splice(list.indexOf(d), 1)
  }
  if (walls) {
    g.pline(`Suddenly, ${walls === 1 ? 'a section' : walls <= 3 ? 'some sections' : 'several sections'} of wall close${walls === 1 ? 's' : ''} up!`)
    if (door) g.pline('The shop door reappears!')
    if (floor) g.pline('The floor is repaired!')
  } else if (door || floor) {
    g.pline(`Suddenly, ${door ? 'the shop door reappears' : ''}${door && floor ? ' and ' : ''}${floor ? 'the floor damage is gone' : ''}!`)
  }
  g.updateVision()
}

/** shk.c shopdig(): digging into the shop floor; falling through, the shopkeeper grabs your pack */
export function shopdig(g: GameEngine, fall: boolean): void {
  const L = g.level
  const shk = shopkeeperOf(g, L, insideShop(L, g.heroPos.x, g.heroPos.y))
  if (!shk) return
  const h = g.w.hero
  const thief = () => {
    if (h.player.role === 'Knight') {
      g.pline('You feel like a common thief.')
      g.adjalign(-alignSign(g))
    }
  }
  if (!inhishop(L, shk)) {
    thief()
    return
  }
  const awake = shk.aiState !== MonsterAIState.SLEEPING && !(shk.frozenTimer ?? 0)
  const sir = h.female ? 'madam' : 'sir'
  if (!fall) {
    if (awake) {
      if (h.utrap && h.utraptype === 'pit') g.pline(`"Be careful, ${sir}, or you might fall through the floor."`)
      else g.pline(`"${sir[0].toUpperCase()}${sir.slice(1)}, do not damage the floor here!"`)
    }
    thief()
    return
  }
  const s = shk.isshk!
  const near = (shk.position.x - g.heroPos.x) ** 2 + (shk.position.y - g.heroPos.y) ** 2
  if (near > 25 || !awake || (!s.bill.length && !s.debit)) return
  if (near > 2) {
    const spot = g.nearbyFree(g.heroPos)
    if (!spot) {
      g.pline(`${shkName(shk)} curses you in anger and frustration!`)
      rileShk(g, shk)
      return
    }
    monsterManager.moveMonster(shk.id, { x: spot.x, y: spot.y, z: L.key })
    g.pline(`${shkName(shk)} leaps, and grabs your backpack!`)
  } else g.pline(`${shkName(shk)} grabs your backpack!`)
  for (const o of [...h.inv.getItems()]) {
    if (h.inv.isWorn(o) || (h.inv.twoweap && o === h.inv.swapWeapon) || (o.otyp === ObjectType.LEASH && o.leashmon)) continue
    if (h.inv.isWielded(o)) h.inv.wield(null)
    h.inv.removeItem(o)
    o.invlet = undefined
    if (s.bill.some(b => b.oid === o.oid)) {
      s.bill = s.bill.filter(b => b.oid !== o.oid)
      o.unpaid = false
    }
    shk.minvent = [...(shk.minvent ?? []), o]
  }
}

/** sgn(u.ualign.type) */
const alignSign = (g: GameEngine) => ({ Lawful: 1, Neutral: 0, Chaotic: -1 } as Record<string, number>)[g.w.hero.player.alignment] ?? 0
