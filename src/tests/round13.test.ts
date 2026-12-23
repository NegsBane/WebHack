import { describe, it, expect } from 'vitest'
import { GameEngine } from '@/game/GameEngine'
import { Terrain } from '@/game/world/Level'
import { ObjectType } from '@/game/items/Items'
import { MONSTER_LIST } from '@/data/monsters'
import { OBJECT_LIST } from '@/data/generated/objectData'
import { monsterManager } from '@/systems/monsterManager'
import { makemon } from '@/game/monsters/MonsterGen'
import { DEFAULT_OPTIONS, type GameOptions } from '@/game/Options'
import { PRIMARY_SYMSETS, ROGUE_SYMSETS, setRogueLevel } from '@/game/Symbols'
import { monsterTile, objectTile, cmapTile, zapTile, explosionTile } from '@/game/Tiles'
import { MONSTER_TILES, OTHER_TILES, OBJECT_TILES } from '@/data/generated/tileData'

const O = ObjectType
const pm = (name: string) => MONSTER_LIST.findIndex(m => m.name === name)

function newEngine(opts: Partial<GameOptions> = {}, role = 'Valkyrie', seed = 17): GameEngine {
  const g = new GameEngine()
  g.options = { ...DEFAULT_OPTIONS, ...opts }
  g.newGame({ name: 'Tester', role: role as 'Valkyrie', race: 'Human', alignment: 'Neutral', mode: 'wizard', seed })
  for (const m of monsterManager.getMonstersOnLevel(g.z)) monsterManager.destroyMonster(m.id)
  const { x, y } = g.heroPos
  for (let dx = -3; dx <= 3; dx++) for (let dy = -1; dy <= 1; dy++) {
    if (!g.level.isOk(x + dx, y + dy)) continue
    g.level.at(x + dx, y + dy).typ = Terrain.ROOM
    g.level.at(x + dx, y + dy).lit = true
    g.level.traps.delete(`${x + dx},${y + dy}`)
    g.level.objects.delete(`${x + dx},${y + dy}`)
  }
  g.updateVision()
  return g
}
const side = (g: GameEngine) => (g.heroPos.x > 40 ? -1 : 1)
const mapText = (g: GameEngine) => g.getView().map.flat().map(c => c.ch).join('')

describe('the dat/symbols sets', () => {
  it('offers every set, primary and Rogue level', () => {
    for (const s of ['plain', 'curses', 'DECgraphics', 'IBMgraphics', 'IBMGraphics_1', 'IBMGraphics_2', 'MACgraphics', 'Enhanced1', 'Enhanced2', 'Blank']) expect(PRIMARY_SYMSETS).toContain(s)
    for (const s of ['RogueIBM', 'RogueEpyx', 'RogueWindows']) {
      expect(ROGUE_SYMSETS).toContain(s)
      expect(PRIMARY_SYMSETS).not.toContain(s)
    }
  })

  it('plain uses + for corners; curses and Enhanced2 their own lines', () => {
    const p = newEngine({ symset: 'plain' })
    const corners: string[] = []
    p.level.locs.forEach((col, x) => col.forEach((l, y) => { if (l.memory && [Terrain.TLCORNER, Terrain.TRCORNER, Terrain.BLCORNER, Terrain.BRCORNER].includes(l.typ)) corners.push(p.getView().map[y][x].ch) }))
    expect(corners.length).toBeGreaterThan(0)
    expect(new Set(corners)).toEqual(new Set(['+']))
    expect(mapText(newEngine({ symset: 'curses' }))).toMatch(/[┌┐└┘]/)
    expect(mapText(newEngine({ symset: 'Enhanced2' }))).toMatch(/[╔╗╚╝]/)
  })

  it('Enhanced1 gives fountains a 24-bit color, and Sokoban walls are blue in DECgraphics', () => {
    const g = newEngine({ symset: 'Enhanced1' })
    const x = g.heroPos.x + side(g), y = g.heroPos.y
    g.level.at(x, y).typ = Terrain.FOUNTAIN
    g.updateVision()
    expect(g.getView().map[y][x]).toMatchObject({ ch: '⌠', rgb: 'rgb(0,150,255)' })
    const d = newEngine({ symset: 'DECgraphics' })
    d.level.flags.sokoban = true
    d.level.at(d.heroPos.x + side(d), d.heroPos.y).typ = Terrain.VWALL
    d.updateVision()
    expect(d.getView().map[d.heroPos.y][d.heroPos.x + side(d)]).toMatchObject({ ch: '│', color: 4 })
  })

  it('the Rogue level uses roguesymset, in color only with RogueEpyx', () => {
    const g = newEngine({ roguesymset: 'RogueEpyx' })
    g.level.flags.rogue = true
    const x = g.heroPos.x + side(g), y = g.heroPos.y
    g.level.at(x, y).typ = Terrain.HWALL
    g.level.placeObject(g.newObject(O.FOOD_RATION, false), g.heroPos.x - side(g), y)
    g.updateVision()
    const map = g.getView().map
    expect(map[y][x]).toMatchObject({ ch: '═', color: 3 })
    expect(map[y][g.heroPos.x - side(g)]).toMatchObject({ ch: '♣', color: 1 })
    expect(map[y][g.heroPos.x]).toMatchObject({ ch: '☺', color: 11 })
    const plain = newEngine()
    plain.level.flags.rogue = true
    plain.level.placeObject(plain.newObject(O.FOOD_RATION, false), plain.heroPos.x + side(plain), plain.heroPos.y)
    plain.updateVision()
    expect(plain.getView().map[plain.heroPos.y][plain.heroPos.x + side(plain)]).toMatchObject({ ch: ':', color: 8 })
    setRogueLevel(false)
  })

  it('remembered squares redraw in a new set (memory keeps glyphs, also across a save)', () => {
    const g = newEngine()
    expect(mapText(g)).toMatch(/-{3}/)
    g.setOption('symset', 'IBMgraphics')
    expect(mapText(g)).toMatch(/─{3}/)
    const saved = JSON.parse(JSON.stringify((g as unknown as { serializeWorld(): unknown }).serializeWorld()))
    const loc = saved.levels[0].locs.flat().find((c: unknown[]) => c[10])
    expect(loc[10]).toHaveProperty('k')
  })

  it('statues look like the monster they show', () => {
    const g = newEngine()
    const st = g.newObject(O.STATUE, false)
    st.corpsenm = pm('jackal')
    const x = g.heroPos.x + side(g), y = g.heroPos.y
    g.level.placeObject(st, x, y)
    g.updateVision()
    expect(g.getView().map[y][x].ch).toBe('d')
  })
})

describe('tiles', () => {
  it('covers the monsters and objects, with the 3.7 renames', () => {
    const missingMon = MONSTER_LIST.filter(m => monsterTile(m.name) === undefined).map(m => m.name)
    expect(missingMon).toEqual([])
    const g = newEngine()
    const missingObj = OBJECT_LIST.map((_o, i) => i).filter(i => i > 0 && objectTile(i, g.w.knowledge) === undefined)
    expect(missingObj).toEqual([])
    expect(monsterTile('gnome king')).toBe(MONSTER_TILES['gnome ruler'][0])
    expect(monsterTile('valkyrie', true)).toBe(MONSTER_TILES.valkyrie[1])
  })

  it('a shuffled object shows the picture of its appearance', () => {
    const g = newEngine()
    const k = g.w.knowledge
    const pot = OBJECT_LIST.findIndex(o => o.name === 'gain ability')
    const look = k.appearance(pot)
    const owner = OBJECT_LIST.findIndex(o => o.objectClass === OBJECT_LIST[pot].objectClass && o.description === look)
    // the picture is the one drawn for the potion that looks like this by default
    expect(objectTile(pot, k)).toBe(OBJECT_TILES.find(t => t[0] === OBJECT_LIST[owner].name)![2])
  })

  it('map squares carry tiles: hero, monster, walls by region, altars, rays and explosions', () => {
    const g = newEngine({ tileset: 'nh16' })
    const view = g.getView()
    expect(view.map[g.heroPos.y][g.heroPos.x].tile).toBe(MONSTER_TILES.valkyrie[1])
    const mon = makemon(g.rng, pm('jackal'), g.heroPos.x + side(g), g.heroPos.y, g.level, g.heroForMonsters(), g.w.turn, { noInventory: true, hostile: true })!
    g.updateVision()
    expect(g.getView().map[mon.position.y][mon.position.x].tile).toBe(monsterTile('jackal', !!mon.female))
    expect(cmapTile('vwall', 'mines')).toBe(OTHER_TILES['mines walls vertical'])
    expect(cmapTile('altar', undefined, -1)).toBe(OTHER_TILES['chaotic altar'])
    expect(zapTile(1, 1, 0)).toBe(OTHER_TILES['fire zap 2 1'])
    expect(explosionTile(9, 4)).toBe(OTHER_TILES['explosion fiery middle center'])
  })
})
