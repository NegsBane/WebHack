import { describe, it, expect } from 'vitest'
import { GameEngine } from '@/game/GameEngine'
import { Terrain } from '@/game/world/Level'
import { ObjectType } from '@/game/items/Items'
import { MONSTER_LIST } from '@/data/monsters'
import { monsterManager } from '@/systems/monsterManager'
import { EquipmentSlot } from '@/types/inventory'
import * as Poly from '@/game/hero/Polyself'
import { mattacku } from '@/game/combat/Melee'
import { makemon } from '@/game/monsters/MonsterGen'

const pm = (name: string, symbol?: string) => MONSTER_LIST.findIndex(m => m.name === name && (!symbol || m.symbol === symbol))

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

const history = (g: GameEngine) => g.w.messageHistory.join(' ')

describe('polymorph', () => {
  it('controlled polymorph into a xorn breaks body armor and walks through walls', () => {
    const g = newEngine()
    const h = g.w.hero
    const mail = g.newObject(ObjectType.RING_MAIL)
    mail.cursed = false
    const m = h.inv.addItem(mail)
    h.inv.wear(m)
    h.player.intrinsics.add('polymorph_control')
    Poly.polyself(g, 0)
    type(g, 'xorn')
    expect(h.upolyd).toBe(pm('xorn'))
    expect(history(g)).toMatch(/You turn into a xorn!/)
    expect(history(g)).toMatch(/You break out of your armor!/)
    expect(h.inv.getEquipped(EquipmentSlot.SUIT)).toBeUndefined()
    expect(h.mh).toBeGreaterThan(0)
    expect(g.getView().status!.hp).toBe(h.mh)
    // the hero shows as an X
    const row = g.getView().map[g.heroPos.y]
    expect(row[g.heroPos.x].ch).toBe('X')
    // walking into rock
    const { x, y } = g.heroPos
    const L = g.level
    for (let dx = 1; dx <= 2; dx++) { L.at(x + dx, y).typ = Terrain.STONE; L.at(x + dx, y).nonpasswall = false; L.objects.delete(`${x + dx},${y}`) }
    g.domove(1, 0, false)
    expect(g.heroPos).toEqual({ x: x + 1, y })
  })

  it('losing all hit points in monster form returns you to normal', () => {
    const g = newEngine()
    const h = g.w.hero
    const hp = h.player.hitPoints
    Poly.polymon(g, pm('jackal'))
    expect(h.upolyd).toBe(pm('jackal'))
    g.losehp((h.mh ?? 0) + 5, 'test', 'killed by')
    expect(h.upolyd).toBeUndefined()
    expect(h.player.hitPoints).toBe(hp)
    expect(history(g)).toMatch(/You return to human form!/)
  })

  it('the polymorph wears off', () => {
    const g = newEngine()
    const h = g.w.hero
    Poly.polymon(g, pm('jackal'))
    h.mtimedone = 1
    Poly.polyTurn(g)
    expect(h.upolyd).toBeUndefined()
  })

  it('fights with the attacks of the form', () => {
    const g = newEngine()
    Poly.polymon(g, pm('soldier ant'))
    const spot = g.nearbyFree(g.heroPos)!
    const mon = makemon(g.rng, pm('newt'), spot.x, spot.y, g.level, g.heroForMonsters(), g.w.turn)!
    mon.currentHP = mon.maxHP = 200
    const key = ({ '-1,0': 'h', '1,0': 'l', '0,-1': 'k', '0,1': 'j', '-1,-1': 'y', '1,-1': 'u', '-1,1': 'b', '1,1': 'n' } as Record<string, string>)[`${spot.x - g.heroPos.x},${spot.y - g.heroPos.y}`]
    for (let i = 0; i < 10; i++) { g.handleKey({ key: 'F' }); g.handleKey({ key }) }
    expect(history(g)).toMatch(/You (bite|sting) the newt|You miss the newt/)
    expect(history(g)).toMatch(/You (bite|sting) the newt/)
  })

  it('an uncontrolled polymorph may make a new you', () => {
    let changed = false
    for (let seed = 1; seed < 40 && !changed; seed++) {
      const g = newEngine(seed)
      g.w.hero.player.attributes.constitution = 25
      Poly.polyself(g, 0)
      changed = /You feel like a new (wo)?man!/.test(history(g))
    }
    expect(changed).toBe(true)
  })

  it('a potion of polymorph changes you', () => {
    const g = newEngine()
    g.w.hero.player.attributes.constitution = 25
    const pot = g.w.hero.inv.addItem(g.newObject(ObjectType.POT_POLYMORPH))
    g.handleKey({ key: 'q' })
    g.handleKey({ key: pot.invlet! })
    expect(history(g)).toMatch(/You feel a little strange\.[\s\S]*(You turn into|You feel like a new)/)
  })
})

describe('lycanthropy', () => {
  it('a werejackal bite infects you; you change and holy water cures you', () => {
    const g = newEngine()
    const h = g.w.hero
    h.player.maxHitPoints = h.player.hitPoints = 1000
    const spot = g.nearbyFree(g.heroPos)!
    const were = makemon(g.rng, pm('werejackal', 'd'), spot.x, spot.y, g.level, g.heroForMonsters(), g.w.turn)!
    were.disposition = -1
    for (let i = 0; i < 200 && h.ulycn === undefined; i++) {
      mattacku(g, were)
      // keep it in animal form for the test
      if (were.monsterClass.symbol !== 'd') Poly.newWere(g, were)
      h.player.hitPoints = 1000
    }
    expect(h.ulycn).toBe(pm('werejackal', 'd'))
    expect(history(g)).toMatch(/You feel feverish\./)
    Poly.youWere(g)
    expect(h.upolyd).toBe(pm('werejackal', 'd'))
    const water = g.newObject(ObjectType.POT_WATER)
    water.blessed = true
    const w = h.inv.addItem(water)
    g.handleKey({ key: 'q' })
    g.handleKey({ key: w.invlet! })
    expect(h.ulycn).toBeUndefined()
    expect(h.upolyd).toBeUndefined()
    expect(history(g)).toMatch(/You feel purified\./)
  })

  it('lycanthropes change between forms', () => {
    const g = newEngine()
    const spot = g.nearbyFree(g.heroPos)!
    const were = makemon(g.rng, pm('werewolf', '@'), spot.x, spot.y, g.level, g.heroForMonsters(), g.w.turn)!
    Poly.newWere(g, were)
    expect(were.monsterClass.symbol).toBe('d')
    Poly.newWere(g, were)
    expect(were.monsterClass.symbol).toBe('@')
  })
})

describe('engulfing', () => {
  it('a fog cloud engulfs you; you fight it from inside and get expelled', () => {
    const g = newEngine()
    const h = g.w.hero
    h.player.maxHitPoints = h.player.hitPoints = 1000
    const spot = g.nearbyFree(g.heroPos)!
    const cloud = makemon(g.rng, pm('fog cloud'), spot.x, spot.y, g.level, g.heroForMonsters(), g.w.turn)!
    cloud.disposition = -1
    cloud.currentHP = cloud.maxHP = 500
    for (let i = 0; i < 100 && !h.uswallow; i++) mattacku(g, cloud)
    expect(h.uswallow).toBe(true)
    expect(cloud.position).toEqual({ ...g.heroPos, z: g.z })
    const map = g.getView().map
    expect(map[g.heroPos.y - 1][g.heroPos.x - 1].ch).toBe('/')
    expect(map[g.heroPos.y][g.heroPos.x + 1].ch).toBe('|')
    // any move attacks the engulfer
    const before = cloud.currentHP
    for (let i = 0; i < 5 && h.uswallow; i++) g.domove(1, 0, false)
    expect(cloud.currentHP).toBeLessThan(before)
    // eventually it lets go
    for (let i = 0; i < 100 && h.uswallow; i++) mattacku(g, cloud)
    expect(h.uswallow).toBe(false)
    expect(history(g)).toMatch(/You get expelled!/)
    expect(cloud.position).not.toEqual({ ...g.heroPos, z: g.z })
  })

  it('killing the engulfer frees you', () => {
    const g = newEngine()
    const h = g.w.hero
    const spot = g.nearbyFree(g.heroPos)!
    const cloud = makemon(g.rng, pm('fog cloud'), spot.x, spot.y, g.level, g.heroForMonsters(), g.w.turn)!
    for (let i = 0; i < 100 && !h.uswallow; i++) { mattacku(g, cloud); h.player.hitPoints = h.player.maxHitPoints }
    expect(h.uswallow).toBe(true)
    cloud.currentHP = 1
    g.domove(0, 1, false)
    expect(h.uswallow).toBe(false)
    expect(monsterManager.getMonster(cloud.id)).toBeUndefined()
  })
})
