// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Monster spellcasting - a port of NetHack 3.6.7 mcastu.c:
 *   castmu()               choosing and casting a mage or clerical spell
 *   choose_magic_spell(), choose_clerical_spell()
 *   cast_wizard_spell()    psi bolt, cure self, haste self, stun, disappear,
 *                          weaken, destroy armor, curse items, aggravate,
 *                          summon nasties, Double Trouble, touch of death
 *   cast_cleric_spell()    open wounds, cure self, confuse, paralyze, blind,
 *                          insects, curse items, lightning, fire pillar, geyser
 *   is_undirected_spell(), spell_would_be_useless(), cursetxt()
 */

import type { GameEngine } from '../GameEngine'
import type { GameMonster } from '../../types/gameMonster'
import { MonsterAIState, MonsterDisposition } from '../../types/gameMonster'
import type { MonsterAttack } from '../../types/monsters'
import { ObjectClass } from '../../types/objects'
import { DamageType as AD, MonsterFlags2, MonsterAttackType as AT } from '../../data/generated/nethackConstants'
import { monsterManager } from '../../systems/monsterManager'
import { makemon, mkclass } from './MonsterGen'
import { destroyItem, destroyArm, someArmor } from '../items/Destroy'
import { aggravate, clonewiz, nasty, rndcurse, isWizard } from '../quest/Endgame'
import { attributeMin } from '../hero/HeroStats'

const MGC = { PSI_BOLT: 0, CURE_SELF: 1, HASTE_SELF: 2, STUN_YOU: 3, DISAPPEAR: 4, WEAKEN_YOU: 5, DESTRY_ARMR: 6, CURSE_ITEMS: 7, AGGRAVATION: 8, SUMMON_MONS: 9, CLONE_WIZ: 10, DEATH_TOUCH: 11 }
const CLC = { OPEN_WOUNDS: 0, CURE_SELF: 1, CONFUSE_YOU: 2, PARALYZE: 3, BLIND_YOU: 4, INSECTS: 5, CURSE_ITEMS: 6, LIGHTNING: 7, FIRE_PILLAR: 8, GEYSER: 9 }

function chooseMagicSpell(g: GameEngine, spellval: number): number {
  while (spellval > 24 && g.rng.rn2(25)) spellval = g.rng.rn2(spellval)
  switch (spellval) {
    case 24: case 23:
      return g.hasIntrinsic('magic_resistance') ? MGC.PSI_BOLT : MGC.DEATH_TOUCH
    case 22: case 21: case 20: return MGC.DEATH_TOUCH
    case 19: case 18: return MGC.CLONE_WIZ
    case 17: case 16: case 15: return MGC.SUMMON_MONS
    case 14: case 13: return MGC.AGGRAVATION
    case 12: case 11: case 10: return MGC.CURSE_ITEMS
    case 9: case 8: return MGC.DESTRY_ARMR
    case 7: case 6: return MGC.WEAKEN_YOU
    case 5: case 4: return MGC.DISAPPEAR
    case 3: return MGC.STUN_YOU
    case 2: return MGC.HASTE_SELF
    case 1: return MGC.CURE_SELF
    default: return MGC.PSI_BOLT
  }
}

function chooseClericalSpell(g: GameEngine, spellnum: number): number {
  while (spellnum > 15 && g.rng.rn2(16)) spellnum = g.rng.rn2(spellnum)
  switch (spellnum) {
    case 15: case 14:
      return g.rng.rn2(3) ? CLC.OPEN_WOUNDS : CLC.GEYSER
    case 13: return CLC.GEYSER
    case 12: return CLC.FIRE_PILLAR
    case 11: return CLC.LIGHTNING
    case 10: case 9: return CLC.CURSE_ITEMS
    case 8: return CLC.INSECTS
    case 7: case 6: return CLC.BLIND_YOU
    case 5: case 4: return CLC.PARALYZE
    case 3: case 2: return CLC.CONFUSE_YOU
    case 1: return CLC.CURE_SELF
    default: return CLC.OPEN_WOUNDS
  }
}

function isUndirected(adtyp: number, spell: number): boolean {
  if (adtyp === AD.AD_SPEL) return [MGC.CLONE_WIZ, MGC.SUMMON_MONS, MGC.AGGRAVATION, MGC.DISAPPEAR, MGC.HASTE_SELF, MGC.CURE_SELF].includes(spell)
  if (adtyp === AD.AD_CLRC) return spell === CLC.INSECTS || spell === CLC.CURE_SELF
  return false
}

const wizards = (g: GameEngine) => monsterManager.getMonstersOnLevel(g.z).filter(isWizard).length

function hasAggravatables(g: GameEngine): boolean {
  return monsterManager.getMonstersOnLevel(g.z).some(m => m.aiState === MonsterAIState.SLEEPING || (m.frozenTimer ?? 0) > 0 || ((m.mstrategy ?? 0) & 1) !== 0)
}

function uselessSpell(g: GameEngine, mon: GameMonster, adtyp: number, spell: number): boolean {
  const peaceful = mon.disposition !== MonsterDisposition.HOSTILE
  const couldsee = g.clearPath(mon.position.x, mon.position.y, g.heroPos.x, g.heroPos.y)
  if (adtyp === AD.AD_SPEL) {
    if (peaceful && (spell === MGC.AGGRAVATION || spell === MGC.SUMMON_MONS || spell === MGC.CLONE_WIZ)) return true
    if (mon.mspeedBonus === 1 && spell === MGC.HASTE_SELF) return true
    if (mon.minvis && spell === MGC.DISAPPEAR) return true
    if (peaceful && !g.hasIntrinsic('see_invisible') && spell === MGC.DISAPPEAR) return true
    if (mon.currentHP === mon.maxHP && spell === MGC.CURE_SELF) return true
    if (!couldsee && (spell === MGC.SUMMON_MONS || (!isWizard(mon) && spell === MGC.CLONE_WIZ))) return true
    if ((!isWizard(mon) || wizards(g) > 1) && spell === MGC.CLONE_WIZ) return true
    if (spell === MGC.AGGRAVATION && !hasAggravatables(g)) return g.rng.rn2(100) > 0
  } else if (adtyp === AD.AD_CLRC) {
    if (peaceful && spell === CLC.INSECTS) return true
    if (mon.currentHP === mon.maxHP && spell === CLC.CURE_SELF) return true
    if (!couldsee && spell === CLC.INSECTS) return true
    if (g.w.hero.timeouts.blind && spell === CLC.BLIND_YOU) return true
  }
  return false
}

/** cursetxt(): the spell failed */
function cursetxt(g: GameEngine, mon: GameMonster, undirected: boolean): void {
  if (g.canSeeMonster(mon) && g.clearPath(mon.position.x, mon.position.y, g.heroPos.x, g.heroPos.y)) {
    g.pline(`${g.monName(mon, true)} points ${undirected ? 'all around, then curses' : 'at you, then curses'}.`)
  } else if (!(g.w.turn % 4) || !g.rng.rn2(4)) {
    if (!g.w.hero.timeouts.deaf) g.pline('You hear a mumbled curse.')
  }
}

function mCureSelf(g: GameEngine, mon: GameMonster, dmg: number): number {
  if (mon.currentHP < mon.maxHP) {
    if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} looks better.`)
    mon.currentHP = Math.min(mon.maxHP, mon.currentHP + g.rng.dice(3, 6))
    return 0
  }
  return dmg
}

/**
 * castmu(): a monster casts a spell.  thinksItFoundYou: it is attacking
 * (from mattacku); otherwise it only tries an undirected spell from a
 * distance.  Returns true if a spell was cast.
 */
export function castmu(g: GameEngine, mon: GameMonster, mattk: MonsterAttack, thinksItFoundYou: boolean, foundYou: boolean): boolean {
  const h = g.w.hero
  const ml = mon.level
  let spell = 0
  const adtyp = mattk.damageType
  if ((adtyp === AD.AD_SPEL || adtyp === AD.AD_CLRC) && ml) {
    let cnt = 40
    do {
      spell = g.rng.rn2(ml)
      spell = adtyp === AD.AD_SPEL ? chooseMagicSpell(g, spell) : chooseClericalSpell(g, spell)
      if (!thinksItFoundYou) {
        if (!isUndirected(adtyp, spell) || uselessSpell(g, mon, adtyp, spell)) return false
        break
      }
    } while (--cnt > 0 && uselessSpell(g, mon, adtyp, spell))
  }
  if (mon.mcan || mon.specUsed || !ml) {
    cursetxt(g, mon, isUndirected(adtyp, spell))
    return false
  }
  if (adtyp === AD.AD_SPEL || adtyp === AD.AD_CLRC) mon.specUsed = Math.max(0, 10 - ml)
  g.stopOccupation()
  if (g.rng.rn2(ml * 10) < ((mon.confusedTimer ?? 0) > 0 ? 100 : 20)) {
    if (g.canSeeMonster(mon) && !h.timeouts.deaf) g.pline(`The air crackles around ${g.monName(mon)}.`)
    return false
  }
  const undirected = isUndirected(adtyp, spell)
  if (g.canSeeMonster(mon) || !undirected) g.pline(`${g.canSeeMonster(mon) ? g.monName(mon, true) : 'Something'} casts a spell${undirected ? '' : ' at you'}!`)
  let dmg = !foundYou ? 0 : mattk.diceSides ? g.rng.dice(Math.floor(ml / 2) + mattk.diceNumber, mattk.diceSides) : g.rng.dice(Math.floor(ml / 2) + 1, 6)
  if (g.hasIntrinsic('half_spell_damage')) dmg = Math.floor((dmg + 1) / 2)
  const antimagic = g.hasIntrinsic('magic_resistance')
  switch (adtyp) {
    case AD.AD_FIRE:
      g.pline("You're enveloped in flames.")
      if (g.hasIntrinsic('fire_resistance')) {
        g.pline('But you resist the effects.')
        dmg = 0
      }
      break
    case AD.AD_COLD:
      g.pline("You're covered in frost.")
      if (g.hasIntrinsic('cold_resistance')) {
        g.pline('But you resist the effects.')
        dmg = 0
      }
      break
    case AD.AD_MAGM:
      g.pline('You are hit by a shower of missiles!')
      if (antimagic) {
        g.pline('The missiles bounce off!')
        dmg = 0
      } else dmg = g.rng.dice(Math.floor(ml / 2) + 1, 6)
      break
    case AD.AD_SPEL:
      castWizardSpell(g, mon, dmg, spell)
      dmg = 0
      break
    case AD.AD_CLRC:
      castClericSpell(g, mon, dmg, spell)
      dmg = 0
      break
  }
  if (dmg > 0) g.losehp(dmg, mon.monsterClass.name, 'killed by a')
  return true
}

function castWizardSpell(g: GameEngine, mon: GameMonster, dmgIn: number, spell: number): void {
  const h = g.w.hero
  const antimagic = g.hasIntrinsic('magic_resistance')
  let dmg = dmgIn
  switch (spell) {
    case MGC.DEATH_TOUCH: {
      g.pline(`Oh no, ${mon.female ? 'she' : 'he'}'s using the touch of death!`)
      const form = g.heroForm()
      if (form && (form.flags2 & (MonsterFlags2.M2_UNDEAD | MonsterFlags2.M2_DEMON) || form.symbol === "'")) g.pline('You seem no deader than before.')
      else if (!antimagic && g.rng.rn2(mon.level) > 12) g.done('died', 'touch of death')
      else g.pline('Lucky for you, it didn\'t work!')
      dmg = 0
      break
    }
    case MGC.CLONE_WIZ:
      if (isWizard(mon) && wizards(g) === 1) {
        g.pline('Double Trouble...')
        clonewiz(g)
      }
      dmg = 0
      break
    case MGC.SUMMON_MONS: {
      const count = nasty(g, mon)
      if (isWizard(mon)) g.pline(`"Destroy the thief, my pet${count === 1 ? '' : 's'}!"`)
      else g.pline(`${count === 1 ? 'A monster appears' : 'Monsters appear'} from nowhere!`)
      dmg = 0
      break
    }
    case MGC.AGGRAVATION:
      g.pline('You feel that monsters are aware of your presence.')
      aggravate(g)
      dmg = 0
      break
    case MGC.CURSE_ITEMS:
      g.pline('You feel as if you need some help.')
      rndcurse(g)
      dmg = 0
      break
    case MGC.DESTRY_ARMR:
      if (antimagic) g.pline('A field of force surrounds you!')
      else if (!destroyArm(g, someArmor(g))) g.pline('Your skin itches.')
      dmg = 0
      break
    case MGC.WEAKEN_YOU:
      if (antimagic) g.pline('You feel momentarily weakened.')
      else {
        g.pline('You suddenly feel weaker!')
        const n = g.rng.rnd(Math.max(1, mon.level - 6))
        const a = h.player.attributes
        a.strength = Math.max(attributeMin(h.player.race, 'strength'), a.strength - n)
      }
      dmg = 0
      break
    case MGC.DISAPPEAR:
      if (!mon.minvis) {
        if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} suddenly ${!g.hasIntrinsic('see_invisible') ? 'disappears' : 'becomes transparent'}!`)
        mon.minvis = true
      }
      dmg = 0
      break
    case MGC.STUN_YOU:
      if (antimagic || g.hasIntrinsic('free_action')) {
        if (!h.timeouts.stun) g.pline('You feel momentarily disoriented.')
        h.timeouts.stun = Math.max(h.timeouts.stun, 1)
      } else {
        g.pline(h.timeouts.stun ? 'You struggle to keep your balance.' : 'You reel...')
        h.timeouts.stun += g.rng.dice(h.player.attributes.dexterity < 12 ? 6 : 4, 4)
      }
      dmg = 0
      break
    case MGC.HASTE_SELF:
      if (mon.mspeedBonus !== 1) {
        mon.mspeedBonus = 1
        if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} is suddenly moving faster.`)
      }
      dmg = 0
      break
    case MGC.CURE_SELF:
      dmg = mCureSelf(g, mon, dmg)
      break
    case MGC.PSI_BOLT:
      if (antimagic) dmg = Math.floor((dmg + 1) / 2)
      g.pline(dmg <= 5 ? 'You get a slight headache.' : dmg <= 10 ? 'Your brain is on fire!' : dmg <= 20 ? 'Your head suddenly aches painfully!' : 'Your head suddenly aches very painfully!')
      break
  }
  if (dmg > 0) g.losehp(dmg, mon.monsterClass.name, 'killed by a')
}

function castClericSpell(g: GameEngine, mon: GameMonster, dmgIn: number, spell: number): void {
  const h = g.w.hero
  const antimagic = g.hasIntrinsic('magic_resistance')
  let dmg = dmgIn
  switch (spell) {
    case CLC.GEYSER:
      g.pline('A sudden geyser slams into you from nowhere!')
      dmg = g.rng.dice(8, 6)
      break
    case CLC.FIRE_PILLAR:
      g.pline('A pillar of fire strikes all around you!')
      dmg = g.hasIntrinsic('fire_resistance') ? 0 : g.rng.dice(8, 6)
      g.burnAwaySlime()
      destroyItem(g, ObjectClass.SCROLL_CLASS, AD.AD_FIRE)
      destroyItem(g, ObjectClass.POTION_CLASS, AD.AD_FIRE)
      destroyItem(g, ObjectClass.SPBOOK_CLASS, AD.AD_FIRE)
      break
    case CLC.LIGHTNING: {
      g.pline('A bolt of lightning strikes down at you from above!')
      const reflects = g.hasIntrinsic('reflection')
      if (reflects || g.hasIntrinsic('shock_resistance')) {
        if (reflects) g.pline('It bounces off you.')
        dmg = 0
        if (reflects) break
      } else dmg = g.rng.dice(8, 6)
      destroyItem(g, ObjectClass.WAND_CLASS, AD.AD_ELEC)
      destroyItem(g, ObjectClass.RING_CLASS, AD.AD_ELEC)
      if (!g.heroBlind()) {
        g.pline('You are blinded by the flash!')
        h.timeouts.blind += g.rng.rnd(100)
        g.updateVision()
      }
      break
    }
    case CLC.CURSE_ITEMS:
      g.pline('You feel as if you need some help.')
      rndcurse(g)
      dmg = 0
      break
    case CLC.INSECTS: {
      const sym = mkclass(g.rng, 'a', g.level.depth, h.player.level) !== null ? 'a' : 'S'
      let quan = mon.level < 2 ? 1 : g.rng.rnd(Math.floor(mon.level / 2))
      if (quan < 3) quan = 3
      let success = false
      for (let i = 0; i <= quan; i++) {
        const spot = g.nearbyFree(g.heroPos)
        if (!spot) break
        const idx = mkclass(g.rng, sym, g.level.depth, h.player.level)
        const m = idx !== null ? makemon(g.rng, idx, spot.x, spot.y, g.level, g.heroForMonsters(), g.w.turn, { hostile: true }) : null
        if (m) {
          success = true
          m.aiState = MonsterAIState.HUNTING
          m.disposition = MonsterDisposition.HOSTILE
        }
      }
      const Mon = g.monName(mon, true)
      if (!g.canSeeMonster(mon)) g.pline(`You hear someone summoning ${sym === 'S' ? 'snakes' : 'insects'}.`)
      else if (!success) g.pline(`${Mon} casts at a clump of sticks, but nothing happens.`)
      else if (sym === 'S') g.pline(`${Mon} transforms a clump of sticks into snakes!`)
      else g.pline(`${Mon} summons insects!`)
      dmg = 0
      break
    }
    case CLC.BLIND_YOU:
      if (!h.timeouts.blind) {
        g.pline('Scales cover your eyes!')
        h.timeouts.blind = 200
        g.updateVision()
      }
      dmg = 0
      break
    case CLC.PARALYZE:
      if (antimagic || g.hasIntrinsic('free_action')) {
        if (!h.helpless) g.pline('You stiffen briefly.')
        g.makeHelpless(1, 'paralyzed by a monster', 'You can move again.')
      } else {
        if (!h.helpless) g.pline('You are frozen in place!')
        g.makeHelpless(4 + mon.level, 'paralyzed by a monster', 'You can move again.')
      }
      dmg = 0
      break
    case CLC.CONFUSE_YOU:
      if (antimagic) g.pline('You feel momentarily dizzy.')
      else {
        const old = h.timeouts.confusion > 0
        h.timeouts.confusion += mon.level
        g.pline(`You feel ${old ? 'more ' : ''}confused!`)
      }
      dmg = 0
      break
    case CLC.CURE_SELF:
      dmg = mCureSelf(g, mon, dmg)
      break
    case CLC.OPEN_WOUNDS:
      if (antimagic) dmg = Math.floor((dmg + 1) / 2)
      g.pline(dmg <= 5 ? 'Your skin itches badly for a moment.' : dmg <= 10 ? 'Wounds appear on your body!' : dmg <= 20 ? 'Severe wounds appear on your body!' : 'Your body is covered with painful wounds!')
      break
  }
  if (dmg > 0) g.losehp(dmg, mon.monsterClass.name, 'killed by a')
}

/** monmove.c: a spellcaster that isn't attacking may cast an undirected spell */
export function castFromAfar(g: GameEngine, mon: GameMonster): boolean {
  for (const a of mon.monsterClass.attacks) {
    if (a.attackType === AT.AT_MAGC && (a.damageType === AD.AD_SPEL || a.damageType === AD.AD_CLRC)) {
      if (castmu(g, mon, a, false, false)) return true
    }
  }
  return false
}

