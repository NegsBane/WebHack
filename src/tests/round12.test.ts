import { describe, it, expect } from 'vitest'
import { GameEngine } from '@/game/GameEngine'
import { Terrain } from '@/game/world/Level'
import { ObjectType, xname, fruitname } from '@/game/items/Items'
import { MONSTER_LIST } from '@/data/monsters'
import { monsterManager } from '@/systems/monsterManager'
import { makemon } from '@/game/monsters/MonsterGen'
import { DEFAULT_OPTIONS, parseMenuColor, parseStatusHilite, type GameOptions } from '@/game/Options'

const O = ObjectType
const pm = (name: string) => MONSTER_LIST.findIndex(m => m.name === name)
const history = (g: GameEngine) => [...g.w.messageHistory, ...g.getView().messages].join(' ')
const keys = (g: GameEngine, ...ks: string[]) => ks.forEach(k => g.handleKey({ key: k }))

function newEngine(role = 'Valkyrie', opts: Partial<GameOptions> = {}, seed = 17): GameEngine {
  const g = new GameEngine()
  g.options = { ...DEFAULT_OPTIONS, ...opts }
  g.newGame({ name: 'Tester', role: role as 'Valkyrie', race: 'Human', alignment: role === 'Knight' ? 'Lawful' : 'Neutral', mode: 'wizard', seed })
  return g
}
function clearArea(g: GameEngine) {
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
}
const side = (g: GameEngine) => (g.heroPos.x > 40 ? -1 : 1)

describe('fruit', () => {
  it('slime molds go by the fruit name, and eating your fruit is yummy', () => {
    const g = newEngine('Valkyrie', { fruit: 'mango' })
    const m = g.newObject(O.SLIME_MOLD, false)
    m.quan = 1
    m.cursed = false
    expect(xname(m, g.w.knowledge)).toBe('mango')
    expect(fruitname(true)).toBe('mango juice')
    const held = g.w.hero.inv.addItem(m)
    g.w.hero.hunger = 300
    keys(g, 'e', held.invlet!)
    for (let i = 0; i < 5; i++) keys(g, 's')
    expect(history(g)).toMatch(/My, this is a yummy mango!/)
  })

  it('a fruit may not be named after another food', () => {
    const g = newEngine('Valkyrie', { fruit: 'apple' })
    expect(xname(g.newObject(O.SLIME_MOLD, false), g.w.knowledge)).toMatch(/candied apple/)
  })
})

describe('starting pets', () => {
  const pet = (g: GameEngine) => monsterManager.getMonstersOnLevel(g.z).find(m => m.mtame)
  it('pettype and the pet name options', () => {
    const g = newEngine('Valkyrie', { pettype: 'cat', catname: 'Tom' })
    expect(pet(g)?.monsterClass.name).toBe('kitten')
    expect(pet(g)?.name).toBe('Tom')
    expect(pet(newEngine('Valkyrie', { pettype: 'none' }))).toBeUndefined()
    expect(pet(newEngine('Caveman', { pettype: 'cat' }))?.name).toBe('Slasher')
  })

  it("a Knight's pony comes saddled", () => {
    const g = newEngine('Knight', { horsename: 'Silver' })
    const p = pet(g)!
    expect(p.name).toBe('Silver')
    expect((p.minvent ?? []).some(o => o.otyp === O.SADDLE)).toBe(true)
  })
})

describe('autodig, sortloot, verbose, showscore', () => {
  it('walking into rock with a wielded pick-axe digs', () => {
    const g = newEngine('Archeologist', { autodig: true })
    clearArea(g)
    const pick = g.w.hero.inv.getItems().find(o => o.otyp === O.PICK_AXE)!
    g.w.hero.inv.wield(pick)
    const x = g.heroPos.x + side(g), y = g.heroPos.y
    g.level.at(x, y).typ = Terrain.STONE
    g.handleKey({ key: side(g) > 0 ? 'l' : 'h' })
    expect(history(g)).toMatch(/You start digging\./)
    expect(g.level.at(x, y).typ).toBe(Terrain.CORR)
  })

  it('the pickup menu is grouped by class and sorted by name', () => {
    const g = newEngine('Valkyrie', { sortloot: 'loot' })
    clearArea(g)
    const { x, y } = g.heroPos
    for (const t of [O.SCR_LIGHT, O.LONG_SWORD, O.APPLE, O.DAGGER]) g.level.placeObject(g.newObject(t, false), x, y)
    keys(g, ',')
    const lines = g.getView().overlay!.lines.map(l => l.text)
    expect(lines[0]).toBe('Weapons')
    const wi = lines.indexOf('Weapons')
    expect(lines[wi + 1] < lines[wi + 2]).toBe(true)
    keys(g, 'Escape')
  })

  it('verbose off drops "You drop" and the score shows with showscore', () => {
    const g = newEngine('Valkyrie', { verbose: false, showScore: true })
    clearArea(g)
    const dagger = g.w.hero.inv.getItems().find(o => o.otyp === O.DAGGER)!
    keys(g, 'd', dagger.invlet!)
    expect(history(g)).not.toMatch(/You drop/)
    expect(g.getView().status!.score).toBeGreaterThanOrEqual(0)
    expect(newEngine().getView().status!.score).toBeUndefined()
  })
})

describe('disclose and paranoid_confirmation', () => {
  it('disclose +c shows the conduct without asking; -i skips the inventory', () => {
    const g = newEngine('Valkyrie', { disclose: '-i -a -v -g +c -o' })
    g.gameMode = 'normal'
    g.done('died', 'killed by a test')
    expect(g.getView().overlay!.title).toMatch(/Voluntary challenges/)
    keys(g, ' ')
    expect(g.getView().phase).toBe('gameover')
  })

  it('paranoid quit wants "yes" typed out', () => {
    const g = newEngine('Valkyrie', { paranoid: 'quit pray' })
    g.gameMode = 'normal'
    keys(g, '#', ...'quit', 'Enter')
    expect(g.getView().prompt).toMatch(/Really quit\? \(yes\|no\)/)
    keys(g, 'y', 'Enter')
    expect(g.isGameOver()).toBe(false)
    keys(g, '#', ...'quit', 'Enter', ...'yes', 'Enter')
    expect(g.isGameOver()).toBe(true)
  })

  it('without paranoid pray, #pray does not ask', () => {
    const g = newEngine('Valkyrie', { paranoid: '' })
    g.gameMode = 'normal'
    keys(g, '#', ...'pray', 'Enter')
    expect(history(g)).toMatch(/You begin praying to/)
  })
})

describe('display options', () => {
  it('DECgraphics draws walls with line characters, and switching redraws the memory', () => {
    const g = newEngine('Valkyrie', { symset: 'DECgraphics' })
    const map = g.getView().map.flat().map(c => c.ch).join('')
    expect(map).toMatch(/[│─┌┐└┘]/)
    expect(map).not.toMatch(/[|-]{3}/)
    g.setOption('symset', 'IBMgraphics')
    g.setOption('symset', 'Default')
    expect(g.getView().map.flat().map(c => c.ch).join('')).toMatch(/-{3}/)
  })

  it('lit_corridor shows corridors white', () => {
    const g = newEngine('Valkyrie', { litCorridor: true })
    const x = g.heroPos.x + side(g), y = g.heroPos.y
    g.level.at(x, y).typ = Terrain.CORR
    g.level.at(x, y).lit = false
    g.updateVision()
    expect(g.getView().map[y][x]).toMatchObject({ ch: '#', color: 15 })
  })

  it('hilite_pet marks the pet', () => {
    const g = newEngine('Valkyrie', { hilitePet: true })
    clearArea(g)
    const p = makemon(g.rng, pm('kitten'), g.heroPos.x + side(g), g.heroPos.y, g.level, g.heroForMonsters(), g.w.turn, { noInventory: true, peaceful: true })!
    p.mtame = 10
    g.updateVision()
    expect(g.getView().map[p.position.y][p.position.x].inverse).toBe(true)
  })

  it('menucolors color matching menu lines; perm_invent lists the inventory', () => {
    expect(parseMenuColor('"uncursed"=green&bold')!.ca).toEqual({ color: 2, attr: 'bold' })
    const g = newEngine('Valkyrie', { menucolors: true, menuColorRules: ['"long sword"=red'], permInvent: true })
    keys(g, 'i')
    const line = g.getView().overlay!.lines.find(l => /long sword/.test(l.text))!
    expect(line.color).toBe(1)
    keys(g, 'Escape')
    expect(g.getView().permInvent!.some(l => /long sword/.test(l.text))).toBe(true)
  })

  it('hilite_status colors low hit points and recent changes', () => {
    expect(parseStatusHilite('hitpoints/<30%/red&bold')).toMatchObject({ field: 'hitpoints', behavior: 'percent', op: '<', value: 30 })
    const g = newEngine('Valkyrie', { statushilites: 5, hiliteStatus: ['hitpoints/<30%/red&bold', 'gold/up/yellow'] })
    const p = g.w.hero.player
    p.hitPoints = Math.floor(p.maxHitPoints / 5)
    expect(g.getView().status!.hilites!.hitpoints).toEqual({ color: 1, attr: 'bold' })
    g.w.hero.inv.addItem(Object.assign(g.newObject(O.GOLD_PIECE, false), { quan: 50 }))
    expect(g.getView().status!.hilites!.gold).toEqual({ color: 11 })
  })
})
