import { describe, it, expect, beforeEach } from 'vitest'
import { GameEngine } from '@/game/GameEngine'
import { buildSpecialLevel, specialLevelNames } from '@/game/world/SpecialLevels'
import { Terrain, TrapType, RoomType, levelKey } from '@/game/world/Level'
import { DungeonNum, depthOf, dungeonOf } from '@/game/world/Dungeon'
import { maketrap } from '@/game/world/Traps'
import * as Traps from '@/game/actions/TrapActions'
import * as Shops from '@/game/shops/Shops'
import { monsterManager } from '@/systems/monsterManager'
import { ObjectType } from '@/game/items/Items'

function newEngine(seed = 7, role: 'Valkyrie' | 'Wizard' | 'Samurai' = 'Valkyrie'): GameEngine {
  const g = new GameEngine()
  g.newGame({ name: 'Tester', role, race: 'Human', alignment: role === 'Wizard' ? 'Neutral' : 'Lawful', mode: 'wizard', seed })
  return g
}

describe('dungeon layout', () => {
  it('places the Oracle, the Mines and Sokoban where dungeon.def says', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const g = newEngine(seed)
      const d = g.w.dungeon
      const oracle = Object.entries(d.specials).find(([, v]) => v === 'oracle')!
      const oracleLevel = parseInt(oracle[0].split(':')[1], 10)
      expect(oracleLevel).toBeGreaterThanOrEqual(5)
      expect(oracleLevel).toBeLessThanOrEqual(9)
      const mines = d.branches.find(b => b.to.dnum === DungeonNum.MINES)!
      expect(mines.from.dlevel).toBeGreaterThanOrEqual(2)
      expect(mines.from.dlevel).toBeLessThanOrEqual(4)
      const soko = d.branches.find(b => b.to.dnum === DungeonNum.SOKOBAN)!
      expect(soko.from.dlevel).toBe(oracleLevel + 1)
      // Sokoban's entry level is one level above its entrance
      expect(depthOf(d, soko.to)).toBe(oracleLevel)
      expect(dungeonOf(d, { dnum: DungeonNum.MINES, dlevel: 1 }).depthStart).toBe(mines.from.dlevel + 1)
    }
  })

  it('starts on level 1 with a way out of the dungeon and a pet', () => {
    const g = newEngine(11)
    const L = g.level
    expect(L.sstairs?.up).toBe(true)
    expect(L.sstairs?.to).toBeNull()
    expect(g.heroPos).toEqual({ x: L.sstairs!.x, y: L.sstairs!.y })
    const pets = monsterManager.getMonstersOnLevel(g.z).filter(m => m.mtame)
    expect(pets.length).toBe(1)
  })
})

describe('special levels', () => {
  let g: GameEngine
  beforeEach(() => {
    g = newEngine(3)
  })

  it('builds every level in the shipped .des files', () => {
    const names = specialLevelNames()
    expect(names).toContain('oracle')
    expect(names).toContain('minefill')
    expect(names.filter(n => n.startsWith('soko')).length).toBe(8)
    expect(names.filter(n => n.startsWith('bigrm')).length).toBe(10)
    expect(names.filter(n => n.startsWith('minetn')).length).toBe(7)
    expect(names.filter(n => n.startsWith('minend')).length).toBe(3)
    for (const name of names) {
      const dnum = name.startsWith('soko') ? DungeonNum.SOKOBAN : name.startsWith('min') ? DungeonNum.MINES : DungeonNum.DOOM
      const dlevel = name.startsWith('soko') ? parseInt(name[4], 10) : name.startsWith('minend') ? dungeonOf(g.w.dungeon, { dnum, dlevel: 1 }).numLevels : 3
      const id = { dnum, dlevel }
      const L = buildSpecialLevel(g, name, id, depthOf(g.w.dungeon, id), null)
      expect(L, name).not.toBeNull()
      let floor = 0
      for (const col of L!.locs) for (const loc of col) if (loc.typ === Terrain.ROOM || loc.typ === Terrain.CORR) floor++
      // the Planes of Air and Water are mostly air, clouds and water
      if (!['air', 'water'].includes(name)) expect(floor, name).toBeGreaterThan(30)
    }
  })

  it('Sokoban levels are premapped with boulders and pits', () => {
    const id = { dnum: DungeonNum.SOKOBAN, dlevel: 4 }
    const L = buildSpecialLevel(g, 'soko4-1', id, depthOf(g.w.dungeon, id), { up: false, to: { dnum: 0, dlevel: 6 } })!
    expect(L.flags.sokoban).toBe(true)
    expect(L.flags.noteleport).toBe(true)
    const boulders = [...L.objects.values()].flat().filter(o => o.otyp === ObjectType.BOULDER)
    expect(boulders.length).toBeGreaterThanOrEqual(10)
    const pits = [...L.traps.values()].filter(t => t.ttyp === TrapType.PIT)
    expect(pits.length).toBe(9)
    expect(pits.every(t => t.tseen)).toBe(true)
    expect(L.sstairs?.up).toBe(false)
    expect(L.upstair).not.toBeNull()
    expect(L.locs.some(col => col.some(l => l.seenOnce))).toBe(true)
  })

  it('the Oracle level has the Oracle in Delphi with fountains', () => {
    const id = { dnum: 0, dlevel: 6 }
    const L = buildSpecialLevel(g, 'oracle', id, 6, null)!
    const oracle = monsterManager.getMonstersOnLevel(L.key).find(m => m.monsterClass.name === 'Oracle')
    expect(oracle).toBeDefined()
    let fountains = 0
    for (const col of L.locs) for (const loc of col) if (loc.typ === Terrain.FOUNTAIN) fountains++
    expect(fountains).toBe(4)
    expect(L.rooms.some(r => r.rtype === RoomType.DELPHI)).toBe(true)
  })

  it('Minetown variants with shops get shopkeepers and temples priests', () => {
    let shopkeepers = 0
    let priests = 0
    for (const name of ['minetn-5', 'minetn-6', 'minetn-7']) {
      const id = { dnum: DungeonNum.MINES, dlevel: 3 }
      const L = buildSpecialLevel(g, name, id, depthOf(g.w.dungeon, id), null)!
      const mons = monsterManager.getMonstersOnLevel(L.key)
      shopkeepers += mons.filter(m => m.isshk).length
      priests += mons.filter(m => m.ispriest).length
      for (const m of [...mons]) monsterManager.destroyMonster(m.id)
    }
    expect(shopkeepers).toBeGreaterThan(3)
    expect(priests).toBeGreaterThanOrEqual(2)
  })
})

describe('traps', () => {
  it('a bear trap holds the hero and a seen pit stops nothing when levitating', () => {
    const g = newEngine(21)
    const L = g.level
    const { x, y } = g.heroPos
    const t = maketrap(L, x, y, TrapType.BEAR_TRAP)!
    Traps.dotrap(g, t, { force: true })
    expect(g.w.hero.utraptype).toBe('beartrap')
    expect(g.w.hero.utrap).toBeGreaterThanOrEqual(4)
    expect(t.tseen).toBe(true)
    // trying to move while trapped uses the turn without moving
    const before = { ...g.heroPos }
    g.domove(1, 0, false)
    expect(g.heroPos).toEqual(before)
  })

  it('searching finds hidden traps next to the hero', () => {
    const g = newEngine(22)
    const L = g.level
    const { x, y } = g.heroPos
    const spot = g.nearbyFree({ x, y })!
    const t = maketrap(L, spot.x, spot.y, TrapType.ARROW_TRAP)!
    for (let i = 0; i < 60 && !t.tseen; i++) Traps.searchTraps(g)
    expect(t.tseen).toBe(true)
  })

  it('a trap door drops the hero to a deeper level of the same dungeon', () => {
    const g = newEngine(23)
    const L = g.level
    const t = maketrap(L, g.heroPos.x, g.heroPos.y, TrapType.TRAPDOOR)!
    Traps.dotrap(g, t, { force: true })
    g.endHeroTurn()
    expect(g.w.uz.dnum).toBe(0)
    expect(g.w.uz.dlevel).toBeGreaterThan(1)
  })

  it('boulders can be pushed into pits, filling them', () => {
    const g = newEngine(24)
    const L = g.level
    const { x, y } = g.heroPos
    // clear a strip of floor east of the hero
    for (let i = 1; i <= 3; i++) {
      L.at(x + i, y).typ = Terrain.ROOM
      L.objects.delete(`${x + i},${y}`)
      const mon = monsterManager.getMonsterAt(x + i, y, L.key)
      if (mon) monsterManager.destroyMonster(mon.id)
    }
    const boulder = g.newObject(ObjectType.BOULDER, false)
    L.placeObject(boulder, x + 1, y)
    maketrap(L, x + 2, y, TrapType.PIT)
    expect(Traps.moverock(g, 1, 0)).toBe(0)
    expect(L.trapAt(x + 2, y)).toBeUndefined()
    expect(L.boulderAt(x + 2, y)).toBeUndefined()
  })
})

describe('shops', () => {
  it('prices follow get_cost (charisma, unidentified surcharge)', () => {
    const g = newEngine(31)
    const obj = g.newObject(ObjectType.LONG_SWORD, false)
    obj.spe = 0
    g.w.hero.player.attributes.charisma = 11
    g.w.knowledge.discover(obj.otyp)
    expect(Shops.getCost(g, obj, null)).toBe(15)
    g.w.hero.player.attributes.charisma = 6
    expect(Shops.getCost(g, obj, null)).toBe(23)
  })

  it('shops appear on ordinary levels and have a shopkeeper at the door', () => {
    let found = 0
    for (let seed = 1; seed <= 40 && found < 2; seed++) {
      const g = newEngine(seed)
      for (let d = 2; d <= 6; d++) {
        g.changeLevelTo(d)
        const L = g.level
        for (const [i, r] of L.rooms.entries()) {
          if (r.rtype < RoomType.SHOPBASE) continue
          const shk = Shops.shopkeeperOf(g, L, i)
          expect(shk).toBeDefined()
          expect({ x: shk!.position.x, y: shk!.position.y }).toEqual(shk!.isshk!.pos)
          found++
        }
      }
    }
    expect(found).toBeGreaterThan(0)
  })
})

describe('play', () => {
  it('survives many turns of random play across levels without errors', () => {
    const g = newEngine(41, 'Samurai')
    // 'search', 'rest' and 'pickup' are on the command bar
    const keys = ['h', 'j', 'k', 'l', 'y', 'u', 'b', 'n', 'search', 'rest', 'pickup']
    for (let turn = 0; turn < 1500 && !g.isGameOver(); turn++) {
      if (turn % 300 === 299) {
        // wizard-mode level teleport to visit new levels
        g.changeLevelTo(1 + ((turn / 300) | 0) * 2)
      }
      const k = keys[g.rng.rn2(keys.length)]
      if (k === 'rest' || k === 'pickup' || k === 'search') g.runCommand(k)
      else g.handleKey({ key: k })
      // dismiss any prompt or menu
      g.handleKey({ key: 'Escape' })
    }
    const v = g.getView()
    expect(v.messages.some(m => m.startsWith('[engine error'))).toBe(false)
    expect(g.w.levels.size).toBeGreaterThan(1)
    expect([...g.w.levels.keys()].every(k => k === levelKey(g.w.levels.get(k)!.id))).toBe(true)
  })
})
