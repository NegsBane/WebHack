// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Dungeon layout - the parts of dungeon.def / dungeon.c init_dungeons()
 * this port supports: the Dungeons of Doom (the Oracle, the Big Room,
 * Medusa and the Castle), the Gnomish Mines (Minetown, Mines' End),
 * Sokoban, Gehennom (the Valley, the demon lairs, the Wizard's Tower and
 * its fakes, the Sanctum), Vlad's Tower, Fort Ludios, the Quest (with the
 * role's own levels, reached by a magic portal), the Elemental Planes and
 * the Rogue level.
 *
 * Each new game rolls the layout once with the game RNG:
 *   - number of levels per dungeon        (rn1(rand, base))
 *   - special level positions             (level_range / place_level)
 *   - branch levels (Mines entrance, Sokoban entrance below the Oracle)
 */

import type { RandomNumberGenerator } from '../../utils/rng'
import type { LevelId } from './Level'

export enum DungeonNum {
  DOOM = 0,
  MINES = 1,
  SOKOBAN = 2,
  GEHENNOM = 3,
  VLAD = 4,
  KNOX = 5,
  QUEST = 6,
  ENDGAME = 7
}

export interface DungeonInfo {
  dnum: DungeonNum
  name: string
  numLevels: number
  /** depth of dlevel 1 */
  depthStart: number
  /** depth increases going down (false for Sokoban, which is climbed) */
  descending: boolean
  /** the dungeon this one branches off (dungeons[].parent) */
  parent?: DungeonNum
  /** DESCRIPTION: mazelike / hellish */
  mazelike?: boolean
  hellish?: boolean
}

export interface BranchInfo {
  /** level in the parent dungeon holding the branch staircase */
  from: LevelId
  /** level in the child dungeon you arrive on */
  to: LevelId
  /** direction of the staircase on the parent level */
  up: boolean
  /** BR_PORTAL (magic portal) or BR_NO_END1 (no stairs on the parent level, as at the Castle) */
  kind?: 'stair' | 'portal' | 'nodown'
}

export interface DungeonLayout {
  dungeons: DungeonInfo[]
  branches: BranchInfo[]
  /** "dnum:dlevel" -> special level name (des file level name) */
  specials: Record<string, string>
  /** depth where Medusa would be (shops are only made above it) */
  medusaDepth: number
  /** dungeon.c init_dungeons(): the passtune for the castle drawbridge */
  tune?: string
  /** urole.filecode: which role's quest levels the Quest dungeon has */
  questCode?: string
}

const key = (dnum: number, dlevel: number) => `${dnum}:${dlevel}`

/** dungeon.c level_range() + place_level(): a level within base..base+rand-1 */
function placeLevel(rng: RandomNumberGenerator, numLevels: number, base: number, rand: number, used: Set<number>): number {
  if (base < 0) base = numLevels + base + 1
  base = Math.max(1, Math.min(numLevels, base))
  const count = rand === -1 ? numLevels - base + 1 : rand ? Math.min(rand, numLevels - base + 1) : 1
  const free: number[] = []
  for (let l = base; l < base + count; l++) if (!used.has(l)) free.push(l)
  const pick = free.length ? free[rng.rn2(free.length)] : base
  used.add(pick)
  return pick
}

export function createDungeonLayout(rng: RandomNumberGenerator, questCode = 'Arc'): DungeonLayout {
  const specials: Record<string, string> = {}
  // The Dungeons of Doom: (25, 5)
  const doomLevels = rng.rn1(5, 25)
  const usedDoom = new Set<number>([1])
  const oracle = placeLevel(rng, doomLevels, 5, 5, usedDoom)
  specials[key(DungeonNum.DOOM, oracle)] = 'oracle'
  // RNDLEVEL "bigrm" @ (10, 3) 40%  (10 variants)
  if (rng.rn2(100) < 40) {
    const big = placeLevel(rng, doomLevels, 10, 3, usedDoom)
    specials[key(DungeonNum.DOOM, big)] = `bigrm-${rng.rnd(10)}`
  }
  // BRANCH "The Gnomish Mines" @ (2, 3)
  const minesEntrance = placeLevel(rng, doomLevels, 2, 3, usedDoom)
  // RNDLEVEL "medusa" @ (-5, 4) 4
  const medusa = placeLevel(rng, doomLevels, -5, 4, usedDoom)
  specials[key(DungeonNum.DOOM, medusa)] = `medusa-${rng.rnd(4)}`
  // LEVEL "castle" @ (-1, 0)
  usedDoom.add(doomLevels)
  specials[key(DungeonNum.DOOM, doomLevels)] = 'castle'
  // CHAINBRANCH "Sokoban" "oracle" + (1, 0) up
  const sokobanEntrance = Math.min(oracle + 1, doomLevels)
  usedDoom.add(sokobanEntrance)
  // BRANCH "Fort Ludios" @ (18, 4) portal: placed later, in a vault (mk_knox_portal)

  // The Gnomish Mines: (8, 2); RNDLEVEL minetn @ (3, 2) 7; minend @ (-1, 0) 3
  const minesLevels = rng.rn1(2, 8)
  const usedMines = new Set<number>()
  const minetown = placeLevel(rng, minesLevels, 3, 2, usedMines)
  specials[key(DungeonNum.MINES, minetown)] = `minetn-${rng.rnd(7)}`
  specials[key(DungeonNum.MINES, minesLevels)] = `minend-${rng.rnd(3)}`

  // Sokoban: (4, 0), entry -1; RNDLEVEL sokoN @ (N, 0) 2
  for (let n = 1; n <= 4; n++) specials[key(DungeonNum.SOKOBAN, n)] = `soko${n}-${rng.rnd(2)}`

  // Gehennom: (20, 5), below the Castle
  const hellLevels = rng.rn1(5, 20)
  const usedHell = new Set<number>()
  const hell = (name: string, base: number, rand: number) => {
    const l = placeLevel(rng, hellLevels, base, rand, usedHell)
    specials[key(DungeonNum.GEHENNOM, l)] = name
    return l
  }
  hell('valley', 1, 0)
  hell('sanctum', -1, 0)
  hell('juiblex', 4, 4)
  hell('baalz', 6, 4)
  hell('asmodeus', 2, 6)
  const wiz1 = hell('wizard1', 11, 6)
  // CHAINLEVEL wizard2/wizard3 "wizard1" + (1, 0) / (2, 0)
  for (const [n, d] of [['wizard2', 1], ['wizard3', 2]] as const) {
    const l = Math.min(wiz1 + d, hellLevels - 1)
    usedHell.add(l)
    specials[key(DungeonNum.GEHENNOM, l)] = n
  }
  hell('orcus', 10, 6)
  hell('fakewiz1', -6, 4)
  hell('fakewiz2', -6, 4)
  // BRANCH "Vlad's Tower" @ (9, 5) up
  const vladBranch = placeLevel(rng, hellLevels, 9, 5, usedHell)
  // Vlad's Tower: (3, 0), entry -1
  for (let n = 1; n <= 3; n++) specials[key(DungeonNum.VLAD, n)] = `tower${n}`
  // Fort Ludios: (1, 0)
  specials[key(DungeonNum.KNOX, 1)] = 'knox'
  const hellStart = doomLevels + 1
  const vladDepth = hellStart + vladBranch - 1

  const layout: DungeonLayout = {
    dungeons: [
      { dnum: DungeonNum.DOOM, name: 'The Dungeons of Doom', numLevels: doomLevels, depthStart: 1, descending: true },
      { dnum: DungeonNum.MINES, name: 'The Gnomish Mines', numLevels: minesLevels, depthStart: minesEntrance + 1, descending: true },
      // Sokoban's bottom level (dlevel 4) is one above its entrance
      { dnum: DungeonNum.SOKOBAN, name: 'Sokoban', numLevels: 4, depthStart: sokobanEntrance - 4, descending: true, parent: DungeonNum.DOOM, mazelike: true },
      { dnum: DungeonNum.GEHENNOM, name: 'Gehennom', numLevels: hellLevels, depthStart: hellStart, descending: true, parent: DungeonNum.DOOM, mazelike: true, hellish: true },
      { dnum: DungeonNum.VLAD, name: "Vlad's Tower", numLevels: 3, depthStart: vladDepth - 3, descending: true, parent: DungeonNum.GEHENNOM, mazelike: true },
      // Ludios is reached by a portal; its depth is set when the portal is made
      { dnum: DungeonNum.KNOX, name: 'Fort Ludios', numLevels: 1, depthStart: 0, descending: true, parent: DungeonNum.DOOM, mazelike: true }
    ],
    branches: [
      { from: { dnum: DungeonNum.DOOM, dlevel: minesEntrance }, to: { dnum: DungeonNum.MINES, dlevel: 1 }, up: false },
      { from: { dnum: DungeonNum.DOOM, dlevel: sokobanEntrance }, to: { dnum: DungeonNum.SOKOBAN, dlevel: 4 }, up: true },
      { from: { dnum: DungeonNum.DOOM, dlevel: doomLevels }, to: { dnum: DungeonNum.GEHENNOM, dlevel: 1 }, up: false, kind: 'nodown' },
      { from: { dnum: DungeonNum.GEHENNOM, dlevel: vladBranch }, to: { dnum: DungeonNum.VLAD, dlevel: 3 }, up: true }
    ],
    specials,
    medusaDepth: medusa
  }
  addQuestAndEndgame(layout, rng, questCode)
  addRogueLevel(layout, rng)
  return layout
}

/** dungeon.def: LEVEL "rogue" "R" @ (15, 4), the tribute to Rogue */
function addRogueLevel(layout: DungeonLayout, rng: RandomNumberGenerator): void {
  if (findSpecial(layout, 'rogue')) return
  const doom = layout.dungeons[DungeonNum.DOOM]
  const used = new Set<number>([1])
  for (const k of Object.keys(layout.specials)) if (k.startsWith(`${DungeonNum.DOOM}:`)) used.add(Number(k.split(':')[1]))
  for (const b of layout.branches) if (b.from.dnum === DungeonNum.DOOM) used.add(b.from.dlevel)
  layout.specials[key(DungeonNum.DOOM, placeLevel(rng, doom.numLevels, 15, 4, used))] = 'rogue'
}

/**
 * dungeon.def: CHAINBRANCH "The Quest" "oracle" + (6, 2) portal, the
 * Quest's (5, 2) levels with x-strt @ (1, 1), x-loca @ (3, 1) and x-goal
 * @ (-1, 0), and the Elemental Planes (6 levels, entered at the second from
 * the bottom; the bottom one is the unreachable "dummy" surface level).
 * Rolled after everything else so that older layouts stay the same.
 */
function addQuestAndEndgame(layout: DungeonLayout, rng: RandomNumberGenerator, code: string): void {
  const specials = layout.specials
  const doom = layout.dungeons[DungeonNum.DOOM]
  const usedDoom = new Set<number>([1])
  for (const k of Object.keys(specials)) if (k.startsWith(`${DungeonNum.DOOM}:`)) usedDoom.add(Number(k.split(':')[1]))
  for (const b of layout.branches) if (b.from.dnum === DungeonNum.DOOM) usedDoom.add(b.from.dlevel)
  const oracle = findSpecial(layout, 'oracle')?.dlevel ?? 5
  const portal = placeLevel(rng, doom.numLevels, oracle + 6, 2, usedDoom)
  const questLevels = rng.rn1(2, 5)
  specials[key(DungeonNum.QUEST, 1)] = `${code}-strt`
  specials[key(DungeonNum.QUEST, 3)] = `${code}-loca`
  specials[key(DungeonNum.QUEST, questLevels)] = `${code}-goal`
  // portals stay on the same depth
  layout.dungeons[DungeonNum.QUEST] = { dnum: DungeonNum.QUEST, name: 'The Quest', numLevels: questLevels, depthStart: portal, descending: true, parent: DungeonNum.DOOM }
  layout.branches.push({ from: { dnum: DungeonNum.DOOM, dlevel: portal }, to: { dnum: DungeonNum.QUEST, dlevel: 1 }, up: false, kind: 'portal' })
  // the Elemental Planes: astral (1), water, fire, air, earth (5), dummy (6); earth is at depth -1
  for (const [n, name] of ['astral', 'water', 'fire', 'air', 'earth'].entries()) specials[key(DungeonNum.ENDGAME, n + 1)] = name
  layout.dungeons[DungeonNum.ENDGAME] = { dnum: DungeonNum.ENDGAME, name: 'The Elemental Planes', numLevels: 6, depthStart: -5, descending: true, mazelike: true }
  layout.questCode = code
}

/** In_quest() */
export const inQuest = (id: LevelId) => id.dnum === DungeonNum.QUEST
/** In_endgame() */
export const inEndgame = (id: LevelId) => id.dnum === DungeonNum.ENDGAME
/** the level holding the portal to the Quest (at_dgn_entrance("The Quest")) */
export function questEntrance(layout: DungeonLayout): LevelId | null {
  const b = layout.branches.find(br => br.to.dnum === DungeonNum.QUEST)
  return b ? b.from : null
}
/** qlocate_level: the level the locate messages belong to */
export const questLocate = (layout: DungeonLayout): LevelId => findSpecial(layout, `${layout.questCode ?? 'Arc'}-loca`) ?? { dnum: DungeonNum.QUEST, dlevel: 3 }

export function dungeonOf(layout: DungeonLayout, id: LevelId): DungeonInfo {
  return layout.dungeons[id.dnum]
}

/** depth() for a level */
export function depthOf(layout: DungeonLayout, id: LevelId): number {
  return dungeonOf(layout, id).depthStart + id.dlevel - 1
}

export function specialAt(layout: DungeonLayout, id: LevelId): string | undefined {
  return layout.specials[key(id.dnum, id.dlevel)]
}

/** The branch staircase (or portal) on a level, seen from that level */
export function branchOn(layout: DungeonLayout, id: LevelId): { up: boolean; to: LevelId; kind?: BranchInfo['kind'] } | null {
  for (const b of layout.branches) {
    if (b.from.dnum === id.dnum && b.from.dlevel === id.dlevel) {
      // the Castle has no stairs down to the Valley
      if (b.kind === 'nodown') return null
      return { up: b.up, to: b.to, kind: b.kind }
    }
    if (b.to.dnum === id.dnum && b.to.dlevel === id.dlevel) return { up: !b.up, to: b.from, kind: b.kind === 'nodown' ? 'stair' : b.kind }
  }
  return null
}

/** the Castle (Is_stronghold) */
export const isStronghold = (layout: DungeonLayout, id: LevelId) => specialAt(layout, id) === 'castle'
/** the Valley of the Dead */
export const isValley = (layout: DungeonLayout, id: LevelId) => specialAt(layout, id) === 'valley'
/** In_hell() */
export const inHell = (layout: DungeonLayout, id: LevelId) => !!layout.dungeons[id.dnum]?.hellish
/** the level above the Sanctum, where the invocation takes place */
export const isInvocationLevel = (layout: DungeonLayout, id: LevelId) =>
  id.dnum === DungeonNum.GEHENNOM && id.dlevel === layout.dungeons[DungeonNum.GEHENNOM].numLevels - 1
/** the Medusa level */
export const medusaLevel = (layout: DungeonLayout): LevelId => ({ dnum: DungeonNum.DOOM, dlevel: layout.medusaDepth })
/** a level by its special name */
export function findSpecial(layout: DungeonLayout, name: string): LevelId | null {
  for (const [k, v] of Object.entries(layout.specials)) {
    if (v === name || v.replace(/-\d+$/, '') === name) {
      const [dnum, dlevel] = k.split(':').map(Number)
      return { dnum, dlevel }
    }
  }
  return null
}

/** older saves lack the deeper dungeons: add them */
export function upgradeLayout(layout: DungeonLayout, rng: RandomNumberGenerator, questCode = 'Arc'): DungeonLayout {
  if (layout.dungeons.length > DungeonNum.GEHENNOM) {
    if (layout.dungeons.length <= DungeonNum.QUEST) addQuestAndEndgame(layout, rng, questCode)
    addRogueLevel(layout, rng)
    return layout
  }
  const fresh = createDungeonLayout(rng)
  const doom = layout.dungeons[DungeonNum.DOOM]
  const off = doom.numLevels - fresh.dungeons[DungeonNum.DOOM].numLevels
  for (const d of fresh.dungeons.slice(DungeonNum.GEHENNOM)) layout.dungeons.push({ ...d, depthStart: d.depthStart ? d.depthStart + off : 0 })
  for (const b of fresh.branches.slice(2)) {
    const nb = { ...b, from: { ...b.from }, to: { ...b.to } }
    if (nb.from.dnum === DungeonNum.DOOM) nb.from.dlevel = doom.numLevels
    layout.branches.push(nb)
  }
  for (const [k, v] of Object.entries(fresh.specials)) {
    const dnum = Number(k.split(':')[0])
    if (dnum >= DungeonNum.GEHENNOM) layout.specials[k] = v
  }
  layout.specials[key(DungeonNum.DOOM, doom.numLevels)] = 'castle'
  layout.dungeons.length = DungeonNum.QUEST
  layout.branches = layout.branches.filter(b => b.to.dnum < DungeonNum.QUEST)
  for (const k of Object.keys(layout.specials)) if (Number(k.split(':')[0]) >= DungeonNum.QUEST) delete layout.specials[k]
  addQuestAndEndgame(layout, rng, questCode)
  addRogueLevel(layout, rng)
  return layout
}


export function sameLevel(a: LevelId, b: LevelId): boolean {
  return a.dnum === b.dnum && a.dlevel === b.dlevel
}
