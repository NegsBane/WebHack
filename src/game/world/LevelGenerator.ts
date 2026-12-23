// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Random level generation - a port of NetHack 3.6.7's ordinary room-and-
 * corridor levels:
 *
 *   rect.c    free-rectangle bookkeeping (init_rect, rnd_rect, split_rects)
 *   sp_lev.c  create_room() (random case), check_room(), dig_corridor()
 *   mklev.c   makerooms(), sort_rooms(), add_room(), makecorridors(),
 *             join(), finddpos(), okdoor(), dodoor()/dosdoor(),
 *             mkstairs() and the per-room fill loop of makelevel()
 *
 *             make_niches(), place_branch(), and the per-room traps, sinks,
 *             altars, graves, statues, boxes and graffiti
 *
 * Special rooms are filled by a callback (see SpecialRooms.ts).
 *   mklev.c   the treasure vault (create_vault, check_room(vault), makevtele)
 */

import type { RandomNumberGenerator } from '../../utils/rng'
import { Level, Terrain, DoorState, RoomType, TrapType, COLNO, ROWNO, isWall, type LevelId, type Point, type Room, type Trap } from './Level'

const XLIM = 4
const YLIM = 3
const MAXNROFROOMS = 40
const DOORMAX = 120
const MAXRECT = 50

interface Rect { lx: number; ly: number; hx: number; hy: number }

export interface LevelFillCallbacks {
  /** extralev.c makerogueghost(): the ghost of a fallen adventurer and its kit */
  makeRogueGhost?(level: Level): void
  /** makemon(NULL, x, y, MM_NOGRP) */
  makeMonster(level: Level, x: number, y: number): void
  /** mkobj_at(0, x, y, TRUE) */
  makeObject(level: Level, x: number, y: number): void
  /** mkgold(0L, x, y), or mkgold(amount, x, y) */
  makeGold(level: Level, x: number, y: number, amount?: number): void
  /** mktrap(0, 0, croom, NULL) */
  makeTrap?(level: Level, room: Room): void
  /** maketrap() of a given kind at x,y (niches) */
  placeTrap?(level: Level, x: number, y: number, ttyp: TrapType): Trap | null
  /** mkroom(): maybe turn one room into a shop, zoo, temple, ... */
  makeSpecialRoom?(level: Level, roomThreshold: number, stairRooms: Array<Room | null>): void
  makeGrave?(level: Level, x: number, y: number): void
  makeStatue?(level: Level, x: number, y: number): void
  makeBox?(level: Level, x: number, y: number): void
  /** random_engraving(), or a fixed text */
  makeEngraving?(level: Level, x: number, y: number, text?: string): void
  /** contents of a sealed niche (scroll of teleportation, maybe a corpse behind bars) */
  makeNicheObject?(level: Level, x: number, y: number, bars: boolean): void
}

/** Room and corridor building; also used by the special level loader */
export class Generator {
  private rects: Rect[] = []
  smeq: number[] = []
  doorindex = 0
  /** mklev.c vault_x, vault_y: where a vault may go (-1: none) */
  private vaultX = -1
  private vaultY = -1
  readonly level: Level

  constructor(private rng: RandomNumberGenerator, id: LevelId, depth: number, level?: Level) {
    this.level = level ?? new Level(id, depth)
  }

  private rn2 = (n: number) => this.rng.rn2(n)
  private rnd = (n: number) => this.rng.rnd(n)
  private rn1 = (x: number, y: number) => this.rng.rn1(x, y)
  private typ(x: number, y: number): Terrain {
    return this.level.locs[x][y].typ
  }

  /* ---------------- rect.c ---------------- */

  initRect(): void {
    this.rects = [{ lx: 0, ly: 0, hx: COLNO - 1, hy: ROWNO - 1 }]
  }

  private rndRect(): Rect | null {
    return this.rects.length > 0 ? this.rects[this.rn2(this.rects.length)] : null
  }

  getRect(r: Rect): Rect | null {
    return this.rects.find(p => r.lx >= p.lx && r.ly >= p.ly && r.hx <= p.hx && r.hy <= p.hy) ?? null
  }

  private removeRect(r: Rect): void {
    const i = this.rects.findIndex(p => p.lx === r.lx && p.ly === r.ly && p.hx === r.hx && p.hy === r.hy)
    if (i >= 0) {
      this.rects[i] = this.rects[this.rects.length - 1]
      this.rects.pop()
    }
  }

  private addRect(r: Rect): void {
    if (this.rects.length >= MAXRECT) return
    if (this.getRect(r)) return
    this.rects.push({ ...r })
  }

  private intersect(r1: Rect, r2: Rect): Rect | null {
    if (r2.lx > r1.hx || r2.ly > r1.hy || r2.hx < r1.lx || r2.hy < r1.ly) return null
    const r3 = {
      lx: Math.max(r2.lx, r1.lx),
      ly: Math.max(r2.ly, r1.ly),
      hx: Math.min(r2.hx, r1.hx),
      hy: Math.min(r2.hy, r1.hy)
    }
    if (r3.lx > r3.hx || r3.ly > r3.hy) return null
    return r3
  }

  splitRects(r1: Rect, r2: Rect): void {
    const old = { ...r1 }
    this.removeRect(r1)
    for (let i = this.rects.length - 1; i >= 0; i--) {
      if (i >= this.rects.length) continue
      const r = this.intersect(this.rects[i], r2)
      if (r) this.splitRects(this.rects[i], r)
    }
    if (r2.ly - old.ly - 1 > (old.hy < ROWNO - 1 ? 2 * YLIM : YLIM + 1) + 4) {
      this.addRect({ ...old, hy: r2.ly - 2 })
    }
    if (r2.lx - old.lx - 1 > (old.hx < COLNO - 1 ? 2 * XLIM : XLIM + 1) + 4) {
      this.addRect({ ...old, hx: r2.lx - 2 })
    }
    if (old.hy - r2.hy - 1 > (old.ly > 0 ? 2 * YLIM : YLIM + 1) + 4) {
      this.addRect({ ...old, ly: r2.hy + 2 })
    }
    if (old.hx - r2.hx - 1 > (old.lx > 0 ? 2 * XLIM : XLIM + 1) + 4) {
      this.addRect({ ...old, lx: r2.hx + 2 })
    }
  }

  /* ---------------- sp_lev.c ---------------- */

  private checkRoom(box: { lowx: number; ddx: number; lowy: number; ddy: number }, vault = false): boolean {
    let hix = box.lowx + box.ddx
    let hiy = box.lowy + box.ddy
    const xlim = XLIM + (vault ? 1 : 0)
    const ylim = YLIM + (vault ? 1 : 0)
    if (box.lowx < 3) box.lowx = 3
    if (box.lowy < 2) box.lowy = 2
    if (hix > COLNO - 3) hix = COLNO - 3
    if (hiy > ROWNO - 3) hiy = ROWNO - 3
    for (;;) {
      if (hix <= box.lowx || hiy <= box.lowy) return false
      let restart = false
      for (let x = box.lowx - xlim; x <= hix + xlim && !restart; x++) {
        if (x <= 0 || x >= COLNO) continue
        let y = Math.max(box.lowy - ylim, 0)
        const ymax = Math.min(hiy + ylim, ROWNO - 1)
        for (; y <= ymax; y++) {
          if (this.typ(x, y) !== Terrain.STONE) {
            if (!this.rn2(3)) return false
            if (x < box.lowx) box.lowx = x + xlim + 1
            else hix = x - xlim - 1
            if (y < box.lowy) box.lowy = y + ylim + 1
            else hiy = y - ylim - 1
            restart = true
            break
          }
        }
      }
      if (!restart) break
    }
    box.ddx = hix - box.lowx
    box.ddy = hiy - box.lowy
    return true
  }

  /** create_room(-1,...) - a totally random ordinary room, or create_vault() */
  createRoom(rtype = RoomType.OROOM, litIn = -1): boolean {
    const vault = rtype === RoomType.VAULT
    const xlim = XLIM + (vault ? 1 : 0)
    const ylim = YLIM + (vault ? 1 : 0)
    const rlit = litIn >= 0 ? !!litIn : this.rnd(1 + Math.abs(this.level.depth)) < 11 && !!this.rn2(77)
    let r1: Rect | null = null
    let r2: Rect = { lx: 0, ly: 0, hx: 0, hy: 0 }
    let xabs = 0, yabs = 0, wtmp = 0, htmp = 0
    let trycnt = 0
    do {
      r1 = this.rndRect()
      if (!r1) return false
      const { hx, hy, lx, ly } = r1
      let dx: number
      let dy: number
      if (vault) dx = dy = 1
      else {
        dx = 2 + this.rn2(hx - lx > 28 ? 12 : 8)
        dy = 2 + this.rn2(4)
        if (dx * dy > 50) dy = Math.floor(50 / dx)
      }
      const xborder = lx > 0 && hx < COLNO - 1 ? 2 * xlim : xlim + 1
      const yborder = ly > 0 && hy < ROWNO - 1 ? 2 * ylim : ylim + 1
      if (hx - lx < dx + 3 + xborder || hy - ly < dy + 3 + yborder) {
        r1 = null
        continue
      }
      xabs = lx + (lx > 0 ? xlim : 3) + this.rn2(hx - (lx > 0 ? lx : 3) - dx - xborder + 1)
      yabs = ly + (ly > 0 ? ylim : 2) + this.rn2(hy - (ly > 0 ? ly : 2) - dy - yborder + 1)
      if (ly === 0 && hy >= ROWNO - 1 && (!this.level.rooms.length || !this.rn2(this.level.rooms.length)) &&
        yabs + dy > ROWNO / 2) {
        yabs = this.rn1(3, 2)
        if (this.level.rooms.length < 4 && dy > 1) dy--
      }
      const box = { lowx: xabs, ddx: dx, lowy: yabs, ddy: dy }
      if (!this.checkRoom(box, vault)) {
        r1 = null
        continue
      }
      xabs = box.lowx
      yabs = box.lowy
      wtmp = box.ddx + 1
      htmp = box.ddy + 1
      r2 = { lx: xabs - 1, ly: yabs - 1, hx: xabs + wtmp, hy: yabs + htmp }
    } while (++trycnt <= 100 && !r1)
    if (!r1) return false
    this.splitRects(r1, r2)
    if (vault) {
      // the vault itself is added once the rest of the level is done
      this.vaultX = xabs
      this.vaultY = yabs
      return true
    }
    this.smeq[this.level.rooms.length] = this.level.rooms.length
    this.addRoom(xabs, yabs, xabs + wtmp - 1, yabs + htmp - 1, rlit, rtype)
    return true
  }

  /**
   * sp_lev.c create_room() when some parameters are given: x,y in a 5x5
   * grid (1..5), alignment LEFT/TOP 1, CENTER 3, RIGHT/BOTTOM 5; -1 = random.
   */
  createRoomAt(x: number, y: number, w: number, h: number, xal: number, yal: number, rtype: RoomType, rlitIn: number): Room | null {
    if (x < 0 && y < 0 && w < 0 && xal < 0 && yal < 0) {
      return this.createRoom(rtype, rlitIn) ? this.level.rooms[this.level.rooms.length - 1] : null
    }
    const rlit = rlitIn >= 0 ? !!rlitIn : this.rnd(1 + Math.abs(this.level.depth)) < 11 && !!this.rn2(77)
    let r1: Rect | null = null
    let r2: Rect = { lx: 0, ly: 0, hx: 0, hy: 0 }
    let xabs = 0, yabs = 0, wtmp = 0, htmp = 0
    let trycnt = 0
    do {
      wtmp = w
      htmp = h
      let xtmp = x
      let ytmp = y
      let xaltmp = xal
      let yaltmp = yal
      let rndpos = 0
      if (xtmp < 0 && ytmp < 0) {
        xtmp = this.rnd(5)
        ytmp = this.rnd(5)
        rndpos = 1
      }
      if (wtmp < 0 || htmp < 0) {
        wtmp = this.rn1(15, 3)
        htmp = this.rn1(8, 2)
      }
      if (xaltmp === -1) xaltmp = this.rnd(3)
      if (yaltmp === -1) yaltmp = this.rnd(3)
      xabs = Math.floor(((xtmp - 1) * COLNO) / 5) + 1
      yabs = Math.floor(((ytmp - 1) * ROWNO) / 5) + 1
      switch (xaltmp) {
        case 5: xabs += Math.floor(COLNO / 5) - wtmp; break
        case 3: xabs += Math.trunc((Math.floor(COLNO / 5) - wtmp) / 2); break
      }
      switch (yaltmp) {
        case 5: yabs += Math.floor(ROWNO / 5) - htmp; break
        case 3: yabs += Math.trunc((Math.floor(ROWNO / 5) - htmp) / 2); break
      }
      if (xabs + wtmp - 1 > COLNO - 2) xabs = COLNO - wtmp - 3
      if (xabs < 2) xabs = 2
      if (yabs + htmp - 1 > ROWNO - 2) yabs = ROWNO - htmp - 3
      if (yabs < 2) yabs = 2
      r2 = { lx: xabs - 1, ly: yabs - 1, hx: xabs + wtmp + rndpos, hy: yabs + htmp + rndpos }
      r1 = this.getRect(r2)
    } while (++trycnt <= 100 && !r1)
    if (!r1) return null
    this.splitRects(r1, r2)
    this.smeq[this.level.rooms.length] = this.level.rooms.length
    return this.addRoom(xabs, yabs, xabs + wtmp - 1, yabs + htmp - 1, rlit, rtype)
  }

  /** sp_lev.c create_subroom() */
  createSubroom(proom: Room, xIn: number, yIn: number, wIn: number, hIn: number, rtype: RoomType, rlitIn: number): Room | null {
    const width = proom.hx - proom.lx + 1
    const height = proom.hy - proom.ly + 1
    if (width < 4 || height < 4) return null
    let w = wIn
    let h = hIn
    let x = xIn
    let y = yIn
    if (w === -1) w = this.rnd(width - 3)
    if (h === -1) h = this.rnd(height - 3)
    if (x === -1) x = this.rnd(width - w - 1) - 1
    if (y === -1) y = this.rnd(height - h - 1) - 1
    if (x === 1) x = 0
    if (y === 1) y = 0
    if (x + w + 1 === width) x++
    if (y + h + 1 === height) y++
    const rlit = rlitIn >= 0 ? !!rlitIn : this.rnd(1 + Math.abs(this.level.depth)) < 11 && !!this.rn2(77)
    return this.addRoom(proom.lx + x, proom.ly + y, proom.lx + x + w - 1, proom.ly + y + h - 1, rlit, rtype, false, proom)
  }

  /** dig_corridor() */
  digCorridor(org: { x: number; y: number }, dest: { x: number; y: number }, nxcor: boolean, ftyp = Terrain.CORR, btyp = Terrain.STONE): boolean {
    let dx = 0, dy = 0
    let xx = org.x, yy = org.y
    const tx = dest.x, ty = dest.y
    if (xx <= 0 || yy <= 0 || tx <= 0 || ty <= 0 || xx > COLNO - 1 || tx > COLNO - 1 || yy > ROWNO - 1 || ty > ROWNO - 1) {
      return false
    }
    if (tx > xx) dx = 1
    else if (ty > yy) dy = 1
    else if (tx < xx) dx = -1
    else dy = -1
    xx -= dx
    yy -= dy
    let cct = 0
    const passable = (t: Terrain) => t === btyp || t === ftyp || t === Terrain.SCORR
    while (xx !== tx || yy !== ty) {
      if (cct++ > 500 || (nxcor && !this.rn2(35))) return false
      xx += dx
      yy += dy
      if (xx >= COLNO - 1 || xx <= 0 || yy <= 0 || yy >= ROWNO - 1) return false
      const crm = this.level.locs[xx][yy]
      if (crm.typ === btyp) {
        if (ftyp !== Terrain.CORR || this.rn2(100)) {
          crm.typ = ftyp
          if (nxcor && !this.rn2(50)) this.onBoulder?.(xx, yy)
        } else crm.typ = Terrain.SCORR
      } else if (crm.typ !== ftyp && crm.typ !== Terrain.SCORR) {
        return false
      }
      let dix = Math.abs(xx - tx)
      let diy = Math.abs(yy - ty)
      if (dix > diy && diy && !this.rn2(dix - diy + 1)) dix = 0
      else if (diy > dix && dix && !this.rn2(diy - dix + 1)) diy = 0

      if (dy && dix > diy) {
        const ddx = xx > tx ? -1 : 1
        if (passable(this.typ(xx + ddx, yy))) {
          dx = ddx
          dy = 0
          continue
        }
      } else if (dx && diy > dix) {
        const ddy = yy > ty ? -1 : 1
        if (passable(this.typ(xx, yy + ddy))) {
          dy = ddy
          dx = 0
          continue
        }
      }
      if (passable(this.typ(xx + dx, yy + dy))) continue
      if (dx) {
        dx = 0
        dy = ty < yy ? -1 : 1
      } else {
        dy = 0
        dx = tx < xx ? -1 : 1
      }
      if (passable(this.typ(xx + dx, yy + dy))) continue
      dy = -dy
      dx = -dx
    }
    return true
  }

  /* ---------------- mklev.c ---------------- */

  /** a boulder dug into a corridor (makecorridors with nxcor) */
  onBoulder?: (x: number, y: number) => void

  /** add_room() / add_subroom() / do_room_or_subroom(); special = no walls (map regions) */
  addRoom(lowxIn: number, lowyIn: number, hixIn: number, hiyIn: number, lit: boolean, rtype = RoomType.OROOM, special = false, parent?: Room): Room {
    const L = this.level
    const roomNo = L.rooms.length
    const lowx = Math.max(lowxIn, 1)
    const lowy = Math.max(lowyIn, 1)
    const hix = Math.min(hixIn, COLNO - 2)
    const hiy = Math.min(hiyIn, ROWNO - 2)
    const room: Room = { lx: lowx, ly: lowy, hx: hix, hy: hiy, lit, rtype, doors: [] }
    if (parent) {
      room.parent = L.rooms.indexOf(parent)
      this.smeq[roomNo] = this.smeq[room.parent]
      parent.subrooms = parent.subrooms ?? []
      parent.subrooms.push(roomNo)
    }
    L.rooms.push(room)
    if (lit) {
      for (let x = lowx - 1; x <= hix + 1; x++)
        for (let y = Math.max(lowy - 1, 0); y <= hiy + 1; y++) L.locs[x][y].lit = true
    }
    if (special) {
      for (let x = lowx; x <= hix; x++)
        for (let y = lowy; y <= hiy; y++) L.locs[x][y].roomNo = roomNo
      return room
    }
    for (let x = lowx - 1; x <= hix + 1; x++) {
      L.locs[x][lowy - 1].typ = Terrain.HWALL
      L.locs[x][hiy + 1].typ = Terrain.HWALL
    }
    for (let y = lowy; y <= hiy; y++) {
      L.locs[lowx - 1][y].typ = Terrain.VWALL
      L.locs[hix + 1][y].typ = Terrain.VWALL
    }
    for (let x = lowx; x <= hix; x++)
      for (let y = lowy; y <= hiy; y++) {
        L.locs[x][y].typ = Terrain.ROOM
        L.locs[x][y].roomNo = roomNo
      }
    if (parent) wallification(L, lowx - 1, lowy - 1, hix + 1, hiy + 1)
    else {
      L.locs[lowx - 1][lowy - 1].typ = Terrain.TLCORNER
      L.locs[hix + 1][lowy - 1].typ = Terrain.TRCORNER
      L.locs[lowx - 1][hiy + 1].typ = Terrain.BLCORNER
      L.locs[hix + 1][hiy + 1].typ = Terrain.BRCORNER
    }
    return room
  }

  /** mklev.c makerooms(), with the chance of a vault */
  makeRooms(allowVault = false): void {
    this.initRect()
    this.vaultX = -1
    let triedVault = !allowVault
    while (this.level.rooms.length < MAXNROFROOMS && this.rndRect()) {
      if (this.level.rooms.length >= Math.floor(MAXNROFROOMS / 6) && this.rn2(2) && !triedVault) {
        triedVault = true
        if (!this.createRoom(RoomType.VAULT)) this.vaultX = -1
      } else if (!this.createRoom()) return
    }
  }

  /** mklev.c makelevel(): make the secret treasure vault, not connected to the rest */
  private makeVault(cb: LevelFillCallbacks, noteleport: boolean): boolean {
    if (this.vaultX < 0) return false
    const L = this.level
    const fill = (box: { lowx: number; ddx: number; lowy: number; ddy: number }) => {
      const room = this.addRoom(box.lowx, box.lowy, box.lowx + box.ddx, box.lowy + box.ddy, true, RoomType.VAULT)
      for (let x = room.lx; x <= room.hx; x++)
        for (let y = room.ly; y <= room.hy; y++) cb.makeGold(L, x, y, this.rn1(Math.abs(L.depth) * 100, 51))
      if (!noteleport && !this.rn2(3)) this.makeniche(cb, TrapType.TELEP_TRAP)
      return true
    }
    let box = { lowx: this.vaultX, ddx: 1, lowy: this.vaultY, ddy: 1 }
    if (this.checkRoom(box, true)) return fill(box)
    if (this.rndRect() && this.createRoom(RoomType.VAULT)) {
      box = { lowx: this.vaultX, ddx: 1, lowy: this.vaultY, ddy: 1 }
      if (this.checkRoom(box, true)) return fill(box)
    }
    return false
  }

  /** sort_rooms(): order by left edge so corridors join neighbours */
  sortRooms(): void {
    const L = this.level
    const order = L.rooms.map((r, i) => ({ r, i })).sort((a, b) => a.r.lx - b.r.lx)
    const remap = new Map<number, number>()
    order.forEach((o, newIdx) => remap.set(o.i, newIdx))
    L.rooms = order.map(o => o.r)
    for (const col of L.locs) for (const loc of col) if (loc.roomNo >= 0) loc.roomNo = remap.get(loc.roomNo)!
    this.smeq = L.rooms.map((_, i) => i)
  }

  bydoor(x: number, y: number): boolean {
    const isDoorish = (xx: number, yy: number) => {
      if (!this.level.isOk(xx, yy)) return false
      const t = this.typ(xx, yy)
      return t === Terrain.DOOR || t === Terrain.SDOOR
    }
    return isDoorish(x + 1, y) || isDoorish(x - 1, y) || isDoorish(x, y + 1) || isDoorish(x, y - 1)
  }

  okdoor(x: number, y: number): boolean {
    const t = this.typ(x, y)
    return (t === Terrain.HWALL || t === Terrain.VWALL) && this.doorindex < DOORMAX && !this.bydoor(x, y)
  }

  finddpos(xl: number, yl: number, xh: number, yh: number): { x: number; y: number } {
    let x = this.rn1(xh - xl + 1, xl)
    let y = this.rn1(yh - yl + 1, yl)
    if (this.okdoor(x, y)) return { x, y }
    for (x = xl; x <= xh; x++) for (y = yl; y <= yh; y++) if (this.okdoor(x, y)) return { x, y }
    for (x = xl; x <= xh; x++)
      for (y = yl; y <= yh; y++) {
        const t = this.typ(x, y)
        if (t === Terrain.DOOR || t === Terrain.SDOOR) return { x, y }
      }
    return { x: xl, y: yh }
  }

  /** dodoor() + dosdoor() */
  dodoor(x: number, y: number, room: Room): void {
    if (this.doorindex >= DOORMAX) return
    let type = this.rn2(8) ? Terrain.DOOR : Terrain.SDOOR
    const loc = this.level.locs[x][y]
    if (!isWall(loc.typ) || loc.typ === Terrain.SDOOR) type = Terrain.DOOR
    loc.typ = type
    if (type === Terrain.DOOR) {
      if (!this.rn2(3)) {
        if (!this.rn2(5)) loc.door = DoorState.ISOPEN
        else if (!this.rn2(6)) loc.door = DoorState.LOCKED
        else loc.door = DoorState.CLOSED
      } else loc.door = DoorState.NODOOR
    } else {
      loc.door = !this.rn2(5) ? DoorState.LOCKED : DoorState.CLOSED
    }
    this.doorindex++
    room.doors.push({ x, y })
  }

  private join(a: number, b: number, nxcor: boolean): void {
    const croom = this.level.rooms[a]
    const troom = this.level.rooms[b]
    if (!croom || !troom || croom.parent !== undefined || troom.parent !== undefined) return
    if (this.doorindex >= DOORMAX) return
    let dx = 0, dy = 0
    let cc: { x: number; y: number }, tt: { x: number; y: number }
    if (troom.lx > croom.hx) {
      dx = 1
      cc = this.finddpos(croom.hx + 1, croom.ly, croom.hx + 1, croom.hy)
      tt = this.finddpos(troom.lx - 1, troom.ly, troom.lx - 1, troom.hy)
    } else if (troom.hy < croom.ly) {
      dy = -1
      cc = this.finddpos(croom.lx, croom.ly - 1, croom.hx, croom.ly - 1)
      tt = this.finddpos(troom.lx, troom.hy + 1, troom.hx, troom.hy + 1)
    } else if (troom.hx < croom.lx) {
      dx = -1
      cc = this.finddpos(croom.lx - 1, croom.ly, croom.lx - 1, croom.hy)
      tt = this.finddpos(troom.hx + 1, troom.ly, troom.hx + 1, troom.hy)
    } else {
      dy = 1
      cc = this.finddpos(croom.lx, croom.hy + 1, croom.hx, croom.hy + 1)
      tt = this.finddpos(troom.lx, troom.ly - 1, troom.hx, troom.ly - 1)
    }
    const xx = cc.x, yy = cc.y
    const tx = tt.x - dx, ty = tt.y - dy
    if (nxcor && this.typ(xx + dx, yy + dy) !== Terrain.STONE) return
    if (this.okdoor(xx, yy) || !nxcor) this.dodoor(xx, yy, croom)
    if (!this.digCorridor({ x: xx + dx, y: yy + dy }, { x: tx, y: ty }, nxcor)) return
    if (this.okdoor(tt.x, tt.y) || !nxcor) this.dodoor(tt.x, tt.y, troom)
    if (this.smeq[a] < this.smeq[b]) this.smeq[b] = this.smeq[a]
    else this.smeq[a] = this.smeq[b]
  }

  makeCorridors(): void {
    const nroom = this.level.rooms.length
    for (let a = 0; a < nroom - 1; a++) {
      this.join(a, a + 1, false)
      if (!this.rn2(50)) break
    }
    for (let a = 0; a < nroom - 2; a++) if (this.smeq[a] !== this.smeq[a + 2]) this.join(a, a + 2, false)
    let any = true
    for (let a = 0; any && a < nroom; a++) {
      any = false
      for (let b = 0; b < nroom; b++) {
        if (this.smeq[a] !== this.smeq[b]) {
          this.join(a, b, false)
          any = true
        }
      }
    }
    if (nroom > 2) {
      for (let i = this.rn2(nroom) + 4; i; i--) {
        const a = this.rn2(nroom)
        let b = this.rn2(nroom - 2)
        if (b >= a) b += 2
        this.join(a, b, true)
      }
    }
  }

  somexy(room: Room): { x: number; y: number } {
    return { x: this.rn1(room.hx - room.lx + 1, room.lx), y: this.rn1(room.hy - room.ly + 1, room.ly) }
  }

  private occupied(x: number, y: number): boolean {
    const L = this.level
    return !!L.trapAt(x, y) || (L.at(x, y).typ !== Terrain.ROOM && L.at(x, y).typ !== Terrain.CORR)
  }

  private mkstairs(room: Room, up: boolean): void {
    const L = this.level
    let p = this.somexy(room)
    for (let tries = 0; tries < 50 && L.locs[p.x][p.y].typ !== Terrain.ROOM; tries++) p = this.somexy(room)
    L.locs[p.x][p.y].typ = up ? Terrain.UPSTAIR : Terrain.DNSTAIR
    if (up) L.upstair = p
    else L.dnstair = p
  }

  /** mkfount(): a fountain on a free floor square of the room */
  private mkfount(room: Room): void {
    const f = this.mkfeature(room, Terrain.FOUNTAIN)
    // mklev.c mkfount(): is it a "blessed" fountain?
    if (f && !this.rn2(7)) this.level.locs[f.x][f.y].blessedftn = true
  }

  /** mkfount / mksink / mkaltar / mkgrave share find_okay_roompos() */
  private mkfeature(room: Room, typ: Terrain): Point | null {
    for (let tries = 0; tries < 200; tries++) {
      const p = this.somexy(room)
      if (this.typ(p.x, p.y) === Terrain.ROOM && !this.bydoor(p.x, p.y) && !this.level.trapAt(p.x, p.y)) {
        this.level.locs[p.x][p.y].typ = typ
        return p
      }
    }
    return null
  }

  /** mklev.c find_branch_room() + place_branch() */
  placeBranch(branch: { up: boolean; to: LevelId | null; kind?: string }): void {
    const L = this.level
    const nroom = L.rooms.length
    let croom: Room
    if (nroom > 2) {
      let tryct = 0
      do croom = L.rooms[this.rn2(nroom)]
      while ((croom === this.dnstairsRoom || croom === this.upstairsRoom || croom.rtype !== RoomType.OROOM) && ++tryct < 100)
    } else croom = L.rooms[this.rn2(nroom)]
    let p: Point
    let tryct = 0
    do p = this.somexy(croom)
    while ((this.typ(p.x, p.y) !== Terrain.ROOM || this.occupied(p.x, p.y)) && ++tryct < 200)
    if (branch.kind === 'portal' && branch.to) {
      // mkportal(): a magic portal instead of stairs
      L.addTrap({ ttyp: TrapType.MAGIC_PORTAL, x: p.x, y: p.y, tseen: false, dst: branch.to })
      return
    }
    L.locs[p.x][p.y].typ = branch.up ? Terrain.UPSTAIR : Terrain.DNSTAIR
    L.sstairs = { x: p.x, y: p.y, up: branch.up, to: branch.to }
  }

  dnstairsRoom: Room | null = null
  upstairsRoom: Room | null = null

  generate(cb: LevelFillCallbacks, opts: LevelOptions): Level {
    const L = this.level
    if (opts.rogue) {
      L.flags.rogue = true
      this.makeRogueRooms()
    } else this.makeRooms(true)
    this.sortRooms()
    const nroom = L.rooms.length

    // stairs: down and up in different rooms if possible
    let croom = L.rooms[this.rn2(nroom)]
    if (opts.downStairs) {
      this.mkstairs(croom, false)
      this.dnstairsRoom = croom
    }
    if (nroom > 1) {
      const troom = croom
      let idx = this.rn2(nroom - 1)
      if (L.rooms[idx] === troom) idx++
      croom = L.rooms[idx]
    }
    if (opts.upStairs) {
      this.mkstairs(croom, true)
      this.upstairsRoom = croom
    }
    let roomThreshold = opts.branch ? 4 : 3

    // the Rogue level has its own corridors, and no niches, vault or special rooms
    if (!opts.rogue) {
      this.makeCorridors()
      this.makeNiches(cb, opts.canFallThru)
      if (this.makeVault(cb, !!L.flags.noteleport)) roomThreshold++

      // one special room per level at most (shops, throne rooms, zoos, ...)
      cb.makeSpecialRoom?.(L, roomThreshold, [this.upstairsRoom, this.dnstairsRoom])
    }

    if (opts.branch) this.placeBranch(opts.branch)

    // put things inside each ordinary room
    for (const room of L.rooms) {
      if (room.rtype !== RoomType.OROOM) continue
      if (!this.rn2(3)) {
        const p = this.somexy(room)
        cb.makeMonster(L, p.x, p.y)
      }
      // traps (and mimics, which this port leaves out)
      let x = 8 - Math.floor(opts.difficulty / 6)
      if (x <= 1) x = 2
      while (!this.rn2(x)) cb.makeTrap?.(L, room)
      if (!this.rn2(3)) {
        const p = this.somexy(room)
        cb.makeGold(L, p.x, p.y)
      }
      if (opts.rogue) {
        this.fillObjects(cb, room)
        continue
      }
      if (!this.rn2(10)) this.mkfount(room)
      if (!this.rn2(60)) this.mkfeature(room, Terrain.SINK)
      if (!this.rn2(60)) {
        const p = this.mkfeature(room, Terrain.ALTAR)
        if (p) L.at(p.x, p.y).altarAlign = this.rn2(3) - 1
      }
      x = 80 - opts.depth * 2
      if (x < 2) x = 2
      if (!this.rn2(x)) {
        const p = this.mkfeature(room, Terrain.GRAVE)
        if (p) cb.makeGrave?.(L, p.x, p.y)
      }
      if (!this.rn2(20)) {
        const p = this.somexy(room)
        cb.makeStatue?.(L, p.x, p.y)
      }
      // 40% chance of at least one box or chest on the level
      if (!this.rn2(Math.max(1, Math.floor((nroom * 5) / 2)))) {
        const p = this.somexy(room)
        cb.makeBox?.(L, p.x, p.y)
      }
      if (!this.rn2(27 + 3 * Math.abs(opts.depth))) {
        let p: Point
        let tryct = 0
        do p = this.somexy(room)
        while (this.typ(p.x, p.y) !== Terrain.ROOM && ++tryct < 50)
        cb.makeEngraving?.(L, p.x, p.y)
      }
      this.fillObjects(cb, room)
    }
    if (opts.rogue) cb.makeRogueGhost?.(L)
    return L
  }

  /** the random objects of a room (mklev.c skip_nonrogue:) */
  private fillObjects(cb: LevelFillCallbacks, room: Room): void {
    const L = this.level
    if (!this.rn2(3)) {
      let p = this.somexy(room)
      cb.makeObject(L, p.x, p.y)
      let tryct = 0
      while (!this.rn2(5)) {
        if (++tryct > 100) break
        p = this.somexy(room)
        cb.makeObject(L, p.x, p.y)
      }
    }
  }

  /**
   * extralev.c makeroguerooms(): a 3 by 3 grid of rooms (or corridor
   * crossings), joined as a maze with a few extra connections.
   */
  private makeRogueRooms(): void {
    const UP = 1, DOWN = 2, LEFT = 4, RIGHT = 8
    interface RR { rlx: number; rly: number; dx: number; dy: number; real: boolean; doortable: number; nroom: number }
    const r: RR[][] = [0, 1, 2].map(() => [0, 1, 2].map(() => ({ rlx: 0, rly: 0, dx: 0, dy: 0, real: false, doortable: 0, nroom: 0 })))
    let nroom = 0
    for (let y = 0; y < 3; y++)
      for (let x = 0; x < 3; x++) {
        const here = r[x][y]
        // at least one room: if the first 8 are all crossings, the last is a room
        if (!this.rn2(5) && (nroom || (x < 2 && y < 2))) {
          here.real = false
          here.rlx = this.rn1(22, 2)
          here.rly = this.rn1(y === 2 ? 4 : 3, 2)
        } else {
          here.real = true
          here.dx = this.rn1(22, 2)
          here.dy = this.rn1(y === 2 ? 4 : 3, 2)
          here.rlx = this.rnd(23 - here.dx + 1)
          here.rly = this.rnd((y === 2 ? 5 : 4) - here.dy + 1)
          nroom++
        }
        here.doortable = 0
      }
    // miniwalk(): a maze over the grid
    const miniwalk = (sx: number, sy: number): void => {
      let x = sx, y = sy
      for (;;) {
        const dirs: number[] = []
        const d = r[x][y].doortable
        if (x > 0 && !(d & LEFT) && (!r[x - 1][y].doortable || !this.rn2(10))) dirs.push(0)
        if (x < 2 && !(d & RIGHT) && (!r[x + 1][y].doortable || !this.rn2(10))) dirs.push(1)
        if (y > 0 && !(d & UP) && (!r[x][y - 1].doortable || !this.rn2(10))) dirs.push(2)
        if (y < 2 && !(d & DOWN) && (!r[x][y + 1].doortable || !this.rn2(10))) dirs.push(3)
        if (!dirs.length) return
        switch (dirs[this.rn2(dirs.length)]) {
          case 0: r[x][y].doortable |= LEFT; x--; r[x][y].doortable |= RIGHT; break
          case 1: r[x][y].doortable |= RIGHT; x++; r[x][y].doortable |= LEFT; break
          case 2: r[x][y].doortable |= UP; y--; r[x][y].doortable |= DOWN; break
          case 3: r[x][y].doortable |= DOWN; y++; r[x][y].doortable |= UP; break
        }
        miniwalk(x, y)
      }
    }
    miniwalk(this.rn2(3), this.rn2(3))
    const L = this.level
    nroom = 0
    for (let y = 0; y < 3; y++)
      for (let x = 0; x < 3; x++) {
        const here = r[x][y]
        if (!here.real) continue
        here.nroom = nroom++
        const lowx = 1 + 26 * x + here.rlx
        const lowy = 7 * y + here.rly
        this.addRoom(lowx, lowy, lowx + here.dx - 1, lowy + here.dy - 1, !this.rn2(7), RoomType.OROOM, false)
      }
    // corr(): a corridor square, 1 in 50 hidden
    const corr = (x: number, y: number) => { L.locs[x][y].typ = this.rn2(50) ? Terrain.CORR : Terrain.SCORR }
    const roguejoin = (x1: number, y1: number, x2: number, y2: number, horiz: boolean) => {
      if (horiz) {
        const middle = x1 + this.rn2(x2 - x1 + 1)
        for (let x = Math.min(x1, middle); x <= Math.max(x1, middle); x++) corr(x, y1)
        for (let y = Math.min(y1, y2); y <= Math.max(y1, y2); y++) corr(middle, y)
        for (let x = Math.min(middle, x2); x <= Math.max(middle, x2); x++) corr(x, y2)
      } else {
        const middle = y1 + this.rn2(y2 - y1 + 1)
        for (let y = Math.min(y1, middle); y <= Math.max(y1, middle); y++) corr(x1, y)
        for (let x = Math.min(x1, x2); x <= Math.max(x1, x2); x++) corr(x, middle)
        for (let y = Math.min(middle, y2); y <= Math.max(middle, y2); y++) corr(x2, y)
      }
    }
    // a doorway (no door: Rogue had none) in a room's wall
    const doorway = (x: number, y: number, rr: RR) => {
      const room = L.rooms[rr.nroom]
      L.locs[x][y].typ = Terrain.DOOR
      L.locs[x][y].door = DoorState.NODOOR
      room.doors.push({ x, y })
    }
    const roguecorr = (x: number, y: number, dir: number) => {
      let fromx: number, fromy: number, tox: number, toy: number
      if (dir === DOWN) {
        r[x][y].doortable &= ~DOWN
        if (!r[x][y].real) {
          fromx = r[x][y].rlx + 1 + 26 * x
          fromy = r[x][y].rly + 7 * y
        } else {
          fromx = r[x][y].rlx + this.rn2(r[x][y].dx) + 1 + 26 * x
          fromy = r[x][y].rly + r[x][y].dy + 7 * y
          doorway(fromx, fromy, r[x][y])
          fromy++
        }
        y++
        r[x][y].doortable &= ~UP
        if (!r[x][y].real) {
          tox = r[x][y].rlx + 1 + 26 * x
          toy = r[x][y].rly + 7 * y
        } else {
          tox = r[x][y].rlx + this.rn2(r[x][y].dx) + 1 + 26 * x
          toy = r[x][y].rly - 1 + 7 * y
          doorway(tox, toy, r[x][y])
          toy--
        }
        roguejoin(fromx, fromy, tox, toy, false)
      } else {
        r[x][y].doortable &= ~RIGHT
        if (!r[x][y].real) {
          fromx = r[x][y].rlx + 1 + 26 * x
          fromy = r[x][y].rly + 7 * y
        } else {
          fromx = r[x][y].rlx + r[x][y].dx + 1 + 26 * x
          fromy = r[x][y].rly + this.rn2(r[x][y].dy) + 7 * y
          doorway(fromx, fromy, r[x][y])
          fromx++
        }
        x++
        r[x][y].doortable &= ~LEFT
        if (!r[x][y].real) {
          tox = r[x][y].rlx + 1 + 26 * x
          toy = r[x][y].rly + 7 * y
        } else {
          tox = r[x][y].rlx - 1 + 1 + 26 * x
          toy = r[x][y].rly + this.rn2(r[x][y].dy) + 7 * y
          doorway(tox, toy, r[x][y])
          tox--
        }
        roguejoin(fromx, fromy, tox, toy, true)
      }
    }
    for (let y = 0; y < 3; y++)
      for (let x = 0; x < 3; x++) {
        if (r[x][y].doortable & DOWN) roguecorr(x, y, DOWN)
        if (r[x][y].doortable & RIGHT) roguecorr(x, y, RIGHT)
      }
  }

  /** mklev.c make_niches() / makeniche(): a closet behind a wall, sometimes with a trap */
  private makeNiches(cb: LevelFillCallbacks, canFallThru = true): void {
    const L = this.level
    let ct = this.rnd(Math.floor(L.rooms.length / 2) + 1)
    const ltptr = L.depth > 15
    let vamp = L.depth > 5 && L.depth < 25
    while (ct--) {
      if (ltptr && !this.rn2(6)) this.makeniche(cb, TrapType.LEVEL_TELEP)
      else if (vamp && !this.rn2(6)) {
        vamp = false
        this.makeniche(cb, canFallThru ? TrapType.TRAPDOOR : TrapType.ROCKTRAP)
      } else this.makeniche(cb, TrapType.NO_TRAP)
    }
  }

  private makeniche(cb: LevelFillCallbacks, trapType: TrapType): void {
    const L = this.level
    let vct = 8
    while (vct--) {
      const aroom = L.rooms[this.rn2(L.rooms.length)]
      if (aroom.rtype !== RoomType.OROOM) continue
      if (aroom.doors.length === 1 && this.rn2(5)) continue
      let dd: Point
      let dy: number
      if (this.rn2(2)) {
        dy = 1
        dd = this.finddpos(aroom.lx, aroom.hy + 1, aroom.hx, aroom.hy + 1)
      } else {
        dy = -1
        dd = this.finddpos(aroom.lx, aroom.ly - 1, aroom.hx, aroom.ly - 1)
      }
      const xx = dd.x
      const yy = dd.y
      if (yy + dy <= 0 || yy + dy >= ROWNO - 1) continue
      if (this.typ(xx, yy + dy) !== Terrain.STONE || this.typ(xx, yy - dy) === Terrain.STONE) continue
      const rm = L.locs[xx][yy + dy]
      if (trapType || !this.rn2(4)) {
        rm.typ = Terrain.SCORR
        if (trapType) {
          const t = cb.placeTrap?.(L, xx, yy + dy, trapType)
          const engr = trapType === TrapType.TRAPDOOR ? 'Vlad was here' : trapType === TrapType.TELEP_TRAP || trapType === TrapType.LEVEL_TELEP ? 'ad aerarium' : null
          if (t && engr) cb.makeEngraving?.(L, xx, yy - dy, engr)
        }
        this.dosdoor(xx, yy, aroom, Terrain.SDOOR)
      } else {
        rm.typ = Terrain.CORR
        if (this.rn2(7)) this.dosdoor(xx, yy, aroom, this.rn2(5) ? Terrain.SDOOR : Terrain.DOOR)
        else {
          // a sealed niche: sometimes behind iron bars, with a scroll of teleportation
          let bars = false
          if (!this.rn2(5) && isWall(this.typ(xx, yy))) {
            L.locs[xx][yy].typ = Terrain.IRONBARS
            bars = true
          }
          cb.makeNicheObject?.(L, xx, yy + dy, bars)
        }
      }
      return
    }
  }

  private dosdoor(x: number, y: number, room: Room, type: Terrain): void {
    const loc = this.level.locs[x][y]
    loc.typ = type
    if (type === Terrain.DOOR) loc.door = DoorState.NODOOR
    else if (type === Terrain.SDOOR) loc.door = DoorState.CLOSED
    room.doors.push({ x, y })
  }
}

export interface LevelOptions {
  id: LevelId
  depth: number
  difficulty: number
  upStairs: boolean
  downStairs: boolean
  canFallThru: boolean
  /** a staircase into another dungeon (or out of the dungeon on DoD level 1) */
  branch: { up: boolean; to: LevelId | null; kind?: string } | null
  /** Is_rogue_level(): the Rogue tribute level (extralev.c) */
  rogue?: boolean
}

export function generateLevel(rng: RandomNumberGenerator, opts: LevelOptions, cb: LevelFillCallbacks): Level {
  return new Generator(rng, opts.id, opts.depth).generate(cb, opts)
}

/* ---------------- mkmaze.c wallification ---------------- */

const iswallAt = (L: Level, x: number, y: number) => {
  if (!L.isOk(x, y)) return false
  const t = L.at(x, y).typ
  return (t >= Terrain.VWALL && t <= Terrain.TRWALL) || t === Terrain.DOOR || t === Terrain.SDOOR || t === Terrain.IRONBARS
}
const iswallOrStone = (L: Level, x: number, y: number) => !L.isOk(x, y) || L.at(x, y).typ === Terrain.STONE || iswallAt(L, x, y)
const isSolid = (L: Level, x: number, y: number) => !L.isOk(x, y) || L.at(x, y).typ <= Terrain.TRWALL
const IS_WALL = (t: Terrain) => t >= Terrain.VWALL && t <= Terrain.TRWALL

/** mkmaze.c extend_spine() */
function extendSpine(locale: boolean[][], wallThere: boolean, dx: number, dy: number): number {
  if (!wallThere) return 0
  const nx = 1 + dx
  const ny = 1 + dy
  if (dx) return locale[1][0] && locale[1][2] && locale[nx][0] && locale[nx][2] ? 0 : 1
  return locale[0][1] && locale[2][1] && locale[0][ny] && locale[2][ny] ? 0 : 1
}

const SPINE_ARRAY: Terrain[] = [
  Terrain.VWALL, Terrain.HWALL, Terrain.HWALL, Terrain.HWALL,
  Terrain.VWALL, Terrain.TRCORNER, Terrain.TLCORNER, Terrain.TDWALL,
  Terrain.VWALL, Terrain.BRCORNER, Terrain.BLCORNER, Terrain.TUWALL,
  Terrain.VWALL, Terrain.TLWALL, Terrain.TRWALL, Terrain.CROSSWALL
]

/** mkmaze.c wallification(): remove buried walls and fix wall junctions */
export function wallification(L: Level, x1In: number, y1In: number, x2In: number, y2In: number): void {
  const x1 = Math.max(0, x1In)
  const y1 = Math.max(0, y1In)
  const x2 = Math.min(COLNO - 1, x2In)
  const y2 = Math.min(ROWNO - 1, y2In)
  // wall_cleanup(): walls surrounded by rock become rock
  for (let x = x1; x <= x2; x++)
    for (let y = y1; y <= y2; y++) {
      if (!IS_WALL(L.locs[x][y].typ)) continue
      if (isSolid(L, x - 1, y - 1) && isSolid(L, x - 1, y) && isSolid(L, x - 1, y + 1) && isSolid(L, x, y - 1) &&
        isSolid(L, x, y + 1) && isSolid(L, x + 1, y - 1) && isSolid(L, x + 1, y) && isSolid(L, x + 1, y + 1)) {
        L.locs[x][y].typ = Terrain.STONE
      }
    }
  // fix_wall_spines()
  for (let x = x1; x <= x2; x++)
    for (let y = y1; y <= y2; y++) {
      if (!IS_WALL(L.locs[x][y].typ)) continue
      const f = (xx: number, yy: number) => iswallOrStone(L, xx, yy)
      const locale = [
        [f(x - 1, y - 1), f(x - 1, y), f(x - 1, y + 1)],
        [f(x, y - 1), false, f(x, y + 1)],
        [f(x + 1, y - 1), f(x + 1, y), f(x + 1, y + 1)]
      ]
      const bits = (extendSpine(locale, iswallAt(L, x, y - 1), 0, -1) << 3) |
        (extendSpine(locale, iswallAt(L, x, y + 1), 0, 1) << 2) |
        (extendSpine(locale, iswallAt(L, x + 1, y), 1, 0) << 1) |
        extendSpine(locale, iswallAt(L, x - 1, y), -1, 0)
      if (bits) L.locs[x][y].typ = SPINE_ARRAY[bits]
    }
}

/** sp_lev.c wallify_map(): stone next to floor becomes wall */
export function wallifyMap(L: Level, x1In: number, y1In: number, x2In: number, y2In: number): void {
  const y1 = Math.max(y1In, 0)
  const x1 = Math.max(x1In, 1)
  const y2 = Math.min(y2In, ROWNO - 1)
  const x2 = Math.min(x2In, COLNO - 1)
  const isRoomLike = (t: Terrain) => t >= Terrain.ROOM // IS_ROOM()
  for (let y = y1; y <= y2; y++) {
    const loYY = y > 0 ? y - 1 : 0
    const hiYY = y < y2 ? y + 1 : y2
    for (let x = x1; x <= x2; x++) {
      if (L.locs[x][y].typ !== Terrain.STONE) continue
      const loXX = x > 1 ? x - 1 : 1
      const hiXX = x < x2 ? x + 1 : x2
      let done = false
      for (let yy = loYY; yy <= hiYY && !done; yy++)
        for (let xx = loXX; xx <= hiXX; xx++) {
          const t = L.locs[xx][yy].typ
          if (isRoomLike(t) || t === Terrain.CROSSWALL) {
            L.locs[x][y].typ = yy !== y ? Terrain.HWALL : Terrain.VWALL
            done = true
            break
          }
        }
    }
  }
}
