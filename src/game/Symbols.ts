// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Map symbol sets - NetHack drawing.c defsyms[], def_oc_syms[], def_monsyms[],
 * the Rogue level's def_r_oc_syms[], and every set in dat/symbols (see
 * src/data/generated/symsetData.ts) for the `symset` and `roguesymset`
 * options.
 */

import { SYMSET_DATA, type SymsetData } from '../data/generated/symsetData'
import { COLOR_NAMES } from './Options'
import { ObjectClass } from '../types/objects'

/** an object class's S_ symbol name */
export const OC_SYMNAME: Partial<Record<ObjectClass, string>> = {
  [ObjectClass.ILLOBJ_CLASS]: 'strange_obj', [ObjectClass.WEAPON_CLASS]: 'weapon', [ObjectClass.ARMOR_CLASS]: 'armor',
  [ObjectClass.RING_CLASS]: 'ring', [ObjectClass.AMULET_CLASS]: 'amulet', [ObjectClass.TOOL_CLASS]: 'tool', [ObjectClass.FOOD_CLASS]: 'food',
  [ObjectClass.POTION_CLASS]: 'potion', [ObjectClass.SCROLL_CLASS]: 'scroll', [ObjectClass.SPBOOK_CLASS]: 'book', [ObjectClass.WAND_CLASS]: 'wand',
  [ObjectClass.COIN_CLASS]: 'coin', [ObjectClass.GEM_CLASS]: 'gem', [ObjectClass.ROCK_CLASS]: 'rock', [ObjectClass.BALL_CLASS]: 'ball',
  [ObjectClass.CHAIN_CLASS]: 'chain', [ObjectClass.VENOM_CLASS]: 'venom'
}

/** a drawing.c defsyms[] entry (S_ name without "S_") */
export type Cmap =
  | 'stone' | 'vwall' | 'hwall' | 'tlcorn' | 'trcorn' | 'blcorn' | 'brcorn' | 'crwall' | 'tuwall' | 'tdwall' | 'tlwall' | 'trwall'
  | 'ndoor' | 'vodoor' | 'hodoor' | 'vcdoor' | 'hcdoor' | 'bars' | 'tree' | 'room' | 'darkroom' | 'corr' | 'litcorr'
  | 'upstair' | 'dnstair' | 'upladder' | 'dnladder' | 'altar' | 'grave' | 'throne' | 'sink' | 'fountain' | 'pool' | 'ice' | 'lava'
  | 'vodbridge' | 'hodbridge' | 'vcdbridge' | 'hcdbridge' | 'air' | 'cloud' | 'water' | 'poisoncloud'
  | 'vbeam' | 'hbeam' | 'lslant' | 'rslant' | 'digbeam' | 'flashbeam' | 'boomleft' | 'boomright'
  | 'sw_tl' | 'sw_tc' | 'sw_tr' | 'sw_ml' | 'sw_mr' | 'sw_bl' | 'sw_bc' | 'sw_br'
  | 'expl_tl' | 'expl_tc' | 'expl_tr' | 'expl_ml' | 'expl_mc' | 'expl_mr' | 'expl_bl' | 'expl_bc' | 'expl_br'

/** defsyms[]: the default symbol and color */
export const DEFSYMS: Record<Cmap, [string, number]> = {
  stone: [' ', 8], vwall: ['|', 7], hwall: ['-', 7], tlcorn: ['-', 7], trcorn: ['-', 7], blcorn: ['-', 7], brcorn: ['-', 7],
  crwall: ['-', 7], tuwall: ['-', 7], tdwall: ['-', 7], tlwall: ['|', 7], trwall: ['|', 7],
  ndoor: ['.', 7], vodoor: ['-', 3], hodoor: ['|', 3], vcdoor: ['+', 3], hcdoor: ['+', 3], bars: ['#', 6], tree: ['#', 2],
  room: ['.', 7], darkroom: ['.', 0], corr: ['#', 7], litcorr: ['#', 7], upstair: ['<', 7], dnstair: ['>', 7],
  upladder: ['<', 3], dnladder: ['>', 3], altar: ['_', 7], grave: ['|', 15], throne: ['\\', 11], sink: ['#', 7],
  fountain: ['{', 12], pool: ['}', 4], ice: ['.', 6], lava: ['}', 1], vodbridge: ['.', 3], hodbridge: ['.', 3],
  vcdbridge: ['#', 3], hcdbridge: ['#', 3], air: [' ', 6], cloud: ['#', 7], water: ['}', 4], poisoncloud: ['#', 10],
  vbeam: ['|', 7], hbeam: ['-', 7], lslant: ['\\', 7], rslant: ['/', 7], digbeam: ['*', 15], flashbeam: ['!', 15],
  boomleft: [')', 3], boomright: ['(', 3],
  sw_tl: ['/', 2], sw_tc: ['-', 2], sw_tr: ['\\', 2], sw_ml: ['|', 2], sw_mr: ['|', 2], sw_bl: ['\\', 2], sw_bc: ['-', 2], sw_br: ['/', 2],
  expl_tl: ['/', 9], expl_tc: ['-', 9], expl_tr: ['\\', 9], expl_ml: ['|', 9], expl_mc: [' ', 9], expl_mr: ['|', 9],
  expl_bl: ['\\', 9], expl_bc: ['-', 9], expl_br: ['/', 9]
}

/** def_oc_syms[]: object class symbols by S_ name */
const OC_SYMS: Record<string, string> = {
  strange_obj: ']', weapon: ')', armor: '[', ring: '=', amulet: '"', tool: '(', food: '%', potion: '!', scroll: '?', book: '+',
  wand: '/', coin: '$', gem: '*', rock: '`', ball: '0', chain: '_', venom: '.', boulder: '0'
}
/** drawing.c def_r_oc_syms[] and init_r_symbols(): the Rogue level's own symbols */
const ROGUE_BASE: Record<string, string> = { armor: ']', amulet: ',', food: ':', coin: '*', ndoor: '+', vodoor: '+', hodoor: '+', upstair: '%', dnstair: '%' }

/** monster class letter -> its S_ name */
const MON_SYMNAMES: Record<string, string> = {
  a: 'ant', b: 'blob', c: 'cockatrice', d: 'dog', e: 'eye', f: 'feline', g: 'gremlin', h: 'humanoid', i: 'imp', j: 'jelly', k: 'kobold',
  l: 'leprechaun', m: 'mimic', n: 'nymph', o: 'orc', p: 'piercer', q: 'quadruped', r: 'rodent', s: 'spider', t: 'trapper', u: 'unicorn',
  v: 'vortex', w: 'worm', x: 'xan', y: 'light', z: 'zruty', A: 'angel', B: 'bat', C: 'centaur', D: 'dragon', E: 'elemental', F: 'fungus',
  G: 'gnome', H: 'giant', I: 'invisible', J: 'jabberwock', K: 'kop', L: 'lich', M: 'mummy', N: 'naga', O: 'ogre', P: 'pudding',
  Q: 'quantmech', R: 'rustmonst', S: 'snake', T: 'troll', U: 'umber', V: 'vampire', W: 'wraith', X: 'xorn', Y: 'yeti', Z: 'zombie',
  '@': 'human', ' ': 'ghost', "'": 'golem', '&': 'demon', ';': 'eel', ':': 'lizard', '~': 'worm_tail', ']': 'mimic_def'
}

export type SymsetName = string
const sets = new Map<string, SymsetData>(SYMSET_DATA.map(s => [s.name, s]))

/** the sets the `symset` option offers (Default first) */
export const PRIMARY_SYMSETS = ['Default', ...SYMSET_DATA.filter(s => s.restrictions !== 'rogue').map(s => s.name)]
/** the sets the `roguesymset` option offers */
export const ROGUE_SYMSETS = ['Default', ...SYMSET_DATA.filter(s => s.restrictions !== 'primary').map(s => s.name)]

let current: SymsetName = 'Default'
let rogueSet: SymsetName = 'Default'
/** the hero is on the Rogue level: its own symbols (and colors) apply */
let onRogue = false

export const setSymset = (s: SymsetName) => { current = sets.has(s) ? s : 'Default' }
export const getSymset = () => current
export const setRogueSymset = (s: SymsetName) => { rogueSet = sets.has(s) ? s : 'Default' }
export const setRogueLevel = (on: boolean) => { onRogue = on }
export const isRogueLevel = () => onRogue
/** roguesymset with Color: Yes (RogueEpyx): the Rogue level is drawn in color */
export const rogueHasColor = () => !!sets.get(rogueSet)?.color

/** showsyms[]: any S_ symbol in the current set, given its default */
export function sym(name: string, def: string): string {
  if (onRogue) return sets.get(rogueSet)?.syms[name] ?? ROGUE_BASE[name] ?? def
  return sets.get(current)?.syms[name] ?? def
}

/** the symbol of a map feature (defsyms) */
export function showsym(c: Cmap, set: SymsetName = current): string {
  if (set !== current) return sets.get(set)?.syms[c] ?? DEFSYMS[c][0]
  return sym(c, DEFSYMS[c][0])
}

/** the symbol of an object class (S_weapon...), or of a boulder */
export const objClassSym = (name: string) => sym(name, OC_SYMS[name] ?? '?')

/** the symbol of a monster class letter (S_dog...) */
export const monClassSym = (letter: string) => (MON_SYMNAMES[letter] ? sym(MON_SYMNAMES[letter], letter) : letter)

/** the symbol of a trap, by its drawing.c name ("arrow trap" -> S_arrow_trap) */
export function trapSym(name: string, def: string): string {
  const key = name === 'anti-magic field' ? 'anti_magic_trap' : name.replace(/[ -]/g, '_')
  return sym(key, def)
}

/** a G_ glyph override's color: a color index, or an "r-g-b" triple as CSS */
function glyphColor(c?: string): { color?: number; rgb?: string } {
  if (!c) return {}
  const rgb = c.match(/^(\d+)-(\d+)-(\d+)$/)
  if (rgb) return { rgb: `rgb(${rgb[1]},${rgb[2]},${rgb[3]})` }
  return c.toLowerCase() in COLOR_NAMES ? { color: COLOR_NAMES[c.toLowerCase()] } : {}
}

/**
 * mapglyph(): the symbol and color of a map feature. `region` picks the
 * per-dungeon wall glyphs (mines, gehennom, knox, sokoban); a lit corridor that
 * looks like an ordinary one is drawn white.
 */
export function cmapGlyph(c: Cmap, set: SymsetName = current, region?: string): { symbol: string; color: number; rgb?: string } {
  const symbol = showsym(c, set)
  let color = DEFSYMS[c][1]
  let rgb: string | undefined
  const data = onRogue ? undefined : sets.get(set)
  const g = (region && data?.glyphs[`${c}_${region}`]) || data?.glyphs[c]
  if (g) {
    const gc = glyphColor(g.color)
    if (gc.color !== undefined) color = gc.color
    rgb = gc.rgb
  }
  if (c === 'litcorr' && symbol === showsym('corr', set)) color = 15
  if (onRogue) color = rogueHasColor() ? rogueCmapColor(c) : 8
  return { symbol: g?.sym ?? symbol, color, ...(rgb ? { rgb } : {}) }
}

/** mapglyph() has_rogue_color: walls and doors brown, traps magenta, floors and water green */
function rogueCmapColor(c: Cmap): number {
  if (['vwall', 'hwall', 'tlcorn', 'trcorn', 'blcorn', 'brcorn', 'crwall', 'tuwall', 'tdwall', 'tlwall', 'trwall', 'ndoor', 'vodoor', 'hodoor', 'vcdoor', 'hcdoor'].includes(c)) return 3
  if (c === 'corr' || c === 'litcorr') return 7
  if (['room', 'upstair', 'dnstair', 'upladder', 'dnladder', 'altar', 'grave', 'throne', 'sink', 'fountain', 'pool', 'ice', 'lava', 'vodbridge', 'hodbridge', 'vcdbridge', 'hcdbridge', 'air', 'cloud', 'water'].includes(c)) return 2
  return 8
}
