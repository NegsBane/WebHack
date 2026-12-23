// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * The town watch.
 *
 *   mon.c      angry_guards(), pacify_guards()
 *   monmove.c  watch_on_duty() (picking locks, fountains)
 *   hack.c     in_town()
 *   fountain.c dryup() warnings
 *   dig.c      watch_dig() (warnings about digging town walls)
 */

import type { GameEngine } from '../GameEngine'
import type { GameMonster } from '../../types/gameMonster'
import { MonsterAIState, MonsterDisposition } from '../../types/gameMonster'
import { monsterManager } from '../../systems/monsterManager'
import { Terrain, DoorState, isWall } from '../world/Level'

export const isWatch = (mon: GameMonster) => mon.monsterClass.name === 'watchman' || mon.monsterClass.name === 'watch captain'

/** hack.c in_town(): the town is the rooms of a town level (or all of it without subrooms) */
export function inTown(g: GameEngine, x: number, y: number): boolean {
  const L = g.level
  if (!L.flags.town) return false
  const r = L.at(x, y).roomNo
  return r >= 0 || !L.rooms.length
}

const peacefulWatch = (g: GameEngine) =>
  monsterManager.getMonstersOnLevel(g.z).filter(m => isWatch(m) && m.currentHP > 0 && m.disposition === MonsterDisposition.PEACEFUL)

/** mon.c angry_guards() */
export function angryGuards(g: GameEngine, silent: boolean): boolean {
  let ct = 0, nct = 0, sct = 0, slct = 0
  for (const mon of peacefulWatch(g)) {
    ct++
    if (g.canSeeMonster(mon) && !mon.frozenTimer) {
      const dx = mon.position.x - g.heroPos.x, dy = mon.position.y - g.heroPos.y
      if (dx * dx + dy * dy === 2) nct++
      else sct++
    }
    if (mon.aiState === MonsterAIState.SLEEPING || mon.frozenTimer) {
      slct++
      mon.aiState = MonsterAIState.HUNTING
      mon.frozenTimer = 0
    }
    mon.disposition = MonsterDisposition.HOSTILE
  }
  if (!ct) return false
  if (!silent) {
    if (slct) g.pline(`The guard${slct > 1 ? 's' : ''} wake${slct === 1 ? 's' : ''} up!`)
    if (nct || sct) {
      if (nct) g.pline(`The guard${nct === 1 ? '' : 's'} get${nct === 1 ? 's' : ''} angry!`)
      else if (!g.heroBlind()) g.pline(`You see ${sct === 1 ? 'an ' : ''}angry guard${sct > 1 ? 's' : ''} approaching!`)
    } else g.pline("You hear the shrill sound of a guard's whistle.")
  }
  return true
}

/** mon.c pacify_guards() */
export function pacifyGuards(g: GameEngine): void {
  for (const mon of monsterManager.getMonstersOnLevel(g.z)) if (isWatch(mon)) mon.disposition = MonsterDisposition.PEACEFUL
}

/** monmove.c mon_yells() */
export function monYells(g: GameEngine, mon: GameMonster, shout: string): void {
  if (g.w.hero.timeouts.deaf) {
    if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true).replace(/^The /, 'A ')} angrily waves its arms!`)
    return
  }
  if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true).replace(/^The /, 'A ')} yells:`)
  else g.pline('You hear someone yell:')
  g.pline(`"${shout}"`)
}

/** a peaceful watchman who can see the hero, if any */
export function watchmanWatching(g: GameEngine): GameMonster | undefined {
  return peacefulWatch(g).find(m => !m.frozenTimer && m.aiState !== MonsterAIState.SLEEPING && g.cansee(m.position.x, m.position.y))
}

/**
 * fountain.c dryup() for the hero in town: the first time, a watchman
 * warns; returns true if the fountain survives because of the warning.
 */
export function warnFountain(g: GameEngine, x: number, y: number): boolean {
  const loc = g.level.at(x, y)
  if (!inTown(g, x, y) || loc.fountainWarned) return false
  loc.fountainWarned = true
  const mon = watchmanWatching(g)
  if (mon) monYells(g, mon, 'Hey, stop using that fountain!')
  else g.pline('The flow reduces to a trickle.')
  return true
}

/**
 * monmove.c watch_on_duty(): a watchman who sees the hero picking a lock
 * on a town door, or digging in town.
 */
export function watchOnDuty(g: GameEngine, mon: GameMonster): void {
  if (!isWatch(mon) || mon.disposition !== MonsterDisposition.PEACEFUL || !inTown(g, g.heroPos.x, g.heroPos.y)) return
  if (mon.aiState === MonsterAIState.SLEEPING || mon.mcansee === false || g.hasIntrinsic('invisible') || g.rng.rn2(3)) return
  const occ = g.currentOccupation()
  if (!occ?.pos) return
  const { x, y } = occ.pos
  const loc = g.level.at(x, y)
  if (/lock/.test(occ.name) && loc.typ === Terrain.DOOR && loc.door === DoorState.LOCKED) {
    if (g.cansee(mon.position.x, mon.position.y)) {
      if (loc.watchWarned) {
        monYells(g, mon, "Halt, thief!  You're under arrest!")
        angryGuards(g, !!g.w.hero.timeouts.deaf)
      } else {
        monYells(g, mon, 'Hey, stop picking that lock!')
        loc.watchWarned = true
      }
      g.stopOccupation()
    }
  } else if (occ.name === 'digging') watchDig(g, mon, x, y, false)
}

/** dig.c watch_dig(): digging through town walls, doors, fountains or trees */
export function watchDig(g: GameEngine, monIn: GameMonster | null, x: number, y: number, zap: boolean): void {
  const loc = g.level.at(x, y)
  const closedDoor = loc.typ === Terrain.DOOR && (loc.door === DoorState.CLOSED || loc.door === DoorState.LOCKED)
  if (!inTown(g, x, y) || !(closedDoor || loc.typ === Terrain.SDOOR || isWall(loc.typ) || loc.typ === Terrain.FOUNTAIN || loc.typ === Terrain.TREE)) return
  const mon = monIn ?? peacefulWatch(g).find(m => g.cansee(m.position.x, m.position.y))
  if (!mon) return
  const occ = g.currentOccupation()
  if (zap || occ?.warned) {
    g.pline('"Halt, vandal!  You\'re under arrest!"')
    angryGuards(g, !!g.w.hero.timeouts.deaf)
  } else {
    const str = loc.typ === Terrain.DOOR || loc.typ === Terrain.SDOOR ? 'door' : loc.typ === Terrain.TREE ? 'tree' : loc.typ === Terrain.FOUNTAIN ? 'fountain' : 'wall'
    g.pline(`"Hey, stop damaging that ${str}!"`)
    if (occ) occ.warned = true
  }
  if (occ?.name === 'digging') g.stopOccupation()
}

/** dokick.c: kicking a town door, as a watchman sees it */
export function watchKickDoor(g: GameEngine, x: number, y: number, broke: boolean): void {
  if (!inTown(g, x, y)) return
  const mon = peacefulWatch(g).find(m => g.cansee(m.position.x, m.position.y))
  if (!mon) return
  const loc = g.level.at(x, y)
  if (broke) {
    monYells(g, mon, "Halt, thief!  You're under arrest!")
    angryGuards(g, false)
  } else if (loc.watchWarned) {
    monYells(g, mon, "Halt, vandal!  You're under arrest!")
    angryGuards(g, false)
  } else {
    monYells(g, mon, 'Hey, stop damaging that door!')
    loc.watchWarned = true
  }
}
