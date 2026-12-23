// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Monster turns - after NetHack 3.6.7 monmove.c:
 *   disturb()     waking sleeping monsters
 *   dochug()      decide between moving, using items and attacking
 *   m_move()      choose a square (mfndpos + the approach/flee loop)
 *   gettrack()    follow the hero's trail when out of sight
 *   onscary()     Elbereth and scrolls of scare monster
 * and mon.c mcalcmove() / mon_regen().
 *
 * Shopkeepers, priests and pets have their own movement (shops/, Pets.ts);
 * item use and ranged attacks are in MonsterRanged.ts.
 */

import { GameMonster, MonsterAIState, MonsterDisposition, STRAT_WAITFORU, STRAT_CLOSE, STRAT_WAITMASK } from '../../types/gameMonster'
import { MonsterFlags1, MonsterFlags2, MonsterFlags3 } from '../../data/generated/nethackConstants'
import { MonsterSound } from '../../types/monsters'
import { Level, Terrain, DoorState, IS_ROCK, IS_POOL, IS_LAVA, isWall, type Point, type Trap } from '../world/Level'
import { ObjectType } from '../items/Items'
import { NORMAL_SPEED, verysmall } from '../combat/Combat'
import type { RandomNumberGenerator } from '../../utils/rng'

export interface MonsterTurnContext {
  rng: RandomNumberGenerator
  level: Level
  hero: Point
  heroStealthy: boolean
  heroInvisible: boolean
  heroAggravates: boolean
  turn: number
  /** hero's recent positions, newest first (hack.c settrack / u.utrack) */
  track: Point[]
  monsterAt(x: number, y: number): GameMonster | undefined
  moveMonster(mon: GameMonster, x: number, y: number): void
  /** mattacku(); returns true if the monster died doing it */
  attackHero(mon: GameMonster): boolean
  /** a monster opened (unlocked, smashed) a door at x,y */
  doorOpened(mon: GameMonster, x: number, y: number, how?: 'unlock' | 'smash'): void
  /** a message the hero gets (feeling a draft, hearing rock) */
  message?(text: string): void
  /** a dug-out boulder or rock */
  dropRock?(x: number, y: number, boulder: boolean): void
  /** clear_path() between two points */
  clearPath(x0: number, y0: number, x1: number, y1: number): boolean
  /** trap.c mintrap(): 0 free, 1 trapped, 2 died */
  mintrap?(mon: GameMonster): 0 | 1 | 2
  /** mfndpos(): does the monster know to avoid this trap? */
  avoidsTrap?(mon: GameMonster, t: Trap): boolean
  /** mfndpos() ALLOW_M / ALLOW_MDISP: may mon attack (mm_aggression) or push aside (mm_displacement) the monster there? */
  monsterInteraction?(mon: GameMonster, other: GameMonster): 'attack' | 'displace' | null
  /** m_move(): mattackm() with the return attack; 2 if the mover died */
  fightMonster?(mon: GameMonster, other: GameMonster): 0 | 2
  /** mdisplacem(); 'moved', 'died' or 'failed' */
  displaceMonster?(mon: GameMonster, other: GameMonster): 'moved' | 'died' | 'failed'
  /** attacks from a distance; true if the monster acted */
  rangedAttack?(mon: GameMonster): boolean
  /** m_move() after moving: eating metal or objects, dissolving bars; 2 if it died */
  afterMove?(mon: GameMonster): 0 | 2
  /** worm.c wormhitu(): a long worm's tail segments attack too */
  wormHitu?(mon: GameMonster): void
  /** defensive / miscellaneous item use; true if it used the move */
  useItem?(mon: GameMonster): boolean
  /** monmove.c onscary(): Elbereth or a scroll of scare monster at x,y */
  onscary?(x: number, y: number, mon: GameMonster): boolean
  /** quest.c quest_talk(): the quest leader and nemesis speak */
  questTalk?(mon: GameMonster): void
  /** quest.c quest_stat_check() */
  questStatCheck?(mon: GameMonster): void
  /** wizard.c tactics(): covetous monsters teleport about; true if that used the move */
  tactics?(mon: GameMonster): boolean
  /** wizard.c cuss() */
  cuss?(mon: GameMonster): void
  /** m_respond(): Medusa's gaze, every turn she can see the hero; true if she died */
  respond?(mon: GameMonster): boolean
  /** minion.c demon_talk(): a peaceful demon prince wants a bribe; true if that took the turn */
  demonTalk?(mon: GameMonster): boolean
  /** mcastu.c castmu(..., FALSE, FALSE): an undirected spell from a distance */
  castFromAfar?(mon: GameMonster): boolean
  /** can_fog(): a vampire that can turn into a fog cloud to pass a closed door */
  canFog?(mon: GameMonster): boolean
  /** vamp_shift() into a fog cloud */
  fogShift?(mon: GameMonster): void
}

const dist2 = (x0: number, y0: number, x1: number, y1: number) => (x0 - x1) ** 2 + (y0 - y1) ** 2
const BOLT_LIM = 8

/** mon.c mcalcmove(): movement points gained this turn */
export function mcalcmove(rng: RandomNumberGenerator, mon: GameMonster): number {
  let mmove = mon.monsterClass.moveSpeed
  if (mon.mspeedBonus === 1) mmove = Math.floor((4 * mmove + 2) / 3)
  else if (mon.mspeedBonus === -1) mmove = Math.floor((2 * mmove + 1) / 3)
  const adj = mmove % NORMAL_SPEED
  mmove -= adj
  if (rng.rn2(NORMAL_SPEED) < adj) mmove += NORMAL_SPEED
  return mmove
}

/** mon.c mon_regen() */
export function monRegen(mon: GameMonster, turn: number): void {
  const regenerates = (mon.monsterClass.flags1 & MonsterFlags1.M1_REGEN) !== 0
  if (mon.currentHP < mon.maxHP && (turn % 20 === 0 || regenerates)) mon.currentHP++
}

/** monmove.c disturb() */
function disturb(ctx: MonsterTurnContext, mon: GameMonster): boolean {
  const m = mon.monsterClass
  const { x, y } = mon.position
  const sym = m.symbol
  if (ctx.clearPath(ctx.hero.x, ctx.hero.y, x, y) && dist2(x, y, ctx.hero.x, ctx.hero.y) <= 100 &&
    (!ctx.heroStealthy || (m.name === 'ettin' && ctx.rng.rn2(10))) &&
    (!(sym === 'n' || m.name === 'jabberwock' || sym === 'l') || !ctx.rng.rn2(50)) &&
    (ctx.heroAggravates || sym === 'd' || sym === '@' || !ctx.rng.rn2(7))) {
    mon.aiState = MonsterAIState.WANDERING
    return true
  }
  return false
}

const carries = (mon: GameMonster, ...otyps: number[]) => (mon.minvent ?? []).some(o => otyps.includes(o.otyp))
const wearsShield = (mon: GameMonster) => (mon.minvent ?? []).some(o => (mon.wornOids ?? []).includes(o.oid) && o.otyp >= ObjectType.SMALL_SHIELD && o.otyp <= ObjectType.SHIELD_OF_REFLECTION)

/** mfndpos() ALLOW_DIG: can this monster dig through rock (and trees) right now? */
function digs(ctx: MonsterTurnContext, mon: GameMonster, tree: boolean): boolean {
  const m = mon.monsterClass
  if (!(m.flags1 & MonsterFlags1.M1_TUNNEL) || ctx.level.flags.sokoban) return false
  if (!(m.flags1 & MonsterFlags1.M1_NEEDPICK)) return true
  return tree ? carries(mon, ObjectType.AXE) || (carries(mon, ObjectType.BATTLE_AXE) && !wearsShield(mon))
    : carries(mon, ObjectType.PICK_AXE) || (carries(mon, ObjectType.DWARVISH_MATTOCK) && !wearsShield(mon))
}

/** lock.c monhaskey(), mfndpos() can_unlock: keys, the Wizard and the Riders */
function canUnlock(mon: GameMonster, canOpen: boolean): boolean {
  const name = mon.monsterClass.name
  return (canOpen && carries(mon, ObjectType.SKELETON_KEY, ObjectType.LOCK_PICK, ObjectType.CREDIT_CARD)) ||
    name === 'Wizard of Yendor' || name === 'Death' || name === 'Famine' || name === 'Pestilence'
}

/** Can the monster enter (nx, ny) from where it stands? (mfndpos subset) */
function canEnter(ctx: MonsterTurnContext, mon: GameMonster, nx: number, ny: number): 'move' | 'open' | 'unlock' | 'bust' | 'dig' | 'fog' | 'attack' | 'displace' | false {
  const L = ctx.level
  if (!L.isOk(nx, ny)) return false
  const m = mon.monsterClass
  const loc = L.at(nx, ny)
  const { x, y } = mon.position
  const wallwalk = (m.flags1 & MonsterFlags1.M1_WALLWALK) !== 0
  let dig = false
  if ((IS_ROCK(loc.typ) && !wallwalk) || loc.typ === Terrain.IRONBARS) {
    if (!(loc.typ === Terrain.IRONBARS && (m.flags1 & MonsterFlags1.M1_AMORPHOUS || verysmall(m)))) {
      // tunnelers dig through diggable rock, walls and trees
      if (loc.typ === Terrain.IRONBARS || loc.nondiggable || L.flags.hardfloor && isWall(loc.typ) || !digs(ctx, mon, loc.typ === Terrain.TREE)) return false
      dig = true
    }
  }
  if (wallwalk && loc.nonpasswall) return false
  // no diagonal moves into or out of real doorways
  if (nx !== x && ny !== y && (L.isDoorBlockingDiagonal(x, y) || L.isDoorBlockingDiagonal(nx, ny))) return false
  if (loc.typ === Terrain.DOOR && (loc.door === DoorState.CLOSED || loc.door === DoorState.LOCKED)) {
    const amorphous = (m.flags1 & MonsterFlags1.M1_AMORPHOUS) !== 0
    if (amorphous || wallwalk) return 'move'
    if (ctx.canFog?.(mon)) return 'fog'
    const canOpen = !(m.flags1 & MonsterFlags1.M1_NOHANDS) && !verysmall(m)
    if (loc.door === DoorState.CLOSED && canOpen) return 'open'
    if (loc.door === DoorState.LOCKED && canUnlock(mon, canOpen)) return 'unlock'
    // doorbusters: giants smash doors down
    if (m.flags2 & MonsterFlags2.M2_GIANT) return 'bust'
    // a digger eats through the door
    if (digs(ctx, mon, false)) return 'dig'
    return false
  }
  const other = ctx.monsterAt(nx, ny)
  if (other) return ctx.monsterInteraction?.(mon, other) ?? false
  if (nx === ctx.hero.x && ny === ctx.hero.y) return false
  // boulders: only giants (and wall walkers) go there
  if (L.boulderAt(nx, ny) && !(m.flags2 & MonsterFlags2.M2_ROCKTHROW) && !wallwalk) return false
  // water and lava
  const fly = (m.flags1 & MonsterFlags1.M1_FLY) !== 0
  const swim = (m.flags1 & (MonsterFlags1.M1_SWIM | MonsterFlags1.M1_AMPHIBIOUS)) !== 0
  const eel = m.symbol === ';'
  if (eel && !IS_POOL(loc.typ)) return false
  if (IS_POOL(loc.typ) && !fly && !swim && m.symbol !== 'e') return false
  if (IS_LAVA(loc.typ) && !fly && !(m.resistances & 1)) return false
  // traps the monster knows about
  const t = L.trapAt(nx, ny)
  if (t && ctx.avoidsTrap?.(mon, t)) return false
  // scared of Elbereth / scare monster
  if (ctx.onscary?.(nx, ny, mon)) return false
  return dig ? 'dig' : 'move'
}

/** dig.c mdig_tunnel(): the monster digs out the square it moves into */
function mdigTunnel(ctx: MonsterTurnContext, x: number, y: number): void {
  const L = ctx.level
  const loc = L.at(x, y)
  const pile = ctx.rng.rnd(12)
  if (loc.typ === Terrain.SDOOR) loc.typ = Terrain.DOOR
  if (loc.typ === Terrain.DOOR && (loc.door === DoorState.CLOSED || loc.door === DoorState.LOCKED)) {
    // eats away the door
    if (!ctx.rng.rn2(3)) ctx.message?.('You feel an unexpected draft.')
    loc.door = DoorState.BROKEN
    return
  }
  if (loc.typ === Terrain.SCORR) {
    loc.typ = Terrain.CORR
    ctx.message?.('You feel a draft.')
    return
  }
  if (!IS_ROCK(loc.typ) && loc.typ !== Terrain.TREE) return
  if (isWall(loc.typ)) {
    if (!ctx.rng.rn2(5)) ctx.message?.('You hear crashing rock.')
    if (L.flags.mazelike) loc.typ = Terrain.ROOM
    else {
      loc.typ = Terrain.DOOR
      loc.door = DoorState.NODOOR
    }
  } else if (loc.typ === Terrain.TREE) {
    loc.typ = Terrain.ROOM
  } else {
    loc.typ = Terrain.CORR
    if (pile && pile < 5) ctx.dropRock?.(x, y, pile === 1)
  }
}

/** monmove.c gettrack(): a trail point next to the monster, if any */
function gettrack(ctx: MonsterTurnContext, x: number, y: number): Point | null {
  for (const tc of ctx.track) {
    const ndist = Math.max(Math.abs(x - tc.x), Math.abs(y - tc.y))
    if (ndist <= 1) return ndist ? tc : null
  }
  return null
}

/** m_move(): 0 = did not move, 1 = moved, 2 = died, 3 = acted without moving */
function mMove(ctx: MonsterTurnContext, mon: GameMonster): 0 | 1 | 2 | 3 {
  const m = mon.monsterClass
  if (m.moveSpeed === 0) return 0
  if (mon.mtrapped && ctx.mintrap) {
    const r = ctx.mintrap(mon)
    if (r === 2) return 2
    if (r === 1) return 0
  }
  const omx = mon.position.x
  const omy = mon.position.y
  let gx = ctx.hero.x
  let gy = ctx.hero.y
  let appr = mon.fleeing ? -1 : 1
  const peaceful = mon.disposition !== MonsterDisposition.HOSTILE
  if ((mon.confusedTimer ?? 0) > 0 || mon.stunned) {
    appr = 0
  } else {
    const L = ctx.level
    const shouldSee = ctx.clearPath(omx, omy, gx, gy) && (L.at(gx, gy).lit || !L.at(omx, omy).lit) && dist2(omx, omy, gx, gy) <= 36
    const perceives = (m.flags1 & MonsterFlags1.M1_SEE_INVIS) !== 0
    if ((shouldSee && ctx.heroInvisible && !perceives && ctx.rng.rn2(11)) || peaceful ||
      ((m.name === 'stalker' || m.symbol === 'B' || m.symbol === 'y') && !ctx.rng.rn2(3))) {
      appr = 0
    }
    const canTrack = !(m.flags1 & MonsterFlags1.M1_NOEYES)
    if (!shouldSee && canTrack) {
      const cp = gettrack(ctx, omx, omy)
      if (cp) {
        gx = cp.x
        gy = cp.y
      }
    }
    // the hero standing on a scary square makes monsters keep away
    if (appr === 1 && ctx.onscary?.(ctx.hero.x, ctx.hero.y, mon) && dist2(omx, omy, ctx.hero.x, ctx.hero.y) < 3) appr = -1
  }

  // the approach / flee / wander loop of m_move()
  let nix = omx
  let niy = omy
  let mmoved = false
  let chcnt = 0
  let openDoor: 'move' | 'open' | 'unlock' | 'bust' | 'dig' | 'fog' | 'attack' | 'displace' = 'move'
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      if (!dx && !dy) continue
      const nx = omx + dx
      const ny = omy + dy
      const how = canEnter(ctx, mon, nx, ny)
      if (!how) continue
      const nearer = dist2(nx, ny, gx, gy) < dist2(nix, niy, gx, gy)
      if ((appr === 1 && nearer) || (appr === -1 && !nearer) || (!appr && !ctx.rng.rn2(++chcnt)) || !mmoved) {
        nix = nx
        niy = ny
        mmoved = true
        openDoor = how
      }
    }
  }
  if (!mmoved) return 0
  // ALLOW_M: attack the monster there; ALLOW_MDISP: push it aside
  const other = ctx.monsterAt(nix, niy)
  if (openDoor === 'attack' && other && ctx.fightMonster) return ctx.fightMonster(mon, other) === 2 ? 2 : 3
  if (openDoor === 'displace' && other && ctx.displaceMonster) {
    const r = ctx.displaceMonster(mon, other)
    return r === 'died' ? 2 : r === 'moved' ? 1 : 3
  }
  if (openDoor === 'open') {
    ctx.level.at(nix, niy).door = DoorState.ISOPEN
    ctx.doorOpened(mon, nix, niy)
    return 1
  }
  if (openDoor === 'unlock' || openDoor === 'bust') {
    const loc = ctx.level.at(nix, niy)
    if (openDoor === 'unlock') loc.door = DoorState.ISOPEN
    else loc.door = loc.door === DoorState.LOCKED && !ctx.rng.rn2(2) ? DoorState.NODOOR : DoorState.BROKEN
    ctx.doorOpened(mon, nix, niy, openDoor === 'unlock' ? 'unlock' : 'smash')
  }
  if (openDoor === 'dig') mdigTunnel(ctx, nix, niy)
  if (openDoor === 'fog') ctx.fogShift?.(mon)
  ctx.moveMonster(mon, nix, niy)
  if (ctx.mintrap && ctx.level.trapAt(nix, niy)) {
    if (ctx.mintrap(mon) === 2) return 2
  }
  if (ctx.afterMove?.(mon) === 2) return 2
  return mon.currentHP > 0 ? 1 : 2
}

/** monmove.c dochug(): one monster action; returns true if it died */
export function dochug(ctx: MonsterTurnContext, mon: GameMonster): boolean {
  const m = mon.monsterClass
  if (mon.aiState === MonsterAIState.SLEEPING) {
    if (!disturb(ctx, mon)) return false
  }
  if ((mon.frozenTimer ?? 0) > 0) return false
  // a hiding mimic waits for its prey
  if (mon.disguise && dist2(mon.position.x, mon.position.y, ctx.hero.x, ctx.hero.y) > 2) return false

  if ((mon.confusedTimer ?? 0) > 0 && !ctx.rng.rn2(50)) mon.confusedTimer = 0
  if (mon.stunned && !ctx.rng.rn2(10)) mon.stunned = false
  // Medusa's gaze works every turn (it doesn't cost her a move)
  if (m.name === 'Medusa' && ctx.respond?.(mon)) return true
  if (mon.fleeing && !mon.fleeTimer && mon.currentHP === mon.maxHP && !ctx.rng.rn2(25)) mon.fleeing = false

  // conflict: a monster that failed to resist it this turn fights the hero too
  const hostile = mon.disposition === MonsterDisposition.HOSTILE || mon.conflictTurn === ctx.turn
  const wanderer = (m.flags2 & MonsterFlags2.M2_WANDER) !== 0
  const { x, y } = mon.position
  // monsters waiting for the hero (STRAT_WAITFORU) start once they see the
  // hero or get hurt; the quest leader (STRAT_CLOSE) stays put and talks
  if ((mon.mstrategy ?? 0) & STRAT_WAITFORU && (ctx.clearPath(x, y, ctx.hero.x, ctx.hero.y) || mon.currentHP < mon.maxHP)) {
    mon.mstrategy = (mon.mstrategy ?? 0) & ~STRAT_WAITFORU
  }
  ctx.questStatCheck?.(mon)
  if ((mon.mstrategy ?? 0) & STRAT_WAITMASK) {
    if ((mon.mstrategy ?? 0) & STRAT_CLOSE && Math.max(Math.abs(x - ctx.hero.x), Math.abs(y - ctx.hero.y)) <= 1) ctx.questTalk?.(mon)
    return false
  }

  // monsters that want to acquire things may teleport (wizard.c tactics)
  const covetous = (m.flags3 & MonsterFlags3.M3_COVETOUS) !== 0
  if (covetous) ctx.tactics?.(mon)
  const { x: px, y: py } = mon.position

  // defensive and miscellaneous item use (find_defensive / find_misc)
  if (ctx.useItem?.(mon)) return mon.currentHP <= 0

  // scared by the hero's square (Elbereth)
  const scared = hostile && !!ctx.onscary?.(ctx.hero.x, ctx.hero.y, mon) && dist2(px, py, ctx.hero.x, ctx.hero.y) < 3
  if (scared && !mon.fleeing) {
    mon.fleeing = true
    mon.fleeTimer = ctx.rng.rnd(10)
  }

  let nearby = Math.max(Math.abs(px - ctx.hero.x), Math.abs(py - ctx.hero.y)) <= 1
  // demonic blackmail
  if (nearby && ctx.demonTalk?.(mon)) return false
  let tmp: 0 | 1 | 2 | 3 = 0
  // m_move(): covetous monsters only move by their tactics
  if (!covetous && (!nearby || mon.fleeing || scared || (mon.confusedTimer ?? 0) > 0 || mon.stunned || !hostile ||
    (wanderer && !ctx.rng.rn2(4)))) {
    // possibly cast an undirected spell if not attacking
    if (dist2(px, py, ctx.hero.x, ctx.hero.y) <= 49 && !mon.specUsed) ctx.castFromAfar?.(mon)
    if (mon.currentHP <= 0) return true
    tmp = mMove(ctx, mon)
    if (tmp === 2) return true
    if (tmp === 3) return false
    nearby = Math.max(Math.abs(mon.position.x - ctx.hero.x), Math.abs(mon.position.y - ctx.hero.y)) <= 1
    if (tmp === 1) {
      // monsters can move and then shoot on the same turn
      if (!hostile || nearby || !ctx.rangedAttack) return false
    }
  }

  // special speeches for quest monsters
  if (nearby && (!hostile || scared || mon.fleeing)) ctx.questTalk?.(mon)
  if (!hostile || scared || mon.fleeing && nearby && ctx.rng.rn2(3)) return false
  const inrange = dist2(mon.position.x, mon.position.y, ctx.hero.x, ctx.hero.y) <= BOLT_LIM * BOLT_LIM
  if (inrange && m.attacks.length > 0) {
    if (nearby && tmp !== 1) {
      if (ctx.attackHero(mon)) return true
      if (mon.wsegs) {
        ctx.wormHitu?.(mon)
        if (mon.currentHP <= 0) return true
      }
      ctx.questTalk?.(mon)
      maybeCuss(ctx, mon)
      return false
    }
    if (!nearby && ctx.rangedAttack) {
      ctx.rangedAttack(mon)
      if (mon.currentHP > 0) maybeCuss(ctx, mon)
      return mon.currentHP <= 0
    }
    maybeCuss(ctx, mon)
  }
  return false
}

/** extra emotional attack for vile monsters (MS_CUSS) */
function maybeCuss(ctx: MonsterTurnContext, mon: GameMonster): void {
  if (mon.monsterClass.sound === MonsterSound.MS_CUSS && mon.disposition === MonsterDisposition.HOSTILE &&
    ctx.clearPath(mon.position.x, mon.position.y, ctx.hero.x, ctx.hero.y) && !mon.minvis && !ctx.rng.rn2(5)) ctx.cuss?.(mon)
}
