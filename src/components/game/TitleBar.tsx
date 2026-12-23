// SPDX-License-Identifier: NGPL

/** The title bar along the top: the ☰ menu (Options, Save, Version, Quit), the welcome greeting, and the help panel's show/hide button */

import React, { useEffect, useRef, useState } from 'react'

interface TitleBarProps {
  /** the welcome (or welcome back) greeting */
  greeting?: string | null
  onOptions: () => void
  onSave: () => void
  /** #version and #quit, from the menu */
  onVersion: () => void
  onQuit: () => void
  /** the help panel on the right is showing; the button at the right end shows or hides it */
  helpOpen: boolean
  onToggleHelp: () => void
}

export const TitleBar: React.FC<TitleBarProps> = ({ greeting, onOptions, onSave, onVersion, onQuit, helpOpen, onToggleHelp }) => {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  // a click elsewhere or Escape closes the menu
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // keep the Escape from the game
      e.stopImmediatePropagation()
      setOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  const pick = (run: () => void) => () => {
    setOpen(false)
    run()
  }
  // buttons don't take focus, so the keyboard stays with the game
  const noFocus = (e: React.MouseEvent) => e.preventDefault()

  return (
    <header className="title-bar">
      <div className="title-menu" ref={ref}>
        <button className="hamburger" aria-label="Menu" aria-haspopup="menu" aria-expanded={open}
          onMouseDown={noFocus} onClick={() => setOpen(!open)}>
          <span /><span /><span />
        </button>
        {open && (
          <div className="title-menu-list" role="menu">
            <button role="menuitem" onMouseDown={noFocus} onClick={pick(onOptions)}>Options</button>
            <button role="menuitem" onMouseDown={noFocus} onClick={pick(onSave)}>Save</button>
            <button role="menuitem" onMouseDown={noFocus} onClick={pick(onVersion)}>Version</button>
            <div className="title-menu-sep" role="separator" />
            <button role="menuitem" className="danger" onMouseDown={noFocus} onClick={pick(onQuit)}>Quit</button>
          </div>
        )}
      </div>
      <span className="title-name">WebHack</span>
      {greeting && <span className="title-greeting">{greeting}</span>}
      <button className={`title-toggle${helpOpen ? ' on' : ''}`} aria-pressed={helpOpen} aria-label={helpOpen ? 'Hide the help panel' : 'Show the help panel'}
        title={helpOpen ? 'Hide the help panel' : 'Show the help panel'} onMouseDown={noFocus} onClick={onToggleHelp}>
        {/* a window with a side panel */}
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="4" width="18" height="16" rx="2" /><path d="M15 4v16M17.5 8.5h1M17.5 12h1M17.5 15.5h1" />
        </svg>
        <span className="title-toggle-label">Help</span>
      </button>
    </header>
  )
}

export default TitleBar
