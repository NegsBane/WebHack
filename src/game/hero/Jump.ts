// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Jumping - apply.c jump(), is_valid_jump_pos(), check_jump(), hurtle_jump()
 * (the Knight's leap, jumping boots and the spell of jumping).
 */

import type { GameEngine } from '../GameEngine'
import { Terrain, DoorState, IS_ROCK } from '../world/Level'
import { ObjectType } from '../items/Items'
import { Encumbrance, EquipmentSlot } from '../../types/inventory'
import { monsterManager } from '../../systems/monsterManager'
import { MonsterAIState } from '../../types/gameMonster'
import { changeLuck } from '../actions/Pray'

/** walk_path(): the squares from (x0,y0) to (x1,y1), Bresenham style, excluding the start */
function walkPath(x0: number, y0: number, x1: number, y1: number): Array<{ x: number; y: number }> {
  const out: Array<{ x: number; y: number }> = []
  let dx = x1 - x0, dy = y1 - y0
  const sx = Math.sign(dx), sy = Math.sign(dy)
  dx = Math.abs(dx)
  dy = Math.abs(dy)
  let x = x0, y = y0
  if (dx > dy) {
    let err = dx >> 1
    for (let i = 0; i < dx; i++) {
      x += sx
      err -= dy
      if (err < 0) { y += sy; err += dx }
      out.push({ x, y })
    }
  } else {
    let err = dy >> 1
    for (let i = 0; i < dy; i++) {
      y += sy
      err -= dx
      if (err < 0) { x += sx; err += dy }
      out.push({ x, y })
    }
  }
  return out
}

/** check_jump(): nothing solid on the way */
function pathClear(g: GameEngine, x: number, y: number): boolean {
  const L = g.level
  if (g.hasIntrinsic('passes_walls')) return true
  for (const p of walkPath(g.heroPos.x, g.heroPos.y, x, y)) {
    const loc = L.at(p.x, p.y)
    if (IS_ROCK(loc.typ) || loc.typ === Terrain.IRONBARS) return false
    if (loc.typ === Terrain.DOOR && (loc.door === DoorState.CLOSED || loc.door === DoorState.LOCKED)) return false
    if (L.objectsAt(p.x, p.y).some(o => o.otyp === ObjectType.BOULDER)) return false
  }
  return true
}

/** is_valid_jump_pos() */
function validJump(g: GameEngine, x: number, y: number, magic: number): boolean {
  const { x: ux, y: uy } = g.heroPos
  const d = (x - ux) ** 2 + (y - uy) ** 2
  // the Knight's own jumping is a knight's move; jumping boots go anywhere
  const boots = g.w.hero.inv.getEquipped(EquipmentSlot.BOOTS)?.otyp === ObjectType.JUMPING_BOOTS
  if (!magic && !boots && d !== 5) {
    g.pline('Illegal move!')
    return false
  }
  if (d > (magic ? 6 + magic * 3 : 9)) {
    g.pline('Too far!')
    return false
  }
  if (!g.level.isOk(x, y)) {
    g.pline('You cannot jump there!')
    return false
  }
  if (!g.cansee(x, y)) {
    g.pline('You cannot see where to land!')
    return false
  }
  const here = g.level.at(ux, uy)
  if (!magic && !g.hasIntrinsic('passes_walls') && x !== ux && y !== uy && here.typ === Terrain.DOOR && here.door === DoorState.ISOPEN) {
    g.pline("You can't jump diagonally out of a doorway.")
    return false
  }
  if (!pathClear(g, x, y)) {
    g.pline('There is an obstacle preventing that jump.')
    return false
  }
  return true
}

/** apply.c jump(): magic is 0 for a physical jump, else the spell's skill; calls back with whether time passed */
export function jump(g: GameEngine, magic: number, after: (tookTime: boolean) => void): void {
  const h = g.w.hero
  const form = g.heroForm()
  const say = (msg: string, took: boolean) => { g.pline(msg); after(took) }
  const canJump = g.hasIntrinsic('jumping')
  if (!magic && form && ((form.flags1 & 0x6000) === 0x6000 || (form.flags1 & 0x00000008 /* M1_SLITHY */) !== 0)) return say("You can't jump; you have no legs!", false)
  if (!magic && !canJump) return say("You can't jump very far.", false)
  if (h.uswallow) return magic ? say('You bounce around a little.', true) : say("You've got to be kidding!", false)
  if (h.ustuck) {
    const mon = monsterManager.getMonster(h.ustuck)
    if (magic) return say(`You writhe a little in the grasp of ${mon ? g.monName(mon) : 'it'}!`, true)
    return say(`You cannot escape from ${mon ? g.monName(mon) : 'it'}!`, false)
  }
  if (g.hasIntrinsic('levitation') || h.timeouts.levitation || g.level.special === 'air' || g.level.special === 'water') {
    return magic ? say('You flail around a little.', true) : say("You don't have enough traction to jump.", false)
  }
  if (!magic && h.inv.capacity(g.carryStats()) > Encumbrance.UNENCUMBERED) return say('You are carrying too much to jump!', false)
  if (!magic && (h.hunger <= 100 || h.player.attributes.strength < 6)) return say('You lack the strength to jump!', false)
  if (!magic && h.timeouts.woundedLegs) return say('Your legs are in no shape for jumping.', false)
  g.getpos('Where do you want to jump?', p => {
    if (!p || !validJump(g, p.x, p.y, magic)) return after(false)
    if (h.utrap) {
      if (h.utraptype === 'beartrap') {
        g.pline('You rip yourself free of the bear trap!  Ouch!')
        g.losehp(g.rng.rnd(10), 'jumping out of a bear trap', 'killed by')
        h.timeouts.woundedLegs = g.rng.rn1(1000, 500)
      } else if (h.utraptype === 'pit') g.pline('You leap from the pit!')
      else if (h.utraptype === 'web') {
        g.pline('You tear the web apart as you pull yourself free!')
        g.level.traps.delete(`${g.heroPos.x},${g.heroPos.y}`)
      } else if (h.utraptype === 'lava') {
        g.pline('You pull yourself above the lava!')
        h.utrap = 0
        h.utraptype = ''
        return after(true)
      }
    }
    // hurtle_jump(): a monster in the way stops the jump
    let land = { ...g.heroPos }
    for (const sq of walkPath(g.heroPos.x, g.heroPos.y, p.x, p.y)) {
      const mon = monsterManager.getMonsterAt(sq.x, sq.y, g.z)
      if (mon) {
        g.pline(`You bump into ${g.monName(mon)}.`)
        if (mon.aiState === MonsterAIState.SLEEPING) mon.aiState = MonsterAIState.WANDERING
        break
      }
      land = sq
    }
    if (land.x !== g.heroPos.x || land.y !== g.heroPos.y) g.teleportHeroTo(land.x, land.y)
    // sokoban_guilt()
    if (g.level.flags.sokoban && !g.level.flags.sokobanSolved) changeLuck(g, -1)
    g.makeHelpless(1, 'jumping around', '')
    h.hunger -= g.rng.rnd(25)
    g.newuhs(false)
    after(true)
  })
}
