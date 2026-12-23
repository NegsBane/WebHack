import { describe, it, expect } from 'vitest'
import { GameEngine } from '@/game/GameEngine'
import { Terrain, TrapType } from '@/game/world/Level'
import { DungeonNum, findSpecial } from '@/game/world/Dungeon'
import { ObjectType } from '@/game/items/Items'
import { maketrap } from '@/game/world/Traps'
import * as Traps from '@/game/actions/TrapActions'
import { findDrawbridge, openDrawbridge, closeDrawbridge, destroyDrawbridge } from '@/game/world/Drawbridge'
import { monsterManager } from '@/systems/monsterManager'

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

/** wizard-mode ^V to a named level */
function visit(g: GameEngine, where: string): void {
  g.handleKey({ key: 'v', ctrl: true })
  type(g, where)
  g.w.hero.player.maxHitPoints = g.w.hero.player.hitPoints = 1000
}

const clearMonsters = (g: GameEngine) => { for (const m of monsterManager.getMonstersOnLevel(g.z)) monsterManager.destroyMonster(m.id) }

describe('the dungeon below', () => {
  it('lays out Medusa, the Castle, Gehennom and Vlad\'s Tower', () => {
    const g = newEngine()
    const d = g.w.dungeon
    const doom = d.dungeons[DungeonNum.DOOM]
    expect(d.specials[`0:${doom.numLevels}`]).toBe('castle')
    expect(d.specials[`0:${d.medusaDepth}`]).toMatch(/^medusa-[1-4]$/)
    const hell = d.dungeons[DungeonNum.GEHENNOM]
    expect(hell.depthStart).toBe(doom.numLevels + 1)
    expect(d.specials['3:1']).toBe('valley')
    expect(d.specials[`3:${hell.numLevels}`]).toBe('sanctum')
    const w1 = findSpecial(d, 'wizard1')!
    expect(findSpecial(d, 'wizard2')!.dlevel).toBe(w1.dlevel + 1)
    expect(findSpecial(d, 'wizard3')!.dlevel).toBe(w1.dlevel + 2)
    for (const n of ['juiblex', 'orcus', 'asmodeus', 'baalz', 'fakewiz1', 'fakewiz2']) expect(findSpecial(d, n)?.dnum).toBe(DungeonNum.GEHENNOM)
    expect(d.branches.some(b => b.to.dnum === DungeonNum.VLAD)).toBe(true)
  })

  it('the Castle has a raised drawbridge that the passtune and wands work', () => {
    const g = newEngine()
    visit(g, 'castle')
    expect(g.level.special).toBe('castle')
    expect(g.level.dnstair).toBeFalsy()
    let span: { x: number; y: number } | null = null
    for (let x = 1; x < 80 && !span; x++) for (let y = 0; y < 21 && !span; y++) if (g.level.at(x, y).typ === Terrain.DRAWBRIDGE_UP) span = { x, y }
    expect(span).not.toBeNull()
    expect(findDrawbridge(g, span!.x, span!.y)).toEqual(span)
    openDrawbridge(g, span!.x, span!.y)
    expect(g.level.at(span!.x, span!.y).typ).toBe(Terrain.DRAWBRIDGE_DOWN)
    expect(g.w.hero.uopenedDbridge).toBe(true)
    closeDrawbridge(g, span!.x, span!.y)
    expect(g.level.at(span!.x, span!.y).typ).toBe(Terrain.DRAWBRIDGE_UP)
    // the passtune, played next to it
    clearMonsters(g)
    const spot = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1], [-1, 1], [1, -1]].map(([dx, dy]) => ({ x: span!.x + dx, y: span!.y + dy }))
      .find(p => g.level.isDryPassable(p.x, p.y))!
    g.teleportHeroTo(spot.x, spot.y)
    const flute = g.newObject(ObjectType.WOODEN_FLUTE)
    const f = g.w.hero.inv.addItem(flute)
    g.handleKey({ key: 'a' })
    g.handleKey({ key: f.invlet! })
    g.handleKey({ key: 'n' })
    type(g, g.castleTune())
    expect(g.level.at(span!.x, span!.y).typ).toBe(Terrain.DRAWBRIDGE_DOWN)
    // force bolt destroys it
    destroyDrawbridge(g, span!.x, span!.y)
    expect(g.level.at(span!.x, span!.y).typ).toBe(Terrain.MOAT)
  })

  it('a wrong tune near the drawbridge gives Mastermind hints', () => {
    const g = newEngine()
    visit(g, 'castle')
    clearMonsters(g)
    let span: { x: number; y: number } | null = null
    for (let x = 1; x < 80 && !span; x++) for (let y = 0; y < 21 && !span; y++) if (g.level.at(x, y).typ === Terrain.DRAWBRIDGE_UP) span = { x, y }
    const spot = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1], [-1, 1], [1, -1]].map(([dx, dy]) => ({ x: span!.x + dx, y: span!.y + dy }))
      .find(p => g.level.isDryPassable(p.x, p.y))!
    g.teleportHeroTo(spot.x, spot.y)
    const tune = g.castleTune()
    const wrong = tune.slice(0, 4) + (tune[4] === 'A' ? 'B' : 'A')
    const f = g.w.hero.inv.addItem(g.newObject(ObjectType.WOODEN_FLUTE))
    g.handleKey({ key: 'a' })
    g.handleKey({ key: f.invlet! })
    g.handleKey({ key: 'n' })
    type(g, wrong)
    expect(g.w.messageHistory.join(' ')).toMatch(/You hear (\d tumblers? click and )?4 gears turn\./)
  })

  it('the Castle trap doors lead to the Valley of the Dead', () => {
    const g = newEngine()
    visit(g, 'castle')
    const { x, y } = g.heroPos
    const t = maketrap(g.level, x, y, TrapType.TRAPDOOR)!
    Traps.dotrap(g, t, { force: true })
    g.endHeroTurn()
    expect(g.w.uz).toEqual({ dnum: DungeonNum.GEHENNOM, dlevel: 1 })
    expect(g.level.special).toBe('valley')
    expect(g.w.messageHistory.join(' ')).toMatch(/You arrive at the Valley of the Dead/)
  })

  it('ordinary Gehennom levels are hot mazes with stairs', () => {
    const g = newEngine()
    const d = g.w.dungeon
    let dlevel = 2
    while (d.specials[`3:${dlevel}`] || d.branches.some(b => b.from.dnum === 3 && b.from.dlevel === dlevel)) dlevel++
    visit(g, `gehennom ${dlevel}`)
    expect(g.w.uz).toEqual({ dnum: DungeonNum.GEHENNOM, dlevel })
    expect(g.level.flags.mazelike).toBe(true)
    expect(g.level.flags.hell).toBe(true)
    expect(g.level.upstair).toBeTruthy()
    expect(g.level.dnstair).toBeTruthy()
    expect(g.w.messageHistory.join(' ')).toMatch(/It is hot here\. {2}You smell smoke\.\.\./)
    // no lawful monsters are generated in Gehennom
    expect(monsterManager.getMonstersOnLevel(g.z).filter(m => !m.isshk && !m.ispriest).every(m => m.monsterClass.alignment <= 0 || m.monsterClass.name === 'minotaur')).toBe(true)
  })

  it('the invocation level has a vibrating square and no way down', () => {
    const g = newEngine()
    const hell = g.w.dungeon.dungeons[DungeonNum.GEHENNOM]
    visit(g, `gehennom ${hell.numLevels - 1}`)
    expect(g.level.dnstair).toBeFalsy()
    expect([...g.level.traps.values()].some(t => t.ttyp === TrapType.VIBRATING_SQUARE)).toBe(true)
  })

  it("Vlad's Tower is climbed by ladders", () => {
    const g = newEngine()
    visit(g, 'vlad 3')
    expect(g.level.special).toBe('tower3')
    const up = g.level.upladder!
    expect(up).toBeTruthy()
    g.teleportHeroTo(up.x, up.y)
    clearMonsters(g)
    g.handleKey({ key: '<' })
    expect(g.w.uz).toEqual({ dnum: DungeonNum.VLAD, dlevel: 2 })
    expect(g.heroPos).toEqual(g.level.dnladder)
  })

  it('the magic portal in the Wizard\'s Tower leads to the fake tower and back', async () => {
    const g = newEngine()
    visit(g, 'wizard3')
    const portal = [...g.level.traps.values()].find(t => t.ttyp === TrapType.MAGIC_PORTAL)!
    expect(portal.dst).toEqual(findSpecial(g.w.dungeon, 'fakewiz1'))
    clearMonsters(g)
    g.teleportHeroTo(portal.x, portal.y)
    g.endHeroTurn()
    expect(g.level.special).toBe('fakewiz1')
    expect(g.level.trapAt(g.heroPos.x, g.heroPos.y)?.ttyp).toBe(TrapType.MAGIC_PORTAL)
    // save and restore keeps the new terrain
    await g.saveAndExit()
    expect(await g.restoreSavedGame()).toBe(true)
    expect(g.level.special).toBe('fakewiz1')
  })
})

describe('deep level generation', () => {
  it('every level from Medusa down can be built for several seeds', () => {
    for (const seed of [1, 2, 3, 4]) {
      const g = newEngine(seed)
      const d = g.w.dungeon
      const ids: Array<{ dnum: number; dlevel: number }> = []
      for (let l = d.medusaDepth; l <= d.dungeons[DungeonNum.DOOM].numLevels; l++) ids.push({ dnum: 0, dlevel: l })
      for (let l = 1; l < d.dungeons[DungeonNum.GEHENNOM].numLevels; l++) ids.push({ dnum: DungeonNum.GEHENNOM, dlevel: l })
      for (let l = 1; l <= 3; l++) ids.push({ dnum: DungeonNum.VLAD, dlevel: l })
      for (const id of ids) {
        g.scheduleGoto(id, 'random')
        g.endHeroTurn()
        expect(g.w.uz).toEqual(id)
        expect(g.level.isOk(g.heroPos.x, g.heroPos.y)).toBe(true)
        expect(g.getView().messages.some(m => m.startsWith('[engine error'))).toBe(false)
        g.w.hero.player.hitPoints = g.w.hero.player.maxHitPoints = 1000
      }
    }
  })
})
