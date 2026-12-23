import { describe, it, expect } from 'vitest'
import { GameEngine } from '@/game/GameEngine'
import { Terrain, TrapType, levelKey } from '@/game/world/Level'
import { ObjectType } from '@/game/items/Items'
import { DungeonNum, findSpecial, questEntrance } from '@/game/world/Dungeon'
import { monsterManager } from '@/systems/monsterManager'
import * as Quest from '@/game/quest/Quest'
import { makemon } from '@/game/monsters/MonsterGen'
import { ART } from '@/game/items/Artifacts'
import type { PlayerRole } from '@/types'

function newEngine(role: PlayerRole = 'Archeologist', seed = 7): GameEngine {
  const g = new GameEngine()
  g.newGame({ name: 'Tester', role, race: role === 'Archeologist' ? 'Dwarf' : 'Human', alignment: role === 'Healer' ? 'Neutral' : 'Lawful', mode: 'wizard', seed })
  return g
}

const history = (g: GameEngine) => [...g.w.messageHistory, ...g.getView().messages].join(' ')
const overlayText = (g: GameEngine) => (g.getView().overlay?.lines ?? []).map(l => l.text).join(' ')
/** go somewhere through the wizard-mode level teleport */
function levelport(g: GameEngine, where: string): void {
  g.handleKey({ key: 'v', ctrl: true })
  for (const ch of where) g.handleKey({ key: ch })
  g.handleKey({ key: 'Enter' })
}
/** dismiss all text windows */
function dismiss(g: GameEngine): void {
  for (let i = 0; i < 10 && g.getView().overlay; i++) g.handleKey({ key: ' ' })
}
const leaderOf = (g: GameEngine) => monsterManager.getMonstersOnLevel(g.z).find(m => Quest.isLeader(g, m))

describe('the Quest dungeon', () => {
  it('has the role\'s levels and a portal a few levels below the Oracle', () => {
    const g = newEngine('Valkyrie')
    const d = g.w.dungeon
    const quest = d.dungeons[DungeonNum.QUEST]
    expect(quest.name).toBe('The Quest')
    expect(quest.numLevels).toBeGreaterThanOrEqual(5)
    expect(quest.numLevels).toBeLessThanOrEqual(6)
    expect(d.specials[`${DungeonNum.QUEST}:1`]).toBe('Val-strt')
    expect(d.specials[`${DungeonNum.QUEST}:3`]).toBe('Val-loca')
    expect(d.specials[`${DungeonNum.QUEST}:${quest.numLevels}`]).toBe('Val-goal')
    const oracle = findSpecial(d, 'oracle')!.dlevel
    const portal = questEntrance(d)!
    expect(portal.dnum).toBe(DungeonNum.DOOM)
    expect(portal.dlevel - oracle).toBeGreaterThanOrEqual(6)
    expect(portal.dlevel - oracle).toBeLessThanOrEqual(7)
    // portals stay on the same depth
    expect(quest.depthStart).toBe(portal.dlevel)
    expect(d.dungeons[DungeonNum.ENDGAME].name).toBe('The Elemental Planes')
  })

  it('the portal level has the magic portal and the leader calls for help', () => {
    const g = newEngine()
    levelport(g, 'portal')
    expect(g.w.uz).toEqual(questEntrance(g.w.dungeon))
    const portal = [...g.level.traps.values()].find(t => t.ttyp === TrapType.MAGIC_PORTAL)
    expect(portal?.dst).toEqual({ dnum: DungeonNum.QUEST, dlevel: 1 })
    expect(history(g)).toMatch(/You receive a faint telepathic message from Lord Carnarvon:/)
    expect(history(g)).toMatch(/Your help is urgently needed at the College of Archeology!/)
    expect(Quest.questStatus(g).qcalled).toBe(true)
  })

  it('arriving at the home level, the leader, expulsion and the quest assignment', () => {
    const g = newEngine()
    levelport(g, 'home')
    expect(g.w.uz).toEqual({ dnum: DungeonNum.QUEST, dlevel: 1 })
    // QT_FIRSTTIME in a text window
    expect(overlayText(g)).toMatch(/familiar surroundings/)
    dismiss(g)
    const leader = leaderOf(g)!
    expect(leader).toBeTruthy()
    expect(leader.disposition).toBe(1)
    // too inexperienced: sent back through the portal
    Quest.questChat(g, leader)
    expect(overlayText(g)).toMatch(/Finally you have returned, Tester./)
    expect(Quest.questStatus(g).metLeader).toBe(true)
    dismiss(g)
    g.handleKey({ key: 's' })
    expect(g.w.uz).toEqual(questEntrance(g.w.dungeon))
    // the stairs down stay shut until the quest is given
    levelport(g, 'home')
    dismiss(g)
    const L = g.level
    const down = L.dnstair!
    g.w.hero.player.position = { x: down.x, y: down.y }
    g.handleKey({ key: '>' })
    expect(history(g)).toMatch(/A mysterious force prevents you from descending\./)
    expect(g.w.uz.dlevel).toBe(1)
    // experienced and devout: the quest is given
    g.w.hero.player.level = 14
    g.w.hero.alignRecord = 20
    Quest.questChat(g, leaderOf(g)!)
    expect(Quest.questStatus(g).gotQuest).toBe(true)
    expect(Quest.okToQuest(g)).toBe(true)
    dismiss(g)
    g.w.hero.player.position = { x: down.x, y: down.y }
    g.handleKey({ key: '>' })
    expect(g.w.uz).toEqual({ dnum: DungeonNum.QUEST, dlevel: 2 })
  })

  it('the nemesis holds the Bell; killing it and bringing the artifact home completes the quest', () => {
    const g = newEngine()
    g.w.hero.player.level = 14
    g.w.hero.alignRecord = 20
    levelport(g, 'goal')
    dismiss(g)
    expect(history(g) + overlayText(g)).toBeTruthy()
    const nemesis = monsterManager.getMonstersOnLevel(g.z).find(m => Quest.isNemesis(m))!
    expect(nemesis.monsterClass.name).toBe('Minion of Huhetotl')
    expect(nemesis.minvent?.some(o => o.otyp === ObjectType.BELL_OF_OPENING)).toBe(true)
    g.killMonster(nemesis, true)
    dismiss(g)
    expect(Quest.questStatus(g).killedNemesis).toBe(true)
    // the Orb of Detection is on this level
    const orb = [...g.level.objects.values()].flat().find(o => o.oartifact === ART.ORB_OF_DETECTION)!
    expect(orb).toBeTruthy()
    const [x, y] = [...g.level.objects.entries()].find(([, l]) => l.includes(orb))![0].split(',').map(Number)
    g.w.hero.player.position = { x, y }
    g.handleKey({ key: ',' })
    // the Bell the nemesis dropped is here too: pick the orb from the menu
    const entry = g.getView().overlay?.lines.find(l => /Orb of Detection/.test(l.text))
    if (entry?.letter) {
      g.handleKey({ key: entry.letter })
      g.handleKey({ key: 'Enter' })
    }
    expect(Quest.hasQuestArtifact(g)).toBe(true)
    expect(Quest.questStatus(g).touchedArtifact).toBe(true)
    dismiss(g)
    // back to the leader
    levelport(g, 'home')
    dismiss(g)
    Quest.questChat(g, leaderOf(g)!)
    expect(Quest.questStatus(g).qcompleted).toBe(true)
    expect(Quest.questStatus(g).gotThanks).toBe(true)
    expect(overlayText(g)).toMatch(/Orb of Detection/)
  })

  it('killing the leader is a bad idea', () => {
    const g = newEngine()
    levelport(g, 'home')
    dismiss(g)
    const before = g.w.hero.alignRecord
    g.killMonster(leaderOf(g)!, true)
    expect(history(g)).toMatch(/That was a bad idea\.\.\./)
    expect(g.w.hero.alignRecord).toBeLessThan(before)
    expect(Quest.questStatus(g).leaderIsDead).toBe(true)
  })

  it('quest text macros', () => {
    const g = newEngine('Valkyrie')
    expect(Quest.convertLine(g, '%p the %c serves %d; %lC lives at %H.')).toBe(`Tester the Valkyrie serves Tyr; The Norn lives at the Shrine of Destiny.`)
    expect(Quest.convertLine(g, 'Bring back %o, %oh is mine.  %nC has %oi.')).toBe('Bring back the Orb of Fate, it is mine.  Lord Surtur has it.')
    expect(Quest.convertLine(g, 'the %gp gather; %ga waits')).toBe('the warriors gather; a warrior waits')
  })

  it('random monsters in the Quest are mostly the role\'s enemies', () => {
    const g = newEngine('Valkyrie')
    levelport(g, 'quest 2')
    const L = g.level
    let enemies = 0
    const n = 60
    for (let i = 0; i < n; i++) {
      const spot = g.randomFreeSpotOn(L)
      L.at(spot.x, spot.y).typ = Terrain.ROOM
      const m = makemon(g.rng, null, spot.x, spot.y, L, g.heroForMonsters(), g.w.turn, { noGroup: true })
      if (m && (m.monsterClass.symbol === 'a' || m.monsterClass.symbol === 'H')) enemies++
    }
    expect(enemies).toBeGreaterThan(n / 2)
    expect(g.w.levels.has(levelKey({ dnum: DungeonNum.QUEST, dlevel: 2 }))).toBe(true)
  })
})

describe('#invoke', () => {
  it('the Orb of Detection makes you invisible, and visible again', () => {
    const g = newEngine()
    const orb = g.newObject(ObjectType.CRYSTAL_BALL)
    orb.oartifact = ART.ORB_OF_DETECTION
    orb.age = 0
    const o = g.w.hero.inv.addItem(orb)
    g.handleKey({ key: '#' })
    for (const ch of 'invoke') g.handleKey({ key: ch })
    g.handleKey({ key: 'Enter' })
    g.handleKey({ key: o.invlet! })
    expect(history(g)).toMatch(/Your body takes on a strange transparency\.\.\./)
    expect(g.hasIntrinsic('invisible')).toBe(true)
  })

  it('the Staff of Aesculapius heals, then needs a rest', () => {
    const g = newEngine('Healer')
    const staff = g.w.hero.inv.getItems().find(i => i.otyp === ObjectType.QUARTERSTAFF) ?? g.w.hero.inv.addItem(g.newObject(ObjectType.QUARTERSTAFF))
    staff.oartifact = ART.STAFF_OF_AESCULAPIUS
    staff.age = 0
    const p = g.w.hero.player
    p.maxHitPoints = 40
    p.hitPoints = 10
    g.handleKey({ key: '#' })
    for (const ch of 'invoke') g.handleKey({ key: ch })
    g.handleKey({ key: 'Enter' })
    g.handleKey({ key: staff.invlet! })
    expect(history(g)).toMatch(/You feel better\./)
    expect(p.hitPoints).toBe(25)
    g.handleKey({ key: '#' })
    for (const ch of 'invoke') g.handleKey({ key: ch })
    g.handleKey({ key: 'Enter' })
    g.handleKey({ key: staff.invlet! })
    expect(history(g)).toMatch(/You feel that the .*staff.* is ignoring you\./i)
  })

  it('a scroll of charging recharges a wand', () => {
    const g = newEngine()
    const wand = g.w.hero.inv.addItem(g.newObject(ObjectType.WAN_STRIKING))
    wand.spe = 0
    wand.recharged = 0
    const scroll = g.newObject(ObjectType.SCR_CHARGING)
    scroll.cursed = false
    scroll.blessed = true
    const s = g.w.hero.inv.addItem(scroll)
    g.handleKey({ key: 'r' })
    g.handleKey({ key: s.invlet! })
    g.handleKey({ key: wand.invlet! })
    expect(wand.spe).toBeGreaterThanOrEqual(4)
    expect(wand.recharged).toBe(1)
    expect(history(g)).toMatch(/This is a charging scroll\./)
  })
})
