// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/** The help side panel: a condensed dat/cmdhelp + dat/hh */
export interface HelpSection {
  title: string
  /** preformatted lines, e.g. the movement compass */
  pre?: string[]
  /** [keys, what they do] */
  keys?: Array<[string, string]>
  /** plain notes */
  text?: string[]
}

export const HELP_SECTIONS: HelpSection[] = [
  {
    title: 'Movement',
    pre: [
      'y k u   Arrow keys and',
      ' \\|/    Home/PgUp/End/PgDn',
      'h-.-l   also move.',
      ' /|\\',
      'b j n'
    ],
    text: [
      'Shift + direction rushes until something interesting happens. A number before a direction moves that many squares (5l walks five squares east).',
      'Click or tap the map to step or travel there; click yourself to search.'
    ]
  },
  {
    title: 'Inventory',
    text: [
      'Right-click (or long-press) an item in the Inventory tab to equip or unequip it (wield, wear, put on), eat it, quaff it or drop it.',
      'Ctrl-click or Shift-click several items, then right-click, to drop them together.'
    ]
  },
  {
    title: 'Commands',
    text: [
      'The commands are the icons under the map; hover over one (or focus it) to see what it does. They are grouped: Basics, Fight, Items, Magic & gods, Traps & containers, Around you and Character.'
    ]
  }
]

/**
 * the floating map symbols panel: the symbol, what it is, and the tiles it
 * stands for (`hero`, `other:<other.txt name>` or `obj:<object name>`)
 */
export const MAP_SYMBOLS: Array<{ sym: string; what: string; tiles: string[] }> = [
  { sym: '@', what: 'you', tiles: ['hero'] },
  { sym: '- |', what: 'walls', tiles: ['other:main walls horizontal', 'other:main walls vertical'] },
  { sym: '.', what: 'floor', tiles: ['other:floor of a room'] },
  { sym: '#', what: 'corridor, sink, tree or drawbridge', tiles: ['other:corridor', 'other:sink', 'other:tree', 'other:vertical closed drawbridge'] },
  { sym: '+', what: 'door or spellbook', tiles: ['other:vertical closed door', 'obj:force bolt'] },
  { sym: '< >', what: 'stairs or ladders', tiles: ['other:staircase up', 'other:staircase down', 'other:ladder up', 'other:ladder down'] },
  { sym: '{', what: 'fountain', tiles: ['other:fountain'] },
  { sym: '_', what: 'altar', tiles: ['other:neutral altar'] },
  { sym: '\\', what: 'throne', tiles: ['other:throne'] },
  { sym: '}', what: 'water', tiles: ['other:pool'] },
  { sym: '~', what: 'vibrating square', tiles: ['other:vibrating square'] },
  { sym: '^', what: 'trap', tiles: ['other:arrow trap', 'other:bear trap'] },
  { sym: '"', what: 'web or amulet', tiles: ['other:web', 'obj:amulet of ESP'] },
  { sym: '0', what: 'boulder', tiles: ['obj:boulder'] },
  { sym: ')', what: 'weapon', tiles: ['obj:long sword'] },
  { sym: '[', what: 'armor', tiles: ['obj:plate mail'] },
  { sym: '%', what: 'food', tiles: ['obj:apple'] },
  { sym: '?', what: 'scroll', tiles: ['obj:enchant weapon'] },
  { sym: '!', what: 'potion', tiles: ['obj:water'] },
  { sym: '/', what: 'wand', tiles: ['obj:wishing'] },
  { sym: '=', what: 'ring', tiles: ['obj:adornment'] },
  { sym: '(', what: 'tool', tiles: ['obj:pick-axe'] },
  { sym: '*', what: 'gem or rock', tiles: ['obj:ruby', 'obj:rock'] },
  { sym: '$', what: 'gold', tiles: ['obj:gold piece'] }
]
