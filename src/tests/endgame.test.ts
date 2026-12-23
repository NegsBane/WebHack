import { describe, it, expect } from 'vitest'
import { GameEngine } from '@/game/GameEngine'
import { Terrain, TrapType } from '@/game/world/Level'
import { ObjectType } from '@/game/items/Items'
import { DungeonNum } from '@/game/world/Dungeon'
import { monsterManager } from '@/systems/monsterManager'
import { MONSTER_LIST } from '@/data/monsters'
import { makemon } from '@/game/monsters/MonsterGen'
import * as Endgame from '@/game/quest/Endgame'

function newEngine(seed = 11): GameEngine {
  const g = new GameEngine()
  g.newGame({ name: 'Tester', role: 'Valkyrie', race: 'Human', alignment: 'Lawful', mode: 'wizard', seed })
  return g
}
const history = (g: GameEngine) => [...g.w.messageHistory, ...g.getView().messages].join(' ')
function levelport(g: GameEngine, where: string): void {
  g.handleKey({ key: 'v', ctrl: true })
  for (const ch of where) g.handleKey({ key: ch })
  g.handleKey({ key: 'Enter' })
}
function dismiss(g: GameEngine): void {
  for (let i = 0; i < 10 && g.getView().overlay; i++) g.handleKey({ key: ' ' })
}
const pm = (name: string) => MONSTER_LIST.findIndex(m => m.name === name)
const give = (g: GameEngine, otyp: number) => {
  const o = g.newObject(otyp, true)
  o.cursed = false
  return g.w.hero.inv.addItem(o)
}

describe('the invocation items', () => {
  it('Vlad carries the Candelabrum and the Sanctum\'s high priest the Amulet', () => {
    const g = newEngine()
    const L = g.level
    const vlad = makemon(g.rng, pm('Vlad the Impaler'), g.heroPos.x + 2, g.heroPos.y, L, g.heroForMonsters(), g.w.turn)!
    const cand = vlad.minvent!.find(o => o.otyp === ObjectType.CANDELABRUM_OF_INVOCATION)!
    expect(cand).toBeTruthy()
    expect(cand.spe).toBe(0)
    expect(cand.cursed).toBe(false)
    levelport(g, 'sanctum')
    expect(g.level.special).toBe('sanctum')
    const priest = monsterManager.getMonstersOnLevel(g.z).find(m => m.monsterClass.name === 'high priest')!
    expect(priest.minvent!.some(o => o.otyp === ObjectType.AMULET_OF_YENDOR)).toBe(true)
    expect(g.level.flags.highAltar).toBe(true)
  })

  it('the ritual at the vibrating square opens the stairs to the Sanctum', () => {
    const g = newEngine()
    levelport(g, 'gehennom 99')
    const L = g.level
    const d = g.w.dungeon.dungeons[DungeonNum.GEHENNOM]
    expect(g.w.uz).toEqual({ dnum: DungeonNum.GEHENNOM, dlevel: d.numLevels - 1 })
    const pos = L.flags.invocationPos!
    expect(L.trapAt(pos.x, pos.y)?.ttyp).toBe(TrapType.VIBRATING_SQUARE)
    for (const m of monsterManager.getMonstersOnLevel(g.z)) monsterManager.destroyMonster(m.id)
    g.teleportHeroTo(pos.x, pos.y)
    expect(history(g)).toMatch(/You feel a strange vibration under your feet\./)
    // the Bell, the Candelabrum with seven lit candles, the Book
    const bell = give(g, ObjectType.BELL_OF_OPENING)
    bell.spe = 3
    const cand = give(g, ObjectType.CANDELABRUM_OF_INVOCATION)
    cand.spe = 0
    const candles = give(g, ObjectType.WAX_CANDLE)
    candles.quan = 7
    const book = give(g, ObjectType.SPE_BOOK_OF_THE_DEAD)
    // attach the candles
    g.handleKey({ key: 'a' })
    g.handleKey({ key: candles.invlet! })
    g.handleKey({ key: 'y' })
    expect(cand.spe).toBe(7)
    expect(history(g)).toMatch(/You attach 7 candles to the candelabrum/i)
    // light it on the square
    g.handleKey({ key: 'a' })
    g.handleKey({ key: cand.invlet! })
    expect(cand.lamplit).toBe(true)
    expect(history(g)).toMatch(/glows with a strange light!/)
    // ring the bell
    g.handleKey({ key: 'a' })
    g.handleKey({ key: bell.invlet! })
    expect(history(g)).toMatch(/issues an unsettling shrill sound\.\.\./)
    // read the book
    g.handleKey({ key: 'r' })
    g.handleKey({ key: book.invlet! })
    expect(history(g)).toMatch(/You turn the pages of the Book of the Dead\.\.\./)
    expect(history(g)).toMatch(/You are standing at the top of a stairwell leading down!/)
    expect(g.w.hero.invoked).toBe(true)
    expect(L.at(g.heroPos.x, g.heroPos.y).typ).toBe(Terrain.DNSTAIR)
    g.handleKey({ key: '>' })
    expect(g.level.special).toBe('sanctum')
  })

  it('reading the Book away from the square with the wrong items', () => {
    const g = newEngine()
    levelport(g, 'gehennom 99')
    const pos = g.level.flags.invocationPos!
    for (const m of monsterManager.getMonstersOnLevel(g.z)) monsterManager.destroyMonster(m.id)
    g.teleportHeroTo(pos.x, pos.y)
    const book = give(g, ObjectType.SPE_BOOK_OF_THE_DEAD)
    g.handleKey({ key: 'r' })
    g.handleKey({ key: book.invlet! })
    expect(history(g)).toMatch(/A chill runs down your spine\./)
    expect(history(g)).toMatch(/You hear a faint chime\.\.\./)
    expect(history(g)).toMatch(/Vlad's doppelganger is amused\./)
  })
})

describe('the Amulet and the Planes', () => {
  it('climbing out of the dungeon with the Amulet leads to the Plane of Earth, and on to the Astral Plane', () => {
    const g = newEngine()
    give(g, ObjectType.AMULET_OF_YENDOR)
    const up = g.level.sstairs ?? g.level.upstair!
    g.w.hero.player.position = { x: up.x, y: up.y }
    g.handleKey({ key: '<' })
    g.handleKey({ key: 'y' })
    expect(g.w.uz).toEqual(Endgame.EARTH)
    expect(history(g)).toMatch(/Well done, mortal!/)
    expect(g.w.depth).toBe(-1)
    const portal = [...g.level.traps.values()].find(t => t.ttyp === TrapType.MAGIC_PORTAL)
    expect(portal?.dst).toEqual({ dnum: DungeonNum.ENDGAME, dlevel: 4 })
    // level teleporting is out of the question here
    g.w.hero.alignRecord = 10
    levelport(g, 'astral')
    expect(g.level.special).toBe('astral')
    expect(history(g)).toMatch(/You arrive on the Astral Plane!/)
    expect(history(g)).toMatch(/Here the High Temple of Tyr is located\./)
    // the guardian angel and the other adventurers
    expect(history(g)).toMatch(/Thou hast been worthy of me!/)
    const mons = monsterManager.getMonstersOnLevel(g.z)
    expect(mons.some(m => m.monsterClass.name === 'Angel' && m.mtame)).toBe(true)
    expect(mons.filter(m => / the /.test(m.name ?? '')).length).toBeGreaterThanOrEqual(3)
    // three high altars with their priests
    const altars: Array<{ x: number; y: number }> = []
    for (let x = 0; x < 80; x++) for (let y = 0; y < 21; y++) if (g.level.at(x, y).typ === Terrain.ALTAR) altars.push({ x, y })
    expect(altars.length).toBe(3)
    expect(g.level.flags.highAltar).toBe(true)
  })

  it('offering the Amulet on your own high altar wins the game', () => {
    const g = newEngine()
    levelport(g, 'astral')
    dismiss(g)
    const L = g.level
    let altar: { x: number; y: number } | null = null
    for (let x = 0; x < 80 && !altar; x++) for (let y = 0; y < 21; y++) if (L.at(x, y).typ === Terrain.ALTAR && L.at(x, y).altarAlign === 1) altar = { x, y }
    expect(altar).not.toBeNull()
    for (const m of monsterManager.getMonstersOnLevel(g.z)) monsterManager.destroyMonster(m.id)
    g.w.hero.player.position = { ...altar! }
    const amulet = give(g, ObjectType.AMULET_OF_YENDOR)
    g.handleKey({ key: '#' })
    for (const ch of 'offer') g.handleKey({ key: ch })
    g.handleKey({ key: 'Enter' })
    if (g.getView().prompt) g.handleKey({ key: amulet.invlet! })
    expect(history(g)).toMatch(/An invisible choir sings, and you are bathed in radiance\.\.\./)
    expect(history(g)).toMatch(/You ascend to the status of Demigod/)
    expect(g.isDead()).toBe(true)
  })

  it('the Amulet makes level teleporting and the stairs of Gehennom unreliable', () => {
    const g = newEngine()
    give(g, ObjectType.AMULET_OF_YENDOR)
    g.handleKey({ key: '#' })
    expect(g.carryingAmulet()).toBe(true)
    // the mysterious force: sometimes sends the hero back down
    let forced = 0
    const uz = { ...g.w.uz }
    for (let i = 0; i < 200; i++) {
      g.w.uz = { dnum: DungeonNum.GEHENNOM, dlevel: 5 }
      if (Endgame.mysteriousForce(g, { dnum: DungeonNum.GEHENNOM, dlevel: 4 })) forced++
    }
    g.w.uz = uz
    expect(forced).toBeGreaterThan(10)
    expect(forced).toBeLessThan(100)
  })
})

describe('the Wizard of Yendor', () => {
  it('killing him starts his interventions, and he teleports next to an Amulet-bearer', () => {
    const g = newEngine()
    for (const m of monsterManager.getMonstersOnLevel(g.z)) monsterManager.destroyMonster(m.id)
    const L = g.level
    const spot = g.randomFreeSpotOn(L)
    const wiz = makemon(g.rng, pm('Wizard of Yendor'), spot.x, spot.y, L, g.heroForMonsters(), g.w.turn, { noWait: true })!
    wiz.aiState = 2
    give(g, ObjectType.AMULET_OF_YENDOR)
    Endgame.tactics(g, wiz)
    expect(Math.max(Math.abs(wiz.position.x - g.heroPos.x), Math.abs(wiz.position.y - g.heroPos.y))).toBeLessThanOrEqual(1)
    g.killMonster(wiz, true)
    expect(g.w.hero.udemigod).toBe(true)
    expect(g.w.hero.udgCnt).toBeGreaterThanOrEqual(50)
    const before = monsterManager.getMonstersOnLevel(g.z).length
    for (let i = 0; i < 5; i++) {
      g.w.hero.udgCnt = 1
      Endgame.everyTurn(g)
    }
    expect(g.w.hero.udgCnt).toBeGreaterThanOrEqual(50)
    const intervened = /vaguely nervous|black glow|So thou thought/.test(history(g)) || monsterManager.getMonstersOnLevel(g.z).length > before
    expect(intervened).toBe(true)
  })

  it('the Wizard steals the Amulet', () => {
    const g = newEngine()
    const wiz = makemon(g.rng, pm('Wizard of Yendor'), g.heroPos.x + 1, g.heroPos.y, g.level, g.heroForMonsters(), g.w.turn, { noWait: true })!
    give(g, ObjectType.AMULET_OF_YENDOR)
    Endgame.stealAmulet(g, wiz)
    expect(g.carryingAmulet()).toBe(false)
    expect(wiz.minvent!.some(o => o.otyp === ObjectType.AMULET_OF_YENDOR)).toBe(true)
    expect(history(g)).toMatch(/stole .*Amulet/)
  })
})
