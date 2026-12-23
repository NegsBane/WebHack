// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Special levels - an interpreter for NetHack 3.6.7's level description
 * (.des) files, standing in for lev_comp + sp_lev.c.  It runs the files
 * this port ships (oracle, bigroom, mines, sokoban) straight from source:
 *
 *   sp_lev.c   sp_level_coder() and the spo_*() handlers: MAP/GEOMETRY,
 *              ROOM/SUBROOM/ROOMDOOR, REGION, STAIR, BRANCH, TELEPORT_REGION,
 *              DOOR, FOUNTAIN, SINK, ALTAR, OBJECT, MONSTER, TRAP,
 *              ENGRAVING, NON_DIGGABLE, NON_PASSWALL, MAZEWALK, TERRAIN,
 *              REPLACE_TERRAIN, WALLIFY, FLAGS, INIT_MAP, RANDOM_CORRIDORS,
 *              variables, SHUFFLE, selections, LOOP, IF/ELSE, SWITCH, [N%]
 *              get_location(), create_room(), create_door(), fill_rooms(),
 *              link_doors_rooms(), remove_boundary_syms(), light_region()
 *   mkmap.c    mkmap() for INIT_MAP: mines (the Gnomish Mines caves)
 *   mkmaze.c   walkfrom(), wallification(), place_lregion(), fixup_special()
 *   detect.c   sokoban_detect() (premapped levels)
 */

import { setupWaterlevel } from './Bubbles'
import type { GameEngine } from '../GameEngine'
import { Level, Terrain, DoorState, RoomType, TrapType, COLNO, ROWNO, IS_POOL, IS_LAVA, IS_FURNITURE, isWall, type LevelId, type Point, type Room } from './Level'
import { Generator, wallification, wallifyMap } from './LevelGenerator'
import { dungeonOf } from './Dungeon'
import { mktrap } from './Traps'
import { trapContext, levelFillCallbacks, canDigDown } from './MakeLevel'
import { stockRoom, fillZoo, SHOP_TYPES, pmIndex } from './SpecialRooms'
import { priestini } from '../shops/Temples'
import { makemon, mkclass } from '../monsters/MonsterGen'
import { monsterManager } from '../../systems/monsterManager'
import { ObjectClass } from '../../types/objects'
import { ObjectType } from '../items/Items'
import { OBJECT_LIST } from '../../data/generated/objectData'
import { MONSTER_LIST } from '../../data/monsters'
import { MonsterFlags1, MonsterFlags2, GenerationFlags } from '../../data/generated/nethackConstants'
import oracleDes from '../../data/des/oracle.des?raw'
import bigroomDes from '../../data/des/bigroom.des?raw'
import minesDes from '../../data/des/mines.des?raw'
import sokobanDes from '../../data/des/sokoban.des?raw'
import medusaDes from '../../data/des/medusa.des?raw'
import castleDes from '../../data/des/castle.des?raw'
import gehennomDes from '../../data/des/gehennom.des?raw'
import yendorDes from '../../data/des/yendor.des?raw'
import towerDes from '../../data/des/tower.des?raw'
import { oname } from '../actions/NameActions'
import type { ItemInstance } from '../items/Items'
import { findSpecial } from './Dungeon'
import knoxDes from '../../data/des/knox.des?raw'
import archDes from '../../data/des/Arch.des?raw'
import barbDes from '../../data/des/Barb.des?raw'
import cavemanDes from '../../data/des/Caveman.des?raw'
import healerDes from '../../data/des/Healer.des?raw'
import knightDes from '../../data/des/Knight.des?raw'
import monkDes from '../../data/des/Monk.des?raw'
import priestDes from '../../data/des/Priest.des?raw'
import rangerDes from '../../data/des/Ranger.des?raw'
import rogueDes from '../../data/des/Rogue.des?raw'
import samuraiDes from '../../data/des/Samurai.des?raw'
import touristDes from '../../data/des/Tourist.des?raw'
import valkyrieDes from '../../data/des/Valkyrie.des?raw'
import wizardDes from '../../data/des/Wizard.des?raw'
import endgameDes from '../../data/des/endgame.des?raw'

/* ------------------------------------------------------------------ */
/* lexer                                                               */
/* ------------------------------------------------------------------ */

interface Tok { t: 'id' | 'str' | 'chr' | 'num' | 'var' | 'p'; v: string }
interface Line { toks: Tok[]; map?: string[]; no: number }

function lex(src: string): Line[] {
  const out: Line[] = []
  const lines = src.replace(/\r/g, '').split('\n')
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]
    if (raw.trim() === 'MAP') {
      const map: string[] = []
      i++
      while (i < lines.length && lines[i].trim() !== 'ENDMAP') map.push(lines[i++])
      out.push({ toks: [], map, no: i + 1 })
      continue
    }
    const toks: Tok[] = []
    let j = 0
    while (j < raw.length) {
      const c = raw[j]
      if (c === ' ' || c === '\t') { j++; continue }
      if (c === '#') break
      if (c === '"') {
        let k = j + 1
        let s = ''
        while (k < raw.length && raw[k] !== '"') {
          if (raw[k] === '\\') k++
          s += raw[k++]
        }
        toks.push({ t: 'str', v: s })
        j = k + 1
        continue
      }
      if (c === "'") {
        let ch = raw[j + 1]
        let k = j + 2
        if (ch === '\\') {
          ch = raw[j + 2]
          k = j + 3
        }
        toks.push({ t: 'chr', v: ch })
        j = k + 1
        continue
      }
      if (/[0-9]/.test(c)) {
        let k = j
        while (k < raw.length && /[0-9]/.test(raw[k])) k++
        toks.push({ t: 'num', v: raw.slice(j, k) })
        j = k
        continue
      }
      if (c === '$') {
        let k = j + 1
        while (k < raw.length && /[A-Za-z0-9_]/.test(raw[k])) k++
        toks.push({ t: 'var', v: raw.slice(j + 1, k) })
        j = k
        continue
      }
      if (/[A-Za-z_]/.test(c)) {
        let k = j
        while (k < raw.length && /[A-Za-z0-9_-]/.test(raw[k])) k++
        toks.push({ t: 'id', v: raw.slice(j, k) })
        j = k
        continue
      }
      toks.push({ t: 'p', v: c })
      j++
    }
    if (toks.length) out.push({ toks, no: i + 1 })
  }
  return out
}

/* ------------------------------------------------------------------ */
/* parser                                                              */
/* ------------------------------------------------------------------ */

type Stmt =
  | { k: 'cmd'; name: string; args: Tok[][]; chance?: number; body?: Stmt[]; no: number }
  | { k: 'map'; lines: string[]; chance?: number }
  | { k: 'if'; cond: Tok[]; then: Stmt[]; els?: Stmt[]; chance?: number }
  | { k: 'loop'; count: Tok[]; body: Stmt[]; chance?: number }
  | { k: 'switch'; count: Tok[]; cases: Array<{ n: number | null; body: Stmt[] }>; chance?: number }
  | { k: 'break'; chance?: number }
  | { k: 'assign'; name: string; value: Tok[]; chance?: number }

/** split tokens on top-level commas */
function splitArgs(toks: Tok[]): Tok[][] {
  const out: Tok[][] = []
  let cur: Tok[] = []
  let depth = 0
  for (const t of toks) {
    if (t.t === 'p' && '([{'.includes(t.v)) depth++
    if (t.t === 'p' && ')]}'.includes(t.v)) depth--
    if (t.t === 'p' && t.v === ',' && depth === 0) {
      out.push(cur)
      cur = []
    } else cur.push(t)
  }
  if (cur.length || out.length) out.push(cur)
  return out
}

/** "[ expr ]" at the start: returns the inner tokens and the rest */
function bracket(toks: Tok[], start: number): { inner: Tok[]; next: number } {
  let i = start
  if (toks[i]?.v !== '[') return { inner: [], next: start }
  i++
  const inner: Tok[] = []
  while (i < toks.length && toks[i].v !== ']') inner.push(toks[i++])
  return { inner, next: i + 1 }
}

class Parser {
  i = 0
  constructor(private lines: Line[]) {}

  /** statements until a closing "}" line; returns the tokens after that "}" */
  block(): { stmts: Stmt[]; closer: Tok[] } {
    const stmts: Stmt[] = []
    while (this.i < this.lines.length) {
      const line = this.lines[this.i]
      if (!line.map && line.toks[0].t === 'p' && line.toks[0].v === '}') {
        this.i++
        return { stmts, closer: line.toks.slice(1) }
      }
      const s = this.statement()
      if (s) stmts.push(s)
    }
    return { stmts, closer: [] }
  }

  statement(): Stmt | null {
    const line = this.lines[this.i++]
    if (line.map) return { k: 'map', lines: line.map }
    let toks = line.toks
    let chance: number | undefined
    // "[50%]: STATEMENT"
    if (toks[0].v === '[' && toks[2]?.v === '%') {
      chance = parseInt(toks[1].v, 10)
      toks = toks.slice(5) // [ N % ] :
      if (!toks.length) {
        // the statement is on the next line
        const s = this.statement()
        if (s) s.chance = chance
        return s
      }
    }
    const first = toks[0]
    if (first.t === 'var' && toks[1]?.v === '=') return { k: 'assign', name: first.v, value: toks.slice(2), chance }
    if (first.t === 'id') {
      switch (first.v) {
        case 'IF': {
          const b = bracket(toks, 1)
          const then = this.block()
          let els: Stmt[] | undefined
          if (then.closer[0]?.v === 'ELSE') els = this.block().stmts
          return { k: 'if', cond: b.inner, then: then.stmts, els, chance }
        }
        case 'LOOP': {
          const b = bracket(toks, 1)
          return { k: 'loop', count: b.inner, body: this.block().stmts, chance }
        }
        case 'SWITCH': {
          const b = bracket(toks, 1)
          const cases: Array<{ n: number | null; body: Stmt[] }> = []
          while (this.i < this.lines.length) {
            const l = this.lines[this.i]
            if (!l.map && l.toks[0].v === '}') {
              this.i++
              break
            }
            if (!l.map && l.toks[0].v === 'CASE') {
              cases.push({ n: parseInt(l.toks[1].v, 10), body: [] })
              this.i++
              continue
            }
            if (!l.map && l.toks[0].v === 'DEFAULT') {
              cases.push({ n: null, body: [] })
              this.i++
              continue
            }
            const s = this.statement()
            if (s && cases.length) cases[cases.length - 1].body.push(s)
          }
          return { k: 'switch', count: b.inner, cases, chance }
        }
        case 'BREAK':
          return { k: 'break', chance }
      }
      // COMMAND [: args] [{]
      let rest = toks.slice(1)
      if (rest[0]?.v === ':') rest = rest.slice(1)
      let body: Stmt[] | undefined
      if (rest.length && rest[rest.length - 1].v === '{') {
        rest = rest.slice(0, -1)
        body = this.block().stmts
      }
      return { k: 'cmd', name: first.v, args: rest.length ? splitArgs(rest) : [], chance, body, no: line.no }
    }
    return null
  }
}

/** The levels in a .des file, by level name */
function parseDes(src: string): Map<string, Stmt[]> {
  const lines = lex(src)
  const p = new Parser(lines)
  const all: Stmt[] = []
  while (p.i < lines.length) {
    const s = p.statement()
    if (s) all.push(s)
  }
  const levels = new Map<string, Stmt[]>()
  let cur: Stmt[] | null = null
  for (const s of all) {
    if (s.k === 'cmd' && (s.name === 'LEVEL' || s.name === 'MAZE')) {
      cur = [s]
      levels.set(s.args[0][0].v, cur)
    } else cur?.push(s)
  }
  return levels
}

let LEVELS: Map<string, Stmt[]> | null = null
function levelSource(name: string): Stmt[] | undefined {
  if (!LEVELS) {
    LEVELS = new Map()
    for (const src of [oracleDes, bigroomDes, minesDes, sokobanDes, medusaDes, castleDes, gehennomDes, yendorDes, towerDes, knoxDes,
      archDes, barbDes, cavemanDes, healerDes, knightDes, monkDes, priestDes, rangerDes, rogueDes, samuraiDes, touristDes, valkyrieDes, wizardDes, endgameDes]) {
      for (const [k, v] of parseDes(src)) LEVELS.set(k, v)
    }
  }
  return LEVELS.get(name)
}

/** All special level names this port can build */
export function specialLevelNames(): string[] {
  levelSource('')
  return [...LEVELS!.keys()]
}

/* ------------------------------------------------------------------ */
/* values                                                              */
/* ------------------------------------------------------------------ */

type Sel = Uint8Array
type Val =
  | { k: 'num'; n: number }
  | { k: 'str'; s: string }
  | { k: 'chr'; c: string }
  | { k: 'id'; s: string }
  | { k: 'random' }
  | { k: 'coord'; x: number; y: number; abs?: boolean }
  | { k: 'region'; x1: number; y1: number; x2: number; y2: number; abs?: boolean }
  | { k: 'pair'; items: Val[] }
  | { k: 'list'; items: Val[] }
  | { k: 'sel'; sel: Sel }
  | { k: 'opt'; key: string; v: Val }
  | { k: 'shape'; shape: 'line' | 'rect' | 'fillrect'; a: Val }

const selNew = (): Sel => new Uint8Array(COLNO * ROWNO)
const selIdx = (x: number, y: number) => x * ROWNO + y

/* map characters (lev_comp what_map_char) */
const MAPCHAR: Record<string, Terrain | -1> = {
  ' ': Terrain.STONE, '#': Terrain.CORR, '.': Terrain.ROOM, '-': Terrain.HWALL, '|': Terrain.VWALL,
  '+': Terrain.DOOR, A: Terrain.AIR, B: Terrain.CROSSWALL, C: Terrain.CLOUD, S: Terrain.SDOOR, H: Terrain.SCORR,
  '{': Terrain.FOUNTAIN, '\\': Terrain.THRONE, K: Terrain.SINK, '}': Terrain.MOAT, P: Terrain.POOL,
  L: Terrain.LAVAPOOL, I: Terrain.ICE, W: Terrain.WATER, T: Terrain.TREE, F: Terrain.IRONBARS, x: -1
}

/* object class characters (def_char_to_objclass) */
const OBJCLASS: Record<string, ObjectClass> = {
  ')': ObjectClass.WEAPON_CLASS, '[': ObjectClass.ARMOR_CLASS, '=': ObjectClass.RING_CLASS, '"': ObjectClass.AMULET_CLASS,
  '(': ObjectClass.TOOL_CLASS, '%': ObjectClass.FOOD_CLASS, '!': ObjectClass.POTION_CLASS, '?': ObjectClass.SCROLL_CLASS,
  '+': ObjectClass.SPBOOK_CLASS, '/': ObjectClass.WAND_CLASS, $: ObjectClass.COIN_CLASS, '*': ObjectClass.GEM_CLASS,
  '`': ObjectClass.ROCK_CLASS, '0': ObjectClass.BALL_CLASS, _: ObjectClass.CHAIN_CLASS, '.': ObjectClass.VENOM_CLASS
}

const TRAPNAMES: Record<string, TrapType> = {
  arrow: TrapType.ARROW_TRAP, dart: TrapType.DART_TRAP, 'falling rock': TrapType.ROCKTRAP, board: TrapType.SQKY_BOARD,
  bear: TrapType.BEAR_TRAP, 'land mine': TrapType.LANDMINE, 'rolling boulder': TrapType.ROLLING_BOULDER_TRAP,
  'sleep gas': TrapType.SLP_GAS_TRAP, rust: TrapType.RUST_TRAP, fire: TrapType.FIRE_TRAP, pit: TrapType.PIT,
  'spiked pit': TrapType.SPIKED_PIT, hole: TrapType.HOLE, 'trap door': TrapType.TRAPDOOR, teleport: TrapType.TELEP_TRAP,
  'level teleport': TrapType.LEVEL_TELEP, 'magic portal': TrapType.MAGIC_PORTAL, web: TrapType.WEB, statue: TrapType.STATUE_TRAP,
  magic: TrapType.MAGIC_TRAP, 'anti magic': TrapType.ANTI_MAGIC, polymorph: TrapType.POLY_TRAP, 'vibrating square': TrapType.VIBRATING_SQUARE
}

const ROOMTYPES: Record<string, RoomType> = {
  ordinary: RoomType.OROOM, throne: RoomType.COURT, swamp: RoomType.SWAMP, vault: RoomType.VAULT, beehive: RoomType.BEEHIVE,
  morgue: RoomType.MORGUE, barracks: RoomType.BARRACKS, zoo: RoomType.ZOO, delphi: RoomType.DELPHI, temple: RoomType.TEMPLE,
  anthole: RoomType.ANTHOLE, cocknest: RoomType.COCKNEST, leprehall: RoomType.LEPREHALL, shop: RoomType.SHOPBASE,
  'armor shop': RoomType.ARMORSHOP, 'scroll shop': RoomType.SCROLLSHOP, 'potion shop': RoomType.POTIONSHOP,
  'weapon shop': RoomType.WEAPONSHOP, 'food shop': RoomType.FOODSHOP, 'ring shop': RoomType.RINGSHOP,
  'wand shop': RoomType.WANDSHOP, 'tool shop': RoomType.TOOLSHOP, 'book shop': RoomType.BOOKSHOP,
  'health food shop': RoomType.FODDERSHOP, 'candle shop': RoomType.CANDLESHOP
}

const DOORSTATES: Record<string, number> = { open: DoorState.ISOPEN, closed: DoorState.CLOSED, locked: DoorState.LOCKED, nodoor: DoorState.NODOOR, broken: DoorState.BROKEN, secret: 32 }
const WALLS: Record<string, number> = { north: 1, south: 2, east: 4, west: 8 }
const HALIGN: Record<string, number> = { left: 1, 'half-left': 2, center: 3, 'half-right': 4, right: 5, top: 1, bottom: 5 }

/* humidity flags (sp_lev.h) */
const DRY = 0x01
const WET = 0x02
const HOT = 0x04
const SOLID = 0x08
const ANY_LOC = 0x10
const SPACELOC = 0x40

/** A_NONE: an unaligned altar (Moloch) */
export const A_NONE = -128

/* ------------------------------------------------------------------ */
/* the level coder                                                     */
/* ------------------------------------------------------------------ */

interface LRegion {
  inarea: { x1: number; y1: number; x2: number; y2: number }
  delarea: { x1: number; y1: number; x2: number; y2: number }
  rtype: 'up' | 'down' | 'branch' | 'tele' | 'uptele' | 'downtele' | 'portal'
  /** PORTAL: the destination level name (or a dlevel number) */
  rname?: string
}

class BreakSignal {}

class Coder {
  L: Level
  gen: Generator
  xstart = 1
  ystart = 0
  xsize = COLNO - 1
  ysize = ROWNO
  splevMap = selNew()
  vars = new Map<string, Val>()
  rooms: Array<Room | null> = [null] // tmproomlist (index 0 = no room)
  croom: Room | null = null
  halign = 3
  valign = 3
  premapped = false
  solidify = false
  inaccessibles = false
  initPresent = false
  joined = false
  lregions: LRegion[] = []
  ralign = [-1, 0, 1]
  madeBranch = false
  mazeLevel = false
  /** CONTAINER bodies put their objects here */
  container: ItemInstance | null = null

  constructor(private g: GameEngine, id: LevelId, depth: number, private branch: { up: boolean; to: LevelId | null } | null) {
    this.L = new Level(id, depth)
    this.L.flags.hell = !!g.w?.dungeon?.dungeons[id.dnum]?.hellish
    this.gen = new Generator(g.rng, id, depth, this.L)
    this.gen.initRect()
    this.gen.onBoulder = (x, y) => this.L.placeObject(g.newObject(ObjectType.BOULDER, false), x, y)
    // shuffle_alignments()
    const i = g.rng.rn2(3)
    ;[this.ralign[2], this.ralign[i]] = [this.ralign[i], this.ralign[2]]
    if (g.rng.rn2(2)) [this.ralign[0], this.ralign[1]] = [this.ralign[1], this.ralign[0]]
  }

  get rng() {
    return this.g.rng
  }

  /* ---------------- value evaluation ---------------- */

  num(toks: Tok[]): number {
    // N, NdM, A + B, A - B
    let total = 0
    let sign = 1
    let i = 0
    while (i < toks.length) {
      const t = toks[i]
      if (t.v === '+') { sign = 1; i++; continue }
      if (t.v === '-') { sign = -1; i++; continue }
      if (t.t === 'num') {
        const n = parseInt(t.v, 10)
        const nx = toks[i + 1]
        if (nx && nx.t === 'id' && /^d\d+$/.test(nx.v)) {
          total += sign * this.rng.dice(n, parseInt(nx.v.slice(1), 10))
          i += 2
        } else {
          total += sign * n
          i++
        }
        continue
      }
      if (t.t === 'id' && /^d\d+$/.test(t.v)) {
        total += sign * this.rng.rnd(parseInt(t.v.slice(1), 10))
        i++
        continue
      }
      if (t.t === 'var') {
        const v = this.vars.get(t.v)
        if (v?.k === 'num') total += sign * v.n
        i++
        continue
      }
      i++
    }
    return total
  }

  /** evaluate one argument */
  val(toks: Tok[]): Val {
    if (!toks.length) return { k: 'random' }
    const t0 = toks[0]
    // key:value options
    if (toks.length >= 3 && t0.t === 'id' && toks[1].v === ':' && t0.v !== 'selection' && t0.v !== 'TERRAIN' && t0.v !== 'terrain') {
      return { k: 'opt', key: t0.v, v: this.val(toks.slice(2)) }
    }
    if (t0.t === 'id' && (t0.v === 'm_object' || t0.v === 'm_feature' || t0.v === 'm_monster') && toks.length === 2) {
      return { k: 'opt', key: t0.v, v: this.val(toks.slice(1)) }
    }
    if (t0.t === 'id' && (t0.v === 'line' || t0.v === 'rect' || t0.v === 'fillrect')) {
      return { k: 'shape', shape: t0.v, a: this.val(toks.slice(1)) }
    }
    if (t0.t === 'id' && (t0.v === 'TERRAIN' || t0.v === 'terrain') && toks[1]?.v === ':') return this.val(toks.slice(2))
    if (t0.t === 'id' && t0.v === 'selection' && toks[1]?.v === ':') return { k: 'sel', sel: this.selection(toks.slice(2)) }
    if (t0.t === 'id' && t0.v === 'align' && toks[1]?.v === '[') {
      return { k: 'opt', key: 'align', v: { k: 'num', n: this.num(bracket(toks, 1).inner) } }
    }
    if (t0.t === 'id' && t0.v === 'levregion') {
      const inner = this.val(toks.slice(1))
      if (inner.k === 'region') return { ...inner, abs: true }
      return inner
    }
    if (t0.t === 'id' && t0.v === 'rndcoord') {
      const v = this.val(toks.slice(2, -1))
      const sel = v.k === 'sel' ? v.sel : null
      const p = sel ? this.selRandom(sel) : null
      return p ? { k: 'coord', x: p.x, y: p.y, abs: true } : { k: 'random' }
    }
    if (t0.t === 'id' && (t0.v === 'floodfill' || t0.v === 'filter' || t0.v === 'fillrect' || t0.v === 'rect' || t0.v === 'line')) {
      return { k: 'sel', sel: this.selection(toks) }
    }
    if (t0.t === 'p' && t0.v === '(') {
      const inner = toks.slice(1, toks.length - 1)
      const parts = splitArgs(inner)
      const vals = parts.map(p => this.val(p))
      if (vals.every(v => v.k === 'num')) {
        const n = vals.map(v => (v as { n: number }).n)
        if (n.length === 2) return { k: 'coord', x: n[0], y: n[1] }
        if (n.length === 4) return { k: 'region', x1: n[0], y1: n[1], x2: n[2], y2: n[3] }
      }
      return { k: 'pair', items: vals }
    }
    if (t0.t === 'p' && t0.v === '{') {
      const inner = toks.slice(1, toks.length - 1)
      return { k: 'list', items: splitArgs(inner).map(p => this.val(p)) }
    }
    if (t0.t === 'var') {
      let v = this.vars.get(t0.v) ?? { k: 'random' }
      if (toks[1]?.v === '[') {
        const b = bracket(toks, 1)
        const idx = this.num(b.inner)
        if (v.k === 'list') v = v.items[idx] ?? { k: 'random' }
      }
      // selections are copied when used
      if (v.k === 'sel') return { k: 'sel', sel: v.sel.slice() }
      return v
    }
    if (toks.length === 1) {
      switch (t0.t) {
        case 'num': return { k: 'num', n: parseInt(t0.v, 10) }
        case 'str': return { k: 'str', s: t0.v }
        case 'chr': return { k: 'chr', c: t0.v }
        case 'id': return t0.v === 'random' ? { k: 'random' } : { k: 'id', s: t0.v }
      }
    }
    // "name" [90%]  (room type with a chance)
    if (t0.t === 'str' && toks[1]?.v === '[') return { k: 'pair', items: [{ k: 'str', s: t0.v }, { k: 'num', n: parseInt(toks[2].v, 10) }] }
    if (toks.some(t => t.t === 'num')) return { k: 'num', n: this.num(toks) }
    return { k: 'random' }
  }

  /* ---------------- selections ---------------- */

  selection(toks: Tok[]): Sel {
    const t0 = toks[0]
    const argsOf = () => splitArgs(toks.slice(2, toks.length - 1))
    if (t0.t === 'var') {
      const v = this.val(toks)
      return v.k === 'sel' ? v.sel : selNew()
    }
    if (t0.v === 'floodfill') {
      const c = this.val(toks.slice(1))
      const sel = selNew()
      if (c.k === 'coord') {
        const p = this.loc(c, ANY_LOC)
        this.floodfill(sel, p.x, p.y)
      }
      return sel
    }
    if (t0.v === 'filter') {
      const [a, b] = argsOf()
      const s1 = this.selection(a)
      const s2 = this.selection(b)
      for (let i = 0; i < s1.length; i++) s1[i] = s1[i] && s2[i] ? 1 : 0
      return s1
    }
    if (t0.v === 'fillrect' || t0.v === 'rect') {
      const v = this.val(toks.slice(1))
      const sel = selNew()
      if (v.k === 'region') this.selRect(sel, v, t0.v === 'fillrect')
      return sel
    }
    return selNew()
  }

  selRect(sel: Sel, r: { x1: number; y1: number; x2: number; y2: number }, filled: boolean): void {
    const a = this.loc({ k: 'coord', x: r.x1, y: r.y1 }, ANY_LOC)
    const b = this.loc({ k: 'coord', x: r.x2, y: r.y2 }, ANY_LOC)
    for (let x = a.x; x <= b.x; x++)
      for (let y = a.y; y <= b.y; y++) {
        if (!filled && x !== a.x && x !== b.x && y !== a.y && y !== b.y) continue
        if (x >= 0 && x < COLNO && y >= 0 && y < ROWNO) sel[selIdx(x, y)] = 1
      }
  }

  /** sp_lev.c selection_do_line() (Bresenham) */
  selLine(sel: Sel, x1: number, y1: number, x2: number, y2: number): void {
    const dx = Math.abs(x2 - x1)
    const dy = Math.abs(y2 - y1)
    const sx = x1 < x2 ? 1 : -1
    const sy = y1 < y2 ? 1 : -1
    let err = dx - dy
    let x = x1
    let y = y1
    for (;;) {
      if (x >= 0 && x < COLNO && y >= 0 && y < ROWNO) sel[selIdx(x, y)] = 1
      if (x === x2 && y === y2) break
      const e2 = 2 * err
      if (e2 > -dy) { err -= dy; x += sx }
      if (e2 < dx) { err += dx; y += sy }
    }
  }

  /** selection_floodfill() matching the terrain type at the start */
  floodfill(sel: Sel, x0: number, y0: number): void {
    if (!this.L.isOk(x0, y0)) return
    const typ = this.L.at(x0, y0).typ
    const stack: Point[] = [{ x: x0, y: y0 }]
    while (stack.length) {
      const { x, y } = stack.pop()!
      if (!this.L.isOk(x, y) || sel[selIdx(x, y)] || this.L.at(x, y).typ !== typ) continue
      sel[selIdx(x, y)] = 1
      stack.push({ x: x + 1, y }, { x: x - 1, y }, { x, y: y + 1 }, { x, y: y - 1 })
    }
  }

  selRandom(sel: Sel): Point | null {
    const pts: Point[] = []
    for (let x = 0; x < COLNO; x++) for (let y = 0; y < ROWNO; y++) if (sel[selIdx(x, y)]) pts.push({ x, y })
    if (!pts.length) return null
    return pts[this.rng.rn2(pts.length)]
  }

  /* ---------------- locations (sp_lev.c get_location) ---------------- */

  isOkLocation(x: number, y: number, humidity: number): boolean {
    if (!this.L.isOk(x, y)) return false
    if (humidity & ANY_LOC) return true
    const typ = this.L.at(x, y).typ
    if (humidity & SOLID && typ < Terrain.POOL) return true
    if (humidity & DRY && (typ === Terrain.ROOM || typ === Terrain.AIR || typ === Terrain.CLOUD || typ === Terrain.ICE || typ === Terrain.CORR)) return true
    if (humidity & SPACELOC && typ >= Terrain.DOOR) return true
    if (humidity & WET && IS_POOL(typ)) return true
    if (humidity & HOT && IS_LAVA(typ)) return true
    return false
  }

  /** a coordinate value to an absolute position (random if needed) */
  loc(v: Val, humidity: number, croom: Room | null = this.croom): Point {
    if (v.k === 'coord' && v.abs) return { x: v.x, y: v.y }
    const mx = croom ? croom.lx : this.xstart
    const my = croom ? croom.ly : this.ystart
    const sx = croom ? croom.hx - croom.lx + 1 : this.xsize
    const sy = croom ? croom.hy - croom.ly + 1 : this.ysize
    if (v.k === 'coord') return { x: v.x + mx, y: v.y + my }
    for (let cpt = 0; cpt < 100; cpt++) {
      let x: number
      let y: number
      if (croom) {
        const p = this.gen.somexy(croom)
        x = p.x
        y = p.y
      } else {
        x = mx + this.rng.rn2(sx)
        y = my + this.rng.rn2(sy)
      }
      if (this.isOkLocation(x, y, humidity)) return { x, y }
    }
    for (let xx = 0; xx < sx; xx++)
      for (let yy = 0; yy < sy; yy++) if (this.isOkLocation(mx + xx, my + yy, humidity)) return { x: mx + xx, y: my + yy }
    return { x: mx, y: my }
  }

  /** get_free_room_loc(): a plain floor square in the room */
  freeRoomLoc(v: Val, croom: Room): Point {
    let p = this.loc(v, DRY, croom)
    for (let trycnt = 0; this.L.at(p.x, p.y).typ !== Terrain.ROOM && trycnt <= 100; trycnt++) p = this.gen.somexy(croom)
    return p
  }

  /* ---------------- execution ---------------- */

  run(stmts: Stmt[]): void {
    for (const s of stmts) {
      if (s.chance !== undefined && this.rng.rn2(100) >= s.chance) continue
      this.exec(s)
    }
  }

  exec(s: Stmt): void {
    switch (s.k) {
      case 'map': return this.placeMap(s.lines)
      case 'if': {
        const pct = this.num(s.cond.filter(t => t.v !== '%'))
        if (this.rng.rn2(100) < pct) this.run(s.then)
        else if (s.els) this.run(s.els)
        return
      }
      case 'loop': {
        const n = this.num(s.count)
        for (let i = 0; i < n; i++) this.run(s.body)
        return
      }
      case 'switch': {
        const n = this.rng.rn2(this.num(s.count))
        let idx = s.cases.findIndex(c => c.n === n)
        if (idx < 0) idx = s.cases.findIndex(c => c.n === null)
        if (idx < 0) return
        try {
          // fall through until BREAK, like C
          for (let i = idx; i < s.cases.length; i++) this.run(s.cases[i].body)
        } catch (e) {
          if (!(e instanceof BreakSignal)) throw e
        }
        return
      }
      case 'break':
        throw new BreakSignal()
      case 'assign': {
        if (s.value[0]?.t === 'id' && s.value[0].v === 'selection') this.vars.set(s.name, { k: 'sel', sel: this.selection(s.value.slice(2)) })
        else this.vars.set(s.name, this.val(s.value))
        return
      }
      case 'cmd':
        return this.command(s)
    }
  }

  command(s: Extract<Stmt, { k: 'cmd' }>): void {
    const a = s.args.map(t => this.val(t))
    const g = this.g
    const L = this.L
    switch (s.name) {
      case 'LEVEL':
        return
      case 'MAZE': {
        // MAZE: "name", filling - a solid fill and the "mazelevel" flag
        const fill = a[1]
        this.mazeLevel = true
        L.flags.mazelike = true
        if (fill?.k === 'chr') {
          const typ = MAPCHAR[fill.c]
          if (typ !== undefined && typ !== -1) this.solidFill(typ, false)
        } else this.mazeGridFill(Terrain.HWALL)
        return
      }
      case 'FLAGS':
        for (const f of a) {
          if (f.k !== 'id') continue
          switch (f.s) {
            case 'noteleport': L.flags.noteleport = true; break
            case 'hardfloor': L.flags.hardfloor = true; break
            case 'nommap': L.flags.nommap = true; break
            case 'shortsighted': L.flags.shortsighted = true; break
            case 'mazelevel': L.flags.mazelike = true; this.mazeLevel = true; break
            case 'premapped': this.premapped = true; break
            case 'solidify': this.solidify = true; break
            case 'graveyard': L.flags.graveyard = true; break
            case 'inaccessibles': this.inaccessibles = true; break
            case 'corrmaze': L.flags.corrmaze = true; break
          }
        }
        return
      case 'INIT_MAP':
        return this.initMap(a)
      case 'GEOMETRY': {
        const h = a[0]
        const v = a[1]
        this.halign = h?.k === 'id' ? HALIGN[h.s] ?? 3 : 3
        this.valign = v?.k === 'id' ? HALIGN[v.s] ?? 3 : 3
        return
      }
      case 'NOMAP':
        this.xstart = 1
        this.ystart = 0
        this.xsize = COLNO - 1
        this.ysize = ROWNO
        return
      case 'ROOM':
      case 'SUBROOM':
        return this.room(s, a)
      case 'ROOMDOOR':
        return this.roomDoor(a)
      case 'RANDOM_CORRIDORS':
        // special level rooms are joined in the order they were made
        this.gen.makeCorridors()
        return
      case 'REGION':
        return this.region(a)
      case 'STAIR':
        return this.stair(a)
      case 'BRANCH':
        this.lregions.push(this.lregion(a[0], a[1], 'branch'))
        return
      case 'TELEPORT_REGION': {
        const dir = a[2]?.k === 'id' ? a[2].s : ''
        this.lregions.push(this.lregion(a[0], a[1], dir === 'up' ? 'uptele' : dir === 'down' ? 'downtele' : 'tele'))
        return
      }
      case 'DOOR':
        return this.door(a)
      case 'FOUNTAIN':
      case 'SINK': {
        const p = this.loc(a[0], ANY_LOC)
        if (!L.isOk(p.x, p.y) || IS_FURNITURE(L.at(p.x, p.y).typ)) return
        L.at(p.x, p.y).typ = s.name === 'FOUNTAIN' ? Terrain.FOUNTAIN : Terrain.SINK
        return
      }
      case 'ALTAR':
        return this.altar(a)
      case 'OBJECT':
        this.object(a)
        return
      case 'MONSTER':
        return this.monster(a)
      case 'TRAP':
        return this.trap(a)
      case 'ENGRAVING': {
        const p = this.loc(a[0], DRY)
        const type = a[1]?.k === 'id' ? a[1].s : 'dust'
        const text = a[2]?.k === 'str' ? a[2].s : ''
        L.engravings.set(`${p.x},${p.y}`, { text, type: (['dust', 'engrave', 'burn', 'mark', 'blood'].includes(type) ? type : 'dust') as 'dust' })
        return
      }
      case 'NON_DIGGABLE':
      case 'NON_PASSWALL': {
        const r = a[0]
        if (r?.k !== 'region') return
        const p1 = this.loc({ k: 'coord', x: r.x1, y: r.y1 }, ANY_LOC)
        const p2 = this.loc({ k: 'coord', x: r.x2, y: r.y2 }, ANY_LOC)
        for (let x = Math.max(p1.x, 1); x <= Math.min(p2.x, COLNO - 1); x++)
          for (let y = Math.max(p1.y, 0); y <= Math.min(p2.y, ROWNO - 1); y++) {
            const t = L.at(x, y).typ
            if (t <= Terrain.TRWALL || t === Terrain.TREE || t === Terrain.IRONBARS) {
              if (s.name === 'NON_DIGGABLE') L.at(x, y).nondiggable = true
              else L.at(x, y).nonpasswall = true
            }
          }
        return
      }
      case 'MAZEWALK':
        return this.mazewalk(a)
      case 'CONTAINER': {
        const box = this.object(a) as ItemInstance | null
        if (box && s.body) {
          const outer = this.container
          this.container = box
          box.contents = box.contents ?? []
          this.run(s.body)
          this.container = outer
        }
        return
      }
      case 'DRAWBRIDGE':
        return this.drawbridge(a)
      case 'MESSAGE':
        // deliver_splev_message(): shown when the hero first arrives
        if (a[0]?.k === 'str') (L.flags.messages ??= []).push(a[0].s)
        return
      case 'LADDER': {
        const p = this.loc(a[0], DRY)
        const up = a[1]?.k === 'id' && a[1].s === 'up'
        if (!L.isOk(p.x, p.y)) return
        L.at(p.x, p.y).typ = up ? Terrain.UPLADDER : Terrain.DNLADDER
        if (up) L.upladder = { x: p.x, y: p.y }
        else L.dnladder = { x: p.x, y: p.y }
        this.splevMap[selIdx(p.x, p.y)] = 1
        return
      }
      case 'PORTAL': {
        const r = this.lregion(a[0], a[1], 'portal')
        r.rname = a[2]?.k === 'str' ? a[2].s : ''
        this.lregions.push(r)
        return
      }
      case 'TERRAIN':
        return this.terrain(a)
      case 'REPLACE_TERRAIN': {
        const r = a[0]
        const from = a[1]?.k === 'chr' ? MAPCHAR[a[1].c] : undefined
        let to = a[2]?.k === 'chr' ? MAPCHAR[a[2].c] : undefined
        if (a[2]?.k === 'list') to = undefined
        const chance = a[3]?.k === 'num' ? a[3].n : 100
        if (r?.k !== 'region' || from === undefined || to === undefined || to === -1) return
        const p1 = this.loc({ k: 'coord', x: r.x1, y: r.y1 }, ANY_LOC)
        const p2 = this.loc({ k: 'coord', x: r.x2, y: r.y2 }, ANY_LOC)
        for (let x = Math.max(p1.x, 0); x <= Math.min(p2.x, COLNO - 1); x++)
          for (let y = Math.max(p1.y, 0); y <= Math.min(p2.y, ROWNO - 1); y++)
            if (L.at(x, y).typ === from && this.rng.rn2(100) < chance) L.at(x, y).typ = to
        return
      }
      case 'WALLIFY':
        wallifyMap(L, this.xstart - 1, this.ystart - 1, this.xstart + this.xsize + 1, this.ystart + this.ysize + 1)
        return
      case 'SHUFFLE': {
        const name = s.args[0]?.[0]?.v
        const v = name ? this.vars.get(name) : undefined
        if (v?.k === 'list') {
          const items = v.items
          for (let i = items.length - 1; i > 0; i--) {
            const j = this.rng.rn2(i + 1)
            ;[items[i], items[j]] = [items[j], items[i]]
          }
        }
        return
      }
    }
    void g
  }

  solidFill(typ: Terrain, lit: boolean): void {
    // lvlfill_solid(): x 2..x_maze_max, every row
    const xMazeMax = (COLNO - 1) & ~1
    const yMazeMax = (ROWNO - 1) & ~1
    for (let x = 2; x <= xMazeMax; x++)
      for (let y = 0; y <= yMazeMax; y++) {
        this.L.at(x, y).typ = typ
        this.L.at(x, y).lit = lit
      }
  }

  initMap(a: Val[]): void {
    const style = a[0]?.k === 'id' ? a[0].s : ''
    this.initPresent = true
    if (style === 'solidfill') {
      const c = a[1]?.k === 'chr' ? MAPCHAR[a[1].c] : Terrain.STONE
      this.solidFill(c === -1 || c === undefined ? Terrain.STONE : c, false)
      return
    }
    if (style !== 'mines') return
    const fg = a[1]?.k === 'chr' ? (MAPCHAR[a[1].c] as Terrain) : Terrain.ROOM
    const bg = a[2]?.k === 'chr' ? (MAPCHAR[a[2].c] as Terrain) : Terrain.STONE
    const bool = (v: Val | undefined) => v?.k === 'id' && v.s === 'true'
    const smoothed = bool(a[3])
    const joined = bool(a[4])
    const litv = a[5]
    let lit = litv?.k === 'id' ? (litv.s === 'lit' ? 1 : litv.s === 'unlit' ? 0 : -1) : -1
    if (lit === -1) lit = this.rng.rn2(2)
    const walled = bool(a[6])
    this.joined = joined
    mkmap(this, fg, bg, smoothed, joined, !!lit, walled)
  }

  /** sp_lev.c spo_map(): copy a MAP fragment onto the level (GEOMETRY placement) */
  placeMap(lines: string[]): void {
    const L = this.L
    const ysize = lines.length
    const xsize = Math.max(...lines.map(l => l.length))
    const xMazeMax = (COLNO - 1) & ~1
    const yMazeMax = (ROWNO - 1) & ~1
    let xstart = 1
    let ystart = 0
    switch (this.halign) {
      case 1: xstart = this.initPresent ? 1 : 3; break
      case 2: xstart = 2 + Math.trunc((xMazeMax - 2 - xsize) / 4); break
      case 3: xstart = 2 + Math.trunc((xMazeMax - 2 - xsize) / 2); break
      case 4: xstart = 2 + Math.trunc(((xMazeMax - 2 - xsize) * 3) / 4); break
      case 5: xstart = xMazeMax - xsize - 1; break
    }
    switch (this.valign) {
      case 1: ystart = 3; break
      case 3: ystart = 2 + Math.trunc((yMazeMax - 2 - ysize) / 2); break
      case 5: ystart = yMazeMax - ysize - 1; break
    }
    if (!(xstart % 2)) xstart++
    if (!(ystart % 2)) ystart++
    if (ystart < 0 || ystart + ysize > ROWNO) {
      ystart += ystart > 0 ? -2 : 2
      if (ysize === ROWNO) ystart = 0
    }
    if (xstart + xsize > COLNO) xstart = Math.max(1, COLNO - xsize)
    this.xstart = xstart
    this.ystart = ystart
    this.xsize = xsize
    this.ysize = ysize
    for (let y = ystart; y < ystart + ysize; y++)
      for (let x = xstart; x < xstart + xsize; x++) {
        if (!L.isOk(x, y)) continue
        const ch = lines[y - ystart][x - xstart] ?? ' '
        const typ = MAPCHAR[ch]
        if (typ === undefined || typ === -1) continue
        const loc = L.at(x, y)
        loc.typ = typ
        loc.lit = false
        loc.roomNo = -1
        this.splevMap[selIdx(x, y)] = 1
        if (typ === Terrain.SDOOR) loc.door = DoorState.CLOSED
        else if (typ === Terrain.DOOR) loc.door = DoorState.NODOOR
        if (typ === Terrain.LAVAPOOL) loc.lit = true
      }
    if (this.joined) this.removeRooms(xstart, ystart, xstart + xsize, ystart + ysize)
  }

  /** mkmap.c remove_rooms(): rooms the map covered entirely are gone */
  removeRooms(lx: number, ly: number, hx: number, hy: number): void {
    const L = this.L
    for (let i = L.rooms.length - 1; i >= 0; --i) {
      const r = L.rooms[i]
      if (r.hx < lx || r.lx >= hx || r.hy < ly || r.ly >= hy) continue
      if (r.lx < lx || r.hx >= hx || r.ly < ly || r.hy >= hy) continue
      // total overlap: the last room takes its slot
      const last = L.rooms.length - 1
      if (i !== last) {
        L.rooms[i] = L.rooms[last]
        for (const col of L.locs) for (const loc of col) if (loc.roomNo === last) loc.roomNo = i
      }
      L.rooms.pop()
    }
  }

  /** spo_room(): ROOM / SUBROOM with their contents */
  room(s: Extract<Stmt, { k: 'cmd' }>, a: Val[]): void {
    let rtypeName = 'ordinary'
    let chance = 0
    const t0 = a[0]
    if (t0?.k === 'str') rtypeName = t0.s
    else if (t0?.k === 'pair' && t0.items[0].k === 'str') {
      rtypeName = t0.items[0].s
      chance = t0.items[1]?.k === 'num' ? t0.items[1].n : 0
    }
    let rtype = ROOMTYPES[rtypeName] ?? RoomType.OROOM
    if (chance && this.rng.rn2(100) >= chance) rtype = RoomType.OROOM
    const litv = a[1]
    const rlit = litv?.k === 'id' ? (litv.s === 'lit' ? 1 : litv.s === 'unlit' ? 0 : -1) : -1
    const parent = s.name === 'SUBROOM' ? this.croom : null
    let created: Room | null = null
    const coord = (v: Val | undefined, dflt: number): [number, number] => (v?.k === 'coord' ? [v.x, v.y] : [dflt, dflt])
    if (s.name === 'SUBROOM') {
      if (parent) {
        const [x, y] = coord(a[2], -1)
        const [w, h] = coord(a[3], -1)
        created = this.gen.createSubroom(parent, x, y, w, h, rtype, rlit)
      }
    } else {
      const [x, y] = coord(a[2], -1)
      let xal = -1
      let yal = -1
      if (a[3]?.k === 'pair') {
        const [h, v] = a[3].items
        xal = h.k === 'id' ? HALIGN[h.s] ?? -1 : -1
        yal = v.k === 'id' ? HALIGN[v.s] ?? -1 : -1
      }
      const [w, h] = coord(a[4], -1)
      created = this.gen.createRoomAt(x, y, w, h, xal, yal, rtype, rlit)
    }
    if (!created) return
    created.needfill = 1
    const saved = this.croom
    this.croom = created
    if (s.body) this.run(s.body)
    this.croom = saved
  }

  /** sp_lev.c create_door() */
  roomDoor(a: Val[]): void {
    const broom = this.croom
    if (!broom) return
    const L = this.L
    const sec = a[0]
    let secret = sec?.k === 'id' ? (sec.s === 'true' ? 1 : sec.s === 'false' ? 0 : -1) : -1
    const st = a[1]
    let mask = st?.k === 'id' ? DOORSTATES[st.s] ?? -1 : -1
    const wv = a[2]
    const wall = wv?.k === 'id' ? WALLS[wv.s] ?? -1 : -1
    const pos = a[3]?.k === 'num' ? a[3].n : -1
    if (secret === -1) secret = this.rng.rn2(2)
    if (mask === -1) {
      if (!secret) {
        if (!this.rng.rn2(3)) {
          if (!this.rng.rn2(5)) mask = DoorState.ISOPEN
          else if (!this.rng.rn2(6)) mask = DoorState.LOCKED
          else mask = DoorState.CLOSED
        } else mask = DoorState.NODOOR
      } else mask = !this.rng.rn2(5) ? DoorState.LOCKED : DoorState.CLOSED
    }
    let x = 0
    let y = 0
    let trycnt = 0
    for (; trycnt <= 100; trycnt++) {
      const dwall = wall === -1 ? 1 << this.rng.rn2(4) : wall
      const wtry = this.rng.rn2(4)
      const along = (lo: number, hi: number) => lo + (pos === -1 ? this.rng.rn2(1 + (hi - lo)) : pos)
      if (wtry === 0) {
        if (!(dwall & 1)) continue
        y = broom.ly - 1
        x = along(broom.lx, broom.hx)
        if (!L.isOk(x, y - 1) || L.at(x, y - 1).typ < Terrain.POOL) continue
      } else if (wtry === 1) {
        if (!(dwall & 2)) continue
        y = broom.hy + 1
        x = along(broom.lx, broom.hx)
        if (!L.isOk(x, y + 1) || L.at(x, y + 1).typ < Terrain.POOL) continue
      } else if (wtry === 2) {
        if (!(dwall & 8)) continue
        x = broom.lx - 1
        y = along(broom.ly, broom.hy)
        if (!L.isOk(x - 1, y) || L.at(x - 1, y).typ < Terrain.POOL) continue
      } else {
        if (!(dwall & 4)) continue
        x = broom.hx + 1
        y = along(broom.ly, broom.hy)
        if (!L.isOk(x + 1, y) || L.at(x + 1, y).typ < Terrain.POOL) continue
      }
      if (this.gen.okdoor(x, y)) break
    }
    if (trycnt > 100) return
    L.at(x, y).typ = secret ? Terrain.SDOOR : Terrain.DOOR
    L.at(x, y).door = mask & 15
  }

  /** spo_region() */
  region(a: Val[]): void {
    const L = this.L
    const r = a[0]
    if (r?.k !== 'region') return
    const litv = a[1]
    let rlit = litv?.k === 'id' ? (litv.s === 'lit' ? 1 : litv.s === 'unlit' ? 0 : -1) : -1
    if (rlit < 0) rlit = this.rng.rnd(1 + Math.abs(L.depth)) < 11 && this.rng.rn2(77) ? 1 : 0
    const tname = a[2]?.k === 'str' ? a[2].s : 'ordinary'
    const rtype = ROOMTYPES[tname] ?? RoomType.OROOM
    const words = a.slice(3).map(v => (v.k === 'id' ? v.s : ''))
    const prefilled = words.includes('unfilled')
    const irregular = words.includes('irregular')
    const p1 = this.loc({ k: 'coord', x: r.x1, y: r.y1 }, ANY_LOC, null)
    const p2 = this.loc({ k: 'coord', x: r.x2, y: r.y2 }, ANY_LOC, null)
    if (rtype === RoomType.OROOM && !irregular && !prefilled) {
      // light_region()
      let { x: lx, y: ly } = p1
      let { x: hx, y: hy } = p2
      if (rlit) {
        lx = Math.max(lx - 1, 1)
        hx = Math.min(hx + 1, COLNO - 1)
        ly = Math.max(ly - 1, 0)
        hy = Math.min(hy + 1, ROWNO - 1)
      }
      for (let x = lx; x <= hx; x++)
        for (let y = ly; y <= hy; y++) if (L.isOk(x, y) && L.at(x, y).typ !== Terrain.LAVAPOOL) L.at(x, y).lit = !!rlit
      return
    }
    let room: Room
    if (irregular) {
      const roomNo = L.rooms.length
      const bounds = { lx: p1.x, ly: p1.y, hx: p1.x, hy: p1.y }
      this.floodFillRm(p1.x, p1.y, roomNo, !!rlit, bounds)
      room = { lx: bounds.lx, ly: bounds.ly, hx: bounds.hx, hy: bounds.hy, lit: !!rlit, rtype, doors: [], irregular: true }
      L.rooms.push(room)
      this.gen.smeq[roomNo] = roomNo
    } else {
      room = this.gen.addRoom(p1.x, p1.y, p2.x, p2.y, !!rlit, rtype, true)
    }
    if (rtype !== RoomType.OROOM) room.needfill = prefilled ? 2 : 1
    this.croom = null
  }

  /** mkmap.c flood_fill_rm() with anyroom = TRUE (walls and doors join the room) */
  floodFillRm(sx: number, sy: number, roomNo: number, lit: boolean, b: { lx: number; ly: number; hx: number; hy: number }): void {
    const L = this.L
    const isRoom = (x: number, y: number) => L.isOk(x, y) && L.at(x, y).typ >= Terrain.ROOM
    const stack: Point[] = [{ x: sx, y: sy }]
    while (stack.length) {
      const { x, y } = stack.pop()!
      if (!isRoom(x, y) || L.at(x, y).roomNo === roomNo) continue
      const loc = L.at(x, y)
      loc.roomNo = roomNo
      loc.lit = lit
      b.lx = Math.min(b.lx, x)
      b.ly = Math.min(b.ly, y)
      b.hx = Math.max(b.hx, x)
      b.hy = Math.max(b.hy, y)
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++) {
          const nx = x + dx
          const ny = y + dy
          if (!L.isOk(nx, ny)) continue
          const t = L.at(nx, ny).typ
          if ((t >= Terrain.VWALL && t <= Terrain.TRWALL) || t === Terrain.DOOR || t === Terrain.SDOOR) {
            if (lit) L.at(nx, ny).lit = true
          }
        }
      stack.push({ x: x + 1, y }, { x: x - 1, y }, { x, y: y + 1 }, { x, y: y - 1 })
    }
  }

  /** an lregion from STAIR/BRANCH/TELEPORT_REGION arguments */
  lregion(inV: Val, delV: Val | undefined, rtype: LRegion['rtype']): LRegion {
    const toArea = (v: Val | undefined) => {
      if (!v || v.k !== 'region') return { x1: 0, y1: 0, x2: 0, y2: 0 }
      if (v.abs) return { x1: v.x1, y1: v.y1, x2: v.x2, y2: v.y2 }
      const p1 = this.loc({ k: 'coord', x: v.x1, y: v.y1 }, ANY_LOC, null)
      const p2 = this.loc({ k: 'coord', x: v.x2, y: v.y2 }, ANY_LOC, null)
      return { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y }
    }
    const del = delV?.k === 'region' && !(delV.x1 === 0 && delV.y1 === 0 && delV.x2 === 0 && delV.y2 === 0) ? toArea(delV) : { x1: 0, y1: 0, x2: 0, y2: 0 }
    return { inarea: toArea(inV), delarea: del, rtype }
  }

  /** mklev.c mkstairs() with the end-of-dungeon check */
  mkstairs(x: number, y: number, up: boolean): void {
    const L = this.L
    const d = dungeonOf(this.g.w.dungeon, L.id)
    if ((L.id.dlevel === 1 && up) || (L.id.dlevel === d.numLevels && !up)) return
    L.at(x, y).typ = up ? Terrain.UPSTAIR : Terrain.DNSTAIR
    if (up) L.upstair = { x, y }
    else L.dnstair = { x, y }
  }

  stair(a: Val[]): void {
    const dir = a[a.length - 1]
    const up = dir?.k === 'id' && dir.s === 'up'
    if (a.length === 3) {
      // STAIR: levregion(...), (exclusion), up|down
      this.lregions.push(this.lregion(a[0], a[1], up ? 'up' : 'down'))
      return
    }
    const p = this.croom ? this.loc(a[0], DRY) : this.loc(a[0], DRY)
    const t = this.L.trapAt(p.x, p.y)
    if (t) this.L.removeTrap(p.x, p.y)
    this.mkstairs(p.x, p.y, up)
    this.splevMap[selIdx(p.x, p.y)] = 1
  }

  door(a: Val[]): void {
    const st = a[0]
    let typ = st?.k === 'id' ? DOORSTATES[st.s] ?? -1 : -1
    if (typ === -1) typ = (1 << this.rng.rn2(5)) >> 1
    const p = this.loc(a[1], ANY_LOC)
    const L = this.L
    if (!L.isOk(p.x, p.y)) return
    const loc = L.at(p.x, p.y)
    if (loc.typ !== Terrain.DOOR && loc.typ !== Terrain.SDOOR) loc.typ = typ & 32 ? Terrain.SDOOR : Terrain.DOOR
    if (typ & 32) {
      typ &= ~32
      if (typ < DoorState.CLOSED) typ = DoorState.CLOSED
    }
    loc.door = typ
    this.splevMap[selIdx(p.x, p.y)] = 1
  }

  /** sp_lev.c create_altar() */
  altar(a: Val[]): void {
    const L = this.L
    const croom = this.croom
    const p = croom ? this.freeRoomLoc(a[0], croom) : this.loc(a[0], DRY)
    const oldtyp = L.at(p.x, p.y).typ
    if (oldtyp === Terrain.UPSTAIR || oldtyp === Terrain.DNSTAIR) return
    const al = a[1]
    let align: number
    if (al?.k === 'id') {
      switch (al.s) {
        case 'noalign': align = A_NONE; break
        case 'law': align = 1; break
        case 'neutral': align = 0; break
        case 'chaos': align = -1; break
        case 'coaligned': align = this.g.heroAlign(); break
        case 'noncoaligned': {
          const k = this.rng.rn2(2)
          const ua = this.g.heroAlign()
          align = !ua ? (k ? -1 : 1) : k ? -ua : 0
          break
        }
        default: align = this.g.inducedAlign(L, 80)
      }
    } else if (al?.k === 'opt' && al.key === 'align' && al.v.k === 'num') {
      // align[N]: one of the level's shuffled alignments
      align = this.ralign[al.v.n] ?? 0
    } else align = this.g.inducedAlign(L, 80)
    const loc = L.at(p.x, p.y)
    loc.typ = Terrain.ALTAR
    loc.altarAlign = align
    const sh = a[2]?.k === 'id' ? a[2].s : 'random'
    const shrine = sh === 'shrine' ? 1 : sh === 'sanctum' ? 2 : sh === 'altar' ? 0 : this.rng.rn2(2)
    const temple = croom ?? (loc.roomNo >= 0 ? L.rooms[loc.roomNo] : null)
    if (!temple || temple.rtype !== RoomType.TEMPLE || !shrine) return
    loc.shrine = true
    priestini(this.g, L, temple, p.x, p.y, shrine === 2)
    // the high altars of the Sanctum and the Astral Plane
    if (shrine === 2) L.flags.highAltar = true
  }

  /** spo_object() / create_object() */
  object(a: Val[]): ItemInstance | null {
    const g = this.g
    const L = this.L
    const spec = a[0]
    const inBox = this.container
    const p = inBox ? { x: 0, y: 0 } : this.croom ? this.loc(a[1], DRY) : this.loc(a[1] ?? { k: 'random' }, DRY)
    let cls: string | null = null
    let name: string | null = null
    if (spec?.k === 'chr') cls = spec.c
    else if (spec?.k === 'pair') {
      cls = spec.items[0]?.k === 'chr' ? spec.items[0].c : null
      name = spec.items[1]?.k === 'str' ? spec.items[1].s : null
    }
    const opts = a.slice(inBox ? 1 : 2)
    let obj
    if (!cls) obj = g.randomObject()
    else if (name) {
      const otyp = objectByName(OBJCLASS[cls], name)
      if (otyp === undefined) return null
      obj = g.newObject(otyp, true)
    } else {
      const oclass = OBJCLASS[cls]
      if (oclass === ObjectClass.COIN_CLASS) {
        obj = g.newObject(ObjectType.GOLD_PIECE, false)
        obj.quan = 1 + g.rng.rnd(L.depth + 2) * g.rng.rnd(Math.floor(30 / Math.max(12 - L.depth, 2)))
      } else obj = g.randomObject(oclass)
    }
    for (const o of opts) {
      if (o.k === 'id') {
        if (o.s === 'blessed') { obj.blessed = true; obj.cursed = false }
        else if (o.s === 'uncursed') { obj.blessed = false; obj.cursed = false }
        else if (o.s === 'cursed') { obj.cursed = true; obj.blessed = false }
        else if (o.s === 'locked') obj.olocked = true
        else if (o.s === 'broken') { obj.obroken = true; obj.olocked = false }
        else if (o.s === 'trapped') obj.otrapped = true
        else if (o.s === 'not_trapped') obj.otrapped = false
        else if (o.s === 'lit') obj.lamplit = true
      } else if (o.k === 'num') obj.spe = o.n
      else if (o.k === 'opt') {
        if (o.key === 'montype') {
          const mv = o.v
          let mnum = -1
          if (mv.k === 'chr') mnum = mkclass(g.rng, mv.c, L.depth, g.w.hero.player.level) ?? -1
          else if (mv.k === 'str') mnum = pmIndex(mv.s)
          if (mnum >= 0) obj.corpsenm = mnum
        } else if (o.key === 'quantity') {
          const n = o.v.k === 'num' ? o.v.n : 1
          if (n > 0 && objDefMergeable(obj.otyp)) obj.quan = n
        } else if (o.key === 'name') {
          if (o.v.k === 'str') oname(g, obj, o.v.s)
        }
      }
    }
    if (inBox) {
      inBox.contents!.push(obj)
      return obj
    }
    if (!L.isOk(p.x, p.y)) return null
    L.placeObject(obj, p.x, p.y)
    return obj
  }

  /** sp_lev.c lvlfill_maze_grid() */
  mazeGridFill(filling: Terrain): void {
    const xMazeMax = (COLNO - 1) & ~1
    const yMazeMax = (ROWNO - 1) & ~1
    for (let x = 2; x <= xMazeMax; x++)
      for (let y = 0; y <= yMazeMax; y++) {
        this.L.at(x, y).typ = this.L.flags.corrmaze ? Terrain.STONE : y < 2 || (x % 2 && y % 2) ? Terrain.STONE : filling
      }
  }

  /** sp_lev.c fill_empty_maze(): stock the parts of a maze outside the MAP */
  fillEmptyMaze(): void {
    const L = this.L
    const g = this.g
    const xMazeMax = (COLNO - 1) & ~1
    const yMazeMax = (ROWNO - 1) & ~1
    let mapcount = (xMazeMax - 2) * (yMazeMax - 2)
    const mapcountmax = Math.floor(mapcount / 2)
    for (let x = 2; x < xMazeMax; x++) for (let y = 0; y < yMazeMax; y++) if (this.splevMap[selIdx(x, y)]) mapcount--
    if (mapcount <= Math.floor(mapcountmax / 10)) return
    const mapfact = Math.floor((mapcount * 100) / mapcountmax)
    const maze1xy = (): Point => {
      let x = 0, y = 0
      for (let tryct = 2000; tryct >= 0; tryct--) {
        x = this.rng.rn1(xMazeMax - 3, 3)
        y = this.rng.rn1(yMazeMax - 3, 3)
        if (x % 2 && y % 2 && !this.splevMap[selIdx(x, y)] && this.isOkLocation(x, y, DRY)) break
      }
      return { x, y }
    }
    const cb = levelFillCallbacks(g)
    for (let x = this.rng.rnd(Math.floor((20 * mapfact) / 100)); x; x--) {
      const p = maze1xy()
      L.placeObject(g.randomObject(this.rng.rn2(2) ? ObjectClass.GEM_CLASS : undefined), p.x, p.y)
    }
    for (let x = this.rng.rnd(Math.floor((12 * mapfact) / 100)); x; x--) {
      const p = maze1xy()
      L.placeObject(g.newObject(ObjectType.BOULDER, false), p.x, p.y)
    }
    for (let x = this.rng.rn2(2); x; x--) {
      const p = maze1xy()
      if (!monsterManager.getMonsterAt(p.x, p.y, L.key)) makemon(this.rng, pmIndex('minotaur'), p.x, p.y, L, g.heroForMonsters(), g.w.turn)
    }
    for (let x = this.rng.rnd(Math.floor((12 * mapfact) / 100)); x; x--) {
      const p = maze1xy()
      cb.makeMonster(L, p.x, p.y)
    }
    for (let x = this.rng.rn2(Math.max(1, Math.floor((15 * mapfact) / 100))); x; x--) {
      const p = maze1xy()
      cb.makeGold(L, p.x, p.y)
    }
    for (let x = this.rng.rn2(Math.max(1, Math.floor((15 * mapfact) / 100))); x; x--) {
      const p = maze1xy()
      let t = this.rndtrap()
      if (L.boulderAt(p.x, p.y)) while (t === TrapType.PIT || t === TrapType.SPIKED_PIT || t === TrapType.HOLE || t === TrapType.TRAPDOOR) t = this.rndtrap()
      mktrap(L, trapContext(g, L), t, null, p)
    }
  }

  /** sp_lev.c spo_drawbridge() / dbridge.c create_drawbridge() */
  drawbridge(a: Val[]): void {
    const L = this.L
    const p = this.loc(a[0], DRY | WET | HOT)
    const dirName = a[1]?.k === 'id' ? a[1].s : 'west'
    const st = a[2]?.k === 'id' ? a[2].s : 'random'
    const open = st === 'open' ? true : st === 'closed' ? false : !this.rng.rn2(2)
    createDrawbridge(L, p.x, p.y, ['north', 'south', 'east', 'west'].indexOf(dirName), open)
  }

  /** spo_monster() / create_monster() */
  monster(a: Val[]): void {
    const g = this.g
    const L = this.L
    const spec = a[0]
    let cls: string | null = null
    let name: string | null = null
    if (spec?.k === 'chr') cls = spec.c
    else if (spec?.k === 'pair') {
      cls = spec.items[0]?.k === 'chr' ? spec.items[0].c : null
      name = spec.items[1]?.k === 'str' ? spec.items[1].s : null
    }
    let pm: number | null = null
    if (cls) {
      if (name) pm = pmIndex(name)
      else pm = mkclassSpecial(g, cls, L.depth)
      if (pm !== null && pm < 0) pm = null
    }
    // in the Mines, gnome and dwarf heroes meet fewer of their own kind
    const race = g.w.hero.player.race
    if (L.id.dnum === 1 && pm !== null && (race === 'Dwarf' || race === 'Gnome') &&
      MONSTER_LIST[pm].name.toLowerCase().includes(race.toLowerCase()) && g.rng.rn2(3)) pm = null
    let humidity = DRY
    if (pm !== null) {
      const m = MONSTER_LIST[pm]
      if (m.symbol === ';' || m.flags1 & (MonsterFlags1.M1_AMPHIBIOUS | MonsterFlags1.M1_SWIM)) humidity = WET
      if (m.flags1 & (MonsterFlags1.M1_FLY)) humidity |= HOT | WET
      if (m.flags1 & MonsterFlags1.M1_WALLWALK) humidity |= SOLID
    }
    let p = this.loc(a[1] ?? { k: 'random' }, humidity)
    if (!this.isOkLocation(p.x, p.y, humidity) && humidity !== DRY) p = this.loc(a[1] ?? { k: 'random' }, humidity | DRY)
    if (monsterManager.getMonsterAt(p.x, p.y, L.key)) {
      const near = nearbySpot(L, p)
      if (!near) return
      p = near
    }
    const opts = a.slice(2)
    const has = (w: string) => opts.some(o => o.k === 'id' && o.s === w)
    const mon = makemon(g.rng, pm, p.x, p.y, L, g.heroForMonsters(), g.w.turn, {
      peaceful: has('peaceful') ? true : undefined,
      hostile: has('hostile') ? true : undefined,
      asleep: has('asleep') ? true : undefined
    })
    if (!mon) return
    if (has('awake')) mon.aiState = 1
    for (const o of opts) {
      if (o.k === 'opt' && o.key === 'm_object' && o.v.k === 'str' && mon.monsterClass.symbol === 'm') {
        const otyp = objectByName(undefined, o.v.s)
        mon.disguise = { symbol: otyp === ObjectType.BOULDER ? '0' : otyp !== undefined ? objSymbol(otyp) : ']', color: 7 }
      }
      if (o.k === 'str') mon.name = o.s
    }
  }

  /** sp_lev.c create_trap() */
  trap(a: Val[]): void {
    const L = this.L
    const g = this.g
    const tv = a[0]
    let ttyp: TrapType
    if (tv?.k === 'str') ttyp = TRAPNAMES[tv.s] ?? TrapType.NO_TRAP
    else ttyp = this.rndtrap()
    if (ttyp === TrapType.NO_TRAP) return
    let p: Point
    if (this.croom) p = this.freeRoomLoc(a[1] ?? { k: 'random' }, this.croom)
    else {
      let trycnt = 0
      do p = this.loc(a[1] ?? { k: 'random' }, DRY)
      while ((L.at(p.x, p.y).typ === Terrain.UPSTAIR || L.at(p.x, p.y).typ === Terrain.DNSTAIR) && ++trycnt <= 100)
      if (trycnt > 100) return
    }
    mktrap(L, trapContext(g, L), ttyp, null, p)
  }

  /** sp_lev.c rndtrap() */
  rndtrap(): TrapType {
    let rtrap: TrapType
    do {
      rtrap = this.rng.rnd(23) as TrapType
      switch (rtrap) {
        case TrapType.HOLE:
        case TrapType.VIBRATING_SQUARE:
        case TrapType.MAGIC_PORTAL:
          rtrap = TrapType.NO_TRAP
          break
        case TrapType.TRAPDOOR:
          if (!canDigDown(this.g, this.L)) rtrap = TrapType.NO_TRAP
          break
        case TrapType.LEVEL_TELEP:
        case TrapType.TELEP_TRAP:
          if (this.L.flags.noteleport) rtrap = TrapType.NO_TRAP
          break
      }
    } while (rtrap === TrapType.NO_TRAP)
    return rtrap
  }

  /** spo_mazewalk() + mkmaze.c walkfrom() */
  mazewalk(a: Val[]): void {
    const L = this.L
    let p = this.loc(a[0], ANY_LOC)
    const dv = a[1]
    const dir = dv?.k === 'id' ? WALLS[dv.s] ?? 1 : 1
    let { x, y } = p
    if (!L.isOk(x, y)) return
    const stocked = !(a[2]?.k === 'id' && a[2].s === 'false')
    const ftyp = L.flags.corrmaze ? Terrain.CORR : Terrain.ROOM
    switch (dir) {
      case 1: --y; break
      case 2: y++; break
      case 4: x++; break
      case 8: --x; break
    }
    if (L.at(x, y).typ !== Terrain.DOOR) L.at(x, y).typ = ftyp
    if (!(x % 2)) {
      if (dir === 4) x++
      else x--
      L.at(x, y).typ = ftyp
    }
    if (!(y % 2)) {
      if (dir === 2) y++
      else y--
    }
    p = { x, y }
    const xMazeMax = (COLNO - 1) & ~1
    const yMazeMax = (ROWNO - 1) & ~1
    const okay = (xx: number, yy: number, d: number) => {
      const [dx, dy] = [[0, -1], [1, 0], [0, 1], [-1, 0]][d]
      xx += 2 * dx
      yy += 2 * dy
      return !(xx < 3 || yy < 3 || xx > xMazeMax || yy > yMazeMax || L.at(xx, yy).typ !== Terrain.STONE)
    }
    const walk = (sx: number, sy: number) => {
      const stack: Point[] = [{ x: sx, y: sy }]
      if (L.at(sx, sy).typ !== Terrain.DOOR) L.at(sx, sy).typ = ftyp
      while (stack.length) {
        const cur = stack[stack.length - 1]
        const dirs = [0, 1, 2, 3].filter(d => okay(cur.x, cur.y, d))
        if (!dirs.length) {
          stack.pop()
          continue
        }
        const d = dirs[this.rng.rn2(dirs.length)]
        const [dx, dy] = [[0, -1], [1, 0], [0, 1], [-1, 0]][d]
        L.at(cur.x + dx, cur.y + dy).typ = ftyp
        const nx = cur.x + 2 * dx
        const ny = cur.y + 2 * dy
        L.at(nx, ny).typ = ftyp
        stack.push({ x: nx, y: ny })
      }
    }
    walk(p.x, p.y)
    if (stocked) this.fillEmptyMaze()
  }

  /** spo_terrain() */
  terrain(a: Val[]): void {
    const L = this.L
    const sel = selNew()
    const first = a[0]
    let terVal: Val | undefined
    if (first?.k === 'shape') {
      if (first.shape === 'line') {
        const p1 = first.a
        const p2 = a[1]
        if (p1.k === 'coord' && p2?.k === 'coord') {
          const q1 = this.loc(p1, ANY_LOC)
          const q2 = this.loc(p2, ANY_LOC)
          this.selLine(sel, q1.x, q1.y, q2.x, q2.y)
        }
        terVal = a[2]
      } else {
        if (first.a.k === 'region') this.selRect(sel, first.a, first.shape === 'fillrect')
        terVal = a[1]
      }
    } else if (first?.k === 'coord') {
      const p = this.loc(first, ANY_LOC)
      if (L.isOk(p.x, p.y)) sel[selIdx(p.x, p.y)] = 1
      terVal = a[1]
    } else if (first?.k === 'sel') {
      sel.set(first.sel)
      terVal = a[1]
    }
    if (terVal?.k !== 'chr') return
    const typ = MAPCHAR[terVal.c]
    if (typ === undefined || typ === -1) return
    for (let x = 0; x < COLNO; x++)
      for (let y = 0; y < ROWNO; y++) {
        if (!sel[selIdx(x, y)] || !L.isOk(x, y)) continue
        L.at(x, y).typ = typ
        this.splevMap[selIdx(x, y)] = 1
      }
  }

  /* ---------------- after the script ---------------- */

  finish(): Level {
    const L = this.L
    const g = this.g
    // link_doors_rooms()
    for (let x = 0; x < COLNO; x++)
      for (let y = 0; y < ROWNO; y++) {
        const t = L.at(x, y).typ
        if (t !== Terrain.DOOR && t !== Terrain.SDOOR) continue
        for (const r of L.rooms) {
          if (x >= r.lx - 1 && x <= r.hx + 1 && y >= r.ly - 1 && y <= r.hy + 1 && !r.doors.some(d => d.x === x && d.y === y)) r.doors.push({ x, y })
        }
      }
    // remove_boundary_syms()
    for (let x = 0; x < COLNO; x++)
      for (let y = 0; y < ROWNO; y++) if (L.at(x, y).typ === Terrain.CROSSWALL && this.splevMap[selIdx(x, y)]) L.at(x, y).typ = Terrain.ROOM
    // fill_rooms()
    for (const r of [...L.rooms]) {
      if (!r.needfill || r.rtype === RoomType.OROOM) continue
      if (r.needfill === 1) {
        if (r.rtype >= RoomType.SHOPBASE) {
          const idx = r.rtype - RoomType.SHOPBASE
          if (SHOP_TYPES[idx]) stockRoom(g, L, idx, r)
        } else if ([RoomType.COURT, RoomType.ZOO, RoomType.BEEHIVE, RoomType.ANTHOLE, RoomType.COCKNEST, RoomType.LEPREHALL, RoomType.MORGUE, RoomType.BARRACKS].includes(r.rtype)) {
          fillZoo(g, L, r)
        }
      }
    }
    if (!L.flags.corrmaze) wallification(L, 1, 0, COLNO - 1, ROWNO - 1)
    if (this.solidify) {
      for (let x = 0; x < COLNO; x++)
        for (let y = 0; y < ROWNO; y++) {
          if (L.at(x, y).typ <= Terrain.TRWALL && !this.splevMap[selIdx(x, y)]) {
            L.at(x, y).nondiggable = true
            L.at(x, y).nonpasswall = true
          }
        }
    }
    // fixup_special(): the Planes of Water and Air are set up first, so that the
    // portal can go into a bubble
    if (L.special === 'water' || L.special === 'air') setupWaterlevel(this.g, L)
    // fixup_special(): stairs, branch and teleport regions
    for (const r of this.lregions) {
      if (r.rtype === 'tele' || r.rtype === 'uptele' || r.rtype === 'downtele') {
        const area = { lx: r.inarea.x1, ly: r.inarea.y1, hx: r.inarea.x2, hy: r.inarea.y2, exclude: r.delarea }
        if (r.rtype !== 'downtele') L.upArrival = area
        if (r.rtype !== 'uptele') L.downArrival = area
        continue
      }
      this.placeLregion(r)
    }
    if (!this.madeBranch && this.branch) this.placeLregion({ inarea: { x1: 0, y1: 0, x2: 0, y2: 0 }, delarea: { x1: 0, y1: 0, x2: 0, y2: 0 }, rtype: 'branch' })
    this.fixupSpecial()
    // rooms without explicit monsters/objects are left alone, as in NetHack
    for (const r of L.rooms) if (r.rtype === RoomType.DELPHI) L.flags.delphi = true
    if (this.premapped) {
      // sokoban_detect(): map the level, its boulders and traps
      for (let x = 1; x < COLNO; x++)
        for (let y = 0; y < ROWNO; y++) {
          const loc = L.at(x, y)
          loc.seenOnce = true
          const boulder = L.boulderAt(x, y)
          loc.memory = boulder ? g.objectGlyph(boulder) : g.terrainGlyphFor(L, x, y)
        }
      for (const t of L.traps.values()) {
        t.tseen = true
        if (t.ttyp === TrapType.PIT || t.ttyp === TrapType.HOLE) L.flags.sokoban = true
        if (!L.boulderAt(t.x, t.y)) L.at(t.x, t.y).memory = g.trapGlyph(t)
      }
      L.flags.premapped = true
    }
    return L
  }

  /** mkmaze.c place_lregion() */
  placeLregion(r: LRegion): void {
    const L = this.L
    let { x1: lx, y1: ly, x2: hx, y2: hy } = r.inarea
    const d = r.delarea
    if (!lx) {
      if (r.rtype === 'branch' && L.rooms.length) {
        this.placeBranchAt(null)
        return
      }
      lx = 1
      hx = COLNO - 1
      ly = 0
      hy = ROWNO - 1
    }
    const within = (x: number, y: number) => x >= d.x1 && x <= d.x2 && y >= d.y1 && y <= d.y2 && !(d.x1 === 0 && d.x2 === 0 && d.y1 === 0 && d.y2 === 0)
    const bad = (x: number, y: number) => {
      if (!L.isOk(x, y)) return true
      const t = L.at(x, y).typ
      const occupied = !!L.trapAt(x, y) || t === Terrain.UPSTAIR || t === Terrain.DNSTAIR || t === Terrain.FOUNTAIN || t === Terrain.ALTAR || t === Terrain.SINK || t === Terrain.THRONE
      return occupied || within(x, y) || !((t === Terrain.CORR && this.mazeLevel) || t === Terrain.ROOM || t === Terrain.AIR)
    }
    const put = (x: number, y: number) => {
      if (r.rtype === 'up' || r.rtype === 'down') this.mkstairs(x, y, r.rtype === 'up')
      else if (r.rtype === 'branch') this.placeBranchAt({ x, y })
      else if (r.rtype === 'portal') {
        const name = r.rname ?? ''
        const dst = /^\d+$/.test(name) ? { dnum: L.id.dnum, dlevel: parseInt(name, 10) } : findSpecial(this.g.w.dungeon, name)
        if (!dst) return
        const t = L.addTrap({ ttyp: TrapType.MAGIC_PORTAL, x, y, tseen: false, dst })
        void t
      }
    }
    const oneshot = lx === hx && ly === hy
    for (let trycnt = 0; trycnt < 200; trycnt++) {
      const x = this.rng.rn1(hx - lx + 1, lx)
      const y = this.rng.rn1(hy - ly + 1, ly)
      if (!bad(x, y) || (oneshot && L.isOk(x, y) && !within(x, y))) {
        put(x, y)
        return
      }
    }
    for (let x = lx; x <= hx; x++)
      for (let y = ly; y <= hy; y++)
        if (!bad(x, y)) {
          put(x, y)
          return
        }
  }

  /** mklev.c place_branch() */
  placeBranchAt(at: Point | null): void {
    if (!this.branch || this.madeBranch) return
    const L = this.L
    let p = at
    if (!p) {
      if (L.rooms.length) {
        this.gen.placeBranch(this.branch)
        this.madeBranch = true
        return
      }
      p = this.loc({ k: 'random' }, DRY, null)
    }
    this.madeBranch = true
    if ((this.branch as { kind?: string }).kind === 'portal' && this.branch.to) {
      L.addTrap({ ttyp: TrapType.MAGIC_PORTAL, x: p.x, y: p.y, tseen: false, dst: this.branch.to })
      return
    }
    L.at(p.x, p.y).typ = this.branch.up ? Terrain.UPSTAIR : Terrain.DNSTAIR
    L.sstairs = { x: p.x, y: p.y, up: this.branch.up, to: this.branch.to }
  }

  /** mkmaze.c fixup_special(): what some special levels still need */
  fixupSpecial(): void {
    const L = this.L
    const g = this.g
    const name = L.special ?? ''
    if (name.startsWith('medusa')) {
      // statues of random monsters, none of which resists stoning
      const room = L.rooms[0]
      if (room) {
        const okStatue = (m: number) => !(MONSTER_LIST[m].resistances & 0x80 /* MR_STONE */) && !/golem$/.test(MONSTER_LIST[m].name)
        const statue = (x: number, y: number) => {
          const st = g.newObject(ObjectType.STATUE, false)
          let m = g.ctxCreate().randomMonster!()
          for (let i = 0; i < 50 && !okStatue(m); i++) m = g.ctxCreate().randomMonster!()
          st.corpsenm = m
          L.placeObject(st, x, y)
        }
        for (let tryct = this.rng.rnd(4); tryct; tryct--) {
          const p = this.gen.somexy(room)
          if (L.isDryPassable(p.x, p.y) && !monsterManager.getMonsterAt(p.x, p.y, L.key)) statue(p.x, p.y)
        }
        const p = this.gen.somexy(room)
        statue(p.x, p.y)
      }
    } else if (name === 'wizard1') {
      const r = L.rooms.find(rm => rm.rtype === RoomType.MORGUE)
      if (r) this.createSecretDoor(r, ['south', 'east', 'west'])
    } else if (name === 'knox') {
      const r = L.rooms.find(rm => rm.rtype === RoomType.MORGUE)
      if (r) {
        L.flags.graveyard = false
        r.rtype = RoomType.OROOM
        const cb = levelFillCallbacks(g)
        for (let x = r.lx; x <= r.hx; x++)
          for (let y = r.ly; y <= r.hy; y++) {
            cb.makeGold(L, x, y, this.rng.rn1(300, 600))
            if (!this.rng.rn2(3) && !L.isPoolAt(x, y)) mktrap(L, trapContext(g, L), this.rng.rn2(3) ? TrapType.LANDMINE : TrapType.SPIKED_PIT, null, { x, y })
          }
      }
    } else if (name === 'castle') {
      L.flags.graveyard = true
    } else if (name === 'sanctum') {
      const r = L.rooms.find(rm => rm.rtype === RoomType.TEMPLE)
      if (r) this.createSecretDoor(r, ['north', 'south', 'east', 'west'])
    } else if (name === 'orcus') {
      // it's a ghost town, get rid of shopkeepers
      for (const m of monsterManager.getMonstersOnLevel(L.key)) if (m.isshk) monsterManager.destroyMonster(m.id)
    }
  }

  /** sp_lev.c create_secret_door() */
  createSecretDoor(r: Room, walls: string[]): void {
    const L = this.L
    for (let tries = 0; tries < 50; tries++) {
      const w = walls[this.rng.rn2(walls.length)]
      let x: number, y: number
      if (w === 'north' || w === 'south') {
        x = this.rng.rn1(r.hx - r.lx + 1, r.lx)
        y = w === 'north' ? r.ly - 1 : r.hy + 1
      } else {
        y = this.rng.rn1(r.hy - r.ly + 1, r.ly)
        x = w === 'west' ? r.lx - 1 : r.hx + 1
      }
      if (!L.isOk(x, y) || !isWall(L.at(x, y).typ)) continue
      L.at(x, y).typ = Terrain.SDOOR
      L.at(x, y).door = DoorState.CLOSED
      r.doors.push({ x, y })
      return
    }
  }
}

/** dbridge.c create_drawbridge(): dir 0 north, 1 south, 2 east, 3 west */
export function createDrawbridge(L: Level, x: number, y: number, dir: number, open: boolean): boolean {
  let x2 = x
  let y2 = y
  let horiz: boolean
  switch (dir) {
    case 0: horiz = true; y2--; break
    case 1: horiz = true; y2++; break
    case 2: horiz = false; x2++; break
    default: horiz = false; x2--; dir = 3; break
  }
  if (!L.isOk(x2, y2) || !isWall(L.at(x2, y2).typ) || L.at(x2, y2).typ === Terrain.SDOOR) return false
  const span = L.at(x, y)
  const wall = L.at(x2, y2)
  span.dbUnder = span.typ === Terrain.LAVAPOOL ? Terrain.LAVAPOOL : Terrain.MOAT
  if (open) {
    span.typ = Terrain.DRAWBRIDGE_DOWN
    wall.typ = Terrain.DOOR
    wall.door = DoorState.NODOOR
  } else {
    span.typ = Terrain.DRAWBRIDGE_UP
    wall.typ = Terrain.DBWALL
    wall.nondiggable = true
  }
  span.horizontal = !horiz
  wall.horizontal = horiz
  span.dbDir = dir
  return true
}

/* ------------------------------------------------------------------ */
/* mkmap.c                                                             */
/* ------------------------------------------------------------------ */

function mkmap(c: Coder, fg: Terrain, bg: Terrain, smooth: boolean, join: boolean, lit: boolean, walled: boolean): void {
  const L = c.L
  const rng = c.rng
  const WIDTH = COLNO - 2
  const HEIGHT = ROWNO - 1
  // init_map + init_fill
  for (let i = 1; i < COLNO; i++) for (let j = 0; j < ROWNO; j++) L.at(i, j).typ = bg
  const limit = Math.floor((WIDTH * HEIGHT * 2) / 5)
  let count = 0
  while (count < limit) {
    const i = rng.rn1(WIDTH - 1, 2)
    const j = rng.rnd(HEIGHT - 1)
    if (L.at(i, j).typ === bg) {
      L.at(i, j).typ = fg
      count++
    }
  }
  const getMap = (col: number, row: number) => (col <= 0 || row < 0 || col > WIDTH || row >= HEIGHT ? bg : L.at(col, row).typ)
  const DIRS = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]]
  const neighbours = (i: number, j: number) => DIRS.reduce((n, [dx, dy]) => n + (getMap(i + dx, j + dy) === fg ? 1 : 0), 0)
  // pass_one
  for (let i = 2; i <= WIDTH; i++)
    for (let j = 1; j < HEIGHT; j++) {
      const cnt = neighbours(i, j)
      if (cnt <= 2) L.at(i, j).typ = bg
      else if (cnt >= 5) L.at(i, j).typ = fg
    }
  const pass = (rule: (cnt: number) => boolean) => {
    const next: Terrain[][] = []
    for (let i = 2; i <= WIDTH; i++) {
      next[i] = []
      for (let j = 1; j < HEIGHT; j++) next[i][j] = rule(neighbours(i, j)) ? bg : getMap(i, j)
    }
    for (let i = 2; i <= WIDTH; i++) for (let j = 1; j < HEIGHT; j++) L.at(i, j).typ = next[i][j]
  }
  pass(cnt => cnt === 5) // pass_two
  if (smooth) for (let k = 0; k < 2; k++) pass(cnt => cnt < 3) // pass_three
  if (join) joinMap(c, bg, fg, WIDTH, HEIGHT)
  // finish_map
  if (walled) {
    for (let x = 1; x < COLNO; x++)
      for (let y = 0; y < ROWNO; y++) {
        if (L.at(x, y).typ !== Terrain.STONE) continue
        for (let yy = y - 1; yy <= y + 1; yy++)
          for (let xx = x - 1; xx <= x + 1; xx++)
            if (L.isOk(xx, yy) && L.at(xx, yy).typ === Terrain.ROOM) L.at(x, y).typ = yy !== y ? Terrain.HWALL : Terrain.VWALL
      }
  }
  if (lit) {
    for (let i = 1; i < COLNO; i++)
      for (let j = 0; j < ROWNO; j++) {
        const t = L.at(i, j).typ
        if ((fg >= Terrain.POOL && t === fg) || (bg >= Terrain.POOL && t === bg) || (walled && t >= Terrain.VWALL && t <= Terrain.TRWALL)) L.at(i, j).lit = true
      }
    for (const r of L.rooms) r.lit = true
  }
}

/** mkmap.c join_map(): flood-fill the caves into rooms and dig between them */
function joinMap(c: Coder, bg: Terrain, fg: Terrain, WIDTH: number, HEIGHT: number): void {
  const L = c.L
  for (let i = 2; i <= WIDTH; i++)
    for (let j = 1; j < HEIGHT; j++) {
      if (L.at(i, j).typ !== fg || L.at(i, j).roomNo !== -1) continue
      const roomNo = L.rooms.length
      const pts: Point[] = []
      const stack: Point[] = [{ x: i, y: j }]
      while (stack.length) {
        const p = stack.pop()!
        if (!L.isOk(p.x, p.y) || p.x > WIDTH || L.at(p.x, p.y).typ !== fg || L.at(p.x, p.y).roomNo === roomNo) continue
        L.at(p.x, p.y).roomNo = roomNo
        pts.push(p)
        stack.push({ x: p.x + 1, y: p.y }, { x: p.x - 1, y: p.y }, { x: p.x, y: p.y + 1 }, { x: p.x, y: p.y - 1 })
      }
      if (pts.length > 3) {
        const lx = Math.min(...pts.map(p => p.x))
        const hx = Math.max(...pts.map(p => p.x))
        const ly = Math.min(...pts.map(p => p.y))
        const hy = Math.max(...pts.map(p => p.y))
        L.rooms.push({ lx, ly, hx, hy, lit: false, rtype: RoomType.OROOM, doors: [], irregular: true })
        c.gen.smeq[roomNo] = roomNo
      } else {
        // a tiny hole: fill it in
        for (const p of pts) {
          L.at(p.x, p.y).typ = bg
          L.at(p.x, p.y).roomNo = -1
        }
      }
    }
  const somexy = (r: Room): Point | null => {
    const idx = L.rooms.indexOf(r)
    for (let t = 0; t < 100; t++) {
      const x = c.rng.rn1(r.hx - r.lx + 1, r.lx)
      const y = c.rng.rn1(r.hy - r.ly + 1, r.ly)
      if (L.at(x, y).roomNo === idx) return { x, y }
    }
    for (let x = r.lx; x <= r.hx; x++) for (let y = r.ly; y <= r.hy; y++) if (L.at(x, y).roomNo === idx) return { x, y }
    return null
  }
  let a = 0
  for (let b = 1; b < L.rooms.length; b++) {
    const croom = L.rooms[a]
    const croom2 = L.rooms[b]
    const sm = somexy(croom) ?? { x: croom.lx, y: croom.ly }
    const em = somexy(croom2) ?? { x: croom2.lx, y: croom2.ly }
    c.gen.digCorridor(sm, em, false, fg, bg)
    if (croom2.lx > croom.hx || ((croom2.ly > croom.hy || croom2.hy < croom.ly) && c.rng.rn2(3))) a = b
  }
}

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

function objectByName(cls: ObjectClass | undefined, name: string): number | undefined {
  const lower = name.toLowerCase()
  const list = OBJECT_LIST.filter(d => d.name.toLowerCase() === lower)
  if (!list.length) return undefined
  if (cls === undefined) return list[0].id
  return (list.find(d => d.objectClass === cls) ?? list[0]).id
}

const objDefMergeable = (otyp: number) => !!OBJECT_LIST.find(d => d.id === otyp)?.mergeable
const objSymbol = (otyp: number) => OBJECT_LIST.find(d => d.id === otyp)?.symbol ?? ']'

/** mkclass(class, G_NOGEN): allows species that are never randomly generated */
function mkclassSpecial(g: GameEngine, cls: string, depth: number): number | null {
  const pm = mkclass(g.rng, cls, depth, g.w.hero.player.level)
  if (pm !== null) return pm
  // classes made only of no-gen species
  const options = MONSTER_LIST.map((m, i) => ({ m, i })).filter(e => e.m.symbol === cls && !(e.m.generationFlags & GenerationFlags.G_UNIQ) && !(e.m.flags2 & MonsterFlags2.M2_PNAME))
  return options.length ? options[g.rng.rn2(options.length)].i : null
}

function nearbySpot(L: Level, p: Point): Point | null {
  for (let r = 1; r < 4; r++)
    for (let dx = -r; dx <= r; dx++)
      for (let dy = -r; dy <= r; dy++) {
        const x = p.x + dx
        const y = p.y + dy
        if (L.isOk(x, y) && L.isPassable(x, y) && !monsterManager.getMonsterAt(x, y, L.key)) return { x, y }
      }
  return null
}

/**
 * Build a special level by name ("oracle", "bigrm-3", "minetn-2",
 * "soko4-1", "minefill", ...). Returns null if there is no such level.
 */
export function buildSpecialLevel(g: GameEngine, name: string, id: LevelId, depth: number,
  branch: { up: boolean; to: LevelId | null } | null): Level | null {
  const src = levelSource(name)
  if (!src) return null
  const coder = new Coder(g, id, depth, branch)
  coder.L.special = name
  if (name.startsWith('minetn')) coder.L.flags.town = true
  if (name.startsWith('soko')) coder.L.flags.sokoban = true
  coder.run(src)
  const L = coder.finish()
  void levelFillCallbacks
  return L
}
