// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * The Inventory tab: what the hero carries, with what is in use highlighted,
 * and a right-click (or long-press) menu for each object: equip / unequip
 * (wield, wear, put on and their opposites), eat, quaff and drop.  Ctrl- or
 * Shift-click picks several objects to drop together (do.c doddrop()).
 */

import React, { useEffect, useRef, useState } from 'react'
import type { ItemAction, OverlayLine } from '../../game/GameEngine'
import { Color, GraphicsUtils } from '../../types/graphics'

interface InventoryListProps {
  inventory?: OverlayLine[]
  onAction: (id: ItemAction['id'], oids: number[]) => void
}

/** menucolors: a line's color and attribute */
function lineStyle(line: OverlayLine): React.CSSProperties | undefined {
  if (line.color === undefined && !line.attr) return undefined
  const css = line.color === undefined ? undefined : GraphicsUtils.colorToCSS(line.color === 0 ? Color.DARK_GRAY : line.color === 8 ? Color.GRAY : line.color as Color)
  if (line.attr === 'inverse') return { background: css ?? '#ccc', color: '#000' }
  return { color: css, fontWeight: line.attr === 'bold' ? 'bold' : undefined, opacity: line.attr === 'dim' ? 0.6 : undefined, textDecoration: line.attr === 'underline' ? 'underline' : undefined }
}

interface Menu { x: number; y: number; oids: number[]; actions: Array<{ id: ItemAction['id']; label: string }> }

const MENU_W = 220

export const InventoryList: React.FC<InventoryListProps> = ({ inventory, onAction }) => {
  const [selected, setSelected] = useState<number[]>([])
  const [menu, setMenu] = useState<Menu | null>(null)
  const anchor = useRef<number | null>(null)
  const press = useRef<number | undefined>(undefined)
  const menuRef = useRef<HTMLDivElement>(null)

  const items = (inventory ?? []).filter(l => !l.heading && l.oid !== undefined)
  const order = items.map(l => l.oid!)
  // forget objects that left the inventory
  const sel = selected.filter(oid => order.includes(oid))

  // Escape or a click elsewhere closes the menu
  useEffect(() => {
    if (!menu) return
    const onDown = (e: PointerEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenu(null) }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopImmediatePropagation()
      setMenu(null)
    }
    document.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [menu])

  if (!inventory?.length) return <p className="attr-intrinsics">Not carrying anything.</p>

  const click = (oid: number, e: React.MouseEvent) => {
    if (e.button !== 0) return
    if (e.shiftKey && anchor.current !== null && order.includes(anchor.current)) {
      const [a, b] = [order.indexOf(anchor.current), order.indexOf(oid)].sort((p, q) => p - q)
      setSelected(order.slice(a, b + 1))
      return
    }
    anchor.current = oid
    if (e.ctrlKey || e.metaKey) setSelected(sel.includes(oid) ? sel.filter(o => o !== oid) : [...sel, oid])
    else setSelected(sel.length === 1 && sel[0] === oid ? [] : [oid])
  }

  const openMenu = (line: OverlayLine, x: number, y: number) => {
    const oid = line.oid!
    const oids = sel.includes(oid) && sel.length > 1 ? sel : [oid]
    if (!sel.includes(oid)) setSelected([oid])
    const actions = oids.length > 1 ? [{ id: 'drop' as const, label: `Drop ${oids.length} selected` }] : line.actions ?? []
    if (!actions.length) return
    const h = actions.length * 28 + 10
    setMenu({ x: Math.min(x, window.innerWidth - MENU_W - 8), y: Math.min(y, window.innerHeight - h - 8), oids, actions })
  }

  const run = (id: ItemAction['id'], oids: number[]) => {
    setMenu(null)
    setSelected([])
    onAction(id, oids)
  }

  return (
    <div className="inventory-list" role="listbox" aria-multiselectable="true" aria-label="Inventory">
      {inventory.map((line, i) => line.heading || line.oid === undefined
        ? <div key={`h${i}`} className="nh-heading">{line.text}</div>
        : (
          <div key={`o${line.oid}`} role="option" aria-selected={sel.includes(line.oid)}
            className={`nh-line inv-item${line.inUse ? ' in-use' : ''}${sel.includes(line.oid) ? ' selected' : ''}`}
            style={lineStyle(line)} title={line.inUse ? `${line.text} (in use)` : line.text}
            onMouseDown={e => e.preventDefault()}
            onClick={e => click(line.oid!, e)}
            onContextMenu={e => { e.preventDefault(); openMenu(line, e.clientX, e.clientY) }}
            onTouchStart={e => {
              const t = e.touches[0]
              window.clearTimeout(press.current)
              press.current = window.setTimeout(() => openMenu(line, t.clientX, t.clientY), 500)
            }}
            onTouchEnd={() => window.clearTimeout(press.current)}
            onTouchMove={() => window.clearTimeout(press.current)}>
            {line.letter ? `${line.letter} - ` : ''}{line.text}
          </div>
        ))}
      {menu && (
        <div ref={menuRef} className="item-menu" role="menu" style={{ left: menu.x, top: menu.y, width: MENU_W }}>
          {menu.actions.map(a => (
            <button key={a.id} role="menuitem" onMouseDown={e => e.preventDefault()} onClick={() => run(a.id, menu.oids)}>{a.label}</button>
          ))}
        </div>
      )}
    </div>
  )
}

export default InventoryList
