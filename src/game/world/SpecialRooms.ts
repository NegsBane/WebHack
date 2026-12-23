// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Special rooms - a port of NetHack 3.6.7 mkroom.c and the shop stocking
 * half of shknam.c:
 *   mklev.c makelevel()   which special room (if any) a level gets
 *   mkroom.c              mkshop(), pick_room(), mkzoo() / fill_zoo(),
 *                         mkswamp(), mktemple(), courtmon(), squadmon(),
 *                         morguemon(), antholemon()
 *   shknam.c              shtypes[], stock_room(), mkshobj_at(), get_shop_item()
 *
 * The shopkeeper and priest themselves are made by shops/Shops.ts and
 * shops/Temples.ts.
 */

import type { GameEngine } from '../GameEngine'
import { Level, RoomType, Terrain, DoorState, type Room, type Point } from './Level'
import { ObjectClass, ObjectMaterial } from '../../types/objects'
import { ObjectType, objDef } from '../items/Items'
import { MONSTER_LIST } from '../../data/monsters'
import { mkclass, makemon } from '../monsters/MonsterGen'
import { monsterManager } from '../../systems/monsterManager'
import { shkinit } from '../shops/Shops'
import { priestini } from '../shops/Temples'
import { EPITAPHS } from '../../data/generated/textData'

/** pseudo-class for health food stores (VEGETARIAN_CLASS) */
export const VEGETARIAN = 1000

export interface ShopType {
  name: string
  /** class the shop is known for (RANDOM_CLASS for general stores) */
  symb: ObjectClass
  prob: number
  /** [probability, class] or [probability, -otyp] */
  iprobs: Array<[number, number]>
  /** key into SHOPKEEPER_NAMES */
  names: string
}

/** shknam.c shtypes[], in RoomType order from SHOPBASE */
export const SHOP_TYPES: ShopType[] = [
  { name: 'general store', symb: ObjectClass.RANDOM_CLASS, prob: 42, iprobs: [[100, ObjectClass.RANDOM_CLASS]], names: 'shkgeneral' },
  { name: 'used armor dealership', symb: ObjectClass.ARMOR_CLASS, prob: 14, iprobs: [[90, ObjectClass.ARMOR_CLASS], [10, ObjectClass.WEAPON_CLASS]], names: 'shkarmors' },
  { name: 'second-hand bookstore', symb: ObjectClass.SCROLL_CLASS, prob: 10, iprobs: [[90, ObjectClass.SCROLL_CLASS], [10, ObjectClass.SPBOOK_CLASS]], names: 'shkbooks' },
  { name: 'liquor emporium', symb: ObjectClass.POTION_CLASS, prob: 10, iprobs: [[100, ObjectClass.POTION_CLASS]], names: 'shkliquors' },
  { name: 'antique weapons outlet', symb: ObjectClass.WEAPON_CLASS, prob: 5, iprobs: [[90, ObjectClass.WEAPON_CLASS], [10, ObjectClass.ARMOR_CLASS]], names: 'shkweapons' },
  {
    name: 'delicatessen', symb: ObjectClass.FOOD_CLASS, prob: 5, names: 'shkfoods',
    iprobs: [[83, ObjectClass.FOOD_CLASS], [5, -ObjectType.POT_FRUIT_JUICE], [4, -ObjectType.POT_BOOZE], [5, -ObjectType.POT_WATER], [3, -ObjectType.ICE_BOX]]
  },
  { name: 'jewelers', symb: ObjectClass.RING_CLASS, prob: 3, iprobs: [[85, ObjectClass.RING_CLASS], [10, ObjectClass.GEM_CLASS], [5, ObjectClass.AMULET_CLASS]], names: 'shkrings' },
  {
    name: 'quality apparel and accessories', symb: ObjectClass.WAND_CLASS, prob: 3, names: 'shkwands',
    iprobs: [[90, ObjectClass.WAND_CLASS], [5, -ObjectType.LEATHER_GLOVES], [5, -ObjectType.ELVEN_CLOAK]]
  },
  { name: 'hardware store', symb: ObjectClass.TOOL_CLASS, prob: 3, iprobs: [[100, ObjectClass.TOOL_CLASS]], names: 'shktools' },
  { name: 'rare books', symb: ObjectClass.SPBOOK_CLASS, prob: 3, iprobs: [[90, ObjectClass.SPBOOK_CLASS], [10, ObjectClass.SCROLL_CLASS]], names: 'shkbooks' },
  {
    name: 'health food store', symb: ObjectClass.FOOD_CLASS, prob: 2, names: 'shkhealthfoods',
    iprobs: [[70, VEGETARIAN], [20, -ObjectType.POT_FRUIT_JUICE], [4, -ObjectType.POT_HEALING], [3, -ObjectType.POT_FULL_HEALING],
      [2, -ObjectType.SCR_FOOD_DETECTION], [1, -ObjectType.LUMP_OF_ROYAL_JELLY]]
  },
  // unique shops, only made by special levels
  {
    name: 'lighting store', symb: ObjectClass.TOOL_CLASS, prob: 0, names: 'shklight',
    iprobs: [[30, -ObjectType.WAX_CANDLE], [48, -ObjectType.TALLOW_CANDLE], [5, -ObjectType.BRASS_LANTERN], [9, -ObjectType.OIL_LAMP],
      [3, -ObjectType.MAGIC_LAMP], [5, -ObjectType.POT_OIL]]
  }
]

export const isShop = (r: Room | undefined) => !!r && r.rtype >= RoomType.SHOPBASE

export function pmIndex(name: string): number {
  const lower = name.toLowerCase()
  return MONSTER_LIST.findIndex(m => m.name.toLowerCase() === lower)
}

const isbig = (r: Room) => (r.hx - r.lx + 1) * (r.hy - r.ly + 1) > 20

function hasStairs(L: Level, r: Room, up: boolean): boolean {
  const inRoom = (p: Point | null) => !!p && p.x >= r.lx && p.x <= r.hx && p.y >= r.ly && p.y <= r.hy
  if (inRoom(up ? L.upstair : L.dnstair)) return true
  return !!L.sstairs && L.sstairs.up === up && inRoom(L.sstairs)
}

/** mkroom.c nexttodoor() */
export function nexttodoor(L: Level, x: number, y: number): boolean {
  for (let dx = -1; dx <= 1; dx++)
    for (let dy = -1; dy <= 1; dy++) {
      if (!L.isOk(x + dx, y + dy)) continue
      const t = L.at(x + dx, y + dy).typ
      if (t === Terrain.DOOR || t === Terrain.SDOOR) return true
    }
  return false
}

function somexy(g: GameEngine, r: Room): Point {
  return { x: g.rng.rn1(r.hx - r.lx + 1, r.lx), y: g.rng.rn1(r.hy - r.ly + 1, r.ly) }
}

/** mklev.c makelevel(): maybe make one special room */
export function makeSpecialRoom(g: GameEngine, L: Level, roomThreshold: number, _stairRooms: Array<Room | null>): void {
  const d = L.depth
  const rn2 = (n: number) => g.rng.rn2(n)
  const nroom = L.rooms.length
  if (d > 1 && d < g.w.dungeon.medusaDepth && nroom >= roomThreshold && rn2(d) < 3) mkshop(g, L)
  else if (d > 4 && !rn2(6)) mkzoo(g, L, RoomType.COURT)
  else if (d > 5 && !rn2(8)) mkzoo(g, L, RoomType.LEPREHALL)
  else if (d > 6 && !rn2(7)) mkzoo(g, L, RoomType.ZOO)
  else if (d > 8 && !rn2(5)) mktemple(g, L)
  else if (d > 9 && !rn2(5)) mkzoo(g, L, RoomType.BEEHIVE)
  else if (d > 11 && !rn2(6)) mkzoo(g, L, RoomType.MORGUE)
  else if (d > 12 && !rn2(8)) mkzoo(g, L, RoomType.ANTHOLE)
  else if (d > 14 && !rn2(4)) mkzoo(g, L, RoomType.BARRACKS)
  else if (d > 15 && !rn2(6)) mkswamp(g, L)
  else if (d > 16 && !rn2(8)) mkzoo(g, L, RoomType.COCKNEST)
}

/** mkroom.c mkroom() for a given type (wizard-mode / special levels) */
export function mkroom(g: GameEngine, L: Level, rtype: RoomType): void {
  if (rtype >= RoomType.SHOPBASE) mkshop(g, L)
  else if (rtype === RoomType.SWAMP) mkswamp(g, L)
  else if (rtype === RoomType.TEMPLE) mktemple(g, L)
  else mkzoo(g, L, rtype)
}

/** mkroom.c mkshop() */
function mkshop(g: GameEngine, L: Level): void {
  const sroom = L.rooms.find(r => r.rtype === RoomType.OROOM && !hasStairs(L, r, true) && !hasStairs(L, r, false) && r.doors.length === 1)
  if (!sroom) return
  if (!sroom.lit) {
    for (let x = sroom.lx - 1; x <= sroom.hx + 1; x++)
      for (let y = sroom.ly - 1; y <= sroom.hy + 1; y++) L.at(x, y).lit = true
    sroom.lit = true
  }
  let j = g.rng.rnd(100)
  let i = 0
  while ((j -= SHOP_TYPES[i].prob) > 0) i++
  // big rooms cannot be wand or book shops
  if (isbig(sroom) && (SHOP_TYPES[i].symb === ObjectClass.WAND_CLASS || SHOP_TYPES[i].symb === ObjectClass.SPBOOK_CLASS)) i = 0
  sroom.rtype = RoomType.SHOPBASE + i
  stockRoom(g, L, i, sroom)
}

/** shknam.c stock_room(): shopkeeper, door fix-ups and merchandise */
export function stockRoom(g: GameEngine, L: Level, shpIndx: number, sroom: Room): void {
  const sh = shkinit(g, L, SHOP_TYPES[shpIndx], sroom)
  if (!sh) return
  const door = sroom.doors[0]
  const loc = L.at(door.x, door.y)
  // no doorways without doors and no hidden doors in shops
  if (loc.typ === Terrain.SDOOR) {
    loc.typ = Terrain.DOOR
    if (loc.door === DoorState.NODOOR) loc.door = DoorState.CLOSED
  }
  if (loc.door === DoorState.NODOOR || loc.door === DoorState.BROKEN) loc.door = DoorState.ISOPEN
  if (loc.door === DoorState.LOCKED) {
    // "Closed for inventory", written just outside the door
    let m = door.x
    let n = door.y
    const inside = (x: number, y: number) => L.roomAt(x, y) === sroom
    if (inside(m + 1, n)) m--
    else if (inside(m - 1, n)) m++
    if (inside(m, n + 1)) n--
    else if (inside(m, n - 1)) n++
    L.engravings.set(`${m},${n}`, { text: 'Closed for inventory', type: 'dust' })
  }
  for (let sx = sroom.lx; sx <= sroom.hx; sx++)
    for (let sy = sroom.ly; sy <= sroom.hy; sy++) {
      // leave the row inside the door free
      if ((sx === sroom.lx && door.x === sx - 1) || (sx === sroom.hx && door.x === sx + 1) ||
        (sy === sroom.ly && door.y === sy - 1) || (sy === sroom.hy && door.y === sy + 1)) continue
      mkshobjAt(g, L, SHOP_TYPES[shpIndx], sx, sy)
    }
}

/** shknam.c get_shop_item() */
function getShopItem(g: GameEngine, shp: ShopType): number {
  let j = g.rng.rnd(100)
  let i = 0
  while ((j -= shp.iprobs[i][0]) > 0) i++
  return shp.iprobs[i][1]
}

/** shknam.c veggy_item() for object types */
export function veggyType(otyp: number): boolean {
  const def = objDef(otyp)
  return def.objectClass === ObjectClass.FOOD_CLASS && (def.material === ObjectMaterial.VEGGY || otyp === ObjectType.EGG || otyp === ObjectType.TIN)
}

/** shknam.c mkshobj_at() */
function mkshobjAt(g: GameEngine, L: Level, shp: ShopType, sx: number, sy: number): void {
  if (g.rng.rn2(100) < L.depth && !monsterManager.getMonsterAt(sx, sy, L.key)) {
    const pm = mkclass(g.rng, 'm', L.depth, g.w.hero.player.level)
    if (pm !== null) {
      const mon = makemon(g.rng, pm, sx, sy, L, g.heroForMonsters(), g.w.turn)
      // a mimic pretending to be an object (m_ap_type M_AP_OBJECT)
      if (mon) mon.disguise = { symbol: g.rng.rn2(10) >= L.depth ? ']' : objDef(g.randomObject(shp.symb).otyp).symbol, color: 7 }
      if (mon) return
    }
  }
  const atype = getShopItem(g, shp)
  if (atype === VEGETARIAN) {
    let obj = g.randomObject(ObjectClass.FOOD_CLASS)
    for (let i = 0; i < 20 && !veggyType(obj.otyp); i++) obj = g.randomObject(ObjectClass.FOOD_CLASS)
    L.placeObject(obj, sx, sy)
  } else if (atype < 0) L.placeObject(g.newObject(-atype, true), sx, sy)
  else L.placeObject(g.randomObject(atype as ObjectClass), sx, sy)
}

/** mkroom.c pick_room(): an unused room, preferably with one door */
function pickRoom(g: GameEngine, L: Level, strict: boolean): Room | null {
  const nroom = L.rooms.length
  if (!nroom) return null
  let idx = g.rng.rn2(nroom)
  for (let i = nroom; i--; idx++) {
    if (idx === nroom) idx = 0
    const sroom = L.rooms[idx]
    if (sroom.rtype !== RoomType.OROOM) continue
    if (!strict) {
      if (hasStairs(L, sroom, true) || (hasStairs(L, sroom, false) && g.rng.rn2(3))) continue
    } else if (hasStairs(L, sroom, true) || hasStairs(L, sroom, false)) continue
    if (sroom.doors.length === 1 || !g.rng.rn2(5) || g.gameMode === 'wizard') return sroom
  }
  return null
}

function mkzoo(g: GameEngine, L: Level, type: RoomType): void {
  const sroom = pickRoom(g, L, false)
  if (!sroom) return
  sroom.rtype = type
  fillZoo(g, L, sroom)
}

/** mkroom.c courtmon() */
export function courtmon(g: GameEngine, L: Level): number | null {
  const i = g.rng.rn2(60) + g.rng.rn2(3 * L.depth)
  const cls = (c: string) => mkclass(g.rng, c, L.depth, g.w.hero.player.level)
  if (i > 100) return cls('D')
  if (i > 95) return cls('H')
  if (i > 85) return cls('T')
  if (i > 75) return cls('C')
  if (i > 60) return cls('o')
  if (i > 45) return pmIndex('bugbear')
  if (i > 30) return pmIndex('hobgoblin')
  if (i > 15) return cls('G')
  return cls('k')
}

/** mkroom.c squadmon() */
function squadmon(g: GameEngine, L: Level): number {
  const probs: Array<[string, number]> = [['soldier', 80], ['sergeant', 15], ['lieutenant', 4], ['captain', 1]]
  const sel = g.rng.rnd(80 + L.depth)
  let cpro = 0
  for (const [name, p] of probs) {
    cpro += p
    if (cpro > sel) return pmIndex(name)
  }
  return pmIndex(probs[g.rng.rn2(probs.length)][0])
}

/** mkroom.c morguemon() */
export function morguemon(g: GameEngine, L: Level): number | null {
  const i = g.rng.rn2(100)
  const hd = g.rng.rn2(Math.max(1, L.depth))
  if (hd > 10 && i < 10) {
    const demon = mkclass(g.rng, '&', L.depth, g.w.hero.player.level)
    if (demon !== null && !(MONSTER_LIST[demon].generationFlags & 0x1000)) return demon
  }
  if (hd > 8 && i > 85) return mkclass(g.rng, 'V', L.depth, g.w.hero.player.level)
  return i < 20 ? pmIndex('ghost') : i < 40 ? pmIndex('wraith') : mkclass(g.rng, 'Z', L.depth, g.w.hero.player.level)
}

/** mkroom.c antholemon(): the same kind of ant throughout a level */
function antholemon(g: GameEngine, L: Level): number {
  const indx = (g.w.gameSeed % 3) + L.depth
  return pmIndex(['soldier ant', 'fire ant', 'giant ant'][indx % 3])
}

/** mkroom.c mk_zoo_thronemon() */
function mkZooThronemon(g: GameEngine, L: Level, x: number, y: number): void {
  const i = g.rng.rnd(L.depth)
  const pm = pmIndex(i > 9 ? 'ogre king' : i > 5 ? 'Elvenking' : i > 2 ? 'dwarf king' : 'gnome king')
  const mon = makemon(g.rng, pm, x, y, L, g.heroForMonsters(), g.w.turn, { asleep: true, hostile: true })
  if (mon) g.mongets(mon, ObjectType.MACE)
}

/** mkroom.c fill_zoo() */
export function fillZoo(g: GameEngine, L: Level, sroom: Room): void {
  const type = sroom.rtype
  const door = sroom.doors[0]
  let tx = 0
  let ty = 0
  let goldlim = 0
  switch (type) {
    case RoomType.COURT: {
      let i = 100
      let mm: Point
      do mm = somexy(g, sroom)
      while ((L.at(mm.x, mm.y).typ !== Terrain.ROOM || L.trapAt(mm.x, mm.y)) && --i > 0)
      tx = mm.x
      ty = mm.y
      mkZooThronemon(g, L, tx, ty)
      break
    }
    case RoomType.BEEHIVE:
      tx = sroom.lx + Math.floor((sroom.hx - sroom.lx + 1) / 2)
      ty = sroom.ly + Math.floor((sroom.hy - sroom.ly + 1) / 2)
      break
    case RoomType.ZOO:
    case RoomType.LEPREHALL:
      goldlim = 500 * L.depth
      break
  }
  const ulevel = g.w.hero.player.level
  for (let sx = sroom.lx; sx <= sroom.hx; sx++)
    for (let sy = sroom.ly; sy <= sroom.hy; sy++) {
      const typ = L.at(sx, sy).typ
      if (typ !== Terrain.ROOM && typ !== Terrain.CORR && typ !== Terrain.ICE && typ !== Terrain.THRONE) continue
      if (door && ((sx === sroom.lx && door.x === sx - 1) || (sx === sroom.hx && door.x === sx + 1) ||
        (sy === sroom.ly && door.y === sy - 1) || (sy === sroom.hy && door.y === sy + 1))) continue
      if (type === RoomType.COURT && typ === Terrain.THRONE) continue
      let pm: number | null
      switch (type) {
        case RoomType.COURT: pm = courtmon(g, L); break
        case RoomType.BARRACKS: pm = squadmon(g, L); break
        case RoomType.MORGUE: pm = morguemon(g, L); break
        case RoomType.BEEHIVE: pm = pmIndex(sx === tx && sy === ty ? 'queen bee' : 'killer bee'); break
        case RoomType.LEPREHALL: pm = pmIndex('leprechaun'); break
        case RoomType.COCKNEST: pm = pmIndex('cockatrice'); break
        case RoomType.ANTHOLE: pm = antholemon(g, L); break
        default: pm = null
      }
      if (!monsterManager.getMonsterAt(sx, sy, L.key)) {
        makemon(g.rng, pm, sx, sy, L, g.heroForMonsters(), g.w.turn, { asleep: true, hostile: type === RoomType.COURT ? true : undefined, noGroup: true })
      }
      switch (type) {
        case RoomType.ZOO:
        case RoomType.LEPREHALL: {
          let i: number
          if (door) {
            const distval = (sx - door.x) ** 2 + (sy - door.y) ** 2
            i = distval * distval
          } else i = goldlim
          if (i >= goldlim) i = 5 * L.depth
          goldlim -= i
          const gold = g.newObject(ObjectType.GOLD_PIECE, false)
          gold.quan = g.rng.rn1(Math.max(1, i), 10)
          L.placeObject(gold, sx, sy)
          break
        }
        case RoomType.MORGUE:
          if (!g.rng.rn2(5)) {
            const corpse = g.newObject(ObjectType.CORPSE, true)
            L.placeObject(corpse, sx, sy)
          }
          if (!g.rng.rn2(10)) L.placeObject(g.newObject(g.rng.rn2(3) ? ObjectType.LARGE_BOX : ObjectType.CHEST, true), sx, sy)
          if (!g.rng.rn2(5) && L.at(sx, sy).typ === Terrain.ROOM) {
            L.at(sx, sy).typ = Terrain.GRAVE
            L.engravings.set(`${sx},${sy}`, { text: EPITAPHS[g.rng.rn2(EPITAPHS.length)], type: 'headstone' })
          }
          break
        case RoomType.BEEHIVE:
          if (!g.rng.rn2(3)) L.placeObject(g.newObject(ObjectType.LUMP_OF_ROYAL_JELLY, true), sx, sy)
          break
        case RoomType.BARRACKS:
          if (!g.rng.rn2(20)) L.placeObject(g.newObject(g.rng.rn2(3) ? ObjectType.LARGE_BOX : ObjectType.CHEST, true), sx, sy)
          break
        case RoomType.COCKNEST:
          if (!g.rng.rn2(3)) {
            // statues of earlier visitors, with their possessions inside
            const statue = g.newObject(ObjectType.STATUE, false)
            const races = ['human', 'elf', 'dwarf', 'gnome', 'orc']
            statue.corpsenm = pmIndex(races[g.rng.rn2(races.length)])
            statue.contents = []
            for (let i = g.rng.rn2(5); i; i--) statue.contents.push(g.randomObject())
            L.placeObject(statue, sx, sy)
          }
          break
        case RoomType.ANTHOLE:
          if (!g.rng.rn2(3)) L.placeObject(g.randomObject(ObjectClass.FOOD_CLASS), sx, sy)
          break
      }
    }
  if (type === RoomType.COURT) {
    L.at(tx, ty).typ = Terrain.THRONE
    const mm = somexy(g, sroom)
    const gold = g.newObject(ObjectType.GOLD_PIECE, false)
    gold.quan = g.rng.rn1(50 * L.depth, 10)
    // the royal coffers
    const chest = g.newObject(ObjectType.CHEST, true)
    chest.contents = [...(chest.contents ?? []), gold]
    chest.spe = 2
    L.placeObject(chest, mm.x, mm.y)
  }
  void ulevel
}

/** mkroom.c mkswamp(): up to five rooms of pools, eels and fungi */
function mkswamp(g: GameEngine, L: Level): void {
  let eelct = 0
  for (let i = 0; i < 5; i++) {
    const sroom = L.rooms[g.rng.rn2(L.rooms.length)]
    if (sroom.rtype !== RoomType.OROOM || hasStairs(L, sroom, true) || hasStairs(L, sroom, false)) continue
    sroom.rtype = RoomType.SWAMP
    for (let sx = sroom.lx; sx <= sroom.hx; sx++)
      for (let sy = sroom.ly; sy <= sroom.hy; sy++) {
        if (L.objectsAt(sx, sy).length || monsterManager.getMonsterAt(sx, sy, L.key) || L.trapAt(sx, sy) || nexttodoor(L, sx, sy)) continue
        if (L.at(sx, sy).typ !== Terrain.ROOM) continue
        if ((sx + sy) % 2) {
          L.at(sx, sy).typ = Terrain.POOL
          if (!eelct || !g.rng.rn2(4)) {
            const pm = pmIndex(g.rng.rn2(5) ? 'giant eel' : g.rng.rn2(2) ? 'piranha' : 'electric eel')
            makemon(g.rng, pm, sx, sy, L, g.heroForMonsters(), g.w.turn)
            eelct++
          }
        } else if (!g.rng.rn2(4)) {
          const pm = mkclass(g.rng, 'F', L.depth, g.w.hero.player.level)
          if (pm !== null) makemon(g.rng, pm, sx, sy, L, g.heroForMonsters(), g.w.turn)
        }
      }
  }
}

/** mkroom.c shrine_pos() */
function shrinePos(g: GameEngine, r: Room): Point {
  let delta = r.hx - r.lx
  let x = r.lx + Math.floor(delta / 2)
  if (delta % 2 && g.rng.rn2(2)) x++
  delta = r.hy - r.ly
  let y = r.ly + Math.floor(delta / 2)
  if (delta % 2 && g.rng.rn2(2)) y++
  return { x, y }
}

/** mkroom.c mktemple() */
function mktemple(g: GameEngine, L: Level): void {
  const sroom = pickRoom(g, L, true)
  if (!sroom) return
  sroom.rtype = RoomType.TEMPLE
  const spot = shrinePos(g, sroom)
  const loc = L.at(spot.x, spot.y)
  loc.typ = Terrain.ALTAR
  loc.altarAlign = g.inducedAlign(L, 80)
  loc.shrine = true
  priestini(g, L, sroom, spot.x, spot.y)
}
