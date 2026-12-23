// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Game options - the parts of NetHack 3.6.7 options.c that this port uses,
 * set from the in-game `O` menu and kept in the browser's localStorage.
 */

export interface GameOptions {
  /** autopickup: pick up things you walk over */
  autopickup: boolean
  /** pickup_types: the object classes autopickup takes (empty = all) */
  pickupTypes: string
  /** pickup_thrown: autopickup what you threw, whatever its class */
  pickupThrown: boolean
  /** autoquiver: 'f' with an empty quiver fills it with something suitable */
  autoquiver: boolean
  /** confirm: ask before attacking a peaceful monster */
  confirm: boolean
  /** safe_pet: don't attack your pet by moving into it */
  safePet: boolean
  /** number_pad: the digits move the hero (and n gives a count) */
  numberPad: boolean
  /** rest_on_space: the space bar rests */
  restOnSpace: boolean
  /** showexp: experience points on the status line */
  showExp: boolean
  /** time: the turn counter on the status line */
  time: boolean
  /** color: draw the map in color */
  color: boolean
  /** legacy: the introduction at the start of a game */
  legacy: boolean
  /** checkpoint: save the game on each level change, every so often, and when the page closes */
  checkpoint: boolean
  /** web interface: draw missiles, rays and explosions as they fly (NetHack's delay_output) */
  animations: boolean
  /** web interface: on-screen controls for touch screens */
  touchControls: 'auto' | 'on' | 'off'
  /** web interface: the size of a map square */
  mapScale: 'small' | 'medium' | 'large'
  /** fruit: the name of your favorite fruit (slime molds go by it) */
  fruit: string
  /** pettype: the starting pet you'd like, if your role allows a choice */
  pettype: '' | 'cat' | 'dog' | 'horse' | 'none'
  /** dogname, catname, horsename: the starting pet's name */
  dogname: string
  catname: string
  horsename: string
  /** autodig: walking into rock with a wielded digging tool digs */
  autodig: boolean
  /** sortloot: sort object lists - full (all), loot (those without inventory letters), none */
  sortloot: 'full' | 'loot' | 'none'
  /** disclose: the end-of-game questions - i a v g c o, each y/n (ask, default), +/- (don't ask) */
  disclose: string
  /** verbose: the longer forms of some messages */
  verbose: boolean
  /** showscore: the score on the status line */
  showScore: boolean
  /** lit_corridor: corridors in view look lit */
  litCorridor: boolean
  /** hilite_pet: pets are shown highlighted */
  hilitePet: boolean
  /** menucolors: color menu lines that match the menucolor rules */
  menucolors: boolean
  /** menucolor: "regex"=color&attr rules */
  menuColorRules: string[]
  /** statushilites: how many turns a status change stays highlighted (0 = off) */
  statushilites: number
  /** hilite_status: field/behavior/color&attr rules */
  hiliteStatus: string[]
  /** perm_invent: keep the inventory showing */
  permInvent: boolean
  /** paranoid_confirmation: the questions that want "yes" rather than y */
  paranoid: string
  /** symset: the map symbols (a dat/symbols set) */
  symset: string
  /** roguesymset: the Rogue level's symbols */
  roguesymset: string
  /** tiled_map: draw the map with NetHack's tiles */
  tiledMap: boolean
}

export const DEFAULT_OPTIONS: GameOptions = {
  autopickup: true,
  pickupTypes: '$?!/="+',
  pickupThrown: true,
  autoquiver: false,
  confirm: true,
  safePet: true,
  numberPad: false,
  restOnSpace: false,
  showExp: false,
  time: true,
  color: true,
  legacy: true,
  checkpoint: true,
  animations: true,
  touchControls: 'auto',
  mapScale: 'medium',
  fruit: 'slime mold',
  pettype: '',
  dogname: '',
  catname: '',
  horsename: '',
  autodig: false,
  sortloot: 'loot',
  disclose: 'ni na nv ng nc no',
  verbose: true,
  showScore: false,
  litCorridor: false,
  hilitePet: false,
  menucolors: false,
  menuColorRules: [],
  statushilites: 0,
  hiliteStatus: [],
  permInvent: false,
  paranoid: 'pray',
  symset: 'Default',
  roguesymset: 'Default',
  tiledMap: false
}

const KEY = 'webhack-options'

export function loadOptions(): GameOptions {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null
    if (raw) return { ...DEFAULT_OPTIONS, ...JSON.parse(raw) as Partial<GameOptions> }
  } catch {
    // unreadable or blocked storage: use the defaults
  }
  return { ...DEFAULT_OPTIONS }
}

export function saveOptions(o: GameOptions): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, JSON.stringify(o))
  } catch {
    // storage may be unavailable (private windows)
  }
}

/** the boolean options in the order the `O` menu lists them */
export const BOOLEAN_OPTIONS: Array<{ key: keyof GameOptions; name: string; help: string }> = [
  { key: 'autodig', name: 'autodig', help: 'walking into rock with a digging tool digs' },
  { key: 'autopickup', name: 'autopickup', help: 'pick up things you move onto' },
  { key: 'pickupThrown', name: 'pickup_thrown', help: 'autopickup things you threw' },
  { key: 'autoquiver', name: 'autoquiver', help: "'f' fills an empty quiver with something suitable" },
  { key: 'confirm', name: 'confirm', help: 'ask before hitting peaceful monsters' },
  { key: 'hilitePet', name: 'hilite_pet', help: 'show pets highlighted' },
  { key: 'litCorridor', name: 'lit_corridor', help: 'corridors in view look lit' },
  { key: 'menucolors', name: 'menucolors', help: 'color menu lines by the menucolor rules' },
  { key: 'permInvent', name: 'perm_invent', help: 'keep the inventory showing' },
  { key: 'safePet', name: 'safe_pet', help: 'swap places with your pet instead of hitting it' },
  { key: 'numberPad', name: 'number_pad', help: 'digits move you' },
  { key: 'restOnSpace', name: 'rest_on_space', help: 'space rests' },
  { key: 'showExp', name: 'showexp', help: 'show experience points' },
  { key: 'showScore', name: 'showscore', help: 'show the score' },
  { key: 'tiledMap', name: 'tiled_map', help: "draw the map with NetHack's tiles" },
  { key: 'time', name: 'time', help: 'show the turn counter' },
  { key: 'color', name: 'color', help: 'colored map' },
  { key: 'legacy', name: 'legacy', help: 'introduction at the start of a game' },
  { key: 'checkpoint', name: 'checkpoint', help: 'save automatically as you play' },
  { key: 'verbose', name: 'verbose', help: 'longer forms of some messages' },
  { key: 'animations', name: 'animations', help: 'show missiles, rays and explosions in flight' }
]

/** color.h: NetHack's color names and indices */
export const COLOR_NAMES: Record<string, number> = {
  black: 0, red: 1, green: 2, brown: 3, blue: 4, magenta: 5, cyan: 6, gray: 7, grey: 7, 'no color': 8, nocolor: 8,
  orange: 9, 'bright green': 10, 'lightgreen': 10, yellow: 11, 'bright blue': 12, 'lightblue': 12,
  'bright magenta': 13, 'lightmagenta': 13, 'bright cyan': 14, 'lightcyan': 14, white: 15
}

/** a parsed color&attr: "red&bold" */
export interface ColorAttr {
  color?: number
  attr?: 'bold' | 'dim' | 'underline' | 'blink' | 'inverse'
}

export function parseColorAttr(s: string): ColorAttr | null {
  const out: ColorAttr = {}
  for (const part of s.split('&').map(p => p.trim().toLowerCase().replace(/-/g, ' '))) {
    if (!part || part === 'none' || part === 'normal') continue
    if (part in COLOR_NAMES) out.color = COLOR_NAMES[part]
    else if (['bold', 'dim', 'underline', 'blink', 'inverse'].includes(part)) out.attr = part as ColorAttr['attr']
    else return null
  }
  return out
}

/** options.c add_menu_coloring(): "regex"=color&attr */
export function parseMenuColor(rule: string): { re: RegExp; ca: ColorAttr } | null {
  const m = rule.match(/^\s*"(.*)"\s*=\s*(.+)$/) ?? rule.match(/^\s*([^=]+?)\s*=\s*(.+)$/)
  if (!m) return null
  let re: RegExp
  try {
    re = new RegExp(m[1])
  } catch {
    return null
  }
  const ca = parseColorAttr(m[2])
  return ca ? { re, ca } : null
}

/** botl.c: the status fields hilite_status knows */
export const STATUS_FIELDS = ['title', 'strength', 'dexterity', 'constitution', 'intelligence', 'wisdom', 'charisma', 'alignment', 'score',
  'carrying-capacity', 'gold', 'power', 'power-max', 'experience-level', 'armor-class', 'HD', 'time', 'hunger', 'hitpoints', 'hitpoints-max',
  'dungeon-level', 'experience', 'condition', 'characteristics'] as const

/** a parsed hilite_status rule: field/behavior/color&attr */
export interface StatusHilite {
  field: string
  behavior: 'always' | 'up' | 'down' | 'changed' | 'percent' | 'absolute' | 'text'
  op?: '<' | '<=' | '>' | '>=' | '='
  value?: number
  text?: string
  ca: ColorAttr
}

/** options.c parse_status_hl2(): "hitpoints/<30%/red&bold", "gold/up/yellow", "hunger/hungry/orange" */
export function parseStatusHilite(rule: string): StatusHilite | null {
  const parts = rule.split('/').map(p => p.trim())
  if (parts.length < 2) return null
  const field = parts[0].toLowerCase()
  const aliases: Record<string, string> = { hp: 'hitpoints', 'hp-max': 'hitpoints-max', pw: 'power', 'pw-max': 'power-max', ac: 'armor-class',
    xl: 'experience-level', 'experience-level': 'experience-level', exp: 'experience', dlvl: 'dungeon-level', cap: 'carrying-capacity', str: 'strength',
    dx: 'dexterity', co: 'constitution', in: 'intelligence', wi: 'wisdom', ch: 'charisma', align: 'alignment', t: 'time', conditions: 'condition' }
  const f = aliases[field] ?? field
  if (!(STATUS_FIELDS as readonly string[]).includes(f)) return null
  const ca = parseColorAttr(parts.length === 2 ? parts[1] : parts.slice(2).join('/'))
  if (parts.length === 2) return ca ? { field: f, behavior: 'always', ca } : null
  if (!ca) return null
  const b = parts[1].toLowerCase()
  if (b === 'always' || b === 'up' || b === 'down' || b === 'changed') return { field: f, behavior: b, ca }
  const m = b.match(/^(<=|>=|<|>|=)?\s*(-?\d+)(%)?$/)
  if (m) return { field: f, behavior: m[3] ? 'percent' : 'absolute', op: (m[1] ?? '=') as StatusHilite['op'], value: parseInt(m[2], 10), ca }
  return { field: f, behavior: 'text', text: b, ca }
}

/** options.c paranoia[]: the paranoid_confirmation choices */
export const PARANOID_CHOICES = ['Confirm', 'quit', 'die', 'bones', 'attack', 'wand-break', 'Were-change', 'pray', 'Remove'] as const

/** the pickup_types classes, with their symbols */
export const PICKUP_CLASSES: Array<[string, string]> = [
  ['$', 'coins'], ['"', 'amulets'], [')', 'weapons'], ['[', 'armor'], ['%', 'comestibles'], ['?', 'scrolls'],
  ['+', 'spellbooks'], ['!', 'potions'], ['=', 'rings'], ['/', 'wands'], ['(', 'tools'], ['*', 'gems and rocks']
]
