// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Polymorphing the hero: a port of NetHack 3.6.7 polyself.c (polyself,
 * polymon, newman, polyman, rehumanize, break_armor, drop_weapon,
 * set_uasmon's intrinsics, dobreathe, dospit, dosummon) with the hero's
 * side of were.c (you_were, you_unwere, set_ulycn, were_summon) and
 * uhitm.c hmonas()/damageum() for fighting in monster form.
 */

import type { GameEngine } from '../GameEngine'
import { breakConduct } from '../Conduct'
import type { GameMonster } from '../../types/gameMonster'
import type { MonsterAttack, MonsterClassData } from '../../types/monsters'
import { MonsterSound } from '../../types/monsters'
import { MonsterAIState, MonsterDisposition } from '../../types/gameMonster'
import { EquipmentSlot } from '../../types/inventory'
import { ObjectClass, ArmorType } from '../../types/objects'
import { TrapType, Terrain, DoorState, IS_ROCK } from '../world/Level'
import { isVampshifter, isRider, newcham } from '../monsters/Shapeshift'
import { isAnimal } from '../monsters/MonsterItems'
import { corpseChance } from '../combat/Combat'
import { MonsterFlags1, MonsterFlags2, MonsterResistance as MR, MonsterAttackType as AT, DamageType as AD, MonsterSize, GenerationFlags } from '../../data/generated/nethackConstants'
import { MONSTER_LIST } from '../../data/monsters'
import { objDef, xname, ObjectType, type ItemInstance } from '../items/Items'
import { newhp, newpw, attributeMax, attributeMin } from './HeroStats'
import { findRollToHit, isUndead } from '../combat/Combat'
import { heroCombatStats } from '../combat/Melee'
import { monsterManager } from '../../systems/monsterManager'
import { MonsterAIState as AIS } from '../../types/gameMonster'
import { dismountSteed } from '../monsters/Steed'
import { munslime } from '../monsters/MonsterRanged'

const O = ObjectType
const SPECIAL_PM = MONSTER_LIST.findIndex(m => m.name === 'long worm tail')

/* ------------------------------------------------------------------ */
/* monster form predicates (mondata.h)                                 */
/* ------------------------------------------------------------------ */

const f1 = (m: MonsterClassData, f: number) => (m.flags1 & f) !== 0
const f2 = (m: MonsterClassData, f: number) => (m.flags2 & f) !== 0
export const polyok = (m: MonsterClassData) => !f2(m, MonsterFlags2.M2_NOPOLY)
const nohands = (m: MonsterClassData) => f1(m, MonsterFlags1.M1_NOHANDS)
const verysmall = (m: MonsterClassData) => m.size < MonsterSize.MZ_SMALL
const bigmonst = (m: MonsterClassData) => m.size >= MonsterSize.MZ_LARGE
const humanoid = (m: MonsterClassData) => f1(m, MonsterFlags1.M1_HUMANOID)
const isWhirly = (m: MonsterClassData) => m.symbol === 'v' || m.name === 'air elemental'
const noncorporeal = (m: MonsterClassData) => m.symbol === ' '
const sliparm = (m: MonsterClassData) => isWhirly(m) || m.size <= MonsterSize.MZ_SMALL || noncorporeal(m)
const breakarm = (m: MonsterClassData) =>
  (bigmonst(m) || (m.size > MonsterSize.MZ_SMALL && !humanoid(m)) || m.name === 'marilith' || m.name === 'winged gargoyle') && !sliparm(m)
const cantwield = (m: MonsterClassData) => nohands(m) || verysmall(m)
const slithy = (m: MonsterClassData) => f1(m, MonsterFlags1.M1_SLITHY)
const hasHorns = (m: MonsterClassData) => ['horned devil', 'minotaur', 'asmodeus', 'balrog', 'ki-rin', 'white unicorn', 'gray unicorn', 'black unicorn'].includes(m.name.toLowerCase())
const strongmonst = (m: MonsterClassData) => f2(m, MonsterFlags2.M2_STRONG)
export const isWere = (m: MonsterClassData) => f2(m, MonsterFlags2.M2_WERE)
const isHuman = (m: MonsterClassData) => f2(m, MonsterFlags2.M2_HUMAN)
const isFloater = (m: MonsterClassData) => m.symbol === 'e' && m.name === 'floating eye'

/** the hero's current monster form, if polymorphed */
export const heroForm = (g: GameEngine): MonsterClassData | null => {
  const u = g.w.hero.upolyd
  return u !== undefined ? MONSTER_LIST[u] : null
}

/** polyself.c set_uasmon(): properties granted by the current form */
export function formConfers(g: GameEngine, prop: string): boolean {
  const m = heroForm(g)
  if (!m) return false
  const r = m.resistances
  const hasAttackDmg = (ad: number) => m.attacks.some(a => a.damageType === ad)
  switch (prop) {
    case 'fire_resistance': return (r & MR.MR_FIRE) !== 0
    case 'cold_resistance': return (r & MR.MR_COLD) !== 0
    case 'sleep_resistance': return (r & MR.MR_SLEEP) !== 0
    case 'disint_resistance': return (r & MR.MR_DISINT) !== 0
    case 'shock_resistance': return (r & MR.MR_ELEC) !== 0
    case 'poison_resistance': return (r & MR.MR_POISON) !== 0
    case 'acid_resistance': return (r & MR.MR_ACID) !== 0
    case 'stone_resistance': return (r & MR.MR_STONE) !== 0
    case 'drain_resistance': return isUndead(m) || f2(m, MonsterFlags2.M2_DEMON | MonsterFlags2.M2_WERE) || m.name === 'Death'
    case 'magic_resistance': return hasAttackDmg(AD.AD_MAGM) || m.name === 'baby gray dragon' || hasAttackDmg(AD.AD_RBRE)
    case 'sick_resistance': return m.symbol === 'F' || m.name === 'ghoul'
    case 'see_invisible': return f1(m, MonsterFlags1.M1_SEE_INVIS)
    case 'telepathy': return m.name === 'floating eye' || m.name === 'mind flayer' || m.name === 'master mind flayer'
    case 'invisible': return ['stalker', 'black light'].includes(m.name)
    case 'teleportitis': return f1(m, MonsterFlags1.M1_TPORT)
    case 'teleport_control': return f1(m, MonsterFlags1.M1_TPORT_CNTRL)
    case 'levitation': return isFloater(m)
    case 'flying': return f1(m, MonsterFlags1.M1_FLY) && !isFloater(m)
    case 'swimming': return f1(m, MonsterFlags1.M1_SWIM)
    case 'amphibious': return f1(m, MonsterFlags1.M1_AMPHIBIOUS | MonsterFlags1.M1_BREATHLESS)
    case 'passes_walls': return f1(m, MonsterFlags1.M1_WALLWALK)
    case 'regeneration': return f1(m, MonsterFlags1.M1_REGEN)
    case 'reflection': return m.name === 'silver dragon'
    case 'blind_resistance': return f1(m, MonsterFlags1.M1_NOEYES)
    case 'infravision': return (m.flags3 & 0x100 /* M3_INFRAVISION */) !== 0
  }
  return false
}

/* ------------------------------------------------------------------ */
/* lycanthropy (were.c)                                                 */
/* ------------------------------------------------------------------ */


/** counter_were(): the other form of a lycanthrope */
export function counterWere(mndx: number): number {
  const m = MONSTER_LIST[mndx]
  if (!m || !isWere(m)) return -1
  return MONSTER_LIST.findIndex((o, i) => i !== mndx && o.name === m.name && isWere(o))
}

/** were_beastie(): the animal form for a lycanthrope or its kin */
export function wereBeastie(mndx: number): number {
  const m = MONSTER_LIST[mndx]
  if (!m) return -1
  if (isWere(m)) return isHuman(m) ? counterWere(mndx) : mndx
  const kin: Record<string, string> = {
    'sewer rat': 'wererat', 'giant rat': 'wererat', rat: 'wererat', 'rat-king': 'wererat',
    jackal: 'werejackal', fox: 'werejackal', coyote: 'werejackal',
    wolf: 'werewolf', warg: 'werewolf', 'winter wolf cub': 'werewolf', 'winter wolf': 'werewolf'
  }
  const w = kin[m.name]
  return w ? MONSTER_LIST.findIndex(o => o.name === w && isWere(o) && !isHuman(o)) : -1
}

/** were.c set_ulycn() */
export function setUlycn(g: GameEngine, which: number | undefined): void {
  g.w.hero.ulycn = which !== undefined && which >= 0 ? which : undefined
}

/** were.c you_were(): turn into your beast form */
export function youWere(g: GameEngine, confirm?: (go: boolean) => void): void {
  const h = g.w.hero
  if (h.ulycn === undefined || h.upolyd === h.ulycn || g.hasIntrinsic('unchanging')) return
  const go = () => {
    polymon(g, h.ulycn!)
    confirm?.(true)
  }
  if (g.hasIntrinsic('polymorph_control') && !h.timeouts.stun) {
    g.paranoidQuery(g.paranoid('Were-change'), `Do you want to change into ${anName(MONSTER_LIST[h.ulycn].name)}?`, yes => {
      if (yes) go()
    })
    return
  }
  go()
}

/** were.c you_unwere() */
export function youUnwere(g: GameEngine, purify: boolean): void {
  const h = g.w.hero
  if (purify) {
    g.pline('You feel purified.')
    setUlycn(g, undefined)
  }
  const form = heroForm(g)
  if (form && isWere(form) && !g.hasIntrinsic('unchanging')) rehumanize(g)
  else if (form && isWere(form) && !h.mtimedone) h.mtimedone = g.rng.rn1(200, 200)
}

/** were.c were_summon(): animals come to the aid of a lycanthrope */
export function wereSummon(g: GameEngine, mndx: number, yours: boolean, near: { x: number; y: number }): { total: number; seen: number } {
  let total = 0
  let seen = 0
  const name = MONSTER_LIST[mndx]?.name ?? ''
  for (let i = g.rng.rnd(5); i > 0; i--) {
    let typ: string
    if (name === 'wererat') typ = g.rng.rn2(3) ? 'sewer rat' : g.rng.rn2(3) ? 'giant rat' : 'rat'
    else if (name === 'werejackal') typ = g.rng.rn2(7) ? 'jackal' : g.rng.rn2(3) ? 'coyote' : 'fox'
    else if (name === 'werewolf') typ = g.rng.rn2(5) ? 'wolf' : g.rng.rn2(2) ? 'warg' : 'winter wolf cub'
    else continue
    const spot = g.nearbyFree(near)
    if (!spot) break
    const mon = g.createMonsterAt(typ, spot.x, spot.y)
    if (!mon) continue
    total++
    if (g.canSeeMonster(mon)) seen++
    if (yours) g.tamedog(mon, null)
  }
  return { total, seen }
}

/* ------------------------------------------------------------------ */
/* changing form                                                        */
/* ------------------------------------------------------------------ */

const anName = (n: string) => `${/^[aeiou]/i.test(n) ? 'an' : 'a'} ${n}`

/** polyself.c polyself(): psflags 1 = wizard-forced control, 2 = vampire shapeshift */
export function polyself(g: GameEngine, psflags = 0): void {
  const h = g.w.hero
  const p = h.player
  const forcecontrol = psflags === 1
  const iswere = h.ulycn !== undefined
  const control = g.hasIntrinsic('polymorph_control') && !h.timeouts.stun
  if (g.hasIntrinsic('unchanging')) {
    g.pline('You fail to transform!')
    return
  }
  if (!g.hasIntrinsic('polymorph_control') && !forcecontrol && !iswere) {
    if (g.rng.rn2(20) > p.attributes.constitution) {
      g.pline('You shudder for a moment.')
      g.losehp(g.rng.rnd(30), 'system shock', 'killed by a')
      return
    }
  }
  const finish = (mntmpIn: number) => {
    let mntmp = mntmpIn
    if (mntmp < 0) {
      for (let tryct = 200; tryct > 0; tryct--) {
        mntmp = g.rng.rn1(SPECIAL_PM - 1, 1)
        if (polyok(MONSTER_LIST[mntmp]) && !(MONSTER_LIST[mntmp].generationFlags & GenerationFlags.G_UNIQ)) break
      }
    }
    if (!polyok(MONSTER_LIST[mntmp]) || (!forcecontrol && !g.rng.rn2(5)) || yourRace(g, mntmp)) newman(g, true)
    else polymon(g, mntmp, true)
  }
  if (control || forcecontrol) {
    let tries = 5
    const ask = () => g.getlin('Become what kind of monster? [type the name]', text => {
      const buf = (text ?? '*').trim().toLowerCase()
      if (text === null && forcecontrol) return g.pline('Never mind.')
      if (!buf || buf === '*' || buf === 'random') return finish(-1)
      let mntmp = MONSTER_LIST.findIndex(m => m.name.toLowerCase() === buf)
      if (mntmp < 0 && buf.length === 1) {
        const cls = MONSTER_LIST.map((m, i) => ({ m, i })).filter(o => o.m.symbol === buf && polyok(o.m))
        mntmp = cls.length ? cls[g.rng.rn2(cls.length)].i : -1
      }
      if (mntmp < 0) g.pline("I've never heard of such monsters.")
      else if (iswere && (wereBeastie(mntmp) === h.ulycn || mntmp === counterWere(h.ulycn!) || (h.upolyd !== undefined && MONSTER_LIST[mntmp].name === 'human'))) {
        return h.upolyd !== undefined && wereBeastie(mntmp) !== h.ulycn ? newman(g, false) : polymon(g, h.ulycn!)
      } else if (!polyok(MONSTER_LIST[mntmp]) && !(MONSTER_LIST[mntmp].name === 'human' || yourRace(g, mntmp))) {
        g.pline(`You cannot polymorph into ${anName(MONSTER_LIST[mntmp].name)}.`)
      } else return finish(mntmp)
      if (--tries > 0) ask()
      else {
        g.pline("That's enough tries!")
        finish(-1)
      }
    })
    ask()
    return
  }
  if (iswere) {
    if (h.upolyd !== undefined && wereBeastie(h.upolyd) !== h.ulycn) newman(g, false)
    else if (h.upolyd === undefined) polymon(g, h.ulycn!)
    else newman(g, false)
    return
  }
  finish(-1)
}

function yourRace(g: GameEngine, mndx: number): boolean {
  const m = MONSTER_LIST[mndx]
  const flag = ({ Human: MonsterFlags2.M2_HUMAN, Elf: MonsterFlags2.M2_ELF, Dwarf: MonsterFlags2.M2_DWARF, Gnome: MonsterFlags2.M2_GNOME, Orc: MonsterFlags2.M2_ORC } as Record<string, number>)[g.w.hero.player.race] ?? 0
  return (m.flags2 & flag) !== 0
}

/** polyself.c polymon(): become a monster of type mntmp; false if it failed */
export function polymon(g: GameEngine, mntmp: number, sexChangeOk = false): boolean {
  const h = g.w.hero
  const p = h.player
  const m = MONSTER_LIST[mntmp]
  if (!m) return false
  if (h.upolyd === undefined) {
    // human to monster: save human stats
    h.mattributes = { ...p.attributes }
    h.mfemale = !!h.female
  } else if (h.mattributes) {
    p.attributes = { ...h.mattributes }
    h.female = h.mfemale
  }
  let dochange = false
  if (f2(m, MonsterFlags2.M2_MALE)) dochange = !!h.female
  else if (f2(m, MonsterFlags2.M2_FEMALE)) dochange = !h.female
  else if (!f2(m, MonsterFlags2.M2_NEUTER) && mntmp !== h.ulycn && sexChangeOk && !g.rng.rn2(10)) dochange = true
  let buf = h.upolyd !== mntmp ? '' : 'new '
  if (dochange) {
    h.female = !h.female
    buf += f2(m, MonsterFlags2.M2_MALE | MonsterFlags2.M2_FEMALE) ? '' : h.female ? 'female ' : 'male '
  }
  buf += m.name
  g.pline(`You ${h.upolyd !== mntmp ? 'turn into' : 'feel like'} ${anName(buf)}!`)
  if (h.timeouts.stoned && (m.name === 'stone golem' || (m.resistances & MR.MR_STONE))) {
    h.timeouts.stoned = 0
    g.pline('You no longer seem to be petrifying.')
  }
  h.mtimedone = g.rng.rn1(500, 500)
  h.upolyd = mntmp
  breakConduct(g, 'polyselfs')
  if (strongmonst(m)) p.attributes.strength = 118
  if (h.timeouts.sick && formConfers(g, 'sick_resistance')) {
    h.timeouts.sick = 0
    g.pline('You no longer feel sick.')
  }
  if (nohands(m)) h.timeouts.glib = 0
  if (h.timeouts.slimed) {
    if (flaming(m)) g.makeSlimed(0, 'The slime burns away!')
    else if (m.name === 'green slime') g.makeSlimed(0, null)
  }
  const mlvl = m.level
  if (m.symbol === 'D' && /^(gray|silver|red|white|orange|black|blue|green|yellow) dragon$/.test(m.name)) h.mhmax = 4 * mlvl + g.rng.dice(mlvl, 4)
  else if (m.symbol === "'") h.mhmax = golemhp(m.name)
  else h.mhmax = mlvl ? g.rng.dice(mlvl, 8) : g.rng.rnd(4)
  h.mh = h.mhmax
  if (p.level < mlvl) h.mtimedone = Math.floor((h.mtimedone * p.level) / mlvl)
  breakArmor(g)
  dropWeapon(g, true)
  const steed = h.usteed ? monsterManager.getMonster(h.usteed) : undefined
  if (steed && !(f1(m, MonsterFlags1.M1_HUMANOID) && m.size >= MonsterSize.MZ_SMALL && m.size < MonsterSize.MZ_LARGE)) dismountSteed(g, 'poly')
  if (h.utrap && h.utraptype === 'pit') h.utrap = g.rng.rn1(6, 2)
  if ((h.utrap && (h.utraptype === 'web' || h.utraptype === 'beartrap')) &&
    (f1(m, MonsterFlags1.M1_AMORPHOUS | MonsterFlags1.M1_UNSOLID) || isWhirly(m) || (m.size <= MonsterSize.MZ_SMALL && h.utraptype === 'beartrap'))) {
    g.pline(`You are no longer stuck in the ${h.utraptype === 'web' ? 'web' : 'bear trap'}.`)
    h.utrap = 0
    h.utraptype = ''
  }
  // the special abilities of the new form
  const use = (what: string) => g.pline(`Use the command #monster to ${what}.`)
  if (m.attacks.some(a => a.attackType === AT.AT_BREA)) use('use your breath weapon')
  if (m.attacks.some(a => a.attackType === AT.AT_SPIT)) use('spit venom')
  if (m.attacks.some(a => a.attackType === AT.AT_GAZE)) use('gaze at monsters')
  if (isWere(m)) use('summon help')
  if (m.name === 'mind flayer' || m.name === 'master mind flayer') use('emit a mental blast')
  g.updateVision()
  if (!g.hasIntrinsic('levitation') && !formConfers(g, 'flying') && (g.level.isPoolAt(g.heroPos.x, g.heroPos.y) || g.level.isLavaAt(g.heroPos.x, g.heroPos.y))) g.spoteffects()
  return true
}

/** golemhp() */
function golemhp(name: string): number {
  const hp: Record<string, number> = {
    'straw golem': 20, 'paper golem': 20, 'rope golem': 30, 'leather golem': 40, 'gold golem': 40, 'wood golem': 50,
    'flesh golem': 40, 'clay golem': 50, 'stone golem': 60, 'glass golem': 60, 'iron golem': 80
  }
  return hp[name] ?? 0
}

/** polyself.c newman(): a new you, with a new experience level */
export function newman(g: GameEngine, sexChangeOk: boolean): void {
  const h = g.w.hero
  const p = h.player
  const oldlvl = p.level
  let newlvl = oldlvl + g.rng.rn1(5, -2)
  if (newlvl < 1) {
    g.pline("Your new form doesn't seem healthy enough to survive.")
    g.done('died', 'killed by an unsuccessful polymorph')
    return
  }
  if (newlvl > 30) newlvl = 30
  if (newlvl < oldlvl) h.ulevelmax = Math.max(newlvl, (h.ulevelmax ?? oldlvl) - (oldlvl - newlvl))
  if ((h.ulevelmax ?? 0) < newlvl) h.ulevelmax = newlvl
  if (sexChangeOk && !g.rng.rn2(10)) h.female = !h.female
  // redist_attr(): everything but Int and Wis shifts a little
  const attrs = ['strength', 'dexterity', 'constitution', 'charisma'] as const
  for (const a of attrs) {
    const v = p.attributes[a] + (g.rng.rn2(5) - 2)
    p.attributes[a] = Math.max(attributeMin(p.race, a), Math.min(attributeMax(p.race, a), v))
  }
  // new hit points and power
  let hpmax = p.maxHitPoints - h.hpIncreases.slice(0, oldlvl).reduce((s, n) => s + n, 0)
  hpmax = Math.round((hpmax * g.rng.rn1(4, 8)) / 10)
  const incs: number[] = []
  for (let i = 1; i < newlvl; i++) {
    const n = newhp(g.rng, p.role, p.race, i, p.attributes.constitution, false)
    incs.push(n)
    hpmax += n
  }
  if (hpmax < newlvl) hpmax = newlvl
  p.hitPoints = Math.max(1, Math.round((p.hitPoints * hpmax) / Math.max(1, p.maxHitPoints)))
  p.maxHitPoints = hpmax
  h.hpIncreases = incs
  let enmax = p.maxEnergy - h.enIncreases.slice(0, oldlvl).reduce((s, n) => s + n, 0)
  enmax = Math.round((enmax * g.rng.rn1(4, 8)) / 10)
  const eincs: number[] = []
  for (let i = 1; i < newlvl; i++) {
    const n = newpw(g.rng, p.role, p.race, i, p.attributes.wisdom, false)
    eincs.push(n)
    enmax += n
  }
  if (enmax < newlvl) enmax = newlvl
  p.energy = Math.round((p.energy * enmax) / Math.max(1, p.maxEnergy))
  p.maxEnergy = enmax
  h.enIncreases = eincs
  p.level = newlvl
  p.experience = g.experienceForLevel(newlvl)
  h.hunger = g.rng.rn1(500, 500)
  h.timeouts.sick = 0
  h.timeouts.stoned = 0
  g.newuhs(false)
  polyman(g, `You feel like a new ${h.female ? 'woman' : 'man'}!`)
  if (h.timeouts.slimed) {
    g.pline('Your body transforms, but there is still slime on you.')
    g.makeSlimed(10, null)
  }
}

/** polyself.c polyman(): back to the hero's own kind */
function polyman(g: GameEngine, msg: string): void {
  const h = g.w.hero
  if (h.upolyd !== undefined && h.mattributes) {
    h.player.attributes = { ...h.mattributes }
    h.female = h.mfemale
  }
  h.upolyd = undefined
  h.mattributes = undefined
  h.mh = h.mhmax = 0
  h.mtimedone = 0
  if (h.utrap && h.utraptype === 'pit') h.utrap = g.rng.rn1(6, 2)
  g.pline(msg)
  g.updateVision()
  if (!g.hasIntrinsic('levitation') && (g.level.isPoolAt(g.heroPos.x, g.heroPos.y) || g.level.isLavaAt(g.heroPos.x, g.heroPos.y))) g.spoteffects(true)
}

/** polyself.c rehumanize() */
export function rehumanize(g: GameEngine): void {
  const h = g.w.hero
  if (h.upolyd === undefined) return
  h.uundetected = false
  h.umimic = false
  if (g.hasIntrinsic('unchanging') && (h.mh ?? 0) < 1) {
    g.done('died', 'killed while stuck in creature form')
    return
  }
  polyman(g, `You return to ${({ Human: 'human', Elf: 'elven', Dwarf: 'dwarvish', Gnome: 'gnomish', Orc: 'orcish' } as Record<string, string>)[h.player.race] ?? 'human'} form!`)
  if (h.player.hitPoints < 1) {
    g.pline('Your old form was not healthy enough to survive.')
    g.done('died', 'killed by reverting to unhealthy form')
  }
}

/** polyself.c break_armor() */
function breakArmor(g: GameEngine): void {
  const h = g.w.hero
  const inv = h.inv
  const m = heroForm(g)!
  const worn = (s: EquipmentSlot) => inv.getEquipped(s)
  const nm = (o: ItemInstance) => xname(o, g.w.knowledge)
  const dropIt = (o: ItemInstance) => {
    inv.removeItem(o)
    g.level.placeObject(o, g.heroPos.x, g.heroPos.y)
  }
  if (breakarm(m)) {
    const suit = worn(EquipmentSlot.SUIT)
    if (suit) {
      g.pline('You break out of your armor!')
      inv.removeItem(suit)
    }
    const cloak = worn(EquipmentSlot.CLOAK)
    if (cloak) {
      if (cloak.oartifact) {
        g.pline(`Your ${nm(cloak)} falls off!`)
        dropIt(cloak)
      } else {
        g.pline(`Your ${nm(cloak)} tears apart!`)
        inv.removeItem(cloak)
      }
    }
    const shirt = worn(EquipmentSlot.SHIRT)
    if (shirt) {
      g.pline('Your shirt rips to shreds!')
      inv.removeItem(shirt)
    }
  } else if (sliparm(m)) {
    const suit = worn(EquipmentSlot.SUIT)
    if (suit) {
      g.pline('Your armor falls around you!')
      dropIt(suit)
    }
    const cloak = worn(EquipmentSlot.CLOAK)
    if (cloak) {
      g.pline(isWhirly(m) ? `Your ${nm(cloak)} falls, unsupported!` : `You shrink out of your ${nm(cloak)}!`)
      dropIt(cloak)
    }
    const shirt = worn(EquipmentSlot.SHIRT)
    if (shirt) {
      g.pline(isWhirly(m) ? 'You seep right through your shirt!' : 'You become much too small for your shirt!')
      dropIt(shirt)
    }
  }
  if (hasHorns(m)) {
    const helm = worn(EquipmentSlot.HELMET)
    if (helm) {
      if (objDef(helm.otyp).material === 1 /* cloth: is_flimsy */) g.pline(`Your horns pierce through your ${nm(helm)}.`)
      else {
        g.pline(`Your ${nm(helm)} falls to the floor!`)
        dropIt(helm)
      }
    }
  }
  if (nohands(m) || verysmall(m)) {
    const gloves = worn(EquipmentSlot.GLOVES)
    if (gloves) {
      g.pline(`You drop your gloves${inv.weapon ? ' and weapon' : ''}!`)
      dropWeapon(g, false)
      dropIt(gloves)
    }
    const shield = worn(EquipmentSlot.SHIELD)
    if (shield) {
      g.pline('You can no longer hold your shield!')
      dropIt(shield)
    }
    const helm = worn(EquipmentSlot.HELMET)
    if (helm) {
      g.pline(`Your ${nm(helm)} falls to the floor!`)
      dropIt(helm)
    }
  }
  if (nohands(m) || verysmall(m) || slithy(m) || m.symbol === 'C') {
    const boots = worn(EquipmentSlot.BOOTS)
    if (boots) {
      g.pline(isWhirly(m) ? 'Your boots fall away!' : `Your boots ${verysmall(m) ? 'slide' : 'are pushed'} off your feet!`)
      dropIt(boots)
    }
  }
}

/** polyself.c drop_weapon() */
function dropWeapon(g: GameEngine, alone: boolean): void {
  const h = g.w.hero
  const wep = h.inv.weapon
  if (!wep) return
  const m = heroForm(g)!
  if (!alone || cantwield(m)) {
    const cursedWeld = wep.cursed && (objDef(wep.otyp).objectClass === ObjectClass.WEAPON_CLASS || (objDef(wep.otyp).skill ?? 0) !== 0)
    if (alone) {
      const which = /sword|saber|katana|scimitar|tsurugi|runesword/.test(objDef(wep.otyp).name) ? 'sword' : 'weapon'
      g.pline(`You find you must ${cursedWeld ? 'release' : 'drop'} your ${wep.quan > 1 ? `${which}s` : which}!`)
    }
    h.inv.wield(null)
    if (!cursedWeld) {
      h.inv.removeItem(wep)
      g.level.placeObject(wep, g.heroPos.x, g.heroPos.y)
    }
  }
}

/** do_wear.c canwearobj(): can the current form wear this? (null = yes) */
export function cantWearReason(g: GameEngine, obj: ItemInstance): string | null {
  const m = heroForm(g)
  if (!m) return null
  const d = objDef(obj.otyp)
  const at = d.armorType
  // armor slots: 0 suit, 1 shield, 2 helm, 3 gloves, 4 boots, 5 cloak, 6 shirt
  if ((at === 0 || at === 5 || at === 6) && (breakarm(m) || sliparm(m))) return breakarm(m) ? 'The armor will not fit over your body.' : 'You are too small to wear that.'
  if (at === 2 && (hasHorns(m) && d.material !== 1)) return 'You have no room for a helmet over your horns.'
  if ((at === 3 || at === 1 || at === 2) && (nohands(m) || verysmall(m))) return "You can't wear that in your current form."
  if (at === 4 && (nohands(m) || verysmall(m) || slithy(m) || m.symbol === 'C')) return "You can't wear boots in your current form."
  return null
}

/** wield.c can_twoweapon / cantwield */
export const heroCantWield = (g: GameEngine) => {
  const m = heroForm(g)
  return !!m && cantwield(m)
}

/* ------------------------------------------------------------------ */
/* turns                                                                */
/* ------------------------------------------------------------------ */

/** timeout.c / allmain.c: the polymorph runs out; hp regeneration in form */
export function polyTurn(g: GameEngine): void {
  const h = g.w.hero
  if (h.upolyd === undefined) return
  const m = heroForm(g)!
  if ((h.mh ?? 0) < 1) {
    rehumanize(g)
    return
  }
  if (m.symbol === ';' && !g.level.isPoolAt(g.heroPos.x, g.heroPos.y)) {
    // eels dry out on land
    if ((h.mh ?? 0) > 1 && !g.hasIntrinsic('regeneration') && g.rng.rn2(h.mh!) > g.rng.rn2(8)) h.mh!--
  } else if ((h.mh ?? 0) < (h.mhmax ?? 0)) {
    if (g.hasIntrinsic('regeneration') || !(g.w.turn % 20)) h.mh!++
  }
  if (h.mtimedone && !--h.mtimedone) {
    if (g.hasIntrinsic('unchanging')) h.mtimedone = g.rng.rnd(100 * m.level + 1)
    else if (isWere(m)) youUnwere(g, false)
    else rehumanize(g)
  }
}

/** allmain.c: random changes from a ring of polymorph or lycanthropy */
export function polyChanceTurn(g: GameEngine): void {
  const h = g.w.hero
  if (h.uinvulnerable || g.hasIntrinsic('unchanging')) return
  if (g.hasIntrinsic('polymorph') && !g.rng.rn2(100)) {
    g.stopOccupation()
    polyself(g, 0)
  } else if (h.ulycn !== undefined && h.upolyd === undefined && !g.rng.rn2(80 - 20 * (night() ? 1 : 0))) {
    g.stopOccupation()
    youWere(g)
  }
}

/** hacklib.c night() */
export function night(): boolean {
  const hour = new Date().getHours()
  return hour < 6 || hour > 21
}

/** losehp() while polymorphed: true if the damage went to the form */
export function polyLosehp(g: GameEngine, n: number): boolean {
  const h = g.w.hero
  if (h.upolyd === undefined) return false
  h.mh = (h.mh ?? 0) - n
  if ((h.mhmax ?? 0) < h.mh) h.mhmax = h.mh
  if (h.mh < 1) rehumanize(g)
  return true
}

/* ------------------------------------------------------------------ */
/* fighting in monster form (uhitm.c hmonas / damageum)                 */
/* ------------------------------------------------------------------ */

const ATTACK_VERB: Partial<Record<number, string>> = {
  [AT.AT_CLAW]: 'hit', [AT.AT_TUCH]: 'touch', [AT.AT_KICK]: 'kick', [AT.AT_BITE]: 'bite', [AT.AT_STNG]: 'sting',
  [AT.AT_BUTT]: 'head butt', [AT.AT_TENT]: 'tentacles'
}

/**
 * hmonas(): attack with the form's attacks; weaponAttack performs a
 * weapon swing (returns true if the monster died).
 */
export function hmonas(g: GameEngine, mon: GameMonster, weaponAttack: () => boolean): boolean {
  const h = g.w.hero
  const form = heroForm(g)!
  let weaponUsed = false
  for (const mattk of form.attacks) {
    if (mon.currentHP <= 0 || !monsterManager.getMonster(mon.id)) return true
    switch (mattk.attackType) {
      case AT.AT_WEAP:
        weaponUsed = true
        if (weaponAttack()) return true
        if (mattk.damageType !== AD.AD_PHYS && mon.currentHP > 0) {
          if (damageum(g, mon, mattk) === 2) return true
        }
        continue
      case AT.AT_CLAW:
      case AT.AT_TUCH:
      case AT.AT_KICK:
      case AT.AT_BITE:
      case AT.AT_STNG:
      case AT.AT_BUTT:
      case AT.AT_TENT: {
        if (mattk.attackType === AT.AT_CLAW && h.inv.weapon && !cantwield(form) && !weaponUsed) {
          weaponUsed = true
          if (weaponAttack()) return true
          continue
        }
        const stats = { ...heroCombatStats(g), weapon: null, ulevel: form.level, martial: false }
        const target = { ac: mon.currentAC, sleeping: mon.aiState === MonsterAIState.SLEEPING, canMove: !mon.frozenTimer, fleeing: !!mon.fleeing, stunned: !!mon.stunned }
        const tmp = findRollToHit(stats, mon.monsterClass, target)
        const dieroll = g.rng.rnd(20)
        if (tmp > dieroll || h.uswallow) {
          if (mon.aiState === MonsterAIState.SLEEPING) mon.aiState = MonsterAIState.WANDERING
          if (mattk.attackType === AT.AT_TENT) g.pline(`Your tentacles suck ${g.monName(mon)}.`)
          else g.pline(`You ${ATTACK_VERB[mattk.attackType] ?? 'hit'} ${g.monName(mon)}.`)
          if (damageum(g, mon, mattk) === 2) return true
        } else g.pline(`You miss ${g.monName(mon)}.`)
        continue
      }
      case AT.AT_HUGS:
        // automatic if the previous attacks hit; just crushing damage here
        if (damageum(g, mon, mattk) === 2) return true
        continue
      case AT.AT_EXPL:
        // explum(): the hero explodes, and returns to normal form
        g.pline(`You explode!`)
        damageum(g, mon, mattk)
        rehumanize(g)
        return mon.currentHP <= 0
      case AT.AT_ENGL:
        if (gulpum(g, mon, mattk) === 2) return true
        continue
    }
  }
  return mon.currentHP <= 0
}

/** uhitm.c engulf_target(): can the hero's form swallow this monster where it stands? */
function engulfTarget(g: GameEngine, mdef: GameMonster): boolean {
  if (mdef.monsterClass.size >= MonsterSize.MZ_HUGE) return false
  if (formConfers(g, 'passes_walls')) return true
  const loc = g.level.at(mdef.position.x, mdef.position.y)
  return !(IS_ROCK(loc.typ) || loc.typ === Terrain.TREE || loc.typ === Terrain.IRONBARS ||
    (loc.typ === Terrain.DOOR && (loc.door === DoorState.CLOSED || loc.door === DoorState.LOCKED)))
}

/**
 * uhitm.c gulpum(): an engulfing form swallows the monster.  As in NetHack it
 * doesn't take several turns: digesters kill it at once, the others hurt it
 * for one round and spit it out.  2 = it died.
 */
function gulpum(g: GameEngine, mdef: GameMonster, mattk: MonsterAttack): number {
  const h = g.w.hero
  const pd = mdef.monsterClass
  const form = heroForm(g)!
  let dam = g.rng.dice(mattk.diceNumber, mattk.diceSides)
  if (!engulfTarget(g, mdef) || h.hunger >= 1500 || h.uswallow) return 0
  const resists = (r: number) => (pd.resistances & r) !== 0
  // a vampire in bat, fog or wolf form changes back first
  if (isVampshifter(mdef) && mdef.cham !== undefined && newcham(g, mdef, mdef.cham, false)) {
    g.pline('You engulf it, then expel it.')
    if (g.canSeeMonster(mdef)) g.pline(`It turns into ${anName(mdef.monsterClass.name)}.`)
    return 1
  }
  const stoneRes = g.hasIntrinsic('stone_resistance')
  const touchPetrifies = pd.name === 'cockatrice' || pd.name === 'chickatrice'
  const fatal = (touchPetrifies && !stoneRes) || (mattk.damageType === AD.AD_DGST && (isRider(pd.name) || (pd.name === 'Medusa' && !stoneRes)))
  if (fatal && !isRider(pd.name)) {
    g.pline(`You englut ${g.monName(mdef)}.`)
    g.pline('You turn to stone.')
    g.done('stoning', `turned to stone by swallowing ${pd.name === 'Medusa' ? 'Medusa' : anName(pd.name)} whole`)
    return 0
  }
  g.pline(`You engulf ${g.monName(mdef)}!`)
  switch (mattk.damageType) {
    case AD.AD_DGST: {
      if (isRider(pd.name)) {
        g.pline('Unfortunately, digesting any of it is fatal.')
        g.done('died', `unwisely tried to eat ${pd.name}`)
        return 0
      }
      if (g.hasIntrinsic('slow_digestion')) {
        dam = 0
        break
      }
      const name = g.monName(mdef)
      g.pline(`You kill ${name}!`)
      g.killMonster(mdef, true, true)
      let tmp = 1 + (pd.corpseWeight >> 8)
      // nutrition only if there could have been a corpse
      if (corpseChance(g.rng, pd) && !(pd.generationFlags & GenerationFlags.G_NOCORPSE)) h.hunger += Math.floor((pd.nutrition + 1) / 2)
      else tmp = 0
      g.newuhs(false)
      const done = `You totally digest ${name}.`
      if (tmp) {
        g.pline(`You digest ${name}.`)
        g.makeHelpless(tmp, 'digesting something', done)
      } else g.pline(done)
      if (pd.name === 'green slime' && !g.hasIntrinsic('unchanging')) {
        g.pline('The green slime isn\'t sitting well with you.')
        g.makeSlimed(5, null, 'turned into green slime')
      }
      return 2
    }
    case AD.AD_PHYS:
      if (form.name === 'fog cloud') {
        g.pline(`${g.monName(mdef, true)} is laden with your moisture.`)
        if (f1(pd, MonsterFlags1.M1_AMPHIBIOUS) && !['fire vortex', 'fire elemental', 'flaming sphere', 'salamander'].includes(pd.name)) {
          dam = 0
          g.pline(`${g.monName(mdef, true)} seems unharmed.`)
        }
      } else g.pline(`${g.monName(mdef, true)} is pummeled with your debris!`)
      break
    case AD.AD_ACID:
      g.pline(`${g.monName(mdef, true)} is covered with your goo!`)
      if (resists(MR.MR_ACID)) {
        g.pline(`It seems harmless to ${g.monName(mdef)}.`)
        dam = 0
      }
      break
    case AD.AD_BLND:
      if (!f1(pd, MonsterFlags1.M1_NOEYES)) {
        if (mdef.mcansee !== false) g.pline(`${g.monName(mdef, true)} can't see in there!`)
        mdef.mcansee = false
        mdef.mblindedTimer = Math.min(127, dam + (mdef.mblindedTimer ?? 0))
      }
      dam = 0
      break
    case AD.AD_ELEC:
      if (g.rng.rn2(2)) {
        g.pline(`The air around ${g.monName(mdef)} crackles with electricity.`)
        if (resists(MR.MR_ELEC)) {
          g.pline(`${g.monName(mdef, true)} seems unhurt.`)
          dam = 0
        }
      } else dam = 0
      break
    case AD.AD_COLD:
      if (g.rng.rn2(2)) {
        if (resists(MR.MR_COLD)) {
          g.pline(`${g.monName(mdef, true)} seems mildly chilly.`)
          dam = 0
        } else g.pline(`${g.monName(mdef, true)} is freezing to death!`)
      } else dam = 0
      break
    case AD.AD_FIRE:
      if (g.rng.rn2(2)) {
        if (resists(MR.MR_FIRE)) {
          g.pline(`${g.monName(mdef, true)} seems mildly hot.`)
          dam = 0
        } else g.pline(`${g.monName(mdef, true)} is burning to a crisp!`)
      } else dam = 0
      break
    case AD.AD_DREN:
      if (!g.rng.rn2(4)) mdef.mcan = true
      dam = 0
      break
  }
  mdef.currentHP -= dam
  if (mdef.currentHP <= 0) {
    g.pline(`You kill ${g.monName(mdef)}!`)
    g.killMonster(mdef, true)
    return 2
  }
  g.pline(`You ${isAnimal(form) ? 'regurgitate' : 'expel'} ${g.monName(mdef)}!`)
  if (g.hasIntrinsic('slow_digestion') || isAnimal(form)) g.pline(`Obviously, you didn't like ${g.monName(mdef)}'s taste.`)
  return 1
}

/** polyself.c ugolemeffects(): fire mends an iron golem, lightning a flesh golem */
export function ugolemeffects(g: GameEngine, damtype: number, dam: number): void {
  const form = heroForm(g)
  if (!form || (form.name !== 'flesh golem' && form.name !== 'iron golem')) return
  const h = g.w.hero
  let heal = 0
  if (damtype === AD.AD_ELEC && form.name === 'flesh golem') heal = Math.floor((dam + 5) / 6)
  if (damtype === AD.AD_FIRE && form.name === 'iron golem') heal = dam
  if (heal && h.mh !== undefined && h.mhmax !== undefined && h.mh < h.mhmax) {
    h.mh = Math.min(h.mhmax, h.mh + heal)
    g.pline('Strangely, you feel better than before.')
  }
}

/** mondata.h completelyburns(): paper and straw golems go up in flames */
export const completelyBurns = (m: MonsterClassData) => m.name === 'paper golem' || m.name === 'straw golem'

/** mondata.h flaming() */
export const flaming = (m: MonsterClassData) => ['fire vortex', 'flaming sphere', 'fire elemental', 'salamander'].includes(m.name)

/** mondata.h slimeproof(): green slimes, flaming monsters and the noncorporeal */
export const slimeproof = (m: MonsterClassData) => m.name === 'green slime' || flaming(m) || m.symbol === ' '

/** uhitm.c damageum(): 1 = hit, 2 = the monster died */
function damageum(g: GameEngine, mdef: GameMonster, mattk: MonsterAttack): number {
  const pd = mdef.monsterClass
  let tmp = mattk.diceNumber || mattk.diceSides ? g.rng.dice(mattk.diceNumber, mattk.diceSides) : 0
  const negated = !(g.rng.rn2(10) >= 3 * (mdef.mcan ? 0 : 0))
  const resists = (r: number) => (pd.resistances & r) !== 0
  const name = () => g.monName(mdef, true)
  switch (mattk.damageType) {
    case AD.AD_STUN:
      if (!g.heroBlind()) g.pline(`${name()} staggers for a moment.`)
      mdef.stunned = true
      break
    case AD.AD_PHYS:
    case AD.AD_WERE:
    case AD.AD_HEAL:
    case AD.AD_LEGS:
      if (mattk.attackType === AT.AT_WEAP) tmp = 0
      else if ([AT.AT_KICK, AT.AT_CLAW, AT.AT_TUCH, AT.AT_HUGS].includes(mattk.attackType) && f1(pd, MonsterFlags1.M1_THICK_HIDE)) {
        tmp = mattk.attackType === AT.AT_KICK ? 0 : Math.floor((tmp + 1) / 2)
      }
      break
    case AD.AD_FIRE:
      if (negated) { tmp = 0; break }
      if (!g.heroBlind()) g.pline(`${name()} is on fire!`)
      if (resists(MR.MR_FIRE)) {
        if (!g.heroBlind()) g.pline(`The fire doesn't heat ${g.monName(mdef)}!`)
        tmp = 0
      }
      break
    case AD.AD_COLD:
      if (negated) { tmp = 0; break }
      if (!g.heroBlind()) g.pline(`${name()} is covered in frost!`)
      if (resists(MR.MR_COLD)) {
        if (!g.heroBlind()) g.pline(`The frost doesn't chill ${g.monName(mdef)}!`)
        tmp = 0
      }
      break
    case AD.AD_ELEC:
      if (negated) { tmp = 0; break }
      if (!g.heroBlind()) g.pline(`${name()} is zapped!`)
      if (resists(MR.MR_ELEC)) {
        if (!g.heroBlind()) g.pline(`The zap doesn't shock ${g.monName(mdef)}!`)
        tmp = 0
      }
      break
    case AD.AD_ACID:
      if (resists(MR.MR_ACID)) tmp = 0
      break
    case AD.AD_STON:
      // minstapetrify()
      if (!resists(MR.MR_STONE)) {
        g.pline(`${name()} turns to stone!`)
        const statue = g.newObject(O.STATUE, false)
        statue.corpsenm = mdef.mndx
        const { x, y } = mdef.position
        g.killMonster(mdef, true, true)
        g.level.placeObject(statue, x, y)
        return 2
      }
      tmp = 0
      break
    case AD.AD_DRLI:
      if (!negated && !g.rng.rn2(3) && !(isUndead(pd) || f2(pd, MonsterFlags2.M2_DEMON | MonsterFlags2.M2_WERE))) {
        const xtmp = g.rng.dice(2, 6)
        g.pline(`${name()} suddenly seems weaker!`)
        mdef.maxHP -= xtmp
        mdef.currentHP -= xtmp
        if (mdef.currentHP <= 0 || !mdef.level) {
          g.pline(`${name()} dies!`)
          g.killMonster(mdef, true)
          return 2
        }
        mdef.level--
        tmp = 0
      }
      break
    case AD.AD_DRST:
    case AD.AD_DRDX:
    case AD.AD_DRCO:
      if (!negated && !g.rng.rn2(8)) {
        g.pline(`Your ${ATTACK_VERB[mattk.attackType] === 'bite' ? 'bite' : 'sting'} was poisoned!`)
        if (resists(MR.MR_POISON)) g.pline(`The poison doesn't seem to affect ${g.monName(mdef)}.`)
        else if (!g.rng.rn2(10)) {
          g.pline('Your poison was deadly...')
          tmp = mdef.currentHP
        } else tmp += g.rng.rn1(10, 6)
      }
      break
    case AD.AD_PLYS:
      if (!negated && !mdef.frozenTimer && !g.rng.rn2(3) && tmp < mdef.currentHP) {
        if (!g.heroBlind()) g.pline(`${name()} is frozen by you!`)
        mdef.frozenTimer = g.rng.rnd(10)
      }
      break
    case AD.AD_SLEE:
      if (!negated && mdef.aiState !== AIS.SLEEPING && !resists(MR.MR_SLEEP)) {
        if (!g.heroBlind()) g.pline(`${name()} is put to sleep by you!`)
        mdef.frozenTimer = g.rng.rnd(10)
      }
      break
    case AD.AD_CONF:
      if (!mdef.confusedTimer) {
        if (g.canSeeMonster(mdef)) g.pline(`${name()} looks confused.`)
        mdef.confusedTimer = 10
      }
      break
    case AD.AD_BLND:
      if (!f1(pd, MonsterFlags1.M1_NOEYES)) {
        if (!g.heroBlind() && mdef.mcansee !== false) g.pline(`${name()} is blinded.`)
        mdef.mcansee = false
        mdef.mblindedTimer = Math.min(127, (mdef.mblindedTimer ?? 0) + tmp)
      }
      tmp = 0
      break
    case AD.AD_SGLD: {
      const gold = (mdef.minvent ?? []).find(o => o.otyp === O.GOLD_PIECE)
      if (gold) {
        mdef.minvent = mdef.minvent!.filter(o => o !== gold)
        g.w.hero.inv.addItem(gold)
        g.pline('Your purse feels heavier.')
      }
      tmp = 0
      break
    }
    case AD.AD_SLIM:
      if (negated) break
      if (!g.rng.rn2(4) && !slimeproof(pd)) {
        // muse.c munslime(): it may burn the slime off first
        if (munslime(g, mdef, true) || mdef.currentHP <= 0) break
        const slime = MONSTER_LIST.findIndex(m => m.name === 'green slime')
        if (newcham(g, mdef, slime, false)) {
          if (g.canSeeMonster(mdef)) g.pline(`${name()} turns into a green slime!`)
          tmp = 0
        }
      }
      break
    case AD.AD_SLOW:
      if (!negated && (mdef.mspeedBonus ?? 0) >= 0) {
        mdef.mspeedBonus = -1
        if (g.canSeeMonster(mdef)) g.pline(`${name()} slows down.`)
      }
      break
    default:
      tmp = 0
  }
  mdef.currentHP -= tmp
  if (mdef.currentHP <= 0) {
    g.pline(`You kill ${g.monName(mdef)}!`)
    g.killMonster(mdef, true)
    return 2
  }
  return 1
}

/* ------------------------------------------------------------------ */
/* #monster                                                             */
/* ------------------------------------------------------------------ */

/** cmd.c domonability(): the special abilities of the current form */
export function domonability(g: GameEngine): void {
  const m = heroForm(g)
  if (!m) {
    g.pline("You don't have a special ability in your normal form!")
    return
  }
  const breath = m.attacks.find(a => a.attackType === AT.AT_BREA)
  const spit = m.attacks.find(a => a.attackType === AT.AT_SPIT)
  if (breath) return dobreathe(g, breath)
  if (spit) return dospit(g, spit)
  if (isWere(m)) return dosummon(g)
  if (m.name === 'cave spider' || m.name === 'giant spider') return g.timedIf(() => dospinweb(g))
  if (isHider(m)) return g.timedIf(() => dohide(g))
  if (m.name === 'mind flayer' || m.name === 'master mind flayer') return g.timedIf(() => domindblast(g))
  if (m.sound === MonsterSound.MS_SHRIEK) {
    g.pline('You shriek.')
    for (const mon of monsterManager.getMonstersOnLevel(g.z)) if (mon.aiState === MonsterAIState.SLEEPING) mon.aiState = MonsterAIState.HUNTING
    return
  }
  g.pline('Any special ability you may have is purely reflexive.')
}

/** polyself.c dobreathe() */
function dobreathe(g: GameEngine, mattk: MonsterAttack): void {
  const h = g.w.hero
  const p = h.player
  if (h.timeouts.strangled) {
    g.pline("You can't breathe.  Sorry.")
    return
  }
  if (p.energy < 15) {
    g.pline("You don't have enough energy to breathe!")
    return
  }
  g.getdir('In what direction?', (dx, dy, dz) => {
    g.timed(() => {
      p.energy -= 15
      let typ = mattk.damageType
      if (typ === AD.AD_RBRE) typ = AD.AD_MAGM + g.rng.rn2(AD.AD_ACID - AD.AD_MAGM + 1)
      const ray: Record<number, [number, string]> = {
        [AD.AD_MAGM]: [O.WAN_MAGIC_MISSILE, 'blast of missiles'], [AD.AD_FIRE]: [O.WAN_FIRE, 'blast of fire'],
        [AD.AD_COLD]: [O.WAN_COLD, 'blast of frost'], [AD.AD_SLEE]: [O.WAN_SLEEP, 'blast of sleep gas'],
        [AD.AD_DISN]: [O.WAN_DEATH, 'blast of disintegration'], [AD.AD_ELEC]: [O.WAN_LIGHTNING, 'blast of lightning'],
        [AD.AD_DRST]: [O.WAN_FIRE, 'blast of poison gas'], [AD.AD_ACID]: [O.WAN_FIRE, 'blast of acid']
      }
      const [otyp, label] = ray[typ] ?? [O.WAN_FIRE, 'blast of fire']
      g.zapRayFrom(g.newObject(otyp, false), dx, dy, dz, mattk.diceNumber || 6, label)
      return true
    })
  })
}

/** polyself.c dospit() */
function dospit(g: GameEngine, mattk: MonsterAttack): void {
  g.getdir('In what direction?', (dx, dy) => {
    g.timed(() => {
      const otyp = mattk.damageType === AD.AD_ACID ? O.ACID_VENOM : O.BLINDING_VENOM
      g.throwFromHero(g.newObject(otyp, false), dx, dy)
      return true
    })
  })
}

/** polyself.c dosummon() */
function dosummon(g: GameEngine): void {
  const p = g.w.hero.player
  if (p.energy < 10) {
    g.pline('You lack the energy to send forth a call for help!')
    return
  }
  g.timed(() => {
    p.energy -= 10
    g.pline('You call upon your brethren for help!')
    const r = wereSummon(g, g.w.hero.upolyd!, true, g.heroPos)
    if (!r.total) g.pline('But none arrive.')
    return true
  })
}

void MonsterDisposition

/* ------------------------------------------------------------------ */
/* monster lycanthropes (were.c)                                        */
/* ------------------------------------------------------------------ */

/** were.c new_were(): a lycanthrope changes form */
export function newWere(g: GameEngine, mon: GameMonster): void {
  const pm = counterWere(mon.mndx ?? -1)
  if (pm < 0) return
  const nm = MONSTER_LIST[pm]
  if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} changes into a ${isHuman(nm) ? 'human' : nm.name.replace(/^were/, '')}.`)
  mon.mndx = pm
  mon.monsterClass = nm
  if (mon.aiState === MonsterAIState.SLEEPING) mon.aiState = MonsterAIState.WANDERING
  mon.frozenTimer = 0
  // regenerate by 1/4 of the lost hit points
  mon.currentHP += Math.floor((mon.maxHP - mon.currentHP) / 4)
  // the animal form can't hold its weapon
  if (!isHuman(nm)) mon.mwOid = undefined
}

/** were.c were_change(): called every turn for a lycanthrope */
export function wereChange(g: GameEngine, mon: GameMonster): void {
  const m = mon.monsterClass
  if (!isWere(m)) return
  const prot = g.hasIntrinsic('protection_from_shape_changers')
  if (isHuman(m)) {
    const full = g.moonphase === 4 /* FULL_MOON */
    if (!prot && !g.rng.rn2(night() ? (full ? 3 : 30) : (full ? 10 : 50))) {
      newWere(g, mon)
      if (!g.canSeeMonster(mon) && !g.w.hero.timeouts.deaf) {
        const howler = m.name === 'werewolf' ? 'wolf' : m.name === 'werejackal' ? 'jackal' : null
        if (howler) g.pline(`You hear a ${howler} howling at the moon.`)
      }
    }
  } else if (!g.rng.rn2(30) || prot) newWere(g, mon)
}

/** mhitu.c mattacku(): a lycanthrope next to the hero may change and call for help */
export function wereAttacks(g: GameEngine, mon: GameMonster): void {
  if (!isWere(mon.monsterClass) || mon.mcan) return
  if (isHuman(mon.monsterClass)) {
    if (!g.rng.rn2(5 - (night() ? 2 : 0))) newWere(g, mon)
  } else if (!g.rng.rn2(30)) newWere(g, mon)
  if (!g.rng.rn2(10)) {
    const seeit = g.canSeeMonster(mon)
    if (seeit) g.pline(`${g.monName(mon, true)} summons help!`)
    else g.pline('You feel hemmed in.')
    const r = wereSummon(g, mon.mndx ?? -1, false, mon.position)
    if (!r.total && seeit) g.pline('But none comes.')
  }
}

/* ------------------------------------------------------------------ */
/* hiding and mimicking (polyself.c dohide, mhitu.c)                   */
/* ------------------------------------------------------------------ */

const isHider = (m: MonsterClassData) => (m.flags1 & MonsterFlags1.M1_HIDE) !== 0
const hidesUnder = (m: MonsterClassData) => (m.flags1 & MonsterFlags1.M1_CONCEAL) !== 0

/** cmd.c youhiding() */
function youhiding(g: GameEngine, already: boolean): void {
  const h = g.w.hero
  const m = heroForm(g)
  let buf = 'hiding'
  if (h.umimic) buf = 'mimicking a strange object'
  else if (m && hidesUnder(m)) {
    const o = g.level.objectsAt(g.heroPos.x, g.heroPos.y).slice(-1)[0]
    if (o) buf += ` underneath ${g.itemName(o).replace(/^(an?|\d+) /, 'a ')}`
  } else if (m && (m.flags1 & MonsterFlags1.M1_CLING || g.hasIntrinsic('flying'))) buf += ' on the ceiling'
  else buf += h.utrap && h.utraptype === 'pit' ? ' in a pit' : ' on the floor'
  g.pline(`You are ${already ? 'already' : 'now'} ${buf}.`)
}

/** polyself.c dohide(); true if it took time */
export function dohide(g: GameEngine): boolean {
  const h = g.w.hero
  const m = heroForm(g)
  if (!m) return false
  const ismimic = m.symbol === 'm'
  const onCeiling = !!(m.flags1 & MonsterFlags1.M1_CLING) || g.hasIntrinsic('flying')
  if (h.ustuck || (h.utrap && (h.utraptype !== 'pit' || onCeiling))) {
    g.pline(`You can't hide while you're ${!h.ustuck ? 'trapped' : h.uswallow ? 'engulfed' : 'being held'}.`)
    h.uundetected = false
    h.umimic = false
    return false
  }
  if (hidesUnder(m) && !g.level.objectsAt(g.heroPos.x, g.heroPos.y).length) {
    g.pline('There is nothing to hide under here.')
    h.uundetected = false
    return false
  }
  const special = g.level.special
  if (onCeiling && (special === 'air' || special === 'water')) {
    g.pline('There is nowhere to hide above you.')
    h.uundetected = false
    return false
  }
  if (isHider(m) && !g.hasIntrinsic('flying') && (special === 'air' || special === 'water')) {
    g.pline('There is nowhere to hide beneath you.')
    h.uundetected = false
    return false
  }
  if (h.uundetected || (ismimic && h.umimic)) {
    youhiding(g, true)
    return false
  }
  if (ismimic) h.umimic = true
  else h.uundetected = true
  youhiding(g, false)
  return true
}

/** moving (or being found) ends hiding */
export function stopHiding(g: GameEngine): void {
  const h = g.w.hero
  h.uundetected = false
  h.umimic = false
  // hides_under(): a concealing form hides again under objects where it moves
  const m = heroForm(g)
  if (m && hidesUnder(m) && g.level.objectsAt(g.heroPos.x, g.heroPos.y).length) h.uundetected = true
}

/**
 * mhitu.c mattacku(): a monster stumbles on the hidden or mimicking hero.
 * Returns true if that used up the monster's attack.
 */
export function attackedWhileHidden(g: GameEngine, mon: GameMonster): boolean {
  const h = g.w.hero
  const m = heroForm(g)
  if (!m) return false
  const near = Math.max(Math.abs(mon.position.x - g.heroPos.x), Math.abs(mon.position.y - g.heroPos.y)) <= 1
  if (!near || h.uswallow) return false
  const Mon = g.monName(mon, true).replace(/^The /, 'the ')
  if (h.uundetected) {
    h.uundetected = false
    if (isHider(m)) {
      g.pline('You fall from the ceiling!')
      if (m.symbol !== 'p') return true // trappers don't attack
      const helmet = (mon.minvent ?? []).find(o => (mon.wornOids ?? []).includes(o.oid) && objDef(o.otyp).armorType === ArmorType.ARM_HELM)
      if (helmet && objDef(helmet.otyp).material >= 11 && objDef(helmet.otyp).material <= 17) {
        g.pline(`Your blow glances off ${g.monName(mon)}'s helmet.`)
      } else if (3 + mon.currentAC <= g.rng.rnd(20)) {
        g.pline(`${g.monName(mon, true)} is hit by a falling piercer (you)!`)
        mon.currentHP -= g.rng.dice(3, 6)
        if (mon.currentHP < 1) g.killMonster(mon, true)
      } else g.pline(`${g.monName(mon, true)} is almost hit by a falling piercer (you)!`)
      return true
    }
    const o = g.level.objectsAt(g.heroPos.x, g.heroPos.y).slice(-1)[0]
    if (!g.canSeeMonster(mon)) g.pline('It tries to move where you are hiding.')
    else if (m.name === 'trapper' || m.symbol === ';' || !o) g.pline(`Wait, ${Mon}!  There's a hidden ${m.name} named ${h.player.name}!`)
    else g.pline(`Wait, ${Mon}!  There's a ${m.name} named ${h.player.name} hiding under ${g.itemName(o)}!`)
    return true
  }
  if (m.symbol === 'm' && h.umimic) {
    const sticky = m.attacks.some(a => a.damageType === AD.AD_STCK)
    if (sticky && !g.canSeeMonster(mon)) g.pline('It gets stuck on you.')
    else g.pline(`Wait, ${Mon}!  That's a ${m.name} named ${h.player.name}!`)
    if (sticky) h.ustuck = mon.id
    h.umimic = false
    return true
  }
  return false
}

/** polyself.c domindblast(): a mind flayer's psychic wave */
export function domindblast(g: GameEngine): boolean {
  const p = g.w.hero.player
  if (p.energy < 10) {
    g.pline('You concentrate but lack the energy to maintain doing so.')
    return false
  }
  p.energy -= 10
  g.pline('You concentrate.')
  g.pline('A wave of psychic energy pours out.')
  for (const mon of monsterManager.getMonstersOnLevel(g.z)) {
    if ((mon.position.x - g.heroPos.x) ** 2 + (mon.position.y - g.heroPos.y) ** 2 > 64 || mon.disposition === MonsterDisposition.PEACEFUL) continue
    const telepathic = ['floating eye', 'mind flayer', 'master mind flayer'].includes(mon.monsterClass.name)
    if ((telepathic && g.rng.rn2(2)) || !g.rng.rn2(10)) {
      g.pline(`You lock in on ${g.monName(mon)}'s ${telepathic ? 'telepathy' : 'mind'}.`)
      mon.currentHP -= g.rng.rnd(15)
      if (mon.currentHP <= 0) g.killMonster(mon, true)
    }
  }
  return true
}

/** polyself.c dospinweb(): web-spinning forms make webs */
export function dospinweb(g: GameEngine): boolean {
  const L = g.level
  const { x, y } = g.heroPos
  const t = L.trapAt(x, y)
  if (g.w.hero.uswallow) {
    g.pline('You release web fluid inside the engulfer.')
    return true
  }
  if (t) {
    g.pline(t.ttyp === TrapType.WEB ? 'There is already a web here.' : 'You cannot spin a web here.')
    return false
  }
  if (!L.isDryPassable(x, y)) {
    g.pline('You cannot spin a web here.')
    return false
  }
  L.addTrap({ ttyp: TrapType.WEB, x, y, tseen: true })
  g.pline('You spin a web.')
  return true
}
