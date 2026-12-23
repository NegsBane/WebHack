// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Level map model
 *
 * Mirrors NetHack's struct rm / level.locations (rm.h): an 80x21 grid of
 * locations with a terrain type, door state, lighting and the hero's memory
 * of what was last seen there; plus the level's rooms, stairs, traps and
 * objects.
 */

import type { ItemInstance } from '../items/Items'
import type { Cmap } from '../Symbols'
import { ObjectType } from '../../data/generated/objectData'

export const COLNO = 80 // map columns (x = 0 is unused, as in NetHack)
export const ROWNO = 21 // map rows

/** Terrain types in rm.h order (so the IS_* range tests work the same way) */
export enum Terrain {
  STONE,
  VWALL,
  HWALL,
  TLCORNER,
  TRCORNER,
  BLCORNER,
  BRCORNER,
  CROSSWALL,
  TUWALL,
  TDWALL,
  TLWALL,
  TRWALL,
  DBWALL,  // the portcullis of a raised drawbridge
  TREE,
  SDOOR,   // secret door, looks like wall
  SCORR,   // secret corridor, looks like stone
  POOL,
  MOAT,
  WATER,   // Plane of Water
  DRAWBRIDGE_UP, // the span of a raised drawbridge: what is under it shows
  LAVAPOOL,
  IRONBARS,
  DOOR,
  CORR,
  ROOM,
  UPSTAIR,
  DNSTAIR,
  UPLADDER,
  DNLADDER,
  FOUNTAIN,
  THRONE,
  SINK,
  GRAVE,
  ALTAR,
  ICE,
  DRAWBRIDGE_DOWN,
  AIR,
  CLOUD
}

/** Terrain names in the order used by version 2 saves */
export const TERRAIN_V2 = ['STONE', 'VWALL', 'HWALL', 'TLCORNER', 'TRCORNER', 'BLCORNER', 'BRCORNER', 'CROSSWALL', 'TUWALL', 'TDWALL',
  'TLWALL', 'TRWALL', 'TREE', 'SDOOR', 'SCORR', 'POOL', 'MOAT', 'LAVAPOOL', 'IRONBARS', 'DOOR', 'CORR', 'ROOM', 'UPSTAIR', 'DNSTAIR',
  'FOUNTAIN', 'THRONE', 'SINK', 'GRAVE', 'ALTAR', 'ICE', 'AIR', 'CLOUD']

/** Door states (rm.h D_* doormask values) */
export enum DoorState {
  NODOOR = 0,  // empty doorway
  BROKEN = 1,
  ISOPEN = 2,
  CLOSED = 4,
  LOCKED = 8
}

/** Trap types (trap.h) */
export enum TrapType {
  NO_TRAP,
  ARROW_TRAP,
  DART_TRAP,
  ROCKTRAP,
  SQKY_BOARD,
  BEAR_TRAP,
  LANDMINE,
  ROLLING_BOULDER_TRAP,
  SLP_GAS_TRAP,
  RUST_TRAP,
  FIRE_TRAP,
  PIT,
  SPIKED_PIT,
  HOLE,
  TRAPDOOR,
  TELEP_TRAP,
  LEVEL_TELEP,
  MAGIC_PORTAL,
  WEB,
  STATUE_TRAP,
  MAGIC_TRAP,
  ANTI_MAGIC,
  POLY_TRAP,
  VIBRATING_SQUARE
}

/** Room types (mkroom.h) */
export enum RoomType {
  OROOM = 0,
  COURT = 2,
  SWAMP = 3,
  VAULT = 4,
  BEEHIVE = 5,
  MORGUE = 6,
  BARRACKS = 7,
  ZOO = 8,
  DELPHI = 9,
  TEMPLE = 10,
  LEPREHALL = 11,
  COCKNEST = 12,
  ANTHOLE = 13,
  SHOPBASE = 14,
  ARMORSHOP = 15,
  SCROLLSHOP = 16,
  POTIONSHOP = 17,
  WEAPONSHOP = 18,
  FOODSHOP = 19,
  RINGSHOP = 20,
  WANDSHOP = 21,
  TOOLSHOP = 22,
  BOOKSHOP = 23,
  FODDERSHOP = 24,  // health food store
  CANDLESHOP = 25
}

export interface Point {
  x: number
  y: number
}

/** Which dungeon and which level within it (NetHack d_level) */
export interface LevelId {
  dnum: number
  dlevel: number
}

export const levelKey = (id: LevelId) => id.dnum * 64 + id.dlevel

/** display.h glyphs a map square can remember: terrain (with its wall region or altar alignment), an object, a trap */
export type Glyph =
  | { k: 'cmap'; c: Cmap; r?: string; al?: number }
  | { k: 'obj'; o: number; cn?: number }
  | { k: 'trap'; t: number }

/** a glyph as drawn: symbol and color in the current symbol set, its tile */
export interface MapSym {
  symbol: string
  color: number
  /** a 24-bit color from the symbol set (Enhanced1/2) */
  rgb?: string
  tile?: number
  glyph?: Glyph
}

/** What the hero remembers seeing at a location (NetHack's glyph memory). */
export type Memory = MapSym

export interface Location {
  typ: Terrain
  door: DoorState
  lit: boolean
  roomNo: number      // index into Level.rooms, -1 if not in a room
  seenOnce: boolean   // the hero has seen this spot at some time
  memory: Memory | null
  nondiggable?: boolean
  nonpasswall?: boolean
  altarAlign?: number // A_LAWFUL / A_NEUTRAL / A_CHAOTIC for altars
  shrine?: boolean
  /** rm.h fountain flags: blessedftn, F_LOOTED, F_WARNED */
  blessedftn?: boolean
  fountainLooted?: boolean
  fountainWarned?: boolean
  /** rm.h looted: a sink's S_LPUDDING / S_LDWASHER / S_LRING, a throne's T_LOOTED */
  looted?: number
  /** the watch warned the hero about picking this door's lock */
  watchWarned?: boolean
  /** drawbridges: the span runs east-west (rm.h horizontal) */
  horizontal?: boolean
  /** drawbridgemask DB_UNDER: what lies under the span (MOAT, LAVAPOOL, ICE or ROOM) */
  dbUnder?: Terrain
  /** drawbridgemask DB_DIR: 0 north, 1 south, 2 east, 3 west (where the portcullis is) */
  dbDir?: number
  /** rm.h icedpool: frozen water that melts back into a pool or a moat */
  icedpool?: 'pool' | 'moat'
}

export interface Room {
  lx: number          // interior bounds (inclusive)
  ly: number
  hx: number
  hy: number
  lit: boolean
  rtype: RoomType
  doors: Point[]
  /** monster id of the shopkeeper or temple priest */
  resident?: string
  /** for shops: the square just inside the door where the shopkeeper waits */
  shopPos?: Point
  shopDoor?: Point
  irregular?: boolean
  /** index of the enclosing room (subrooms) */
  parent?: number
  subrooms?: number[]
  /** sp_lev needfill: 1 = stock it, 2 = prefilled (left alone) */
  needfill?: number
}

export interface Trap {
  ttyp: TrapType
  x: number
  y: number
  tseen: boolean
  once?: boolean        // e.g. arrow trap that already fired
  madeByHero?: boolean
  dst?: LevelId         // level teleporter / hole destination
  /** rolling boulder trap: where the boulder starts and where it rolls to */
  launch?: Point
  launch2?: Point
  /** squeaky board note (0..11) */
  tnote?: number
}

/** A staircase leading to another dungeon (NetHack sstairs) */
export interface BranchStairs extends Point {
  up: boolean
  to: LevelId | null    // null: leaves the dungeon (Dungeons of Doom level 1)
}

export interface ArrivalRegion {
  lx: number
  ly: number
  hx: number
  hy: number
  exclude: { x1: number; y1: number; x2: number; y2: number }
}

/** engrave.c struct engr */
export interface Engraving {
  text: string
  type: 'dust' | 'engrave' | 'burn' | 'mark' | 'blood' | 'headstone'
  /** the hero has read it */
  read?: boolean
  /** turns before a fresh engraving can be read (none yet) */
  nowipeout?: boolean
}

export interface LevelFlags {
  /** MELT_ICE_AWAY timers: when frozen water melts again */
  iceMelts?: Array<{ x: number; y: number; at: number }>
  /** sp_lev MESSAGE: lines shown on the first arrival */
  messages?: string[]
  /** the turn the hero last left this level (for mon_catchup_elapsed_time()) */
  leftTurn?: number
  /** level.damagelist: shop walls, doors and floors the hero broke, waiting for repair */
  shopDamage?: Array<{ x: number; y: number; typ: Terrain; cost: number; when: number }>
  /** In_hell(): a level of Gehennom */
  hell?: boolean
  /** inv_pos: the vibrating square of the invocation level */
  invocationPos?: { x: number; y: number }
  /** corrmaze: a maze of corridors instead of walls */
  corrmaze?: boolean
  /** Astral Plane / Sanctum: the shrine altar is a high altar */
  highAltar?: boolean
  /** a bones level: the name of the dead hero whose ghost haunts it */
  bones?: string
  /** mkmaze.c: the drifting bubbles of the Planes of Water and Air */
  bubbles?: Array<{ x: number; y: number; dx: number; dy: number; bm: number[] }>
  /** Is_rogue_level(): drawn with Rogue's symbols, uppercase monsters only */
  rogue?: boolean
  /** region.c: poison gas clouds (scroll of stinking cloud) */
  gasClouds?: Array<{ cells: string[]; ttl: number; damage: number; byHero: boolean }>
  /** the hero's #name annotation, shown by the overview */
  annotation?: string
  noteleport?: boolean
  hardfloor?: boolean
  premapped?: boolean
  sokoban?: boolean
  mazelike?: boolean
  town?: boolean
  graveyard?: boolean
  shortsighted?: boolean
  /** cannot dig through walls / floor anywhere */
  nommap?: boolean
  /** Sokoban puzzle already solved: rules lifted */
  sokobanSolved?: boolean
  /** the hero has been here before (arrival messages) */
  visitedBefore?: boolean
  /** the Oracle lives here */
  delphi?: boolean
}

export const isWall = (t: Terrain) => t >= Terrain.VWALL && t <= Terrain.DBWALL || t === Terrain.SDOOR
export const IS_STWALL = (t: Terrain) => t <= Terrain.DBWALL
export const IS_ROCK = (t: Terrain) => t < Terrain.POOL // stone, walls, trees, secret door/corridor
export const IS_POOL = (t: Terrain) => t === Terrain.POOL || t === Terrain.MOAT || t === Terrain.WATER
export const IS_DRAWBRIDGE = (t: Terrain) => t === Terrain.DRAWBRIDGE_UP || t === Terrain.DRAWBRIDGE_DOWN
export const IS_LADDER = (t: Terrain) => t === Terrain.UPLADDER || t === Terrain.DNLADDER
export const IS_LAVA = (t: Terrain) => t === Terrain.LAVAPOOL
export const IS_FURNITURE = (t: Terrain) => t >= Terrain.UPSTAIR && t <= Terrain.ALTAR

export class Level {
  readonly id: LevelId
  readonly key: number
  /** absolute depth (difficulty, "Dlvl") */
  readonly depth: number
  readonly locs: Location[][] = [] // [x][y]
  rooms: Room[] = []
  upstair: Point | null = null
  dnstair: Point | null = null
  sstairs: BranchStairs | null = null
  /** floor objects keyed by "x,y"; the last element is the top of the pile */
  objects = new Map<string, ItemInstance[]>()
  traps = new Map<string, Trap>()
  flags: LevelFlags = {}
  /** name of the special level ("oracle", "minetn-3", ...) */
  special?: string
  /** where the hero arrives coming from above / below (des TELEPORT_REGION) */
  /** xupladder / xdnladder */
  upladder?: Point | null
  dnladder?: Point | null
  upArrival?: ArrivalRegion
  downArrival?: ArrivalRegion
  /** an engraving per square (engrave.c) */
  engravings = new Map<string, Engraving>()
  /** objects buried under a square (graves) */
  buried = new Map<string, ItemInstance[]>()

  constructor(id: LevelId | number, depth?: number) {
    this.id = typeof id === 'number' ? { dnum: 0, dlevel: id } : id
    this.key = levelKey(this.id)
    this.depth = depth ?? this.id.dlevel
    for (let x = 0; x < COLNO; x++) {
      const col: Location[] = []
      for (let y = 0; y < ROWNO; y++) {
        col.push({ typ: Terrain.STONE, door: DoorState.NODOOR, lit: false, roomNo: -1, seenOnce: false, memory: null })
      }
      this.locs.push(col)
    }
  }

  isOk(x: number, y: number): boolean {
    return x >= 1 && x < COLNO && y >= 0 && y < ROWNO
  }

  at(x: number, y: number): Location {
    return this.locs[x][y]
  }

  /** Can a creature stand here (ignoring occupants, water and boulders)? */
  isPassable(x: number, y: number): boolean {
    if (!this.isOk(x, y)) return false
    const loc = this.locs[x][y]
    if (IS_ROCK(loc.typ) || loc.typ === Terrain.IRONBARS) return false
    if (loc.typ === Terrain.DOOR && (loc.door === DoorState.CLOSED || loc.door === DoorState.LOCKED)) return false
    return true
  }

  /** Dry land a walker can use (no water or lava) */
  isDryPassable(x: number, y: number): boolean {
    return this.isPassable(x, y) && !this.isPoolAt(x, y) && !this.isLavaAt(x, y)
  }

  /** is_pool(): water here, including under a raised drawbridge */
  isPoolAt(x: number, y: number): boolean {
    const loc = this.locs[x][y]
    if (loc.typ === Terrain.DRAWBRIDGE_UP) return loc.dbUnder === Terrain.MOAT
    return IS_POOL(loc.typ)
  }

  /** is_lava() */
  isLavaAt(x: number, y: number): boolean {
    const loc = this.locs[x][y]
    if (loc.typ === Terrain.DRAWBRIDGE_UP) return loc.dbUnder === Terrain.LAVAPOOL
    return IS_LAVA(loc.typ)
  }

  /** Does this location block line of sight? (vision.c: does_block) */
  blocksSight(x: number, y: number): boolean {
    const loc = this.locs[x][y]
    // the water of the Plane of Water blocks sight like clouds do
    if (IS_ROCK(loc.typ) || loc.typ === Terrain.CLOUD || loc.typ === Terrain.WATER) return true
    if (loc.typ === Terrain.DOOR && (loc.door === DoorState.CLOSED || loc.door === DoorState.LOCKED)) return true
    // boulders block sight too
    return this.objectsAt(x, y).some(o => o.otyp === BOULDER_OTYP)
  }

  /** A real door (open/closed) - diagonal movement through it is impossible. */
  isDoorBlockingDiagonal(x: number, y: number): boolean {
    const loc = this.locs[x][y]
    return loc.typ === Terrain.DOOR && loc.door !== DoorState.NODOOR && loc.door !== DoorState.BROKEN
  }

  objectsAt(x: number, y: number): ItemInstance[] {
    return this.objects.get(`${x},${y}`) ?? []
  }

  placeObject(item: ItemInstance, x: number, y: number): void {
    const key = `${x},${y}`
    const pile = this.objects.get(key)
    if (pile) pile.push(item)
    else this.objects.set(key, [item])
  }

  removeObject(item: ItemInstance, x: number, y: number): void {
    const key = `${x},${y}`
    const pile = this.objects.get(key)
    if (!pile) return
    const i = pile.indexOf(item)
    if (i >= 0) pile.splice(i, 1)
    if (pile.length === 0) this.objects.delete(key)
  }

  boulderAt(x: number, y: number): ItemInstance | undefined {
    return this.objectsAt(x, y).find(o => o.otyp === BOULDER_OTYP)
  }

  trapAt(x: number, y: number): Trap | undefined {
    return this.traps.get(`${x},${y}`)
  }

  addTrap(trap: Trap): void {
    this.traps.set(`${trap.x},${trap.y}`, trap)
  }

  removeTrap(x: number, y: number): void {
    this.traps.delete(`${x},${y}`)
  }

  /** Random interior square of a room (mkroom.c somexy). */
  randomSpotInRoom(room: Room, rn2: (n: number) => number): Point {
    return {
      x: room.lx + rn2(room.hx - room.lx + 1),
      y: room.ly + rn2(room.hy - room.ly + 1)
    }
  }

  roomAt(x: number, y: number): Room | undefined {
    const no = this.locs[x][y].roomNo
    return no >= 0 ? this.rooms[no] : undefined
  }

  /** The shop the location belongs to (inside or its door), if any */
  shopAt(x: number, y: number): Room | undefined {
    const r = this.roomAt(x, y)
    if (r && r.rtype >= RoomType.SHOPBASE) return r
    return this.rooms.find(room => room.rtype >= RoomType.SHOPBASE && room.shopDoor && room.shopDoor.x === x && room.shopDoor.y === y)
  }
}

const BOULDER_OTYP = ObjectType.BOULDER
