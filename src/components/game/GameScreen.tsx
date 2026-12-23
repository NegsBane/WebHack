// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * The in-game screen: a title bar with the ☰ menu, the character panel
 * and game log (with the command entry) on the left, the help panel on
 * the right and, centered between them, the map with the map symbols key
 * and menus/text windows, plus mouse and touch
 * input (click the map to move or travel, tap menu lines) and, on touch
 * screens, on-screen controls.
 */

import React, { useEffect, useRef, useState } from 'react'
import type { GameEngine, GameView } from '../../game/GameEngine'
import type { Tileset } from '../../game/Options'
import tiles16Url from '../../assets/nhtiles.png'
import tiles32Url from '../../assets/nhtiles32.png'
import tiles64Url from '../../assets/nhtiles64.png'
import { GameDisplay } from './GameDisplay'
import { CharacterPanel } from './CharacterPanel'
import { CommandBar } from './CommandBar'
import { HelpPanel } from './HelpPanel'
import { GameLog } from './GameLog'
import { MapSymbols } from './MapSymbols'
import { MapTools } from './MapTools'
import { OptionsPanel } from './OptionsPanel'
import { TitleBar } from './TitleBar'
import { TouchControls } from './TouchControls'
import { Color, GraphicsUtils } from '../../types/graphics'
import './GameScreen.css'

interface GameScreenProps {
  engine: GameEngine
  view: GameView
}

/** keys the browser should not act on while playing */
const GAME_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', ' ', 'Backspace', 'Enter', 'Escape', 'Tab'])

/** map square sizes for the map_size option */
const CELL: Record<GameView['options']['mapScale'], [number, number]> = { small: [8, 15], medium: [11, 20], large: [14, 26] }
/** 16x16 tiles: the size of a map square for each map_size */
const TILE_CELL: Record<GameView['options']['mapScale'], number> = { small: 12, medium: 16, large: 24 }
/** the tiles option: each tile sheet and its tile size (32x32 and 64x64 are made by scripts/scale-tiles.mjs) */
const TILE_SHEETS: Record<Tileset, { url: string; size: number } | undefined> = {
  text: undefined,
  nh16: { url: tiles16Url, size: 16 },
  nh32: { url: tiles32Url, size: 32 },
  nh64: { url: tiles64Url, size: 64 }
}

/** menucolors: a menu line's color and attribute */
function menuLineStyle(color?: number, attr?: string): React.CSSProperties | undefined {
  if (color === undefined && !attr) return undefined
  const css = color === undefined ? undefined : GraphicsUtils.colorToCSS(color === 0 ? Color.DARK_GRAY : color === 8 ? Color.GRAY : color as Color)
  if (attr === 'inverse') return { background: css ?? '#ccc', color: '#000' }
  return { color: css, fontWeight: attr === 'bold' ? 'bold' : undefined, opacity: attr === 'dim' ? 0.6 : undefined, textDecoration: attr === 'underline' ? 'underline' : undefined }
}

/** is this mostly a touch device? */
function coarsePointer(): boolean {
  try {
    return typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(pointer: coarse)').matches
  } catch {
    return false
  }
}

export const GameScreen: React.FC<GameScreenProps> = ({ engine, view }) => {
  const opts = view.options
  const [touch] = useState(coarsePointer)
  const showTouch = opts.touchControls === 'on' || (opts.touchControls === 'auto' && touch)
  const [cw, ch] = CELL[opts.mapScale] ?? CELL.medium
  const [optionsOpen, setOptionsOpen] = useState(false)
  // the help panel on the right, shown or hidden from the title bar (remembered)
  const [helpOpen, setHelpOpen] = useState(() => {
    try { return localStorage.getItem('webhack2-help-open') !== '0' } catch { return true }
  })
  const toggleHelp = () => {
    setHelpOpen(!helpOpen)
    try { localStorage.setItem('webhack2-help-open', helpOpen ? '0' : '1') } catch { /* storage blocked */ }
  }
  const tileSheet = TILE_SHEETS[opts.tileset]
  // 32x32 and 64x64 draw at full size, in a view that follows the hero
  const follow = opts.tileset === 'nh32' || opts.tileset === 'nh64'
  const tileCell = follow ? tileSheet!.size : TILE_CELL[opts.mapScale] ?? 16

  // keep the cursor (usually the hero) away from the edges of the view
  const scrollRef = useRef<HTMLDivElement>(null)
  const { x: cx, y: cy } = view.cursor
  useEffect(() => {
    const el = scrollRef.current
    if (!el || !follow) return
    const px = (cx + 0.5) * tileCell, py = (cy + 0.5) * tileCell
    const mx = el.clientWidth / 4, my = el.clientHeight / 4
    if (px - el.scrollLeft < mx || el.scrollLeft + el.clientWidth - px < mx) el.scrollLeft = px - el.clientWidth / 2
    if (py - el.scrollTop < my || el.scrollTop + el.clientHeight - py < my) el.scrollTop = py - el.clientHeight / 2
  }, [cx, cy, follow, tileCell])

  // Escape closes the options slide-out (before the game sees it)
  useEffect(() => {
    if (!optionsOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopImmediatePropagation()
      ;(document.activeElement as HTMLElement | null)?.blur?.()
      setOptionsOpen(false)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [optionsOpen])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey) return
      // typing in a text field or a list is not a game command
      if (e.target instanceof HTMLElement && e.target.matches('input[type="text"], select, textarea')) return
      // let the browser keep refresh, fullscreen, devtools, copy and paste
      if (e.key === 'F5' || e.key === 'F11' || e.key === 'F12') return
      if (e.ctrlKey && e.key === 'c') return
      if (e.key.length === 1 || GAME_KEYS.has(e.key) || e.ctrlKey) e.preventDefault()
      engine.handleKey({ key: e.key, ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [engine])

  // the answers of a yes/no question, for buttons
  const choices = view.choices ?? null
  const overlay = view.overlay
  const isMenu = !!overlay?.lines.some(l => l.letter)
  // a menu or text window over the map; story text gets a panel at the top of the map area
  const nhWindow = overlay && (
    <div className={`nh-window${overlay.story ? ' story-panel' : ''}`} role="dialog" aria-label={overlay.title || 'Menu'}>
      {overlay.title && <div className="nh-window-title">{overlay.title}</div>}
      <div className="nh-window-body">
        {overlay.lines.map((line, i) => (
          <div key={i}
            className={`${line.heading ? 'nh-heading' : line.selected ? 'nh-line selected' : 'nh-line'}${line.letter ? ' pickable' : ''}`}
            style={menuLineStyle(line.color, line.attr)}
            onClick={line.letter ? () => engine.handleKey({ key: line.letter! }) : undefined}>
            {line.letter ? `${line.letter} ${line.selected ? '+' : '-'} ` : line.heading ? '' : '    '}
            {line.text}
          </div>
        ))}
      </div>
      {overlay.footer && (
        <div className="nh-window-footer pickable" onClick={() => engine.handleKey({ key: isMenu ? 'Enter' : ' ' })}>
          {overlay.footer}
        </div>
      )}
    </div>
  )

  return (
    <div className={`nethack-screen scale-${opts.mapScale}${showTouch ? ' with-touch' : ''}${follow ? ' big-tiles' : ''}${helpOpen ? '' : ' help-hidden'}`}>
      <TitleBar greeting={view.greeting} onOptions={() => setOptionsOpen(true)} onSave={() => engine.requestSave()}
        onVersion={() => engine.runExtended('version')} onQuit={() => engine.runExtended('quit')}
        helpOpen={helpOpen} onToggleHelp={toggleHelp} />
      <div className="game-body">
        <aside className="side-panel left-panel">
          {view.status && <CharacterPanel status={view.status} options={opts} inventory={view.inventory} onItemAction={(id, oids) => engine.inventoryAction(id, oids)} attributes={view.attributes} conditions={view.conditions} spells={view.spells} />}
          <GameLog log={view.log ?? []} fresh={view.messages.length} prompt={view.prompt} discoveries={view.discoveries} dungeon={view.dungeon} deepest={view.deepest} />
        </aside>
        <main className="center-column">
          <div className="center-pane">
            {overlay?.story && nhWindow}
            <MapTools onWhatIs={() => engine.runCommand('whatis')} onTerrain={() => engine.runExtended('terrain')} />
            <MapSymbols tiles={tileSheet} heroTile={view.heroTile} />
            <div className="map-stack">
              <div className="map-area">
                <div className="map-scroll" ref={scrollRef}>
                  <GameDisplay map={view.map} cursor={view.cursor} cellWidth={cw} cellHeight={ch} color={opts.color} effects={view.effects}
                    tiles={tileSheet} tileCell={tileCell}
                    onCellClick={(x, y) => engine.clickMap(x, y)} />
                </div>
                {overlay && !overlay.story && nhWindow}
              </div>
              {showTouch && <TouchControls onKey={k => engine.handleKey(k)} choices={choices} prompting={!!view.prompt} onSearch={() => engine.runCommand('search')} />}
            </div>
          </div>
          <CommandBar onCommand={id => engine.runCommand(id)} onExtended={id => engine.runExtended(id)} active={{ twoweapon: !!view.twoWeapon }} wizard={view.wizard} />
        </main>
        {helpOpen && (
          <aside className="side-panel right-panel">
            <HelpPanel />
          </aside>
        )}
        <OptionsPanel engine={engine} options={opts} open={optionsOpen} onClose={() => setOptionsOpen(false)} />
      </div>
    </div>
  )
}

export default GameScreen
