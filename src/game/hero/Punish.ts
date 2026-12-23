// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Punishment - a port of NetHack 3.6.7 ball.c and read.c punish():
 * a heavy iron ball chained to the hero.  The chain itself isn't a
 * separate object here; the ball stays within two squares of the hero
 * and is dragged along (slowly) when the hero goes further.
 *   punish(), unpunish()
 *   drag_ball()   moving away from the ball
 *   drag_down()   going down stairs with the ball
 *   placebc()     the ball comes along through level changes and teleports
 */

import type { GameEngine } from '../GameEngine'
import type { ItemInstance } from '../items/Items'
import { ObjectType } from '../items/Items'
import { Encumbrance } from '../../types/inventory'
import type { Point } from '../world/Level'

const IRON_BALL_W_INCR = 160

/** the ball: carried, or on the floor of the current level */
export function findBall(g: GameEngine): { obj: ItemInstance; carried: boolean; at?: Point } | null {
  const p = g.w.hero.punished
  if (!p) return null
  const inv = g.w.hero.inv.getItems().find(o => o.oid === p.ballOid)
  if (inv) return { obj: inv, carried: true }
  for (const [k, list] of g.level.objects) {
    const o = list.find(i => i.oid === p.ballOid)
    if (o) {
      const [x, y] = k.split(',').map(Number)
      return { obj: o, carried: false, at: { x, y } }
    }
  }
  return null
}

/** read.c punish(): the scroll of punishment (or a cursed prayer) */
export function punish(g: GameEngine, sobj: ItemInstance | null): void {
  const h = g.w.hero
  g.pline('You are being punished for your misbehavior!')
  const ball = findBall(g)
  if (h.punished && ball) {
    g.pline('Your iron ball gets heavier.')
    ball.obj.extraWeight = (ball.obj.extraWeight ?? 0) + IRON_BALL_W_INCR * (1 + (sobj?.cursed ? 1 : 0))
    return
  }
  const form = g.heroForm()
  const b = g.newObject(ObjectType.HEAVY_IRON_BALL, true)
  if (form && (form.flags1 & 0x00040000 /* M1_AMORPHOUS */ || form.symbol === 'v' || form.symbol === 'E' && form.name.includes('air'))) {
    g.pline('A ball and chain appears, then falls away.')
    g.level.placeObject(b, g.heroPos.x, g.heroPos.y)
    return
  }
  b.spe = 1
  h.punished = { ballOid: b.oid }
  g.level.placeObject(b, g.heroPos.x, g.heroPos.y)
}

/** unpunish(): the chain goes away; the ball stays */
export function unpunish(g: GameEngine): void {
  const ball = findBall(g)
  if (ball) ball.obj.spe = 0
  g.w.hero.punished = undefined
}

/**
 * drag_ball(): the hero wants to move from `from` to `to`.  Returns
 * 'ok' (no dragging needed), 'drag' (the ball was dragged; it takes time)
 * or 'stuck' (the move is refused).
 */
export function dragBall(g: GameEngine, from: Point, to: Point): 'ok' | 'drag' | 'stuck' {
  const ball = findBall(g)
  if (!ball || ball.carried || !ball.at) return 'ok'
  const d = Math.max(Math.abs(to.x - ball.at.x), Math.abs(to.y - ball.at.y))
  if (d <= 2) return 'ok'
  const h = g.w.hero
  if (h.inv.capacity(g.carryStats()) > Encumbrance.SLT_ENCUMBER) {
    g.pline(`You cannot ${h.inv.getItems().length ? 'carry all that and also ' : ''}drag the heavy iron ball.`)
    return 'stuck'
  }
  // the ball is dragged to where the chain was: next to the hero's old spot
  const L = g.level
  L.removeObject(ball.obj, ball.at.x, ball.at.y)
  const nx = from.x + Math.sign(ball.at.x - from.x)
  const ny = from.y + Math.sign(ball.at.y - from.y)
  const spot = L.isOk(nx, ny) && L.isPassable(nx, ny) && Math.max(Math.abs(to.x - nx), Math.abs(to.y - ny)) <= 2 ? { x: nx, y: ny } : from
  L.placeObject(ball.obj, spot.x, spot.y)
  return 'drag'
}

/**
 * placebc() after a level change or teleport: the ball comes along.
 * `ball` is what findBall() returned before the hero left.
 */
export function placebc(g: GameEngine, ball: ReturnType<typeof findBall>, fromLevel: { removeObject(o: ItemInstance, x: number, y: number): void } | null): void {
  if (!ball || ball.carried) return
  if (fromLevel && ball.at) fromLevel.removeObject(ball.obj, ball.at.x, ball.at.y)
  g.level.placeObject(ball.obj, g.heroPos.x, g.heroPos.y)
}

/** drag_down(): going down stairs while punished */
export function dragDown(g: GameEngine): void {
  const h = g.w.hero
  const ball = findBall(g)
  if (!ball) return
  const forward = ball.carried && (h.inv.weapon === ball.obj || !h.inv.weapon || !g.rng.rn2(3))
  if (ball.carried) {
    g.pline('You lose your grip on the iron ball.')
    if (h.inv.weapon === ball.obj) h.inv.wield(null)
    h.inv.removeItem(ball.obj)
    g.level.placeObject(ball.obj, g.heroPos.x, g.heroPos.y)
  }
  let dragchance = 3
  if (forward) {
    if (g.rng.rn2(6)) {
      g.pline('The iron ball drags you downstairs!')
      g.losehp(g.rng.rnd(6), 'dragged downstairs by an iron ball', 'killed by')
    }
  } else {
    if (g.rng.rn2(2)) {
      g.pline('The iron ball smacks into you!')
      g.losehp(g.rng.rnd(20), 'iron ball collision', 'killed by a')
      dragchance -= 2
    }
    if (dragchance >= g.rng.rnd(6)) {
      g.pline('The iron ball drags you downstairs!')
      g.losehp(g.rng.rnd(3), 'dragged downstairs by an iron ball', 'killed by')
    }
  }
}
