import { describe, it, expect } from 'vitest'
import { GameEngine } from '@/game/GameEngine'
import { Terrain } from '@/game/world/Level'
import { ObjectType } from '@/game/items/Items'
import { MONSTER_LIST } from '@/data/monsters'
import { monsterManager } from '@/systems/monsterManager'
import { makemon } from '@/game/monsters/MonsterGen'
import { rndmonnam, hcolor, HCOLORS, BOGUSMONS } from '@/game/Hallucination'
import { screenDescription } from '@/game/actions/Look'

const O = ObjectType
const pm = (name: string) => MONSTER_LIST.findIndex(m => m.name === name)
const history = (g: GameEngine) => [...g.w.messageHistory, ...g.getView().messages].join(' ')
const keys = (g: GameEngine, ...ks: string[]) => ks.forEach(k => g.handleKey({ key: k }))
const overlayText = (g: GameEngine) => {
  const ov = g.getView().overlay
  return ov ? [ov.title ?? '', ...ov.lines.map(l => `${l.letter ?? ''} ${l.text}`)].join('\n') : ''
}

function newEngine(role = 'Valkyrie', seed = 17, gender?: 'male' | 'female'): GameEngine {
  const g = new GameEngine()
  g.newGame({ name: 'Tester', role: role as 'Valkyrie', race: 'Human', alignment: role === 'Priest' ? 'Lawful' : 'Neutral', gender, mode: 'wizard', seed })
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
const place = (g: GameEngine, name: string, dx = 1, dy = 0, opts: Record<string, unknown> = { hostile: true }) =>
  makemon(g.rng, pm(name), g.heroPos.x + dx * side(g), g.heroPos.y + dy, g.level, g.heroForMonsters(), g.w.turn, { noInventory: true, ...opts })!
const give = (g: GameEngine, otyp: number, quan = 1) => {
  const o = g.newObject(otyp, false)
  o.quan = quan
  o.cursed = false
  return g.w.hero.inv.addItem(o)
}

describe('hero sex and inventory listings', () => {
  it('the welcome names the sex for roles without a female title', () => {
    const g = newEngine('Archeologist', 17, 'female')
    expect(history(g)).toMatch(/You are a neutral female human Archeologist\./)
    expect(g.w.hero.female).toBe(true)
    const p = newEngine('Priest', 17, 'female')
    expect(history(p)).toMatch(/You are a lawful human Priestess\./)
    const v = newEngine('Valkyrie', 17, 'male')
    expect(v.w.hero.female).toBe(true)
  })

  it(') [ = " ( * $ list what is in use', () => {
    const g = newEngine()
    keys(g, ')')
    expect(history(g)).toMatch(/a - .*long sword \(weapon in hand\)\./)
    keys(g, '=')
    expect(history(g)).toMatch(/You are not wearing any rings\./)
    keys(g, '"')
    expect(history(g)).toMatch(/You are not wearing an amulet\./)
    keys(g, '(')
    expect(history(g)).toMatch(/You are not using any tools\./)
    keys(g, '$')
    expect(history(g)).toMatch(/Your wallet (is empty|contains \d+ zorkmids?)\./)
    keys(g, '[')
    expect(history(g)).toMatch(/small shield \(being worn\)/)
  })
})

describe('the quiver', () => {
  it('the starting kit quivers ammo and sets the alternate weapon', () => {
    const r = newEngine('Ranger')
    const inv = r.w.hero.inv
    expect(inv.quiver && /arrow/.test(r.itemName(inv.quiver))).toBe(true)
    expect(r.itemName(inv.quiver!)).toMatch(/\(in quiver\)/)
    expect(inv.swapWeapon && /bow/.test(r.itemName(inv.swapWeapon))).toBe(true)
    const v = newEngine()
    expect(v.itemName(v.w.hero.inv.swapWeapon!)).toMatch(/dagger \(alternate weapon; not wielded\)/)
  })

  it('Q readies a stack and f fires it', () => {
    const g = newEngine()
    const darts = give(g, O.DART, 10)
    keys(g, 'Q', darts.invlet!)
    expect(history(g)).toMatch(new RegExp(`${darts.invlet} - .*darts \\(at the ready\\)\\.`))
    expect(g.w.hero.inv.quiver).toBe(darts)
    keys(g, 'f', side(g) > 0 ? 'l' : 'h')
    expect(darts.quan).toBeLessThan(10)
    keys(g, 'Q', darts.invlet!)
    expect(history(g)).toMatch(/That ammunition is already readied!/)
    keys(g, 'Q', '-')
    expect(history(g)).toMatch(/You now have no ammunition readied\./)
  })

  it('f with an empty quiver asks, or autoquivers with the option', () => {
    const g = newEngine()
    g.w.hero.inv.setQuiver(null)
    keys(g, 'f')
    expect(history(g)).toMatch(/You have no ammunition readied\./)
    keys(g, 'Escape')
    g.options.autoquiver = true
    const daggers = g.w.hero.inv.getItems().find(o => o.otyp === O.DAGGER)!
    g.w.hero.inv.setSwapWeapon(null)
    keys(g, 'f')
    expect(history(g)).toMatch(new RegExp(`You ready: ${daggers.invlet} - .*dagger`))
    keys(g, 'Escape')
  })

  it('readying the wielded weapon asks first', () => {
    const g = newEngine()
    const sword = g.w.hero.inv.weapon!
    keys(g, 'Q', sword.invlet!)
    expect(g.getView().prompt).toMatch(/You are wielding that\. {2}Ready it instead\?/)
    keys(g, 'n')
    expect(history(g)).toMatch(/remains wielded\./)
    keys(g, 'Q', sword.invlet!, 'y')
    expect(history(g)).toMatch(/You are now empty handed\./)
    expect(g.w.hero.inv.quiver).toBe(sword)
  })
})

describe('looking at things', () => {
  it('; describes a monster, the hero and the floor', () => {
    const g = newEngine()
    const dog = place(g, 'jackal', 1, 0, { hostile: true })
    const dx = dog.position.x - g.heroPos.x
    keys(g, ';', dx > 0 ? 'l' : 'h', '.')
    expect(history(g)).toMatch(/d {8}a dog or other canine \(jackal\)/)
    keys(g, ';', '.')
    expect(history(g)).toMatch(/@ {8}a human or elf \(human valkyrie called Tester\)/)
    keys(g, ';', 'j', '.')
    expect(history(g)).toMatch(/\. {8}a doorway or the floor of a room or .*\(floor of a room\)/)
  })

  it('/ by symbol lists every meaning', () => {
    const g = newEngine()
    expect(screenDescription(g, '#', null)).toMatch(/^# {8}an iron bars or a tree or a corridor or a lit corridor or a sink/)
    expect(screenDescription(g, '^', null)).toBe('^        a trap')
    keys(g, '/', '?')
    for (const c of 'd') g.handleKey({ key: c })
    keys(g, 'Enter')
    expect(history(g)).toMatch(/d {8}a dog or other canine/)
  })

  it('an altar shows its alignment', () => {
    const g = newEngine()
    const x = g.heroPos.x + side(g), y = g.heroPos.y
    g.level.at(x, y).typ = Terrain.ALTAR
    g.level.at(x, y).altarAlign = 1
    g.updateVision()
    keys(g, ';', side(g) > 0 ? 'l' : 'h', '.')
    expect(history(g)).toMatch(/_ {8}an iron chain or an altar \(lawful altar\)/)
  })

  it('& tells what a key does', () => {
    const g = newEngine()
    keys(g, '&', 'Q')
    expect(history(g)).toMatch(/Q {7}Select ammunition for quiver/)
    keys(g, '&', '~')
    expect(history(g)).toMatch(/I've never heard of such commands\./)
  })

  it('#terrain shows the bare map until a pick', () => {
    const g = newEngine()
    const x = g.heroPos.x + side(g), y = g.heroPos.y
    g.level.placeObject(g.newObject(O.LONG_SWORD, false), x, y)
    g.updateVision()
    keys(g, '#')
    for (const c of 'terrain') g.handleKey({ key: c })
    keys(g, 'Enter', 'a')
    expect(history(g)).toMatch(/Showing known terrain only\.\.\./)
    expect(g.getView().map[y][x].ch).toBe('.')
    expect(g.getView().map[g.heroPos.y][g.heroPos.x].ch).not.toBe('@')
    keys(g, 'Escape')
    expect(g.getView().map[y][x].ch).toBe(')')
  })
})

describe('extended commands', () => {
  const ext = (g: GameEngine, cmd: string) => {
    keys(g, '#')
    for (const c of cmd) g.handleKey({ key: c })
    keys(g, 'Enter')
  }

  it('#adjust moves and swaps inventory letters', () => {
    const g = newEngine()
    const sword = g.w.hero.inv.weapon!
    const dagger = g.w.hero.inv.getItems().find(o => o.otyp === O.DAGGER)!
    const from = dagger.invlet!
    ext(g, 'adjust')
    keys(g, from, 'x')
    expect(history(g)).toMatch(/Moving: x - .*dagger/)
    ext(g, 'adjust')
    keys(g, 'x', sword.invlet!)
    expect(history(g)).toMatch(/Swapping: a - .*dagger/)
    expect(sword.invlet).toBe('x')
  })

  it('#tip empties a box onto the floor', () => {
    const g = newEngine()
    const box = g.newObject(O.LARGE_BOX, false)
    box.olocked = false
    box.otrapped = false
    box.spe = 0
    box.contents = [g.newObject(O.DAGGER, false), g.newObject(O.APPLE, false)]
    g.level.placeObject(box, g.heroPos.x, g.heroPos.y)
    ext(g, 'tip')
    keys(g, 'y')
    expect(history(g)).toMatch(/Objects spill out:/)
    expect(box.contents.length).toBe(0)
    expect(g.level.objectsAt(g.heroPos.x, g.heroPos.y).length).toBe(3)
  })

  it('#tip a horn of plenty spills food', () => {
    const g = newEngine()
    const horn = give(g, O.HORN_OF_PLENTY)
    horn.spe = 2
    ext(g, 'tip')
    keys(g, horn.invlet!)
    expect(history(g)).toMatch(/(Some food spill|A potion spills|Some potions spill) out\./)
    expect(horn.spe).toBe(0)
  })

  it('#turn makes undead flee or destroys them', () => {
    const g = newEngine('Priest')
    g.w.hero.player.level = 14
    const z = place(g, 'kobold zombie', 2)
    z.monsterClass = { ...z.monsterClass, magicResistance: 0 }
    ext(g, 'turn')
    expect(history(g)).toMatch(/Calling upon .*, you chant an arcane formula\./)
    expect(z.currentHP <= 0 || !monsterManager.getMonster(z.id) || z.fleeing).toBe(true)
    const v = newEngine()
    ext(v, 'turn')
    expect(history(v)).toMatch(/You don't know how to turn undead!/)
  })

  it('#wipe cleans cream off your face', () => {
    const g = newEngine()
    ext(g, 'wipe')
    expect(history(g)).toMatch(/Your face is already clean\./)
    g.w.hero.ucreamed = 6
    g.w.hero.timeouts.blind = 6
    ext(g, 'wipe')
    expect(history(g)).toMatch(/You've got the glop off\./)
    expect(g.w.hero.timeouts.blind).toBe(0)
  })

  it('#rub a magic lamp may release a djinni', () => {
    const g = newEngine()
    const lamp = give(g, O.MAGIC_LAMP)
    lamp.spe = 1
    for (let i = 0; i < 30 && lamp.otyp === O.MAGIC_LAMP; i++) {
      ext(g, 'rub')
      keys(g, lamp.invlet!)
      keys(g, 'Escape')
    }
    expect(lamp.otyp).toBe(O.OIL_LAMP)
    const lantern = give(g, O.BRASS_LANTERN)
    ext(g, 'rub')
    keys(g, lantern.invlet!)
    expect(history(g)).toMatch(/Rubbing the electric lamp is not particularly rewarding\./)
  })

  it('^T needs teleportitis and experience', () => {
    const g = newEngine()
    g.gameMode = 'normal'
    g.handleKey({ key: 't', ctrl: true })
    expect(history(g)).toMatch(/You don't know that spell\./)
    g.w.hero.player.intrinsics.add('teleportitis')
    g.handleKey({ key: 't', ctrl: true })
    expect(history(g)).toMatch(/You are not able to teleport at will\./)
    g.w.hero.player.level = 12
    g.w.hero.player.energy = 50
    const before = { ...g.heroPos }
    g.handleKey({ key: 't', ctrl: true })
    expect(g.w.hero.player.energy).toBe(20)
    expect(g.heroPos.x !== before.x || g.heroPos.y !== before.y).toBe(true)
  })
})

describe('hallucination', () => {
  it('random monster names include bogus ones, and colors are silly', () => {
    const g = newEngine()
    g.w.hero.timeouts.hallu = 100
    const names = new Set<string>()
    for (let i = 0; i < 400; i++) names.add(rndmonnam(g))
    const bogus = BOGUSMONS.map(b => b.replace(/^[-_+|=]/, ''))
    expect([...names].some(n => bogus.includes(n))).toBe(true)
    expect(HCOLORS).toContain(hcolor(g, 'black'))
    g.w.hero.timeouts.hallu = 0
    expect(hcolor(g, 'black')).toBe('black')
  })

  it('a hallucinated monster name comes from the list', () => {
    const g = newEngine()
    const mon = place(g, 'jackal')
    g.w.hero.timeouts.hallu = 100
    expect(g.monName(mon)).not.toBe('the jackal')
  })
})

describe('end-of-game disclosure', () => {
  it('asks the DYWYPI questions before the tombstone', () => {
    const g = newEngine()
    g.gameMode = 'normal'
    const jackal = place(g, 'jackal')
    g.killMonster(jackal, true)
    g.done('died', 'killed by a test')
    expect(g.getView().prompt).toMatch(/Do you want your possessions identified\? \[ynq\] \(n\)/)
    keys(g, 'y')
    expect(overlayText(g)).toMatch(/long sword/)
    keys(g, 'Escape')
    expect(g.getView().prompt).toMatch(/Do you want to see your attributes\?/)
    keys(g, 'n')
    expect(g.getView().prompt).toMatch(/Do you want an account of creatures vanquished\?/)
    keys(g, 'y')
    expect(overlayText(g)).toMatch(/Vanquished creatures:[\s\S]*a jackal/)
    keys(g, ' ')
    expect(g.getView().prompt).toMatch(/Do you want to see your conduct\?/)
    keys(g, 'n', 'n')
    expect(g.getView().phase).toBe('gameover')
  })

  it('q skips the rest', () => {
    const g = newEngine()
    g.gameMode = 'normal'
    g.w.genocided = [pm('jackal')]
    g.done('died', 'killed by a test')
    keys(g, 'q')
    expect(g.getView().phase).toBe('gameover')
  })
})
