// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Game Display Component
 *
 * Renders the engine's map view (80x21 NetHack map) on a canvas through
 * the display manager (systems/displayManager.ts).
 */

import React, { useEffect, useRef, useState } from 'react'
import { displayManager } from '../../systems/displayManager'
import type { MapDisplay, MapCell } from '../../types/display'
import { Color } from '../../types/graphics'
import type { MapGlyph } from '../../game/GameEngine'
import type { EffectFrame } from '../../game/Anim'
import { GraphicsUtils } from '../../types/graphics'
import { TILE_COLUMNS } from '../../data/generated/tileData'

interface GameDisplayProps {
  map: MapGlyph[][]          // [y][x]
  cursor: { x: number; y: number }
  cellWidth?: number
  cellHeight?: number
  /** the color option: off draws everything in gray */
  color?: boolean
  /** a click or tap on map square x,y */
  onCellClick?: (x: number, y: number) => void
  /** missiles, rays and explosions to play over the map */
  effects?: { seq: number; frames: EffectFrame[] }
  /** the tiles option: draw with this tile sheet (tiles `size` pixels square), each square tileCell pixels */
  tiles?: { url: string; size: number }
  tileCell?: number
}

const COLS = 80
const ROWS = 21

/** NetHack color index -> display color (CLR_BLACK shows as dark gray, NO_COLOR as gray) */
function toColor(c: number): Color {
  if (c === 0) return Color.DARK_GRAY
  if (c === 8) return Color.GRAY
  return c as Color
}

export const GameDisplay: React.FC<GameDisplayProps> = ({ map, cursor, cellWidth = 11, cellHeight = 20, color = true, onCellClick, effects, tiles, tileCell = 16 }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const tiled = !!tiles
  /** the overlay being shown (an animation frame), drawn on top of the map */
  const [overlay, setOverlay] = useState<EffectFrame | null>(null)
  const played = useRef(0)
  const framesRef = useRef<EffectFrame[]>([])
  framesRef.current = effects?.frames ?? []
  const seq = effects?.seq ?? 0

  // play each new set of frames once, one after another
  useEffect(() => {
    if (!seq || seq === played.current) return
    played.current = seq
    let cancelled = false
    let t = 0
    const timers: number[] = []
    for (const frame of framesRef.current) {
      timers.push(window.setTimeout(() => { if (!cancelled) setOverlay(frame) }, t))
      t += frame.ms
    }
    timers.push(window.setTimeout(() => { if (!cancelled) setOverlay(null) }, t))
    return () => {
      cancelled = true
      timers.forEach(id => window.clearTimeout(id))
      setOverlay(null)
    }
  }, [seq])

  // text mode: the display manager draws the characters
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || tiled) return
    canvas.width = COLS * cellWidth
    canvas.height = ROWS * cellHeight
    displayManager.initialize({
      useColor: true,
      useBold: true,
      showPet: true,
      showInvisible: true,
      animationSpeed: 1,
      // monospace advance is ~0.6em, so this font fills the cell width
      fontSize: Math.min(Math.round(cellWidth / 0.6), cellHeight),
      tileSize: cellWidth,
      cellWidth,
      cellHeight,
      fontFamily: '"DejaVu Sans Mono", "Consolas", "Courier New", monospace',
      canvas
    })
    return () => displayManager.shutdown()
  }, [cellWidth, cellHeight, tiled])

  // the tile sheet, loaded when the tiles option picks it
  const tileUrl = tiles?.url
  const tileSize = tiles?.size ?? 16
  const [sheet, setSheet] = useState<HTMLImageElement | null>(null)
  useEffect(() => {
    if (!tileUrl) return
    let live = true
    const img = new Image()
    img.onload = () => { if (live) setSheet(img) }
    img.src = tileUrl
    return () => { live = false }
  }, [tileUrl])

  useEffect(() => {
    if (!map.length) return
    const cellAt = (x: number, y: number): MapGlyph => {
      const fx = overlay?.cells.find(c => c.x === x && c.y === y)
      return fx ? { ch: fx.ch, color: fx.color, remembered: false, tile: fx.tile } : map[y]?.[x] ?? { ch: ' ', color: 7, remembered: true }
    }
    if (tiles) {
      const canvas = canvasRef.current
      const ctx = canvas?.getContext('2d')
      if (!canvas || !ctx) return
      const ts = tileCell
      if (canvas.width !== COLS * ts) canvas.width = COLS * ts
      if (canvas.height !== ROWS * ts) canvas.height = ROWS * ts
      ctx.imageSmoothingEnabled = false
      ctx.fillStyle = '#000'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.font = `${Math.round(ts * 0.85)}px "DejaVu Sans Mono", Consolas, monospace`
      for (let y = 0; y < ROWS; y++)
        for (let x = 0; x < COLS; x++) {
          const g = cellAt(x, y)
          const px = x * ts, py = y * ts
          if (g.tile !== undefined && sheet && sheet.width === TILE_COLUMNS * tileSize) {
            ctx.drawImage(sheet, (g.tile % TILE_COLUMNS) * tileSize, Math.floor(g.tile / TILE_COLUMNS) * tileSize, tileSize, tileSize, px, py, ts, ts)
          } else if (g.ch && g.ch !== ' ') {
            // no tile for it: its character
            ctx.fillStyle = g.rgb ?? GraphicsUtils.colorToCSS(color ? toColor(g.color) : Color.GRAY)
            ctx.fillText(g.ch, px + ts / 2, py + ts / 2 + 1)
          }
          if (g.remembered) {
            ctx.fillStyle = 'rgba(0, 0, 0, 0.45)'
            ctx.fillRect(px, py, ts, ts)
          }
          // hilite_pet: a small heart, as the tile interfaces mark pets
          if (g.inverse) {
            ctx.fillStyle = '#ff3030'
            ctx.font = `${Math.max(6, Math.round(ts * 0.45))}px sans-serif`
            ctx.fillText('♥', px + ts * 0.22, py + ts * 0.25)
            ctx.font = `${Math.round(ts * 0.85)}px "DejaVu Sans Mono", Consolas, monospace`
          }
          if (x === cursor.x && y === cursor.y) {
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.7)'
            ctx.lineWidth = 1
            ctx.strokeRect(px + 0.5, py + 0.5, ts - 1, ts - 1)
          }
        }
      return
    }
    const cells: MapCell[][] = []
    for (let x = 0; x < COLS; x++) {
      const col: MapCell[] = []
      for (let y = 0; y < ROWS; y++) {
        const g = cellAt(x, y)
        const fg = color ? toColor(g.color) : Color.GRAY
        const css = color ? g.rgb : undefined
        col.push({
          glyph: 0,
          // hilite_pet: inverse video
          info: g.inverse
            ? { glyph: 0, symbol: g.ch, color: Color.BLACK, backgroundColor: fg, bold: x === cursor.x && y === cursor.y }
            : { glyph: 0, symbol: g.ch, color: fg, css, bold: x === cursor.x && y === cursor.y },
          x, y, z: 0,
          lastSeen: 0,
          explored: g.remembered,
          lit: !g.remembered,
          inSight: !g.remembered
        })
      }
      cells.push(col)
    }
    const display: MapDisplay = {
      width: COLS, height: ROWS, cells,
      playerX: cursor.x, playerY: cursor.y,
      needsRedraw: true, dirtyRegions: new Set()
    }
    displayManager.drawMap(display)
  }, [map, cursor, color, overlay, tiles, sheet, tileSize, tileCell])

  return (
    <canvas
      ref={canvasRef}
      className="game-map"
      onClick={e => {
        if (!onCellClick) return
        // the canvas may be scaled by CSS on small screens
        const r = e.currentTarget.getBoundingClientRect()
        const x = Math.floor(((e.clientX - r.left) / r.width) * COLS)
        const y = Math.floor(((e.clientY - r.top) / r.height) * ROWS)
        if (x >= 0 && x < COLS && y >= 0 && y < ROWS) onCellClick(x, y)
      }}
      aria-label="Dungeon map"
      style={{ display: 'block', background: '#000', imageRendering: 'pixelated' }}
    />
  )
}

export default GameDisplay
