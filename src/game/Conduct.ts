// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Conduct - you.h struct u_conduct, eat.c violated_vegetarian(),
 * maybe_cannibal(), cmd.c show_conduct() (#conduct and the end of the game).
 */

import type { GameEngine } from './GameEngine'
import { MONSTER_LIST } from '../data/monsters'

/** u.uconduct: how often each voluntary challenge was broken */
export interface ConductCounts {
  unvegetarian: number
  unvegan: number
  food: number
  gnostic: number
  weaphit: number
  literate: number
  polypiles: number
  polyselfs: number
  wishes: number
  wisharti: number
}

export type ConductKind = keyof ConductCounts

/** the hero's conduct record (created on first use, for older saves) */
export function conduct(g: GameEngine): ConductCounts {
  const h = g.w.hero
  return h.uconduct ?? (h.uconduct = { unvegetarian: 0, unvegan: 0, food: 0, gnostic: 0, weaphit: 0, literate: 0, polypiles: 0, polyselfs: 0, wishes: 0, wisharti: 0 })
}

/** u.uconduct.<kind>++ */
export function breakConduct(g: GameEngine, kind: ConductKind): void {
  conduct(g)[kind]++
}

/** eat.c violated_vegetarian(): monks feel guilty */
export function violatedVegetarian(g: GameEngine): void {
  breakConduct(g, 'unvegetarian')
  if (g.w.hero.player.role === 'Monk') {
    g.pline('You feel guilty.')
    g.adjalign(-1)
  }
}

/** mondata.h vegan() */
export function isVegan(m: (typeof MONSTER_LIST)[number]): boolean {
  return 'bjFvy'.includes(m.symbol) || (m.symbol === 'E' && m.name !== 'stalker') ||
    (m.symbol === "'" && m.name !== 'flesh golem' && m.name !== 'leather golem') || m.symbol === ' '
}
/** mondata.h vegetarian() */
export const isVegetarian = (m: (typeof MONSTER_LIST)[number]) => isVegan(m) || (m.symbol === 'P' && m.name !== 'black pudding')

/** eat.c: eating a corpse (or tin) of this kind breaks the diet conducts */
export function eatMonsterConduct(g: GameEngine, mndx: number): void {
  const m = MONSTER_LIST[mndx]
  if (!m) return
  if (!isVegan(m)) breakConduct(g, 'unvegan')
  if (!isVegetarian(m)) violatedVegetarian(g)
}

/** your_race(): the hero's own kind */
function yourRace(g: GameEngine, m: (typeof MONSTER_LIST)[number]): boolean {
  const race = g.w.hero.player.race.toLowerCase()
  const flag = { human: 0x00000008, elf: 0x00000010, dwarf: 0x00000020, gnome: 0x00000040, orc: 0x00000080 }[race] ?? 0
  return (m.flags2 & flag) !== 0
}

/** eat.c maybe_cannibal(): eating your own kind (cavemen and orcs may) */
export function maybeCannibal(g: GameEngine, mndx: number): boolean {
  const h = g.w.hero
  const m = MONSTER_LIST[mndx]
  if (!m) return false
  if (h.player.role === 'Caveman' || h.player.race === 'Orc') return false
  const form = g.heroForm()
  const sameForm = !!form && form.symbol === m.symbol && form.name.split(' ').pop() === m.name.split(' ').pop()
  const weres = h.ulycn !== undefined && h.ulycn >= 0 && MONSTER_LIST[h.ulycn]?.name.replace(/^were/, '') === m.name.replace(/^were/, '')
  if (!yourRace(g, m) && !sameForm && !weres) return false
  if (form && yourRace(g, m)) g.pline('You have a bad feeling deep inside.')
  g.pline('You cannibal!  You will regret this!')
  h.player.intrinsics.add('aggravate_monster')
  h.luck = Math.max(-10, h.luck - g.rng.rn1(4, 2))
  return true
}

/** cmd.c show_conduct(): the voluntary challenges kept (final: at the end of the game) */
export function conductLines(g: GameEngine, final: boolean): string[] {
  const c = conduct(g)
  const wizard = g.gameMode === 'wizard'
  const have = (s: string) => `  You ${final ? '' : 'have '}${final ? s.replace(/^been /, 'were ').replace(/^never /, 'never ') : s}.`
  const plur = (n: number) => (n === 1 ? '' : 's')
  const lines: string[] = ['Voluntary challenges:']
  if (!c.food) lines.push(`  You ${final ? 'went' : 'have gone'} without food.`)
  else if (!c.unvegan) lines.push(have('followed a strict vegan diet'))
  else if (!c.unvegetarian) lines.push(have('been vegetarian'))
  if (!c.gnostic) lines.push(have('been an atheist'))
  if (!c.weaphit) lines.push(have('never hit with a wielded weapon'))
  else if (wizard) lines.push(have(`used a wielded weapon ${c.weaphit} time${plur(c.weaphit)}`))
  if (!g.w.hero.kills) lines.push(have('been a pacifist'))
  if (!c.literate) lines.push(have('been illiterate'))
  else if (wizard) lines.push(have(`read items or engraved ${c.literate} time${plur(c.literate)}`))
  const ngen = g.w.genocided?.length ?? 0
  if (!ngen) lines.push(have('never genocided any monsters'))
  else lines.push(have(`genocided ${ngen} type${plur(ngen)} of monster${plur(ngen)}`))
  if (!c.polypiles) lines.push(have('never polymorphed an object'))
  else if (wizard) lines.push(have(`polymorphed ${c.polypiles} item${plur(c.polypiles)}`))
  if (!c.polyselfs) lines.push(have('never changed form'))
  else if (wizard) lines.push(have(`changed form ${c.polyselfs} time${plur(c.polyselfs)}`))
  if (!c.wishes) lines.push(have('used no wishes'))
  else {
    let s = `used ${c.wishes} wish${c.wishes > 1 ? 'es' : ''}`
    if (c.wisharti) {
      s += c.wisharti === c.wishes ? ` (${c.wisharti > 2 ? 'all ' : c.wisharti === 2 ? 'both ' : ''}` : ` (${c.wisharti} `
      s += `for ${c.wisharti === 1 ? 'an artifact' : 'artifacts'})`
    }
    lines.push(have(s))
    if (!c.wisharti) lines.push(`  You ${final ? 'did not wish' : 'have not wished'} for any artifacts.`)
  }
  return lines
}
