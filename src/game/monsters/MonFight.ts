// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Monsters fighting monsters - a port of NetHack 3.6.7:
 *   mhitm.c    fightm-style mattackm(), hitmm(), missmm(), gazemm(), gulpmm(),
 *              explmm(), mdamagem(), passivemm(), mswingsm(), mdisplacem(),
 *              sleep_monst(), paralyze_monst(), rustm(), xdrainenergym()
 *   mthrowu.c  thrwmm(), spitmm(), breamm(), m_lined_up()
 *   dogmove.c  find_targ(), find_friends(), score_targ(), best_target()
 *   mhitu.c    magic_negation(), getmattk(), could_seduce(), mpoisons_subj()
 *   eat.c      eat_brains() (monster against monster)
 *   mon.c      golemeffects(), mlifesaver()
 *   uhitm.c    shade_miss()
 */

import type { GameEngine } from '../GameEngine'
import type { GameMonster } from '../../types/gameMonster'
import { MonsterAIState, MonsterDisposition, STRAT_WAITFORU } from '../../types/gameMonster'
import type { MonsterAttack, MonsterClassData } from '../../types/monsters'
import { MonsterSize } from '../../types/monsters'
import { MonsterAttackType as AT, DamageType as AD, MonsterResistance as MR, MonsterFlags1, MonsterFlags2, MonsterFlags3, MonsterSound } from '../../data/generated/nethackConstants'
import { ObjectClass, ObjectMaterial, ArmorType, AttackType } from '../../types/objects'
import { ObjectType as O, objDef, xname, type ItemInstance } from '../items/Items'
import { MONSTER_LIST } from '../../data/monsters'
import { monsterManager } from '../../systems/monsterManager'
import { dmgval, hitval, corpseChance, hatesSilver, shadeAware } from '../combat/Combat'
import { Terrain, DoorState, IS_ROCK } from '../world/Level'
import { DungeonNum } from '../world/Dungeon'
import { dismountSteed } from './Steed'
import { growUp as petGrowUp } from './Pets'
import { wieldedWeapon, wornIn, findMac, monWieldItem, selectRwep, mpickobj, humanoid, isElf, isAnimal, mindless } from './MonsterItems'
import { buzz, monshoot, munstone, munslime, mThrow } from './MonsterRanged'
import { erodeArmor, erodeObj, Erode, EF_GREASE, EF_VERBOSE } from '../items/Erode'
import { mintrap } from '../actions/TrapActions'
import { newcham, isVampshifter, isRider } from './Shapeshift'
import { night } from '../Moon'
import { drainItem } from '../magic/Zap'
import { makemon } from './MonsterGen'
import * as Arti from '../items/Artifacts'
import { monArtiTarget } from '../combat/Melee'
import { completelyBurns, slimeproof, wereChange } from '../hero/Polyself'

export const MM_MISS = 0
export const MM_HIT = 1
export const MM_DEF_DIED = 2
export const MM_AGR_DIED = 4

const BOLT_LIM = 8
const PET_MISSILE_RANGE2 = 36
const BREATH = ['fragments', 'fire', 'frost', 'sleep gas', 'a disintegration blast', 'lightning', 'poison gas', 'acid']

/* the attack in progress (mhitm.c's file-level vis, otmp, dieroll) */
let vis = false
let otmp: ItemInstance | undefined
let dieroll = 0
let farNoise = false
let noiseTime = -100

/* ------------------------------------------------------------------ */
/* small predicates                                                    */
/* ------------------------------------------------------------------ */

const dead = (m: GameMonster) => m.currentHP <= 0
const canMove = (m: GameMonster) => !(m.frozenTimer ?? 0) && m.aiState !== MonsterAIState.SLEEPING
const resists = (m: GameMonster, r: number) => (m.monsterClass.resistances & r) !== 0
const perceives = (m: MonsterClassData) => (m.flags1 & MonsterFlags1.M1_SEE_INVIS) !== 0
const haseyes = (m: MonsterClassData) => !(m.flags1 & MonsterFlags1.M1_NOEYES)
const hasHead = (m: MonsterClassData) => !(m.flags1 & MonsterFlags1.M1_NOHEAD)
const amorphous = (m: MonsterClassData) => (m.flags1 & MonsterFlags1.M1_AMORPHOUS) !== 0
const noncorporeal = (m: MonsterClassData) => m.symbol === ' '
const nonliving = (m: MonsterClassData) => (m.flags2 & MonsterFlags2.M2_UNDEAD) !== 0 || m.symbol === "'" || m.symbol === 'v' || m.name === 'manes'
export const touchPetrifies = (m: MonsterClassData) => m.name === 'cockatrice' || m.name === 'chickatrice'
const isWhirly = (m: MonsterClassData) => m.symbol === 'v' || m.name === 'air elemental'
const thickSkinned = (m: MonsterClassData) => (m.flags1 & MonsterFlags1.M1_THICK_HIDE) !== 0
const isGolem = (m: MonsterClassData) => m.symbol === "'"
const dist = (a: GameMonster, b: GameMonster) => Math.max(Math.abs(a.position.x - b.position.x), Math.abs(a.position.y - b.position.y))
const dmgtype = (m: MonsterClassData, ad: number) => m.attacks.some(a => a.damageType === ad)
const attacktype = (m: MonsterClassData, at: number) => m.attacks.some(a => a.attackType === at)
const sgn = (n: number) => Math.sign(n)

/** mhis(): his/her/its */
export function mhis(m: GameMonster): string {
  const d = m.monsterClass
  if (d.flags2 & MonsterFlags2.M2_NEUTER) return 'its'
  return m.female || (d.flags2 & MonsterFlags2.M2_FEMALE) ? 'her' : (d.flags2 & MonsterFlags2.M2_MALE) || humanoid(d) ? 'his' : 'its'
}
const sSuffix = (s: string) => (s.endsWith('s') ? `${s}'` : `${s}'s`)

/** mon.c mlifesaver(): the amulet of life saving the monster wears */
export function mlifesaver(mon: GameMonster): ItemInstance | undefined {
  if (nonliving(mon.monsterClass) && !isVampshifter(mon)) return undefined
  return (mon.minvent ?? []).find(o => o.otyp === O.AMULET_OF_LIFE_SAVING && (mon.wornOids ?? []).includes(o.oid))
}

/** mondata.c stagger(): how a monster staggers */
function stagger(m: MonsterClassData): string {
  const fly = (m.flags1 & MonsterFlags1.M1_FLY) !== 0
  if (m.symbol === 'e' || m.symbol === 'y') return 'wobble'
  if (fly && m.size <= MonsterSize.MZ_SMALL) return 'flutter'
  if (fly) return 'stagger'
  if (m.flags1 & MonsterFlags1.M1_SLITHY) return 'falter'
  if (amorphous(m)) return 'tremble'
  if (!m.moveSpeed) return 'pulsate'
  if (m.flags1 & MonsterFlags1.M1_NOLIMBS) return 'falter'
  return 'stagger'
}
const plural = (verb: string) => (verb.endsWith('sh') || verb.endsWith('ch') ? `${verb}es` : `${verb}s`)

/** mondata.c on_fire() */
function onFire(m: MonsterClassData, mattk: MonsterAttack): string {
  if (['flaming sphere', 'fire vortex', 'fire elemental', 'salamander'].includes(m.name)) return 'already on fire'
  if (['water elemental', 'fog cloud', 'steam vortex'].includes(m.name)) return 'boiling'
  if (['ice vortex', 'glass golem'].includes(m.name)) return 'melting'
  if (['stone golem', 'clay golem', 'gold golem', 'air elemental', 'earth elemental', 'dust vortex', 'energy vortex'].includes(m.name)) return 'heating up'
  return mattk.attackType === AT.AT_HUGS ? 'being roasted' : 'on fire'
}

/** mhitu.c mpoisons_subj() */
export function mpoisonsSubj(mon: GameMonster, mattk: MonsterAttack): string {
  if (mattk.attackType === AT.AT_WEAP) return wieldedWeapon(mon)?.opoisoned ? 'weapon' : 'attack'
  return mattk.attackType === AT.AT_TUCH ? 'contact' : mattk.attackType === AT.AT_GAZE ? 'gaze' : mattk.attackType === AT.AT_BITE ? 'bite' : 'sting'
}

/**
 * mhitu.c magic_negation(): the magic cancellation (0..3) of what a monster,
 * or the hero, wears
 */
export function magicNegation(g: GameEngine, mon: GameMonster | 'hero'): number {
  const isYou = mon === 'hero'
  const items = isYou ? g.w.hero.inv.getItems().filter(o => g.w.hero.inv.isWorn(o)) : (mon.minvent ?? []).filter(o => (mon.wornOids ?? []).includes(o.oid))
  let mc = 0
  let gotprot = isYou ? g.hasExtrinsic('protection') : mon.monsterClass.name === 'high priest'
  for (const o of items) {
    const d = objDef(o.otyp)
    if (d.objectClass === ObjectClass.ARMOR_CLASS) mc = Math.max(mc, d.magicCancellation ?? 0)
    // protects(): worn rings of protection, cloaks of protection, the Mitre...
    if (!isYou && (o.otyp === O.RIN_PROTECTION || o.otyp === O.CLOAK_OF_PROTECTION)) gotprot = true
  }
  if (gotprot) {
    if (mc < 3) mc++
  } else if (mc < 1) {
    const h = g.w.hero
    if ((isYou && ((h.player.intrinsics.has('protection') && (h.ublessed ?? 0) > 0) || h.spellProtection)) ||
      (!isYou && (mon.monsterClass.name === 'aligned priest' || !!mon.isminion))) mc = 1
  }
  return mc
}

/**
 * mhitu.c could_seduce(): 1 if the attacker is the opposite sex,
 * 2 if a nymph of the same sex, 0 otherwise
 */
export function couldSeduce(g: GameEngine, magr: GameMonster, mdef: GameMonster | 'hero', mattk: MonsterAttack | null): number {
  const pa = magr.monsterClass
  if (isAnimal(pa)) return 0
  const genagr = magr.female ? 1 : 0
  const gendef = mdef === 'hero' ? (g.w.hero.female ? 1 : 0) : mdef.female ? 1 : 0
  const defperc = mdef === 'hero' ? g.hasIntrinsic('see_invisible') : perceives(mdef.monsterClass)
  const adtyp = mattk ? mattk.damageType : dmgtype(pa, AD.AD_SSEX) ? AD.AD_SSEX : dmgtype(pa, AD.AD_SEDU) ? AD.AD_SEDU : AD.AD_PHYS
  if (magr.minvis && !defperc && adtyp === AD.AD_SEDU) return 0
  const foocubus = pa.name === 'incubus' || pa.name === 'succubus'
  if ((pa.symbol !== 'n' && !foocubus) || (adtyp !== AD.AD_SEDU && adtyp !== AD.AD_SSEX && adtyp !== AD.AD_SITM)) return 0
  return genagr === 1 - gendef ? 1 : pa.symbol === 'n' ? 2 : 0
}

/**
 * mhitu.c getmattk(): the attack actually used (a second disease attack
 * becomes a stun, an engulfer that can't re-engulf yet hits instead, ...)
 */
export function getmattk(g: GameEngine, magr: GameMonster, mdef: GameMonster | 'hero', indx: number, prev: number[]): MonsterAttack {
  const mptr = magr.monsterClass
  const attk = mptr.attacks[indx]
  const weap = wieldedWeapon(magr)
  if (indx > 0 && prev[indx - 1] > 0 && (attk.damageType === AD.AD_DISE || attk.damageType === AD.AD_PEST || attk.damageType === AD.AD_FAMN) &&
    attk.damageType === mptr.attacks[indx - 1].damageType) return { ...attk, damageType: AD.AD_STUN }
  if (attk.damageType === AD.AD_DREN && mdef === 'hero') {
    const p = g.w.hero.player
    const ulev = Math.max(p.level, 6)
    const a = { ...attk }
    if (p.energy <= 5 * ulev && a.diceNumber > 1) {
      a.diceNumber--
      if (p.maxEnergy <= 2 * ulev && a.diceSides > 3) a.diceSides -= 3
    } else if (p.energy > 12 * ulev) {
      a.diceNumber++
      if (p.maxEnergy > 20 * ulev) a.diceSides += 3
    }
    return a
  }
  if (attk.attackType === AT.AT_ENGL && magr.specUsed) {
    const hot = [AD.AD_ACID, AD.AD_ELEC, AD.AD_COLD, AD.AD_FIRE].includes(attk.damageType)
    return { ...attk, attackType: hot ? AT.AT_TUCH : AT.AT_CLAW, damageType: hot ? attk.damageType : AD.AD_PHYS, diceNumber: 1, diceSides: 6 }
  }
  if (indx === 0 && attk.attackType === AT.AT_WEAP && attk.damageType !== AD.AD_PHYS &&
    !(mptr.attacks[1]?.attackType === AT.AT_WEAP && mptr.attacks[1]?.damageType === AD.AD_PHYS) &&
    (magr.mcan || (weap && ((weap.otyp === O.CORPSE && weap.corpsenm !== undefined && touchPetrifies(MONSTER_LIST[weap.corpsenm])) ||
      (weap.oartifact && ['Stormbringer', 'Vorpal Blade'].includes(Arti.ARTIFACTS[weap.oartifact].name)))))) return { ...attk, damageType: AD.AD_PHYS }
  return attk
}

/** uhitm.c shade_miss(): only silver or blessed things hurt a shade; true if it missed */
export function shadeMiss(g: GameEngine, magrName: string, mdef: GameMonster, obj: ItemInstance | undefined, thrown: boolean, verbose: boolean): boolean {
  if (mdef.monsterClass.name !== 'shade' || (obj && dmgval(g.rng, obj, mdef.monsterClass))) return false
  if (verbose && g.cansee(mdef.position.x, mdef.position.y)) {
    const what = !obj || shadeAware(obj) ? 'attack' : xname({ ...obj, quan: 1 }, g.w.knowledge)
    const pass = what === 'attack' ? 'passes' : obj && obj.quan > 1 ? 'pass' : 'passes'
    if (!thrown) g.pline(`${magrName === 'Your' ? 'Your' : sSuffix(magrName)} ${what} ${pass} harmlessly through ${g.monName(mdef)}.`)
    else g.pline(`The ${what} ${pass} harmlessly through ${g.monName(mdef)}.`)
  }
  if (mdef.aiState === MonsterAIState.SLEEPING) mdef.aiState = MonsterAIState.WANDERING
  return true
}

/** muse.c mon_reflects(): does the monster reflect?  Prints fmt (with "%s %s" for its "its shield") */
export function monReflects(g: GameEngine, mon: GameMonster, fmt: string | null): boolean {
  const worn = (mon.minvent ?? []).filter(o => (mon.wornOids ?? []).includes(o.oid))
  const say = (what: string) => { if (fmt) g.pline(fmt.replace('%s %s', `${mhis(mon)} ${what}`)) }
  const shield = worn.find(o => o.otyp === O.SHIELD_OF_REFLECTION)
  if (shield) { say('shield'); return true }
  const wep = wieldedWeapon(mon)
  if (wep?.oartifact && Arti.artifactConfers(wep, 'reflection', true)) { say('weapon'); return true }
  if (worn.some(o => o.otyp === O.AMULET_OF_REFLECTION)) { say('amulet'); return true }
  if (worn.some(o => o.otyp === O.SILVER_DRAGON_SCALE_MAIL || o.otyp === O.SILVER_DRAGON_SCALES)) { say('armor'); return true }
  if (mon.monsterClass.name === 'silver dragon' || mon.monsterClass.name === 'chromatic dragon') { say('scales'); return true }
  return false
}

/** mon.c golemeffects(): fire, cold and lightning on flesh and iron golems */
export function golemeffects(g: GameEngine, mon: GameMonster, damtype: number, dam: number): void {
  let heal = 0
  let slow = false
  if (mon.monsterClass.name === 'flesh golem') {
    if (damtype === AD.AD_ELEC) heal = Math.floor((dam + 5) / 6)
    else if (damtype === AD.AD_FIRE || damtype === AD.AD_COLD) slow = true
  } else if (mon.monsterClass.name === 'iron golem') {
    if (damtype === AD.AD_ELEC) slow = true
    else if (damtype === AD.AD_FIRE) heal = dam
  } else return
  if (slow && mon.mspeedBonus !== -1) mon.mspeedBonus = mon.mspeedBonus === 1 ? 0 : -1
  if (heal && mon.currentHP < mon.maxHP) {
    mon.currentHP = Math.min(mon.maxHP, mon.currentHP + heal)
    if (g.cansee(mon.position.x, mon.position.y)) g.pline(`${g.monName(mon, true)} seems healthier.`)
  }
}

/** mon_adjust_speed(mon, -1) */
function slowMon(mon: GameMonster): void {
  mon.mspeedBonus = mon.mspeedBonus === 1 ? 0 : -1
}

/** set mconf (cleared by chance in m_move, like NetHack) */
const confuse = (mon: GameMonster) => { mon.confusedTimer = Math.max(mon.confusedTimer ?? 0, 1000) }

/** teleport.c tele_restrict(): no teleporting on this level */
export function teleRestrict(g: GameEngine, mon: GameMonster): boolean {
  if (!g.level.flags.noteleport) return false
  if (g.canSeeMonster(mon)) g.pline(`A mysterious force prevents ${g.monName(mon)} from teleporting!`)
  return true
}

/** zap.c destroy_mitem(): a monster's things of one class burn, freeze or explode; count destroyed */
export function destroyMitem(g: GameEngine, mon: GameMonster, osym: ObjectClass, dmgtyp: number): number {
  const visible = g.canSeeMonster(mon)
  const VERBS: Record<number, [string, string]> = {
    0: ['freezes and shatters', 'freeze and shatter'], 1: ['boils and explodes', 'boil and explode'], 2: ['catches fire and burns', 'catch fire and burn'],
    3: ['catches fire and burns', 'catch fire and burn'], 4: ['catches fire and burns', 'catch fire and burn'], 5: ['turns to dust and vanishes', 'turn to dust and vanish'],
    6: ['breaks apart and explodes', 'break apart and explode']
  }
  let tmp = 0
  for (const obj of [...(mon.minvent ?? [])]) {
    if (objDef(obj.otyp).objectClass !== osym || obj.oartifact) continue
    let skip = false
    let dindx = 0
    switch (dmgtyp) {
      case AD.AD_COLD:
        if (osym === ObjectClass.POTION_CLASS && obj.otyp !== O.POT_OIL) { dindx = 0; tmp++ } else skip = true
        break
      case AD.AD_FIRE:
        if (obj.otyp === O.SCR_FIRE || obj.otyp === O.SPE_FIREBALL || obj.otyp === O.SPE_BOOK_OF_THE_DEAD) skip = true
        if (osym === ObjectClass.POTION_CLASS) { dindx = obj.otyp !== O.POT_OIL ? 1 : 2; tmp++ }
        else if (osym === ObjectClass.SCROLL_CLASS) { dindx = 3; tmp++ }
        else if (osym === ObjectClass.SPBOOK_CLASS) { dindx = 4; tmp++ }
        else skip = true
        break
      case AD.AD_ELEC:
        if (osym === ObjectClass.RING_CLASS && obj.otyp !== O.RIN_SHOCK_RESISTANCE) dindx = 5
        else if (osym === ObjectClass.WAND_CLASS && obj.otyp !== O.WAN_LIGHTNING) { dindx = 6; tmp++ }
        else skip = true
        break
      default: skip = true
    }
    if (skip) continue
    let cnt = 0
    for (let i = 0; i < obj.quan; i++) if (!g.rng.rn2(3)) cnt++
    if (!cnt) continue
    if (visible) {
      const n = xname({ ...obj, quan: 1 }, g.w.knowledge)
      const whose = sSuffix(g.monName(mon, true))
      g.pline(cnt === obj.quan
        ? `${whose} ${xname(obj, g.w.knowledge)} ${obj.quan > 1 ? VERBS[dindx][1] : VERBS[dindx][0]}!`
        : `${cnt === 1 ? 'One of' : 'Some of'} ${whose.replace(/^./, c => c.toLowerCase())} ${n}s ${cnt === 1 ? VERBS[dindx][0] : VERBS[dindx][1]}!`)
    }
    if (cnt >= obj.quan) {
      mon.minvent = (mon.minvent ?? []).filter(o => o !== obj)
      if (mon.mwOid === obj.oid) mon.mwOid = undefined
      mon.wornOids = (mon.wornOids ?? []).filter(id => id !== obj.oid)
    } else obj.quan -= cnt
  }
  return tmp
}

/* ------------------------------------------------------------------ */
/* deaths                                                              */
/* ------------------------------------------------------------------ */

/** "You have a <how> feeling for a moment, then it passes." */
const briefFeeling = (g: GameEngine, how: string) => g.pline(`You have a ${how} feeling for a moment, then it passes.`)

/** mon.c monstone(): turn into a statue */
export function monstone(g: GameEngine, mon: GameMonster): void {
  const { x, y } = mon.position
  const idx = mon.mndx
  g.killMonster(mon, false, true)
  if (!dead(mon) || idx === undefined) return
  const statue = g.newObject(O.STATUE, false)
  statue.corpsenm = idx
  g.level.placeObject(statue, x, y)
  g.updateVision()
}

/** golems that become stone golems instead (poly_when_stoned + mon_to_stone) */
function monToStone(g: GameEngine, mon: GameMonster): boolean {
  if (!isGolem(mon.monsterClass) || mon.monsterClass.name === 'stone golem') return false
  const idx = MONSTER_LIST.findIndex(m => m.name === 'stone golem')
  if (g.w.genocided?.includes(idx)) return false
  if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} solidifies...`)
  newcham(g, mon, idx, false)
  if (g.canSeeMonster(mon)) g.pline(`Now it's ${g.monName(mon)}.`)
  return true
}

/** mon.c monkilled(): killed by another monster (or its own attack) */
function monkilled(g: GameEngine, mdef: GameMonster, adtyp: number): void {
  const { x, y } = mdef.position
  if (g.cansee(x, y)) g.pline(`${g.monName(mdef, true)} is ${nonliving(mdef.monsterClass) ? 'destroyed' : 'killed'}!`)
  g.killMonster(mdef, false, adtyp === AD.AD_DGST)
}

/** grow_up() for the killer; MM_AGR_DIED if it died growing */
function growUp(g: GameEngine, magr: GameMonster, victim: GameMonster | null): number {
  if (dead(magr)) return MM_AGR_DIED
  petGrowUp(g, magr, victim)
  return dead(magr) ? MM_AGR_DIED : 0
}

/* ------------------------------------------------------------------ */
/* sleep, paralysis                                                    */
/* ------------------------------------------------------------------ */

/** mhitm.c sleep_monst(): true if it fell asleep */
export function sleepMonst(_g: GameEngine, mon: GameMonster, amt: number, resist: boolean): boolean {
  if (resists(mon, MR.MR_SLEEP) || resist) return false
  if (!canMove(mon)) return false
  mon.meating = 0
  const total = amt + (mon.frozenTimer ?? 0)
  if (total > 0) mon.frozenTimer = Math.min(total, 127)
  else mon.aiState = MonsterAIState.SLEEPING
  return true
}

/** mhitm.c slept_monst(): a sleeping monster lets go of the hero */
export function sleptMonst(g: GameEngine, mon: GameMonster): void {
  const h = g.w.hero
  if (!canMove(mon) && h.ustuck === mon.id && !h.uswallow) {
    g.pline(`${sSuffix(g.monName(mon, true))} grip relaxes.`)
    h.ustuck = undefined
  }
}

/** mhitm.c paralyze_monst() */
export function paralyzeMonst(mon: GameMonster, amt: number): void {
  mon.frozenTimer = Math.min(amt, 127)
  mon.meating = 0
  mon.mstrategy = (mon.mstrategy ?? 0) & ~STRAT_WAITFORU
}

/** mhitm.c xdrainenergym(): a spellcaster or breather is slowed down */
function xdrainenergym(g: GameEngine, mon: GameMonster, givemsg: boolean): void {
  if ((mon.specUsed ?? 0) < 20 && (attacktype(mon.monsterClass, AT.AT_MAGC) || attacktype(mon.monsterClass, AT.AT_BREA))) {
    mon.specUsed = (mon.specUsed ?? 0) + g.rng.dice(2, 2)
    if (givemsg) g.pline(`${g.monName(mon, true)} seems lethargic.`)
  }
}

/** mhitm.c rustm(): a weapon hitting a rusting, corroding or fiery monster */
function rustm(g: GameEngine, mdef: GameMonster, obj: ItemInstance): void {
  const md = mdef.monsterClass
  let type: Erode | -1 = -1
  let chance = 1
  if (dmgtype(md, AD.AD_CORR)) type = Erode.CORRODE
  else if (dmgtype(md, AD.AD_RUST)) type = Erode.RUST
  else if (dmgtype(md, AD.AD_FIRE) && md.name !== 'steam vortex') { type = Erode.BURN; chance = 6 }
  if (type !== -1 && !g.rng.rn2(chance)) erodeObj(g, obj, null, type, EF_GREASE | EF_VERBOSE)
}

/* ------------------------------------------------------------------ */
/* messages                                                            */
/* ------------------------------------------------------------------ */

/** mhitm.c noises(): fighting out of sight */
function noises(g: GameEngine, magr: GameMonster, mattk: MonsterAttack): void {
  const farq = (magr.position.x - g.heroPos.x) ** 2 + (magr.position.y - g.heroPos.y) ** 2 > 15
  if (!g.w.hero.timeouts.deaf && (farq !== farNoise || g.w.turn - noiseTime > 10)) {
    farNoise = farq
    noiseTime = g.w.turn
    g.pline(`You hear ${mattk.attackType === AT.AT_EXPL ? 'an explosion' : 'some noises'}${farq ? ' in the distance' : ''}.`)
  }
}

/** unhide or unmimic a monster drawn into a fight */
function reveal(m: GameMonster): void {
  if (m.disguise) m.disguise = undefined
  else if (m.mundetected) m.mundetected = false
}

function missmm(g: GameEngine, magr: GameMonster, mdef: GameMonster, mattk: MonsterAttack): void {
  reveal(mdef)
  reveal(magr)
  if (vis) {
    const fmt = couldSeduce(g, magr, mdef, mattk) && !magr.mcan ? 'pretends to be friendly to' : 'misses'
    g.pline(`${g.monName(magr, true)} ${fmt} ${g.monName(mdef)}.`)
  } else noises(g, magr, mattk)
}

/** mhitm.c mswingsm() */
function mswingsm(g: GameEngine, magr: GameMonster, mdef: GameMonster, wep: ItemInstance): void {
  if (g.heroBlind() || !g.canSeeMonster(magr)) return
  const pierce = ((objDef(wep.otyp).attackType ?? 0) & AttackType.PIERCE) !== 0
  g.pline(`${g.monName(magr, true)} ${pierce ? 'thrusts' : 'swings'} ${wep.quan > 1 ? 'one of ' : ''}${mhis(magr)} ${xname({ ...wep, quan: 1 }, g.w.knowledge)} at ${g.monName(mdef)}.`)
}

/* ------------------------------------------------------------------ */
/* the fight                                                           */
/* ------------------------------------------------------------------ */

/** mhitm.c mattackm(): all of magr's attacks on mdef; MM_* flags */
export function mattackm(g: GameEngine, magr: GameMonster, mdef: GameMonster): number {
  if (!canMove(magr) || dead(magr) || dead(mdef)) return MM_MISS
  const pa = magr.monsterClass
  const pd = mdef.monsterClass
  if (pa.name === 'grid bug' && magr.position.x !== mdef.position.x && magr.position.y !== mdef.position.y) return MM_MISS
  let tmp = findMac(mdef) + magr.level
  if ((mdef.confusedTimer ?? 0) > 0 || !canMove(mdef)) {
    tmp += 4
    if (mdef.aiState === MonsterAIState.SLEEPING) mdef.aiState = MonsterAIState.WANDERING
  }
  if (mdef.mundetected) {
    mdef.mundetected = false
    if (g.canSeeMonster(mdef)) g.pline(`Suddenly, you notice ${g.monName(mdef).replace(/^the /, /^[aeiou]/i.test(pd.name) ? 'an ' : 'a ')}.`)
  }
  if (isElf(pa) && (pd.flags2 & MonsterFlags2.M2_ORC)) tmp++
  vis = g.cansee(magr.position.x, magr.position.y) && g.cansee(mdef.position.x, mdef.position.y) && (g.canSpotMonster(magr) || g.canSpotMonster(mdef))
  magr.mlstmv = g.w.turn
  const res: number[] = []
  let struck = false
  for (let i = 0; i < pa.attacks.length; i++) {
    res[i] = MM_MISS
    if (dead(mdef) || dead(magr)) break
    const mattk = getmattk(g, magr, mdef, i, res)
    otmp = undefined
    let attk = true
    let strike = false
    switch (mattk.attackType) {
      case AT.AT_WEAP:
      case AT.AT_CLAW:
      case AT.AT_KICK:
      case AT.AT_BITE:
      case AT.AT_STNG:
      case AT.AT_TUCH:
      case AT.AT_BUTT:
      case AT.AT_TENT: {
        if (mattk.attackType === AT.AT_WEAP) {
          if (dist(magr, mdef) > 1) {
            // a ranged attack
            strike = thrwmm(g, magr, mdef)
            if (dead(mdef)) res[i] = MM_DEF_DIED
            if (dead(magr)) res[i] |= MM_AGR_DIED
            break
          }
          if (!wieldedWeapon(magr) && monWieldItem(g, magr)) return MM_MISS
          otmp = wieldedWeapon(magr)
          if (otmp) {
            if (vis) mswingsm(g, magr, mdef, otmp)
            tmp += hitval(otmp, pd)
          }
        }
        if (dist(magr, mdef) > 1) continue
        // monsters won't hit cockatrices bare-handed when they could use a weapon
        if (!magr.confusedTimer && !g.hasIntrinsic('conflict') && otmp && mattk.attackType !== AT.AT_WEAP && touchPetrifies(pd)) break
        dieroll = g.rng.rnd(20 + i)
        strike = tmp > dieroll
        if (otmp) tmp -= hitval(otmp, pd)
        if (strike) {
          res[i] = hitmm(g, magr, mdef, mattk)
          if ((pd.name === 'black pudding' || pd.name === 'brown pudding') && otmp &&
            (objDef(otmp.otyp).material === ObjectMaterial.IRON || objDef(otmp.otyp).material === ObjectMaterial.METAL) &&
            mdef.currentHP > 1 && !mdef.mcan) {
            const clone = cloneMon(g, mdef)
            if (clone) {
              if (vis && g.canSpotMonster(mdef)) g.pline(`${g.monName(mdef, true)} divides as ${g.monName(magr)} hits it!`)
              mintrap(g, clone)
            }
          }
        } else missmm(g, magr, mdef, mattk)
        break
      }
      case AT.AT_HUGS:
        strike = i >= 2 && res[i - 1] === MM_HIT && res[i - 2] === MM_HIT
        if (strike) res[i] = hitmm(g, magr, mdef, mattk)
        break
      case AT.AT_GAZE:
        res[i] = gazemm(g, magr, mdef, mattk)
        break
      case AT.AT_EXPL:
        if (dist(magr, mdef) > 1) continue
        res[i] = explmm(g, magr, mdef, mattk)
        if (res[i] === MM_MISS) { strike = false; attk = false } else strike = true
        break
      case AT.AT_ENGL:
        if (pd.name === 'shade') {
          if (vis) g.pline(`${sSuffix(g.monName(magr, true))} attempt to engulf ${g.monName(mdef)} is futile.`)
          break
        }
        if (mdef.ridden) break
        if (dist(magr, mdef) > 1) continue
        if (g.w.hero.uswallow && g.w.hero.ustuck === magr.id) break
        if ((strike = tmp > g.rng.rnd(20 + i))) res[i] = gulpmm(g, magr, mdef, mattk)
        else missmm(g, magr, mdef, mattk)
        break
      case AT.AT_BREA:
        if (dist(magr, mdef) > 1) {
          strike = breamm(g, magr, mattk, mdef)
          if (strike) res[i] |= MM_HIT
          if (dead(mdef)) res[i] = MM_DEF_DIED
          if (dead(magr)) res[i] |= MM_AGR_DIED
        }
        break
      case AT.AT_SPIT:
        if (dist(magr, mdef) > 1) {
          strike = spitmm(g, magr, mattk, mdef)
          if (strike) res[i] |= MM_HIT
          if (dead(mdef)) res[i] = MM_DEF_DIED
          if (dead(magr)) res[i] |= MM_AGR_DIED
        }
        break
      default:
        attk = false
    }
    if (attk && !(res[i] & MM_AGR_DIED) && !dead(magr) && dist(magr, mdef) <= 1) res[i] = passivemm(g, magr, mdef, strike, res[i] & MM_DEF_DIED)
    if (res[i] & (MM_DEF_DIED | MM_AGR_DIED)) return res[i]
    if (!canMove(magr)) return res[i]
    if (res[i] & MM_HIT) struck = true
  }
  return struck ? MM_HIT : MM_MISS
}

function hitmm(g: GameEngine, magr: GameMonster, mdef: GameMonster, mattk: MonsterAttack): number {
  const weaponhit = mattk.attackType === AT.AT_WEAP || (mattk.attackType === AT.AT_CLAW && !!otmp)
  const silverhit = weaponhit && !!otmp && objDef(otmp.otyp).material === ObjectMaterial.SILVER
  reveal(mdef)
  reveal(magr)
  if (vis) {
    const compat = couldSeduce(g, magr, mdef, mattk)
    const Magr = g.monName(magr, true)
    if (compat && !magr.mcan) {
      g.pline(`${Magr} ${mdef.mcansee !== false ? 'smiles at' : 'talks to'} ${g.monName(mdef)} ${compat === 2 ? 'engagingly' : 'seductively'}.`)
    } else if (shadeMiss(g, Magr, mdef, otmp, false, true)) {
      return MM_MISS
    } else {
      const verb = ({ [AT.AT_BITE]: 'bites', [AT.AT_STNG]: 'stings', [AT.AT_BUTT]: 'butts', [AT.AT_TUCH]: 'touches' } as Record<number, string>)[mattk.attackType]
      const buf = verb ? `${Magr} ${verb}` : mattk.attackType === AT.AT_TENT ? `${sSuffix(Magr)} tentacles suck`
        : mattk.attackType === AT.AT_HUGS && g.w.hero.ustuck !== magr.id ? `${Magr} squeezes` : `${Magr} hits`
      g.pline(`${buf} ${g.monName(mdef)}.`)
      if (silverhit && hatesSilver(mdef.monsterClass)) {
        const flesh = !noncorporeal(mdef.monsterClass) && !amorphous(mdef.monsterClass)
        g.pline(`${sSuffix(Magr)} ${xname({ ...otmp!, quan: 1 }, g.w.knowledge)} sears ${g.monName(mdef)}${flesh ? "'s flesh" : ''}!`)
      }
    }
  } else noises(g, magr, mattk)
  return mdamagem(g, magr, mdef, mattk)
}

function gazemm(g: GameEngine, magr: GameMonster, mdef: GameMonster, mattk: MonsterAttack): number {
  if (vis) {
    if (mdef.monsterClass.symbol === 'm' && mdef.disguise) mdef.disguise = undefined
    g.pline(`${g.monName(magr, true)} gazes at ${g.canSpotMonster(mdef) ? g.monName(mdef) : 'something'}...`)
  }
  if (magr.mcan || magr.mcansee === false || mdef.mcansee === false || (magr.minvis && !perceives(mdef.monsterClass)) || mdef.aiState === MonsterAIState.SLEEPING) {
    if (vis && g.canSpotMonster(mdef)) g.pline('but nothing happens.')
    return MM_MISS
  }
  if (magr.monsterClass.name === 'Medusa' && monReflects(g, mdef, null)) {
    if (g.canSeeMonster(mdef)) monReflects(g, mdef, 'The gaze is reflected away by %s %s.')
    // (mdef can see: checked above)
    {
      if (monReflects(g, magr, null)) {
        if (g.canSeeMonster(magr)) monReflects(g, magr, 'The gaze is reflected away by %s %s.')
        return MM_MISS
      }
      if (mdef.minvis && !perceives(magr.monsterClass)) {
        if (g.canSeeMonster(magr)) g.pline(`${g.monName(magr, true)} doesn't seem to notice that ${mhis(magr)} gaze was reflected.`)
        return MM_MISS
      }
      if (g.canSeeMonster(magr)) g.pline(`${g.monName(magr, true)} is turned to stone!`)
      monstone(g, magr)
      return dead(magr) ? MM_AGR_DIED : MM_MISS
    }
  }
  return mdamagem(g, magr, mdef, mattk)
}

/** mhitm.c engulf_target() */
function engulfTarget(g: GameEngine, magr: GameMonster, mdef: GameMonster): boolean {
  if (mdef.monsterClass.size >= MonsterSize.MZ_HUGE) return false
  if (magr.monsterClass.flags1 & MonsterFlags1.M1_WALLWALK) return true
  const loc = g.level.at(mdef.position.x, mdef.position.y)
  if (IS_ROCK(loc.typ) || loc.typ === Terrain.TREE || (loc.typ === Terrain.DOOR && (loc.door === DoorState.CLOSED || loc.door === DoorState.LOCKED)) ||
    (loc.typ === Terrain.IRONBARS && !isWhirly(magr.monsterClass))) return false
  return true
}

function gulpmm(g: GameEngine, magr: GameMonster, mdef: GameMonster, mattk: MonsterAttack): number {
  if (!engulfTarget(g, magr, mdef)) return MM_MISS
  if (vis) g.pline(`${g.monName(magr, true)} swallows ${g.monName(mdef)}.`)
  for (const o of mdef.minvent ?? []) if (o.lamplit) o.lamplit = false
  if (isVampshifter(mdef) && mdef.cham !== undefined && newcham(g, mdef, mdef.cham, false)) {
    if (vis) {
      g.pline(`${g.monName(magr, true)} expels ${g.canSpotMonster(mdef) ? 'it' : 'something'}.`)
      if (g.canSpotMonster(mdef)) g.pline(`It turns into ${g.monName(mdef).replace(/^the /, /^[aeiou]/i.test(mdef.monsterClass.name) ? 'an ' : 'a ')}.`)
    }
    return MM_HIT
  }
  const L = g.level
  const { x: ax, y: ay } = magr.position
  const { x: dx, y: dy } = mdef.position
  // the engulfer moves onto the defender's square
  monsterManager.moveMonster(magr.id, { x: dx, y: dy, z: L.key })
  let status = mdamagem(g, magr, mdef, mattk)
  const both = MM_AGR_DIED | MM_DEF_DIED
  if ((status & both) === both) {
    // both died
  } else if (status & MM_DEF_DIED) {
    monsterManager.moveMonster(magr.id, { x: dx, y: dy, z: L.key })
    if (mintrap(g, magr) === 2 || dead(magr)) status |= MM_AGR_DIED
  } else if (status & MM_AGR_DIED) {
    monsterManager.moveMonster(mdef.id, { x: dx, y: dy, z: L.key })
  } else {
    if (g.cansee(dx, dy)) g.pline(`${g.monName(mdef, true)} is regurgitated!`)
    monsterManager.moveMonster(magr.id, { x: ax, y: ay, z: L.key })
    monsterManager.moveMonster(mdef.id, { x: dx, y: dy, z: L.key })
  }
  g.updateVision()
  return status
}

function explmm(g: GameEngine, magr: GameMonster, mdef: GameMonster, mattk: MonsterAttack): number {
  if (magr.mcan) return MM_MISS
  if (g.cansee(magr.position.x, magr.position.y)) g.pline(`${g.monName(magr, true)} explodes!`)
  else noises(g, magr, mattk)
  let result = mdamagem(g, magr, mdef, mattk)
  if (!(result & MM_AGR_DIED)) {
    const leashed = !!magr.mleashed
    g.killMonster(magr, false, true)
    if (!dead(magr)) return result
    result |= MM_AGR_DIED
    if (leashed) g.pline('Your leash falls slack.')
  }
  if (magr.mtame) briefFeeling(g, 'melancholy')
  return result
}

/** mhitm.c attk_protection(): the armor that keeps an attack off a cockatrice */
function attkProtection(aatyp: number): ArmorType[] | 'none' | null {
  switch (aatyp) {
    case AT.AT_NONE: case AT.AT_SPIT: case AT.AT_EXPL: case AT.AT_BOOM: case AT.AT_GAZE: case AT.AT_BREA: case AT.AT_MAGC: return 'none'
    case AT.AT_CLAW: case AT.AT_TUCH: case AT.AT_WEAP: return [ArmorType.ARM_GLOVES]
    case AT.AT_KICK: return [ArmorType.ARM_BOOTS]
    case AT.AT_BUTT: return [ArmorType.ARM_HELM]
    case AT.AT_HUGS: return [ArmorType.ARM_CLOAK, ArmorType.ARM_GLOVES]
    default: return null
  }
}

/** turned to stone by touching a cockatrice; the MM_ result, or -1 if not */
function stonedByTouch(g: GameEngine, magr: GameMonster, mdef: GameMonster, mattk: MonsterAttack): number {
  const pd2 = mdef.monsterClass
  if (!(touchPetrifies(pd2) || (mattk.damageType === AD.AD_DGST && pd2.name === 'Medusa')) || resists(magr, MR.MR_STONE)) return -1
  const protector = attkProtection(mattk.attackType)
  if (protector === 'none') return -1
  if (protector && protector.every(slot => (slot === ArmorType.ARM_GLOVES && otmp) || wornIn(magr, slot))) return -1
  if (monToStone(g, magr)) return MM_HIT
  if (vis && g.canSpotMonster(magr)) g.pline(`${g.monName(magr, true)} turns to stone!`)
  monstone(g, magr)
  if (!dead(magr)) return MM_HIT
  if (magr.mtame && !vis) briefFeeling(g, 'peculiarly sad')
  return MM_AGR_DIED
}

/** a pudding divides (clone_mon) */
function cloneMon(g: GameEngine, mon: GameMonster): GameMonster | null {
  if (mon.currentHP <= 1 || mon.mndx === undefined) return null
  const spot = g.nearbyFree(mon.position)
  if (!spot) return null
  const clone = makemon(g.rng, mon.mndx, spot.x, spot.y, g.level, g.heroForMonsters(), g.w.turn, { noInventory: true })
  if (!clone) return null
  clone.currentHP = Math.floor(mon.currentHP / 2)
  mon.currentHP -= clone.currentHP
  clone.maxHP = mon.maxHP
  clone.disposition = mon.disposition
  clone.mtame = mon.mtame
  g.updateVision()
  return clone
}

/** eat.c eat_brains(), monster against monster */
function eatBrainsMm(g: GameEngine, magr: GameMonster, mdef: GameMonster, visflag: boolean, dmg: { v: number }): number {
  const md = mdef.monsterClass
  let result = MM_HIT
  const xtra = g.rng.rnd(10)
  if (noncorporeal(md)) {
    if (visflag) g.pline(`${sSuffix(g.monName(mdef, true))} brain is unharmed.`)
    return MM_MISS
  }
  if (visflag && g.canSpotMonster(mdef)) g.pline(`${sSuffix(g.monName(mdef, true))} brain is eaten!`)
  if (touchPetrifies(md) || md.name === 'Medusa') {
    if (visflag && g.canSeeMonster(magr)) g.pline(`${g.monName(magr, true)} turns to stone!`)
    monstone(g, magr)
    if (!dead(magr)) return MM_MISS
    if (magr.mtame && !visflag) g.pline('You have a sad thought for a moment, then it passes.')
    return MM_AGR_DIED
  }
  let nutrit = false
  if (mindless(md)) {
    if (visflag && g.canSpotMonster(mdef)) g.pline(`${g.monName(mdef, true)} doesn't notice.`)
    return MM_MISS
  } else if (isRider(md.name)) {
    g.killMonster(magr, false)
    if (dead(magr)) result = MM_AGR_DIED
    dmg.v += xtra
  } else {
    dmg.v += xtra
    nutrit = true
    if (dmg.v >= mdef.currentHP && visflag && g.canSpotMonster(mdef)) g.pline(`${sSuffix(g.monName(mdef, true))} last thought fades away...`)
  }
  if (nutrit && magr.mtame && magr.edog && !magr.isminion) {
    magr.edog.hungrytime += g.rng.rnd(60)
    magr.confusedTimer = 0
  }
  return result
}

/** mhitm.c mdamagem(): the effect of a hit */
function mdamagem(g: GameEngine, magr: GameMonster, mdef: GameMonster, mattk: MonsterAttack): number {
  const pa = magr.monsterClass
  let md = mdef.monsterClass
  let tmp = g.rng.dice(mattk.diceNumber, mattk.diceSides)
  let res = MM_MISS
  const stoned = stonedByTouch(g, magr, mdef, mattk)
  if (stoned >= 0) return stoned
  const armpro = magicNegation(g, mdef)
  const cancelled = !!magr.mcan || !(g.rng.rn2(10) >= 3 * armpro)
  const Mdef = () => g.monName(mdef, true)
  const seeDef = () => vis && g.canSeeMonster(mdef)
  const defDied = () => MM_DEF_DIED | growUp(g, magr, mdef)
  const fallsApart = (how: string) => {
    if (seeDef()) g.pline(`${Mdef()} falls to pieces!`)
    g.killMonster(mdef, false)
    if (!dead(mdef)) return 0
    if (mdef.mtame && !vis) g.pline(`May ${g.monName(mdef)} ${how} in peace.`)
    return defDied()
  }
  const doStone = (): number | null => {
    if (munstone(g, mdef)) return dead(mdef) ? defDied() : MM_MISS
    if (monToStone(g, mdef)) { tmp = 0; return null }
    if (!resists(mdef, MR.MR_STONE)) {
      if (seeDef()) g.pline(`${Mdef()} turns to stone!`)
      monstone(g, mdef)
      if (!dead(mdef)) return MM_MISS
      if (mdef.mtame && !vis) briefFeeling(g, 'peculiarly sad')
      return defDied()
    }
    tmp = mattk.damageType === AD.AD_STON ? 0 : 1
    return null
  }
  const physical = (): number | null => {
    const obj = mattk.attackType === AT.AT_WEAP || mattk.attackType === AT.AT_CLAW ? otmp : undefined
    if (shadeMiss(g, g.monName(magr, true), mdef, obj, false, true)) tmp = 0
    else if (mattk.attackType === AT.AT_KICK && thickSkinned(md)) tmp = 0
    else if (mattk.attackType === AT.AT_WEAP || (mattk.attackType === AT.AT_CLAW && otmp)) {
      if (otmp) {
        if (otmp.otyp === O.CORPSE && otmp.corpsenm !== undefined && touchPetrifies(MONSTER_LIST[otmp.corpsenm])) return doStone()
        tmp += dmgval(g.rng, otmp, md)
        if (wornIn(magr, ArmorType.ARM_GLOVES)?.otyp === O.GAUNTLETS_OF_POWER) tmp += g.rng.rn1(4, 3)
        if (tmp < 1) tmp = 1
        if (otmp.oartifact) {
          tmp = monArtifactHitMon(g, magr, mdef, otmp, tmp)
          if (dead(mdef)) return defDied()
        }
        if (tmp) rustm(g, mdef, otmp)
      }
    } else if (pa.name === 'purple worm' && md.name === 'shrieker') {
      // keep the shrieker alive for the engulf that follows
      if (tmp >= mdef.currentHP && mdef.currentHP > 1) tmp = mdef.currentHP - 1
    }
    return null
  }
  let r: number | null = null
  switch (mattk.damageType) {
    case AD.AD_DGST: {
      if (isRider(md.name)) {
        if (vis && g.canSeeMonster(magr)) g.pline(`${g.monName(magr, true)} ${md.name === 'Famine' ? 'belches feebly, shrivels up and dies' : md.name === 'Pestilence' ? 'coughs spasmodically and collapses' : 'vomits violently and drops dead'}!`)
        g.killMonster(magr, false)
        if (!dead(magr)) return MM_MISS
        if (magr.mtame && !vis) briefFeeling(g, 'queasy')
        return MM_AGR_DIED
      }
      if (!g.w.hero.timeouts.deaf) g.pline('"Burrrrp!"')
      tmp = mdef.currentHP
      const ls = mlifesaver(mdef)
      if (ls) {
        mdef.minvent = (mdef.minvent ?? []).filter(o => o !== ls)
        mdef.wornOids = (mdef.wornOids ?? []).filter(id => id !== ls.oid)
      }
      if (!corpseChance(g.rng, md) || dead(magr)) break
      // pets get nutrition from swallowing a monster whole
      if (magr.mtame && magr.edog && !magr.isminion && mdef.mndx !== undefined && !(g.w.genocided ?? []).includes(mdef.mndx)) {
        let nutrit = md.nutrition * [8, 6, 5, 4, 3, 2][Math.min(5, Math.max(0, pa.size))]
        if ((magr.meating ?? 0) > 1) magr.meating = Math.floor(((magr.meating ?? 0) + 3) / 4)
        if (nutrit > 1) nutrit = Math.floor(nutrit / 2)
        magr.edog.hungrytime += nutrit
      }
      break
    }
    case AD.AD_STUN:
      if (magr.mcan) break
      if (g.canSeeMonster(mdef)) g.pline(`${Mdef()} ${plural(stagger(md))} for a moment.`)
      mdef.stunned = true
      r = physical()
      break
    case AD.AD_LEGS:
      if (magr.mcan) { tmp = 0; break }
      r = physical()
      break
    case AD.AD_WERE:
    case AD.AD_HEAL:
    case AD.AD_PHYS:
      r = physical()
      break
    case AD.AD_FIRE:
      if (cancelled) { tmp = 0; break }
      if (seeDef()) g.pline(`${Mdef()} is ${onFire(md, mattk)}!`)
      if (completelyBurns(md)) {
        if (seeDef()) g.pline(`${Mdef()} burns completely!`)
        g.killMonster(mdef, false, true)
        if (!dead(mdef)) return MM_MISS
        if (mdef.mtame && !vis) g.pline(`May ${g.monName(mdef)} roast in peace.`)
        return defDied()
      }
      tmp += destroyMitem(g, mdef, ObjectClass.SCROLL_CLASS, AD.AD_FIRE)
      tmp += destroyMitem(g, mdef, ObjectClass.SPBOOK_CLASS, AD.AD_FIRE)
      if (resists(mdef, MR.MR_FIRE)) {
        if (seeDef()) g.pline(`The fire doesn't seem to burn ${g.monName(mdef)}!`)
        golemeffects(g, mdef, AD.AD_FIRE, tmp)
        tmp = 0
      }
      tmp += destroyMitem(g, mdef, ObjectClass.POTION_CLASS, AD.AD_FIRE)
      break
    case AD.AD_COLD:
      if (cancelled) { tmp = 0; break }
      if (seeDef()) g.pline(`${Mdef()} is covered in frost!`)
      if (resists(mdef, MR.MR_COLD)) {
        if (seeDef()) g.pline(`The frost doesn't seem to chill ${g.monName(mdef)}!`)
        golemeffects(g, mdef, AD.AD_COLD, tmp)
        tmp = 0
      }
      tmp += destroyMitem(g, mdef, ObjectClass.POTION_CLASS, AD.AD_COLD)
      break
    case AD.AD_ELEC:
      if (cancelled) { tmp = 0; break }
      if (seeDef()) g.pline(`${Mdef()} gets zapped!`)
      tmp += destroyMitem(g, mdef, ObjectClass.WAND_CLASS, AD.AD_ELEC)
      if (resists(mdef, MR.MR_ELEC)) {
        if (seeDef()) g.pline(`The zap doesn't shock ${g.monName(mdef)}!`)
        golemeffects(g, mdef, AD.AD_ELEC, tmp)
        tmp = 0
      }
      tmp += destroyMitem(g, mdef, ObjectClass.RING_CLASS, AD.AD_ELEC)
      break
    case AD.AD_ACID:
      if (magr.mcan) { tmp = 0; break }
      if (resists(mdef, MR.MR_ACID)) {
        if (seeDef()) g.pline(`${Mdef()} is covered in acid, but it seems harmless.`)
        tmp = 0
      } else if (seeDef()) {
        g.pline(`${Mdef()} is covered in acid!`)
        g.pline(`It burns ${g.monName(mdef)}!`)
      }
      if (!g.rng.rn2(30)) erodeArmor(g, mdef, Erode.CORRODE)
      if (!g.rng.rn2(6)) erodeObj(g, wieldedWeapon(mdef), null, Erode.CORRODE, EF_GREASE | EF_VERBOSE)
      break
    case AD.AD_RUST:
      if (magr.mcan) break
      if (md.name === 'iron golem') return fallsApart('rust')
      erodeArmor(g, mdef, Erode.RUST)
      mdef.mstrategy = (mdef.mstrategy ?? 0) & ~STRAT_WAITFORU
      tmp = 0
      break
    case AD.AD_CORR:
      if (magr.mcan) break
      erodeArmor(g, mdef, Erode.CORRODE)
      mdef.mstrategy = (mdef.mstrategy ?? 0) & ~STRAT_WAITFORU
      tmp = 0
      break
    case AD.AD_DCAY:
      if (magr.mcan) break
      if (md.name === 'wood golem' || md.name === 'leather golem') return fallsApart('rot')
      erodeArmor(g, mdef, Erode.CORRODE)
      mdef.mstrategy = (mdef.mstrategy ?? 0) & ~STRAT_WAITFORU
      tmp = 0
      break
    case AD.AD_STON:
      if (magr.mcan) break
      r = doStone()
      break
    case AD.AD_TLPT:
      if (!cancelled && tmp < mdef.currentHP && !teleRestrict(g, mdef)) {
        const wasseen = g.canSpotMonster(mdef)
        const name = Mdef()
        mdef.mstrategy = (mdef.mstrategy ?? 0) & ~STRAT_WAITFORU
        g.rlocMonster(mdef)
        if (vis && wasseen && !g.canSpotMonster(mdef) && !mdef.ridden) g.pline(`${name} suddenly disappears!`)
        if (tmp >= mdef.currentHP) {
          if (mdef.currentHP === 1) mdef.currentHP++
          tmp = mdef.currentHP - 1
        }
      }
      break
    case AD.AD_SLEE:
      if (!cancelled && mdef.aiState !== MonsterAIState.SLEEPING && sleepMonst(g, mdef, g.rng.rnd(10), false)) {
        if (vis && g.canSpotMonster(mdef)) g.pline(`${Mdef()} is put to sleep by ${g.monName(magr)}.`)
        mdef.mstrategy = (mdef.mstrategy ?? 0) & ~STRAT_WAITFORU
        sleptMonst(g, mdef)
      }
      break
    case AD.AD_PLYS:
      if (!cancelled && !mdef.frozenTimer) {
        if (vis && g.canSpotMonster(mdef)) g.pline(`${Mdef()} is frozen by ${g.monName(magr)}.`)
        paralyzeMonst(mdef, g.rng.rnd(10))
      }
      break
    case AD.AD_SLOW:
      if (!cancelled && mdef.mspeedBonus !== -1) {
        const old = mdef.mspeedBonus
        slowMon(mdef)
        mdef.mstrategy = (mdef.mstrategy ?? 0) & ~STRAT_WAITFORU
        if (mdef.mspeedBonus !== old && vis && g.canSpotMonster(mdef)) g.pline(`${Mdef()} slows down.`)
      }
      break
    case AD.AD_CONF:
      if (!magr.mcan && !mdef.confusedTimer && !magr.specUsed) {
        if (seeDef()) g.pline(`${Mdef()} looks confused.`)
        confuse(mdef)
        mdef.mstrategy = (mdef.mstrategy ?? 0) & ~STRAT_WAITFORU
      }
      break
    case AD.AD_BLND:
      if (canBlindMon(magr, mdef, mattk.attackType)) {
        if (vis && mdef.mcansee !== false && g.canSpotMonster(mdef)) g.pline(`${Mdef()} is blinded.`)
        mdef.mblindedTimer = Math.min(127, (mdef.mblindedTimer ?? 0) + g.rng.dice(mattk.diceNumber, mattk.diceSides))
        mdef.mcansee = false
        mdef.mstrategy = (mdef.mstrategy ?? 0) & ~STRAT_WAITFORU
      }
      tmp = 0
      break
    case AD.AD_HALU:
      if (!magr.mcan && haseyes(md) && mdef.mcansee !== false) {
        if (seeDef()) g.pline(`${Mdef()} looks ${mdef.confusedTimer ? 'more ' : ''}confused.`)
        confuse(mdef)
        mdef.mstrategy = (mdef.mstrategy ?? 0) & ~STRAT_WAITFORU
      }
      tmp = 0
      break
    case AD.AD_CURS:
      if (!night() && pa.name === 'gremlin') break
      if (!magr.mcan && !g.rng.rn2(10)) {
        mdef.mcan = true
        mdef.mstrategy = (mdef.mstrategy ?? 0) & ~STRAT_WAITFORU
        if ((md.flags2 & MonsterFlags2.M2_WERE) && md.symbol !== '@') wereChange(g, mdef)
        if (md.name === 'clay golem') {
          if (seeDef()) {
            g.pline(`Some writing vanishes from ${sSuffix(g.monName(mdef))} head!`)
            g.pline(`${Mdef()} is destroyed!`)
          }
          g.killMonster(mdef, false)
          if (!dead(mdef)) return MM_MISS
          if (mdef.mtame && !vis) briefFeeling(g, 'strangely sad')
          return defDied()
        }
        if (!g.w.hero.timeouts.deaf) {
          if (!vis) g.pline('You hear laughter.')
          else if (g.canSeeMonster(magr)) g.pline(`${g.monName(magr, true)} chuckles.`)
        }
      }
      break
    case AD.AD_SGLD: {
      tmp = 0
      if (magr.mcan) break
      const gold = (mdef.minvent ?? []).find(o => o.otyp === O.GOLD_PIECE)
      if (!gold) break
      mdef.minvent = (mdef.minvent ?? []).filter(o => o !== gold)
      mpickobj(magr, gold)
      mdef.mstrategy = (mdef.mstrategy ?? 0) & ~STRAT_WAITFORU
      const Magr = g.monName(magr, true)
      if (seeDef()) g.pline(`${Magr} steals some gold from ${g.monName(mdef)}.`)
      if (!teleRestrict(g, magr)) {
        const couldspot = g.canSpotMonster(magr)
        g.rlocMonster(magr)
        if (vis && couldspot && !g.canSpotMonster(magr)) g.pline(`${Magr} suddenly disappears!`)
      }
      break
    }
    case AD.AD_DRLI:
      if (!cancelled && !g.rng.rn2(3) && !resistsDrli(mdef)) {
        tmp = g.rng.dice(2, 6)
        if (vis && g.canSpotMonster(mdef)) g.pline(`${Mdef()} suddenly seems weaker!`)
        mdef.maxHP -= tmp
        if (mdef.level === 0) tmp = mdef.currentHP
        else mdef.level--
      }
      break
    case AD.AD_SSEX:
    case AD.AD_SITM:
    case AD.AD_SEDU: {
      if (magr.mcan) break
      const obj = (mdef.minvent ?? []).find(o => !magr.mtame || !o.cursed)
      if (obj) {
        const defName = g.monName(mdef)
        if (mdef.ridden && obj.otyp === O.SADDLE) dismountSteed(g, 'poly')
        mdef.minvent = (mdef.minvent ?? []).filter(o => o !== obj)
        if (mdef.mwOid === obj.oid) mdef.mwOid = undefined
        mdef.wornOids = (mdef.wornOids ?? []).filter(id => id !== obj.oid)
        const oname = g.itemName(obj)
        mpickobj(magr, obj)
        const Magr = g.monName(magr, true)
        if (seeDef()) g.pline(`${Magr} steals ${oname} from ${defName}!`)
        mdef.mstrategy = (mdef.mstrategy ?? 0) & ~STRAT_WAITFORU
        if (pa.symbol === 'n' && !teleRestrict(g, magr)) {
          const couldspot = g.canSpotMonster(magr)
          g.rlocMonster(magr)
          if (vis && couldspot && !g.canSpotMonster(magr)) g.pline(`${Magr} suddenly disappears!`)
        }
      }
      tmp = 0
      break
    }
    case AD.AD_DREN:
      if (!cancelled && !g.rng.rn2(4)) xdrainenergym(g, mdef, vis && g.canSpotMonster(mdef) && mattk.attackType !== AT.AT_ENGL)
      tmp = 0
      break
    case AD.AD_DRST:
    case AD.AD_DRDX:
    case AD.AD_DRCO:
      if (!cancelled && !g.rng.rn2(8)) {
        if (vis && g.canSpotMonster(magr)) g.pline(`${sSuffix(g.monName(magr, true))} ${mpoisonsSubj(magr, mattk)} was poisoned!`)
        if (resists(mdef, MR.MR_POISON)) {
          if (vis && g.canSpotMonster(mdef) && g.canSpotMonster(magr)) g.pline(`The poison doesn't seem to affect ${g.monName(mdef)}.`)
        } else if (g.rng.rn2(10)) tmp += g.rng.rn1(10, 6)
        else {
          if (vis && g.canSpotMonster(mdef)) g.pline('The poison was deadly...')
          tmp = mdef.currentHP
        }
      }
      break
    case AD.AD_DRIN: {
      if (!hasHead(md)) {
        if (vis && g.canSpotMonster(mdef)) g.pline(`${Mdef()} doesn't seem harmed.`)
        tmp = 0
        break
      }
      if (wornIn(mdef, ArmorType.ARM_HELM) && g.rng.rn2(8)) {
        if (vis && g.canSpotMonster(magr) && g.canSeeMonster(mdef)) g.pline(`${sSuffix(Mdef())} helmet blocks ${sSuffix(g.monName(magr))} attack to ${mhis(mdef)} head.`)
        break
      }
      const d = { v: tmp }
      res = eatBrainsMm(g, magr, mdef, vis, d)
      tmp = d.v
      break
    }
    case AD.AD_SLIM:
      if (cancelled) break
      if (!g.rng.rn2(4) && !slimeproof(md)) {
        if (!munslime(g, mdef, false) && !dead(mdef)) {
          if (newcham(g, mdef, MONSTER_LIST.findIndex(m => m.name === 'green slime'), vis && g.canSeeMonster(mdef))) md = mdef.monsterClass
          mdef.mstrategy = (mdef.mstrategy ?? 0) & ~STRAT_WAITFORU
          res = MM_HIT
        }
        if (dead(magr)) res |= MM_AGR_DIED
        if (dead(mdef)) res |= MM_DEF_DIED
        tmp = 0
      }
      break
    case AD.AD_STCK:
      if (cancelled) tmp = 0
      break
    case AD.AD_WRAP:
      if (magr.mcan) tmp = 0
      break
    case AD.AD_ENCH:
      break
    default:
      tmp = 0
  }
  if (r !== null) return r
  if (!tmp || dead(mdef)) return res | (dead(mdef) ? MM_DEF_DIED : 0)
  mdef.currentHP -= tmp
  if (mdef.currentHP < 1) {
    monkilled(g, mdef, mattk.damageType)
    // the engulfer stays on the square (see gulpmm)
    if (!dead(magr) && magr.position.x === mdef.position.x && magr.position.y === mdef.position.y) monsterManager.moveMonster(magr.id, { ...magr.position, z: g.level.key })
    if (!dead(mdef)) return res
    if (res === MM_AGR_DIED) return MM_DEF_DIED | MM_AGR_DIED
    if (mattk.damageType === AD.AD_DGST && !dead(magr)) {
      if (mdef.cham !== undefined) newcham(g, magr, g.rng.rn2(MONSTER_LIST.length - 1), true)
      else if (md.name === 'green slime' && !slimeproof(pa)) newcham(g, magr, MONSTER_LIST.findIndex(m => m.name === 'green slime'), true)
      else if (md.name === 'wraith') return MM_DEF_DIED | growUp(g, magr, null)
      else if (md.name === 'nurse') magr.currentHP = magr.maxHP
    }
    return defDied()
  }
  return res === MM_AGR_DIED ? MM_AGR_DIED : MM_HIT
}

/** mondata.h resists_drli() */
const resistsDrli = (mon: GameMonster) => {
  const m = mon.monsterClass
  return (m.flags2 & (MonsterFlags2.M2_UNDEAD | MonsterFlags2.M2_DEMON | MonsterFlags2.M2_WERE)) !== 0 || m.name === 'Death'
}

/** mhitu.c can_blnd() for a monster victim */
function canBlindMon(magr: GameMonster, mdef: GameMonster, aatyp: number): boolean {
  const md = mdef.monsterClass
  if (!haseyes(md)) return false
  if ([AT.AT_EXPL, AT.AT_BOOM, AT.AT_GAZE, AT.AT_MAGC, AT.AT_BREA].includes(aatyp) && magr.mcan) return false
  if (aatyp === AT.AT_ENGL && mdef.aiState === MonsterAIState.SLEEPING) return false
  // resists_blnd()
  if (mdef.mblindedTimer || mdef.mcansee === false || mdef.aiState === MonsterAIState.SLEEPING) return false
  if (md.attacks.some(a => a.damageType === AD.AD_BLND && (a.attackType === AT.AT_EXPL || a.attackType === AT.AT_GAZE))) return false
  return true
}

/** artifact_hit() between monsters */
function monArtifactHitMon(g: GameEngine, magr: GameMonster, mdef: GameMonster, wep: ItemInstance, dmg: number): number {
  const m = mdef.monsterClass
  return Arti.artifactHit(wep, monArtiTarget(mdef), dmg, dieroll, {
    rng: g.rng,
    pline: s => { if (vis) g.pline(s) },
    hittee: g.monName(mdef),
    attacker: g.monName(magr, true),
    youAttack: false,
    youDefend: false,
    visible: vis,
    defenderHP: mdef.currentHP,
    defenderLevel: mdef.level,
    defenderBig: m.size >= MonsterSize.MZ_LARGE,
    defenderHasHead: hasHead(m),
    defenderNonliving: nonliving(m),
    defenderAmorphous: (m.flags1 & (MonsterFlags1.M1_AMORPHOUS | MonsterFlags1.M1_UNSOLID)) !== 0,
    defenderName: m.name,
    drainMonster: () => {
      const drain = g.rng.rnd(8)
      mdef.maxHP = Math.max(1, mdef.maxHP - drain)
      mdef.currentHP = Math.min(mdef.currentHP, mdef.maxHP)
      if (mdef.level > 0) mdef.level--
      return drain
    },
    healAttacker: n => { magr.currentHP = Math.min(magr.maxHP, magr.currentHP + n) },
    stunDefender: () => { mdef.stunned = true },
    confuseDefender: () => confuse(mdef),
    scareDefender: () => { mdef.fleeing = true; mdef.fleeTimer = g.rng.rnd(10) },
    cancelDefender: () => {
      if (mdef.mcan) return false
      mdef.mcan = true
      return true
    }
  })
}

/** mhitm.c passivemm(): the defender's passive response */
function passivemm(g: GameEngine, magr: GameMonster, mdef: GameMonster, mhit: boolean, mdead: number): number {
  const mddat = mdef.monsterClass
  const madat = magr.monsterClass
  const hit = mhit ? MM_HIT : 0
  const pas = mddat.attacks.find(a => a.attackType === AT.AT_NONE)
  if (!pas) return mdead | hit
  let tmp = pas.diceNumber ? g.rng.dice(pas.diceNumber, pas.diceSides) : pas.diceSides ? g.rng.dice(mddat.level + 1, pas.diceSides) : 0
  let assess = false
  switch (pas.damageType) {
    case AD.AD_ACID:
      if (mhit && !g.rng.rn2(2)) {
        if (g.canSeeMonster(magr)) g.pline(`${g.monName(magr, true)} is splashed by ${sSuffix(g.monName(mdef))} acid!`)
        if (resists(magr, MR.MR_ACID)) {
          if (g.canSeeMonster(magr)) g.pline(`${g.monName(magr, true)} is not affected.`)
          tmp = 0
        }
      } else tmp = 0
      if (!g.rng.rn2(30)) erodeArmor(g, magr, Erode.CORRODE)
      if (!g.rng.rn2(6)) erodeObj(g, wieldedWeapon(magr), null, Erode.CORRODE, EF_GREASE | EF_VERBOSE)
      assess = true
      break
    case AD.AD_ENCH:
      if (mhit && !mdef.mcan && otmp) drainItem(g, otmp)
      break
  }
  if (!assess) {
    if (mdead || mdef.mcan) return mdead | hit
    if (g.rng.rn2(3)) {
      switch (pas.damageType) {
        case AD.AD_PLYS:
          if (tmp > 127) tmp = 127
          if (mddat.name === 'floating eye') {
            if (!g.rng.rn2(4)) tmp = 127
            if (magr.mcansee !== false && haseyes(madat) && mdef.mcansee !== false && (perceives(madat) || !mdef.minvis)) {
              if (monReflects(g, magr, g.canSeeMonster(magr) ? `${sSuffix(g.monName(mdef, true))} gaze is reflected by %s %s.` : null)) return mdead | hit
              if (g.canSeeMonster(magr)) g.pline(`${g.monName(magr, true)} is frozen by ${sSuffix(g.monName(mdef))} gaze!`)
              paralyzeMonst(magr, tmp)
              return mdead | hit
            }
          } else {
            if (g.canSeeMonster(magr)) g.pline(`${g.monName(magr, true)} is frozen by ${g.monName(mdef)}.`)
            paralyzeMonst(magr, tmp)
            return mdead | hit
          }
          return 1
        case AD.AD_COLD:
          if (resists(magr, MR.MR_COLD)) {
            if (g.canSeeMonster(magr)) {
              g.pline(`${g.monName(magr, true)} is mildly chilly.`)
              golemeffects(g, magr, AD.AD_COLD, tmp)
            }
            tmp = 0
            break
          }
          if (g.canSeeMonster(magr)) g.pline(`${g.monName(magr, true)} is suddenly very cold!`)
          mdef.currentHP += Math.floor(tmp / 2)
          if (mdef.maxHP < mdef.currentHP) mdef.maxHP = mdef.currentHP
          if (mdef.maxHP > (mdef.level + 1) * 8) cloneMon(g, mdef)
          break
        case AD.AD_STUN:
          if (!magr.stunned) {
            magr.stunned = true
            if (g.canSeeMonster(magr)) g.pline(`${g.monName(magr, true)} ${plural(stagger(madat))}...`)
          }
          tmp = 0
          break
        case AD.AD_FIRE:
          if (resists(magr, MR.MR_FIRE)) {
            if (g.canSeeMonster(magr)) {
              g.pline(`${g.monName(magr, true)} is mildly warmed.`)
              golemeffects(g, magr, AD.AD_FIRE, tmp)
            }
            tmp = 0
            break
          }
          if (g.canSeeMonster(magr)) g.pline(`${g.monName(magr, true)} is suddenly very hot!`)
          break
        case AD.AD_ELEC:
          if (resists(magr, MR.MR_ELEC)) {
            if (g.canSeeMonster(magr)) {
              g.pline(`${g.monName(magr, true)} is mildly tingled.`)
              golemeffects(g, magr, AD.AD_ELEC, tmp)
            }
            tmp = 0
            break
          }
          if (g.canSeeMonster(magr)) g.pline(`${g.monName(magr, true)} is jolted with electricity!`)
          break
        default:
          tmp = 0
      }
    } else tmp = 0
  }
  magr.currentHP -= tmp
  if (magr.currentHP <= 0) {
    monkilled(g, magr, pas.damageType)
    return mdead | hit | MM_AGR_DIED
  }
  return mdead | hit
}

/** mhitm.c mdisplacem(): magr pushes mdef out of its way */
export function mdisplacem(g: GameEngine, magr: GameMonster, mdef: GameMonster, quietly: boolean): number {
  if (magr === mdef) return MM_MISS
  if (!g.rng.rn2(7)) return MM_MISS
  if (magr.monsterClass.name === 'grid bug' && magr.position.x !== mdef.position.x && magr.position.y !== mdef.position.y) return MM_MISS
  reveal(mdef)
  mdef.aiState = mdef.aiState === MonsterAIState.SLEEPING ? MonsterAIState.WANDERING : mdef.aiState
  mdef.mstrategy = (mdef.mstrategy ?? 0) & ~STRAT_WAITFORU
  mdef.meating = 0
  const seen = g.canSpotMonster(magr) && g.canSpotMonster(mdef)
  if (touchPetrifies(mdef.monsterClass) && !resists(magr, MR.MR_STONE) && wornIn(magr, ArmorType.ARM_GLOVES)) {
    if (monToStone(g, magr)) return MM_HIT
    if (!quietly && g.canSpotMonster(magr)) g.pline(`${g.monName(magr, true)} turns to stone!`)
    monstone(g, magr)
    if (!dead(magr)) return MM_HIT
    if (magr.mtame && !seen) briefFeeling(g, 'peculiarly sad')
    return MM_AGR_DIED
  }
  const L = g.level
  const from = { ...magr.position }
  const to = { ...mdef.position }
  monsterManager.moveMonster(magr.id, { x: to.x, y: to.y, z: L.key })
  monsterManager.moveMonster(mdef.id, { x: from.x, y: from.y, z: L.key })
  monsterManager.moveMonster(magr.id, { x: to.x, y: to.y, z: L.key })
  if (seen && !quietly) g.pline(`${g.monName(magr, true)} moves ${g.monName(mdef)} out of ${isRider(magr.monsterClass.name) ? 'the' : mhis(magr)} way!`)
  g.updateVision()
  return MM_HIT
}

/** mon.c mm_displacement(): may magr push mdef aside? */
export function mmDisplacement(magr: GameMonster, mdef: GameMonster): boolean {
  const pa = magr.monsterClass
  const pd2 = mdef.monsterClass
  return (pa.flags3 & MonsterFlags3.M3_DISPLACES) !== 0 && !(pd2.flags3 & MonsterFlags3.M3_DISPLACES) &&
    !(magr.position.x !== mdef.position.x && magr.position.y !== mdef.position.y && pd2.name === 'grid bug') &&
    !mdef.mtrapped && (isRider(pa.name) || pa.size >= pd2.size)
}

/* ------------------------------------------------------------------ */
/* ranged attacks at other monsters (mthrowu.c)                        */
/* ------------------------------------------------------------------ */

/** mthrowu.c linedup()/m_lined_up(): the direction from mtmp to mtarg, if lined up */
export function mLinedUp(g: GameEngine, mtarg: GameMonster, mtmp: GameMonster): { dx: number; dy: number } | null {
  const tbx = mtarg.position.x - mtmp.position.x
  const tby = mtarg.position.y - mtmp.position.y
  if (!(!tbx || !tby || Math.abs(tbx) === Math.abs(tby))) return null
  if (Math.max(Math.abs(tbx), Math.abs(tby)) >= BOLT_LIM) return null
  if (!g.clearPath(mtarg.position.x, mtarg.position.y, mtmp.position.x, mtmp.position.y)) return null
  return { dx: sgn(tbx), dy: sgn(tby) }
}

/** mthrowu.c thrwmm(): throw or fire at another monster; true if it did */
export function thrwmm(g: GameEngine, mtmp: GameMonster, mtarg: GameMonster): boolean {
  const choice = selectRwep(mtmp)
  if (!choice) return false
  if (choice.launcher && wieldedWeapon(mtmp) !== choice.launcher) {
    if (wieldedWeapon(mtmp)?.cursed) return false
    mtmp.mwOid = choice.launcher.oid
    if (g.canSeeMonster(mtmp)) g.pline(`${g.monName(mtmp, true)} wields ${g.itemName({ ...choice.launcher, quan: 1 })}!`)
    return false
  }
  const line = mLinedUp(g, mtarg, mtmp)
  if (!line) return false
  const chance = Math.max(BOLT_LIM - dist(mtmp, mtarg), 1)
  if (mtarg.fleeing && g.rng.rn2(chance)) return false
  if (choice.launcher && (mtmp.position.x - mtarg.position.x) ** 2 + (mtmp.position.y - mtarg.position.y) ** 2 > PET_MISSILE_RANGE2) return false
  monshoot(g, mtmp, mtarg, choice.missile, choice.launcher, line.dx, line.dy, dist(mtmp, mtarg))
  return true
}

/** mthrowu.c spitmm() */
export function spitmm(g: GameEngine, mtmp: GameMonster, mattk: MonsterAttack, mtarg: GameMonster): boolean {
  if (mtmp.mcan) {
    if (!g.w.hero.timeouts.deaf) g.pline(`A dry rattle comes from ${sSuffix(g.monName(mtmp))} throat.`)
    return false
  }
  const line = mLinedUp(g, mtarg, mtmp)
  if (!line) return false
  const venom = g.newObject(mattk.damageType === AD.AD_BLND || mattk.damageType === AD.AD_DRST ? O.BLINDING_VENOM : O.ACID_VENOM, false)
  if (g.rng.rn2(BOLT_LIM - dist(mtmp, mtarg))) return false
  if (g.canSeeMonster(mtmp)) g.pline(`${g.monName(mtmp, true)} spits venom!`)
  mThrow(g, mtmp, mtmp.position.x, mtmp.position.y, line.dx, line.dy, dist(mtmp, mtarg), venom)
  if (mtmp.mtame && mtmp.edog && !mtmp.isminion && mtmp.edog.hungrytime > 1) mtmp.edog.hungrytime -= 5
  return true
}

/** mthrowu.c breamm() */
export function breamm(g: GameEngine, mtmp: GameMonster, mattk: MonsterAttack, mtarg: GameMonster): boolean {
  const typ = mattk.damageType === AD.AD_RBRE ? g.rng.rnd(AD.AD_ACID) : mattk.damageType
  const line = mLinedUp(g, mtarg, mtmp)
  if (line) {
    if (mtmp.mcan) {
      if (!g.w.hero.timeouts.deaf) g.pline(g.canSeeMonster(mtmp) ? `${g.monName(mtmp, true)} coughs.` : 'You hear a cough.')
      return false
    }
    if (!mtmp.specUsed && g.rng.rn2(3)) {
      if (typ >= AD.AD_MAGM && typ <= AD.AD_ACID) {
        if (g.canSeeMonster(mtmp)) g.pline(`${g.monName(mtmp, true)} breathes ${BREATH[typ - 1]}!`)
        buzz(g, typ - 1, mattk.diceNumber, mtmp.position.x, mtmp.position.y, line.dx, line.dy, true, mtmp)
        mtmp.specUsed = 6 + g.rng.rn2(18)
        if (mtmp.mtame && mtmp.edog && !mtmp.isminion && mtmp.edog.hungrytime >= 10) mtmp.edog.hungrytime -= 10
      }
    } else return false
  }
  return true
}

/* ------------------------------------------------------------------ */
/* pets choosing a ranged target (dogmove.c)                           */
/* ------------------------------------------------------------------ */

/** dogmove.c find_targ(): the first monster the pet can see along (dx,dy); 'hero' if it's you */
function findTarg(g: GameEngine, mtmp: GameMonster, dx: number, dy: number, maxdist: number): GameMonster | 'hero' | null {
  let x = mtmp.position.x
  let y = mtmp.position.y
  for (let d = 0; d < maxdist; d++) {
    x += dx
    y += dy
    if (!g.level.isOk(x, y) || !g.level.isPassable(x, y) || !g.clearPath(mtmp.position.x, mtmp.position.y, x, y)) break
    if (x === (mtmp.mux ?? g.heroPos.x) && y === (mtmp.muy ?? g.heroPos.y)) return 'hero'
    const targ = monsterManager.getMonsterAt(x, y, g.level.key)
    if (targ) {
      if ((!targ.minvis || perceives(mtmp.monsterClass)) && !targ.mundetected) return targ
    }
  }
  return null
}

/** dogmove.c find_friends(): is the hero or another pet behind the target? */
function findFriends(g: GameEngine, mtmp: GameMonster, mtarg: GameMonster, maxdist: number): boolean {
  const dx = sgn(mtarg.position.x - mtmp.position.x)
  const dy = sgn(mtarg.position.y - mtmp.position.y)
  let x = mtarg.position.x
  let y = mtarg.position.y
  for (let d = dist(mtarg, mtmp); d <= maxdist; d++) {
    x += dx
    y += dy
    if (!g.level.isOk(x, y) || !g.clearPath(mtmp.position.x, mtmp.position.y, x, y)) return false
    if (x === (mtmp.mux ?? g.heroPos.x) && y === (mtmp.muy ?? g.heroPos.y)) return true
    const pal = monsterManager.getMonsterAt(x, y, g.level.key)
    if (pal) {
      if (pal.mtame) { if (!pal.minvis || perceives(mtmp.monsterClass)) return true }
      else if (pal.monsterClass.sound === MonsterSound.MS_LEADER || pal.monsterClass.sound === MonsterSound.MS_GUARDIAN) return true
    }
  }
  return false
}

/** dogmove.c score_targ() */
function scoreTarg(g: GameEngine, mtmp: GameMonster, mtarg: GameMonster | 'hero'): number {
  let score = 0
  const qstart = g.w.uz.dnum === DungeonNum.QUEST && g.w.uz.dlevel === 1
  if (!mtmp.confusedTimer || !g.rng.rn2(3) || qstart) {
    if (mtarg === 'hero') return -3000
    const align = (m: GameMonster) => m.isminion ? m.isminion.align : m.ispriest ? m.ispriest.align : null
    const a1 = align(mtmp)
    const a2 = align(mtarg)
    if (mtarg.monsterClass.sound === MonsterSound.MS_LEADER || mtarg.monsterClass.sound === MonsterSound.MS_GUARDIAN) return -5000
    if (a1 !== null && a2 !== null && a1 === a2 && mtarg.disposition === MonsterDisposition.PEACEFUL) return -5000
    if (dist(mtmp, mtarg) <= 1) return -3000
    if (mtarg.mtame) return -3000
    if (findFriends(g, mtmp, mtarg, 15)) return -3000
    if (mtarg.disposition !== MonsterDisposition.PEACEFUL) score += 10
    if (mtarg.monsterClass.attacks[0]?.attackType === AT.AT_NONE) score -= 1000
    const ulev = g.w.hero.player.level
    if ((mtarg.level < 2 && mtmp.level > 5) || (mtmp.level > 12 && mtarg.level < mtmp.level - 9 && ulev > 8 && mtarg.level < ulev - 7)) score -= 25
    let lev = mtmp.level
    if (isVampshifter(mtmp) && mtmp.monsterClass.symbol !== 'V' && mtmp.cham !== undefined) {
      lev = MONSTER_LIST[mtmp.cham].level
      lev += g.rng.rn2(Math.floor(lev / 2) + 1)
      if (mtmp.level > lev) lev = mtmp.level
    }
    if (mtarg.level > lev + 4) score -= (mtarg.level - lev) * 20
    score += mtarg.level * 2 + Math.floor(mtarg.currentHP / 3)
  }
  score += g.rng.rnd(5)
  if (mtmp.confusedTimer && !g.rng.rn2(3)) score -= 1000
  return score
}

/** dogmove.c best_target(): the pet's best ranged target, if any */
export function bestTarget(g: GameEngine, mtmp: GameMonster): GameMonster | 'hero' | null {
  if (mtmp.mcansee === false) return null
  let bestscore = -40000
  let best: GameMonster | 'hero' | null = null
  for (let dy = -1; dy < 2; dy++)
    for (let dx = -1; dx < 2; dx++) {
      if (!dx && !dy) continue
      const t = findTarg(g, mtmp, dx, dy, 7)
      if (!t) continue
      const s = scoreTarg(g, mtmp, t)
      if (s > bestscore) {
        bestscore = s
        best = t
      }
    }
  return bestscore < 0 ? null : best
}

/** mondata.c max_passive_dmg(): the most passive damage magr could take attacking mdef */
export function maxPassiveDmg(mdef: GameMonster, magr: GameMonster): number {
  const multi2 = magr.monsterClass.attacks.filter(a => [AT.AT_CLAW, AT.AT_BITE, AT.AT_KICK, AT.AT_BUTT, AT.AT_TUCH, AT.AT_STNG, AT.AT_HUGS, AT.AT_ENGL, AT.AT_TENT, AT.AT_WEAP].includes(a.attackType)).length
  const md = mdef.monsterClass
  for (const a of md.attacks) {
    if (a.attackType !== AT.AT_NONE && a.attackType !== AT.AT_BOOM) continue
    const ad = a.damageType
    let dmg = 0
    if ((ad === AD.AD_ACID && !resists(magr, MR.MR_ACID)) || (ad === AD.AD_COLD && !resists(magr, MR.MR_COLD)) ||
      (ad === AD.AD_FIRE && !resists(magr, MR.MR_FIRE)) || (ad === AD.AD_ELEC && !resists(magr, MR.MR_ELEC)) || ad === AD.AD_PHYS) {
      dmg = (a.diceNumber || md.level + 1) * a.diceSides
    }
    return dmg * multi2
  }
  return 0
}
