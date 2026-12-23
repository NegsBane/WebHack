// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Melee between the hero and monsters.
 *
 *   uhitm.c  attack() / hitum() / hmon() / passive()      hero -> monster
 *   mhitu.c  mattacku() / hitmu() / missmu() / explmu()   monster -> hero
 *            u_slip_free(), diseasemu(), drain_en(), attrcurse()
 *
 * Spells go to MonsterSpells.castmu(); monster against monster is MonFight;
 * theft and seduction are in Steal.
 */

import type { GameMonster } from '../../types/gameMonster'
import { hcolor } from '../Hallucination'
import { MonsterAIState, MonsterDisposition, STRAT_WAITMASK } from '../../types/gameMonster'
import { angerGuardians } from '../quest/Quest'
import { stealAmulet } from '../quest/Endgame'
import * as MonsterSpells from '../monsters/MonsterSpells'
import { destroyItem } from '../items/Destroy'
import type { MonsterAttack, MonsterClassData } from '../../types/monsters'
import { MonsterAttackType as AT, DamageType as AD, SkillLevel, NetHackSkill as P } from '../../data/generated/nethackConstants'
import { MonsterFlags1, MonsterFlags2, GenerationFlags } from '../../data/generated/nethackConstants'
import { TrapType, Terrain } from '../world/Level'
import { monsterManager } from '../../systems/monsterManager'
import { ObjectClass, ObjectMaterial } from '../../types/objects'
import { EquipmentSlot } from '../../types/inventory'
import {
  findRollToHit, heroMeleeDamage, monsterToHit, hitVerb, weaponSkill, isUndead,
  type HeroCombatStats
} from './Combat'
import { objDef, ObjectType, xname } from '../items/Items'
import type { GameEngine } from '../GameEngine'
import { breakConduct } from '../Conduct'
import { MONSTER_LIST } from '../../data/monsters'
import { practiceNeeded } from '../hero/StartingKit'
import { gazemu } from '../monsters/MonsterRanged'
import { monWieldItem, wieldedWeapon, nolimbs } from '../monsters/MonsterItems'
import { abuseDog } from '../monsters/Pets'
import { wipeEngraving } from '../actions/ToolActions'
import { makeAngryShk } from '../shops/Shops'
import { dmgval, hatesSilver, shadeAware } from './Combat'
import * as Arti from '../items/Artifacts'
import * as Poly from '../hero/Polyself'
import * as Steed from '../monsters/Steed'
import * as MonFight from '../monsters/MonFight'
import * as Steal from '../monsters/Steal'
import * as Worm from '../monsters/Worm'
import { MonsterResistance } from '../../data/generated/nethackConstants'
import type { ItemInstance } from '../items/Items'
import { erodeObj, erodeArmor, passiveObj, Erode, EF_GREASE, EF_VERBOSE } from '../items/Erode'
import { someArmor } from '../items/Destroy'
import { drainItem } from '../magic/Zap'
import { forgetLevels, forgetObjects } from '../actions/ItemActions'
import * as Traps from '../actions/TrapActions'
import { night } from '../Moon'
import { makemon } from '../monsters/MonsterGen'

const HUMAN_PM = MONSTER_LIST.find(m => m.name === 'human')!

const nonliving = (mon: GameMonster) => {
  const m = mon.monsterClass
  return isUndead(m) || m.symbol === "'" || m.symbol === 'v' || m.name === 'manes'
}

/* ------------------------------------------------------------------ */
/* Artifacts                                                            */
/* ------------------------------------------------------------------ */

const MR_FOR: Record<number, number> = {
  [AD.AD_FIRE]: MonsterResistance.MR_FIRE, [AD.AD_COLD]: MonsterResistance.MR_COLD, [AD.AD_ELEC]: MonsterResistance.MR_ELEC,
  [AD.AD_DRST]: MonsterResistance.MR_POISON, [AD.AD_STON]: MonsterResistance.MR_STONE
}

/** mondata.h resists_drli() */
const resistsDrli = (mon: GameMonster) => {
  const m = mon.monsterClass
  return isUndead(m) || (m.flags2 & (MonsterFlags2.M2_DEMON | MonsterFlags2.M2_WERE)) !== 0 || m.name === 'Death'
}

/** a monster as artifact.c sees it */
export function monArtiTarget(mon: GameMonster): Arti.ArtiTarget {
  const m = mon.monsterClass
  return {
    m,
    align: m.alignment,
    isHero: false,
    resists: ad => ad === AD.AD_DRLI ? resistsDrli(mon) : ((m.resistances & (MR_FOR[ad] ?? 0)) !== 0),
    weapon: wieldedWeapon(mon) ?? null
  }
}

const RACE_FLAG: Record<string, number> = {
  Human: MonsterFlags2.M2_HUMAN, Elf: MonsterFlags2.M2_ELF, Dwarf: MonsterFlags2.M2_DWARF,
  Gnome: MonsterFlags2.M2_GNOME, Orc: MonsterFlags2.M2_ORC
}
const RES_PROP: Record<number, string> = {
  [AD.AD_FIRE]: 'fire_resistance', [AD.AD_COLD]: 'cold_resistance', [AD.AD_ELEC]: 'shock_resistance',
  [AD.AD_DRST]: 'poison_resistance', [AD.AD_STON]: 'stone_resistance', [AD.AD_DRLI]: 'drain_resistance',
  [AD.AD_MAGM]: 'magic_resistance'
}

/** the hero as artifact.c sees it */
export function heroArtiTarget(g: GameEngine): Arti.ArtiTarget {
  const p = g.w.hero.player
  return {
    m: HUMAN_PM,
    align: g.heroAlign(),
    isHero: true,
    resists: ad => !!RES_PROP[ad] && g.hasIntrinsic(RES_PROP[ad]),
    weapon: g.w.hero.inv.weapon ?? null,
    heroRaceFlag: RACE_FLAG[p.race] ?? 0
  }
}

/** artifact_hit() by the hero against a monster */
function heroArtifactHit(g: GameEngine, wep: ItemInstance, mon: GameMonster, tgt: Arti.ArtiTarget, dmg: number, dieroll: number, said: () => void): number {
  const m = mon.monsterClass
  const h = g.w.hero
  return Arti.artifactHit(wep, tgt, dmg, dieroll, {
    rng: g.rng,
    pline: s => { said(); g.pline(s) },
    hittee: g.monName(mon),
    attacker: 'You',
    youAttack: true,
    youDefend: false,
    visible: g.canSeeMonster(mon),
    defenderHP: mon.currentHP,
    defenderLevel: mon.level,
    defenderBig: m.size >= 3,
    defenderHasHead: !(m.flags1 & MonsterFlags1.M1_NOHEAD),
    defenderNonliving: nonliving(mon),
    defenderAmorphous: (m.flags1 & (MonsterFlags1.M1_AMORPHOUS | MonsterFlags1.M1_UNSOLID)) !== 0,
    defenderName: m.name,
    drainMonster: () => {
      const drain = g.rng.rnd(8)
      mon.maxHP = Math.max(1, mon.maxHP - drain)
      mon.currentHP = Math.min(mon.currentHP, mon.maxHP)
      if (mon.level > 0) mon.level--
      return drain
    },
    healAttacker: n => { h.player.hitPoints = Math.min(h.player.maxHitPoints, h.player.hitPoints + n) },
    stunDefender: () => { mon.stunned = true },
    confuseDefender: () => { mon.confusedTimer = Math.max(mon.confusedTimer ?? 0, 10) },
    scareDefender: () => monflee(g, mon, g.rng.rnd(10), false),
    cancelDefender: () => {
      if (mon.mcan) return false
      mon.mcan = true
      return true
    },
    probeDefender: () => g.pline(`${g.monName(mon, true)}: ${mon.currentHP}(${mon.maxHP}) HP, level ${mon.level}.`)
  })
}

/** artifact_hit() by a monster against the hero */
function monArtifactHit(g: GameEngine, wep: ItemInstance, mon: GameMonster, dmg: number, dieroll: number): number {
  const h = g.w.hero
  return Arti.artifactHit(wep, heroArtiTarget(g), dmg, dieroll, {
    rng: g.rng,
    pline: s => g.pline(s),
    hittee: 'you',
    attacker: g.monName(mon, true),
    youAttack: false,
    youDefend: true,
    visible: true,
    defenderHP: h.player.hitPoints,
    defenderLevel: h.player.level,
    defenderBig: false,
    defenderHasHead: true,
    defenderNonliving: false,
    defenderAmorphous: false,
    defenderName: 'you',
    drainHero: () => { if (!g.hasIntrinsic('drain_resistance')) g.loseLevel(`${mon.monsterClass.name}'s weapon`) },
    healAttacker: n => { mon.currentHP = Math.min(mon.maxHP, mon.currentHP + n) },
    stunDefender: () => { h.timeouts.stun += g.rng.rnd(3) },
    confuseDefender: () => { h.timeouts.confusion += g.rng.rnd(3) },
    scareDefender: () => g.pline('You feel momentarily afraid.')
  })
}

/* ------------------------------------------------------------------ */
/* Hero attacks a monster                                              */
/* ------------------------------------------------------------------ */

export function heroCombatStats(g: GameEngine, wep?: ItemInstance | null): HeroCombatStats {
  const h = g.w.hero
  const p = h.player
  const weapon = wep === undefined ? h.inv.weapon ?? null : wep
  const skill = weaponSkill(weapon)
  let skillLevel = skill === 0 ? SkillLevel.P_UNSKILLED : (h.skills[skill]?.level ?? SkillLevel.P_ISRESTRICTED)
  // two-weapon combat: the lesser of the two-weapon skill and the weapon's own
  const twoweap = h.inv.twoweap && !!h.inv.swapWeapon && !!weapon
  if (twoweap) skillLevel = Math.min(skillLevel, h.skills[P.P_TWO_WEAPON_COMBAT]?.level ?? SkillLevel.P_ISRESTRICTED)
  const rings = [h.inv.getEquipped(EquipmentSlot.LEFT_RING), h.inv.getEquipped(EquipmentSlot.RIGHT_RING)]
  const ringBonus = (otyp: number) => rings.reduce((n, r) => n + (r && r.otyp === otyp ? r.spe : 0), 0)
  return {
    hitinc: (h.uhitinc ?? 0) + ringBonus(ObjectType.RIN_INCREASE_ACCURACY),
    daminc: (h.udaminc ?? 0) + ringBonus(ObjectType.RIN_INCREASE_DAMAGE),
    twoweap,
    str: p.attributes.strength,
    dex: p.attributes.dexterity,
    ulevel: p.level,
    luck: g.luckTotal(),
    weapon,
    skillLevel,
    martial: p.role === 'Monk' || p.role === 'Samurai',
    wearingBodyArmor: !!h.inv.getEquipped(EquipmentSlot.SUIT),
    monk: p.role === 'Monk',
    elf: p.race === 'Elf',
    specialDmg: m => specialDmgval(g, m)
  }
}

/** uhitm.c special_dmgval(): blessed gloves hurt undead and demons; silver gloves or rings hurt silver-haters */
function specialDmgval(g: GameEngine, m: MonsterClassData): number {
  const inv = g.w.hero.inv
  const gloves = inv.getEquipped(EquipmentSlot.GLOVES)
  let bonus = 0
  if (gloves) {
    if (gloves.blessed && (isUndead(m) || (m.flags2 & MonsterFlags2.M2_DEMON))) bonus += g.rng.rnd(4)
    if (objDef(gloves.otyp).material === ObjectMaterial.SILVER && hatesSilver(m)) bonus += g.rng.rnd(20)
  } else {
    for (const r of [inv.getEquipped(EquipmentSlot.LEFT_RING), inv.getEquipped(EquipmentSlot.RIGHT_RING)]) {
      if (r && objDef(r.otyp).material === ObjectMaterial.SILVER && hatesSilver(m)) bonus += g.rng.rnd(20)
    }
  }
  return bonus
}

/** weapon.c use_skill() */
export function practiceSkill(g: GameEngine, skill: number, degree: number): void {
  const sk = g.w.hero.skills[skill]
  if (!sk || sk.level === SkillLevel.P_ISRESTRICTED) return
  const could = (s: typeof sk) => s.level < s.max && s.advance >= practiceNeeded(s.level)
  const before = could(sk) && g.w.hero.weaponSlots >= slotsRequired(skill, sk.level)
  sk.advance += degree
  const after = could(sk) && g.w.hero.weaponSlots >= slotsRequired(skill, sk.level)
  if (!before && after) {
    g.pline(`You feel more confident in your ${skill <= 28 ? 'weapon' : skill <= 35 ? 'spell casting' : 'combat'} skills.`)
  }
}

/** weapon.c slots_required() */
export function slotsRequired(skill: number, level: number): number {
  if (skill <= 28 || skill === 37) return level
  return Math.floor((level + 1) / 2)
}

/** set while hmonas() makes a weapon swing for a polymorphed hero */
let inHmonas = false

/**
 * Hero swings at a monster (uhitm.c attack -> hitum -> hmon).
 * Returns true if the monster died.
 */
export function heroAttack(g: GameEngine, mon: GameMonster, applied = false): boolean {
  const m = mon.monsterClass
  const h = g.w.hero
  // fighting while standing on an engraving smudges it; Elbereth is erased (3.6)
  const here = g.level.engravings.get(`${g.heroPos.x},${g.heroPos.y}`)
  if (here && here.type !== 'burn' && here.type !== 'headstone') {
    if (/elbereth/i.test(here.text)) g.level.engravings.delete(`${g.heroPos.x},${g.heroPos.y}`)
    else wipeEngraving(g, g.heroPos.x, g.heroPos.y, 2)
  }
  // uhitm.c attack(): you're exercising muscles
  g.exercise('strength', true)
  const stats = heroCombatStats(g)
  const target = {
    ac: mon.currentAC,
    sleeping: mon.aiState === MonsterAIState.SLEEPING,
    canMove: !(mon.frozenTimer ?? 0),
    fleeing: !!mon.fleeing,
    stunned: !!mon.stunned
  }
  const artiTarget = stats.weapon?.oartifact ? monArtiTarget(mon) : null
  let tmp = findRollToHit(stats, m, target)
  if (artiTarget) tmp += Arti.specAbon(stats.weapon, artiTarget, g.rng)
  if (target.sleeping) mon.aiState = MonsterAIState.WANDERING
  if (mon.frozenTimer && !g.rng.rn2(10)) mon.frozenTimer = 0
  if (mon.mtame) abuseDog(g, mon)
  else if (mon.disposition === MonsterDisposition.PEACEFUL) {
    if (mon.isshk) makeAngryShk(g, mon)
    else if (mon.ispriest) g.pline(`${g.monName(mon, true)} gets angry!`)
    mon.disposition = MonsterDisposition.HOSTILE
    h.alignRecord -= 1
    angerGuardians(g, mon)
  }
  // mon.c wakeup(): no more waiting
  mon.mstrategy = (mon.mstrategy ?? 0) & ~STRAT_WAITMASK
  // polymorphed: the form's own attacks (hmonas)
  if (h.upolyd !== undefined && !inHmonas) {
    inHmonas = true
    try {
      return Poly.hmonas(g, mon, () => heroAttack(g, mon))
    } finally {
      inHmonas = false
    }
  }
  const name = g.monName(mon)
  /** one swing (known_hitum); returns [hit, died] */
  const swing = (st: HeroCombatStats, toHit: number, arti: Arti.ArtiTarget | null): [boolean, boolean] => {
    const dieroll = g.rng.rnd(20)
    const hit = toHit > dieroll || !!h.uswallow
    if (!hit) {
      g.pline(`You miss ${name}.`)
      return [false, false]
    }
    let hittxt = false
    const wep = st.weapon
    const dmg = heroMeleeDamage(g.rng, st, m, arti && wep
      ? base => heroArtifactHit(g, wep, mon, arti, base, dieroll, () => { hittxt = true })
      : undefined)
    let total = dmg
    // uhitm.c hmon_hitmon(): jousting with a lance from the saddle
    const jousting = wep && h.usteed !== undefined && total > 0 && weaponSkill(wep) === P.P_LANCE && h.ustuck !== mon.id ? Steed.joust(g, wep) : 0
    if (jousting && wep) {
      total += g.rng.dice(2, wep === h.inv.weapon ? 10 : 2)
      g.pline(`You joust ${name}${g.canSeeMonster(mon) ? (total <= 4 ? '.' : '!') : '.'}`)
      if (jousting < 0) {
        g.pline(`Your ${xname(wep, g.w.knowledge)} shatters on impact!`)
        h.inv.twoweap = false
        h.inv.removeItem(wep)
      }
      if (mon.currentHP > total) Steed.mhurtle(g, mon, Math.sign(mon.position.x - g.heroPos.x), Math.sign(mon.position.y - g.heroPos.y))
      hittxt = true
    }
    mon.currentHP -= total
    if (!wep || objDef(wep.otyp).objectClass === ObjectClass.WEAPON_CLASS || (objDef(wep.otyp).skill ?? 0) !== 0) {
      // uwep_skill_type(): two-weapon combat practices its own skill
      practiceSkill(g, st.twoweap ? P.P_TWO_WEAPON_COMBAT : weaponSkill(wep), 1)
    }
    if (mon.currentHP <= 0) {
      g.pline(`You ${nonliving(mon) ? 'destroy' : 'kill'} ${name}!`)
      g.killMonster(mon, true)
      return [true, true]
    }
    // a shade isn't harmed; the blow passes through it
    if (!total && !hittxt && m.name === 'shade') {
      if (!MonFight.shadeMiss(g, 'Your', mon, wep && !shadeAware(wep) ? wep : undefined, false, true)) g.pline(`You hit ${name}.`)
      return [true, false]
    }
    if (!hittxt) g.pline(`You hit ${name}.`)
    g.exercise('dexterity', true)
    // hitting a long worm's tail may cut it (slice_or_chop: blades and axes)
    if (mon.wsegs && bhitpos) {
      const sk = wep ? Math.abs(weaponSkill(wep)) : 0
      const sliceOrChop = !!wep && ((sk >= P.P_DAGGER && sk <= P.P_SABER) || sk === P.P_AXE)
      Worm.cutworm(g, mon, bhitpos.x, bhitpos.y, sliceOrChop)
    }
    // uhitm.c hmon_hitmon(): u.umconf
    if (h.umconf && mon.currentHP > 0) {
      if (!mon.confusedTimer) {
        const hands = h.inv.getEquipped(EquipmentSlot.GLOVES) ? 'gloves' : 'hands'
        if (h.umconf === 1) g.pline(g.heroBlind() ? `Your ${hands} stop tingling.` : `Your ${hands} stop glowing ${hcolor(g, 'red')}.`)
        else g.pline(g.heroBlind() ? `The tingling in your ${hands} lessens.` : `Your ${hands} no longer glow so brightly ${hcolor(g, 'red')}.`)
        h.umconf--
        if (g.rng.rn2(100 + mon.level * 2) >= m.magicResistance) {
          mon.confusedTimer = 1000
          if (!mon.stunned && !mon.frozenTimer && mon.aiState !== MonsterAIState.SLEEPING && g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} appears confused.`)
        }
      }
    }
    if (wep) breakConduct(g, 'weaphit')
    // known_hitum(): wounded monsters sometimes flee
    if (!g.rng.rn2(25) && mon.currentHP < Math.floor(mon.maxHP / 2)) {
      monflee(g, mon, !g.rng.rn2(3) ? g.rng.rnd(100) : 0, true)
    }
    return [true, false]
  }
  const [hit, died] = swing(stats, tmp, artiTarget)
  bhitpos = null
  // an applied polearm or grappling hook (thitmonst) draws no passive response
  if (!applied) passive(g, mon, hit, !died, stats.weapon, AT.AT_WEAP)
  // the second attack of two-weapon combat, if the monster is still there
  const swap = h.inv.swapWeapon
  const { x: mx, y: my } = mon.position
  if (h.inv.twoweap && swap && !died && mon.currentHP > 0 && monsterManager.getMonsterAt(mx, my, g.z) === mon) {
    const st2 = heroCombatStats(g, swap)
    const arti2 = swap.oartifact ? monArtiTarget(mon) : null
    let tmp2 = findRollToHit(st2, m, target)
    if (arti2) tmp2 += Arti.specAbon(swap, arti2, g.rng)
    const [hit2, died2] = swing(st2, tmp2, arti2)
    // the second passive counter-attack only happens if the second swing hits
    if (hit2) passive(g, mon, hit2, !died2, swap, AT.AT_WEAP)
    return died2
  }
  return died
}

/** bhitpos: the square the hero is attacking (a long worm's tail, or its head) */
let bhitpos: { x: number; y: number } | null = null
export function setBhitpos(x: number, y: number): void {
  bhitpos = { x, y }
}

/** monmove.c monflee() */
export function monflee(g: GameEngine, mon: GameMonster, fleetime: number, fleemsg: boolean): void {
  if (!fleetime) mon.fleeTimer = 0
  else if (!mon.fleeing || mon.fleeTimer) {
    let t = fleetime + (mon.fleeTimer ?? 0)
    if (t === 1) t++
    mon.fleeTimer = Math.min(t, 127)
  }
  if (!mon.fleeing && fleemsg && g.canSeeMonster(mon)) {
    g.pline(`${g.monName(mon, true)} turns to flee.`)
  }
  mon.fleeing = true
}

/** uhitm.c passive(): the defender's AT_NONE attack */
/**
 * uhitm.c passive(): the monster's passive defense after the hero's attack.
 * `weapon` is what hit it (null bare-handed); `aatyp` the attack type.
 */
function passive(g: GameEngine, mon: GameMonster, mhit: boolean, malive: boolean, weapon: ItemInstance | null, aatyp: number): void {
  const m = mon.monsterClass
  const att = m.attacks.find(a => a.attackType === AT.AT_NONE)
  if (!att) return
  const h = g.w.hero
  let tmp = 0
  if (att.diceNumber) tmp = g.rng.dice(att.diceNumber, att.diceSides)
  else if (att.diceSides) tmp = g.rng.dice(mon.level + 1, att.diceSides)
  const possessive = `${g.monName(mon)}'s`
  const handHit = aatyp === AT.AT_WEAP || aatyp === AT.AT_CLAW || aatyp === AT.AT_MAGC || aatyp === AT.AT_TUCH
  const boots = h.inv.getEquipped(EquipmentSlot.BOOTS)
  // erosion of what touched it: the weapon, or the boots that kicked it
  const touched = (type: Erode, chance: boolean) => {
    if (!mhit || !weapon) return
    if (aatyp === AT.AT_KICK) {
      if (boots && chance) erodeObj(g, boots, null, type, EF_GREASE | EF_VERBOSE)
    } else if (handHit) passiveObj(g, mon, weapon, att.damageType)
  }
  // these affect you even if it just died
  switch (att.damageType) {
    case AD.AD_FIRE:
      if (!mon.mcan) touched(Erode.BURN, !g.rng.rn2(6))
      break
    case AD.AD_ACID:
      if (mhit && g.rng.rn2(2)) {
        g.pline(g.heroBlind() ? 'You are splashed!' : `You are splashed by ${possessive} acid!`)
        if (!g.hasIntrinsic('acid_resistance')) g.losehp(tmp, `${m.name}`, 'killed by a')
        if (!g.rng.rn2(30)) erodeArmor(g, 'hero', Erode.CORRODE)
      }
      touched(Erode.CORRODE, !g.rng.rn2(6))
      g.exercise('strength', false)
      break
    case AD.AD_STON:
      // attk_protection(): gloves protect hands, boots feet, a helmet the head
      if (mhit) {
        const protectedBy = aatyp === AT.AT_KICK ? !!boots : aatyp === AT.AT_BUTT ? !!h.inv.getEquipped(EquipmentSlot.HELMET)
          : aatyp === AT.AT_BITE || aatyp === AT.AT_TENT || aatyp === AT.AT_ENGL || aatyp === AT.AT_HUGS ? false
            : !!weapon || !!h.inv.getEquipped(EquipmentSlot.GLOVES)
        if (!protectedBy && !g.hasIntrinsic('stone_resistance')) {
          if (!weapon && aatyp === AT.AT_WEAP) g.pline(`You touch ${g.monName(mon)} with your bare hands.`)
          g.pline('You turn to stone...')
          g.done('stoning', `turned to stone by touching ${/^[aeiou]/i.test(m.name) ? 'an' : 'a'} ${m.name}`)
          return
        }
      }
      break
    case AD.AD_RUST:
      if (!mon.mcan) touched(Erode.RUST, true)
      break
    case AD.AD_CORR:
      if (!mon.mcan) touched(Erode.CORRODE, true)
      break
    case AD.AD_MAGM:
      // the wrath of the gods for attacking the Oracle
      if (g.hasIntrinsic('magic_resistance')) g.pline('A hail of magic missiles narrowly misses you!')
      else {
        g.pline('You are hit by magic missiles appearing from thin air!')
        g.losehp(tmp, m.name, 'killed by a')
      }
      break
    case AD.AD_ENCH:
      // a disenchanter drains what touched it
      if (mhit && !(aatyp === AT.AT_KICK && !weapon) && aatyp !== AT.AT_BITE && aatyp !== AT.AT_BUTT && !(aatyp >= AT.AT_STNG && aatyp < AT.AT_WEAP)) {
        const target = weapon ?? (h.inv.twoweap && h.inv.swapWeapon && !g.rng.rn2(2) ? h.inv.swapWeapon : h.inv.weapon) ?? h.inv.getEquipped(EquipmentSlot.GLOVES)
        if (target) passiveObj(g, mon, target, AD.AD_ENCH)
      }
      break
  }
  // these only if it still lives
  if (!malive || mon.mcan || !g.rng.rn2(3)) return
  const near = Math.max(Math.abs(mon.position.x - g.heroPos.x), Math.abs(mon.position.y - g.heroPos.y)) <= 1
  switch (att.damageType) {
    case AD.AD_PLYS:
      if (m.name === 'floating eye') {
        if (!g.canSeeMonster(mon)) return
        if (mon.mcansee !== false) {
          if (g.hasIntrinsic('reflection')) {
            g.pline(`${g.monName(mon, true)}'s gaze is reflected by your ${h.inv.getEquipped(EquipmentSlot.SHIELD)?.otyp === ObjectType.SHIELD_OF_REFLECTION ? 'shield' : 'medallion'}.`)
          } else if (g.hallucinating() && g.rng.rn2(4)) {
            g.pline(`${g.monName(mon, true)} looks ${g.rng.rn2(2) ? '' : 'rather '}${g.rng.rn2(2) ? 'numb' : 'stupefied'}.`)
          } else if (g.hasIntrinsic('free_action')) {
            g.pline(`You momentarily stiffen under ${possessive} gaze!`)
          } else {
            g.pline(`You are frozen by ${possessive} gaze!`)
            const turns = h.player.attributes.wisdom > 12 || g.rng.rn2(4) ? tmp : 127
            g.makeHelpless(turns, 'frozen by a monster\'s gaze', 'You can move again.')
          }
        } else {
          g.pline(`The blind ${m.name} cannot defend itself.`)
          if (!g.rng.rn2(500)) g.w.hero.luck = Math.max(-10, g.w.hero.luck - 1)
        }
      } else if (g.hasIntrinsic('free_action')) {
        g.pline('You momentarily stiffen.')
      } else {
        // gelatinous cube
        g.pline(`You are frozen by ${g.monName(mon)}!`)
        g.makeHelpless(tmp, 'frozen by a monster', 'You can move again.')
        g.exercise('dexterity', false)
      }
      return
    case AD.AD_COLD:
      // brown mold, blue jelly
      if (!near) return
      if (g.hasIntrinsic('cold_resistance')) {
        g.pline('You feel a mild chill.')
        g.ugolemeffects(AD.AD_COLD, tmp)
        return
      }
      g.pline('You are suddenly very cold!')
      g.losehp(tmp, m.name, 'killed by a')
      // it grows stronger with your heat, and at a point divides
      mon.currentHP += Math.floor(tmp / 2)
      if (mon.maxHP < mon.currentHP) mon.maxHP = mon.currentHP
      if (mon.maxHP > (mon.level + 1) * 8) splitMon(g, mon)
      return
    case AD.AD_STUN:
      // yellow mold
      if (!h.timeouts.stun) {
        g.pline('You stagger...')
        h.timeouts.stun = tmp
      }
      return
    case AD.AD_FIRE:
      if (!near) return
      if (g.hasIntrinsic('fire_resistance')) {
        g.pline('You feel mildly warm.')
        g.ugolemeffects(AD.AD_FIRE, tmp)
        return
      }
      g.pline('You are suddenly very hot!')
      g.losehp(tmp, m.name, 'killed by a')
      return
    case AD.AD_ELEC:
      if (g.hasIntrinsic('shock_resistance')) {
        g.pline('You feel a mild tingle.')
        g.ugolemeffects(AD.AD_ELEC, tmp)
        return
      }
      g.pline('You are jolted with electricity!')
      g.losehp(tmp, m.name, 'killed by a')
      return
  }
}

/** makemon.c clone_mon() via mon.c split_mon(): a monster divides */
function splitMon(g: GameEngine, mon: GameMonster): void {
  if (mon.currentHP <= 1) return
  const spot = g.nearbyFree(mon.position)
  if (!spot || mon.mndx === undefined) return
  const clone = makemon(g.rng, mon.mndx, spot.x, spot.y, g.level, g.heroForMonsters(), g.w.turn, { noInventory: true })
  if (!clone) return
  clone.maxHP = mon.maxHP
  clone.currentHP = Math.floor(mon.currentHP / 2)
  mon.currentHP -= clone.currentHP
  clone.disposition = mon.disposition
  if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} multiplies!`)
  g.updateVision()
}

/* ------------------------------------------------------------------ */
/* Monster attacks the hero                                            */
/* ------------------------------------------------------------------ */

/**
 * mhitu.c mattacku(): all of a monster's attacks for one move.
 * Returns true if the monster died (e.g. it exploded).
 */
export function mattacku(g: GameEngine, mon: GameMonster): boolean {
  if (g.w.hero.uinvulnerable) {
    // monsters won't attack you
    const dx = Math.abs(mon.position.x - g.heroPos.x), dy = Math.abs(mon.position.y - g.heroPos.y)
    if (dx <= 1 && dy <= 1) {
      if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} starts to attack you, but pulls back.`)
      else g.pline('You feel something move nearby.')
    }
    return false
  }
  const h = g.w.hero
  // swallowed: only the engulfer can reach the hero, and only by engulfing
  if (h.uswallow && mon.id !== h.ustuck) return false
  // a hidden or mimicking hero is discovered instead
  if ((h.uundetected || h.umimic) && Poly.attackedWhileHidden(g, mon)) return false
  // mhitu.c: a monster hiding under something comes out instead of attacking
  if (mon.mundetected && !h.uswallow && Math.max(Math.abs(mon.position.x - g.heroPos.x), Math.abs(mon.position.y - g.heroPos.y)) <= 1) {
    g.revealHidden(mon, 'attacked')
    return false
  }
  // your steed won't attack you; others may go for it instead
  if (h.usteed) {
    const r = Steed.attacksSteed(g, mon, (a, d) => {
      const res = MonFight.mattackm(g, a, d)
      return res & MonFight.MM_AGR_DIED ? 'agrdied' : res & MonFight.MM_DEF_DIED ? 'defdied' : 'ok'
    })
    if (r !== null) return r
  }
  const tmpBase = monsterToHit(g.rng, g.heroAC(), mon.level, h.helpless > 0)
  const sum: boolean[] = []
  // where the monster thinks you are: invisibility and displacement fool it
  const foundyou = setApparxy(g, mon)
  const range2 = Math.max(Math.abs(mon.position.x - mon.mux!), Math.abs(mon.position.y - mon.muy!)) > 1
  let skipnonmagc = false
  g.stopOccupation()
  if (Math.max(Math.abs(mon.position.x - g.heroPos.x), Math.abs(mon.position.y - g.heroPos.y)) <= 1) Poly.wereAttacks(g, mon)
  for (let i = 0; i < mon.monsterClass.attacks.length; i++) {
    if (g.isGameOver()) break
    // getmattk(): a second disease attack becomes a stun, an engulfer that can't re-engulf hits, ...
    const mattk = MonFight.getmattk(g, mon, 'hero', i, sum.map(b => (b ? 1 : 0)))
    sum[i] = false
    if (h.uswallow && mattk.attackType !== AT.AT_ENGL) continue
    if (skipnonmagc && mattk.attackType !== AT.AT_MAGC) continue
    switch (mattk.attackType) {
      case AT.AT_CLAW:
      case AT.AT_KICK:
      case AT.AT_BITE:
      case AT.AT_STNG:
      case AT.AT_TUCH:
      case AT.AT_BUTT:
      case AT.AT_TENT:
      case AT.AT_WEAP: {
        // wield a weapon first if it has one (weapon_check NEED_HTH_WEAPON)
        if (mattk.attackType === AT.AT_WEAP && !wieldedWeapon(mon) && monWieldItem(g, mon)) return false
        if (range2) break
        if (!foundyou) {
          wildmiss(g, mon, mattk)
          skipnonmagc = true
          break
        }
        const j = g.rng.rnd(20 + i)
        if (tmpBase > j) {
          attackOver = false
          sum[i] = hitmu(g, mon, mattk)
          if (attackOver) return mon.currentHP <= 0
        }
        else missmu(g, mon, tmpBase === j)
        break
      }
      case AT.AT_HUGS:
        // automatic if the previous two attacks hit
        if ((!range2 && i >= 2 && sum[i - 1] && sum[i - 2]) || h.ustuck === mon.id) sum[i] = hitmu(g, mon, mattk)
        break
      case AT.AT_ENGL: {
        if (range2) break
        if (!foundyou && !h.uswallow) {
          if (isAnimal(mon)) g.pline(`${g.monName(mon, true)} gulps some air!`)
          else if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} lunges forward and recoils!`)
          else g.pline(`You hear a ${mon.monsterClass.symbol === 'v' || mon.monsterClass.symbol === 'E' ? 'rushing noise' : 'splat'} nearby.`)
          break
        }
        const j = g.rng.rnd(20 + i)
        if (h.uswallow || tmpBase > j) sum[i] = gulpmu(g, mon, mattk)
        else missmu(g, mon, tmpBase === j)
        break
      }
      case AT.AT_EXPL:
        if (range2) break
        // explmu(): explodes when adjacent, dying in the process
        if (!foundyou) {
          g.pline(`${g.monName(mon, true)} explodes at a spot in ${g.level.at(mon.mux!, mon.muy!).typ === Terrain.WATER ? 'empty water' : 'thin air'}!`)
          g.killMonster(mon, false)
          return true
        }
        g.pline(`${g.monName(mon, true)} explodes!`)
        applyDamageType(g, mon, mattk, g.rng.dice(mattk.diceNumber, mattk.diceSides))
        g.killMonster(mon, false)
        return true
      case AT.AT_MAGC:
        if (range2) break
        sum[i] = MonsterSpells.castmu(g, mon, mattk, true, foundyou)
        break
      case AT.AT_GAZE:
        sum[i] = gazemu(g, mon, mattk)
        break
      // ranged-only attacks (breath, spit, gaze) and passive defenses do
      // nothing at melee range here
      default:
        break
    }
    if (mon.currentHP <= 0) return true
  }
  return false
}

/** monmove.c set_apparxy(): decide where the monster thinks the hero is; true if right */
export function setApparxy(g: GameEngine, mon: GameMonster): boolean {
  const h = g.w.hero
  const { x: ux, y: uy } = g.heroPos
  const found = () => { mon.mux = ux; mon.muy = uy; return true }
  if (mon.mtame || h.ustuck === mon.id) return found()
  // monsters which know where you are don't suddenly forget, if you haven't moved away
  if (mon.mux === ux && mon.muy === uy) return found()
  const notseen = mon.mcansee === false || (g.hasIntrinsic('invisible') && !(mon.monsterClass.flags1 & MonsterFlags1.M1_SEE_INVIS))
  const mx0 = mon.mux ?? mon.position.x
  const my0 = mon.muy ?? mon.position.y
  let disp: number
  if (notseen || h.uinwater) {
    // xorns can smell gold
    const gold = h.inv.getItems().some(o => o.otyp === ObjectType.GOLD_PIECE)
    disp = mon.monsterClass.name === 'xorn' && gold && !h.uinwater ? 0 : 1
  } else if (g.hasIntrinsic('displaced')) disp = g.clearPath(ux, uy, mx0, my0) ? 2 : 1
  else disp = 0
  if (!disp) return found()
  // without something like this, invisibility and displacement are too powerful
  const gotu = notseen ? !g.rng.rn2(3) : g.hasIntrinsic('displaced') ? !g.rng.rn2(4) : false
  if (gotu) return found()
  const L = g.level
  const wallwalk = (mon.monsterClass.flags1 & MonsterFlags1.M1_WALLWALK) !== 0
  for (let tries = 0; tries < 200; tries++) {
    const mx = ux - disp + g.rng.rn2(2 * disp + 1)
    const my = uy - disp + g.rng.rn2(2 * disp + 1)
    if (!L.isOk(mx, my)) continue
    if (disp !== 2 && mx === mon.position.x && my === mon.position.y) continue
    if ((mx !== ux || my !== uy) && !wallwalk && !L.isPassable(mx, my)) continue
    if (!g.clearPath(ux, uy, mx, my)) continue
    mon.mux = mx
    mon.muy = my
    return mx === ux && my === uy
  }
  return found()
}

/** mhitu.c wildmiss(): an attack at where the monster thinks you are */
function wildmiss(g: GameEngine, mon: GameMonster, mattk: MonsterAttack): void {
  if (!g.cansee(mon.position.x, mon.position.y)) return
  const name = g.monName(mon, true)
  if (mon.mcansee === false || (g.hasIntrinsic('invisible') && !(mon.monsterClass.flags1 & MonsterFlags1.M1_SEE_INVIS))) {
    const a = mattk.attackType
    const swings = a === AT.AT_BITE ? 'snaps' : a === AT.AT_KICK ? 'kicks' : a === AT.AT_STNG || a === AT.AT_BUTT || nolimbs(mon.monsterClass) ? 'lunges' : 'swings'
    switch (g.rng.rn2(3)) {
      case 0: g.pline(`${name} ${swings} wildly and misses!`); break
      case 1: g.pline(`${name} attacks a spot beside you.`); break
      default: g.pline(`${name} strikes at ${g.level.at(mon.mux!, mon.muy!).typ === Terrain.WATER ? 'empty water' : 'thin air'}!`)
    }
  } else if (g.hasIntrinsic('displaced')) {
    g.pline(`${name} strikes at your ${g.hasIntrinsic('invisible') ? 'invisible ' : ''}displaced image and misses you!`)
  } else if (g.w.hero.uinwater) {
    g.pline(`${name} swings wildly and misses!`)
  }
}

function missmu(g: GameEngine, mon: GameMonster, nearmiss: boolean): void {
  if (!g.canSeeMonster(mon)) g.pline('It misses.')
  else g.pline(`${g.monName(mon, true)} ${nearmiss ? 'just misses!' : 'misses.'}`)
}

const isAnimal = (mon: GameMonster) => (mon.monsterClass.flags1 & MonsterFlags1.M1_ANIMAL) !== 0

/** mhitu.c gulpmu(): engulfed, and digested or worse */
function gulpmu(g: GameEngine, mon: GameMonster, mattk: MonsterAttack): boolean {
  const h = g.w.hero
  const L = g.level
  let tmp = g.rng.dice(mattk.diceNumber, mattk.diceSides)
  if (!h.uswallow) {
    const t = L.trapAt(g.heroPos.x, g.heroPos.y)
    if (t && (t.ttyp === TrapType.PIT || t.ttyp === TrapType.SPIKED_PIT) && L.boulderAt(g.heroPos.x, g.heroPos.y)) return false
    // the engulfer moves onto the hero
    if (h.usteed) {
      g.pline(`${g.monName(mon, true)} lunges forward and plucks you off ${g.monName(Steed.steedOf(g)!)}!`)
      Steed.dismountSteed(g, 'engulfed')
    } else g.pline(`${g.monName(mon, true)} engulfs you!`)
    monsterManager.moveMonster(mon.id, { x: g.heroPos.x, y: g.heroPos.y, z: g.z })
    mon.mtrapped = false
    h.ustuck = mon.id
    g.stopOccupation()
    if (h.utrap) {
      g.pline(`You are released from the ${h.utraptype === 'web' ? 'web' : 'trap'}!`)
      h.utrap = 0
      h.utraptype = ''
    }
    h.uswallow = true
    let timTmp: number
    if (mattk.damageType === AD.AD_DGST) {
      timTmp = 25 - mon.level
      if (timTmp > 0) timTmp = Math.floor(g.rng.rnd(timTmp) / 2)
      else if (timTmp < 0) timTmp = -Math.floor(g.rng.rnd(-timTmp) / 2)
      timTmp += -g.heroAC() + 10 + (Math.floor(h.player.attributes.constitution / 3) - 1)
    } else timTmp = g.rng.rnd(mon.level + 5)
    h.uswldtim = Math.max(2, timTmp)
    for (const o of h.inv.getItems()) if (o.lamplit && o.otyp !== ObjectType.MAGIC_LAMP) o.lamplit = false
    g.updateVision()
  }
  if (h.ustuck !== mon.id) return false
  if ((h.uswldtim ?? 0) > 0) h.uswldtim!--
  const name = g.monName(mon, true)
  switch (mattk.damageType) {
    case AD.AD_DGST:
      if (g.hasIntrinsic('slow_digestion')) {
        h.uswldtim = 0
        tmp = 0
      } else if (h.uswldtim === 0) {
        g.pline(`${name} totally digests you!`)
        tmp = h.upolyd !== undefined ? h.mh ?? 0 : h.player.hitPoints
      } else g.pline(`${name}${h.uswldtim === 2 ? ' thoroughly' : h.uswldtim === 1 ? ' utterly' : ''} digests you!`)
      break
    case AD.AD_PHYS:
      if (mon.monsterClass.name === 'fog cloud') {
        const amph = g.hasIntrinsic('amphibious')
        g.pline(`You are laden with moisture and ${amph ? 'feel comforted.' : 'can barely breathe!'}`)
        if (amph) tmp = 0
      } else g.pline('You are pummeled with debris!')
      break
    case AD.AD_ACID:
      if (g.hasIntrinsic('acid_resistance')) {
        g.pline('You are covered with a seemingly harmless goo.')
        tmp = 0
      } else g.pline('You are covered in slime!  It burns!')
      break
    case AD.AD_BLND:
      if (!g.hasIntrinsic('blind_resistance')) {
        if (!h.timeouts.blind) g.pline("You can't see in here!")
        h.timeouts.blind = Math.max(h.timeouts.blind + 1, tmp)
      }
      tmp = 0
      break
    case AD.AD_ELEC:
      if (!mon.mcan && g.rng.rn2(2)) {
        g.pline('The air around you crackles with electricity.')
        if (g.hasIntrinsic('shock_resistance')) {
          g.pline('You seem unhurt.')
          tmp = 0
        }
      } else tmp = 0
      break
    case AD.AD_COLD:
      if (!mon.mcan && g.rng.rn2(2)) {
        if (g.hasIntrinsic('cold_resistance')) {
          g.pline('You feel mildly chilly.')
          tmp = 0
        } else g.pline('You are freezing to death!')
      } else tmp = 0
      break
    case AD.AD_FIRE:
      if (!mon.mcan && g.rng.rn2(2)) {
        if (g.hasIntrinsic('fire_resistance')) {
          g.pline('You feel mildly hot.')
          tmp = 0
        } else g.pline('You are burning to a crisp!')
      } else tmp = 0
      break
    case AD.AD_DISE:
      if (!diseasemu(g, mon.monsterClass.name)) tmp = 0
      break
    case AD.AD_DREN:
      if (!mon.mcan && g.rng.rn2(4)) h.player.energy = Math.max(0, h.player.energy - tmp)
      tmp = 0
      break
    default:
      tmp = 0
  }
  const killer = mon.monsterClass.name
  if (tmp > 0) {
    g.stopOccupation()
    g.losehp(tmp, killer, 'killed by a')
  }
  if (!h.uswallow || g.isGameOver()) return true
  if (!h.uswldtim || (Poly.heroForm(g)?.size ?? 0) >= 4 /* MZ_HUGE */) {
    g.pline(`You get ${isAnimal(mon) ? 'regurgitated' : 'expelled'}!`)
    if (isAnimal(mon) || (mattk.damageType === AD.AD_DGST && g.hasIntrinsic('slow_digestion'))) g.pline(`Obviously ${g.monName(mon)} doesn't like your taste.`)
    expels(g, mon)
  }
  return true
}

/** mhitu.c expels(): the engulfer lets go and moves next to the hero */
export function expels(g: GameEngine, mon: GameMonster): void {
  const h = g.w.hero
  h.uswallow = false
  h.ustuck = undefined
  h.uswldtim = 0
  const spot = g.nearbyFree(g.heroPos)
  if (spot) monsterManager.moveMonster(mon.id, { x: spot.x, y: spot.y, z: g.z })
  g.updateVision()
  g.spoteffects(true)
}

/** the engulfer died or vanished: the hero is free */
export function unstuck(g: GameEngine, mon: GameMonster): void {
  const h = g.w.hero
  if (h.ustuck !== mon.id) return
  h.uswallow = false
  h.ustuck = undefined
  h.uswldtim = 0
  g.updateVision()
}

/** set when a theft or seduction ends the monster's attacks (hitmu returns 3) */
let attackOver = false

/** mhitu.c AD_SITM/AD_SEDU: nymphs and monkeys steal */
function stealAttack(g: GameEngine, mon: GameMonster, form: MonsterClassData | null | undefined): void {
  const Mon = g.monName(mon, true)
  const animal = isAnimal(mon)
  if (animal) {
    if (mon.mcan) return
  } else if (form && form.attacks.some(a => a.damageType === AD.AD_SEDU || a.damageType === AD.AD_SSEX)) {
    g.pline(`${Mon} ${g.w.hero.timeouts.deaf ? "says something but you can't hear it" : (mon.minvent ?? []).length ? 'brags about the goods some dungeon explorer provided' : 'makes some remarks about how difficult theft is lately'}.`)
    if (!MonFight.teleRestrict(g, mon)) g.rlocMonster(mon)
    attackOver = true
    return
  } else if (mon.mcan) {
    if (!g.heroBlind()) {
      const fem = !!g.w.hero.female
      g.pline(`${Mon.replace(/^(The|the) /, '$1 plain ')} tries to ${fem ? 'charm' : 'seduce'} you, but you seem ${fem ? 'unaffected' : 'uninterested'}.`)
    }
    if (g.rng.rn2(3)) {
      if (!MonFight.teleRestrict(g, mon)) g.rlocMonster(mon)
      attackOver = true
    }
    return
  }
  const buf = { s: '' }
  switch (Steal.steal(g, mon, buf)) {
    case -1:
      attackOver = true
      return
    case 0:
      return
    default:
      if (!animal && !MonFight.teleRestrict(g, mon)) g.rlocMonster(mon)
      if (animal && buf.s && g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} tries to run away with ${buf.s}.`)
      monflee(g, mon, 0, false)
      attackOver = true
  }
}

/** sticks(): the hero's form holds on to what it hits */
const sticks = (m: MonsterClassData) => m.attacks.some(a => a.damageType === AD.AD_STCK || a.damageType === AD.AD_WRAP || a.attackType === AT.AT_HUGS)

/** mhitu.c u_slip_free(): greased or oilskin armor; true if the monster slips off */
function uSlipFree(g: GameEngine, mon: GameMonster, mattk: MonsterAttack): boolean {
  const inv = g.w.hero.inv
  let obj = inv.getEquipped(EquipmentSlot.CLOAK) ?? inv.getEquipped(EquipmentSlot.SUIT) ?? inv.getEquipped(EquipmentSlot.SHIRT)
  if (mattk.damageType === AD.AD_DRIN) obj = inv.getEquipped(EquipmentSlot.HELMET)
  if (obj && (obj.greased || obj.otyp === ObjectType.OILSKIN_CLOAK) && (!obj.cursed || g.rng.rn2(3))) {
    const known = obj.greased || g.w.knowledge.known.has(obj.otyp)
    g.pline(`${g.monName(mon, true)} ${mattk.damageType === AD.AD_WRAP ? 'slips off of' : 'grabs you, but cannot hold onto'} your ${obj.greased ? 'greased' : 'slippery'} ${known ? xname(obj, g.w.knowledge) : 'cloak'}!`)
    if (obj.greased && !g.rng.rn2(2)) {
      g.pline('The grease wears off.')
      obj.greased = false
    }
    return true
  }
  return false
}

/** mondata.c on_fire() for the hero's form */
function onFireHero(g: GameEngine, mattk: MonsterAttack): string {
  const n = g.heroForm()?.name ?? ''
  if (['flaming sphere', 'fire vortex', 'fire elemental', 'salamander'].includes(n)) return 'already on fire'
  if (['water elemental', 'fog cloud', 'steam vortex'].includes(n)) return 'boiling'
  if (['ice vortex', 'glass golem'].includes(n)) return 'melting'
  if (['stone golem', 'clay golem', 'gold golem', 'air elemental', 'earth elemental', 'dust vortex', 'energy vortex'].includes(n)) return 'heating up'
  return mattk.attackType === AT.AT_HUGS ? 'being roasted' : 'on fire'
}

/** mhitu.c diseasemu(); false if resisted */
function diseasemu(g: GameEngine, name: string): boolean {
  if (g.hasIntrinsic('sick_resistance')) {
    g.pline('You feel a slight illness.')
    return false
  }
  // make_sick(..., SICK_NONVOMITABLE)
  const t = g.w.hero.timeouts
  const xtime = t.sick ? Math.floor(t.sick / 3) + 1 : g.rng.rn1(g.w.hero.player.attributes.constitution, 20)
  if (!t.sick) g.pline('You feel deathly sick.')
  else g.pline(`You feel ${xtime <= Math.floor(t.sick / 2) ? 'much' : 'even'} worse.`)
  t.sick = xtime
  t.sickFrom = name
  t.sickVomitable = false
  return true
}

/** trap.c drain_en(): lose magical energy */
export function drainEn(g: GameEngine, nIn: number): void {
  const p = g.w.hero.player
  let n = nIn
  if (!p.maxEnergy) {
    g.pline('You feel momentarily lethargic.')
    return
  }
  // throttle further loss a bit when there's not much left to lose
  if (n > p.maxEnergy || n > p.level) n = g.rng.rnd(n)
  g.pline(`You feel your magical energy drain away${n > p.energy ? '!' : '.'}`)
  p.energy -= n
  if (p.energy < 0) {
    p.maxEnergy = Math.max(0, p.maxEnergy - g.rng.rnd(-p.energy))
    p.energy = 0
  }
}

/** sit.c attrcurse(): lose an intrinsic (a gremlin at night) */
export function attrcurse(g: GameEngine): void {
  const h = g.w.hero
  const steps: Array<[string, string]> = [
    ['fire_resistance', 'You feel warmer.'], ['teleportitis', 'You feel less jumpy.'], ['poison_resistance', 'You feel a little sick!'],
    ['telepathy', 'Your senses fail!'], ['cold_resistance', 'You feel cooler.'], ['invisible', 'You feel paranoid.'],
    ['see_invisible', g.hallucinating() ? 'You tawt you taw a puttie tat!' : 'You thought you saw something!'], ['speed', 'You feel slower.'],
    ['stealth', 'You feel clumsy.'], ['protection', 'You feel vulnerable.'], ['aggravate_monster', 'You feel less attractive.']
  ]
  for (let i = g.rng.rnd(11) - 1; i < steps.length; i++) {
    const [name, msg] = steps[i]
    if (!h.player.intrinsics.has(name)) continue
    h.player.intrinsics.delete(name)
    h.experIntrinsics = (h.experIntrinsics ?? []).filter(n => n !== name)
    g.pline(msg)
    g.updateVision()
    return
  }
}

/** mhitu.c hitmu() */
function hitmu(g: GameEngine, mon: GameMonster, mattk: MonsterAttack, engulf = false): boolean {
  const theft = [AD.AD_SITM, AD.AD_SEDU, AD.AD_SSEX].includes(mattk.damageType) && !isAnimal(mon)
  if (!engulf && !theft) {
    if (!g.canSeeMonster(mon)) g.pline(`It ${hitVerb(mattk.attackType)}`)
    else if (mattk.attackType === AT.AT_TENT) g.pline(`${g.monName(mon, true)}'s tentacles suck you!`)
    else if (mattk.attackType !== AT.AT_TUCH || mattk.damageType !== AD.AD_HEAL) {
      g.pline(`${g.monName(mon, true)} ${hitVerb(mattk.attackType)}`)
    }
  }
  let dmg = mattk.diceNumber || mattk.diceSides ? g.rng.dice(mattk.diceNumber, mattk.diceSides) : 0
  // a wielded weapon adds its damage (hitmu AT_WEAP: dmgval)
  const wep = mattk.attackType === AT.AT_WEAP ? wieldedWeapon(mon) : undefined
  if (wep) dmg += Math.max(1, dmgval(g.rng, wep, HUMAN_PM))
  if (wep?.oartifact) {
    dmg = monArtifactHit(g, wep, mon, dmg, g.rng.rnd(20))
    if (!dmg) return true
  }
  applyDamageType(g, mon, mattk, dmg)
  return true
}

function applyDamageType(g: GameEngine, mon: GameMonster, mattk: MonsterAttack, dmgIn: number): void {
  const h = g.w.hero
  const m = mon.monsterClass
  const killer = m.name
  let dmg = dmgIn
  // magic cancellation: the MC of worn armor can stop the special effect
  const armpro = MonFight.magicNegation(g, 'hero')
  const uncancelled = !mon.mcan && g.rng.rn2(10) >= 3 * armpro
  const form = g.heroForm()
  const Mon = () => g.monName(mon, true)
  switch (mattk.damageType) {
    case AD.AD_PHYS:
      if (mattk.attackType === AT.AT_HUGS && !(form && sticks(form))) {
        if (!h.ustuck && g.rng.rn2(2)) {
          if (uSlipFree(g, mon, mattk)) dmg = 0
          else {
            h.ustuck = mon.id
            g.pline(`${Mon()} grabs you!`)
          }
        } else if (h.ustuck === mon.id) {
          g.exercise('strength', false)
          g.pline(`You are being ${m.name === 'rope golem' ? 'choked' : 'crushed'}.`)
        }
      }
      break
    case AD.AD_FIRE: {
      if (!uncancelled) { dmg = 0; break }
      g.pline(`You're ${onFireHero(g, mattk)}!`)
      if (form && Poly.completelyBurns(form)) {
        // paper and straw golems
        g.pline('You go up in flames!')
        Poly.rehumanize(g)
        dmg = 0
        break
      } else if (g.hasIntrinsic('fire_resistance')) {
        g.pline("The fire doesn't feel hot!")
        dmg = 0
      }
      if (mon.level > g.rng.rn2(20)) destroyItem(g, ObjectClass.SCROLL_CLASS, AD.AD_FIRE)
      if (mon.level > g.rng.rn2(20)) destroyItem(g, ObjectClass.POTION_CLASS, AD.AD_FIRE)
      if (mon.level > g.rng.rn2(25)) destroyItem(g, ObjectClass.SPBOOK_CLASS, AD.AD_FIRE)
      g.burnAwaySlime()
      break
    }
    case AD.AD_DISE:
      if (!diseasemu(g, m.name)) dmg = 0
      break
    case AD.AD_DRIN: {
      if (form && (form.flags1 & MonsterFlags1.M1_NOHEAD)) {
        g.pline("You don't seem harmed.")
        break
      }
      if (uSlipFree(g, mon, mattk)) break
      const helm = h.inv.getEquipped(EquipmentSlot.HELMET)
      if (helm && g.rng.rn2(8)) {
        const metal = objDef(helm.otyp).material >= ObjectMaterial.IRON && objDef(helm.otyp).material <= ObjectMaterial.MITHRIL
        g.pline(`Your ${metal && helm.otyp !== ObjectType.HELM_OF_BRILLIANCE ? 'helm' : 'hat'} blocks the attack to your head.`)
        break
      }
      // negative AC doesn't reduce this damage
      if (g.hasIntrinsic('half_physical_damage')) dmg = Math.floor((dmg + 1) / 2)
      g.losehp(dmg, killer, (m.flags2 & MonsterFlags2.M2_PNAME) ? 'killed by' : 'killed by a')
      dmg = 0
      if (g.isGameOver()) break
      if (!helm || helm.otyp !== ObjectType.DUNCE_CAP) {
        // eat_brains(): the monster eats the hero's brain
        g.pline('Your brain is eaten!')
        if (h.player.attributes.intelligence <= 3) {
          g.pline('Your last thought fades away.')
          g.done('died', 'brainlessness')
          if (g.isGameOver()) break
          h.player.attributes.intelligence = 5
          g.pline('You feel like a scarecrow.')
        }
        if (mon.mtame && mon.edog && !mon.isminion) {
          mon.edog.hungrytime += g.rng.rnd(60)
          mon.confusedTimer = 0
        }
        g.exercise('wisdom', false)
      }
      if (helm?.otyp === ObjectType.DUNCE_CAP) g.pline('Your cap constricts briefly, then relaxes again.')
      else g.adjAttrib('intelligence', -g.rng.rnd(2), false)
      forgetLevels(g, 25)
      forgetObjects(g, 25)
      break
    }
    case AD.AD_LEGS: {
      const side = g.rng.rn2(2) ? 'right' : 'left'
      const boots = h.inv.getEquipped(EquipmentSlot.BOOTS)
      if ((h.usteed || Traps.Levitation(g) || g.hasIntrinsic('flying')) && !(m.flags1 & MonsterFlags1.M1_FLY)) {
        g.pline(`${Mon()} tries to reach your ${side} leg!`)
        dmg = 0
      } else if (mon.mcan) {
        g.pline(`${Mon()} nuzzles against your ${side} leg!`)
        dmg = 0
      } else {
        if (boots) {
          if (g.rng.rn2(2) && (boots.otyp === ObjectType.LOW_BOOTS || boots.otyp === ObjectType.IRON_SHOES)) g.pline(`${Mon()} pricks the exposed part of your ${side} leg!`)
          else if (!g.rng.rn2(5)) g.pline(`${Mon()} pricks through your ${side} boot!`)
          else {
            g.pline(`${Mon()} scratches your ${side} boot!`)
            dmg = 0
            break
          }
        } else g.pline(`${Mon()} pricks your ${side} leg!`)
        // set_wounded_legs()
        h.timeouts.woundedLegs = g.rng.rnd(Math.max(1, 60 - h.player.attributes.dexterity))
        g.exercise('strength', false)
        g.exercise('dexterity', false)
      }
      break
    }
    case AD.AD_STCK:
      if (uncancelled && !h.ustuck && !(form && sticks(form))) h.ustuck = mon.id
      break
    case AD.AD_WRAP:
      if ((!mon.mcan || h.ustuck === mon.id) && !(form && sticks(form))) {
        if (!h.ustuck && !g.rng.rn2(10)) {
          if (uSlipFree(g, mon, mattk)) dmg = 0
          else {
            g.pline(`${Mon()} swings itself around you!`)
            h.ustuck = mon.id
          }
        } else if (h.ustuck === mon.id) {
          const { x: mx, y: my } = mon.position
          if (g.level.isPoolAt(mx, my) && !g.hasIntrinsic('swimming') && !g.hasIntrinsic('amphibious')) {
            const typ = g.level.at(mx, my).typ
            const moat = typ !== Terrain.POOL && typ !== Terrain.WATER && g.level.special !== 'medusa' && g.level.special !== 'water'
            g.pline(`${Mon()} drowns you...`)
            g.done('drowning', `drowned in ${moat ? 'a moat' : 'a pool of water'} by ${/^[aeiou]/i.test(m.name) ? 'an' : 'a'} ${m.name}`)
          } else if (mattk.attackType === AT.AT_HUGS) g.pline('You are being crushed.')
        } else {
          dmg = 0
          g.pline(`${Mon()} brushes against your leg.`)
        }
      } else dmg = 0
      break
    case AD.AD_CURS:
      if (!night() && m.name === 'gremlin') break
      if (!mon.mcan && !g.rng.rn2(10)) {
        if (!h.timeouts.deaf) g.pline(g.heroBlind() ? 'You hear laughter.' : `${Mon()} chuckles.`)
        if (form?.name === 'clay golem') {
          g.pline('Some writing vanishes from your head!')
          Poly.rehumanize(g)
          break
        }
        attrcurse(g)
      }
      break
    case AD.AD_ENCH:
      // uncancelled is sufficient enough; please don't make this attack less frequent
      if (uncancelled) {
        let obj: ItemInstance | null | undefined = someArmor(g)
        if (!obj) {
          obj = [null, h.inv.getEquipped(EquipmentSlot.RIGHT_RING), h.inv.getEquipped(EquipmentSlot.LEFT_RING), h.inv.getEquipped(EquipmentSlot.AMULET),
            h.blindfolded !== undefined ? h.inv.findById(h.blindfolded) : undefined][g.rng.rn2(5)]
        }
        if (obj && drainItem(g, obj)) g.pline(`Your ${xname(obj, g.w.knowledge)} ${obj.quan > 1 ? 'seem' : 'seems'} less effective.`)
      }
      break
    case AD.AD_SLIM: {
      if (!uncancelled) break
      if (form && Poly.flaming(form)) {
        g.pline('The slime burns away!')
        dmg = 0
      } else if (g.hasIntrinsic('unchanging') || form?.symbol === ' ' || form?.name === 'green slime') {
        g.pline('You are unaffected.')
        dmg = 0
      } else if (!h.timeouts.slimed) {
        g.pline("You don't feel very well.")
        g.makeSlimed(10, null, `turned into slime by ${/^[aeiou]/i.test(m.name) ? 'an' : 'a'} ${m.name}`)
      } else g.pline('Yuck!')
      break
    }
    case AD.AD_COLD:
      if (!uncancelled) { dmg = 0; break }
      g.pline("You're covered in frost!")
      if (g.hasIntrinsic('cold_resistance')) {
        g.pline("The frost doesn't seem cold!")
        dmg = 0
      }
      if (mon.level > g.rng.rn2(20)) destroyItem(g, ObjectClass.POTION_CLASS, AD.AD_COLD)
      break
    case AD.AD_ELEC:
      if (!uncancelled) { dmg = 0; break }
      g.pline('You get zapped!')
      if (g.hasIntrinsic('shock_resistance')) {
        g.pline("The zap doesn't shock you!")
        dmg = 0
      }
      if (mon.level > g.rng.rn2(20)) destroyItem(g, ObjectClass.WAND_CLASS, AD.AD_ELEC)
      if (mon.level > g.rng.rn2(20)) destroyItem(g, ObjectClass.RING_CLASS, AD.AD_ELEC)
      break
    case AD.AD_HALU: {
      // explmu(): the black light's kaleidoscopic blast
      const immune = g.heroBlind() || (!!form && (form.name === 'black light' || form.name === 'violet fungus'))
      if (!immune) {
        if (!g.hallucinating()) g.pline('You are caught in a blast of kaleidoscopic light!')
        const was = g.hallucinating()
        g.makeHallucinated((h.timeouts.hallu ?? 0) + dmg, false)
        g.pline(`You ${!was && g.hallucinating() ? 'are freaked out' : 'seem unaffected'}.`)
      }
      dmg = 0
      break
    }
    case AD.AD_DETH: {
      // the touch of Death
      g.pline(`${g.monName(mon, true)} reaches out with its deadly touch.`)
      if (g.heroIsUndead()) {
        g.pline('Was that the touch of death?')
        break
      }
      const r = g.rng.rn2(20)
      if (r >= 17 && !g.hasIntrinsic('magic_resistance')) {
        g.done('died', 'touch of death')
        dmg = 0
      } else if (r >= 5) {
        g.pline('You feel your life force draining away...')
        // some of the damage is permanent
        const p = h.player
        let permdmg = g.rng.rn2(Math.floor(dmg / 2) + 1)
        if (p.maxHitPoints > 25 * p.level) permdmg = dmg
        else if (p.maxHitPoints > 10 * p.level) permdmg += Math.floor(dmg / 2)
        else if (p.maxHitPoints > 5 * p.level) permdmg += Math.floor(dmg / 4)
        if (p.maxHitPoints - permdmg > p.level) p.maxHitPoints -= permdmg
        else if (p.maxHitPoints > p.level) p.maxHitPoints = p.level
        p.hitPoints = Math.min(p.hitPoints, p.maxHitPoints)
      } else {
        g.pline("Lucky for you, it didn't work!")
        dmg = 0
      }
      break
    }
    case AD.AD_PEST:
      g.pline(`${g.monName(mon, true)} reaches out, and you feel fever and chills.`)
      diseasemu(g, m.name)
      break
    case AD.AD_FAMN:
      g.pline(`${g.monName(mon, true)} reaches out, and your body shrivels.`)
      g.exercise('constitution', false)
      if (h.helpless === 0 || h.helplessReason !== 'fainted') {
        h.hunger -= g.rng.rn1(40, 40)
        g.newuhs(true)
      }
      break
    case AD.AD_ACID:
      if (!mon.mcan && !g.rng.rn2(3)) {
        if (g.hasIntrinsic('acid_resistance')) {
          g.pline("You're covered in acid, but it seems harmless.")
          dmg = 0
        } else {
          g.pline("You're covered in acid!  It burns!")
          g.exercise('strength', false)
        }
      } else dmg = 0
      break
    case AD.AD_DRST:
    case AD.AD_DRDX:
    case AD.AD_DRCO:
      if (uncancelled && !g.rng.rn2(8)) {
        const attr = mattk.damageType === AD.AD_DRST ? 'strength' : mattk.damageType === AD.AD_DRDX ? 'dexterity' : 'constitution'
        const who = Mon()
        g.poisoned(`${who.endsWith('s') ? `${who}'` : `${who}'s`} ${MonFight.mpoisonsSubj(mon, mattk)}`, attr, m.name, 30)
      }
      break
    case AD.AD_SLEE:
      if (uncancelled && h.helpless === 0 && !g.rng.rn2(5)) {
        if (g.hasIntrinsic('sleep_resistance')) break
        g.makeHelpless(g.rng.rnd(10), 'sleeping', 'You wake up.')
        g.pline(g.heroBlind() ? 'You are put to sleep!' : `You are put to sleep by ${g.monName(mon)}!`)
      }
      break
    case AD.AD_PLYS:
      if (uncancelled && h.helpless === 0 && !g.rng.rn2(3)) {
        if (g.hasIntrinsic('free_action')) g.pline('You momentarily stiffen.')
        else {
          g.pline(g.heroBlind() ? 'You are frozen!' : `You are frozen by ${g.monName(mon)}!`)
          g.makeHelpless(g.rng.rnd(10), 'paralyzed by a monster', 'You can move again.')
          g.exercise('dexterity', false)
        }
      }
      break
    case AD.AD_STON:
      if (!g.rng.rn2(3)) {
        if (mon.mcan) {
          if (!h.timeouts.deaf) g.pline(`You hear a cough from ${g.monName(mon)}!`)
        } else {
          if (!h.timeouts.deaf) g.pline(`You hear ${g.monName(mon)}'s hissing!`)
          // a new moon is bad luck for the lizardless
          const lizard = h.inv.getItems().some(o => o.otyp === ObjectType.CORPSE && o.corpsenm !== undefined && MONSTER_LIST[o.corpsenm]?.name === 'lizard')
          if (!g.rng.rn2(10) || (g.moonphase === 0 /* NEW_MOON */ && !lizard)) {
            const uniq = (m.generationFlags & GenerationFlags.G_UNIQ) !== 0
            g.startStoning(uniq ? (m.flags2 & MonsterFlags2.M2_PNAME ? m.name : `the ${m.name}`) : `${/^[aeiou]/i.test(m.name) ? 'an' : 'a'} ${m.name}`)
          }
        }
      }
      dmg = 0
      break
    case AD.AD_DRLI:
      if (uncancelled && !g.rng.rn2(3) && !g.hasIntrinsic('drain_resistance')) g.loseLevel(`${m.name}'s life drainage`)
      break
    case AD.AD_WERE:
      if (uncancelled && !g.rng.rn2(4) && h.ulycn === undefined && !g.hasIntrinsic('protection_from_shape_changers') &&
        !Arti.defends(AD.AD_WERE, h.inv.weapon)) {
        g.pline('You feel feverish.')
        Poly.setUlycn(g, mon.mndx)
      }
      break
    case AD.AD_SGLD:
      if (form && form.symbol === m.symbol) break
      if (!mon.mcan) Steal.stealgold(g, mon)
      break
    case AD.AD_SAMU:
      // when the Wizard hits, 1 in 20 steals the Amulet (or another special item)
      if (!g.rng.rn2(20)) stealAmulet(g, mon)
      break
    case AD.AD_SSEX:
      if (MonFight.couldSeduce(g, mon, 'hero', mattk) === 1 && !mon.mcan) {
        if (Steal.doseduce(g, mon)) { attackOver = true; dmg = 0 }
        break
      }
      // a foocubus of the same sex just steals
      stealAttack(g, mon, form)
      dmg = 0
      break
    case AD.AD_SITM:
    case AD.AD_SEDU:
      stealAttack(g, mon, form)
      dmg = 0
      break
    case AD.AD_TLPT:
      if (uncancelled) {
        g.pline(`Your position suddenly seems ${g.hasIntrinsic('teleport_control') && !h.timeouts.stun && !h.helpless ? '' : 'very '}uncertain!`)
        g.teleportHero()
        // the teleport isn't followed by a fatal hit
        const half = g.hasIntrinsic('half_physical_damage')
        const hp = h.upolyd !== undefined ? h.mh ?? 0 : h.player.hitPoints
        if ((half ? Math.floor((dmg - 1) / 2) : dmg) >= hp) {
          dmg = hp - 1
          if (half) dmg *= 2
          if (dmg < 1) {
            dmg = 1
            if (h.upolyd !== undefined && h.mh === 1) h.mh++
            else if (h.upolyd === undefined && h.player.hitPoints === 1) h.player.hitPoints++
          }
        }
      }
      break
    case AD.AD_CONF:
      if (!mon.mcan && !g.rng.rn2(4) && !mon.specUsed) {
        mon.specUsed = (mon.specUsed ?? 0) + dmg + g.rng.rn2(6)
        g.pline(h.timeouts.confusion ? 'You are getting even more confused.' : 'You are getting confused.')
        h.timeouts.confusion += dmg
      }
      dmg = 0
      break
    case AD.AD_STUN:
      if (!mon.mcan && !g.rng.rn2(4)) {
        if (!h.timeouts.stun) g.pline(`You ${form && (form.flags1 & MonsterFlags1.M1_FLY) ? 'wobble' : 'stagger'}...`)
        h.timeouts.stun += dmg
        dmg = Math.floor(dmg / 2)
      }
      break
    case AD.AD_BLND:
      if (dmg > 0 && !(m.flags1 & MonsterFlags1.M1_NOEYES)) {
        if (!h.timeouts.blind) g.pline(`${g.monName(mon, true)} blinds you!`)
        h.timeouts.blind += dmg
      }
      dmg = 0
      break
    case AD.AD_SLOW:
      if (uncancelled && (h.player.intrinsics.has('speed') || h.timeouts.fast > 0) && !Arti.defends(AD.AD_SLOW, h.inv.weapon) && !g.rng.rn2(4)) {
        // u_slow_down()
        h.player.intrinsics.delete('speed')
        h.timeouts.fast = 0
        g.pline(g.hasIntrinsic('speed') ? 'Your quickness feels less natural.' : 'You slow down.')
        g.exercise('dexterity', false)
      }
      break
    case AD.AD_DREN:
      if (uncancelled && !g.rng.rn2(4)) drainEn(g, dmg)
      dmg = 0
      break
    case AD.AD_HEAL: {
      // a cancelled nurse is just an ordinary monster
      if (mon.mcan || (form && MonFight.touchPetrifies(form))) break
      if (!h.inv.weapon && !h.inv.getItems().some(i => h.inv.isWorn(i) && objDef(i.otyp).objectClass === ObjectClass.ARMOR_CLASS)) {
        let goaway = false
        g.pline(`${Mon()} hits!  (I hope you don't mind.)`)
        const p = h.player
        if (h.upolyd !== undefined) {
          h.mh = (h.mh ?? 0) + g.rng.rnd(7)
          if (!g.rng.rn2(7)) {
            h.mhmax = (h.mhmax ?? 0) + 1
            if (!g.rng.rn2(13)) goaway = true
          }
          if ((h.mh ?? 0) > (h.mhmax ?? 0)) h.mh = h.mhmax
        } else {
          p.hitPoints += g.rng.rnd(7)
          if (!g.rng.rn2(7)) {
            // hard upper limit via nurse care: 25 * ulevel
            if (p.maxHitPoints < 5 * p.level + g.rng.dice(2 * p.level, 10)) p.maxHitPoints++
            if (!g.rng.rn2(13)) goaway = true
          }
          if (p.hitPoints > p.maxHitPoints) p.hitPoints = p.maxHitPoints
        }
        if (!g.rng.rn2(3)) g.exercise('strength', true)
        if (!g.rng.rn2(3)) g.exercise('constitution', true)
        if (h.timeouts.sick) h.timeouts.sick = 0
        if (goaway) {
          // mongone(): the nurse leaves
          monsterManager.destroyMonster(mon.id)
          g.updateVision()
        } else if (!g.rng.rn2(33)) {
          if (!MonFight.teleRestrict(g, mon)) g.rlocMonster(mon)
          monflee(g, mon, g.rng.dice(3, 6), true)
        }
        dmg = 0
      } else if (h.player.role === 'Healer') {
        if (!h.timeouts.deaf && !(g.w.turn % 5)) g.pline('"Doc, I can\'t help you unless you cooperate."')
        dmg = 0
      }
      break
    }
    case AD.AD_RUST:
    case AD.AD_CORR:
    case AD.AD_DCAY: {
      // mhitu.c: rust, corrosion and rot find a piece of armor; iron and wood golems fall apart
      if (mon.mcan) break
      const form = g.heroForm()
      if (mattk.damageType === AD.AD_RUST && form?.name === 'iron golem') {
        g.pline('You rust!')
        Poly.rehumanize(g)
        break
      }
      if (mattk.damageType === AD.AD_DCAY && (form?.name === 'wood golem' || form?.name === 'leather golem')) {
        g.pline('You rot!')
        Poly.rehumanize(g)
        break
      }
      erodeArmor(g, 'hero', mattk.damageType === AD.AD_RUST ? Erode.RUST : mattk.damageType === AD.AD_CORR ? Erode.CORRODE : Erode.ROT)
      break
    }
  }
  if (dmg > 0) {
    const uac = g.heroAC()
    if (uac < 0) {
      dmg -= g.rng.rnd(-uac)
      if (dmg < 1) dmg = 1
    }
    // Half_physical_damage, or the Mitre of Holiness against undead and demons
    const helm = h.inv.getEquipped(EquipmentSlot.HELMET)
    if (g.hasIntrinsic('half_physical_damage') || (h.player.role === 'Priest' && helm?.oartifact && Arti.ARTIFACTS[helm.oartifact].name === 'The Mitre of Holiness' &&
      (m.flags2 & (MonsterFlags2.M2_UNDEAD | MonsterFlags2.M2_DEMON)))) dmg = Math.floor((dmg + 1) / 2)
    g.losehp(dmg, killer, (m.flags2 & MonsterFlags2.M2_PNAME) ? 'killed by' : 'killed by a')
  }
}
