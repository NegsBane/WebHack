// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Combat animations - display.c tmp_at() (DISP_FLASH for missiles,
 * DISP_BEAM for rays) and explode.c's explosion display.  The engine records
 * frames while a move happens; the map plays them over the finished map.
 */

import type { GameEngine } from './GameEngine'
import type { ItemInstance } from './items/Items'
import { objDef, ObjectType } from './items/Items'
import { showsym, objClassSym, OC_SYMNAME, type Cmap } from './Symbols'
import { objectTile, zapTile, explosionTile } from './Tiles'

export interface EffectCell { x: number; y: number; ch: string; color: number; tile?: number }
/** one picture to overlay on the map, shown for ms milliseconds */
export interface EffectFrame { cells: EffectCell[]; ms: number }

/** zap.c zapcolors[]: magic missile, fire, frost, sleep, death, lightning, poison gas, acid */
const ZAP_COLORS = [12, 9, 15, 12, 0, 15, 11, 2]

/** display.c zapdir_to_glyph(): the beam's symbol for its direction */
export function zapSymbol(dx: number, dy: number): string {
  if (!dx) return showsym('vbeam')
  if (!dy) return showsym('hbeam')
  return dx === dy ? showsym('lslant') : showsym('rslant')
}

/** a thrown or fired object flying along its path (tmp_at DISP_FLASH) */
export function animMissile(g: GameEngine, path: Array<{ x: number; y: number }>, obj: ItemInstance): void {
  if (!g.options.animations || !path.length) return
  const def = objDef(obj.otyp)
  const color = g.w.knowledge.color(obj.otyp)
  const ch = obj.otyp === ObjectType.BOULDER ? objClassSym('boulder') : objClassSym(OC_SYMNAME[def.objectClass] ?? 'strange_obj')
  const tile = objectTile(obj.otyp, g.w.knowledge)
  const frames: EffectFrame[] = []
  for (const p of path) if (g.cansee(p.x, p.y)) frames.push({ cells: [{ x: p.x, y: p.y, ch, color, tile }], ms: 25 })
  g.addEffect(frames)
}

/** a ray: the beam grows square by square, then vanishes (tmp_at DISP_BEAM) */
export function animBeam(g: GameEngine, cells: Array<{ x: number; y: number; dx: number; dy: number }>, kind: number): void {
  if (!g.options.animations || !cells.length) return
  const color = ZAP_COLORS[kind % 10] ?? 12
  const shown: EffectCell[] = []
  const frames: EffectFrame[] = []
  for (const c of cells) {
    if (!g.cansee(c.x, c.y)) continue
    shown.push({ x: c.x, y: c.y, ch: zapSymbol(c.dx, c.dy), color, tile: zapTile(kind, c.dx, c.dy) })
    frames.push({ cells: [...shown], ms: 20 })
  }
  if (frames.length) frames.push({ cells: [...shown], ms: 80 })
  g.addEffect(frames)
}

/** explode.c: the 3x3 burst (S_explode1..9) in the explosion's color */
export function animExplosion(g: GameEngine, x: number, y: number, color: number): void {
  if (!g.options.animations) return
  const syms: Cmap[] = ['expl_tl', 'expl_tc', 'expl_tr', 'expl_ml', 'expl_mc', 'expl_mr', 'expl_bl', 'expl_bc', 'expl_br']
  const cells: EffectCell[] = []
  for (let j = -1; j <= 1; j++)
    for (let i = -1; i <= 1; i++) {
      if (!g.level.isOk(x + i, y + j) || !g.cansee(x + i, y + j)) continue
      const pos = (j + 1) * 3 + (i + 1)
      cells.push({ x: x + i, y: y + j, ch: showsym(syms[pos]), color, tile: explosionTile(color, pos) })
    }
  if (cells.length) g.addEffect([{ cells, ms: 150 }])
}
