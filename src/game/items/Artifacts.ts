// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Artifacts - a port of NetHack 3.6.7 artilist.h and artifact.c:
 *   artilist[]                 the 33 artifacts
 *   mk_artifact()              random artifacts and divine gifts
 *   exist_artifact(), nartifact_exist(), restrict_name()
 *   spec_applies(), spec_abon(), spec_dbon(), artifact_hit() (with
 *   Magicbane's Mb_hit, Vorpal Blade, the Tsurugi and life draining)
 *   touch_artifact()           blasting the unworthy
 *   defends(), defends_when_carried(), protects(), spec_ability()
 *   arti_cost()
 */

import type { MonsterClassData } from '../../types/monsters'
import type { ItemInstance } from './Items'
import { ObjectType } from '../../data/generated/objectData'
import { DamageType as AD, MonsterFlags2 } from '../../data/generated/nethackConstants'

const O = ObjectType

/* artifact.h SPFX_* */
export const SPFX = {
  NOGEN: 0x1, RESTR: 0x2, INTEL: 0x4, SPEAK: 0x8, SEEK: 0x10, WARN: 0x20, ATTK: 0x40, DEFN: 0x80,
  DRLI: 0x100, SEARCH: 0x200, BEHEAD: 0x400, HALRES: 0x800, ESP: 0x1000, STLTH: 0x2000, REGEN: 0x4000,
  EREGEN: 0x8000, HSPDAM: 0x10000, HPHDAM: 0x20000, TCTRL: 0x40000, LUCK: 0x80000, DMONS: 0x100000,
  DCLAS: 0x200000, DFLAG1: 0x400000, DFLAG2: 0x800000, DALIGN: 0x1000000, DBONUS: 0x1f00000,
  XRAY: 0x2000000, REFLECT: 0x4000000, PROTECT: 0x8000000
} as const

export interface ArtiAttack { adtyp: number; damn: number; damd: number }

export interface ArtifactDef {
  name: string
  otyp: number
  spfx: number
  cspfx: number
  /** monster type, class symbol or M2 flag the bonus applies to */
  mtype: number | string
  attk: ArtiAttack
  defn: number
  cary: number
  /** #invoke power (quest artifacts) */
  inv: string
  /** 1 lawful, 0 neutral, -1 chaotic, null unaligned */
  alignment: number | null
  role: string | null
  race: string | null
  cost: number
}

const NO = { adtyp: 0, damn: 0, damd: 0 }
const PHYS = (a: number, b: number) => ({ adtyp: AD.AD_PHYS, damn: a, damd: b })
const DRLI = (a: number, b: number) => ({ adtyp: AD.AD_DRLI, damn: a, damd: b })
const COLD = (a: number, b: number) => ({ adtyp: AD.AD_COLD, damn: a, damd: b })
const FIRE = (a: number, b: number) => ({ adtyp: AD.AD_FIRE, damn: a, damd: b })
const ELEC = (a: number, b: number) => ({ adtyp: AD.AD_ELEC, damn: a, damd: b })
const STUN = (a: number, b: number) => ({ adtyp: AD.AD_STUN, damn: a, damd: b })
const S = SPFX
const A = (name: string, otyp: number, spfx: number, cspfx: number, mtype: number | string, attk: ArtiAttack, defn: number, cary: number,
  inv: string, alignment: number | null, role: string | null, race: string | null, cost: number): ArtifactDef =>
  ({ name, otyp, spfx, cspfx, mtype, attk, defn, cary, inv, alignment, role, race, cost })

/** artilist.h, in order (index 0 is the dummy) */
export const ARTIFACTS: ArtifactDef[] = [
  A('', 0, 0, 0, 0, NO, 0, 0, '', null, null, null, 0),
  A('Excalibur', O.LONG_SWORD, S.NOGEN | S.RESTR | S.SEEK | S.DEFN | S.INTEL | S.SEARCH, 0, 0, PHYS(5, 10), AD.AD_DRLI, 0, '', 1, 'Knight', null, 4000),
  A('Stormbringer', O.RUNESWORD, S.RESTR | S.ATTK | S.DEFN | S.INTEL | S.DRLI, 0, 0, DRLI(5, 2), AD.AD_DRLI, 0, '', -1, null, null, 8000),
  A('Mjollnir', O.WAR_HAMMER, S.RESTR | S.ATTK, 0, 0, ELEC(5, 24), 0, 0, '', 0, 'Valkyrie', null, 4000),
  A('Cleaver', O.BATTLE_AXE, S.RESTR, 0, 0, PHYS(3, 6), 0, 0, '', 0, 'Barbarian', null, 1500),
  A('Grimtooth', O.ORCISH_DAGGER, S.RESTR | S.WARN | S.DFLAG2, 0, MonsterFlags2.M2_ELF, PHYS(2, 6), 0, 0, '', -1, null, 'Orc', 300),
  A('Orcrist', O.ELVEN_BROADSWORD, S.WARN | S.DFLAG2, 0, MonsterFlags2.M2_ORC, PHYS(5, 0), 0, 0, '', -1, null, 'Elf', 2000),
  A('Sting', O.ELVEN_DAGGER, S.WARN | S.DFLAG2, 0, MonsterFlags2.M2_ORC, PHYS(5, 0), 0, 0, '', -1, null, 'Elf', 800),
  A('Magicbane', O.ATHAME, S.RESTR | S.ATTK | S.DEFN, 0, 0, STUN(3, 4), AD.AD_MAGM, 0, '', 0, 'Wizard', null, 3500),
  A('Frost Brand', O.LONG_SWORD, S.RESTR | S.ATTK | S.DEFN, 0, 0, COLD(5, 0), AD.AD_COLD, 0, '', null, null, null, 3000),
  A('Fire Brand', O.LONG_SWORD, S.RESTR | S.ATTK | S.DEFN, 0, 0, FIRE(5, 0), AD.AD_FIRE, 0, '', null, null, null, 3000),
  A('Dragonbane', O.BROADSWORD, S.RESTR | S.DCLAS | S.REFLECT, 0, 'D', PHYS(5, 0), 0, 0, '', null, null, null, 500),
  A('Demonbane', O.LONG_SWORD, S.RESTR | S.DFLAG2, 0, MonsterFlags2.M2_DEMON, PHYS(5, 0), 0, 0, '', 1, null, null, 2500),
  A('Werebane', O.SILVER_SABER, S.RESTR | S.DFLAG2, 0, MonsterFlags2.M2_WERE, PHYS(5, 0), AD.AD_WERE, 0, '', null, null, null, 1500),
  A('Grayswandir', O.SILVER_SABER, S.RESTR | S.HALRES, 0, 0, PHYS(5, 0), 0, 0, '', 1, null, null, 8000),
  A('Giantslayer', O.LONG_SWORD, S.RESTR | S.DFLAG2, 0, MonsterFlags2.M2_GIANT, PHYS(5, 0), 0, 0, '', 0, null, null, 200),
  A('Ogresmasher', O.WAR_HAMMER, S.RESTR | S.DCLAS, 0, 'O', PHYS(5, 0), 0, 0, '', null, null, null, 200),
  A('Trollsbane', O.MORNING_STAR, S.RESTR | S.DCLAS, 0, 'T', PHYS(5, 0), 0, 0, '', null, null, null, 200),
  A('Vorpal Blade', O.LONG_SWORD, S.RESTR | S.BEHEAD, 0, 0, PHYS(5, 1), 0, 0, '', 0, null, null, 4000),
  A('Snickersnee', O.KATANA, S.RESTR, 0, 0, PHYS(0, 8), 0, 0, '', 1, 'Samurai', null, 1200),
  A('Sunsword', O.LONG_SWORD, S.RESTR | S.DFLAG2, 0, MonsterFlags2.M2_UNDEAD, PHYS(5, 0), AD.AD_BLND, 0, '', 1, null, null, 1500),
  A('The Orb of Detection', O.CRYSTAL_BALL, S.NOGEN | S.RESTR | S.INTEL, S.ESP | S.HSPDAM, 0, NO, 0, AD.AD_MAGM, 'invisibility', 1, 'Archeologist', null, 2500),
  A('The Heart of Ahriman', O.LUCKSTONE, S.NOGEN | S.RESTR | S.INTEL, S.STLTH, 0, PHYS(5, 0), 0, 0, 'levitation', 0, 'Barbarian', null, 2500),
  A('The Sceptre of Might', O.MACE, S.NOGEN | S.RESTR | S.INTEL | S.DALIGN, 0, 0, PHYS(5, 0), AD.AD_MAGM, 0, 'conflict', 1, 'Caveman', null, 2500),
  A('The Staff of Aesculapius', O.QUARTERSTAFF, S.NOGEN | S.RESTR | S.ATTK | S.INTEL | S.DRLI | S.REGEN, 0, 0, DRLI(0, 0), AD.AD_DRLI, 0, 'healing', 0, 'Healer', null, 5000),
  A('The Magic Mirror of Merlin', O.MIRROR, S.NOGEN | S.RESTR | S.INTEL | S.SPEAK, S.ESP, 0, NO, 0, AD.AD_MAGM, '', 1, 'Knight', null, 1500),
  A('The Eyes of the Overworld', O.LENSES, S.NOGEN | S.RESTR | S.INTEL | S.XRAY, 0, 0, NO, AD.AD_MAGM, 0, 'enlightening', 0, 'Monk', null, 2500),
  A('The Mitre of Holiness', O.HELM_OF_BRILLIANCE, S.NOGEN | S.RESTR | S.DFLAG2 | S.INTEL | S.PROTECT, 0, MonsterFlags2.M2_UNDEAD, NO, 0, AD.AD_FIRE, 'energy boost', 1, 'Priest', null, 2000),
  A('The Longbow of Diana', O.BOW, S.NOGEN | S.RESTR | S.INTEL | S.REFLECT, S.ESP, 0, PHYS(5, 0), 0, 0, 'create ammo', -1, 'Ranger', null, 4000),
  A('The Master Key of Thievery', O.SKELETON_KEY, S.NOGEN | S.RESTR | S.INTEL | S.SPEAK, S.WARN | S.TCTRL | S.HPHDAM, 0, NO, 0, 0, 'untrap', -1, 'Rogue', null, 3500),
  A('The Tsurugi of Muramasa', O.TSURUGI, S.NOGEN | S.RESTR | S.INTEL | S.BEHEAD | S.LUCK | S.PROTECT, 0, 0, PHYS(0, 8), 0, 0, '', 1, 'Samurai', null, 4500),
  A('The Platinum Yendorian Express Card', O.CREDIT_CARD, S.NOGEN | S.RESTR | S.INTEL | S.DEFN, S.ESP | S.HSPDAM, 0, NO, 0, AD.AD_MAGM, 'charge', 0, 'Tourist', null, 7000),
  A('The Orb of Fate', O.CRYSTAL_BALL, S.NOGEN | S.RESTR | S.INTEL | S.LUCK, S.WARN | S.HSPDAM | S.HPHDAM, 0, NO, 0, 0, 'level teleport', 0, 'Valkyrie', null, 3500),
  A('The Eye of the Aethiopica', O.AMULET_OF_ESP, S.NOGEN | S.RESTR | S.INTEL, S.EREGEN | S.HSPDAM, 0, NO, AD.AD_MAGM, 0, 'create portal', 0, 'Wizard', null, 4000)
]

export const ART = Object.fromEntries(ARTIFACTS.map((a, i) => [a.name.replace(/^The /, '').replace(/[^A-Za-z]/g, '_').toUpperCase(), i])) as Record<string, number>

/* ------------------------------------------------------------------ */
/* per-game state                                                      */
/* ------------------------------------------------------------------ */

export interface ArtifactState {
  /** artiexist[] */
  exist: boolean[]
  /** artidisco[]: artifacts the hero has identified */
  discovered: number[]
  /** u.ugifts */
  gifts: number
}

export const newArtifactState = (): ArtifactState => ({ exist: new Array(ARTIFACTS.length).fill(false), discovered: [], gifts: 0 })

let state: ArtifactState = newArtifactState()
export function setArtifactState(s: ArtifactState): void {
  state = s
}
export function artifactState(): ArtifactState {
  return state
}

export const getArtifact = (obj: ItemInstance | null | undefined): ArtifactDef | null =>
  obj && obj.oartifact ? ARTIFACTS[obj.oartifact] ?? null : null

export function nartifactExist(): number {
  return state.exist.filter(Boolean).length
}

/** artifact.c artifact_name(): the artifact a name refers to, for a given type */
export function artifactByName(name: string, otyp?: number): number {
  const n = name.toLowerCase().replace(/^the /, '')
  return ARTIFACTS.findIndex((a, i) => i > 0 && a.name.toLowerCase().replace(/^the /, '') === n && (otyp === undefined || a.otyp === otyp))
}

/** make obj the artifact m */
export function christen(obj: ItemInstance, m: number): ItemInstance {
  obj.oartifact = m
  obj.oname = ARTIFACTS[m].name
  state.exist[m] = true
  return obj
}

/**
 * artifact.c mk_artifact(): with alignment === undefined, maybe turn obj
 * into an artifact of its own type; otherwise pick a gift for that
 * alignment and role (returns the artifact number, the caller makes the
 * object).
 */
export function mkArtifact(rn2: (n: number) => number, obj: ItemInstance | null, alignment?: number | null,
  hero?: { role: string; race: string; raceHostile: (race: string) => boolean }, unique = false): number {
  const byAlign = alignment !== undefined
  const eligible: number[] = []
  let altn = 0
  for (let m = 1; m < ARTIFACTS.length; m++) {
    const a = ARTIFACTS[m]
    if (state.exist[m] || a.spfx & SPFX.NOGEN || unique) continue
    if (!byAlign) {
      if (obj && a.otyp === obj.otyp) eligible.push(m)
      continue
    }
    if ((a.alignment === alignment || a.alignment === null) && (!a.race || !hero?.raceHostile(a.race))) {
      if (hero && a.role === hero.role) {
        eligible.length = 0
        eligible.push(m)
        altn = 0
        break
      }
      if (a.alignment !== null || state.gifts > 0) eligible.push(m)
      else if (!eligible.length) {
        eligible.splice(altn, 0, m)
        altn++
      }
    }
  }
  if (!eligible.length) return 0
  const m = eligible[rn2(eligible.length)]
  if (obj) christen(obj, m)
  else state.exist[m] = true
  return m
}

/** artifact.c restrict_name(): can't name this object that */
export function restrictName(obj: ItemInstance, name: string): boolean {
  const n = name.toLowerCase().replace(/^the /, '')
  for (let m = 1; m < ARTIFACTS.length; m++) {
    const a = ARTIFACTS[m]
    if (a.otyp !== obj.otyp) continue
    if (a.name.toLowerCase().replace(/^the /, '') === n) return (a.spfx & (SPFX.NOGEN | SPFX.RESTR)) !== 0 || obj.quan > 1
  }
  return false
}

export const specAbility = (obj: ItemInstance | null | undefined, abil: number) => {
  const a = getArtifact(obj)
  return !!a && (a.spfx & abil) !== 0
}

/** confers_luck() */
export const confersLuck = (obj: ItemInstance) => obj.otyp === O.LUCKSTONE || specAbility(obj, SPFX.LUCK)

/** defends() (wielded) / defends_when_carried() */
export const defends = (adtyp: number, obj: ItemInstance | null | undefined) => getArtifact(obj)?.defn === adtyp
export const defendsWhenCarried = (adtyp: number, obj: ItemInstance | null | undefined) => getArtifact(obj)?.cary === adtyp

/** arti_cost() */
export function artiCost(obj: ItemInstance, baseCost: number): number {
  const a = getArtifact(obj)
  if (!a) return baseCost
  return a.cost ? a.cost : 100 * baseCost
}

/* ------------------------------------------------------------------ */
/* combat                                                               */
/* ------------------------------------------------------------------ */

/** the defender, hero or monster, as artifact.c sees it */
export interface ArtiTarget {
  m: MonsterClassData
  /** monster alignment (or the hero's) */
  align: number
  isHero: boolean
  resists: (adtyp: number) => boolean
  /** the defender's weapon, for the defends() check */
  weapon?: ItemInstance | null
  heroRaceFlag?: number
}

/** artifact.c spec_applies() */
export function specApplies(a: ArtifactDef, t: ArtiTarget, rn2: (n: number) => number): boolean {
  if (!(a.spfx & (SPFX.DBONUS | SPFX.ATTK))) return a.attk.adtyp === AD.AD_PHYS
  const m = t.m
  if (a.spfx & SPFX.DMONS) return m.name === a.mtype
  if (a.spfx & SPFX.DCLAS) return m.symbol === a.mtype
  if (a.spfx & SPFX.DFLAG1) return (m.flags1 & (a.mtype as number)) !== 0
  if (a.spfx & SPFX.DFLAG2) return (m.flags2 & (a.mtype as number)) !== 0 || (t.isHero && ((t.heroRaceFlag ?? 0) & (a.mtype as number)) !== 0)
  if (a.spfx & SPFX.DALIGN) return t.isHero ? t.align !== a.alignment : Math.sign(t.align) !== a.alignment
  if (a.spfx & SPFX.ATTK) {
    if (t.weapon && defends(a.attk.adtyp, t.weapon)) return false
    switch (a.attk.adtyp) {
      case AD.AD_FIRE:
      case AD.AD_COLD:
      case AD.AD_ELEC:
      case AD.AD_DRST:
      case AD.AD_DRLI:
      case AD.AD_STON:
        return !t.resists(a.attk.adtyp)
      case AD.AD_MAGM:
      case AD.AD_STUN:
        return t.isHero ? !t.resists(AD.AD_MAGM) : !(rn2(100) < m.magicResistance)
    }
  }
  return false
}

/** spec_abon(): to-hit bonus */
export function specAbon(obj: ItemInstance | null | undefined, t: ArtiTarget, rng: { rnd: (n: number) => number; rn2: (n: number) => number }): number {
  const a = getArtifact(obj)
  if (a && a.attk.damn && specApplies(a, t, rng.rn2)) return rng.rnd(a.attk.damn)
  return 0
}

/** spec_dbon(): damage bonus; returns [bonus, applies] */
export function specDbon(obj: ItemInstance | null | undefined, t: ArtiTarget, tmp: number,
  rng: { rnd: (n: number) => number; rn2: (n: number) => number }): [number, boolean] {
  const a = getArtifact(obj)
  if (!a || (a.attk.adtyp === AD.AD_PHYS && !a.attk.damn && !a.attk.damd)) return [0, false]
  const applies = obj!.oartifact === ART.GRIMTOOTH ? true : specApplies(a, t, rng.rn2)
  if (!applies) return [0, false]
  return [a.attk.damd ? rng.rnd(a.attk.damd) : Math.max(tmp, 1), true]
}

/** what artifact_hit() asks of the game */
export interface ArtiHitContext {
  rng: { rnd: (n: number) => number; rn2: (n: number) => number }
  pline: (s: string) => void
  /** "the jackal" / "you" */
  hittee: string
  /** attacker's name for messages (Monnam) or "You" */
  attacker: string
  youAttack: boolean
  youDefend: boolean
  visible: boolean
  defenderHP: number
  defenderLevel: number
  defenderBig: boolean
  defenderHasHead: boolean
  defenderNonliving: boolean
  defenderAmorphous: boolean
  defenderName: string
  /** life drain on a monster defender: lose a level and max HP */
  drainMonster?: () => number
  /** drain the hero */
  drainHero?: () => void
  /** heal the attacker (Stormbringer) */
  healAttacker?: (n: number) => void
  stunDefender?: () => void
  confuseDefender?: () => void
  scareDefender?: () => void
  cancelDefender?: () => boolean
  probeDefender?: () => void
}

/** artifact.c artifact_hit(): extra damage and special effects. Returns the new damage. */
export function artifactHit(obj: ItemInstance, t: ArtiTarget, dmgIn: number, dieroll: number, c: ArtiHitContext): number {
  let dmg = dmgIn
  const a = getArtifact(obj)
  if (!a) return dmg
  const [bonus, applies] = specDbon(obj, t, dmg, c.rng)
  dmg += bonus
  const realizes = c.youDefend || c.visible
  const end = applies ? '!' : '.'
  if (a.attk.adtyp === AD.AD_FIRE && a.spfx & SPFX.ATTK) {
    if (realizes) c.pline(`The fiery blade ${!applies ? 'hits' : t.m.name === 'water elemental' ? 'vaporizes part of' : 'burns'} ${c.hittee}${end}`)
    return dmg
  }
  if (a.attk.adtyp === AD.AD_COLD && a.spfx & SPFX.ATTK) {
    if (realizes) c.pline(`The ice-cold blade ${!applies ? 'hits' : 'freezes'} ${c.hittee}${end}`)
    return dmg
  }
  if (a.attk.adtyp === AD.AD_ELEC && a.spfx & SPFX.ATTK) {
    if (realizes) c.pline(`The massive hammer hits${!applies ? '' : '!  Lightning strikes'} ${c.hittee}${end}`)
    return dmg
  }
  if (a.attk.adtyp === AD.AD_STUN && dieroll <= 8) return mbHit(obj, dmg, dieroll, applies, c)
  if (!applies) return dmg
  if (a.spfx & SPFX.BEHEAD) {
    if (obj.oartifact === ART.TSURUGI_OF_MURAMASA && dieroll === 1) {
      if (c.defenderBig) {
        c.pline(c.youAttack ? `You slice deeply into ${c.hittee}!` : `${c.attacker} cuts deeply into ${c.hittee}!`)
        return dmg * 2
      }
      c.pline(`The razor-sharp blade cuts ${c.hittee} in half!`)
      return 2 * c.defenderHP + 200
    }
    if (obj.oartifact === ART.VORPAL_BLADE && (dieroll === 1 || t.m.name === 'jabberwock')) {
      if (!c.defenderHasHead) {
        c.pline(c.youAttack ? `Somehow, you miss ${c.hittee} wildly.` : `Somehow, ${c.attacker.toLowerCase()} misses wildly.`)
        return 0
      }
      if (c.defenderAmorphous) {
        c.pline(`Vorpal Blade slices through ${c.youDefend ? 'your' : `${c.hittee}'s`} neck.`)
        return dmg
      }
      c.pline(`Vorpal Blade ${c.rng.rn2(2) ? 'beheads' : 'decapitates'} ${c.hittee}!`)
      return 2 * c.defenderHP + 200
    }
  }
  if (a.spfx & SPFX.DRLI) {
    const life = c.defenderNonliving ? 'animating force' : 'life'
    if (!c.youDefend) {
      if (c.visible) c.pline(obj.oartifact === ART.STORMBRINGER ? `The black blade draws the ${life} from ${c.hittee}!` : `The ${a.name.replace(/^The /, '')} draws the ${life} from ${c.hittee}!`)
      if (c.defenderLevel === 0) return 2 * c.defenderHP + 200
      const drain = c.drainMonster ? c.drainMonster() : 0
      dmg += drain
      if (Math.floor(drain / 2)) c.healAttacker?.(Math.floor(drain / 2))
      return dmg
    }
    c.pline(obj.oartifact === ART.STORMBRINGER ? `The black blade drains your ${life}!` : `The ${a.name.replace(/^The /, '')} drains your ${life}!`)
    c.drainHero?.()
    return dmg
  }
  return dmg
}

/** artifact.c Mb_hit(): Magicbane */
function mbHit(mb: ItemInstance, dmg: number, dieroll0: number, applies: boolean, c: ArtiHitContext): number {
  let dieroll = dieroll0
  let scareDieroll = 4
  if (mb.spe >= 3) scareDieroll = Math.floor(scareDieroll / (1 << Math.floor(mb.spe / 3)))
  if (!applies) dieroll += 1
  let doStun = Math.max(mb.spe, 0) < c.rng.rn2(applies ? 11 : 7)
  let idx = 0 // probe
  if (doStun) idx = 1
  if (dieroll <= scareDieroll) idx = 2
  if (dieroll <= Math.floor(scareDieroll / 2)) idx = 3
  const verb = ['probes', 'stuns', 'scares', 'cancels'][idx]
  c.pline(`The magic-absorbing blade ${verb} ${c.hittee}!`)
  if (idx === 3) {
    if (c.cancelDefender?.()) doStun = false
  } else if (idx === 2) {
    c.scareDefender?.()
    doStun = false
  } else if (idx === 0) {
    if (c.youAttack && (mb.spe === 0 || !c.rng.rn2(3 * Math.abs(mb.spe)))) {
      c.pline('The probe is insightful.')
      c.probeDefender?.()
    }
  }
  if (doStun) c.stunDefender?.()
  if (!c.rng.rn2(12)) c.confuseDefender?.()
  return dmg
}

/** artifact.c touch_artifact(): 'blasted' damage, and whether it can be held */
export function touchArtifact(obj: ItemInstance, who: { role: string; race: string; align: number; alignRecord: number; isHero: boolean; target: ArtiTarget },
  rn2: (n: number) => number): { blast: boolean; selfWilled: boolean; canHold: boolean } {
  const a = getArtifact(obj)
  if (!a) return { blast: false, selfWilled: false, canHold: true }
  const selfWilled = (a.spfx & SPFX.INTEL) !== 0
  const badclass = selfWilled && ((!!a.role && a.role !== who.role) || (!!a.race && a.race !== who.race))
  let badalign = (a.spfx & SPFX.RESTR) !== 0 && a.alignment !== null && (a.alignment !== who.align || who.alignRecord < 0)
  if (!badalign && a.spfx & SPFX.DBONUS) {
    const only: ArtifactDef = { ...a, spfx: a.spfx & SPFX.DBONUS }
    badalign = specApplies(only, who.target, rn2)
  }
  const blast = ((badclass || badalign) && selfWilled) || (badalign && (!who.isHero || !rn2(4)))
  return { blast, selfWilled, canHold: !(badclass && badalign && selfWilled) }
}

/* ------------------------------------------------------------------ */
/* intrinsics                                                           */
/* ------------------------------------------------------------------ */

const DEFN_PROP: Record<number, string> = {
  [AD.AD_FIRE]: 'fire_resistance', [AD.AD_COLD]: 'cold_resistance', [AD.AD_ELEC]: 'shock_resistance',
  [AD.AD_MAGM]: 'magic_resistance', [AD.AD_DISN]: 'disint_resistance', [AD.AD_DRST]: 'poison_resistance',
  [AD.AD_DRLI]: 'drain_resistance'
}
const SPFX_PROP: Array<[number, string]> = [
  [SPFX.SEARCH, 'searching'], [SPFX.HALRES, 'halluc_resistance'], [SPFX.ESP, 'telepathy'], [SPFX.STLTH, 'stealth'],
  [SPFX.REGEN, 'regeneration'], [SPFX.TCTRL, 'teleport_control'], [SPFX.WARN, 'warning'], [SPFX.EREGEN, 'energy_regeneration'],
  [SPFX.HSPDAM, 'half_spell_damage'], [SPFX.HPHDAM, 'half_physical_damage'], [SPFX.XRAY, 'xray'],
  [SPFX.REFLECT, 'reflection'], [SPFX.PROTECT, 'protection']
]

/**
 * set_artifact_intrinsic(): does this artifact give the property?
 * active = wielded (weapons) or worn (armor/amulets): defn + spfx;
 * otherwise merely carried: cary + cspfx.
 */
export function artifactConfers(obj: ItemInstance, prop: string, active: boolean): boolean {
  const a = getArtifact(obj)
  if (!a) return false
  const dtyp = active ? a.defn : a.cary
  if (dtyp && DEFN_PROP[dtyp] === prop) return true
  const spfx = active ? a.spfx : a.cspfx
  // Sting and Orcrist warn only of orcs; handled as warning all the same
  return SPFX_PROP.some(([f, p]) => p === prop && (spfx & f) !== 0)
}

/** quest.h is_quest_artifact(): the hero's own quest artifact */
export const isQuestArtifact = (m: number, role: string) => m >= ART.ORB_OF_DETECTION && ARTIFACTS[m].role === role
