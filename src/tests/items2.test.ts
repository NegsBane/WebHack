import { describe, it, expect } from 'vitest'
import { GameEngine } from '@/game/GameEngine'
import { Terrain } from '@/game/world/Level'
import { ObjectType, objDef } from '@/game/items/Items'
import { ObjectClass } from '@/types/objects'
import { DamageType as AD } from '@/data/generated/nethackConstants'
import { monsterManager } from '@/systems/monsterManager'
import { MONSTER_LIST } from '@/data/monsters'
import { makemon } from '@/game/monsters/MonsterGen'
import { destroyItem } from '@/game/items/Destroy'
import { bhitpile, explode } from '@/game/magic/Zap'
import { gasCloudAt } from '@/game/magic/Regions'
import * as Punish from '@/game/hero/Punish'
import * as Food from '@/game/actions/Food'
import { setTinVariety } from '@/game/items/FoodData'

function newEngine(seed = 21): GameEngine {
  const g = new GameEngine()
  g.newGame({ name: 'Tester', role: 'Valkyrie', race: 'Human', alignment: 'Lawful', mode: 'wizard', seed })
  for (const m of monsterManager.getMonstersOnLevel(g.z)) monsterManager.destroyMonster(m.id)
  return g
}
const history = (g: GameEngine) => [...g.w.messageHistory, ...g.getView().messages].join(' ')
const pm = (name: string) => MONSTER_LIST.findIndex(m => m.name === name)
function clearAround(g: GameEngine, r = 3): void {
  const { x, y } = g.heroPos
  for (let dx = -r; dx <= r; dx++) for (let dy = -2; dy <= 2; dy++) {
    if (!g.level.isOk(x + dx, y + dy)) continue
    g.level.at(x + dx, y + dy).typ = Terrain.ROOM
    g.level.at(x + dx, y + dy).lit = true
    g.level.objects.delete(`${x + dx},${y + dy}`)
    g.level.removeTrap(x + dx, y + dy)
  }
}
const give = (g: GameEngine, otyp: number) => {
  const o = g.newObject(otyp, false)
  o.cursed = false
  o.blessed = false
  return g.w.hero.inv.addItem(o)
}

describe('tins and eggs', () => {
  it('a tin of newt meat is opened and eaten', () => {
    const g = newEngine()
    const tin = give(g, ObjectType.TIN)
    tin.corpsenm = pm('newt')
    setTinVariety(g.rng, tin, 5) // boiled
    expect(g.itemName(tin)).toMatch(/tin/)
    const hunger = g.w.hero.hunger
    g.handleKey({ key: 'e' })
    g.handleKey({ key: tin.invlet! })
    for (let i = 0; i < 60 && !/smells like/.test(history(g)); i++) g.handleKey({ key: 's' })
    expect(history(g)).toMatch(/It smells like newts\./)
    g.handleKey({ key: 'y' })
    expect(history(g)).toMatch(/You consume boiled newt\./)
    expect(g.w.hero.hunger).toBeGreaterThan(hunger - 60)
    expect(g.w.hero.inv.getItems().includes(tin)).toBe(false)
  })

  it('spinach makes you strong', () => {
    const g = newEngine()
    const tin = give(g, ObjectType.TIN)
    tin.spe = 1
    tin.blessed = true
    g.w.hero.player.attributes.strength = 12
    g.handleKey({ key: 'e' })
    g.handleKey({ key: tin.invlet! })
    for (let i = 0; i < 60 && !/spinach/.test(history(g)); i++) g.handleKey({ key: 's' })
    g.handleKey({ key: 'y' })
    expect(history(g)).toMatch(/This makes you feel like Popeye!/)
    expect(g.w.hero.player.attributes.strength).toBeGreaterThan(12)
  })

  it('a typed egg hatches, and an egg in your pack makes a pet', () => {
    const g = newEngine()
    clearAround(g)
    const egg = give(g, ObjectType.EGG)
    egg.corpsenm = pm('lizard') >= 0 ? pm('lizard') : pm('newt')
    egg.hatchAt = g.w.turn
    Food.hatchEggs(g)
    expect(history(g)).toMatch(/drops from your pack!/)
    expect(g.w.hero.inv.getItems().includes(egg)).toBe(false)
    expect(monsterManager.getMonstersOnLevel(g.z).some(m => m.mndx === egg.corpsenm)).toBe(true)
  })

  it('the tinning kit makes a tin of a corpse', () => {
    const g = newEngine()
    const kit = give(g, ObjectType.TINNING_KIT)
    kit.spe = 5
    const corpse = g.newObject(ObjectType.CORPSE, false)
    corpse.corpsenm = pm('jackal')
    g.level.placeObject(corpse, g.heroPos.x, g.heroPos.y)
    g.handleKey({ key: 'a' })
    g.handleKey({ key: kit.invlet! })
    g.handleKey({ key: 'y' })
    const tin = g.w.hero.inv.getItems().find(o => o.otyp === ObjectType.TIN)!
    expect(tin).toBeTruthy()
    expect(tin.corpsenm).toBe(pm('jackal'))
    expect(g.itemName(tin)).toMatch(/tin of jackal meat/)
    expect(kit.spe).toBe(4)
  })
})

describe('scrolls', () => {
  it('the scroll of earth drops boulders around you', () => {
    const g = newEngine()
    clearAround(g)
    const s = give(g, ObjectType.SCR_EARTH)
    s.blessed = true
    g.handleKey({ key: 'r' })
    g.handleKey({ key: s.invlet! })
    expect(history(g)).toMatch(/The ceiling rumbles around you!/)
    let boulders = 0
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) if (g.level.boulderAt(g.heroPos.x + dx, g.heroPos.y + dy)) boulders++
    expect(boulders).toBe(8)
  })

  it('the scroll of stinking cloud makes a poison cloud where you choose', () => {
    const g = newEngine()
    clearAround(g, 6)
    g.updateVision()
    const s = give(g, ObjectType.SCR_STINKING_CLOUD)
    g.handleKey({ key: 'r' })
    g.handleKey({ key: s.invlet! })
    for (let i = 0; i < 4; i++) g.handleKey({ key: 'l' })
    g.handleKey({ key: '.' })
    expect(gasCloudAt(g.level, g.heroPos.x + 4, g.heroPos.y)).toBeTruthy()
    const jackal = makemon(g.rng, pm('jackal'), g.heroPos.x + 4, g.heroPos.y, g.level, g.heroForMonsters(), g.w.turn)!
    jackal.currentHP = 3
    g.handleKey({ key: 's' })
    expect(jackal.currentHP <= 0 || !monsterManager.getMonstersOnLevel(g.z).includes(jackal)).toBe(true)
  })

  it('the scroll of punishment chains a ball to you; prayer can remove it', () => {
    const g = newEngine()
    clearAround(g, 5)
    const s = give(g, ObjectType.SCR_PUNISHMENT)
    g.handleKey({ key: 'r' })
    g.handleKey({ key: s.invlet! })
    expect(history(g)).toMatch(/You are being punished for your misbehavior!/)
    expect(g.w.hero.punished).toBeTruthy()
    const ball = Punish.findBall(g)!
    expect(ball.obj.otyp).toBe(ObjectType.HEAVY_IRON_BALL)
    // walking away drags it
    const start = { ...g.heroPos }
    for (let i = 0; i < 4; i++) g.domove(1, 0, false)
    const b2 = Punish.findBall(g)!
    expect(b2.at).toBeTruthy()
    expect(Math.max(Math.abs(b2.at!.x - g.heroPos.x), Math.abs(b2.at!.y - g.heroPos.y))).toBeLessThanOrEqual(2)
    expect(g.heroPos.x).toBeGreaterThan(start.x + 1)
    Punish.unpunish(g)
    expect(g.w.hero.punished).toBeUndefined()
  })
})

describe('wands', () => {
  it('breaking a wand of fire blows up around you', () => {
    const g = newEngine()
    clearAround(g)
    const wand = give(g, ObjectType.WAN_FIRE)
    wand.spe = 4
    const jackal = makemon(g.rng, pm('jackal'), g.heroPos.x + 1, g.heroPos.y, g.level, g.heroForMonsters(), g.w.turn)!
    g.w.hero.player.hitPoints = g.w.hero.player.maxHitPoints = 500
    g.handleKey({ key: 'a' })
    g.handleKey({ key: wand.invlet! })
    expect(g.getView().prompt).toMatch(/Are you really sure you want to break/)
    g.handleKey({ key: 'y' })
    expect(history(g)).toMatch(/you break it in two!/)
    expect(history(g)).toMatch(/You are caught in the fireball!/)
    expect(g.w.hero.inv.getItems().includes(wand)).toBe(false)
    expect(jackal.currentHP <= 0).toBe(true)
  })

  it('a wand of polymorph changes the objects it hits', () => {
    const g = newEngine()
    clearAround(g)
    const { x, y } = g.heroPos
    for (let i = 0; i < 6; i++) g.level.placeObject(g.newObject(ObjectType.LONG_SWORD, false), x + 1, y)
    const before = g.level.objectsAt(x + 1, y).map(o => o.otyp)
    const hits = bhitpile(g, ObjectType.WAN_POLYMORPH, x + 1, y, () => undefined)
    expect(hits).toBeGreaterThan(0)
    const after = g.level.objectsAt(x + 1, y)
    expect(after.every(o => objDef(o.otyp).objectClass === ObjectClass.WEAPON_CLASS || o.otyp === ObjectType.ROCK)).toBe(true)
    expect(after.map(o => o.otyp).join()).not.toBe(before.join())
  })

  it('a fire explosion burns scrolls in your pack', () => {
    const g = newEngine()
    const scrolls = give(g, ObjectType.SCR_LIGHT)
    scrolls.quan = 30
    destroyItem(g, ObjectClass.SCROLL_CLASS, AD.AD_FIRE)
    expect(history(g)).toMatch(/of your scrolls? .*catch(es)? fire and burns?!/)
    expect(scrolls.quan).toBeLessThan(30)
    g.w.hero.player.hitPoints = g.w.hero.player.maxHitPoints = 300
    explode(g, g.heroPos.x, g.heroPos.y, 2, 10, 'other')
    expect(history(g)).toMatch(/You are caught in the ball of cold!/)
  })
})

describe('potions', () => {
  it('a potion of levitation lifts you; blessed, you can come down with >', () => {
    const g = newEngine()
    const p = give(g, ObjectType.POT_LEVITATION)
    p.blessed = true
    g.handleKey({ key: 'q' })
    g.handleKey({ key: p.invlet! })
    expect(history(g)).toMatch(/You start to float in the air!/)
    expect(g.w.hero.timeouts.levitation).toBeGreaterThan(200)
    g.handleKey({ key: '>' })
    expect(g.w.hero.timeouts.levitation).toBe(0)
    expect(history(g)).toMatch(/You float gently to the floor\./)
  })
})
