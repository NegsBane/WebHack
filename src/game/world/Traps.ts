// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Trap definitions and creation - ports of NetHack 3.6.7:
 *   drawing.c   defsyms[] trap names, symbols and colors
 *   mklev.c     mktrap() (kind selection, placement, dead adventurers)
 *   trap.c      maketrap() setup (statue traps, rolling boulder launch)
 */

import { TrapType, Terrain, IS_POOL, type Level, type Point, type Room, type Trap } from './Level'
import type { RandomNumberGenerator } from '../../utils/rng'

export interface TrapDef {
  name: string
  symbol: string
  color: number
}

/** drawing.c defsyms[] for traps (HI_METAL = cyan, HI_ZAP = bright blue) */
export const TRAP_DEFS: Record<TrapType, TrapDef> = {
  [TrapType.NO_TRAP]: { name: 'no trap', symbol: ' ', color: 7 },
  [TrapType.ARROW_TRAP]: { name: 'arrow trap', symbol: '^', color: 6 },
  [TrapType.DART_TRAP]: { name: 'dart trap', symbol: '^', color: 6 },
  [TrapType.ROCKTRAP]: { name: 'falling rock trap', symbol: '^', color: 7 },
  [TrapType.SQKY_BOARD]: { name: 'squeaky board', symbol: '^', color: 3 },
  [TrapType.BEAR_TRAP]: { name: 'bear trap', symbol: '^', color: 6 },
  [TrapType.LANDMINE]: { name: 'land mine', symbol: '^', color: 1 },
  [TrapType.ROLLING_BOULDER_TRAP]: { name: 'rolling boulder trap', symbol: '^', color: 7 },
  [TrapType.SLP_GAS_TRAP]: { name: 'sleeping gas trap', symbol: '^', color: 12 },
  [TrapType.RUST_TRAP]: { name: 'rust trap', symbol: '^', color: 4 },
  [TrapType.FIRE_TRAP]: { name: 'fire trap', symbol: '^', color: 9 },
  [TrapType.PIT]: { name: 'pit', symbol: '^', color: 0 },
  [TrapType.SPIKED_PIT]: { name: 'spiked pit', symbol: '^', color: 0 },
  [TrapType.HOLE]: { name: 'hole', symbol: '^', color: 3 },
  [TrapType.TRAPDOOR]: { name: 'trap door', symbol: '^', color: 3 },
  [TrapType.TELEP_TRAP]: { name: 'teleportation trap', symbol: '^', color: 5 },
  [TrapType.LEVEL_TELEP]: { name: 'level teleporter', symbol: '^', color: 5 },
  [TrapType.MAGIC_PORTAL]: { name: 'magic portal', symbol: '^', color: 13 },
  [TrapType.WEB]: { name: 'web', symbol: '"', color: 7 },
  [TrapType.STATUE_TRAP]: { name: 'statue trap', symbol: '^', color: 7 },
  [TrapType.MAGIC_TRAP]: { name: 'magic trap', symbol: '^', color: 12 },
  [TrapType.ANTI_MAGIC]: { name: 'anti-magic field', symbol: '^', color: 12 },
  [TrapType.POLY_TRAP]: { name: 'polymorph trap', symbol: '^', color: 10 },
  [TrapType.VIBRATING_SQUARE]: { name: 'vibrating square', symbol: '~', color: 5 }
}

export const TRAPNUM = 24

export const isPit = (t: TrapType) => t === TrapType.PIT || t === TrapType.SPIKED_PIT
export const isHole = (t: TrapType) => t === TrapType.HOLE || t === TrapType.TRAPDOOR

/** Callbacks mktrap needs from the game (monsters, objects) */
export interface TrapContext {
  rng: RandomNumberGenerator
  /** level_difficulty() */
  difficulty: number
  /** Can_fall_thru(): holes and trap doors are possible here */
  canFallThru: boolean
  /** In_hell(): fire traps are only made in Gehennom */
  inHell?: boolean
  /** Is_rogue_level(): only Rogue's seven kinds of trap */
  rogue?: boolean
  occupied: (x: number, y: number) => boolean
  /** makemon of a named species at x,y */
  makeMonsterNamed: (name: string, x: number, y: number) => void
  /** "dead adventurer" remains: (cursed) random possessions and a corpse */
  placeRemains: (kind: TrapType, x: number, y: number) => void
  /** make a statue of a random monster for a statue trap */
  placeStatue: (x: number, y: number) => void
  /** maketrap() specifics for the new trap (rolling boulder launch site) */
  onCreate?: (t: Trap) => void
}

/** trap.c maketrap(): create (or replace) a trap at x,y */
export function maketrap(level: Level, x: number, y: number, ttyp: TrapType, rng?: RandomNumberGenerator): Trap | null {
  const existing = level.trapAt(x, y)
  if (existing && (existing.ttyp === TrapType.MAGIC_PORTAL || existing.ttyp === TrapType.VIBRATING_SQUARE)) return null
  const loc = level.at(x, y)
  if (IS_POOL(loc.typ)) return null
  const trap: Trap = { ttyp, x, y, tseen: ttyp === TrapType.HOLE }
  if (ttyp === TrapType.SQKY_BOARD) {
    // choose a note no other squeaky board on the level uses
    const used = new Set([...level.traps.values()].filter(t => t.ttyp === TrapType.SQKY_BOARD).map(t => t.tnote))
    const free = [...Array(12).keys()].filter(k => !used.has(k))
    const r = (n: number) => (rng ? rng.rn2(n) : 0)
    trap.tnote = free.length ? free[r(free.length)] : r(12)
  }
  level.addTrap(trap)
  return trap
}

const XDIR = [-1, -1, 0, 1, 1, 1, 0, -1]
const YDIR = [0, -1, -1, -1, 0, 1, 1, 1]

/** trap.c isclearpath(): nothing solid, no water and no traps along a line */
function isclearpath(level: Level, from: Point, distance: number, dx: number, dy: number): Point | null {
  let x = from.x
  let y = from.y
  while (distance-- > 0) {
    x += dx
    y += dy
    if (!level.isOk(x, y)) return null
    const typ = level.at(x, y).typ
    if (!level.isPassable(x, y) || typ === Terrain.DOOR || IS_POOL(typ) || level.trapAt(x, y)) return null
  }
  return { x, y }
}

/** trap.c mkroll_launch(): place the boulder a rolling boulder trap launches */
export function mkrollLaunch(level: Level, trap: Trap, rng: RandomNumberGenerator, placeBoulder: (x: number, y: number) => void): void {
  let distance = rng.rn1(5, 4)
  let tmp = rng.rn2(8)
  let trycount = 0
  let cc: Point | null = null
  let bcc: Point | null = null
  while (distance >= 2) {
    const dx = XDIR[tmp]
    const dy = YDIR[tmp]
    cc = isclearpath(level, trap, distance, dx, dy)
    bcc = cc ? isclearpath(level, trap, distance, -dx, -dy) : null
    if (cc && bcc) break
    cc = bcc = null
    if (++tmp > 7) tmp = 0
    if (++trycount % 8 === 0) --distance
  }
  if (!cc || !bcc) {
    trap.launch = { x: trap.x, y: trap.y }
    trap.launch2 = { x: trap.x, y: trap.y }
    return
  }
  placeBoulder(cc.x, cc.y)
  trap.launch = cc
  trap.launch2 = bcc
}

/** mklev.c mktrap() with num = 0 (random kind) or a given kind */
export function mktrap(level: Level, ctx: TrapContext, num: TrapType, room: Room | null, at?: Point): Trap | null {
  const { rng } = ctx
  const lvl = ctx.difficulty
  let kind: TrapType
  if (num > 0 && num < TRAPNUM) {
    kind = num
  } else if (ctx.rogue) {
    kind = [TrapType.BEAR_TRAP, TrapType.ARROW_TRAP, TrapType.DART_TRAP, TrapType.TRAPDOOR, TrapType.PIT, TrapType.SLP_GAS_TRAP, TrapType.RUST_TRAP][rng.rn2(7)]
  } else {
    do {
      kind = rng.rnd(TRAPNUM - 1) as TrapType
      switch (kind) {
        case TrapType.MAGIC_PORTAL:
        case TrapType.VIBRATING_SQUARE:
          kind = TrapType.NO_TRAP
          break
        case TrapType.ROLLING_BOULDER_TRAP:
        case TrapType.SLP_GAS_TRAP:
          if (lvl < 2) kind = TrapType.NO_TRAP
          break
        case TrapType.LEVEL_TELEP:
          if (lvl < 5 || level.flags.noteleport) kind = TrapType.NO_TRAP
          break
        case TrapType.SPIKED_PIT:
          if (lvl < 5) kind = TrapType.NO_TRAP
          break
        case TrapType.LANDMINE:
          if (lvl < 6) kind = TrapType.NO_TRAP
          break
        case TrapType.WEB:
          if (lvl < 7) kind = TrapType.NO_TRAP
          break
        case TrapType.STATUE_TRAP:
        case TrapType.POLY_TRAP:
          if (lvl < 8) kind = TrapType.NO_TRAP
          break
        case TrapType.FIRE_TRAP:
          if (!ctx.inHell) kind = TrapType.NO_TRAP // only generated in Gehennom
          break
        case TrapType.TELEP_TRAP:
          if (level.flags.noteleport) kind = TrapType.NO_TRAP
          break
        case TrapType.HOLE:
          if (rng.rn2(7)) kind = TrapType.NO_TRAP
          break
      }
    } while (kind === TrapType.NO_TRAP)
  }
  if (isHole(kind) && !ctx.canFallThru) kind = TrapType.ROCKTRAP

  let m: Point
  if (at) {
    if (IS_POOL(level.at(at.x, at.y).typ)) return null
    m = at
  } else {
    if (!room) return null
    const avoidBoulder = isPit(kind) || isHole(kind)
    let tryct = 0
    do {
      if (++tryct > 200) return null
      m = level.randomSpotInRoom(room, n => rng.rn2(n))
    } while (ctx.occupied(m.x, m.y) || (avoidBoulder && level.boulderAt(m.x, m.y)) ||
      level.at(m.x, m.y).typ !== Terrain.ROOM)
  }

  const t = maketrap(level, m.x, m.y, kind, rng)
  if (!t) return null
  ctx.onCreate?.(t)
  if (kind === TrapType.WEB) ctx.makeMonsterNamed('giant spider', m.x, m.y)
  if (kind === TrapType.STATUE_TRAP) ctx.placeStatue(m.x, m.y)

  // shallow levels: a previous adventurer died here
  if (lvl <= rng.rnd(4) && kind !== TrapType.SQKY_BOARD && kind !== TrapType.RUST_TRAP &&
    !isPit(kind) && kind < TrapType.HOLE) {
    ctx.placeRemains(kind, m.x, m.y)
  }
  return t
}

/** trap.c random_teleport_level(): destination depth for a level teleporter */
export function randomTeleportDepth(rng: RandomNumberGenerator, curDepth: number, minDepth: number, maxDepth: number, onBottom: boolean): number {
  if (!rng.rn2(5)) return curDepth
  let nlev = rng.rn2(curDepth + 3 - minDepth) + minDepth
  if (nlev >= curDepth) nlev++
  if (nlev > maxDepth) {
    nlev = maxDepth
    if (onBottom) nlev -= rng.rnd(3)
  }
  if (nlev < minDepth) {
    nlev = minDepth
    if (nlev === curDepth) {
      nlev += rng.rnd(3)
      if (nlev > maxDepth) nlev = maxDepth
    }
  }
  return nlev
}
