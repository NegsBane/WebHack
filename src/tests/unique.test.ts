import { describe, it, expect } from 'vitest'
import { GameEngine } from '@/game/GameEngine'
import { Terrain, DoorState } from '@/game/world/Level'
import { ObjectType } from '@/game/items/Items'
import { EquipmentSlot } from '@/types/inventory'
import { MonsterDisposition } from '@/types/gameMonster'
import { monsterManager } from '@/systems/monsterManager'
import { MONSTER_LIST } from '@/data/monsters'
import { MonsterAttackType as AT } from '@/data/generated/nethackConstants'
import { makemon } from '@/game/monsters/MonsterGen'
import { gazemu } from '@/game/monsters/MonsterRanged'
import { castFromAfar } from '@/game/monsters/MonsterSpells'
import * as Minion from '@/game/monsters/Minion'
import * as Shapeshift from '@/game/monsters/Shapeshift'

function newEngine(seed = 3): GameEngine {
  const g = new GameEngine()
  g.newGame({ name: 'Tester', role: 'Valkyrie', race: 'Human', alignment: 'Lawful', mode: 'wizard', seed })
  for (const m of monsterManager.getMonstersOnLevel(g.z)) monsterManager.destroyMonster(m.id)
  return g
}
const history = (g: GameEngine) => [...g.w.messageHistory, ...g.getView().messages].join(' ')
const pm = (name: string) => MONSTER_LIST.findIndex(m => m.name === name)
/** open floor around the hero */
function clearAround(g: GameEngine, r = 3): void {
  const { x, y } = g.heroPos
  for (let dx = -r; dx <= r; dx++) for (let dy = -1; dy <= 1; dy++) {
    if (!g.level.isOk(x + dx, y + dy)) continue
    g.level.at(x + dx, y + dy).typ = Terrain.ROOM
    g.level.at(x + dx, y + dy).lit = true
    g.level.objects.delete(`${x + dx},${y + dy}`)
    g.level.removeTrap(x + dx, y + dy)
  }
  g.updateVision()
}
const spawn = (g: GameEngine, name: string, dx: number, opts = {}) =>
  makemon(g.rng, pm(name), g.heroPos.x + dx, g.heroPos.y, g.level, g.heroForMonsters(), g.w.turn, opts)!

describe('demonic blackmail', () => {
  it('a demon prince demands a bribe and vanishes when paid', () => {
    const g = newEngine()
    clearAround(g)
    const gold = g.newObject(ObjectType.GOLD_PIECE, false)
    gold.quan = 5000
    g.w.hero.inv.addItem(gold)
    const demon = spawn(g, 'Asmodeus', 1)
    expect(demon.disposition).toBe(MonsterDisposition.PEACEFUL)
    expect(demon.minvis).toBe(true)
    expect(Minion.demonBlackmail(g, demon)).toBe(true)
    expect(history(g)).toMatch(/demands \d+ zorkmids? for safe passage\./)
    for (const ch of '5000') g.handleKey({ key: ch })
    g.handleKey({ key: 'Enter' })
    expect(history(g)).toMatch(/You give .* all your gold\./)
    expect(history(g)).toMatch(/vanishes, laughing about cowardly mortals\./)
    expect(monsterManager.getMonstersOnLevel(g.z).includes(demon)).toBe(false)
  })

  it('refusing to pay angers it', () => {
    const g = newEngine()
    clearAround(g)
    const gold = g.newObject(ObjectType.GOLD_PIECE, false)
    gold.quan = 5000
    g.w.hero.inv.addItem(gold)
    const demon = spawn(g, 'Asmodeus', 1)
    Minion.demonBlackmail(g, demon)
    g.handleKey({ key: '0' })
    g.handleKey({ key: 'Enter' })
    expect(history(g)).toMatch(/You refuse\./)
    expect(history(g)).toMatch(/gets angry\.\.\./)
    expect(demon.disposition).toBe(MonsterDisposition.HOSTILE)
  })
})

describe('Medusa', () => {
  it('her gaze is reflected back and turns her to stone', () => {
    const g = newEngine()
    clearAround(g)
    const amulet = g.w.hero.inv.addItem(g.newObject(ObjectType.AMULET_OF_REFLECTION))
    g.w.hero.inv.putOn(amulet)
    expect(g.w.hero.inv.getEquipped(EquipmentSlot.AMULET)).toBe(amulet)
    const medusa = spawn(g, 'Medusa', 2)
    medusa.minvent = []
    const gaze = medusa.monsterClass.attacks.find(a => a.attackType === AT.AT_GAZE)!
    g.updateVision()
    gazemu(g, medusa, gaze)
    expect(history(g)).toMatch(/Medusa is turned to stone!/)
    expect(g.isDead()).toBe(false)
    expect(g.level.objectsAt(g.heroPos.x + 2, g.heroPos.y).some(o => o.otyp === ObjectType.STATUE)).toBe(true)
  })
})

describe('monster spellcasting', () => {
  it('the Wizard of Yendor summons nasties or doubles himself from afar', () => {
    const g = newEngine()
    clearAround(g, 5)
    const wiz = spawn(g, 'Wizard of Yendor', 4, { noWait: true })
    wiz.disposition = MonsterDisposition.HOSTILE
    g.updateVision()
    let cast = false
    for (let i = 0; i < 300 && !/Double Trouble|Destroy the thief|aware of your presence|suddenly (disappears|becomes transparent)|moving faster|looks better/.test(history(g)); i++) {
      wiz.specUsed = 0
      wiz.minvis = false
      wiz.mspeedBonus = 0
      cast = castFromAfar(g, wiz) || cast
    }
    expect(cast).toBe(true)
    expect(history(g)).toMatch(/casts a spell/)
  })
})

describe('doors and digging', () => {
  it('a giant smashes down a locked door to get at you', () => {
    const g = newEngine()
    const L = g.level
    const { x, y } = g.heroPos
    clearAround(g, 4)
    // a wall with a locked door between the hero and the giant
    for (let dy = -1; dy <= 1; dy++) L.at(x + 2, y + dy).typ = Terrain.VWALL
    L.at(x + 2, y).typ = Terrain.DOOR
    L.at(x + 2, y).door = DoorState.LOCKED
    const giant = spawn(g, 'hill giant', 3, { hostile: true })
    giant.aiState = 2
    for (let i = 0; i < 30 && L.at(x + 2, y).door === DoorState.LOCKED; i++) g.handleKey({ key: 's' })
    expect([DoorState.BROKEN, DoorState.NODOOR]).toContain(L.at(x + 2, y).door)
    expect(history(g)).toMatch(/smashes down a door|door crash open/)
  })

  it('a dwarf with a pick-axe digs through rock', () => {
    const g = newEngine()
    const L = g.level
    const { x, y } = g.heroPos
    clearAround(g, 5)
    for (let dy = -1; dy <= 1; dy++) {
      L.at(x + 2, y + dy).typ = Terrain.STONE
      L.at(x + 3, y + dy).typ = Terrain.STONE
    }
    const dwarf = spawn(g, 'dwarf', 4, { hostile: true, noInventory: true })
    dwarf.aiState = 2
    dwarf.minvent = [g.newObject(ObjectType.PICK_AXE, false)]
    for (let i = 0; i < 40 && L.at(x + 2, y).typ === Terrain.STONE && L.at(x + 2, y - 1).typ === Terrain.STONE && L.at(x + 2, y + 1).typ === Terrain.STONE; i++) g.handleKey({ key: 's' })
    const dug = [y - 1, y, y + 1].some(yy => L.at(x + 2, yy).typ === Terrain.CORR || L.at(x + 3, yy).typ === Terrain.CORR)
    expect(dug).toBe(true)
  })
})

describe('vampires and Riders', () => {
  it('a vampire killed as a bat rises again as a vampire', () => {
    const g = newEngine()
    clearAround(g)
    const vamp = spawn(g, 'vampire', 2, { hostile: true })
    expect(vamp.cham).toBe(pm('vampire'))
    Shapeshift.newcham(g, vamp, pm('vampire bat'), false)
    g.killMonster(vamp, true)
    expect(vamp.monsterClass.name).toBe('vampire')
    expect(vamp.currentHP).toBe(vamp.maxHP)
    expect(monsterManager.getMonstersOnLevel(g.z).includes(vamp)).toBe(true)
    expect(history(g)).toMatch(/suddenly transforms and rises as a vampire!/)
  })

  it('Death rises from the dead', () => {
    const g = newEngine()
    clearAround(g)
    const death = spawn(g, 'Death', 2, { hostile: true })
    const spot = { ...death.position }
    g.killMonster(death, true)
    const corpse = g.level.objectsAt(spot.x, spot.y).find(o => o.otyp === ObjectType.CORPSE)!
    expect(corpse.reviveAt).toBeGreaterThanOrEqual(g.w.turn + 12)
    g.w.turn = corpse.reviveAt!
    Shapeshift.reviveRiders(g)
    expect(history(g)).toMatch(/Death rises from the dead!/)
    expect(monsterManager.getMonstersOnLevel(g.z).some(m => m.monsterClass.name === 'Death')).toBe(true)
  })
})
