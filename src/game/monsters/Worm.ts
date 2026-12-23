// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Long worms - a port of NetHack 3.6.7 worm.c: tail segments that follow the
 * head, attack with it (wormhitu), can be cut off or cut in half (cutworm),
 * and block the way, including diagonally between two segments (worm_cross).
 *
 * A worm's segments are mon.wsegs, tail end first; each one occupies its
 * square in the monster position map.
 */

import type { GameEngine } from '../GameEngine'
import type { GameMonster } from '../../types/gameMonster'
import type { Level } from '../world/Level'
import { COLNO, ROWNO } from '../world/Level'
import { monsterManager } from '../../systems/monsterManager'
import { makemon } from './MonsterGen'
import { MONSTER_LIST } from '../../data/monsters'

const MHPMAX = 500

/** worm.c place_worm_seg() */
const placeSeg = (mon: GameMonster, x: number, y: number) => monsterManager.placeSegment(mon.id, x, y, mon.position.z)
const removeSeg = (mon: GameMonster, x: number, y: number) => monsterManager.removeSegment(mon.id, x, y, mon.position.z)

/** worm.c count_wsegs() */
export const countWsegs = (mon: GameMonster) => mon.wsegs?.length ?? 0

/** worm.c random_dir() */
function randomDir(g: GameEngine, x: number, y: number): [number, number] {
  const nx = x + (x > 1 ? (x < COLNO - 1 ? g.rng.rn2(3) - 1 : -g.rng.rn2(2)) : g.rng.rn2(2))
  let ny: number
  if (nx !== x) ny = y + (y > 0 ? (y < ROWNO - 1 ? g.rng.rn2(3) - 1 : -g.rng.rn2(2)) : g.rng.rn2(2))
  else ny = y + (y > 0 ? (y < ROWNO - 1 ? (g.rng.rn2(2) ? 1 : -1) : -1) : 1)
  return [nx, ny]
}

/** goodpos() for a segment */
function goodSegPos(g: GameEngine, L: Level, x: number, y: number): boolean {
  if (!L.isOk(x, y) || !L.isPassable(x, y) || L.isPoolAt(x, y) || L.isLavaAt(x, y)) return false
  if (monsterManager.getMonsterAt(x, y, L.key)) return false
  if (L === g.level && x === g.heroPos.x && y === g.heroPos.y) return false
  return true
}

/** worm.c place_worm_tail_randomly(): lay n segments out behind the head at (x,y) */
export function placeTailRandomly(g: GameEngine, mon: GameMonster, L: Level, n: number): void {
  const segs: Array<{ x: number; y: number }> = []
  let ox = mon.position.x
  let oy = mon.position.y
  for (let i = 0; i < n; i++) {
    let nx = 0
    let ny = 0
    let tryct = 0
    do [nx, ny] = randomDir(g, ox, oy)
    while (!goodSegPos(g, L, nx, ny) && tryct++ < 50)
    if (tryct >= 50) break // no room for the rest of it
    segs.push({ x: nx, y: ny })
    placeSeg(mon, nx, ny)
    ox = nx
    oy = ny
  }
  // the last one placed is the tail end
  mon.wsegs = segs.reverse()
}

/** worm.c initworm() + place_worm_tail_randomly() from makemon() */
export function initworm(g: GameEngine, mon: GameMonster, L: Level, n: number): void {
  mon.wsegs = []
  mon.wgrowtime = 0
  if (n) placeTailRandomly(g, mon, L, n)
}

/** worm.c shrink_worm(): the last segment goes away */
function shrinkWorm(mon: GameMonster): void {
  const seg = mon.wsegs?.shift()
  if (seg) removeSeg(mon, seg.x, seg.y)
}

/** worm.c worm_move(): the head moved away from (ox,oy); a segment fills it */
export function wormMove(g: GameEngine, mon: GameMonster, ox: number, oy: number): void {
  if (!mon.wsegs) return
  mon.wsegs.push({ x: ox, y: oy })
  placeSeg(mon, ox, oy)
  const grow = mon.wgrowtime ?? 0
  if (grow <= g.w.turn) {
    mon.wgrowtime = !grow ? g.w.turn + g.rng.rnd(5) : grow + g.rng.rn1(15, 3)
    mon.currentHP = Math.min(MHPMAX, mon.currentHP + 3)
    if (mon.currentHP > mon.maxHP) mon.maxHP = mon.currentHP
  } else shrinkWorm(mon)
}

/** worm.c wormgone(): the worm is gone; so is its tail */
export function wormgone(mon: GameMonster): void {
  for (const seg of mon.wsegs ?? []) removeSeg(mon, seg.x, seg.y)
  mon.wsegs = undefined
}

/** worm.c remove_worm() + place_worm_tail_randomly(): the worm was moved somewhere else */
export function relocateWorm(g: GameEngine, mon: GameMonster, L: Level): void {
  if (!mon.wsegs) return
  const n = mon.wsegs.length
  for (const seg of mon.wsegs) removeSeg(mon, seg.x, seg.y)
  mon.wsegs = []
  placeTailRandomly(g, mon, L, n)
}

/** worm.c wormhitu(): every segment next to the hero gets to attack */
export function wormhitu(g: GameEngine, mon: GameMonster, mattacku: (mon: GameMonster) => boolean): void {
  const segs = [...(mon.wsegs ?? []), { ...mon.position }]
  for (const seg of segs) {
    if (mon.currentHP <= 0 || g.isGameOver()) return
    if ((seg.x - g.heroPos.x) ** 2 + (seg.y - g.heroPos.y) ** 2 < 3 && mattacku(mon)) return
  }
}

/** worm.c worm_known(): can the hero see any part of it? */
export function wormKnown(g: GameEngine, mon: GameMonster): boolean {
  return g.cansee(mon.position.x, mon.position.y) || (mon.wsegs ?? []).some(s => g.cansee(s.x, s.y))
}

/** the segment index at (x,y), or -1 */
const segAt = (mon: GameMonster, x: number, y: number) => (mon.wsegs ?? []).findIndex(s => s.x === x && s.y === y)

/**
 * worm.c cutworm(): a hit on a segment may cut the tail off, or (for a
 * worm of level 3 or more) cut the worm in two
 */
export function cutworm(g: GameEngine, mon: GameMonster, x: number, y: number, cuttier: boolean, monMoving = false): void {
  if (!mon.wsegs || mon.currentHP <= 0) return
  if (x === mon.position.x && y === mon.position.y) return // hit on the head
  let cutChance = g.rng.rnd(20)
  if (cuttier) cutChance += 10
  if (cutChance < 17) return
  const k = segAt(mon, x, y)
  if (k < 0) return
  // the tail end just comes off
  if (k === 0) {
    shrinkWorm(mon)
    return
  }
  const newTail = mon.wsegs.slice(0, k)
  const cut = mon.wsegs[k]
  mon.wsegs = mon.wsegs.slice(k + 1)
  for (const s of [...newTail, cut]) removeSeg(mon, s.x, s.y)
  let newWorm: GameMonster | null = null
  if (mon.level >= 3 && !g.rng.rn2(3) && mon.mndx !== undefined && mon.currentHP > 1) {
    newWorm = makemon(g.rng, mon.mndx, cut.x, cut.y, g.level, g.heroForMonsters(), g.w.turn, { noInventory: true, noGroup: true })
    if (newWorm) {
      // makemon() gave it a tail of its own; it gets the old one instead
      wormgone(newWorm)
      newWorm.disposition = mon.disposition
    }
  }
  if (!newWorm) {
    if (monMoving) {
      if (g.canSpotMonster(mon)) g.pline(`Part of ${g.monName(mon)}'s tail has been cut off.`)
    } else g.pline(`You cut part of the tail off of ${g.monName(mon)}.`)
    if (mon.currentHP > 1) mon.currentHP = Math.floor(mon.currentHP / 2)
    g.updateVision()
    return
  }
  // both halves are weaker
  mon.level = Math.max(mon.level - 2, 3)
  newWorm.level = mon.level
  newWorm.maxHP = newWorm.currentHP = g.rng.dice(newWorm.level, 8)
  mon.maxHP = g.rng.dice(mon.level, 8)
  if (mon.maxHP < mon.currentHP) mon.currentHP = mon.maxHP
  newWorm.wsegs = newTail
  newWorm.wgrowtime = 0
  for (const s of newTail) placeSeg(newWorm, s.x, s.y)
  if (monMoving) g.pline(`${g.monName(mon, true)} is cut in half.`)
  else g.pline(`You cut ${g.monName(mon)} in half.`)
  g.updateVision()
}

/** worm.c worm_cross(): would moving between these two squares pass through a worm's body? */
export function wormCross(g: GameEngine, x1: number, y1: number, x2: number, y2: number): GameMonster | null {
  if (x1 === x2 || y1 === y2) return null
  const z = g.level.key
  const worm = monsterManager.getMonsterAt(x1, y2, z)
  if (!worm || monsterManager.getMonsterAt(x2, y1, z) !== worm || !worm.wsegs) return null
  const segs = [...worm.wsegs, { ...worm.position }]
  for (let i = 0; i + 1 < segs.length; i++) {
    const a = segs[i]
    const b = segs[i + 1]
    if (a.x === x1 && a.y === y2) return b.x === x2 && b.y === y1 ? worm : null
    if (a.x === x2 && a.y === y1) return b.x === x1 && b.y === y2 ? worm : null
  }
  return null
}

/** the tail-segment glyph (S_worm_tail: '~' in the worm's color) */
export const WORM_TAIL = MONSTER_LIST.find(m => m.name === 'long worm tail')
