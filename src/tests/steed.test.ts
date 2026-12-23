import { describe, it, expect } from 'vitest'
import { GameEngine } from '@/game/GameEngine'
import { Terrain } from '@/game/world/Level'
import { ObjectType } from '@/game/items/Items'
import { MONSTER_LIST } from '@/data/monsters'
import { monsterManager } from '@/systems/monsterManager'
import { makemon } from '@/game/monsters/MonsterGen'
import * as Steed from '@/game/monsters/Steed'
import { droppables } from '@/game/monsters/Pets'

const pm = (name: string) => MONSTER_LIST.findIndex(m => m.name === name)

function newEngine(role: 'Valkyrie' | 'Knight' = 'Knight', seed = 5): GameEngine {
  const g = new GameEngine()
  g.newGame({ name: 'Tester', role, race: 'Human', alignment: 'Lawful', mode: 'wizard', seed })
  for (const m of monsterManager.getMonstersOnLevel(g.z)) monsterManager.destroyMonster(m.id)
  return g
}

const history = (g: GameEngine) => [...g.w.messageHistory, ...g.getView().messages].join(' ')
const DIR: Record<string, string> = { '-1,0': 'h', '1,0': 'l', '0,-1': 'k', '0,1': 'j', '-1,-1': 'y', '1,-1': 'u', '-1,1': 'b', '1,1': 'n' }

/** a tame monster next to the hero on open floor */
function petNextToHero(g: GameEngine, name: string) {
  const L = g.level
  const { x, y } = g.heroPos
  for (let dx = -2; dx <= 3; dx++) for (let dy = -1; dy <= 1; dy++) {
    if (!L.isOk(x + dx, y + dy)) continue
    L.at(x + dx, y + dy).typ = Terrain.ROOM
    L.objects.delete(`${x + dx},${y + dy}`)
    L.removeTrap(x + dx, y + dy)
  }
  const mon = makemon(g.rng, pm(name), x + 1, y, L, g.heroForMonsters(), g.w.turn)!
  g.tamedog(mon, null)
  mon.mtame = 20
  return mon
}

describe('pets carry things', () => {
  it('a pet picks up an object it stands on and drops it later', () => {
    const g = newEngine('Valkyrie')
    const dog = petNextToHero(g, 'little dog')
    dog.edog!.apport = 20
    const { x, y } = dog.position
    const gem = g.newObject(ObjectType.WORTHLESS_PIECE_OF_RED_GLASS, false)
    gem.cursed = false
    g.level.placeObject(gem, x, y)
    let carried = false
    for (let i = 0; i < 200 && !carried; i++) {
      monsterManager.moveMonster(dog.id, { x, y, z: g.z })
      if (!g.level.objectsAt(x, y).includes(gem)) g.level.placeObject(gem, x, y)
      g.petMove(dog)
      carried = (dog.minvent ?? []).includes(gem)
    }
    expect(carried).toBe(true)
    expect(droppables(dog)).toContain(gem)
    let dropped = false
    for (let i = 0; i < 300 && !dropped; i++) {
      g.petMove(dog)
      dropped = !(dog.minvent ?? []).includes(gem)
    }
    expect(dropped).toBe(true)
  })
})

describe('leashes', () => {
  it('leashing a pet; it is pulled along and follows downstairs', () => {
    const g = newEngine('Valkyrie')
    const dog = petNextToHero(g, 'little dog')
    const leash = g.w.hero.inv.addItem(g.newObject(ObjectType.LEASH))
    leash.cursed = false
    g.handleKey({ key: 'a' })
    g.handleKey({ key: leash.invlet! })
    g.handleKey({ key: 'l' })
    expect(history(g)).toMatch(/You slip the leash around your little dog\./)
    expect(dog.mleashed).toBe(true)
    expect(g.itemName(leash)).toMatch(/\(in use\)/)
    // moving away pulls on the leash
    monsterManager.moveMonster(dog.id, { x: g.heroPos.x - 4, y: g.heroPos.y, z: g.z })
    Steed.checkLeash(g, g.heroPos.x + 1, g.heroPos.y)
    expect(history(g)).toMatch(/You pull on the leash\./)
    // too far and it snaps
    monsterManager.moveMonster(dog.id, { x: g.heroPos.x - 6, y: g.heroPos.y, z: g.z })
    Steed.checkLeash(g, g.heroPos.x + 1, g.heroPos.y)
    expect(history(g)).toMatch(/leash snaps loose!/)
    expect(dog.mleashed).toBe(false)
  })
})

describe('riding', () => {
  it('a knight saddles the pony, rides it and dismounts', () => {
    const g = newEngine('Knight')
    // the knight's starting pony is somewhere near; make a fresh one
    for (const m of monsterManager.getMonstersOnLevel(g.z)) monsterManager.destroyMonster(m.id)
    const pony = petNextToHero(g, 'pony')
    g.w.hero.player.level = 10
    const saddle = g.newObject(ObjectType.SADDLE)
    saddle.cursed = false
    const s = g.w.hero.inv.addItem(saddle)
    for (let i = 0; i < 20 && !Steed.saddleOf(pony); i++) {
      if (!g.w.hero.inv.getItems().includes(saddle)) break
      g.handleKey({ key: 'a' })
      g.handleKey({ key: s.invlet! })
      g.handleKey({ key: DIR[`${pony.position.x - g.heroPos.x},${pony.position.y - g.heroPos.y}`] })
    }
    expect(Steed.saddleOf(pony)).toBeTruthy()
    expect(history(g)).toMatch(/You put the saddle on the pony\./)
    let mounted = false
    for (let i = 0; i < 20 && !mounted; i++) {
      g.w.hero.player.hitPoints = g.w.hero.player.maxHitPoints = 200
      mounted = Steed.mountSteed(g, pony, false)
    }
    expect(mounted).toBe(true)
    expect(g.w.hero.usteed).toBe(pony.id)
    expect(g.heroPos).toEqual({ x: pony.position.x, y: pony.position.y })
    // the steed moves with the hero
    g.domove(1, 0, false)
    expect(pony.position).toEqual({ ...g.heroPos, z: g.z })
    // the hero shows, not the pony
    expect(g.getView().map[g.heroPos.y][g.heroPos.x].ch).toBe('@')
    Steed.dismountSteed(g, 'bychoice')
    expect(g.w.hero.usteed).toBeUndefined()
    expect(pony.ridden).toBe(false)
    expect(g.heroPos).not.toEqual({ x: pony.position.x, y: pony.position.y })
    expect(history(g)).toMatch(/You've been through the dungeon on a pony with no name\./)
  })

  it('you can only ride saddled, tame steeds', () => {
    const g = newEngine('Knight')
    for (const m of monsterManager.getMonstersOnLevel(g.z)) monsterManager.destroyMonster(m.id)
    const pony = petNextToHero(g, 'pony')
    expect(Steed.mountSteed(g, pony, false)).toBe(false)
    expect(history(g)).toMatch(/The pony is not saddled\./)
    const kitten = petNextToHero(g, 'kitten')
    expect(Steed.canSaddle(kitten)).toBe(false)
  })
})

describe('taming', () => {
  it('a scroll of taming tames the monsters next to you', () => {
    const g = newEngine('Valkyrie')
    const L = g.level
    const { x, y } = g.heroPos
    L.at(x + 1, y).typ = Terrain.ROOM
    const jackal = makemon(g.rng, pm('jackal'), x + 1, y, L, g.heroForMonsters(), g.w.turn)!
    jackal.disposition = -1
    const scroll = g.newObject(ObjectType.SCR_TAMING)
    scroll.cursed = false
    const s = g.w.hero.inv.addItem(scroll)
    g.handleKey({ key: 'r' })
    g.handleKey({ key: s.invlet! })
    expect(jackal.mtame).toBeGreaterThan(0)
  })
})
