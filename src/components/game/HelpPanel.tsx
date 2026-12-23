// SPDX-License-Identifier: NGPL

/** The help side panel (always showing; replaces the ? command) */

import React from 'react'
import { HELP_SECTIONS } from '../../game/help'

export const HelpPanel: React.FC = () => (
  <section className="help-panel" aria-label="Help">
    {HELP_SECTIONS.map(sec => (
      <div key={sec.title} className="help-section">
        <h2 className="panel-heading">{sec.title}</h2>
        {sec.pre && <pre className="help-pre">{sec.pre.join('\n')}</pre>}
        {sec.keys && (
          <dl className="help-keys">
            {sec.keys.map(([k, what]) => (
              <React.Fragment key={k + what}><dt>{k}</dt><dd>{what}</dd></React.Fragment>
            ))}
          </dl>
        )}
        {sec.text?.map((t, i) => <p key={i} className="help-text">{t}</p>)}
      </div>
    ))}
  </section>
)

export default HelpPanel
