// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Vaults and their guards: a port of NetHack 3.6.7 vault.c
 * (invault, gd_move, clear_fcorr, restfakecorr, parkguard, grddead,
 * in_fcorridor, find_guard_dest, move_gold, wallify_vault,
 * gd_mv_monaway, gd_pick_corridor_gold, paygd, hidden_gold, gd_sound,
 * vault_gd_watching, uleftvault) and teleport.c vault_tele().
 *
 * A guard that has finished (or died) is "parked" at <0,0> until its
 * temporary corridor can be removed, as in NetHack.
 */

import type { GameEngine } from '../GameEngine'
import type { GameMonster, GuardState } from '../../types/gameMonster'
import { MonsterDisposition, MonsterAIState } from '../../types/gameMonster'
import { ObjectType, type ItemInstance } from '../items/Items'
import { Terrain, DoorState, RoomType, IS_ROCK, IS_POOL, isWall, type Room } from '../world/Level'
import { monsterManager } from '../../systems/monsterManager'
import { MONSTER_LIST } from '../../data/monsters'
import { heroGold } from '../shops/Shops'

export const VAULT_GUARD_TIME = 30

const isStwall = (t: Terrain) => t === Terrain.STONE || isWall(t)
const isRoomTyp = (t: Terrain) => t >= Terrain.ROOM
const accessible = (t: Terrain) => t >= Terrain.DOOR
const verbalize = (g: GameEngine, s: string) => g.pline(`"${s}"`)

/** vault_occupied(u.urooms): the vault room the hero is in (walls included) */
export function vaultOccupied(g: GameEngine, x = g.heroPos.x, y = g.heroPos.y): number {
  const rooms = g.level.rooms
  for (let i = 0; i < rooms.length; i++) {
    const r = rooms[i]
    if (r.rtype === RoomType.VAULT && x >= r.lx - 1 && x <= r.hx + 1 && y >= r.ly - 1 && y <= r.hy + 1) return i
  }
  return -1
}

const inVaultInterior = (g: GameEngine, x: number, y: number) => {
  const r = g.level.rooms[g.level.at(x, y).roomNo]
  return !!r && r.rtype === RoomType.VAULT
}

/** findgd() */
export function findgd(g: GameEngine): GameMonster | undefined {
  return monsterManager.getMonstersOnLevel(g.z).find(m => m.isgd && m.isgd.gdlevel === g.z)
}

/** hidden_gold(): gold in carried containers */
export function hiddenGold(g: GameEngine): number {
  const inBox = (o: ItemInstance): number => (o.contents ?? []).reduce((s, c) => s + (c.otyp === ObjectType.GOLD_PIECE ? c.quan : 0) + inBox(c), 0)
  return g.w.hero.inv.getItems().reduce((s, o) => s + inBox(o), 0)
}

/** in_fcorridor() */
function inFcorridor(grd: GameMonster, x: number, y: number): boolean {
  const e = grd.isgd!
  for (let i = e.fcbeg; i < e.fakecorr.length; i++) if (e.fakecorr[i].fx === x && e.fakecorr[i].fy === y) return true
  return false
}

const umDist = (g: GameEngine, x: number, y: number, n: number) =>
  Math.abs(g.heroPos.x - x) > n || Math.abs(g.heroPos.y - y) > n

function placeGuard(_g: GameEngine, grd: GameMonster, x: number, y: number): void {
  monsterManager.moveMonster(grd.id, { x, y, z: grd.position.z })
}

/** clear_fcorr(): remove the temporary corridor; false if it can't be done yet */
function clearFcorr(g: GameEngine, grd: GameMonster, forceIn: boolean): boolean {
  const e = grd.isgd!
  const L = g.level
  let force = forceIn
  let sawCorridor = false
  if (e.gdlevel !== g.z) return true
  while (e.fcbeg < e.fakecorr.length) {
    const { fx, fy, ftyp } = e.fakecorr[e.fcbeg]
    const dead = e.semiDead || grd.currentHP <= 0
    if ((dead || !inFcorridor(grd, g.heroPos.x, g.heroPos.y)) && e.gddone) force = true
    if ((g.heroPos.x === fx && g.heroPos.y === fy && !dead) || (!force && g.cansee(fx, fy))) return false
    const mon = monsterManager.getMonsterAt(fx, fy, L.key)
    if (mon && mon !== grd) {
      if (mon.isgd) return false
      if (!inFcorridor(grd, g.heroPos.x, g.heroPos.y)) g.rlocMonster(mon)
    }
    const loc = L.at(fx, fy)
    if (loc.typ === Terrain.CORR && g.cansee(fx, fy)) sawCorridor = true
    loc.typ = ftyp
    loc.door = DoorState.NODOOR
    if (isStwall(loc.typ)) {
      L.removeTrap(fx, fy)
      if (loc.typ === Terrain.STONE) {
        for (let i = fx - 1; i <= fx + 1; i++)
          for (let j = fy - 1; j <= fy + 1; j++) if (L.isOk(i, j) && L.at(i, j).typ === Terrain.STONE) L.at(i, j).lit = false
      }
    }
    loc.memory = null
    e.fcbeg++
  }
  if (sawCorridor) g.pline('The corridor disappears.')
  if (IS_ROCK(L.at(g.heroPos.x, g.heroPos.y).typ) && g.w.hero.player.hitPoints > 0) g.pline('You are encased in rock.')
  g.updateVision()
  return true
}

/** restfakecorr(): it seems you left the corridor - let the guard disappear */
function restfakecorr(g: GameEngine, grd: GameMonster): void {
  if (clearFcorr(g, grd, false)) {
    grd.isgd = undefined
    monsterManager.destroyMonster(grd.id)
  }
}

/** parkguard(): move the guard to <0,0> until its corridor is gone */
function parkguard(g: GameEngine, grd: GameMonster): void {
  if (grd.position.x) {
    placeGuard(g, grd, 0, 0)
    grd.isgd!.ogx = 0
    grd.isgd!.ogy = 0
  }
}

/** grddead(): called when a guard dies; true if it can be disposed of */
export function grddead(g: GameEngine, grd: GameMonster): boolean {
  let dispose = clearFcorr(g, grd, true)
  if (!dispose) {
    // destroy the guard's gold; drop any other inventory
    for (const o of grd.minvent ?? []) if (o.otyp !== ObjectType.GOLD_PIECE) g.level.placeObject(o, grd.position.x, grd.position.y)
    grd.minvent = []
    grd.isgd!.semiDead = true
    parkguard(g, grd)
    dispose = clearFcorr(g, grd, true)
  }
  if (dispose) grd.isgd = undefined
  return dispose
}

/** find_guard_dest(): the nearest corridor square */
function findGuardDest(g: GameEngine, guard: GameMonster | null): { x: number; y: number } | null {
  const L = g.level
  const { x: ux, y: uy } = g.heroPos
  for (let dd = 2; dd < 80; dd++) {
    for (let y = uy - dd; y <= uy + dd; y++) {
      if (y < 0 || y > 20) continue
      for (let x = ux - dd; x <= ux + dd; x++) {
        if (y !== uy - dd && y !== uy + dd && x !== ux - dd) x = ux + dd
        if (x < 1 || x > 79) continue
        if (guard && ((x === guard.position.x && y === guard.position.y) || (guard.isgd && inFcorridor(guard, x, y)))) continue
        if (L.at(x, y).typ === Terrain.CORR) {
          const lx = x < ux ? x + 1 : x > ux ? x - 1 : x
          const ly = y < uy ? y + 1 : y > uy ? y - 1 : y
          if (L.at(lx, ly).typ !== Terrain.STONE && L.at(lx, ly).typ !== Terrain.CORR) break
          return { x, y }
        }
      }
    }
  }
  g.teleportHero()
  return null
}

/** vault_summon_gd(): the guard comes now (scroll of gold detection while confused, ...) */
export function vaultSummonGd(g: GameEngine): void {
  if (vaultOccupied(g) >= 0 && !findgd(g)) g.w.hero.uinvault = VAULT_GUARD_TIME - 1
}

/** invault(): called every turn */
export function invault(g: GameEngine): void {
  const h = g.w.hero
  const L = g.level
  const vaultroom = vaultOccupied(g)
  if (vaultroom < 0) {
    h.uinvault = 0
    return
  }
  let guard = findgd(g)
  h.uinvault = (h.uinvault ?? 0) + 1
  if (h.uinvault % VAULT_GUARD_TIME !== 0 || guard) return
  // first find the goal for the guard
  const dest = findGuardDest(g, null)
  if (!dest) return
  const { x: gx, y: gy } = dest
  // next find a good place for a door in the wall
  let x = g.heroPos.x
  let y = g.heroPos.y
  if (L.at(x, y).typ !== Terrain.ROOM) {
    const around: Array<[number, number]> = [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]
    for (const [dx, dy] of around) if (L.at(x + dx, y + dy).typ === Terrain.ROOM) { x += dx; y += dy; break }
  }
  while (L.at(x, y).typ === Terrain.ROOM) {
    const dx = gx > x ? 1 : gx < x ? -1 : 0
    const dy = gy > y ? 1 : gy < y ? -1 : 0
    if (Math.abs(gx - x) >= Math.abs(gy - y)) x += dx
    else y += dy
  }
  if (x === g.heroPos.x && y === g.heroPos.y) {
    const t = (xx: number, yy: number) => L.at(xx, yy).typ
    if (t(x + 1, y) === Terrain.HWALL || t(x + 1, y) === Terrain.DOOR) x++
    else if (t(x - 1, y) === Terrain.HWALL || t(x - 1, y) === Terrain.DOOR) x--
    else if (t(x, y + 1) === Terrain.VWALL || t(x, y + 1) === Terrain.DOOR) y++
    else if (t(x, y - 1) === Terrain.VWALL || t(x, y - 1) === Terrain.DOOR) y--
    else return
  }
  // make something interesting happen
  const blocker = monsterManager.getMonsterAt(x, y, L.key)
  if (blocker) g.rlocMonster(blocker)
  guard = g.createMonsterAt('guard', x, y) ?? undefined
  if (!guard) return
  guard.disposition = MonsterDisposition.PEACEFUL
  guard.aiState = MonsterAIState.WANDERING
  const egd: GuardState = {
    fakecorr: [], fcbeg: 0, gdx: gx, gdy: gy, ogx: x, ogy: y, gdlevel: L.key, vroom: vaultroom, warncnt: 0, gddone: false, witness: 0,
    asking: true
  }
  guard.isgd = egd
  if (h.helpless && h.helplessReason === 'fainted from lack of food') h.helpless = 0
  if (g.canSeeMonster(guard)) g.pline("Suddenly one of the Vault's guards enters!")
  else g.pline('Someone else has entered the Vault.')
  if (h.helpless > 0) {
    // multi < 0: can't speak
    verbalize(g, "I'll be back when you're ready to speak to me!")
    monsterManager.destroyMonster(guard.id)
    return
  }
  g.stopOccupation()
  const grd = guard
  let tries = 5
  const ask = () => g.getlin('"Hello stranger, who are you?" -', text => {
    const buf = (text ?? '').trim().replace(/\s+/g, ' ')
    if (!buf && --tries > 0) return ask()
    answer(g, grd, buf, x, y)
  })
  ask()
}

function answer(g: GameEngine, guard: GameMonster, buf: string, x: number, y: number): void {
  const h = g.w.hero
  const L = g.level
  const egd = guard.isgd
  if (!egd) return
  egd.asking = false
  if (g.heroAlign() === 1 && buf.toLowerCase().slice(0, h.player.name.length) !== h.player.name.toLowerCase()) g.adjalign(-1) // liar!
  if (/^(croesus|kroisos|creosote)$/i.test(buf)) {
    const croesus = MONSTER_LIST.findIndex(m => m.name === 'Croesus')
    if (!(g.w.deaths?.[croesus])) {
      verbalize(g, 'Oh, yes, of course.  Sorry to have disturbed you.')
      monsterManager.destroyMonster(guard.id)
    } else {
      guard.disposition = MonsterDisposition.HOSTILE
      verbalize(g, "Back from the dead, are you?  I'll remedy that!")
    }
    return
  }
  verbalize(g, "I don't know you.")
  const umoney = heroGold(g)
  if (!umoney && !hiddenGold(g)) verbalize(g, 'Please follow me.')
  else {
    if (!umoney) verbalize(g, 'You have hidden gold.')
    verbalize(g, 'Most likely all your gold was stolen from this vault.')
    verbalize(g, 'Please drop that gold and follow me.')
  }
  const loc = L.at(x, y)
  let ftyp = loc.typ
  if (!isWall(loc.typ)) {
    // the initial guard location is a dug door
    const r = L.rooms[egd.vroom]
    if (x === r.lx - 1 && y === r.ly - 1) ftyp = Terrain.TLCORNER
    else if (x === r.hx + 1 && y === r.ly - 1) ftyp = Terrain.TRCORNER
    else if (x === r.lx - 1 && y === r.hy + 1) ftyp = Terrain.BLCORNER
    else if (x === r.hx + 1 && y === r.hy + 1) ftyp = Terrain.BRCORNER
    else if (y === r.ly - 1 || y === r.hy + 1) ftyp = Terrain.HWALL
    else if (x === r.lx - 1 || x === r.hx + 1) ftyp = Terrain.VWALL
  }
  egd.fcbeg = 0
  egd.fakecorr = [{ fx: x, fy: y, ftyp }]
  loc.typ = Terrain.DOOR
  loc.door = DoorState.NODOOR
  egd.warncnt = 1
  g.updateVision()
}

/** move_gold() back into the vault */
function moveGold(g: GameEngine, gold: ItemInstance, x: number, y: number, vroom: number): void {
  const r = g.level.rooms[vroom]
  g.level.removeObject(gold, x, y)
  const nx = r.lx + g.rng.rn2(2)
  const ny = r.ly + g.rng.rn2(2)
  const there = g.level.objectsAt(nx, ny).find(o => o.otyp === ObjectType.GOLD_PIECE)
  if (there) there.quan += gold.quan
  else g.level.placeObject(gold, nx, ny)
}

/** wallify_vault(): restore the vault's walls */
function wallifyVault(g: GameEngine, grd: GameMonster): void {
  const L = g.level
  const e = grd.isgd!
  const r: Room = L.rooms[e.vroom]
  const lox = r.lx - 1, hix = r.hx + 1, loy = r.ly - 1, hiy = r.hy + 1
  let fixed = false
  let movedgold = false
  for (let x = lox; x <= hix; x++)
    for (let y = loy; y <= hiy; y++) {
      if (x !== lox && x !== hix && y !== loy && y !== hiy) continue
      if (!isWall(L.at(x, y).typ) && !inFcorridor(grd, x, y)) {
        const mon = monsterManager.getMonsterAt(x, y, L.key)
        if (mon && mon !== grd) g.rlocMonster(mon)
        for (const gold of L.objectsAt(x, y).filter(o => o.otyp === ObjectType.GOLD_PIECE)) {
          moveGold(g, gold, x, y, e.vroom)
          movedgold = true
        }
        L.removeTrap(x, y)
        let typ: Terrain
        if (x === lox) typ = y === loy ? Terrain.TLCORNER : y === hiy ? Terrain.BLCORNER : Terrain.VWALL
        else if (x === hix) typ = y === loy ? Terrain.TRCORNER : y === hiy ? Terrain.BRCORNER : Terrain.VWALL
        else typ = Terrain.HWALL
        L.at(x, y).typ = typ
        L.at(x, y).door = DoorState.NODOOR
        L.at(x, y).memory = null
        fixed = true
      }
    }
  if (movedgold || fixed) {
    if (inFcorridor(grd, grd.position.x, grd.position.y) || g.cansee(grd.position.x, grd.position.y)) g.pline(`${g.monName(grd, true).replace(/^It$/, 'The guard')} whispers an incantation.`)
    else g.pline('You hear a distant chant.')
    if (movedgold) g.pline('A mysterious force moves the gold into the vault.')
    if (fixed) g.pline("The damaged vault's walls are magically restored!")
    g.updateVision()
  }
}

/** gd_mv_monaway() */
function gdMvMonaway(g: GameEngine, grd: GameMonster, nx: number, ny: number): void {
  const mon = monsterManager.getMonsterAt(nx, ny, g.z)
  if (mon && mon !== grd) {
    verbalize(g, 'Out of my way, scum!')
    g.rlocMonster(mon)
    if (monsterManager.getMonsterAt(nx, ny, g.z) === mon) monsterManager.destroyMonster(mon.id)
  }
}

/** mpickgold() */
function mpickgold(g: GameEngine, mon: GameMonster, x: number, y: number): void {
  for (const gold of g.level.objectsAt(x, y).filter(o => o.otyp === ObjectType.GOLD_PIECE)) {
    g.level.removeObject(gold, x, y)
    mon.minvent = mon.minvent ?? []
    const have = mon.minvent.find(o => o.otyp === ObjectType.GOLD_PIECE)
    if (have) have.quan += gold.quan
    else mon.minvent.push(gold)
  }
}

/** gd_pick_corridor_gold() */
function gdPickCorridorGold(g: GameEngine, grd: GameMonster, goldx: number, goldy: number): void {
  const underU = goldx === g.heroPos.x && goldy === g.heroPos.y
  const seeIt = g.cansee(goldx, goldy)
  if (!underU && !(goldx === grd.position.x && goldy === grd.position.y)) gdMvMonaway(g, grd, goldx, goldy)
  mpickgold(g, grd, goldx, goldy)
  if (seeIt) {
    let nm = g.monName(grd, true)
    if (nm === 'It') nm = 'Someone'
    g.pline(`${nm}${grd.disposition === MonsterDisposition.PEACEFUL && grd.isgd!.warncnt > 5 ? ' calms down and' : ''} picks up the gold${underU ? ' from beneath you' : ''}.`)
  }
}

/**
 * gd_move(): the guard's turn.
 * Returns 1: guard moved, 0: guard didn't, -1: let m_move do it, -2: died.
 */
export function gdMove(g: GameEngine, grd: GameMonster): number {
  const e = grd.isgd
  if (!e || e.gdlevel !== g.z) return -1
  const L = g.level
  if (e.asking) return 0
  const semiDead = !!e.semiDead
  let disappearMsgSeen = false
  let nx = 0, ny = 0
  const cleanup = (): number => {
    const x = grd.position.x, y = grd.position.y
    const seeGuard = g.canSeeMonster(grd)
    const gname = g.monName(grd).replace(/^it$/, 'the guard')
    parkguard(g, grd)
    wallifyVault(g, grd)
    restfakecorr(g, grd)
    if (!semiDead && ((grd.isgd && inFcorridor(grd, g.heroPos.x, g.heroPos.y)) || g.cansee(x, y))) {
      if (!disappearMsgSeen && seeGuard) g.pline(`Suddenly, ${gname} disappears.`)
      return 1
    }
    return -2
  }
  if (semiDead || !grd.position.x || e.gddone) {
    e.gddone = true
    return cleanup()
  }
  const uInVault = vaultOccupied(g) >= 0
  const grdInVault = vaultOccupied(g, grd.position.x, grd.position.y) >= 0
  if (!uInVault && !grdInVault) wallifyVault(g, grd)

  const letknow = (): number => {
    if (!g.cansee(grd.position.x, grd.position.y) || !g.canSeeMonster(grd)) {
      g.pline(`You hear ${(grd.minvent ?? []).some(o => o.otyp === ObjectType.TIN_WHISTLE) ? "the shrill sound of a guard's whistle" : 'angry shouting'}.`)
    } else g.pline(umDist(g, grd.position.x, grd.position.y, 2) ? 'You see an angry guard approaching.' : 'You are confronted by an angry guard.')
    return -1
  }

  if (grd.disposition !== MonsterDisposition.PEACEFUL) {
    if (!uInVault && (grdInVault || (inFcorridor(grd, grd.position.x, grd.position.y) && !inFcorridor(grd, g.heroPos.x, g.heroPos.y)))) {
      g.rlocMonster(grd)
      wallifyVault(g, grd)
      if (!inFcorridor(grd, grd.position.x, grd.position.y)) clearFcorr(g, grd, true)
      return letknow()
    }
    if (!inFcorridor(grd, grd.position.x, grd.position.y)) clearFcorr(g, grd, true)
    return -1
  }
  // teleported guard - treat as monster
  if (Math.abs(e.ogx - grd.position.x) > 1 || Math.abs(e.ogy - grd.position.y) > 1) return -1

  if (e.witness) {
    verbalize(g, `How dare you ${e.witness === 1 ? 'consume' : 'destroy'} that gold, scoundrel!`)
    e.witness = 0
    grd.disposition = MonsterDisposition.HOSTILE
    return -1
  }

  const umoney = heroGold(g)
  const uCarryGold = umoney > 0 || hiddenGold(g) > 0
  const fcend = e.fakecorr.length
  if (fcend === 1) {
    if (uInVault && (uCarryGold || umDist(g, grd.position.x, grd.position.y, 1))) {
      if (e.warncnt === 3) verbalize(g, `I repeat, ${uCarryGold ? (!umoney ? 'drop that hidden money and ' : 'drop that money and ') : ''}follow me!`)
      if (e.warncnt === 7) {
        const m = grd.position.x, n = grd.position.y
        verbalize(g, "You've been warned, knave!")
        const spot = g.nearbyFree(g.heroPos)
        if (spot) placeGuard(g, grd, spot.x, spot.y)
        L.at(m, n).typ = e.fakecorr[0].ftyp
        L.at(m, n).memory = null
        grd.disposition = MonsterDisposition.HOSTILE
        g.updateVision()
        return -1
      }
      // not fair to get mad when the hero is fainted or paralyzed
      if (!g.w.hero.helpless) e.warncnt++
      return 0
    }
    if (!uInVault) {
      if (uCarryGold) {
        // player teleported
        const m = grd.position.x, n = grd.position.y
        g.rlocMonster(grd)
        L.at(m, n).typ = e.fakecorr[0].ftyp
        L.at(m, n).memory = null
        grd.disposition = MonsterDisposition.HOSTILE
        g.updateVision()
        return letknow()
      }
      verbalize(g, 'Well, begone.')
      e.gddone = true
      return cleanup()
    }
  }

  if (fcend > 1) {
    if (fcend > 2 && inFcorridor(grd, grd.position.x, grd.position.y) && !e.gddone && !inFcorridor(grd, g.heroPos.x, g.heroPos.y) &&
      L.at(e.fakecorr[0].fx, e.fakecorr[0].fy).typ === e.fakecorr[0].ftyp) {
      g.pline(`${g.monName(grd, true)}, confused, disappears.`)
      disappearMsgSeen = true
      return cleanup()
    }
    if (uCarryGold && (inFcorridor(grd, g.heroPos.x, g.heroPos.y) || (fcend > 1 && uInVault))) {
      if (!grd.position.x) {
        restfakecorr(g, grd)
        return -2
      }
      if (e.warncnt < 6) {
        e.warncnt = 6
        verbalize(g, 'Drop all your gold, scoundrel!')
        return 0
      }
      verbalize(g, 'So be it, rogue!')
      grd.disposition = MonsterDisposition.HOSTILE
      return -1
    }
  }
  for (let fci = e.fcbeg; fci < e.fakecorr.length; fci++) {
    const { fx, fy } = e.fakecorr[fci]
    if (L.objectsAt(fx, fy).some(o => o.otyp === ObjectType.GOLD_PIECE) && !e.gddone) {
      gdPickCorridorGold(g, grd, fx, fy)
      if (grd.disposition !== MonsterDisposition.PEACEFUL) return -1
      e.warncnt = 5
      return 0
    }
  }
  if (umDist(g, grd.position.x, grd.position.y, 1) || e.gddone) {
    if (!e.gddone && !g.rng.rn2(10)) verbalize(g, 'Move along!')
    restfakecorr(g, grd)
    return 0
  }
  const x = grd.position.x
  const y = grd.position.y
  let typ: Terrain = Terrain.STONE
  let mode: 'nextpos' | 'proceed' | 'newpos' = 'nextpos'
  let newspot = false

  if (!uInVault) {
    // look around (hor & vert only) for accessible places
    search: for (nx = x - 1; nx <= x + 1; nx++)
      for (ny = y - 1; ny <= y + 1; ny++) {
        if (!((nx === x || ny === y) && (nx !== x || ny !== y) && L.isOk(nx, ny))) continue
        typ = L.at(nx, ny).typ
        if (isStwall(typ) || IS_POOL(typ)) continue
        if (inFcorridor(grd, nx, ny)) continue
        if (inVaultInterior(g, nx, ny)) continue
        // seems we found a good place to leave him alone
        e.gddone = true
        if (accessible(typ)) {
          mode = 'newpos'
          break search
        }
        L.at(nx, ny).typ = typ === Terrain.SCORR ? Terrain.CORR : Terrain.DOOR
        if (L.at(nx, ny).typ === Terrain.DOOR) L.at(nx, ny).door = DoorState.NODOOR
        mode = 'proceed'
        break search
      }
  }

  let gx = 0, gy = 0
  for (let tries = 0; tries < 50; tries++) {
    if (mode === 'nextpos') {
      nx = x
      ny = y
      gx = e.gdx
      gy = e.gdy
      const dx = gx > x ? 1 : gx < x ? -1 : 0
      let dy = gy > y ? 1 : gy < y ? -1 : 0
      if (Math.abs(gx - x) >= Math.abs(gy - y)) nx += dx
      else ny += dy
      let toProceed = false
      while ((typ = L.at(nx, ny).typ) !== Terrain.STONE) {
        // in view of the above we must have a wall or a pool here
        if (L.isOk(nx + nx - x, ny + ny - y) && !IS_POOL(typ) && isRoomTyp(L.at(nx + nx - x, ny + ny - y).typ)) {
          L.at(nx, ny).typ = Terrain.DOOR
          L.at(nx, ny).door = DoorState.NODOOR
          toProceed = true
          break
        }
        if (dy && nx !== x) {
          nx = x
          ny = y + dy
          continue
        }
        if (dx && ny !== y) {
          ny = y
          nx = x + dx
          dy = 0
          continue
        }
        // I don't like this, but ...
        if (isRoomTyp(typ)) {
          L.at(nx, ny).typ = Terrain.DOOR
          L.at(nx, ny).door = DoorState.NODOOR
          toProceed = true
          break
        }
        break
      }
      if (!toProceed) L.at(nx, ny).typ = Terrain.CORR
      mode = 'proceed'
    }
    if (mode === 'proceed') {
      newspot = true
      if (nx !== gx || ny !== gy || grd.position.x !== gx || grd.position.y !== gy) {
        e.fakecorr.push({ fx: nx, fy: ny, ftyp: typ })
      } else if (!e.gddone) {
        // we're stuck, so try to find a new destination
        const nd = findGuardDest(g, grd)
        if (!nd || (nd.x === gx && nd.y === gy)) {
          g.pline(`${g.monName(grd, true)}, confused, disappears.`)
          disappearMsgSeen = true
          return cleanup()
        }
        e.gdx = nd.x
        e.gdy = nd.y
        mode = 'nextpos'
        continue
      }
    }
    break
  }
  g.updateVision()

  gdMvMonaway(g, grd, nx, ny)
  if (e.gddone) return cleanup()
  e.ogx = grd.position.x
  e.ogy = grd.position.y
  placeGuard(g, grd, nx, ny)
  if (newspot && L.objectsAt(nx, ny).some(o => o.otyp === ObjectType.GOLD_PIECE)) {
    mpickgold(g, grd, nx, ny)
    if (g.canSeeMonster(grd)) g.pline(`${g.monName(grd, true)} picks up some gold.`)
  }
  restfakecorr(g, grd)
  return 1
}

/** paygd(): dying or quitting with a vault guard around */
export function paygd(g: GameEngine, silently: boolean): void {
  const grd = findgd(g)
  const umoney = heroGold(g)
  if (!umoney || !grd) return
  const h = g.w.hero
  let gx: number, gy: number
  if (h.uinvault) {
    if (!silently) g.pline(`Your ${umoney} ${umoney === 1 ? 'zorkmid' : 'zorkmids'} goes into the Magic Memory Vault.`)
    gx = g.heroPos.x
    gy = g.heroPos.y
  } else {
    if (grd.disposition === MonsterDisposition.PEACEFUL) {
      monsterManager.destroyMonster(grd.id)
      return
    }
    if (!silently) g.pline(`${g.monName(grd, true)} remits your gold to the vault.`)
    const r = g.level.rooms[grd.isgd!.vroom]
    gx = r.lx + g.rng.rn2(2)
    gy = r.ly + g.rng.rn2(2)
    g.level.at(gx, gy).typ = Terrain.GRAVE
    g.level.engravings.set(`${gx},${gy}`, { text: `To Croesus: here's the gold recovered from ${h.player.name} the ${h.player.role.toLowerCase()}.`, type: 'headstone' })
  }
  for (const coins of h.inv.getItems().filter(o => o.otyp === ObjectType.GOLD_PIECE)) {
    h.inv.removeItem(coins)
    g.level.placeObject(coins, gx, gy)
  }
  monsterManager.destroyMonster(grd.id)
}

/** gd_sound(): prevent "You hear footsteps..." when inappropriate */
export function gdSound(g: GameEngine): boolean {
  if (vaultOccupied(g) >= 0) return false
  return !findgd(g)
}

/** vault_gd_watching(): GD_EATGOLD = 1, GD_DESTROYGOLD = 2 */
export function vaultGdWatching(g: GameEngine, activity: number): void {
  const guard = findgd(g)
  if (guard && guard.isgd && g.canSeeMonster(guard)) guard.isgd.witness = activity
}

/** uleftvault(): the hero teleported out of the vault while a guard was active */
export function uleftvault(g: GameEngine, grd: GameMonster): void {
  if (!grd.isgd) return
  if ((heroGold(g) || hiddenGold(g)) && umDist(g, grd.position.x, grd.position.y, 1)) {
    if (grd.disposition === MonsterDisposition.PEACEFUL) {
      if (g.canSeeMonster(grd)) g.pline(`${g.monName(grd, true)} becomes irate.`)
      grd.disposition = MonsterDisposition.HOSTILE
    }
    if (!inFcorridor(grd, g.heroPos.x, g.heroPos.y)) gdMove(g, grd)
  }
}

/** teleport.c vault_tele(): the vault teleporter in a closet */
export function vaultTele(g: GameEngine): boolean {
  const L = g.level
  const r = L.rooms.find(rm => rm.rtype === RoomType.VAULT)
  if (r) {
    for (let i = 0; i < 20; i++) {
      const x = r.lx + g.rng.rn2(r.hx - r.lx + 1)
      const y = r.ly + g.rng.rn2(r.hy - r.ly + 1)
      if (!monsterManager.getMonsterAt(x, y, L.key)) {
        g.teleportHeroTo(x, y)
        return true
      }
    }
  }
  return false
}
