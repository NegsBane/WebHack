import { describe, it, expect } from 'vitest'
import { GameEngine } from '@/game/GameEngine'
import { Terrain } from '@/game/world/Level'
import { ObjectType } from '@/game/items/Items'
import * as Pray from '@/game/actions/Pray'
import { monsterManager } from '@/systems/monsterManager'
import { MONSTER_LIST } from '@/data/monsters'
import type { PlayerRole, Alignment } from '@/types'

const pm = (name: string) => MONSTER_LIST.findIndex(m => m.name === name)

function newEngine(role: PlayerRole = 'Valkyrie', alignment: Alignment = 'Lawful', seed = 5): GameEngine {
  const g = new GameEngine()
  g.newGame({ name: 'Tester', role, race: 'Human', alignment, mode: 'wizard', seed })
  for (const m of monsterManager.getMonstersOnLevel(g.z)) monsterManager.destroyMonster(m.id)
  return g
}

function type(g: GameEngine, text: string): void {
  for (const k of text) g.handleKey({ key: k })
  g.handleKey({ key: 'Enter' })
}

const messages = (g: GameEngine) => g.getView().messages.join(' ')

function standOnAltar(g: GameEngine, align: number): void {
  const loc = g.level.at(g.heroPos.x, g.heroPos.y)
  loc.typ = Terrain.ALTAR
  loc.altarAlign = align
  g.level.objects.delete(`${g.heroPos.x},${g.heroPos.y}`)
}

function freshCorpse(g: GameEngine, name: string) {
  const c = g.newObject(ObjectType.CORPSE, false)
  c.corpsenm = pm(name)
  c.age = g.w.turn
  g.level.placeObject(c, g.heroPos.x, g.heroPos.y)
  return c
}

function pray(g: GameEngine, force = false): void {
  g.handleKey({ key: '#' })
  type(g, 'pray')
  g.handleKey({ key: 'y' })
  g.handleKey({ key: force ? 'y' : 'n' })
}

describe('altars', () => {
  it('dropping an item on an altar reveals whether it is cursed', () => {
    const g = newEngine()
    standOnAltar(g, 1)
    const dagger = g.newObject(ObjectType.DAGGER)
    dagger.cursed = true
    dagger.blessed = false
    const d = g.w.hero.inv.addItem(dagger)
    g.handleKey({ key: 'd' })
    g.handleKey({ key: d.invlet! })
    expect(messages(g)).toMatch(/There is a black flash as .*dagger hits the altar/)
    expect(dagger.bknown).toBe(true)
  })

  it('kicking your own altar angers your god', () => {
    const g = newEngine()
    const { x, y } = g.heroPos
    const L = g.level
    L.at(x + 1, y).typ = Terrain.ALTAR
    L.at(x + 1, y).altarAlign = 1
    g.w.hero.alignRecord = 5
    const rec = g.w.hero.alignRecord
    g.handleKey({ key: 'd', ctrl: true })
    g.handleKey({ key: 'l' })
    expect(messages(g)).toMatch(/How darest thou desecrate my altar!/)
    expect(g.w.hero.alignRecord).toBe(rec - 1)
  })
})

describe('sacrifice', () => {
  it('a fresh corpse on a co-aligned altar brings luck', () => {
    const g = newEngine()
    standOnAltar(g, 1)
    g.w.hero.prayerTimeout = 0
    g.w.hero.alignRecord = 10
    const corpse = freshCorpse(g, 'troll')
    Pray.offer(g, corpse)
    expect(messages(g)).toMatch(/Your sacrifice is consumed in a flash of light!/)
    expect(g.w.hero.luck).toBeGreaterThan(0)
    expect(g.level.objectsAt(g.heroPos.x, g.heroPos.y).includes(corpse)).toBe(false)
  })

  it('sacrifice reduces prayer timeout', () => {
    const g = newEngine()
    standOnAltar(g, 1)
    g.w.hero.prayerTimeout = 300
    g.w.hero.alignRecord = 10
    Pray.offer(g, freshCorpse(g, 'troll'))
    expect(g.w.hero.prayerTimeout).toBeLessThan(300)
    expect(messages(g)).toMatch(/hopeful feeling|reconciliation/)
  })

  it('an old corpse is worthless', () => {
    const g = newEngine()
    standOnAltar(g, 1)
    const c = freshCorpse(g, 'troll')
    c.age = g.w.turn - 100
    g.w.turn += 200
    Pray.offer(g, c)
    expect(messages(g)).toMatch(/Nothing happens/)
  })

  it('a high-level hero in good standing eventually receives a gift', () => {
    const g = newEngine()
    standOnAltar(g, 1)
    g.w.hero.player.level = 10
    g.w.hero.alignRecord = 20
    let gift = false
    for (let i = 0; i < 200 && !gift; i++) {
      g.w.hero.prayerTimeout = 0
      g.w.hero.luck = 0
      Pray.offer(g, freshCorpse(g, 'troll'))
      gift = g.level.objectsAt(g.heroPos.x, g.heroPos.y).some(o => o.oartifact)
    }
    expect(gift).toBe(true)
    const art = g.level.objectsAt(g.heroPos.x, g.heroPos.y).find(o => o.oartifact)!
    expect(art.erodeproof).toBe(true)
    expect(g.w.artifacts.gifts).toBe(1)
    expect(messages(g)).toMatch(/Use my gift wisely!/)
  })

  it('sacrificing on a cross-aligned altar with an angry god converts you', () => {
    const g = newEngine()
    standOnAltar(g, -1)
    g.w.hero.alignRecord = -5
    Pray.offer(g, freshCorpse(g, 'troll'))
    expect(messages(g)).toMatch(/accepts your allegiance/)
    expect(g.w.hero.player.alignment).toBe('Chaotic')
    expect(g.w.hero.alignRecord).toBe(0)
  })

  it('a cross-aligned altar may be converted', () => {
    const g = newEngine()
    g.w.hero.player.level = 14
    g.w.hero.alignRecord = 10
    let converted = false
    for (let i = 0; i < 40 && !converted; i++) {
      standOnAltar(g, 0)
      Pray.offer(g, freshCorpse(g, 'troll'))
      converted = g.level.at(g.heroPos.x, g.heroPos.y).altarAlign === 1
    }
    expect(converted).toBe(true)
    expect(messages(g)).toMatch(/The altar glows white/)
  })
})

describe('prayer', () => {
  it('a god fixes low hit points when you pray in trouble', () => {
    const g = newEngine()
    g.w.hero.prayerTimeout = 0
    g.w.hero.alignRecord = 10
    g.w.hero.player.hitPoints = 1
    pray(g)
    expect(messages(g)).toMatch(/You begin praying to Tyr[\s\S]*shimmering light[\s\S]*You finish your prayer[\s\S]*You feel much better/)
    expect(g.w.hero.player.hitPoints).toBe(g.w.hero.player.maxHitPoints)
    expect(g.w.hero.prayerTimeout).toBeGreaterThan(0)
  })

  it('praying too soon angers the god', () => {
    const g = newEngine()
    g.w.hero.prayerTimeout = 500
    const luck = g.w.hero.luck
    pray(g)
    expect(g.w.hero.luck).toBe(luck - 3)
    expect(g.w.hero.ugangr).toBe(1)
  })

  it('praying on a co-aligned altar blesses water there', () => {
    const g = newEngine()
    standOnAltar(g, 1)
    const water = g.newObject(ObjectType.POT_WATER)
    water.blessed = water.cursed = false
    g.level.placeObject(water, g.heroPos.x, g.heroPos.y)
    g.w.hero.prayerTimeout = 0
    g.w.hero.alignRecord = 10
    pray(g)
    expect(water.blessed).toBe(true)
    expect(messages(g)).toMatch(/potion on the altar glows light blue/)
  })

  it('a pious hero is eventually crowned', () => {
    const g = newEngine('Valkyrie', 'Lawful', 11)
    const sword = g.newObject(ObjectType.LONG_SWORD)
    sword.cursed = false
    const s = g.w.hero.inv.addItem(sword)
    g.w.hero.inv.wield(s)
    for (let i = 0; i < 300 && !g.w.hero.uhandOfElbereth; i++) {
      g.w.hero.prayerTimeout = 0
      g.w.hero.luck = 10
      g.w.hero.alignRecord = 25
      g.w.turn += 1000
      pray(g)
    }
    expect(g.w.hero.uhandOfElbereth).toBe(1)
    expect(messages(g)).toMatch(/I crown thee\.\.\. {2}The Hand of Elbereth!/)
    expect(sword.oartifact).toBeTruthy()
    expect(g.w.hero.player.intrinsics.has('fire_resistance')).toBe(true)
  })
})
