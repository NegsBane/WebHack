// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * The map symbols key: a collapsible panel floating at the top right of the
 * map area.  It shows the map as the tiles option draws it (characters, or
 * pictures from the chosen tile set), with the monster classes in a section
 * of their own that folds too.
 */

import React, { useState } from 'react'
import { MAP_SYMBOLS } from '../../game/help'
import { MONSYMS } from '../../game/actions/Look'
import { MONSTER_LIST } from '../../data/generated/monsterData'
import { MONSTER_TILES, OBJECT_TILES, OTHER_TILES, TILE_COLUMNS } from '../../data/generated/tileData'

interface MapSymbolsProps {
  /** the tile sheet the map is drawn with; none for characters */
  tiles?: { url: string; size: number }
  /** the hero's tile, for "you" */
  heroTile?: number
}

/** how big the pictures are in the key */
const SHOW = 24

/** a tile reference from MAP_SYMBOLS: hero, other:<name> or obj:<name> */
function tileIndex(ref: string, heroTile?: number): number | undefined {
  if (ref === 'hero') return heroTile
  const [kind, name] = [ref.slice(0, ref.indexOf(':')), ref.slice(ref.indexOf(':') + 1)]
  if (kind === 'other') return OTHER_TILES[name]
  if (kind === 'obj') return OBJECT_TILES.find(t => t[0] === name)?.[2]
  return undefined
}

/** each monster class's picture: the first monster of the class */
const CLASS_TILES = new Map<string, number>()
for (const m of MONSTER_LIST) {
  const t = MONSTER_TILES[m.name]
  if (t && !CLASS_TILES.has(m.symbol)) CLASS_TILES.set(m.symbol, t[0])
}
// ] is a mimic pretending to be a strange object
const strange = OBJECT_TILES.find(t => t[0] === 'strange object')?.[2]
if (strange !== undefined) CLASS_TILES.set(']', strange)

/** remembered open/closed state, per section */
function useFold(key: string, initial: () => boolean): [boolean, () => void] {
  const [open, setOpen] = useState(() => {
    try {
      const saved = localStorage.getItem(key)
      if (saved !== null) return saved === '1'
    } catch {
      // storage blocked: fall through
    }
    return initial()
  })
  const toggle = () => {
    setOpen(!open)
    try { localStorage.setItem(key, open ? '0' : '1') } catch { /* storage blocked */ }
  }
  return [open, toggle]
}

const Tile: React.FC<{ index: number; sheet: { url: string; size: number } }> = ({ index, sheet }) => (
  <span className="key-tile" aria-hidden="true" style={{
    width: SHOW, height: SHOW,
    backgroundImage: `url(${sheet.url})`,
    backgroundSize: `${TILE_COLUMNS * SHOW}px auto`,
    backgroundPosition: `${-(index % TILE_COLUMNS) * SHOW}px ${-Math.floor(index / TILE_COLUMNS) * SHOW}px`,
    // a 16x16 sheet scales up crisply; the larger ones scale down smoothly
    imageRendering: sheet.size < SHOW ? 'pixelated' : 'auto'
  }} />
)

export const MapSymbols: React.FC<MapSymbolsProps> = ({ tiles, heroTile }) => {
  // narrow screens: start folded so it doesn't cover the map
  const [open, toggle] = useFold('webhack2-symbols-open', () => typeof window === 'undefined' || window.innerWidth > 1100)
  const [monstersOpen, toggleMonsters] = useFold('webhack2-symbols-monsters-open', () => false)

  /** the pictures for an entry, or its symbol when there are none */
  const shown = (sym: string, refs: string[]) => {
    const found = tiles ? refs.map(r => tileIndex(r, heroTile)).filter((t): t is number => t !== undefined) : []
    return found.length && tiles
      ? <span className="key-tiles" title={sym}>{found.map((t, i) => <Tile key={i} index={t} sheet={tiles} />)}</span>
      : <span className="key-sym">{sym}</span>
  }

  return (
    <aside className={`map-symbols${open ? ' open' : ''}${tiles ? ' tiled' : ''}`} aria-label="Map symbols">
      <button className="map-symbols-toggle" aria-expanded={open} onMouseDown={e => e.preventDefault()} onClick={toggle}>
        <span>Map symbols</span><span className="chevron" aria-hidden="true">{open ? '▴' : '▾'}</span>
      </button>
      {open && (
        <div className="map-symbols-body">
          <dl className="map-symbols-list">
            {MAP_SYMBOLS.map(({ sym, what, tiles: refs }) => (
              <React.Fragment key={sym}><dt>{shown(sym, refs)}</dt><dd>{what}</dd></React.Fragment>
            ))}
          </dl>
          <button className="map-symbols-sub" aria-expanded={monstersOpen} onMouseDown={e => e.preventDefault()} onClick={toggleMonsters}>
            <span>Monsters</span><span className="chevron" aria-hidden="true">{monstersOpen ? '▴' : '▾'}</span>
          </button>
          {monstersOpen && (
            <dl className="map-symbols-list">
              {MONSYMS.map(([sym, what]) => {
                const t = CLASS_TILES.get(sym)
                return (
                  <React.Fragment key={sym}>
                    <dt>{tiles && t !== undefined ? <span className="key-tiles" title={sym}><Tile index={t} sheet={tiles} /></span> : <span className="key-sym">{sym === ' ' ? '(space)' : sym}</span>}</dt>
                    <dd>{what}</dd>
                  </React.Fragment>
                )
              })}
            </dl>
          )}
          <p className="map-symbols-note">Peaceful monsters ask before you attack them.</p>
        </div>
      )}
    </aside>
  )
}

export default MapSymbols
