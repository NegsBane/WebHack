// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Temples and their priests - a port of NetHack 3.6.7 priest.c:
 *   priestini()   the aligned priest and its spellbooks
 *   intemple()    "Pilgrim, you enter a sacred place!" / forbidding feelings
 *   priest_talk() #chat: donations, protection, cleansing
 *   pri_move()    a priest stays near its altar
 *   priestname()  "the priest of Mitra"
 */

import type { GameEngine } from '../GameEngine'
import { breakConduct } from '../Conduct'
import type { GameMonster } from '../../types/gameMonster'
import { MonsterDisposition, MonsterAIState } from '../../types/gameMonster'
import { Level, RoomType, Terrain, type Room } from '../world/Level'
import { ObjectClass } from '../../types/objects'
import { makemon } from '../monsters/MonsterGen'
import { monsterManager } from '../../systems/monsterManager'
import { ROLE_DEFINITIONS } from '../../data/roleData'
import { pmIndex } from '../world/SpecialRooms'
import { heroGold, heroPays, monGold } from './Shops'
import { ObjectType } from '../items/Items'
import { DungeonNum } from '../world/Dungeon'

/** align.h A_NONE: Moloch */
const A_NONE = -128

const ALIGN_KEY: Record<number, 'lawful' | 'neutral' | 'chaotic'> = { 1: 'lawful', 0: 'neutral', [-1]: 'chaotic' }

/** align_gname(): the hero's pantheon god of an alignment */
export function alignGodName(g: GameEngine, align: number): string {
  const role = ROLE_DEFINITIONS[g.w.hero.player.role]
  return role.godNames[ALIGN_KEY[align] ?? 'neutral'].replace(/^_/, '')
}

/** priest.c angry_priest(): the temple priest of the room the hero is in */
export function angryPriest(g: GameEngine): void {
  const L = g.level
  const room = L.at(g.heroPos.x, g.heroPos.y).roomNo
  if (room < 0) return
  const priest = findPriest(g, L, room)
  if (!priest || !priest.ispriest) return
  priest.aiState = MonsterAIState.HUNTING
  if (priest.disposition === MonsterDisposition.PEACEFUL) {
    priest.disposition = MonsterDisposition.HOSTILE
    if (g.canSeeMonster(priest)) g.pline(`${g.monName(priest, true)} gets angry!`)
  }
  // a destroyed or converted altar leaves a roaming minion
  const shr = priest.ispriest.shrine
  const loc = L.at(shr.x, shr.y)
  if (loc.typ !== Terrain.ALTAR || (loc.altarAlign ?? 0) !== priest.ispriest.align) {
    priest.isminion = { align: priest.ispriest.align }
    priest.ispriest = undefined
  }
}

/** priest.c priestini() */
export function priestini(g: GameEngine, L: Level, sroom: Room, sx: number, sy: number, sanctum = false): GameMonster | null {
  const blocker = monsterManager.getMonsterAt(sx + 1, sy, L.key)
  if (blocker) monsterManager.destroyMonster(blocker.id)
  const priest = makemon(g.rng, pmIndex(sanctum ? 'high priest' : 'aligned priest'), sx + 1, sy, L, g.heroForMonsters(), g.w.turn, { peaceful: true })
  if (!priest) return null
  const align = L.at(sx, sy).altarAlign ?? 0
  priest.ispriest = { templeRoom: L.rooms.indexOf(sroom), shrine: { x: sx, y: sy }, shrineLevel: L.key, align }
  priest.mtrapseen = ~0
  priest.aiState = MonsterAIState.WANDERING
  // a priest's peacefulness depends on alignment only through the temple chat
  priest.disposition = MonsterDisposition.PEACEFUL
  // Moloch's high priest in the Sanctum has the Amulet
  if (sanctum && align === A_NONE && L.special === 'sanctum') priest.minvent!.push(g.newObject(ObjectType.AMULET_OF_YENDOR, true))
  for (let cnt = g.rng.rn1(3, 2); cnt > 0; --cnt) priest.minvent!.push(g.randomObject(ObjectClass.SPBOOK_CLASS))
  sroom.resident = priest.id
  return priest
}

export function findPriest(_g: GameEngine, L: Level, roomNo: number): GameMonster | undefined {
  return monsterManager.getMonstersOnLevel(L.key).find(m => m.ispriest && m.ispriest.templeRoom === roomNo && m.ispriest.shrineLevel === L.key)
}

function hasShrine(L: Level, priest: GameMonster): boolean {
  const p = priest.ispriest!
  const loc = L.at(p.shrine.x, p.shrine.y)
  return loc.typ === Terrain.ALTAR && !!loc.shrine && (loc.altarAlign ?? 0) === p.align
}

const coaligned = (g: GameEngine, priest: GameMonster) => priest.ispriest!.align === g.heroAlign()

/** "the priest of Mitra" (priestname) */
export function priestName(g: GameEngine, priest: GameMonster): string {
  const p = priest.ispriest
  if (!p) return priest.monsterClass.name
  const female = priest.female
  return `${priest.monsterClass.name === 'high priest' ? 'high ' : ''}${female ? 'priestess' : 'priest'} of ${alignGodName(g, p.align)}`
}

const temporal = new Map<string, { intone: number; enter: number; hostile: number; peaceful: number }>()

/** priest.c intemple() */
export function intemple(g: GameEngine, L: Level, roomNo: number): void {
  const priest = findPriest(g, L, roomNo)
  const turn = g.w.turn
  if (priest) {
    const t = temporal.get(priest.id) ?? { intone: 0, enter: 0, hostile: 0, peaceful: 0 }
    temporal.set(priest.id, t)
    const shrined = hasShrine(L, priest)
    const canSpeak = !priest.frozenTimer && priest.aiState !== MonsterAIState.SLEEPING
    if (canSpeak && turn >= t.intone) {
      g.pline(`${g.canSeeMonster(priest) ? `The ${priestName(g, priest)}` : 'A nearby voice'} intones:`)
      t.intone = turn + g.rng.dice(10, 500)
      t.enter = 0
    }
    // the Sanctum
    const sanctum = priest.monsterClass.name === 'high priest' && (L.special === 'sanctum' || L.id.dnum === DungeonNum.ENDGAME)
    if (sanctum && L.special === 'sanctum') {
      if (priest.disposition === MonsterDisposition.PEACEFUL) {
        if (canSpeak) {
          g.pline('"Infidel, you have entered Moloch' + "'" + 's Sanctum!"')
          g.pline('"Be gone!"')
        }
        priest.disposition = MonsterDisposition.HOSTILE
      } else if (canSpeak) g.pline('"You desecrate this place by your presence!"')
      t.enter = turn + g.rng.dice(10, 100)
      return
    }
    if (canSpeak && turn >= t.enter) {
      g.pline(`"Pilgrim, you enter a ${shrined ? 'sacred' : 'desecrated'} place!"`)
      t.enter = turn + g.rng.dice(10, 100)
    }
    if (sanctum) return
    const record = g.w.hero.alignRecord
    if (!shrined || !coaligned(g, priest) || record <= -1) {
      if (turn >= t.hostile || t.peaceful >= t.hostile) {
        g.pline(`You have a${!shrined || !coaligned(g, priest) ? '' : ' strange'} forbidding feeling...`)
        t.hostile = turn + g.rng.dice(10, 20)
        if (t.hostile <= t.peaceful) t.peaceful = t.hostile - 1
      }
    } else if (turn >= t.peaceful || t.hostile >= t.peaceful) {
      g.pline(`You experience ${record >= 20 ? 'a' : 'an unusual'} sense of peace.`)
      t.peaceful = turn + g.rng.dice(10, 20)
      if (t.peaceful <= t.hostile) t.hostile = t.peaceful - 1
    }
  } else {
    switch (g.rng.rn2(4)) {
      case 0: g.pline('You have an eerie feeling...'); break
      case 1: g.pline('You feel like you are being watched.'); break
      case 2: g.pline('A shiver runs down your spine.'); break
    }
    if (!g.rng.rn2(5)) {
      const spot = g.nearbyFree(g.heroPos)
      if (spot) {
        const ghost = makemon(g.rng, pmIndex('ghost'), spot.x, spot.y, L, g.heroForMonsters(), g.w.turn)
        if (ghost) {
          ghost.aiState = MonsterAIState.WANDERING
          g.pline('You are frightened to death, and unable to move.')
          g.makeHelpless(3, 'being terrified of a ghost', 'You regain your composure.')
        }
      }
    }
  }
}

/** priest.c priest_talk() (via #chat) */
export function priestTalk(g: GameEngine, priest: GameMonster): void {
  const L = g.level
  const isCo = coaligned(g, priest)
  const strayed = g.w.hero.alignRecord < 0
  const pname = `The ${priestName(g, priest)}`
  if (priest.fleeing) {
    g.pline(`${pname} doesn't want anything to do with you!`)
    priest.disposition = MonsterDisposition.HOSTILE
    return
  }
  const inTemple = L.at(priest.position.x, priest.position.y).roomNo === priest.ispriest!.templeRoom
  if (!inTemple || priest.disposition !== MonsterDisposition.PEACEFUL) {
    const cranky = ['Thou wouldst have words, eh?  I\'ll give thee a word or two!', 'Talk?  Here is what I have to say!', 'Pilgrim, I would speak no longer with thee.']
    priest.disposition = MonsterDisposition.HOSTILE
    g.pline(`"${cranky[g.rng.rn2(3)]}"`)
    return
  }
  if (!hasShrine(L, priest)) {
    g.pline('"Begone!  Thou desecratest this holy place with thy presence."')
    priest.disposition = MonsterDisposition.HOSTILE
    return
  }
  if (!heroGold(g)) {
    if (isCo && !strayed) {
      const pmoney = monGold(priest)
      if (pmoney > 0) {
        g.pline(`${pname} gives you ${pmoney === 1 ? 'one bit' : 'two bits'} for an ale.`)
        const gold = g.newObject(0, false)
        void gold
      } else g.pline(`${pname} preaches the virtues of poverty.`)
    } else g.pline(`${pname} is not interested.`)
    return
  }
  g.pline(`${pname} asks you for a contribution for the temple.`)
  g.getlin('How much will you offer?', text => {
    const offer = Math.max(0, Math.min(parseInt(text ?? '0', 10) || 0, heroGold(g)))
    const ulevel = g.w.hero.player.level
    const h = g.w.hero
    if (offer === 0) {
      g.pline('"Thou shalt regret thine action!"')
      if (isCo) g.adjalign(-1)
      return
    }
    const before = heroGold(g)
    breakConduct(g, 'gnostic')
    heroPays(g, offer, priest)
    g.pline(`You give the ${priestName(g, priest)} ${offer} gold piece${offer === 1 ? '' : 's'}.`)
    if (offer < ulevel * 200) {
      g.pline(before > offer * 2 ? '"Cheapskate."' : '"I thank thee for thy contribution."')
    } else if (offer < ulevel * 400) {
      g.pline('"Thou art indeed a pious individual."')
      if (before < offer * 2) {
        if (isCo && h.alignRecord <= -1) g.adjalign(1)
        g.pline('"I bestow upon thee a blessing."')
        h.player.intrinsics.add('clairvoyant')
      }
    } else if (offer < ulevel * 600 && ((h.ublessed ?? 0) < 20 && ((h.ublessed ?? 0) < 9 || !g.rng.rn2(h.ublessed ?? 1)))) {
      g.pline('"Thou hast been rewarded for thy devotion."')
      h.ublessed = (h.ublessed ?? 0) ? (h.ublessed ?? 0) + 1 : g.rng.rn1(3, 2)
    } else {
      g.pline('"Thy selfless generosity is deeply appreciated."')
      if (before < offer * 2 && isCo) {
        if (strayed) h.alignRecord = 0
        else g.adjalign(2)
      }
    }
  })
}

/** priest.c pri_move(): stay in the temple, near the altar; false = use normal AI */
export function priMove(g: GameEngine, priest: GameMonster): boolean {
  const L = g.level
  const p = priest.ispriest!
  if (priest.disposition === MonsterDisposition.HOSTILE || p.shrineLevel !== L.key) return false
  const room = L.rooms[p.templeRoom]
  if (!room || room.rtype !== RoomType.TEMPLE && L.at(priest.position.x, priest.position.y).roomNo !== p.templeRoom) return false
  const omx = priest.position.x
  const omy = priest.position.y
  let best: { x: number; y: number } | null = null
  let cnt = 0
  for (let dx = -1; dx <= 1; dx++)
    for (let dy = -1; dy <= 1; dy++) {
      if (!dx && !dy) continue
      const nx = omx + dx
      const ny = omy + dy
      if (!L.isOk(nx, ny) || L.at(nx, ny).roomNo !== p.templeRoom || !L.isPassable(nx, ny)) continue
      if (monsterManager.getMonsterAt(nx, ny, L.key) || (nx === g.heroPos.x && ny === g.heroPos.y)) continue
      if (nx === p.shrine.x && ny === p.shrine.y) continue
      // stay within a couple of squares of the altar
      if ((nx - p.shrine.x) ** 2 + (ny - p.shrine.y) ** 2 > 8) continue
      if (!g.rng.rn2(++cnt)) best = { x: nx, y: ny }
    }
  if (best && !g.rng.rn2(2)) monsterManager.moveMonster(priest.id, { x: best.x, y: best.y, z: L.key })
  return true
}
