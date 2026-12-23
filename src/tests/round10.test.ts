import { describe, it, expect } from 'vitest'
import { GameEngine } from '@/game/GameEngine'
import { Terrain } from '@/game/world/Level'
import { ObjectType } from '@/game/items/Items'
import { MONSTER_LIST } from '@/data/monsters'
import { monsterManager } from '@/systems/monsterManager'
import { makemon } from '@/game/monsters/MonsterGen'
import { doStorms } from '@/game/world/Bubbles'
import { SkillLevel, NetHackSkill } from '@/data/generated/nethackConstants'

const O = ObjectType
const pm = (name: string) => MONSTER_LIST.findIndex(m => m.name === name)
const history = (g: GameEngine) => [...g.w.messageHistory, ...g.getView().messages].join(' ')

function newEngine(role = 'Valkyrie', seed = 17): GameEngine {
  const g = new GameEngine()
  g.newGame({ name: 'Tester', role: role as 'Valkyrie', race: 'Human', alignment: 'Neutral', mode: 'wizard', seed })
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
  g.w.hero.player.hitPoints = g.w.hero.player.maxHitPoints = 500
  return g
}
const side = (g: GameEngine) => (g.heroPos.x > 40 ? -1 : 1)
const dirKey = (g: GameEngine) => (side(g) > 0 ? 'l' : 'h')
const place = (g: GameEngine, name: string, dx = 1, dy = 0) =>
  makemon(g.rng, pm(name), g.heroPos.x + dx * side(g), g.heroPos.y + dy, g.level, g.heroForMonsters(), g.w.turn, { noInventory: true, hostile: true })!
const give = (g: GameEngine, otyp: number) => {
  const o = g.w.hero.inv.addItem(g.newObject(otyp, false))
  o.cursed = false
  return o
}

describe('polearms and bullwhips', () => {
  it('a polearm hits a monster two squares away, not one', () => {
    const g = newEngine()
    const shield = g.w.hero.inv.getItems().find(o => g.w.hero.inv.isWorn(o) && o.otyp === O.SMALL_SHIELD)
    if (shield) g.w.hero.inv.takeOff(shield)
    const pole = give(g, O.GLAIVE)
    g.w.hero.skills[NetHackSkill.P_POLEARMS] = { ...(g.w.hero.skills[NetHackSkill.P_POLEARMS] ?? { advance: 0, maxLevel: SkillLevel.P_EXPERT }), level: SkillLevel.P_BASIC }
    const orc = place(g, 'hill orc', 2)
    orc.currentHP = orc.maxHP = 300
    for (let i = 0; i < 30 && orc.currentHP === 300; i++) {
      orc.frozenTimer = 5
      g.handleKey({ key: 'a' })
      g.handleKey({ key: pole.invlet! })
      g.handleKey({ key: dirKey(g) })
      g.handleKey({ key: dirKey(g) })
      g.handleKey({ key: '.' })
      g.w.hero.player.hitPoints = 500
    }
    expect(history(g)).toMatch(/You now wield an? .*\./)
    expect(orc.currentHP).toBeLessThan(300)
    // too close
    g.handleKey({ key: 'a' })
    g.handleKey({ key: pole.invlet! })
    g.handleKey({ key: dirKey(g) })
    g.handleKey({ key: '.' })
    expect(history(g)).toMatch(/Too close!/)
  })

  it('a bullwhip can yank the weapon from a monster', () => {
    const g = newEngine('Archeologist')
    const h = g.w.hero
    h.player.attributes.dexterity = 18
    const whip = h.inv.getItems().find(o => o.otyp === O.BULLWHIP) ?? give(g, O.BULLWHIP)
    const orc = place(g, 'hill orc')
    const sword = g.newObject(O.LONG_SWORD, false)
    sword.cursed = false
    orc.minvent = [sword]
    orc.mwOid = sword.oid
    for (let i = 0; i < 30 && orc.mwOid; i++) {
      orc.currentHP = orc.maxHP = 300
      g.handleKey({ key: 'a' })
      g.handleKey({ key: whip.invlet! })
      g.handleKey({ key: dirKey(g) })
      h.player.hitPoints = 500
    }
    expect(history(g)).toMatch(/You wrap your bullwhip around the hill orc's long sword\./)
    expect(history(g)).toMatch(/You (yank|snatch)/)
    expect(orc.mwOid).toBeUndefined()
  })

  it('a bullwhip pulls you out of a pit by a boulder', () => {
    const g = newEngine('Archeologist')
    const h = g.w.hero
    h.player.attributes.dexterity = 18
    const whip = h.inv.getItems().find(o => o.otyp === O.BULLWHIP) ?? give(g, O.BULLWHIP)
    const spot = { x: g.heroPos.x + side(g), y: g.heroPos.y }
    g.level.placeObject(g.newObject(O.BOULDER, false), spot.x, spot.y)
    for (let i = 0; i < 20 && !/yank yourself out/.test(history(g)); i++) {
      h.utrap = 5
      h.utraptype = 'pit'
      g.handleKey({ key: 'a' })
      g.handleKey({ key: whip.invlet! })
      g.handleKey({ key: dirKey(g) })
    }
    expect(history(g)).toMatch(/You wrap your bullwhip around a boulder\./)
    expect(history(g)).toMatch(/You yank yourself out of the pit!/)
  })
})

describe('the Plane of Air', () => {
  it('thunderstorms rumble, and deafen you inside a cloud', () => {
    const g = newEngine()
    g.level.special = 'air'
    for (let x = 1; x < 79; x++) g.level.at(x, 1).typ = Terrain.CLOUD
    for (let i = 0; i < 200 && !/rumbling noise/.test(history(g)); i++) doStorms(g)
    expect(history(g)).toMatch(/You hear a rumbling noise\./)
    g.level.at(g.heroPos.x, g.heroPos.y).typ = Terrain.CLOUD
    for (let i = 0; i < 200 && !/Kaboom/.test(history(g)); i++) doStorms(g)
    expect(history(g)).toMatch(/Kaboom!!! {2}Boom!! {2}Boom!!/)
    expect(g.w.hero.timeouts.deaf).toBeGreaterThan(0)
  })
})
