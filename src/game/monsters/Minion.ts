// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Demonic blackmail - a port of NetHack 3.6.7 minion.c demon_talk() and
 * bribe(): a peaceful demon prince (or lord) demands gold for safe passage.
 */

import type { GameEngine } from '../GameEngine'
import type { GameMonster } from '../../types/gameMonster'
import { MonsterDisposition } from '../../types/gameMonster'
import { MonsterSound } from '../../types/monsters'
import { MonsterFlags2 } from '../../data/generated/nethackConstants'
import { ObjectType } from '../items/Items'
import { ART } from '../items/Artifacts'
import { monsterManager } from '../../systems/monsterManager'
import { inHell } from '../world/Dungeon'
import { heroGold } from '../shops/Shops'

const isDemon = (mon: GameMonster) => (mon.monsterClass.flags2 & MonsterFlags2.M2_DEMON) !== 0
export const isDprince = (mon: GameMonster) => isDemon(mon) && (mon.monsterClass.flags2 & MonsterFlags2.M2_PRINCE) !== 0

/** mongone(): the demon leaves the game, with whatever it carries */
function mongone(g: GameEngine, mon: GameMonster): void {
  monsterManager.destroyMonster(mon.id)
  g.updateVision()
}

function takeGold(g: GameEngine, mon: GameMonster, amount: number): void {
  const gold = g.w.hero.inv.getItems().find(o => o.otyp === ObjectType.GOLD_PIECE)
  if (!gold || amount <= 0) return
  const n = Math.min(amount, gold.quan)
  g.w.hero.inv.useUp(gold, n)
  const coins = g.newObject(ObjectType.GOLD_PIECE, false)
  coins.quan = n
  ;(mon.minvent ??= []).push(coins)
}

/**
 * demon_talk(): returns true if the demon took the hero's turn (it asks
 * for a bribe; the answer is settled when the hero names a sum).
 */
export function demonTalk(g: GameEngine, mon: GameMonster): boolean {
  const h = g.w.hero
  const Mon = () => g.monName(mon, true)
  const angry = () => {
    mon.disposition = MonsterDisposition.HOSTILE
    mon.mtame = 0
  }
  if (h.inv.weapon?.oartifact === ART.EXCALIBUR) {
    g.pline(`${Mon()} looks very angry.`)
    angry()
    return false
  }
  g.stopOccupation()
  // slight advantage given
  if (isDprince(mon) && mon.minvis) {
    const wasUnseen = !g.canSeeMonster(mon)
    mon.minvis = false
    if (wasUnseen && g.canSeeMonster(mon)) g.pline(`${Mon()} appears before you.`)
  }
  const form = g.heroForm()
  if (form && form.symbol === '&') {
    // won't blackmail their own
    g.pline(`${Mon()} says, "Good hunting, Brother."`)
    if (!g.level.flags.noteleport) g.rlocMonster(mon)
    return true
  }
  const cash = heroGold(g)
  const athome = inHell(g.w.dungeon, g.w.uz) ? 1 : 0
  const coaligned = Math.sign(g.heroAlign()) === Math.sign(mon.monsterClass.alignment) ? 1 : 0
  let demand = Math.floor((cash * (g.rng.rnd(80) + 20 * athome)) / (100 * (1 + coaligned)))
  if (!demand || h.helpless) {
    angry()
    return false
  }
  // the demand can't be met if the demon has the Amulet, or if the hero can't hear it
  const deaf = h.timeouts.deaf > 0
  if ((mon.minvent ?? []).some(o => o.otyp === ObjectType.AMULET_OF_YENDOR) || deaf) demand = cash + g.rng.rn1(1000, 125)
  if (deaf) {
    if (g.canSeeMonster(mon)) g.pline(`${Mon()} seems to be demanding something.`)
    g.pline(`${Mon()} gets angry...`)
    angry()
    return false
  }
  g.pline(`${Mon()} demands ${demand} zorkmid${demand === 1 ? '' : 's'} for safe passage.`)
  g.getlin('How much will you offer?', text => {
    let offer = parseInt((text ?? '').trim(), 10)
    const umoney = heroGold(g)
    if (Number.isNaN(offer)) offer = 0
    if (offer < 0) {
      g.pline(`You try to shortchange ${g.monName(mon)}, but fumble.`)
      offer = 0
    } else if (offer === 0) g.pline('You refuse.')
    else if (offer >= umoney) {
      g.pline(`You give ${g.monName(mon)} all your gold.`)
      offer = umoney
    } else g.pline(`You give ${g.monName(mon)} ${offer} zorkmid${offer === 1 ? '' : 's'}.`)
    takeGold(g, mon, offer)
    if (offer >= demand) {
      g.pline(`${Mon()} vanishes, laughing about cowardly mortals.`)
      mongone(g, mon)
    } else if (offer > 0 && g.rng.rnd(5 * h.player.attributes.charisma) > demand - offer) {
      g.pline(`${Mon()} scowls at you menacingly, then vanishes.`)
      mongone(g, mon)
    } else {
      g.pline(`${Mon()} gets angry...`)
      angry()
    }
  })
  return true
}

/** monmove.c dochug(): a peaceful bribe-demon next to the hero starts talking */
export function demonBlackmail(g: GameEngine, mon: GameMonster): boolean {
  if (mon.monsterClass.sound !== MonsterSound.MS_BRIBE || mon.disposition !== MonsterDisposition.PEACEFUL || mon.mtame || g.w.hero.uswallow) return false
  return demonTalk(g, mon)
}
