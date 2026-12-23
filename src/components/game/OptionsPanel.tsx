// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * The options slide-out (options.c doset as a form): it slides in from
 * the right over the help panel; changes apply at once.
 */

import React, { useEffect, useState } from 'react'
import type { GameEngine } from '../../game/GameEngine'
import { BOOLEAN_OPTIONS, PARANOID_CHOICES, PICKUP_CLASSES, type GameOptions } from '../../game/Options'
import { PRIMARY_SYMSETS, ROGUE_SYMSETS } from '../../game/Symbols'
import { SYMSET_DATA } from '../../data/generated/symsetData'

type TextKey = Parameters<GameEngine['setOptionText']>[0]

interface OptionsPanelProps {
  engine: GameEngine
  options: GameOptions
  open: boolean
  onClose: () => void
}

const symsetLabel = (s: string) => {
  const d = SYMSET_DATA.find(x => x.name === s)?.description
  return d ? `${s} - ${d}` : s
}

/** a select that hands the keyboard back to the game once a choice is made */
function Choice<T extends string>({ label, value, choices, onChange }: { label: string; value: T; choices: Array<[T, string]>; onChange: (v: T) => void }) {
  return (
    <label className="opt-row">
      <span className="opt-name">{label}</span>
      <select value={value} onChange={e => { onChange(e.target.value as T); e.target.blur() }}>
        {choices.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
      </select>
    </label>
  )
}

/** a text option, set on Enter or when the field loses focus */
function TextOption({ engine, label, optKey, value, hint, clearAfter = false }: { engine: GameEngine; label: string; optKey: TextKey; value: string; hint?: string; clearAfter?: boolean }) {
  const [text, setText] = useState(value)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { if (!clearAfter) setText(value) }, [value, clearAfter])
  const commit = () => {
    if (!clearAfter && text === value) return
    if (clearAfter && !text.trim()) return
    const err = engine.setOptionText(optKey, text)
    setError(err)
    if (!err && clearAfter) setText('')
  }
  return (
    <label className="opt-row opt-text">
      <span className="opt-name">{label}</span>
      <input type="text" value={text} placeholder={hint} spellCheck={false}
        onChange={e => { setText(e.target.value); setError(null) }}
        onBlur={commit}
        onKeyDown={e => { if (e.key === 'Enter') { commit(); if (!clearAfter) e.currentTarget.blur() } }} />
      {error && <span className="opt-error">{error}</span>}
    </label>
  )
}

/** menucolor and hilite_status: the rules, each removable, and a field to add one */
function RuleList({ engine, label, optKey, rules, hint }: { engine: GameEngine; label: string; optKey: 'menuColorRules' | 'hiliteStatus'; rules: string[]; hint: string }) {
  return (
    <div className="opt-rules">
      {rules.map((r, i) => (
        <div key={`${i}-${r}`} className="opt-rule">
          <code>{r}</code>
          <button className="opt-x" aria-label={`Remove ${r}`} onMouseDown={e => e.preventDefault()}
            onClick={() => engine.setOption(optKey, rules.filter((_, j) => j !== i))}>×</button>
        </div>
      ))}
      <TextOption engine={engine} label={`add ${label}`} optKey={optKey} value="" hint={hint} clearAfter />
    </div>
  )
}

export const OptionsPanel: React.FC<OptionsPanelProps> = ({ engine, options: o, open, onClose }) => {
  const set = <K extends keyof GameOptions>(k: K, v: GameOptions[K]) => engine.setOption(k, v)
  const paranoid = o.paranoid.split(/\s+/).filter(Boolean)

  return (
    <aside className={`options-panel${open ? ' open' : ''}`} aria-label="Options" aria-hidden={!open}>
      <div className="options-head">
        <h2>Options</h2>
        <button className="options-close" aria-label="Close options" onMouseDown={e => e.preventDefault()} onClick={onClose}>×</button>
      </div>
      <div className="options-body">
        <h3 className="panel-heading">Booleans</h3>
        {BOOLEAN_OPTIONS.map(b => (
          <label key={b.key} className="opt-check" title={b.help}>
            <input type="checkbox" checked={!!o[b.key]} onMouseDown={e => e.preventDefault()}
              onChange={() => set(b.key, !o[b.key] as never)} />
            <span className="opt-name">{b.name}</span>
            <span className="opt-help">{b.help}</span>
          </label>
        ))}

        <h3 className="panel-heading">Display</h3>
        <Choice label="tiles" value={o.tileset} choices={[['text', 'non-tiled'], ['nh16', '16x16 NetHack'], ['nh32', '32x32'], ['nh64', '64x64']]} onChange={v => set('tileset', v)} />
        <Choice label="map_size (non-tiled and 16x16)" value={o.mapScale} choices={[['small', 'small'], ['medium', 'medium'], ['large', 'large']]} onChange={v => set('mapScale', v)} />
        <Choice label="touch_controls" value={o.touchControls} choices={[['auto', 'auto'], ['on', 'on'], ['off', 'off']]} onChange={v => set('touchControls', v)} />
        <Choice label="symset" value={o.symset} choices={PRIMARY_SYMSETS.map(s => [s, symsetLabel(s)])} onChange={v => set('symset', v)} />
        <Choice label="roguesymset" value={o.roguesymset} choices={ROGUE_SYMSETS.map(s => [s, symsetLabel(s)])} onChange={v => set('roguesymset', v)} />
        <Choice label="sortloot" value={o.sortloot} choices={[['full', 'full'], ['loot', 'loot'], ['none', 'none']]} onChange={v => set('sortloot', v)} />
        <TextOption engine={engine} label="statushilites" optKey="statushilites" value={String(o.statushilites)} hint="turns, 0 = off" />

        <h3 className="panel-heading">Pets and names</h3>
        <Choice label="pettype" value={o.pettype} choices={[['', 'random'], ['cat', 'cat'], ['dog', 'dog'], ['horse', 'horse'], ['none', 'none']]} onChange={v => set('pettype', v)} />
        <TextOption engine={engine} label="dogname" optKey="dogname" value={o.dogname} hint="none" />
        <TextOption engine={engine} label="catname" optKey="catname" value={o.catname} hint="none" />
        <TextOption engine={engine} label="horsename" optKey="horsename" value={o.horsename} hint="none" />
        <TextOption engine={engine} label="fruit" optKey="fruit" value={o.fruit} />

        <h3 className="panel-heading">Play</h3>
        <TextOption engine={engine} label="pickup_types" optKey="pickupTypes" value={o.pickupTypes} hint={`all, or some of ${PICKUP_CLASSES.map(p => p[0]).join('')}`} />
        <TextOption engine={engine} label="disclose" optKey="disclose" value={o.disclose} hint="e.g. yi na +v -g yc no" />
        <div className="opt-row">
          <span className="opt-name">paranoid_confirmation</span>
          <div className="opt-multi">
            {PARANOID_CHOICES.map(p => (
              <label key={p} className="opt-check compact">
                <input type="checkbox" checked={paranoid.includes(p)} onMouseDown={e => e.preventDefault()}
                  onChange={() => set('paranoid', paranoid.includes(p) ? paranoid.filter(x => x !== p).join(' ') : [...paranoid, p].join(' '))} />
                <span>{p}</span>
              </label>
            ))}
          </div>
        </div>

        <h3 className="panel-heading">menucolor rules</h3>
        <RuleList engine={engine} label="rule" optKey="menuColorRules" rules={o.menuColorRules} hint='"regex"=color&attr' />
        <h3 className="panel-heading">hilite_status rules</h3>
        <RuleList engine={engine} label="rule" optKey="hiliteStatus" rules={o.hiliteStatus} hint="field/behavior/color&attr" />
      </div>
    </aside>
  )
}

export default OptionsPanel
