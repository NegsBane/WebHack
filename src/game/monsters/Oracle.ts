// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * The Oracle of Delphi - rumors.c doconsult(), outrumor(), outoracle().
 * A minor consultation (50 zorkmids) gives a true rumor, a major one
 * (500 + 50 x level) one of the oracles.txt passages; the first of each
 * kind gives experience.
 */

import type { GameEngine } from '../GameEngine'
import type { GameMonster } from '../../types/gameMonster'
import { MonsterDisposition } from '../../types/gameMonster'
import { ORACLES, RUMORS_TRUE } from '../../data/generated/textData'
import { heroGold, heroPays } from '../shops/Shops'

export function doconsult(g: GameEngine, oracl: GameMonster): void {
  const h = g.w.hero
  const umoney = heroGold(g)
  const minorCost = 50
  const majorCost = 500 + 50 * h.player.level
  if (oracl.disposition === MonsterDisposition.HOSTILE) {
    g.pline(`${g.monName(oracl, true)} is in no mood for consultations.`)
    return
  }
  if (!umoney) {
    g.pline('You have no money.')
    return
  }
  const ev = (h.oracle = h.oracle ?? { minor: false, major: false, seen: [] })
  g.yn(`"Wilt thou settle for a minor consultation?" (${minorCost} zorkmids)`, c => {
    if (c === 'q') return
    if (c === 'y') {
      if (umoney < minorCost) {
        g.pline("You don't even have enough money for that!")
        return
      }
      heroPays(g, minorCost, oracl)
      g.pline('The Oracle meditates for a moment and then intones:')
      g.textWindow('The Oracle', [RUMORS_TRUE[g.rng.rn2(RUMORS_TRUE.length)]])
      if (!ev.minor) g.gainExperience(Math.floor(minorCost / (ev.major ? 25 : 10)))
      ev.minor = true
      return
    }
    if (umoney <= minorCost) return
    g.yn(`"Then dost thou desire a major one?" (${majorCost} zorkmids)`, c2 => {
      if (c2 !== 'y') return
      const pay = Math.min(umoney, majorCost)
      const cheapskate = pay < majorCost
      heroPays(g, pay, oracl)
      // outoracle(): the special first passage, then random ones
      let idx: number
      if (!ev.major && !cheapskate) idx = 0
      else {
        const pool = ORACLES.map((_, i) => i).filter(i => i > 0 && !ev.seen.includes(i))
        idx = pool.length ? pool[g.rng.rn2(pool.length)] : 1 + g.rng.rn2(ORACLES.length - 1)
      }
      ev.seen.push(idx)
      g.textWindow('The Oracle', [
        'The Oracle scornfully takes all your money and says:',
        '',
        ...(cheapskate ? ['"...it is rather disconcerting to be confronted with the following', 'theorem from [Baker, Gill, and Solovay, 1975]."', ''] : []),
        ...ORACLES[idx]
      ].filter((_, i) => !cheapskate || i > 0))
      if (!cheapskate && !ev.major) g.gainExperience(Math.floor(pay / (ev.minor ? 25 : 10)))
      ev.major = true
    })
  }, 'ynq', 'q')
}
