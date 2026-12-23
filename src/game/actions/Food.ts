// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Tins and eggs - a port of NetHack 3.6.7:
 *   eat.c    start_tin(),
 *            opentin(), consume_tin(); eggs (rotten eggs, cockatrice eggs)
 *            and fpostfx() for a few foods
 *   apply.c  use_tinning_kit()
 *   timeout.c hatch_egg(): eggs hatch; one the hero carries makes a pet
 *   sit.c    laying an egg while polymorphed into an egg-layer
 */

import type { GameEngine } from '../GameEngine'
import { hcolor } from '../Hallucination'
import { breakConduct, eatMonsterConduct, maybeCannibal } from '../Conduct'
import type { ItemInstance } from '../items/Items'
import { ObjectType, objDef, xname, makeplural } from '../items/Items'
import { MONSTER_LIST } from '../../data/monsters'
import { MonsterFlags1, MonsterFlags2 } from '../../data/generated/nethackConstants'
import { MonsterAIState } from '../../types/gameMonster'
import { monsterManager } from '../../systems/monsterManager'
import { makemon } from '../monsters/MonsterGen'
import { RUMORS_TRUE, RUMORS_FALSE } from '../../data/generated/textData'
import { TINTXTS, HOMEMADE_TIN, SPINACH_TIN, MAX_EGG_HATCH_TIME, setTinVariety, tinVariety, fleshPetrifies, attachEggHatch } from '../items/FoodData'
import { HungerState } from '../World'
import { EquipmentSlot } from '../../types/inventory'

const O = ObjectType

/* ------------------------------------------------------------------ */
/* eating                                                              */
/* ------------------------------------------------------------------ */

/** start_tin() and opentin(): opening a tin takes a while without the right tool */
export function startTin(g: GameEngine, tin: ItemInstance, take: () => void): void {
  const h = g.w.hero
  const form = g.heroForm()
  if (form && (form.flags1 & MonsterFlags1.M1_NOHANDS)) {
    g.pline('You cannot handle the tin properly to open it.')
    return
  }
  let tmp: number
  let mesg = ''
  const wep = h.inv.weapon
  if (tin.blessed) {
    tmp = wep && wep.blessed && wep.otyp === O.TIN_OPENER ? 0 : g.rng.rn2(2)
    if (!tmp) mesg = 'The tin opens like magic!'
    else g.pline('The tin seems easy to open.')
  } else if (wep && [O.TIN_OPENER, O.DAGGER, O.SILVER_DAGGER, O.ELVEN_DAGGER, O.ORCISH_DAGGER, O.ATHAME, O.KNIFE, O.STILETTO, O.CRYSKNIFE, O.PICK_AXE, O.AXE].includes(wep.otyp)) {
    if (wep.otyp === O.TIN_OPENER) {
      mesg = 'You easily open the tin.'
      tmp = g.rng.rn2(wep.cursed ? 3 : !wep.blessed ? 2 : 1)
    } else tmp = wep.otyp === O.PICK_AXE || wep.otyp === O.AXE ? 6 : 3
    g.pline(`Using your ${xname(wep, g.w.knowledge)} you try to open the tin.`)
  } else {
    g.pline('It is not so easy to open this tin.')
    if (h.timeouts.glib) {
      g.pline('The tin slips from your fingers.')
      return
    }
    const a = h.player.attributes
    tmp = g.rng.rn1(1 + Math.floor(500 / (a.dexterity + a.strength)), 10)
  }
  if (!tmp) {
    consumeTin(g, tin, mesg || 'You succeed in opening the tin.', take)
    return
  }
  let used = 0
  g.setOccupation({
    name: 'opening the tin',
    step: () => {
      if (used++ >= tmp) {
        consumeTin(g, tin, 'You succeed in opening the tin.', take)
        return false
      }
      if (used > 50) {
        g.pline('You give up your attempt to open the tin.')
        return false
      }
      return true
    },
    interrupted: () => g.pline('You stop opening the tin.')
  })
}

/** consume_tin() */
function consumeTin(g: GameEngine, tin: ItemInstance, mesg: string, take: () => void): void {
  const h = g.w.hero
  const r = tinVariety(g.rng, tin)
  if (tin.otrapped || (tin.cursed && r !== HOMEMADE_TIN && !g.rng.rn2(8))) {
    g.pline('KABOOM!!  The tin was booby-trapped!')
    g.losehp(g.rng.rnd(10) + 5, 'exploding tin', 'killed by a')
    take()
    return
  }
  g.pline(mesg)
  breakConduct(g, 'food')
  if (r !== SPINACH_TIN) {
    const mnum = tin.corpsenm
    if (mnum !== undefined) {
      eatMonsterConduct(g, mnum)
      maybeCannibal(g, mnum)
    }
    if (mnum === undefined) {
      g.pline('It turns out to be empty.')
      tin.known = true
      take()
      return
    }
    const m = MONSTER_LIST[mnum]
    const what = (mnum === MONSTER_LIST.findIndex(x => x.name === 'cockatrice') || m.name === 'chickatrice') && g.hasIntrinsic('stone_resistance') ? 'chicken'
      : m.flags2 & MonsterFlags2.M2_PNAME ? m.name : makeplural(m.name)
    g.pline(`It smells like ${what}.`)
    g.yn('Eat it?', c => {
      if (c !== 'y') {
        g.pline('You discard the open tin.')
        tin.known = true
        take()
        return
      }
      g.pline(`You consume ${TINTXTS[r][0]} ${m.name}.`)
      tin.known = true
      take()
      if (fleshPetrifies(mnum)) g.startStoning(`${m.name} meat`)
      // consume_tin(): a rotten tin makes you throw up
      if (TINTXTS[r][1] < 0) g.makeVomiting(g.rng.rn1(15, 10))
      else h.hunger += TINTXTS[r][1]
      if (TINTXTS[r][3]) {
        h.timeouts.glib = (h.timeouts.glib ?? 0) + g.rng.rn1(11, 5)
        g.pline(`Eating ${TINTXTS[r][0]} food made your fingers very slippery.`)
      }
      g.newuhs(false)
      g.endHeroTurn()
    })
    return
  }
  // spinach
  if (tin.cursed) g.pline(`It contains some decaying${g.heroBlind() ? '' : ` ${hcolor(g, 'green')}`} substance.`)
  else {
    g.pline('It contains spinach.')
    tin.known = true
  }
  g.yn('Eat it?', c => {
    if (c !== 'y') {
      g.pline('You discard the open tin.')
      take()
      return
    }
    if (!tin.cursed) g.pline('This makes you feel like Popeye!')
    // gainstr(): blessed spinach adds more
    g.adjAttrib('strength', tin.cursed ? -1 : tin.blessed ? g.rng.rn1(4, 1) : 1)
    take()
    h.hunger += tin.blessed ? 600 : !tin.cursed ? 400 + g.rng.rnd(200) : 200 + g.rng.rnd(400)
    g.newuhs(false)
    g.endHeroTurn()
  })
}

/** eat.c for eggs: rotten eggs and cockatrice eggs */
export function eatEgg(g: GameEngine, egg: ItemInstance): void {
  if (g.w.turn - egg.age > 2 * MAX_EGG_HATCH_TIME && !egg.blessed) {
    g.pline('Ugh.  Rotten egg.')
    g.makeVomiting((g.w.hero.timeouts.vomiting ?? 0) + g.rng.dice(10, 4))
    if (g.w.hero.timeouts.sick && g.w.hero.timeouts.sick < 100) g.w.hero.timeouts.sick += g.rng.dice(10, 4)
  }
  if (fleshPetrifies(egg.corpsenm) && !g.hasIntrinsic('stone_resistance')) g.startStoning(`${MONSTER_LIST[egg.corpsenm!].name} egg`)
}

/** fpostfx(): after eating some foods */
export function fpostfx(g: GameEngine, obj: ItemInstance): void {
  const h = g.w.hero
  switch (obj.otyp) {
    case O.CARROT:
      if (h.timeouts.blind) {
        h.timeouts.blind = 0
        g.pline('Your vision improves.')
        g.updateVision()
      }
      break
    case O.LUMP_OF_ROYAL_JELLY:
      // this stuff makes you stronger, heals you, or cures lycanthropy
      g.adjAttrib('strength', obj.cursed ? -1 : 1)
      h.player.hitPoints += obj.cursed ? -g.rng.rnd(20) : g.rng.rnd(20)
      if (h.player.hitPoints > h.player.maxHitPoints) {
        if (!g.rng.rn2(17)) h.player.maxHitPoints++
        h.player.hitPoints = h.player.maxHitPoints
      } else if (h.player.hitPoints <= 0) g.done('died', 'rotten lump of royal jelly')
      if (!obj.cursed && h.ulycn !== undefined) g.youUnwere(true)
      break
    case O.EUCALYPTUS_LEAF:
      if (h.timeouts.sick && !obj.cursed) {
        h.timeouts.sick = 0
        g.pline('You feel better.')
      }
      break
  }
}

/** a fortune cookie's message (eat.c: outrumor) */
export function fortuneCookie(g: GameEngine, obj: ItemInstance): void {
  g.pline('This cookie has a scrap of paper inside.')
  if (g.heroBlind()) {
    g.pline('What a pity that you cannot read it!')
    return
  }
  breakConduct(g, 'literate')
  g.pline('It reads:')
  // rumors.c getrumor(): blessed cookies tell the truth, cursed ones lie
  const truth = obj.blessed ? 1 : obj.cursed ? -1 : g.rng.rn2(2) ? 1 : -1
  const list = truth > 0 ? RUMORS_TRUE : RUMORS_FALSE
  g.pline(list[g.rng.rn2(list.length)])
}

/* ------------------------------------------------------------------ */
/* the tinning kit                                                     */
/* ------------------------------------------------------------------ */

/** apply.c use_tinning_kit() */
export function useTinningKit(g: GameEngine, kit: ItemInstance): void {
  const h = g.w.hero
  const { x, y } = g.heroPos
  if (kit.spe <= 0) {
    g.pline('You seem to be out of tins.')
    return
  }
  const floor = g.level.objectsAt(x, y).filter(o => o.otyp === O.CORPSE)
  const tinIt = (corpse: ItemInstance, onFloor: boolean) => {
    const mnum = corpse.corpsenm
    if (mnum === undefined) return
    const m = MONSTER_LIST[mnum]
    if (fleshPetrifies(mnum) && !g.hasIntrinsic('stone_resistance') && !h.inv.getEquipped(EquipmentSlot.GLOVES)) {
      g.pline(`Tinning ${m.name === 'Medusa' ? 'Medusa' : `a ${m.name}`} without wearing gloves is a fatal mistake...`)
      g.done('stoning', `trying to tin ${m.name} without gloves`)
      return
    }
    if (['Death', 'Famine', 'Pestilence'].includes(m.name)) {
      corpse.reviveAt = g.w.turn
      g.pline(`${m.name} rises from the dead!`)
      return
    }
    if (!m.nutrition) {
      g.pline("That's too insubstantial to tin.")
      return
    }
    kit.spe--
    const can = g.newObject(O.TIN, false)
    can.corpsenm = mnum
    setTinVariety(g.rng, can, HOMEMADE_TIN)
    can.cursed = kit.cursed
    can.blessed = kit.blessed
    can.known = true
    if (onFloor) {
      if (corpse.quan > 1) corpse.quan--
      else g.level.removeObject(corpse, x, y)
    } else h.inv.useUp(corpse)
    g.holdAnotherObject(can, `You make, but cannot pick up, ${g.itemName(can)}.`)
    g.endHeroTurn()
  }
  const fromInv = () => g.getobj('tin', o => o.otyp === O.CORPSE, o => { if (o) tinIt(o, false) })
  if (floor.length) {
    const top = floor[floor.length - 1]
    g.yn(`There is ${g.itemName(top)} here; tin it?`, c => {
      if (c === 'y') tinIt(top, true)
      else if (c === 'n') fromInv()
    }, 'ynq', 'n')
  } else fromInv()
}

/* ------------------------------------------------------------------ */
/* eggs hatching and being laid                                        */
/* ------------------------------------------------------------------ */

/** timeout.c hatch_egg(): eggs on this level and in the pack hatch */
export function hatchEggs(g: GameEngine): void {
  const L = g.level
  const h = g.w.hero
  const due = (o: ItemInstance) => o.otyp === O.EGG && o.hatchAt !== undefined && o.hatchAt <= g.w.turn && o.corpsenm !== undefined
  for (const egg of h.inv.getItems().filter(due)) {
    const spot = g.nearbyFree(g.heroPos)
    egg.hatchAt = undefined
    if (!spot) continue
    const mon = makemon(g.rng, egg.corpsenm!, spot.x, spot.y, L, g.heroForMonsters(), g.w.turn, { noInventory: true })
    if (!mon) continue
    h.inv.useUp(egg)
    mon.aiState = MonsterAIState.WANDERING
    g.pline(`${/^[aeiou]/i.test(mon.monsterClass.name) ? 'An' : 'A'} ${mon.monsterClass.name} drops from your pack!`)
    // the hero is the first thing it sees: "its cries sound like mommy"
    if (!g.heroBlind() && g.tamedog(mon, null)) g.pline(`Its cries sound like ${egg.spe ? 'mommy' : 'daddy'}.`)
  }
  for (const [k, list] of [...L.objects]) {
    for (const egg of list.filter(due)) {
      const [x, y] = k.split(',').map(Number)
      egg.hatchAt = undefined
      const spot = monsterManager.getMonsterAt(x, y, L.key) ? g.nearbyFree({ x, y }) : { x, y }
      if (!spot) continue
      const mon = makemon(g.rng, egg.corpsenm!, spot.x, spot.y, L, g.heroForMonsters(), g.w.turn, { noInventory: true })
      if (!mon) continue
      if (egg.quan > 1) egg.quan--
      else L.removeObject(egg, x, y)
      if (g.cansee(x, y)) g.pline(`You see ${/^[aeiou]/i.test(mon.monsterClass.name) ? 'an' : 'a'} ${mon.monsterClass.name} hatch.`)
    }
  }
}

/** sit.c: laying an egg while polymorphed into a female egg-layer; true if one was laid */
export function layEgg(g: GameEngine): boolean {
  const h = g.w.hero
  const form = g.heroForm()
  if (!form || !(form.flags1 & MonsterFlags1.M1_OVIPAROUS) || form.flags2 & MonsterFlags2.M2_MALE) return false
  const eggNut = objDef(O.EGG).nutrition ?? 80
  if (h.hunger < eggNut) {
    g.pline("You don't have enough energy to lay an egg.")
    return true
  }
  const egg = g.newObject(O.EGG, false)
  egg.spe = 1
  egg.quan = 1
  egg.corpsenm = h.upolyd
  egg.known = true
  attachEggHatch(g.rng, egg, g.w.turn)
  g.pline('You lay an egg.')
  g.level.placeObject(egg, g.heroPos.x, g.heroPos.y)
  h.hunger -= eggNut
  if (h.hunger < 150 && h.uhs < HungerState.HUNGRY) g.newuhs(false)
  return true
}
