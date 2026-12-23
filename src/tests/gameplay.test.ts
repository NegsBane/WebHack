/**
 * End-to-end gameplay tests: the engine is driven through handleKey() the
 * same way the UI drives it, with fixed seeds for reproducibility.
 */

import { describe, it, expect, beforeEach } from 'vitest'
import { GameEngine } from '@/game/GameEngine'
import { MONSTER_LIST } from '@/data/monsters'
import { OBJECT_LIST, ObjectType } from '@/data/generated/objectData'
import { generateLevel } from '@/game/world/LevelGenerator'
import { Terrain, DoorState, IS_ROCK, COLNO, ROWNO } from '@/game/world/Level'
import { RandomNumberGenerator } from '@/utils/rng'
import { monsterManager } from '@/systems/monsterManager'
import { EquipmentSlot } from '@/types/inventory'
import { doname, objDef } from '@/game/items/Items'
import { percentSuccess } from '@/game/magic/Spells'

const DIR_KEY: Record<string, string> = {
  '-1,0': 'h', '1,0': 'l', '0,-1': 'k', '0,1': 'j', '-1,-1': 'y', '1,-1': 'u', '-1,1': 'b', '1,1': 'n'
}

function press(g: GameEngine, keys: string): void {
  for (const k of keys) g.handleKey({ key: k })
}

function start(role: 'Valkyrie' | 'Wizard' | 'Samurai' | 'Healer' = 'Valkyrie', seed = 12345): GameEngine {
  const g = new GameEngine()
  const race = role === 'Valkyrie' ? 'Human' : role === 'Wizard' ? 'Elf' : 'Human'
  const alignment = role === 'Valkyrie' ? 'Neutral' : role === 'Wizard' ? 'Chaotic' : role === 'Samurai' ? 'Lawful' : 'Neutral'
  g.newGame({ name: 'Tester', role, race, alignment, seed })
  // tests set up their own fights: start on a level without other monsters
  for (const m of monsterManager.getMonstersOnLevel(g.z)) monsterManager.destroyMonster(m.id)
  return g
}

/** a free square next to the hero, with its direction */
function adjacentFree(g: GameEngine): { x: number; y: number; dx: number; dy: number } {
  const { x, y } = g.heroPos
  for (const [key] of Object.entries(DIR_KEY)) {
    const [dx, dy] = key.split(',').map(Number)
    const nx = x + dx, ny = y + dy
    const loc = g.level.at(nx, ny)
    if (loc.typ === Terrain.ROOM && !monsterManager.getMonsterAt(nx, ny, g.w.depth) &&
      !g.level.isDoorBlockingDiagonal(x, y) && !g.level.isDoorBlockingDiagonal(nx, ny)) {
      return { x: nx, y: ny, dx, dy }
    }
  }
  throw new Error('no free adjacent square')
}

describe('generated NetHack data', () => {
  it('has every monster and object from NetHack 3.6.7', () => {
    expect(MONSTER_LIST).toHaveLength(381)
    expect(OBJECT_LIST.length).toBe(430)
    const longSword = OBJECT_LIST.find(o => o.name === 'long sword')!
    expect([longSword.smallDamage, longSword.largeDamage]).toEqual([8, 12])
    expect(OBJECT_LIST.find(o => o.name === 'ring mail')!.armorClass).toBe(3)
    const jackal = MONSTER_LIST.find(m => m.name === 'jackal')!
    expect([jackal.level, jackal.moveSpeed, jackal.armorClass]).toEqual([0, 12, 7])
  })
})

describe('level generation', () => {
  it('makes connected room-and-corridor levels with both staircases', () => {
    for (const seed of [1, 2, 3, 42, 99]) {
      const rng = new RandomNumberGenerator()
      rng.initialize(seed)
      const L = generateLevel(rng, { id: { dnum: 0, dlevel: 2 }, depth: 2, difficulty: 2, upStairs: true, downStairs: true, canFallThru: true, branch: null },
        { makeMonster: () => {}, makeObject: () => {}, makeGold: () => {} })
      expect(L.rooms.length).toBeGreaterThan(1)
      expect(L.upstair).not.toBeNull()
      expect(L.dnstair).not.toBeNull()
      // flood fill from the up stairs, treating secret doors/corridors as found
      const seen = new Set<string>()
      const queue = [L.upstair!]
      while (queue.length) {
        const p = queue.pop()!
        const key = `${p.x},${p.y}`
        if (seen.has(key)) continue
        seen.add(key)
        for (let dx = -1; dx <= 1; dx++)
          for (let dy = -1; dy <= 1; dy++) {
            const nx = p.x + dx, ny = p.y + dy
            if (nx < 1 || nx >= COLNO || ny < 0 || ny >= ROWNO) continue
            const t = L.at(nx, ny).typ
            const open = !IS_ROCK(t) || t === Terrain.SDOOR || t === Terrain.SCORR
            if (open) queue.push({ x: nx, y: ny })
          }
      }
      expect(seen.has(`${L.dnstair!.x},${L.dnstair!.y}`)).toBe(true)
    }
  })
})

describe('starting characters (u_init.c)', () => {
  it('equips a Valkyrie with her NetHack kit', () => {
    const g = start('Valkyrie')
    const inv = g.w.hero.inv
    const k = g.w.knowledge
    const names = inv.getItems().map(i => doname(i, k, { worn: inv.isWorn(i), wielded: inv.isWielded(i) }))
    // implicit_uncursed: weapons with a known enchantment omit "uncursed", as in NetHack
    // ini_inv(): the kit's blessedness is random (UNDEF_BLESS)
    expect(names.some(n => /^a (blessed )?\+1 long sword \(weapon in hand\)$/.test(n))).toBe(true)
    expect(names.some(n => /\+3 small shield \(being worn\)$/.test(n))).toBe(true)
    expect(inv.weapon?.otyp).toBe(ObjectType.LONG_SWORD)
    expect(inv.getEquipped(EquipmentSlot.SHIELD)?.spe).toBe(3)
    expect(inv.getItems().some(i => i.otyp === ObjectType.DAGGER)).toBe(true)
    expect(inv.getItems().some(i => i.otyp === ObjectType.FOOD_RATION)).toBe(true)
    // Valkyries know all non-magic weapons and armor
    expect(k.isKnown(ObjectType.ELVEN_MITHRIL_COAT)).toBe(true)
    expect(g.heroAC()).toBe(6)
  })

  it('gives a Wizard force bolt as a known spell', () => {
    const g = start('Wizard')
    expect(g.w.hero.spells.map(s => objDef(s.otyp).name)).toContain('force bolt')
    expect(percentSuccess(g, ObjectType.SPE_FORCE_BOLT)).toBeGreaterThan(50)
  })
})

describe('turns and movement', () => {
  it('advances time only when the hero acts', () => {
    const g = start()
    const t0 = g.w.turn
    // a look at the map (cancelled) takes no time
    g.runCommand('whatis')
    g.handleKey({ key: 'Escape' })
    expect(g.w.turn).toBe(t0)
    g.runCommand('rest')
    expect(g.w.turn).toBe(t0 + 1)
    for (let i = 0; i < 5; i++) g.runCommand('search')
    expect(g.w.turn).toBeGreaterThanOrEqual(t0 + 2)
  })

  it('blocks movement into walls', () => {
    const g = start()
    // walk west until blocked
    for (let i = 0; i < 90; i++) press(g, 'h')
    const { x, y } = g.heroPos
    const west = g.level.at(x - 1, y)
    expect(IS_ROCK(west.typ) || west.typ === Terrain.DOOR || monsterManager.getMonsterAt(x - 1, y, g.w.depth)).toBeTruthy()
  })
})

describe('melee combat', () => {
  it('kills a newt and gains experience', () => {
    const g = start()
    const spot = adjacentFree(g)
    const mon = g.createMonsterAt('newt', spot.x, spot.y)!
    expect(mon).not.toBeNull()
    const key = DIR_KEY[`${spot.dx},${spot.dy}`]
    for (let i = 0; i < 30 && mon.currentHP > 0; i++) press(g, key)
    expect(mon.currentHP).toBeLessThanOrEqual(0)
    expect(g.w.hero.player.experience).toBeGreaterThan(0)
  })

  it('lets monsters hurt the hero', () => {
    const g = start()
    const spot = adjacentFree(g)
    g.createMonsterAt('jackal', spot.x, spot.y)
    const hp0 = g.w.hero.player.hitPoints
    for (let i = 0; i < 20; i++) g.runCommand('search')
    expect(g.w.hero.player.hitPoints).toBeLessThan(hp0)
  })

  it("is frozen by a floating eye's passive gaze", () => {
    let frozen = false
    for (let seed = 1; seed < 40 && !frozen; seed++) {
      const g = start('Valkyrie', seed)
      const spot = adjacentFree(g)
      const eye = g.createMonsterAt('floating eye', spot.x, spot.y)!
      eye.maxHP = eye.currentHP = 500 // keep it alive so the passive can trigger
      press(g, DIR_KEY[`${spot.dx},${spot.dy}`].repeat(3))
      frozen = g.w.hero.helpless > 0 || g.getView().messages.some(m => m.includes('frozen'))
    }
    expect(frozen).toBe(true)
  })
})

describe('items', () => {
  it('eats a food ration over several turns', () => {
    const g = start()
    g.w.hero.hunger = 300
    const ration = g.w.hero.inv.getItems().find(i => i.otyp === ObjectType.FOOD_RATION)!
    g.runCommand('eat')
    press(g, ration.invlet!)
    expect(g.w.hero.hunger).toBeGreaterThan(900)
  })

  it('quaffs healing', () => {
    const g = start()
    const potion = g.newObject(ObjectType.POT_HEALING, false)
    const stack = g.w.hero.inv.addItem(potion)
    g.w.hero.player.hitPoints = 1
    g.runCommand('quaff')
    press(g, stack.invlet!)
    expect(g.w.hero.player.hitPoints).toBeGreaterThan(1)
    expect(g.w.knowledge.isKnown(ObjectType.POT_HEALING)).toBe(true)
  })

  it('picks up and drops objects', () => {
    const g = start()
    const { x, y } = g.heroPos
    g.level.objects.delete(`${x},${y}`)
    const gem = g.newObject(ObjectType.RUBY, false)
    g.level.placeObject(gem, x, y)
    g.runCommand('pickup')
    expect(g.w.hero.inv.getItems()).toContain(gem)
    g.inventoryAction('drop', [gem.oid])
    expect(g.level.objectsAt(x, y)).toContain(gem)
  })

  it('throws daggers at a monster', () => {
    const g = start()
    const spot = adjacentFree(g)
    const mon = g.createMonsterAt('lichen', spot.x, spot.y)!
    const dagger = g.w.hero.inv.getItems().find(i => i.otyp === ObjectType.DAGGER)!
    g.runCommand('throw')
    press(g, dagger.invlet!)
    press(g, DIR_KEY[`${spot.dx},${spot.dy}`])
    // the dagger left the inventory and either hit (and may have broken) or landed on the floor
    const onFloor = [...g.level.objects.values()].flat().some(o => o.otyp === ObjectType.DAGGER)
    expect(onFloor || mon.currentHP < mon.maxHP).toBe(true)
    expect(g.w.hero.inv.getItems().some(i => i.otyp === ObjectType.DAGGER)).toBe(false)
  })

  it('grants wishes', () => {
    const g = start('Valkyrie')
    g.gameMode = 'wizard'
    g.handleKey({ key: 'w', ctrl: true })
    for (const k of '2 blessed daggers') g.handleKey({ key: k })
    g.handleKey({ key: 'Enter' })
    const daggers = g.w.hero.inv.getItems().filter(i => i.otyp === ObjectType.DAGGER)
    expect(daggers.reduce((s, d) => s + d.quan, 0)).toBeGreaterThanOrEqual(2)
  })
})

describe('doors and searching', () => {
  it('opens a closed door', () => {
    const g = start()
    const spot = adjacentFree(g)
    if (spot.dx && spot.dy) return // doors cannot be entered diagonally
    const loc = g.level.at(spot.x, spot.y)
    loc.typ = Terrain.DOOR
    loc.door = DoorState.CLOSED
    for (let i = 0; i < 20 && loc.door === DoorState.CLOSED; i++) {
      g.runCommand('door')
      press(g, DIR_KEY[`${spot.dx},${spot.dy}`])
    }
    expect(loc.door).toBe(DoorState.ISOPEN)
  })
})

describe('the gods and dying', () => {
  it('prayer heals a hero in trouble', () => {
    const g = start()
    g.w.hero.prayerTimeout = 0
    g.w.hero.alignRecord = 10
    g.w.hero.player.hitPoints = 1
    g.runExtended('pray')
    g.handleKey({ key: 'y' })
    expect(g.w.hero.player.hitPoints).toBe(g.w.hero.player.maxHitPoints)
  })

  it('turns to stone after touching a cockatrice barehanded', () => {
    const g = start('Healer')
    // unequip weapon and gloves
    g.w.hero.inv.wield(null)
    const gloves = g.w.hero.inv.getEquipped(EquipmentSlot.GLOVES)
    if (gloves) g.w.hero.inv.takeOff(gloves)
    const spot = adjacentFree(g)
    const c = g.createMonsterAt('cockatrice', spot.x, spot.y)!
    c.maxHP = c.currentHP = 500
    // a hit is needed to touch it barehanded
    for (let i = 0; i < 40 && !g.w.hero.timeouts.stoned && g.getView().phase === 'playing'; i++) press(g, DIR_KEY[`${spot.dx},${spot.dy}`])
    expect(g.w.hero.timeouts.stoned > 0 || g.isGameOver()).toBe(true)
    // rest until dead, then decline the end-of-game questions
    for (let i = 0; i < 10 && g.getView().phase === 'playing'; i++) {
      if (g.isGameOver()) press(g, 'q')
      else g.runCommand('rest')
    }
    expect(g.getView().phase).toBe('gameover')
    expect(g.getView().gameOver?.lines.join(' ')).toMatch(/stone/i)
  })

  it('records a score when the hero dies', () => {
    const g = start()
    g.losehp(1000, 'test', 'killed by a')
    press(g, 'q')
    const view = g.getView()
    expect(view.phase).toBe('gameover')
    expect(view.gameOver?.score).toBeGreaterThanOrEqual(0)
    expect(view.gameOver?.highScores.length).toBeGreaterThan(0)
  })
})

describe('stairs and saving', () => {
  let g: GameEngine
  beforeEach(() => {
    g = start()
  })

  it('takes the stairs down and back up to a remembered level', () => {
    const L1 = g.level
    g.w.hero.player.position = { ...L1.dnstair! }
    g.updateVision()
    g.runCommand('stairs')
    expect(g.w.depth).toBe(2)
    expect(g.heroPos).toEqual(g.level.upstair)
    g.runCommand('stairs')
    expect(g.w.depth).toBe(1)
    expect(g.level).toBe(L1)
  })

  it('saves and restores the whole game', async () => {
    press(g, 'llll')
    const pos = { ...g.heroPos }
    const turn = g.w.turn
    const items = g.w.hero.inv.getItems().length
    await g.saveAndExit()
    expect(g.getView().phase).toBe('title')
    expect(await g.restoreSavedGame()).toBe(true)
    expect(g.heroPos).toEqual(pos)
    expect(g.w.turn).toBe(turn)
    expect(g.w.hero.inv.getItems()).toHaveLength(items)
    expect(g.w.hero.player.intrinsics).toBeInstanceOf(Set)
  })
})
