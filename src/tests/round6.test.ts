import { describe, it, expect } from 'vitest'
import { GameEngine } from '@/game/GameEngine'
import { Terrain } from '@/game/world/Level'
import { ObjectType } from '@/game/items/Items'
import { MONSTER_LIST } from '@/data/monsters'
import { monsterManager } from '@/systems/monsterManager'
import { makemon, hideunder } from '@/game/monsters/MonsterGen'
import { buzz } from '@/game/monsters/MonsterRanged'
import { MonsterAIState, MonsterDisposition } from '@/types/gameMonster'
import * as Steed from '@/game/monsters/Steed'

const pm = (name: string) => MONSTER_LIST.findIndex(m => m.name === name)
const history = (g: GameEngine) => [...g.w.messageHistory, ...g.getView().messages].join(' ')

function newEngine(role = 'Valkyrie', seed = 5): GameEngine {
  const g = new GameEngine()
  g.newGame({ name: 'Tester', role: role as 'Valkyrie', race: 'Human', alignment: role === 'Samurai' || role === 'Knight' ? 'Lawful' : 'Neutral', mode: 'wizard', seed })
  for (const m of monsterManager.getMonstersOnLevel(g.z)) monsterManager.destroyMonster(m.id)
  const { x, y } = g.heroPos
  for (let dx = -3; dx <= 3; dx++) for (let dy = -2; dy <= 2; dy++) {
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
const fight = (g: GameEngine, n: number, stop: () => boolean) => {
  const dir = side(g) > 0 ? 'l' : 'h'
  for (let i = 0; i < n && !stop(); i++) {
    g.w.hero.player.hitPoints = 500
    g.handleKey({ key: 'F' })
    g.handleKey({ key: dir })
  }
}

describe('passive defenses', () => {
  it('hitting a rust monster rusts the weapon; grease protects it', () => {
    const g = newEngine()
    const sword = g.w.hero.inv.weapon!
    sword.erodeproof = false
    const mon = place(g, 'rust monster')
    mon.currentHP = mon.maxHP = 1000
    fight(g, 30, () => (sword.oeroded ?? 0) > 0)
    expect(history(g)).toMatch(/Your long sword rusts!/)
    expect(g.itemName(sword)).toMatch(/rusty/)
    sword.greased = true
    expect(g.itemName(sword)).toMatch(/greased rusty/)
    const before = sword.oeroded
    fight(g, 10, () => /protected by the layer of grease/.test(history(g)))
    expect(history(g)).toMatch(/Your long sword is protected by the layer of grease!/)
    expect(sword.oeroded).toBe(before)
  })

  it('a disenchanter drains the weapon; the Oracle answers with magic missiles', () => {
    const g = newEngine()
    const sword = g.w.hero.inv.weapon!
    sword.spe = 5
    sword.known = true
    const mon = place(g, 'disenchanter')
    mon.currentHP = mon.maxHP = 1000
    // AC -10 is hard to hit
    mon.currentAC = 10
    fight(g, 30, () => sword.spe < 5)
    expect(sword.spe).toBeLessThan(5)
    expect(history(g)).toMatch(/Your long sword seems less effective\./)
    monsterManager.destroyMonster(mon.id)
    const oracle = place(g, 'Oracle')
    oracle.currentHP = oracle.maxHP = 1000
    g.w.hero.player.intrinsics.delete('magic_resistance')
    fight(g, 3, () => /magic missiles/.test(history(g)))
    expect(history(g)).toMatch(/You are hit by magic missiles appearing from thin air!|A hail of magic missiles narrowly misses you!/)
  })

  it('a brown mold grows on your heat and multiplies; a gelatinous cube paralyzes', () => {
    const g = newEngine('Samurai')
    const mold = place(g, 'brown mold')
    mold.currentHP = mold.maxHP = 60
    fight(g, 60, () => /multiplies!/.test(history(g)))
    expect(history(g)).toMatch(/You are suddenly very cold!/)
    expect(history(g)).toMatch(/The brown mold multiplies!/)
    for (const m of monsterManager.getMonstersOnLevel(g.z)) monsterManager.destroyMonster(m.id)
    const cube = place(g, 'gelatinous cube')
    cube.currentHP = cube.maxHP = 1000
    fight(g, 20, () => /You are frozen by the gelatinous cube!/.test(history(g)))
    expect(history(g)).toMatch(/You are frozen by the gelatinous cube!/)
  })
})

describe('erosion', () => {
  it('a rust monster rusts your armor; fire burns it', () => {
    const g = newEngine('Samurai')
    const h = g.w.hero
    const helm = h.inv.addItem(g.newObject(ObjectType.ORCISH_HELM, false))
    helm.cursed = false
    helm.erodeproof = false
    h.inv.wear(helm)
    for (const o of h.inv.getItems()) if (h.inv.isWorn(o)) o.erodeproof = false
    const mon = place(g, 'rust monster')
    for (let i = 0; i < 60 && !h.inv.getItems().some(o => h.inv.isWorn(o) && (o.oeroded ?? 0) > 0); i++) {
      monsterManager.moveMonster(mon.id, { x: g.heroPos.x + side(g), y: g.heroPos.y, z: g.z })
      h.player.hitPoints = 500
      g.handleKey({ key: 's' })
    }
    expect(history(g)).toMatch(/Your .* rusts!/)
    monsterManager.destroyMonster(mon.id)
    const cloak = h.inv.getItems().find(o => o.otyp === ObjectType.LEATHER_CLOAK) ?? h.inv.addItem(g.newObject(ObjectType.LEATHER_CLOAK, false))
    cloak.erodeproof = false
    cloak.cursed = false
    if (!h.inv.isWorn(cloak)) h.inv.wear(cloak)
    h.player.intrinsics.add('fire_resistance')
    for (let i = 0; i < 30 && !h.inv.getItems().some(o => (o.oeroded ?? 0) > 0 && objBurnt(o.otyp)); i++) {
      buzz(g, 1, 6, g.heroPos.x + 3 * side(g), g.heroPos.y, -side(g), 0, false, null)
    }
    expect(history(g)).toMatch(/smoulders/)
    expect(h.inv.getItems().some(o => /burnt/.test(g.itemName(o)))).toBe(true)
  })

  it('applying a can of grease', () => {
    const g = newEngine()
    const can = g.w.hero.inv.addItem(g.newObject(ObjectType.CAN_OF_GREASE, false))
    can.cursed = false
    can.spe = 5
    const sword = g.w.hero.inv.weapon!
    g.handleKey({ key: 'a' })
    g.handleKey({ key: can.invlet! })
    g.handleKey({ key: sword.invlet! })
    expect(history(g)).toMatch(/You cover your long sword with a thick layer of grease\./)
    expect(sword.greased).toBe(true)
    expect(can.spe).toBe(4)
    g.handleKey({ key: 'a' })
    g.handleKey({ key: can.invlet! })
    g.handleKey({ key: '-' })
    expect(history(g)).toMatch(/You coat your (fingers|gloves) with grease\./)
    expect(g.w.hero.timeouts.glib).toBeGreaterThan(0)
  })
})

const objBurnt = (otyp: number) => otyp === ObjectType.LEATHER_CLOAK || otyp === ObjectType.LEATHER_ARMOR || otyp === ObjectType.ORCISH_HELM

describe('monsters hiding under objects', () => {
  it('a snake hides under an object, gives itself away when bumped, and searching finds it', () => {
    const g = newEngine()
    const { x, y } = g.heroPos
    const tx = x + side(g)
    g.level.placeObject(g.newObject(ObjectType.LONG_SWORD, false), tx, y)
    const snake = makemon(g.rng, pm('snake'), tx, y, g.level, g.heroForMonsters(), g.w.turn, { noInventory: true, hostile: true })!
    expect(hideunder(g.level, snake)).toBe(true)
    g.updateVision()
    expect(g.canSeeMonster(snake)).toBe(false)
    expect(g.getView().map[y][tx].ch).toBe(')')
    g.handleKey({ key: side(g) > 0 ? 'l' : 'h' })
    expect(history(g)).toMatch(/Wait! {2}There's a snake hiding under a long sword!/)
    expect(snake.mundetected).toBe(false)
    snake.mundetected = true
    snake.aiState = MonsterAIState.SLEEPING
    for (let i = 0; i < 20 && snake.mundetected; i++) g.handleKey({ key: 's' })
    expect(snake.mundetected).toBe(false)
    expect(history(g)).toMatch(/You find a snake\.|A snake was hidden under/)
  })
})

describe('pets left behind and steeds', () => {
  it('a pet left alone for a long time goes wild', () => {
    const g = newEngine()
    const pet = place(g, 'kitten', 3)
    pet.mtame = 10
    pet.edog = { droptime: 0, dropdist: 10000, apport: 10, whistletime: 0, hungrytime: 100000, ogoal: { x: -1, y: -1 }, abuse: 0, revivals: 0, mhpmaxPenalty: 0, killedByU: false }
    const home = g.w.uz.dlevel
    g.changeLevelTo(home + 1)
    g.w.turn += 3000
    g.changeLevelTo(home)
    const kitten = monsterManager.getMonster(pet.id)!
    expect(kitten.mtame ?? 0).toBe(0)
  })

  it('a short absence only makes it a little less tame', () => {
    const g = newEngine()
    const pet = place(g, 'kitten', 3)
    pet.mtame = 10
    pet.edog = { droptime: 0, dropdist: 10000, apport: 10, whistletime: 0, hungrytime: 100000, ogoal: { x: -1, y: -1 }, abuse: 0, revivals: 0, mhpmaxPenalty: 0, killedByU: false }
    const home = g.w.uz.dlevel
    g.changeLevelTo(home + 1)
    g.w.turn += 300
    g.changeLevelTo(home)
    expect(monsterManager.getMonster(pet.id)!.mtame).toBe(8)
  })
})

describe('the steed', () => {
  it('a ridden steed eats what lies beneath you', () => {
    const g = newEngine('Knight')
    const h = g.w.hero
    h.player.level = 10
    const pony = place(g, 'pony')
    pony.mtame = 20
    pony.edog = { droptime: 0, dropdist: 10000, apport: 10, whistletime: 0, hungrytime: g.w.turn - 1, ogoal: { x: -1, y: -1 }, abuse: 0, revivals: 0, mhpmaxPenalty: 0, killedByU: false }
    pony.disposition = MonsterDisposition.TAME
    const saddle = g.newObject(ObjectType.SADDLE, false)
    pony.minvent = [saddle]
    pony.wornOids = [saddle.oid]
    let mounted = false
    for (let i = 0; i < 20 && !mounted; i++) {
      h.player.hitPoints = 500
      mounted = Steed.mountSteed(g, pony, false)
    }
    expect(mounted).toBe(true)
    const apple = g.newObject(ObjectType.APPLE, false)
    g.level.placeObject(apple, g.heroPos.x, g.heroPos.y)
    for (let i = 0; i < 10 && g.level.objectsAt(g.heroPos.x, g.heroPos.y).includes(apple); i++) {
      pony.edog.hungrytime = g.w.turn - 1
      g.handleKey({ key: 's' })
    }
    expect(history(g)).toMatch(/Your pony eats an apple\.|The pony eats an apple\./)
  })
})

describe('conduct', () => {
  const window = (g: GameEngine) => {
    g.handleKey({ key: '#' })
    for (const ch of 'conduct') g.handleKey({ key: ch })
    g.handleKey({ key: 'Enter' })
    const w = g.getView().overlay
    g.handleKey({ key: 'Escape' })
    return JSON.stringify(w)
  }

  it('#conduct lists the challenges kept, and they break as you go', () => {
    const g = newEngine()
    const h = g.w.hero
    let w = window(g)
    expect(w).toMatch(/You have gone without food\./)
    expect(w).toMatch(/You have been an atheist\./)
    expect(w).toMatch(/You have never hit with a wielded weapon\./)
    expect(w).toMatch(/You have been a pacifist\./)
    expect(w).toMatch(/You have been illiterate\./)
    expect(w).toMatch(/You have used no wishes\./)
    // an apple keeps a vegan diet; a jackal corpse ends it
    const apple = h.inv.addItem(g.newObject(ObjectType.APPLE, false))
    g.handleKey({ key: 'e' })
    g.handleKey({ key: apple.invlet! })
    w = window(g)
    expect(w).toMatch(/You have followed a strict vegan diet\./)
    const corpse = g.newObject(ObjectType.CORPSE, false)
    corpse.corpsenm = pm('jackal')
    corpse.age = g.w.turn
    const c = h.inv.addItem(corpse)
    g.handleKey({ key: 'e' })
    g.handleKey({ key: c.invlet! })
    for (let i = 0; i < 10; i++) g.handleKey({ key: 's' })
    w = window(g)
    expect(w).not.toMatch(/vegan|vegetarian/)
    // reading and wishing
    const scroll = h.inv.addItem(g.newObject(ObjectType.SCR_LIGHT, false))
    g.handleKey({ key: 'r' })
    g.handleKey({ key: scroll.invlet! })
    g.handleKey({ key: 'w', ctrl: true })
    for (const ch of 'apple') g.handleKey({ key: ch })
    g.handleKey({ key: 'Enter' })
    w = window(g)
    expect(w).not.toMatch(/illiterate/)
    expect(w).toMatch(/You have used 1 wish\./)
    expect(w).toMatch(/You have not wished for any artifacts\./)
  })

  it('cannibalism angers the gods of luck and draws monsters', () => {
    const g = newEngine()
    const h = g.w.hero
    h.luck = 0
    const corpse = g.newObject(ObjectType.CORPSE, false)
    corpse.corpsenm = pm('human')
    corpse.age = g.w.turn
    const c = h.inv.addItem(corpse)
    g.handleKey({ key: 'e' })
    g.handleKey({ key: c.invlet! })
    expect(history(g)).toMatch(/You cannibal! {2}You will regret this!/)
    expect(h.luck).toBeLessThanOrEqual(-2)
    expect(g.hasIntrinsic('aggravate_monster')).toBe(true)
  })

  it('the end of the game lists the conduct', () => {
    const g = newEngine()
    g.gameMode = 'normal'
    g.done('died', 'killed by a test')
    // possessions, attributes: no; conduct: yes
    for (const k of ['n', 'n', 'y']) g.handleKey({ key: k })
    const ov = g.getView().overlay!
    expect([ov.title, ...ov.lines.map(l => l.text)].join('\n')).toMatch(/Voluntary challenges:[\s\S]*You went without food\./)
  })
})

describe('scrolls, teleport control and hunger', () => {
  const read = (g: GameEngine, otyp: number, how: 'blessed' | 'uncursed' | 'cursed' = 'uncursed') => {
    const s = g.w.hero.inv.addItem(g.newObject(otyp, false))
    s.blessed = how === 'blessed'
    s.cursed = how === 'cursed'
    g.handleKey({ key: 'r' })
    g.handleKey({ key: s.invlet! })
    return s
  }
  const type = (g: GameEngine, text: string) => {
    for (const ch of text) g.handleKey({ key: ch })
    g.handleKey({ key: 'Enter' })
  }

  it('confused enchant weapon proofs it; enchant armor merges dragon scales', () => {
    const g = newEngine()
    const sword = g.w.hero.inv.weapon!
    sword.erodeproof = false
    sword.oeroded = 2
    g.w.hero.timeouts.confusion = 10
    read(g, ObjectType.SCR_ENCHANT_WEAPON)
    expect(history(g)).toMatch(/Your long sword is covered by a shimmering golden shield!/)
    expect(history(g)).toMatch(/Your long sword looks as good as new!/)
    expect(sword.erodeproof).toBe(true)
    expect(g.itemName(sword)).toMatch(/rustproof/)
    g.w.hero.timeouts.confusion = 0
    const h = g.w.hero
    for (const o of h.inv.getItems()) if (h.inv.isWorn(o)) { h.inv.takeOff(o); h.inv.removeItem(o) }
    const scales = h.inv.addItem(g.newObject(ObjectType.RED_DRAGON_SCALES, false))
    scales.cursed = false
    h.inv.wear(scales)
    read(g, ObjectType.SCR_ENCHANT_ARMOR, 'blessed')
    expect(history(g)).toMatch(/merges and hardens!/)
    expect(scales.otyp).toBe(ObjectType.RED_DRAGON_SCALE_MAIL)
  })

  it('teleport control picks the spot; a cursed scroll teleports you to another level', () => {
    const g = newEngine()
    g.w.hero.player.intrinsics.add('teleport_control')
    const start = { ...g.heroPos }
    read(g, ObjectType.SCR_TELEPORTATION)
    expect(g.getView().messages.join(' ') + history(g)).toMatch(/Where do you want to be teleported\?/)
    const k = side(g) > 0 ? 'l' : 'h'
    g.handleKey({ key: k })
    g.handleKey({ key: k })
    g.handleKey({ key: '.' })
    expect(g.heroPos).toEqual({ x: start.x + 2 * side(g), y: start.y })
    // controlled level teleport
    read(g, ObjectType.SCR_TELEPORTATION, 'cursed')
    type(g, '4')
    expect(g.w.depth).toBe(4)
  })

  it('cursed gold detection finds traps; cursed magic mapping blurs the map', () => {
    const g = newEngine()
    const { x, y } = g.heroPos
    g.level.addTrap({ ttyp: 7 as never, x: x + 2 * side(g), y, tseen: false })
    read(g, ObjectType.SCR_GOLD_DETECTION, 'cursed')
    expect(history(g)).toMatch(/You feel very greedy\./)
    expect([...g.level.traps.values()].every(t => t.tseen)).toBe(true)
    read(g, ObjectType.SCR_MAGIC_MAPPING, 'cursed')
    expect(history(g)).toMatch(/Unfortunately, you can't grasp the details\./)
  })

  it('confuse monster: your hands glow, and the next monster you hit is confused', () => {
    const g = newEngine()
    read(g, ObjectType.SCR_CONFUSE_MONSTER)
    expect(history(g)).toMatch(/Your hands begin to glow red\./)
    expect(g.w.hero.umconf).toBe(1)
    const mon = place(g, 'hill orc')
    mon.currentHP = mon.maxHP = 500
    mon.currentAC = 10
    fight(g, 20, () => !g.w.hero.umconf)
    expect(history(g)).toMatch(/Your hands stop glowing red\./)
  })

  it('genocide: blessed wipes out a class, cursed sends them in, and they are never made again', () => {
    const g = newEngine()
    read(g, ObjectType.SCR_GENOCIDE, 'cursed')
    type(g, 'jackal')
    expect(history(g)).toMatch(/Sent in some jackals\./)
    read(g, ObjectType.SCR_GENOCIDE, 'blessed')
    type(g, 'r')
    expect(history(g)).toMatch(/Wiped out all sewer rats\./)
    const rat = makemon(g.rng, pm('sewer rat'), g.heroPos.x + 2 * side(g), g.heroPos.y, g.level, g.heroForMonsters(), g.w.turn)
    expect(rat).toBeNull()
    read(g, ObjectType.SCR_GENOCIDE)
    type(g, 'newt')
    expect(history(g)).toMatch(/Wiped out all newts\./)
  })

  it('confused, the scroll of genocide wipes out your own kind', () => {
    const g = newEngine()
    g.gameMode = 'normal'
    g.w.hero.timeouts.confusion = 10
    read(g, ObjectType.SCR_GENOCIDE)
    expect(history(g)).toMatch(/Wiped out all humans\./)
    expect(g.isGameOver()).toBe(true)
  })

  it('a charged ring and conflict make you hungrier', () => {
    const g = newEngine()
    const h = g.w.hero
    h.hunger = 900
    while (g.w.turn % 20 !== 3) g.w.turn++
    const before = h.hunger
    g.handleKey({ key: 's' })
    const plain = before - h.hunger
    const ring = h.inv.addItem(g.newObject(ObjectType.RIN_PROTECTION, false))
    ring.spe = 2
    ring.cursed = false
    h.inv.putOn(ring)
    while (g.w.turn % 20 !== 3) g.w.turn++
    const b2 = h.hunger
    g.handleKey({ key: 's' })
    expect(b2 - h.hunger).toBeGreaterThan(plain)
  })
})

describe('combat animations', () => {
  it('rays, thrown objects and explosions leave frames for the map to play', () => {
    const g = newEngine()
    const h = g.w.hero
    const dir = side(g) > 0 ? 'l' : 'h'
    const wand = h.inv.addItem(g.newObject(ObjectType.WAN_FIRE, false))
    wand.spe = 5
    g.handleKey({ key: 'z' })
    g.handleKey({ key: wand.invlet! })
    g.handleKey({ key: dir })
    const fx = g.getView().effects!
    expect(fx.frames.length).toBeGreaterThan(1)
    expect(fx.frames.flatMap(f => f.cells).every(c => c.ch === '-' && c.color === 9)).toBe(true)
    const dagger = h.inv.addItem(g.newObject(ObjectType.DAGGER, false))
    g.handleKey({ key: 't' })
    g.handleKey({ key: dagger.invlet! })
    g.handleKey({ key: dir })
    const fx2 = g.getView().effects!
    expect(fx2.seq).toBeGreaterThan(fx.seq)
    expect(fx2.frames[0].cells[0].ch).toBe(')')
    g.handleKey({ key: 's' })
    expect(g.getView().effects).toBeUndefined()
    g.setOption('animations', false)
    g.handleKey({ key: 'z' })
    g.handleKey({ key: wand.invlet! })
    g.handleKey({ key: dir })
    expect(g.getView().effects).toBeUndefined()
    g.setOption('animations', true)
  })
})
