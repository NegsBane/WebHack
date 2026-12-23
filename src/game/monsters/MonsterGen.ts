// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Monster creation - ports of NetHack 3.6.7 makemon.c:
 *   rndmonst() / uncommon() / align_shift()   choosing a random species
 *   adj_lev() / newmonhp()                    level and hit points
 *   peace_minded()                            peaceful or hostile
 *   makemon() (the parts relevant to ordinary random monsters)
 */

import type { MonsterClassData } from '../../types/monsters'
import { MonsterSound } from '../../types/monsters'
import { GameMonster, MonsterAIState, MonsterDisposition, STRAT_WAITFORU, STRAT_CLOSE, STRAT_WAITMASK } from '../../types/gameMonster'
import { MONSTER_LIST } from '../../data/monsters'
import { GenerationFlags, MonsterFlags1, MonsterFlags2, MonsterFlags3 } from '../../data/generated/nethackConstants'
import type { Level } from '../world/Level'
import { TrapType } from '../world/Level'
import { ObjectType } from '../items/Items'
/** DungeonNum.QUEST (levelKey() = dnum * 64 + dlevel) */
const QUEST_DNUM = 6
import { monsterManager } from '../../systems/monsterManager'
import type { RandomNumberGenerator } from '../../utils/rng'

/** mondata: index of the special "long worm tail" pseudo-monster (end of normal monsters) */
const SPECIAL_PM = MONSTER_LIST.findIndex(m => m.name === 'long worm tail')

export interface HeroForMonsters {
  ulevel: number
  alignment: number      // A_LAWFUL 1, A_NEUTRAL 0, A_CHAOTIC -1
  alignRecord: number
  raceLovemask: number
  raceHatemask: number
  /** wielding Excalibur: demon princes won't be bribed */
  excalibur?: boolean
  /** urole.enemy1num/enemy2num/enemy1sym/enemy2sym, for qt_montype() */
  quest?: { enemy1: string | null; enemy2: string | null; enemy1sym: string | null; enemy2sym: string | null }
}

export { STRAT_WAITFORU, STRAT_CLOSE, STRAT_WAITMASK }

/** questpgr.c qt_montype(): the role's quest monsters */
function qtMontype(rng: RandomNumberGenerator, q: NonNullable<HeroForMonsters['quest']>, difficulty: number, ulevel: number): number | null {
  const [name, sym] = rng.rn2(5) ? [q.enemy1, q.enemy1sym] : [q.enemy2, q.enemy2sym]
  if (name && rng.rn2(5)) {
    const i = MONSTER_LIST.findIndex(m => m.name === name)
    if (i >= 0) return i
  }
  return sym ? mkclass(rng, sym, difficulty, ulevel) : null
}

const sgn = (n: number) => (n > 0 ? 1 : n < 0 ? -1 : 0)

/** uncommon(): never randomly generated here; in Gehennom, lawful monsters */
function uncommon(m: MonsterClassData, extinct: Set<number>, idx: number, inHell = false): boolean {
  if (m.generationFlags & (GenerationFlags.G_NOGEN | GenerationFlags.G_UNIQ)) return true
  if (extinct.has(idx)) return true
  if (inHell) return m.alignment > 0
  return (m.generationFlags & GenerationFlags.G_HELL) !== 0
}

/**
 * rndmonst(): pick a random monster appropriate for the level difficulty.
 * The Dungeons of Doom have no alignment bias (AM_NONE), so align_shift is 0.
 */
export function rndmonst(rng: RandomNumberGenerator, depth: number, ulevel: number, extinct = new Set<number>(), inHell = false, upper = false): number | null {
  const zlevel = depth
  const minmlev = Math.floor(zlevel / 6)
  const maxmlev = Math.floor((zlevel + ulevel) / 2)
  const choices: number[] = []
  let total = 0
  for (let i = 0; i < SPECIAL_PM; i++) {
    const m = MONSTER_LIST[i]
    choices[i] = 0
    if (m.difficulty < minmlev || m.difficulty > maxmlev) continue
    if (uncommon(m, extinct, i, inHell) || genocided.has(i)) continue
    // the Rogue level has only the uppercase monsters
    if (upper && !/[A-Z]/.test(m.symbol)) continue
    if (inHell && m.generationFlags & GenerationFlags.G_NOHELL) continue
    const ct = m.generationFlags & GenerationFlags.G_FREQ
    choices[i] = ct
    total += ct
  }
  if (total <= 0) return null
  let ct = rng.rnd(total)
  for (let i = 0; i < SPECIAL_PM; i++) {
    if ((ct -= choices[i]) <= 0) return i
  }
  return null
}

/** adj_lev(): monster level adjusted for level difficulty and hero level */
export function adjLev(m: MonsterClassData, depth: number, ulevel: number): number {
  let tmp = m.level
  if (tmp > 49) return 50
  let tmp2 = depth - tmp
  if (tmp2 < 0) tmp--
  else tmp += Math.floor(tmp2 / 5)
  tmp2 = ulevel - m.level
  if (tmp2 > 0) tmp += Math.floor(tmp2 / 4)
  tmp2 = Math.min(Math.floor((3 * m.level) / 2), 49)
  return tmp > tmp2 ? tmp2 : tmp > 0 ? tmp : 0
}

/** newmonhp(): returns [m_lev, hp] */
export function newmonhp(rng: RandomNumberGenerator, m: MonsterClassData, depth: number, ulevel: number): [number, number] {
  let mlev = adjLev(m, depth, ulevel)
  let hp: number
  if (m.symbol === "'") {
    // golemhp(): fixed hit points per golem type
    const golem: Record<string, number> = {
      'straw golem': 20, 'paper golem': 20, 'rope golem': 30, 'leather golem': 40, 'gold golem': 40,
      'wood golem': 50, 'flesh golem': 40, 'clay golem': 50, 'stone golem': 60, 'glass golem': 60, 'iron golem': 80
    }
    hp = golem[m.name] ?? 50
  } else if (m.level > 49) {
    hp = 2 * (m.level - 6)
    mlev = Math.floor(hp / 4)
  } else if (m.symbol === 'D' && m.name !== 'baby' && !m.name.startsWith('baby ')) {
    hp = 4 * mlev + rng.dice(mlev, 4)
  } else if (!mlev) {
    hp = rng.rnd(4)
  } else {
    hp = rng.dice(mlev, 8)
  }
  return [mlev, Math.max(1, hp)]
}

/** peace_minded() */
export function peaceMinded(rng: RandomNumberGenerator, m: MonsterClassData, hero: HeroForMonsters): boolean {
  const mal = m.alignment
  const ual = hero.alignment
  if (m.flags2 & MonsterFlags2.M2_PEACEFUL) return true
  if (m.flags2 & MonsterFlags2.M2_HOSTILE) return false
  if (m.sound === MonsterSound.MS_LEADER || m.sound === MonsterSound.MS_GUARDIAN) return true
  if (m.sound === MonsterSound.MS_NEMESIS) return false
  if (m.flags2 & hero.raceLovemask) return true
  if (m.flags2 & hero.raceHatemask) return false
  if (sgn(mal) !== sgn(ual)) return false
  if (m.flags2 & MonsterFlags2.M2_MINION) return hero.alignRecord >= 0
  const record = hero.alignRecord < -15 ? -15 : hero.alignRecord
  return !!rng.rn2(16 + record) && !!rng.rn2(2 + Math.abs(mal))
}

/** The level a monster is made on: its key (monster z) and its difficulty */
export interface LevelRef {
  key: number
  depth: number
  flags?: { hell?: boolean; rogue?: boolean }
}

/** makemon() flags (MM_*) */
export interface MakemonOptions {
  asleep?: boolean       // MM_ASLEEP
  peaceful?: boolean     // force peaceful
  hostile?: boolean      // force hostile
  noInventory?: boolean  // NO_MINVENT
  noGroup?: boolean      // MM_NOGRP
  noWait?: boolean       // MM_NOWAIT
}

/** Hooks the game installs so makemon() can give monsters possessions and companions */
export interface MakemonHooks {
  /** m_initweap() + m_initinv() */
  initInventory?(mon: GameMonster, lvl: LevelRef): void
  /** m_initgrp(): place a group of the same species around the new monster */
  initGroup?(mon: GameMonster, lvl: LevelRef, large: boolean): void
  /** mvitals[].born++ */
  onBorn?(idx: number): void
  /** worm.c initworm(): a long worm gets a tail of n segments */
  initWorm?(mon: GameMonster, lvl: LevelRef, n: number): void
}
let hooks: MakemonHooks = {}
export function setMakemonHooks(h: MakemonHooks): void {
  hooks = h
}

/** mondata.h toostrong() */
const toostrong = (idx: number, lev: number) => MONSTER_LIST[idx].difficulty > lev

/**
 * makemon.c mkclass(): a random monster of a class, biased to the level
 * difficulty.  Returns null if the class has nothing suitable.
 */
export function mkclass(rng: RandomNumberGenerator, cls: string, difficulty: number, ulevel: number, extinct = new Set<number>()): number | null {
  const maxmlev = difficulty >> 1
  let first = 0
  while (first < SPECIAL_PM && MONSTER_LIST[first].symbol !== cls) first++
  if (first === SPECIAL_PM) return null
  const nums: number[] = []
  let num = 0
  let last = first
  for (; last < SPECIAL_PM && MONSTER_LIST[last].symbol === cls; last++) {
    const m = MONSTER_LIST[last]
    nums[last] = 0
    if (m.generationFlags & (GenerationFlags.G_NOGEN | GenerationFlags.G_UNIQ) || extinct.has(last)) continue
    if (num && toostrong(last, maxmlev) && m.difficulty > MONSTER_LIST[last - 1].difficulty && rng.rn2(2)) break
    const k = m.generationFlags & GenerationFlags.G_FREQ
    if (k > 0) {
      nums[last] = k + 1 - (adjLev(m, difficulty, ulevel) > ulevel * 2 ? 1 : 0)
      num += nums[last]
    }
  }
  if (!num) return null
  num = rng.rnd(num)
  for (; first < last; first++) if ((num -= nums[first] ?? 0) <= 0) break
  return nums[first] ? first : null
}

/** mvitals[].mvflags & G_GENOD: species genocided in this game (never made again) */
let genocided = new Set<number>()
export function setGenocided(list: number[]): void {
  genocided = new Set(list)
}

/** mondata.h hides_under(): snakes and others conceal themselves under objects */
export const hidesUnder = (m: MonsterClassData) => (m.flags1 & MonsterFlags1.M1_CONCEAL) !== 0

/** mon.c hideunder(): a monster that can hide does, if there is something to hide under; true if hidden */
export function hideunder(L: Level, mon: GameMonster): boolean {
  const m = mon.monsterClass
  const { x, y } = mon.position
  let undetected = false
  const trap = L.trapAt(x, y)
  if (mon.mtrapped && trap && trap.ttyp !== TrapType.PIT && trap.ttyp !== TrapType.SPIKED_PIT) undetected = false
  else if (m.symbol === ';') undetected = L.isPoolAt(x, y) && L.special !== 'water'
  else if (hidesUnder(m)) {
    const pile = L.objectsAt(x, y)
    if (pile.length) {
      // most won't hide under a lone cockatrice corpse
      const top = pile[pile.length - 1]
      const petrifies = top.otyp === ObjectType.CORPSE && top.corpsenm !== undefined && ['cockatrice', 'chickatrice'].includes(MONSTER_LIST[top.corpsenm]?.name)
      undetected = pile.length > 1 || !petrifies || (m.resistances & 0x10 /* MR_STONE */) !== 0
    }
  }
  mon.mundetected = undetected
  return undetected
}

/**
 * makemon(): create a monster of type mndx (or random) at x,y on a level.
 * Returns null if no suitable monster could be made.
 */
export function makemon(
  rng: RandomNumberGenerator,
  mndx: number | null,
  x: number,
  y: number,
  lvl: LevelRef,
  hero: HeroForMonsters,
  turn: number,
  opts: MakemonOptions = {}
): GameMonster | null {
  if (mndx !== null && genocided.has(mndx)) return null
  const depth = lvl.depth
  // rndmonst(): in the Quest, mostly the role's quest monsters
  const quest = mndx === null && hero.quest && Math.floor(lvl.key / 64) === QUEST_DNUM && rng.rn2(7)
    ? qtMontype(rng, hero.quest, depth, hero.ulevel) : null
  const idx = mndx ?? quest ?? rndmonst(rng, depth, hero.ulevel, undefined, !!lvl.flags?.hell, !!lvl.flags?.rogue)
  if (idx === null || genocided.has(idx)) return null
  const m = MONSTER_LIST[idx]
  const [mlev, hp] = newmonhp(rng, m, depth, hero.ulevel)
  const peaceful = opts.hostile ? false : opts.peaceful ? true : peaceMinded(rng, m, hero)
  let asleep = !!opts.asleep
  // makemon.c: leprechauns sleep; nymphs and jabberwocks usually do
  if (m.symbol === 'l') asleep = true
  else if ((m.symbol === 'n' || m.name === 'jabberwock') && rng.rn2(5)) asleep = true
  const mon = monsterManager.createMonster(m.name, { x, y, z: lvl.key }, {
    maxHP: hp,
    currentHP: hp,
    level: mlev,
    aiState: asleep ? MonsterAIState.SLEEPING : MonsterAIState.WANDERING,
    disposition: peaceful ? MonsterDisposition.PEACEFUL : MonsterDisposition.HOSTILE,
    movePoints: 0
  })
  if (!mon) return null
  mon.mndx = idx
  mon.createdOn = turn
  hooks.onBorn?.(idx)
  // makemon(): long worms come with a tail
  if (m.name === 'long worm') hooks.initWorm?.(mon, lvl, rng.rn2(5))
  // m_initcham(): vampires are shapeshifters
  if (m.name === 'vampire' || m.name === 'vampire lord' || m.name === 'Vlad the Impaler') mon.cham = idx
  // demon princes who take bribes start out peaceful and invisible
  if (m.flags2 & MonsterFlags2.M2_DEMON && m.flags2 & MonsterFlags2.M2_PRINCE && m.sound === MonsterSound.MS_BRIBE && !opts.hostile) {
    mon.disposition = hero.excalibur ? MonsterDisposition.HOSTILE : MonsterDisposition.PEACEFUL
    mon.minvis = true
  }
  // monsters that wait for the hero to show up, or to come close
  if (!opts.noWait) {
    if (m.flags3 & MonsterFlags3.M3_WAITFORU) mon.mstrategy = (mon.mstrategy ?? 0) | STRAT_WAITFORU
    if (m.flags3 & MonsterFlags3.M3_CLOSE) mon.mstrategy = (mon.mstrategy ?? 0) | STRAT_CLOSE
  }
  mon.minvent = []
  // m_initweap()/m_initinv(): nothing on the Rogue level
  if (!opts.noInventory && !lvl.flags?.rogue) hooks.initInventory?.(mon, lvl)
  if (mndx === null && !opts.noGroup) {
    // m_initgrp() for species that come in groups
    if (m.generationFlags & GenerationFlags.G_SGROUP && rng.rn2(2)) hooks.initGroup?.(mon, lvl, false)
    else if (m.generationFlags & GenerationFlags.G_LGROUP) {
      if (rng.rn2(3)) hooks.initGroup?.(mon, lvl, true)
      else hooks.initGroup?.(mon, lvl, false)
    }
  }
  return mon
}
