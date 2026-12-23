// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Level creation for the dungeon - mklev.c makelevel():
 *   - special levels (Oracle, Big Room, Mines, Sokoban) come from the .des
 *     interpreter in SpecialLevels.ts
 *   - every other level is a random room-and-corridor level from
 *     LevelGenerator.ts, filled through the callbacks below (monsters,
 *     objects, gold, traps, special rooms, graves, statues, boxes, graffiti)
 */

import type { GameEngine } from '../GameEngine'
import { Level, TrapType, RoomType, type LevelId, type Room } from './Level'
import { generateLevel } from './LevelGenerator'
import { DungeonNum, dungeonOf, depthOf, specialAt, branchOn } from './Dungeon'
import { maketrap, mktrap, mkrollLaunch, type TrapContext } from './Traps'
import { hideunder, makemon } from '../monsters/MonsterGen'
import { monsterManager } from '../../systems/monsterManager'
import { MonsterAIState } from '../../types/gameMonster'
import { mkgoldAmount, ObjectType } from '../items/Items'
import { MONSTER_LIST } from '../../data/monsters'
import { ObjectClass } from '../../types/objects'
import { ENGRAVINGS, EPITAPHS, RUMORS_TRUE, RUMORS_FALSE } from '../../data/generated/textData'
import { makeSpecialRoom } from './SpecialRooms'
import { makemaz } from './Maze'
import { isStronghold, isInvocationLevel, inHell, medusaLevel, inQuest, questLocate } from './Dungeon'
import { buildSpecialLevel } from './SpecialLevels'
import { getbones } from './Bones'

/** Can_fall_thru(): trap doors and holes lead somewhere from here */
export function canFallThru(g: GameEngine, L: Level): boolean {
  return canDigDown(g, L) || isStronghold(g.w.dungeon, L.id)
}

/** Can_dig_down(): not on hard floors, the bottom level or the invocation level */
export function canDigDown(g: GameEngine, L: Level): boolean {
  const d = dungeonOf(g.w.dungeon, L.id)
  return !L.flags.hardfloor && L.id.dlevel < d.numLevels && !isInvocationLevel(g.w.dungeon, L.id)
}

/** engrave.c wipeout_text(): rub out some characters */
export function wipeoutText(g: GameEngine, text: string, cnt: number, rn2: (n: number) => number = n => g.rng.rn2(n)): string {
  const rubouts: Record<string, string> = {
    A: '^', B: 'Pb[', C: '(', D: '|)[', E: '|FL[_', F: '|-', G: 'C(', H: '|-', I: '|', K: '|<', L: '|_',
    M: '|', N: '|\\', O: 'C(', P: 'F', Q: 'C(', R: 'PF', T: '|', U: 'J', V: '/\\', W: 'V/\\', Z: '/',
    b: '|', d: 'c|', e: 'c', g: 'c', h: 'n', j: 'i', k: '|', l: '|', m: 'nr', n: 'r', o: 'c', q: 'c',
    w: 'v', y: 'v', ':': '.', ';': ',:', ',': '.', '=': '-', '+': '-|', '*': '+', '@': '0', '0': 'C(',
    '1': '|', '6': 'o', '7': '/', '8': '3o'
  }
  const chars = text.split('')
  const lth = chars.length
  while (lth && cnt > 0) {
    cnt--
    const nxt = rn2(lth)
    const use = rn2(4)
    const ch = chars[nxt]
    if (ch === ' ') continue
    if (use === 0) {
      chars[nxt] = '?'
      continue
    }
    if ('?.'.includes(ch)) continue
    const to = rubouts[ch]
    if (to) chars[nxt] = to[rn2(to.length)]
    else chars[nxt] = '?'
  }
  return chars.join('')
}

/** rumors.c getrumor(): a true or false rumor */
export function getrumor(g: GameEngine, truth: -1 | 0 | 1): string {
  const t = truth === 0 ? (g.rng.rn2(2) ? 1 : -1) : truth
  const list = t > 0 ? RUMORS_TRUE : RUMORS_FALSE
  return list[g.rng.rn2(list.length)]
}

/** engrave.c random_engraving() */
export function randomEngraving(g: GameEngine): string {
  const text = !g.rng.rn2(4) ? getrumor(g, 0) : ENGRAVINGS[g.rng.rn2(ENGRAVINGS.length)]
  return wipeoutText(g, text, Math.floor(text.length / 4))
}

/** Context for mktrap() on a level */
export function trapContext(g: GameEngine, L: Level): TrapContext {
  return {
    rng: g.rng,
    difficulty: L.depth,
    canFallThru: canFallThru(g, L),
    inHell: inHell(g.w.dungeon, L.id),
    rogue: !!L.flags.rogue,
    occupied: (x, y) => !!L.trapAt(x, y) || L.objectsAt(x, y).length > 0 && !!L.boulderAt(x, y),
    makeMonsterNamed: (name, x, y) => {
      const idx = MONSTER_LIST.findIndex(m => m.name === name)
      if (idx >= 0 && !monsterManager.getMonsterAt(x, y, L.key)) makemon(g.rng, idx, x, y, L, g.heroForMonsters(), g.w.turn)
    },
    placeRemains: (kind, x, y) => placeDeadAdventurer(g, L, kind, x, y),
    onCreate: t => finishTrap(g, L, t.ttyp, t.x, t.y),
    placeStatue: (x, y) => {
      // mk_trap_statue(): a statue of a random monster, which comes alive
      const statue = g.newObject(ObjectType.STATUE, false)
      statue.corpsenm = g.randomStatueMonster(L.depth)
      L.placeObject(statue, x, y)
    }
  }
}

/** Set up a freshly made trap (maketrap() specifics) */
export function finishTrap(g: GameEngine, L: Level, ttyp: TrapType, x: number, y: number): void {
  const t = L.trapAt(x, y)
  if (!t) return
  if (ttyp === TrapType.ROLLING_BOULDER_TRAP) {
    mkrollLaunch(L, t, g.rng, (bx, by) => L.placeObject(g.newObject(ObjectType.BOULDER, false), bx, by))
  }
}

/** mklev.c mktrap(): the remains of an adventurer the trap killed (shallow levels) */
function placeDeadAdventurer(g: GameEngine, L: Level, kind: TrapType, x: number, y: number): void {
  const t = L.trapAt(x, y)
  if (kind === TrapType.ROLLING_BOULDER_TRAP && t?.launch && t.launch.x === x && t.launch.y === y) return
  // the missile that did it
  const missile = kind === TrapType.ARROW_TRAP ? ObjectType.ARROW : kind === TrapType.DART_TRAP ? ObjectType.DART
    : kind === TrapType.ROCKTRAP ? ObjectType.ROCK : 0
  if (missile) {
    const o = g.newObject(missile, true)
    o.opoisoned = false
    L.placeObject(o, x, y)
  }
  // a random possession or two, always cursed
  const classes = [ObjectClass.WEAPON_CLASS, ObjectClass.TOOL_CLASS, ObjectClass.FOOD_CLASS, ObjectClass.GEM_CLASS]
  do {
    const o = g.randomObject(classes[g.rng.rn2(4)])
    o.blessed = false
    o.cursed = true
    L.placeObject(o, x, y)
  } while (!g.rng.rn2(5))
  // and the corpse
  let victim: string
  const r = g.rng.rn2(15)
  if (r === 0) victim = kind === TrapType.SLP_GAS_TRAP && !(L.depth <= 2 && g.rng.rn2(2)) ? 'human' : 'elf'
  else if (r <= 2) victim = 'dwarf'
  else if (r <= 5) victim = 'orc'
  else if (r <= 9) {
    victim = 'gnome'
    if (!g.rng.rn2(10)) {
      const candle = g.newObject(g.rng.rn2(4) ? ObjectType.TALLOW_CANDLE : ObjectType.WAX_CANDLE, true)
      candle.quan = 1
      candle.blessed = false
      candle.cursed = true
      L.placeObject(candle, x, y)
    }
  } else victim = 'human'
  const corpse = g.newObject(ObjectType.CORPSE, false)
  corpse.corpsenm = MONSTER_LIST.findIndex(m => m.name === victim)
  corpse.age = g.w.turn - 51 // died too long ago to eat
  L.placeObject(corpse, x, y)
}

/** extralev.c makerogueghost(): a sleeping ghost with a Rogue adventurer's kit */
function makeRogueGhost(g: GameEngine, L: Level): void {
  if (!L.rooms.length) return
  const room = L.rooms[g.rng.rn2(L.rooms.length)]
  const x = g.rng.rn1(room.hx - room.lx + 1, room.lx)
  const y = g.rng.rn1(room.hy - room.ly + 1, room.ly)
  const idx = MONSTER_LIST.findIndex(m => m.name === 'ghost')
  const ghost = makemon(g.rng, idx, x, y, L, g.heroForMonsters(), g.w.turn)
  if (!ghost) return
  ghost.aiState = MonsterAIState.SLEEPING
  // u_init.c roguename()
  ghost.name = g.rng.rn2(3) ? (g.rng.rn2(2) ? 'Michael Toy' : 'Kenneth Arnold') : 'Glenn Wichman'
  const put = (otyp: number, f: (o: ReturnType<GameEngine['newObject']>) => void) => {
    const o = g.newObject(otyp, false)
    o.blessed = o.cursed = false
    f(o)
    L.placeObject(o, x, y)
  }
  const maybeCurse = (o: { cursed: boolean }) => { if (g.rng.rn2(4)) o.cursed = true }
  if (g.rng.rn2(4)) put(ObjectType.FOOD_RATION, o => { o.quan = g.rng.rnd(7) })
  if (g.rng.rn2(2)) put(ObjectType.MACE, o => { o.spe = g.rng.rnd(3); maybeCurse(o) })
  else put(ObjectType.TWO_HANDED_SWORD, o => { o.spe = g.rng.rnd(5) - 2; maybeCurse(o) })
  put(ObjectType.BOW, o => { o.spe = 1; maybeCurse(o) })
  put(ObjectType.ARROW, o => { o.spe = 0; o.quan = g.rng.rn1(10, 25); maybeCurse(o) })
  if (g.rng.rn2(2)) put(ObjectType.RING_MAIL, o => { o.spe = g.rng.rn2(3); if (!g.rng.rn2(3)) o.erodeproof = true; maybeCurse(o) })
  else put(ObjectType.PLATE_MAIL, o => { o.spe = g.rng.rnd(5) - 2; if (!g.rng.rn2(3)) o.erodeproof = true; maybeCurse(o) })
  if (g.rng.rn2(2)) {
    const fake = g.newObject(ObjectType.CHEAP_PLASTIC_IMITATION_OF_THE_AMULET_OF_YENDOR, true)
    fake.known = true
    L.placeObject(fake, x, y)
  }
}

/** Create the level `id` (it must not exist yet) */
export function createLevel(g: GameEngine, id: LevelId): Level {
  const layout = g.w.dungeon
  const depth = depthOf(layout, id)
  const dinfo = dungeonOf(layout, id)
  const special = specialAt(layout, id)
  const branch = branchOn(layout, id)
  // the first level of the Dungeons of Doom has the way out
  const exit = id.dnum === DungeonNum.DOOM && id.dlevel === 1 ? { up: true, to: null } : null

  // mklev.c mklev(): a bones level left by another game, if there is one
  const bones = getbones(g, id)
  if (bones) return bones

  if (inQuest(id)) {
    // mkmaze.c makemaz(): the quest filler levels are "x-fila" above the
    // locate level and "x-filb" below it
    const code = layout.questCode ?? 'Arc'
    const name = special ?? `${code}-fil${id.dlevel < questLocate(layout).dlevel ? 'a' : 'b'}`
    const L = buildSpecialLevel(g, name, id, depth, branch ?? exit)
    if (L) return L
  }

  if (special === 'rogue') {
    const L = generateLevel(g.rng, {
      id, depth, difficulty: depth,
      upStairs: id.dlevel > 1,
      downStairs: id.dlevel < dinfo.numLevels,
      canFallThru: true,
      branch: branch ?? exit,
      rogue: true
    }, levelFillCallbacks(g))
    L.special = 'rogue'
    return L
  }

  if (special || id.dnum === DungeonNum.MINES) {
    const L = buildSpecialLevel(g, special ?? 'minefill', id, depth, branch ?? exit)
    if (L) return L
  }

  // mklev.c makelevel(): Gehennom, and most levels below Medusa, are mazes
  const medusa = medusaLevel(layout)
  if (inHell(layout, id) || (id.dnum === medusa.dnum && id.dlevel > medusa.dlevel && g.rng.rn2(5))) {
    return makemaz(g, {
      id, depth,
      upStairs: id.dlevel > 1,
      downStairs: id.dlevel < dinfo.numLevels,
      invocation: isInvocationLevel(layout, id),
      branch: branch ?? exit
    })
  }

  const L = generateLevel(g.rng, {
    id,
    depth,
    difficulty: depth,
    upStairs: id.dlevel > 1,
    downStairs: id.dlevel < dinfo.numLevels,
    canFallThru: id.dlevel < dinfo.numLevels,
    branch: branch ?? exit
  }, levelFillCallbacks(g))
  mkKnoxPortal(g, L, !!(branch ?? exit))
  return L
}

/**
 * mklev.c mk_knox_portal(): the portal to Fort Ludios goes in a vault on a
 * main dungeon level deeper than 10 and above Medusa; 2/3 of the time it
 * waits for a later level.
 */
function mkKnoxPortal(g: GameEngine, L: Level, isBranchLevel: boolean): void {
  const layout = g.w.dungeon
  const knox = layout.dungeons[DungeonNum.KNOX]
  if (!knox || knox.depthStart || isBranchLevel) return
  const vault = L.rooms.find(r => r.rtype === RoomType.VAULT)
  if (!vault) return
  if (g.rng.rn2(3) && g.gameMode !== 'wizard') return
  if (L.id.dnum !== DungeonNum.DOOM || L.depth <= 10 || L.depth >= depthOf(layout, medusaLevel(layout))) return
  knox.depthStart = L.depth + 1
  const to = { dnum: DungeonNum.KNOX, dlevel: 1 }
  layout.branches.push({ from: { ...L.id }, to, up: false, kind: 'portal' })
  L.addTrap({ ttyp: TrapType.MAGIC_PORTAL, x: vault.hx, y: vault.hy, tseen: false, dst: to })
}

/** The mklev.c fill callbacks, shared with the special-level loader */
export function levelFillCallbacks(g: GameEngine) {
  return {
    makeRogueGhost: (L: Level) => makeRogueGhost(g, L),
    makeMonster: (L: Level, x: number, y: number) => {
      if (monsterManager.getMonsterAt(x, y, L.key)) return
      const mon = makemon(g.rng, null, x, y, L, g.heroForMonsters(), g.w.turn)
      // makemon.c in_mklev: spiders and snakes get something to hide under
      if (mon && (mon.monsterClass.symbol === 's' || mon.monsterClass.symbol === 'S')) {
        L.placeObject(g.randomObject(), mon.position.x, mon.position.y)
        hideunder(L, mon)
      } else if (mon && mon.monsterClass.symbol === ';') hideunder(L, mon)
    },
    makeObject: (L: Level, x: number, y: number) => L.placeObject(g.randomObject(), x, y),
    makeGold: (L: Level, x: number, y: number, amt?: number) => {
      const existing = L.objectsAt(x, y).find(o => o.otyp === ObjectType.GOLD_PIECE)
      const amount = amt ?? mkgoldAmount(g.rng, L.depth)
      if (existing) existing.quan += amount
      else {
        const gold = g.newObject(ObjectType.GOLD_PIECE, false)
        gold.quan = amount
        L.placeObject(gold, x, y)
      }
    },
    makeTrap: (L: Level, room: Room) => {
      mktrap(L, trapContext(g, L), TrapType.NO_TRAP, room)
    },
    placeTrap: (L: Level, x: number, y: number, ttyp: TrapType) => {
      const t = maketrap(L, x, y, ttyp, g.rng)
      if (t) {
        if (ttyp !== TrapType.ROCKTRAP) t.once = true
        finishTrap(g, L, ttyp, x, y)
      }
      return t
    },
    makeSpecialRoom: (L: Level, threshold: number, stairRooms: Array<Room | null>) => makeSpecialRoom(g, L, threshold, stairRooms),
    makeGrave: (L: Level, x: number, y: number) => {
      // mkgrave(): an epitaph, sometimes buried gold and cursed objects
      const dobell = !g.rng.rn2(10)
      const text = dobell ? 'Saved by the bell!' : EPITAPHS[g.rng.rn2(EPITAPHS.length)]
      L.engravings.set(`${x},${y}`, { text, type: 'headstone' })
      const buried = []
      if (!g.rng.rn2(3)) {
        const gold = g.newObject(ObjectType.GOLD_PIECE, false)
        gold.quan = g.rng.rnd(20) + L.depth * g.rng.rnd(5)
        buried.push(gold)
      }
      for (let tryct = g.rng.rn2(5); tryct; tryct--) {
        const o = g.randomObject()
        o.cursed = true
        o.blessed = false
        buried.push(o)
      }
      if (buried.length) L.buried.set(`${x},${y}`, buried)
      if (dobell) L.placeObject(g.newObject(ObjectType.BELL, true), x, y)
    },
    makeStatue: (L: Level, x: number, y: number) => {
      // mkcorpstat(STATUE, ...): may hold the monster's possessions (spellbooks for casters)
      const statue = g.newObject(ObjectType.STATUE, true)
      statue.corpsenm = g.randomStatueMonster(L.depth)
      L.placeObject(statue, x, y)
    },
    makeBox: (L: Level, x: number, y: number) => {
      L.placeObject(g.newObject(g.rng.rn2(3) ? ObjectType.LARGE_BOX : ObjectType.CHEST, true), x, y)
    },
    makeEngraving: (L: Level, x: number, y: number, text?: string) => {
      const key = `${x},${y}`
      if (L.engravings.has(key)) return
      L.engravings.set(key, { text: text ?? randomEngraving(g), type: text ? 'dust' : 'mark' })
    },
    makeNicheObject: (L: Level, x: number, y: number, bars: boolean) => {
      if (bars && g.rng.rn2(3)) {
        // the remains of someone who got stuck (mkclass(S_HUMAN))
        const humans = MONSTER_LIST.map((m, i) => ({ m, i })).filter(e => e.m.symbol === '@' && e.m.name.startsWith('human') || e.m.name === 'elf')
        const corpse = g.newObject(ObjectType.CORPSE, false)
        corpse.corpsenm = humans.length ? humans[g.rng.rn2(humans.length)].i : 0
        L.placeObject(corpse, x, y)
      }
      if (!L.flags.noteleport) L.placeObject(g.newObject(ObjectType.SCR_TELEPORTATION, true), x, y)
      if (!g.rng.rn2(3)) L.placeObject(g.randomObject(), x, y)
    }
  }
}
