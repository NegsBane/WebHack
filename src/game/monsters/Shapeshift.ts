// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Vampire shapeshifting and the Riders - a port of NetHack 3.6.7:
 *   mon.c   newcham() (the form change itself), decide_to_shapeshift(),
 *           pickvampshape(), the vampire that "rises" when its shifted
 *           form is killed (mondead), vamp_shift() into a fog cloud to
 *           flow under a door
 *   mkobj.c start_corpse_timeout(): the Riders' corpses revive
 */

import type { GameEngine } from '../GameEngine'
import type { GameMonster } from '../../types/gameMonster'
import { MonsterAIState } from '../../types/gameMonster'
import { MONSTER_LIST } from '../../data/monsters'
import { monsterManager } from '../../systems/monsterManager'
import { ObjectType } from '../items/Items'
import { makemon, newmonhp } from './MonsterGen'

const pm = (name: string) => MONSTER_LIST.findIndex(m => m.name === name)
const VAMPIRES = ['vampire', 'vampire lord', 'Vlad the Impaler']
const RIDERS = ['Death', 'Famine', 'Pestilence']

export const isVampshifter = (mon: GameMonster) => mon.cham !== undefined && VAMPIRES.includes(MONSTER_LIST[mon.cham]?.name ?? '')
export const isRider = (name: string) => RIDERS.includes(name)

/** makemon(): vampires are shapeshifters (m_initcham) */
export function initCham(mon: GameMonster): void {
  if (VAMPIRES.includes(mon.monsterClass.name) && mon.mndx !== undefined) mon.cham = mon.mndx
}

/** newcham(): the monster takes another form, keeping its proportion of hit points */
export function newcham(g: GameEngine, mon: GameMonster, idx: number, msg: boolean): boolean {
  const m = MONSTER_LIST[idx]
  if (!m || idx === mon.mndx) return false
  const seen = g.canSeeMonster(mon)
  const before = g.monName(mon, true)
  const ratio = mon.maxHP > 0 ? mon.currentHP / mon.maxHP : 1
  const [mlev, hp] = newmonhp(g.rng, m, g.level.depth, g.w.hero.player.level)
  mon.monsterClass = m
  mon.mndx = idx
  mon.level = mlev
  mon.maxHP = Math.max(1, hp)
  mon.currentHP = Math.max(1, Math.round(mon.maxHP * ratio))
  if (msg && seen) g.pline(`${before} turns into ${/^[aeiou]/i.test(m.name) ? 'an' : 'a'} ${m.name}!`)
  g.updateVision()
  return true
}

/** pickvampshape() */
function pickVampShape(g: GameEngine, mon: GameMonster): number {
  const base = MONSTER_LIST[mon.cham!].name
  let wolfchance = 10
  if (base === 'Vlad the Impaler') {
    // Vlad must be able to keep carrying the Candelabrum
    if ((mon.minvent ?? []).some(o => o.otyp === ObjectType.CANDELABRUM_OF_INVOCATION)) return mon.mndx!
    wolfchance = 3
  }
  if (base !== 'vampire' && !g.rng.rn2(wolfchance)) return pm('wolf')
  return !g.rng.rn2(4) ? pm('fog cloud') : pm('vampire bat')
}

/** decide_to_shapeshift() for vampires, once a turn */
export function decideToShapeshift(g: GameEngine, mon: GameMonster): void {
  if (!isVampshifter(mon)) return
  const far = !g.canSeeMonster(mon) || (mon.position.x - g.heroPos.x) ** 2 + (mon.position.y - g.heroPos.y) ** 2 > 64
  if (mon.monsterClass.symbol !== 'V') {
    if (mon.currentHP <= Math.floor((mon.maxHP + 5) / 6) && g.rng.rn2(4)) newcham(g, mon, mon.cham!, true)
    else if (mon.monsterClass.name === 'fog cloud' && mon.currentHP === mon.maxHP && !g.rng.rn2(4) && far) {
      const idx = pickVampShape(g, mon)
      if (idx !== mon.mndx) newcham(g, mon, idx, true)
    }
  } else if (mon.currentHP >= Math.floor((9 * mon.maxHP) / 10) && !g.rng.rn2(6) && far) {
    const idx = pickVampShape(g, mon)
    if (idx !== mon.mndx) newcham(g, mon, idx, true)
  }
}

/**
 * mondead(): a vampire killed in another form rises as a vampire again.
 * Returns true if it did (the monster lives on).
 */
export function vampRises(g: GameEngine, mon: GameMonster): boolean {
  if (!isVampshifter(mon) || mon.mndx === mon.cham) return false
  const form = mon.monsterClass
  const special = form.name === 'fog cloud'
  const seen = g.canSeeMonster(mon)
  const was = form.name
  newcham(g, mon, mon.cham!, false)
  mon.currentHP = mon.maxHP
  mon.frozenTimer = 0
  if (seen) g.pline(`The ${special ? '' : 'seemingly dead '}${was} suddenly ${special ? 'reconstitutes' : 'transforms'} and rises as ${/^[aeiou]/i.test(mon.monsterClass.name) ? 'an' : 'a'} ${mon.monsterClass.name}!`)
  return true
}

/** vamp_shift() at a closed door: a vampire becomes a fog cloud and flows under it */
export function fogUnderDoor(g: GameEngine, mon: GameMonster): void {
  if (!isVampshifter(mon) || mon.monsterClass.name === 'fog cloud') return
  const seen = g.canSeeMonster(mon)
  const before = g.monName(mon, true)
  newcham(g, mon, pm('fog cloud'), false)
  if (seen) g.pline(`You see ${before.replace(/^The /, 'a ')} turn into a fog cloud.`)
}

/** start_corpse_timeout(): a Rider's corpse revives after 12 turns or more (by 500) */
export function riderReviveTime(g: GameEngine): number {
  let when = 12
  for (; when < 500; when++) if (!g.rng.rn2(3)) break
  return g.w.turn + when
}

/** revive(): Riders rise from their corpses on the current level */
export function reviveRiders(g: GameEngine): void {
  const L = g.level
  for (const [k, list] of [...L.objects]) {
    for (const o of [...list]) {
      if (o.otyp !== ObjectType.CORPSE || o.reviveAt === undefined || o.reviveAt > g.w.turn) continue
      const [x, y] = k.split(',').map(Number)
      const spot = monsterManager.getMonsterAt(x, y, L.key) || (x === g.heroPos.x && y === g.heroPos.y) ? g.nearbyFree({ x, y }) : { x, y }
      if (!spot) continue
      const mon = makemon(g.rng, o.corpsenm!, spot.x, spot.y, L, g.heroForMonsters(), g.w.turn, { hostile: true, noInventory: true })
      if (!mon) continue
      L.removeObject(o, x, y)
      mon.aiState = MonsterAIState.HUNTING
      if (g.cansee(spot.x, spot.y)) g.pline(`${g.monName(mon, true)} rises from the dead!`)
    }
  }
  // zap.c revive_corpse(): one the hero carries squirms free
  const inv = g.w.hero.inv
  for (const o of [...inv.getItems()]) {
    if (o.otyp !== ObjectType.CORPSE || o.reviveAt === undefined || o.reviveAt > g.w.turn || o.corpsenm === undefined) continue
    const spot = g.nearbyFree(g.heroPos)
    if (!spot) continue
    const wielded = inv.weapon === o
    const mon = makemon(g.rng, o.corpsenm, spot.x, spot.y, L, g.heroForMonsters(), g.w.turn, { hostile: true, noInventory: true })
    if (!mon) continue
    if (wielded) inv.wield(null)
    if (o.quan > 1) {
      o.quan--
      o.reviveAt = undefined
    } else inv.removeItem(o)
    mon.aiState = MonsterAIState.HUNTING
    if (wielded) g.pline(`The ${MONSTER_LIST[o.corpsenm].name} corpse writhes out of your grasp!`)
    else g.pline('You feel squirming in your backpack!')
  }
  // and one a monster carries
  for (const carrier of monsterManager.getMonstersOnLevel(L.key)) {
    for (const o of [...(carrier.minvent ?? [])]) {
      if (o.otyp !== ObjectType.CORPSE || o.reviveAt === undefined || o.reviveAt > g.w.turn || o.corpsenm === undefined) continue
      const spot = g.nearbyFree(carrier.position)
      if (!spot) continue
      const mon = makemon(g.rng, o.corpsenm, spot.x, spot.y, L, g.heroForMonsters(), g.w.turn, { hostile: true, noInventory: true })
      if (!mon) continue
      carrier.minvent = (carrier.minvent ?? []).filter(i => i !== o)
      mon.aiState = MonsterAIState.HUNTING
      if (g.cansee(spot.x, spot.y)) {
        if (g.canSeeMonster(carrier)) g.pline(`Startled, ${g.monName(carrier)} drops ${/^[aeiou]/i.test(MONSTER_LIST[o.corpsenm].name) ? 'an' : 'a'} ${MONSTER_LIST[o.corpsenm].name} corpse as it revives!`)
        else g.pline(`${g.monName(mon, true)} suddenly appears!`)
      }
    }
  }
}
