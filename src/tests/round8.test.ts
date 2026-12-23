import { describe, it, expect } from 'vitest'
import { GameEngine } from '@/game/GameEngine'
import { Terrain } from '@/game/world/Level'
import { ObjectType } from '@/game/items/Items'
import { MONSTER_LIST } from '@/data/monsters'
import { monsterManager } from '@/systems/monsterManager'
import { makemon } from '@/game/monsters/MonsterGen'
import { mattacku } from '@/game/combat/Melee'
import * as MonFight from '@/game/monsters/MonFight'
import * as Worm from '@/game/monsters/Worm'
import { meatmetal, eatBars } from '@/game/monsters/MonEat'
import { MonsterAIState } from '@/types/gameMonster'

const O = ObjectType
const pm = (name: string) => MONSTER_LIST.findIndex(m => m.name === name)
const history = (g: GameEngine) => [...g.w.messageHistory, ...g.getView().messages].join(' ')

function newEngine(role = 'Valkyrie', seed = 11): GameEngine {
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
const place = (g: GameEngine, name: string, dx = 1, dy = 0, hostile = true) =>
  makemon(g.rng, pm(name), g.heroPos.x + dx * side(g), g.heroPos.y + dy, g.level, g.heroForMonsters(), g.w.turn, { noInventory: true, hostile, peaceful: !hostile })!
const give = (g: GameEngine, otyp: number) => {
  const o = g.w.hero.inv.addItem(g.newObject(otyp, false))
  o.cursed = false
  return o
}
const fight = (g: GameEngine, a: ReturnType<typeof place>, d: ReturnType<typeof place>, n: number, stop: () => boolean) => {
  for (let i = 0; i < n && !stop(); i++) {
    a.frozenTimer = 0
    a.aiState = MonsterAIState.WANDERING
    MonFight.mattackm(g, a, d)
  }
}

describe('monster against monster', () => {
  it('touching a cockatrice bare-handed turns the attacker to stone', () => {
    const g = newEngine()
    const orc = place(g, 'hill orc', 2)
    const cock = place(g, 'cockatrice', 3)
    cock.currentHP = cock.maxHP = 500
    fight(g, orc, cock, 30, () => orc.currentHP <= 0)
    expect(history(g)).toMatch(/The hill orc turns to stone!/)
    expect(g.level.objectsAt(orc.position.x, orc.position.y).some(o => o.otyp === O.STATUE)).toBe(true)
  })

  it('a floating eye freezes the monster that hits it', () => {
    const g = newEngine()
    const orc = place(g, 'hill orc', 2)
    const eye = place(g, 'floating eye', 3)
    eye.currentHP = eye.maxHP = 500
    fight(g, orc, eye, 40, () => !!orc.frozenTimer)
    expect(history(g)).toMatch(/The hill orc is frozen by the floating eye's gaze!/)
  })

  it('a leprechaun steals gold from another monster', () => {
    const g = newEngine()
    const lep = place(g, 'leprechaun', 2)
    const orc = place(g, 'hill orc', 3)
    orc.currentHP = orc.maxHP = 500
    orc.minvent = [{ ...g.newObject(O.GOLD_PIECE, false), quan: 50 }]
    fight(g, lep, orc, 40, () => !orc.minvent?.length)
    expect(history(g)).toMatch(/The leprechaun steals some gold from the hill orc\./)
    expect(lep.minvent?.some(o => o.otyp === O.GOLD_PIECE)).toBe(true)
  })

  it('an engulfer swallows a monster and spits it back out', () => {
    const g = newEngine()
    const fog = place(g, 'fog cloud', 2)
    const newt = place(g, 'newt', 3)
    newt.currentHP = newt.maxHP = 500
    const at = { ...newt.position }
    fight(g, fog, newt, 40, () => /swallows/.test(history(g)))
    expect(history(g)).toMatch(/The fog cloud swallows the newt\./)
    expect(newt.position).toEqual(at)
    expect(monsterManager.getMonsterAt(at.x, at.y, g.z)).toBe(newt)
  })

  it('a pet breathes at a lined-up enemy', () => {
    const g = newEngine()
    const pup = place(g, 'winter wolf cub', 1, 0, false)
    pup.mtame = 10
    const jackal = place(g, 'jackal', 4)
    jackal.currentHP = jackal.maxHP = 500
    expect(MonFight.bestTarget(g, pup)).toBe(jackal)
    fight(g, pup, jackal, 60, () => /breathes frost/.test(history(g)))
    expect(history(g)).toMatch(/The winter wolf cub breathes frost!/)
  })

  it('magic cancellation counts the best worn armor', () => {
    const g = newEngine()
    const h = g.w.hero
    for (const o of h.inv.getItems()) if (h.inv.isWorn(o)) h.inv.takeOff(o)
    expect(MonFight.magicNegation(g, 'hero')).toBe(0)
    const cloak = give(g, O.CLOAK_OF_PROTECTION)
    h.inv.wear(cloak)
    expect(MonFight.magicNegation(g, 'hero')).toBe(3)
  })
})

describe('monster attacks on the hero', () => {
  it('a mind flayer eats your brain', () => {
    const g = newEngine()
    const h = g.w.hero
    for (const o of h.inv.getItems()) if (h.inv.isWorn(o)) h.inv.takeOff(o)
    const fl = place(g, 'mind flayer')
    const int = h.player.attributes.intelligence = 18
    for (let i = 0; i < 40 && h.player.attributes.intelligence === int; i++) {
      h.player.hitPoints = 500
      mattacku(g, fl)
    }
    expect(history(g)).toMatch(/Your brain is eaten!/)
    expect(h.player.attributes.intelligence).toBeLessThan(int)
  })

  it('an eel wraps around you and drowns you', () => {
    const g = newEngine()
    const eelSpot = { x: g.heroPos.x + side(g), y: g.heroPos.y }
    g.level.at(eelSpot.x, eelSpot.y).typ = Terrain.POOL
    const eel = place(g, 'giant eel')
    for (let i = 0; i < 200 && !/drowns you/.test(history(g)); i++) {
      g.w.hero.player.hitPoints = 500
      eel.mux = undefined
      mattacku(g, eel)
    }
    expect(history(g)).toMatch(/The giant eel swings itself around you!/)
    expect(history(g)).toMatch(/The giant eel drowns you\.\.\./)
  })

  it("a xan pricks your leg; a disenchanter drains your armor", () => {
    const g = newEngine()
    const h = g.w.hero
    for (const o of h.inv.getItems()) if (h.inv.isWorn(o)) h.inv.takeOff(o)
    const xan = place(g, 'xan')
    for (let i = 0; i < 40 && !h.timeouts.woundedLegs; i++) {
      h.player.hitPoints = 500
      mattacku(g, xan)
    }
    expect(history(g)).toMatch(/The xan pricks your (left|right) leg!/)
    monsterManager.destroyMonster(xan.id)
    const mail = give(g, O.PLATE_MAIL)
    mail.spe = 3
    h.inv.wear(mail)
    const dis = place(g, 'disenchanter')
    for (let i = 0; i < 60 && mail.spe === 3; i++) {
      h.player.hitPoints = 500
      mattacku(g, dis)
    }
    expect(history(g)).toMatch(/Your plate mail seems less effective\./)
  })

  it('a hugging monster holds you until you pull free', () => {
    const g = newEngine()
    const bear = place(g, 'owlbear')
    for (let i = 0; i < 60 && !g.w.hero.ustuck; i++) {
      g.w.hero.player.hitPoints = 500
      mattacku(g, bear)
    }
    expect(history(g)).toMatch(/The owlbear grabs you!/)
    // trying to walk away
    const away = side(g) > 0 ? 'h' : 'l'
    g.handleKey({ key: away })
    expect(history(g)).toMatch(/You cannot escape from the owlbear!|You pull free from the owlbear\./)
  })
})

describe('theft and seduction', () => {
  it('a nymph charms worn armor off you, then steals it', () => {
    const g = newEngine()
    const h = g.w.hero
    for (const o of [...h.inv.getItems()]) { if (h.inv.isWorn(o)) h.inv.takeOff(o); h.inv.removeItem(o) }
    h.female = true
    const mail = give(g, O.PLATE_MAIL)
    h.inv.wear(mail)
    const nymph = place(g, 'water nymph')
    for (let i = 0; i < 40 && !/charms you/.test(history(g)); i++) {
      nymph.mcan = false
      mattacku(g, nymph)
    }
    expect(history(g)).toMatch(/charms you\. {2}You gladly start removing your mail\./)
    expect(h.afternmv).toBe('stealarm')
    for (let i = 0; i < 10 && h.inv.getItems().includes(mail); i++) g.handleKey({ key: 's' })
    expect(history(g)).toMatch(/steals a plate mail|steals an? .*plate mail/)
    expect(h.inv.getItems().includes(mail)).toBe(false)
  })

  it('an incubus seduces a female hero', () => {
    const g = newEngine()
    const h = g.w.hero
    h.female = true
    h.player.attributes.charisma = 3
    for (const o of [...h.inv.getItems()]) { if (h.inv.isWorn(o)) h.inv.takeOff(o) }
    const inc = place(g, 'incubus')
    for (let i = 0; i < 40 && !/Time stands still/.test(history(g)); i++) {
      inc.specUsed = 0
      inc.mcan = false
      h.player.hitPoints = 500
      mattacku(g, inc)
    }
    expect(history(g)).toMatch(/You feel very attracted to the incubus\./)
    expect(history(g)).toMatch(/Time stands still while you and the incubus lie in each other's arms\.\.\./)
  })
})

describe('long worms', () => {
  it('a long worm has a tail that follows it and blocks the way', () => {
    const g = newEngine()
    const worm = place(g, 'long worm', 2)
    Worm.wormgone(worm)
    Worm.initworm(g, worm, g.level, 3)
    expect(Worm.countWsegs(worm)).toBeGreaterThan(0)
    const seg = worm.wsegs![0]
    expect(monsterManager.getMonsterAt(seg.x, seg.y, g.z)).toBe(worm)
    const n = Worm.countWsegs(worm)
    const old = { ...worm.position }
    worm.wgrowtime = g.w.turn + 1000
    monsterManager.moveMonster(worm.id, { x: old.x, y: old.y - 1, z: g.z })
    Worm.wormMove(g, worm, old.x, old.y)
    expect(Worm.countWsegs(worm)).toBe(n)
    expect(worm.wsegs![worm.wsegs!.length - 1]).toEqual({ x: old.x, y: old.y })
    expect(monsterManager.getMonsterAt(old.x, old.y, g.z)).toBe(worm)
    g.killMonster(worm, true)
    expect(monsterManager.getMonsterAt(old.x, old.y, g.z)).toBeUndefined()
  })

  it('hitting the tail with a blade can cut it', () => {
    const g = newEngine()
    const worm = place(g, 'long worm', 3)
    worm.currentHP = worm.maxHP = 400
    Worm.wormgone(worm)
    worm.wsegs = []
    worm.wgrowtime = 0
    // a tail running from the worm toward the hero
    for (let i = 2; i >= 1; i--) {
      const s = { x: g.heroPos.x + i * side(g), y: g.heroPos.y }
      worm.wsegs.unshift(s)
      monsterManager.placeSegment(worm.id, s.x, s.y, g.z)
    }
    worm.wsegs.reverse()
    const dir = side(g) > 0 ? 'l' : 'h'
    for (let i = 0; i < 40 && !/cut/.test(history(g)) && worm.currentHP > 0; i++) {
      g.w.hero.player.hitPoints = 500
      g.handleKey({ key: 'F' })
      g.handleKey({ key: dir })
    }
    expect(history(g)).toMatch(/You cut (part of the tail off of the long worm|the long worm in half)\./)
  })
})

describe('monster life saving, troll corpses, eating metal, light', () => {
  it("a monster's amulet of life saving saves it", () => {
    const g = newEngine()
    const orc = place(g, 'hill orc', 2)
    const am = g.newObject(O.AMULET_OF_LIFE_SAVING, false)
    orc.minvent = [am]
    orc.wornOids = [am.oid]
    orc.currentHP = 0
    g.killMonster(orc, true)
    expect(history(g)).toMatch(/But wait\.\.\. .*The hill orc's medallion begins to glow! .*The hill orc looks much better! .*The medallion crumbles to dust!/)
    expect(orc.currentHP).toBe(orc.maxHP)
    expect(monsterManager.getMonster(orc.id)).toBe(orc)
  })

  it('troll corpses usually come back to life', () => {
    const g = newEngine()
    let revivers = 0
    for (let i = 0; i < 12; i++) {
      const troll = place(g, 'troll', 2)
      const { x, y } = troll.position
      troll.currentHP = 0
      g.killMonster(troll, false)
      const c = g.level.objectsAt(x, y).find(o => o.otyp === O.CORPSE && o.corpsenm === pm('troll'))
      if (c?.reviveAt) revivers++
      g.level.objects.delete(`${x},${y}`)
    }
    expect(revivers).toBeGreaterThan(3)
  })

  it('a rust monster eats iron; a gray ooze eats through bars', () => {
    const g = newEngine()
    const rm = place(g, 'rust monster', 2)
    const dagger = g.newObject(O.DAGGER, false)
    dagger.erodeproof = false
    g.level.placeObject(dagger, rm.position.x, rm.position.y)
    for (let i = 0; i < 20 && g.level.objectsAt(rm.position.x, rm.position.y).includes(dagger); i++) meatmetal(g, rm)
    expect(history(g)).toMatch(/The rust monster eats a dagger!/)
    const ooze = place(g, 'gray ooze', -2)
    g.level.at(ooze.position.x, ooze.position.y).typ = Terrain.IRONBARS
    eatBars(g, ooze)
    expect(history(g)).toMatch(/The gray ooze eats through the iron bars\./)
    expect(g.level.at(ooze.position.x, ooze.position.y).typ).not.toBe(Terrain.IRONBARS)
  })

  it('a lit lamp on the floor lights a dark room', () => {
    const g = newEngine()
    const { x, y } = g.heroPos
    for (let dx = -5; dx <= 5; dx++) for (let dy = -2; dy <= 2; dy++) if (g.level.isOk(x + dx, y + dy)) g.level.at(x + dx, y + dy).lit = false
    const far = { x: x + 4 * side(g), y }
    g.updateVision()
    expect(g.cansee(far.x, far.y)).toBe(false)
    const lamp = g.newObject(O.OIL_LAMP, false)
    lamp.lamplit = true
    g.level.placeObject(lamp, far.x, far.y)
    g.updateVision()
    expect(g.cansee(far.x, far.y)).toBe(true)
    expect(g.cansee(far.x - side(g), far.y)).toBe(true)
  })
})
