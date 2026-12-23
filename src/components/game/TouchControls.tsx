/**
 * On-screen controls for phones and tablets: a direction pad, Run and
 * Ctrl toggles, Esc and Enter, and a button that opens the device keyboard
 * for typing names and answers (the commands are on the command bar).  The
 * buttons send the keys the keyboard would; the pad's centre searches (or
 * means "here" when the game is asking).
 */

import React, { useRef, useState } from 'react'
import type { KeyInput } from '../../game/GameEngine'

interface TouchControlsProps {
  onKey: (input: KeyInput) => void
  /** the answers of a yes/no question being asked, e.g. "ynq" */
  choices?: string | null
  /** a question is waiting (the pad's centre then means "here / yourself" rather than search) */
  prompting?: boolean
  /** the pad's centre when nothing is being asked: search (the command bar's Search) */
  onSearch: () => void
}

const PAD: Array<Array<[string, string]>> = [
  [['y', '↖'], ['k', '↑'], ['u', '↗']],
  [['h', '←'], ['s', '·'], ['l', '→']],
  [['b', '↙'], ['j', '↓'], ['n', '↘']]
]

export const TouchControls: React.FC<TouchControlsProps> = ({ onKey, choices, prompting, onSearch }) => {
  const [run, setRun] = useState(false)
  const [ctrl, setCtrl] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const send = (key: string, isDirection = false) => {
    const k = isDirection && run && key !== 's' ? key.toUpperCase() : key
    onKey({ key: k, ctrl })
    if (ctrl) setCtrl(false)
  }

  return (
    <div className="touch-controls" onContextMenu={e => e.preventDefault()}>
      {choices && (
        <div className="touch-answers">
          {choices.split('').map(c => (
            <button key={c} className="touch-btn answer" onClick={() => onKey({ key: c })}>{c}</button>
          ))}
        </div>
      )}
      <div className="touch-row">
        <div className="touch-pad" role="group" aria-label="Directions">
          {PAD.flat().map(([key, label]) => (
            <button key={key} className="touch-btn pad" aria-label={key === 's' ? 'search, or here' : `move ${key}`}
              onClick={() => (key === 's' && !prompting ? onSearch() : send(key, true))}>{label}</button>
          ))}
        </div>
      </div>
      <div className="touch-row touch-mods">
        <button className={`touch-btn wide${run ? ' on' : ''}`} aria-pressed={run} onClick={() => setRun(!run)}>Run</button>
        <button className={`touch-btn wide${ctrl ? ' on' : ''}`} aria-pressed={ctrl} onClick={() => setCtrl(!ctrl)}>Ctrl</button>
        <button className="touch-btn wide" onClick={() => onKey({ key: 'Escape' })}>Esc</button>
        <button className="touch-btn wide" onClick={() => onKey({ key: 'Enter' })}>Enter</button>
        <button className="touch-btn wide" aria-label="keyboard" onClick={() => inputRef.current?.focus()}>⌨</button>
      </div>
      {/* the device keyboard types into this; each character goes to the game */}
      <input
        ref={inputRef}
        className="touch-keyboard-input"
        aria-label="Type keys"
        autoCapitalize="off"
        autoCorrect="off"
        autoComplete="off"
        spellCheck={false}
        value=""
        onKeyDown={e => {
          e.stopPropagation()
          if (e.key === 'Enter' || e.key === 'Backspace' || e.key === 'Escape') {
            e.preventDefault()
            onKey({ key: e.key })
          }
        }}
        onChange={e => {
          for (const ch of e.target.value) onKey({ key: ch })
        }}
      />
    </div>
  )
}

export default TouchControls
