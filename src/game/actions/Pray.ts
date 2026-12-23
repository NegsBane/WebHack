// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Gods, prayer, sacrifice and altars: a port of NetHack 3.6.7 pray.c
 * (in_trouble, fix_worst_trouble, angrygods, god_zaps_you, gcrownu,
 * pleased, water_prayer, gods_upset, consume_offering, dosacrifice,
 * can_pray, dopray, prayer_done, altar_wrath), minion.c summon_minion /
 * lminion / ntrminion / ndemon / dlord, do.c doaltarobj() and
 * attrib.c uchangealign().
 */

import type { GameEngine } from '../GameEngine'
import { hcolor } from '../Hallucination'
import { breakConduct } from '../Conduct'
import { ObjectClass } from '../../types/objects'
import { MonsterDisposition } from '../../types/gameMonster'
import { EquipmentSlot } from '../../types/inventory'
import { Encumbrance } from '../../types/inventory'
import { MonsterFlags2, SkillLevel, NetHackSkill } from '../../data/generated/nethackConstants'
import { MONSTER_LIST } from '../../data/monsters'
import { ObjectType, objDef, an, xname, doname, mksobj, mkobj, type ItemInstance } from '../items/Items'
import { Terrain, RoomType } from '../world/Level'
import { A_NONE } from '../world/SpecialLevels'
import { HungerState } from '../World'
import { mkArtifact, nartifactExist, confersLuck, ART, ARTIFACTS } from '../items/Artifacts'
import { oname, discoverArtifact } from './NameActions'
import { rnl, rnz } from './ItemActions'
import { weaponSkill, isUndead } from '../combat/Combat'
import { mkclass } from '../monsters/MonsterGen'
import { monsterManager } from '../../systems/monsterManager'
import { ROLE_DEFINITIONS } from '../../data/roleData'
import { findPriest, angryPriest } from '../shops/Temples'
import type { Alignment } from '../../types'

const O = ObjectType

const PIOUS = 20
const DEVOUT = 14
const STRIDENT = 4
const ALIGNLIM = (g: GameEngine) => 10 + Math.floor(g.w.turn / 200)
const MAXVALUE = 24
const LUCKMAX = 10

/* in_trouble() values: > 0 major, < 0 minor */
export const enum Trouble {
  STONED = 14, SLIMED = 13, STRANGLED = 12, LAVA = 11, SICK = 10, STARVING = 9, REGION = 8, HIT = 7,
  LYCANTHROPE = 6, COLLAPSING = 5, STUCK_IN_WALL = 4, CURSED_LEVITATION = 3, UNUSEABLE_HANDS = 2,
  CURSED_BLINDFOLD = 1, NONE = 0,
  PUNISHED = -1, FUMBLING = -2, CURSED_ITEMS = -3, SADDLE = -4, BLIND = -5, POISONED = -6,
  WOUNDED_LEGS = -7, HUNGRY = -8, STUNNED = -9, CONFUSED = -10, HALLUCINATION = -11
}

const ALIGN_NAME: Record<number, Alignment> = { 1: 'Lawful', 0: 'Neutral', [-1]: 'Chaotic' }

const inHell = (g: GameEngine) => g.w.dungeon.dungeons[g.w.uz.dnum]?.name === 'Gehennom'
const onAltar = (g: GameEngine) => g.level.at(g.heroPos.x, g.heroPos.y).typ === Terrain.ALTAR
const onShrine = (g: GameEngine) => onAltar(g) && !!g.level.at(g.heroPos.x, g.heroPos.y).shrine
const aAlign = (g: GameEngine, x: number, y: number) => g.level.at(x, y).altarAlign ?? 0
const ugodIsAngry = (g: GameEngine) => g.w.hero.alignRecord < 0

/** pray.c align_gname() */
export function alignGname(g: GameEngine, align: number): string {
  if (align === A_NONE) return 'Moloch'
  const role = ROLE_DEFINITIONS[g.w.hero.player.role]
  const key = align > 0 ? 'lawful' : align < 0 ? 'chaotic' : 'neutral'
  return role.godNames[key].replace(/^_/, '')
}
const uGname = (g: GameEngine) => alignGname(g, g.heroAlign())
const aGname = (g: GameEngine) => alignGname(g, aAlign(g, g.heroPos.x, g.heroPos.y))
const yobj = (g: GameEngine, o: ItemInstance, verb: string) =>
  `Your ${xname(o, g.w.knowledge)} ${o.quan > 1 ? verb : verb.replace(/(\w+)$/, w => `${w}s`)}`

/** attrib.c / pray.c change_luck() */
export function changeLuck(g: GameEngine, n: number): void {
  const h = g.w.hero
  h.luck = Math.max(-10, Math.min(LUCKMAX, h.luck + n))
}

/** pray.c godvoice() */
function godvoice(g: GameEngine, align: number, words: string | null): void {
  const voices = ['booms out', 'thunders', 'rings out', 'booms']
  g.pline(`The voice of ${alignGname(g, align)} ${voices[g.rng.rn2(voices.length)]}: ${words ? `"${words}"` : ''}`.trimEnd())
}
const godsAngry = (g: GameEngine, align: number) => godvoice(g, align, 'Thou hast angered me.')
const verbalize = (g: GameEngine, s: string) => g.pline(`"${s}"`)
const mortal = () => 'mortal'

/* ------------------------------------------------------------------ */
/* troubles                                                             */
/* ------------------------------------------------------------------ */

/** pray.c critically_low_hp() */
export function criticallyLowHp(g: GameEngine, onlyIfInjured: boolean): boolean {
  const p = g.w.hero.player
  const curhp = p.hitPoints
  let maxhp = p.maxHitPoints
  if (onlyIfInjured && !(curhp < maxhp)) return false
  const hplim = 15 * p.level
  if (maxhp > hplim) maxhp = hplim
  const rank = p.level <= 2 ? 0 : p.level <= 5 ? 1 : p.level <= 9 ? 2 : p.level <= 13 ? 3 : p.level <= 17 ? 4 : p.level <= 21 ? 5 : p.level <= 25 ? 6 : p.level <= 29 ? 7 : 8
  const divisor = rank <= 1 ? 5 : rank <= 3 ? 6 : rank <= 5 ? 7 : rank <= 7 ? 8 : 9
  return curhp <= 5 || curhp * divisor <= maxhp
}

const cursedWorn = (g: GameEngine, slot: EquipmentSlot, otyp?: number) => {
  const o = g.w.hero.inv.getEquipped(slot)
  return o && o.cursed && (otyp === undefined || o.otyp === otyp) ? o : undefined
}
const welded = (g: GameEngine) => {
  const w = g.w.hero.inv.weapon
  return w && w.cursed && (objDef(w.otyp).objectClass === ObjectClass.WEAPON_CLASS || (objDef(w.otyp).skill ?? 0) !== 0) ? w : undefined
}
const ringStuck = (g: GameEngine, otyp: number) => {
  for (const s of [EquipmentSlot.LEFT_RING, EquipmentSlot.RIGHT_RING]) {
    const r = g.w.hero.inv.getEquipped(s)
    if (r && r.otyp === otyp && (r.cursed || cursedWorn(g, EquipmentSlot.GLOVES) || welded(g))) {
      // stuck_ring(): the ring itself, or what keeps it on
      return r.cursed ? r : cursedWorn(g, EquipmentSlot.GLOVES) ?? welded(g)
    }
  }
  return undefined
}

/** pray.c worst_cursed_item() */
function worstCursedItem(g: GameEngine): ItemInstance | undefined {
  const h = g.w.hero
  const inv = h.inv
  if (inv.capacity(g.carryStats()) >= Encumbrance.HVY_ENCUMBER) {
    const ls = inv.getItems().find(o => o.otyp === O.LOADSTONE && o.cursed)
    if (ls) return ls
  }
  const w = welded(g)
  if (w && (inv.getEquipped(EquipmentSlot.RIGHT_RING) || objDef(w.otyp).big)) return w
  const order: EquipmentSlot[] = [EquipmentSlot.GLOVES, EquipmentSlot.SHIELD, EquipmentSlot.CLOAK, EquipmentSlot.SUIT]
  for (const s of order) { const o = cursedWorn(g, s); if (o) return o }
  const helm = cursedWorn(g, EquipmentSlot.HELMET)
  if (helm && helm.otyp !== O.HELM_OF_OPPOSITE_ALIGNMENT) return helm
  for (const s of [EquipmentSlot.BOOTS, EquipmentSlot.SHIRT, EquipmentSlot.AMULET, EquipmentSlot.LEFT_RING, EquipmentSlot.RIGHT_RING]) {
    const o = cursedWorn(g, s)
    if (o) return o
  }
  const bf = h.blindfolded !== undefined ? inv.findById(h.blindfolded) : undefined
  if (bf?.cursed) return bf
  if (w) return w
  return inv.getItems().find(o => o.cursed && (o.otyp === O.LOADSTONE || confersLuck(o)))
}

/** pray.c in_trouble() */
export function inTrouble(g: GameEngine): Trouble {
  const h = g.w.hero
  const t = h.timeouts
  if (t.stoned) return Trouble.STONED
  if (t.slimed) return Trouble.SLIMED
  if (h.utrap && h.utraptype === 'lava') return Trouble.LAVA
  if (t.sick) return Trouble.SICK
  if (h.uhs >= HungerState.WEAK) return Trouble.STARVING
  if (criticallyLowHp(g, false)) return Trouble.HIT
  if (h.ulycn !== undefined && h.ulycn >= 0) return Trouble.LYCANTHROPE
  if (cursedWorn(g, EquipmentSlot.BOOTS, O.LEVITATION_BOOTS) || ringStuck(g, O.RIN_LEVITATION)) return Trouble.CURSED_LEVITATION
  if (welded(g) && objDef(welded(g)!.otyp).big) return Trouble.UNUSEABLE_HANDS
  const bf = h.blindfolded !== undefined ? h.inv.findById(h.blindfolded) : undefined
  if (bf?.cursed && bf.otyp !== O.LENSES) return Trouble.CURSED_BLINDFOLD
  // minor troubles
  if (h.punished) return Trouble.PUNISHED
  if (cursedWorn(g, EquipmentSlot.GLOVES, O.GAUNTLETS_OF_FUMBLING) || cursedWorn(g, EquipmentSlot.BOOTS, O.FUMBLE_BOOTS)) return Trouble.FUMBLING
  if (worstCursedItem(g)) return Trouble.CURSED_ITEMS
  if (t.blind > 1 || t.deaf > 1) return Trouble.BLIND
  if (t.woundedLegs) return Trouble.WOUNDED_LEGS
  if (h.uhs >= HungerState.HUNGRY) return Trouble.HUNGRY
  if (t.stun) return Trouble.STUNNED
  if (t.confusion) return Trouble.CONFUSED
  if (g.hallucinating()) return Trouble.HALLUCINATION
  return Trouble.NONE
}

function uncurseWithGlow(g: GameEngine, o: ItemInstance, what?: string): void {
  if (!g.heroBlind()) {
    g.pline(`${what ?? yobj(g, o, 'softly glow')} ${hcolor(g, 'amber')}.`)
    o.bknown = true
  }
  o.cursed = false
}

/** pray.c fix_worst_trouble() */
export function fixWorstTrouble(g: GameEngine, trouble: Trouble): void {
  const h = g.w.hero
  const p = h.player
  const t = h.timeouts
  const ringWhat = (o: ItemInstance | undefined) =>
    o && o === h.inv.getEquipped(EquipmentSlot.LEFT_RING) ? 'Your left ring softly glows'
      : o && o === h.inv.getEquipped(EquipmentSlot.RIGHT_RING) ? 'Your right ring softly glows' : undefined
  switch (trouble) {
    case Trouble.STONED:
      t.stoned = 0
      g.pline('You feel more limber.')
      break
    case Trouble.SLIMED:
      g.makeSlimed(0, 'The slime disappears.')
      break
    case Trouble.LAVA:
      g.pline('You are back on solid ground.')
      h.utrap = 0
      h.utraptype = ''
      g.teleportHero()
      break
    case Trouble.STARVING:
    case Trouble.HUNGRY:
      g.pline('Your stomach feels content.')
      h.hunger = 900
      h.uhs = HungerState.NOT_HUNGRY
      break
    case Trouble.SICK:
      g.pline('You feel better.')
      t.sick = 0
      t.sickFrom = ''
      break
    case Trouble.HIT:
      g.pline('You feel much better.')
      if (p.maxHitPoints < p.level * 5 + 11) p.maxHitPoints += g.rng.rnd(5)
      if (p.maxHitPoints <= 5) p.maxHitPoints = 6
      p.hitPoints = p.maxHitPoints
      break
    case Trouble.LYCANTHROPE:
      g.youUnwere(true)
      break
    case Trouble.CURSED_LEVITATION: {
      const o = cursedWorn(g, EquipmentSlot.BOOTS, O.LEVITATION_BOOTS) ?? ringStuck(g, O.RIN_LEVITATION)
      if (o) uncurseWithGlow(g, o, ringWhat(o))
      break
    }
    case Trouble.UNUSEABLE_HANDS: {
      const w = welded(g)
      if (w) uncurseWithGlow(g, w)
      break
    }
    case Trouble.CURSED_BLINDFOLD: {
      const bf = h.blindfolded !== undefined ? h.inv.findById(h.blindfolded) : undefined
      if (bf) uncurseWithGlow(g, bf)
      break
    }
    case Trouble.PUNISHED:
      g.pline('Your chain disappears.')
      g.unpunish()
      break
    case Trouble.FUMBLING: {
      const o = cursedWorn(g, EquipmentSlot.GLOVES, O.GAUNTLETS_OF_FUMBLING) ?? cursedWorn(g, EquipmentSlot.BOOTS, O.FUMBLE_BOOTS)
      if (o) uncurseWithGlow(g, o)
      break
    }
    case Trouble.CURSED_ITEMS: {
      const o = worstCursedItem(g)
      if (!o) return
      if (o === h.inv.getEquipped(EquipmentSlot.GLOVES) && t.glib) {
        t.glib = 0
        g.pline('Your gloves are no longer slippery.')
        if (!o.cursed) break
      }
      uncurseWithGlow(g, o, ringWhat(o))
      break
    }
    case Trouble.BLIND: {
      const parts: string[] = []
      if (t.blind) {
        parts.push('Your eyes feel better')
        t.blind = 0
      }
      if (t.deaf) {
        t.deaf = 0
        parts.push(parts.length ? ' and you can hear again' : 'You can hear again')
      }
      if (parts.length) g.pline(`${parts.join('')}.`)
      g.updateVision()
      break
    }
    case Trouble.WOUNDED_LEGS:
      t.woundedLegs = 0
      g.pline('Your legs feel somewhat better.')
      break
    case Trouble.STUNNED:
      t.stun = 0
      g.pline('You feel a bit steadier now.')
      break
    case Trouble.CONFUSED:
      t.confusion = 0
      g.pline('You feel less confused now.')
      break
    case Trouble.HALLUCINATION:
      g.pline('Looks like you are back in Kansas.')
      g.makeHallucinated(0, false)
      break
  }
}

/* ------------------------------------------------------------------ */
/* divine wrath                                                         */
/* ------------------------------------------------------------------ */

/** minion.c lminion() / ntrminion() / ndemon() / dlord() */
function minionFor(g: GameEngine, align: number): number | null {
  const diff = g.w.depth
  if (align > 0 && align !== A_NONE) {
    for (let i = 0; i < 20; i++) {
      const m = mkclass(g.rng, 'A', diff, g.w.hero.player.level)
      if (m !== null && !(MONSTER_LIST[m].flags2 & MonsterFlags2.M2_LORD)) return m
    }
    return null
  }
  if (align === 0) return MONSTER_LIST.findIndex(m => m.name === ['air elemental', 'fire elemental', 'earth elemental', 'water elemental'][g.rng.rnd(4) - 1])
  return ndemon(g, align)
}

function ndemon(g: GameEngine, align: number): number | null {
  for (let i = 0; i < 20; i++) {
    const m = mkclass(g.rng, '&', g.w.depth, g.w.hero.player.level)
    if (m === null) continue
    const d = MONSTER_LIST[m]
    const isNdemon = (d.flags2 & MonsterFlags2.M2_DEMON) && !(d.flags2 & (MonsterFlags2.M2_LORD | MonsterFlags2.M2_PRINCE))
    if (isNdemon && (align === A_NONE || Math.sign(d.alignment) === Math.sign(align))) return m
  }
  return null
}

function dlord(g: GameEngine, align: number): number | null {
  for (let i = 0; i < 20; i++) {
    const name = g.rng.rn2(2) ? 'Yeenoghu' : 'Juiblex'
    const m = MONSTER_LIST.findIndex(d => d.name === name)
    if (m >= 0 && !monsterManager.getMonstersOnLevel(g.z).some(d => d.monsterClass.name === name) && (align === A_NONE || Math.sign(MONSTER_LIST[m].alignment) === Math.sign(align))) return m
  }
  return ndemon(g, align)
}

/** minion.c summon_minion() */
function summonMinion(g: GameEngine, align: number, talk: boolean): void {
  const mnum = minionFor(g, align)
  if (mnum === null || mnum < 0) return
  const spot = g.nearbyFree(g.heroPos)
  if (!spot) return
  const mon = g.createMonsterAt(MONSTER_LIST[mnum].name, spot.x, spot.y)
  if (!mon) return
  if (talk) {
    g.pline(`The voice of ${alignGname(g, align)} booms:`)
    verbalize(g, 'Thou shalt pay for thine indiscretion!')
    if (!g.heroBlind()) g.pline(`${g.monName(mon, true).replace(/^The /, 'A ')} appears before you.`)
  }
  mon.disposition = MonsterDisposition.HOSTILE
}

/** pray.c fry_by_god() */
function fryByGod(g: GameEngine, align: number, disint: boolean): void {
  g.pline(`You ${disint ? 'disintegrate into a pile of dust' : 'fry to a crisp'}!`)
  g.done('died', `killed by the wrath of ${alignGname(g, align)}`)
}

/** pray.c god_zaps_you() */
function godZapsYou(g: GameEngine, align: number): void {
  const inv = g.w.hero.inv
  g.pline('Suddenly, a bolt of lightning strikes you!')
  if (g.hasIntrinsic('reflection')) g.pline(g.heroBlind() ? "For some reason you're unaffected." : 'It reflects from you.')
  else if (g.hasIntrinsic('shock_resistance')) g.pline('It seems not to affect you.')
  else fryByGod(g, align, false)
  if (g.isDead()) return
  g.pline(`${alignGname(g, align)} is not deterred...`)
  g.pline('A wide-angle disintegration beam hits you!')
  const destroy = (slot: EquipmentSlot) => {
    const o = inv.getEquipped(slot)
    if (!o) return
    g.pline(`Your ${xname(o, g.w.knowledge)} ${slot === EquipmentSlot.CLOAK ? 'crumbles and turns to dust' : 'turns to dust and falls to the floor'}!`)
    inv.removeItem(o)
  }
  const shield = inv.getEquipped(EquipmentSlot.SHIELD)
  if (shield && shield.otyp !== O.SHIELD_OF_REFLECTION) destroy(EquipmentSlot.SHIELD)
  const cloak = inv.getEquipped(EquipmentSlot.CLOAK)
  if (cloak) destroy(EquipmentSlot.CLOAK)
  const suit = inv.getEquipped(EquipmentSlot.SUIT)
  if (suit && !cloak && suit.otyp !== O.SILVER_DRAGON_SCALE_MAIL && suit.otyp !== O.BLACK_DRAGON_SCALE_MAIL) destroy(EquipmentSlot.SUIT)
  if (inv.getEquipped(EquipmentSlot.SHIRT) && !inv.getEquipped(EquipmentSlot.SUIT) && !inv.getEquipped(EquipmentSlot.CLOAK)) destroy(EquipmentSlot.SHIRT)
  if (!g.hasIntrinsic('disint_resistance')) fryByGod(g, align, true)
  else {
    g.pline('You bask in its black glow for a minute...')
    godvoice(g, align, 'I believe it not!')
  }
}

/** read.c rndcurse() */
function rndcurse(g: GameEngine): void {
  const h = g.w.hero
  if (g.hasIntrinsic('magic_resistance')) {
    g.pline('You feel as if you need some help.')
    // Magicbane or a cloak absorbs most of it
  } else g.pline('You feel as if you need some help.')
  const items = h.inv.getItems().filter(o => o.otyp !== O.GOLD_PIECE)
  if (!items.length) return
  let nobj = items.length
  let cnt = g.rng.rnd(6 / ((g.hasIntrinsic('magic_resistance') ? 1 : 0) + 1) | 0)
  for (; cnt > 0; cnt--) {
    const onum = g.rng.rnd(nobj)
    const o = items[onum - 1]
    if (!o) continue
    if (o.blessed) o.blessed = false
    else o.cursed = true
    nobj = items.length
  }
}

/** pray.c angrygods() */
export function angrygods(g: GameEngine, respGodIn: number): void {
  const h = g.w.hero
  let respGod = respGodIn
  if (inHell(g)) respGod = A_NONE
  h.ublessed = 0
  const luck = g.luckTotal()
  let maxanger: number
  if (respGod !== g.heroAlign()) maxanger = Math.trunc(h.alignRecord / 2) + (luck > 0 ? -Math.trunc(luck / 3) : -luck)
  else maxanger = 3 * (h.ugangr ?? 0) + (luck > 0 || h.alignRecord >= STRIDENT ? -Math.trunc(luck / 3) : -luck)
  if (maxanger < 1) maxanger = 1
  else if (maxanger > 15) maxanger = 15
  switch (g.rng.rn2(maxanger)) {
    case 0:
    case 1:
      g.pline(`You feel that ${alignGname(g, respGod)} is displeased.`)
      break
    case 2:
    case 3:
      godvoice(g, respGod, null)
      g.pline(`"Thou ${ugodIsAngry(g) && respGod === g.heroAlign() ? 'hast strayed from the path' : 'art arrogant'}, ${mortal()}."`)
      verbalize(g, 'Thou must relearn thy lessons!')
      g.adjAttrib('wisdom', -1)
      g.loseLevel('divine wrath')
      break
    case 6:
    // punishment (ball and chain) is not ported: same as 4 and 5
    // falls through
    case 4:
    case 5:
      godsAngry(g, respGod)
      if (!g.heroBlind() && !g.hasIntrinsic('magic_resistance')) g.pline(`${an(hcolor(g, 'black')).replace(/^a/, 'A')} glow surrounds you.`)
      rndcurse(g)
      break
    case 7:
    case 8:
      godvoice(g, respGod, null)
      verbalize(g, `Thou durst ${onAltar(g) && aAlign(g, g.heroPos.x, g.heroPos.y) !== respGod ? 'scorn' : 'call upon'} me?`)
      g.pline(`"Then die, ${mortal()}!"`)
      summonMinion(g, respGod, false)
      break
    default:
      godsAngry(g, respGod)
      godZapsYou(g, respGod)
      break
  }
  h.prayerTimeout = rnz(g, 300)
}

/** pray.c gods_upset() */
function godsUpset(g: GameEngine, align: number): void {
  const h = g.w.hero
  if (align === g.heroAlign()) h.ugangr = (h.ugangr ?? 0) + 1
  else if (h.ugangr) h.ugangr--
  angrygods(g, align)
}

/* ------------------------------------------------------------------ */
/* favours                                                              */
/* ------------------------------------------------------------------ */

const okWep = (o: ItemInstance | undefined | null): o is ItemInstance =>
  !!o && (objDef(o.otyp).objectClass === ObjectClass.WEAPON_CLASS || (objDef(o.otyp).objectClass === ObjectClass.TOOL_CLASS && (objDef(o.otyp).skill ?? 0) !== 0))

/** weapon.c unrestrict_weapon_skill() */
function unrestrictWeaponSkill(g: GameEngine, skill: number): void {
  const sk = g.w.hero.skills[skill]
  if (sk && sk.level === SkillLevel.P_ISRESTRICTED) {
    sk.level = SkillLevel.P_UNSKILLED
    sk.max = SkillLevel.P_BASIC
    sk.advance = 0
  } else if (!sk && skill > 0) {
    g.w.hero.skills[skill] = { level: SkillLevel.P_UNSKILLED, max: SkillLevel.P_BASIC, advance: 0 }
  }
}

function atYourFeet(g: GameEngine, what: string): void {
  const str = g.heroBlind() ? 'Something' : what
  const lev = g.hasIntrinsic('levitation') || g.w.hero.timeouts.levitation
  g.pline(`${str} ${g.heroBlind() ? 'lands' : 'appears'} ${lev ? 'beneath' : 'at'} your feet!`)
}

function dropy(g: GameEngine, o: ItemInstance): void {
  g.level.placeObject(o, g.heroPos.x, g.heroPos.y)
}

/** pray.c gcrownu() */
function gcrownu(g: GameEngine): void {
  const h = g.w.hero
  const p = h.player
  for (const r of ['see_invisible', 'fire_resistance', 'cold_resistance', 'shock_resistance', 'sleep_resistance', 'poison_resistance']) p.intrinsics.add(r)
  const align = g.heroAlign()
  godvoice(g, align, null)
  const uwep = h.inv.weapon ?? null
  const carrying = (otyp: number) => h.inv.getItems().some(o => o.otyp === otyp)
  let classGift = 0
  if (p.role === 'Wizard' && (!uwep || (uwep.oartifact !== ART.VORPAL_BLADE && uwep.oartifact !== ART.STORMBRINGER)) && !carrying(O.SPE_FINGER_OF_DEATH)) {
    classGift = O.SPE_FINGER_OF_DEATH
  } else if (p.role === 'Monk' && (!uwep || !uwep.oartifact) && !carrying(O.SPE_RESTORE_ABILITY)) {
    classGift = O.SPE_RESTORE_ABILITY
  }
  let obj: ItemInstance | null = okWep(uwep) ? uwep : null
  let alreadyExists = false
  let inHand = false
  const exist = g.w.artifacts.exist
  switch (align) {
    case 1:
      h.uhandOfElbereth = 1
      verbalize(g, 'I crown thee...  The Hand of Elbereth!')
      break
    case 0:
      h.uhandOfElbereth = 2
      inHand = uwep?.oartifact === ART.VORPAL_BLADE
      alreadyExists = exist[ART.VORPAL_BLADE]
      verbalize(g, 'Thou shalt be my Envoy of Balance!')
      break
    default:
      h.uhandOfElbereth = 3
      inHand = uwep?.oartifact === ART.STORMBRINGER
      alreadyExists = exist[ART.STORMBRINGER]
      verbalize(g, `Thou art chosen to ${(alreadyExists && !inHand) || classGift ? 'take lives' : 'steal souls'} for My Glory!`)
  }
  if (classGift) {
    const book = mksobj(g.ctxCreate(), classGift, true)
    book.blessed = true
    book.cursed = false
    book.bknown = true
    atYourFeet(g, 'A spellbook')
    dropy(g, book)
    g.w.artifacts.gifts++
    obj = h.spells.some(s => s.otyp === classGift) && okWep(uwep) ? uwep : book
  }
  switch (align) {
    case 1:
      if (classGift) { /* already got bonus above */ }
      else if (obj && obj.otyp === O.LONG_SWORD && !obj.oartifact) {
        if (!g.heroBlind()) g.pline('Your sword shines brightly for a moment.')
        oname(g, obj, 'Excalibur')
        if (obj.oartifact === ART.EXCALIBUR) g.w.artifacts.gifts++
      }
      unrestrictWeaponSkill(g, NetHackSkill.P_LONG_SWORD)
      if (obj?.oartifact === ART.EXCALIBUR) discoverArtifact(g, ART.EXCALIBUR)
      break
    case 0:
      if (classGift) { /* already got bonus above */ }
      else if (obj && inHand) g.pline(`Your ${xname(obj, g.w.knowledge)} goes snicker-snack!`)
      else if (!alreadyExists) {
        obj = mksobj(g.ctxCreate(), O.LONG_SWORD, false)
        oname(g, obj, 'Vorpal Blade')
        obj.spe = 1
        atYourFeet(g, 'A sword')
        dropy(g, obj)
        g.w.artifacts.gifts++
      }
      unrestrictWeaponSkill(g, NetHackSkill.P_LONG_SWORD)
      if (obj?.oartifact === ART.VORPAL_BLADE) discoverArtifact(g, ART.VORPAL_BLADE)
      break
    default:
      if (classGift) { /* already got bonus above */ }
      else if (obj && inHand) g.pline(`Your ${hcolor(g, 'black')} sword hums ominously!`)
      else if (!alreadyExists) {
        obj = mksobj(g.ctxCreate(), O.RUNESWORD, false)
        oname(g, obj, 'Stormbringer')
        obj.spe = 1
        atYourFeet(g, 'A black sword')
        dropy(g, obj)
        g.w.artifacts.gifts++
      }
      unrestrictWeaponSkill(g, NetHackSkill.P_BROAD_SWORD)
      if (obj?.oartifact === ART.STORMBRINGER) discoverArtifact(g, ART.STORMBRINGER)
  }
  if (okWep(obj)) {
    obj.blessed = true
    obj.cursed = false
    obj.oeroded = obj.oeroded2 = 0
    obj.erodeproof = true
    obj.bknown = obj.rknown = true
    if (obj.spe < 1) obj.spe = 1
    unrestrictWeaponSkill(g, weaponSkill(obj))
  } else if (!classGift) g.pline('You feel unworthy.')
  h.weaponSlots++
}

/** pray.c pleased() */
function pleased(g: GameEngine, gAlign: number): void {
  const h = g.w.hero
  g.exercise('wisdom', true)
  const p = h.player
  let trouble = inTrouble(g)
  let patOnHead = false
  const rec = h.alignRecord
  g.pline(`You feel that ${alignGname(g, gAlign)} is ${rec >= DEVOUT ? 'well-pleased' : rec >= STRIDENT ? 'pleased' : 'satisfied'}.`)
  // not your deity
  if (onAltar(g) && h.prayer!.palign !== g.heroAlign()) {
    g.adjalign(-1)
    return
  } else if (h.alignRecord < 2 && trouble <= 0) g.adjalign(1)

  if (!trouble && h.alignRecord >= DEVOUT) {
    if (h.prayer!.ptrouble === 0) patOnHead = true
  } else {
    const prayerLuck = Math.max(g.luckTotal(), -1)
    let action = g.rng.rn1(prayerLuck + (onAltar(g) ? 3 + (onShrine(g) ? 1 : 0) : 2), 1)
    if (!onAltar(g)) action = Math.min(action, 3)
    if (h.alignRecord < STRIDENT) action = h.alignRecord > 0 || !rnl(g, 2) ? 1 : 0
    let tryct = 0
    switch (Math.min(action, 5)) {
      case 5:
      case 4:
        patOnHead = action >= 5
        do fixWorstTrouble(g, trouble)
        while ((trouble = inTrouble(g)) !== 0 && ++tryct < 20)
        break
      case 3:
      case 2:
        if (action === 3) fixWorstTrouble(g, trouble)
        while ((trouble = inTrouble(g)) > 0 && ++tryct < 10) fixWorstTrouble(g, trouble)
        break
      case 1:
        if (trouble > 0) fixWorstTrouble(g, trouble)
        break
    }
  }

  if (patOnHead) {
    const uwep = h.inv.weapon
    let favour = g.rng.rn2((g.luckTotal() + 6) >> 1)
    // case 3 falls through to 2 once the tune is known; 7 and 8 fall through to 6
    if (favour === 3 && (h.uopenedDbridge || (h.uheardTune ?? 0) >= 2)) favour = 2
    if ((favour === 7 || favour === 8) && !(h.alignRecord >= PIOUS && !h.uhandOfElbereth)) favour = 6
    switch (favour) {
      case 0:
        break
      case 1:
        if (uwep && (welded(g) || okWep(uwep))) {
          let repair = uwep.oeroded || uwep.oeroded2 ? ` and ${uwep.quan > 1 ? 'are' : 'is'} now as good as new` : ''
          if (uwep.cursed) {
            if (!g.heroBlind()) g.pline(`${yobj(g, uwep, 'softly glow')} ${hcolor(g, 'amber')}${repair}.`)
            else g.pline(`You feel the power of ${uGname(g)} over your ${xname(uwep, g.w.knowledge)}.`)
            uwep.cursed = false
            uwep.bknown = true
            repair = ''
          } else if (!uwep.blessed) {
            if (!g.heroBlind()) g.pline(`${yobj(g, uwep, 'softly glow')} with ${an(hcolor(g, 'light blue'))} aura${repair}.`)
            else g.pline(`You feel the blessing of ${uGname(g)} over your ${xname(uwep, g.w.knowledge)}.`)
            uwep.blessed = true
            uwep.bknown = true
            repair = ''
          }
          if (uwep.oeroded || uwep.oeroded2) {
            uwep.oeroded = uwep.oeroded2 = 0
            if (repair) g.pline(`${yobj(g, uwep, g.heroBlind() ? 'feel' : 'look')} as good as new!`)
          }
        }
        break
      case 3:
        // the castle tune: two hints
        if ((h.uheardTune ?? 0) < 1) {
          godvoice(g, gAlign, null)
          verbalize(g, `Hark, ${mortal()}!`)
          verbalize(g, 'To enter the castle, thou must play the right tune!')
          h.uheardTune = 1
        } else {
          g.pline('You hear a divine music...')
          g.pline(`It sounds like:  "${g.castleTune()}".`)
          h.uheardTune = 2
        }
        break
      case 2:
        if (!g.heroBlind()) g.pline(`You are surrounded by ${an(hcolor(g, 'golden'))} glow.`)
        if (p.level < (h.ulevelmax ?? p.level)) {
          h.ulevelmax = (h.ulevelmax ?? p.level) - 1
          g.levelUp()
        } else p.maxHitPoints += 5
        p.hitPoints = p.maxHitPoints
        if (h.hunger < 900) {
          h.hunger = 900
          h.uhs = HungerState.NOT_HUNGRY
        }
        if (h.luck < 0) h.luck = 0
        h.timeouts.blind = 0
        g.updateVision()
        break
      case 4: {
        if (g.heroBlind()) g.pline(`You feel the power of ${uGname(g)}.`)
        else g.pline(`You are surrounded by ${an(hcolor(g, 'light blue'))} aura.`)
        for (const o of h.inv.getItems()) {
          if (o.cursed && (o !== h.inv.getEquipped(EquipmentSlot.HELMET) || o.otyp !== O.HELM_OF_OPPOSITE_ALIGNMENT)) {
            if (!g.heroBlind()) {
              g.pline(`${yobj(g, o, 'softly glow')} ${hcolor(g, 'amber')}.`)
              o.bknown = true
            }
            o.cursed = false
          }
        }
        break
      }
      case 5: {
        const msg = (s: string) => g.pline(`"and thus I grant thee the gift of ${s}!"`)
        godvoice(g, g.heroAlign(), 'Thou hast pleased me with thy progress,')
        if (!p.intrinsics.has('telepathy')) {
          p.intrinsics.add('telepathy')
          msg('Telepathy')
        } else if (!p.intrinsics.has('speed')) {
          p.intrinsics.add('speed')
          msg('Speed')
        } else if (!p.intrinsics.has('stealth')) {
          p.intrinsics.add('stealth')
          msg('Stealth')
        } else {
          if (!p.intrinsics.has('protection')) {
            p.intrinsics.add('protection')
            if (!h.ublessed) h.ublessed = g.rng.rn1(3, 2)
          } else h.ublessed = (h.ublessed ?? 0) + 1
          msg('my protection')
        }
        verbalize(g, 'Use it wisely in my name!')
        break
      }
      case 7:
      case 8:
        gcrownu(g)
        break
      case 6: {
        let trycnt = p.level + 1
        const book = mkobj(g.ctxCreate(), ObjectClass.SPBOOK_CLASS)
        while (--trycnt > 0) {
          if (book.otyp !== O.SPE_BLANK_PAPER) {
            if (!h.spells.some(s => s.otyp === book.otyp)) break
          } else if (!g.w.knowledge.isKnown(O.SPE_BLANK_PAPER) || h.inv.getItems().some(o => o.otyp === O.MAGIC_MARKER)) break
          book.otyp = O.SPE_DIG + g.rng.rn2(O.SPE_BLANK_PAPER - O.SPE_DIG + 1)
        }
        book.blessed = true
        book.cursed = false
        atYourFeet(g, 'A spellbook')
        dropy(g, book)
        break
      }
    }
  }
  h.prayerTimeout = rnz(g, 350)
  const kick = h.uhandOfElbereth ? 1 : 0
  if (kick) h.prayerTimeout += kick * rnz(g, 1000)
}

/** pray.c water_prayer() */
function waterPrayer(g: GameEngine, bless: boolean): boolean {
  let changed = 0
  let other = false
  for (const o of g.level.objectsAt(g.heroPos.x, g.heroPos.y)) {
    if (o.otyp === O.POT_WATER && (bless ? !o.blessed : !o.cursed)) {
      o.blessed = bless
      o.cursed = !bless
      o.bknown = !g.heroBlind()
      changed += o.quan
    } else if (objDef(o.otyp).objectClass === ObjectClass.POTION_CLASS) other = true
  }
  if (!g.heroBlind() && changed) {
    g.pline(`${other && changed > 1 ? 'Some of the' : other ? 'One of the' : 'The'} potion${other || changed > 1 ? 's' : ''} on the altar glow${changed > 1 ? '' : 's'} ${bless ? 'light blue' : 'black'} for a moment.`)
  }
  return changed > 0
}

/* ------------------------------------------------------------------ */
/* prayer                                                               */
/* ------------------------------------------------------------------ */

/** pray.c can_pray(): sets up the prayer; false if it can't be done */
export function canPray(g: GameEngine, praying: boolean): boolean {
  const h = g.w.hero
  const palign = onAltar(g) ? aAlign(g, g.heroPos.x, g.heroPos.y) : g.heroAlign()
  const ptrouble = inTrouble(g)
  const ua = g.heroAlign()
  if (g.heroIsDemon() && palign !== -1) {
    if (praying) g.pline(`The very idea of praying to a ${palign > 0 ? 'lawful' : 'neutral'} god is repugnant to you.`)
    return false
  }
  if (praying) g.pline(`You begin praying to ${alignGname(g, palign)}.`)
  let alignment: number
  if (ua && ua === -palign) alignment = -h.alignRecord
  else if (ua !== palign) alignment = Math.trunc(h.alignRecord / 2)
  else alignment = h.alignRecord
  let ptype: number
  if (ptrouble > 0 ? h.prayerTimeout > 200 : ptrouble < 0 ? h.prayerTimeout > 100 : h.prayerTimeout > 0) ptype = 0
  else if (g.luckTotal() < 0 || h.ugangr || alignment < 0) ptype = 1
  else ptype = onAltar(g) && ua !== palign ? 2 : 3
  if (g.heroIsUndead() && !inHell(g) && (palign === 1 || (palign === 0 && !g.rng.rn2(10)))) ptype = -1
  h.prayer = { ptype, palign, ptrouble }
  return !praying ? ptype === 3 && !inHell(g) : true
}

/**
 * can_pray()'s verdict, without praying or changing anything: what a prayer
 * now would come to (for the Attributes tab)
 */
export function prayerOutlook(g: GameEngine): { safe: boolean; text: string } {
  const h = g.w.hero
  const palign = onAltar(g) ? aAlign(g, g.heroPos.x, g.heroPos.y) : g.heroAlign()
  const ptrouble = inTrouble(g)
  const ua = g.heroAlign()
  if (g.heroIsDemon() && palign !== -1) return { safe: false, text: 'a demon cannot pray to this god' }
  if (inHell(g)) return { safe: false, text: 'no god hears prayers in Gehennom' }
  if (g.heroIsUndead() && (palign === 1 || palign === 0)) return { safe: false, text: 'dangerous while you are undead' }
  const alignment = ua && ua === -palign ? -h.alignRecord : ua !== palign ? Math.trunc(h.alignRecord / 2) : h.alignRecord
  const limit = ptrouble > 0 ? 200 : ptrouble < 0 ? 100 : 0
  if (h.prayerTimeout > limit) {
    const wait = h.prayerTimeout - limit
    const why = ptrouble > 0 ? ' (you are in serious trouble)' : ptrouble < 0 ? ' (you are in minor trouble)' : ''
    return { safe: false, text: `too soon: about ${wait} more turn${wait === 1 ? '' : 's'}${why}` }
  }
  if (h.ugangr) return { safe: false, text: 'your god is angry with you' }
  if (g.luckTotal() < 0) return { safe: false, text: 'your Luck is bad' }
  if (alignment < 0) return { safe: false, text: 'your alignment record is negative' }
  if (onAltar(g) && ua !== palign) return { safe: false, text: 'this altar belongs to another god' }
  return { safe: true, text: ptrouble ? 'safe, and your god would help with your trouble' : 'safe' }
}

/** pray.c dopray() */
export function dopray(g: GameEngine): boolean {
  const h = g.w.hero
  breakConduct(g, 'gnostic')
  if (!canPray(g, true)) return false
  if (g.gameMode === 'wizard' && h.prayer!.ptype >= 0 && g.wizardForcePrayer) {
    g.wizardForcePrayer = false
    h.prayerTimeout = 0
    if (h.luck < 0) h.luck = 0
    if (h.alignRecord <= 0) h.alignRecord = 1
    h.ugangr = 0
    if (h.prayer!.ptype < 2) h.prayer!.ptype = 3
  }
  g.makeHelpless(3, 'praying', 'You finish your prayer.')
  h.afternmv = 'prayer'
  if (h.prayer!.ptype === 3 && !inHell(g)) {
    // if you've been true to your god you can't die while you pray
    if (!g.heroBlind()) g.pline('You are surrounded by a shimmering light.')
    h.uinvulnerable = true
  }
  return true
}

/** pray.c prayer_done() */
export function prayerDone(g: GameEngine): void {
  const h = g.w.hero
  const pr = h.prayer ?? { ptype: 3, palign: g.heroAlign(), ptrouble: 0 }
  const alignment = pr.palign
  h.uinvulnerable = false
  if (pr.ptype === -1) {
    godvoice(g, alignment, alignment === 1 ? 'Vile creature, thou durst call upon me?' : 'Walk no more, perversion of nature!')
    g.pline('You feel like you are falling apart.')
    g.rehumanize()
    g.losehp(g.rng.rnd(20), 'residual undead turning effect', 'killed by a')
    return
  }
  if (inHell(g)) {
    g.pline(`Since you are in Gehennom, ${alignGname(g, alignment)} can't help you.`)
    if (h.alignRecord <= 0 || rnl(g, h.alignRecord)) angrygods(g, g.heroAlign())
    return
  }
  if (pr.ptype === 0) {
    if (onAltar(g) && g.heroAlign() !== alignment) waterPrayer(g, false)
    h.prayerTimeout += rnz(g, 250)
    changeLuck(g, -3)
    godsUpset(g, g.heroAlign())
  } else if (pr.ptype === 1) {
    if (onAltar(g) && g.heroAlign() !== alignment) waterPrayer(g, false)
    angrygods(g, g.heroAlign())
  } else if (pr.ptype === 2) {
    if (waterPrayer(g, false)) {
      h.prayerTimeout += rnz(g, 250)
      changeLuck(g, -3)
      godsUpset(g, g.heroAlign())
    } else pleased(g, alignment)
  } else {
    if (onAltar(g)) waterPrayer(g, true)
    pleased(g, alignment)
  }
}

/* ------------------------------------------------------------------ */
/* sacrifice                                                            */
/* ------------------------------------------------------------------ */

/** pray.c consume_offering() */
function consumeOffering(g: GameEngine, o: ItemInstance): void {
  const lawful = g.heroAlign() === 1
  if (g.heroBlind() && lawful) g.pline('Your sacrifice disappears!')
  else g.pline(`Your sacrifice is consumed in a ${lawful ? 'flash of light' : 'burst of flame'}!`)
  useupOffering(g, o)
}

function useupOffering(g: GameEngine, o: ItemInstance): void {
  const h = g.w.hero
  if (h.inv.getItems().includes(o)) h.inv.useUp(o)
  else if (o.quan > 1) o.quan--
  else g.level.removeObject(o, g.heroPos.x, g.heroPos.y)
}

/** attrib.c uchangealign() for a conversion */
function uchangealign(g: GameEngine, newalign: number): void {
  const h = g.w.hero
  const old = g.heroAlign()
  h.ualignBase = h.ualignBase ?? h.player.alignment
  const helm = h.inv.getEquipped(EquipmentSlot.HELMET)
  h.converted = true
  if (!helm || helm.otyp !== O.HELM_OF_OPPOSITE_ALIGNMENT) h.player.alignment = ALIGN_NAME[newalign]
  g.pline(`You have a ${g.heroAlign() !== old ? 'sudden ' : ''}sense of a new direction.`)
  h.ublessed = 0
  h.alignRecord = 0
}

const yourRace = (g: GameEngine, mndx: number) => {
  const m = MONSTER_LIST[mndx]
  const flag = ({ Human: MonsterFlags2.M2_HUMAN, Elf: MonsterFlags2.M2_ELF, Dwarf: MonsterFlags2.M2_DWARF, Gnome: MonsterFlags2.M2_GNOME, Orc: MonsterFlags2.M2_ORC } as Record<string, number>)[g.w.hero.player.race] ?? 0
  return (m.flags2 & flag) !== 0
}
const isUnicorn = (mndx: number) => / unicorn$/.test(MONSTER_LIST[mndx].name)

/** pray.c dosacrifice() (#offer) */
export function dosacrifice(g: GameEngine): void {
  if (!onAltar(g)) {
    g.pline('You are not standing on an altar.')
    return
  }
  const { x, y } = g.heroPos
  const floor = g.level.objectsAt(x, y).filter(o => o.otyp === O.CORPSE || o.otyp === O.AMULET_OF_YENDOR || o.otyp === O.CHEAP_PLASTIC_IMITATION_OF_THE_AMULET_OF_YENDOR)
  const fromInv = () => g.getobj('sacrifice', o => o.otyp === O.CORPSE || o.otyp === O.AMULET_OF_YENDOR || o.otyp === O.CHEAP_PLASTIC_IMITATION_OF_THE_AMULET_OF_YENDOR,
    o => { if (o) g.timed(() => { offer(g, o); return true }) })
  const askFloor = (i: number) => {
    if (i >= floor.length) return fromInv()
    const o = floor[i]
    g.yn(`There ${o.quan > 1 ? 'are' : 'is'} ${doname(o, g.w.knowledge)} here; sacrifice ${o.quan > 1 ? 'one' : 'it'}?`, c => {
      if (c === 'y') g.timed(() => { offer(g, o); return true })
      else if (c === 'q') return
      else askFloor(i + 1)
    }, 'ynq')
  }
  askFloor(0)
}

/** the body of dosacrifice() once an offering was chosen */
export function offer(g: GameEngine, otmp: ItemInstance): void {
  breakConduct(g, 'gnostic')
  const h = g.w.hero
  const { x, y } = g.heroPos
  const altaralign = aAlign(g, x, y)
  const highaltar = !!g.level.flags.highAltar && !!g.level.at(x, y).shrine
  const ua = g.heroAlign()
  let value = 0

  const desecrateHighAltar = () => {
    g.pline('You feel the air around you grow charged...')
    g.pline(`Suddenly, you realize that ${aGname(g)} has noticed you...`)
    godvoice(g, altaralign, 'So, mortal!  You dare desecrate my High Temple!')
    godZapsYou(g, altaralign)
  }

  if (otmp.otyp === O.CORPSE) {
    const mndx = otmp.corpsenm ?? 0
    const ptr = MONSTER_LIST[mndx]
    if (ptr.name === 'acid blob' || g.w.turn <= otmp.age + 50) value = ptr.difficulty + 1
    if (yourRace(g, mndx)) {
      if (g.heroIsDemon()) g.pline('You find the idea very satisfying.')
      else if (ua !== -1) g.pline("You'll regret this infamous offense!")
      if (highaltar && (altaralign !== -1 || ua !== -1)) {
        desecrateHighAltar()
        return
      } else if (altaralign !== -1 && altaralign !== A_NONE) {
        // curse the lawful/neutral altar
        g.pline(`The altar is stained with ${({ Human: 'human', Elf: 'elven', Dwarf: 'dwarvish', Gnome: 'gnomish', Orc: 'orcish' } as Record<string, string>)[h.player.race] ?? 'human'} blood.`)
        g.level.at(x, y).altarAlign = -1
        angryPriest(g)
      } else {
        let demonless: string
        if (altaralign === -1 && ua !== -1) {
          g.pline(`The blood floods the altar, which vanishes in ${an(hcolor(g, 'black'))} cloud!`)
          g.level.at(x, y).typ = Terrain.ROOM
          g.level.at(x, y).altarAlign = undefined
          angryPriest(g)
          g.updateVision()
          demonless = 'cloud dissipates'
        } else {
          g.pline('The blood covers the altar!')
          changeLuck(g, altaralign === A_NONE ? -2 : 2)
          demonless = 'blood coagulates'
        }
        const pm = dlord(g, altaralign)
        const spot = g.nearbyFree(g.heroPos)
        const dmon = pm !== null && spot ? g.createMonsterAt(MONSTER_LIST[pm].name, spot.x, spot.y) : null
        if (dmon) {
          const dn = g.canSeeMonster(dmon) ? g.monName(dmon).replace(/^the /, '') : 'something dreadful'
          g.pline(`You have summoned ${dn}!`)
          if (Math.sign(ua) === Math.sign(dmon.monsterClass.alignment)) dmon.disposition = MonsterDisposition.PEACEFUL
          g.pline('You are terrified, and unable to move.')
          g.makeHelpless(3, 'being terrified of a demon', 'You can move again.')
        } else g.pline(`The ${demonless}.`)
      }
      if (ua !== -1) {
        g.adjalign(-5)
        h.ugangr = (h.ugangr ?? 0) + 3
        g.adjAttrib('wisdom', -1)
        if (!inHell(g)) angrygods(g, ua)
        changeLuck(g, -5)
      } else g.adjalign(5)
      useupOffering(g, otmp)
      return
    } else if (otmp.wasTame) {
      g.pline('So this is how you repay loyalty?')
      g.adjalign(-3)
      value = -1
      h.player.intrinsics.add('aggravate_monster')
    } else if (isUndead(ptr)) {
      if (ua !== -1) value += 1
    } else if (isUnicorn(mndx)) {
      const unicalign = Math.sign(ptr.alignment)
      if (unicalign === altaralign) {
        g.pline(`Such an action is an insult to ${unicalign === -1 ? 'chaos' : unicalign ? 'law' : 'balance'}!`)
        g.adjAttrib('wisdom', -1)
        value = -5
      } else if (ua === altaralign) {
        if (h.alignRecord < ALIGNLIM(g)) g.pline(`You feel appropriately ${['chaotic', 'neutral', 'lawful'][ua + 1]}.`)
        else g.pline('You feel you are thoroughly on the right path.')
        g.adjalign(5)
        value += 3
      } else if (unicalign === ua) {
        h.alignRecord = -1
        value = 1
      } else value += 3
    }
  }

  if (otmp.otyp === O.AMULET_OF_YENDOR) {
    if (!highaltar) {
      tooSoon(g, altaralign)
      return
    }
    g.pline(`You offer the Amulet of Yendor to ${aGname(g)}...`)
    useupOffering(g, otmp)
    if (altaralign === A_NONE) {
      // Moloch's high altar
      if (h.alignRecord > -99) h.alignRecord = -99
      g.pline(`Moloch shrugs and retains dominion over ${uGname(g)},`)
      g.pline('then mercilessly snuffs out your life.')
      g.done('died', "Moloch's indifference")
      // life-saved, or declined to die
      g.pline('Moloch snarls and tries again...')
      fryByGod(g, A_NONE, true)
      g.pline(`A cloud of ${hcolor(g, 'black')} smoke surrounds you...`)
      g.done('escaped', 'escaped')
    } else if (altaralign !== ua) {
      g.adjalign(-99)
      g.pline(`${aGname(g)} accepts your gift, and gains dominion over ${uGname(g)}...`)
      g.pline(`${uGname(g)} is enraged...`)
      g.pline(`Fortunately, ${aGname(g)} permits you to live...`)
      g.pline(`A cloud of ${hcolor(g, 'orange')} smoke surrounds you...`)
      g.done('escaped', 'escaped')
    } else {
      g.adjalign(10)
      g.pline('An invisible choir sings, and you are bathed in radiance...')
      godvoice(g, altaralign, 'Mortal, thou hast done well!')
      verbalize(g, 'In return for thy service, I grant thee the gift of Immortality!')
      g.pline(`You ascend to the status of Demigod${h.female ? 'dess' : ''}...`)
      g.done('ascended', 'ascended')
    }
    return
  }

  if (otmp.otyp === O.CHEAP_PLASTIC_IMITATION_OF_THE_AMULET_OF_YENDOR) {
    if (!highaltar && !otmp.known) {
      tooSoon(g, altaralign)
      return
    }
    g.pline('You hear a nearby thunderclap.')
    if (!otmp.known) {
      g.pline('You realize you have made a mistake.')
      otmp.known = true
      changeLuck(g, -1)
      return
    }
    changeLuck(g, -3)
    g.adjalign(-1)
    h.ugangr = (h.ugangr ?? 0) + 3
    value = -3
  }

  if (value === 0) {
    g.pline('Nothing happens.')
    return
  }

  if (altaralign !== ua && highaltar) {
    desecrateHighAltar()
    return
  }
  if (value < 0) {
    godsUpset(g, altaralign)
    return
  }
  const savedAnger = h.ugangr ?? 0
  const savedCnt = h.prayerTimeout
  const savedLuck = h.luck

  // sacrificing at an altar of a different alignment
  if (ua !== altaralign) {
    if (ugodIsAngry(g) || (altaralign === A_NONE && inHell(g))) {
      if (!h.converted && altaralign !== A_NONE) {
        g.pline(`You have a strong feeling that ${uGname(g)} is angry...`)
        consumeOffering(g, otmp)
        g.pline(`${aGname(g)} accepts your allegiance.`)
        uchangealign(g, altaralign)
        changeLuck(g, -3)
        h.prayerTimeout += 300
      } else {
        h.ugangr = (h.ugangr ?? 0) + 3
        g.adjalign(-5)
        g.pline(`${aGname(g)} rejects your sacrifice!`)
        godvoice(g, altaralign, 'Suffer, infidel!')
        changeLuck(g, -5)
        g.adjAttrib('wisdom', -2)
        if (!inHell(g)) angrygods(g, ua)
      }
      return
    }
    consumeOffering(g, otmp)
    g.pline(`You sense a conflict between ${uGname(g)} and ${aGname(g)}.`)
    if (g.rng.rn2(8 + h.player.level) > 5) {
      g.pline(`You feel the power of ${uGname(g)} increase.`)
      changeLuck(g, 1)
      g.level.at(x, y).altarAlign = ua
      if (!g.heroBlind()) g.pline(`The altar glows ${hcolor(g, ua === 1 ? 'white' : ua ? 'black' : 'gray')}.`)
      if (rnl(g, h.player.level) > 6 && h.alignRecord > 0 && g.rng.rnd(h.alignRecord) > (3 * ALIGNLIM(g)) / 4) summonMinion(g, altaralign, true)
      // anger the temple priest
      const room = g.level.at(x, y).roomNo
      const pri = room >= 0 && g.level.rooms[room]?.rtype === RoomType.TEMPLE ? findPriest(g, g.level, room) : undefined
      if (pri && pri.ispriest && pri.ispriest.align !== ua) angryPriest(g)
    } else {
      g.pline(`Unluckily, you feel the power of ${uGname(g)} decrease.`)
      changeLuck(g, -1)
      if (rnl(g, h.player.level) > 6 && h.alignRecord > 0 && g.rng.rnd(h.alignRecord) > (7 * ALIGNLIM(g)) / 8) summonMinion(g, altaralign, true)
    }
    return
  }

  consumeOffering(g, otmp)
  // OK, you get brownie points
  if (h.ugangr) {
    h.ugangr -= Math.trunc((value * (ua === -1 ? 2 : 3)) / MAXVALUE)
    if (h.ugangr < 0) h.ugangr = 0
    if (h.ugangr !== savedAnger) {
      if (h.ugangr) {
        g.pline(`${uGname(g)} seems slightly mollified.`)
        if (g.luckTotal() < 0) changeLuck(g, 1)
      } else {
        g.pline(`${uGname(g)} seems mollified.`)
        if (h.luck < 0) h.luck = 0
      }
    } else g.pline('You have a feeling of inadequacy.')
  } else if (ugodIsAngry(g)) {
    if (value > MAXVALUE) value = MAXVALUE
    if (value > -h.alignRecord) value = -h.alignRecord
    g.adjalign(value)
    g.pline('You feel partially absolved.')
  } else if (h.prayerTimeout > 0) {
    h.prayerTimeout -= Math.trunc((value * (ua === -1 ? 500 : 300)) / MAXVALUE)
    if (h.prayerTimeout < 0) h.prayerTimeout = 0
    if (h.prayerTimeout !== savedCnt) {
      if (h.prayerTimeout) {
        g.pline('You have a hopeful feeling.')
        if (g.luckTotal() < 0) changeLuck(g, 1)
      } else {
        g.pline('You have a feeling of reconciliation.')
        if (h.luck < 0) h.luck = 0
      }
    }
  } else {
    const nartifacts = nartifactExist()
    // the player can gain an artifact; the chance goes down as the number of artifacts goes up
    if (h.player.level > 2 && g.luckTotal() >= 0 && !g.rng.rn2(10 + 2 * g.w.artifacts.gifts * nartifacts)) {
      const m = mkArtifact(n => g.rng.rn2(n), null, altaralign, {
        role: h.player.role, race: h.player.race,
        raceHostile: race => (race === 'Elf' && h.player.race === 'Orc') || (race === 'Orc' && h.player.race === 'Elf')
      })
      if (m) {
        const gift = mksobj(g.ctxCreate(), (ARTI_OTYP(m)), true)
        // mksobj may have made it another artifact: undo that
        if (gift.oartifact && gift.oartifact !== m) g.w.artifacts.exist[gift.oartifact] = false
        gift.oartifact = undefined
        g.w.artifacts.exist[m] = false
        oname(g, gift, ARTI_NAME(m))
        if (gift.spe < 0) gift.spe = 0
        gift.cursed = false
        gift.erodeproof = true
        atYourFeet(g, 'An object')
        dropy(g, gift)
        godvoice(g, ua, 'Use my gift wisely!')
        g.w.artifacts.gifts++
        h.prayerTimeout = rnz(g, 300 + 50 * nartifacts)
        unrestrictWeaponSkill(g, weaponSkill(gift))
        if (!g.heroBlind()) {
          g.w.knowledge.discover(gift.otyp)
          discoverArtifact(g, m)
        }
        return
      }
    }
    changeLuck(g, Math.trunc((value * LUCKMAX) / (MAXVALUE * 2)))
    if (h.luck < 0) h.luck = 0
    if (h.luck !== savedLuck) {
      if (g.heroBlind()) g.pline('You think something brushed your foot.')
      else g.pline('You glimpse a four-leaf clover at your feet.')
    }
  }
}

const ARTI_OTYP = (m: number) => ARTIFACTS[m].otyp
const ARTI_NAME = (m: number) => ARTIFACTS[m].name

function tooSoon(g: GameEngine, altaralign: number): void {
  if (altaralign === A_NONE && inHell(g)) godsUpset(g, A_NONE)
  else g.pline(`You feel ${altaralign === g.heroAlign() ? 'an urge to return to the surface' : 'ashamed'}.`)
}

/* ------------------------------------------------------------------ */
/* altars                                                               */
/* ------------------------------------------------------------------ */

/** do.c doaltarobj(): dropping something on an altar shows its B/U/C */
export function doaltarobj(g: GameEngine, obj: ItemInstance): void {
  if (g.heroBlind()) return
  breakConduct(g, 'gnostic')
  if (obj.otyp === O.GOLD_PIECE) obj.blessed = obj.cursed = false
  if (obj.blessed || obj.cursed) {
    g.pline(`There is ${an(hcolor(g, obj.blessed ? 'amber' : 'black'))} flash as ${doname(obj, g.w.knowledge)} ${obj.quan > 1 ? 'hit' : 'hits'} the altar.`)
    obj.bknown = true
  } else {
    const n = doname(obj, g.w.knowledge)
    g.pline(`${n[0].toUpperCase()}${n.slice(1)} ${obj.quan > 1 ? 'land' : 'lands'} on the altar.`)
    if (obj.otyp !== O.GOLD_PIECE) obj.bknown = true
  }
}

/** pray.c altar_wrath(): kicking or engraving on an altar */
export function altarWrath(g: GameEngine, x: number, y: number): void {
  const h = g.w.hero
  const altaralign = aAlign(g, x, y)
  if (g.heroAlign() === altaralign && h.alignRecord > -g.rng.rn2(4)) {
    godvoice(g, altaralign, 'How darest thou desecrate my altar!')
    g.adjAttrib('wisdom', -1)
    h.alignRecord--
  } else {
    g.pline(`A voice (could it be ${alignGname(g, altaralign)}?) booms out:`)
    verbalize(g, 'Thou shalt pay, infidel!')
    if (g.luckTotal() > -5 && g.rng.rn2(g.luckTotal() + 6)) changeLuck(g, g.rng.rn2(20) ? -1 : -2)
  }
}

