// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * The log area, in tabs, under the command entry (the question being asked
 * or the text being typed, shown whichever tab is open):
 *   Log          the message history, newest at the top
 *   Discoveries  o_init.c dodiscovered() (what \ showed)
 *   Dungeon      dungeon.c dooverview() (what ^O showed)
 */

import React, { useEffect, useRef, useState } from 'react'
import type { DungeonOverview } from '../../game/GameEngine'

interface GameLogProps {
  /** the message history, oldest first */
  log: string[]
  /** how many of the newest entries came from the last key */
  fresh: number
  /** the question being asked, or the line being typed */
  prompt: string | null
  discoveries?: Array<{ heading: string; items: string[] }>
  dungeon?: DungeonOverview[]
  /** the deepest level reached */
  deepest?: number
}

type Tab = 'log' | 'discoveries' | 'dungeon'
const TABS: Array<[Tab, string]> = [['log', 'Log'], ['discoveries', 'Discoveries'], ['dungeon', 'Dungeon']]
const TAB_KEY = 'webhack2-log-tab'

export const GameLog: React.FC<GameLogProps> = ({ log, fresh, prompt, discoveries, dungeon, deepest }) => {
  const [tab, setTab] = useState<Tab>(() => {
    try {
      const saved = localStorage.getItem(TAB_KEY) as Tab | null
      if (saved && TABS.some(([t]) => t === saved)) return saved
    } catch {
      // storage blocked
    }
    return 'log'
  })
  const choose = (t: Tab) => {
    setTab(t)
    try { localStorage.setItem(TAB_KEY, t) } catch { /* storage blocked */ }
  }

  // a dot on the Log tab for messages that arrived while another tab was open
  const seen = useRef(log.length)
  if (tab === 'log') seen.current = log.length
  const unread = tab !== 'log' && log.length > seen.current
  useEffect(() => { if (log.length < seen.current) seen.current = log.length }, [log.length])

  return (
    <section className="game-log" aria-label="Game log">
      <div className="char-tabs" role="tablist">
        {TABS.map(([t, label]) => (
          <button key={t} role="tab" id={`log-tab-${t}`} aria-selected={tab === t} aria-controls="log-tab-body"
            className={`char-tab${tab === t ? ' active' : ''}`} onMouseDown={e => e.preventDefault()} onClick={() => choose(t)}>
            {label}{t === 'log' && unread && <span className="tab-unread" aria-label="new messages"> •</span>}
          </button>
        ))}
      </div>
      <div className={`command-entry${prompt ? ' asking' : ''}`} role="status" aria-live="polite">
        {prompt ?? <span className="command-idle">›</span>}
      </div>
      <div className="log-list" id="log-tab-body" role="tabpanel" aria-labelledby={`log-tab-${tab}`}>
        {tab === 'log' && (
          <>
            {log.length === 0 && <div className="log-entry old">Nothing has happened yet.</div>}
            {log.map((_, i) => {
              const n = log.length - 1 - i
              return <div key={n} className={`log-entry${i < fresh ? ' fresh' : ' old'}`}>{log[n]}</div>
            })}
          </>
        )}
        {tab === 'discoveries' && (
          discoveries?.length
            ? discoveries.map(sec => (
              <div key={sec.heading} className="tab-section">
                <h3 className="tab-subheading">{sec.heading}</h3>
                {sec.items.map(item => <div key={item} className="tab-item">{item}</div>)}
              </div>
            ))
            : <p className="attr-intrinsics">You haven't discovered anything yet...</p>
        )}
        {tab === 'dungeon' && deepest !== undefined && (
          <p className="tab-deepest">Deepest level reached: <strong>{deepest}</strong></p>
        )}
        {tab === 'dungeon' && dungeon?.map(d => (
          <div key={d.name} className="tab-section">
            <h3 className="tab-subheading">{d.name} <span className="char-next">levels {d.from} to {d.to}</span></h3>
            {d.levels.map(L => (
              <div key={L.depth} className={`tab-item${L.here ? ' here' : ''}`}>
                Level {L.depth}{L.here && <span className="here-mark"> ← you are here</span>}
                {L.notes.length > 0 && <span className="char-next">: {L.notes.join(', ')}</span>}
                {L.annotation && <div className="tab-note">"{L.annotation}"</div>}
              </div>
            ))}
          </div>
        ))}
      </div>
    </section>
  )
}

export default GameLog
