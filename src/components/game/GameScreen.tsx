// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * The in-game screen: message line, map, menus/text windows and the
 * two-line status display, laid out like NetHack's tty interface, plus
 * mouse and touch input (click the map to move or travel, tap menu lines)
 * and, on touch screens, on-screen controls.
 */

import React, { useEffect, useMemo, useState } from 'react'
import type { GameEngine, GameView } from '../../game/GameEngine'
import { GameDisplay } from './GameDisplay'
import { StatusWindow } from './StatusWindow'
import { TouchControls } from './TouchControls'
import { statusWindowManager } from '../../systems/statusWindowManager'
import type { StatusLineConfig, StatusData } from '../../types/status'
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
/** tiled_map: the size of a map square for each map_size */
const TILE_CELL: Record<GameView['options']['mapScale'], number> = { small: 12, medium: 16, large: 24 }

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
  const statusConfig = useMemo<Partial<StatusLineConfig>>(() => ({ style: 'tty', showTime: opts.time, showExp: opts.showExp, showScore: opts.showScore }), [opts.time, opts.showExp, opts.showScore])
  const [touch] = useState(coarsePointer)
  const showTouch = opts.touchControls === 'on' || (opts.touchControls === 'auto' && touch)
  const [cw, ch] = CELL[opts.mapScale] ?? CELL.medium

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey) return
      // let the browser keep refresh, fullscreen, devtools, copy and paste
      if (e.key === 'F5' || e.key === 'F11' || e.key === 'F12') return
      if (e.ctrlKey && e.key === 'c') return
      if (e.key.length === 1 || GAME_KEYS.has(e.key) || e.ctrlKey) e.preventDefault()
      engine.handleKey({ key: e.key, ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [engine])

  useEffect(() => {
    const s = view.status
    if (!s) return
    statusWindowManager.updateStatus({
      name: s.name,
      rank: s.rank,
      level: s.xlvl,
      experience: s.exp,
      attributes: s.attributes,
      alignment: s.alignment as StatusData['alignment'],
      hitPoints: s.hp,
      maxHitPoints: s.maxHp,
      power: s.pw,
      maxPower: s.maxPw,
      armorClass: s.ac,
      gold: s.gold,
      dungeonLevel: `Dlvl:${s.dlvl}`,
      moves: s.turn,
      hunger: (s.hunger || 'Not Hungry') as StatusData['hunger'],
      encumbrance: (s.encumbrance || 'Unencumbered') as StatusData['encumbrance'],
      conditions: s.conditions.map(name => ({ name, display: name, severity: 'bad', temporary: true })),
      score: s.score
    })
  }, [view.status, statusConfig])

  const topLine = view.prompt ?? view.messages.join('  ')
  // the answers of a yes/no question, for buttons
  const choices = view.choices ?? null
  const overlay = view.overlay
  const isMenu = !!overlay?.lines.some(l => l.letter)

  return (
    <div className={`nethack-screen scale-${opts.mapScale}${showTouch ? ' with-touch' : ''}`}>
      <div className="message-line" role="status" aria-live="polite">
        {topLine || ' '}
      </div>
      <div className="map-row">
        <div className="map-area">
          <GameDisplay map={view.map} cursor={view.cursor} cellWidth={cw} cellHeight={ch} color={opts.color} effects={view.effects}
            tiles={opts.tiledMap} tileCell={TILE_CELL[opts.mapScale] ?? 16}
            onCellClick={(x, y) => engine.clickMap(x, y)} />
          {overlay && (
            <div className="nh-window" role="dialog" aria-label={overlay.title || 'Menu'}>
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
          )}
        </div>
        {view.permInvent && (
          <div className="perm-invent" aria-label="Inventory">
            {view.permInvent.length ? view.permInvent.map((line, i) => (
              <div key={i} className={line.heading ? 'nh-heading' : 'nh-line'} style={menuLineStyle(line.color, line.attr)}>
                {line.letter ? `${line.letter} - ` : ''}{line.text}
              </div>
            )) : <div className="nh-line">Not carrying anything.</div>}
          </div>
        )}
      </div>
      <StatusWindow config={statusConfig} className="nh-status" hilites={view.status?.hilites} />
      {showTouch
        ? <TouchControls onKey={k => engine.handleKey(k)} choices={choices} />
        : <div className="key-hint">Press <kbd>?</kbd> for commands · <kbd>O</kbd> options · <kbd>S</kbd> saves · arrows or <kbd>hjklyubn</kbd> move · click the map to travel</div>}
    </div>
  )
}

export default GameScreen
