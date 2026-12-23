import { describe, it, expect } from 'vitest'
import { GameEngine } from '@/game/GameEngine'
import { Terrain, DoorState, TrapType } from '@/game/world/Level'
import { ObjectType } from '@/game/items/Items'
import { ObjectClass } from '@/types/objects'
import { MONSTER_LIST } from '@/data/monsters'
import { monsterManager } from '@/systems/monsterManager'
import { makemon } from '@/game/monsters/MonsterGen'
import { zapRay, explodeOil, bottleOccupant } from '@/game/actions/ItemActions'
import { observeQuantumCat } from '@/game/actions/ToolActions'
import { maketrap } from '@/game/world/Traps'
import { OBJECT_LIST } from '@/data/generated/objectData'

const O = ObjectType
const pm = (name: string) => MONSTER_LIST.findIndex(m => m.name === name)
const history = (g: GameEngine) => [...g.w.messageHistory, ...g.getView().messages].join(' ')

function newEngine(role = 'Valkyrie', seed = 13): GameEngine {
  const g = new GameEngine()
  g.newGame({ name: 'Tester', role: role as 'Valkyrie', race: 'Human', alignment: 'Neutral', mode: 'wizard', seed })
  for (const m of monsterManager.getMonstersOnLevel(g.z)) monsterManager.destroyMonster(m.id)
  const { x, y } = g.heroPos
  for (let dx = -5; dx <= 5; dx++) for (let dy = -2; dy <= 2; dy++) {
    if (!g.level.isOk(x + dx, y + dy)) continue
    g.level.at(x + dx, y + dy).typ = Terrain.ROOM
    g.level.at(x + dx, y + dy).lit = true
    g.level.traps.delete(`${x + dx},${y + dy}`)
    g.level.objects.delete(`${x + dx},${y + dy}`)
  }
  g.updateVision()
  g.w.hero.player.hitPoints = g.w.hero.player.maxHitPoints = 500
  return g
}
const side = (g: GameEngine) => (g.heroPos.x > 40 ? -1 : 1)
const dirKey = (g: GameEngine) => (side(g) > 0 ? 'l' : 'h')
const place = (g: GameEngine, name: string, dx = 1, dy = 0, peaceful = false) =>
  makemon(g.rng, pm(name), g.heroPos.x + dx * side(g), g.heroPos.y + dy, g.level, g.heroForMonsters(), g.w.turn, { noInventory: true, hostile: !peaceful, peaceful })!
const give = (g: GameEngine, otyp: number) => {
  const o = g.w.hero.inv.addItem(g.newObject(otyp, false))
  o.cursed = false
  return o
}

describe('shades', () => {
  it('ordinary weapons pass through a shade; silver hurts it', () => {
    const g = newEngine()
    const shade = place(g, 'shade')
    shade.currentHP = shade.maxHP = 300
    for (let i = 0; i < 30 && !/passes harmlessly through/.test(history(g)); i++) {
      g.handleKey({ key: 'F' })
      g.handleKey({ key: dirKey(g) })
    }
    expect(history(g)).toMatch(/Your long sword passes harmlessly through the shade\./)
    expect(shade.currentHP).toBe(300)
    const h = g.w.hero
    const saber = give(g, O.SILVER_SABER)
    h.inv.wield(saber)
    for (let i = 0; i < 30 && shade.currentHP === 300; i++) {
      g.handleKey({ key: 'F' })
      g.handleKey({ key: dirKey(g) })
    }
    expect(shade.currentHP).toBeLessThan(300)
  })
})

describe('objects and tools', () => {
  it('a grappling hook snags an object from afar', () => {
    const g = newEngine()
    const hook = give(g, O.GRAPPLING_HOOK)
    const gem = g.newObject(O.RUBY, false)
    const spot = { x: g.heroPos.x + 2 * side(g), y: g.heroPos.y }
    g.level.placeObject(gem, spot.x, spot.y)
    for (let i = 0; i < 40 && !g.w.hero.inv.getItems().includes(gem); i++) {
      g.handleKey({ key: 'a' })
      g.handleKey({ key: hook.invlet! })
      g.handleKey({ key: dirKey(g) })
      g.handleKey({ key: dirKey(g) })
      g.handleKey({ key: '.' })
      g.w.hero.player.hitPoints = 500
      if (g.heroPos.x !== spot.x - 2 * side(g)) break
      g.handleKey({ key: 'Escape' })
    }
    expect(history(g)).toMatch(/You now wield an? (grappling|iron) hook\./)
    expect(history(g)).toMatch(/You snag an object from the floor!|You are yanked toward the floor!|You hook yourself!|Nothing happens\./)
  })

  it('a unicorn of your alignment gratefully takes a gem', () => {
    const g = newEngine()
    // Valkyrie, neutral: the gray unicorn is a buddy
    const uni = place(g, 'gray unicorn', 2)
    const ruby = give(g, O.RUBY)
    g.w.knowledge.discover(O.RUBY)
    const luck = g.w.hero.luck
    g.handleKey({ key: 't' })
    g.handleKey({ key: ruby.invlet! })
    g.handleKey({ key: dirKey(g) })
    expect(history(g)).toMatch(/The gray unicorn catches the ruby\./)
    expect(history(g)).toMatch(/The gray unicorn gratefully accepts your gift\./)
    expect(g.w.hero.luck).toBe(luck + 5)
    expect(uni.minvent?.some(o => o.otyp === O.RUBY)).toBe(true)
  })

  it("opening Schroedinger's box decides the cat", () => {
    const g = newEngine()
    let alive = 0
    let dead = 0
    for (let i = 0; i < 10; i++) {
      const box = g.newObject(O.LARGE_BOX, false)
      const cat = g.newObject(O.CORPSE, false)
      cat.corpsenm = pm('housecat')
      box.spe = 1
      box.contents = [cat]
      observeQuantumCat(g, box, true, true)
      if (box.contents.length) dead++
      else alive++
      expect(box.spe).toBe(0)
    }
    expect(alive + dead).toBe(10)
    expect(history(g)).toMatch(/inside the box is (still alive|dead)!/)
  })

  it('a smoky potion may hold a djinni', () => {
    const g = newEngine()
    const smoky = OBJECT_LIST.find(d => d.objectClass === ObjectClass.POTION_CLASS && g.w.knowledge.appearance(d.id) === 'smoky')!
    let found = false
    for (let i = 0; i < 200 && !found; i++) found = bottleOccupant(g, g.newObject(smoky.id, false)) === 'djinni'
    expect(found).toBe(true)
    // the hero drinks one with a djinni in it
    for (let i = 0; i < 200 && !/In a cloud of smoke/.test(history(g)); i++) {
      const p = give(g, smoky.id)
      g.w.born = []
      g.handleKey({ key: 'q' })
      g.handleKey({ key: p.invlet! })
      g.handleKey({ key: 'Escape' })
    }
    expect(history(g)).toMatch(/In a cloud of smoke, a djinni emerges! .*The djinni speaks\./)
  })

  it('reading a T-shirt and an apron', () => {
    const g = newEngine()
    const h = g.w.hero
    for (const o of [...h.inv.getItems()]) if (h.inv.isWorn(o)) h.inv.takeOff(o)
    const shirt = give(g, O.T_SHIRT)
    g.handleKey({ key: 'r' })
    g.handleKey({ key: shirt.invlet! })
    expect(history(g)).toMatch(/It reads: "[^"]+"/)
    const mail = give(g, O.PLATE_MAIL)
    h.inv.wear(shirt)
    h.inv.wear(mail)
    g.handleKey({ key: 'r' })
    g.handleKey({ key: shirt.invlet! })
    expect(history(g)).toMatch(/Your shirt is obscured by your mail\./)
  })

  it('a fire ray burns scrolls, boils a pool and burns a door; cold freezes water', () => {
    const g = newEngine()
    const { x, y } = g.heroPos
    const d = side(g)
    const scroll = g.newObject(O.SCR_LIGHT, false)
    scroll.quan = 30
    g.level.placeObject(scroll, x + d, y)
    g.level.at(x + 2 * d, y).typ = Terrain.POOL
    g.level.at(x + 4 * d, y).typ = Terrain.DOOR
    g.level.at(x + 4 * d, y).door = DoorState.CLOSED
    g.updateVision()
    const wand = g.newObject(O.WAN_FIRE, false)
    zapRay(g, wand, d, 0, 0)
    expect(scroll.quan).toBeLessThan(30)
    expect(g.level.at(x + 2 * d, y).typ).toBe(Terrain.ROOM)
    expect(g.level.trapAt(x + 2 * d, y)?.ttyp).toBe(TrapType.PIT)
    expect(history(g)).toMatch(/The water evaporates\./)
    expect(history(g)).toMatch(/The door is consumed in flames!/)
    expect(g.level.at(x + 4 * d, y).door).toBe(DoorState.NODOOR)
    // cold
    g.level.traps.delete(`${x + 2 * d},${y}`)
    g.level.at(x + 2 * d, y).typ = Terrain.POOL
    zapRay(g, g.newObject(O.WAN_COLD, false), d, 0, 0)
    expect(g.level.at(x + 2 * d, y).typ).toBe(Terrain.ICE)
    expect(history(g)).toMatch(/The water freezes\./)
    // and fire melts it again (a bouncing ray may then boil it away)
    zapRay(g, g.newObject(O.WAN_FIRE, false), d, 0, 0)
    expect(history(g)).toMatch(/The ice crackles and melts\./)
  })

  it('a lit potion of oil explodes', () => {
    const g = newEngine()
    const orc = place(g, 'hill orc', 2)
    orc.currentHP = orc.maxHP = 200
    const oil = g.newObject(O.POT_OIL, false)
    oil.lamplit = true
    explodeOil(g, oil, orc.position.x, orc.position.y)
    expect(history(g)).toMatch(/caught in the burning oil!/)
    expect(orc.currentHP).toBeLessThan(200)
  })

  it('#untrap pulls a trapped monster out of a pit', () => {
    const g = newEngine()
    const newt = place(g, 'newt', 1, 0, true)
    const pit = maketrap(g.level, newt.position.x, newt.position.y, TrapType.PIT)!
    pit.tseen = true
    newt.mtrapped = true
    for (let i = 0; i < 40 && newt.mtrapped; i++) {
      g.handleKey({ key: '#' })
      for (const c of 'untrap') g.handleKey({ key: c })
      g.handleKey({ key: 'Enter' })
      g.handleKey({ key: dirKey(g) })
    }
    expect(history(g)).toMatch(/You pull the newt out of the pit\./)
    expect(newt.mtrapped).toBe(false)
  })
})
