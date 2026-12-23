// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * The Planes of Water and Air - a port of NetHack 3.6.7 mkmaze.c
 * setup_waterlevel(), mk_bubble(), movebubbles(), mv_bubble() and
 * water_friction().  On the Plane of Water the air bubbles drift through
 * the water, carrying the hero, monsters, objects and the magic portal
 * along; on the Plane of Air the clouds drift slowly.
 */

import type { GameEngine } from '../GameEngine'
import type { Level, Trap } from './Level'
import type { ItemInstance } from '../items/Items'
import type { GameMonster } from '../../types/gameMonster'
import { Terrain, COLNO, ROWNO } from './Level'
import { monsterManager } from '../../systems/monsterManager'
import { buzz } from '../monsters/MonsterRanged'

export interface Bubble {
  x: number
  y: number
  dx: number
  dy: number
  /** width, height, then one bit row per line (mk_bubble bmask) */
  bm: number[]
}

const BMASK = [
  [2, 1, 0x3], [3, 2, 0x7, 0x7], [4, 3, 0x6, 0xf, 0x6], [5, 3, 0xe, 0x1f, 0xe],
  [6, 4, 0x1e, 0x3f, 0x3f, 0x1e], [7, 4, 0x3e, 0x7f, 0x7f, 0x3e], [8, 4, 0x7e, 0xff, 0xff, 0x7e]
]
// xmin 3, ymin 1, xmax 78, ymax 20; the bubbles stay one square inside
const BXMIN = 4, BYMIN = 2, BXMAX = Math.min(78, COLNO - 2) - 1, BYMAX = Math.min(20, ROWNO - 1) - 1

const isWater = (L: Level) => L.special === 'water'
const isAir = (L: Level) => L.special === 'air'

function cells(b: Bubble): Array<[number, number]> {
  const out: Array<[number, number]> = []
  for (let i = 0; i < b.bm[0]; i++)
    for (let j = 0; j < b.bm[1]; j++)
      if (b.bm[j + 2] & (1 << i)) out.push([b.x + i, b.y + j])
  return out
}

/** draw a bubble: air in the water, cloud in the air */
function drawBubble(L: Level, b: Bubble): void {
  for (const [x, y] of cells(b)) {
    const loc = L.at(x, y)
    loc.typ = isWater(L) ? Terrain.AIR : Terrain.CLOUD
    loc.lit = true
  }
}

/** mv_bubble(): move one bubble, bouncing off the edges */
function mvBubble(g: GameEngine, L: Level, b: Bubble, dxIn: number, dyIn: number, ini: boolean): void {
  let dx = dxIn, dy = dyIn
  let colli = 0
  // clouds move slowly
  if (!isAir(L) || !g.rng.rn2(6)) {
    dx = Math.sign(dx)
    dy = Math.sign(dy)
    if (b.x <= BXMIN) colli |= 2
    if (b.y <= BYMIN) colli |= 1
    if (b.x + b.bm[0] - 1 >= BXMAX) colli |= 2
    if (b.y + b.bm[1] - 1 >= BYMAX) colli |= 1
    b.x = Math.max(BXMIN, Math.min(b.x, BXMAX - b.bm[0] + 1))
    b.y = Math.max(BYMIN, Math.min(b.y, BYMAX - b.bm[1] + 1))
    if (b.x === BXMIN && dx < 0) dx = -dx
    if (b.x + b.bm[0] - 1 === BXMAX && dx > 0) dx = -dx
    if (b.y === BYMIN && dy < 0) dy = -dy
    if (b.y + b.bm[1] - 1 === BYMAX && dy > 0) dy = -dy
    b.x += dx
    b.y += dy
  }
  drawBubble(L, b)
  if (colli === 1) b.dy = -b.dy
  else if (colli === 3) {
    b.dy = -b.dy
    b.dx = -b.dx
  } else if (colli === 2) b.dx = -b.dx
  else if (!ini && ((b.dx || b.dy) ? !g.rng.rn2(20) : !g.rng.rn2(5))) {
    b.dx = 1 - g.rng.rn2(3)
    b.dy = 1 - g.rng.rn2(3)
  }
}

/** mk_bubble() */
function mkBubble(g: GameEngine, L: Level, xIn: number, yIn: number, n: number): void {
  let x = xIn, y = yIn
  if (x >= BXMAX || y >= BYMAX) return
  const bm = BMASK[Math.min(n, BMASK.length - 1)]
  if (x + bm[0] - 1 > BXMAX) x = BXMAX - bm[0] + 1
  if (y + bm[1] - 1 > BYMAX) y = BYMAX - bm[1] + 1
  const b: Bubble = { x, y, dx: 1 - g.rng.rn2(3), dy: 1 - g.rng.rn2(3), bm: [...bm] }
  L.flags.bubbles ??= []
  L.flags.bubbles.push(b)
  mvBubble(g, L, b, 0, 0, true)
}

/** setup_waterlevel(): fill the plane with water or air and make the bubbles */
export function setupWaterlevel(g: GameEngine, L: Level): void {
  if (!isWater(L) && !isAir(L)) return
  const typ = isWater(L) ? Terrain.WATER : Terrain.AIR
  for (let x = 1; x <= COLNO - 1; x++)
    for (let y = 0; y <= ROWNO - 1; y++)
      if (L.at(x, y).typ === Terrain.STONE) L.at(x, y).typ = typ
  L.flags.bubbles = []
  const xskip = isWater(L) ? 10 + g.rng.rn2(10) : 6 + g.rng.rn2(4)
  const yskip = isWater(L) ? 4 + g.rng.rn2(4) : 3 + g.rng.rn2(3)
  for (let x = BXMIN; x <= BXMAX; x += xskip)
    for (let y = BYMIN; y <= BYMAX; y += yskip) mkBubble(g, L, x, y, g.rng.rn2(7))
}

let up = false

/** movebubbles(): once a turn on the Planes of Water and Air */
export function movebubbles(g: GameEngine): void {
  const L = g.level
  const bubbles = L.flags.bubbles
  if (!bubbles?.length || (!isWater(L) && !isAir(L))) return
  type Cons = { b: Bubble; x: number; y: number; objs?: ItemInstance[]; mon?: GameMonster; hero?: boolean; trap?: Trap }
  const cons: Cons[] = []
  const order = up ? bubbles : [...bubbles].reverse()
  if (isWater(L)) {
    // pick up everything inside the bubbles, then fill them with water
    for (const b of order) {
      for (const [x, y] of cells(b)) {
        if (!L.isOk(x, y)) continue
        const objs = L.objectsAt(x, y)
        if (objs.length) {
          cons.push({ b, x, y, objs: [...objs] })
          for (const o of [...objs]) L.removeObject(o, x, y)
        }
        const mon = monsterManager.getMonsterAt(x, y, L.key)
        if (mon) cons.push({ b, x, y, mon })
        if (!g.w.hero.uswallow && g.heroPos.x === x && g.heroPos.y === y) cons.push({ b, x, y, hero: true })
        const t = L.trapAt(x, y)
        if (t) {
          cons.push({ b, x, y, trap: t })
          L.removeTrap(x, y)
        }
        L.at(x, y).typ = Terrain.WATER
      }
    }
  } else {
    // the air plane: all air again, with clouds breaking up the edges
    for (let x = 1; x <= COLNO - 1; x++)
      for (let y = 0; y <= ROWNO - 1; y++) {
        const loc = L.at(x, y)
        loc.typ = Terrain.AIR
        loc.lit = true
        const xedge = x < BXMIN || x > BXMAX
        const yedge = y < BYMIN || y > BYMAX
        if ((xedge || yedge) && !g.rng.rn2(xedge ? 3 : 5)) loc.typ = Terrain.CLOUD
      }
  }
  // every second time traverse the other way, so contents don't pile up in the last bubble
  up = !up
  const moved = new Map<Bubble, [number, number]>()
  for (const b of up ? bubbles : [...bubbles].reverse()) {
    const ox = b.x, oy = b.y
    const rx = g.rng.rn2(3), ry = g.rng.rn2(3)
    mvBubble(g, L, b, b.dx + 1 - (!b.dx ? rx : rx ? 1 : 0), b.dy + 1 - (!b.dy ? ry : ry ? 1 : 0), false)
    moved.set(b, [b.x - ox, b.y - oy])
  }
  // put the contents back, moved along with their bubbles
  for (const c of cons) {
    const [dx, dy] = moved.get(c.b) ?? [0, 0]
    const x = c.x + dx, y = c.y + dy
    if (c.objs) for (const o of c.objs) L.placeObject(o, x, y)
    if (c.trap) L.addTrap({ ...c.trap, x, y })
    if (c.mon) {
      const spot = monsterManager.getMonsterAt(x, y, L.key) || (g.heroPos.x === x && g.heroPos.y === y) ? g.nearbyFree({ x, y }) : { x, y }
      if (spot) monsterManager.moveMonster(c.mon.id, { x: spot.x, y: spot.y, z: L.key })
    }
    if (c.hero) {
      const blocker = monsterManager.getMonsterAt(x, y, L.key)
      if (blocker) g.rlocMonster(blocker)
      g.w.hero.player.position = { x, y }
    }
  }
  g.updateVision()
}

/** water_friction(): moving through water, the current may turn the hero aside */
export function waterFriction(g: GameEngine, dx: number, dy: number): [number, number] {
  const L = g.level
  if (g.hasIntrinsic('swimming') && g.rng.rn2(4)) return [dx, dy]
  const { x, y } = g.heroPos
  const pool = (px: number, py: number) => L.isOk(px, py) && L.isPoolAt(px, py)
  if (dx && !g.rng.rn2(!dy ? 3 : 6)) {
    let ndy: number
    do ndy = g.rng.rn2(3) - 1
    while (ndy && !pool(x, y + ndy))
    g.pline('Water turbulence affects your movements.')
    return [0, ndy]
  }
  if (dy && !g.rng.rn2(!dx ? 3 : 5)) {
    let ndx: number
    do ndx = g.rng.rn2(3) - 1
    while (ndx && !pool(x + ndx, y))
    g.pline('Water turbulence affects your movements.')
    return [ndx, 0]
  }
  return [dx, dy]
}

/** timeout.c do_storms(): lightning on the Plane of Air */
export function doStorms(g: GameEngine): void {
  const L = g.level
  if (L.special !== 'air' || g.rng.rn2(8)) return
  // the number of strikes is 8 - log2(nstrike)
  for (let nstrike = g.rng.rnd(64); nstrike <= 64; nstrike *= 2) {
    let x = 0
    let y = 0
    let count = 0
    do {
      x = g.rng.rnd(COLNO - 1)
      y = g.rng.rn2(ROWNO)
    } while (++count < 100 && L.at(x, y).typ !== Terrain.CLOUD)
    if (count < 100) {
      const dx = g.rng.rn2(3) - 1
      const dy = g.rng.rn2(3) - 1
      // a "monster" lightning spell
      if (dx || dy) buzz(g, 5, 8, x, y, dx, dy, false, null, true)
      if (g.isGameOver()) return
    }
  }
  const h = g.w.hero
  if (L.at(g.heroPos.x, g.heroPos.y).typ === Terrain.CLOUD) {
    // inside a cloud during a thunderstorm is deafening
    g.pline('Kaboom!!!  Boom!!  Boom!!')
    h.timeouts.deaf += g.rng.rn1(20, 30)
    if (!h.uinvulnerable) {
      g.stopOccupation()
      g.makeHelpless(3, 'hiding from thunderstorm', '')
    }
  } else g.pline('You hear a rumbling noise.')
}
