// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Bones - a port of NetHack 3.6.7 bones.c: when a character dies, the level
 * may be saved (in browser storage) with the dead hero's ghost and their
 * possessions, mostly cursed; a later game that builds the same level may
 * find it instead of a new one, once.
 *   no_bones_level(), can_make_bones(), savebones(), getbones()
 *   drop_upon_death(), resetobjs(), set_bonesfile_name()
 */

import type { GameEngine, WorldSnapshot, SavedMonster } from '../GameEngine'
import type { Level, LevelId } from './Level'
import type { ItemInstance } from '../items/Items'
import { ObjectType, allocOid } from '../items/Items'
import { MonsterAIState, MonsterDisposition } from '../../types/gameMonster'
import { monsterManager } from '../../systems/monsterManager'
import { makemon } from '../monsters/MonsterGen'
import { MONSTER_LIST } from '../../data/monsters'
import { DungeonNum, specialAt, branchOn, inHell, depthOf } from './Dungeon'
import { artifactState } from '../items/Artifacts'

const KEY = 'webhack2-bones'

interface BonesFile {
  /** who died, and how */
  who: string
  how: string
  level: WorldSnapshot['levels'][number]
  monsters: SavedMonster[]
  /** the format of the saved level (WorldSnapshot.version) */
  version: number
}

/** dungeon.def boneids: the dungeons and special levels that can have bones */
const DUNGEON_BONEID: Partial<Record<DungeonNum, string>> = {
  [DungeonNum.DOOM]: 'D', [DungeonNum.GEHENNOM]: 'G', [DungeonNum.MINES]: 'M', [DungeonNum.QUEST]: 'Q',
  [DungeonNum.KNOX]: 'K', [DungeonNum.VLAD]: 'T'
}
const SPECIAL_BONEID = /^(oracle|bigrm|rogue|minetn|minend|valley|juiblex|baalz|asmodeus|wizard2|wizard3|orcus|fakewiz1|fakewiz2|knox|...-loca)/

function loadAll(): Record<string, BonesFile> {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null
    return raw ? JSON.parse(raw) as Record<string, BonesFile> : {}
  } catch {
    return {}
  }
}

function saveAll(all: Record<string, BonesFile>): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, JSON.stringify(all))
  } catch {
    // storage full or unavailable: no bones this time
  }
}

/** no_bones_level() */
export function noBonesLevel(g: GameEngine, id: LevelId): boolean {
  const layout = g.w.dungeon
  const boneid = DUNGEON_BONEID[id.dnum as DungeonNum]
  if (!boneid) return true
  const special = specialAt(layout, id)
  if (special && !SPECIAL_BONEID.test(special)) return true
  const d = layout.dungeons[id.dnum]
  // not the bottom level, a branch level below the first, or the invocation level
  if (id.dlevel === d.numLevels) return true
  if (id.dlevel > 1 && branchOn(layout, id)) return true
  if (inHell(layout, id) && id.dlevel === d.numLevels - 1) return true
  return false
}

/** set_bonesfile_name(): "D.12", special levels by name ("D.oracle"), the Quest's with the role */
export function bonesName(g: GameEngine, id: LevelId): string {
  const special = specialAt(g.w.dungeon, id)
  const quest = id.dnum === DungeonNum.QUEST ? g.w.dungeon.questCode ?? '' : ''
  // special levels go by name, so they match whichever level they are on in another game
  return `${DUNGEON_BONEID[id.dnum as DungeonNum] ?? '?'}${quest}.${special ? special.replace(/-\d+$/, '') : id.dlevel}`
}

/** can_make_bones(): this death may leave bones */
export function canMakeBones(g: GameEngine): boolean {
  const L = g.level
  if (g.gameMode !== 'normal') return false
  if (noBonesLevel(g, L.id)) return false
  if (L.depth <= 0) return false
  // deeper levels are likelier to keep bones; never above dungeon level 4
  if (!g.rng.rn2(1 + (L.depth >> 2))) return false
  return true
}

/** bones.c resetobjs(): the special items lose their power, and nothing is known */
function resetobj(o: ItemInstance, restore: boolean): void {
  if (!restore) {
    o.invlet = undefined
    o.unpaid = false
    o.lamplit = false
    o.invoked = false
    if (o.otyp === ObjectType.AMULET_OF_YENDOR) {
      o.otyp = ObjectType.CHEAP_PLASTIC_IMITATION_OF_THE_AMULET_OF_YENDOR
      o.cursed = true
      o.blessed = false
    } else if (o.otyp === ObjectType.CANDELABRUM_OF_INVOCATION) {
      o.otyp = ObjectType.WAX_CANDLE
      o.lightTurns = 50
      if (o.spe > 0) o.quan = o.spe
      o.spe = 0
      o.cursed = true
    } else if (o.otyp === ObjectType.BELL_OF_OPENING) {
      o.otyp = ObjectType.BELL
      o.cursed = true
    } else if (o.otyp === ObjectType.SPE_BOOK_OF_THE_DEAD) {
      o.otyp = ObjectType.SPE_BLANK_PAPER
      o.cursed = true
    }
    o.known = false
    o.bknown = false
    o.rknown = false
  } else {
    // a new object number, and no artifact that already exists in this game
    o.oid = allocOid()
    if (o.oartifact) {
      const st = artifactState()
      if (st.exist[o.oartifact]) {
        o.oartifact = undefined
        o.oname = undefined
      } else st.exist[o.oartifact] = true
    }
  }
  for (const c of o.contents ?? []) resetobj(c, restore)
}

/** bones.c savebones(): leave the level behind for another game */
export function savebones(g: GameEngine, how: string): boolean {
  const L = g.level
  const h = g.w.hero
  const { x, y } = g.heroPos
  // drop_upon_death(): the hero's things, usually cursed
  const items = h.inv.getItems()
  for (const o of items) {
    h.inv.removeItem(o)
    if (g.rng.rn2(5)) {
      o.cursed = true
      o.blessed = false
    }
    resetobj(o, false)
    L.placeObject(o, x, y)
  }
  for (const list of L.objects.values()) for (const o of list) if (!items.includes(o)) resetobj(o, false)
  // the hero's ghost haunts the spot
  const existing = monsterManager.getMonsterAt(x, y, L.key)
  if (existing) g.rlocMonster(existing)
  const ghost = makemon(g.rng, MONSTER_LIST.findIndex(m => m.name === 'ghost'), x, y, L, g.heroForMonsters(), g.w.turn, { noInventory: true, hostile: true })
  if (ghost) {
    ghost.name = h.player.name
    ghost.level = Math.max(1, h.player.level)
    ghost.maxHP = ghost.currentHP = Math.max(1, h.player.maxHitPoints)
    ghost.aiState = MonsterAIState.SLEEPING
    ghost.disposition = MonsterDisposition.HOSTILE
  }
  // pets go wild; nobody remembers the hero
  const monsters = monsterManager.getMonstersOnLevel(L.key)
  for (const m of monsters) {
    if (m.mtame) {
      m.mtame = 0
      m.edog = undefined
      m.disposition = MonsterDisposition.HOSTILE
    }
    m.mleashed = false
    m.ridden = false
    if (m.isshk) {
      m.isshk.bill = []
      m.isshk.following = false
    }
    for (const o of m.minvent ?? []) resetobj(o, false)
  }
  // clear all memory of the level
  for (const col of L.locs) for (const loc of col) {
    loc.seenOnce = false
    loc.memory = null
  }
  for (const t of L.traps.values()) t.tseen = false
  const all = loadAll()
  all[bonesName(g, L.id)] = {
    who: h.player.name,
    how,
    level: g.serializeLevel(L),
    monsters: monsters.map(m => g.serializeMonster(m)),
    version: 3
  }
  saveAll(all)
  return true
}

/** bones.c getbones(): a bones level for this level of this game, used up when found */
export function getbones(g: GameEngine, id: LevelId): Level | null {
  if (g.gameMode === 'explore') return null
  if (noBonesLevel(g, id)) return null
  const all = loadAll()
  const name = bonesName(g, id)
  const bones = all[name]
  if (!bones) return null
  // only once in three times do we find bones (always in debug mode)
  if (g.gameMode !== 'wizard' && g.rng.rn2(3)) return null
  delete all[name]
  saveAll(all)
  const L = g.deserializeLevel({ ...bones.level, id, depth: depthOf(g.w.dungeon, id) }, bones.version)
  for (const list of L.objects.values()) for (const o of list) resetobj(o, true)
  for (const list of L.buried.values()) for (const o of list) resetobj(o, true)
  for (const md of bones.monsters) {
    const mon = g.deserializeMonster({ ...md, id: `bones_${md.id}_${Math.random().toString(36).slice(2, 7)}`, position: { ...md.position, z: L.key } } as SavedMonster)
    if (mon) for (const o of mon.minvent ?? []) resetobj(o, true)
  }
  L.flags.bones = bones.who
  return L
}
