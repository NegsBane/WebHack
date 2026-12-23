// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Random mazes: a port of NetHack 3.6.7 mkmaze.c makemaz("") with
 * create_maze(), walkfrom(), maze_remove_deadends(), mazexy() and the
 * vibrating square of the invocation level.
 *
 * Used for the filler levels of Gehennom and for most levels between
 * Medusa and the Castle.
 */

import type { GameEngine } from '../GameEngine'
import { Level, Terrain, TrapType, COLNO, ROWNO, type LevelId, type Point } from './Level'
import { wallification } from './LevelGenerator'
import { mktrap, maketrap } from './Traps'
import { levelFillCallbacks, trapContext } from './MakeLevel'
import { makemon } from '../monsters/MonsterGen'
import { monsterManager } from '../../systems/monsterManager'
import { MONSTER_LIST } from '../../data/monsters'
import { ObjectType } from '../items/Items'
import { ObjectClass } from '../../types/objects'

const X_MAZE_MAX = (COLNO - 1) & ~1
const Y_MAZE_MAX = (ROWNO - 1) & ~1
const DIRS: Array<[number, number]> = [[0, -1], [1, 0], [0, 1], [-1, 0]]
const accessible = (t: Terrain) => t >= Terrain.DOOR

export interface MazeOptions {
  id: LevelId
  depth: number
  upStairs: boolean
  downStairs: boolean
  /** Invocation_lev(): no down stairs, a vibrating square instead */
  invocation: boolean
  branch: { up: boolean; to: LevelId | null; kind?: string } | null
}

/** mkmaze.c makemaz("") */
export function makemaz(g: GameEngine, opts: MazeOptions): Level {
  const rng = g.rng
  const L = new Level(opts.id, opts.depth)
  L.flags.mazelike = true
  L.flags.hell = !!g.w.dungeon.dungeons[opts.id.dnum]?.hellish
  L.flags.corrmaze = !rng.rn2(3)
  const floor = L.flags.corrmaze ? Terrain.CORR : Terrain.ROOM
  let xMax = X_MAZE_MAX
  let yMax = Y_MAZE_MAX

  const okay = (x: number, y: number, dir: number) => {
    const nx = x + 2 * DIRS[dir][0]
    const ny = y + 2 * DIRS[dir][1]
    return !(nx < 3 || ny < 3 || nx > xMax || ny > yMax || L.at(nx, ny).typ !== Terrain.STONE)
  }

  /** walkfrom(), iterative */
  const walkfrom = (sx: number, sy: number) => {
    const stack: Point[] = [{ x: sx, y: sy }]
    if (L.at(sx, sy).typ !== Terrain.DOOR) L.at(sx, sy).typ = floor
    while (stack.length) {
      const cur = stack[stack.length - 1]
      const dirs = [0, 1, 2, 3].filter(d => okay(cur.x, cur.y, d))
      if (!dirs.length) {
        stack.pop()
        continue
      }
      const d = dirs[rng.rn2(dirs.length)]
      L.at(cur.x + DIRS[d][0], cur.y + DIRS[d][1]).typ = floor
      const nx = cur.x + 2 * DIRS[d][0]
      const ny = cur.y + 2 * DIRS[d][1]
      L.at(nx, ny).typ = floor
      stack.push({ x: nx, y: ny })
    }
  }

  /** create_maze() */
  const createMaze = (corrwidIn: number, wallthickIn: number) => {
    const wallthick = Math.max(1, Math.min(5, wallthickIn))
    const corrwid = Math.max(1, Math.min(5, corrwidIn))
    const scale = corrwid + wallthick
    const rdx = Math.floor(X_MAZE_MAX / scale)
    const rdy = Math.floor(Y_MAZE_MAX / scale)
    if (L.flags.corrmaze) {
      for (let x = 2; x < rdx * 2; x++) for (let y = 2; y < rdy * 2; y++) L.at(x, y).typ = Terrain.STONE
    } else {
      for (let x = 2; x <= rdx * 2; x++) for (let y = 2; y <= rdy * 2; y++) L.at(x, y).typ = x % 2 && y % 2 ? Terrain.STONE : Terrain.HWALL
    }
    xMax = rdx * 2
    yMax = rdy * 2
    // maze0xy()
    walkfrom(3 + 2 * rng.rn2((xMax >> 1) - 1), 3 + 2 * rng.rn2((yMax >> 1) - 1))
    if (!rng.rn2(5)) removeDeadends(floor)
    xMax = X_MAZE_MAX
    yMax = Y_MAZE_MAX
    if (scale > 2) {
      const tmp: Terrain[][] = []
      for (let x = 1; x < xMax; x++) {
        tmp[x] = []
        for (let y = 1; y < yMax; y++) tmp[x][y] = L.at(x, y).typ
      }
      let rx = 2
      let x = 2
      while (rx < xMax) {
        const mx = x % 2 ? corrwid : x === 2 || x === rdx * 2 ? 1 : wallthick
        let ry = 2
        let y = 2
        while (ry < yMax) {
          const my = y % 2 ? corrwid : y === 2 || y === rdy * 2 ? 1 : wallthick
          for (let dx = 0; dx < mx; dx++)
            for (let dy = 0; dy < my; dy++) {
              if (rx + dx >= xMax || ry + dy >= yMax) break
              L.at(rx + dx, ry + dy).typ = tmp[x]?.[y] ?? Terrain.STONE
            }
          ry += my
          y++
        }
        rx += mx
        x++
      }
    }
  }

  /** maze_remove_deadends() */
  const removeDeadends = (typ: Terrain) => {
    const inb = (x: number, y: number) => x >= 2 && y >= 2 && x < xMax && y < yMax && L.isOk(x, y)
    for (let x = 2; x < xMax; x++)
      for (let y = 2; y < yMax; y++) {
        if (!(accessible(L.at(x, y).typ) && x % 2 && y % 2)) continue
        const dirok: number[] = []
        let idx2 = 0
        for (let dir = 0; dir < 4; dir++) {
          const dx = x + DIRS[dir][0], dy = y + DIRS[dir][1]
          if (!inb(dx, dy)) { idx2++; continue }
          const dx2 = x + 2 * DIRS[dir][0], dy2 = y + 2 * DIRS[dir][1]
          if (!inb(dx2, dy2)) { idx2++; continue }
          if (!accessible(L.at(dx, dy).typ) && accessible(L.at(dx2, dy2).typ)) {
            dirok.push(dir)
            idx2++
          }
        }
        if (idx2 >= 3 && dirok.length) {
          const dir = dirok[rng.rn2(dirok.length)]
          L.at(x + DIRS[dir][0], y + DIRS[dir][1]).typ = typ
        }
      }
  }

  if (!opts.invocation && rng.rn2(2)) {
    const corrscale = rng.rnd(4)
    createMaze(corrscale, rng.rnd(4) - corrscale)
  } else createMaze(1, 1)
  if (!L.flags.corrmaze) wallification(L, 2, 2, X_MAZE_MAX, Y_MAZE_MAX)

  /** mazexy() */
  const mazexy = (): Point => {
    for (let cpt = 0; cpt < 100; cpt++) {
      const x = 1 + rng.rn2(X_MAZE_MAX)
      const y = 1 + rng.rn2(Y_MAZE_MAX)
      if (L.isOk(x, y) && L.at(x, y).typ === floor) return { x, y }
    }
    for (let x = 1; x < X_MAZE_MAX; x++) for (let y = 1; y < Y_MAZE_MAX; y++) if (L.at(x, y).typ === floor) return { x, y }
    return { x: 3, y: 3 }
  }
  const free = (): Point => {
    for (let i = 0; i < 50; i++) {
      const p = mazexy()
      const t = L.at(p.x, p.y).typ
      if (t === floor && !L.trapAt(p.x, p.y)) return p
    }
    return mazexy()
  }

  // stairs
  let up: Point | null = null
  if (opts.upStairs) {
    up = mazexy()
    L.at(up.x, up.y).typ = Terrain.UPSTAIR
    L.upstair = up
  }
  if (!opts.invocation) {
    if (opts.downStairs) {
      const p = free()
      L.at(p.x, p.y).typ = Terrain.DNSTAIR
      L.dnstair = p
    }
  } else {
    // choose the "vibrating square" location
    const xRange = X_MAZE_MAX - 2 - 2 * 4 - 1
    const yRange = Y_MAZE_MAX - 2 - 2 * 3 - 1
    let x = 0, y = 0
    for (let tries = 0; tries < 1000; tries++) {
      x = rng.rn1(xRange, 2 + 4 + 1)
      y = rng.rn1(yRange, 2 + 3 + 1)
      const ux = up?.x ?? -99, uy = up?.y ?? -99
      if (x === ux || y === uy || Math.abs(x - ux) === Math.abs(y - uy) || Math.max(Math.abs(x - ux), Math.abs(y - uy)) <= 11) continue
      if (!(L.at(x, y).typ >= Terrain.DOOR) || L.trapAt(x, y)) continue
      break
    }
    maketrap(L, x, y, TrapType.VIBRATING_SQUARE, rng)
    L.flags.invocationPos = { x, y }
  }

  // place branch stair or portal
  if (opts.branch) {
    const p = free()
    if (opts.branch.kind === 'portal' && opts.branch.to) L.addTrap({ ttyp: TrapType.MAGIC_PORTAL, x: p.x, y: p.y, tseen: false, dst: opts.branch.to })
    else {
      L.at(p.x, p.y).typ = opts.branch.up ? Terrain.UPSTAIR : Terrain.DNSTAIR
      L.sstairs = { x: p.x, y: p.y, up: opts.branch.up, to: opts.branch.to }
    }
  }

  // stock the maze
  const cb = levelFillCallbacks(g)
  for (let x = rng.rn1(8, 11); x; x--) {
    const p = mazexy()
    L.placeObject(g.randomObject(rng.rn2(2) ? ObjectClass.GEM_CLASS : undefined), p.x, p.y)
  }
  for (let x = rng.rn1(10, 2); x; x--) {
    const p = mazexy()
    L.placeObject(g.newObject(ObjectType.BOULDER, false), p.x, p.y)
  }
  const minotaur = MONSTER_LIST.findIndex(m => m.name === 'minotaur')
  for (let x = rng.rn2(3); x; x--) {
    const p = mazexy()
    if (!monsterManager.getMonsterAt(p.x, p.y, L.key)) makemon(rng, minotaur, p.x, p.y, L, g.heroForMonsters(), g.w.turn)
  }
  for (let x = rng.rn1(5, 7); x; x--) {
    const p = mazexy()
    cb.makeMonster(L, p.x, p.y)
  }
  for (let x = rng.rn1(6, 7); x; x--) {
    const p = mazexy()
    cb.makeGold(L, p.x, p.y)
  }
  const tctx = trapContext(g, L)
  for (let x = rng.rn1(6, 7); x; x--) {
    let p = mazexy()
    for (let i = 0; i < 20 && (L.trapAt(p.x, p.y) || L.at(p.x, p.y).typ !== floor); i++) p = mazexy()
    mktrap(L, tctx, TrapType.NO_TRAP, null, p)
  }
  return L
}
