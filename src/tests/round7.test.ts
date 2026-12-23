import { describe, it, expect } from 'vitest'
import { GameEngine } from '@/game/GameEngine'
import { Terrain, TrapType } from '@/game/world/Level'
import { ObjectType, type ItemInstance } from '@/game/items/Items'
import { MONSTER_LIST } from '@/data/monsters'
import { monsterManager } from '@/systems/monsterManager'
import { makemon } from '@/game/monsters/MonsterGen'
import { mThrow } from '@/game/monsters/MonsterRanged'
import { selectRwep } from '@/game/monsters/MonsterItems'
import { mattacku } from '@/game/combat/Melee'

const O = ObjectType
const pm = (name: string) => MONSTER_LIST.findIndex(m => m.name === name)
const history = (g: GameEngine) => [...g.w.messageHistory, ...g.getView().messages].join(' ')

function newEngine(role = 'Valkyrie', seed = 7): GameEngine {
  const g = new GameEngine()
  g.newGame({ name: 'Tester', role: role as 'Valkyrie', race: 'Human', alignment: 'Neutral', mode: 'wizard', seed })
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
  g.w.hero.player.hitPoints = g.w.hero.player.maxHitPoints = 500
  return g
}
const side = (g: GameEngine) => (g.heroPos.x > 40 ? -1 : 1)
const place = (g: GameEngine, name: string, dx = 1, dy = 0) =>
  makemon(g.rng, pm(name), g.heroPos.x + dx * side(g), g.heroPos.y + dy, g.level, g.heroForMonsters(), g.w.turn, { noInventory: true, hostile: true })!
const give = (g: GameEngine, otyp: number, how: 'blessed' | 'uncursed' | 'cursed' = 'uncursed') => {
  const o = g.w.hero.inv.addItem(g.newObject(otyp, false))
  o.blessed = how === 'blessed'
  o.cursed = how === 'cursed'
  return o
}
const quaff = (g: GameEngine, otyp: number, how: 'blessed' | 'uncursed' | 'cursed' = 'uncursed') => {
  const o = give(g, otyp, how)
  g.handleKey({ key: 'q' })
  g.handleKey({ key: o.invlet! })
}
const rest = (g: GameEngine, n: number, stop: () => boolean = () => false) => {
  for (let i = 0; i < n && !stop(); i++) {
    g.w.hero.player.hitPoints = 500
    g.handleKey({ key: 's' })
    g.handleKey({ key: 'Escape' })
  }
}
const egg = (g: GameEngine): ItemInstance => {
  const e = g.newObject(O.EGG, false)
  e.corpsenm = pm('cockatrice')
  e.quan = 1
  return e
}

describe('intrinsics and resistances', () => {
  it('an amulet of life saving saves you once and crumbles', () => {
    const g = newEngine()
    g.gameMode = 'normal'
    const h = g.w.hero
    const am = give(g, O.AMULET_OF_LIFE_SAVING)
    h.inv.putOn(am)
    const con = h.player.attributes.constitution
    g.losehp(10000, 'test', 'killed by a')
    expect(history(g)).toMatch(/But wait\.\.\. .*Your medallion begins to glow! .*You feel much better! .*The medallion crumbles to dust!/)
    expect(g.isGameOver()).toBe(false)
    expect(h.player.hitPoints).toBe(h.player.maxHitPoints)
    expect(h.player.attributes.constitution).toBe(con - 1)
    expect(h.inv.getItems().includes(am)).toBe(false)
    g.losehp(10000, 'test', 'killed by a')
    expect(g.isGameOver()).toBe(true)
  })

  it('sustain ability keeps attributes from changing', () => {
    const g = newEngine()
    const h = g.w.hero
    const ring = give(g, O.RIN_SUSTAIN_ABILITY)
    h.inv.putOn(ring)
    const str = h.player.attributes.strength
    expect(g.adjAttrib('strength', -3)).toBe(false)
    expect(g.adjAttrib('strength', 1)).toBe(false)
    expect(h.player.attributes.strength).toBe(str)
  })

  it('losing a level takes away intrinsics gained from it', () => {
    const g = newEngine()
    const h = g.w.hero
    expect(h.player.intrinsics.has('speed')).toBe(false)
    g.gainExperience(700)
    expect(h.player.level).toBeGreaterThanOrEqual(7)
    expect(h.player.intrinsics.has('speed')).toBe(true)
    while (h.player.level >= 7) g.loseLevel('test')
    expect(history(g)).toMatch(/You feel slow!/)
    expect(h.player.intrinsics.has('speed')).toBe(false)
    // cold resistance from level 1 stays
    expect(h.player.intrinsics.has('cold_resistance')).toBe(true)
  })

  it('see invisible and invisibility potions are timed unless blessed', () => {
    const g = newEngine()
    const t = g.w.hero.timeouts
    quaff(g, O.POT_SEE_INVISIBLE)
    expect(t.seeInvis).toBeGreaterThan(0)
    expect(g.hasIntrinsic('see_invisible')).toBe(true)
    expect(g.w.hero.player.intrinsics.has('see_invisible')).toBe(false)
    quaff(g, O.POT_INVISIBILITY)
    expect(history(g)).toMatch(/Gee! {2}All of a sudden, you can see right through yourself\./)
    expect(t.invis).toBeGreaterThan(0)
    t.invis = 2
    t.seeInvis = 0
    rest(g, 3)
    expect(history(g)).toMatch(/You are no longer invisible\./)
    expect(g.hasIntrinsic('invisible')).toBe(false)
    quaff(g, O.POT_INVISIBILITY, 'blessed')
    expect(g.w.hero.player.intrinsics.has('invisible')).toBe(true)
    quaff(g, O.POT_INVISIBILITY, 'cursed')
    expect(history(g)).toMatch(/For some reason, you feel your presence is known\./)
  })

  it('a potion of speed heals wounded legs first', () => {
    const g = newEngine()
    const t = g.w.hero.timeouts
    t.woundedLegs = 50
    quaff(g, O.POT_SPEED)
    expect(t.woundedLegs).toBe(0)
    expect(t.fast).toBe(0)
    expect(history(g)).toMatch(/Your legs feel somewhat better\./)
    quaff(g, O.POT_SPEED)
    expect(t.fast).toBeGreaterThan(0)
  })

  it('energy regeneration restores power every turn', () => {
    const g = newEngine()
    const p = g.w.hero.player
    p.maxEnergy = 100
    p.energy = 0
    p.intrinsics.add('energy_regeneration')
    rest(g, 5)
    expect(p.energy).toBeGreaterThanOrEqual(5)
  })

  it('teleportitis teleports you now and then', () => {
    const g = newEngine()
    g.gameMode = 'normal'
    g.w.hero.player.intrinsics.add('teleportitis')
    const start = { ...g.heroPos }
    rest(g, 600, () => g.heroPos.x !== start.x || g.heroPos.y !== start.y)
    expect(g.heroPos).not.toEqual(start)
  })

  it('clairvoyance maps the vicinity; a cornuthaum blocks it for non-wizards', () => {
    const g = newEngine()
    g.w.hero.player.intrinsics.add('clairvoyant')
    const { x, y } = g.heroPos
    const tx = x + 8 * side(g)
    g.level.at(tx, y).seenOnce = false
    rest(g, 200, () => !!g.level.at(tx, y).seenOnce)
    expect(g.level.at(tx, y).seenOnce).toBe(true)
    const hat = give(g, O.CORNUTHAUM)
    g.w.hero.inv.wear(hat)
    expect(g.hasIntrinsic('clairvoyant')).toBe(false)
  })

  it('magical breathing makes you amphibious; restful sleep puts you to sleep', () => {
    const g = newEngine()
    const h = g.w.hero
    const am = give(g, O.AMULET_OF_MAGICAL_BREATHING)
    h.inv.putOn(am)
    expect(g.hasIntrinsic('amphibious')).toBe(true)
    h.inv.takeOff(am)
    const rs = give(g, O.AMULET_OF_RESTFUL_SLEEP)
    h.inv.putOn(rs)
    rest(g, 300, () => /You fall asleep\./.test(history(g)))
    expect(history(g)).toMatch(/You fall asleep\./)
  })

  it('displacement makes monsters strike at your image', () => {
    const g = newEngine()
    const h = g.w.hero
    const cloak = give(g, O.CLOAK_OF_DISPLACEMENT)
    h.inv.wear(cloak)
    const mon = place(g, 'hill orc')
    for (let i = 0; i < 60 && !/displaced image/.test(history(g)); i++) {
      mon.mux = undefined
      mon.muy = undefined
      h.player.hitPoints = 500
      mattacku(g, mon)
    }
    expect(history(g)).toMatch(/Hill orc strikes at your displaced image and misses you!|The hill orc strikes at your displaced image and misses you!/)
  })

  it('half physical damage halves monster melee damage', () => {
    const g = newEngine()
    const h = g.w.hero
    h.player.intrinsics.add('half_physical_damage')
    const mon = place(g, 'hill orc')
    let lost = 0
    let hits = 0
    for (let i = 0; i < 40; i++) {
      h.player.hitPoints = 500
      mattacku(g, mon)
      if (h.player.hitPoints < 500) { hits++; lost = Math.max(lost, 500 - h.player.hitPoints) }
    }
    expect(hits).toBeGreaterThan(0)
    // a hill orc's d6 weapon attack with no weapon: at most 3 after halving
    expect(lost).toBeLessThanOrEqual(3)
  })
})

describe('ranged monster attacks', () => {
  it('monsters throw cockatrice eggs first; Kops prefer cream pies', () => {
    const g = newEngine()
    const orc = place(g, 'hill orc', 3)
    orc.minvent = [g.newObject(O.DAGGER, false), egg(g)]
    expect(selectRwep(orc)?.missile.otyp).toBe(O.EGG)
    const kop = place(g, 'Keystone Kop', 3, 1)
    kop.minvent = [{ ...g.newObject(O.DAGGER, false), quan: 3 }, g.newObject(O.CREAM_PIE, false)]
    expect(selectRwep(kop)?.missile.otyp).toBe(O.CREAM_PIE)
  })

  it('a cockatrice egg hitting you starts stoning', () => {
    const g = newEngine()
    const orc = place(g, 'hill orc', 3)
    for (let i = 0; i < 30 && !g.w.hero.timeouts.stoned; i++) mThrow(g, orc, orc.position.x, orc.position.y, -side(g), 0, 8, egg(g))
    expect(g.w.hero.timeouts.stoned).toBe(5)
    expect(history(g)).toMatch(/You are hit by an egg/)
  })

  it('blinded, a cream pie and venom feel different', () => {
    const g = newEngine()
    const h = g.w.hero
    h.timeouts.blind = 100
    const kop = place(g, 'Keystone Kop', 3)
    for (let i = 0; i < 30 && !/sticky/.test(history(g)); i++) mThrow(g, kop, kop.position.x, kop.position.y, -side(g), 0, 8, g.newObject(O.CREAM_PIE, false))
    expect(history(g)).toMatch(/There's something sticky all over your face\./)
    h.ucreamed = 0
    const cobra = place(g, 'cobra', 3, 1)
    for (let i = 0; i < 30 && !/Your eyes sting/.test(history(g)); i++) mThrow(g, cobra, kop.position.x, kop.position.y, -side(g), 0, 8, g.newObject(O.BLINDING_VENOM, false))
    expect(history(g)).toMatch(/Your eyes sting\./)
  })

  it('a missile hitting another monster: eggs petrify, venom blinds', () => {
    const g = newEngine()
    const orc = place(g, 'hill orc', -2)
    const jackal = place(g, 'jackal', -1)
    jackal.currentHP = jackal.maxHP = 500
    const d = side(g)
    for (let i = 0; i < 40 && jackal.currentHP > 0 && !/is blinded by/.test(history(g)); i++) {
      mThrow(g, orc, orc.position.x, orc.position.y, d, 0, 1, g.newObject(O.BLINDING_VENOM, false))
    }
    expect(history(g)).toMatch(/The jackal is blinded by the splash of venom\./)
    expect(jackal.mcansee).toBe(false)
    for (let i = 0; i < 40 && jackal.currentHP > 0; i++) mThrow(g, orc, orc.position.x, orc.position.y, d, 0, 1, egg(g))
    expect(history(g)).toMatch(/Splat! {2}The jackal is hit with an egg! .*The jackal turns to stone!/)
    expect(g.level.objectsAt(jackal.position.x, jackal.position.y).some(o => o.otyp === O.STATUE)).toBe(true)
  })

  it('missiles land in water and lava; multishot misses are reported', () => {
    const g = newEngine()
    const orc = place(g, 'hill orc', 0, -2)
    const d = side(g)
    // over the hero's row: a pool, then lava
    const pool = { x: orc.position.x + 2 * d, y: orc.position.y }
    g.level.at(pool.x, pool.y).typ = Terrain.POOL
    mThrow(g, orc, orc.position.x, orc.position.y, d, 0, 2, g.newObject(O.DAGGER, false), 2)
    expect(history(g)).toMatch(/The dagger misses\./)
    expect(g.level.objectsAt(pool.x, pool.y).some(o => o.otyp === O.DAGGER)).toBe(true)
    g.level.at(pool.x, pool.y).typ = Terrain.LAVAPOOL
    const scroll = g.newObject(O.SCR_LIGHT, false)
    mThrow(g, orc, orc.position.x, orc.position.y, d, 0, 2, scroll)
    expect(g.level.objectsAt(pool.x, pool.y).some(o => o.otyp === O.SCR_LIGHT)).toBe(false)
  })

  it('a missile may fall through a hole to the level below', () => {
    const g = newEngine()
    const orc = place(g, 'hill orc', 0, -2)
    const d = side(g)
    const hole = { x: orc.position.x + 2 * d, y: orc.position.y }
    g.level.addTrap({ ttyp: TrapType.HOLE, x: hole.x, y: hole.y, tseen: true })
    for (let i = 0; i < 30 && !g.w.migratingObjects?.length; i++) mThrow(g, orc, orc.position.x, orc.position.y, d, 0, 2, g.newObject(O.DAGGER, false))
    expect(history(g)).toMatch(/The dagger falls through the (hole|trap door)\./)
    expect(g.w.migratingObjects?.length).toBeGreaterThan(0)
  })
})

describe('spellcasting checks', () => {
  const KEEN = 20000
  const setup = (otyp: number = O.SPE_FORCE_BOLT, know = KEEN) => {
    const g = newEngine('Wizard')
    g.w.hero.spells = [{ otyp, know }]
    g.w.hero.player.maxEnergy = g.w.hero.player.energy = 100
    return g
  }
  const cast = (g: GameEngine, dir?: string) => {
    g.handleKey({ key: 'Z' })
    g.handleKey({ key: 'a' })
    if (dir) g.handleKey({ key: dir })
  }

  it('stunned, strangled or with welded hands you cannot cast', () => {
    const g = setup()
    const h = g.w.hero
    h.timeouts.stun = 5
    g.handleKey({ key: 'Z' })
    expect(history(g)).toMatch(/You are too impaired to cast a spell\./)
    h.timeouts.stun = 0
    h.timeouts.strangled = 5
    g.handleKey({ key: 'Z' })
    expect(history(g)).toMatch(/You are unable to chant the incantation\./)
    h.timeouts.strangled = 0
    const sword = give(g, O.TWO_HANDED_SWORD, 'cursed')
    h.inv.wield(sword)
    g.handleKey({ key: 'Z' })
    expect(history(g)).toMatch(/Your arms are not free to cast!/)
  })

  it('fading spells warn; a forgotten spell backfires without costing energy', () => {
    const g = setup(O.SPE_FORCE_BOLT, KEEN / 10 - 1)
    cast(g, 'l')
    expect(history(g)).toMatch(/Your recall of this spell is gradually fading\./)
    g.w.hero.spells[0].know = KEEN / 200
    cast(g, 'l')
    expect(history(g)).toMatch(/You strain to recall the spell\./)
    const h = g.w.hero
    h.spells[0].know = 0
    h.timeouts.confusion = h.timeouts.stun = 0
    h.player.energy = 100
    cast(g)
    expect(history(g)).toMatch(/Your knowledge of this spell is twisted\. .*It invokes nightmarish images in your mind\.\.\./)
    expect(h.player.energy).toBeGreaterThanOrEqual(99)
    // (level 1 + 1) * 3 turns split between confusion and stun, less the turn that passed
    expect(h.timeouts.confusion + h.timeouts.stun).toBeGreaterThanOrEqual(4)
    expect(h.timeouts.confusion + h.timeouts.stun).toBeLessThanOrEqual(6)
  })

  it('overtaxed you cannot concentrate; the Amulet drains energy', () => {
    const g = setup()
    const h = g.w.hero
    const cap = h.inv.capacity.bind(h.inv)
    h.inv.capacity = () => 4
    const turn = g.w.turn
    cast(g)
    expect(history(g)).toMatch(/Your concentration falters while carrying so much stuff\./)
    expect(g.w.turn).toBeGreaterThan(turn)
    h.inv.capacity = cap
    give(g, O.AMULET_OF_YENDOR)
    h.player.energy = 100
    cast(g, 'l')
    expect(history(g)).toMatch(/You feel the amulet draining your energy away\./)
    expect(h.player.energy).toBeLessThan(95)
  })

  it('detect food costs no nutrition', () => {
    const g = setup(O.SPE_DETECT_FOOD)
    const h = g.w.hero
    h.hunger = 900
    cast(g)
    expect(900 - h.hunger).toBeLessThan(5)
    expect(h.player.energy).toBeLessThan(100)
  })
})
