// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Field of view, after NetHack's vision rules (vision.c):
 *  - a location can be seen if there is a clear line of sight to it and it
 *    is lit, or it is adjacent to the hero;
 *  - walls of a lit room are lit too, so standing in a lit room (or its
 *    doorway) shows the whole room;
 *  - when blind, nothing but the hero's own square is seen;
 *  - from the bottom of a pit only the adjacent squares are visible;
 *  - a lit lamp or candle the hero carries lights the squares around them.
 *
 * clear_path() is approximated with a symmetric Bresenham test: a square is
 * in sight if either direction of the line is unobstructed.
 */

import { Level, COLNO, ROWNO } from './Level'

export class Vision {
  /** visible[x][y] for the current turn */
  visible: boolean[][] = []
  /** couldsee(): a clear line of sight, lit or not */
  could: boolean[][] = []

  constructor() {
    for (let x = 0; x < COLNO; x++) {
      this.visible.push(new Array<boolean>(ROWNO).fill(false))
      this.could.push(new Array<boolean>(ROWNO).fill(false))
    }
  }

  couldSee(x: number, y: number): boolean {
    return x >= 0 && x < COLNO && y >= 0 && y < ROWNO && this.could[x][y]
  }

  canSee(x: number, y: number): boolean {
    return x >= 0 && x < COLNO && y >= 0 && y < ROWNO && this.visible[x][y]
  }

  private lineClear(level: Level, x0: number, y0: number, x1: number, y1: number): boolean {
    const dx = Math.abs(x1 - x0)
    const dy = -Math.abs(y1 - y0)
    const sx = x0 < x1 ? 1 : -1
    const sy = y0 < y1 ? 1 : -1
    let err = dx + dy
    let x = x0
    let y = y0
    for (;;) {
      if (x === x1 && y === y1) return true
      if ((x !== x0 || y !== y0) && level.blocksSight(x, y)) return false
      const e2 = 2 * err
      if (e2 >= dy) {
        err += dy
        x += sx
      }
      if (e2 <= dx) {
        err += dx
        y += sy
      }
    }
  }

  private clearPath(level: Level, x0: number, y0: number, x1: number, y1: number): boolean {
    return this.lineClear(level, x0, y0, x1, y1) || this.lineClear(level, x1, y1, x0, y0)
  }

  /** vision_recalc(): recompute what the hero at (ux,uy) can see */
  recalc(level: Level, ux: number, uy: number, blind: boolean, inPit = false, lightRadius = 0, lights: Array<{ x: number; y: number; r: number }> = []): void {
    for (let x = 0; x < COLNO; x++) {
      this.visible[x].fill(false)
      this.could[x].fill(false)
    }
    // light.c do_light_sources(): squares lit by lamps, candles and glowing monsters
    const tempLit = new Set<number>()
    for (const l of lights) {
      for (let x = Math.max(1, l.x - l.r); x <= Math.min(COLNO - 1, l.x + l.r); x++)
        for (let y = Math.max(0, l.y - l.r); y <= Math.min(ROWNO - 1, l.y + l.r); y++) {
          if ((x - l.x) ** 2 + (y - l.y) ** 2 > l.r * l.r + 1) continue
          if ((x === l.x && y === l.y) || this.clearPath(level, l.x, l.y, x, y)) tempLit.add(x * ROWNO + y)
        }
    }
    this.visible[ux][uy] = true
    this.could[ux][uy] = true
    for (let x = 1; x < COLNO; x++) {
      for (let y = 0; y < ROWNO; y++) {
        const adjacent = Math.abs(x - ux) <= 1 && Math.abs(y - uy) <= 1
        const could = adjacent || (!inPit && this.clearPath(level, ux, uy, x, y))
        this.could[x][y] = could
        if (blind || !could) continue
        const litByHero = lightRadius > 0 && (x - ux) ** 2 + (y - uy) ** 2 <= lightRadius * lightRadius + 1
        if (adjacent || level.locs[x][y].lit || litByHero || tempLit.has(x * ROWNO + y)) this.visible[x][y] = true
      }
    }
  }
}
