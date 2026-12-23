import { describe, it, expect, beforeEach } from 'vitest'
import { GameEngine } from '@/game/GameEngine'
import { Terrain } from '@/game/world/Level'
import { ObjectType } from '@/game/items/Items'
import { monsterManager } from '@/systems/monsterManager'
import { DEFAULT_OPTIONS, loadOptions } from '@/game/Options'

function newEngine(seed = 41): GameEngine {
  const g = new GameEngine()
  g.newGame({ name: 'Tester', role: 'Valkyrie', race: 'Human', alignment: 'Neutral', mode: 'wizard', seed })
  for (const m of monsterManager.getMonstersOnLevel(g.z)) monsterManager.destroyMonster(m.id)
  return g
}
/** a clear lit strip of floor east of the hero */
function corridor(g: GameEngine, len = 8): void {
  const { x, y } = g.heroPos
  for (let dx = -1; dx <= len; dx++) for (let dy = -1; dy <= 1; dy++) {
    if (!g.level.isOk(x + dx, y + dy)) continue
    const loc = g.level.at(x + dx, y + dy)
    loc.typ = Terrain.ROOM
    loc.lit = true
    loc.seenOnce = true
    g.level.objects.delete(`${x + dx},${y + dy}`)
    g.level.removeTrap(x + dx, y + dy)
  }
  g.updateVision()
}

beforeEach(() => {
  try { localStorage.clear() } catch { /* no storage */ }
})

describe('options', () => {
  it('the O menu toggles a boolean option and remembers it', () => {
    const g = newEngine()
    expect(g.options.autopickup).toBe(DEFAULT_OPTIONS.autopickup)
    g.handleKey({ key: 'O' })
    const view = g.getView()
    expect(view.overlay?.title).toBe('Set what options?')
    const line = view.overlay!.lines.find(l => /autopickup/.test(l.text) && l.letter)!
    g.handleKey({ key: line.letter! })
    g.handleKey({ key: 'Enter' })
    expect(g.options.autopickup).toBe(!DEFAULT_OPTIONS.autopickup)
    expect(loadOptions().autopickup).toBe(!DEFAULT_OPTIONS.autopickup)
  })

  it('pickup_types limits autopickup', () => {
    const g = newEngine()
    corridor(g)
    g.setOption('autopickup', true)
    g.setOption('pickupTypes', '$')
    const { x, y } = g.heroPos
    const gold = g.newObject(ObjectType.GOLD_PIECE, false)
    gold.quan = 42
    g.level.placeObject(gold, x + 1, y)
    g.level.placeObject(g.newObject(ObjectType.ROCK, false), x + 2, y)
    g.handleKey({ key: 'l' })
    expect(g.w.hero.inv.getItems().some(o => o.otyp === ObjectType.GOLD_PIECE && o.quan >= 42)).toBe(true)
    g.handleKey({ key: 'l' })
    expect(g.w.hero.inv.getItems().some(o => o.otyp === ObjectType.ROCK)).toBe(false)
  })

  it('number_pad makes the digits move', () => {
    const g = newEngine()
    corridor(g)
    g.setOption('numberPad', true)
    const x0 = g.heroPos.x
    g.handleKey({ key: '6' })
    expect(g.heroPos.x).toBe(x0 + 1)
  })
})

describe('mouse and touch', () => {
  it('clicking next to the hero steps there; clicking further travels', () => {
    const g = newEngine()
    corridor(g, 10)
    const { x, y } = g.heroPos
    g.clickMap(x + 1, y)
    expect(g.heroPos).toEqual({ x: x + 1, y })
    g.clickMap(x + 7, y)
    expect(g.heroPos).toEqual({ x: x + 7, y })
  })

  it('a click answers a position question', () => {
    const g = newEngine()
    corridor(g)
    let picked: { x: number; y: number } | null = null
    g.getpos('Pick a spot.', p => { picked = p })
    expect(g.getView().prompt).toMatch(/Pick a position/)
    g.clickMap(g.heroPos.x + 3, g.heroPos.y)
    expect(picked).toEqual({ x: g.heroPos.x + 3, y: g.heroPos.y })
  })

  it('yes/no questions offer their answers to the interface', () => {
    const g = newEngine()
    g.yn('Really?', () => undefined, 'ynq', 'n')
    expect(g.getView().choices).toBe('ynq')
  })
})
