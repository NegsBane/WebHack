// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Status highlighting - a port of NetHack 3.6.7 botl.c status hilites:
 * hilite_status rules (always, up/down/changed for `statushilites` turns,
 * thresholds, percentages and text matches) applied to the status fields.
 */

import { parseStatusHilite, type ColorAttr, type StatusHilite } from './Options'

/** one status field's value: a number (and its maximum), or text */
export interface FieldValue {
  num?: number
  max?: number
  text?: string
}

/** what changed recently: field -> { turn, direction } */
export type ChangeLog = Record<string, { turn: number; dir: 1 | -1 }>

/**
 * The highlights for this status line. `prev` holds the last values and is
 * updated; a field that changed is remembered in `changes` for
 * `duration` turns.
 */
export function statusHilites(rules: string[], duration: number, fields: Record<string, FieldValue>, conditions: string[],
  prev: Record<string, FieldValue>, changes: ChangeLog, turn: number): Record<string, ColorAttr> {
  const out: Record<string, ColorAttr> = {}
  // track changes even when nothing is highlighted, so turning it on later starts fresh
  for (const [f, v] of Object.entries(fields)) {
    const p = prev[f]
    if (p && (p.num !== v.num || p.text !== v.text)) {
      let dir: 1 | -1 = (v.num ?? 0) >= (p.num ?? 0) ? 1 : -1
      // armor class: lower is better
      if (f === 'armor-class') dir = dir === 1 ? -1 : 1
      changes[f] = { turn, dir }
    }
    prev[f] = { ...v }
  }
  if (duration <= 0 || !rules.length) return out
  const parsed = rules.map(parseStatusHilite).filter((r): r is StatusHilite => !!r)
  const cmp = (op: StatusHilite['op'], a: number, b: number) =>
    op === '<' ? a < b : op === '<=' ? a <= b : op === '>' ? a > b : op === '>=' ? a >= b : a === b
  for (const [f, v] of Object.entries(fields)) {
    const mine = parsed.filter(r => r.field === f)
    if (!mine.length) continue
    let pick: StatusHilite | undefined
    // a recent change wins while it lasts
    const ch = changes[f]
    if (ch && turn - ch.turn < duration) {
      pick = mine.find(r => r.behavior === (ch.dir > 0 ? 'up' : 'down')) ?? mine.find(r => r.behavior === 'changed')
    }
    if (!pick) pick = mine.find(r => r.behavior === 'percent' && v.num !== undefined && v.max && cmp(r.op, Math.floor((100 * v.num) / v.max), r.value!))
    if (!pick) pick = mine.find(r => r.behavior === 'absolute' && v.num !== undefined && cmp(r.op, v.num, r.value!))
    if (!pick) pick = mine.find(r => r.behavior === 'text' && v.text !== undefined && v.text.toLowerCase() === r.text)
    if (!pick) pick = mine.find(r => r.behavior === 'always')
    if (pick) out[f] = pick.ca
  }
  // conditions: condition/<name>/color
  for (const c of conditions) {
    const r = parsed.find(p => p.field === 'condition' && p.behavior === 'text' && p.text === c.toLowerCase()) ??
      parsed.find(p => p.field === 'condition' && p.behavior === 'always')
    if (r) out[`condition-${c}`] = r.ca
  }
  return out
}
