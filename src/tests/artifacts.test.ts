import { describe, it, expect } from 'vitest'
import { GameEngine } from '@/game/GameEngine'
import { Terrain } from '@/game/world/Level'
import { ObjectType, xname, doname, mksobj, mkobj } from '@/game/items/Items'
import { ObjectClass } from '@/types/objects'
import { ARTIFACTS, ART, SPFX, artifactHit, getArtifact, specApplies } from '@/game/items/Artifacts'
import * as Naming from '@/game/actions/NameActions'
import { dipfountain } from '@/game/actions/Fountains'
import { mixtype } from '@/game/actions/Dip'
import { makewish } from '@/game/actions/ItemActions'
import { monArtiTarget } from '@/game/combat/Melee'
import { makemon } from '@/game/monsters/MonsterGen'
import { monsterManager } from '@/systems/monsterManager'
import { MONSTER_LIST } from '@/data/monsters'
import type { PlayerRole, Alignment } from '@/types'

const pm = (name: string) => MONSTER_LIST.findIndex(m => m.name === name)

function newEngine(role: PlayerRole = 'Valkyrie', alignment: Alignment = 'Lawful', seed = 5, mode: 'normal' | 'wizard' = 'wizard'): GameEngine {
  const g = new GameEngine()
  g.newGame({ name: 'Tester', role, race: 'Human', alignment, mode, seed })
  for (const m of monsterManager.getMonstersOnLevel(g.z)) monsterManager.destroyMonster(m.id)
  return g
}

function type(g: GameEngine, text: string): void {
  for (const k of text) g.handleKey({ key: k })
  g.handleKey({ key: 'Enter' })
}

const messages = (g: GameEngine) => g.getView().messages.join(' ')

describe('artifact table', () => {
  it('has the 33 artifacts of artilist.h', () => {
    expect(ARTIFACTS.length - 1).toBe(33)
    const ex = ARTIFACTS[ART.EXCALIBUR]
    expect(ex.otyp).toBe(ObjectType.LONG_SWORD)
    expect(ex.spfx & SPFX.NOGEN).toBeTruthy()
    expect(ARTIFACTS[ART.STING].otyp).toBe(ObjectType.ELVEN_DAGGER)
    expect(ARTIFACTS[ART.EYE_OF_THE_AETHIOPICA].role).toBe('Wizard')
  })

  it('random weapons sometimes become artifacts, and never twice the same one', () => {
    const g = newEngine()
    const made: number[] = []
    for (let i = 0; i < 4000; i++) {
      const o = mkobj(g.ctxCreate(), ObjectClass.WEAPON_CLASS)
      if (o.oartifact) made.push(o.oartifact)
    }
    expect(made.length).toBeGreaterThan(0)
    expect(new Set(made).size).toBe(made.length)
    expect(made.every(m => !(ARTIFACTS[m].spfx & SPFX.NOGEN))).toBe(true)
  })
})

describe('naming', () => {
  it('naming an elven dagger Sting makes the artifact', () => {
    const g = newEngine()
    const dagger = g.newObject(ObjectType.ELVEN_DAGGER)
    dagger.quan = 1
    g.w.hero.inv.addItem(dagger)
    Naming.doOname(g, dagger)
    type(g, 'sting')
    expect(dagger.oartifact).toBe(ART.STING)
    expect(xname(dagger, g.w.knowledge)).toMatch(/named Sting$/)
    dagger.known = dagger.bknown = true
    expect(doname(dagger, g.w.knowledge)).toMatch(/^the (un)?cursed|^the blessed|^the [+-]/)
    expect(g.w.artifacts.discovered).toContain(ART.STING)
  })

  it('your hand slips naming a long sword Excalibur', () => {
    const g = newEngine()
    const sword = g.newObject(ObjectType.LONG_SWORD)
    g.w.hero.inv.addItem(sword)
    Naming.doOname(g, sword)
    type(g, 'Excalibur')
    expect(sword.oartifact).toBeFalsy()
    expect(sword.oname).not.toBe('Excalibur')
    expect(messages(g)).toMatch(/your hand slips/)
  })

  it('#call names an object type', () => {
    const g = newEngine()
    const pot = g.newObject(ObjectType.POT_SLEEPING)
    g.w.hero.inv.addItem(pot)
    Naming.docall(g, pot)
    type(g, 'snooze')
    expect(xname(pot, g.w.knowledge)).toBe('potion called snooze')
  })
})

describe('fountains and dipping', () => {
  it('a lawful hero of level 5 gets Excalibur from a fountain', () => {
    const g = newEngine('Valkyrie', 'Lawful', 7)
    g.w.hero.player.level = 5
    const sword = g.newObject(ObjectType.LONG_SWORD)
    sword.cursed = false
    g.w.hero.inv.addItem(sword)
    const { x, y } = g.heroPos
    for (let i = 0; i < 300 && !sword.oartifact; i++) {
      g.level.at(x, y).typ = Terrain.FOUNTAIN
      dipfountain(g, sword)
      for (const m of monsterManager.getMonstersOnLevel(g.z)) monsterManager.destroyMonster(m.id)
      g.w.hero.player.hitPoints = g.w.hero.player.maxHitPoints
    }
    expect(sword.oartifact).toBe(ART.EXCALIBUR)
    expect(sword.blessed).toBe(true)
    expect(sword.erodeproof).toBe(true)
    expect(g.level.at(x, y).typ).toBe(Terrain.ROOM)
  })

  it('holy water blesses what is dipped into it', () => {
    const g = newEngine()
    const dagger = g.newObject(ObjectType.DAGGER)
    dagger.blessed = dagger.cursed = false
    const water = g.newObject(ObjectType.POT_WATER)
    water.blessed = true
    water.cursed = false
    const d = g.w.hero.inv.addItem(dagger)
    const w = g.w.hero.inv.addItem(water)
    g.handleKey({ key: '#' })
    type(g, 'dip')
    g.handleKey({ key: d.invlet! })
    g.handleKey({ key: w.invlet! })
    expect(d.blessed).toBe(true)
    expect(messages(g)).toMatch(/softly glows with a light blue aura/)
    expect(g.w.hero.inv.getItems().includes(w)).toBe(false)
  })

  it('alchemy follows mixtype()', () => {
    const g = newEngine()
    const a = g.newObject(ObjectType.POT_HEALING)
    const b = g.newObject(ObjectType.POT_GAIN_LEVEL)
    expect(mixtype(g, a, b)).toBe(ObjectType.POT_EXTRA_HEALING)
    expect(mixtype(g, b, a)).toBe(ObjectType.POT_EXTRA_HEALING)
    const horn = g.newObject(ObjectType.UNICORN_HORN)
    expect(mixtype(g, horn, g.newObject(ObjectType.POT_SICKNESS))).toBe(ObjectType.POT_FRUIT_JUICE)
  })
})

describe('artifact combat and touching', () => {
  it('Fire Brand burns monsters that do not resist fire', () => {
    const g = newEngine()
    const brand = g.newObject(ObjectType.LONG_SWORD)
    brand.oartifact = ART.FIRE_BRAND
    const spot = g.nearbyFree(g.heroPos)!
    const jackal = makemon(g.rng, pm('jackal'), spot.x, spot.y, g.level, g.heroForMonsters(), g.w.turn)!
    const red = makemon(g.rng, pm('fire ant'), spot.x, spot.y, g.level, g.heroForMonsters(), g.w.turn)!
    const a = getArtifact(brand)!
    expect(specApplies(a, monArtiTarget(jackal), n => g.rng.rn2(n))).toBe(true)
    expect(specApplies(a, monArtiTarget(red), n => g.rng.rn2(n))).toBe(false)
    const lines: string[] = []
    const dmg = artifactHit(brand, monArtiTarget(jackal), 4, 10, {
      rng: g.rng, pline: s => lines.push(s), hittee: 'the jackal', attacker: 'You', youAttack: true, youDefend: false,
      visible: true, defenderHP: 3, defenderLevel: 0, defenderBig: false, defenderHasHead: true, defenderNonliving: false,
      defenderAmorphous: false, defenderName: 'jackal'
    })
    expect(dmg).toBe(8)
    expect(lines[0]).toBe('The fiery blade burns the jackal!')
  })

  it('Excalibur evades the grasp of a chaotic non-Knight', () => {
    const g = newEngine('Barbarian', 'Chaotic')
    const ex = g.newObject(ObjectType.LONG_SWORD)
    Naming.oname(g, ex, 'Excalibur')
    expect(ex.oartifact).toBe(ART.EXCALIBUR)
    g.w.hero.player.maxHitPoints = g.w.hero.player.hitPoints = 100
    const hp = g.w.hero.player.hitPoints
    expect(Naming.heroTouchArtifact(g, ex)).toBe(false)
    expect(messages(g)).toMatch(/blasted by .*power[\s\S]*evades your grasp/)
    expect(g.w.hero.player.hitPoints).toBeLessThan(hp)
  })

  it('carried artifacts confer their intrinsics', () => {
    const g = newEngine()
    const orb = g.newObject(ObjectType.CRYSTAL_BALL)
    Naming.oname(g, orb, 'The Orb of Detection')
    expect(g.hasIntrinsic('magic_resistance')).toBe(false)
    g.w.hero.inv.addItem(orb)
    expect(g.hasIntrinsic('magic_resistance')).toBe(true)
  })

  it('wishing for an artifact by name works in wizard mode', () => {
    const g = newEngine()
    makewish(g)
    type(g, 'Grayswandir')
    const gw = g.w.hero.inv.getItems().find(o => o.oartifact === ART.GRAYSWANDIR)
    expect(gw?.otyp).toBe(ObjectType.SILVER_SABER)
    // a second one can't be had
    makewish(g)
    type(g, 'silver saber named Grayswandir')
    expect(g.w.hero.inv.getItems().filter(o => o.oartifact === ART.GRAYSWANDIR).length).toBe(1)
  })

  it('artifact state survives save and restore', async () => {
    const g = newEngine()
    const s = mksobj(g.ctxCreate(), ObjectType.ELVEN_DAGGER)
    Naming.oname(g, s, 'Sting')
    g.w.hero.inv.addItem(s)
    g.w.knowledge.called.set(ObjectType.POT_SLEEPING, 'snooze')
    await g.saveAndExit()
    expect(await g.restoreSavedGame()).toBe(true)
    expect(g.w.artifacts.exist[ART.STING]).toBe(true)
    expect(g.w.hero.inv.getItems().some(o => o.oartifact === ART.STING)).toBe(true)
    expect(g.w.knowledge.calledName(ObjectType.POT_SLEEPING)).toBe('snooze')
  })
})
