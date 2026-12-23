// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * The Quest - a port of NetHack 3.6.7 quest.c and questpgr.c:
 *   role_init()          (the quest parts) the leader, guardians and nemesis
 *                        of the hero's role get their peacefulness, sounds,
 *                        strategies and alignment; the quest artifact takes
 *                        the hero's alignment
 *   qt_pager(), com_pager(), convert_line()
 *                        quest.txt messages with their %-macros
 *   onquest()            arriving on the home, locate and goal levels
 *   chat_with_leader(), leader_speaks(), expulsion(), finish_quest()
 *   nemesis_speaks(), chat_with_nemesis(), chat_with_guardian()
 *   quest_chat(), quest_talk(), quest_stat_check()
 *   ok_to_quest()        the home level's stairs down stay shut until the
 *                        leader gives the quest
 *   artitouch(), nemdead() and the alignment effects of killing quest monsters
 *   do.c goto_level()    the leader's telepathic call on the portal level
 */

import type { GameEngine } from '../GameEngine'
import type { GameMonster } from '../../types/gameMonster'
import { MonsterAIState, MonsterDisposition } from '../../types/gameMonster'
import type { MonsterClassData } from '../../types/monsters'
import { MonsterSound } from '../../types/monsters'
import type { ItemInstance } from '../items/Items'
import { ObjectType, makeplural, an } from '../items/Items'
import { MONSTER_LIST } from '../../data/monsters'
import { MonsterFlags2, MonsterFlags3 } from '../../data/generated/nethackConstants'
import { QUEST_ROLES, QUEST_TEXT, type QuestRoleData, type QuestMessage } from '../../data/generated/questData'
import { ROLE_DEFINITIONS } from '../../data/roleData'
import { ARTIFACTS, ART, isQuestArtifact } from '../items/Artifacts'
import { monsterManager } from '../../systems/monsterManager'
import { TrapType, type LevelId } from '../world/Level'
import { DungeonNum, inQuest, questEntrance, questLocate, specialAt, sameLevel } from '../world/Dungeon'
import { STRAT_WAITMASK } from '../monsters/MonsterGen'
import { discoverArtifact } from '../actions/NameActions'

/* quest.h */
export const MIN_QUEST_ALIGN = 20
export const MIN_QUEST_LEVEL = 14
const MAX_QUEST_TRIES = 7

/* qtext.h */
const QT = {
  FIRSTTIME: 1, NEXTTIME: 2, OTHERTIME: 3, GUARDTALK: 5, GUARDTALK2: 10, FIRSTLEADER: 15, NEXTLEADER: 16,
  OTHERLEADER: 17, LASTLEADER: 18, BADLEVEL: 19, BADALIGN: 20, ASSIGNQUEST: 21, ENCOURAGE: 25,
  FIRSTLOCATE: 35, NEXTLOCATE: 36, FIRSTGOAL: 40, NEXTGOAL: 41, ALTGOAL: 42, FIRSTNEMESIS: 50,
  NEXTNEMESIS: 51, OTHERNEMESIS: 52, NEMWANTSIT: 53, DISCOURAGE: 60, GOTIT: 70, KILLEDNEM: 80,
  OFFEREDIT: 81, OFFEREDIT2: 82, POSTHANKS: 90, HASAMULET: 91,
  /* common messages */
  BANISHED: 60
} as const

/** quest.h struct q_score plus the u.uevent quest flags */
export interface QuestStatus {
  firstStart: boolean
  metLeader: boolean
  notReady: number
  gotQuest: boolean
  firstLocate: boolean
  metNemesis: boolean
  killedNemesis: boolean
  inBattle: boolean
  cheater: boolean
  touchedArtifact: boolean
  gotThanks: boolean
  madeGoal: number
  leaderIsDead: boolean
  pissedOff: boolean
  /** 0 male, 1 female, 2 neuter */
  ldrgend: number
  nemgend: number
  godgend: number
  /** u.uevent.qcalled, qexpelled, qcompleted */
  qcalled: boolean
  qexpelled: boolean
  qcompleted: boolean
}

const genderOf = (m: MonsterClassData | undefined, rn2: (n: number) => number) =>
  !m ? 2 : m.flags2 & MonsterFlags2.M2_NEUTER ? 2 : m.flags2 & MonsterFlags2.M2_FEMALE ? 1 : m.flags2 & MonsterFlags2.M2_MALE ? 0 : rn2(100) < 50 ? 1 : 0

const pmByName = (name: string | null) => (name ? MONSTER_LIST.find(m => m.name === name) : undefined)

export function questRole(g: GameEngine): QuestRoleData {
  return QUEST_ROLES[g.w.hero.player.role] ?? QUEST_ROLES.Archeologist
}

/** the quest state, made on first use for games saved before the Quest */
export function questStatus(g: GameEngine): QuestStatus {
  return g.w.quest ?? (g.w.quest = newQuestStatus(g))
}

export function newQuestStatus(g: GameEngine): QuestStatus {
  const rn2 = (n: number) => g.rng.rn2(n)
  const q = questRole(g)
  const role = ROLE_DEFINITIONS[g.w.hero.player.role]
  const align = originalAlign(g)
  const god = align > 0 ? role.godNames.lawful : align < 0 ? role.godNames.chaotic : role.godNames.neutral
  return {
    firstStart: false, metLeader: false, notReady: 0, gotQuest: false, firstLocate: false, metNemesis: false,
    killedNemesis: false, inBattle: false, cheater: false, touchedArtifact: false, gotThanks: false, madeGoal: 0,
    leaderIsDead: false, pissedOff: false,
    ldrgend: genderOf(pmByName(q.leader), rn2), nemgend: genderOf(pmByName(q.nemesis), rn2), godgend: god.startsWith('_') ? 1 : 0,
    qcalled: false, qexpelled: false, qcompleted: false
  }
}

/* ------------------------------------------------------------------ */
/* role.c role_init(): the quest monsters of the hero's role            */
/* ------------------------------------------------------------------ */

const original = new Map<MonsterClassData, { flags2: number; flags3: number; alignment: number; sound: MonsterSound }>()
const originalArtifactAlign = ARTIFACTS.map(a => a.alignment)

export function roleInit(g: GameEngine): void {
  // undo the previous game's changes
  for (const [m, o] of original) Object.assign(m, o)
  ARTIFACTS.forEach((a, i) => { a.alignment = originalArtifactAlign[i] })
  const q = questRole(g)
  const align = originalAlign(g)
  const fix = (name: string | null, f: (m: MonsterClassData) => void) => {
    const m = pmByName(name)
    if (!m) return
    if (!original.has(m)) original.set(m, { flags2: m.flags2, flags3: m.flags3, alignment: m.alignment, sound: m.sound })
    f(m)
  }
  fix(q.leader, m => {
    m.sound = MonsterSound.MS_LEADER
    m.flags2 |= MonsterFlags2.M2_PEACEFUL
    m.flags3 |= MonsterFlags3.M3_CLOSE
    m.alignment = align * 3
  })
  fix(q.guardian, m => {
    m.flags2 |= MonsterFlags2.M2_PEACEFUL
    m.alignment = align * 3
  })
  fix(q.nemesis, m => {
    m.sound = MonsterSound.MS_NEMESIS
    m.flags2 &= ~MonsterFlags2.M2_PEACEFUL
    m.flags2 |= MonsterFlags2.M2_NASTY | MonsterFlags2.M2_STALK | MonsterFlags2.M2_HOSTILE
    m.flags3 &= ~MonsterFlags3.M3_CLOSE
    m.flags3 |= MonsterFlags3.M3_WANTSARTI | MonsterFlags3.M3_WAITFORU
  })
  // artifact.c init_artifacts(): the quest artifact has the hero's alignment
  const arti = questArtifactIndex(g)
  if (arti) ARTIFACTS[arti].alignment = align
}

/** u.ualignbase[A_ORIGINAL] */
function originalAlign(g: GameEngine): number {
  const h = g.w.hero
  const a = h.ualignBase ?? h.player.alignment
  return a === 'Lawful' ? 1 : a === 'Chaotic' ? -1 : 0
}

export function questArtifactIndex(g: GameEngine): number {
  const key = questRole(g).artifact.toUpperCase()
  return ART[key] ?? 0
}

/** is_quest_artifact() */
export const isTheQuestArtifact = (g: GameEngine, o: ItemInstance | null | undefined) =>
  !!o?.oartifact && isQuestArtifact(o.oartifact, g.w.hero.player.role)

/** u.uhave.questart */
export const hasQuestArtifact = (g: GameEngine) => g.w.hero.inv.getItems().some(o => isTheQuestArtifact(g, o))

/** the quest leader, guardians and nemesis of the hero's role */
export const isLeader = (g: GameEngine, mon: GameMonster) => mon.monsterClass.name === questRole(g).leader
export const isNemesis = (mon: GameMonster) => mon.monsterClass.sound === MonsterSound.MS_NEMESIS
export const isGuardian = (g: GameEngine, mon: GameMonster) => mon.monsterClass.name === questRole(g).guardian

/* ------------------------------------------------------------------ */
/* questpgr.c: the messages                                             */
/* ------------------------------------------------------------------ */

const GENDERS = [
  { he: 'he', him: 'him', his: 'his' },
  { he: 'she', him: 'her', his: 'her' },
  { he: 'it', him: 'it', his: 'its' }
]
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const the = (s: string) => (/^the /i.test(s) ? 'the' + s.slice(3) : `the ${s}`)
const sSuffix = (s: string) => (s.toLowerCase() === 'it' ? `${s}s` : s.toLowerCase() === 'you' ? `${s}r` : s.endsWith('s') ? `${s}'` : `${s}'s`)
const alignStr = (a: number) => (a > 0 ? 'lawful' : a < 0 ? 'chaotic' : 'neutral')
const pname = (name: string) => (pmByName(name)?.flags2 ?? 0) & MonsterFlags2.M2_PNAME

function godName(g: GameEngine, align: number): string {
  const role = ROLE_DEFINITIONS[g.w.hero.player.role]
  const name = align > 0 ? role.godNames.lawful : align < 0 ? role.godNames.chaotic : role.godNames.neutral
  return name.replace(/^_/, '')
}

/** questpgr.c convert_arg() */
function convertArg(g: GameEngine, c: string): string {
  const q = questRole(g)
  const p = g.w.hero.player
  const role = ROLE_DEFINITIONS[p.role]
  switch (c) {
    case 'p': return p.name
    case 'c': return role.male
    case 'r': return g.heroRank(p.level)
    case 'R': return g.heroRank(MIN_QUEST_LEVEL)
    case 's': return 'brother'
    case 'S': return 'son'
    case 'l': return `${pname(q.leader) ? '' : 'the '}${q.leader}`
    case 'i': return q.intermed
    case 'o':
    case 'O': {
      const s = the(ARTIFACTS[questArtifactIndex(g)].name)
      return c === 'O' ? s.replace(/ of .*$/, '') : s
    }
    case 'n': return `${pname(q.nemesis) ? '' : 'the '}${q.nemesis}`
    case 'g': return q.guardian
    case 'G': return questStatus(g).godgend ? 'goddess' : 'god'
    case 'H': return q.homebase
    case 'a': return alignStr(originalAlign(g))
    case 'A': return alignStr(g.heroAlign())
    case 'd': return godName(g, originalAlign(g))
    case 'D': return godName(g, 1)
    case 'C': return 'chaotic'
    case 'N': return 'neutral'
    case 'L': return 'lawful'
    case 'x': return g.heroBlind() ? 'sense' : 'see'
    case 'Z': return g.w.dungeon.dungeons[DungeonNum.DOOM].name
    case '%': return '%'
    default: return ''
  }
}

/** questpgr.c qtext_pronoun() */
function pronoun(g: GameEngine, who: string, which: string, cvt: string): string {
  const lwhich = which.toLowerCase()
  let out: string
  if (who === 'o' && (cvt.includes('Eyes ') || makeplural(cvt) === cvt)) {
    out = lwhich === 'h' ? 'they' : lwhich === 'i' ? 'them' : 'their'
  } else {
    const q = questStatus(g)
    const gi = who === 'd' ? q.godgend : who === 'l' ? q.ldrgend : who === 'n' ? q.nemgend : 2
    out = lwhich === 'h' ? GENDERS[gi].he : lwhich === 'i' ? GENDERS[gi].him : GENDERS[gi].his
  }
  return lwhich !== which ? capitalize(out) : out
}

/** questpgr.c convert_line(): expand the %-macros */
export function convertLine(g: GameEngine, line: string): string {
  let out = ''
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch !== '%' || i + 1 >= line.length) {
      out += ch
      continue
    }
    const arg = line[++i]
    let cvt = convertArg(g, arg)
    const mod = line[i + 1] ?? ''
    switch (mod) {
      case 'A': out += capitalize(an(cvt)); i++; continue
      case 'a': out += an(cvt); i++; continue
      case 'C': cvt = capitalize(cvt); i++; break
      case 'h': case 'H': case 'i': case 'I': case 'j': case 'J':
        if ('dlno'.includes(arg.toLowerCase())) {
          cvt = pronoun(g, arg.toLowerCase(), mod, cvt)
          i++
        }
        break
      case 'P': cvt = capitalize(cvt); cvt = makeplural(cvt); i++; break
      case 'p': cvt = makeplural(cvt); i++; break
      case 'S': cvt = capitalize(cvt); cvt = sSuffix(cvt); i++; break
      case 's': cvt = sSuffix(cvt); i++; break
      case 't': if (/^the /i.test(cvt)) cvt = cvt.slice(4); i++; break
    }
    out += cvt
  }
  return out
}

function deliver(g: GameEngine, msg: QuestMessage): void {
  const lines = msg.lines.map(l => convertLine(g, l))
  if (msg.delivery === 'p') {
    for (const l of lines) g.pline(l)
    return
  }
  // deliver_by_window(): a text window; only the summary goes to the message history
  g.textWindow('', lines, undefined, true)
  if (msg.summary) g.w.messageHistory.push(convertLine(g, msg.summary))
}

/** qt_pager(): a message of the hero's role */
export function qtPager(g: GameEngine, num: number): void {
  const role = QUEST_TEXT[questRole(g).filecode] ?? {}
  const msg = role[num] ?? (num === QT.ALTGOAL ? role[QT.NEXTGOAL] : undefined)
  if (msg) deliver(g, msg)
}

/** com_pager(): a message common to every role */
export function comPager(g: GameEngine, num: number): void {
  const msg = QUEST_TEXT['-']?.[num]
  if (msg) deliver(g, msg)
}

/* ------------------------------------------------------------------ */
/* arriving                                                             */
/* ------------------------------------------------------------------ */

const isQstart = (id: LevelId) => inQuest(id) && id.dlevel === 1
const isQlocate = (g: GameEngine, id: LevelId) => sameLevel(id, questLocate(g.w.dungeon))
const isNemesisLevel = (g: GameEngine, id: LevelId) => inQuest(id) && id.dlevel === g.w.dungeon.dungeons[DungeonNum.QUEST].numLevels

/** the quest artifact on this level: on the floor, carried by a monster or buried */
function questArtifactOnLevel(g: GameEngine): boolean {
  const L = g.level
  const has = (list: ItemInstance[] | undefined): boolean => !!list?.some(o => isTheQuestArtifact(g, o) || has(o.contents))
  for (const list of L.objects.values()) if (has(list)) return true
  for (const list of L.buried.values()) if (has(list)) return true
  return monsterManager.getMonstersOnLevel(g.z).some(m => has(m.minvent))
}

/** quest.c onquest() and the do.c goto_level() quest messages */
export function onArrival(g: GameEngine, from: LevelId | null): void {
  const q = questStatus(g)
  const here = g.w.uz
  const uz0 = from ?? here
  if (!inQuest(here)) {
    const entrance = questEntrance(g.w.dungeon)
    if (!entrance || !sameLevel(entrance, here)) return
    if (q.qexpelled) {
      // the far side of a sealed portal goes away when the hero arrives
      for (const t of [...g.level.traps.values()]) {
        if (t.ttyp === TrapType.MAGIC_PORTAL && t.dst && inQuest(t.dst)) g.level.removeTrap(t.x, t.y)
      }
    }
    // the leader's telepathic call
    if (!inQuest(uz0) && !(q.qcompleted || q.qexpelled || q.leaderIsDead)) {
      if (!q.qcalled) {
        q.qcalled = true
        comPager(g, 2)
      } else comPager(g, g.w.hero.player.role === 'Rogue' ? 4 : 3)
    }
    return
  }
  if (q.qcompleted || sameLevel(uz0, here)) return
  if (!specialAt(g.w.dungeon, here)) return
  if (isQstart(here)) {
    if (!q.firstStart) {
      qtPager(g, QT.FIRSTTIME)
      q.firstStart = true
    } else if (uz0.dnum !== here.dnum || uz0.dlevel < here.dlevel) {
      qtPager(g, q.notReady <= 2 ? QT.NEXTTIME : QT.OTHERTIME)
    }
  } else if (isQlocate(g, here)) {
    const fromAbove = uz0.dlevel < here.dlevel
    if (q.killedNemesis) return
    if (!q.firstLocate) {
      if (fromAbove) qtPager(g, QT.FIRSTLOCATE)
      q.firstLocate = true
    } else if (fromAbove) qtPager(g, QT.NEXTLOCATE)
  } else if (isNemesisLevel(g, here)) {
    if (q.killedNemesis) return
    if (!q.madeGoal) {
      qtPager(g, QT.FIRSTGOAL)
      q.madeGoal = 1
    } else {
      qtPager(g, questArtifactOnLevel(g) ? QT.NEXTGOAL : QT.ALTGOAL)
      if (q.madeGoal < 7) q.madeGoal++
    }
  }
}

/** do.c goto_level(): "A mysterious force prevents you from descending." */
export function blocksDescent(g: GameEngine, to: LevelId): boolean {
  const here = g.w.uz
  if (!isQstart(here) || to.dnum !== here.dnum) return false
  if (okToQuest(g)) return false
  g.pline('A mysterious force prevents you from descending.')
  return true
}

/** ok_to_quest() */
export function okToQuest(g: GameEngine): boolean {
  const q = questStatus(g)
  return (q.gotQuest || q.gotThanks) && isPure(g, false) > 0
}

/** is_pure(): 1 ready, 0 not devout enough, -1 converted */
function isPure(g: GameEngine, talk: boolean): number {
  const h = g.w.hero
  const orig = originalAlign(g)
  if (g.gameMode === 'wizard' && talk) {
    if (g.heroAlign() !== orig) g.pline(`You are currently ${alignStr(g.heroAlign())} instead of ${alignStr(orig)}.`)
    else if (h.converted) g.pline('You have converted.')
    else if (h.alignRecord < MIN_QUEST_ALIGN) g.pline(`You are currently ${h.alignRecord} and require ${MIN_QUEST_ALIGN}.`)
  }
  if (h.alignRecord >= MIN_QUEST_ALIGN && g.heroAlign() === orig && !h.converted) return 1
  return h.converted ? -1 : 0
}

/** expulsion(): back through the portal to the main dungeon; sealed for good if `seal` */
function expulsion(g: GameEngine, seal: boolean): void {
  const q = questStatus(g)
  const dest = questEntrance(g.w.dungeon)
  if (!dest) return
  g.scheduleGoto(dest, 'portal')
  if (seal) {
    q.qexpelled = true
    for (const t of [...g.level.traps.values()]) if (t.ttyp === TrapType.MAGIC_PORTAL) g.level.removeTrap(t.x, t.y)
  }
}

/** fully_identify_obj() */
function fullyIdentify(g: GameEngine, o: ItemInstance): void {
  o.known = true
  o.bknown = true
  g.w.knowledge.discover(o.otyp)
  if (o.oartifact) discoverArtifact(g, o.oartifact)
}

/** finish_quest(): back at the leader with the quest artifact (or the Amulet) */
export function finishQuest(g: GameEngine, obj: ItemInstance | null): void {
  const q = questStatus(g)
  const inv = g.w.hero.inv.getItems()
  if (g.carryingAmulet()) {
    qtPager(g, QT.HASAMULET)
    const amulet = inv.find(o => o.otyp === ObjectType.AMULET_OF_YENDOR)
    if (amulet) fullyIdentify(g, amulet)
  } else {
    qtPager(g, !q.gotThanks ? QT.OFFEREDIT : QT.OFFEREDIT2)
    // the Bell is needed later: if the hero hasn't got it, say so
    if (!inv.some(o => o.otyp === ObjectType.BELL_OF_OPENING)) comPager(g, 5)
  }
  q.gotThanks = true
  if (obj) {
    q.qcompleted = true
    fullyIdentify(g, obj)
  }
}

/** chat_with_leader() */
function chatWithLeader(g: GameEngine): void {
  const q = questStatus(g)
  const has = hasQuestArtifact(g)
  if (has && !q.metNemesis) q.cheater = true
  if (q.gotThanks) {
    if (g.carryingAmulet()) finishQuest(g, null)
    else qtPager(g, QT.POSTHANKS)
  } else if (has) {
    finishQuest(g, g.w.hero.inv.getItems().find(o => isTheQuestArtifact(g, o)) ?? null)
  } else if (q.gotQuest) {
    qtPager(g, g.rng.rn1(10, QT.ENCOURAGE))
  } else {
    if (!q.metLeader) {
      qtPager(g, QT.FIRSTLEADER)
      q.metLeader = true
      q.notReady = 0
    } else qtPager(g, QT.NEXTLEADER)
    // the leader might have come through the portal into the main dungeon
    if (!isQstart(g.w.uz)) return
    if (g.w.hero.player.level < MIN_QUEST_LEVEL) {
      qtPager(g, QT.BADLEVEL)
      expulsion(g, false)
    } else if (isPure(g, true) < 0) {
      comPager(g, QT.BANISHED)
      expulsion(g, true)
    } else if (isPure(g, true) === 0) {
      qtPager(g, QT.BADALIGN)
      if (q.notReady === MAX_QUEST_TRIES) {
        qtPager(g, QT.LASTLEADER)
        expulsion(g, true)
      } else {
        q.notReady++
        expulsion(g, false)
      }
    } else {
      qtPager(g, QT.ASSIGNQUEST)
      q.gotQuest = true
    }
  }
}

/** leader_speaks() */
function leaderSpeaks(g: GameEngine, mon: GameMonster): void {
  const q = questStatus(g)
  if (mon.disposition !== MonsterDisposition.PEACEFUL) {
    q.pissedOff = true
    mon.mstrategy = (mon.mstrategy ?? 0) & ~STRAT_WAITMASK
  }
  if (!isQstart(g.w.uz)) return
  if (q.pissedOff) {
    qtPager(g, QT.LASTLEADER)
    expulsion(g, true)
  } else chatWithLeader(g)
}

/** nemesis_speaks() */
function nemesisSpeaks(g: GameEngine): void {
  const q = questStatus(g)
  if (!q.inBattle) {
    if (hasQuestArtifact(g)) qtPager(g, QT.NEMWANTSIT)
    else if (q.madeGoal === 1 || !q.metNemesis) qtPager(g, QT.FIRSTNEMESIS)
    else if (q.madeGoal < 4) qtPager(g, QT.NEXTNEMESIS)
    else if (q.madeGoal < 7) qtPager(g, QT.OTHERNEMESIS)
    else if (!g.rng.rn2(5)) qtPager(g, g.rng.rn1(10, QT.DISCOURAGE))
    if (q.madeGoal < 7) q.madeGoal++
    q.metNemesis = true
  } else if (!g.rng.rn2(5)) qtPager(g, g.rng.rn1(10, QT.DISCOURAGE))
}

/** prisoner_speaks() */
function prisonerSpeaks(g: GameEngine, mon: GameMonster): void {
  if (mon.monsterClass.name !== 'prisoner' || !((mon.mstrategy ?? 0) & STRAT_WAITMASK)) return
  if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} speaks:`)
  g.pline('"I\'m finally free!"')
  mon.mstrategy = (mon.mstrategy ?? 0) & ~STRAT_WAITMASK
  mon.disposition = MonsterDisposition.PEACEFUL
  g.adjalign(3)
}

/**
 * sounds.c domonnoise() for the quest monsters: true if handled.
 * Guardians of another role talk like the people they are.
 */
export function questChat(g: GameEngine, mon: GameMonster): boolean {
  if (isLeader(g, mon)) {
    chatWithLeader(g)
    return true
  }
  if (isNemesis(mon)) {
    qtPager(g, g.rng.rn1(10, QT.DISCOURAGE))
    questStatus(g).metNemesis = true
    return true
  }
  if (isGuardian(g, mon)) {
    const q = questStatus(g)
    qtPager(g, hasQuestArtifact(g) && q.killedNemesis ? g.rng.rn1(5, QT.GUARDTALK2) : g.rng.rn1(5, QT.GUARDTALK))
    return true
  }
  return false
}

/** quest_talk(): called from dochug() when the monster is next to the hero */
export function questTalk(g: GameEngine, mon: GameMonster): void {
  if (isLeader(g, mon)) leaderSpeaks(g, mon)
  else if (isNemesis(mon)) nemesisSpeaks(g)
  else if (mon.monsterClass.sound === MonsterSound.MS_DJINNI) prisonerSpeaks(g, mon)
}

/** quest_stat_check(): is the nemesis fighting? */
export function questStatCheck(g: GameEngine, mon: GameMonster): void {
  if (!isNemesis(mon)) return
  const near = Math.max(Math.abs(mon.position.x - g.heroPos.x), Math.abs(mon.position.y - g.heroPos.y)) <= 1
  questStatus(g).inBattle = !(mon.frozenTimer ?? 0) && mon.aiState !== MonsterAIState.SLEEPING && near
}

/** artitouch(): first touching the quest artifact */
export function artitouch(g: GameEngine, obj: ItemInstance): void {
  if (!isTheQuestArtifact(g, obj)) return
  const q = questStatus(g)
  if (q.touchedArtifact) return
  q.touchedArtifact = true
  qtPager(g, QT.GOTIT)
}

/** mon.c m_detach() and xkilled(): the deaths of quest monsters */
export function onMonsterDeath(g: GameEngine, mon: GameMonster, byHero: boolean): void {
  const q = questStatus(g)
  if (isLeader(g, mon)) q.leaderIsDead = true
  if (isNemesis(mon) && !q.killedNemesis) {
    q.killedNemesis = true
    qtPager(g, QT.KILLEDNEM)
  }
  if (!byHero) return
  const alignlim = 10 + Math.floor(g.w.turn / 200)
  if (isLeader(g, mon)) {
    g.adjalign(-(g.w.hero.alignRecord + Math.floor(alignlim / 2)))
    g.pline(`That was ${q.qcompleted ? 'probably ' : ''}a bad idea...`)
  } else if (isNemesis(mon)) {
    g.adjalign(Math.floor(alignlim / 4))
  } else if (mon.monsterClass.sound === MonsterSound.MS_GUARDIAN) {
    g.adjalign(-Math.floor(alignlim / 8))
    g.pline('That was probably a bad idea...')
  }
}

/** mon.c setmangry(): attacking the leader angers the guardians */
export function angerGuardians(g: GameEngine, mon: GameMonster): void {
  mon.mstrategy = (mon.mstrategy ?? 0) & ~STRAT_WAITMASK
  if (!isLeader(g, mon)) return
  const guardian = questRole(g).guardian
  let gotMad = 0
  for (const m of monsterManager.getMonstersOnLevel(g.z)) {
    if (m.monsterClass.name === guardian && m.disposition === MonsterDisposition.PEACEFUL) {
      m.disposition = MonsterDisposition.HOSTILE
      if (g.canSeeMonster(m)) gotMad++
    }
  }
  if (gotMad) {
    const who = gotMad > 1 ? makeplural(guardian) : guardian
    g.pline(`The ${who} ${gotMad > 1 ? 'appear' : 'appears'} to be angry too...`)
  }
}

/** dothrow.c quest_arti_hits_leader(): the leader catches the thrown quest artifact */
export function leaderCatches(g: GameEngine, obj: ItemInstance, mon: GameMonster): boolean {
  if (!isTheQuestArtifact(g, obj) || !isLeader(g, mon)) return false
  if (mon.aiState === MonsterAIState.SLEEPING) mon.aiState = MonsterAIState.WANDERING
  mon.mstrategy = (mon.mstrategy ?? 0) & ~STRAT_WAITMASK
  if ((mon.frozenTimer ?? 0) > 0) return false
  g.pline(`${g.monName(mon, true)} catches ${the(g.itemName(obj))}.`)
  if (mon.disposition === MonsterDisposition.PEACEFUL) {
    const next2u = Math.max(Math.abs(mon.position.x - g.heroPos.x), Math.abs(mon.position.y - g.heroPos.y)) <= 1
    finishQuest(g, obj)
    g.pline(`${g.monName(mon, true)} ${next2u ? 'hands' : 'tosses'} ${the(g.itemName(obj))} back to you.`)
    g.w.hero.inv.addItem(obj)
  } else (mon.minvent ??= []).push(obj)
  return true
}
