// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Leashes and riding.
 *
 *   apply.c  use_leash(), check_leash(), m_unleash(), number_leashed(),
 *            leashable()
 *   steed.c  can_saddle(), use_saddle(), can_ride(), doride(),
 *            mount_steed(), dismount_steed(), exercise_steed(),
 *            landing_spot()
 *   mhitu.c  monsters attacking the hero's steed instead
 */

import type { GameEngine } from '../GameEngine'
import type { GameMonster } from '../../types/gameMonster'
import { MonsterAIState } from '../../types/gameMonster'
import { MonsterFlags1, MonsterFlags2, MonsterSize, SkillLevel, NetHackSkill } from '../../data/generated/nethackConstants'
import { MonsterSound } from '../../types/monsters'
import { ObjectType, type ItemInstance } from '../items/Items'
import { Encumbrance } from '../../types/inventory'
import { monsterManager } from '../../systems/monsterManager'
import { heroForm } from '../hero/Polyself'
import { practiceSkill } from '../combat/Melee'
import { EquipmentSlot } from '../../types/inventory'
import { objDef } from '../items/Items'
import { ObjectMaterial } from '../../types/objects'

const isMetallic = (o: ItemInstance) => {
  const m = objDef(o.otyp).material ?? 0
  return m >= ObjectMaterial.IRON && m <= ObjectMaterial.MITHRIL
}

const O = ObjectType
const MAXLEASHED = 2

const dist2 = (ax: number, ay: number, bx: number, by: number) => (ax - bx) ** 2 + (ay - by) ** 2
const umDist = (g: GameEngine, x: number, y: number, n: number) => Math.abs(g.heroPos.x - x) > n || Math.abs(g.heroPos.y - y) > n

/* ------------------------------------------------------------------ */
/* leashes                                                              */
/* ------------------------------------------------------------------ */

export const leashes = (g: GameEngine) => g.w.hero.inv.getItems().filter(o => o.otyp === O.LEASH && o.leashmon)
export const numberLeashed = (g: GameEngine) => leashes(g).length

/** apply.c leashable() */
function leashable(mon: GameMonster): boolean {
  const m = mon.monsterClass
  const unsolid = (m.flags1 & MonsterFlags1.M1_UNSOLID) !== 0
  const nolimbs = (m.flags1 & MonsterFlags1.M1_NOLIMBS) !== 0
  const nohead = (m.flags1 & MonsterFlags1.M1_NOHEAD) !== 0
  return m.name !== 'long worm' && !unsolid && (!nolimbs || !nohead)
}

/** apply.c m_unleash() */
export function mUnleash(g: GameEngine, mon: GameMonster, feedback: boolean): void {
  if (feedback && g.canSeeMonster(mon)) g.pline(`Your leash falls slack.`)
  for (const o of leashes(g)) if (o.leashmon === mon.id) o.leashmon = undefined
  mon.mleashed = false
}

/** apply.c use_leash() */
export function useLeash(g: GameEngine, obj: ItemInstance): void {
  if (!obj.leashmon && numberLeashed(g) >= MAXLEASHED) {
    g.pline('You cannot leash any more pets.')
    return
  }
  g.getdir('Where is the creature?', (dx, dy, dz) => {
    const h = g.w.hero
    if (!dx && !dy) {
      if (h.usteed && dz > 0) return leashTarget(g, obj, monsterManager.getMonster(h.usteed)!, true)
      g.pline('Leash yourself?  Very funny...')
      return
    }
    const mon = monsterManager.getMonsterAt(g.heroPos.x + dx, g.heroPos.y + dy, g.z)
    if (!mon) {
      g.pline('There is no creature there.')
      return
    }
    leashTarget(g, obj, mon, g.canSeeMonster(mon))
  })
}

function leashTarget(g: GameEngine, obj: ItemInstance, mon: GameMonster, spotmon: boolean): void {
  const your = spotmon ? 'your ' : ''
  const nm = mon.name ?? mon.monsterClass.name
  g.timed(() => {
    if (!spotmon) {
      g.pline(`You fail to ${obj.leashmon ? 'un' : ''}leash something.`)
      return true
    }
    if (!mon.mtame) {
      g.pline(`${g.monName(mon, true)} ${obj.leashmon ? 'is not' : 'cannot be'} leashed!`)
      return true
    }
    if (!obj.leashmon) {
      if (mon.mleashed) g.pline(`This ${nm} is already leashed.`)
      else if (mon.monsterClass.flags1 & MonsterFlags1.M1_UNSOLID) g.pline('The leash would just fall off.')
      else if (mon.monsterClass.flags1 & MonsterFlags1.M1_NOLIMBS && mon.monsterClass.flags1 & MonsterFlags1.M1_NOHEAD) {
        g.pline(`${g.monName(mon, true)} has no extremities the leash would fit.`)
      } else if (!leashable(mon)) g.pline(`The leash won't fit onto ${your}${nm}.`)
      else {
        g.pline(`You slip the leash around ${your}${nm}.`)
        mon.mleashed = true
        obj.leashmon = mon.id
        if (mon.aiState === MonsterAIState.SLEEPING) mon.aiState = MonsterAIState.WANDERING
      }
      return true
    }
    if (obj.leashmon !== mon.id) g.pline('This leash is not attached to that creature.')
    else if (obj.cursed) {
      g.pline('The leash would not come off!')
      obj.bknown = true
    } else {
      mon.mleashed = false
      obj.leashmon = undefined
      g.pline(`You remove the leash from ${your}${nm}.`)
    }
    return true
  })
}

/** apply.c check_leash(): the hero is moving to x,y */
export function checkLeash(g: GameEngine, x: number, y: number): void {
  for (const leash of leashes(g)) {
    const mon = monsterManager.getMonster(leash.leashmon!)
    if (!mon) {
      leash.leashmon = undefined
      continue
    }
    const { x: mx, y: my } = mon.position
    if (dist2(g.heroPos.x, g.heroPos.y, mx, my) <= dist2(x, y, mx, my)) {
      if (!umDist(g, mx, my, 3)) continue // still close enough
      if (leash.cursed && !(mon.monsterClass.flags1 & MonsterFlags1.M1_BREATHLESS)) {
        if (umDist(g, mx, my, 5) || (mon.currentHP -= g.rng.rnd(2)) <= 0) {
          g.pline(`Your leash chokes ${g.monName(mon)} to death!`)
          g.killMonster(mon, true)
        } else {
          g.pline(`${g.monName(mon, true)} is choked by the leash!`)
          if (mon.mtame && g.rng.rn2(mon.mtame)) mon.mtame--
        }
      } else if (umDist(g, mx, my, 5)) {
        g.pline(`${g.monName(mon, true)}'s leash snaps loose!`)
        mUnleash(g, mon, false)
      } else {
        g.pline('You pull on the leash.')
        if (mon.monsterClass.sound !== MonsterSound.MS_SILENT) {
          const r = g.rng.rn2(3)
          g.pline(`${g.monName(mon, true)} ${r === 0 ? 'growls' : r === 1 ? 'yelps' : 'whimpers'}!`)
        }
      }
    }
  }
}

/* ------------------------------------------------------------------ */
/* riding                                                               */
/* ------------------------------------------------------------------ */

const STEED_CLASSES = ['q', 'u', 'A', 'C', 'D', 'J']

export const steedOf = (g: GameEngine) => (g.w.hero.usteed ? monsterManager.getMonster(g.w.hero.usteed) : undefined)
export const saddleOf = (mon: GameMonster) => (mon.minvent ?? []).find(o => o.otyp === O.SADDLE && (mon.wornOids ?? []).includes(o.oid))

/** steed.c can_saddle() */
export function canSaddle(mon: GameMonster): boolean {
  const m = mon.monsterClass
  const humanoid = (m.flags1 & MonsterFlags1.M1_HUMANOID) !== 0
  const amorph = (m.flags1 & (MonsterFlags1.M1_AMORPHOUS | MonsterFlags1.M1_UNSOLID)) !== 0
  const whirly = m.symbol === 'v' || m.name === 'air elemental'
  return STEED_CLASSES.includes(m.symbol) && m.size >= MonsterSize.MZ_MEDIUM && (!humanoid || m.symbol === 'C') && !amorph && !whirly && m.symbol !== ' '
}

/** steed.c can_ride() */
export function canRide(g: GameEngine, mon: GameMonster): boolean {
  const form = heroForm(g)
  const ok = !form || ((form.flags1 & MonsterFlags1.M1_HUMANOID) !== 0 && form.size >= MonsterSize.MZ_SMALL && form.size < MonsterSize.MZ_LARGE)
  return !!mon.mtame && ok
}

const ridingSkill = (g: GameEngine) => g.w.hero.skills[NetHackSkill.P_RIDING]?.level ?? SkillLevel.P_ISRESTRICTED

/** steed.c use_saddle(): apply a saddle to an adjacent monster */
export function useSaddle(g: GameEngine, otmp: ItemInstance): void {
  g.getdir('In what direction?', (dx, dy) => {
    const mon = monsterManager.getMonsterAt(g.heroPos.x + dx, g.heroPos.y + dy, g.z)
    if (!mon || !g.canSeeMonster(mon)) {
      g.pline("I see nobody there.")
      return
    }
    g.timed(() => {
      if (!canSaddle(mon)) {
        g.pline("You can't saddle such a creature.")
        return true
      }
      if (saddleOf(mon)) {
        g.pline(`${g.monName(mon, true)} doesn't need another one.`)
        return true
      }
      const h = g.w.hero
      const a = h.player.attributes
      let chance = a.dexterity + Math.floor(a.charisma / 2) + 2 * (mon.mtame ?? 0)
      chance += h.player.level * (mon.mtame ? 20 : 5)
      if (!mon.mtame) chance -= 10 * mon.level
      if (h.player.role === 'Knight') chance += 20
      switch (ridingSkill(g)) {
        case SkillLevel.P_BASIC: break
        case SkillLevel.P_SKILLED: chance += 15; break
        case SkillLevel.P_EXPERT: chance += 30; break
        default: chance -= 20
      }
      if (h.timeouts.confusion || g.hasIntrinsic('fumbling') || h.timeouts.glib) chance -= 20
      if (otmp.cursed) chance -= 50
      if (mon.aiState === MonsterAIState.SLEEPING) mon.aiState = MonsterAIState.WANDERING
      if (g.rng.rn2(100) < chance) {
        g.pline(`You put the saddle on ${g.monName(mon)}.`)
        h.inv.removeItem(otmp)
        otmp.invlet = undefined
        mon.minvent = [...(mon.minvent ?? []), otmp]
        mon.wornOids = [...(mon.wornOids ?? []), otmp.oid]
      } else g.pline(`${g.monName(mon, true)} resists!`)
      return true
    })
  })
}

/** steed.c doride(): #ride */
export function doride(g: GameEngine): void {
  const h = g.w.hero
  if (h.usteed) {
    dismountSteed(g, 'bychoice')
    return
  }
  g.getdir('In what direction?', (dx, dy) => {
    const mon = monsterManager.getMonsterAt(g.heroPos.x + dx, g.heroPos.y + dy, g.z)
    g.timed(() => {
      if (mon && mountSteed(g, mon, false)) return true
      return true
    })
  })
}

/** steed.c mount_steed() */
export function mountSteed(g: GameEngine, mon: GameMonster | undefined, force: boolean): boolean {
  const h = g.w.hero
  const form = heroForm(g)
  if (h.usteed) {
    g.pline(`You are already riding ${g.monName(steedOf(g)!)}.`)
    return false
  }
  if (form && (!(form.flags1 & MonsterFlags1.M1_HUMANOID) || form.size < MonsterSize.MZ_SMALL || form.size >= MonsterSize.MZ_LARGE || form.flags1 & MonsterFlags1.M1_SLITHY)) {
    g.pline("You won't fit on a saddle.")
    return false
  }
  if (!force && h.inv.capacity(g.carryStats()) > Encumbrance.SLT_ENCUMBER) {
    g.pline("You can't do that while carrying so much stuff.")
    return false
  }
  if (!mon || (!force && (g.heroBlind() || mon.disguise))) {
    g.pline('I see nobody there.')
    return false
  }
  if (h.uswallow || h.ustuck || h.utrap) {
    g.pline('You are stuck here for now.')
    return false
  }
  const saddle = saddleOf(mon)
  if (!saddle) {
    g.pline(`${g.monName(mon, true)} is not saddled.`)
    return false
  }
  if (!mon.mtame || mon.isminion) {
    g.pline(`I think ${g.monName(mon)} would mind.`)
    return false
  }
  if (mon.mtrapped) {
    g.pline(`You can't mount ${g.monName(mon)} while it's trapped.`)
    return false
  }
  if (!force && h.player.role !== 'Knight' && !(--mon.mtame)) {
    g.pline(`${g.monName(mon, true)} resists${mon.mleashed ? ' and its leash comes off' : ''}!`)
    if (mon.mleashed) mUnleash(g, mon, false)
    mon.edog = undefined
    mon.disposition = 0
    return false
  }
  if (!canSaddle(mon) || !canRide(g, mon)) {
    g.pline("You can't ride such a creature.")
    return false
  }
  const flyer = (mon.monsterClass.flags1 & MonsterFlags1.M1_FLY) !== 0
  if (!force && !flyer && (h.timeouts.levitation || g.hasIntrinsic('levitation'))) {
    g.pline(`You cannot reach ${g.monName(mon)}.`)
    return false
  }
  const uarm = h.inv.getEquipped(EquipmentSlot.SUIT)
  if (!force && uarm && isMetallic(uarm) && (uarm.oeroded || uarm.oeroded2)) {
    g.pline(`Your ${uarm.oeroded ? 'rusty' : 'corroded'} armor is too stiff to be able to mount ${g.monName(mon)}.`)
    return false
  }
  if (!force && (h.timeouts.confusion || g.hasIntrinsic('fumbling') || h.timeouts.glib || h.timeouts.woundedLegs || saddle.cursed ||
    h.player.level + (mon.mtame ?? 0) < g.rng.rnd(Math.floor(30 / 2) + 5))) {
    g.pline(`You slip while trying to get on ${g.monName(mon)}.`)
    g.losehp(g.rng.rn1(5, 10), `slipped while mounting a saddled ${mon.monsterClass.name}`, 'killed by')
    return false
  }
  if (mon.aiState === MonsterAIState.SLEEPING) mon.aiState = MonsterAIState.WANDERING
  mon.frozenTimer = 0
  if (!force) g.pline(`You mount ${g.monName(mon)}.`)
  h.usteed = mon.id
  mon.ridden = true
  const { x, y } = mon.position
  g.teleportHeroTo(x, y)
  return true
}

/** steed.c landing_spot(): where the hero gets off */
function landingSpot(g: GameEngine, forceit: boolean): { x: number; y: number } | null {
  const L = g.level
  let best: { x: number; y: number } | null = null
  for (let i = 0; i < 8 && !best; i++) {
    const [dx, dy] = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]][i]
    const x = g.heroPos.x + dx, y = g.heroPos.y + dy
    if (!L.isOk(x, y) || monsterManager.getMonsterAt(x, y, g.z) || L.boulderAt(x, y)) continue
    if (!L.isPassable(x, y)) continue
    if (!forceit && (L.isPoolAt(x, y) || L.isLavaAt(x, y) || L.trapAt(x, y)?.tseen)) continue
    best = { x, y }
  }
  return best
}

export type DismountReason = 'thrown' | 'fell' | 'poly' | 'engulfed' | 'generic' | 'bychoice'

/** steed.c dismount_steed() */
export function dismountSteed(g: GameEngine, reason: DismountReason): void {
  const h = g.w.hero
  const mon = steedOf(g)
  if (!mon) {
    h.usteed = undefined
    return
  }
  let spot = landingSpot(g, false)
  const saddle = saddleOf(mon)
  switch (reason) {
    case 'thrown':
    case 'fell':
      g.pline(`You ${reason === 'thrown' ? 'are thrown' : 'fall'} off of ${g.monName(mon)}!`)
      spot = spot ?? landingSpot(g, true)
      g.losehp(g.rng.rn1(10, 10), 'riding accident', 'killed by a')
      h.timeouts.woundedLegs += g.rng.rn1(5, 5)
      break
    case 'poly':
      g.pline(`You can no longer ride ${g.monName(mon)}.`)
      spot = spot ?? landingSpot(g, true)
      break
    case 'engulfed':
    case 'generic':
      break
    default:
      if (saddle?.cursed) {
        g.pline(`You can't.  The saddle ${saddle.bknown ? 'is' : 'seems to be'} cursed.`)
        saddle.bknown = true
        return
      }
      if (!spot) {
        g.pline("You can't.  There isn't anywhere for you to stand.")
        return
      }
      if (!mon.name) g.pline(`You've been through the dungeon on ${/^[aeiou]/.test(mon.monsterClass.name) ? 'an' : 'a'} ${mon.monsterClass.name} with no name.`)
      else g.pline(`You dismount ${g.monName(mon)}.`)
  }
  h.usteed = undefined
  mon.ridden = false
  // the steed stays where the hero was; the hero moves next to it
  monsterManager.moveMonster(mon.id, { x: g.heroPos.x, y: g.heroPos.y, z: g.z })
  if (mon.currentHP > 0 && spot && !h.uswallow) {
    const flyer = (mon.monsterClass.flags1 & MonsterFlags1.M1_FLY) !== 0
    const L = g.level
    if (!flyer && L.isPoolAt(g.heroPos.x, g.heroPos.y)) {
      g.pline(`${g.monName(mon, true)} falls into the water!`)
      if (!(mon.monsterClass.flags1 & (MonsterFlags1.M1_SWIM | MonsterFlags1.M1_AMPHIBIOUS))) {
        g.killMonster(mon, true)
        g.adjalign(-1)
      }
    } else if (!flyer && L.isLavaAt(g.heroPos.x, g.heroPos.y)) {
      g.pline(`${g.monName(mon, true)} is pulled into the lava!`)
      g.killMonster(mon, true)
      g.adjalign(-1)
    }
    g.teleportHeroTo(spot.x, spot.y)
  }
  g.updateVision()
}

/** steed.c exercise_steed(): riding trains the skill */
export function exerciseSteed(g: GameEngine): void {
  const h = g.w.hero
  if (!h.usteed) return
  h.urideturns = (h.urideturns ?? 0) + 1
  if (h.urideturns >= 100) {
    h.urideturns = 0
    practiceSkill(g, NetHackSkill.P_RIDING, 1)
  }
}

/** the steed comes along with the hero */
export function moveSteedWithHero(g: GameEngine): void {
  const mon = steedOf(g)
  if (!mon) return
  monsterManager.moveMonster(mon.id, { x: g.heroPos.x, y: g.heroPos.y, z: g.z })
}

/** mhitu.c mattacku(): a monster next to the hero may go for the steed */
export function attacksSteed(g: GameEngine, mon: GameMonster, attackm: (a: GameMonster, d: GameMonster) => 'defdied' | 'agrdied' | 'ok'): boolean | null {
  const steed = steedOf(g)
  if (!steed) return null
  if (mon === steed) return false
  const orc = (mon.monsterClass.flags2 & MonsterFlags2.M2_ORC) !== 0
  if (!g.rng.rn2(orc ? 2 : 4) && dist2(mon.position.x, mon.position.y, g.heroPos.x, g.heroPos.y) <= 2) {
    const r = attackm(mon, steed)
    if (r === 'agrdied') return true
    if (r === 'defdied' || !steedOf(g)) return false
    // let the steed retaliate
    return attackm(steed, mon) === 'defdied'
  }
  return null
}


/* ------------------------------------------------------------------ */
/* galloping and jousting                                              */
/* ------------------------------------------------------------------ */

/** steed.c kick_steed(): kicking your steed makes it gallop (or throws you) */
export function kickSteed(g: GameEngine): void {
  const h = g.w.hero
  const steed = steedOf(g)
  if (!steed) return
  const He = steed.female ? 'She' : 'He'
  if (steed.aiState === MonsterAIState.SLEEPING || (steed.frozenTimer ?? 0) > 0) {
    if (!g.rng.rn2(2)) {
      const asleep = steed.aiState === MonsterAIState.SLEEPING
      if (asleep) steed.aiState = MonsterAIState.WANDERING
      else if ((steed.frozenTimer ?? 0) > 2) steed.frozenTimer! -= 2
      else steed.frozenTimer = 0
      if ((steed.frozenTimer ?? 0) > 0) g.pline(`${He} stirs.`)
      else g.pline(`${He} rouses ${steed.female ? 'her' : 'him'}self!`)
    } else g.pline(`${He} does not respond.`)
    return
  }
  // the steed gets less tame, and may throw its rider
  if (steed.mtame) steed.mtame--
  if (!steed.mtame && steed.mleashed) mUnleash(g, steed, true)
  if (!steed.mtame || h.player.level + steed.mtame < g.rng.rnd(30 / 2 + 5)) {
    dismountSteed(g, 'thrown')
    return
  }
  g.pline(`${g.monName(steed, true)} gallops!`)
  h.ugallop = (h.ugallop ?? 0) + g.rng.rn1(20, 30)
}

/** uhitm.c joust(): 1 a successful joust, -1 one that breaks the lance, 0 none */
export function joust(g: GameEngine, lance: ItemInstance): number {
  const h = g.w.hero
  if (h.timeouts.stun || g.hasIntrinsic('fumbling')) return 0
  if (lance !== h.inv.weapon && (lance !== h.inv.swapWeapon || !h.inv.twoweap)) return 0
  let skill = h.skills[NetHackSkill.P_LANCE]?.level ?? SkillLevel.P_ISRESTRICTED
  if (h.inv.twoweap) skill = Math.min(skill, h.skills[NetHackSkill.P_TWO_WEAPON_COMBAT]?.level ?? SkillLevel.P_ISRESTRICTED)
  if (skill === SkillLevel.P_ISRESTRICTED) skill = SkillLevel.P_UNSKILLED
  // expert 80%, skilled 60%, basic 40%, unskilled 20%
  const roll = g.rng.rn2(5)
  if (roll < skill) {
    if (roll === 0 && g.rng.rn2(50) === 49 && !lance.oartifact) return -1
    return 1
  }
  return 0
}

/** dothrow.c mhurtle(): a jousted monster is knocked back a square */
export function mhurtle(g: GameEngine, mon: GameMonster, dx: number, dy: number): void {
  const L = g.level
  const x = mon.position.x + dx
  const y = mon.position.y + dy
  if (!L.isOk(x, y) || !L.isPassable(x, y) || L.boulderAt(x, y) || monsterManager.getMonsterAt(x, y, g.z) || (x === g.heroPos.x && y === g.heroPos.y)) return
  if (mon.monsterClass.size >= MonsterSize.MZ_HUGE) return
  monsterManager.moveMonster(mon.id, { x, y, z: g.z })
}
