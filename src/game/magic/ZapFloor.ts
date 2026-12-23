// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * What rays do to the squares they cross - a port of NetHack 3.6.7 zap.c:
 *   zap_over_floor()      fire burns webs, boils pools, steams fountains and
 *                         burns doors and floor items; cold freezes water and
 *                         lava; poison gas leaves a cloud; acid melts bars;
 *                         any ray reveals secret doors; closed doors absorb it
 *   burn_floor_objects()  scrolls, spellbooks and slime globs burn
 *   melt_ice(), start_melt_ice_timeout(), melt_ice_away()
 */

import type { GameEngine } from '../GameEngine'
import type { GameMonster } from '../../types/gameMonster'
import { Terrain, DoorState, TrapType } from '../world/Level'
import { ObjectClass } from '../../types/objects'
import { ObjectType as O, objDef, xname, makeplural } from '../items/Items'
import { MonsterAIState } from '../../types/gameMonster'
import { boulderHitsPool } from '../actions/TrapActions'
import { MonsterFlags1 } from '../../data/generated/nethackConstants'
import { monsterManager } from '../../systems/monsterManager'
import { maketrap } from '../world/Traps'
import { dryup } from '../actions/Fountains'
import { createGasCloud } from './Regions'
import { addDamage, costlySpot, getCost } from '../shops/Shops'

const MIN_ICE_TIME = 50
const MAX_ICE_TIME = 2000

/** ray kinds (abstype): magic missile, fire, cold, sleep, death, lightning, poison gas, acid */
export const ZT = { MAGIC_MISSILE: 0, FIRE: 1, COLD: 2, SLEEP: 3, DEATH: 4, LIGHTNING: 5, POISON_GAS: 6, ACID: 7 } as const

/** pline.c Norep(): don't repeat the same message in a row */
function norep(g: GameEngine, msg: string): void {
  if (g.w.messageHistory[g.w.messageHistory.length - 1] === msg) return
  g.pline(msg)
}

/** zap.c burn_floor_objects(): fire burns scrolls, spellbooks and green slime on the floor; the number burnt */
export function burnFloorObjects(g: GameEngine, x: number, y: number, feedback: boolean, uCaused: boolean): number {
  const L = g.level
  let cnt = 0
  for (const obj of [...L.objectsAt(x, y)]) {
    const c = objDef(obj.otyp).objectClass
    if (c !== ObjectClass.SCROLL_CLASS && c !== ObjectClass.SPBOOK_CLASS && obj.otyp !== O.GLOB_OF_GREEN_SLIME) continue
    if (obj.otyp === O.SCR_FIRE || obj.otyp === O.SPE_FIREBALL || (obj.oartifact ? true : g.rng.rn2(100) < 2)) continue
    let del = 0
    for (let i = obj.quan; i > 0; i--) if (!g.rng.rn2(3)) del++
    if (!del) continue
    const one = xname({ ...obj, quan: 1 }, g.w.knowledge)
    // useupf(): the hero pays for shop goods burnt
    const shk = uCaused && !obj.noCharge ? costlySpot(g, L, x, y) : undefined
    if (shk?.isshk) shk.isshk.debit += getCost(g, obj, shk) * del
    // the shopkeeper charges for what the hero burns
    if (del < obj.quan) obj.quan -= del
    else L.removeObject(obj, x, y)
    cnt += del
    if (feedback) g.pline(del > 1 ? `${del} ${makeplural(one)} burn.` : `${/^[aeiou]/i.test(one) ? 'An' : 'A'} ${one} burns.`)
  }
  return cnt
}

/** zap.c melt_ice(): ice turns back into water */
export function meltIce(g: GameEngine, x: number, y: number, msg = 'The ice crackles and melts.'): void {
  const L = g.level
  const loc = L.at(x, y)
  if (loc.typ === Terrain.DRAWBRIDGE_UP || loc.typ === Terrain.DRAWBRIDGE_DOWN) {
    if (loc.dbUnder === Terrain.ICE) loc.dbUnder = Terrain.MOAT
  } else {
    loc.typ = loc.icedpool === 'pool' ? Terrain.POOL : Terrain.MOAT
    loc.icedpool = undefined
  }
  if (L.flags.iceMelts) L.flags.iceMelts = L.flags.iceMelts.filter(m => m.x !== x || m.y !== y)
  g.updateVision()
  if (g.cansee(x, y)) norep(g, msg)
  // a boulder on the ice sinks into the water
  let boulder = L.boulderAt(x, y)
  if (boulder && g.cansee(x, y)) g.pline('A boulder settles...')
  while (boulder && L.isPoolAt(x, y)) {
    L.removeObject(boulder, x, y)
    boulderHitsPool(g, boulder, x, y, false)
    boulder = L.boulderAt(x, y)
  }
  if (x === g.heroPos.x && y === g.heroPos.y) g.spoteffects()
  else {
    const mon = monsterManager.getMonsterAt(x, y, L.key)
    if (mon && L.isPoolAt(x, y)) minliquid(g, mon)
  }
}

/** mon.c minliquid() for water: what can't swim, fly or breathe water drowns */
function minliquid(g: GameEngine, mon: GameMonster): void {
  const f1 = mon.monsterClass.flags1
  if (f1 & (MonsterFlags1.M1_SWIM | MonsterFlags1.M1_FLY | MonsterFlags1.M1_AMPHIBIOUS)) return
  if (g.cansee(mon.position.x, mon.position.y)) g.pline(`${g.monName(mon, true)} drowns.`)
  g.killMonster(mon, false, true)
}

/** zap.c start_melt_ice_timeout(): freshly frozen ice melts away after a while (or never) */
export function startMeltIceTimeout(g: GameEngine, x: number, y: number, minTime: number): void {
  let when = Math.max(minTime, MIN_ICE_TIME - 1)
  while (++when <= MAX_ICE_TIME) if (!g.rng.rn2(MAX_ICE_TIME - when + MIN_ICE_TIME)) break
  if (when <= MAX_ICE_TIME) {
    const L = g.level
    L.flags.iceMelts = [...(L.flags.iceMelts ?? []).filter(m => m.x !== x || m.y !== y), { x, y, at: g.w.turn + when }]
  }
}

/** timeout.c run_timers() for MELT_ICE_AWAY on the hero's level */
export function runIceTimers(g: GameEngine): void {
  const L = g.level
  const due = (L.flags.iceMelts ?? []).filter(m => m.at <= g.w.turn)
  for (const m of due) {
    if (L.at(m.x, m.y).typ === Terrain.ICE || L.at(m.x, m.y).dbUnder === Terrain.ICE) meltIce(g, m.x, m.y, 'Some ice melts away.')
    else L.flags.iceMelts = (L.flags.iceMelts ?? []).filter(e => e !== m)
  }
}

/**
 * zap.c zap_over_floor(): the ray's effect on the square it reaches; returns
 * the change to its remaining range (-1000 stops it)
 */
export function zapOverFloor(g: GameEngine, x: number, y: number, kind: number, how: 'wand' | 'spell' | 'breath', byHero: boolean, exploding = false): number {
  const L = g.level
  const loc = L.at(x, y)
  const seeIt = g.cansee(x, y)
  let rangemod = 0
  switch (kind) {
    case ZT.FIRE: {
      const t = L.trapAt(x, y)
      if (t && t.ttyp === TrapType.WEB) {
        if (seeIt) norep(g, 'A web bursts into flames!')
        L.removeTrap(x, y)
      }
      if (loc.typ === Terrain.ICE || loc.dbUnder === Terrain.ICE) meltIce(g, x, y)
      else if (L.isPoolAt(x, y)) {
        let msg: string | null = !g.w.hero.timeouts.deaf ? 'You hear hissing gas.' : byHero ? 'That seemed remarkably uneventful.' : null
        if (loc.typ !== Terrain.POOL) {
          if (seeIt) msg = 'Some water evaporates.'
        } else {
          rangemod -= 3
          loc.typ = Terrain.ROOM
          const pit = maketrap(L, x, y, TrapType.PIT)
          if (pit) pit.tseen = true
          if (seeIt) msg = 'The water evaporates.'
          g.updateVision()
        }
        if (msg) norep(g, msg)
      } else if (loc.typ === Terrain.FOUNTAIN) {
        if (seeIt) g.pline('Steam billows from the fountain.')
        rangemod -= 1
        dryup(g, x, y, byHero)
      }
      break
    }
    case ZT.COLD: {
      const lava = L.isLavaAt(x, y)
      if (L.isPoolAt(x, y) || lava) {
        if (loc.typ === Terrain.WATER) {
          if (seeIt) g.pline('The water freezes for a moment.')
          else g.pline('You hear a soft crackling.')
          rangemod -= 1000
        } else {
          const moat = loc.typ === Terrain.MOAT || (loc.typ === Terrain.DRAWBRIDGE_UP && loc.dbUnder === Terrain.MOAT)
          const body = L.special === 'medusa' ? 'water' : moat ? (L.special?.startsWith('castle') ? 'moat' : 'water') : 'water'
          rangemod -= 3
          if (loc.typ === Terrain.DRAWBRIDGE_UP) loc.dbUnder = lava ? Terrain.ROOM : Terrain.ICE
          else {
            loc.icedpool = lava ? undefined : loc.typ === Terrain.POOL ? 'pool' : 'moat'
            loc.typ = lava ? Terrain.ROOM : Terrain.ICE
          }
          // objects in the water are frozen in (bury_objs)
          const frozen = L.objectsAt(x, y)
          if (frozen.length) {
            for (const o of [...frozen]) L.removeObject(o, x, y)
            L.buried.set(`${x},${y}`, [...(L.buried.get(`${x},${y}`) ?? []), ...frozen])
          }
          if (seeIt) {
            if (lava) norep(g, 'The lava cools and solidifies.')
            else if (moat) norep(g, `The ${body} is bridged with ice!`)
            else norep(g, 'The water freezes.')
          } else if (!lava) g.pline('You hear a crackling sound.')
          g.updateVision()
          const h = g.w.hero
          if (x === g.heroPos.x && y === g.heroPos.y) {
            if (h.uinwater) {
              h.uinwater = false
              g.updateVision()
            } else if (h.utrap && h.utraptype === 'lava') {
              if (g.hasIntrinsic('passes_walls')) {
                g.pline('You pass through the now-solid rock.')
                h.utrap = 0
                h.utraptype = ''
              } else {
                h.utrap = g.rng.rn1(50, 20)
                h.utraptype = 'infloor'
                g.pline('You are firmly stuck in the cooling rock.')
              }
            }
          } else {
            const mon = monsterManager.getMonsterAt(x, y, L.key)
            if (mon && (mon.monsterClass.flags1 & MonsterFlags1.M1_SWIM) && mon.mundetected) mon.mundetected = false
          }
          if (!lava) startMeltIceTimeout(g, x, y, 0)
        }
      } else if (loc.typ === Terrain.ICE) {
        // already ice: a timed melt is put off
        const m = (L.flags.iceMelts ?? []).find(e => e.x === x && e.y === y)
        if (m) startMeltIceTimeout(g, x, y, m.at - g.w.turn)
      }
      break
    }
    case ZT.POISON_GAS:
      createGasCloud(g, x, y, 1, 8, byHero)
      break
    case ZT.ACID:
      if (loc.typ === Terrain.IRONBARS) {
        if (loc.nondiggable) {
          if (seeIt) norep(g, 'The iron bars corrode somewhat but remain intact.')
        } else {
          rangemod -= 3
          if (seeIt) norep(g, 'The iron bars melt.')
          if (L.shopAt(x, y)) {
            loc.typ = Terrain.ROOM
            addDamage(g, x, y, byHero ? 20 : 0)
          } else {
            loc.typ = Terrain.DOOR
            loc.door = DoorState.NODOOR
          }
          g.updateVision()
        }
      }
      break
  }
  const zapverb = exploding ? 'blast' : how === 'wand' ? 'bolt' : how === 'spell' ? 'spell' : 'blast'
  // a secret door is revealed
  if (loc.typ === Terrain.SDOOR) {
    loc.typ = Terrain.DOOR
    if (L.flags.rogue) loc.door = DoorState.NODOOR
    else if (loc.door !== DoorState.LOCKED) loc.door = DoorState.CLOSED
    g.updateVision()
    if (seeIt) g.pline(`${byHero ? 'Your' : 'The'} ${zapverb} reveals a secret door.`)
  }
  // a closed door absorbs what's left of the ray, and may be destroyed
  if (loc.typ === Terrain.DOOR && (loc.door === DoorState.CLOSED || loc.door === DoorState.LOCKED)) {
    let newDoor: DoorState | null = null
    let seeTxt = ''
    let senseTxt = ''
    let hearTxt = ''
    rangemod = -1000
    switch (kind) {
      case ZT.FIRE: newDoor = DoorState.NODOOR; seeTxt = 'The door is consumed in flames!'; senseTxt = 'You smell smoke.'; break
      case ZT.COLD: newDoor = DoorState.NODOOR; seeTxt = 'The door freezes and shatters!'; senseTxt = 'You feel cold.'; break
      case ZT.LIGHTNING: newDoor = DoorState.BROKEN; seeTxt = 'The door splinters!'; hearTxt = 'You hear crackling.'; break
      default:
        // death breath disintegrates the door; death rays and spells don't
        if (kind === ZT.DEATH && how === 'breath') { newDoor = DoorState.NODOOR; seeTxt = 'The door disintegrates!'; hearTxt = 'You hear crashing wood.'; break }
        if (seeIt) g.pline(exploding ? 'The door remains intact.' : `The door absorbs ${byHero ? 'your' : 'the'} ${zapverb}!`)
        else g.pline('You feel vibrations.')
    }
    if (newDoor !== null) {
      if (L.shopAt(x, y)) addDamage(g, x, y, byHero ? 400 : 0)
      loc.door = newDoor
      g.updateVision()
      if (seeIt) g.pline(seeTxt)
      else if (senseTxt) g.pline(senseTxt)
      else if (hearTxt) g.pline(hearTxt)
    }
  }
  if (kind === ZT.FIRE && L.objectsAt(x, y).length && burnFloorObjects(g, x, y, false, byHero) && g.clearPath(g.heroPos.x, g.heroPos.y, x, y)) {
    g.pline(`You ${!g.heroBlind() ? 'see a puff' : 'smell a whiff'} of smoke.`)
  }
  // the monster there wakes up
  const mon = monsterManager.getMonsterAt(x, y, L.key)
  if (mon && mon.aiState === MonsterAIState.SLEEPING) mon.aiState = MonsterAIState.WANDERING
  return rangemod
}
