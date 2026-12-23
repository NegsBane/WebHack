/**
 * On-screen controls for phones and tablets: a direction pad, the common
 * commands, Run and Ctrl toggles, and a button that opens the device
 * keyboard for typing names and extended commands.  Every button sends
 * the same key the keyboard would.
 */

import React, { useRef, useState } from 'react'
import type { KeyInput } from '../../game/GameEngine'

interface TouchControlsProps {
  onKey: (input: KeyInput) => void
  /** the answers of a yes/no question being asked, e.g. "ynq" */
  choices?: string | null
}

const PAD: Array<Array<[string, string]>> = [
  [['y', '↖'], ['k', '↑'], ['u', '↗']],
  [['h', '←'], ['s', '·'], ['l', '→']],
  [['b', '↙'], ['j', '↓'], ['n', '↘']]
]

/** [key, label, title] */
const COMMANDS: Array<[string, string, string]> = [
  ['<', '<', 'go up'], ['>', '>', 'go down'], [',', ',', 'pick up'], ['i', 'i', 'inventory'],
  ['e', 'e', 'eat'], ['q', 'q', 'quaff'], ['r', 'r', 'read'], ['w', 'w', 'wield'],
  ['W', 'W', 'wear'], ['T', 'T', 'take off'], ['a', 'a', 'apply'], ['z', 'z', 'zap'],
  ['Z', 'Z', 'cast'], ['t', 't', 'throw'], ['f', 'f', 'fire'], ['d', 'd', 'drop'],
  ['o', 'o', 'open'], [':', ':', 'look'], ['#', '#', 'extended command'], ['?', '?', 'help']
]

export const TouchControls: React.FC<TouchControlsProps> = ({ onKey, choices }) => {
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
            <button key={key} className="touch-btn pad" aria-label={key === 's' ? 'search' : `move ${key}`} onClick={() => send(key, true)}>{label}</button>
          ))}
        </div>
        <div className="touch-commands" role="group" aria-label="Commands">
          {COMMANDS.map(([key, label, title]) => (
            <button key={key} className="touch-btn" title={title} aria-label={title} onClick={() => send(key)}>{label}</button>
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
