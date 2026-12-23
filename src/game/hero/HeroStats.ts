// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Hero attribute, hit point and energy rules from NetHack 3.6.7:
 *
 *   role.c    roles[] / races[]: attrbase, attrdist, hpadv, enadv, xlev,
 *             initrecord, attribute limits, love/hate masks
 *   attrib.c  init_attr()
 *   exper.c   newhp(), newpw(), enermod()
 */

import type { PlayerAttributes, PlayerRace, PlayerRole } from '../../types'
import type { RandomNumberGenerator } from '../../utils/rng'
import { MonsterFlags2 } from '../../data/generated/nethackConstants'

/** attribute order used by NetHack: Str Int Wis Dex Con Cha */
const ATTRS: Array<keyof PlayerAttributes> = ['strength', 'intelligence', 'wisdom', 'dexterity', 'constitution', 'charisma']

/** infix, inrnd, lofix, lornd, hifix, hirnd */
type Adv = [number, number, number, number, number, number]

interface RoleStats {
  attrbase: number[]
  attrdist: number[]
  hpadv: Adv
  enadv: Adv
  xlev: number
  initrecord: number
}

export const ROLE_STATS: Record<PlayerRole, RoleStats> = {
  Archeologist: { attrbase: [7, 10, 10, 7, 7, 7], attrdist: [20, 20, 20, 10, 20, 10], hpadv: [11, 0, 0, 8, 1, 0], enadv: [1, 0, 0, 1, 0, 1], xlev: 14, initrecord: 10 },
  Barbarian: { attrbase: [16, 7, 7, 15, 16, 6], attrdist: [30, 6, 7, 20, 30, 7], hpadv: [14, 0, 0, 10, 2, 0], enadv: [1, 0, 0, 1, 0, 1], xlev: 10, initrecord: 10 },
  Caveman: { attrbase: [10, 7, 7, 7, 8, 6], attrdist: [30, 6, 7, 20, 30, 7], hpadv: [14, 0, 0, 8, 2, 0], enadv: [1, 0, 0, 1, 0, 1], xlev: 10, initrecord: 0 },
  Healer: { attrbase: [7, 7, 13, 7, 11, 16], attrdist: [15, 20, 20, 15, 25, 5], hpadv: [11, 0, 0, 8, 1, 0], enadv: [1, 4, 0, 1, 0, 2], xlev: 20, initrecord: 10 },
  Knight: { attrbase: [13, 7, 14, 8, 10, 17], attrdist: [30, 15, 15, 10, 20, 10], hpadv: [14, 0, 0, 8, 2, 0], enadv: [1, 4, 0, 1, 0, 2], xlev: 10, initrecord: 10 },
  Monk: { attrbase: [10, 7, 8, 8, 7, 7], attrdist: [25, 10, 20, 20, 15, 10], hpadv: [12, 0, 0, 8, 1, 0], enadv: [2, 2, 0, 2, 0, 2], xlev: 10, initrecord: 10 },
  Priest: { attrbase: [7, 7, 10, 7, 7, 7], attrdist: [15, 10, 30, 15, 20, 10], hpadv: [12, 0, 0, 8, 1, 0], enadv: [4, 3, 0, 2, 0, 2], xlev: 10, initrecord: 0 },
  Rogue: { attrbase: [7, 7, 7, 10, 7, 6], attrdist: [20, 10, 10, 30, 20, 10], hpadv: [10, 0, 0, 8, 1, 0], enadv: [1, 0, 0, 1, 0, 1], xlev: 11, initrecord: 10 },
  Ranger: { attrbase: [13, 13, 13, 9, 13, 7], attrdist: [30, 10, 10, 20, 20, 10], hpadv: [13, 0, 0, 6, 1, 0], enadv: [1, 0, 0, 1, 0, 1], xlev: 12, initrecord: 10 },
  Samurai: { attrbase: [10, 8, 7, 10, 17, 6], attrdist: [30, 10, 8, 30, 14, 8], hpadv: [13, 0, 0, 8, 1, 0], enadv: [1, 0, 0, 1, 0, 1], xlev: 11, initrecord: 10 },
  Tourist: { attrbase: [7, 10, 6, 7, 7, 10], attrdist: [15, 10, 10, 15, 30, 20], hpadv: [8, 0, 0, 8, 0, 0], enadv: [1, 0, 0, 1, 0, 1], xlev: 14, initrecord: 0 },
  Valkyrie: { attrbase: [10, 7, 7, 7, 10, 7], attrdist: [30, 6, 7, 20, 30, 7], hpadv: [14, 0, 0, 8, 2, 0], enadv: [1, 0, 0, 1, 0, 1], xlev: 10, initrecord: 0 },
  Wizard: { attrbase: [7, 10, 7, 7, 7, 7], attrdist: [10, 30, 10, 20, 20, 10], hpadv: [10, 0, 0, 8, 1, 0], enadv: [4, 3, 0, 2, 0, 3], xlev: 12, initrecord: 0 }
}

interface RaceStats {
  attrmin: number[]
  attrmax: number[]
  hpadv: Adv
  enadv: Adv
  selfmask: number
  lovemask: number
  hatemask: number
}

const MH_HUMAN = MonsterFlags2.M2_HUMAN
const MH_ELF = MonsterFlags2.M2_ELF
const MH_DWARF = MonsterFlags2.M2_DWARF
const MH_GNOME = MonsterFlags2.M2_GNOME
const MH_ORC = MonsterFlags2.M2_ORC

export const RACE_STATS: Record<PlayerRace, RaceStats> = {
  Human: { attrmin: [3, 3, 3, 3, 3, 3], attrmax: [118, 18, 18, 18, 18, 18], hpadv: [2, 0, 0, 2, 1, 0], enadv: [1, 0, 2, 0, 2, 0], selfmask: MH_HUMAN, lovemask: 0, hatemask: MH_GNOME | MH_ORC },
  Elf: { attrmin: [3, 3, 3, 3, 3, 3], attrmax: [18, 20, 20, 18, 16, 18], hpadv: [1, 0, 0, 1, 1, 0], enadv: [2, 0, 3, 0, 3, 0], selfmask: MH_ELF, lovemask: MH_ELF, hatemask: MH_ORC },
  Dwarf: { attrmin: [3, 3, 3, 3, 3, 3], attrmax: [118, 16, 16, 20, 20, 16], hpadv: [4, 0, 0, 3, 2, 0], enadv: [0, 0, 0, 0, 0, 0], selfmask: MH_DWARF, lovemask: MH_DWARF | MH_GNOME, hatemask: MH_ORC },
  Gnome: { attrmin: [3, 3, 3, 3, 3, 3], attrmax: [68, 19, 18, 18, 18, 18], hpadv: [1, 0, 0, 1, 0, 0], enadv: [2, 0, 2, 0, 2, 0], selfmask: MH_GNOME, lovemask: MH_DWARF | MH_GNOME, hatemask: MH_HUMAN },
  Orc: { attrmin: [3, 3, 3, 3, 3, 3], attrmax: [68, 16, 16, 18, 18, 16], hpadv: [1, 0, 0, 1, 0, 0], enadv: [1, 0, 1, 0, 1, 0], selfmask: MH_ORC, lovemask: 0, hatemask: MH_HUMAN | MH_ELF | MH_DWARF }
}

/** attrib.c init_attr(75) */
export function initAttributes(rng: RandomNumberGenerator, role: PlayerRole, race: PlayerRace): PlayerAttributes {
  const r = ROLE_STATS[role]
  const rc = RACE_STATS[race]
  const base = [...r.attrbase]
  let np = 75 - base.reduce((a, b) => a + b, 0)
  let tryct = 0
  while (np > 0 && tryct < 100) {
    let x = rng.rn2(100)
    let i = 0
    while (i < 6 && (x -= r.attrdist[i]) > 0) i++
    if (i >= 6) continue
    if (base[i] >= rc.attrmax[i]) {
      tryct++
      continue
    }
    tryct = 0
    base[i]++
    np--
  }
  tryct = 0
  while (np < 0 && tryct < 100) {
    let x = rng.rn2(100)
    let i = 0
    while (i < 6 && (x -= r.attrdist[i]) > 0) i++
    if (i >= 6) continue
    if (base[i] <= rc.attrmin[i]) {
      tryct++
      continue
    }
    tryct = 0
    base[i]--
    np++
  }
  const attrs = {} as PlayerAttributes
  ATTRS.forEach((a, i) => { attrs[a] = base[i] })
  return attrs
}

export function attributeMax(race: PlayerRace, attr: keyof PlayerAttributes): number {
  return RACE_STATS[race].attrmax[ATTRS.indexOf(attr)]
}

export function attributeMin(race: PlayerRace, attr: keyof PlayerAttributes): number {
  return RACE_STATS[race].attrmin[ATTRS.indexOf(attr)]
}

/** exper.c newhp(): HP at creation (ulevel 0) or gained on level-up */
export function newhp(rng: RandomNumberGenerator, role: PlayerRole, race: PlayerRace, ulevel: number, con: number, creation: boolean): number {
  const r = ROLE_STATS[role].hpadv
  const rc = RACE_STATS[race].hpadv
  let hp: number
  if (creation) {
    hp = r[0] + rc[0]
    if (r[1] > 0) hp += rng.rnd(r[1])
    if (rc[1] > 0) hp += rng.rnd(rc[1])
    return hp
  }
  if (ulevel < ROLE_STATS[role].xlev) {
    hp = r[2] + rc[2]
    if (r[3] > 0) hp += rng.rnd(r[3])
    if (rc[3] > 0) hp += rng.rnd(rc[3])
  } else {
    hp = r[4] + rc[4]
    if (r[5] > 0) hp += rng.rnd(r[5])
    if (rc[5] > 0) hp += rng.rnd(rc[5])
  }
  let conplus: number
  if (con <= 3) conplus = -2
  else if (con <= 6) conplus = -1
  else if (con <= 14) conplus = 0
  else if (con <= 16) conplus = 1
  else if (con === 17) conplus = 2
  else if (con === 18) conplus = 3
  else conplus = 4
  hp += conplus
  return hp <= 0 ? 1 : hp
}

/** exper.c enermod() */
function enermod(role: PlayerRole, en: number): number {
  switch (role) {
    case 'Priest':
    case 'Wizard':
      return 2 * en
    case 'Healer':
    case 'Knight':
      return Math.floor((3 * en) / 2)
    case 'Barbarian':
    case 'Valkyrie':
      return Math.floor((3 * en) / 4)
    default:
      return en
  }
}

/** exper.c newpw(): energy at creation or gained on level-up */
export function newpw(rng: RandomNumberGenerator, role: PlayerRole, race: PlayerRace, ulevel: number, wis: number, creation: boolean): number {
  const r = ROLE_STATS[role].enadv
  const rc = RACE_STATS[race].enadv
  let en: number
  if (creation) {
    en = r[0] + rc[0]
    if (r[1] > 0) en += rng.rnd(r[1])
    if (rc[1] > 0) en += rng.rnd(rc[1])
    return en <= 0 ? 1 : en
  }
  let enrnd = Math.floor(wis / 2)
  let enfix: number
  if (ulevel < ROLE_STATS[role].xlev) {
    enrnd += r[3] + rc[3]
    enfix = r[2] + rc[2]
  } else {
    enrnd += r[5] + rc[5]
    enfix = r[4] + rc[4]
  }
  en = enermod(role, rng.rn1(enrnd, enfix))
  return en <= 0 ? 1 : en
}
