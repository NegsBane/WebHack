import { describe, it, expect, beforeEach } from 'vitest'
import { GameEngine } from '@/game/GameEngine'
import { Terrain, TrapType, DoorState } from '@/game/world/Level'
import { maketrap } from '@/game/world/Traps'
import { makemon } from '@/game/monsters/MonsterGen'
import { MONSTER_LIST } from '@/data/monsters'
import { ObjectType } from '@/game/items/Items'
import { monsterManager } from '@/systems/monsterManager'
import { DEFAULT_OPTIONS, loadOptions } from '@/game/Options'
import { MAP_SYMBOLS } from '@/game/help'
import { MONSTER_TILES, OBJECT_TILES, OTHER_TILES } from '@/data/generated/tileData'

function newEngine(seed = 41): GameEngine {
  const g = new GameEngine()
  g.newGame({ name: 'Tester', role: 'Valkyrie', race: 'Human', alignment: 'Neutral', mode: 'wizard', seed })
  for (const m of monsterManager.getMonstersOnLevel(g.z)) monsterManager.destroyMonster(m.id)
  return g
}
/** a clear lit strip of floor east of the hero */
function corridor(g: GameEngine, len = 8): void {
  const { x, y } = g.heroPos
  for (let dx = -1; dx <= len; dx++) for (let dy = -1; dy <= 1; dy++) {
    if (!g.level.isOk(x + dx, y + dy)) continue
    const loc = g.level.at(x + dx, y + dy)
    loc.typ = Terrain.ROOM
    loc.lit = true
    loc.seenOnce = true
    g.level.objects.delete(`${x + dx},${y + dy}`)
    g.level.removeTrap(x + dx, y + dy)
  }
  g.updateVision()
}

beforeEach(() => {
  try { localStorage.clear() } catch { /* no storage */ }
})

describe('options', () => {
  it('the options panel sets an option and remembers it', () => {
    const g = newEngine()
    expect(g.options.autopickup).toBe(DEFAULT_OPTIONS.autopickup)
    g.setOption('autopickup', !g.options.autopickup)
    expect(g.options.autopickup).toBe(!DEFAULT_OPTIONS.autopickup)
    expect(loadOptions().autopickup).toBe(!DEFAULT_OPTIONS.autopickup)
  })

  it('a saved tiled_map setting becomes the 16x16 tiles choice', () => {
    localStorage.setItem('webhack2-options', JSON.stringify({ tiledMap: true }))
    expect(loadOptions().tileset).toBe('nh16')
    expect('tiledMap' in loadOptions()).toBe(false)
    localStorage.setItem('webhack2-options', JSON.stringify({ tiledMap: true, tileset: 'nh64' }))
    expect(loadOptions().tileset).toBe('nh64')
  })

  it('text options are checked before they are set', () => {
    const g = newEngine()
    expect(g.setOptionText('statushilites', 'x')).not.toBeNull()
    expect(g.setOptionText('statushilites', '5')).toBeNull()
    expect(g.options.statushilites).toBe(5)
    expect(g.setOptionText('pickupTypes', '$?Q')).toBeNull()
    expect(g.options.pickupTypes).toBe('$?')
    expect(g.setOptionText('hiliteStatus', 'nonsense')).not.toBeNull()
    expect(g.setOptionText('hiliteStatus', 'hitpoints/always/green')).toBeNull()
    expect(g.options.hiliteStatus).toEqual(['hitpoints/always/green'])
    expect(g.setOptionText('disclose', 'zz')).not.toBeNull()
    expect(loadOptions().statushilites).toBe(5)
  })

  it('the welcome goes to the title bar, not the message line', () => {
    const g = newEngine()
    expect(g.getView().greeting).toMatch(/^Hello Tester, welcome to WebHack!/)
    expect(g.getView().messages.join(' ')).not.toMatch(/welcome/)
  })

  it('pickup_types limits autopickup', () => {
    const g = newEngine()
    corridor(g)
    g.setOption('autopickup', true)
    g.setOption('pickupTypes', '$')
    const { x, y } = g.heroPos
    const gold = g.newObject(ObjectType.GOLD_PIECE, false)
    gold.quan = 42
    g.level.placeObject(gold, x + 1, y)
    g.level.placeObject(g.newObject(ObjectType.ROCK, false), x + 2, y)
    g.handleKey({ key: 'l' })
    expect(g.w.hero.inv.getItems().some(o => o.otyp === ObjectType.GOLD_PIECE && o.quan >= 42)).toBe(true)
    g.handleKey({ key: 'l' })
    expect(g.w.hero.inv.getItems().some(o => o.otyp === ObjectType.ROCK)).toBe(false)
  })

  it('number_pad makes the digits move', () => {
    const g = newEngine()
    corridor(g)
    g.setOption('numberPad', true)
    const x0 = g.heroPos.x
    g.handleKey({ key: '6' })
    expect(g.heroPos.x).toBe(x0 + 1)
  })
})

describe('mouse and touch', () => {
  it('clicking next to the hero steps there; clicking further travels', () => {
    const g = newEngine()
    corridor(g, 10)
    const { x, y } = g.heroPos
    g.clickMap(x + 1, y)
    expect(g.heroPos).toEqual({ x: x + 1, y })
    g.clickMap(x + 7, y)
    expect(g.heroPos).toEqual({ x: x + 7, y })
  })

  it('clicking the hero searches; _ is no longer a command', () => {
    const g = newEngine()
    corridor(g)
    const t0 = g.w.turn
    g.clickMap(g.heroPos.x, g.heroPos.y)
    expect(g.w.turn).toBe(t0 + 1)
    expect(g.getView().messages.join(' ')).not.toMatch(/Unknown command/)
    g.handleKey({ key: '_' })
    expect(g.getView().prompt).toBeNull()
  })

  it('a click answers a position question', () => {
    const g = newEngine()
    corridor(g)
    let picked: { x: number; y: number } | null = null
    g.getpos('Pick a spot.', p => { picked = p })
    expect(g.getView().prompt).toMatch(/Pick a position/)
    g.clickMap(g.heroPos.x + 3, g.heroPos.y)
    expect(picked).toEqual({ x: g.heroPos.x + 3, y: g.heroPos.y })
  })

  it('yes/no questions offer their answers to the interface', () => {
    const g = newEngine()
    g.yn('Really?', () => undefined, 'ynq', 'n')
    expect(g.getView().choices).toBe('ynq')
  })
})

describe('map symbols key', () => {
  it('every symbol names tiles that exist, and the view carries the hero tile', () => {
    for (const { sym, tiles } of MAP_SYMBOLS) {
      for (const ref of tiles) {
        if (ref === 'hero') continue
        const name = ref.slice(ref.indexOf(':') + 1)
        const found = ref.startsWith('other:') ? OTHER_TILES[name] : OBJECT_TILES.find(t => t[0] === name)?.[2]
        expect(found, `${sym}: ${ref}`).toBeTypeOf('number')
      }
    }
    expect(newEngine().getView().heroTile).toBe(MONSTER_TILES.valkyrie[1])
  })
})

describe('character panel', () => {
  it('shows the experience level and points, and the points the next level needs', () => {
    const g = newEngine()
    const s0 = g.getView().status!
    expect([s0.xlvl, s0.exp, s0.expNext]).toEqual([1, 0, 20])
    g.gainExperience(25)
    const s1 = g.getView().status!
    expect([s1.xlvl, s1.exp, s1.expNext]).toEqual([2, 25, 40])
  })
})

describe('attributes and spells tabs', () => {
  it('the view carries the attributes and spells; ^P, ^X and + are gone', () => {
    const g = new GameEngine()
    g.newGame({ name: 'Merlin', role: 'Wizard', race: 'Human', alignment: 'Neutral', mode: 'wizard', seed: 7 })
    const v = g.getView()
    const labels = v.attributes!.facts.map(([k]) => k)
    expect(labels).not.toContain('You are')
    expect(labels).not.toContain('Experience')
    expect(labels).not.toContain('Location')
    expect(labels).not.toContain('Turn')
    expect(labels).not.toContain('Deepest level')
    expect(v.deepest).toBe(1)
    expect(labels).toEqual(expect.arrayContaining(['Alignment record', 'Luck', 'Prayer']))
    expect(v.attributes!.skills.some(s => s.name === 'attack spells')).toBe(true)
    expect(v.spells!.length).toBeGreaterThan(0)
    expect(v.spells![0]).toMatchObject({ letter: 'a', name: 'force bolt', level: 1, school: 'attack' })
    for (const k of [{ key: 'p', ctrl: true }, { key: 'x', ctrl: true }, { key: '+' }]) {
      g.handleKey(k)
      expect(g.getView().overlay).toBeNull()
    }
  })
})

describe('log tabs and removed keys', () => {
  it('the view carries discoveries and the dungeon overview; \\, ^O, *, $ and I open nothing', () => {
    const g = newEngine()
    const v = g.getView()
    // a Valkyrie knows her starting kit's weapons and armor
    expect(v.discoveries!.map(d => d.heading)).toContain('Weapons')
    expect(v.discoveries!.every(d => d.items.length > 0)).toBe(true)
    expect(v.dungeon![0]).toMatchObject({ name: 'The Dungeons of Doom', from: 1 })
    expect(v.dungeon![0].levels[0]).toMatchObject({ depth: 1, here: true })
    for (const k of [{ key: 'o', ctrl: true }, { key: '*' }, { key: '$' }, { key: 'I' }, { key: '\\' }]) {
      g.handleKey(k)
      expect(g.getView().overlay).toBeNull()
      g.handleKey({ key: 'Escape' })
    }
  })
})

describe('the inventory right-click menu', () => {
  const ids = (g: GameEngine, re: RegExp) => g.getView().inventory!.find(l => re.test(l.text))!.actions!.map(a => a.id)

  it('offers equip / unequip, eat, quaff and drop to suit each object', () => {
    const g = newEngine()
    expect(ids(g, /long sword/)).toEqual(['unwield', 'drop'])
    expect(ids(g, /dagger/)).toEqual(['wield', 'unready', 'drop'])
    expect(ids(g, /small shield/)).toEqual(['takeoff', 'drop'])
    expect(ids(g, /food ration/)).toEqual(['eat', 'drop'])
    const potion = g.w.hero.inv.addItem(g.newObject(ObjectType.POT_WATER, false))
    expect(g.getView().inventory!.find(l => l.oid === potion.oid)!.actions!.map(a => a.id)).toEqual(['quaff', 'drop'])
  })

  it('unequips and equips a weapon, and puts on and removes a ring', () => {
    const g = newEngine()
    corridor(g)
    const inv = g.w.hero.inv
    const sword = inv.weapon!
    g.inventoryAction('unwield', [sword.oid])
    expect(inv.weapon).toBeUndefined()
    g.inventoryAction('wield', [sword.oid])
    expect(inv.weapon).toBe(sword)
    const ring = inv.addItem(g.newObject(ObjectType.RIN_PROTECTION_FROM_SHAPE_CHANGERS, false))
    ring.cursed = false
    g.inventoryAction('puton', [ring.oid])
    expect(g.getView().prompt).toMatch(/Which ring-finger/)
    g.handleKey({ key: 'r' })
    expect(inv.isWorn(ring)).toBe(true)
    g.inventoryAction('remove', [ring.oid])
    expect(inv.isWorn(ring)).toBe(false)
  })

  it('drops one of a stack, or several things in one move', () => {
    const g = newEngine()
    corridor(g)
    const { x, y } = g.heroPos
    const darts = g.newObject(ObjectType.DART, false)
    darts.quan = 3
    const stack = g.w.hero.inv.addItem(darts)
    g.inventoryAction('dropone', [stack.oid])
    expect(stack.quan).toBe(2)
    expect(g.level.objectsAt(x, y).some(o => o.otyp === ObjectType.DART && o.quan === 1)).toBe(true)
    const food = g.w.hero.inv.getItems().find(o => o.otyp === ObjectType.FOOD_RATION)!
    const turn = g.w.turn
    g.inventoryAction('drop', [stack.oid, food.oid])
    expect(g.w.hero.inv.getItems()).not.toContain(stack)
    expect(g.w.hero.inv.getItems()).not.toContain(food)
    expect(g.w.turn).toBe(turn + 1)
  })

  it('d, D, w, x, P, R, A, W, T and X are no longer commands', () => {
    const g = newEngine()
    const weapon = g.w.hero.inv.weapon
    for (const key of ['d', 'D', 'w', 'x', 'P', 'R', 'A', 'W', 'T', 'X']) {
      g.handleKey({ key })
      expect(g.getView().prompt).toBeNull()
      expect(g.getView().overlay).toBeNull()
    }
    expect(g.w.hero.inv.weapon).toBe(weapon)
  })
})

describe('the command bar', () => {
  it('Rest passes one move; . no longer rests; nothing runs while a question waits', () => {
    const g = newEngine()
    corridor(g)
    const t0 = g.w.turn
    g.runCommand('rest')
    expect(g.w.turn).toBe(t0 + 1)
    g.handleKey({ key: '.' })
    expect(g.w.turn).toBe(t0 + 1)
    g.yn('Really?', () => undefined)
    g.runCommand('rest')
    expect(g.w.turn).toBe(t0 + 1)
    expect(g.getView().messages).toContain('Finish the current command first.')
  })

  it('Pick up takes what is here; , no longer picks up', () => {
    const g = newEngine()
    corridor(g)
    const { x, y } = g.heroPos
    const gem = g.newObject(ObjectType.RUBY, false)
    g.level.placeObject(gem, x, y)
    g.handleKey({ key: ',' })
    expect(g.level.objectsAt(x, y)).toContain(gem)
    g.runCommand('pickup')
    expect(g.w.hero.inv.getItems()).toContain(gem)
    g.runCommand('pickup')
    expect(g.getView().messages).toContain('There is nothing here to pick up.')
  })
})

describe('Search', () => {
  it('takes a move; s is no longer a command', () => {
    const g = newEngine()
    corridor(g)
    const t0 = g.w.turn
    g.handleKey({ key: 's' })
    expect(g.w.turn).toBe(t0)
    g.runCommand('search')
    expect(g.w.turn).toBe(t0 + 1)
  })

  it('finds hidden traps next to the hero', () => {
    const g = newEngine()
    corridor(g)
    const trap = maketrap(g.level, g.heroPos.x + 1, g.heroPos.y, TrapType.ARROW_TRAP)!
    trap.tseen = false
    for (let i = 0; i < 200 && !trap.tseen; i++) g.runCommand('search')
    expect(trap.tseen).toBe(true)
    expect(g.w.messageHistory.join(' ')).toMatch(/You find an arrow trap\./)
  })

  it('finds a mimic in disguise', () => {
    const g = newEngine()
    corridor(g)
    const mim = makemon(g.rng, MONSTER_LIST.findIndex(p => p.name === 'small mimic'), g.heroPos.x + 1, g.heroPos.y, g.level, g.heroForMonsters(), g.w.turn, { noInventory: true })!
    mim.disguise = { symbol: ']', color: 7 }
    mim.mundetected = false
    g.runCommand('search')
    expect(mim.disguise).toBeUndefined()
    expect(g.w.messageHistory.join(' ')).toMatch(/You find a small mimic\./)
  })

  it('lenses make hidden doors easier to find', () => {
    // average searches to find an adjacent hidden door, without and with lenses
    const average = (lenses: boolean) => {
      let total = 0
      for (let seed = 1; seed <= 30; seed++) {
        const g = newEngine(seed)
        corridor(g)
        if (lenses) {
          const l = g.w.hero.inv.addItem(g.newObject(ObjectType.LENSES, false))
          g.w.hero.blindfolded = l.oid
        }
        const door = g.level.at(g.heroPos.x + 1, g.heroPos.y)
        door.typ = Terrain.SDOOR
        let n = 0
        while (door.typ === Terrain.SDOOR && n < 200) { g.runCommand('search'); n++ }
        total += n
      }
      return total / 30
    }
    expect(average(true)).toBeLessThan(average(false))
  })
})

describe('Look here, Go up / down and Pay', () => {
  it('run from the command bar; :, <, > and p are no longer commands', () => {
    const g = newEngine()
    const L1 = g.level
    g.w.hero.player.position = { ...L1.dnstair! }
    g.updateVision()
    for (const key of [':', '<', '>', 'p']) g.handleKey({ key })
    expect(g.w.depth).toBe(1)
    g.runCommand('look')
    expect(g.getView().messages.join(' ')).toMatch(/staircase down/)
    g.runCommand('stairs')
    expect(g.w.depth).toBe(2)
    g.runCommand('stairs')
    expect(g.w.depth).toBe(1)
    g.runCommand('pay')
    expect(g.getView().messages.join(' ')).toMatch(/no shopkeeper here/)
  })
})

describe('extended commands on the command bar', () => {
  it('run by name; # no longer opens a prompt; polyself only in wizard mode', () => {
    const g = newEngine()
    g.handleKey({ key: '#' })
    expect(g.getView().prompt).toBeNull()
    g.runExtended('version')
    expect(g.getView().messages.join(' ')).toMatch(/WebHack 2\.\d+\.\d+, a web port of NetHack 3\.6\.7/)
    g.runExtended('conduct')
    expect(g.getView().overlay?.title).toBe('Voluntary challenges')
    g.handleKey({ key: 'Escape' })
    expect(g.getView().wizard).toBe(true)
    g.gameMode = 'normal'
    expect(g.getView().wizard).toBe(false)
    g.runExtended('polyself')
    expect(g.getView().messages.join(' ')).toMatch(/unknown extended command/)
  })

  it('a, E, ^D, C, \\ and v are no longer commands', () => {
    const g = newEngine()
    for (const k of [{ key: 'a' }, { key: 'E' }, { key: 'd', ctrl: true }, { key: 'C' }, { key: '\\' }, { key: 'v' }]) {
      g.handleKey(k)
      expect(g.getView().prompt).toBeNull()
      expect(g.getView().overlay).toBeNull()
      expect(g.getView().messages.join(' ')).not.toMatch(/WebHack, a web port/)
    }
    g.runExtended('kick')
    expect(g.getView().prompt).toMatch(/In what direction\?/)
  })
})

describe('item and direction commands on the command bar', () => {
  it('e, q, r, z, Z, t, f, Q, o, c, F and ^ are no longer commands; the buttons ask as the keys did', () => {
    const g = newEngine()
    for (const key of ['e', 'q', 'r', 'z', 'Z', 't', 'f', 'Q', 'o', 'c', 'F', '^']) {
      g.handleKey({ key })
      expect(g.getView().prompt).toBeNull()
      expect(g.getView().overlay).toBeNull()
    }
    const asks: Array<[Parameters<GameEngine['runCommand']>[0], RegExp]> = [
      ['eat', /What do you want to eat\?/], ['throw', /What do you want to throw\?/], ['quiver', /What do you want to ready\?/],
      ['door', /In what direction\?/], ['fight', /In what direction\?/], ['idtrap', /Where\?/]
    ]
    for (const [id, re] of asks) {
      g.runCommand(id)
      expect(g.getView().prompt ?? '').toMatch(re)
      g.handleKey({ key: 'Escape' })
    }
  })
})

describe('hidden counters made visible', () => {
  it('the Conditions section lists timed and situational states with turns left', () => {
    const g = newEngine()
    expect(g.getView().conditions).toEqual([])
    const h = g.w.hero
    h.timeouts.confusion = 7
    h.timeouts.stoned = 4
    h.timeouts.woundedLegs = 30
    h.upolyd = MONSTER_LIST.findIndex(m => m.name === 'xorn')
    h.mtimedone = 120
    const c = g.getView().conditions!
    expect(c).toContainEqual({ name: 'Confused', detail: '7 turns left', field: 'condition-Conf' })
    expect(c).toContainEqual({ name: 'Turning to stone', detail: '4 turns left', field: 'condition-Stone' })
    expect(c).toContainEqual({ name: 'Wounded legs', detail: '30 turns left', field: undefined })
    expect(c).toContainEqual({ name: 'Polymorphed into a xorn', detail: '120 turns left', field: undefined })
  })

  it('nutrition, prayer, exercise and skill practice are in the view', () => {
    const g = newEngine()
    const h = g.w.hero
    expect(g.getView().status!.nutrition).toBe(h.hunger)
    h.prayerTimeout = 0
    let a = g.getView().attributes!
    expect(a.prayerSafe).toBe(true)
    h.prayerTimeout = 250
    a = g.getView().attributes!
    expect(a.prayerSafe).toBe(false)
    expect(a.facts.find(([k]) => k === 'Prayer')![1]).toMatch(/too soon: about 250 more turns \(prayer timeout 250\)/)
    expect(a.exercise.map(e => e.attr)).toEqual(['strength', 'dexterity', 'constitution', 'wisdom'])
    const sword = a.skills.find(s => s.name === 'long sword')!
    expect(sword).toMatchObject({ level: 'Basic', max: 'Expert' })
    expect(sword.needed).toBeGreaterThan(0)
  })
})

describe('combined door and stairs buttons', () => {
  it('Door opens a closed door and closes an open one', () => {
    const g = newEngine()
    corridor(g)
    const { x, y } = g.heroPos
    const loc = g.level.at(x + 1, y)
    loc.typ = Terrain.DOOR
    loc.door = DoorState.CLOSED
    for (let i = 0; i < 20 && (loc.door as DoorState) !== DoorState.ISOPEN; i++) {
      g.runCommand('door')
      g.handleKey({ key: 'l' })
    }
    expect(loc.door).toBe(DoorState.ISOPEN)
    g.runCommand('door')
    g.handleKey({ key: 'l' })
    expect(loc.door).toBe(DoorState.CLOSED)
  })

  it('Go up / down follows the stairs here, and says when there are none', () => {
    const g = newEngine()
    corridor(g)
    // the game starts on the up stairs: step off them
    g.w.hero.player.position = { x: g.heroPos.x + 1, y: g.heroPos.y }
    g.runCommand('stairs')
    expect(g.getView().messages).toContain('There are no stairs or ladder here.')
    g.w.hero.player.position = { ...g.level.dnstair! }
    g.runCommand('stairs')
    expect(g.w.depth).toBe(2)
    g.runCommand('stairs')
    expect(g.w.depth).toBe(1)
  })
})
