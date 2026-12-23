// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Tins and eggs as objects - mkobj.c mksobj() for tins (contents, spinach)
 * and eggs (typed eggs and their hatch timers), eat.c set_tin_variety() and
 * tin_variety(), and objnam.c xname() for them.  Kept free of game-engine
 * imports so that Items.ts can use it.
 */

import type { ItemInstance } from './Items'
import type { RandomNumberGenerator } from '../../utils/rng'
import { ObjectType } from '../../data/generated/objectData'
import { MONSTER_LIST } from '../../data/generated/monsterData'
import { MonsterFlags1, GenerationFlags } from '../../data/generated/nethackConstants'

const O = ObjectType

/** eat.c tintxts[]: description, nutrition, fodder (health food shops), greasy */
export const TINTXTS: Array<[string, number, boolean, boolean]> = [
  ['rotten', -50, false, false], ['homemade', 50, true, false], ['soup made from', 20, true, false],
  ['french fried', 40, false, true], ['pickled', 40, true, false], ['boiled', 50, true, false],
  ['smoked', 50, true, false], ['dried', 55, true, false], ['deep fried', 60, false, true],
  ['szechuan', 70, true, false], ['broiled', 80, false, false], ['stir fried', 80, false, true],
  ['sauteed', 95, false, false], ['candied', 100, true, false], ['pureed', 500, true, false]
]
export const ROTTEN_TIN = 0
export const HOMEMADE_TIN = 1
export const SPINACH_TIN = -1
export const MAX_EGG_HATCH_TIME = 200

const nonrotting = (mndx: number | undefined) => mndx !== undefined && ['lizard', 'lichen'].includes(MONSTER_LIST[mndx]?.name)
export const vegetarian = (mndx: number) => {
  const m = MONSTER_LIST[mndx]
  return m.symbol === 'F' || m.symbol === 'j' || m.symbol === 'b' || m.symbol === 'P' || m.name === 'acid blob'
}
export const fleshPetrifies = (mndx: number | undefined) => mndx !== undefined && ['cockatrice', 'chickatrice', 'Medusa'].includes(MONSTER_LIST[mndx]?.name)

/** set_tin_variety() */
export function setTinVariety(rng: RandomNumberGenerator, obj: ItemInstance, forcetype: number | 'random' | 'spinach'): void {
  if (forcetype === 'spinach') {
    obj.corpsenm = undefined
    obj.spe = 1
    return
  }
  let r: number
  if (forcetype === 'random') {
    r = rng.rn2(TINTXTS.length)
    if (r === ROTTEN_TIN && nonrotting(obj.corpsenm)) r = HOMEMADE_TIN
  } else r = forcetype
  obj.spe = -(r + 1)
}

/** tin_variety() */
export function tinVariety(rng: RandomNumberGenerator, obj: ItemInstance): number {
  let r: number
  if (obj.spe === 1) return SPINACH_TIN
  if (obj.cursed) r = ROTTEN_TIN
  else if (obj.spe < 0) r = -obj.spe - 1
  else r = rng.rn2(TINTXTS.length)
  if (r === HOMEMADE_TIN && !obj.blessed && !rng.rn2(7)) r = ROTTEN_TIN
  if (r === ROTTEN_TIN && nonrotting(obj.corpsenm)) r = HOMEMADE_TIN
  return r
}

/** can_be_hatched(): the species an egg of this monster would be */
function canBeHatched(mndx: number): number | null {
  const m = MONSTER_LIST[mndx]
  if (!m) return null
  if (m.name === 'killer bee' || m.name === 'gargoyle') return mndx
  if (m.flags1 & MonsterFlags1.M1_OVIPAROUS && m.name !== 'queen bee' && m.name !== 'winged gargoyle') return mndx
  return null
}

/** attach_egg_hatch_timeout() */
export function attachEggHatch(rng: RandomNumberGenerator, egg: ItemInstance, turn: number): void {
  egg.hatchAt = undefined
  if (egg.corpsenm === undefined) return
  for (let i = MAX_EGG_HATCH_TIME - 50 + 1; i <= MAX_EGG_HATCH_TIME; i++) {
    if (rng.rnd(i) > 150) {
      egg.hatchAt = turn + i
      break
    }
  }
}

/** mksobj() for tins and eggs; randomMonster gives a random species index */
export function initFood(rng: RandomNumberGenerator, obj: ItemInstance, randomMonster: () => number, turn: number): void {
  if (obj.otyp === O.EGG) {
    obj.corpsenm = undefined
    if (!rng.rn2(3)) {
      for (let tryct = 200; tryct > 0; --tryct) {
        const mndx = canBeHatched(randomMonster())
        if (mndx !== null) {
          obj.corpsenm = mndx
          break
        }
      }
    }
    attachEggHatch(rng, obj, turn)
  } else if (obj.otyp === O.TIN) {
    obj.corpsenm = undefined
    if (!rng.rn2(6)) setTinVariety(rng, obj, 'spinach')
    else {
      for (let tryct = 200; tryct > 0; --tryct) {
        const mndx = randomMonster()
        const m = MONSTER_LIST[mndx]
        if (m && m.nutrition && !(m.generationFlags & GenerationFlags.G_NOCORPSE)) {
          obj.corpsenm = mndx
          setTinVariety(rng, obj, 'random')
          break
        }
      }
    }
    // blessorcurse(otmp, 10)
    if (!rng.rn2(10)) {
      if (rng.rn2(2)) obj.blessed = true
      else obj.cursed = true
    }
  }
}

/** objnam.c xname(): "tin of newt meat", "lizard egg" */
export function foodName(obj: ItemInstance, known: boolean): string | null {
  if (obj.otyp === O.TIN && known) {
    if (obj.spe > 0) return 'tin of spinach'
    if (obj.corpsenm === undefined) return 'empty tin'
    const m = MONSTER_LIST[obj.corpsenm]
    return vegetarian(obj.corpsenm) ? `tin of ${m.name}` : `tin of ${m.name} meat`
  }
  if (obj.otyp === O.EGG && obj.corpsenm !== undefined && obj.known) {
    return `${MONSTER_LIST[obj.corpsenm].name} ${obj.spe ? '(laid by you) ' : ''}egg`
  }
  return null
}
