import { describe, it, expect } from 'vitest'
import { GameEngine } from '@/game/GameEngine'
import { Terrain, RoomType, TrapType } from '@/game/world/Level'
import { maketrap } from '@/game/world/Traps'
import { DungeonNum } from '@/game/world/Dungeon'
import { ObjectType } from '@/game/items/Items'
import { monsterManager } from '@/systems/monsterManager'
import { MonsterDisposition, MonsterAIState } from '@/types/gameMonster'
import * as Shops from '@/game/shops/Shops'
import * as Tools from '@/game/actions/ToolActions'
import { mattackm } from '@/game/monsters/MonFight'
import { mThrow } from '@/game/monsters/MonsterRanged'
import { selectHwep, wieldedWeapon, monWieldItem } from '@/game/monsters/MonsterItems'
import { makemon } from '@/game/monsters/MonsterGen'
import { MONSTER_LIST } from '@/data/monsters'

const pm = (name: string) => MONSTER_LIST.findIndex(m => m.name === name)

function newEngine(seed = 5): GameEngine {
  const g = new GameEngine()
  g.newGame({ name: 'Tester', role: 'Valkyrie', race: 'Human', alignment: 'Lawful', mode: 'wizard', seed })
  for (const m of monsterManager.getMonstersOnLevel(g.z)) monsterManager.destroyMonster(m.id)
  return g
}

/** clear a 7x3 patch of floor east of the hero, with no monsters, objects or traps */
function clearArea(g: GameEngine): void {
  const L = g.level
  const { x, y } = g.heroPos
  for (let dx = -1; dx <= 6; dx++)
    for (let dy = -1; dy <= 1; dy++) {
      if (!L.isOk(x + dx, y + dy) || (dx === 0 && dy === 0)) continue
      L.at(x + dx, y + dy).typ = Terrain.ROOM
      L.objects.delete(`${x + dx},${y + dy}`)
      L.removeTrap(x + dx, y + dy)
      const mon = monsterManager.getMonsterAt(x + dx, y + dy, L.key)
      if (mon) monsterManager.destroyMonster(mon.id)
    }
}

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

describe('shopping', () => {
  it('picking up merchandise bills it; paying clears the bill', () => {
    const { g, room } = findShop()
    const L = g.level
    const r = L.rooms[room]
    const shk = Shops.shopkeeperOf(g, L, room)!
    // stand inside the shop on a square with merchandise
    let spot: { x: number; y: number } | null = null
    for (let x = r.lx; x <= r.hx && !spot; x++)
      for (let y = r.ly; y <= r.hy && !spot; y++) {
        if (L.objectsAt(x, y).length && !g.monsterAt(x, y) && Shops.costlySpot(g, L, x, y)) spot = { x, y }
      }
    expect(spot).not.toBeNull()
    g.w.hero.player.position = spot!
    const obj = L.objectsAt(spot!.x, spot!.y)[0]
    L.removeObject(obj, spot!.x, spot!.y)
    Shops.addtobill(g, obj, spot!.x, spot!.y)
    g.w.hero.inv.addItem(obj)
    expect(obj.unpaid).toBe(true)
    expect(shk.isshk!.bill.length).toBe(1)
    expect(g.itemName(obj)).toMatch(/unpaid, \d+ zorkmids?\)/)
    // give the hero plenty of gold and pay
    const gold = g.newObject(ObjectType.GOLD_PIECE, false)
    gold.quan = 100000
    g.w.hero.inv.addItem(gold)
    Shops.dopay(g)
    expect(obj.unpaid).toBe(false)
    expect(shk.isshk!.bill.length).toBe(0)
  })

  /** a merchandise square in the shop with a free shop square beside it to step from */
  function shopSpot(g: GameEngine, room: number) {
    const L = g.level
    const r = L.rooms[room]
    const free = (x: number, y: number) => x >= r.lx && x <= r.hx && y >= r.ly && y <= r.hy && !g.monsterAt(x, y) && !!Shops.costlySpot(g, L, x, y)
    for (let x = r.lx; x <= r.hx; x++)
      for (let y = r.ly; y <= r.hy; y++) {
        if (!L.objectsAt(x, y).length || !free(x, y)) continue
        for (const [dx, key] of [[-1, 'l'], [1, 'h']] as const)
          if (free(x + dx, y)) {
            for (const o of [...L.objectsAt(x + dx, y)]) L.removeObject(o, x + dx, y)
            return { x, y, from: { x: x + dx, y }, key }
          }
      }
    throw new Error('no merchandise square')
  }

  it('walking onto merchandise does not autopickup it; picking it up bills it; p pays', () => {
    const { g, room } = findShop()
    const L = g.level
    const shk = Shops.shopkeeperOf(g, L, room)!
    g.setOption('autopickup', true)
    g.setOption('pickupTypes', '')
    const spot = shopSpot(g, room)
    g.w.hero.player.position = spot.from
    const goods = [...L.objectsAt(spot.x, spot.y)]
    g.handleKey({ key: spot.key })
    expect(g.heroPos).toEqual({ x: spot.x, y: spot.y })
    // autopickup leaves the shop's things on the floor
    expect(L.objectsAt(spot.x, spot.y).length).toBe(goods.length)
    expect(goods.some(o => g.w.hero.inv.getItems().includes(o))).toBe(false)
    // picking one up puts it on the bill
    if (L.objectsAt(spot.x, spot.y).length === 1) g.runCommand('pickup')
    else {
      g.runCommand('pickup')
      const line = g.getView().overlay!.lines.find(l => l.letter)!
      g.handleKey({ key: line.letter! })
      g.handleKey({ key: 'Enter' })
    }
    const held = g.w.hero.inv.getItems().find(o => o.unpaid)
    expect(held).toBeDefined()
    expect(shk.isshk!.bill.length).toBeGreaterThan(0)
    expect(g.w.messageHistory.join(' ')).toMatch(/For you, .* zorkmids? (for this|per)/)
    expect(g.itemName(held!)).toMatch(/unpaid, \d+ zorkmids?\)/)
    expect(g.getView().conditions!.find(c => c.name === 'Shop bill')?.detail).toMatch(/^\d+ zorkmids owed to /)
    // p pays the shopkeeper
    const gold = g.newObject(ObjectType.GOLD_PIECE, false)
    gold.quan = 100000
    g.w.hero.inv.addItem(gold)
    g.w.hero.player.position = { x: shk.position.x + (shk.position.x > spot.x ? -1 : 1), y: shk.position.y }
    g.runCommand('pay')
    while (g.getView().choices) g.handleKey({ key: 'y' })
    expect(shk.isshk!.bill.length).toBe(0)
    expect(held!.unpaid).toBe(false)
  })

  it('dropping an unpaid item takes it off the bill; dropping your own offers to sell it', () => {
    const { g, room } = findShop()
    const L = g.level
    const shk = Shops.shopkeeperOf(g, L, room)!
    const spot = shopSpot(g, room)
    g.w.hero.player.position = { x: spot.x, y: spot.y }
    g.runCommand('pickup')
    if (g.getView().overlay) {
      g.handleKey({ key: g.getView().overlay!.lines.find(l => l.letter)!.letter! })
      g.handleKey({ key: 'Enter' })
    }
    const held = g.w.hero.inv.getItems().find(o => o.unpaid)!
    expect(shk.isshk!.bill.length).toBeGreaterThan(0)
    g.inventoryAction('drop', [held.oid])
    expect(held.unpaid).toBe(false)
    expect(shk.isshk!.bill.length).toBe(0)
    // the hero's own dagger is something a general store or weapon shop may buy
    const mine = g.newObject(ObjectType.DAGGER, false)
    mine.cursed = false
    g.w.hero.inv.addItem(mine)
    const goldBefore = Shops.heroGold(g)
    g.inventoryAction('drop', [mine.oid])
    const asked = g.getView().prompt ?? ''
    if (/offers .* gold pieces? for your/.test(asked)) {
      g.handleKey({ key: 'y' })
      expect(Shops.heroGold(g)).toBeGreaterThan(goldBefore)
    } else {
      expect(g.w.messageHistory.join(' ')).toMatch(/seems uninterested|cannot pay you/)
    }
  })

  it('leaving without paying angers the shopkeeper', () => {
    const { g, room } = findShop()
    const L = g.level
    const shk = Shops.shopkeeperOf(g, L, room)!
    const r = L.rooms[room]
    const inside = { x: r.lx + 1 <= r.hx ? r.lx + 1 : r.lx, y: r.ly }
    const obj = g.newObject(ObjectType.LONG_SWORD, true)
    obj.unpaid = true
    shk.isshk!.bill.push({ oid: obj.oid, price: 15, quan: 1 })
    g.w.hero.inv.addItem(obj)
    g.w.hero.player.position = inside
    Shops.checkSpecialRoom(g, inside, true)
    expect(shk.disposition).toBe(MonsterDisposition.HOSTILE)
    expect(shk.isshk!.robbed).toBeGreaterThan(0)
    expect(obj.unpaid).toBe(false)
  })
})

describe('containers and tools', () => {
  it('boxes are made with contents and can be emptied', () => {
    let filled = 0
    const g = newEngine(8)
    for (let i = 0; i < 40; i++) {
      const box = g.newObject(ObjectType.CHEST, true)
      if (box.contents && box.contents.length) filled++
    }
    expect(filled).toBeGreaterThan(5)
  })

  it('#loot opens an unlocked box and items can be taken out', () => {
    const g = newEngine(9)
    clearArea(g)
    const box = g.newObject(ObjectType.LARGE_BOX, false)
    box.olocked = false
    box.otrapped = false
    const scroll = g.newObject(ObjectType.SCR_IDENTIFY, true)
    box.contents = [scroll]
    g.level.placeObject(box, g.heroPos.x, g.heroPos.y)
    Tools.doloot(g)
    g.handleKey({ key: 'y' }) // loot it?
    g.handleKey({ key: 'o' }) // take something out
    g.handleKey({ key: 'a' }) // select the scroll
    g.handleKey({ key: 'Enter' })
    expect(box.contents.length).toBe(0)
    expect(g.w.hero.inv.getItems().some(o => o.otyp === ObjectType.SCR_IDENTIFY)).toBe(true)
  })

  it('a pick-axe digs through rock', () => {
    const g = newEngine(10)
    clearArea(g)
    const { x, y } = g.heroPos
    g.level.at(x + 1, y).typ = Terrain.STONE
    const pick = g.newObject(ObjectType.PICK_AXE, false)
    pick.cursed = false
    g.w.hero.inv.addItem(pick)
    g.runExtended('apply')
    g.handleKey({ key: pick.invlet! })
    g.handleKey({ key: 'l' })
    expect(g.level.at(x + 1, y).typ).toBe(Terrain.CORR)
  })

  it('engraving Elbereth in the dust scares adjacent monsters', () => {
    const g = newEngine(11)
    clearArea(g)
    const { x, y } = g.heroPos
    g.level.engravings.set(`${x},${y}`, { text: 'Elbereth', type: 'dust' })
    const mon = makemon(g.rng, pm('jackal'), x + 1, y, g.level, g.heroForMonsters(), g.w.turn, { hostile: true })!
    expect(g.onscary(x, y, mon)).toBe(true)
    // @ (humans) ignore it
    const human = makemon(g.rng, pm('watchman'), x + 2, y, g.level, g.heroForMonsters(), g.w.turn, { hostile: true })!
    expect(g.onscary(x, y, human)).toBe(false)
  })

  it('a lit lamp lights the squares around the hero', () => {
    const g = newEngine(12)
    const lamp = g.newObject(ObjectType.OIL_LAMP, true)
    g.w.hero.inv.addItem(lamp)
    expect(Tools.heroLightRadius(g)).toBe(0)
    lamp.lamplit = true
    expect(Tools.heroLightRadius(g)).toBe(3)
  })
})

describe('monsters', () => {
  it('pets fight hostile monsters', () => {
    const g = newEngine(13)
    clearArea(g)
    const { x, y } = g.heroPos
    const dog = makemon(g.rng, pm('large dog'), x + 1, y, g.level, g.heroForMonsters(), g.w.turn)!
    g.tamedog(dog, null)
    expect(dog.mtame).toBeGreaterThan(0)
    const newt = makemon(g.rng, pm('newt'), x + 2, y, g.level, g.heroForMonsters(), g.w.turn, { hostile: true })!
    for (let i = 0; i < 30 && newt.currentHP > 0; i++) mattackm(g, dog, newt)
    expect(newt.currentHP).toBeLessThanOrEqual(0)
  })

  it('armed monsters get weapons and wield them', () => {
    const g = newEngine(14)
    clearArea(g)
    const { x, y } = g.heroPos
    let armed = 0
    for (let i = 0; i < 20; i++) {
      const mon = makemon(g.rng, pm('hill orc'), x + 3, y, g.level, g.heroForMonsters(), g.w.turn, { hostile: true })!
      if (selectHwep(mon)) {
        armed++
        monWieldItem(g, mon)
        expect(wieldedWeapon(mon)).toBeDefined()
      }
      monsterManager.destroyMonster(mon.id)
    }
    expect(armed).toBeGreaterThan(3)
  })

  it('a thrown dagger can hit the hero and lands on the floor', () => {
    const g = newEngine(15)
    clearArea(g)
    const { x, y } = g.heroPos
    const mon = makemon(g.rng, pm('hobbit'), x + 4, y, g.level, g.heroForMonsters(), g.w.turn, { hostile: true, noInventory: true })!
    mon.aiState = MonsterAIState.WANDERING
    let landed = 0
    for (let i = 0; i < 10; i++) {
      const dagger = g.newObject(ObjectType.DAGGER, false)
      mThrow(g, mon, x + 4, y, -1, 0, 8, dagger)
      if (g.isGameOver()) break
    }
    for (let dx = -8; dx <= 4; dx++) landed += g.level.objectsAt(x + dx, y).filter(o => o.otyp === ObjectType.DAGGER).length
    expect(landed).toBeGreaterThan(0)
    expect(g.getView().messages.join(' ')).toMatch(/dagger/)
  })
})

describe('saving the new level data', () => {
  it('keeps the dungeon layout, branch stairs, traps, engravings and pets', async () => {
    const g = newEngine(16)
    const L1 = g.level
    const { x, y } = g.heroPos
    const spot = g.nearbyFree({ x, y })!
    const trap = maketrap(L1, spot.x, spot.y, TrapType.BEAR_TRAP)!
    trap.tseen = true
    L1.engravings.set(`${x},${y}`, { text: 'Elbereth', type: 'burn' })
    const pet = makemon(g.rng, pm('kitten'), spot.x, spot.y, L1, g.heroForMonsters(), g.w.turn)!
    g.tamedog(pet, null)
    g.scheduleGoto({ dnum: DungeonNum.SOKOBAN, dlevel: 4 }, 'random')
    g.endHeroTurn()
    const layout = JSON.stringify(g.w.dungeon)
    const uz = { ...g.w.uz }
    await g.saveAndExit()
    expect(await g.restoreSavedGame()).toBe(true)
    expect(JSON.stringify(g.w.dungeon)).toBe(layout)
    expect(g.w.uz).toEqual(uz)
    expect(g.level.flags.sokoban).toBe(true)
    const restored1 = [...g.w.levels.values()].find(L => L.id.dnum === 0 && L.id.dlevel === 1)!
    expect(restored1.sstairs?.to).toBeNull()
    expect(restored1.trapAt(spot.x, spot.y)?.ttyp).toBe(TrapType.BEAR_TRAP)
    expect(restored1.engravings.get(`${x},${y}`)?.text).toBe('Elbereth')
    // the adjacent kitten followed the hero to Sokoban
    expect(monsterManager.getMonstersOnLevel(g.z).some(m => m.mtame && m.edog)).toBe(true)
  })
})
