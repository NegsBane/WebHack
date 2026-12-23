// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * The endgame - a port of NetHack 3.6.7:
 *   apply.c   use_bell(), use_candelabrum(), use_candle() (attaching candles)
 *   spell.c   deadbook(): reading the Book of the Dead
 *   mklev.c   mkinvokearea(), mkinvpos(): the stairs down to the Sanctum
 *   hack.c    invocation_message(): the vibrating square
 *   wizard.c  amulet(), the strategy and tactics of covetous monsters,
 *             aggravate(), clonewiz(), nasty(), resurrect(), intervene(),
 *             wizdead(), cuss()
 *   steal.c   stealamulet()
 *   do.c      goto_level(): the mysterious force in Gehennom
 *   mplayer.c create_mplayers() and minion.c gain_guardian_angel() for
 *             the Astral Plane (end.c final_level())
 */

import type { GameEngine } from '../GameEngine'
import { hcolor } from '../Hallucination'
import type { GameMonster } from '../../types/gameMonster'
import { MonsterAIState, MonsterDisposition, STRAT_WAITFORU } from '../../types/gameMonster'
import { ObjectClass } from '../../types/objects'
import type { ItemInstance } from '../items/Items'
import { ObjectType, xname, objDef, mkobj } from '../items/Items'
import { MONSTER_LIST } from '../../data/monsters'
import { MonsterFlags1, MonsterFlags2, MonsterFlags3, MonsterAttackType as AT } from '../../data/generated/nethackConstants'
import { SPFX, specAbility, isQuestArtifact, mkArtifact } from '../items/Artifacts'
import { monsterManager } from '../../systems/monsterManager'
import { makemon } from '../monsters/MonsterGen'
import { mongetsObj, mpickobj, mkmonmoney, mDowear } from '../monsters/MonsterItems'
import { morguemon } from '../world/SpecialRooms'
import { Terrain, TrapType, DoorState, IS_POOL, COLNO, ROWNO, type LevelId, type Point } from '../world/Level'
import { DungeonNum, inHell, inEndgame, isInvocationLevel } from '../world/Dungeon'
import { maketrap } from '../world/Traps'
import { wakeNearby } from '../actions/TrapActions'
import { comPager } from './Quest'
import { ROLE_DEFINITIONS } from '../../data/roleData'
import { CharacterValidator } from '../CharacterCreator'
import type { PlayerRole } from '../../types'

const O = ObjectType
const pm = (name: string) => MONSTER_LIST.findIndex(m => m.name === name)
const the = (s: string) => (/^the /i.test(s) ? 'the' + s.slice(3) : `the ${s}`)
const The = (s: string) => { const t = the(s); return t[0].toUpperCase() + t.slice(1) }
const dist2 = (a: Point, b: Point) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2
const BOLT_LIM = 8

/* ------------------------------------------------------------------ */
/* u.uhave                                                              */
/* ------------------------------------------------------------------ */

const carrying = (g: GameEngine, otyp: number) => g.w.hero.inv.getItems().find(o => o.otyp === otyp)
export const haveAmulet = (g: GameEngine) => !!carrying(g, O.AMULET_OF_YENDOR)
export const haveBell = (g: GameEngine) => !!carrying(g, O.BELL_OF_OPENING)
export const haveMenorah = (g: GameEngine) => !!carrying(g, O.CANDELABRUM_OF_INVOCATION)
export const haveBook = (g: GameEngine) => !!carrying(g, O.SPE_BOOK_OF_THE_DEAD)
const anyQuestArtifact = (o: ItemInstance) => !!o.oartifact && isQuestArtifact(o.oartifact, objDefRole(o))
/** any_quest_artifact(): the quest artifact of any role */
function objDefRole(o: ItemInstance): string {
  return o.oartifact ? (Object.keys(ROLE_DEFINITIONS).find(r => isQuestArtifact(o.oartifact!, r)) ?? '') : ''
}
const haveQuestArt = (g: GameEngine) => g.w.hero.inv.getItems().some(o => anyQuestArtifact(o) && isQuestArtifact(o.oartifact!, g.w.hero.player.role))

export const isWizard = (mon: GameMonster) => mon.monsterClass.name === 'Wizard of Yendor'
const isCovetous = (mon: GameMonster) => (mon.monsterClass.flags3 & MonsterFlags3.M3_COVETOUS) !== 0

/* ------------------------------------------------------------------ */
/* the invocation                                                       */
/* ------------------------------------------------------------------ */

/** invocation_pos(): the vibrating square, and not on the stairs */
export function onInvocationPos(g: GameEngine): boolean {
  const L = g.level
  const p = L.flags.invocationPos
  if (!p || !isInvocationLevel(g.w.dungeon, L.id)) return false
  const { x, y } = g.heroPos
  const t = L.at(x, y).typ
  return p.x === x && p.y === y && t !== Terrain.UPSTAIR && t !== Terrain.DNSTAIR
}

/** hack.c invocation_message() */
export function invocationMessage(g: GameEngine): void {
  if (!onInvocationPos(g)) return
  const h = g.w.hero
  g.stopOccupation()
  const where = h.usteed ? 'beneath your steed' : g.hasIntrinsic('levitation') || h.timeouts.levitation ? 'beneath you' : 'under your feet'
  g.pline(`You feel a strange vibration ${where}.`)
  h.uvibrated = true
  const c = carrying(g, O.CANDELABRUM_OF_INVOCATION)
  if (c && c.spe === 7 && c.lamplit) g.pline(`${The(xname(c, g.w.knowledge))} ${g.heroBlind() ? 'throbs palpably' : 'glows with a strange light'}!`)
}

/** apply.c use_bell() */
export function useBell(g: GameEngine, obj: ItemInstance): void {
  const ordinary = obj.otyp !== O.BELL_OF_OPENING || !obj.spe
  const invoking = obj.otyp === O.BELL_OF_OPENING && onInvocationPos(g)
  let learno = false
  let wakem = false
  g.pline(`You ring ${the(xname(obj, g.w.knowledge))}.`)
  if (g.w.hero.uswallow && ordinary) g.pline('But the sound is muffled.')
  else if (invoking && ordinary) {
    g.pline('But it makes no sound.')
    learno = true
  } else if (ordinary) {
    if (obj.cursed && !g.rng.rn2(4)) {
      const nymphs = MONSTER_LIST.map((m, i) => ({ m, i })).filter(e => e.m.symbol === 'n')
      const n = nymphs[g.rng.rn2(nymphs.length)]
      const spot = g.nearbyFree(g.heroPos)
      const mon = n && spot ? makemon(g.rng, n.i, spot.x, spot.y, g.level, g.heroForMonsters(), g.w.turn, { noInventory: true }) : null
      if (mon) {
        g.pline(`You summon ${/^[aeiou]/.test(mon.monsterClass.name) ? 'an' : 'a'} ${mon.monsterClass.name}!`)
        if (g.rng.rn2(100) >= 7) {
          g.pline(`${The(xname(obj, g.w.knowledge))} has shattered!`)
          g.w.hero.inv.useUp(obj)
        }
      }
    }
    wakem = true
  } else {
    // a charged Bell of Opening
    obj.spe--
    if (obj.cursed) {
      mkundead(g, g.heroPos)
      wakem = true
    } else if (invoking) {
      g.pline(`${The(xname(obj, g.w.knowledge))} issues an unsettling shrill sound...`)
      obj.age = g.w.turn
      learno = true
      wakem = true
    } else if (obj.blessed) {
      const n = openit(g)
      if (!n) g.pline('Nothing happens.')
      else {
        g.pline(n === 1 ? 'Something opens...' : 'Things open around you...')
        learno = true
      }
    } else if (findit(g)) learno = true
    else g.pline('Nothing happens.')
  }
  if (learno) {
    g.w.knowledge.discover(O.BELL_OF_OPENING)
    obj.known = true
  }
  if (wakem) wakeNearby(g, g.heroPos.x, g.heroPos.y, g.w.hero.player.level * 20)
}

/** apply.c use_candelabrum() */
export function useCandelabrum(g: GameEngine, obj: ItemInstance): void {
  const s = obj.spe !== 1 ? 'candles' : 'candle'
  const name = xname(obj, g.w.knowledge)
  if (obj.lamplit) {
    g.pline(`You snuff the ${s}.`)
    obj.lamplit = false
    g.updateVision()
    return
  }
  if (obj.spe <= 0) {
    g.pline(`This ${name} has no ${s}.`)
    return
  }
  if (g.w.hero.uswallow || obj.cursed) {
    if (!g.heroBlind()) g.pline(`The ${s} ${obj.spe !== 1 ? 'flicker' : 'flickers'} for a moment, then ${obj.spe !== 1 ? 'die' : 'dies'}.`)
    return
  }
  if (obj.spe < 7) {
    g.pline(`There ${obj.spe !== 1 ? 'are' : 'is'} only ${obj.spe} ${s} in ${the(name)}.`)
    if (!g.heroBlind()) g.pline(`${obj.spe === 1 ? 'It is' : 'They are'} lit.  ${The(name)} shines dimly.`)
  } else g.pline(`${The(name)}'s ${s} burn${g.heroBlind() ? '.' : ' brightly!'}`)
  if (!onInvocationPos(g)) {
    g.pline(`The ${s} ${obj.spe !== 1 ? 'are' : 'is'} being rapidly consumed!`)
    obj.lightTurns = Math.floor(((obj.lightTurns ?? 400) + 1) / 2)
  } else {
    if (obj.spe === 7) g.pline(g.heroBlind() ? `${The(name)} radiates a strange warmth!` : `${The(name)} glows with a strange light!`)
    obj.known = true
  }
  obj.lamplit = true
  obj.lightTurns = obj.lightTurns ?? 400
  g.updateVision()
}

/**
 * apply.c use_candle(): candles go onto the Candelabrum when the hero
 * carries it; returns false to light them as ordinary candles instead.
 */
export function useCandle(g: GameEngine, obj: ItemInstance, light: () => void): void {
  const cand = carrying(g, O.CANDELABRUM_OF_INVOCATION)
  if (!cand || cand.spe === 7) {
    light()
    return
  }
  const s = obj.quan !== 1 ? 'candles' : 'candle'
  g.yn(`Attach your ${s} to the candelabrum?`, c => {
    if (c !== 'y') {
      light()
      return
    }
    const inv = g.w.hero.inv
    const n = Math.min(obj.quan, 7 - cand.spe)
    const s2 = n !== 1 ? 'candles' : 'candle'
    g.pline(`You attach ${n}${!cand.spe ? '' : ' more'} ${s2} to ${the(xname(cand, g.w.knowledge))}.`)
    // the candelabrum burns as long as its shortest candle
    const left = obj.lightTurns ?? (obj.otyp === O.WAX_CANDLE ? 400 : 200)
    if (!cand.spe || (cand.lightTurns ?? 400) > left) cand.lightTurns = left
    cand.spe += n
    if (cand.lamplit && !obj.lamplit) g.pline(`The new ${s2} magically ${n !== 1 ? 'ignite' : 'ignites'}!`)
    else if (!cand.lamplit && obj.lamplit) g.pline(n > 1 ? 'They go out.' : 'It goes out.')
    if (n < 7 && cand.spe === 7) g.pline(`${The(xname(cand, g.w.knowledge))} now has seven${cand.lamplit ? ' lit' : ''} candles attached.`)
    inv.useUp(obj, n)
    g.updateVision()
    g.endHeroTurn()
  })
}

/** lock.c openit(): the blessed Bell opens the doors and boxes around the hero */
function openit(g: GameEngine): number {
  const L = g.level
  let num = 0
  for (let x = g.heroPos.x - 1; x <= g.heroPos.x + 1; x++)
    for (let y = g.heroPos.y - 1; y <= g.heroPos.y + 1; y++) {
      if (!L.isOk(x, y)) continue
      const loc = L.at(x, y)
      if (loc.typ === Terrain.SDOOR) {
        loc.typ = Terrain.DOOR
        loc.door = DoorState.ISOPEN
        num++
      } else if (loc.typ === Terrain.DOOR && (loc.door === DoorState.LOCKED || loc.door === DoorState.CLOSED)) {
        loc.door = DoorState.ISOPEN
        if (g.cansee(x, y)) g.pline('The door swings open!')
        num++
      }
      for (const o of L.objectsAt(x, y)) {
        if (o.olocked) {
          o.olocked = false
          if (g.cansee(x, y)) g.pline('Klick!')
          num++
        }
      }
    }
  if (num) g.updateVision()
  return num
}

/** detect.c findit(): the uncursed Bell reveals hidden doors, passages and traps */
function findit(g: GameEngine): boolean {
  const L = g.level
  let num = 0
  for (let x = g.heroPos.x - BOLT_LIM; x <= g.heroPos.x + BOLT_LIM; x++)
    for (let y = g.heroPos.y - BOLT_LIM; y <= g.heroPos.y + BOLT_LIM; y++) {
      if (!L.isOk(x, y)) continue
      const loc = L.at(x, y)
      if (loc.typ === Terrain.SDOOR) {
        loc.typ = Terrain.DOOR
        if (loc.door !== DoorState.LOCKED) loc.door = DoorState.CLOSED
        num++
      } else if (loc.typ === Terrain.SCORR) {
        loc.typ = Terrain.CORR
        num++
      }
      const t = L.trapAt(x, y)
      if (t && !t.tseen) {
        t.tseen = true
        num++
      }
    }
  if (num) g.updateVision()
  return num > 0
}

/** mon.c mkundead(): raise some undead around a spot */
export function mkundead(g: GameEngine, at: Point): void {
  const L = g.level
  let cnt = Math.floor((L.depth + 1) / 10) + g.rng.rnd(5)
  while (cnt--) {
    const mndx = morguemon(g, L)
    const spot = g.nearbyFree(at)
    if (mndx !== null && spot) makemon(g.rng, mndx, spot.x, spot.y, L, g.heroForMonsters(), g.w.turn)
  }
  L.flags.graveyard = true
}

/** spell.c deadbook(): reading the Book of the Dead */
export function deadbook(g: GameEngine, book: ItemInstance): void {
  const h = g.w.hero
  g.pline('You turn the pages of the Book of the Dead...')
  g.w.knowledge.discover(O.SPE_BOOK_OF_THE_DEAD)
  book.known = true
  if (onInvocationPos(g)) {
    if (book.cursed) {
      g.pline("The runes appear scrambled.  You can't read them!")
      return
    }
    if (!haveBell(g) || !haveMenorah(g)) {
      g.pline('A chill runs down your spine.')
      if (!haveBell(g)) g.pline('You hear a faint chime...')
      if (!haveMenorah(g)) g.pline("Vlad's doppelganger is amused.")
      return
    }
    let arti1 = false
    let arti2 = false
    let cursed = false
    for (const o of h.inv.getItems()) {
      if (o.otyp === O.CANDELABRUM_OF_INVOCATION && o.spe === 7 && o.lamplit) {
        if (!o.cursed) arti1 = true
        else cursed = true
      }
      if (o.otyp === O.BELL_OF_OPENING && g.w.turn - o.age < 5) {
        if (!o.cursed) arti2 = true
        else cursed = true
      }
    }
    if (cursed) {
      g.pline('The invocation fails!')
      g.pline('At least one of your artifacts is cursed...')
    } else if (arti1 && arti2) {
      const soon = g.rng.dice(2, 6)
      mkinvokearea(g)
      h.invoked = true
      // as if the Wizard had just been killed
      h.udemigod = true
      if (!h.udgCnt || h.udgCnt > soon) h.udgCnt = soon
    } else {
      g.pline('You have a feeling that something is amiss...')
      raiseDead(g)
    }
    return
  }
  if (book.cursed) raiseDead(g)
  else if (book.blessed) {
    for (const mon of monsterManager.getMonstersOnLevel(g.z)) {
      const undead = (mon.monsterClass.flags2 & MonsterFlags2.M2_UNDEAD) !== 0
      if (!undead || !g.cansee(mon.position.x, mon.position.y)) continue
      mon.disposition = MonsterDisposition.PEACEFUL
      if (Math.sign(mon.monsterClass.alignment) === Math.sign(g.heroAlign()) && dist2(mon.position, g.heroPos) < 4) {
        if (mon.mtame) mon.mtame = Math.min(20, mon.mtame + 1)
        else g.tamedog(mon, null)
      } else {
        mon.fleeing = true
      }
    }
  } else {
    g.pline(['Your ancestors are annoyed with you!', 'The headstones in the cemetery begin to move!', 'Oh my!  Your name appears in the book!'][g.rng.rn2(3)])
  }
}

function raiseDead(g: GameEngine): void {
  g.pline('You raised the dead!')
  if (!g.rng.rn2(3)) {
    const spot = g.nearbyFree(g.heroPos)
    const m = spot ? makemon(g.rng, pm('master lich'), spot.x, spot.y, g.level, g.heroForMonsters(), g.w.turn, { noInventory: true, hostile: true })
      ?? makemon(g.rng, pm('nalfeshnee'), spot.x, spot.y, g.level, g.heroForMonsters(), g.w.turn, { noInventory: true, hostile: true }) : null
    if (m) m.disposition = MonsterDisposition.HOSTILE
  }
  mkundead(g, g.heroPos)
}

/** mklev.c mkinvokearea(): the floor opens on stairs down to the Sanctum */
export function mkinvokearea(g: GameEngine): void {
  const L = g.level
  const p = L.flags.invocationPos!
  let xmin = p.x, xmax = p.x, ymin = p.y, ymax = p.y
  g.pline('The floor shakes violently under you!')
  g.pline('The walls around you begin to bend and crumble!')
  g.w.hero.utrap = 0
  g.w.hero.utraptype = ''
  const mkinvpos = (x: number, y: number, dist: number) => {
    if (x < 2 || y < 2 || x > COLNO - 3 || y > ROWNO - 3) return
    if (L.trapAt(x, y)) L.removeTrap(x, y)
    // clear boulders, leaving some rocks
    let makeRocks = dist !== 1 && dist !== 4 && dist !== 5
    for (const o of [...L.objectsAt(x, y)]) {
      if (o.otyp !== O.BOULDER) continue
      L.removeObject(o, x, y)
      if (makeRocks) {
        const rocks = g.newObject(O.ROCK, false)
        rocks.quan = g.rng.rn1(60, 7)
        L.placeObject(rocks, x, y)
        makeRocks = false
      }
    }
    const loc = L.at(x, y)
    loc.door = DoorState.NODOOR
    if (dist < 6) loc.lit = true
    switch (dist) {
      case 1:
        if (IS_POOL(loc.typ)) break
        loc.typ = Terrain.ROOM
        {
          const t = maketrap(L, x, y, TrapType.FIRE_TRAP, g.rng)
          if (t) t.tseen = true
        }
        break
      case 0: case 2: case 3: case 6:
        loc.typ = Terrain.ROOM
        break
      case 4: case 5:
        loc.typ = Terrain.MOAT
        break
    }
  }
  mkinvpos(xmin, ymin, 0)
  for (let dist = 1; dist < 7; dist++) {
    xmin--
    xmax++
    if (dist !== 3) {
      ymin--
      ymax++
      for (let i = xmin + 1; i < xmax; i++) {
        mkinvpos(i, ymin, dist)
        mkinvpos(i, ymax, dist)
      }
    }
    for (let i = ymin; i <= ymax; i++) {
      mkinvpos(xmin, i, dist)
      mkinvpos(xmax, i, dist)
    }
  }
  g.pline('You are standing at the top of a stairwell leading down!')
  const { x, y } = g.heroPos
  L.at(x, y).typ = Terrain.DNSTAIR
  L.dnstair = { x, y }
  for (const m of monsterManager.getMonstersOnLevel(L.key)) {
    // minliquid(): what can't swim, fly or breathe water drowns
    const f1 = m.monsterClass.flags1
    if (L.isPoolAt(m.position.x, m.position.y) && !(f1 & (MonsterFlags1.M1_SWIM | MonsterFlags1.M1_FLY | MonsterFlags1.M1_AMPHIBIOUS))) {
      if (g.cansee(m.position.x, m.position.y)) g.pline(`${g.monName(m, true)} drowns.`)
      g.killMonster(m, false, true)
    }
  }
  g.updateVision()
}

/* ------------------------------------------------------------------ */
/* carrying the Amulet                                                  */
/* ------------------------------------------------------------------ */

/** wizard.c amulet(): the Amulet feels hot near a portal, and wakes the Wizard */
export function amulet(g: GameEngine): void {
  const h = g.w.hero
  const amu = h.inv.getItems().find(o => o.otyp === O.AMULET_OF_YENDOR && (h.inv.isWorn(o) || h.inv.weapon === o))
  if (amu && !g.rng.rn2(15)) {
    const portal = [...g.level.traps.values()].find(t => t.ttyp === TrapType.MAGIC_PORTAL)
    if (portal) {
      const du = dist2(portal, g.heroPos)
      const name = The(xname(amu, g.w.knowledge))
      if (du <= 9) g.pline(`${name} feels hot!`)
      else if (du <= 64) g.pline(`${name} feels very warm.`)
      else if (du <= 144) g.pline(`${name} feels warm.`)
    }
  }
  for (const mon of monsterManager.getMonstersOnLevel(g.z)) {
    if (isWizard(mon) && mon.aiState === MonsterAIState.SLEEPING && !g.rng.rn2(40)) {
      mon.aiState = MonsterAIState.HUNTING
      if (dist2(mon.position, g.heroPos) > 2) g.pline('You get the creepy feeling that somebody noticed your taking the Amulet.')
      return
    }
  }
}

/**
 * do.c goto_level(): climbing in Gehennom with the Amulet, a mysterious
 * force may send the hero back down.  Returns the level to go to instead,
 * or null to go on as planned.
 */
export function mysteriousForce(g: GameEngine, to: LevelId): LevelId | null {
  const here = g.w.uz
  if (!inHell(g.w.dungeon, here) || to.dnum !== here.dnum || to.dlevel >= here.dlevel || !haveAmulet(g)) return null
  const d = g.w.dungeon.dungeons[here.dnum]
  if (here.dlevel >= d.numLevels - 3 || g.rng.rn2(4)) return null
  const odds = 3 + g.heroAlign()
  const diff = odds <= 1 ? 0 : g.rng.rn2(odds)
  g.pline('A mysterious force momentarily surrounds you...')
  if (!diff) return { ...here }
  return { dnum: here.dnum, dlevel: Math.min(d.numLevels - 1, here.dlevel + g.rng.rnd(diff)) }
}

/* ------------------------------------------------------------------ */
/* covetous monsters: wizard.c strategy() and tactics()                 */
/* ------------------------------------------------------------------ */

type Strat = { kind: 'none' } | { kind: 'heal' } | { kind: 'player' | 'ground' | 'monster'; x: number; y: number; otyp: number }

const WANTS: Array<[number, number]> = [
  [MonsterFlags3.M3_WANTSAMUL, O.AMULET_OF_YENDOR],
  [MonsterFlags3.M3_WANTSBELL, O.BELL_OF_OPENING],
  [MonsterFlags3.M3_WANTSCAND, O.CANDELABRUM_OF_INVOCATION],
  [MonsterFlags3.M3_WANTSBOOK, O.SPE_BOOK_OF_THE_DEAD],
  [MonsterFlags3.M3_WANTSARTI, 0]
]

const matches = (o: ItemInstance, otyp: number) => (otyp ? o.otyp === otyp : anyQuestArtifact(o))

function youHave(g: GameEngine, mask: number): boolean {
  switch (mask) {
    case MonsterFlags3.M3_WANTSAMUL: return haveAmulet(g)
    case MonsterFlags3.M3_WANTSBELL: return haveBell(g)
    case MonsterFlags3.M3_WANTSCAND: return haveMenorah(g)
    case MonsterFlags3.M3_WANTSBOOK: return haveBook(g)
    case MonsterFlags3.M3_WANTSARTI: return haveQuestArt(g)
  }
  return false
}

/** target_on() */
function targetOn(g: GameEngine, mask: number, mon: GameMonster): Strat {
  if (!(mon.monsterClass.flags3 & mask)) return { kind: 'none' }
  const otyp = WANTS.find(w => w[0] === mask)![1]
  if ((mon.minvent ?? []).some(o => matches(o, otyp))) return { kind: 'none' }
  if (youHave(g, mask)) return { kind: 'player', x: g.heroPos.x, y: g.heroPos.y, otyp }
  for (const [k, list] of g.level.objects) {
    if (list.some(o => matches(o, otyp))) {
      const [x, y] = k.split(',').map(Number)
      return { kind: 'ground', x, y, otyp }
    }
  }
  for (const m2 of monsterManager.getMonstersOnLevel(g.z)) {
    if (m2 === mon || !(m2.minvent ?? []).some(o => matches(o, otyp))) continue
    // seeking the Amulet, leave the Wizard and the temple priests alone
    if (otyp === O.AMULET_OF_YENDOR && (isWizard(m2) || m2.ispriest)) continue
    return { kind: 'monster', x: m2.position.x, y: m2.position.y, otyp }
  }
  return { kind: 'none' }
}

/** strategy() */
function strategy(g: GameEngine, mon: GameMonster): Strat {
  if (!isCovetous(mon) || mon.isshk || mon.ispriest) return { kind: 'none' }
  let dstrat: Strat
  switch (Math.floor((mon.currentHP * 3) / Math.max(1, mon.maxHP))) {
    case 0: return { kind: 'heal' }
    case 1:
      if (!isWizard(mon)) return { kind: 'heal' }
      dstrat = { kind: 'heal' }
      break
    case 2: dstrat = { kind: 'heal' }; break
    default: dstrat = { kind: 'none' }
  }
  const A = MonsterFlags3
  const order = g.w.hero.invoked
    ? [A.M3_WANTSAMUL, A.M3_WANTSARTI, A.M3_WANTSBOOK, A.M3_WANTSBELL, A.M3_WANTSCAND]
    : [A.M3_WANTSAMUL, A.M3_WANTSBOOK, A.M3_WANTSBELL, A.M3_WANTSCAND, A.M3_WANTSARTI]
  for (const mask of order) {
    const s = targetOn(g, mask, mon)
    if (s.kind !== 'none') return s
  }
  return dstrat
}

/** the stairs a fleeing covetous monster heals on (choose_stairs) */
function chooseStairs(g: GameEngine): Point | null {
  const L = g.level
  return L.upstair ?? L.upladder ?? L.sstairs ?? null
}

/** mnexto(): next to the hero */
function mnexto(g: GameEngine, mon: GameMonster): void {
  const spot = g.nearbyFree(g.heroPos)
  if (spot) monsterManager.moveMonster(mon.id, { x: spot.x, y: spot.y, z: g.z })
}

/** tactics(): what a covetous monster does before it fights; true if it used its move */
export function tactics(g: GameEngine, mon: GameMonster): boolean {
  const strat = strategy(g, mon)
  const { x: mx, y: my } = mon.position
  switch (strat.kind) {
    case 'heal': {
      const st = chooseStairs(g)
      mon.mavenge = true
      if (/^wizard[123]$/.test(g.level.special ?? '') || (isWizard(mon) && !st && !(mon.minvent ?? []).some(o => o.otyp === O.AMULET_OF_YENDOR))) {
        if (!g.rng.rn2(3 + Math.floor(mon.currentHP / 10))) g.rlocMonster(mon)
      } else if (st && (mx !== st.x || my !== st.y)) {
        if (!monsterManager.getMonsterAt(st.x, st.y, g.z) && !(g.heroPos.x === st.x && g.heroPos.y === st.y)) {
          monsterManager.moveMonster(mon.id, { x: st.x, y: st.y, z: g.z })
        }
      }
      if (dist2(mon.position, g.heroPos) > BOLT_LIM * BOLT_LIM && mon.currentHP <= mon.maxHP - 8) {
        mon.currentHP += g.rng.rnd(8)
        return true
      }
      if (!g.rng.rn2(!mon.fleeing ? 5 : 33)) mnexto(g, mon)
      return false
    }
    case 'none':
      // harass
      if (!g.rng.rn2(!mon.fleeing ? 5 : 33)) mnexto(g, mon)
      return false
    case 'player':
      mnexto(g, mon)
      return false
    case 'ground': {
      if (!monsterManager.getMonsterAt(strat.x, strat.y, g.z) || (mx === strat.x && my === strat.y)) {
        // teleport to it and pick it up
        monsterManager.moveMonster(mon.id, { x: strat.x, y: strat.y, z: g.z })
        const obj = g.level.objectsAt(strat.x, strat.y).find(o => matches(o, strat.otyp))
        if (!obj) return false
        if (g.cansee(strat.x, strat.y)) g.pline(`${g.monName(mon, true)} picks up ${g.itemName(obj)}.`)
        g.level.removeObject(obj, strat.x, strat.y)
        mpickobj(mon, obj)
        return true
      }
      if (!g.rng.rn2(5)) mnexto(g, mon)
      return false
    }
    case 'monster': {
      const spot = g.nearbyFree({ x: strat.x, y: strat.y })
      if (spot) monsterManager.moveMonster(mon.id, { x: spot.x, y: spot.y, z: g.z })
      return false
    }
  }
  return false
}

/** steal.c stealamulet(): the Wizard (AD_SAMU) takes one of the special items */
export function stealAmulet(g: GameEngine, mon: GameMonster): void {
  const h = g.w.hero
  const inv = h.inv.getItems()
  let otmp: ItemInstance | undefined
  // the quest artifact first, then the real Amulet (or a fake), the Bell, the Book, the Candelabrum
  if (haveQuestArt(g) && !g.rng.rn2(2)) otmp = inv.find(o => anyQuestArtifact(o))
  if (!otmp && haveAmulet(g)) otmp = inv.find(o => o.otyp === O.AMULET_OF_YENDOR || o.otyp === O.CHEAP_PLASTIC_IMITATION_OF_THE_AMULET_OF_YENDOR)
  if (!otmp) {
    const special = inv.filter(o => o.otyp === O.BELL_OF_OPENING || o.otyp === O.SPE_BOOK_OF_THE_DEAD || o.otyp === O.CANDELABRUM_OF_INVOCATION)
    if (special.length) otmp = special[g.rng.rn2(special.length)]
  }
  if (!otmp) return
  if (h.inv.isWorn(otmp)) h.inv.remove(otmp)
  if (h.inv.weapon === otmp) h.inv.wield(null)
  h.inv.removeItem(otmp)
  mpickobj(mon, otmp)
  g.pline(`${g.monName(mon, true)} stole ${g.itemName(otmp)}!`)
  g.rlocMonster(mon)
}

/* ------------------------------------------------------------------ */
/* harassment                                                          */
/* ------------------------------------------------------------------ */

/** aggravate(): wake everything up */
export function aggravate(g: GameEngine): void {
  for (const m of monsterManager.getMonstersOnLevel(g.z)) {
    m.mstrategy = (m.mstrategy ?? 0) & ~STRAT_WAITFORU
    if (m.aiState === MonsterAIState.SLEEPING) m.aiState = MonsterAIState.HUNTING
    if ((m.frozenTimer ?? 0) > 0 && !g.rng.rn2(5)) m.frozenTimer = 0
  }
}

const WIZAPP = ['human', 'water demon', 'vampire', 'red dragon', 'troll', 'umber hulk', 'xorn', 'xan', 'cockatrice', 'floating eye', 'guardian naga', 'trapper']

/** clonewiz(): "Double Trouble..." */
export function clonewiz(g: GameEngine): void {
  const spot = g.nearbyFree(g.heroPos)
  if (!spot) return
  const w = makemon(g.rng, pm('Wizard of Yendor'), spot.x, spot.y, g.level, g.heroForMonsters(), g.w.turn, { hostile: true, noWait: true })
  if (!w) return
  w.aiState = MonsterAIState.HUNTING
  w.mtame = 0
  w.disposition = MonsterDisposition.HOSTILE
  if (!haveAmulet(g) && g.rng.rn2(2)) mpickobj(w, g.newObject(O.CHEAP_PLASTIC_IMITATION_OF_THE_AMULET_OF_YENDOR, true))
  const app = MONSTER_LIST[pm(WIZAPP[g.rng.rn2(WIZAPP.length)])]
  if (app) w.disguise = { symbol: app.symbol, color: app.colorIndex ?? 7 }
}

const NASTIES = [
  'cockatrice', 'ettin', 'stalker', 'minotaur', 'owlbear', 'purple worm', 'xan', 'umber hulk', 'xorn', 'zruty', 'leocrotta',
  'baluchitherium', 'carnivorous ape', 'fire elemental', 'jabberwock', 'iron golem', 'ochre jelly', 'green slime',
  'black dragon', 'red dragon', 'arch-lich', 'vampire lord', 'master mind flayer', 'disenchanter', 'winged gargoyle',
  'storm giant', 'Olog-hai', 'elf-lord', 'Elvenking', 'ogre king', 'captain', 'gremlin',
  'silver dragon', 'orange dragon', 'green dragon', 'yellow dragon', 'guardian naga', 'fire giant', 'Aleax', 'couatl',
  'horned devil', 'barbed devil'
]

/** nasty(): summon nasty monsters (summoner null = the late-game harassment) */
export function nasty(g: GameEngine, summoner: GameMonster | null): number {
  const castalign = summoner ? Math.sign(summoner.monsterClass.alignment) : 0
  const ulevel = g.w.hero.player.level
  const tmp = ulevel > 3 ? Math.floor(ulevel / 3) : 1
  let count = 0
  const around = summoner?.position ?? g.heroPos
  for (let i = g.rng.rnd(tmp); i > 0 && count < 10; --i) {
    for (let j = 0; j < 20; j++) {
      let idx: number
      let tries = 0
      do {
        idx = pm(NASTIES[g.rng.rn2(NASTIES.length)])
        const m = MONSTER_LIST[idx]
        const caster = m.attacks.some(a => a.attackType === AT.AT_MAGC)
        const bad = summoner && ((caster && m.difficulty >= summoner.monsterClass.difficulty) ||
          (summoner.monsterClass.symbol === '&' && m.symbol === 'A') || (summoner.monsterClass.symbol === 'A' && m.symbol === '&'))
        if (!bad) break
      } while (++tries < 50)
      const spot = g.nearbyFree(around)
      if (!spot) continue
      const mon = makemon(g.rng, idx, spot.x, spot.y, g.level, g.heroForMonsters(), g.w.turn, { hostile: true })
        ?? makemon(g.rng, null, spot.x, spot.y, g.level, g.heroForMonsters(), g.w.turn)
      if (mon) {
        mon.aiState = MonsterAIState.HUNTING
        mon.disposition = MonsterDisposition.HOSTILE
        mon.mtame = 0
        mon.specUsed = g.rng.rnd(4)
        if (++count >= 10 || mon.monsterClass.alignment === 0 || Math.sign(mon.monsterClass.alignment) === castalign) break
      }
    }
  }
  return count
}

/** resurrect(): the Wizard comes back */
export function resurrect(g: GameEngine): void {
  const spot = g.nearbyFree(g.heroPos)
  if (!spot) return
  const w = makemon(g.rng, pm('Wizard of Yendor'), spot.x, spot.y, g.level, g.heroForMonsters(), g.w.turn, { hostile: true, noWait: true })
  if (!w) return
  w.aiState = MonsterAIState.HUNTING
  w.disposition = MonsterDisposition.HOSTILE
  w.mtame = 0
  if (!g.w.hero.timeouts.deaf) {
    g.pline('A voice booms out...')
    g.pline('"So thou thought thou couldst kill me, fool."')
  }
}

/** rndcurse(): a black glow curses some of your things */
export function rndcurse(g: GameEngine): void {
  const h = g.w.hero
  if (h.inv.weapon?.oartifact && specAbility(h.inv.weapon, SPFX.ATTK) && h.inv.weapon && /Magicbane/.test(g.itemName(h.inv.weapon)) && g.rng.rn2(20)) {
    g.pline('You feel a malignant aura surround the magic-absorbing blade.')
    return
  }
  const antimagic = g.hasIntrinsic('magic_resistance')
  if (antimagic) g.pline('You feel a malignant aura surround you.')
  const items = h.inv.getItems().filter(o => objDef(o.otyp).objectClass !== ObjectClass.COIN_CLASS)
  if (!items.length) return
  for (let cnt = g.rng.rnd(Math.floor(6 / ((antimagic ? 1 : 0) + 1))); cnt > 0; cnt--) {
    const o = items[g.rng.rn2(items.length)]
    if (o.cursed) continue
    if (o.oartifact && specAbility(o, SPFX.INTEL) && g.rng.rn2(10) < 8) {
      g.pline(`${The(xname(o, g.w.knowledge))} resists!`)
      continue
    }
    if (o.blessed) o.blessed = false
    else o.cursed = true
  }
}

/** intervene(): trouble for the one who did in the Wizard */
export function intervene(g: GameEngine): void {
  const astral = g.level.special === 'astral'
  const which = astral ? g.rng.rnd(4) : g.rng.rn2(6)
  switch (which) {
    case 0:
    case 1:
      g.pline('You feel vaguely nervous.')
      break
    case 2:
      if (!g.heroBlind()) g.pline(`You notice a ${hcolor(g, 'black')} glow surrounding you.`)
      rndcurse(g)
      break
    case 3:
      aggravate(g)
      break
    case 4:
      nasty(g, null)
      break
    case 5:
      resurrect(g)
      break
  }
}

/** wizdead(): the Wizard died */
export function wizdead(g: GameEngine): void {
  const h = g.w.hero
  if (!h.udemigod) {
    h.udemigod = true
    h.udgCnt = g.rng.rn1(250, 50)
  }
}

const INSULTS = ['antic', 'blackguard', 'caitiff', 'chucklehead', 'coistrel', 'craven', 'cretin', 'cur', 'dastard', 'demon fodder',
  'dimwit', 'dolt', 'fool', 'footpad', 'imbecile', 'knave', 'maledict', 'miscreant', 'niddering', 'poltroon', 'rattlepate',
  'reprobate', 'scapegrace', 'varlet', 'villein', 'wittol', 'worm', 'wretch']
const MALEDICTIONS = ['Hell shall soon claim thy remains,', 'I chortle at thee, thou pathetic', 'Prepare to die, thou',
  'Resistance is useless,', 'Surrender or die, thou', 'There shall be no mercy, thou', 'Thou shalt repent of thy cunning,',
  'Thou art as a flea to me,', 'Thou art doomed,', 'Thy fate is sealed,', 'Verily, thou shalt be one dead']

/** cuss(): insults from the Wizard, angels and demons */
export function cuss(g: GameEngine, mon: GameMonster): void {
  if (g.w.hero.timeouts.deaf) return
  const insult = () => INSULTS[g.rng.rn2(INSULTS.length)]
  if (isWizard(mon)) {
    if (!g.rng.rn2(5)) g.pline(`${g.monName(mon, true)} laughs fiendishly.`)
    else if (haveAmulet(g) && !g.rng.rn2(INSULTS.length)) g.pline(`"Relinquish the amulet, ${insult()}!"`)
    else if (g.w.hero.player.hitPoints < 5 && !g.rng.rn2(2)) g.pline(g.rng.rn2(2) ? `"Even now thy life force ebbs, ${insult()}!"` : `"Savor thy breath, ${insult()}, it be thy last!"`)
    else if (mon.currentHP < 5 && !g.rng.rn2(2)) g.pline(g.rng.rn2(2) ? '"I shall return."' : '"I\'ll be back."')
    else g.pline(`"${MALEDICTIONS[g.rng.rn2(MALEDICTIONS.length)]} ${insult()}!"`)
  } else if (mon.monsterClass.flags2 & MonsterFlags2.M2_MINION && mon.monsterClass.alignment > 0) {
    // QT_ANGELIC: the lawful minions' sayings
    comPager(g, g.rng.rn2(19) + 10)
  } else if (!g.rng.rn2(mon.monsterClass.flags2 & MonsterFlags2.M2_MINION ? 100 : 5)) {
    g.pline(`${g.monName(mon, true)} casts aspersions on your ancestry.`)
  } else comPager(g, g.rng.rn2(20) + 30)
}

/* ------------------------------------------------------------------ */
/* once a turn                                                          */
/* ------------------------------------------------------------------ */

/** allmain.c: the Amulet and the Wizard's interventions */
export function everyTurn(g: GameEngine): void {
  const h = g.w.hero
  if (haveAmulet(g)) amulet(g)
  if (h.udemigod) {
    if (h.udgCnt) h.udgCnt--
    if (!h.udgCnt) {
      intervene(g)
      h.udgCnt = g.rng.rn1(200, 50)
    }
  }
}

/* ------------------------------------------------------------------ */
/* the Astral Plane                                                     */
/* ------------------------------------------------------------------ */

const ROLE_MONSTERS: Array<[string, PlayerRole]> = [
  ['archeologist', 'Archeologist'], ['barbarian', 'Barbarian'], ['caveman', 'Caveman'], ['healer', 'Healer'], ['knight', 'Knight'],
  ['monk', 'Monk'], ['priest', 'Priest'], ['ranger', 'Ranger'], ['rogue', 'Rogue'], ['samurai', 'Samurai'], ['tourist', 'Tourist'],
  ['valkyrie', 'Valkyrie'], ['wizard', 'Wizard']
]
const DEVELOPERS = ['Alex', 'Dave', 'Dean', 'Derek', 'Eric', 'Izchak', 'Janet', 'Jessie', 'Ken', 'Kevin', 'Michael', 'Mike', 'Pasi',
  'Pat', 'Patric', 'Paul', 'Sean', 'Steve', 'Timo', 'Warwick', 'Bill', 'Keizo', 'Stephen', 'Yitzhak', 'Andy', 'Gregg', 'Janne',
  'Keni', 'Olaf', 'Richard', 'Chris', 'Jon', 'Jonathan', 'Wang', 'Marvin', 'Dion', 'Helge', 'Ron', 'Joshua']

/** rnd_class(): a random object type between two (inclusive) */
const rndClass = (g: GameEngine, a: number, b: number) => g.rng.rn1(b - a + 1, a)

/** mplayer.c mk_mplayer() for the endgame ("special") */
function mkMplayer(g: GameEngine, idx: number, role: PlayerRole, x: number, y: number): GameMonster | null {
  const mon = makemon(g.rng, idx, x, y, g.level, g.heroForMonsters(), g.w.turn, { hostile: true, noInventory: true })
  if (!mon) return null
  mon.level = g.rng.rn1(16, 15)
  mon.maxHP = mon.currentHP = g.rng.dice(mon.level, 10) + 30 + g.rng.rnd(30)
  const female = (MONSTER_LIST[idx].flags2 & MonsterFlags2.M2_FEMALE) !== 0
  let nm = DEVELOPERS[g.rng.rn2(DEVELOPERS.length)]
  if (female && nm !== 'Janet') nm = g.rng.rn2(2) ? 'Maud' : 'Eve'
  mon.female = female || nm === 'Janet'
  mon.name = `${nm} the ${CharacterValidator.getTitle(role, mon.level, mon.female ? 'female' : 'male')}`
  mongetsObj(g, mon, O.CHEAP_PLASTIC_IMITATION_OF_THE_AMULET_OF_YENDOR)
  mon.disposition = MonsterDisposition.HOSTILE
  mon.aiState = MonsterAIState.HUNTING
  const NONE = -1
  let weapon = !g.rng.rn2(2) ? O.LONG_SWORD : rndClass(g, O.SPEAR, O.BULLWHIP)
  let armor = rndClass(g, O.GRAY_DRAGON_SCALE_MAIL, O.YELLOW_DRAGON_SCALE_MAIL)
  let cloak = !g.rng.rn2(8) ? NONE : rndClass(g, O.OILSKIN_CLOAK, O.CLOAK_OF_DISPLACEMENT)
  let helm = !g.rng.rn2(8) ? NONE : rndClass(g, O.ELVEN_LEATHER_HELM, O.HELM_OF_TELEPATHY)
  let shield = !g.rng.rn2(8) ? NONE : rndClass(g, O.ELVEN_SHIELD, O.SHIELD_OF_REFLECTION)
  const rn2 = (n: number) => g.rng.rn2(n)
  switch (role) {
    case 'Archeologist': if (rn2(2)) weapon = O.BULLWHIP; break
    case 'Barbarian':
      if (rn2(2)) { weapon = rn2(2) ? O.TWO_HANDED_SWORD : O.BATTLE_AXE; shield = NONE }
      if (rn2(2)) armor = rndClass(g, O.PLATE_MAIL, O.CHAIN_MAIL)
      if (helm === O.HELM_OF_BRILLIANCE) helm = NONE
      break
    case 'Caveman':
      if (rn2(4)) weapon = O.MACE
      else if (rn2(2)) weapon = O.CLUB
      if (helm === O.HELM_OF_BRILLIANCE) helm = NONE
      break
    case 'Healer':
      if (rn2(4)) weapon = O.QUARTERSTAFF
      else if (rn2(2)) weapon = rn2(2) ? O.UNICORN_HORN : O.SCALPEL
      if (rn2(4)) helm = rn2(2) ? O.HELM_OF_BRILLIANCE : O.HELM_OF_TELEPATHY
      if (rn2(2)) shield = NONE
      break
    case 'Knight':
      if (rn2(4)) weapon = O.LONG_SWORD
      if (rn2(2)) armor = rndClass(g, O.PLATE_MAIL, O.CHAIN_MAIL)
      break
    case 'Monk':
      weapon = !rn2(3) ? O.SHURIKEN : NONE
      armor = NONE
      cloak = O.ROBE
      if (rn2(2)) shield = NONE
      break
    case 'Priest':
      if (rn2(2)) weapon = O.MACE
      if (rn2(2)) armor = rndClass(g, O.PLATE_MAIL, O.CHAIN_MAIL)
      if (rn2(4)) cloak = O.ROBE
      if (rn2(4)) helm = rn2(2) ? O.HELM_OF_BRILLIANCE : O.HELM_OF_TELEPATHY
      if (rn2(2)) shield = NONE
      break
    case 'Ranger': if (rn2(2)) weapon = O.ELVEN_DAGGER; break
    case 'Rogue': if (rn2(2)) weapon = rn2(2) ? O.SHORT_SWORD : O.ORCISH_DAGGER; break
    case 'Samurai': if (rn2(2)) weapon = O.KATANA; break
    case 'Tourist': break
    case 'Valkyrie':
      if (rn2(2)) weapon = O.WAR_HAMMER
      if (rn2(2)) armor = rndClass(g, O.PLATE_MAIL, O.CHAIN_MAIL)
      break
    case 'Wizard':
      if (rn2(4)) weapon = rn2(2) ? O.QUARTERSTAFF : O.ATHAME
      if (rn2(2)) {
        armor = rn2(2) ? O.BLACK_DRAGON_SCALE_MAIL : O.SILVER_DRAGON_SCALE_MAIL
        cloak = O.CLOAK_OF_MAGIC_RESISTANCE
      }
      if (rn2(4)) helm = O.HELM_OF_BRILLIANCE
      shield = NONE
      break
  }
  if (weapon !== NONE) {
    const w = g.newObject(weapon, true)
    w.spe = g.rng.rn1(5, 4)
    if (!rn2(3)) w.erodeproof = true
    if (rn2(2)) mkArtifact(rn2, w, null)
    mpickobj(mon, w)
  }
  if (!rn2(10)) mongetsObj(g, mon, rn2(3) ? O.LUCKSTONE : O.LOADSTONE)
  const wear = (otyp: number) => {
    if (otyp === NONE) return
    const o = g.newObject(otyp, true)
    o.spe = rn2(3) ? g.rng.rn1(3, 1) : 0
    o.cursed = false
    if (!rn2(3)) o.erodeproof = true
    mpickobj(mon, o)
  }
  wear(armor)
  wear(cloak)
  wear(helm)
  wear(shield)
  if (weapon === O.WAR_HAMMER) wear(O.GAUNTLETS_OF_POWER)
  else if (rn2(8)) wear(rndClass(g, O.LEATHER_GLOVES, O.GAUNTLETS_OF_DEXTERITY))
  if (rn2(8)) wear(rndClass(g, O.LOW_BOOTS, O.LEVITATION_BOOTS))
  mDowear(g, mon, true)
  for (let q = rn2(3) ? rn2(3) : rn2(16); q > 0; q--) mongetsObj(g, mon, rndClass(g, O.DILITHIUM_CRYSTAL, O.JADE))
  mkmonmoney(g, mon, rn2(1000))
  for (let q = rn2(10); q > 0; q--) mpickobj(mon, mkobj(g.ctxCreate()))
  return mon
}

/** create_mplayers(): the other adventurers on the Astral Plane */
function createMplayers(g: GameEngine, num: number): void {
  const L = g.level
  while (num) {
    const [name, role] = ROLE_MONSTERS[g.rng.rn2(ROLE_MONSTERS.length)]
    const idx = pm(name)
    let x = 0, y = 0
    let tryct = 0
    do {
      x = g.rng.rn1(COLNO - 4, 2)
      y = g.rng.rnd(ROWNO - 2)
    } while (!(L.isOk(x, y) && L.isDryPassable(x, y) && !monsterManager.getMonsterAt(x, y, L.key) && !(x === g.heroPos.x && y === g.heroPos.y)) && tryct++ <= 50)
    if (tryct > 50) return
    if (idx >= 0) mkMplayer(g, idx, role, x, y)
    num--
  }
}

/** minion.c gain_guardian_angel() */
function gainGuardianAngel(g: GameEngine): void {
  const h = g.w.hero
  h.timeouts.deaf = 0
  if (g.hasIntrinsic('conflict')) {
    g.pline('A voice booms:')
    g.pline('"Thy desire for conflict shall be fulfilled!"')
    for (let i = g.rng.rnd(4); i > 0; i--) {
      const spot = g.nearbyFree(g.heroPos)
      const a = spot ? makemon(g.rng, pm('Angel'), spot.x, spot.y, g.level, g.heroForMonsters(), g.w.turn, { hostile: true }) : null
      if (a) a.aiState = MonsterAIState.HUNTING
    }
  } else if (h.alignRecord > 8) {
    g.pline('A voice whispers:')
    g.pline('"Thou hast been worthy of me!"')
    const spot = g.nearbyFree(g.heroPos)
    const angel = spot ? makemon(g.rng, pm('Angel'), spot.x, spot.y, g.level, g.heroForMonsters(), g.w.turn, { peaceful: true, noInventory: true }) : null
    if (!angel) return
    g.pline(g.heroBlind() ? 'You feel the presence of a friendly angel near you.' : 'An angel appears near you.')
    angel.isminion = { align: g.heroAlign() }
    angel.mtame = 10
    angel.disposition = MonsterDisposition.PEACEFUL
    angel.level = g.rng.rn1(8, 15)
    angel.maxHP = angel.currentHP = g.rng.dice(angel.level, 10) + 30 + g.rng.rnd(30)
    const saber = g.newObject(O.SILVER_SABER, false)
    saber.blessed = true
    saber.cursed = false
    if (saber.spe < 4) saber.spe += g.rng.rnd(4)
    mpickobj(angel, saber)
    mongetsObj(g, angel, O.AMULET_OF_REFLECTION)
    mDowear(g, angel, true)
  }
}

/** end.c final_level(): arriving on the Astral Plane */
export function finalLevel(g: GameEngine): void {
  if (!inEndgame(g.w.uz)) return
  createMplayers(g, g.rng.rn1(4, 3))
  gainGuardianAngel(g)
}

/** the Plane of Earth: the first endgame level, reached by the Amulet */
export const EARTH: LevelId = { dnum: DungeonNum.ENDGAME, dlevel: 5 }
