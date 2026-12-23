import { describe, it, expect } from 'vitest'
import { GameEngine } from '@/game/GameEngine'
import { Terrain } from '@/game/world/Level'
import { ObjectType } from '@/game/items/Items'
import { SkillLevel, NetHackSkill as P } from '@/data/generated/nethackConstants'
import { monsterManager } from '@/systems/monsterManager'
import { MONSTER_LIST } from '@/data/monsters'
import { makemon } from '@/game/monsters/MonsterGen'
import { heroAttack, mattacku } from '@/game/combat/Melee'
import * as Steed from '@/game/monsters/Steed'
import * as Poly from '@/game/hero/Polyself'
import type { PlayerRole } from '@/types'

function newEngine(role: PlayerRole = 'Valkyrie', seed = 31): GameEngine {
  const g = new GameEngine()
  g.newGame({ name: 'Tester', role, race: 'Human', alignment: role === 'Valkyrie' || role === 'Healer' ? 'Neutral' : 'Lawful', mode: 'wizard', seed })
  for (const m of monsterManager.getMonstersOnLevel(g.z)) monsterManager.destroyMonster(m.id)
  return g
}
const history = (g: GameEngine) => [...g.w.messageHistory, ...g.getView().messages].join(' ')
const pm = (name: string) => MONSTER_LIST.findIndex(m => m.name === name)
function clearAround(g: GameEngine, r = 3): void {
  const { x, y } = g.heroPos
  for (let dx = -r; dx <= r; dx++) for (let dy = -1; dy <= 1; dy++) {
    if (!g.level.isOk(x + dx, y + dy)) continue
    g.level.at(x + dx, y + dy).typ = Terrain.ROOM
    g.level.objects.delete(`${x + dx},${y + dy}`)
    g.level.removeTrap(x + dx, y + dy)
  }
}

describe('two-weapon combat', () => {
  it('x readies a secondary weapon and X fights with both', () => {
    const g = newEngine('Valkyrie')
    const inv = g.w.hero.inv
    const dagger = inv.getItems().find(o => o.otyp === ObjectType.DAGGER)!
    const sword = inv.weapon!
    // wield the dagger, then equip the alternate sword: the two swap
    inv.wield(dagger)
    inv.setSwapWeapon(sword)
    expect(g.itemName(sword)).toMatch(/\(alternate weapon; not wielded\)/)
    g.inventoryAction('wield', [sword.oid])
    expect(inv.weapon).toBe(sword)
    expect(inv.swapWeapon).toBe(dagger)
    // a shield is in the way
    g.runCommand('twoweapon')
    expect(history(g)).toMatch(/You can't use two weapons while wearing a shield\./)
    const shield = inv.getItems().find(o => o.otyp === ObjectType.SMALL_SHIELD)!
    inv.takeOff(shield)
    g.runCommand('twoweapon')
    expect(history(g)).toMatch(/You begin two-weapon combat\./)
    expect(inv.twoweap).toBe(true)
    expect(g.itemName(dagger)).toMatch(/\(wielded in other hand\)/)
    // two swings at a monster
    clearAround(g)
    const mon = makemon(g.rng, pm('hill giant'), g.heroPos.x + 1, g.heroPos.y, g.level, g.heroForMonsters(), g.w.turn)!
    mon.currentHP = mon.maxHP = 500
    const before = g.w.messageHistory.length
    heroAttack(g, mon)
    const msgs = g.w.messageHistory.slice(before).join(' ')
    expect((msgs.match(/You (hit|miss) the hill giant/g) ?? []).length).toBe(2)
    expect(g.w.hero.skills[P.P_TWO_WEAPON_COMBAT].advance).toBeGreaterThanOrEqual(0)
    g.runCommand('twoweapon')
    expect(history(g)).toMatch(/You switch to your primary weapon\./)
  })

  it('readying an alternate weapon from the inventory menu lets an Archeologist two-weapon', () => {
    const g = newEngine('Archeologist')
    const inv = g.w.hero.inv
    const whip = inv.weapon!
    expect(whip.otyp).toBe(ObjectType.BULLWHIP)
    const dagger = inv.addItem(g.newObject(ObjectType.ORCISH_DAGGER, false))
    dagger.cursed = false
    // no alternate weapon yet: the left hand is empty
    g.runCommand('twoweapon')
    expect(history(g)).toMatch(/Your left hand is empty\./)
    const line = g.getView().inventory!.find(l => l.oid === dagger.oid)!
    expect(line.actions!.map(a => a.id)).toContain('ready')
    g.inventoryAction('ready', [dagger.oid])
    expect(inv.swapWeapon).toBe(dagger)
    expect(inv.weapon).toBe(whip)
    expect(g.itemName(dagger)).toMatch(/\(alternate weapon; not wielded\)/)
    g.runCommand('twoweapon')
    expect(history(g)).toMatch(/You begin two-weapon combat\./)
    expect(g.getView().twoWeapon).toBe(true)
    // readying a different alternate ends two-weapon combat
    const knife = inv.addItem(g.newObject(ObjectType.KNIFE, false))
    g.inventoryAction('ready', [knife.oid])
    expect(inv.twoweap).toBe(false)
    expect(inv.swapWeapon).toBe(knife)
  })

  it('roles without a second weapon attack can\'t', () => {
    const g = newEngine('Healer')
    const inv = g.w.hero.inv
    inv.setSwapWeapon(inv.addItem(g.newObject(ObjectType.SCALPEL, false)))
    g.runCommand('twoweapon')
    expect(history(g)).toMatch(/Healers aren't able to use two weapons at once\./)
  })
})

describe('riding', () => {
  it('kicking your steed makes it gallop; a lance jousts', () => {
    const g = newEngine('Knight')
    clearAround(g, 4)
    const pony = makemon(g.rng, pm('pony'), g.heroPos.x + 1, g.heroPos.y, g.level, g.heroForMonsters(), g.w.turn)!
    g.tamedog(pony, null)
    pony.mtame = 20
    const saddle = g.newObject(ObjectType.SADDLE, false)
    saddle.cursed = false
    ;(pony.minvent ??= []).push(saddle)
    pony.wornOids = [saddle.oid]
    g.w.hero.player.level = 10
    g.w.hero.player.hitPoints = g.w.hero.player.maxHitPoints = 200
    let mounted = false
    for (let i = 0; i < 20 && !mounted; i++) mounted = Steed.mountSteed(g, pony, false)
    expect(mounted).toBe(true)
    // Kick, mounted: kick the steed
    g.runExtended('kick')
    g.handleKey({ key: 'y' })
    expect(history(g)).toMatch(/You kick the saddled pony\.|You kick your pony\.|You kick the pony\./)
    expect(/gallops!/.test(history(g)) || g.w.hero.usteed === undefined).toBe(true)
    // jousting with the Knight's lance
    if (g.w.hero.usteed !== undefined) {
      const lance = g.w.hero.inv.getItems().find(o => o.otyp === ObjectType.LANCE)!
      g.w.hero.inv.wield(lance)
      g.w.hero.skills[P.P_LANCE].level = SkillLevel.P_EXPERT
      const target = makemon(g.rng, pm('hill giant'), g.heroPos.x + 1, g.heroPos.y, g.level, g.heroForMonsters(), g.w.turn)!
      target.currentHP = target.maxHP = 1000
      let jousted = false
      for (let i = 0; i < 40 && !jousted; i++) {
        monsterManager.moveMonster(target.id, { x: g.heroPos.x + 1, y: g.heroPos.y, z: g.z })
        heroAttack(g, target)
        jousted = /You joust the hill giant/.test(history(g))
      }
      expect(jousted).toBe(true)
    }
  })
})

describe('hiding and mimicking', () => {
  it('a piercer hides on the ceiling and drops on a monster', () => {
    const g = newEngine()
    clearAround(g)
    Poly.polymon(g, pm('rock piercer'))
    expect(g.w.hero.upolyd).toBe(pm('rock piercer'))
    g.runExtended('monster')
    expect(history(g)).toMatch(/You are now hiding on the ceiling\./)
    expect(g.w.hero.uundetected).toBe(true)
    const jackal = makemon(g.rng, pm('jackal'), g.heroPos.x + 1, g.heroPos.y, g.level, g.heroForMonsters(), g.w.turn)!
    mattacku(g, jackal)
    expect(history(g)).toMatch(/You fall from the ceiling!/)
    expect(g.w.hero.uundetected).toBe(false)
  })

  it('a mimic mimics a strange object until found out', () => {
    const g = newEngine()
    clearAround(g)
    Poly.polymon(g, pm('small mimic'))
    g.runExtended('monster')
    expect(history(g)).toMatch(/You are now mimicking a strange object\./)
    expect(g.getView().map[g.heroPos.y][g.heroPos.x].ch).toBe(']')
    const jackal = makemon(g.rng, pm('jackal'), g.heroPos.x + 1, g.heroPos.y, g.level, g.heroForMonsters(), g.w.turn)!
    mattacku(g, jackal)
    expect(history(g)).toMatch(/Wait, the jackal! {2}That's a small mimic named Tester!/)
    expect(g.w.hero.umimic).toBe(false)
  })
})
