import { describe, it, expect, vi } from 'vitest'
import { GameEngine } from '@/game/GameEngine'
import { Terrain, TrapType } from '@/game/world/Level'
import { findSpecial, DungeonNum, specialAt } from '@/game/world/Dungeon'
import { monsterManager } from '@/systems/monsterManager'
import { makemon } from '@/game/monsters/MonsterGen'
import { MONSTER_LIST } from '@/data/monsters'
import { ObjectType } from '@/game/items/Items'
import * as Bones from '@/game/world/Bones'

function newEngine(seed = 51): GameEngine {
  const g = new GameEngine()
  g.newGame({ name: 'Tester', role: 'Valkyrie', race: 'Human', alignment: 'Neutral', mode: 'wizard', seed })
  return g
}
const history = (g: GameEngine) => [...g.w.messageHistory, ...g.getView().messages].join(' ')
function levelport(g: GameEngine, where: string): void {
  g.handleKey({ key: 'v', ctrl: true })
  for (const ch of where) g.handleKey({ key: ch })
  g.handleKey({ key: 'Enter' })
}

describe('the Rogue level', () => {
  it('is placed between levels 15 and 18 and built Rogue-style', () => {
    for (const seed of [51, 52, 53]) {
      const g = newEngine(seed)
      const id = findSpecial(g.w.dungeon, 'rogue')!
      expect(id.dnum).toBe(DungeonNum.DOOM)
      expect(id.dlevel).toBeGreaterThanOrEqual(15)
      expect(id.dlevel).toBeLessThanOrEqual(18)
      levelport(g, 'rogue')
      const L = g.level
      expect(L.flags.rogue).toBe(true)
      expect(history(g)).toMatch(/You enter what seems to be an older, more primitive world\./)
      expect(L.rooms.length).toBeGreaterThanOrEqual(1)
      expect(L.rooms.length).toBeLessThanOrEqual(9)
      // doorways have no doors, and are drawn as +
      for (const r of L.rooms) for (const d of r.doors) {
        expect(L.at(d.x, d.y).typ).toBe(Terrain.DOOR)
        expect(g.terrainGlyphFor(L, d.x, d.y).symbol).toBe('+')
      }
      // no fountains, sinks, altars or graves
      for (let x = 0; x < 80; x++) for (let y = 0; y < 21; y++) {
        expect([Terrain.FOUNTAIN, Terrain.SINK, Terrain.ALTAR, Terrain.GRAVE]).not.toContain(L.at(x, y).typ)
      }
      // the ghost of a fallen adventurer
      const ghost = monsterManager.getMonstersOnLevel(g.z).find(m => m.monsterClass.name === 'ghost')
      expect(ghost?.name).toMatch(/^(Michael Toy|Kenneth Arnold|Glenn Wichman)$/)
      // random monsters there are uppercase, without possessions
      for (let i = 0; i < 20; i++) {
        const spot = g.randomFreeSpotOn(L)
        const m = makemon(g.rng, null, spot.x, spot.y, L, g.heroForMonsters(), g.w.turn)
        if (m) {
          expect(m.monsterClass.symbol).toMatch(/[A-Z]/)
          expect(m.minvent ?? []).toEqual([])
        }
      }
    }
  })
})

describe('the Planes of Water and Air', () => {
  it('air bubbles drift through the water, carrying the hero', () => {
    const g = newEngine()
    levelport(g, 'water')
    const L = g.level
    expect(L.special).toBe('water')
    const bubbles = L.flags.bubbles!
    expect(bubbles.length).toBeGreaterThan(3)
    // put the hero inside the first bubble
    const b = bubbles[0]
    let cell: [number, number] | null = null
    for (let i = 0; i < b.bm[0] && !cell; i++) for (let j = 0; j < b.bm[1]; j++) if (b.bm[j + 2] & (1 << i)) { cell = [b.x + i, b.y + j]; break }
    for (const m of monsterManager.getMonstersOnLevel(g.z)) monsterManager.destroyMonster(m.id)
    g.w.hero.player.position = { x: cell![0], y: cell![1] }
    expect(L.at(cell![0], cell![1]).typ).toBe(Terrain.AIR)
    const start = bubbles.map(bb => `${bb.x},${bb.y}`).join(' ')
    let heroMoved = false
    for (let i = 0; i < 10; i++) {
      const before = { ...g.heroPos }
      g.handleKey({ key: 's' })
      if (g.heroPos.x !== before.x || g.heroPos.y !== before.y) heroMoved = true
      // the hero stays in air
      expect(L.at(g.heroPos.x, g.heroPos.y).typ).toBe(Terrain.AIR)
    }
    expect(bubbles.map(bb => `${bb.x},${bb.y}`).join(' ')).not.toBe(start)
    expect(heroMoved || (b.dx === 0 && b.dy === 0)).toBe(true)
    // the magic portal on to the Astral Plane drifts along too, but stays
    expect([...L.traps.values()].filter(t => t.ttyp === TrapType.MAGIC_PORTAL).length).toBe(1)
  })

  it('clouds drift on the Plane of Air', () => {
    const g = newEngine()
    levelport(g, 'air')
    const L = g.level
    expect(L.flags.bubbles!.length).toBeGreaterThan(5)
    const start = L.flags.bubbles!.map(bb => `${bb.x},${bb.y}`).join(' ')
    for (let i = 0; i < 30; i++) g.handleKey({ key: 's' })
    expect(L.flags.bubbles!.map(bb => `${bb.x},${bb.y}`).join(' ')).not.toBe(start)
  })
})

describe('conflict, hallucination and vomiting', () => {
  const pm = (name: string) => MONSTER_LIST.findIndex(m => m.name === name)
  function clear(g: GameEngine): void {
    for (const m of monsterManager.getMonstersOnLevel(g.z)) monsterManager.destroyMonster(m.id)
    const { x, y } = g.heroPos
    for (let dx = -3; dx <= 3; dx++) for (let dy = -2; dy <= 2; dy++) {
      if (!g.level.isOk(x + dx, y + dy)) continue
      g.level.at(x + dx, y + dy).typ = Terrain.ROOM
      g.level.at(x + dx, y + dy).lit = true
    }
    g.updateVision()
  }

  it('a ring of conflict sets monsters on each other', () => {
    const g = newEngine()
    clear(g)
    const ring = g.w.hero.inv.addItem(g.newObject(ObjectType.RIN_CONFLICT, false))
    ring.cursed = false
    g.w.hero.inv.putOn(ring)
    expect(g.hasIntrinsic('conflict')).toBe(true)
    const { x, y } = g.heroPos
    const a = makemon(g.rng, pm('jackal'), x + 2, y, g.level, g.heroForMonsters(), g.w.turn)!
    const b = makemon(g.rng, pm('jackal'), x + 3, y, g.level, g.heroForMonsters(), g.w.turn)!
    a.currentHP = a.maxHP = b.currentHP = b.maxHP = 200
    g.w.hero.player.hitPoints = g.w.hero.player.maxHitPoints = 500
    for (let i = 0; i < 20; i++) {
      monsterManager.moveMonster(a.id, { x: x + 2, y, z: g.z })
      monsterManager.moveMonster(b.id, { x: x + 3, y, z: g.z })
      g.handleKey({ key: 's' })
    }
    expect(a.currentHP < 200 || b.currentHP < 200).toBe(true)
  })

  it('hallucination shows random monsters and names, then wears off', () => {
    const g = newEngine()
    clear(g)
    const p = g.w.hero.inv.addItem(g.newObject(ObjectType.POT_HALLUCINATION, false))
    p.cursed = p.blessed = false
    g.handleKey({ key: 'q' })
    g.handleKey({ key: p.invlet! })
    expect(history(g)).toMatch(/Oh wow! {2}Everything looks so cosmic!/)
    expect(g.hallucinating()).toBe(true)
    expect(g.getView().status!.conditions).toContain('Hallu')
    const mon = makemon(g.rng, pm('newt'), g.heroPos.x + 1, g.heroPos.y, g.level, g.heroForMonsters(), g.w.turn)!
    g.updateVision()
    const names = new Set<string>()
    for (let i = 0; i < 10; i++) names.add(g.monName(mon))
    expect(names.size).toBeGreaterThan(1)
    g.w.hero.timeouts.hallu = 1
    g.handleKey({ key: 's' })
    expect(history(g)).toMatch(/Everything looks SO boring now\./)
    expect(g.monName(mon)).toBe('the newt')
  })

  it('vomiting cures food poisoning', () => {
    const g = newEngine()
    clear(g)
    const t = g.w.hero.timeouts
    t.sick = 100
    t.sickVomitable = true
    g.makeVomiting(15)
    for (let i = 0; i < 20; i++) g.handleKey({ key: 's' })
    expect(history(g)).toMatch(/You are feeling mildly nauseated\./)
    expect(history(g)).toMatch(/You are about to vomit\./)
    expect(t.sick).toBe(0)
  })
})

describe('bones', () => {
  it('a dead hero leaves a level with a ghost and their things for a later game', () => {
    try { localStorage.removeItem('webhack-bones') } catch { /* no storage */ }
    // a normal-mode game dies on dungeon level 10
    const g = new GameEngine()
    g.newGame({ name: 'Ghosty', role: 'Valkyrie', race: 'Human', alignment: 'Neutral', mode: 'normal', seed: 61 })
    const g2 = newEngine(62)
    // a level where both games allow bones
    let depth = 6
    const ordinary = (e: GameEngine) => !Bones.noBonesLevel(e, { dnum: DungeonNum.DOOM, dlevel: depth }) && !specialAt(e.w.dungeon, { dnum: DungeonNum.DOOM, dlevel: depth })
    while (!ordinary(g) || !ordinary(g2)) depth++
    g.changeLevelTo(depth)
    const id = { ...g.w.uz }
    expect(id).toEqual({ dnum: DungeonNum.DOOM, dlevel: depth })
    const swords = g.w.hero.inv.getItems().filter(o => o.otyp === ObjectType.LONG_SWORD).length
    expect(swords).toBe(1)
    Bones.savebones(g, 'killed by a jackal')
    const saved = JSON.parse(localStorage.getItem('webhack-bones')!)
    expect(Object.keys(saved)).toContain(Bones.bonesName(g, id))
    // a new game builds that level and finds the bones
    g2.changeLevelTo(depth)
    expect(g2.w.uz).toEqual(id)
    expect(g2.level.flags.bones).toBe('Ghosty')
    const ghost = monsterManager.getMonstersOnLevel(g2.z).find(m => m.name === 'Ghosty')
    expect(ghost?.monsterClass.name).toBe('ghost')
    const objs = [...g2.level.objects.values()].flat()
    expect(objs.some(o => o.otyp === ObjectType.LONG_SWORD && !o.known)).toBe(true)
    // bones are used up
    expect(Object.keys(JSON.parse(localStorage.getItem('webhack-bones') ?? '{}'))).not.toContain(Bones.bonesName(g, id))
  })

  it('no bones on special levels without a bones id, the bottom level or shallow levels', () => {
    const g = newEngine()
    const castle = findSpecial(g.w.dungeon, 'castle')!
    expect(Bones.noBonesLevel(g, castle)).toBe(true)
    expect(Bones.noBonesLevel(g, { dnum: DungeonNum.SOKOBAN, dlevel: 2 })).toBe(true)
    expect(Bones.noBonesLevel(g, findSpecial(g.w.dungeon, 'oracle')!)).toBe(false)
  })
})

describe('monster item use (muse.c)', () => {
  const pm = (name: string) => MONSTER_LIST.findIndex(m => m.name === name)
  function setup(seed = 51) {
    const g = newEngine(seed)
    for (const m of monsterManager.getMonstersOnLevel(g.z)) monsterManager.destroyMonster(m.id)
    const { x, y } = g.heroPos
    for (let dx = -4; dx <= 4; dx++) for (let dy = -2; dy <= 2; dy++) {
      if (!g.level.isOk(x + dx, y + dy)) continue
      g.level.at(x + dx, y + dy).typ = Terrain.ROOM
      g.level.at(x + dx, y + dy).lit = true
      g.level.objects.delete(`${x + dx},${y + dy}`)
      g.level.traps.delete(`${x + dx},${y + dy}`)
    }
    g.updateVision()
    g.w.hero.player.hitPoints = g.w.hero.player.maxHitPoints = 500
    return g
  }
  const give = (g: GameEngine, mon: ReturnType<typeof makemon>, otyp: number) => {
    const o = g.newObject(otyp, false)
    o.cursed = false
    mon!.minvent = [...(mon!.minvent ?? []), o]
    return o
  }

  it('a monster thrusts its polearm from two squares away', () => {
    const g = setup()
    const { x, y } = g.heroPos
    const mon = makemon(g.rng, pm('hill orc'), x + 3, y, g.level, g.heroForMonsters(), g.w.turn, { noInventory: true, hostile: true })!
    const pole = give(g, mon, ObjectType.HALBERD)
    mon.mwOid = pole.oid
    let thrust = false
    for (let i = 0; i < 10 && !thrust; i++) {
      monsterManager.moveMonster(mon.id, { x: x + 3, y, z: g.z })
      mon.movePoints = 12
      g.handleKey({ key: 's' })
      thrust = /thrusts/.test(history(g))
    }
    expect(history(g)).toMatch(/The hill orc thrusts a halberd\./)
  })

  it('fire horns blow rays, unicorn horns cure, bullwhips disarm', () => {
    const g = setup()
    const { x, y } = g.heroPos
    const orc = makemon(g.rng, pm('hill orc'), x + 3, y, g.level, g.heroForMonsters(), g.w.turn, { noInventory: true, hostile: true })!
    const horn = give(g, orc, ObjectType.FIRE_HORN)
    horn.spe = 5
    for (let i = 0; i < 5 && !/plays/.test(history(g)); i++) {
      monsterManager.moveMonster(orc.id, { x: x + 3, y, z: g.z })
      g.handleKey({ key: 's' })
    }
    expect(history(g)).toMatch(/The hill orc plays a (fire )?horn!/)
    expect(horn.spe).toBeLessThan(5)
    monsterManager.destroyMonster(orc.id)

    // a confused monster with a unicorn horn steadies itself
    const gnome = makemon(g.rng, pm('gnome lord'), x + 2, y + 1, g.level, g.heroForMonsters(), g.w.turn, { noInventory: true, hostile: true })!
    give(g, gnome, ObjectType.UNICORN_HORN)
    gnome.confusedTimer = 20
    for (let i = 0; i < 5 && gnome.confusedTimer; i++) {
      gnome.movePoints = 12
      g.handleKey({ key: 's' })
    }
    expect(history(g)).toMatch(/uses a unicorn horn!/)
    expect(gnome.confusedTimer).toBe(0)
    monsterManager.destroyMonster(gnome.id)

    // a whip-wielder next to the hero may yank the hero's weapon away
    const wep = g.w.hero.inv.weapon!
    wep.cursed = false
    let gone = false
    for (let i = 0; i < 60 && !gone; i++) {
      const m = makemon(g.rng, pm('hill orc'), x + 1, y, g.level, g.heroForMonsters(), g.w.turn, { noInventory: true, hostile: true })!
      const whip = give(g, m, ObjectType.BULLWHIP)
      m.mwOid = whip.oid
      m.movePoints = 12
      g.handleKey({ key: 's' })
      gone = !g.w.hero.inv.weapon
      monsterManager.destroyMonster(m.id)
      g.w.hero.player.hitPoints = 500
    }
    expect(history(g)).toMatch(/flicks a bullwhip towards your hand!/)
    expect(gone).toBe(true)
  })

  it('a monster next to the hero reads a scroll of earth', () => {
    const g = setup()
    const { x, y } = g.heroPos
    const mon = makemon(g.rng, pm('hill orc'), x + 1, y, g.level, g.heroForMonsters(), g.w.turn, { noInventory: true, hostile: true })!
    give(g, mon, ObjectType.SCR_EARTH)
    mon.confusedTimer = 0
    mon.wornOids = []
    const helm = give(g, mon, ObjectType.DWARVISH_IRON_HELM)
    mon.wornOids.push(helm.oid)
    for (let i = 0; i < 5 && !/rumbles/.test(history(g)); i++) {
      monsterManager.moveMonster(mon.id, { x: x + 1, y, z: g.z })
      mon.movePoints = 12
      g.handleKey({ key: 's' })
    }
    expect(history(g)).toMatch(/reads a scroll (labeled|of earth)/)
    expect(history(g)).toMatch(/The ceiling rumbles above the hill orc!/)
    const boulders = [...g.level.objects.values()].flat().filter(o => o.otyp === ObjectType.BOULDER).length
    expect(boulders).toBeGreaterThan(3)
  })
})

describe('thrones and sinks', () => {
  function onFeature(typ: Terrain, seed = 51) {
    const g = newEngine(seed)
    for (const m of monsterManager.getMonstersOnLevel(g.z)) monsterManager.destroyMonster(m.id)
    const { x, y } = g.heroPos
    for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) {
      if (!g.level.isOk(x + dx, y + dy)) continue
      g.level.at(x + dx, y + dy).typ = Terrain.ROOM
      g.level.at(x + dx, y + dy).lit = true
      g.level.traps.delete(`${x + dx},${y + dy}`)
    }
    g.level.at(x, y).typ = typ
    g.updateVision()
    g.w.hero.player.hitPoints = g.w.hero.player.maxHitPoints = 500
    return g
  }

  it('sitting on a throne has its effects, and the throne may vanish', () => {
    const seen = new Set<string>()
    let vanished = false
    for (let seed = 1; seed <= 60; seed++) {
      const g = onFeature(Terrain.THRONE, seed)
      g.handleKey({ key: '#' })
      for (const ch of 'sit') g.handleKey({ key: ch })
      g.handleKey({ key: 'Enter' })
      // answer any prompt (a wish, a genocide) with Escape
      for (let i = 0; i < 3; i++) g.handleKey({ key: 'Escape' })
      const msgs = history(g)
      expect(msgs).toMatch(/You sit on the opulent throne\./)
      for (const m of ['out of place', 'electric shock', 'much, much better', 'no money|strange sensation', 'audience hath been summoned',
        'Imperious order', 'curse upon thee', 'vision becomes clear|image forms', 'wrenching sensation|threatened', 'granted an insight', 'pretzel'])
        if (new RegExp(m).test(msgs)) seen.add(m)
      if (/The throne vanishes in a puff of logic\./.test(msgs)) {
        vanished = true
        expect(g.level.at(g.heroPos.x, g.heroPos.y).typ).not.toBe(Terrain.THRONE)
      }
    }
    expect(seen.has('out of place')).toBe(true)
    expect(seen.size).toBeGreaterThan(4)
    expect(vanished).toBe(true)
  })

  it('kicking a throne can loosen gems or break it', () => {
    let loot = false
    for (let seed = 1; seed <= 40 && !loot; seed++) {
      const g = onFeature(Terrain.ROOM, seed)
      const { x, y } = g.heroPos
      g.level.at(x + 1, y).typ = Terrain.THRONE
      g.w.hero.luck = 3
      for (let i = 0; i < 5 && !loot; i++) {
        g.handleKey({ key: 'd', ctrl: true })
        g.handleKey({ key: 'l' })
        loot = /You kick loose some ornamental coins and gems!/.test(history(g))
      }
      if (loot) {
        expect(g.level.objectsAt(x + 1, y).some(o => o.otyp === ObjectType.GOLD_PIECE)).toBe(true)
        expect(g.level.at(x + 1, y).looted).toBe(1)
      }
    }
    expect(loot).toBe(true)
  })

  it('drinking from a sink, and dropping rings down the drain', () => {
    const g = onFeature(Terrain.SINK)
    let drinks = 0
    for (let i = 0; i < 30 && g.level.at(g.heroPos.x, g.heroPos.y).typ === Terrain.SINK; i++) {
      g.handleKey({ key: 'q' })
      g.handleKey({ key: 'y' })
      for (let j = 0; j < 3; j++) g.handleKey({ key: 'Escape' })
      drinks++
    }
    expect(drinks).toBeGreaterThan(0)
    expect(history(g)).toMatch(/sip of|ring in the sink|Eek!|liquid flows|backs up|pipes break|own will|tastes|toxic|clanking|snatches of song/)

    const g2 = onFeature(Terrain.SINK)
    const ring = g2.w.hero.inv.addItem(g2.newObject(ObjectType.RIN_SEARCHING, false))
    g2.handleKey({ key: 'd' })
    g2.handleKey({ key: ring.invlet! })
    expect(history(g2)).toMatch(/You drop .* down the drain\./)
    expect(history(g2)).toMatch(/got lost in the sink, but there it is!/)
    expect(g2.w.knowledge.isKnown(ObjectType.RIN_SEARCHING)).toBe(true)
    expect(g2.level.objectsAt(g2.heroPos.x, g2.heroPos.y)).toContain(ring)

    const ring2 = g2.w.hero.inv.addItem(g2.newObject(ObjectType.RIN_FIRE_RESISTANCE, false))
    g2.handleKey({ key: 'd' })
    g2.handleKey({ key: ring2.invlet! })
    expect(history(g2)).toMatch(/The hot water faucet flashes brightly for a moment\./)
    expect(g2.w.hero.inv.getItems()).not.toContain(ring2)
  })

  it('kicking a sink', () => {
    const results = new Set<string>()
    for (let seed = 1; seed <= 30; seed++) {
      const g = onFeature(Terrain.ROOM, seed)
      const { x, y } = g.heroPos
      g.level.at(x + 1, y).typ = Terrain.SINK
      for (let i = 0; i < 6; i++) {
        g.handleKey({ key: 'd', ctrl: true })
        g.handleKey({ key: 'l' })
      }
      const msgs = history(g)
      for (const m of ['Klunk!', 'black ooze', 'dish washer', 'Muddy waste', 'Ouch!']) if (msgs.includes(m)) results.add(m)
    }
    expect(results.has('Klunk!')).toBe(true)
    expect(results.size).toBeGreaterThan(2)
  })
})

describe('auto-save (checkpoint)', () => {
  /** saves are written in the background, so give a busy machine time to finish */
  const saveFlagBecomes = (expected: boolean) => vi.waitFor(async () => {
    const g = new GameEngine()
    await g.refreshSaveFlag()
    expect(g.getView().hasSavedGame).toBe(expected)
  }, { timeout: 4000, interval: 20 })

  it('saves as the game goes, restores where it left off, and is gone once the hero dies', async () => {
    try { localStorage.clear() } catch { /* no storage */ }
    const g = new GameEngine()
    g.newGame({ name: 'Saver', role: 'Valkyrie', race: 'Human', alignment: 'Neutral', mode: 'wizard', seed: 7 })
    // the first turn checkpoints the new level
    g.handleKey({ key: 's' })
    await saveFlagBecomes(true)
    // a sink's looted flags survive the save
    g.level.at(g.heroPos.x, g.heroPos.y).looted = 5
    for (let i = 0; i < 4; i++) g.handleKey({ key: 's' })
    g.checkpoint(true)
    const g2 = new GameEngine()
    expect(await g2.restoreSavedGame()).toBe(true)
    expect(g2.w.turn).toBe(g.w.turn)
    expect(g2.gameMode).toBe('wizard')
    expect(g2.level.at(g2.heroPos.x, g2.heroPos.y).looted).toBe(5)
    g2.handleKey({ key: 's' })
    expect(g2.w.turn).toBe(g.w.turn + 1)
    // the restored game checkpoints again on its next level change
    g2.changeLevelTo(2)
    g2.handleKey({ key: 's' })
    await saveFlagBecomes(true)
    // death deletes it, even with a checkpoint still being written
    g2.checkpoint()
    g2.gameMode = 'normal'
    g2.done('died', 'killed by a test')
    await new Promise(r => setTimeout(r, 50))
    await saveFlagBecomes(false)
  })

  it('the checkpoint option turns it off', async () => {
    try { localStorage.clear() } catch { /* no storage */ }
    const g = new GameEngine()
    g.newGame({ name: 'NoSave', role: 'Valkyrie', race: 'Human', alignment: 'Neutral', mode: 'normal', seed: 8 })
    g.setOption('checkpoint', false)
    g.handleKey({ key: 's' })
    g.checkpoint(true)
    await new Promise(r => setTimeout(r, 20))
    const g2 = new GameEngine()
    await g2.refreshSaveFlag()
    expect(g2.getView().hasSavedGame).toBe(false)
    g.setOption('checkpoint', true)
  })
})
