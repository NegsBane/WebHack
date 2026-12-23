// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Level sounds: a port of NetHack 3.6.7 sounds.c dosounds().
 * Called once per turn; at most one message.
 */

import type { GameEngine } from '../GameEngine'
import type { GameMonster } from '../../types/gameMonster'
import { MonsterAIState } from '../../types/gameMonster'
import { MonsterFlags1, MonsterFlags2 } from '../../data/generated/nethackConstants'
import { Terrain, RoomType } from './Level'
import { monsterManager } from '../../systems/monsterManager'
import { isUndead } from '../combat/Combat'
import { isMercenary } from '../monsters/MonsterItems'
import { gdSound, vaultOccupied } from '../monsters/Vault'
import { ObjectType } from '../items/Items'
import { alignGname } from '../actions/Pray'

const asleep = (m: GameMonster) => m.aiState === MonsterAIState.SLEEPING
const inRoomOf = (g: GameEngine, m: GameMonster, rtype: RoomType) => {
  const r = g.level.at(m.position.x, m.position.y).roomNo
  return r >= 0 && g.level.rooms[r]?.rtype === rtype
}
const isAnimal = (m: GameMonster) => (m.monsterClass.flags1 & MonsterFlags1.M1_ANIMAL) !== 0

/** sounds.c dosounds() */
export function dosounds(g: GameEngine): void {
  const h = g.w.hero
  if (h.timeouts.deaf) return
  const L = g.level
  const rn2 = (n: number) => g.rng.rn2(n)
  const hear = (s: string) => g.pline(`You hear ${s}`)
  const mons = monsterManager.getMonstersOnLevel(g.z).filter(m => m.currentHP > 0 && m.position.x)
  const has = (t: Terrain) => L.locs.some(col => col.some(l => l.typ === t))
  const hasRoom = (rt: RoomType) => L.rooms.some(r => r.rtype === rt)

  if (has(Terrain.FOUNTAIN) && !rn2(400)) hear(['bubbling water.', 'water falling on coins.', 'the splashing of a naiad.'][rn2(3)])
  if (has(Terrain.SINK) && !rn2(300)) hear(['a slow drip.', 'a gurgling noise.'][rn2(2)])
  if (hasRoom(RoomType.COURT) && !rn2(200)) {
    const m = mons.find(mm => (asleep(mm) || (mm.monsterClass.flags2 & (MonsterFlags2.M2_LORD | MonsterFlags2.M2_PRINCE))) && !isAnimal(mm) && inRoomOf(g, mm, RoomType.COURT))
    if (m) {
      const which = rn2(3)
      if (which === 2) g.pline('Someone shouts "Off with your head!"')
      else hear(['the tones of courtly conversation.', 'a sceptre pounded in judgment.'][which])
      return
    }
  }
  if (hasRoom(RoomType.SWAMP) && !rn2(200)) {
    g.pline(['You hear mosquitoes!', 'You smell marsh gas!'][rn2(2)])
    return
  }
  const vault = L.rooms.findIndex(r => r.rtype === RoomType.VAULT)
  if (vault >= 0 && !rn2(200)) {
    if (gdSound(g)) {
      const which = rn2(2)
      if (which === 1 && vaultOccupied(g) !== vault) {
        const r = L.rooms[vault]
        let gold = false
        for (let x = r.lx; x <= r.hx; x++) for (let y = r.ly; y <= r.hy; y++) if (L.objectsAt(x, y).some(o => o.otyp === ObjectType.GOLD_PIECE)) gold = true
        hear(gold ? 'someone counting money.' : 'someone searching.')
      } else hear('the footsteps of a guard on patrol.')
    }
    return
  }
  if (hasRoom(RoomType.BEEHIVE) && !rn2(200)) {
    if (mons.some(m => m.monsterClass.symbol === 'a' && (m.monsterClass.flags1 & MonsterFlags1.M1_FLY) && inRoomOf(g, m, RoomType.BEEHIVE))) {
      hear(['a low buzzing.', 'an angry drone.'][rn2(2)])
      return
    }
  }
  if (hasRoom(RoomType.MORGUE) && !rn2(200)) {
    if (mons.some(m => isUndead(m.monsterClass) && inRoomOf(g, m, RoomType.MORGUE))) {
      g.pline(rn2(2) ? 'The hair on the back of your neck stands up.' : 'You suddenly realize it is unnaturally quiet.')
      return
    }
  }
  if (hasRoom(RoomType.BARRACKS) && !rn2(200)) {
    let count = 0
    if (mons.some(m => isMercenary(m.monsterClass) && inRoomOf(g, m, RoomType.BARRACKS) && (asleep(m) || ++count > 5))) {
      hear(['blades being honed.', 'loud snoring.', 'dice being thrown.'][rn2(3)])
      return
    }
  }
  if (hasRoom(RoomType.ZOO) && !rn2(200)) {
    if (mons.some(m => (asleep(m) || isAnimal(m)) && inRoomOf(g, m, RoomType.ZOO))) {
      hear(['a sound reminiscent of an elephant stepping on a peanut.', 'a sound reminiscent of a seal barking.'][rn2(2)])
      return
    }
  }
  const shop = L.rooms.findIndex(r => r.rtype >= RoomType.SHOPBASE)
  if (shop >= 0 && !rn2(200)) {
    const tended = mons.some(m => m.isshk && m.isshk.shopRoom === shop)
    if (tended && L.at(g.heroPos.x, g.heroPos.y).roomNo !== shop) hear(['someone cursing shoplifters.', 'the chime of a cash register.'][rn2(2)])
    return
  }
  if (hasRoom(RoomType.TEMPLE) && !rn2(200) && !L.flags.highAltar) {
    const pri = mons.find(m => m.ispriest && !m.frozenTimer && !asleep(m) && L.at(g.heroPos.x, g.heroPos.y).roomNo !== m.ispriest.templeRoom)
    if (pri && pri.ispriest) {
      const msgs = ['*someone praising %s.', '*someone beseeching %s.', '#an animal carcass being offered in sacrifice.', '*a strident plea for donations.']
      const inSight = g.canSeeMonster(pri) || g.cansee(pri.ispriest.shrine.x, pri.ispriest.shrine.y)
      let msg = msgs[0]
      for (let i = 0; i < 50; i++) {
        msg = msgs[rn2(msgs.length - 1)]
        if (msg.startsWith('#') && inSight) continue
        break
      }
      hear(msg.slice(1).replace('%s', alignGname(g, pri.ispriest.align)))
      return
    }
  }
  if (L.special === 'oracle' && !rn2(400)) {
    const oracle = mons.find(m => m.monsterClass.name === 'Oracle')
    if (oracle && !g.canSeeMonster(oracle)) hear(['a strange wind.', 'convulsive ravings.', 'snoring snakes.'][rn2(3)])
  }
}
