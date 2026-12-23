// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Drawbridges: a port of NetHack 3.6.7 dbridge.c
 * (is_drawbridge_wall, is_db_wall, find_drawbridge, get_wall_for_db,
 * open_drawbridge, close_drawbridge, destroy_drawbridge and, in a
 * simplified form, do_entity()/e_missed() for whoever is caught).
 */

import type { GameEngine } from '../GameEngine'
import type { GameMonster } from '../../types/gameMonster'
import { MonsterFlags1 } from '../../data/generated/nethackConstants'
import { Terrain, DoorState, IS_DRAWBRIDGE, type Point } from './Level'
import { monsterManager } from '../../systems/monsterManager'
import { ObjectType } from '../items/Items'
import { wakeNearby } from '../actions/TrapActions'

const DIR_D: Array<[number, number]> = [[0, -1], [0, 1], [1, 0], [-1, 0]]

/** get_wall_for_db(): the portcullis of the span at x,y */
export function getWallForDb(g: GameEngine, x: number, y: number): Point {
  const d = g.level.at(x, y).dbDir ?? 3
  return { x: x + DIR_D[d][0], y: y + DIR_D[d][1] }
}

/** is_drawbridge_wall(): the span whose portcullis is at x,y, if any */
export function spanForWall(g: GameEngine, x: number, y: number): Point | null {
  const L = g.level
  const t = L.at(x, y).typ
  if (t !== Terrain.DOOR && t !== Terrain.DBWALL) return null
  for (let d = 0; d < 4; d++) {
    const sx = x - DIR_D[d][0], sy = y - DIR_D[d][1]
    if (!L.isOk(sx, sy)) continue
    const s = L.at(sx, sy)
    if (IS_DRAWBRIDGE(s.typ) && (s.dbDir ?? 3) === d) return { x: sx, y: sy }
  }
  return null
}

/** is_db_wall() */
export const isDbWall = (g: GameEngine, x: number, y: number) => g.level.at(x, y).typ === Terrain.DBWALL

/** find_drawbridge(): the span of a drawbridge at or next to x,y */
export function findDrawbridge(g: GameEngine, x: number, y: number): Point | null {
  if (IS_DRAWBRIDGE(g.level.at(x, y).typ)) return { x, y }
  return spanForWall(g, x, y)
}

interface Entity { hero: boolean; mon?: GameMonster; x: number; y: number }

function entityAt(g: GameEngine, x: number, y: number): Entity | null {
  if (g.heroPos.x === x && g.heroPos.y === y) return { hero: true, x, y }
  const mon = monsterManager.getMonsterAt(x, y, g.z)
  return mon ? { hero: false, mon, x, y } : null
}

const eName = (g: GameEngine, e: Entity) => (e.hero ? 'you' : g.monName(e.mon!))
const ePhrase = (g: GameEngine, e: Entity, verb: string) => {
  const n = eName(g, e)
  return `${n[0].toUpperCase()}${n.slice(1)} ${e.hero ? verb : verb === 'are' ? 'is' : `${verb}s`}`
}

/** e_missed(): does the falling bridge or portcullis miss? */
function eMissed(g: GameEngine, e: Entity, chunks: boolean): boolean {
  let misses = 0
  const flyer = e.hero ? g.hasIntrinsic('flying') : !!(e.mon!.monsterClass.flags1 & MonsterFlags1.M1_FLY)
  const floater = e.hero ? !!g.w.hero.timeouts.levitation || g.hasIntrinsic('levitation') : e.mon!.monsterClass.symbol === 'e'
  if (flyer) misses = 5
  else if (floater) misses = 3
  else if (chunks && g.level.isPoolAt(e.x, e.y)) misses = 2
  if (isDbWall(g, e.x, e.y)) misses -= 3
  return misses >= g.rng.rnd(8)
}

/** e_died(): the entity is crushed */
function eDied(g: GameEngine, e: Entity, how: string): void {
  if (e.hero) {
    g.done('died', how)
    return
  }
  g.killMonster(e.mon!, false, true)
}

/** do_entity(), simplified: crushed unless the bridge misses */
function doEntity(g: GameEngine, e: Entity | null, onSpan: boolean, closing: boolean): void {
  if (!e) return
  const seen = e.hero || g.canSeeMonster(e.mon!)
  if (eMissed(g, e, false)) {
    if (!onSpan && seen) g.pline(`The portcullis misses ${eName(g, e)}!`)
    if (onSpan && closing) {
      // the span rises: what was on it ends up in the moat
      if (e.hero) g.spoteffects()
    }
    return
  }
  if (onSpan && !closing) {
    if (seen) g.pline(`${ePhrase(g, e, 'are')} crushed underneath the drawbridge.`)
    eDied(g, e, 'crushed to death underneath a drawbridge')
    return
  }
  if (!onSpan) {
    if (seen) g.pline(`${ePhrase(g, e, 'are')} crushed by the falling portcullis!`)
    eDied(g, e, 'crushed to death by a falling portcullis')
    return
  }
  // on the rising span
  if (e.hero) g.spoteffects()
  else if (!g.level.isDryPassable(e.x, e.y) && !(e.mon!.monsterClass.flags1 & (MonsterFlags1.M1_SWIM | MonsterFlags1.M1_FLY | MonsterFlags1.M1_AMPHIBIOUS))) {
    if (seen) g.pline(`${ePhrase(g, e, 'fall')} from the bridge.`)
    eDied(g, e, 'drowned in a moat')
  }
}

/** open_drawbridge() */
export function openDrawbridge(g: GameEngine, x: number, y: number): void {
  const L = g.level
  const span = L.at(x, y)
  if (span.typ !== Terrain.DRAWBRIDGE_UP) return
  const w = getWallForDb(g, x, y)
  if (g.cansee(x, y) || g.cansee(w.x, w.y)) {
    const du = (p: Point) => (p.x - g.heroPos.x) ** 2 + (p.y - g.heroPos.y) ** 2
    g.pline(`You see a drawbridge ${du(w) < du({ x, y }) ? 'going' : 'coming'} down!`)
  } else g.pline('You hear chains rattling and gears turning.')
  span.typ = Terrain.DRAWBRIDGE_DOWN
  const wall = L.at(w.x, w.y)
  wall.typ = Terrain.DOOR
  wall.door = DoorState.NODOOR
  doEntity(g, entityAt(g, x, y), true, false)
  doEntity(g, entityAt(g, w.x, w.y), false, false)
  L.objects.delete(`${x},${y}`)
  L.removeTrap(x, y)
  L.removeTrap(w.x, w.y)
  L.engravings.delete(`${x},${y}`)
  L.engravings.delete(`${w.x},${w.y}`)
  span.memory = null
  wall.memory = null
  if (L.special === 'castle') g.w.hero.uopenedDbridge = true
  g.updateVision()
}

/** close_drawbridge() */
export function closeDrawbridge(g: GameEngine, x: number, y: number): void {
  const L = g.level
  const span = L.at(x, y)
  if (span.typ !== Terrain.DRAWBRIDGE_DOWN) return
  const w = getWallForDb(g, x, y)
  if (g.cansee(x, y) || g.cansee(w.x, w.y)) g.pline('You see a drawbridge going up!')
  else g.pline('You hear chains rattling and gears turning.')
  span.typ = Terrain.DRAWBRIDGE_UP
  const wall = L.at(w.x, w.y)
  wall.typ = Terrain.DBWALL
  doEntity(g, entityAt(g, x, y), true, true)
  doEntity(g, entityAt(g, w.x, w.y), false, true)
  // objects on the span fall into the moat
  for (const o of L.objectsAt(x, y)) if (o.otyp !== ObjectType.BOULDER) L.removeObject(o, x, y)
  L.removeTrap(x, y)
  L.removeTrap(w.x, w.y)
  L.engravings.delete(`${x},${y}`)
  L.engravings.delete(`${w.x},${w.y}`)
  span.memory = null
  wall.memory = null
  g.updateVision()
}

/** destroy_drawbridge() */
export function destroyDrawbridge(g: GameEngine, x: number, y: number): void {
  const L = g.level
  const span = L.at(x, y)
  if (!IS_DRAWBRIDGE(span.typ)) return
  const w = getWallForDb(g, x, y)
  const wall = L.at(w.x, w.y)
  const under = span.dbUnder ?? Terrain.MOAT
  if (under === Terrain.MOAT || under === Terrain.LAVAPOOL) {
    const lava = under === Terrain.LAVAPOOL
    if (span.typ === Terrain.DRAWBRIDGE_UP) {
      if (g.cansee(w.x, w.y)) g.pline(`The portcullis of the drawbridge falls into the ${lava ? 'lava' : 'moat'}!`)
      else g.pline('You hear a loud *SPLASH*!')
    } else if (g.cansee(x, y)) g.pline(`The drawbridge collapses into the ${lava ? 'lava' : 'moat'}!`)
    else g.pline('You hear a loud *SPLASH*!')
    span.typ = lava ? Terrain.LAVAPOOL : Terrain.MOAT
  } else {
    if (g.cansee(x, y)) g.pline('The drawbridge disintegrates!')
    else g.pline('You hear a loud *CRASH*!')
    span.typ = under === Terrain.ICE ? Terrain.ICE : Terrain.ROOM
  }
  span.dbUnder = undefined
  span.dbDir = undefined
  wakeNearby(g, x, y, 500)
  wall.typ = Terrain.DOOR
  wall.door = DoorState.NODOOR
  L.removeTrap(x, y)
  L.removeTrap(w.x, w.y)
  L.engravings.delete(`${x},${y}`)
  L.engravings.delete(`${w.x},${w.y}`)
  // scatter some debris
  for (let i = g.rng.rn2(6); i > 0; --i) {
    const chain = g.newObject(ObjectType.IRON_CHAIN, false)
    const p = g.nearbyFree({ x: w.x, y: w.y }) ?? w
    L.placeObject(chain, p.x, p.y)
  }
  for (const [ex, ey] of [[x, y], [w.x, w.y]]) {
    const e = entityAt(g, ex, ey)
    if (!e) continue
    if (eMissed(g, e, true)) continue
    const seen = e.hero || g.canSeeMonster(e.mon!)
    if (seen) g.pline(`${ePhrase(g, e, 'are')} hit by a huge chunk of metal!`)
    eDied(g, e, 'crushed to death by a collapsing drawbridge')
  }
  span.memory = null
  wall.memory = null
  if (L.special === 'castle') g.w.hero.uopenedDbridge = true
  g.updateVision()
}
