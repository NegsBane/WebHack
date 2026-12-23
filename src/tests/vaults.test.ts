import { describe, it, expect } from 'vitest'
import { GameEngine } from '@/game/GameEngine'
import { Terrain, RoomType, DoorState } from '@/game/world/Level'
import { ObjectType } from '@/game/items/Items'
import { MonsterDisposition } from '@/types/gameMonster'
import { monsterManager } from '@/systems/monsterManager'
import * as Vault from '@/game/monsters/Vault'
import * as Shops from '@/game/shops/Shops'
import { heroGold } from '@/game/shops/Shops'

function newEngine(seed = 5): GameEngine {
  const g = new GameEngine()
  g.newGame({ name: 'Tester', role: 'Valkyrie', race: 'Human', alignment: 'Neutral', mode: 'wizard', seed })
  for (const m of monsterManager.getMonstersOnLevel(g.z)) monsterManager.destroyMonster(m.id)
  return g
}

function type(g: GameEngine, text: string): void {
  for (const k of text) g.handleKey({ key: k })
  g.handleKey({ key: 'Enter' })
}

const messages = (g: GameEngine) => g.getView().messages.join(' ')

/** a game on a level with a vault */
function findVault(): { g: GameEngine; room: number } {
  for (let seed = 1; seed < 60; seed++) {
    const g = newEngine(seed)
    for (let d = 2; d <= 12; d++) {
      g.changeLevelTo(d)
      const room = g.level.rooms.findIndex(r => r.rtype === RoomType.VAULT)
      if (room >= 0) {
        for (const m of monsterManager.getMonstersOnLevel(g.z)) monsterManager.destroyMonster(m.id)
        return { g, room }
      }
    }
  }
  throw new Error('no vault found')
}

describe('vaults', () => {
  it('a vault is a closed 2x2 room full of gold', () => {
    const { g, room } = findVault()
    const r = g.level.rooms[room]
    expect(r.hx - r.lx).toBe(1)
    expect(r.hy - r.ly).toBe(1)
    for (let x = r.lx; x <= r.hx; x++)
      for (let y = r.ly; y <= r.hy; y++) expect(g.level.objectsAt(x, y).some(o => o.otyp === ObjectType.GOLD_PIECE)).toBe(true)
    for (let x = r.lx - 1; x <= r.hx + 1; x++)
      for (let y = r.ly - 1; y <= r.hy + 1; y++) {
        if (x >= r.lx && x <= r.hx && y >= r.ly && y <= r.hy) continue
        expect(g.level.at(x, y).typ).not.toBe(Terrain.DOOR)
      }
  })

  it('a guard comes, asks your name and leads you out', () => {
    const { g, room } = findVault()
    const L = g.level
    const r = L.rooms[room]
    g.teleportHeroTo(r.lx, r.ly)
    g.w.hero.player.maxHitPoints = g.w.hero.player.hitPoints = 500
    let guard: ReturnType<typeof Vault.findgd>
    for (let i = 0; i < 40 && !guard; i++) {
      g.handleKey({ key: 's' })
      guard = Vault.findgd(g)
    }
    expect(guard).toBeTruthy()
    expect(messages(g)).toMatch(/Suddenly one of the Vault's guards enters!/)
    type(g, 'Tester')
    expect(messages(g)).toMatch(/I don't know you/)
    // drop all gold and follow the guard
    for (const gold of g.w.hero.inv.getItems().filter(o => o.otyp === ObjectType.GOLD_PIECE)) {
      g.w.hero.inv.removeItem(gold)
      L.placeObject(gold, g.heroPos.x, g.heroPos.y)
    }
    expect(heroGold(g)).toBe(0)
    let out = false
    for (let i = 0; i < 200 && guard?.isgd; i++) {
      const e = guard.isgd
      const gp = guard.position
      // step onto the square the guard just left
      if (gp.x && Math.max(Math.abs(gp.x - g.heroPos.x), Math.abs(gp.y - g.heroPos.y)) > 1 || (gp.x && (e.ogx !== gp.x || e.ogy !== gp.y) && !(e.ogx === g.heroPos.x && e.ogy === g.heroPos.y))) {
        if (e.ogx) g.teleportHeroTo(e.ogx, e.ogy)
      }
      g.handleKey({ key: 's' })
      if (Vault.vaultOccupied(g) < 0) out = true
      guard = monsterManager.getMonstersOnLevel(g.z).find(m => m.isgd)
      // once the guard is gone, walk away so its corridor can close
      if (guard?.isgd?.gddone && !guard.position.x) {
        // (debug mode would ask where to teleport)
        g.gameMode = 'normal'
        g.teleportHero()
        g.gameMode = 'wizard'
      }
    }
    expect(out).toBe(true)
    expect(guard?.isgd).toBeFalsy()
    // the vault walls are whole again
    for (let x = r.lx - 1; x <= r.hx + 1; x++)
      for (let y = r.ly - 1; y <= r.hy + 1; y++) {
        if (x >= r.lx && x <= r.hx && y >= r.ly && y <= r.hy) continue
        expect(L.at(x, y).typ).not.toBe(Terrain.DOOR)
      }
  })

  it('claiming to be Croesus sends the guard away', () => {
    const { g, room } = findVault()
    const r = g.level.rooms[room]
    g.teleportHeroTo(r.lx, r.ly)
    for (let i = 0; i < 40 && !Vault.findgd(g); i++) g.handleKey({ key: 's' })
    type(g, 'Croesus')
    expect(messages(g)).toMatch(/Oh, yes, of course\. {2}Sorry to have disturbed you\./)
    expect(Vault.findgd(g)).toBeFalsy()
  })
})

function findShop(): { g: GameEngine; room: number } {
  for (let seed = 1; seed < 80; seed++) {
    const g = newEngine(seed)
    for (let d = 2; d <= 7; d++) {
      g.changeLevelTo(d)
      const room = g.level.rooms.findIndex(r => r.rtype >= RoomType.SHOPBASE)
      if (room >= 0 && Shops.shopkeeperOf(g, g.level, room)) return { g, room }
    }
  }
  throw new Error('no shop found')
}

describe('Keystone Kops', () => {
  it('robbing a shop calls the Kops; paying makes them vanish', () => {
    const { g, room } = findShop()
    const L = g.level
    const shk = Shops.shopkeeperOf(g, L, room)!
    const obj = g.newObject(ObjectType.LONG_SWORD, true)
    obj.unpaid = true
    shk.isshk!.bill.push({ oid: obj.oid, price: 15, quan: 1 })
    g.w.hero.inv.addItem(obj)
    const door = shk.isshk!.door
    g.w.hero.player.position = { ...door }
    Shops.checkSpecialRoom(g, door, true)
    expect(messages(g)).toMatch(/An alarm sounds![\s\S]*The Keystone Kops are after you!/)
    const kops = () => monsterManager.getMonstersOnLevel(g.z).filter(m => m.monsterClass.symbol === 'K')
    expect(kops().length).toBeGreaterThan(2)
    // pay up
    const gold = g.newObject(ObjectType.GOLD_PIECE, false)
    gold.quan = 100000
    g.w.hero.inv.addItem(gold)
    monsterManager.moveMonster(shk.id, { x: door.x, y: door.y, z: g.z })
    const spot = g.nearbyFree(door)!
    g.w.hero.player.position = spot
    Shops.dopay(g)
    expect(shk.disposition).toBe(MonsterDisposition.PEACEFUL)
    expect(kops().length).toBe(0)
  })
})

describe('the town watch', () => {
  it('warns about kicking a town door, then arrests you', () => {
    const g = newEngine(9)
    const L = g.level
    L.flags.town = true
    const { x, y } = g.heroPos
    L.at(x + 1, y).typ = Terrain.DOOR
    const spot = g.nearbyFree(g.heroPos)!
    const w = g.createMonsterAt('watchman', spot.x, spot.y)!
    w.disposition = MonsterDisposition.PEACEFUL
    g.w.hero.player.attributes.strength = 3
    g.w.hero.player.attributes.dexterity = 3
    g.w.hero.player.maxHitPoints = g.w.hero.player.hitPoints = 500
    for (let i = 0; i < 30 && w.disposition === MonsterDisposition.PEACEFUL; i++) {
      L.at(x + 1, y).door = DoorState.LOCKED
      L.at(x + 1, y).typ = Terrain.DOOR
      g.handleKey({ key: 'd', ctrl: true })
      g.handleKey({ key: 'l' })
    }
    expect(g.w.messageHistory.join(' ')).toMatch(/yells:[\s\S]*Hey, stop damaging that door![\s\S]*Halt, (vandal|thief)!/)
    expect(w.disposition).toBe(MonsterDisposition.HOSTILE)
  })
})
