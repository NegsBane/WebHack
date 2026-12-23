// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Tile lookup - which picture of win/share/*.txt (src/assets/nhtiles.png)
 * shows a monster, object or map feature; tilemap.c's job. The tiles come
 * from a NetHack 3.7 tree, so a few 3.6 names are mapped to their newer ones.
 */

import { MONSTER_TILES, OBJECT_TILES, OTHER_TILES } from '../data/generated/tileData'
import { OBJECT_LIST } from '../data/generated/objectData'
import type { ObjectKnowledge } from './items/Items'
import type { Cmap } from './Symbols'

/** NetHack 3.6 monster names -> the 3.7 tile names */
const MON_ALIASES: Record<string, string> = {
  'dwarf lord': 'dwarf leader', 'dwarf king': 'dwarf ruler', 'kobold lord': 'kobold leader', 'gnome lord': 'gnome leader',
  'gnome king': 'gnome ruler', 'ogre lord': 'ogre leader', 'ogre king': 'ogre tyrant', 'vampire lord': 'vampire leader',
  'elf-lord': 'elf-noble', Elvenking: 'elven monarch', 'aligned priest': 'aligned cleric', 'high priest': 'high cleric',
  succubus: 'amorous demon', incubus: 'amorous demon', caveman: 'cave dweller', cavewoman: 'cave dweller',
  priest: 'cleric', priestess: 'cleric'
}
const OBJ_ALIASES: Record<string, string> = {
  'huge chunk of meat': 'enormous meatball', 'blinding venom': 'splash of blinding venom', 'acid venom': 'splash of acid venom'
}

/** a monster's tile (by name), its female picture if asked */
export function monsterTile(name: string, female = false): number | undefined {
  const t = MONSTER_TILES[name] ?? MONSTER_TILES[MON_ALIASES[name] ?? '']
  return t ? t[female ? 1 : 0] : undefined
}

const objByName = new Map<string, number>()
const objByLabel = new Map<string, number>()
for (const [name, desc, tile] of OBJECT_TILES) {
  if (!objByName.has(name)) objByName.set(name, tile)
  // the unnamed scroll labels and the like
  if (!desc) objByLabel.set(name, tile)
}

/** the tile of an object type as it was drawn (before any shuffling) */
function baseObjectTile(otyp: number): number | undefined {
  const d = OBJECT_LIST[otyp]
  if (!d) return undefined
  if (d.name) return objByName.get(OBJ_ALIASES[d.name] ?? d.name)
  return d.description ? objByLabel.get(d.description) : undefined
}

/**
 * o_init.c shuffle_tiles(): a shuffled object shows the picture of its
 * current appearance (the object type that looks like that by default).
 */
export function objectTile(otyp: number, k: ObjectKnowledge): number | undefined {
  const d = OBJECT_LIST[otyp]
  if (!d) return undefined
  const look = d.description ? k.appearance(otyp) : undefined
  if (look && look !== d.description) {
    const same = OBJECT_LIST.findIndex(o => o.objectClass === d.objectClass && o.description === look)
    if (same >= 0) return baseObjectTile(same)
  }
  return baseObjectTile(otyp)
}

export const otherTile = (name: string): number | undefined => OTHER_TILES[name]

const WALL_NAMES: Partial<Record<Cmap, string>> = {
  vwall: 'vertical', hwall: 'horizontal', tlcorn: 'tlcorn', trcorn: 'trcorn', blcorn: 'blcorn', brcorn: 'brcorn',
  crwall: 'cross wall', tuwall: 'tuwall', tdwall: 'tdwall', tlwall: 'tlwall', trwall: 'trwall'
}
const CMAP_NAMES: Partial<Record<Cmap, string>> = {
  stone: 'stone', ndoor: 'no door', vodoor: 'vertical open door', hodoor: 'horizontal open door', vcdoor: 'vertical closed door',
  hcdoor: 'horizontal closed door', bars: 'iron bars', tree: 'tree', room: 'floor of a room', darkroom: 'dark part of a room',
  corr: 'corridor', litcorr: 'lit corridor', upstair: 'staircase up', dnstair: 'staircase down', upladder: 'ladder up',
  dnladder: 'ladder down', grave: 'grave', throne: 'throne', sink: 'sink', fountain: 'fountain', pool: 'pool', ice: 'ice',
  lava: 'molten lava', vodbridge: 'vertical open drawbridge', hodbridge: 'horizontal open drawbridge',
  vcdbridge: 'vertical closed drawbridge', hcdbridge: 'horizontal closed drawbridge', air: 'air', cloud: 'cloud', water: 'water',
  poisoncloud: 'poison cloud', digbeam: 'dig beam', flashbeam: 'flash beam', boomleft: 'boom left', boomright: 'boom right',
  sw_tl: 'swallow top left', sw_tc: 'swallow top center', sw_tr: 'swallow top right', sw_ml: 'swallow middle left',
  sw_mr: 'swallow middle right', sw_bl: 'swallow bottom left', sw_bc: 'swallow bottom center', sw_br: 'swallow bottom right'
}

/** a map feature's tile; walls by dungeon region, altars by alignment (1, 0, -1, or A_NONE) */
export function cmapTile(c: Cmap, region?: string, altarAlign?: number): number | undefined {
  const wall = WALL_NAMES[c]
  if (wall) return OTHER_TILES[`${region ?? 'main'} walls ${wall}`] ?? OTHER_TILES[`main walls ${wall}`]
  if (c === 'altar') {
    const a = altarAlign === undefined ? 0 : altarAlign
    return OTHER_TILES[a > 0 ? 'lawful altar' : a < 0 && a > -100 ? 'chaotic altar' : a === 0 ? 'neutral altar' : 'unaligned altar']
  }
  const n = CMAP_NAMES[c]
  return n ? OTHER_TILES[n] : undefined
}

/** a trap's tile, by its name ("arrow trap", "anti-magic field") */
export const trapTile = (name: string) => OTHER_TILES[name]

/** zap.c: the ray tiles by type (magic missile ... acid) and direction (| - \ /) */
const ZAP_NAMES = ['missile', 'fire', 'frost', 'sleep', 'death', 'lightning', 'poison gas', 'acid']
export function zapTile(kind: number, dx: number, dy: number): number | undefined {
  const dir = !dx ? 0 : !dy ? 1 : dx === dy ? 2 : 3
  const k = kind % 10
  return OTHER_TILES[`${ZAP_NAMES[k] ?? 'missile'} zap ${k + 1} ${dir}`]
}

/** explode.c: the explosion tiles by kind (from the explosion's color) and square of the 3x3 */
const EXPL_KINDS: Record<number, string> = { 0: 'dark', 2: 'noxious', 3: 'muddy', 4: 'wet', 5: 'magical', 9: 'fiery', 15: 'frosty' }
const EXPL_POS = ['top left', 'top center', 'top right', 'middle left', 'middle center', 'middle right', 'bottom left', 'bottom center', 'bottom right']
export function explosionTile(color: number, pos: number): number | undefined {
  return OTHER_TILES[`explosion ${EXPL_KINDS[color] ?? 'fiery'} ${EXPL_POS[pos]}`]
}

export const warningTile = (level: number) => OTHER_TILES[`warning ${level}`]
