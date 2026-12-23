import { describe, it, expect } from 'vitest'
import { GameEngine } from '@/game/GameEngine'
import { Terrain, RoomType } from '@/game/world/Level'
import * as Shops from '@/game/shops/Shops'
import { MonsterDisposition, MonsterAIState } from '@/types/gameMonster'
import { munstone } from '@/game/monsters/MonsterRanged'
import { ObjectType, objDef } from '@/game/items/Items'
import { MONSTER_LIST } from '@/data/monsters'
import { monsterManager } from '@/systems/monsterManager'
import { EquipmentSlot } from '@/types/inventory'
import * as Poly from '@/game/hero/Polyself'
import { makemon } from '@/game/monsters/MonsterGen'
import { buzz } from '@/game/monsters/MonsterRanged'
import { NetHackSkill, SkillLevel } from '@/data/generated/nethackConstants'
import { heroCombatStats } from '@/game/combat/Melee'
import * as Moon from '@/game/Moon'

const pm = (name: string) => MONSTER_LIST.findIndex(m => m.name === name)
const history = (g: GameEngine) => [...g.w.messageHistory, ...g.getView().messages].join(' ')

function newEngine(seed = 5): GameEngine {
  const g = new GameEngine()
  g.newGame({ name: 'Tester', role: 'Valkyrie', race: 'Human', alignment: 'Neutral', mode: 'wizard', seed })
  for (const m of monsterManager.getMonstersOnLevel(g.z)) monsterManager.destroyMonster(m.id)
  const { x, y } = g.heroPos
  for (let dx = -3; dx <= 3; dx++) for (let dy = -2; dy <= 2; dy++) {
    if (!g.level.isOk(x + dx, y + dy)) continue
    g.level.at(x + dx, y + dy).typ = Terrain.ROOM
    g.level.at(x + dx, y + dy).lit = true
    g.level.traps.delete(`${x + dx},${y + dy}`)
  }
  g.updateVision()
  return g
}
const place = (g: GameEngine, name: string, dx = 1, dy = 0) =>
  makemon(g.rng, pm(name), g.heroPos.x + dx, g.heroPos.y + dy, g.level, g.heroForMonsters(), g.w.turn, { noInventory: true, hostile: true })!

describe("the hero's polymorphed form", () => {
  it('a purple worm swallows and digests a monster whole', () => {
    const g = newEngine()
    Poly.polymon(g, pm('purple worm'))
    g.w.hero.hunger = 500
    let done = false
    for (let i = 0; i < 10 && !done; i++) {
      const mon = place(g, 'jackal')
      mon.currentHP = mon.maxHP = 100
      g.handleKey({ key: 'F' })
      g.handleKey({ key: 'l' })
      done = /You digest the jackal\./.test(history(g))
      if (monsterManager.getMonster(mon.id)) monsterManager.destroyMonster(mon.id)
    }
    expect(history(g)).toMatch(/You engulf the jackal!/)
    expect(done).toBe(true)
    expect(g.w.hero.hunger).toBeGreaterThan(500)
  })

  it('a dust vortex blinds what it engulfs and spits it out', () => {
    const g = newEngine()
    Poly.polymon(g, pm('dust vortex'))
    g.w.hero.hunger = 500
    const mon = place(g, 'hill orc')
    mon.currentHP = mon.maxHP = 200
    for (let i = 0; i < 10 && !/expel/.test(history(g)); i++) {
      g.handleKey({ key: 'F' })
      g.handleKey({ key: 'l' })
    }
    expect(history(g)).toMatch(/The hill orc can't see in there!/)
    expect(history(g)).toMatch(/You expel the hill orc!/)
    expect(mon.mcansee).toBe(false)
  })

  it('engulfing a cockatrice is fatal', () => {
    const g = newEngine()
    Poly.polymon(g, pm('purple worm'))
    g.w.hero.hunger = 500
    place(g, 'cockatrice')
    for (let i = 0; i < 10 && !g.isGameOver() && !/englut/.test(history(g)); i++) {
      g.handleKey({ key: 'F' })
      g.handleKey({ key: 'l' })
      g.handleKey({ key: 'y' })
    }
    expect(history(g)).toMatch(/You englut the cockatrice\./)
  })

  it('fire mends an iron golem; flames consume a paper golem', () => {
    const g = newEngine()
    Poly.polymon(g, pm('iron golem'))
    const h = g.w.hero
    expect(h.mhmax).toBe(80)
    h.mh = 20
    buzz(g, 1, 6, g.heroPos.x + 3, g.heroPos.y, -1, 0, false, null)
    expect(history(g)).toMatch(/Strangely, you feel better than before\./)
    expect(h.mh).toBeGreaterThan(20)

    const g2 = newEngine()
    Poly.polymon(g2, pm('paper golem'))
    const fire = place(g2, 'fire ant')
    for (let i = 0; i < 40 && g2.w.hero.upolyd !== undefined; i++) {
      monsterManager.moveMonster(fire.id, { x: g2.heroPos.x + 1, y: g2.heroPos.y, z: g2.z })
      g2.w.hero.player.hitPoints = 500
      g2.handleKey({ key: 's' })
    }
    expect(history(g2)).toMatch(/You go up in flames!/)
  })

  it('eats what its form can eat', () => {
    const g = newEngine()
    const h = g.w.hero
    Poly.polymon(g, pm('rust monster'))
    g.level.objects.delete(`${g.heroPos.x},${g.heroPos.y}`)
    const before = h.hunger
    const mace = h.inv.addItem(g.newObject(ObjectType.MACE, false))
    mace.cursed = false
    mace.erodeproof = false
    g.handleKey({ key: 'e' })
    g.handleKey({ key: mace.invlet! })
    expect(history(g)).toMatch(/This mace is delicious!/)
    expect(h.inv.getItems()).not.toContain(mace)
    expect(h.hunger).toBeGreaterThan(before)
    // a ghoul won't eat fruit
    const g2 = newEngine()
    Poly.polymon(g2, pm('ghoul'))
    const apple = g2.w.hero.inv.addItem(g2.newObject(ObjectType.APPLE, false))
    g2.handleKey({ key: 'e' })
    g2.handleKey({ key: apple.invlet! })
    expect(g2.w.hero.inv.getItems()).toContain(apple)
  })
})

describe('sliming', () => {
  it('a green slime turns you into one, step by step', () => {
    const g = newEngine()
    const h = g.w.hero
    h.player.hitPoints = h.player.maxHitPoints = 500
    const slime = place(g, 'green slime')
    for (let i = 0; i < 100 && !h.timeouts.slimed; i++) {
      monsterManager.moveMonster(slime.id, { x: g.heroPos.x + 1, y: g.heroPos.y, z: g.z })
      g.handleKey({ key: 's' })
    }
    expect(history(g)).toMatch(/You don't feel very well\./)
    monsterManager.destroyMonster(slime.id)
    expect(g.getView().status!.conditions).toContain('Slime')
    g.gameMode = 'normal'
    for (let i = 0; i < 12 && !g.isGameOver(); i++) g.handleKey({ key: 's' })
    const msgs = history(g)
    expect(msgs).toMatch(/You are turning a little green\./)
    expect(msgs).toMatch(/Your limbs are getting oozy\./)
    expect(msgs).toMatch(/You have become a green slime\./)
    expect(g.isGameOver()).toBe(true)
    expect(h.upolyd).toBe(pm('green slime'))
  })

  it('fire burns it away, and prayer cures it', () => {
    const g = newEngine()
    g.makeSlimed(10, null, 'turned into green slime')
    buzz(g, 1, 6, g.heroPos.x + 3, g.heroPos.y, -1, 0, false, null)
    expect(history(g)).toMatch(/The slime that covers you is burned away!/)
    expect(g.w.hero.timeouts.slimed).toBe(0)

    const g2 = newEngine()
    g2.makeSlimed(10, null)
    g2.w.hero.luck = 5
    g2.w.hero.ugangr = 0
    g2.w.hero.prayerTimeout = 0
    g2.handleKey({ key: '#' })
    for (const ch of 'pray') g2.handleKey({ key: ch })
    g2.handleKey({ key: 'Enter' })
    g2.handleKey({ key: 'y' })
    g2.handleKey({ key: 'n' })
    for (let i = 0; i < 5; i++) g2.handleKey({ key: 's' })
    expect(history(g2)).toMatch(/The slime disappears\./)
    expect(g2.w.hero.timeouts.slimed).toBe(0)
  })

  it('a ring of increase damage adds to melee damage', () => {
    const g = newEngine()
    const ring = g.w.hero.inv.addItem(g.newObject(ObjectType.RIN_INCREASE_DAMAGE, false))
    ring.spe = 5
    ring.cursed = false
    g.w.hero.inv.putOn(ring)
    expect(g.w.hero.inv.getEquipped(EquipmentSlot.LEFT_RING) ?? g.w.hero.inv.getEquipped(EquipmentSlot.RIGHT_RING)).toBe(ring)
    expect(heroCombatStats(g).daminc).toBe(5)
    expect(heroCombatStats(g).hitinc).toBe(0)
  })
})

describe('the remaining spells', () => {
  function caster(role = 'Wizard') {
    const g = new GameEngine()
    g.newGame({ name: 'Mage', role: role as 'Wizard', race: 'Human', alignment: role === 'Knight' ? 'Lawful' : 'Neutral', mode: 'wizard', seed: 9 })
    for (const m of monsterManager.getMonstersOnLevel(g.z)) monsterManager.destroyMonster(m.id)
    const { x, y } = g.heroPos
    for (let dx = -4; dx <= 4; dx++) for (let dy = -2; dy <= 2; dy++) {
      if (!g.level.isOk(x + dx, y + dy)) continue
      g.level.at(x + dx, y + dy).typ = Terrain.ROOM
      g.level.at(x + dx, y + dy).lit = true
      g.level.traps.delete(`${x + dx},${y + dy}`)
      g.level.objects.delete(`${x + dx},${y + dy}`)
    }
    g.updateVision()
    const p = g.w.hero.player
    p.attributes.intelligence = 18
    p.level = 20
    p.hitPoints = p.maxHitPoints = 500
    // a turn passes, so the welcome message is gone
    g.handleKey({ key: 's' })
    return g
  }
  function cast(g: GameEngine, otyp: number, ...keys: string[]): void {
    const h = g.w.hero
    h.spells = [{ otyp, know: 20000 }]
    const school = objDef(otyp).skill ?? NetHackSkill.P_ATTACK_SPELL
    if ((h.skills[school]?.level ?? 0) < SkillLevel.P_SKILLED) h.skills[school] = { level: SkillLevel.P_EXPERT, max: SkillLevel.P_EXPERT, advance: 0 }
    h.player.energy = h.player.maxEnergy = 500
    h.timeouts.confusion = 0
    g.handleKey({ key: 'Z' })
    g.handleKey({ key: 'a' })
    for (const k of keys) g.handleKey({ key: k })
  }
  const until = (n: number, f: () => boolean, step: () => void) => { for (let i = 0; i < n && !f(); i++) step() }

  it('a skilled fireball explodes where it is aimed', () => {
    const g = caster()
    g.w.hero.skills[NetHackSkill.P_ATTACK_SPELL] = { level: SkillLevel.P_SKILLED, max: SkillLevel.P_EXPERT, advance: 0 }
    const mon = place(g, 'hill orc', 3)
    mon.currentHP = mon.maxHP = 500
    until(10, () => /caught in the fireball/.test(history(g)), () => cast(g, ObjectType.SPE_FIREBALL, 'l', 'l', 'l', '.'))
    expect(history(g)).toMatch(/Where do you want to cast the spell\?/)
    expect(history(g)).toMatch(/The hill orc is caught in the fireball!/)
    expect(mon.currentHP).toBeLessThan(500)
  })

  it('drain life weakens a monster; stone to flesh softens boulders and cures stoning', () => {
    const g = caster()
    const mon = place(g, 'hill orc')
    mon.currentHP = mon.maxHP = 500
    const lvl = mon.level
    until(10, () => mon.level < lvl, () => cast(g, ObjectType.SPE_DRAIN_LIFE, 'l'))
    expect(history(g)).toMatch(/The hill orc suddenly seems weaker!/)
    monsterManager.destroyMonster(mon.id)

    const boulder = g.newObject(ObjectType.BOULDER, false)
    g.level.placeObject(boulder, g.heroPos.x + 1, g.heroPos.y)
    until(10, () => boulder.otyp !== ObjectType.BOULDER, () => cast(g, ObjectType.SPE_STONE_TO_FLESH, 'l'))
    expect(boulder.otyp).toBe(ObjectType.HUGE_CHUNK_OF_MEAT)
    expect(history(g)).toMatch(/You smell (the odor of meat|a delicious smell)\./)

    g.w.hero.timeouts.stoned = 4
    until(10, () => !g.w.hero.timeouts.stoned, () => cast(g, ObjectType.SPE_STONE_TO_FLESH, '.'))
    expect(g.w.hero.timeouts.stoned).toBe(0)
  })

  it('create familiar, levitation and restore ability', () => {
    const g = caster()
    until(10, () => monsterManager.getMonstersOnLevel(g.z).some(m => m.mtame && !m.name), () => {
      for (const m of monsterManager.getMonstersOnLevel(g.z)) monsterManager.destroyMonster(m.id)
      cast(g, ObjectType.SPE_CREATE_FAMILIAR)
    })
    expect(history(g)).not.toMatch(/nothing available for a familiar/)
    expect(monsterManager.getMonstersOnLevel(g.z).some(m => m.mtame)).toBe(true)

    until(10, () => g.w.hero.timeouts.levitation > 0, () => cast(g, ObjectType.SPE_LEVITATION))
    expect(history(g)).toMatch(/You start to float in the air!/)

    const p = g.w.hero.player
    const str = p.attributes.strength
    g.adjAttrib('strength', -3)
    expect(p.attributes.strength).toBe(str - 3)
    until(10, () => p.attributes.strength === str, () => cast(g, ObjectType.SPE_RESTORE_ABILITY))
    expect(history(g)).toMatch(/Wow! {2}This makes you feel (good|great)!/)
    expect(p.attributes.strength).toBe(str)
  })

  it('jumping: the Knight leaps like the chess piece, the spell goes further', () => {
    const g = caster('Knight')
    const h = g.w.hero
    h.hunger = 900
    const start = { ...g.heroPos }
    g.handleKey({ key: '#' })
    for (const ch of 'jump') g.handleKey({ key: ch })
    g.handleKey({ key: 'Enter' })
    for (const k of ['l', 'l', 'l', '.']) g.handleKey({ key: k })
    expect(history(g)).toMatch(/Illegal move!/)
    expect(g.heroPos).toEqual(start)
    g.handleKey({ key: '#' })
    for (const ch of 'jump') g.handleKey({ key: ch })
    g.handleKey({ key: 'Enter' })
    for (const k of ['l', 'l', 'j', '.']) g.handleKey({ key: k })
    expect(g.heroPos).toEqual({ x: start.x + 2, y: start.y + 1 })

    const g2 = caster()
    const s2 = { ...g2.heroPos }
    until(10, () => g2.heroPos.x !== s2.x, () => cast(g2, ObjectType.SPE_JUMPING, 'l', 'l', 'l', '.'))
    expect(g2.heroPos.x).toBe(s2.x + 3)
  })
})

describe('exercise, luckstones and the moon', () => {
  it('exercise raises an attribute, abuse lowers it', () => {
    const g = newEngine()
    const h = g.w.hero
    h.player.attributes.wisdom = 10
    h.aexe = { wisdom: 50 }
    h.nextAttribCheck = g.w.turn + 1
    for (let i = 0; i < 3; i++) g.handleKey({ key: 's' })
    expect(history(g)).toMatch(/You must have been very observant\./)
    expect(h.player.attributes.wisdom).toBe(11)
    h.player.attributes.dexterity = 12
    h.aexe = { dexterity: -50 }
    h.nextAttribCheck = g.w.turn + 1
    for (let i = 0; i < 3; i++) g.handleKey({ key: 's' })
    expect(history(g)).toMatch(/You haven't been working on reflexes lately\./)
    expect(h.player.attributes.dexterity).toBe(11)
    // fighting exercises strength (harder the stronger you are)
    h.player.attributes.strength = 8
    const before = h.aexe.strength ?? 0
    const mon = place(g, 'jackal')
    mon.currentHP = mon.maxHP = 500
    for (let i = 0; i < 20; i++) { g.handleKey({ key: 'F' }); g.handleKey({ key: 'l' }) }
    expect(h.aexe.strength ?? 0).toBeGreaterThan(before)
  })

  it("a luckstone adds ±3 and keeps luck from timing out", () => {
    const g = newEngine()
    const h = g.w.hero
    h.luck = 2
    g.moonphase = 2
    g.friday13 = false
    expect(g.luckTotal()).toBe(2)
    const stone = h.inv.addItem(g.newObject(ObjectType.LUCKSTONE, false))
    stone.blessed = true
    stone.cursed = false
    expect(g.luckTotal()).toBe(5)
    stone.blessed = false
    stone.cursed = true
    expect(g.luckTotal()).toBe(-1)
    // a blessed stone keeps good luck from timing out; without one it fades
    stone.cursed = false
    stone.blessed = true
    while (g.w.turn % 600 !== 599) g.w.turn++
    g.handleKey({ key: 's' })
    expect(h.luck).toBe(2)
    h.inv.removeItem(stone)
    while (g.w.turn % 600 !== 599) g.w.turn++
    g.handleKey({ key: 's' })
    expect(h.luck).toBe(1)
  })

  it('the moon and Friday the 13th', () => {
    expect(Moon.friday13th(new Date(2026, 1, 13))).toBe(true)
    expect(Moon.friday13th(new Date(2026, 1, 14))).toBe(false)
    const phases = new Set<number>()
    for (let d = 0; d < 30; d++) phases.add(Moon.phaseOfTheMoon(new Date(2026, 0, 1 + d)))
    expect(phases.size).toBe(8)
    // at full moon, luck times out to +1 instead of 0
    const g = newEngine()
    g.moonphase = Moon.FULL_MOON
    g.friday13 = false
    g.w.hero.luck = 0
    while (g.w.turn % 600 !== 599) g.w.turn++
    g.handleKey({ key: 's' })
    expect(g.w.hero.luck).toBe(1)
  })
})

describe('hunger', () => {
  it('being Weak costs a point of strength until you eat', () => {
    const g = newEngine()
    const h = g.w.hero
    h.player.attributes.strength = 16
    h.hunger = 52
    for (let i = 0; i < 5 && h.uhs < 3; i++) g.handleKey({ key: 's' })
    expect(history(g)).toMatch(/You (are beginning to )?feel weak|Valkyrie needs food, badly!/)
    expect(h.player.attributes.strength).toBe(15)
    h.hunger = 900
    g.newuhs(false)
    expect(h.player.attributes.strength).toBe(16)
  })
})

describe('shop details', () => {
  function findShop(): { g: GameEngine; room: number } {
    for (let seed = 1; seed < 80; seed++) {
      const g = new GameEngine()
      g.newGame({ name: 'Tester', role: 'Valkyrie', race: 'Human', alignment: 'Neutral', mode: 'wizard', seed })
      for (let d = 2; d <= 7; d++) {
        g.changeLevelTo(d)
        const room = g.level.rooms.findIndex(r => r.rtype >= RoomType.SHOPBASE)
        if (room >= 0 && Shops.shopkeeperOf(g, g.level, room)) return { g, room }
      }
    }
    throw new Error('no shop found')
  }
  function inside(g: GameEngine, room: number) {
    const L = g.level
    const r = L.rooms[room]
    const shk = Shops.shopkeeperOf(g, L, room)!
    for (const m of monsterManager.getMonstersOnLevel(g.z)) if (m !== shk) monsterManager.destroyMonster(m.id)
    // a square by the west wall, away from the door and the shopkeeper
    for (let y = r.ly; y <= r.hy; y++) {
      const wall = L.at(r.lx - 1, y)
      if (wall.typ === Terrain.DOOR || (shk.position.x === r.lx && shk.position.y === y)) continue
      g.w.hero.player.position = { x: r.lx, y }
      g.updateVision()
      return { L, r, shk, y }
    }
    throw new Error('no spot')
  }
  const rich = (g: GameEngine) => {
    const gold = g.newObject(ObjectType.GOLD_PIECE, false)
    gold.quan = 100000
    g.w.hero.inv.addItem(gold)
  }

  it('zapping an unpaid wand costs a usage fee', () => {
    const { g, room } = findShop()
    const { shk } = inside(g, room)
    const wand = g.w.hero.inv.addItem(g.newObject(ObjectType.WAN_STRIKING, false))
    wand.spe = 5
    wand.unpaid = true
    shk.isshk!.bill.push({ oid: wand.oid, price: 100, quan: 1 })
    const before = shk.isshk!.debit
    g.handleKey({ key: 'z' })
    g.handleKey({ key: wand.invlet! })
    g.handleKey({ key: 'k' })
    expect(history(g)).toMatch(/Usage fee, \d+ zorkmids?\./)
    expect(shk.isshk!.debit).toBeGreaterThan(before)
  })

  it('digging through a shop wall: pay for the damage, and the shopkeeper repairs it', () => {
    const { g, room } = findShop()
    const { L, r, shk, y } = inside(g, room)
    rich(g)
    const wand = g.w.hero.inv.addItem(g.newObject(ObjectType.WAN_DIGGING, false))
    wand.spe = 5
    const wallTyp = L.at(r.lx - 1, y).typ
    g.handleKey({ key: 'z' })
    g.handleKey({ key: wand.invlet! })
    g.handleKey({ key: 'h' })
    expect(L.at(r.lx - 1, y).typ).toBe(Terrain.DOOR)
    expect(g.getView().prompt ?? '').toMatch(/You did \d+ zorkmids? worth of damage!/)
    g.handleKey({ key: 'y' })
    expect(history(g)).toMatch(/Mollified, .* accepts your restitution\./)
    expect(shk.disposition).not.toBe(MonsterDisposition.HOSTILE)
    for (let i = 0; i < 12 && L.at(r.lx - 1, y).typ !== wallTyp; i++) g.handleKey({ key: 's' })
    expect(L.at(r.lx - 1, y).typ).toBe(wallTyp)
    expect(history(g)).toMatch(/Suddenly, a section of wall closes up!/)
  })

  it('falling through a hole you dug, the shopkeeper grabs your pack', () => {
    const { g, room } = findShop()
    const { shk } = inside(g, room)
    const h = g.w.hero
    const thing = h.inv.addItem(g.newObject(ObjectType.APPLE, false))
    thing.unpaid = true
    shk.isshk!.bill.push({ oid: thing.oid, price: 7, quan: 1 })
    Shops.shopdig(g, true)
    expect(history(g)).toMatch(/grabs your backpack!/)
    expect(h.inv.getItems()).not.toContain(thing)
    expect(shk.minvent).toContain(thing)
    expect(shk.isshk!.bill.length).toBe(0)
  })
})

describe('infravision, telepathy, warning and monster detection', () => {
  function dark(race: string, role = 'Wizard') {
    const g = new GameEngine()
    g.newGame({ name: 'Seer', role: role as 'Wizard', race: race as 'Elf', alignment: race === 'Elf' ? 'Chaotic' : race === 'Dwarf' ? 'Lawful' : 'Neutral', mode: 'wizard', seed: 12 })
    for (const m of monsterManager.getMonstersOnLevel(g.z)) monsterManager.destroyMonster(m.id)
    const { x, y } = g.heroPos
    for (let dx = -6; dx <= 6; dx++) for (let dy = -2; dy <= 2; dy++) {
      if (!g.level.isOk(x + dx, y + dy)) continue
      g.level.at(x + dx, y + dy).typ = Terrain.ROOM
      g.level.at(x + dx, y + dy).lit = false
      g.level.traps.delete(`${x + dx},${y + dy}`)
      g.level.objects.delete(`${x + dx},${y + dy}`)
    }
    g.updateVision()
    return g
  }
  // the side of the hero with room on the map
  const side = (g: GameEngine) => (g.heroPos.x > 40 ? -1 : 1)
  const glyphAt = (g: GameEngine, x: number, y: number) => g.getView().map[y][x].ch

  it('infravision shows warm monsters in the dark', () => {
    const elf = dark('Elf')
    const jackal = place(elf, 'jackal', 4 * side(elf))
    elf.updateVision()
    expect(elf.canSeeMonster(jackal)).toBe(true)
    expect(glyphAt(elf, jackal.position.x, jackal.position.y)).toBe('d')
    const human = dark('Human')
    const j2 = place(human, 'jackal', 4 * side(human))
    human.updateVision()
    expect(human.canSeeMonster(j2)).toBe(false)
    expect(glyphAt(human, j2.position.x, j2.position.y)).not.toBe('d')
  })

  it('telepathy: the blind sense minds; a helm of telepathy senses them nearby', () => {
    const g = dark('Human')
    const h = g.w.hero
    h.player.intrinsics.add('telepathy')
    const orc = place(g, 'hill orc', 5 * side(g))
    const zombie = place(g, 'kobold zombie', 3 * side(g), 1)
    h.timeouts.blind = 50
    g.updateVision()
    expect(g.senseMonster(orc)).toBe(true)
    expect(g.senseMonster(zombie)).toBe(false)
    expect(glyphAt(g, orc.position.x, orc.position.y)).toBe('o')
    h.timeouts.blind = 0
    h.player.intrinsics.delete('telepathy')
    g.updateVision()
    expect(g.senseMonster(orc)).toBe(false)
    const helm = h.inv.addItem(g.newObject(ObjectType.HELM_OF_TELEPATHY, false))
    helm.cursed = false
    h.inv.wear(helm)
    expect(g.senseMonster(orc)).toBe(true)
  })

  it('warning shows a number for a dangerous unseen monster', () => {
    const g = dark('Human', 'Valkyrie')
    g.w.hero.player.intrinsics.add('warning')
    const troll = place(g, 'troll', 5 * side(g))
    g.updateVision()
    expect(g.canSpotMonster(troll)).toBe(false)
    expect(glyphAt(g, troll.position.x, troll.position.y)).toBe(String(Math.min(5, Math.floor(troll.level / 4))))
  })

  it('monster detection shows every monster until the next key; blessed, for a while', () => {
    const g = dark('Human')
    const far = place(g, 'hill orc', 6 * side(g))
    const p = g.w.hero.inv.addItem(g.newObject(ObjectType.POT_MONSTER_DETECTION, false))
    p.blessed = p.cursed = false
    g.handleKey({ key: 'q' })
    g.handleKey({ key: p.invlet! })
    expect(history(g)).toMatch(/You sense the presence of monsters\./)
    expect(glyphAt(g, far.position.x, far.position.y)).toBe('o')
    g.handleKey({ key: 's' })
    expect(g.canSpotMonster(far)).toBe(false)
    const b = g.w.hero.inv.addItem(g.newObject(ObjectType.POT_MONSTER_DETECTION, false))
    b.blessed = true
    b.cursed = false
    g.handleKey({ key: 'q' })
    g.handleKey({ key: b.invlet! })
    g.handleKey({ key: 's' })
    expect(g.w.hero.timeouts.detectMonsters).toBeGreaterThan(0)
    expect(g.canSpotMonster(far)).toBe(true)
  })
})

describe('mirrors, bugles and lizard corpses', () => {
  const give = (g: GameEngine, mon: NonNullable<ReturnType<typeof makemon>>, otyp: number, corpse?: string) => {
    const o = g.newObject(otyp, false)
    o.cursed = false
    if (corpse) o.corpsenm = pm(corpse)
    mon.minvent = [...(mon.minvent ?? []), o]
    return o
  }
  function applyMirror(g: GameEngine, dir: string) {
    const h = g.w.hero
    let m = h.inv.getItems().find(o => o.otyp === ObjectType.MIRROR)
    if (!m) {
      m = h.inv.addItem(g.newObject(ObjectType.MIRROR, false))
      m.cursed = false
    }
    g.handleKey({ key: 'a' })
    g.handleKey({ key: m.invlet! })
    g.handleKey({ key: dir })
    return m
  }

  it('a mirror: your own face, a frozen floating eye, a nymph takes it', () => {
    const g = newEngine()
    g.w.hero.player.attributes.charisma = 10
    applyMirror(g, '.')
    expect(history(g)).toMatch(/You look as ugly as ever\./)
    const eye = place(g, 'floating eye')
    eye.aiState = MonsterAIState.WANDERING
    applyMirror(g, 'l')
    expect(history(g)).toMatch(/The floating eye is frozen by its reflection\./)
    expect(eye.frozenTimer).toBeGreaterThan(0)
    monsterManager.destroyMonster(eye.id)
    const nymph = place(g, 'water nymph')
    const mirror = applyMirror(g, 'l')
    if (/admires herself/.test(history(g))) {
      expect(history(g)).toMatch(/She takes it!/)
      expect(nymph.minvent).toContain(mirror)
    } else expect(history(g)).toMatch(/too tired|can't see/)
  })

  it('a confused monster eats a lizard corpse; a stoning one is saved by it', () => {
    const g = newEngine()
    const orc = place(g, 'hill orc', 2)
    give(g, orc, ObjectType.CORPSE, 'lizard')
    orc.confusedTimer = 30
    for (let i = 0; i < 5 && orc.confusedTimer; i++) {
      orc.movePoints = 12
      g.handleKey({ key: 's' })
    }
    expect(history(g)).toMatch(/The hill orc eats a lizard corpse\./)
    expect(history(g)).toMatch(/The hill orc seems steadier now\./)
    expect(orc.confusedTimer).toBe(0)
    give(g, orc, ObjectType.CORPSE, 'lizard')
    orc.movePoints = 12
    expect(munstone(g, orc)).toBe(true)
    expect(history(g)).toMatch(/The hill orc seems limber!/)
    expect(munstone(g, orc)).toBe(false)
  })

  it('a hurt soldier blows reveille for its sleeping comrades', () => {
    const g = newEngine()
    const s1 = place(g, 'soldier', 3)
    const s2 = place(g, 'soldier', 3, 1)
    s2.aiState = MonsterAIState.SLEEPING
    give(g, s1, ObjectType.BUGLE)
    s1.maxHP = 60
    s1.currentHP = 5
    for (let i = 0; i < 5 && s2.aiState === MonsterAIState.SLEEPING; i++) {
      s1.movePoints = 12
      g.handleKey({ key: 's' })
    }
    expect(history(g)).toMatch(/The soldier plays a bugle!|You hear a bugle playing reveille!/)
    expect(s2.aiState).not.toBe(MonsterAIState.SLEEPING)
  })
})
