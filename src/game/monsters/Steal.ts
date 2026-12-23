// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Theft and seduction - a port of NetHack 3.6.7:
 *   steal.c  steal(), stealarm(), stealgold(), somegold(), equipname(),
 *            remove_worn_item()
 *   mhitu.c  doseduce(), mayberem() (incubi and succubi)
 */

import type { GameEngine } from '../GameEngine'
import type { GameMonster } from '../../types/gameMonster'
import { MonsterDisposition } from '../../types/gameMonster'
import { monsterManager } from '../../systems/monsterManager'
import { EquipmentSlot } from '../../types/inventory'
import { ObjectClass, ObjectMaterial, ArmorType } from '../../types/objects'
import { ObjectType as O, objDef, xname, type ItemInstance } from '../items/Items'
import { MonsterFlags1, MonsterFlags2, DamageType as AD } from '../../data/generated/nethackConstants'
import { MONSTER_LIST } from '../../data/monsters'
import { mpickobj, wornIn } from './MonsterItems'
import { canCarry } from './Pets'
import { teleRestrict, monstone, touchPetrifies } from './MonFight'
import { monflee } from '../combat/Melee'

const isAnimal = (m: GameMonster) => (m.monsterClass.flags1 & MonsterFlags1.M1_ANIMAL) !== 0
const isMetallic = (o: ItemInstance) => { const m = objDef(o.otyp).material; return m >= ObjectMaterial.IRON && m <= ObjectMaterial.MITHRIL }

/** objnam.c cloak_simple_name() */
function cloakName(o: ItemInstance | undefined): string {
  if (!o) return 'cloak'
  if (o.otyp === O.ROBE) return 'robe'
  if (o.otyp === O.MUMMY_WRAPPING) return 'wrapping'
  if (o.otyp === O.ALCHEMY_SMOCK) return objDef(o.otyp).description === 'apron' ? 'apron' : 'smock'
  return 'cloak'
}
/** objnam.c suit_simple_name() */
function suitName(o: ItemInstance | undefined): string {
  if (!o) return 'suit'
  const n = objDef(o.otyp).name
  if (n.endsWith('dragon scale mail')) return 'dragon mail'
  if (n.endsWith('dragon scales')) return 'dragon scales'
  if (/mail$/.test(n)) return 'mail'
  if (/jacket$/.test(n)) return 'jacket'
  return 'suit'
}
/** objnam.c helm_simple_name() */
const helmName = (o: ItemInstance | undefined) => (o && isMetallic(o) && o.otyp !== O.HELM_OF_BRILLIANCE ? 'helm' : 'hat')

/** steal.c equipname() */
function equipname(g: GameEngine, o: ItemInstance): string {
  const inv = g.w.hero.inv
  if (o === inv.getEquipped(EquipmentSlot.SHIRT)) return 'shirt'
  if (o === inv.getEquipped(EquipmentSlot.BOOTS)) return 'boots'
  if (o === inv.getEquipped(EquipmentSlot.SHIELD)) return 'shield'
  if (o === inv.getEquipped(EquipmentSlot.GLOVES)) return 'gloves'
  if (o === inv.getEquipped(EquipmentSlot.CLOAK)) return cloakName(o)
  if (o === inv.getEquipped(EquipmentSlot.HELMET)) return helmName(o)
  return suitName(o)
}

/** steal.c remove_worn_item(): take something off the hero, whatever it is */
export function removeWornItem(g: GameEngine, o: ItemInstance): void {
  const h = g.w.hero
  const inv = h.inv
  if (inv.weapon === o) inv.wield(null)
  if (h.blindfolded === o.oid) {
    h.blindfolded = undefined
    g.updateVision()
  }
  if (!inv.isWorn(o)) return
  const c = objDef(o.otyp).objectClass
  if (c === ObjectClass.RING_CLASS || c === ObjectClass.AMULET_CLASS) inv.remove(o)
  else inv.takeOff(o)
  g.updateVision()
}

/** steal.c somegold(): how much of the hero's gold a leprechaun takes */
function somegold(g: GameEngine, lmoney: number): number {
  const ig = lmoney
  if (ig < 50) return ig
  if (ig < 100) return g.rng.rn1(ig - 25 + 1, 25)
  if (ig < 500) return g.rng.rn1(ig - 50 + 1, 50)
  if (ig < 1000) return g.rng.rn1(ig - 100 + 1, 100)
  if (ig < 5000) return g.rng.rn1(ig - 500 + 1, 500)
  if (ig < 10000) return g.rng.rn1(ig - 1000 + 1, 1000)
  return g.rng.rn1(ig - 5000 + 1, 5000)
}

/** steal.c stealgold(): a leprechaun takes gold from the floor or your purse */
export function stealgold(g: GameEngine, mon: GameMonster): void {
  const h = g.w.hero
  const L = g.level
  const fgold = L.objectsAt(g.heroPos.x, g.heroPos.y).find(o => o.otyp === O.GOLD_PIECE)
  const ygold = h.inv.getItems().find(o => o.otyp === O.GOLD_PIECE)
  const flee = () => {
    if (!teleRestrict(g, mon)) g.rlocMonster(mon)
    monflee(g, mon, 0, false)
  }
  if (fgold && (!ygold || fgold.quan > ygold.quan || !g.rng.rn2(5))) {
    L.removeObject(fgold, g.heroPos.x, g.heroPos.y)
    mpickobj(mon, fgold)
    g.pline(`${g.monName(mon, true)} quickly snatches some gold from between your feet!`)
    if (!ygold || !g.rng.rn2(5)) flee()
  } else if (ygold) {
    const tmp = Math.min(somegold(g, ygold.quan), ygold.quan)
    let taken = ygold
    if (tmp < ygold.quan) {
      ygold.quan -= tmp
      taken = { ...ygold, quan: tmp, oid: g.newObject(O.GOLD_PIECE, false).oid }
    } else h.inv.removeItem(ygold)
    mpickobj(mon, taken)
    g.pline('Your purse feels lighter.')
    flee()
  }
}

/**
 * steal.c steal(): a nymph or monkey takes something; worn armor takes the
 * hero a few turns to hand over (stealarm).  -1 = the thief died,
 * 0 = it stays, 1 = it got something (or nothing) and may run off
 */
export function steal(g: GameEngine, mon: GameMonster, namebuf: { s: string }): number {
  const h = g.w.hero
  const inv = h.inv
  namebuf.s = ''
  if (Math.max(Math.abs(mon.position.x - g.heroPos.x), Math.abs(mon.position.y - g.heroPos.y)) > 1) return 0
  g.stopOccupation()
  const items = inv.getItems().filter(o => o.otyp !== O.GOLD_PIECE)
  const Mon = g.monName(mon, true)
  const nothing = () => {
    if (g.heroBlind()) g.pline('Somebody tries to rob you, but finds nothing to steal.')
    else if (inv.getItems().some(o => o.otyp === O.GOLD_PIECE)) g.pline(`${Mon} tries to rob you, but isn't interested in gold.`)
    else g.pline(`${Mon} tries to rob you, but there is nothing to steal!`)
    return 1
  }
  if (!items.length) return nothing()
  const monkey = isAnimal(mon)
  const at = (s: EquipmentSlot) => inv.getEquipped(s)
  const gloves = at(EquipmentSlot.GLOVES)
  let otmp: ItemInstance | undefined
  // a ring of adornment is too pretty to pass up
  if (!monkey && !gloves) {
    const l = at(EquipmentSlot.LEFT_RING)
    const r = at(EquipmentSlot.RIGHT_RING)
    if (l?.otyp === O.RIN_ADORNMENT) otmp = l
    else if (r?.otyp === O.RIN_ADORNMENT) otmp = r
  }
  let retry = 0
  const wornArmorOrAcc = (o: ItemInstance) => inv.isWorn(o) && [ObjectClass.ARMOR_CLASS, ObjectClass.RING_CLASS, ObjectClass.AMULET_CLASS].includes(objDef(o.otyp).objectClass)
  const pick = () => {
    const suit = at(EquipmentSlot.SUIT)
    const cloak = at(EquipmentSlot.CLOAK)
    const cands = items.filter(o => !suit || o !== cloak)
    let tmp = cands.reduce((n, o) => n + (wornArmorOrAcc(o) ? 5 : 1), 0)
    if (!tmp) return undefined
    tmp = g.rng.rn2(tmp)
    let o: ItemInstance | undefined
    for (o of cands) {
      tmp -= wornArmorOrAcc(o) ? 5 : 1
      if (tmp < 0) break
    }
    if (!o) return undefined
    // gloves come off before rings; a wielded weapon before gloves; the cloak before what's under it
    if ((o === at(EquipmentSlot.LEFT_RING) || o === at(EquipmentSlot.RIGHT_RING)) && gloves) o = gloves
    if (o === gloves && inv.weapon) o = inv.weapon
    else if (o === suit && cloak) o = cloak
    else if (o === at(EquipmentSlot.SHIRT) && cloak) o = cloak
    else if (o === at(EquipmentSlot.SHIRT) && suit) o = suit
    return o
  }
  if (!otmp) {
    otmp = pick()
    if (!otmp) return nothing()
  }
  if (otmp.oid === h.stealoid) return 0
  const cantTake = (o: ItemInstance) => {
    const how = ['steal', 'snatch', 'grab', 'take'][g.rng.rn2(4)]
    const worn = objDef(o.otyp).objectClass === ObjectClass.ARMOR_CLASS && inv.isWorn(o)
    g.pline(`${Mon} tries to ${how} ${worn ? `your ${equipname(g, o)}` : `your ${xname(o, g.w.knowledge)}`} but gives up.`)
    return g.rng.rn2(Math.floor(items.length / 5) + 2) ? 0 : 1
  }
  while (otmp.otyp === O.BOULDER && !(mon.monsterClass.flags2 & MonsterFlags2.M2_ROCKTHROW)) {
    if (retry++) return cantTake(otmp)
    otmp = pick()
    if (!otmp) return nothing()
  }
  // animals can't overcome curse stickiness
  if (monkey) {
    const wep = inv.weapon
    const welded = !!wep?.cursed && objDef(wep.otyp).objectClass === ObjectClass.WEAPON_CLASS
    const ostuck = (otmp.cursed && (inv.isWorn(otmp) || inv.weapon === otmp)) || (otmp === at(EquipmentSlot.RIGHT_RING) && welded) ||
      (otmp === at(EquipmentSlot.LEFT_RING) && welded && !!objDef(wep!.otyp).big)
    if (ostuck || canCarry(mon, otmp) === 0) return cantTake(otmp)
  }
  let named = false
  if (wornArmorOrAcc(otmp)) {
    const c = objDef(otmp.otyp).objectClass
    if (c === ObjectClass.ARMOR_CLASS) {
      const armordelay = objDef(otmp.otyp).delay ?? 0
      if (monkey) {
        // animals usually don't have the patience for armor that takes time
        if (armordelay >= 1 && g.rng.rn2(10)) return cantTake(otmp)
        removeWornItem(g, otmp)
      } else {
        const curssv = otmp.cursed
        const seen = g.canSpotMonster(mon)
        const slowly = armordelay >= 1 || h.helpless > 0
        if (h.helpless && h.helplessReason === 'sleeping') {
          h.helpless = 0
          h.helplessReason = ''
        }
        const what = equipname(g, otmp)
        if (h.female) {
          g.pline(`${!seen ? 'She' : Mon} charms you.  You gladly ${curssv ? 'let her take' : !slowly ? 'hand over' : 'start removing'} your ${what}.`)
        } else {
          g.pline(`${!seen ? 'She' : Mon.replace(/^(The|the) /, '$1 beautiful ')} seduces you and ${curssv ? 'helps you to take' : !slowly ? 'you take' : 'you start taking'} off your ${what}.`)
        }
        named = true
        removeWornItem(g, otmp)
        if (armordelay > 0) {
          // stealarm() happens when the hero is done taking it off
          h.stealoid = otmp.oid
          h.stealmid = mon.id
          g.makeHelpless(armordelay, 'taking off clothes', '')
          h.afternmv = 'stealarm'
          return 0
        }
      }
    } else removeWornItem(g, otmp)
  } else removeWornItem(g, otmp)
  namebuf.s = `your ${xname(otmp, g.w.knowledge)}`
  if (!g.hasIntrinsic('conflict')) mon.mavenge = true
  inv.removeItem(otmp)
  g.pline(`${named ? 'She' : Mon} stole ${g.itemName(otmp)}.`)
  const petrify = otmp.otyp === O.CORPSE && otmp.corpsenm !== undefined && touchPetrifies(MONSTER_LIST[otmp.corpsenm])
  mpickobj(mon, otmp)
  if (petrify && !wornIn(mon, ArmorType.ARM_GLOVES)) {
    if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} turns to stone!`)
    monstone(g, mon)
    return -1
  }
  return h.helpless > 0 ? 0 : 1
}

/** steal.c stealarm(): the thief takes the armor the hero has just taken off */
export function stealarm(g: GameEngine): void {
  const h = g.w.hero
  const otmp = h.inv.getItems().find(o => o.oid === h.stealoid)
  const mon = h.stealmid ? monsterManager.getMonster(h.stealmid) : undefined
  h.stealoid = undefined
  h.stealmid = undefined
  if (!otmp || !mon || mon.currentHP <= 0) return
  if (!mon.monsterClass.attacks.some(a => a.damageType === AD.AD_SITM)) return
  h.inv.removeItem(otmp)
  g.pline(`${g.monName(mon, true)} steals ${g.itemName(otmp)}!`)
  mpickobj(mon, otmp)
  monflee(g, mon, 0, false)
  if (!teleRestrict(g, mon)) g.rlocMonster(mon)
}

/* ------------------------------------------------------------------ */
/* incubi and succubi                                                  */
/* ------------------------------------------------------------------ */

type Step = (next: () => void) => void

/** run steps one after another; a step may wait for a yes/no answer */
function runSteps(steps: Step[], done: () => void): void {
  const go = (i: number) => { if (i >= steps.length) done(); else steps[i](() => go(i + 1)) }
  go(0)
}

/** mhitu.c mayberem(): "Shall I remove your cloak, lover?" */
function mayberem(g: GameEngine, mon: GameMonster, who: string, slot: EquipmentSlot, str: () => string): Step {
  return next => {
    const h = g.w.hero
    const obj = h.inv.getEquipped(slot)
    if (!obj || Math.max(Math.abs(mon.position.x - g.heroPos.x), Math.abs(mon.position.y - g.heroPos.y)) > 1) return next()
    const name = str()
    if (h.timeouts.deaf) {
      g.pline(`${who} takes off your ${name}.`)
    } else if (g.rng.rn2(20) < h.player.attributes.charisma) {
      const pet = !g.rng.rn2(2) ? 'lover' : !g.rng.rn2(2) ? 'dear' : 'sweetheart'
      return g.yn(`"Shall I remove your ${name}, ${pet}?"`, c => {
        if (c === 'y') removeWornItem(g, obj)
        next()
      })
    } else {
      const why = slot === EquipmentSlot.SUIT ? "let's get a little closer" : slot === EquipmentSlot.CLOAK || slot === EquipmentSlot.SHIELD ? "it's in the way"
        : slot === EquipmentSlot.BOOTS ? 'let me rub your feet' : slot === EquipmentSlot.GLOVES ? "they're too clumsy"
          : slot === EquipmentSlot.SHIRT ? 'let me massage you' : 'let me run my fingers through your hair'
      g.pline(`"Take off your ${name}; ${why}."`)
    }
    removeWornItem(g, obj)
    next()
  }
}

/**
 * mhitu.c doseduce(): an incubus or succubus.  true if the encounter happened
 * (the attack is over); prompts are answered before the rest plays out
 */
export function doseduce(g: GameEngine, mon: GameMonster): boolean {
  const h = g.w.hero
  const inv = h.inv
  const p = h.player
  const fem = mon.monsterClass.name === 'succubus'
  const he = fem ? 'she' : 'he'
  if (mon.mcan || mon.specUsed) {
    g.pline(`${g.monName(mon, true)} acts as though ${he} has got a ${mon.mcan ? 'severe ' : ''}headache.`)
    return false
  }
  if (h.helpless && (h.helplessReason === 'sleeping' || h.helplessReason === 'fainted')) {
    g.pline(`${g.monName(mon, true)} seems dismayed at your lack of response.`)
    return false
  }
  const seewho = g.canSeeMonster(mon)
  if (!seewho) g.pline('Someone caresses you...')
  else g.pline(`You feel very attracted to ${g.monName(mon)}.`)
  const who = !seewho ? (fem ? 'She' : 'He') : g.monName(mon, true)
  const wep = inv.weapon
  let triedGloves = !!wep?.cursed && objDef(wep.otyp).objectClass === ObjectClass.WEAPON_CLASS
  const steps: Step[] = []
  const at = (s: EquipmentSlot) => inv.getEquipped(s)
  // rings of adornment
  for (const ring of inv.getItems().filter(o => o.otyp === O.RIN_ADORNMENT)) {
    steps.push(next => {
      if (!inv.getItems().includes(ring)) return next()
      if (fem) {
        const worn = inv.isWorn(ring)
        const take = () => {
          g.w.knowledge.discover(O.RIN_ADORNMENT)
          removeWornItem(g, ring)
          inv.removeItem(ring)
          mpickobj(mon, ring)
          next()
        }
        const ask = () => {
          if (worn && at(EquipmentSlot.GLOVES)) return next()
          if (!h.timeouts.deaf && g.rng.rn2(20) < p.attributes.charisma) {
            g.w.knowledge.discover(O.RIN_ADORNMENT)
            g.yn(`"That ${xname(ring, g.w.knowledge)} looks pretty.  May I have it?"`, c => (c === 'y' ? take() : next()))
          } else {
            g.pline(`${who} decides she'd like your ${xname(ring, g.w.knowledge)}, and takes it.`)
            take()
          }
        }
        if (worn && at(EquipmentSlot.GLOVES) && !triedGloves) {
          triedGloves = true
          mayberem(g, mon, who, EquipmentSlot.GLOVES, () => 'gloves')(ask)
        } else ask()
      } else {
        const l = at(EquipmentSlot.LEFT_RING)
        const r = at(EquipmentSlot.RIGHT_RING)
        if ((l?.otyp === O.RIN_ADORNMENT && r?.otyp === O.RIN_ADORNMENT) || ring === l || ring === r) return next()
        const putOn = () => {
          if (at(EquipmentSlot.GLOVES)) return next()
          g.w.knowledge.discover(O.RIN_ADORNMENT)
          const r2 = at(EquipmentSlot.RIGHT_RING)
          const l2 = at(EquipmentSlot.LEFT_RING)
          if (!r2) {
            g.pline(`${who} puts the ${xname(ring, g.w.knowledge)} on your right hand.`)
            inv.putOn(ring, true)
          } else if (!l2) {
            g.pline(`${who} puts the ${xname(ring, g.w.knowledge)} on your left hand.`)
            inv.putOn(ring, false)
          } else {
            const old = r2.otyp !== O.RIN_ADORNMENT ? r2 : l2
            g.pline(`${who} replaces your ${xname(old, g.w.knowledge)} with your ${xname(ring, g.w.knowledge)}.`)
            removeWornItem(g, old)
            inv.putOn(ring, old === r2)
          }
          g.pline(`${ring.invlet} - ${g.itemName(ring)}.`)
          next()
        }
        const ask = () => {
          if (!h.timeouts.deaf && g.rng.rn2(20) < p.attributes.charisma) {
            g.w.knowledge.discover(O.RIN_ADORNMENT)
            g.yn(`"That ${xname(ring, g.w.knowledge)} looks pretty.  Would you wear it for me?"`, c => (c === 'y' ? putOn() : next()))
          } else {
            g.pline(`${who} decides you'd look prettier wearing your ${xname(ring, g.w.knowledge)},`)
            g.pline('and puts it on your finger.')
            putOn()
          }
        }
        if (at(EquipmentSlot.GLOVES) && !triedGloves) {
          triedGloves = true
          mayberem(g, mon, who, EquipmentSlot.GLOVES, () => 'gloves')(ask)
        } else if (at(EquipmentSlot.GLOVES)) next()
        else ask()
      }
    })
  }
  steps.push(next => {
    const naked = !at(EquipmentSlot.CLOAK) && !at(EquipmentSlot.BOOTS) && !at(EquipmentSlot.GLOVES) && !at(EquipmentSlot.SHIELD) && !at(EquipmentSlot.HELMET) && !at(EquipmentSlot.SHIRT)
    g.pline(`${who} ${h.timeouts.deaf ? 'seems to murmur into your ear' : naked ? 'murmurs sweet nothings into your ear' : 'murmurs in your ear'}${naked ? '' : ', while helping you undress'}.`)
    next()
  })
  steps.push(mayberem(g, mon, who, EquipmentSlot.CLOAK, () => cloakName(at(EquipmentSlot.CLOAK))))
  steps.push(next => (!at(EquipmentSlot.CLOAK) ? mayberem(g, mon, who, EquipmentSlot.SUIT, () => suitName(at(EquipmentSlot.SUIT)))(next) : next()))
  steps.push(mayberem(g, mon, who, EquipmentSlot.BOOTS, () => 'boots'))
  steps.push(next => (!triedGloves ? mayberem(g, mon, who, EquipmentSlot.GLOVES, () => 'gloves')(next) : next()))
  steps.push(mayberem(g, mon, who, EquipmentSlot.SHIELD, () => 'shield'))
  steps.push(mayberem(g, mon, who, EquipmentSlot.HELMET, () => helmName(at(EquipmentSlot.HELMET))))
  steps.push(next => (!at(EquipmentSlot.CLOAK) && !at(EquipmentSlot.SUIT) ? mayberem(g, mon, who, EquipmentSlot.SHIRT, () => 'shirt')(next) : next()))
  runSteps(steps, () => seduceFinish(g, mon, seewho))
  return true
}

/** the rest of doseduce(), once the hero is undressed (or not) */
function seduceFinish(g: GameEngine, mon: GameMonster, seewho: boolean): void {
  const h = g.w.hero
  const p = h.player
  const at = (s: EquipmentSlot) => h.inv.getEquipped(s)
  if (mon.currentHP <= 0 || Math.max(Math.abs(mon.position.x - g.heroPos.x), Math.abs(mon.position.y - g.heroPos.y)) > 1) return
  const nam = () => g.monName(mon).replace(/^it$/, mon.monsterClass.name === 'succubus' ? 'the succubus' : 'the incubus')
  const Nam = () => { const s = nam(); return s[0].toUpperCase() + s.slice(1) }
  if (at(EquipmentSlot.SUIT) || at(EquipmentSlot.CLOAK)) {
    if (!h.timeouts.deaf) g.pline(`"You're such a ${h.female ? 'sweet lady' : 'nice guy'}; I wish..."`)
    else if (seewho) g.pline(`${g.monName(mon, true)} appears to sigh.`)
    if (!teleRestrict(g, mon)) g.rlocMonster(mon)
    return
  }
  if (g.heroAlign() === -1) g.adjalign(1)
  g.pline(`Time stands still while you and ${nam()} lie in each other's arms...`)
  const attrTot = p.attributes.charisma + p.attributes.intelligence
  if (g.rng.rn2(35) > Math.min(attrTot, 32)) {
    g.pline(`${Nam()} seems to have enjoyed it more than you...`)
    switch (g.rng.rn2(5)) {
      case 0:
        g.pline('You feel drained of energy.')
        p.energy = 0
        p.maxEnergy = Math.max(0, p.maxEnergy - g.rng.rnd(g.hasIntrinsic('half_physical_damage') ? 5 : 10))
        g.exercise('constitution', false)
        break
      case 1:
        g.pline('You are down in the dumps.')
        g.adjAttrib('constitution', -1, true)
        g.exercise('constitution', false)
        break
      case 2:
        g.pline('Your senses are dulled.')
        g.adjAttrib('wisdom', -1, true)
        g.exercise('wisdom', false)
        break
      case 3:
        if (!g.hasIntrinsic('drain_resistance')) {
          g.pline('You feel out of shape.')
          g.loseLevel('overexertion')
        } else g.pline('You have a curious feeling...')
        g.exercise('constitution', false)
        g.exercise('dexterity', false)
        g.exercise('wisdom', false)
        break
      default: {
        g.pline('You feel exhausted.')
        g.exercise('strength', false)
        const tmp = g.rng.rn1(10, 6)
        g.losehp(g.hasIntrinsic('half_physical_damage') ? Math.floor((tmp + 1) / 2) : tmp, 'exhaustion', 'killed by')
      }
    }
  } else {
    mon.specUsed = g.rng.rnd(100)
    g.pline(`You seem to have enjoyed it more than ${nam()}...`)
    switch (g.rng.rn2(5)) {
      case 0:
        g.pline('You feel raised to your full potential.')
        g.exercise('constitution', true)
        p.maxEnergy += g.rng.rnd(5)
        p.energy = p.maxEnergy
        break
      case 1:
        g.pline('You feel good enough to do it again.')
        g.adjAttrib('constitution', 1, true)
        g.exercise('constitution', true)
        break
      case 2:
        g.pline(`You will always remember ${nam()}...`)
        g.adjAttrib('wisdom', 1, true)
        g.exercise('wisdom', true)
        break
      case 3:
        g.pline('That was a very educational experience.')
        g.levelUp()
        g.exercise('wisdom', true)
        break
      default:
        g.pline('You feel restored to health!')
        p.hitPoints = p.maxHitPoints
        if (h.upolyd !== undefined) h.mh = h.mhmax
        g.exercise('strength', true)
    }
  }
  if (g.isGameOver()) return
  if (mon.mtame) {
    // don't charge
  } else if (g.rng.rn2(20) < p.attributes.charisma) {
    g.pline(`${Nam()} demands that you pay ${mon.monsterClass.name === 'succubus' ? 'her' : 'him'}, but you refuse...`)
  } else if (g.heroForm()?.name === 'leprechaun') {
    g.pline(`${Nam()} tries to take your money, but fails...`)
  } else {
    const gold = h.inv.getItems().find(o => o.otyp === O.GOLD_PIECE)
    const umoney = gold?.quan ?? 0
    let cost = g.rng.rnd(umoney + 10) + 500
    if (mon.disposition === MonsterDisposition.PEACEFUL) cost = Math.max(1, Math.floor(cost / 5))
    if (cost > umoney) cost = umoney
    if (!cost) g.pline('"It\'s on the house!"')
    else {
      g.pline(`${Nam()} takes ${cost} zorkmid${cost === 1 ? '' : 's'} for services rendered!`)
      if (cost >= umoney) h.inv.removeItem(gold!)
      else gold!.quan -= cost
      mpickobj(mon, { ...gold!, quan: cost, oid: g.newObject(O.GOLD_PIECE, false).oid })
    }
  }
  if (!g.rng.rn2(25)) mon.mcan = true
  if (!teleRestrict(g, mon)) g.rlocMonster(mon)
}
