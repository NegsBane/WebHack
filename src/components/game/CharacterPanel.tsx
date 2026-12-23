// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * The character side panel, in tabs:
 *   Character   botl.c's status fields, colored by hilite_status, and the Conditions (timed and situational)
 *   Inventory   what the hero carries (InventoryList: in use highlighted, right-click menu)
 *   Attributes  cmd.c doattributes() (what ^X showed): who the hero is, intrinsics, skills
 *   Spells      spell.c dovspell() (what + showed): the spells the hero knows
 */

import React, { useState } from 'react'
import type { AttributesView, ConditionView, ItemAction, OverlayLine, StatusView } from '../../game/GameEngine'
import type { GameOptions } from '../../game/Options'
import type { SpellRow } from '../../game/magic/Spells'
import { Color, GraphicsUtils } from '../../types/graphics'
import { InventoryList } from './InventoryList'

interface CharacterPanelProps {
  status: StatusView
  options: Pick<GameOptions, 'time'>
  inventory?: OverlayLine[]
  /** the inventory's right-click menu */
  onItemAction: (id: ItemAction['id'], oids: number[]) => void
  attributes?: AttributesView
  /** the Conditions section (timed and situational states) */
  conditions?: ConditionView[]
  spells?: SpellRow[]
}

type Tab = 'character' | 'inventory' | 'attributes' | 'spells'
const TABS: Array<[Tab, string]> = [['character', 'Character'], ['inventory', 'Inventory'], ['attributes', 'Attributes'], ['spells', 'Spells']]
const TAB_KEY = 'webhack2-character-tab'

/** botl.c: 18/xx strength */
function formatStrength(str: number): string {
  if (str > 118) return `${str - 100}`
  if (str === 118) return '18/**'
  if (str > 18) return `18/${String(str - 18).padStart(2, '0')}`
  return `${str}`
}

/** hilite_status: a field's color and attribute */
function hiliteStyle(h?: { color?: number; attr?: string }): React.CSSProperties | undefined {
  if (!h) return undefined
  const color = h.color === undefined ? undefined : GraphicsUtils.colorToCSS(h.color === 0 ? Color.DARK_GRAY : h.color === 8 ? Color.GRAY : h.color as Color)
  if (h.attr === 'inverse') return { background: color ?? '#ccc', color: '#000' }
  return { color, fontWeight: h.attr === 'bold' ? 'bold' : undefined, opacity: h.attr === 'dim' ? 0.6 : undefined, textDecoration: h.attr === 'underline' ? 'underline' : undefined }
}

const CharacterTab: React.FC<{ status: StatusView; options: Pick<GameOptions, 'time'>; conditions?: ConditionView[] }> = ({ status: s, options, conditions }) => {
  const hl = (field: string, text: React.ReactNode) => {
    const h = s.hilites?.[field]
    return h ? <span className={`hl-${field}${h.attr === 'blink' ? ' hl-blink' : ''}`} style={hiliteStyle(h)}>{text}</span> : text
  }
  const at = s.attributes
  const attrs: Array<[string, string, string]> = [
    ['St', 'strength', formatStrength(at.strength)], ['Dx', 'dexterity', `${at.dexterity}`], ['Co', 'constitution', `${at.constitution}`],
    ['In', 'intelligence', `${at.intelligence}`], ['Wi', 'wisdom', `${at.wisdom}`], ['Ch', 'charisma', `${at.charisma}`]
  ]
  const hungry = s.hunger && s.hunger !== 'Not Hungry'

  return (
    <>
      <div className="char-title">{hl('title', `${s.name} the ${s.rank}`)}</div>
      <div className="char-sub">{s.race} {s.role} · {hl('alignment', s.alignment)}</div>
      <div className="char-attrs">
        {attrs.map(([label, field, value]) => (
          <div key={field} className="char-attr"><span className="char-label">{label}</span>{hl(field, value)}</div>
        ))}
      </div>
      <dl className="char-stats">
        <dt>Dlvl</dt><dd>{hl('dungeon-level', s.dlvl)}</dd>
        <dt>HP</dt><dd>{hl('hitpoints', s.hp)}({hl('hitpoints-max', s.maxHp)})</dd>
        <dt>Pw</dt><dd>{hl('power', s.pw)}({hl('power-max', s.maxPw)})</dd>
        <dt>AC</dt><dd>{hl('armor-class', s.ac)}</dd>
        <dt>Level</dt><dd>{hl('experience-level', s.xlvl)}</dd>
        <dt>Exp</dt><dd>{hl('experience', s.exp)}{s.expNext !== undefined && <span className="char-next"> of {s.expNext}</span>}</dd>
        <dt>Gold</dt><dd>{hl('gold', s.gold)} <span className="char-next">zorkmid{s.gold === 1 ? '' : 's'}</span></dd>
        <dt>Nutrition</dt>
        <dd>{s.nutrition} <span className={hungry ? 'char-hungry' : 'char-next'}>{hl('hunger', hungry ? s.hunger : 'not hungry')}</span></dd>
        {options.time && <><dt>Time</dt><dd>{hl('time', s.turn)}</dd></>}
        {s.score !== undefined && <><dt>Score</dt><dd>{hl('score', s.score)}</dd></>}
      </dl>
      <h3 className="tab-subheading">Conditions</h3>
      {conditions?.length ? (
        <dl className="char-stats char-conditions">
          {conditions.map((c, i) => (
            <React.Fragment key={i}>
              <dt>{c.field ? hl(c.field, c.name) : c.name}</dt>
              <dd>{c.detail ?? ''}</dd>
            </React.Fragment>
          ))}
        </dl>
      ) : <p className="attr-intrinsics">none</p>}
    </>
  )
}

const AttributesTab: React.FC<{ attributes?: AttributesView }> = ({ attributes: a }) => {
  if (!a) return null
  return (
    <>
      <dl className="char-stats attr-facts">
        {a.facts.map(([label, value]) => (
          <React.Fragment key={label}>
            <dt>{label}</dt>
            <dd className={label === 'Prayer' ? (a.prayerSafe ? 'attr-good' : 'attr-bad') : undefined}>{value}</dd>
          </React.Fragment>
        ))}
      </dl>
      <h3 className="tab-subheading">Exercise <span className="char-next">next check in {a.nextExerciseCheck} turns</span></h3>
      <dl className="char-stats attr-exercise">
        {a.exercise.map(({ attr, value }) => (
          <React.Fragment key={attr}>
            <dt>{attr}</dt>
            <dd className={value > 0 ? 'attr-good' : value < 0 ? 'attr-bad' : undefined}>
              {value > 0 ? `+${value} (exercised)` : value < 0 ? `${value} (abused)` : '0'}
            </dd>
          </React.Fragment>
        ))}
      </dl>
      <h3 className="tab-subheading">Intrinsics</h3>
      <p className="attr-intrinsics">{a.intrinsics.length ? a.intrinsics.map(i => i.replace(/_/g, ' ')).join(', ') : 'none'}</p>
      <h3 className="tab-subheading">Skills</h3>
      {a.skills.length ? (
        <dl className="char-stats attr-skills">
          {a.skills.map(sk => (
            <React.Fragment key={sk.name}>
              <dt>{sk.name}</dt>
              <dd>
                {sk.level}
                <span className={sk.canAdvance ? 'attr-good' : 'char-next'}>
                  {sk.canAdvance ? ' (can advance: Enhance skills)' : sk.needed ? ` (practice ${sk.practice} of ${sk.needed}; max ${sk.max})` : ' (max)'}
                </span>
              </dd>
            </React.Fragment>
          ))}
        </dl>
      ) : <p className="attr-intrinsics">none</p>}
    </>
  )
}

const SpellsTab: React.FC<{ spells?: SpellRow[] }> = ({ spells }) => {
  if (!spells?.length) return <p className="attr-intrinsics">You don't know any spells right now.</p>
  return (
    <table className="spell-table">
      <thead>
        <tr><th>Spell</th><th>Lv</th><th>School</th><th>Fail</th><th>Recall</th></tr>
      </thead>
      <tbody>
        {spells.map(sp => (
          <tr key={sp.letter} className={sp.retention ? '' : 'spell-gone'}>
            <td><span className="spell-letter">{sp.letter}</span> {sp.name}</td>
            <td>{sp.level}</td>
            <td>{sp.school}</td>
            <td>{sp.fail}%</td>
            <td>{sp.retention ? `${sp.retention}%` : 'gone'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export const CharacterPanel: React.FC<CharacterPanelProps> = ({ status, options, inventory, onItemAction, attributes, conditions, spells }) => {
  const [tab, setTab] = useState<Tab>(() => {
    try {
      const saved = localStorage.getItem(TAB_KEY) as Tab | null
      if (saved && TABS.some(([t]) => t === saved)) return saved
    } catch {
      // storage blocked
    }
    return 'character'
  })
  const choose = (t: Tab) => {
    setTab(t)
    try { localStorage.setItem(TAB_KEY, t) } catch { /* storage blocked */ }
  }

  return (
    <section className="char-panel" aria-label="Character">
      <div className="char-tabs" role="tablist">
        {TABS.map(([t, label]) => (
          <button key={t} role="tab" id={`char-tab-${t}`} aria-selected={tab === t} aria-controls="char-tab-body"
            className={`char-tab${tab === t ? ' active' : ''}`} onMouseDown={e => e.preventDefault()} onClick={() => choose(t)}>
            {label}
          </button>
        ))}
      </div>
      <div className="char-tab-body" id="char-tab-body" role="tabpanel" aria-labelledby={`char-tab-${tab}`}>
        {tab === 'character' && <CharacterTab status={status} options={options} conditions={conditions} />}
        {tab === 'inventory' && <InventoryList inventory={inventory} onAction={onItemAction} />}
        {tab === 'attributes' && <AttributesTab attributes={attributes} />}
        {tab === 'spells' && <SpellsTab spells={spells} />}
      </div>
    </section>
  )
}

export default CharacterPanel
