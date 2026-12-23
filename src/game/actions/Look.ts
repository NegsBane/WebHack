// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Looking at things - a port of NetHack 3.6.7 pager.c do_look() (';' and '/'),
 * lookat(), dowhatdoes() ('&'), and cmd.c doterrain() / detect.c
 * reveal_terrain() (#terrain). Symbol explanations are drawing.c's.
 */

import type { GameEngine, MapGlyph } from '../GameEngine'
import { MonsterDisposition, type GameMonster } from '../../types/gameMonster'
import { ObjectClass } from '../../types/objects'
import { objDef, an } from '../items/Items'
import { Terrain, DoorState, isWall, type TrapType } from '../world/Level'
import { TRAP_DEFS } from '../world/Traps'
import { monsterManager } from '../../systems/monsterManager'
import { RACE_DEFINITIONS } from '../../data/roleData'
import { gasCloudAt } from '../magic/Regions'
import { A_NONE } from '../world/SpecialLevels'
import { rndmonnamCode } from '../Hallucination'

/** drawing.c def_monsyms[]: class symbol and explanation */
const MONSYMS: Array<[string, string]> = [
  ['a', 'ant or other insect'], ['b', 'blob'], ['c', 'cockatrice'], ['d', 'dog or other canine'], ['e', 'eye or sphere'],
  ['f', 'cat or other feline'], ['g', 'gremlin'], ['h', 'humanoid'], ['i', 'imp or minor demon'], ['j', 'jelly'],
  ['k', 'kobold'], ['l', 'leprechaun'], ['m', 'mimic'], ['n', 'nymph'], ['o', 'orc'], ['p', 'piercer'], ['q', 'quadruped'],
  ['r', 'rodent'], ['s', 'arachnid or centipede'], ['t', 'trapper or lurker above'], ['u', 'unicorn or horse'],
  ['v', 'vortex'], ['w', 'worm'], ['x', 'xan or other mythical/fantastic insect'], ['y', 'light'], ['z', 'zruty'],
  ['A', 'angelic being'], ['B', 'bat or bird'], ['C', 'centaur'], ['D', 'dragon'], ['E', 'elemental'], ['F', 'fungus or mold'],
  ['G', 'gnome'], ['H', 'giant humanoid'], ['J', 'jabberwock'], ['K', 'Keystone Kop'], ['L', 'lich'], ['M', 'mummy'],
  ['N', 'naga'], ['O', 'ogre'], ['P', 'pudding or ooze'], ['Q', 'quantum mechanic'], ['R', 'rust monster or disenchanter'],
  ['S', 'snake'], ['T', 'troll'], ['U', 'umber hulk'], ['V', 'vampire'], ['W', 'wraith'], ['X', 'xorn'],
  ['Y', 'apelike creature'], ['Z', 'zombie'], ['@', 'human or elf'], [' ', 'ghost'], ["'", 'golem'], ['&', 'major demon'],
  [';', 'sea monster'], [':', 'lizard'], ['~', 'long worm tail'], [']', 'mimic']
]

/** drawing.c def_oc_syms[]: object class symbol and explanation */
const OCSYMS: Array<[ObjectClass, string, string]> = [
  [ObjectClass.ILLOBJ_CLASS, ']', 'strange object'], [ObjectClass.WEAPON_CLASS, ')', 'weapon'],
  [ObjectClass.ARMOR_CLASS, '[', 'suit or piece of armor'], [ObjectClass.RING_CLASS, '=', 'ring'],
  [ObjectClass.AMULET_CLASS, '"', 'amulet'], [ObjectClass.TOOL_CLASS, '(', 'useful item (pick-axe, key, lamp...)'],
  [ObjectClass.FOOD_CLASS, '%', 'piece of food'], [ObjectClass.POTION_CLASS, '!', 'potion'], [ObjectClass.SCROLL_CLASS, '?', 'scroll'],
  [ObjectClass.SPBOOK_CLASS, '+', 'spellbook'], [ObjectClass.WAND_CLASS, '/', 'wand'], [ObjectClass.COIN_CLASS, '$', 'pile of coins'],
  [ObjectClass.GEM_CLASS, '*', 'gem or rock'], [ObjectClass.ROCK_CLASS, '`', 'boulder or statue'], [ObjectClass.BALL_CLASS, '0', 'iron ball'],
  [ObjectClass.CHAIN_CLASS, '_', 'iron chain'], [ObjectClass.VENOM_CLASS, '.', 'splash of venom']
]

/** drawing.c defsyms[] with an explanation, in order (S_stone first) */
const DEFSYMS: Array<[string, string, boolean?]> = [
  [' ', 'dark part of a room'], ['|', 'wall'], ['-', 'wall'], ['.', 'doorway'], ['-', 'open door'], ['|', 'open door'],
  ['+', 'closed door'], ['#', 'iron bars'], ['#', 'tree'], ['.', 'floor of a room'], ['.', 'dark part of a room'],
  ['#', 'corridor'], ['#', 'lit corridor'], ['<', 'staircase up'], ['>', 'staircase down'], ['<', 'ladder up'],
  ['>', 'ladder down'], ['_', 'altar'], ['|', 'grave'], ['\\', 'opulent throne'], ['#', 'sink'], ['{', 'fountain'],
  ['}', 'water'], ['.', 'ice'], ['}', 'molten lava'], ['.', 'lowered drawbridge'], ['#', 'raised drawbridge'],
  [' ', 'air'], ['#', 'cloud'], ['}', 'water'],
  ...Object.values(TRAP_DEFS).filter(t => t.name !== 'no trap').map(t => [t.symbol, t.name, t.name !== 'web' && t.name !== 'vibrating square'] as [string, string, boolean]),
  ['#', 'poison cloud'], ['?', 'valid position']
]

/** drawing.c def_warnsyms[] */
const WARNSYMS = [
  'unknown creature causing you worry', 'unknown creature causing you concern', 'unknown creature causing you anxiety',
  'unknown creature causing you disquiet', 'unknown creature causing you alarm', 'unknown creature causing you dread'
]

/** append_str(): add " or <s>" unless it's already there */
function appendStr(buf: string, s: string): number {
  return buf.includes(s) ? 0 : 1
}

const monAt = (g: GameEngine, x: number, y: number): GameMonster | undefined =>
  monsterManager.getMonstersOnLevel(g.z).find(m => m.position.x === x && m.position.y === y)

const tailAt = (g: GameEngine, x: number, y: number): GameMonster | undefined =>
  monsterManager.getMonstersOnLevel(g.z).find(m => (m.wsegs ?? []).some(s => s.x === x && s.y === y))

/** the explanation of a location's terrain: back_to_glyph()'s defsym */
function terrainExplain(g: GameEngine, x: number, y: number): string {
  const loc = g.level.at(x, y)
  switch (loc.typ) {
    case Terrain.STONE: case Terrain.SCORR: return 'stone'
    case Terrain.DOOR:
      return loc.door === DoorState.NODOOR || loc.door === DoorState.BROKEN ? 'doorway' : loc.door === DoorState.ISOPEN ? 'open door' : 'closed door'
    case Terrain.IRONBARS: return 'iron bars'
    case Terrain.TREE: return 'tree'
    case Terrain.ROOM: return 'floor of a room'
    case Terrain.CORR: return loc.lit ? 'lit corridor' : 'corridor'
    case Terrain.UPSTAIR: return 'staircase up'
    case Terrain.DNSTAIR: return 'staircase down'
    case Terrain.UPLADDER: return 'ladder up'
    case Terrain.DNLADDER: return 'ladder down'
    case Terrain.ALTAR: return 'altar'
    case Terrain.GRAVE: return 'grave'
    case Terrain.THRONE: return 'opulent throne'
    case Terrain.SINK: return 'sink'
    case Terrain.FOUNTAIN: return 'fountain'
    case Terrain.POOL: case Terrain.MOAT: case Terrain.WATER: return 'water'
    case Terrain.ICE: return 'ice'
    case Terrain.LAVAPOOL: return 'molten lava'
    case Terrain.DRAWBRIDGE_DOWN: return 'lowered drawbridge'
    case Terrain.DBWALL: return 'raised drawbridge'
    case Terrain.DRAWBRIDGE_UP:
      return loc.dbUnder === Terrain.LAVAPOOL ? 'molten lava' : loc.dbUnder === Terrain.ICE ? 'ice' : loc.dbUnder === Terrain.ROOM ? 'floor of a room' : 'water'
    case Terrain.AIR: return 'air'
    case Terrain.CLOUD: return 'cloud'
  }
  return isWall(loc.typ) || loc.typ === Terrain.SDOOR ? 'wall' : 'stone'
}

/** what the map shows at a spot, as lookat() sees it */
type Shown =
  | { kind: 'hero' }
  | { kind: 'monster'; mon: GameMonster; tail: boolean }
  | { kind: 'warning'; level: number }
  | { kind: 'object' }
  | { kind: 'trap'; name: string }
  | { kind: 'cmap'; explain: string }
  | { kind: 'unexplored' }

function shownAt(g: GameEngine, x: number, y: number): Shown {
  const L = g.level
  if (x === g.heroPos.x && y === g.heroPos.y && !g.w.hero.umimic) return { kind: 'hero' }
  const mon = monAt(g, x, y)
  if (mon && !g.canSpotMonster(mon)) {
    const wl = g.warningOf(mon)
    if (wl >= 0) return { kind: 'warning', level: wl }
  }
  if (mon && g.canSpotMonster(mon) && !mon.disguise) return { kind: 'monster', mon, tail: false }
  const tail = tailAt(g, x, y)
  if (tail && g.canSpotMonster(tail)) return { kind: 'monster', mon: tail, tail: true }
  if (g.cansee(x, y) && gasCloudAt(L, x, y)) return { kind: 'cmap', explain: 'poison cloud' }
  const loc = L.at(x, y)
  const mem = loc.memory
  if (!mem || !loc.seenOnce) return { kind: 'unexplored' }
  if (mon?.disguise) return { kind: 'object' }
  // what the hero remembers there (glyph_at())
  if (mem.glyph?.k === 'obj') return { kind: 'object' }
  if (mem.glyph?.k === 'trap') return { kind: 'trap', name: TRAP_DEFS[mem.glyph.t as TrapType].name }
  const objs = L.objectsAt(x, y)
  if (!mem.glyph && objs.length && g.objectGlyph(objs[objs.length - 1]).symbol === mem.symbol) return { kind: 'object' }
  const t = L.trapAt(x, y)
  if (!mem.glyph && t && t.tseen && TRAP_DEFS[t.ttyp].symbol === mem.symbol) return { kind: 'trap', name: TRAP_DEFS[t.ttyp].name }
  return { kind: 'cmap', explain: terrainExplain(g, x, y) }
}

/** x_monnam(ARTICLE_NONE): "little dog", "Fido", "Asidonhopo" */
function distantMonnam(g: GameEngine, mon: GameMonster): string {
  if (g.hallucinating()) return rndmonnamCode(g).name
  const n = g.monName(mon)
  return n === 'it' ? mon.monsterClass.name : n.replace(/^the /, '')
}

/** pager.c lookat(): the detail in parentheses, and how a monster is seen */
function lookat(g: GameEngine, x: number, y: number, shown: Shown): { buf: string; monbuf: string } {
  const h = g.w.hero
  const L = g.level
  switch (shown.kind) {
    case 'hero': {
      // self_lookat(): "human valkyrie called Tester"
      const form = g.heroForm()
      const race = form ? '' : `${RACE_DEFINITIONS[h.player.race].adjective} `
      const mname = form ? form.name : g.heroRoleName().toLowerCase()
      let buf = `${g.hasIntrinsic('invisible') && !g.heroBlind() ? 'invisible ' : ''}${race}${mname} called ${h.player.name}`
      const steed = h.usteed ? monsterManager.getMonster(h.usteed) : undefined
      if (steed) buf += `, mounted on ${g.yMonName(steed)}`
      return { buf, monbuf: '' }
    }
    case 'monster': {
      const mon = shown.mon
      const accurate = !g.hallucinating()
      let buf = `${shown.tail ? 'tail of a ' : ''}${mon.mtame && accurate ? 'tame ' : mon.disposition === MonsterDisposition.PEACEFUL && accurate ? 'peaceful ' : ''}${distantMonnam(g, mon)}`
      if (h.ustuck === mon.id) buf += h.uswallow ? (mon.monsterClass.flags1 & 0x00040000 /* M1_ANIMAL */ ? ', swallowing you' : ', engulfing you') : ', holding you'
      if (mon.mleashed) buf += ', leashed to you'
      const t = L.trapAt(mon.position.x, mon.position.y)
      if (mon.mtrapped && t && t.tseen) buf += `, trapped in ${an(TRAP_DEFS[t.ttyp].name)}`
      // howmonseen()
      const ways: string[] = []
      if (g.canSeeMonster(mon)) {
        ways.push('normal vision')
        if (mon.minvis) ways.push('see invisible')
      }
      if (g.detectingMonsters || (h.timeouts.detectMonsters ?? 0) > 0) ways.push('monster detection')
      else if (g.senseMonster(mon)) ways.push('telepathy')
      const monbuf = ways.length && !(ways.length === 1 && ways[0] === 'normal vision') ? ways.join(', ') : ''
      return { buf, monbuf }
    }
    case 'warning': return { buf: WARNSYMS[shown.level], monbuf: '' }
    case 'object': {
      // look_at_object()
      const objs = L.objectsAt(x, y)
      const top = objs[objs.length - 1]
      let buf = top ? g.itemName(top) : 'strange object'
      const loc = L.at(x, y)
      if (loc.typ === Terrain.STONE || loc.typ === Terrain.SCORR) buf += ' embedded in stone'
      else if (isWall(loc.typ) || loc.typ === Terrain.SDOOR) buf += ' embedded in a wall'
      else if (loc.typ === Terrain.DOOR && loc.door !== DoorState.NODOOR && loc.door !== DoorState.BROKEN && loc.door !== DoorState.ISOPEN) buf += ' embedded in a door'
      else if (loc.typ === Terrain.POOL || loc.typ === Terrain.MOAT || loc.typ === Terrain.WATER) buf += ' in water'
      else if (loc.typ === Terrain.LAVAPOOL) buf += ' in molten lava'
      return { buf, monbuf: '' }
    }
    case 'trap': return { buf: shown.name, monbuf: '' }
    case 'unexplored': return { buf: 'unexplored', monbuf: '' }
    case 'cmap': {
      const loc = L.at(x, y)
      if (loc.typ === Terrain.ALTAR) {
        const al = loc.altarAlign ?? 0
        const astral = L.special === 'astral'
        const align = astral && (x - g.heroPos.x) ** 2 + (y - g.heroPos.y) ** 2 > 2 ? 'aligned' : al === A_NONE ? 'unaligned' : al > 0 ? 'lawful' : al < 0 ? 'chaotic' : 'neutral'
        return { buf: `${align} ${loc.shrine && (astral || L.special === 'sanctum') ? 'high ' : ''}altar`, monbuf: '' }
      }
      if (shown.explain === 'doorway') return { buf: loc.door === DoorState.BROKEN ? 'broken door' : 'doorway', monbuf: '' }
      if (shown.explain === 'cloud') return { buf: L.special === 'air' ? 'cloudy area' : 'fog/vapor cloud', monbuf: '' }
      return { buf: shown.explain, monbuf: '' }
    }
  }
}

/**
 * pager.c do_screen_description(): every meaning of a symbol, then (from the
 * map) what is actually there.
 */
export function screenDescription(g: GameEngine, sym: string, at: { x: number; y: number } | null): string {
  const prefix = `${sym}        `
  let out = ''
  let found = 0
  let needToLook = false
  const add = (s: string) => {
    if (!found) out = prefix + s
    else if (appendStr(out, s)) out += ` or ${s}`
    else return
    found++
  }
  const shown = at ? shownAt(g, at.x, at.y) : null
  // monsters
  for (const [c, explain] of MONSYMS) {
    if (c !== sym) continue
    needToLook = true
    add(an(explain))
  }
  // '@' is also "you" for a hero that isn't a human or elf
  const race = g.w.hero.player.race
  if (sym === '@' && (!at || shown?.kind === 'hero') && race !== 'Human' && race !== 'Elf' && !g.heroForm()) add('you')
  // objects (venom only if the list stays short)
  let skippedVenom = false
  for (const [oc, c, explain] of OCSYMS) {
    if (c !== sym) continue
    needToLook = true
    if (at && oc === ObjectClass.VENOM_CLASS) {
      skippedVenom = true
      continue
    }
    add(an(explain))
  }
  // boulders show as '0'
  if (sym === '0') add('boulder')
  // map features ("unexplored" and "stone" are the background's other meanings)
  let hitTrap = false
  const bg: Array<[string, string, boolean?]> = sym === ' ' ? [[' ', 'unexplored'], [' ', 'stone']] : []
  for (const [c, explain, trap] of [...bg, ...DEFSYMS]) {
    if (c !== sym) continue
    const article = / of a room/.test(explain) ? 2 : explain === 'unexplored' || explain === 'stone' || explain === 'air' || explain === 'water' ? 0 : 1
    const text = article === 2 ? `the ${explain}` : article === 1 ? an(explain) : explain
    if (explain === 'vibrating square' && !(at && shown?.kind === 'trap' && shown.name === explain)) continue
    if (trap) {
      needToLook = true
      if (hitTrap) continue
      hitTrap = true
      add('a trap')
      continue
    }
    if (explain === 'altar') needToLook = true
    add(text)
  }
  // warnings
  const wl = '012345'.indexOf(sym)
  if (wl >= 0 && sym.length === 1) add(WARNSYMS[wl])
  if (skippedVenom && found < 2) add(an('splash of venom'))
  if (!found) return ''
  if (at && (found > 1 || needToLook)) {
    const { buf, monbuf } = lookat(g, at.x, at.y, shown!)
    if (buf) out += ` (${buf})`
    if (monbuf) out += ` [seen: ${monbuf}]`
  }
  return out
}

/** the symbol the map shows at a spot */
function symbolAt(g: GameEngine, x: number, y: number): string {
  const row = g.getView().map[y]
  return row?.[x]?.ch ?? ' '
}

/** look at one spot on the map */
function lookHere(g: GameEngine, p: { x: number; y: number }): void {
  const s = screenDescription(g, symbolAt(g, p.x, p.y), p)
  g.pline(s || "I've never heard of such things.")
}

/** pager.c doquickwhatis(): ';' look at one spot */
export function doquickwhatis(g: GameEngine): void {
  g.getpos(g.options.verbose ? 'Please move the cursor to an unknown object.' : 'Pick an object.', p => {
    if (p) lookHere(g, p)
  })
}

/** pager.c do_look(): '/' what is something on the map, carried, or a symbol */
export function dowhatis(g: GameEngine): void {
  const entries = [
    { letter: '/', text: 'something on the map', value: '/' },
    { letter: 'i', text: "something you're carrying", value: 'i' },
    { letter: '?', text: 'something else (by symbol or name)', value: '?' }
  ]
  g.menu('What do you want to look at:', entries, 'one', chosen => {
    if (!chosen.length) return
    switch (chosen[0].value) {
      case '/': {
        // keep picking until a ';' pick or Escape
        const pick = (prompt: string) => g.getpos(prompt, (p, key) => {
          if (!p) return
          lookHere(g, p)
          if (key !== ';' && key !== undefined) pick('Pick an object.')
        })
        pick(g.options.verbose ? 'Please move the cursor to an unknown object.' : 'Pick an object.')
        return
      }
      case 'i':
        g.getobj('look at', () => true, o => {
          if (!o) return
          // the symbol of the item's class, then its name
          const def = objDef(o.otyp)
          const oc = OCSYMS.find(([c]) => c === def.objectClass)
          g.pline(`${o.invlet}        ${an(oc ? oc[2] : 'strange object')} (${g.itemName(o)})`)
        })
        return
      case '?':
        g.getlin('Specify what? (type the word)', text => {
          if (!text || text === '\u001b') return
          const t = text === ' ' ? text : text.trim().replace(/\s+/g, ' ')
          if (!t) return
          // a whole word would be looked up in the data file
          if (t.length > 1) return g.pline("I don't have any information on those things.")
          const s = screenDescription(g, t, null)
          g.pline(s || "I've never heard of such things.")
        })
    }
  })
}

/** dat/cmdhelp: what each key does */
const CMDHELP: Array<[string, string]> = [
  ['^', 'Show the type of an adjacent trap'], ['^[', 'Cancel command'], ['^A', 'Redo the previous command'],
  ['^C', 'Quit the game'], ['^D', 'Kick something (usually a door, chest, or box)'],
  ['^E', 'Search a room (available in debug mode only)'], ['^F', 'Map the level (available in debug mode only)'],
  ['^G', 'Create a monster (available in debug mode only)'], ['^I', 'Identify all items (available in debug mode only)'],
  ['^O', 'List overview (or special levels in debug mode)'], ['^P', 'Toggle through previously displayed game messages'],
  ['^R', 'Redraw screen'], ['^T', 'Teleport around level'], ['^V', 'Go to specific level (available in debug mode only)'],
  ['^W', 'Wish (available in debug mode only)'], ['^X', 'Show your attributes (shows more in debug or explore mode)'],
  ['a', 'Apply (use) a tool'], ['A', 'Remove all armor'], ['b', 'Go southwest 1 space'],
  ['B', 'Go southwest until you are on top of something'], ['^B', 'Go southwest until something interesting is seen'],
  ['c', 'Close a door'], ['C', 'Call (name) a monster, an individual object, or a type of object'], ['d', 'Drop an item'],
  ['D', 'Drop specific item types'], ['e', 'Eat something'], ['E', 'Engrave writing on the floor'],
  ['f', 'Fire ammunition from quiver'], ['F', 'Followed by direction, fight a monster (even if you only guess one is there)'],
  ['g', 'Prefix: rush until something interesting is seen'],
  ['G', "Prefix: same as 'g', but forking of corridors is not considered interesting"],
  ['h', 'Go west 1 space (if number_pad set, display help message)'], ['H', 'Go west until you are on top of something'],
  ['^H', 'Go west until something interesting is seen'], ['i', 'Show your inventory'], ['I', 'Inventory specific item types'],
  ['j', 'Go south 1 space (or if number_pad set, jump to another location)'], ['J', 'Go south until you are on top of something'],
  ['^J', 'Go south until something interesting is seen'], ['k', 'Go north 1 space (or if number_pad set, kick something)'],
  ['K', 'Go north until you are on top of something'], ['^K', 'Go north until something interesting is seen'],
  ['l', 'Go east 1 space (or if number_pad set, loot a box on the floor)'], ['L', 'Go east until you are on top of something'],
  ['^L', 'Go east until something interesting is seen'], ['m', 'Prefix: move without picking up objects/fighting'],
  ['M', 'Prefix: move far, no pickup'], ['n', 'Go southeast 1 space (or if number_pad set, a number prefix)'],
  ['N', 'Go southeast until you are on something (if number_pad set, name an object or monster)'],
  ['^N', 'Go southeast until something interesting is seen'], ['o', 'Open a door'],
  ['O', 'Show option settings, possibly change them'], ['p', 'Pay your shopping bill'],
  ['P', 'Put on an accessory (ring, amulet, etc)'], ['q', 'Quaff (drink) something'], ['Q', 'Select ammunition for quiver'],
  ['r', 'Read a scroll or spellbook'], ['R', 'Remove an accessory (ring, amulet, etc)'], ['s', 'Search for traps and secret doors'],
  ['S', 'Save the game'], ['t', 'Throw something'], ['T', 'Take off one piece of armor'], ['u', 'Go northeast 1 space'],
  ['U', 'Go northeast until you are on top of something'], ['^U', 'Go northeast until something interesting is seen'],
  ['v', 'Show version'], ['V', 'Show long version and game history'], ['w', 'Wield (put in use) a weapon'],
  ['W', 'Wear a piece of armor'], ['x', 'Swap wielded and secondary weapons'], ['X', 'Toggle two-weapon combat'],
  ['y', 'Go northwest 1 space'], ['Y', 'Go northwest until you are on top of something'],
  ['^Y', 'Go northwest until something interesting is seen'], ['z', 'Zap a wand'], ['Z', 'Zap (cast) a spell'],
  ['<', 'Go up a staircase'], ['>', 'Go down a staircase'], ['/', 'Show what type of thing a symbol corresponds to'],
  ['?', 'Give a help message'], ['&', 'Tell what a command does'], ['!', 'Do a shell escape (only if defined)'],
  ['\\', 'Show what object types have been discovered'], ['`', 'Show discovered types for one class of objects'],
  ['_', 'Travel via a shortest-path algorithm to a point on the map'], ['.', 'Rest one move while doing nothing'],
  [' ', 'Rest one move while doing nothing (if rest_on_space option is on)'], [':', 'Look at what is on the floor'],
  [';', 'Show what type of thing a map symbol on the level corresponds to'], [',', 'Pick up things at the current location'],
  ['@', 'Toggle the pickup option on/off'], [')', 'Show the weapon currently wielded'], ['[', 'Show the armor currently worn'],
  ['=', 'Show the ring(s) currently worn'], ['"', 'Show the amulet currently worn'], ['(', 'Show the tools currently in use'],
  ['*', 'Show all equipment in use (combination of the ),[,=,",( commands)'], ['$', 'Count your gold'],
  ['+', 'List known spells'], ['#', 'Perform an extended command']
]

/** pager.c dowhatdoes(): '&' */
export function dowhatdoes(g: GameEngine): void {
  g.anyKey('What command?', (key, ctrl) => {
    if (key === 'Escape') return
    const k = ctrl ? `^${key.toUpperCase()}` : key
    const e = CMDHELP.find(([c]) => c === k)
    if (!e) return g.pline("I've never heard of such commands.")
    g.pline(`${k}${' '.repeat(Math.max(1, 8 - k.length))}${e[1]}`)
  })
}

/** cmd.c doterrain(): #terrain */
export function doterrain(g: GameEngine): void {
  const entries = [
    { text: 'known map without monsters, objects, and traps', value: 1, selected: true },
    { text: 'known map without monsters and objects', value: 2 },
    { text: 'known map without monsters', value: 3 }
  ].map((e, i) => ({ ...e, letter: 'abcd'[i] }))
  if (g.gameMode !== 'normal') entries.push({ letter: 'd', text: 'full map without monsters, objects, and traps', value: 4, selected: false })
  g.menu('View which?', entries, 'one', chosen => {
    if (!chosen.length) return
    const which = chosen[0].value as number
    revealTerrain(g, which === 4, which >= 2, which >= 3)
  })
}

/** detect.c reveal_terrain(): show the map without things in the way, until a key */
export function revealTerrain(g: GameEngine, full: boolean, keepTraps: boolean, keepObjs: boolean): void {
  const h = g.w.hero
  if ((g.hallucinating() || h.timeouts.stun || h.timeouts.confusion) && !full) {
    g.pline('You are too disoriented for this.')
    return
  }
  const L = g.level
  const def = { ch: ' ', color: 7, remembered: true }
  const rows: MapGlyph[][] = []
  for (let y = 0; y < L.locs[0].length; y++) {
    const row: MapGlyph[] = []
    for (let x = 0; x < L.locs.length; x++) {
      const loc = L.locs[x][y]
      if (full) {
        const t = g.terrainGlyphFor(L, x, y)
        row.push(loc.typ === Terrain.STONE ? def : g.mapCell(t, true))
        continue
      }
      if (!loc.seenOnce || !loc.memory) {
        row.push(def)
        continue
      }
      const trap = L.trapAt(x, y)
      let glyph = g.terrainGlyphFor(L, x, y)
      if (keepObjs) glyph = g.memorySym(loc.memory)
      else if (keepTraps && trap && trap.tseen) glyph = g.trapGlyph(trap)
      row.push(g.mapCell(glyph, true))
    }
    rows.push(row)
  }
  g.mapOverride = rows
  let what = full ? 'underlying terrain' : 'known terrain'
  if (!full && keepTraps) what += keepObjs ? ', traps' : ' and traps'
  if (!full && keepObjs) what += ' and objects'
  g.pline(`Showing ${what} only...`)
  g.getpos('Pick anything of interest.', () => {
    g.mapOverride = null
  })
}
