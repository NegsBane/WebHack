// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Hero commands that act on objects, doors and the gods.
 *
 *   pickup.c  dopickup / pickup_object       invent.c  dodrop / doddrop
 *   wield.c   dowield                        do_wear.c dowear / dotakeoff / doputon / doremring
 *   eat.c     doeat / eatcorpse / cprefx / cpostfx / givit
 *   potion.c  dodrink / peffects             read.c    doread / seffects
 *   zap.c     dozap / bhit / buzz / zhitm / zhitu / zap_dig
 *   dothrow.c dothrow / dofire / throwit
 *   lock.c    doopen / doclose               dokick.c  dokick (doors)
 *   detect.c  dosearch0
 *   objnam.c  readobjnam (wishing, simplified)
 *
 * Effects that are not ported yet print what NetHack would and otherwise
 * do nothing.
 */

import type { GameEngine } from '../GameEngine'
import { hcolor, rndmonnam } from '../Hallucination'
import type { GameMonster } from '../../types/gameMonster'
import { MonsterAIState, MonsterDisposition } from '../../types/gameMonster'
import { ObjectClass, ArmorType, DirectionType, ObjectMaterial } from '../../types/objects'
import { EquipmentSlot, Encumbrance } from '../../types/inventory'
import { MonsterResistance, MonsterFlags1, DamageType as AD, SkillLevel } from '../../data/generated/nethackConstants'
import { OBJECT_LIST } from '../../data/generated/objectData'
import { MONSTER_LIST } from '../../data/monsters'
import { fullObjectName } from '../../data/objects'
import { monsterManager } from '../../systems/monsterManager'
import { RangedCombatSystem, isAmmo, isMissile, throwingWeapon, ammoAndLauncher, type RangedCombatant } from '../../systems/rangedCombat'
import { objDef, ObjectType, an, makeplural, currentFruit, fruitname, xname, weight, allocOid, type ItemInstance } from '../items/Items'
import { Terrain, DoorState, IS_ROCK, isWall, TrapType } from '../world/Level'
import { HungerState } from '../World'
import { acurrstr, lootSections } from '../../systems/inventoryManager'
import { isUndead, isDemon } from '../combat/Combat'
import { newcham } from '../monsters/Shapeshift'
import { makemon } from '../monsters/MonsterGen'
import { monflee } from '../combat/Melee'
import { ARTIFACTS, artifactByName, nartifactExist, isQuestArtifact } from '../items/Artifacts'
import { heroTouchArtifact, oname, discoverArtifact } from './NameActions'
import { drinkfountain } from './Fountains'
import { drinksink, dosinkring, kickThrone, kickSink } from './Furniture'
import { breakConduct, eatMonsterConduct, maybeCannibal, violatedVegetarian } from '../Conduct'
import { doaltarobj, altarWrath, changeLuck } from './Pray'
import { mpickobj } from '../monsters/MonsterItems'
import { tamedog } from '../monsters/Pets'
import { wipeoutText } from '../world/MakeLevel'
import { findDrawbridge, isDbWall, openDrawbridge, closeDrawbridge, destroyDrawbridge } from '../world/Drawbridge'
import { polyself, cantWearReason, heroCantWield, youUnwere, youWere, setUlycn, counterWere, rehumanize, slimeproof } from '../hero/Polyself'
import { makeHappyShk, checkUnpaidUsage, addDamage, payForDamage, shopdig, insideShop, shopRoomAt, shopWallsAt, addtobill, addUnpaidToInventory, costlySpot, sellobj } from '../shops/Shops'
import { watchKickDoor } from '../monsters/Watch'
import { artitouch, leaderCatches } from '../quest/Quest'
import { destroyItem } from '../items/Destroy'
import { startTin, eatEgg, fortuneCookie, fpostfx } from './Food'
import { punish, unpunish } from '../hero/Punish'
import { artiSpeak } from './Invoke'
import { doswapweapon, untwoweapon } from '../hero/TwoWeapon'
import { bhitpile, zapyourself, cancelItem } from '../magic/Zap'
import { scrollOfEarth, stinkingCloud } from '../magic/Regions'
import { levelTeleport, activateStatueTrap, trapName } from './TrapActions'
import { explode } from '../magic/Zap'
import { setGenocided } from '../monsters/MonsterGen'
import { GenerationFlags, MonsterFlags2, NetHackSkill } from '../../data/generated/nethackConstants'
import { ART, SPFX } from '../items/Artifacts'
import { burnarmor } from '../items/Erode'
import { animMissile, animBeam } from '../Anim'
import { zapOverFloor } from '../magic/ZapFloor'
import { cutworm } from '../monsters/Worm'
import { shadeMiss } from '../monsters/MonFight'
import { aggravate } from '../quest/Endgame'

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

const cls = (o: ItemInstance) => objDef(o.otyp).objectClass

/** rnd.c rnl(): luck-adjusted random number */
export function rnl(g: GameEngine, x: number): number {
  const luck = g.luckTotal()
  const adjustment = x <= 15 ? Math.floor((luck + 1) / 3) : luck
  let i = g.rng.rn2(x)
  if (adjustment && g.rng.rn2(37 + Math.abs(adjustment))) {
    i -= adjustment
    if (i < 0) i = 0
    else if (i >= x) i = x - 1
  }
  return i
}

/** rnd.c rnz() */
export function rnz(g: GameEngine, i: number): number {
  let x = i
  let tmp = 1000
  tmp += g.rng.rn2(1000)
  let ne = 1
  while (ne < 5 && !g.rng.rn2(4)) ne++ // rne(4)
  tmp *= ne
  if (g.rng.rn2(2)) {
    x *= tmp
    x = Math.floor(x / 1000)
  } else {
    x *= 1000
    x = Math.floor(x / tmp)
  }
  return x
}

const bcsign = (o: ItemInstance) => (o.blessed ? 1 : o.cursed ? -1 : 0)

/** potion.c healup() */
function healup(g: GameEngine, nhp: number, nxtra: number, curesick: boolean, cureblind: boolean): void {
  const p = g.w.hero.player
  if (nhp) {
    p.hitPoints += nhp
    if (p.hitPoints > p.maxHitPoints) p.hitPoints = p.maxHitPoints += nxtra
  }
  if (cureblind && g.w.hero.timeouts.blind) {
    g.w.hero.timeouts.blind = 0
    g.pline('You can see again.')
  }
  if (curesick && g.w.hero.timeouts.sick) {
    g.w.hero.timeouts.sick = 0
    g.pline('What a relief!')
  }
}

function heroRanged(g: GameEngine): RangedCombatant {
  const h = g.w.hero
  const p = h.player
  return {
    role: p.role, race: p.race, strength: p.attributes.strength, dexterity: p.attributes.dexterity,
    level: p.level, luck: g.luckTotal(),
    getSkillLevel: skill => h.skills[skill]?.level ?? SkillLevel.P_ISRESTRICTED,
    hasStatus: s => (s === 'confused' ? h.timeouts.confusion > 0 : s === 'stunned' ? h.timeouts.stun > 0 : false)
  }
}

function monsterAt(g: GameEngine, x: number, y: number): GameMonster | undefined {
  return monsterManager.getMonsterAt(x, y, g.z)
}

/** Make an observed object type known (makeknown) */
function makeknown(g: GameEngine, otyp: number): void {
  g.w.knowledge.discover(otyp)
}

function useUpCharge(g: GameEngine, obj: ItemInstance): boolean {
  if (obj.spe < 0 || (obj.spe === 0 && g.rng.rn2(121))) return false
  checkUnpaidUsage(g, obj)
  if (obj.spe === 0) g.pline('You wrest one last charge from the worn-out wand.')
  obj.spe--
  return true
}

/* ------------------------------------------------------------------ */
/* searching                                                           */
/* ------------------------------------------------------------------ */

export function dosearch(g: GameEngine): void {
  dosearch0(g, false)
}

/** detect.c dosearch0(): look for hidden doors, passages, traps and monsters next to the hero (aflag: automatic searching) */
export function dosearch0(g: GameEngine, aflag: boolean): void {
  const L = g.level
  const h = g.w.hero
  const { x: ux, y: uy } = g.heroPos
  // a searching artifact wielded adds its enchantment; lenses add 2 (when not blind); 5 at most
  const uwep = h.inv.weapon
  let fund = uwep?.oartifact && ARTIFACTS[uwep.oartifact].spfx & SPFX.SEARCH ? uwep.spe : 0
  const blindf = h.blindfolded !== undefined ? h.inv.findById(h.blindfolded) : undefined
  if (blindf?.otyp === ObjectType.LENSES && !h.timeouts.blind) fund += 2
  fund = Math.max(0, Math.min(5, fund))
  for (let x = ux - 1; x < ux + 2; x++)
    for (let y = uy - 1; y < uy + 2; y++) {
      if (!L.isOk(x, y) || (x === ux && y === uy)) continue
      const loc = L.at(x, y)
      if (loc.typ === Terrain.SDOOR) {
        if (rnl(g, 7 - fund)) continue
        loc.typ = Terrain.DOOR
        if (loc.door !== DoorState.LOCKED) loc.door = DoorState.CLOSED
        g.stopOccupation()
        g.pline('You find a hidden door.')
        g.exercise('wisdom', true)
      } else if (loc.typ === Terrain.SCORR) {
        if (rnl(g, 7 - fund)) continue
        loc.typ = Terrain.CORR
        g.stopOccupation()
        g.pline('You find a hidden passage.')
        g.exercise('wisdom', true)
      } else {
        const mon = monsterAt(g, x, y)
        if (mon && !aflag) {
          // mfind0(): a mimic in disguise, or a hider, is found
          if (mon.disguise) {
            mon.disguise = undefined
            g.stopOccupation()
            g.exercise('wisdom', true)
            g.pline(g.canSeeMonster(mon) ? `You find ${an(g.monName(mon).replace(/^the /, ''))}.` : 'You feel an unseen monster!')
            g.updateVision()
            return
          }
          if (mon.mundetected && (mon.monsterClass.flags1 & MonsterFlags1.M1_CONCEAL || mon.monsterClass.symbol === ';')) {
            g.revealHidden(mon, 'search')
            return
          }
          if (!g.canSeeMonster(mon)) g.pline('You feel an unseen monster!')
        }
        // find_trap(): a hidden trap is found one time in eight (Luck counts)
        const trap = L.trapAt(x, y)
        if (trap && !trap.tseen && !rnl(g, 8)) {
          g.stopOccupation()
          if (trap.ttyp === TrapType.STATUE_TRAP) {
            if (activateStatueTrap(g, trap, x, y)) g.exercise('wisdom', true)
            g.updateVision()
            return
          }
          trap.tseen = true
          g.exercise('wisdom', true)
          g.pline(`You find ${an(trapName(trap.ttyp))}.`)
        }
      }
    }
  g.updateVision()
}

/* ------------------------------------------------------------------ */
/* pickup / drop                                                       */
/* ------------------------------------------------------------------ */

function pickupObject(g: GameEngine, obj: ItemInstance): boolean {
  return pickupObjectAt(g, obj, g.heroPos.x, g.heroPos.y)
}

/** pickup.c pickup_object() for an object at (x,y) (a grappling hook can snag one from afar) */
export function pickupObjectAt(g: GameEngine, obj: ItemInstance, x: number, y: number): boolean {
  const h = g.w.hero
  const L = g.level
  const stats = g.carryStats()
  // pickup.c pickup_object(): an artifact may refuse to be picked up
  if (obj.oartifact && !heroTouchArtifact(g, obj)) return false
  const before = h.inv.capacity(stats)
  const after = h.inv.capacity(stats, weight(obj))
  if (after >= Encumbrance.OVERLOADED) {
    g.pline(`There is ${g.itemName(obj)} here, but you cannot lift any more.`)
    return false
  }
  L.removeObject(obj, x, y)
  // pickup.c pick_obj(): shop merchandise goes on the bill as it is picked up
  if (!h.uswallow) addtobill(g, obj, x, y)
  const stack = obj.unpaid ? addUnpaidToInventory(g, obj) : h.inv.addItem(obj)
  if (obj.oartifact) artitouch(g, obj)
  if (obj.otyp === ObjectType.GOLD_PIECE) g.pline(`$ - ${stack.quan} gold piece${stack.quan === 1 ? '' : 's'}.`)
  else g.pline(`${stack.invlet} - ${g.itemName(stack)}.`)
  if (after > before && after > Encumbrance.UNENCUMBERED) {
    g.pline(['', 'You are burdened.', 'You are stressed.', 'You are strained.', 'You are overtaxed.', ''][after] || '')
  }
  return true
}

/** pickup.c pickup(1): autopickup of the classes in pickup_types (and thrown things) */
export function autopickup(g: GameEngine): void {
  const o = g.options
  const h = g.w.hero
  if (!o.autopickup || h.uswallow || h.timeouts.levitation > 0 || g.hasIntrinsic('levitation')) return
  const { x, y } = g.heroPos
  const t = g.level.trapAt(x, y)
  // teetering at the edge of a seen pit
  if (t && t.tseen && (t.ttyp === TrapType.PIT || t.ttyp === TrapType.SPIKED_PIT) && !h.utrap) return
  const wanted = (obj: ItemInstance) => (o.pickupThrown && obj.wasThrown) || !o.pickupTypes || o.pickupTypes.includes(objDef(obj.otyp).objectClass === ObjectClass.COIN_CLASS ? '$' : objDef(obj.otyp).symbol)
  // pickup.c autopick_testobj(): never autopick a shop's merchandise
  const costly = !!costlySpot(g, g.level, x, y)
  for (const obj of [...g.level.objectsAt(x, y)].reverse()) {
    if (!wanted(obj) || obj.otyp === ObjectType.BOULDER || (costly && !obj.noCharge)) continue
    if (!pickupObject(g, obj)) break
    obj.wasThrown = false
  }
}

export function doPickup(g: GameEngine): void {
  const L = g.level
  const { x, y } = g.heroPos
  const objs = L.objectsAt(x, y)
  if (!objs.length) {
    g.pline('There is nothing here to pick up.')
    return
  }
  if (objs.length === 1) {
    g.timed(() => pickupObject(g, objs[0]))
    return
  }
  const letters = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'
  // pickup.c query_objlist(): grouped by class, sorted by name with sortloot
  let li = 0
  const entries = lootSections([...objs].reverse(), g.w.knowledge, g.options.sortloot !== 'none').flatMap(sec => [
    { text: sec.heading, heading: true },
    ...sec.items.map(o => ({ letter: letters[li++], text: g.itemName(o), value: o }))
  ])
  g.menu('Pick up what?', entries, 'any', chosen => {
    if (!chosen.length) return
    g.timed(() => {
      let any = false
      for (const c of chosen) any = pickupObject(g, c.value as ItemInstance) || any
      return any
    })
  })
}

function dropObject(g: GameEngine, obj: ItemInstance): boolean {
  const h = g.w.hero
  if (h.inv.isWorn(obj)) {
    g.pline('You cannot drop something you are wearing.')
    return false
  }
  if (h.inv.isWielded(obj)) {
    if (obj.cursed) {
      obj.bknown = true
      g.pline(`Your ${xname(obj, g.w.knowledge)} is welded to your hand!`)
      return false
    }
    h.inv.wield(null)
  }
  const { x, y } = g.heroPos
  if (g.level.at(x, y).typ === Terrain.SINK && cls(obj) === ObjectClass.RING_CLASS && !g.hasIntrinsic('levitation') && !g.w.hero.timeouts.levitation) {
    dosinkring(g, obj)
    return true
  }
  h.inv.removeItem(obj)
  obj.fromHero = true
  obj.invlet = undefined
  g.level.placeObject(obj, x, y)
  if (g.level.at(x, y).typ === Terrain.ALTAR) doaltarobj(g, obj)
  else if (g.options.verbose) g.pline(`You drop ${g.itemName(obj)}.`)
  // do.c dropz(): in a shop, an unpaid object comes off the bill, gold pays debts, the rest may be sold
  sellobj(g, obj, x, y)
  // stackobj(): gold still on the floor joins any gold already here
  const pile = g.level.objectsAt(x, y)
  const same = obj.otyp === ObjectType.GOLD_PIECE && pile.includes(obj) ? pile.find(o => o !== obj && o.otyp === ObjectType.GOLD_PIECE) : undefined
  if (same) {
    same.quan += obj.quan
    g.level.removeObject(obj, x, y)
  }
  g.updateVision()
  return true
}

/**
 * do.c dodrop() / doddrop(): drop these, as one move (the inventory's
 * right-click menu); with `one`, just one from each stack
 */
export function dropItems(g: GameEngine, objs: ItemInstance[], one = false): void {
  g.timed(() => {
    let any = false
    for (const o of objs) {
      const obj = one && o.quan > 1 ? g.w.hero.inv.splitStack(o, 1, allocOid()) : o
      any = dropObject(g, obj) || any
    }
    return any
  })
}

/* ------------------------------------------------------------------ */
/* wield / wear                                                        */
/* ------------------------------------------------------------------ */

/** something that can be wielded: a weapon or a weapon-tool */
export const isWieldable = (o: ItemInstance) => {
  const d = objDef(o.otyp)
  return d.objectClass === ObjectClass.WEAPON_CLASS || (d.objectClass === ObjectClass.TOOL_CLASS && (d.skill ?? 0) !== 0)
}

/** a ring or an amulet */
export const isAccessory = (o: ItemInstance) => cls(o) === ObjectClass.RING_CLASS || cls(o) === ObjectClass.AMULET_CLASS

/** wield.c dowield() for this object (null: empty handed) */
export function wieldItem(g: GameEngine, obj: ItemInstance | null): void {
  const h = g.w.hero
  if (obj && heroCantWield(g)) {
    g.pline("You can't wield anything in your current form.")
    return
  }
  if (obj && h.inv.isWielded(obj)) {
    g.pline(`You are already wielding that!`)
    return
  }
  // wield.c dowield(): wielding the secondary weapon swaps the two
  if (obj && obj === h.inv.swapWeapon) {
    g.timed(() => doswapweapon(g))
    return
  }
  g.timed(() => {
    // wield.c ready_weapon(): retouch_object()
    if (obj?.oartifact && !heroTouchArtifact(g, obj)) return true
    const r = h.inv.wield(obj)
    if (!r.success) {
      g.pline(r.message ?? "You can't wield that.")
      return false
    }
    if (!obj) {
      g.pline('You are empty handed.')
      return true
    }
    g.pline(`${obj.invlet} - ${g.itemName(obj)}.`)
    artiSpeak(g, obj)
    if (obj.cursed) g.pline(`${xname(obj, g.w.knowledge)[0].toUpperCase()}${xname(obj, g.w.knowledge).slice(1)} welds itself to your hand!`)
    return true
  })
}

/** wield.c: no longer keep this as the alternate weapon */
export function unreadyAlternate(g: GameEngine): void {
  untwoweapon(g)
  g.w.hero.inv.setSwapWeapon(null)
  g.pline('You have no secondary weapon readied.')
}

/**
 * wield.c setuswapwep(): make this the alternate (off-hand) weapon, as
 * wielding it and swapping with x would; it takes a move
 */
export function readyAlternate(g: GameEngine, obj: ItemInstance): void {
  const inv = g.w.hero.inv
  if (heroCantWield(g)) {
    g.pline("You can't wield anything in your current form.")
    return
  }
  g.timed(() => {
    // a new off-hand weapon ends two-weapon combat with the old one
    untwoweapon(g)
    if (inv.quiver === obj) inv.setQuiver(null)
    inv.setSwapWeapon(obj)
    g.pline(`${obj.invlet} - ${g.itemName(obj)}.`)
    return true
  })
}

/** do_wear.c dowear() for this piece of armor, taking oc_delay extra turns */
export function wearItem(g: GameEngine, obj: ItemInstance): void {
  const h = g.w.hero
  const formBlocks = cantWearReason(g, obj)
  if (formBlocks) {
    g.pline(formBlocks)
    return
  }
  const r = h.inv.canWear(obj)
  if (!r.success) {
    g.pline(r.message ?? "You can't wear that.")
    return
  }
  const delay = objDef(obj.otyp).delay
  const finish = () => {
    h.inv.wear(obj)
    obj.known = true // wearing armor reveals its enchantment
    g.pline(`You are now wearing ${g.itemName(obj).replace(/ \(being worn\)$/, '')}.`)
    return true
  }
  if (delay > 0) {
    let left = delay
    g.setOccupation({
      name: 'dressing',
      step: () => {
        if (--left > 0) return true
        finish()
        g.pline('You finish your dressing maneuver.')
        return false
      }
    })
  } else g.timed(finish)
}

/** do_wear.c dotakeoff() for this piece of armor */
export function takeOffItem(g: GameEngine, obj: ItemInstance): void {
  const h = g.w.hero
  const r = h.inv.canTakeOff(obj)
  if (!r.success) {
    g.pline(r.message ?? "You can't take that off.")
    return
  }
  g.timed(() => {
    h.inv.takeOff(obj)
    if (g.options.verbose) g.pline(`You were wearing ${g.itemName(obj)}.`)
    return true
  })
}

/** do_wear.c doputon() for this ring or amulet */
export function putOnItem(g: GameEngine, obj: ItemInstance): void {
  const h = g.w.hero
  const finish = (right: boolean) => g.timed(() => {
    const r = h.inv.putOn(obj, right)
    if (!r.success) {
      g.pline(r.message ?? "You can't put that on.")
      return false
    }
    g.pline(`${obj.invlet} - ${g.itemName(obj)}.`)
    artiSpeak(g, obj)
    return true
  })
  if (cls(obj) === ObjectClass.RING_CLASS && !h.inv.getEquipped(EquipmentSlot.LEFT_RING) && !h.inv.getEquipped(EquipmentSlot.RIGHT_RING)) {
    g.yn('Which ring-finger, Right or Left?', c => finish(c === 'r'), 'rl', 'r')
  } else finish(false)
}

/** do_wear.c doremring() for this ring or amulet */
export function removeAccessory(g: GameEngine, obj: ItemInstance): void {
  const h = g.w.hero
  g.timed(() => {
    const r = h.inv.remove(obj)
    if (!r.success) {
      g.pline(r.message ?? "You can't remove that.")
      return false
    }
    if (g.options.verbose) g.pline(`You were wearing ${g.itemName(obj)}.`)
    return true
  })
}

/* ------------------------------------------------------------------ */
/* eating                                                              */
/* ------------------------------------------------------------------ */

const acidic = (mndx: number) => (MONSTER_LIST[mndx].flags1 & MonsterFlags1.M1_ACID) !== 0
const poisonous = (mndx: number) => (MONSTER_LIST[mndx].flags1 & MonsterFlags1.M1_POIS) !== 0

/** eat.c givit(): chance to gain an intrinsic from a corpse */
function givit(g: GameEngine, mndx: number): void {
  const m = MONSTER_LIST[mndx]
  const props: Array<[number, string, string]> = [
    [MonsterResistance.MR_FIRE, 'fire_resistance', "You feel a momentary chill."],
    [MonsterResistance.MR_SLEEP, 'sleep_resistance', "You feel wide awake."],
    [MonsterResistance.MR_COLD, 'cold_resistance', "You feel full of hot air."],
    [MonsterResistance.MR_DISINT, 'disintegration_resistance', "You feel very firm."],
    [MonsterResistance.MR_ELEC, 'shock_resistance', "Your health currently feels amplified!"],
    [MonsterResistance.MR_POISON, 'poison_resistance', "You feel healthy."]
  ]
  const candidates = props.filter(([flag]) => m.resistancesConveyed & flag)
  if (!candidates.length) return
  // pick one conveyed property at random (eat.c cpostfx: count/rn2)
  const [, name, msg] = candidates[g.rng.rn2(candidates.length)]
  const chance = name === 'poison_resistance' && (m.name === 'killer bee' || m.name === 'scorpion') ? 1 : 15
  if (m.level <= g.rng.rn2(chance)) return
  if (!g.w.hero.player.intrinsics.has(name)) {
    g.w.hero.player.intrinsics.add(name)
    g.pline(msg)
  }
}

/** eat.c: start eating a food object (from inventory or the floor) */
function eatObject(g: GameEngine, obj: ItemInstance, fromFloor: boolean): void {
  const h = g.w.hero
  const def = objDef(obj.otyp)
  const take = () => {
    if (fromFloor) {
      if (obj.quan > 1) obj.quan--
      else g.level.removeObject(obj, g.heroPos.x, g.heroPos.y)
    } else h.inv.useUp(obj)
  }

  breakConduct(g, 'food')
  // eat.c start_eating(): meat, eggs and milk break the diets
  if (obj.otyp !== ObjectType.CORPSE && obj.otyp !== ObjectType.TIN) {
    if (def.material === ObjectMaterial.FLESH) {
      breakConduct(g, 'unvegan')
      if (obj.otyp !== ObjectType.EGG) violatedVegetarian(g)
    } else if ([ObjectType.PANCAKE, ObjectType.FORTUNE_COOKIE, ObjectType.CREAM_PIE, ObjectType.CANDY_BAR, ObjectType.LUMP_OF_ROYAL_JELLY].includes(obj.otyp)) breakConduct(g, 'unvegan')
  }
  if (obj.otyp === ObjectType.CORPSE && obj.corpsenm !== undefined) {
    const mndx = obj.corpsenm
    const m = MONSTER_LIST[mndx]
    // eat.c cprefx(): your own kind, and pets
    eatMonsterConduct(g, mndx)
    maybeCannibal(g, mndx)
    if (['little dog', 'dog', 'large dog', 'kitten', 'housecat', 'large cat'].includes(m.name) && h.player.role !== 'Caveman' && h.player.race !== 'Orc') {
      g.pline(`You feel that eating the ${m.name} was a bad idea.`)
      h.player.intrinsics.add('aggravate_monster')
    }
    const age = g.w.turn - obj.age
    let rotted = Math.floor(age / (10 + g.rng.rn2(20)))
    if (obj.cursed) rotted += 2
    else if (obj.blessed) rotted -= 2
    // cprefx(): touching/eating petrifying monsters
    if (m.name === 'cockatrice' || m.name === 'chickatrice' || m.name === 'Medusa') {
      g.pline(`You bite into the ${m.name} corpse.`)
      take()
      g.pline('You turn to stone.')
      g.done('stoning', `turned to stone by tasting ${m.name} meat`)
      return
    }
    // eating a Rider is fatal; the Rider comes back anyway
    if (m.name === 'Death' || m.name === 'Famine' || m.name === 'Pestilence') {
      g.pline('Eating that is instantly fatal.')
      g.done('died', `unwisely ate the body of ${m.name}`)
      obj.reviveAt = g.w.turn
      return
    }
    if (m.name !== 'acid blob' && m.name !== 'lizard' && m.name !== 'lichen' && rotted > 5) {
      take()
      g.pline(`Ulch - that ${m.name} corpse was tainted!`)
      if (g.hasIntrinsic('sick_resistance')) g.pline('It doesn\'t seem at all sickening, though...')
      else {
        g.pline('You feel deathly sick.')
        h.timeouts.sick = g.rng.rn1(10, 10)
        h.timeouts.sickFrom = `tainted ${m.name} meat`
        // food poisoning can be vomited up
        h.timeouts.sickVomitable = true
      }
      return
    }
    if (acidic(mndx) && !g.hasIntrinsic('acid_resistance')) {
      g.pline('You have a very bad case of stomach acid.')
      g.losehp(g.rng.rnd(15), 'acidic corpse', 'killed by a')
      if (h.timeouts.stoned) {
        h.timeouts.stoned = 0
        g.pline('You feel limber!')
      }
    } else if (poisonous(mndx) && g.rng.rn2(5)) {
      g.pline('Ecch - that must have been poisonous!')
      if (!g.hasIntrinsic('poison_resistance')) {
        g.adjAttrib('strength', -g.rng.rnd(4))
        g.losehp(g.rng.rnd(15), 'poisonous corpse', 'killed by a')
      } else g.pline('You seem unaffected by the poison.')
    } else if (rotted > 5 || (rotted > 3 && g.rng.rn2(5))) {
      g.pline(`Blecch!  Rotten food!`)
    } else if ((m.name === 'cockatrice' || m.name === 'chickatrice') && (g.hasIntrinsic('stone_resistance') || g.hallucinating())) {
      g.pline('This tastes just like chicken!')
    } else if (m.name === 'floating eye' && g.heroForm()?.name === 'raven') {
      g.pline('You peck the eyeball with delight.')
    } else {
      // the hero's own kinds are all omnivores; a polymorphed form has its diet
      const form = g.heroForm()
      const carni = !form || (form.flags1 & MonsterFlags1.M1_CARNIVORE) !== 0
      const herbi = !form || (form.flags1 & MonsterFlags1.M1_HERBIVORE) !== 0
      const yummy = vegan(m) ? !carni && herbi : carni && !herbi
      const palatable = (vegetarian(m) ? herbi : carni) && g.rng.rn2(10) !== 0 && (rotted < 1 || !g.rng.rn2(rotted + 1))
      const word = g.hallucinating() ? (yummy ? (form?.name === 'tiger' ? 'gr-r-reat' : 'gnarly') : palatable ? 'copacetic' : 'grody')
        : yummy ? 'delicious' : palatable ? 'okay' : 'terrible'
      g.pline(`This ${m.name} corpse ${g.hallucinating() ? 'is' : 'tastes'} ${word}${yummy || !palatable ? '!' : '.'}`)
    }
    // eat.c cprefx(): green slime
    if (m.name === 'green slime' && !h.timeouts.slimed && !g.hasIntrinsic('unchanging') && !(g.heroForm() && slimeproof(g.heroForm()!))) {
      g.pline("You don't feel very well.")
      g.makeSlimed(10, null, 'turned into green slime')
    }
    if (g.isGameOver()) return
    // eating time depends on corpse weight (eat.c: 3 + (cwt >> 6))
    const delay = 3 + (m.corpseWeight >> 6)
    let left = delay
    const nutrition = m.nutrition
    take()
    g.setOccupation({
      name: 'eating',
      step: () => {
        h.hunger += Math.floor(nutrition / delay)
        g.newuhs(false)
        if (--left > 0) return true
        g.pline(`You finish eating the ${m.name} corpse.`)
        if (m.name === 'lizard' && h.timeouts.stoned) {
          h.timeouts.stoned = 0
          g.pline('You feel limber!')
        }
        // eat.c cpostfx(): the human form of a lycanthrope passes it on
        if (m.flags2 & 0x4 /* M2_WERE */ && m.symbol === '@' && h.ulycn === undefined) setUlycn(g, counterWere(mndx))
        // eat.c cpostfx(): stunning and hallucinogenic monsters
        if (m.name === 'violet fungus' || m.attacks.some(a => a.damageType === AD.AD_HALU || a.damageType === AD.AD_STUN)) {
          g.pline('Oh wow!  Great stuff!')
          g.makeHallucinated((h.timeouts.hallu ?? 0) + 200, false)
        }
        if (m.name === 'floating eye' && !h.player.intrinsics.has('telepathy')) {
          h.player.intrinsics.add('telepathy')
          g.pline('You feel a strange mental acuity.')
        }
        givit(g, mndx)
        return false
      },
      interrupted: () => g.pline('You stop eating.')
    })
    return
  }

  // tins take opening
  if (obj.otyp === ObjectType.TIN) {
    startTin(g, obj, take)
    return
  }
  // ordinary food
  const nutrition = def.nutrition ?? 0
  const delay = Math.max(1, def.delay)
  if (obj.otyp === ObjectType.FORTUNE_COOKIE) {
    take()
    fortuneCookie(g, obj)
    h.hunger += nutrition
    g.newuhs(false)
    g.timed(() => true)
    return
  }
  if (obj.otyp === ObjectType.EGG) eatEgg(g, obj)
  take()
  let left = delay
  const name = xname({ ...obj, quan: 1 }, g.w.knowledge, true)
  if (h.uhs === HungerState.SATIATED && h.hunger > 1500) {
    g.pline("You're having a hard time getting all of it down.")
  }
  g.setOccupation({
    name: 'eating',
    step: () => {
      h.hunger += Math.floor(nutrition / delay)
      if (--left > 0) return true
      h.hunger += nutrition % delay
      g.newuhs(false)
      if (h.hunger >= 2000) {
        g.pline('You choke over your food.')
        g.done('choking', `choked on ${name.startsWith('a') ? 'an' : 'a'} ${name}`)
        return false
      }
      if (obj.otyp === ObjectType.FOOD_RATION || obj.otyp === ObjectType.CRAM_RATION || obj.otyp === ObjectType.LEMBAS_WAFER) {
        g.pline(h.uhs <= HungerState.NOT_HUNGRY && h.hunger > 1000 ? 'You\'re having a hard time getting all of it down.' : 'That food really hit the spot!')
      } else if (obj.otyp === ObjectType.SLIME_MOLD && !obj.cursed && (obj.spe || 1) === currentFruit()) {
        g.pline(`My, this is a ${g.hallucinating() ? 'primo' : 'yummy'} ${name}!`)
      } else {
        g.pline(`This ${name} is delicious!`)
      }
      g.pline(`You finish eating the ${name}.`)
      fpostfx(g, obj)
      return false
    },
    interrupted: () => g.pline(`You stop eating the ${name}.`)
  })
}

/** eat.c is_edible(): what the hero's form can eat */
export function isEdible(g: GameEngine, obj: ItemInstance): boolean {
  const def = objDef(obj.otyp)
  if (def.unique) return false
  const form = g.heroForm()
  if (form) {
    const metallic = def.material >= ObjectMaterial.IRON && def.material <= ObjectMaterial.MITHRIL
    if ((form.flags1 & MonsterFlags1.M1_METALLIVORE) !== 0 && metallic && (form.name !== 'rust monster' || def.material === ObjectMaterial.IRON)) return true
    // ghouls only eat meaty corpses and eggs
    if (form.name === 'ghoul') return (obj.otyp === ObjectType.CORPSE && obj.corpsenm !== undefined && !vegan(MONSTER_LIST[obj.corpsenm])) || obj.otyp === ObjectType.EGG
    if (form.name === 'gelatinous cube' && def.material <= ObjectMaterial.WOOD && def.material !== ObjectMaterial.NONE && !(obj.contents?.length)) return true
  }
  return def.objectClass === ObjectClass.FOOD_CLASS
}

/** mondata.h vegan() and vegetarian() */
export function vegan(m: (typeof MONSTER_LIST)[number]): boolean {
  return 'bjFv'.includes(m.symbol) || (m.symbol === 'y') || (m.symbol === 'E' && m.name !== 'stalker') ||
    (m.symbol === "'" && m.name !== 'flesh golem' && m.name !== 'leather golem') || m.symbol === ' '
}
export const vegetarian = (m: (typeof MONSTER_LIST)[number]) => vegan(m) || (m.symbol === 'P' && m.name !== 'black pudding')

/** the intrinsic an eaten ring or amulet may give (objects[].oc_oprop) */
const ACCESSORY_PROP: Partial<Record<number, string>> = {
  [ObjectType.RIN_FIRE_RESISTANCE]: 'fire_resistance', [ObjectType.RIN_COLD_RESISTANCE]: 'cold_resistance',
  [ObjectType.RIN_POISON_RESISTANCE]: 'poison_resistance', [ObjectType.RIN_SHOCK_RESISTANCE]: 'shock_resistance',
  [ObjectType.RIN_SEE_INVISIBLE]: 'see_invisible', [ObjectType.RIN_STEALTH]: 'stealth', [ObjectType.RIN_REGENERATION]: 'regeneration',
  [ObjectType.RIN_SEARCHING]: 'searching', [ObjectType.RIN_TELEPORT_CONTROL]: 'teleport_control', [ObjectType.RIN_TELEPORTATION]: 'teleportitis',
  [ObjectType.RIN_POLYMORPH]: 'polymorph', [ObjectType.RIN_POLYMORPH_CONTROL]: 'polymorph_control', [ObjectType.RIN_WARNING]: 'warning',
  [ObjectType.RIN_AGGRAVATE_MONSTER]: 'aggravate_monster', [ObjectType.RIN_HUNGER]: 'hunger', [ObjectType.RIN_INVISIBILITY]: 'invisible',
  [ObjectType.RIN_CONFLICT]: 'conflict', [ObjectType.RIN_PROTECTION_FROM_SHAPE_CHANGERS]: 'protection_from_shape_changers',
  [ObjectType.AMULET_OF_ESP]: 'telepathy', [ObjectType.AMULET_VERSUS_POISON]: 'poison_resistance', [ObjectType.AMULET_OF_MAGICAL_BREATHING]: 'magical_breathing'
}

/** eat.c eataccessory(): a digested ring or amulet may pass on its power */
function eatAccessory(g: GameEngine, obj: ItemInstance): void {
  const h = g.w.hero
  const p = h.player
  const O = ObjectType
  obj.known = true
  const what = cls(obj) === ObjectClass.RING_CLASS ? 'ring' : 'amulet'
  const hasEffect = () => g.pline(`Magic spreads through your body as you digest the ${what}.`)
  if (g.rng.rn2(what === 'ring' ? 3 : 5)) return
  switch (obj.otyp) {
    case O.RIN_ADORNMENT: hasEffect(); if (g.adjAttrib('charisma', obj.spe)) makeknown(g, obj.otyp); return
    case O.RIN_GAIN_STRENGTH: hasEffect(); if (g.adjAttrib('strength', obj.spe)) makeknown(g, obj.otyp); return
    case O.RIN_GAIN_CONSTITUTION: hasEffect(); if (g.adjAttrib('constitution', obj.spe)) makeknown(g, obj.otyp); return
    case O.RIN_INCREASE_ACCURACY: hasEffect(); h.uhitinc = Math.max(-10, Math.min(10, (h.uhitinc ?? 0) + obj.spe)); return
    case O.RIN_INCREASE_DAMAGE: hasEffect(); h.udaminc = Math.max(-10, Math.min(10, (h.udaminc ?? 0) + obj.spe)); return
    case O.RIN_PROTECTION: hasEffect(); h.ublessed = Math.max(0, Math.min(20, (h.ublessed ?? 0) + obj.spe)); return
    case O.RIN_FREE_ACTION:
      // sleep resistance instead
      if (!p.intrinsics.has('sleep_resistance')) hasEffect()
      if (!g.hasIntrinsic('sleep_resistance')) g.pline('You feel wide awake.')
      p.intrinsics.add('sleep_resistance')
      return
    case O.RIN_LEVITATION:
      if (!g.hasIntrinsic('levitation') && !h.timeouts.levitation) {
        hasEffect()
        g.pline('You start to float in the air!')
        h.timeouts.levitation = g.rng.dice(10, 20)
        makeknown(g, obj.otyp)
      }
      return
    case O.AMULET_OF_CHANGE:
      hasEffect()
      makeknown(g, obj.otyp)
      h.female = !h.female
      g.pline(`You are suddenly very ${h.female ? 'feminine' : 'masculine'}!`)
      return
    case O.AMULET_OF_UNCHANGING:
      if (h.upolyd !== undefined) {
        hasEffect()
        makeknown(g, obj.otyp)
        rehumanize(g)
      }
      return
    case O.AMULET_OF_STRANGULATION:
      // a bad idea, but it passes
      g.pline('It constricts your throat!')
      g.losehp(g.rng.rnd(4), 'amulet of strangulation', 'killed by a')
      return
    case O.AMULET_OF_RESTFUL_SLEEP:
      if (!p.intrinsics.has('restful_sleep')) hasEffect()
      p.intrinsics.add('restful_sleep')
      return
  }
  const prop = ACCESSORY_PROP[obj.otyp]
  if (!prop) return
  if (!p.intrinsics.has(prop)) hasEffect()
  const before = g.hasIntrinsic(prop)
  p.intrinsics.add(prop)
  if (obj.otyp === O.RIN_INVISIBILITY && !before && !g.hasIntrinsic('see_invisible') && !g.heroBlind()) {
    g.pline('Your body takes on a strange transparency...')
    makeknown(g, obj.otyp)
  }
  if (obj.otyp === O.RIN_SEE_INVISIBLE && g.hasIntrinsic('invisible') && !before && !g.heroBlind()) {
    g.pline('Suddenly you can see yourself.')
    makeknown(g, obj.otyp)
  }
  g.updateVision()
}

/** eat.c doeat() for things that aren't food: one bite, then eatspecial() */
function eatSpecial(g: GameEngine, obj: ItemInstance, fromFloor: boolean): boolean {
  const h = g.w.hero
  const def = objDef(obj.otyp)
  if (fromFloor ? false : h.inv.isWorn(obj) && cls(obj) !== ObjectClass.RING_CLASS) {
    g.pline("You can't eat something you're wearing.")
    return false
  }
  // a rust monster spits out rustproofed metal
  if (g.heroForm()?.name === 'rust monster' && obj.erodeproof) {
    obj.rknown = true
    g.pline(`Ulch - that ${xname({ ...obj, quan: 1 }, g.w.knowledge)} was rustproofed!`)
    obj.erodeproof = false
    h.timeouts.stun += g.rng.rn2(10)
    if (!fromFloor) {
      if (h.inv.isWielded(obj) && obj.cursed) {
        g.pline(`You spit out the ${xname(obj, g.w.knowledge)}.`)
        return true
      }
      if (h.inv.isWielded(obj)) h.inv.wield(null)
      h.inv.removeItem(obj)
      obj.invlet = undefined
      g.level.placeObject(obj, g.heroPos.x, g.heroPos.y)
    }
    g.pline(`You spit the ${xname(obj, g.w.knowledge)} out onto the floor.`)
    return true
  }
  if (obj.otyp === ObjectType.RIN_SLOW_DIGESTION) {
    g.pline('This ring is indigestible!')
    return true
  }
  breakConduct(g, 'food')
  if (def.material === ObjectMaterial.LEATHER || def.material === ObjectMaterial.BONE || def.material === ObjectMaterial.DRAGON_HIDE) {
    breakConduct(g, 'unvegan')
    violatedVegetarian(g)
  } else if (def.material === ObjectMaterial.WAX) breakConduct(g, 'unvegan')
  const nutrition = obj.otyp === ObjectType.GOLD_PIECE ? Math.min(2000, Math.floor(obj.quan / 100))
    : obj.otyp === ObjectType.HEAVY_IRON_BALL || obj.otyp === ObjectType.IRON_CHAIN ? weight(obj) : def.nutrition ?? 0
  let nodelicious = def.material === ObjectMaterial.PAPER
  if (obj.cursed) {
    g.pline('Blecch!  Rotten food!')
    nodelicious = true
  }
  const name = xname({ ...obj, quan: 1 }, g.w.knowledge)
  if (cls(obj) === ObjectClass.WEAPON_CLASS && obj.opoisoned) {
    g.pline('Ecch - that must have been poisonous!')
    if (!g.hasIntrinsic('poison_resistance')) {
      g.adjAttrib('strength', -g.rng.rnd(4))
      g.losehp(g.rng.rnd(15), name, 'killed by a')
    } else g.pline('You seem unaffected by the poison.')
  } else if (!nodelicious) g.pline(`${obj.otyp === ObjectType.GOLD_PIECE ? 'This gold' : `This ${name}`} is delicious!`)
  // eatspecial()
  h.hunger += nutrition
  g.newuhs(false)
  if (def.material === ObjectMaterial.PAPER) {
    if (obj.otyp === ObjectType.SCR_SCARE_MONSTER) g.pline(`Yuck${obj.blessed ? '!' : '.'}`)
    else if (cls(obj) === ObjectClass.SCROLL_CLASS && def.description === 'YUM YUM') g.pline(`Yum${obj.blessed ? '!' : '.'}`)
    else g.pline('Needs salt...')
  }
  if (obj.otyp === ObjectType.TRIDENT && !obj.cursed) g.pline(g.hallucinating() ? 'Four out of five dentists agree.' : 'That was pure chewing satisfaction!')
  if (obj.otyp === ObjectType.FLINT && !obj.cursed) g.pline('Yabba-dabba delicious!')
  // used up
  const whole = obj.otyp === ObjectType.GOLD_PIECE
  if (fromFloor) {
    if (obj.quan > 1 && !whole) obj.quan--
    else g.level.removeObject(obj, g.heroPos.x, g.heroPos.y)
  } else {
    if (h.inv.isWorn(obj)) h.inv.remove(obj)
    if (h.inv.isWielded(obj) && obj.quan === 1) h.inv.wield(null)
    if (obj.otyp === ObjectType.HEAVY_IRON_BALL && h.punished) unpunish(g)
    if (whole) h.inv.removeItem(obj)
    else h.inv.useUp(obj)
  }
  if (cls(obj) === ObjectClass.POTION_CLASS) peffects(g, { ...obj, quan: 1 })
  else if (cls(obj) === ObjectClass.RING_CLASS || cls(obj) === ObjectClass.AMULET_CLASS) eatAccessory(g, obj)
  return true
}

/** eat.c doeat() for this object (the inventory's right-click menu, or from the floor) */
export function eatItem(g: GameEngine, obj: ItemInstance, fromFloor = false): void {
  if (g.w.hero.timeouts.strangled) {
    g.pline("If you can't breathe air, how can you consume solids?")
    return
  }
  if (cls(obj) !== ObjectClass.FOOD_CLASS) g.timed(() => eatSpecial(g, obj, fromFloor))
  else eatObject(g, obj, fromFloor)
}

export function doEat(g: GameEngine): void {
  const { x, y } = g.heroPos
  if (g.w.hero.timeouts.strangled) {
    g.pline("If you can't breathe air, how can you consume solids?")
    return
  }
  const edible = (o: ItemInstance) => isEdible(g, o)
  const eat = (obj: ItemInstance, fromFloor: boolean) => eatItem(g, obj, fromFloor)
  const floorFood = g.level.objectsAt(x, y).filter(edible)
  const fromInventory = () => g.getobj('eat', edible, obj => {
    if (obj) eat(obj, false)
  })
  if (floorFood.length) {
    const top = floorFood[floorFood.length - 1]
    g.yn(`There is ${g.itemName(top)} here; eat it?`, c => {
      if (c === 'y') eat(top, true)
      else if (c === 'n') fromInventory()
    }, 'ynq', 'n')
    return
  }
  fromInventory()
}

/* ------------------------------------------------------------------ */
/* quaffing                                                            */
/* ------------------------------------------------------------------ */

export function doQuaff(g: GameEngine): void {
  const L = g.level
  const { x, y } = g.heroPos
  if (L.at(x, y).typ === Terrain.FOUNTAIN) {
    g.yn('Drink from the fountain?', c => {
      if (c === 'y') g.timed(() => { drinkfountain(g); return true })
      else quaffFromInventory(g)
    })
    return
  }
  if (L.at(x, y).typ === Terrain.SINK) {
    g.yn('Drink from the sink?', c => {
      if (c === 'y') g.timed(() => { drinksink(g); return true })
      else quaffFromInventory(g)
    })
    return
  }
  quaffFromInventory(g)
}

/** potion.c POTION_OCCUPANT_CHANCE(): is there a ghost (milky) or djinni (smoky) in this bottle? */
export function bottleOccupant(g: GameEngine, obj: ItemInstance): 'ghost' | 'djinni' | null {
  const descr = g.w.knowledge.appearance(obj.otyp)
  const occupant = descr === 'milky' ? 'ghost' : descr === 'smoky' ? 'djinni' : null
  if (!occupant) return null
  const idx = MONSTER_LIST.findIndex(m => m.name === occupant)
  if ((g.w.genocided ?? []).includes(idx)) return null
  return !g.rng.rn2(13 + 2 * (g.w.born?.[idx] ?? 0)) ? occupant : null
}

/** potion.c ghost_from_bottle() */
function ghostFromBottle(g: GameEngine): void {
  const spot = g.nearbyFree(g.heroPos)
  const mon = spot ? makemon(g.rng, MONSTER_LIST.findIndex(m => m.name === 'ghost'), spot.x, spot.y, g.level, g.heroForMonsters(), g.w.turn) : null
  if (!mon) {
    g.pline('This bottle turns out to be empty.')
    return
  }
  g.updateVision()
  if (g.heroBlind()) {
    g.pline('As you open the bottle, something emerges.')
    return
  }
  g.pline(`As you open the bottle, an enormous ${g.hallucinating() ? rndmonnam(g) : 'ghost'} emerges!`)
  g.pline('You are frightened to death, and unable to move.')
  g.makeHelpless(3, 'being frightened to death', 'You regain your composure.')
}

/** potion.c djinni_from_bottle(): a wish, a pet, a peaceful djinni, nothing, or a fight */
export function djinniFromBottle(g: GameEngine, obj: ItemInstance): void {
  const spot = g.nearbyFree(g.heroPos)
  const mon = spot ? makemon(g.rng, MONSTER_LIST.findIndex(m => m.name === 'djinni'), spot.x, spot.y, g.level, g.heroForMonsters(), g.w.turn) : null
  if (!mon) {
    g.pline('It turns out to be empty.')
    return
  }
  g.updateVision()
  if (!g.heroBlind()) {
    g.pline(`In a cloud of smoke, ${g.monName(mon).replace(/^the /, 'a ')} emerges!`)
    g.pline(`${g.monName(mon, true)} speaks.`)
  } else {
    g.pline('You smell acrid fumes.')
    g.pline('Something speaks.')
  }
  let chance = g.rng.rn2(5)
  if (obj.blessed) chance = chance === 4 ? g.rng.rnd(4) : 0
  else if (obj.cursed) chance = chance === 0 ? g.rng.rn2(4) : 4
  switch (chance) {
    case 0:
      g.pline('"I am in your debt.  I will grant one wish!"')
      // mongrantswish(): it goes away, then you wish
      monsterManager.destroyMonster(mon.id)
      g.updateVision()
      makewish(g)
      break
    case 1:
      g.pline('"Thank you for freeing me!"')
      tamedog(g, mon, null)
      break
    case 2:
      g.pline('"You freed me!"')
      mon.disposition = MonsterDisposition.PEACEFUL
      break
    case 3:
      g.pline('"It is about time!"')
      if (g.canSpotMonster(mon)) g.pline(`${g.monName(mon, true)} vanishes.`)
      monsterManager.destroyMonster(mon.id)
      g.updateVision()
      break
    default:
      g.pline('"You disturbed me, fool!"')
      mon.disposition = MonsterDisposition.HOSTILE
  }
}

function quaffFromInventory(g: GameEngine): void {
  g.getobj('drink', o => cls(o) === ObjectClass.POTION_CLASS, obj => {
    if (obj) quaffItem(g, obj)
  })
}

/** potion.c dodrink() for this potion (the inventory's right-click menu) */
export function quaffItem(g: GameEngine, obj: ItemInstance): void {
  // dodrink(): something may be living in the bottle
  const occupant = bottleOccupant(g, obj)
  if (occupant) {
    g.timed(() => {
      g.w.hero.inv.useUp(obj)
      if (occupant === 'ghost') ghostFromBottle(g)
      else djinniFromBottle(g, obj)
      return true
    })
    return
  }
  g.timed(() => {
    g.w.hero.inv.useUp(obj)
    peffects(g, obj)
    return true
  })
}

/** detect.c do_mapping(): the whole level's map */
export function doMapping(g: GameEngine, confused = false): void {
  const L = g.level
  for (let x = 1; x < L.locs.length; x++)
    for (let y = 0; y < L.locs[x].length; y++) {
      const loc = L.locs[x][y]
      // a confused mind only takes in some of it
      if (confused && g.rng.rn2(7)) continue
      if (loc.typ === Terrain.SCORR) loc.typ = Terrain.CORR
      if (loc.typ !== Terrain.STONE) {
        loc.seenOnce = true
        loc.memory = g.terrainGlyphAt(x, y)
      }
    }
  g.updateVision()
}

/** invent.c identify_pack(): identify n things (0: everything) */
export function identifyPack(g: GameEngine, n: number): void {
  const h = g.w.hero
  const unknown = h.inv.getItems().filter(i => !g.w.knowledge.isKnown(i.otyp) || !i.known || !i.bknown)
  const count = n === 0 ? unknown.length : n
  const identifyOne = (i: ItemInstance) => {
    g.w.knowledge.discover(i.otyp)
    i.known = true
    i.bknown = true
    if (i.oartifact) discoverArtifact(g, i.oartifact)
    g.pline(`${i.invlet} - ${g.itemName(i)}.`)
  }
  if (count >= unknown.length) unknown.forEach(identifyOne)
  else {
    let left = count
    const pickNext = () => {
      const remaining = h.inv.getItems().filter(i => !g.w.knowledge.isKnown(i.otyp) || !i.known || !i.bknown)
      if (left <= 0 || !remaining.length) return
      g.menu('What would you like to identify first?', remaining.map(i => ({ letter: i.invlet, text: g.itemName(i), value: i })), 'one', chosen => {
        if (!chosen.length) return
        identifyOne(chosen[0].value as ItemInstance)
        left--
        pickNext()
      })
    }
    pickNext()
  }
}

/**
 * read.c do_genocide(): really = the scroll isn't cursed (else monsters are
 * sent in), player = confused (your own kind is wiped out), onThrone = the
 * throne's genocide.
 */
export function doGenocide(g: GameEngine, really = true, player = false, onThrone = false): void {
  const h = g.w.hero
  const own = (idx: number) => {
    const m = MONSTER_LIST[idx]
    const race = h.player.race.toLowerCase()
    const role = h.player.role.toLowerCase()
    return m.name === race || m.name === (race === 'human' ? 'human' : race) || m.name === role || (role === 'caveman' && m.name === 'cavewoman') || (role === 'priest' && m.name === 'priestess')
  }
  const finish = (idx: number, killplayer: boolean) => {
    const m = MONSTER_LIST[idx]
    const unique = (m.generationFlags & GenerationFlags.G_UNIQ) !== 0
    const which = unique ? '' : 'all '
    const label = g.hallucinating() ? (g.heroForm()?.name ?? h.player.role.toLowerCase()) : m.name
    if (really) {
      g.w.genocided = [...(g.w.genocided ?? []), idx]
      setGenocided(g.w.genocided)
      g.pline(`Wiped out ${which}${which ? makeplural(label) : label}.`)
      for (const mon of [...g.w.levels.keys()].flatMap(z => monsterManager.getMonstersOnLevel(z))) {
        if (mon.mndx === idx && !mon.ridden) monsterManager.destroyMonster(mon.id)
      }
      if (killplayer) {
        h.player.hitPoints = -1
        const why = player ? 'genocidal confusion' : onThrone ? 'imperious order' : 'scroll of genocide'
        g.done('genocide', player ? `killed by ${why}` : `killed by an ${why}`)
      } else if (h.upolyd === idx) rehumanize(g)
      g.updateVision()
      return
    }
    // a cursed scroll sends them in instead
    let cnt = 0
    if (!unique) {
      for (let i = g.rng.rn1(3, 4); i > 0; i--) {
        const spot = g.nearbyFree(g.heroPos)
        if (!spot || !makemon(g.rng, idx, spot.x, spot.y, g.level, g.heroForMonsters(), g.w.turn, { noInventory: true })) break
        cnt++
      }
    }
    g.pline(cnt ? `Sent in ${cnt > 1 ? `some ${makeplural(m.name)}` : (/^[aeiou]/i.test(m.name) ? 'an ' : 'a ') + m.name}.` : 'Nothing happens.')
    g.updateVision()
  }
  if (player) {
    const idx = MONSTER_LIST.findIndex(m => m.name === h.player.race.toLowerCase())
    finish(idx >= 0 ? idx : MONSTER_LIST.findIndex(m => m.name === 'human'), true)
    return
  }
  let tries = 0
  const ask = () => {
    if (tries++ >= 5) {
      if (!really) return finish(randomSpecies(g), false)
      g.pline("That's enough tries!")
      return
    }
    g.getlin('What monster do you want to genocide? [type the name]', text => {
      const t = (text ?? '').trim().toLowerCase()
      // "none" keeps the genocideless conduct (but a cursed scroll still sends something)
      if (!t || t === 'none' || t === 'nothing') {
        if (!really) finish(randomSpecies(g), false)
        return
      }
      const idx = MONSTER_LIST.findIndex(m => m.name.toLowerCase() === t || makeplural(m.name).toLowerCase() === t)
      if (idx < 0 || (g.w.genocided ?? []).includes(idx)) {
        g.pline(`Such creatures ${idx < 0 ? 'do not' : 'no longer'} exist in this world.`)
        return ask()
      }
      const m = MONSTER_LIST[idx]
      if (own(idx)) return finish(idx, true)
      if (m.flags2 & MonsterFlags2.M2_HUMAN) g.adjalign(-alignSign(g))
      if (m.flags2 & MonsterFlags2.M2_DEMON) g.adjalign(alignSign(g))
      if (!(m.generationFlags & GenerationFlags.G_GENO)) {
        g.pline('A thunderous voice booms through the caverns:')
        g.pline('"No, mortal!  That will not be done."')
        return ask()
      }
      finish(idx, g.hasIntrinsic('unchanging') && h.upolyd === idx)
    })
  }
  ask()
}

/** rndmonst() for the cursed scroll's "no free pass" */
function randomSpecies(g: GameEngine): number {
  for (let i = 0; i < 100; i++) {
    const idx = g.rng.rn2(MONSTER_LIST.length)
    if (MONSTER_LIST[idx].generationFlags & GenerationFlags.G_GENO) return idx
  }
  return MONSTER_LIST.findIndex(m => m.name === 'newt')
}

const alignSign = (g: GameEngine) => ({ Lawful: 1, Neutral: 0, Chaotic: -1 } as Record<string, number>)[g.w.hero.player.alignment] ?? 0

/** read.c do_class_genocide(): the blessed scroll wipes out a whole class */
export function doClassGenocide(g: GameEngine): void {
  let tries = 0
  const ask = () => {
    if (tries++ >= 5) {
      g.pline("That's enough tries!")
      return
    }
    g.getlin('What class of monsters do you wish to genocide?', text => {
      const t = (text ?? '').trim()
      if (!t || t === 'none' || t === 'nothing') return
      const sym = t.length === 1 ? t : MONSTER_LIST.find(m => m.name === t.toLowerCase())?.symbol
      const members = MONSTER_LIST.map((m, i) => ({ m, i })).filter(({ m }) => m.symbol === sym && !!sym)
      if (!members.length) {
        g.pline('Such creatures do not exist in this world.')
        return ask()
      }
      let gone = 0
      for (const { m, i } of members) {
        if ((g.w.genocided ?? []).includes(i)) continue
        if (!(m.generationFlags & GenerationFlags.G_GENO) || m.generationFlags & GenerationFlags.G_UNIQ) {
          if (m.generationFlags & GenerationFlags.G_UNIQ) continue
          g.pline(`${makeplural(m.name)[0].toUpperCase()}${makeplural(m.name).slice(1)} are not available for genocide.`)
          continue
        }
        g.w.genocided = [...(g.w.genocided ?? []), i]
        for (const mon of [...g.w.levels.keys()].flatMap(z => monsterManager.getMonstersOnLevel(z))) {
          if (mon.mndx === i && !mon.ridden) monsterManager.destroyMonster(mon.id)
        }
        g.pline(`Wiped out all ${makeplural(m.name)}.`)
        gone++
        if (m.name === g.w.hero.player.race.toLowerCase()) {
          g.done('genocide', 'killed by a scroll of genocide')
          return
        }
      }
      setGenocided(g.w.genocided ?? [])
      if (!gone) g.pline('All such monsters are already nonexistent.')
      g.updateVision()
    })
  }
  ask()
}

/** wield.c chwepon(): enchant (or disenchant) the wielded weapon */
function chwepon(g: GameEngine, sobj: ItemInstance, amount: number): boolean {
  const h = g.w.hero
  const w = h.inv.weapon
  const color = hcolor(g, amount < 0 ? 'black' : 'blue')
  if (!w || (cls(w) !== ObjectClass.WEAPON_CLASS && (objDef(w.otyp).skill ?? 0) === 0)) {
    if (amount >= 0 && w && w.cursed) {
      g.pline(g.heroBlind() ? 'Your right hand tingles.' : `Your ${xname({ ...w, quan: 1 }, g.w.knowledge)} glows with ${an(hcolor(g, 'amber'))} aura.`)
      w.cursed = false
      w.bknown = true
    } else g.pline(`Your hands ${amount >= 0 ? 'twitch' : 'itch'}.`)
    g.exercise('dexterity', amount >= 0)
    return false
  }
  const name = xname({ ...w, quan: 1 }, g.w.knowledge)
  const v = (s: string) => (w.quan > 1 ? s : `${s}s`)
  if (w.otyp === ObjectType.WORM_TOOTH && amount >= 0) {
    g.pline(`Your ${name} ${w.quan > 1 ? 'fuse, and become' : 'is'} much sharper now.`)
    w.otyp = ObjectType.CRYSKNIFE
    w.erodeproof = false
    w.quan = 1
    w.cursed = false
    makeknown(g, sobj.otyp)
    return true
  }
  if (w.otyp === ObjectType.CRYSKNIFE && amount < 0) {
    g.pline(`Your ${name} ${w.quan > 1 ? 'fuse, and become' : 'is'} much duller now.`)
    w.otyp = ObjectType.WORM_TOOTH
    w.erodeproof = false
    w.quan = 1
    return true
  }
  // the (soft) limits
  if (((w.spe > 5 && amount >= 0) || (w.spe < -5 && amount < 0)) && g.rng.rn2(3)) {
    if (!g.heroBlind()) g.pline(`Your ${name} violently ${v('glow')} ${color} for a while and then ${v('evaporate')}.`)
    else g.pline(`Your ${name} ${v('evaporate')}.`)
    h.inv.wield(null)
    h.inv.removeItem(w)
    return true
  }
  if (!g.heroBlind()) {
    g.pline(`Your ${name} ${amount === 0 ? 'violently ' : ''}${v('glow')} ${color} for a ${amount * amount === 1 ? 'moment' : 'while'}.`)
    if (w.known && (amount > 0 || (amount < 0 && sobj.bknown))) makeknown(g, sobj.otyp)
  }
  w.spe += amount
  if (amount > 0 && w.cursed) w.cursed = false
  if (w.oartifact === ART.MAGICBANE && w.spe >= 0) g.pline(`Your right hand ${amount > 1 && w.spe > 1 ? 'flinches' : 'itches'}!`)
  if (w.spe > 5 && (/^elven /.test(objDef(w.otyp).name) || w.oartifact || !g.rng.rn2(7))) g.pline(`Your ${name} suddenly ${v('vibrate')} unexpectedly.`)
  return true
}

/** trap.c erosion_matters() for a weapon */
const erodibleWeapon = (o: ItemInstance) => cls(o) === ObjectClass.WEAPON_CLASS || cls(o) === ObjectClass.BALL_CLASS || cls(o) === ObjectClass.CHAIN_CLASS ||
  (cls(o) === ObjectClass.TOOL_CLASS && (objDef(o.otyp).skill ?? 0) !== 0)

/** read.c: the confused enchant scrolls set or clear erodeproofing */
function protectObj(g: GameEngine, o: ItemInstance, proof: boolean, look: string): void {
  const name = xname({ ...o, quan: 1 }, g.w.knowledge)
  const are = o.quan > 1 || /s$/.test(name) ? 'are' : 'is'
  if (g.heroBlind()) {
    o.rknown = false
    g.pline(`Your ${name} ${are === 'are' ? 'feel' : 'feels'} warm for a moment.`)
  } else {
    o.rknown = true
    g.pline(`Your ${name} ${are} covered by a ${look}!`)
  }
  if (proof && (o.oeroded || o.oeroded2)) {
    o.oeroded = o.oeroded2 = 0
    g.pline(`Your ${name} ${are === 'are' ? (g.heroBlind() ? 'feel' : 'look') : g.heroBlind() ? 'feels' : 'looks'} as good as new!`)
  }
  o.erodeproof = proof
}

/** do_wear.c some_armor(): a random piece of worn armor (the body's covering first) */
function someArmor(g: GameEngine): ItemInstance | undefined {
  const inv = g.w.hero.inv
  let pick = inv.getEquipped(EquipmentSlot.CLOAK) ?? inv.getEquipped(EquipmentSlot.SUIT) ?? inv.getEquipped(EquipmentSlot.SHIRT)
  for (const slot of [EquipmentSlot.HELMET, EquipmentSlot.GLOVES, EquipmentSlot.BOOTS, EquipmentSlot.SHIELD]) {
    const o = inv.getEquipped(slot)
    if (o && (!pick || !g.rng.rn2(4))) pick = o
  }
  return pick
}

/** do_wear.c destroy_arm(): the scroll of destroy armor takes a piece */
function destroyArm(g: GameEngine, atmp: ItemInstance): boolean {
  const inv = g.w.hero.inv
  const order: Array<[EquipmentSlot, string]> = [
    [EquipmentSlot.CLOAK, 'Your cloak crumbles and turns to dust!'], [EquipmentSlot.SUIT, 'Your armor turns to dust and falls to the floor!'],
    [EquipmentSlot.SHIRT, 'Your shirt crumbles into tiny threads and falls apart!'], [EquipmentSlot.HELMET, 'Your helmet turns to dust and is blown away!'],
    [EquipmentSlot.GLOVES, 'Your gloves vanish!'], [EquipmentSlot.BOOTS, 'Your boots disintegrate!'], [EquipmentSlot.SHIELD, 'Your shield crumbles away!']
  ]
  for (const [slot, msg] of order) {
    const o = inv.getEquipped(slot)
    if (!o || o !== atmp) continue
    // obj_resists(otmp, 0, 90): artifacts usually resist
    if (o.oartifact && g.rng.rn2(100) < 90) return false
    // cloak_simple_name() and helm_simple_name()
    const cloak = o.otyp === ObjectType.ROBE ? 'robe' : o.otyp === ObjectType.ALCHEMY_SMOCK ? 'apron' : o.otyp === ObjectType.MUMMY_WRAPPING ? 'wrapping' : 'cloak'
    const helm = objDef(o.otyp).material >= ObjectMaterial.IRON && objDef(o.otyp).material <= ObjectMaterial.MITHRIL ? 'helm' : 'hat'
    g.pline(msg.replace('cloak', cloak).replace('helmet', helm))
    inv.takeOff(o)
    inv.removeItem(o)
    g.stopOccupation()
    return true
  }
  return false
}

/** read.c create_critters(): n monsters around you (of one kind, or random) */
function createCritters(g: GameEngine, n: number, kind: string | null): void {
  const idx = kind ? MONSTER_LIST.findIndex(m => m.name === kind) : null
  for (let i = 0; i < n; i++) {
    const spot = g.nearbyFree(g.heroPos)
    if (!spot) break
    makemon(g.rng, idx, spot.x, spot.y, g.level, g.heroForMonsters(), g.w.turn)
  }
  g.updateVision()
}

/** read.c forget(): amnesia takes the map, maybe other levels' maps, discoveries and spells */
function forget(g: GameEngine, spells: boolean, map: boolean): void {
  const w = g.w
  if (map) {
    for (const col of g.level.locs) for (const loc of col) {
      loc.memory = null
      loc.seenOnce = false
    }
  }
  for (const t of g.level.traps.values()) t.tseen = false
  // 1 in 3: forget some other levels
  if (!g.rng.rn2(3)) {
    const pct = g.rng.rn2(25)
    for (const L of w.levels.values()) {
      if (L === g.level || g.rng.rn2(100) >= pct) continue
      for (const col of L.locs) for (const loc of col) {
        loc.memory = null
        loc.seenOnce = false
      }
    }
  }
  // 1 in 3: forget some discoveries
  if (!g.rng.rn2(3)) {
    const pct = g.rng.rn2(25)
    const learned = [...w.knowledge.known].filter(otyp => !objDef(otyp).nameKnown)
    for (const otyp of learned) if (g.rng.rn2(100) < pct) w.knowledge.known.delete(otyp)
  }
  if (spells) {
    // losespells(): the most recently learned go first
    const sp = w.hero.spells
    if (sp.length) {
      const nzap = Math.min(sp.length, g.rng.rnd(sp.length) + (w.hero.timeouts.confusion ? 1 : 0))
      for (let i = sp.length - nzap; i < sp.length; i++) {
        sp[i].know = 0
        g.exercise('wisdom', false)
      }
    }
  }
  g.updateVision()
}

/** detect.c monster_detect(): show every monster on the level until the next key */
export function monsterDetect(g: GameEngine): boolean {
  const mons = monsterManager.getMonstersOnLevel(g.z).filter(m => !m.ridden)
  if (!mons.length) {
    g.pline(`You feel ${g.hallucinating() ? 'stranded' : 'threatened'}.`)
    return false
  }
  g.detectingMonsters = true
  g.pline('You sense the presence of monsters.')
  g.exercise('wisdom', true)
  return true
}

/** potion.c peffects() */
export function peffects(g: GameEngine, obj: ItemInstance): void {
  const h = g.w.hero
  const p = h.player
  const t = h.timeouts
  let known = true
  switch (obj.otyp) {
    case ObjectType.POT_HEALING:
      g.pline('You feel better.')
      healup(g, g.rng.dice(6 + 2 * bcsign(obj), 4), !obj.cursed ? 1 : 0, !!obj.blessed, !obj.cursed)
      break
    case ObjectType.POT_EXTRA_HEALING:
      g.pline('You feel much better.')
      healup(g, g.rng.dice(6 + 2 * bcsign(obj), 8), obj.blessed ? 5 : !obj.cursed ? 2 : 0, !obj.cursed, true)
      break
    case ObjectType.POT_FULL_HEALING:
      g.pline('You feel completely healed.')
      healup(g, 400, 4 + 4 * bcsign(obj), !obj.cursed, true)
      break
    case ObjectType.POT_GAIN_ENERGY: {
      let num = g.rng.rnd(5) + 5 * (obj.blessed ? 1 : 0) + 1
      if (obj.cursed) num = -num
      p.maxEnergy = Math.max(0, p.maxEnergy + num)
      p.energy = Math.max(0, Math.min(p.maxEnergy, p.energy + 3 * num))
      g.pline(num > 0 ? 'Magical energies course through your body.' : 'You feel lackluster.')
      break
    }
    case ObjectType.POT_GAIN_LEVEL:
      if (obj.cursed) {
        g.pline('You have an uneasy feeling.')
        known = false
      } else {
        g.levelUp()
      }
      break
    case ObjectType.POT_GAIN_ABILITY:
      if (obj.cursed) {
        g.pline('Ulch!  That potion tasted foul!')
      } else {
        const attrs: Array<keyof typeof p.attributes> = ['strength', 'intelligence', 'wisdom', 'dexterity', 'constitution', 'charisma']
        if (obj.blessed) attrs.forEach(a => g.adjAttrib(a, 1))
        else g.adjAttrib(attrs[g.rng.rn2(6)], 1)
      }
      break
    case ObjectType.SPE_RESTORE_ABILITY:
    case ObjectType.POT_RESTORE_ABILITY: {
      if (obj.otyp === ObjectType.SPE_RESTORE_ABILITY) known = false
      if (obj.cursed) {
        g.pline('Ulch!  This makes you feel mediocre!')
        break
      }
      g.pline(`Wow!  This makes you feel ${obj.blessed ? 'great' : 'good'}!`)
      const attrs: Array<keyof typeof p.attributes> = ['strength', 'intelligence', 'wisdom', 'dexterity', 'constitution', 'charisma']
      let i = g.rng.rn2(6)
      for (let ii = 0; ii < 6; ii++) {
        const a = attrs[i]
        let lim = g.attrMax(a)
        if (a === 'strength' && h.uhs >= HungerState.WEAK) lim--
        if (p.attributes[a] < lim) {
          p.attributes[a] = lim
          // only the first found unless blessed
          if (!obj.blessed) break
        }
        if (++i >= 6) i = 0
      }
      // the potion (not the spell) also gives back lost levels
      if (obj.otyp === ObjectType.POT_RESTORE_ABILITY && p.level < (h.ulevelmax ?? p.level)) {
        do g.levelUp()
        while (p.level < (h.ulevelmax ?? p.level) && obj.blessed)
      }
      break
    }
    case ObjectType.POT_SPEED:
      // a speed potion heals wounded legs instead
      if (t.woundedLegs && !obj.cursed && !h.usteed) {
        t.woundedLegs = 0
        g.pline('Your legs feel somewhat better.')
        known = false
        break
      }
      if (!t.fast) g.pline(`You are suddenly moving ${g.hasIntrinsic('speed') ? '' : 'much '}faster.`)
      else {
        g.pline('Your legs get new energy.')
        known = false
      }
      g.exercise('dexterity', true)
      t.fast += g.rng.rn1(10, 100 + 60 * bcsign(obj))
      break
    case ObjectType.POT_CONFUSION:
      g.pline(t.confusion ? 'You feel somewhat dizzy.' : 'Huh, What?  Where am I?')
      t.confusion += g.rng.rn1(7, 16 - 8 * bcsign(obj))
      break
    case ObjectType.POT_BLINDNESS:
      g.pline('It suddenly gets dark.')
      t.blind += g.rng.rn1(200, 250 - 125 * bcsign(obj))
      break
    case ObjectType.POT_HALLUCINATION:
      if (g.hallucinating() || g.hasIntrinsic('halluc_resistance')) known = false
      g.makeHallucinated((t.hallu ?? 0) + g.rng.rn1(200, 600 - 300 * bcsign(obj)), true)
      break
    case ObjectType.POT_SLEEPING:
      if (g.hasIntrinsic('sleep_resistance') || g.hasIntrinsic('free_action')) g.pline('You yawn.')
      else {
        g.pline('You suddenly fall asleep!')
        g.makeHelpless(g.rng.rnd(13 - 6 * bcsign(obj)), 'sleeping off a magical draught', 'You wake up.')
      }
      break
    case ObjectType.POT_PARALYSIS:
      if (g.hasIntrinsic('free_action')) g.pline('You stiffen momentarily.')
      else {
        g.pline('You are frozen in place!')
        g.makeHelpless(g.rng.rn1(10, 25 - 12 * bcsign(obj)), 'frozen by a potion', 'You can move again.')
      }
      break
    case ObjectType.POT_SICKNESS:
      g.pline('Yecch!  This stuff tastes like poison.')
      if (obj.blessed) {
        g.pline(`(But in fact it was mildly stale ${fruitname(true)}.)`)
        if (p.role !== 'Healer') g.losehp(1, 'mildly contaminated potion', 'killed by a')
      } else if (p.role === 'Healer') {
        g.pline('Fortunately, you have been immunized.')
      } else if (g.hasIntrinsic('poison_resistance')) {
        g.pline(`(But in fact it was biologically contaminated ${fruitname(true)}.)`)
        g.losehp(1 + g.rng.rn2(2), 'contaminated potion', 'killed by a')
      } else {
        g.adjAttrib('strength', -g.rng.rn1(4, 3))
        g.losehp(g.rng.rnd(10) + 5 * (obj.cursed ? 1 : 0), 'contaminated potion', 'killed by a')
      }
      break
    case ObjectType.POT_BOOZE:
      g.pline('Ooph!  This tastes like liquid fire!')
      if (!obj.blessed) t.confusion += g.rng.dice(3, 8)
      if (!obj.cursed) healup(g, 1, 0, false, false)
      h.hunger += 10 * (2 + bcsign(obj))
      g.newuhs(false)
      if (obj.cursed) {
        g.pline('You pass out.')
        g.makeHelpless(g.rng.rnd(15), 'drunk', 'You awake with a headache.')
      }
      break
    case ObjectType.POT_FRUIT_JUICE:
    case ObjectType.POT_SEE_INVISIBLE:
      g.pline(obj.cursed ? `Yecch!  This tastes ${g.hallucinating() ? 'overripe' : 'rotten'}.` : g.hallucinating() ? `This tastes like 10% real ${obj.odiluted ? 'reconstituted ' : ''}${fruitname(true)} all-natural beverage.` : `This tastes like ${obj.odiluted ? 'reconstituted ' : ''}${fruitname(true)}.`)
      if (obj.otyp === ObjectType.POT_FRUIT_JUICE) {
        h.hunger += 10 * (2 + bcsign(obj))
        g.newuhs(false)
        break
      }
      {
        const msg = g.hasIntrinsic('invisible') && !g.heroBlind()
        known = false
        if (!obj.cursed) t.blind = 0
        if (obj.blessed) p.intrinsics.add('see_invisible')
        else t.seeInvis = (t.seeInvis ?? 0) + g.rng.rn1(100, 750)
        g.updateVision()
        if (msg && !g.heroBlind()) {
          g.pline('You can see through yourself, but you are visible!')
          known = true
        }
      }
      break
    case ObjectType.POT_WATER:
      if (!obj.blessed && !obj.cursed) {
        g.pline('This tastes like water.')
        h.hunger += g.rng.rnd(10)
        g.newuhs(false)
      } else if (g.heroIsUndead() || g.heroIsDemon() || g.heroAlign() === -1) {
        if (obj.blessed) {
          g.pline('This burns!')
          if (h.ulycn !== undefined) {
            g.pline(`Your affinity to ${makeplural(MONSTER_LIST[h.ulycn].name)} disappears!`)
            if (h.upolyd === h.ulycn) youUnwere(g, false)
            setUlycn(g, undefined)
          }
          g.losehp(g.rng.dice(2, 6), 'potion of holy water', 'killed by a')
        } else {
          g.pline('You feel quite proud of yourself.')
          healup(g, g.rng.dice(2, 6), 0, false, false)
          if (h.ulycn !== undefined && h.upolyd === undefined) youWere(g)
        }
      } else if (obj.blessed) {
        g.pline('You feel full of awe.')
        t.sick = 0
        if (h.ulycn !== undefined) youUnwere(g, true)
      } else {
        if (g.heroAlign() === 1) {
          g.pline('This burns!')
          g.losehp(g.rng.dice(2, 6), 'potion of unholy water', 'killed by a')
        } else g.pline('You feel full of dread.')
        if (h.ulycn !== undefined && h.upolyd === undefined) youWere(g)
      }
      break
    case ObjectType.POT_ACID:
      if (g.hasIntrinsic('acid_resistance')) g.pline('This tastes sour.')
      else {
        g.pline(`This burns${obj.blessed ? ' a little' : obj.cursed ? ' a lot' : ''}!`)
        g.losehp(g.rng.dice(obj.cursed ? 2 : 1, obj.blessed ? 5 : 10), 'potion of acid', 'killed by a')
      }
      if (t.stoned) {
        t.stoned = 0
        g.pline('You feel limber!')
      }
      break
    case ObjectType.POT_OIL:
      g.pline(obj.cursed ? 'This tastes like castor oil.' : 'That was smooth!')
      break
    case ObjectType.POT_INVISIBILITY:
      if (g.hasIntrinsic('invisible') || g.heroBlind()) known = false
      else g.pline(`${g.hallucinating() ? 'Far out, man!  You' : 'Gee!  All of a sudden, you'} ${g.hasIntrinsic('see_invisible') ? 'can see right through yourself' : "can't see yourself"}.`)
      if (obj.blessed) p.intrinsics.add('invisible')
      else t.invis = (t.invis ?? 0) + g.rng.rn1(15, 31)
      g.updateVision()
      if (obj.cursed) {
        g.pline('For some reason, you feel your presence is known.')
        aggravate(g)
      }
      break
    case ObjectType.SPE_LEVITATION:
    case ObjectType.POT_LEVITATION: {
      const t = h.timeouts
      if (!(t.levitation > 0 || g.hasIntrinsic('levitation'))) {
        t.levitation = 1
        g.pline('You start to float in the air!')
        if (h.utrap && h.utraptype === 'pit') {
          h.utrap = 0
          h.utraptype = ''
          g.pline('You float up, out of the pit!')
        }
      } else known = false
      if (obj.cursed) {
        // can't come down at will; up the stairs, or against the ceiling
        h.levitationSpecial = false
        const L = g.level
        const { x, y } = g.heroPos
        const onUp = (L.upstair && L.upstair.x === x && L.upstair.y === y) || (L.sstairs?.up && L.sstairs.x === x && L.sstairs.y === y) ||
          (L.upladder && L.upladder.x === x && L.upladder.y === y)
        if (onUp) {
          g.climbUp()
          known = true
        } else if (L.special !== 'air' && L.special !== 'water') {
          const helm = h.inv.getEquipped(EquipmentSlot.HELMET)
          const metal = helm && objDef(helm.otyp).material >= 11 && objDef(helm.otyp).material <= 17
          g.pline(`You hit your head on the ceiling.`)
          g.losehp(g.rng.rnd(!helm ? 10 : !metal ? 6 : 3), 'colliding with the ceiling', 'killed by')
          known = true
        }
      } else if (obj.blessed) {
        t.levitation += g.rng.rn1(50, 250)
        // you can come down at will with >
        h.levitationSpecial = true
      } else t.levitation += g.rng.rn1(140, 10)
      break
    }
    case ObjectType.SPE_DETECT_MONSTERS:
    case ObjectType.POT_MONSTER_DETECTION: {
      if (obj.blessed) {
        // a while of sensing every monster; repeated uses add less
        if ((t.detectMonsters ?? 0) > 0) known = false
        t.detectMonsters = (t.detectMonsters ?? 0) + ((t.detectMonsters ?? 0) >= 300 ? 1 : g.rng.rn1(40, 21))
        g.updateVision()
        break
      }
      if (!monsterDetect(g)) known = false
      break
    }
    case ObjectType.POT_OBJECT_DETECTION: {
      let n = 0
      for (const [key, pile] of g.level.objects) {
        const [ox, oy] = key.split(',').map(Number)
        const top = pile[pile.length - 1]
        g.level.at(ox, oy).memory = g.objectGlyph(top)
        n++
      }
      g.pline(n ? 'You sense the presence of objects.' : 'You feel a lack of something.')
      known = n > 0
      break
    }
    case ObjectType.POT_ENLIGHTENMENT:
      g.pline('You feel self-knowledgeable...')
      g.enlightenment()
      break
    case ObjectType.POT_POLYMORPH:
      g.pline('You feel a little strange.')
      if (!g.hasIntrinsic('unchanging')) polyself(g, 0)
      break
    default:
      g.pline('This tastes strange.')
      known = false
  }
  if (known && !g.isGameOver() && cls(obj) === ObjectClass.POTION_CLASS) makeknown(g, obj.otyp)
}

/* ------------------------------------------------------------------ */
/* reading                                                             */
/* ------------------------------------------------------------------ */

export { litroom, seffects, healup, bhitm }

const SHIRT_MSGS = [
  'I explored the Dungeons of Doom and all I got was this lousy T-shirt!', 'Is that Mjollnir in your pocket or are you just happy to see me?',
  "It's not the size of your sword, it's how #enhance'd you are with it.", "Madame Elvira's House O' Succubi Lifetime Customer",
  "Madame Elvira's House O' Succubi Employee of the Month", 'Ludios Vault Guards Do It In Small, Dark Rooms', 'Yendor Military Soldiers Do It In Large Groups',
  'I survived Yendor Military Boot Camp', 'Ludios Accounting School Intra-Mural Lacrosse Team', 'Oracle(TM) Fountains 10th Annual Wet T-Shirt Contest',
  'Hey, black dragon!  Disintegrate THIS!', "I'm With Stupid -->", "Don't blame me, I voted for Izchak!", "Don't Panic", 'Furinkan High School Athletic Dept.',
  'Hel-LOOO, Nurse!', '=^.^=', '100% goblin hair - do not wash', 'Aberzombie and Fitch', 'cK -- Cockatrice touches the Kop', "Don't ask me, I only adventure here",
  'Down with pants!', 'd, your dog or a killer?', 'FREE PUG AND NEWT!', 'Go team ant!', 'Got newt?', 'Hello, my darlings!', 'Hey!  Nymphs!  Steal This T-Shirt!',
  'I <3 Dungeon of Doom', 'I <3 Maud', 'I am a Valkyrie.  If you see me running, try to keep up.', 'I am not a pack rat - I am a collector',
  'I bounced off a rubber tree', 'Plunder Island Brimstone Beach Club', 'If you can read this, I can hit you with my polearm', "I'm confused!",
  'I scored with the princess', 'I want to live forever or die in the attempt.', 'Lichen Park', 'LOST IN THOUGHT - please send search party', 'Meat is Mordor',
  'Minetown Better Business Bureau', 'Minetown Watch', "Ms. Palm's House of Negotiable Affection -- A Very Reputable House Of Disrepute", 'Protection Racketeer',
  'Real men love Crom', 'Somebody stole my Mojo!', 'The Hellhound Gang', 'The Werewolves', 'They Might Be Storm Giants', "Weapons don't kill people, I kill people",
  'White Zombie', "You're killing me!", 'Anhur State University - Home of the Fighting Fire Ants!', 'FREE HUGS', 'Serial Ascender', 'Real men are valkyries',
  "Young Men's Cavedigging Association", 'Occupy Fort Ludios', "I couldn't afford this T-shirt so I stole it!", 'Mind flayers suck', "I'm not wearing any pants",
  'Down with the living!', 'Pudding farmer', 'Vegetarian', "Hello, I'm War!", 'It is better to light a candle than to curse the darkness',
  'It is easier to curse the darkness than to light a candle', 'rock--paper--scissors--lizard--Spock!', '/Valar morghulis/ -- /Valar dohaeris/'
]
const APRON_MSGS = [
  'Kiss the cook', "I'm making SCIENCE!", "Don't mess with the chef", "Don't make me poison you", "Gehennom's Kitchen", 'Rat: The other white meat',
  "If you can't stand the heat, get out of Gehennom!", "If we weren't meant to eat animals, why are they made out of meat?", "If you don't like the food, I'll stab you"
]
const CARD_MSGS = [
  'Leprechaun Gold Tru$t - Shamrock Card', 'Magic Memory Vault Charge Card', 'Larn National Bank', 'First Bank of Omega', 'Bank of Zork - Frobozz Magic Card',
  "Ankh-Morpork Merchant's Guild Barter Card", "Ankh-Morpork Thieves' Guild Unlimited Transaction Card", 'Ransmannsby Moneylenders Association',
  'Bank of Gehennom - 99% Interest Card', 'Yendorian Express - Copper Card', 'Yendorian Express - Silver Card', 'Yendorian Express - Gold Card',
  'Yendorian Express - Mithril Card', 'Yendorian Express - Platinum Card'
]
const WRAPPER_MSGS = ['Apollo', 'Moon Crunchy', 'Snacky Cake', 'Chocolate Nuggie', 'The Small Bar', 'Crispy Yum Yum', 'Nilla Crunchie', 'Berry Bar', 'Choco Nummer', 'Om-nom', 'Fruity Oaty', 'Wonka Bar']

/** read.c erode_obj_text(): wear rubs out some of the writing (the same way every time) */
function erodeObjText(g: GameEngine, obj: ItemInstance, text: string): string {
  const erosion = Math.max(obj.oeroded ?? 0, obj.oeroded2 ?? 0)
  if (!erosion) return text
  let seed = (obj.oid ^ 0x5bd1e995) >>> 0
  const rn2 = (n: number) => {
    seed = (seed * 1103515245 + 12345) >>> 0
    return (seed >>> 8) % n
  }
  return wipeoutText(g, text, Math.floor((text.length * erosion) / 6), rn2)
}

/** read.c doread(): the things that aren't scrolls or spellbooks; true/false if handled (time used), null if not one */
function readOther(g: GameEngine, obj: ItemInstance): boolean | null {
  const blind = g.heroBlind()
  const h = g.w.hero
  const O = ObjectType
  if (obj.otyp === O.FORTUNE_COOKIE) {
    g.pline('You break up the cookie and throw away the pieces.')
    fortuneCookie(g, obj)
    h.inv.useUp(obj, 1)
    return true
  }
  if (obj.otyp === O.T_SHIRT || obj.otyp === O.ALCHEMY_SMOCK) {
    if (blind) {
      g.pline("You can't feel any Braille writing.")
      return false
    }
    // a shirt worn under a suit can't be read (under a cloak it can)
    const suit = h.inv.getEquipped(EquipmentSlot.SUIT)
    if (obj.otyp === O.T_SHIRT && suit && h.inv.getEquipped(EquipmentSlot.SHIRT) === obj) {
      const n = objDef(suit.otyp).name
      g.pline(`${obj.unpaid ? 'That' : 'Your'} shirt is obscured by your ${/dragon scale mail$/.test(n) ? 'dragon mail' : /dragon scales$/.test(n) ? 'dragon scales' : /mail$/.test(n) ? 'mail' : /jacket$/.test(n) ? 'jacket' : 'suit'}.`)
      return false
    }
    breakConduct(g, 'literate')
    const mesg = erodeObjText(g, obj, obj.otyp === O.T_SHIRT ? SHIRT_MSGS[obj.oid % SHIRT_MSGS.length] : APRON_MSGS[obj.oid % APRON_MSGS.length])
    if (g.options.verbose) g.pline('It reads:')
    g.pline(`"${mesg}"${/[.!?]$/.test(mesg) ? '' : '.'}`)
    return true
  }
  if (obj.otyp === O.CREDIT_CARD) {
    if (blind) g.pline('You feel the embossed numbers:')
    else {
      if (g.options.verbose) g.pline('It reads:')
      g.pline(`"${obj.oartifact ? CARD_MSGS[CARD_MSGS.length - 1] : CARD_MSGS[obj.oid % (CARD_MSGS.length - 1)]}"`)
    }
    const id = obj.oid
    g.pline(`"${(id % 89) + 10}0${id % 4} ${((id * 499) % 899999) + 100000}${id % 10}1 0${id % 3 ? 0 : 1}${(id * 7) % 10}0".`)
    breakConduct(g, 'literate')
    return true
  }
  if (obj.otyp === O.CAN_OF_GREASE) {
    g.pline(`This ${xname({ ...obj, quan: 1 }, g.w.knowledge)} has no label.`)
    return false
  }
  if (obj.otyp === O.MAGIC_MARKER) {
    if (blind) {
      g.pline("You can't feel any Braille writing.")
      return false
    }
    if (g.options.verbose) g.pline('It reads:')
    g.pline('"Magic Marker(TM) Red Ink Marker Pen.  Water Soluble."')
    breakConduct(g, 'literate')
    return true
  }
  if (cls(obj) === ObjectClass.COIN_CLASS) {
    if (g.options.verbose) g.pline(blind ? 'You feel the embossed words:' : 'You read:')
    g.pline('"1 Zorkmid.  857 GUE.  In Frobs We Trust."')
    breakConduct(g, 'literate')
    return true
  }
  if (obj.oartifact && ARTIFACTS[obj.oartifact].name === 'The Orb of Fate') {
    g.pline(blind ? 'You feel the engraved signature:' : 'It is signed:')
    g.pline('"Odin."')
    breakConduct(g, 'literate')
    return true
  }
  if (obj.otyp === O.CANDY_BAR) {
    if (blind) {
      g.pline("You can't feel any Braille writing.")
      return false
    }
    g.pline(`The wrapper reads: "${WRAPPER_MSGS[obj.oid % WRAPPER_MSGS.length]}".`)
    breakConduct(g, 'literate')
    return true
  }
  if (cls(obj) !== ObjectClass.SCROLL_CLASS && cls(obj) !== ObjectClass.SPBOOK_CLASS) {
    g.pline('That is a silly thing to read.')
    return false
  }
  return null
}

export function doRead(g: GameEngine): void {
  const O = ObjectType
  const special = [O.FORTUNE_COOKIE, O.T_SHIRT, O.ALCHEMY_SMOCK, O.CREDIT_CARD, O.CAN_OF_GREASE, O.MAGIC_MARKER, O.CANDY_BAR]
  g.getobj('read', o => cls(o) === ObjectClass.SCROLL_CLASS || cls(o) === ObjectClass.SPBOOK_CLASS || special.includes(o.otyp) || cls(o) === ObjectClass.COIN_CLASS || !!o.oartifact, obj => {
    if (!obj) return
    const other = readOther(g, obj)
    if (other !== null) {
      if (other) g.timed(() => true)
      return
    }
    if (cls(obj) === ObjectClass.SPBOOK_CLASS) {
      studyBook(g, obj)
      return
    }
    if (g.w.hero.timeouts.blind) {
      g.pline("Being blind, you cannot read the formula on the scroll.")
      return
    }
    g.timed(() => {
      const known = g.w.knowledge.isKnown(obj.otyp)
      breakConduct(g, 'literate')
      if (obj.otyp !== ObjectType.SCR_BLANK_PAPER) {
        g.pline(`As you read the scroll, it disappears.`)
      }
      g.w.hero.inv.useUp(obj)
      const learned = seffects(g, obj)
      if (learned && !known) makeknown(g, obj.otyp)
      return true
    })
  })
}

/** read.c seffects(); returns true if the scroll's identity became obvious */
function seffects(g: GameEngine, obj: ItemInstance): boolean {
  const h = g.w.hero
  const conf = h.timeouts.confusion > 0
  switch (obj.otyp) {
    case ObjectType.SCR_ENCHANT_WEAPON: {
      const w = h.inv.weapon
      // confused: the weapon is made (or, cursed, unmade) erodeproof
      if (conf && w && erodibleWeapon(w)) {
        protectObj(g, w, !obj.cursed, obj.cursed ? `mottled ${hcolor(g, 'purple')} glow` : `shimmering ${hcolor(g, 'golden')} shield`)
        return true
      }
      return chwepon(g, obj, obj.cursed ? -1 : !w ? 1 : w.spe >= 9 ? (g.rng.rn2(w.spe) ? 0 : 1) : obj.blessed ? g.rng.rnd(3 - Math.floor(w.spe / 3)) : 1)
    }
    case ObjectType.SCR_ENCHANT_ARMOR: {
      const a = someArmor(g)
      if (!a) {
        g.pline(g.heroBlind() ? 'Your skin feels warm for a moment.' : 'Your skin glows then fades.')
        g.exercise('constitution', !obj.cursed)
        g.exercise('strength', !obj.cursed)
        return false
      }
      if (conf) {
        protectObj(g, a, !obj.cursed, obj.cursed ? `mottled ${hcolor(g, 'black')} glow` : `shimmering ${hcolor(g, 'golden')} ${objDef(a.otyp).armorType === ArmorType.ARM_SHIELD ? 'layer' : 'shield'}`)
        return true
      }
      const name = xname({ ...a, quan: 1 }, g.w.knowledge)
      // elven armor (and a wizard's cornuthaum) vibrates warningly when pushed
      const special = /^elven /.test(objDef(a.otyp).name) || (h.player.role === 'Wizard' && a.otyp === ObjectType.CORNUTHAUM)
      const sameColor = !g.heroBlind() && (obj.cursed ? [ObjectType.BLACK_DRAGON_SCALE_MAIL, ObjectType.BLACK_DRAGON_SCALES].includes(a.otyp)
        : [ObjectType.SILVER_DRAGON_SCALE_MAIL, ObjectType.SILVER_DRAGON_SCALES, ObjectType.SHIELD_OF_REFLECTION].includes(a.otyp))
      const color = g.heroBlind() || sameColor ? '' : ` ${hcolor(g, obj.cursed ? 'black' : 'silver')}`
      const glow = g.heroBlind() ? 'vibrate' : 'glow'
      const sv = (v: string) => (a.quan > 1 || /s$/.test(name) && /(boots|gloves|gauntlets|scales)$/.test(name) ? v : `${v}s`)
      const s0 = obj.cursed ? -a.spe : a.spe
      if (s0 > (special ? 5 : 3) && g.rng.rn2(s0)) {
        g.pline(`Your ${name} violently ${sv(glow)}${color} for a while, then ${sv('evaporate')}.`)
        if (h.inv.isWorn(a)) h.inv.takeOff(a)
        h.inv.removeItem(a)
        return true
      }
      const s = obj.cursed ? -1 : a.spe >= 9 ? (g.rng.rn2(a.spe) === 0 ? 1 : 0) : obj.blessed ? g.rng.rnd(3 - Math.floor(a.spe / 3)) : 1
      // dragon scales merge into dragon scale mail
      if (s >= 0 && a.otyp >= ObjectType.GRAY_DRAGON_SCALES && a.otyp <= ObjectType.YELLOW_DRAGON_SCALES) {
        g.pline(`Your ${name} merges and hardens!`)
        a.otyp += ObjectType.GRAY_DRAGON_SCALE_MAIL - ObjectType.GRAY_DRAGON_SCALES
        if (obj.blessed) {
          a.spe++
          a.blessed = true
          a.cursed = false
        } else a.cursed = false
        a.known = true
        return true
      }
      g.pline(`Your ${name} ${s === 0 ? 'violently ' : ''}${sv(glow)}${color} for a ${s * s > 1 ? 'while' : 'moment'}.`)
      if (obj.cursed && !a.cursed) {
        a.cursed = true
        a.blessed = false
      } else if (obj.blessed && !a.blessed) {
        a.blessed = true
        a.cursed = false
      } else if (!obj.cursed && a.cursed) a.cursed = false
      if (s) a.spe += s
      if (a.spe > (special ? 5 : 3) && (special || !g.rng.rn2(7))) g.pline(`Your ${name} suddenly ${sv('vibrate')} ${g.heroBlind() ? 'again' : 'unexpectedly'}.`)
      return a.known
    }
    case ObjectType.SCR_REMOVE_CURSE: {
      g.pline(conf ? 'You feel like you need some help.' : 'You feel like someone is helping you.')
      if (obj.cursed) g.pline('The scroll disintegrates.')
      else {
        for (const i of h.inv.getItems()) {
          if (cls(i) === ObjectClass.COIN_CLASS) continue
          if (obj.blessed || h.inv.isWorn(i) || h.inv.isWielded(i) || i.otyp === ObjectType.LOADSTONE || (i.otyp === ObjectType.LEASH && i.leashmon)) {
            if (conf) {
              // blessorcurse(obj, 2)
              if (!i.blessed && !i.cursed && !g.rng.rn2(2)) {
                if (!g.rng.rn2(2)) i.cursed = true
                else i.blessed = true
              }
            } else i.cursed = false
          }
        }
      }
      if (h.punished && !conf) unpunish(g)
      return true
    }
    case ObjectType.SCR_TELEPORTATION:
      if (conf || obj.cursed) levelTeleport(g)
      else g.scrollTele(obj)
      return true
    case ObjectType.SCR_LIGHT:
      if (!conf || g.rng.rn2(5)) {
        litroom(g, !conf && !obj.cursed)
        return !g.heroBlind()
      }
      // a light of the wrong kind comes into being
      createCritters(g, 1, obj.cursed ? 'black light' : 'yellow light')
      return false
    case ObjectType.SCR_MAGIC_MAPPING: {
      if (g.level.flags.nommap) {
        g.pline('Your mind is filled with crazy lines!')
        g.pline(g.hallucinating() ? 'Wow!  Modern art.' : 'Your head spins in bewilderment.')
        h.timeouts.confusion += g.rng.rnd(30)
        return true
      }
      if (obj.blessed) {
        // secret doors too
        for (const col of g.level.locs) for (const loc of col) {
          if (loc.typ === Terrain.SDOOR) {
            loc.typ = Terrain.DOOR
            if (loc.door !== DoorState.LOCKED) loc.door = DoorState.CLOSED
          }
        }
      }
      g.pline('A map coalesces in your mind!')
      const blurred = obj.cursed && !conf
      doMapping(g, blurred || conf)
      if (blurred) g.pline("Unfortunately, you can't grasp the details.")
      return true
    }
    case ObjectType.SCR_GOLD_DETECTION: {
      // confused or cursed, it finds traps instead
      if (conf || obj.cursed) {
        let n = 0
        for (const t of g.level.traps.values()) {
          t.tseen = true
          g.level.at(t.x, t.y).memory = g.trapGlyph(t)
          n++
        }
        if (!n) {
          g.pline('Your toes stop itching.')
          return false
        }
        g.pline(`You feel ${obj.cursed ? 'very greedy' : 'entrapped'}.`)
        return true
      }
      let n = 0
      for (const [key, pile] of g.level.objects) {
        if (!pile.some(o => o.otyp === ObjectType.GOLD_PIECE)) continue
        const [ox, oy] = key.split(',').map(Number)
        g.level.at(ox, oy).memory = g.glyphSym({ k: 'obj', o: ObjectType.GOLD_PIECE })
        n++
      }
      g.pline(n ? 'You feel very greedy, and sense gold!' : 'You feel materially poor.')
      return n > 0
    }
    case ObjectType.SCR_FOOD_DETECTION: {
      let n = 0
      for (const [key, pile] of g.level.objects) {
        const food = pile.find(o => cls(o) === ObjectClass.FOOD_CLASS)
        if (!food) continue
        const [ox, oy] = key.split(',').map(Number)
        g.level.at(ox, oy).memory = g.objectGlyph(food)
        n++
      }
      g.pline(n ? 'Your nose twitches.' : 'Your nose twitches then starts to tingle.')
      return n > 0
    }
    case ObjectType.SCR_IDENTIFY: {
      g.pline('This is an identify scroll.')
      makeknown(g, ObjectType.SCR_IDENTIFY)
      const unknown = h.inv.getItems().filter(i => !g.w.knowledge.isKnown(i.otyp) || !i.known || !i.bknown)
      if (!unknown.length) {
        g.pline("You have already identified all of your possessions.")
        return true
      }
      const count = obj.blessed && !g.rng.rn2(5) ? unknown.length : obj.cursed ? 1 : (g.rng.rn2(5) ? 1 : g.rng.rn2(5) ? g.rng.rnd(4) : unknown.length)
      identifyPack(g, count >= unknown.length ? 0 : count)
      return true
    }
    case ObjectType.SCR_CREATE_MONSTER: {
      // create_critters(1 + (confused || cursed ? 12 : 0) + ...)
      const n = 1 + (conf || obj.cursed ? 12 : 0) + (obj.blessed || g.rng.rn2(73) ? 0 : g.rng.rnd(4))
      createCritters(g, n, conf ? 'acid blob' : null)
      return true
    }
    case ObjectType.SCR_SCARE_MONSTER: {
      let ct = 0
      for (const mon of monsterManager.getMonstersOnLevel(g.z)) {
        if (!g.cansee(mon.position.x, mon.position.y)) continue
        if (conf || obj.cursed) {
          mon.fleeing = false
          mon.frozenTimer = 0
          if (mon.aiState === MonsterAIState.SLEEPING) mon.aiState = MonsterAIState.WANDERING
        } else if (g.rng.rn2(100 + mon.level * 2) >= mon.monsterClass.magicResistance) monflee(g, mon, 0, false)
        if (!mon.mtame) ct++
      }
      g.pline(`You hear ${conf || obj.cursed ? 'sad wailing' : 'maniacal laughter'} ${!ct ? 'in the distance' : 'close by'}.`)
      return true
    }
    case ObjectType.SCR_CONFUSE_MONSTER: {
      const form = g.heroForm()
      const hands = g.w.hero.inv.getEquipped(EquipmentSlot.GLOVES) ? 'gloves' : 'hands'
      if ((form && form.symbol !== '@') || obj.cursed) {
        if (!h.timeouts.confusion) g.pline('You feel confused.')
        h.timeouts.confusion += g.rng.rnd(100)
      } else if (conf) {
        if (!obj.blessed) {
          g.pline(`Your ${hands} begin to ${g.heroBlind() ? 'tingle' : `glow ${hcolor(g, 'purple')}`}.`)
          h.timeouts.confusion += g.rng.rnd(100)
        } else {
          g.pline(`A ${g.heroBlind() ? 'faint buzz' : `${hcolor(g, 'red')} glow`} surrounds your head.`)
          h.timeouts.confusion = 0
        }
      } else if (!obj.blessed) {
        g.pline(`Your ${hands}${g.heroBlind() ? '' : ' begin to glow'} ${g.heroBlind() ? 'tingle' : hcolor(g, 'red')}${h.umconf ? ' even more' : ''}.`)
        h.umconf = (h.umconf ?? 0) + 1
      } else {
        if (g.heroBlind()) g.pline(`Your ${hands} tingle ${h.umconf ? 'even more' : 'very'} sharply.`)
        else g.pline(`Your ${hands} glow a${h.umconf ? 'n even more' : ''} brilliant ${hcolor(g, 'red')}.`)
        // repeated uses become less effective
        h.umconf = (h.umconf ?? 0) >= 40 ? (h.umconf ?? 0) + 1 : (h.umconf ?? 0) + g.rng.rn1(8, 2)
      }
      return true
    }
    case ObjectType.SCR_DESTROY_ARMOR: {
      const a = someArmor(g)
      if (conf) {
        if (!a) {
          g.pline('Your bones itch.')
          g.exercise('strength', false)
          g.exercise('constitution', false)
          return false
        }
        // confused: a cursed scroll proofs it, otherwise the proofing goes
        a.erodeproof = obj.cursed
        g.pline(`Your ${xname({ ...a, quan: 1 }, g.w.knowledge)} ${g.heroBlind() ? 'vibrates' : `glows ${hcolor(g, 'purple')}`} for a moment.`)
        return true
      }
      if (!obj.cursed || !a || !a.cursed) {
        if (!a || !destroyArm(g, a)) {
          g.pline('Your skin itches.')
          g.exercise('strength', false)
          g.exercise('constitution', false)
          return false
        }
        return true
      }
      // armor and scroll both cursed
      g.pline(`Your ${xname({ ...a, quan: 1 }, g.w.knowledge)} vibrates.`)
      if (a.spe >= -6) a.spe--
      h.timeouts.stun += g.rng.rn1(10, 10)
      return true
    }
    case ObjectType.SCR_FIRE: {
      const cval = bcsign(obj)
      let dam = Math.floor((2 * (g.rng.rn1(3, 3) + 2 * cval) + 1) / 3)
      if (conf) {
        if (g.hasIntrinsic('fire_resistance')) g.pline(g.heroBlind() ? 'You feel a pleasant warmth in your hands.' : 'Oh, look, what a pretty fire in your hands.')
        else {
          g.pline('The scroll catches fire and you burn your hands.')
          g.losehp(1, 'scroll of fire', 'killed by a')
        }
        return true
      }
      const blow = (x: number, y: number) => {
        if (x === g.heroPos.x && y === g.heroPos.y) {
          g.pline('The scroll erupts in a tower of flame!')
          g.burnAwaySlime()
        }
        explode(g, x, y, 11, dam, 'scroll')
      }
      if (obj.blessed) {
        dam *= 5
        g.getpos('Where do you want to center the explosion?', cc => {
          // too far (as for a stinking cloud), and you get burned
          const ok = cc && g.cansee(cc.x, cc.y) && (cc.x - g.heroPos.x) ** 2 + (cc.y - g.heroPos.y) ** 2 < 32
          blow(ok ? cc!.x : g.heroPos.x, ok ? cc!.y : g.heroPos.y)
        })
        return true
      }
      blow(g.heroPos.x, g.heroPos.y)
      return true
    }
    case ObjectType.SCR_AMNESIA: {
      forget(g, !obj.blessed, !conf || obj.cursed)
      if (g.hallucinating()) g.pline('Your mind releases itself from mundane concerns.')
      else if (/^maud/i.test(h.player.name)) g.pline('As your mind turns inward on itself, you forget everything else.')
      else if (g.rng.rn2(2)) g.pline('Who was that Maud person anyway?')
      else g.pline('Thinking of Maud you forget everything else.')
      g.exercise('wisdom', false)
      return true
    }
    case ObjectType.SCR_BLANK_PAPER:
      g.pline('This scroll seems to be blank.')
      return true
    case ObjectType.SCR_GENOCIDE:
      if (!g.w.knowledge.isKnown(obj.otyp)) g.pline('You have found a scroll of genocide!')
      if (obj.blessed) doClassGenocide(g)
      else doGenocide(g, !obj.cursed, conf)
      return true
    case ObjectType.SCR_TAMING: {
      // read.c: everything next to you (within 5 squares if confused)
      const bd = g.w.hero.timeouts.confusion ? 5 : 1
      let results = 0
      for (const mon of monsterManager.getMonstersOnLevel(g.z)) {
        if (Math.max(Math.abs(mon.position.x - g.heroPos.x), Math.abs(mon.position.y - g.heroPos.y)) > bd || mon.ridden) continue
        const before = { tame: !!mon.mtame, peaceful: mon.disposition }
        maybeTame(g, mon, obj.cursed)
        if (!!mon.mtame !== before.tame || mon.disposition !== before.peaceful) results++
      }
      if (!results) g.pline(`Nothing interesting ${g.heroBlind() ? 'happens' : 'seems to happen'}.`)
      return true
    }
    case ObjectType.SCR_CHARGING:
      if (conf) {
        const p = h.player
        if (obj.cursed) {
          g.pline('You feel discharged.')
          p.energy = 0
        } else {
          g.pline('You feel charged up!')
          p.energy += g.rng.dice(obj.blessed ? 6 : 4, 4)
          if (p.energy > p.maxEnergy) p.maxEnergy = p.energy
          else p.energy = p.maxEnergy
        }
        return true
      }
      if (!g.w.knowledge.isKnown(obj.otyp)) {
        g.pline('This is a charging scroll.')
        makeknown(g, obj.otyp)
      }
      g.getobj('charge', () => true, target => {
        if (target) recharge(g, target, obj.cursed ? -1 : obj.blessed ? 1 : 0)
      })
      return true
    case ObjectType.SCR_PUNISHMENT:
      if (conf || obj.blessed) {
        g.pline('You feel guilty.')
        return true
      }
      punish(g, obj)
      return true
    case ObjectType.SCR_EARTH:
      return scrollOfEarth(g, obj, conf)
    case ObjectType.SCR_STINKING_CLOUD:
      stinkingCloud(g, obj)
      return true
  }
  return false
}

/** read.c maybe_tame(): scroll of taming and charm monster */
export function maybeTame(g: GameEngine, mon: GameMonster, cursed: boolean): void {
  if (cursed) {
    if (mon.disposition !== MonsterDisposition.HOSTILE || mon.mtame) {
      mon.mtame = 0
      mon.edog = undefined
      mon.disposition = MonsterDisposition.HOSTILE
    }
    return
  }
  if (mon.isshk) {
    if (mon.disposition !== MonsterDisposition.PEACEFUL) makeHappyShk(g, mon, false)
    return
  }
  // resist(): magic resistance against a level-based chance
  const resisted = g.rng.rn2(100 + g.w.hero.player.level - mon.level) < mon.monsterClass.magicResistance
  if (!resisted) g.tamedog(mon, null)
}

/** read.c litroom() */
function litroom(g: GameEngine, on: boolean): void {
  const L = g.level
  const room = L.roomAt(g.heroPos.x, g.heroPos.y)
  if (room) {
    for (let x = room.lx - 1; x <= room.hx + 1; x++)
      for (let y = room.ly - 1; y <= room.hy + 1; y++) L.locs[x][y].lit = on
    room.lit = on
  } else {
    for (let x = g.heroPos.x - 5; x <= g.heroPos.x + 5; x++)
      for (let y = g.heroPos.y - 5; y <= g.heroPos.y + 5; y++) if (L.isOk(x, y)) L.locs[x][y].lit = on
  }
  g.pline(on ? 'A lit field surrounds you!' : 'Darkness surrounds you.')
  g.updateVision()
}

/** spell.c study_book(): learning spells is part of the magic system */
function studyBook(g: GameEngine, obj: ItemInstance): void {
  g.studySpellbook(obj)
}

/* ------------------------------------------------------------------ */
/* zapping                                                             */
/* ------------------------------------------------------------------ */

const RAY_NAMES: Record<number, string> = {
  [ObjectType.WAN_MAGIC_MISSILE]: 'magic missile',
  [ObjectType.WAN_FIRE]: 'bolt of fire',
  [ObjectType.WAN_COLD]: 'bolt of cold',
  [ObjectType.WAN_SLEEP]: 'sleep ray',
  [ObjectType.WAN_DEATH]: 'death ray',
  [ObjectType.WAN_LIGHTNING]: 'bolt of lightning'
}

export function doZap(g: GameEngine): void {
  g.getobj('zap', o => cls(o) === ObjectClass.WAND_CLASS, obj => {
    if (!obj) return
    const def = objDef(obj.otyp)
    if (def.direction === DirectionType.NODIR) {
      g.timed(() => {
        if (!useUpCharge(g, obj)) { g.pline('Nothing happens.'); return true }
        zapNodir(g, obj)
        return true
      })
      return
    }
    g.getdir('In what direction?', (dx, dy, dz) => {
      g.timed(() => {
        if (!useUpCharge(g, obj)) { g.pline('Nothing happens.'); return true }
        if (def.direction === DirectionType.IMMEDIATE) zapImmediate(g, obj, dx, dy, dz)
        else zapRay(g, obj, dx, dy, dz)
        return true
      })
    })
  })
}

export function zapNodir(g: GameEngine, obj: ItemInstance): void {
  switch (obj.otyp) {
    case ObjectType.WAN_LIGHT:
      litroom(g, true)
      makeknown(g, obj.otyp)
      break
    case ObjectType.WAN_SECRET_DOOR_DETECTION: {
      const L = g.level
      let found = 0
      for (let x = g.heroPos.x - 8; x <= g.heroPos.x + 8; x++)
        for (let y = g.heroPos.y - 8; y <= g.heroPos.y + 8; y++) {
          if (!L.isOk(x, y)) continue
          const loc = L.at(x, y)
          // detect.c findit(): within a clear line of sight
          if (!g.clearPath(g.heroPos.x, g.heroPos.y, x, y)) continue
          if (loc.typ === Terrain.SDOOR) { loc.typ = Terrain.DOOR; if (loc.door !== DoorState.LOCKED) loc.door = DoorState.CLOSED; found++ }
          else if (loc.typ === Terrain.SCORR) { loc.typ = Terrain.CORR; found++ }
          const t = L.trapAt(x, y)
          if (t && !t.tseen && t.ttyp !== TrapType.STATUE_TRAP) { t.tseen = true; loc.memory = g.trapGlyph(t); found++ }
          const mon = monsterAt(g, x, y)
          if (mon && mon.disguise) { mon.disguise = undefined; found++ }
          else if (mon && mon.mundetected) { mon.mundetected = false; found++ }
        }
      if (found) makeknown(g, obj.otyp)
      g.updateVision()
      if (!found) g.pline('Nothing obvious happens.')
      break
    }
    case ObjectType.WAN_CREATE_MONSTER:
      // create_critters(rn2(23) ? 1 : rn1(7, 2))
      createCritters(g, g.rng.rn2(23) ? 1 : g.rng.rn1(7, 2), null)
      makeknown(g, obj.otyp)
      break
    case ObjectType.WAN_ENLIGHTENMENT:
      g.pline('You feel self-knowledgeable...')
      g.enlightenment()
      makeknown(g, obj.otyp)
      break
    case ObjectType.WAN_WISHING:
      makeknown(g, obj.otyp)
      makewish(g)
      break
    default:
      g.pline('Nothing obvious happens.')
  }
}

/** zap.c bhit(): an IMMEDIATE beam travels until it hits a monster */
export function zapImmediate(g: GameEngine, obj: ItemInstance, dx: number, dy: number, dz: number): void {
  const L = g.level
  if (dz !== 0 || (!dx && !dy)) {
    if (!dx && !dy && !dz) {
      // zapyourself()
      const dmg = zapyourself(g, obj, true, () => polyself(g, 0), () => makeknown(g, obj.otyp))
      if (dmg) g.losehp(dmg, 'zapped himself with a wand', 'killed by')
    } else if (dz > 0) {
      // zapping down hits the objects underfoot
      if (!bhitpile(g, obj.otyp, g.heroPos.x, g.heroPos.y, () => makeknown(g, obj.otyp))) g.pline('Nothing obvious happens.')
    } else g.pline('Nothing obvious happens.')
    return
  }
  // zap.c bhit(): inside an engulfer, the engulfer is hit
  if (g.w.hero.uswallow) {
    const eng = g.w.hero.ustuck ? monsterManager.getMonster(g.w.hero.ustuck) : undefined
    if (eng) {
      bhitm(g, eng, obj)
      return
    }
  }
  let range = g.rng.rn1(8, 6)
  let x = g.heroPos.x
  let y = g.heroPos.y
  while (range-- > 0) {
    x += dx
    y += dy
    if (!L.isOk(x, y)) break
    const loc = L.at(x, y)
    // a drawbridge in the way
    const db = findDrawbridge(g, x, y)
    if (db) {
      const typ = L.at(db.x, db.y).typ
      const seen = g.cansee(db.x, db.y) || g.cansee(x, y)
      if (obj.otyp === ObjectType.WAN_OPENING) {
        if (isDbWall(g, x, y)) {
          if (seen) makeknown(g, obj.otyp)
          openDrawbridge(g, db.x, db.y)
        }
      } else if (obj.otyp === ObjectType.WAN_LOCKING) {
        if (seen && typ === Terrain.DRAWBRIDGE_DOWN) makeknown(g, obj.otyp)
        closeDrawbridge(g, db.x, db.y)
      } else if (obj.otyp === ObjectType.WAN_STRIKING) {
        if (typ !== Terrain.DRAWBRIDGE_UP) destroyDrawbridge(g, db.x, db.y)
        makeknown(g, obj.otyp)
      }
    }
    const mon = monsterAt(g, x, y)
    if (mon) {
      bhitm(g, mon, obj)
      range -= 3
    }
    if (bhitpile(g, obj.otyp, x, y, () => makeknown(g, obj.otyp))) range--
    if (loc.typ === Terrain.DOOR && (obj.otyp === ObjectType.WAN_OPENING || obj.otyp === ObjectType.WAN_LOCKING || obj.otyp === ObjectType.WAN_STRIKING)) {
      if (obj.otyp === ObjectType.WAN_OPENING && (loc.door === DoorState.LOCKED || loc.door === DoorState.CLOSED)) {
        loc.door = DoorState.ISOPEN
        g.pline('The door swings open!')
        makeknown(g, obj.otyp)
      } else if (obj.otyp === ObjectType.WAN_LOCKING && loc.door !== DoorState.LOCKED && loc.door !== DoorState.BROKEN) {
        loc.door = DoorState.LOCKED
        g.pline('The door locks!')
        makeknown(g, obj.otyp)
      } else if (obj.otyp === ObjectType.WAN_STRIKING && (loc.door === DoorState.LOCKED || loc.door === DoorState.CLOSED)) {
        loc.door = DoorState.BROKEN
        if (g.options.verbose) g.pline(g.cansee(x, y) ? 'The door crashes open!' : 'You hear a crashing sound.')
        makeknown(g, obj.otyp)
      }
      g.updateVision()
      return
    }
    if (IS_ROCK(loc.typ) || L.blocksSight(x, y)) break
  }
}

/** zap.c bhitm() for the IMMEDIATE wands */
function bhitm(g: GameEngine, mon: GameMonster, obj: ItemInstance): void {
  const m = mon.monsterClass
  const resists = () => g.rng.rn2(100 + mon.level * 2) < m.magicResistance
  mon.aiState = MonsterAIState.WANDERING
  if (mon.disposition === MonsterDisposition.PEACEFUL) mon.disposition = MonsterDisposition.HOSTILE
  switch (obj.otyp) {
    case ObjectType.WAN_STRIKING:
      if (m.attacks.some(a => a.damageType === AD.AD_MAGM)) {
        g.pline('Boing!')
      } else if (g.rng.rnd(20) < 10 + mon.currentAC) {
        const dmg = g.rng.dice(2, 12)
        g.pline(`The wand hits ${g.monName(mon)}!`)
        mon.currentHP -= resists() ? Math.floor(dmg / 2) : dmg
        makeknown(g, obj.otyp)
        if (mon.currentHP <= 0) { g.pline(`You kill ${g.monName(mon)}!`); g.killMonster(mon, true) }
      } else g.pline(`The wand misses ${g.monName(mon)}.`)
      break
    case ObjectType.WAN_SLOW_MONSTER:
      // mon_adjust_speed(mtmp, -1)
      if (!resists()) {
        mon.mspeedBonus = mon.mspeedBonus === 1 ? 0 : -1
        g.pline(`${g.monName(mon, true)} seems to be moving slower.`)
        makeknown(g, obj.otyp)
      }
      break
    case ObjectType.WAN_SPEED_MONSTER:
      if (!resists()) {
        mon.mspeedBonus = mon.mspeedBonus === -1 ? 0 : 1
        g.pline(`${g.monName(mon, true)} seems to be moving faster.`)
        makeknown(g, obj.otyp)
      }
      break
    case ObjectType.WAN_UNDEAD_TURNING:
      if (isUndead(m)) {
        g.pline(`${g.monName(mon, true)} shudders in dread.`)
        monflee(g, mon, 0, false)
        makeknown(g, obj.otyp)
      }
      break
    case ObjectType.WAN_TELEPORTATION:
      g.rlocMonster(mon)
      makeknown(g, obj.otyp)
      break
    case ObjectType.WAN_MAKE_INVISIBLE:
      mon.statusEffects.add('invisible')
      mon.minvis = true
      if (!g.hasIntrinsic('see_invisible')) { g.pline(`${g.monName(mon, true)} suddenly disappears!`); makeknown(g, obj.otyp) }
      break
    case ObjectType.WAN_POLYMORPH: {
      if (resists()) { g.pline(`${g.monName(mon, true)} resists!`); break }
      const candidates = MONSTER_LIST.filter(x => !(x.generationFlags & 0x1200) && x.symbol !== '~')
      const next = candidates[g.rng.rn2(candidates.length)]
      const seen = g.canSeeMonster(mon)
      mon.monsterClass = next
      mon.mndx = MONSTER_LIST.indexOf(next)
      mon.maxHP = mon.currentHP = Math.max(1, g.rng.dice(Math.max(1, next.level), 8))
      mon.level = next.level
      mon.currentAC = next.armorClass
      if (seen) { g.pline(`It turns into ${next.name.match(/^[aeiou]/i) ? 'an' : 'a'} ${next.name}!`); makeknown(g, obj.otyp) }
      break
    }
    case ObjectType.WAN_CANCELLATION:
      // cancel_monst(): its special attacks stop working and its things lose their magic
      if (resists()) break
      mon.statusEffects.add('cancelled')
      mon.mcan = true
      for (const o of mon.minvent ?? []) cancelItem(o)
      break
    case ObjectType.WAN_PROBING:
      g.pline(`${g.monName(mon, true)}: ${mon.currentHP}(${mon.maxHP}) hit points, level ${mon.level}, AC ${mon.currentAC}.`)
      makeknown(g, obj.otyp)
      break
    case ObjectType.WAN_OPENING:
    case ObjectType.WAN_LOCKING:
    case ObjectType.WAN_NOTHING:
      break
    case ObjectType.SPE_STONE_TO_FLESH:
      if (m.name === 'stone golem') {
        const was = g.monName(mon, true)
        if (newcham(g, mon, MONSTER_LIST.findIndex(x => x.name === 'flesh golem'), false)) {
          if (g.canSeeMonster(mon)) g.pline(`${was} turns to flesh!`)
        } else if (g.canSeeMonster(mon)) g.pline(`${was} looks rather fleshy for a moment.`)
      }
      break
    case ObjectType.SPE_DRAIN_LIFE: {
      // monhp_per_lvl(), then the spell's bonus
      let dmg = m.symbol === "'" ? Math.floor(golemHp(m.name) / Math.max(1, m.level)) : !mon.level ? g.rng.rnd(4) : g.rng.rnd(8)
      dmg = spellDamageBonus(g, dmg)
      if (formDrainResists(m)) break
      if (!resists() && mon.currentHP > 0) {
        mon.currentHP -= dmg
        mon.maxHP -= dmg
        if (mon.currentHP <= 0 || mon.maxHP <= 0 || mon.level < 1) {
          g.pline(`You kill ${g.monName(mon)}!`)
          g.killMonster(mon, true)
        } else {
          mon.level--
          if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} suddenly seems weaker!`)
        }
      }
      break
    }
  }
}

/** zap.c spell_damage_bonus() */
export function spellDamageBonus(g: GameEngine, dmgIn: number): number {
  const p = g.w.hero.player
  const intell = p.attributes.intelligence
  let dmg = dmgIn
  if (intell <= 9) {
    if (dmg > 1) dmg = dmg <= 3 ? 1 : dmg - 3
  } else if (intell <= 13 || p.level < 5) {
    // no change
  } else if (intell <= 18) dmg += 1
  else if (intell <= 24 || p.level < 14) dmg += 2
  else dmg += 3
  return dmg
}

const golemHp = (name: string) => ({ 'straw golem': 20, 'paper golem': 20, 'rope golem': 30, 'leather golem': 40, 'gold golem': 40, 'wood golem': 50,
  'flesh golem': 40, 'clay golem': 50, 'stone golem': 60, 'glass golem': 60, 'iron golem': 80 } as Record<string, number>)[name] ?? 0

/** resists_drli(): the undead, demons, lycanthropes and Death */
const formDrainResists = (m: (typeof MONSTER_LIST)[number]) => isUndead(m) || isDemon(m) || (m.flags2 & 0x4) !== 0 || m.name === 'Death'

/** zap.c buzz(): a ray that passes through monsters and bounces off walls */
export function zapRay(g: GameEngine, obj: ItemInstance, dx: number, dy: number, dz: number, ndOverride?: number, rayName?: string): void {
  if (obj.otyp === ObjectType.WAN_DIGGING) {
    zapDig(g, dx, dy, dz)
    makeknown(g, obj.otyp)
    return
  }
  const name = rayName ?? RAY_NAMES[obj.otyp]
  const nd = ndOverride ?? (obj.otyp === ObjectType.WAN_MAGIC_MISSILE ? 2 : 6)
  if (!dx && !dy) {
    if (dz) { g.pline(`The ${name} bounces!`); return }
    zhitu(g, obj.otyp, nd, name)
    makeknown(g, obj.otyp)
    return
  }
  // zap.c buzz(): inside an engulfer the ray rips into it
  if (g.w.hero.uswallow) {
    const eng = g.w.hero.ustuck ? monsterManager.getMonster(g.w.hero.ustuck) : undefined
    if (eng) {
      g.pline(`The ${name} rips into ${g.monName(eng)}.`)
      zhitm(g, eng, obj.otyp, nd, name)
      makeknown(g, obj.otyp)
      return
    }
  }
  const L = g.level
  let range = g.rng.rn1(7, 7)
  let x = g.heroPos.x
  let y = g.heroPos.y
  const hit = new Set<string>()
  const beam: Array<{ x: number; y: number; dx: number; dy: number }> = []
  const kind = obj.otyp - ObjectType.WAN_MAGIC_MISSILE
  while (range-- > 0 && !g.isGameOver()) {
    const nx = x + dx
    const ny = y + dy
    if (!L.isOk(nx, ny) || IS_ROCK(L.at(nx, ny).typ)) {
      animBeam(g, beam.splice(0), kind)
      g.pline(`The ${name} bounces!`)
      dx = -dx
      dy = -dy
      continue
    }
    x = nx
    y = ny
    beam.push({ x, y, dx, dy })
    // zap_over_floor(): burning, freezing, melting; a closed door absorbs the ray
    if (rayName !== 'fireball') range += zapOverFloor(g, x, y, kind, ndOverride !== undefined ? 'spell' : 'wand', true)
    if (monsterAt(g, x, y) || (x === g.heroPos.x && y === g.heroPos.y)) animBeam(g, beam.splice(0), kind)
    const mon = monsterAt(g, x, y)
    if (mon && !hit.has(mon.id)) {
      hit.add(mon.id)
      zhitm(g, mon, obj.otyp, nd, name)
      makeknown(g, obj.otyp)
    }
    if (x === g.heroPos.x && y === g.heroPos.y) {
      zhitu(g, obj.otyp, nd, name)
      makeknown(g, obj.otyp)
    }
  }
  animBeam(g, beam, kind)
}

function zhitm(g: GameEngine, mon: GameMonster, otyp: number, nd: number, name: string): void {
  const m = mon.monsterClass
  const resistsMagm = m.attacks.some(a => a.damageType === AD.AD_MAGM) || m.name === 'gray dragon'
  let dmg = 0
  mon.aiState = MonsterAIState.WANDERING
  if (mon.disposition === MonsterDisposition.PEACEFUL) mon.disposition = MonsterDisposition.HOSTILE
  switch (otyp) {
    case ObjectType.WAN_MAGIC_MISSILE:
      if (!resistsMagm) dmg = g.rng.dice(nd, 6)
      break
    case ObjectType.WAN_FIRE:
      if (!(m.resistances & MonsterResistance.MR_FIRE)) dmg = g.rng.dice(nd, 6) + (m.resistances & MonsterResistance.MR_COLD ? 7 : 0)
      burnarmor(g, mon)
      break
    case ObjectType.WAN_COLD:
      if (!(m.resistances & MonsterResistance.MR_COLD)) dmg = g.rng.dice(nd, 6) + (m.resistances & MonsterResistance.MR_FIRE ? g.rng.dice(nd, 3) : 0)
      break
    case ObjectType.WAN_LIGHTNING:
      if (!(m.resistances & MonsterResistance.MR_ELEC)) dmg = g.rng.dice(nd, 6)
      break
    case ObjectType.WAN_SLEEP:
      if (!(m.resistances & MonsterResistance.MR_SLEEP)) {
        mon.frozenTimer = (mon.frozenTimer ?? 0) + g.rng.dice(nd, 25)
        g.pline(`The ${name} hits ${g.monName(mon)}.`)
      } else g.pline(`The ${name} misses ${g.monName(mon)}.`)
      return
    case ObjectType.WAN_DEATH: {
      const nonliving = isUndead(m) || m.symbol === "'" || m.symbol === 'v'
      if (nonliving || isDemon(m) || resistsMagm) {
        g.pline(`${g.monName(mon, true)} seems unaffected.`)
        return
      }
      dmg = mon.currentHP + 1
      break
    }
  }
  if (!dmg) {
    g.pline(`The ${name} misses ${g.monName(mon)}.`)
    return
  }
  if (g.rng.rn2(100) < m.magicResistance) dmg = Math.floor(dmg / 2)
  g.pline(`The ${name} hits ${g.monName(mon)}!`)
  mon.currentHP -= dmg
  if (mon.currentHP <= 0) {
    g.pline(`You kill ${g.monName(mon)}!`)
    g.killMonster(mon, true)
  }
}

function zhitu(g: GameEngine, otyp: number, nd: number, name: string): void {
  if (g.hasIntrinsic('reflection')) {
    g.pline(`But it reflects from your armor!`)
    return
  }
  switch (otyp) {
    case ObjectType.WAN_MAGIC_MISSILE:
      if (g.hasIntrinsic('magic_resistance')) g.pline('The missiles bounce off!')
      else { g.pline('The magic missile hits you!'); g.losehp(g.rng.dice(nd, 6), 'magic missile', 'killed by a') }
      break
    case ObjectType.WAN_FIRE:
      if (g.hasIntrinsic('fire_resistance')) g.pline("You don't feel hot!")
      else { g.pline(`The ${name} hits you!`); g.losehp(g.rng.dice(nd, 6), name, 'killed by a') }
      g.burnAwaySlime()
      burnarmor(g, 'hero')
      rayDestroys(g, AD.AD_FIRE)
      break
    case ObjectType.WAN_COLD:
      if (g.hasIntrinsic('cold_resistance')) g.pline("You don't feel cold.")
      else { g.pline(`The ${name} hits you!`); g.losehp(g.rng.dice(nd, 6), name, 'killed by a') }
      rayDestroys(g, AD.AD_COLD)
      break
    case ObjectType.WAN_LIGHTNING:
      if (g.hasIntrinsic('shock_resistance')) g.pline("You aren't affected.")
      else { g.pline(`The ${name} hits you!`); g.losehp(g.rng.dice(nd, 6), name, 'killed by a') }
      rayDestroys(g, AD.AD_ELEC)
      break
    case ObjectType.WAN_SLEEP:
      if (g.hasIntrinsic('sleep_resistance')) g.pline("You don't feel sleepy.")
      else { g.pline(`The ${name} hits you!`); g.makeHelpless(g.rng.dice(nd, 25), 'sleeping', 'You wake up.') }
      break
    case ObjectType.WAN_DEATH:
      if (g.hasIntrinsic('magic_resistance')) g.pline('You seem unaffected.')
      else { g.pline(`The ${name} hits you!`); g.done('died', 'killed by a death ray') }
      break
  }
}

/** zap.c zhitu(): what a fire, cold or lightning ray does to the hero's things */
export function rayDestroys(g: GameEngine, adtyp: number): void {
  const rn2 = (n: number) => g.rng.rn2(n)
  if (adtyp === AD.AD_FIRE) {
    if (!rn2(3)) destroyItem(g, ObjectClass.POTION_CLASS, AD.AD_FIRE)
    if (!rn2(3)) destroyItem(g, ObjectClass.SCROLL_CLASS, AD.AD_FIRE)
    if (!rn2(5)) destroyItem(g, ObjectClass.SPBOOK_CLASS, AD.AD_FIRE)
    destroyItem(g, ObjectClass.FOOD_CLASS, AD.AD_FIRE)
  } else if (adtyp === AD.AD_COLD) {
    if (!rn2(3)) destroyItem(g, ObjectClass.POTION_CLASS, AD.AD_COLD)
  } else if (adtyp === AD.AD_ELEC) {
    if (!rn2(3)) destroyItem(g, ObjectClass.WAND_CLASS, AD.AD_ELEC)
    if (!rn2(3)) destroyItem(g, ObjectClass.RING_CLASS, AD.AD_ELEC)
  }
}

/** zap.c zap_dig() */
function zapDig(g: GameEngine, dx: number, dy: number, dz: number): void {
  const L = g.level
  if (dz > 0) {
    g.pline('You dig a hole through the floor.')
    if (insideShop(L, g.heroPos.x, g.heroPos.y) >= 0) shopdig(g, true)
    g.pline('You fall through...')
    g.fallThrough(false)
    return
  }
  if (dz < 0) {
    g.pline('You loosen a rock from the ceiling.')
    g.pline('It falls on your head!')
    g.losehp(g.rng.rnd(6), 'falling rock', 'killed by a')
    return
  }
  let digdepth = g.rng.rn1(18, 8)
  let x = g.heroPos.x
  let y = g.heroPos.y
  let shopdoor = false
  let shopwall = false
  while (--digdepth >= 0) {
    x += dx
    y += dy
    if (!L.isOk(x, y) || x <= 0 || x >= L.locs.length - 1 || y <= 0 || y >= L.locs[0].length - 1) break
    const loc = L.at(x, y)
    const inShop = shopWallsAt(L, x, y) >= 0
    if (loc.typ === Terrain.DOOR && (loc.door === DoorState.CLOSED || loc.door === DoorState.LOCKED)) {
      if (inShop) {
        addDamage(g, x, y, 400)
        shopdoor = true
      }
      loc.door = DoorState.BROKEN
      g.pline('The door is razed!')
      digdepth -= 2
    } else if (isWall(loc.typ)) {
      if (inShop) {
        addDamage(g, x, y, 200)
        shopwall = true
      }
      loc.typ = Terrain.DOOR
      loc.door = DoorState.NODOOR
      digdepth -= 2
    } else if (loc.typ === Terrain.STONE || loc.typ === Terrain.SCORR) {
      loc.typ = Terrain.CORR
      digdepth--
    }
  }
  g.updateVision()
  if (shopdoor || shopwall) payForDamage(g, shopdoor ? 'destroy' : 'dig into', false)
}

/** objnam.c readobjnam() + zap.c makewish(), simplified */
/** objnam.c wizterrainwish(): in debug mode, wishing for a dungeon feature puts one under the hero */
function wizTerrainWish(g: GameEngine, s: string): boolean {
  const { x, y } = g.heroPos
  const L = g.level
  const loc = L.at(x, y)
  const kinds: Array<[RegExp, Terrain, string]> = [
    [/^(magic )?fountain$/, Terrain.FOUNTAIN, 'fountain'], [/^throne$/, Terrain.THRONE, 'A throne.'], [/^sink$/, Terrain.SINK, 'A sink.'],
    [/^pool$/, Terrain.POOL, 'A pool.'], [/^moat$/, Terrain.MOAT, 'A moat.'], [/^(molten )?lava$/, Terrain.LAVAPOOL, 'A pool of molten lava.'],
    [/^(unaligned |chaotic |neutral |lawful )?altar$/, Terrain.ALTAR, 'altar'], [/^grave$/, Terrain.GRAVE, 'A grave.'],
    [/^tree$/, Terrain.TREE, 'A tree.'], [/^iron bars$/, Terrain.IRONBARS, 'Iron bars.']
  ]
  const kind = kinds.find(([re]) => re.test(s))
  if (!kind) return false
  if (loc.typ === Terrain.UPSTAIR || loc.typ === Terrain.DNSTAIR || loc.typ === Terrain.UPLADDER || loc.typ === Terrain.DNLADDER || L.trapAt(x, y)) {
    g.pline("Doing that here would be a bad idea.")
    return true
  }
  const [, typ, msg] = kind
  loc.typ = typ
  loc.looted = 0
  if (typ === Terrain.FOUNTAIN) {
    loc.blessedftn = s.startsWith('magic ')
    g.pline(`A ${loc.blessedftn ? 'magic ' : ''}fountain.`)
  } else if (typ === Terrain.ALTAR) {
    const align = s.startsWith('lawful') ? 1 : s.startsWith('neutral') ? 0 : s.startsWith('chaotic') ? -1 : g.rng.rn2(3) - 1
    loc.altarAlign = align
    g.pline(`A ${['chaotic', 'neutral', 'lawful'][align + 1]} altar.`)
  } else g.pline(msg)
  g.updateVision()
  return true
}

export function makewish(g: GameEngine): void {
  g.getlin('For what do you wish?', text => {
    if (!text || !text.trim()) {
      g.pline('You feel guilty.')  // nothing wished for
      return
    }
    let s = text.trim().toLowerCase()
    let cnt = 0
    let spe: number | null = null
    let blessed = false, cursed = false, uncursed = false
    const m = s.match(/^(\d+)\s+/)
    if (m) { cnt = parseInt(m[1], 10); s = s.slice(m[0].length) }
    s = s.replace(/^(an?|the)\s+/, '')
    // "<object> named <name>"; a bare artifact name stands for its type
    let name: string | null = null
    const nm = s.match(/^(.*?)\s+(?:named|called)\s+(.+)$/)
    if (nm) {
      s = nm[1]
      name = text.trim().slice(text.trim().length - nm[2].length)
    }
    for (;;) {
      const w = s.match(/^(blessed|holy|cursed|unholy|uncursed|[+-]\d+)\s+/)
      if (!w) break
      const tok = w[1]
      if (tok === 'blessed' || tok === 'holy') blessed = true
      else if (tok === 'cursed' || tok === 'unholy') cursed = true
      else if (tok === 'uncursed') uncursed = true
      else spe = parseInt(tok, 10)
      s = s.slice(w[0].length)
    }
    let artiType = -1
    if (!name) {
      const m = artifactByName(s)
      if (m > 0) {
        artiType = ARTIFACTS[m].otyp
        name = ARTIFACTS[m].name
      }
    }
    if (g.gameMode === 'wizard' && wizTerrainWish(g, s)) return
    const singular = (name: string) => name.replace(/ies$/, 'y').replace(/(s|x|z|ch|sh)es$/, '$1').replace(/s$/, '')
    const candidates = OBJECT_LIST.filter(d => !d.unique && !d.nowish)
    const match = (artiType >= 0 ? OBJECT_LIST.find(d => d.id === artiType) : undefined) ?? candidates.find(d => [fullObjectName(d), d.name, makeplural(fullObjectName(d)), makeplural(d.name)].map(n => n.toLowerCase()).includes(s)) ??
      candidates.find(d => [fullObjectName(d), d.name].map(n => n.toLowerCase()).includes(singular(s))) ??
      candidates.find(d => d.description && (s === `${g.w.knowledge.appearance(d.id)} ${['potion', 'wand', 'ring', 'amulet', 'spellbook', 'gem', 'stone'][[ObjectClass.POTION_CLASS, ObjectClass.WAND_CLASS, ObjectClass.RING_CLASS, ObjectClass.AMULET_CLASS, ObjectClass.SPBOOK_CLASS, ObjectClass.GEM_CLASS, ObjectClass.GEM_CLASS].indexOf(d.objectClass)] ?? ''}`.trim().toLowerCase()))
    if (!match) {
      g.pline('Nothing fitting that description exists in the game.')
      makewish(g)
      return
    }
    const obj = g.newObject(match.id)
    if (cnt > 0 && match.mergeable && (cnt < g.rng.rnd(6) || (cnt <= 20 && (isAmmo(obj) || match.id === ObjectType.ROCK || (match.skill ?? 0) < 0)))) obj.quan = cnt
    if (spe !== null && (match.objectClass === ObjectClass.ARMOR_CLASS || match.objectClass === ObjectClass.WEAPON_CLASS || (match.objectClass === ObjectClass.RING_CLASS && match.charged))) {
      let v = spe
      if (v > g.rng.rnd(5) && v > obj.spe) v = 0
      obj.spe = v
    }
    if (match.id === ObjectType.WAN_WISHING) obj.spe = g.rng.rn2(10) ? -1 : 0
    if (cursed) { obj.cursed = true; obj.blessed = false }
    else if (uncursed) { obj.cursed = false; obj.blessed = false }
    else if (blessed) { obj.blessed = g.luckTotal() >= 0; obj.cursed = g.luckTotal() < 0 }
    if (name) {
      oname(g, obj, name)
      if (obj.oartifact) obj.quan = 1
    }
    // zap.c makewish(): KMH, conduct
    breakConduct(g, 'wishes')
    // objnam.c readobjnam(): artifact wishes often fail (always for quest artifacts)
    if (obj.oartifact && g.gameMode !== 'wizard' &&
      (isQuestArtifact(obj.oartifact, g.w.hero.player.role) || g.rng.rn2(nartifactExist()) > 1)) {
      g.w.artifacts.exist[obj.oartifact] = false
      g.pline('For a moment, you feel something in your hands, but it disappears!')
      return
    }
    if (obj.oartifact) {
      discoverArtifact(g, obj.oartifact)
      breakConduct(g, 'wisharti')
    }
    if (obj.oartifact && !heroTouchArtifact(g, obj)) {
      g.level.placeObject(obj, g.heroPos.x, g.heroPos.y)
      return
    }
    const stack = g.w.hero.inv.addItem(obj)
    g.pline(`${stack.invlet} - ${g.itemName(stack)}.`)
  })
}

/* ------------------------------------------------------------------ */
/* throwing and firing                                                 */
/* ------------------------------------------------------------------ */

export function throwObject(g: GameEngine, obj: ItemInstance, dx: number, dy: number, dz: number, limit = 0): boolean {
  const h = g.w.hero
  if (h.inv.isWorn(obj)) {
    g.pline('You cannot throw something you are wearing.')
    return false
  }
  if (h.inv.isWielded(obj) && obj.cursed) {
    g.pline(`${xname(obj, g.w.knowledge)} welded to your hand!`)
    return false
  }
  const launcher = h.inv.weapon ?? null
  const attacker = heroRanged(g)
  if (dz) {
    // straight up or down
    const one = h.inv.splitStack(obj, 1, allocOid())
    if (dz < 0) {
      g.pline(`${xname(one, g.w.knowledge, true)[0].toUpperCase()}${xname(one, g.w.knowledge, true).slice(1)} hits the ceiling, then falls back on top of your head.`)
      g.losehp(g.rng.rnd(2), 'falling object', 'killed by a')
    }
    g.level.placeObject(one, g.heroPos.x, g.heroPos.y)
    return true
  }
  if (!dx && !dy) {
    g.pline('You cannot throw an object at yourself.')
    return false
  }
  const volley = RangedCombatSystem.calculateMultishot(g.rng, obj, launcher, attacker, limit,
    (o, plural) => xname({ ...o, quan: plural ? 2 : 1 }, g.w.knowledge))
  if (volley.message) g.pline(volley.message)
  for (let shot = 0; shot < volley.shots && obj.quan > 0 && !g.isGameOver(); shot++) {
    if (h.inv.isWielded(obj) && obj.quan === 1) h.inv.wield(null)
    const one = obj.quan > 1 ? h.inv.splitStack(obj, 1, allocOid()) : (h.inv.removeItem(obj), obj)
    one.invlet = undefined
    one.fromHero = true
    one.wasThrown = true
    throwit(g, one, launcher, attacker, dx, dy)
  }
  return true
}


/** dothrow.c throwit() + thitmonst() */
function throwit(g: GameEngine, obj: ItemInstance, launcher: ItemInstance | null, attacker: RangedCombatant, dx: number, dy: number): void {
  const L = g.level
  const range = RangedCombatSystem.calculateRange(obj, launcher, attacker)
  let x = g.heroPos.x
  let y = g.heroPos.y
  const name = xname(obj, g.w.knowledge, true)
  const path: Array<{ x: number; y: number }> = []
  let flown = false
  const fly = () => {
    if (!flown) animMissile(g, path, obj)
    flown = true
  }
  for (let i = 0; i < range; i++) {
    const nx = x + dx
    const ny = y + dy
    if (!L.isOk(nx, ny) || !L.isPassable(nx, ny)) break
    x = nx
    y = ny
    path.push({ x, y })
    let mon = monsterAt(g, x, y)
    // a shade lets the missile pass harmlessly through
    if (mon && shadeMiss(g, 'Your', mon, obj, true, true)) mon = undefined
    if (mon) fly()
    // dothrow.c quest_arti_hits_leader(): the leader catches the quest artifact
    if (mon && leaderCatches(g, obj, mon)) return
    // dothrow.c thitmonst(): a unicorn catches a gem
    if (mon && cls(obj) === ObjectClass.GEM_CLASS && / unicorn$/.test(mon.monsterClass.name)) {
      if (mon.aiState === MonsterAIState.SLEEPING || mon.frozenTimer) {
        g.pline(`The ${name} misses ${g.monName(mon)}.`)
        break
      }
      if (mon.mtame) {
        g.pline(`${g.monName(mon, true)} catches and drops the ${name}.`)
        break
      }
      g.pline(`${g.monName(mon, true)} catches the ${name}.`)
      if (gemAccept(g, mon, obj)) return
      break
    }
    if (mon) {
      const dist = Math.max(Math.abs(x - g.heroPos.x), Math.abs(y - g.heroPos.y))
      const tmp = RangedCombatSystem.calculateToHit(obj, launcher, attacker,
        { data: mon.monsterClass, ac: mon.currentAC, sleeping: mon.aiState === MonsterAIState.SLEEPING, canMove: !(mon.frozenTimer ?? 0) }, dist)
      mon.aiState = MonsterAIState.WANDERING
      if (mon.disposition === MonsterDisposition.PEACEFUL) mon.disposition = MonsterDisposition.HOSTILE
      const dieroll = g.rng.rnd(20)
      if (tmp >= dieroll) {
        const dmg = RangedCombatSystem.calculateDamage(g.rng, obj, launcher, attacker, mon.monsterClass)
        mon.currentHP -= dmg
        g.pline(`The ${name} hits ${g.monName(mon)}${mon.currentHP <= 0 ? '' : '.'}${mon.currentHP <= 0 ? '!' : ''}`)
        if (mon.currentHP <= 0) {
          g.pline(`You kill ${g.monName(mon)}!`)
          g.killMonster(mon, true)
        }
        if (mon.currentHP > 0 && mon.wsegs) cutworm(g, mon, x, y, Math.abs(objDef(obj.otyp).skill ?? 0) === NetHackSkill.P_AXE)
        // potionhit(): a lit potion of oil explodes
        if (obj.otyp === ObjectType.POT_OIL && obj.lamplit) {
          g.pline(`The ${name} crashes on ${g.monName(mon)} and breaks into shards.`)
          explodeOil(g, obj, x, y)
          return
        }
        if (RangedCombatSystem.breaksOnHit(g.rng, obj, n => rnl(g, n))) return
        if (cls(obj) === ObjectClass.POTION_CLASS) {
          g.pline(`The ${name} crashes on ${g.monName(mon)} and breaks into shards.`)
          return
        }
      } else {
        g.pline(`The ${name} misses ${g.monName(mon)}.`)
      }
      break
    }
  }
  fly()
  // dothrow.c breakobj(): a lit potion of oil explodes where it lands
  if (obj.otyp === ObjectType.POT_OIL && obj.lamplit) {
    explodeOil(g, obj, x, y)
    return
  }
  if (cls(obj) === ObjectClass.POTION_CLASS) {
    g.pline('You hear something shatter!')
    return
  }
  L.placeObject(obj, x, y)
  g.updateVision()
}

export function doThrow(g: GameEngine): void {
  const throwable = (o: ItemInstance) => !g.w.hero.inv.isWorn(o)
  g.getobj('throw', o => throwable(o) && (cls(o) === ObjectClass.WEAPON_CLASS || cls(o) === ObjectClass.GEM_CLASS || cls(o) === ObjectClass.POTION_CLASS), obj => {
    if (!obj) return
    g.getdir('In what direction?', (dx, dy, dz) => g.timed(() => throwObject(g, obj, dx, dy, dz)))
  })
}

/** invent.c prinv(): "x - an item." */
function prinv(g: GameEngine, prefix: string, obj: ItemInstance): void {
  g.pline(`${prefix ? `${prefix} ` : ''}${obj.invlet} - ${g.itemName(obj)}.`)
}

const uslinging = (g: GameEngine) => g.w.hero.inv.weapon?.otyp === ObjectType.SLING

/** wield.c autoquiver(): fill an empty quiver with the best thing to fire */
export function autoquiver(g: GameEngine): void {
  const inv = g.w.hero.inv
  if (inv.quiver) return
  const k = g.w.knowledge
  let oammo: ItemInstance | undefined, omissile: ItemInstance | undefined, omisc: ItemInstance | undefined, altammo: ItemInstance | undefined
  const swap = inv.swapWeapon ?? null
  for (const o of inv.getItems()) {
    const d = objDef(o.otyp)
    if (inv.slotOf(o) || inv.swapWeapon === o || o.oartifact) continue
    if (o.otyp === ObjectType.ROCK || (o.otyp === ObjectType.FLINT && k.isKnown(o.otyp)) ||
      (d.objectClass === ObjectClass.GEM_CLASS && d.material === ObjectMaterial.GLASS && k.isKnown(o.otyp))) {
      if (uslinging(g)) oammo = o
      else if (ammoAndLauncher(o, swap)) altammo = o
      else if (!omisc) omisc = o
    } else if (d.objectClass === ObjectClass.GEM_CLASS) {
      // non-rock gems are ammo, but have to be readied by hand
    } else if (isAmmo(o)) {
      if (ammoAndLauncher(o, inv.weapon ?? null)) oammo = o
      else if (ammoAndLauncher(o, swap)) altammo = o
      else omisc = o
    } else if (isMissile(o)) omissile = o
    else if (d.objectClass === ObjectClass.WEAPON_CLASS && throwingWeapon(o)) {
      if (Math.abs(d.skill ?? 0) === NetHackSkill.P_DAGGER && !omissile) omissile = o
      else omisc = o
    }
  }
  const pick = oammo ?? omissile ?? altammo ?? omisc
  if (pick) inv.setQuiver(pick)
}

/** dothrow.c dofire(): 'f' throw or shoot the quivered stack */
export function doFire(g: GameEngine, shotlimit = 0): void {
  const inv = g.w.hero.inv
  const fire = (obj: ItemInstance) => g.getdir('In what direction?', (dx, dy, dz) => g.timed(() => throwObject(g, obj, dx, dy, dz, shotlimit)))
  const obj = inv.quiver
  if (obj) return fire(obj)
  if (!g.options.autoquiver) g.pline('You have no ammunition readied.')
  else {
    autoquiver(g)
    if (!inv.quiver) g.pline('You have nothing appropriate for your quiver.')
  }
  if (inv.quiver) {
    prinv(g, 'You ready:', inv.quiver)
    return fire(inv.quiver)
  }
  // ask what to throw, and quiver it if it isn't in another slot ("demi-autoquiver")
  g.getobj('throw', o => (uslinging(g) ? cls(o) === ObjectClass.GEM_CLASS : cls(o) === ObjectClass.WEAPON_CLASS), o => {
    if (!o) return
    if (!inv.slotOf(o) && inv.swapWeapon !== o && cls(o) !== ObjectClass.COIN_CLASS) {
      inv.setQuiver(o)
      prinv(g, 'You ready:', o)
    }
    fire(o)
  })
}

/** wield.c dowieldquiver(): 'Q' ready a stack for the quiver */
export function dowieldquiver(g: GameEngine): void {
  const h = g.w.hero
  const inv = h.inv
  const sling = uslinging(g) || (inv.swapWeapon && Math.abs(objDef(inv.swapWeapon.otyp).skill ?? 0) === NetHackSkill.P_SLING)
  const simple = (o: ItemInstance) => xname({ ...o, quan: 2 }, g.w.knowledge)
  const plural = (o: ItemInstance) => o.quan > 1 || /^pair of /.test(xname(o, g.w.knowledge))
  const quivering = (q: ItemInstance, wasUwep: boolean, wasTwoweap: boolean) => {
    inv.setQuiver(q)
    prinv(g, '', q)
    // the quiver costs no time, but giving up a wielded weapon does
    if (wasUwep) {
      g.pline('You are now empty handed.')
      g.endHeroTurn()
    } else if (wasTwoweap && !inv.twoweap) {
      g.pline('You are no longer wielding two weapons at once.')
      g.endHeroTurn()
    }
  }
  // split all but one off a wielded stack into its own inventory slot
  const splitOff = (o: ItemInstance) => {
    return inv.addItem(inv.splitStack(o, o.quan - 1, allocOid()), true)
  }
  const wasTwoweap = inv.twoweap
  g.getobj('ready', o => (sling ? cls(o) === ObjectClass.GEM_CLASS : cls(o) === ObjectClass.WEAPON_CLASS), obj => {
    if (!obj) {
      if (inv.quiver) {
        g.pline('You now have no ammunition readied.')
        inv.setQuiver(null)
      } else g.pline('You already have no ammunition readied!')
      return
    }
    if (obj === inv.quiver) return g.pline('That ammunition is already readied!')
    if (inv.isWorn(obj) || h.blindfolded === obj.oid) return g.pline('You cannot ready that!')
    if (obj === inv.weapon) {
      if (obj.cursed && (cls(obj) === ObjectClass.WEAPON_CLASS || (objDef(obj.otyp).skill ?? 0) !== 0)) {
        obj.bknown = true
        return g.pline(`${xname(obj, g.w.knowledge).replace(/^./, c => c.toUpperCase())} ${obj.quan === 1 ? 'is' : 'are'} welded to your ${objDef(obj.otyp).big ? 'hands' : 'hand'}!`)
      }
      const confirm = (q: string) => g.yn(q, c => {
        if (c !== 'y') return g.pline(`Your ${simple(obj).replace(/s$/, obj.quan === 1 ? '' : 's')} ${obj.quan === 1 ? 'remains' : 'remain'} wielded.`)
        inv.wield(null)
        inv.twoweap = false
        quivering(obj, true, wasTwoweap)
      }, 'ynq', 'n')
      if (obj.quan > 1 && inv.getItems().length < 52) {
        return g.yn(`You are wielding ${obj.quan} ${simple(obj)}.  Ready ${obj.quan - 1} of them?`, c => {
          if (c === 'q') return
          if (c === 'y') return quivering(splitOff(obj), false, wasTwoweap)
          confirm('Ready all of them instead?')
        }, 'ynq', 'n')
      }
      return confirm(`You are wielding ${plural(obj) ? 'those' : 'that'}.  Ready ${plural(obj) ? 'them' : 'it'} instead?`)
    }
    if (obj === inv.swapWeapon) {
      const confirm = (q: string) => g.yn(q, c => {
        if (c !== 'y') return g.pline(`Your ${obj.quan === 1 ? xname(obj, g.w.knowledge) : simple(obj)} ${obj.quan === 1 ? 'remains' : 'remain'} ${inv.twoweap ? 'wielded' : 'as secondary weapon'}.`)
        inv.setSwapWeapon(null)
        quivering(obj, false, wasTwoweap)
      }, 'ynq', 'n')
      if (obj.quan > 1 && inv.getItems().length < 52) {
        return g.yn(`${inv.twoweap ? 'You are dual wielding' : 'Your alternate weapon is'} ${obj.quan} ${simple(obj)}.  Ready ${obj.quan - 1} of them?`, c => {
          if (c === 'q') return
          if (c === 'y') return quivering(splitOff(obj), false, wasTwoweap)
          confirm('Ready all of them instead?')
        }, 'ynq', 'n')
      }
      return confirm(`${plural(obj) ? 'Those are' : 'That is'} your ${inv.twoweap ? 'second' : 'alternate'} weapon.  Ready ${plural(obj) ? 'them' : 'it'} instead?`)
    }
    quivering(obj, false, wasTwoweap)
  }, true)
}

/* ------------------------------------------------------------------ */
/* doors                                                               */
/* ------------------------------------------------------------------ */

export function doOpen(g: GameEngine, dx: number, dy: number): boolean {
  const L = g.level
  const x = g.heroPos.x + dx
  const y = g.heroPos.y + dy
  if (!L.isOk(x, y)) return false
  const loc = L.at(x, y)
  if (loc.typ !== Terrain.DOOR) {
    g.pline('You see no door there.')
    return false
  }
  if (loc.door !== DoorState.CLOSED) {
    const mesg = loc.door === DoorState.BROKEN ? ' is broken' : loc.door === DoorState.NODOOR ? 'way has no door'
      : loc.door === DoorState.ISOPEN ? ' is already open' : ' is locked'
    g.pline(`This door${mesg}.`)
    return false
  }
  const a = g.w.hero.player.attributes
  if (rnl(g, 20) < Math.floor((acurrstr(a.strength) + a.dexterity + a.constitution) / 3)) {
    g.pline('The door opens.')
    loc.door = DoorState.ISOPEN
  } else {
    g.pline('The door resists!')
  }
  g.updateVision()
  return true
}

export function doClose(g: GameEngine, dx: number, dy: number): boolean {
  const L = g.level
  const x = g.heroPos.x + dx
  const y = g.heroPos.y + dy
  if (!L.isOk(x, y)) return false
  const loc = L.at(x, y)
  if (loc.typ !== Terrain.DOOR) {
    g.pline('You see no door there.')
    return false
  }
  if (monsterAt(g, x, y) || L.objectsAt(x, y).length) {
    g.pline("Something's in the way.")
    return false
  }
  if (loc.door === DoorState.BROKEN || loc.door === DoorState.NODOOR) {
    g.pline(`This door${loc.door === DoorState.BROKEN ? ' is broken' : 'way has no door'}.`)
    return false
  }
  if (loc.door !== DoorState.ISOPEN) {
    g.pline('This door is already closed.')
    return false
  }
  const a = g.w.hero.player.attributes
  if (g.rng.rn2(25) < Math.floor((acurrstr(a.strength) + a.dexterity + a.constitution) / 3)) {
    g.pline('The door closes.')
    loc.door = DoorState.CLOSED
  } else g.pline('The door resists!')
  g.updateVision()
  return true
}

/** dokick.c: kicking doors, monsters and walls */
export function doKick(g: GameEngine, dx: number, dy: number): boolean {
  const L = g.level
  const x = g.heroPos.x + dx
  const y = g.heroPos.y + dy
  if (!L.isOk(x, y)) return false
  const a = g.w.hero.player.attributes
  const mon = monsterAt(g, x, y)
  if (mon && mon.monsterClass.name === 'shade') {
    // dokick.c: blessed or silver boots, or the kick passes through
    const boots = g.w.hero.inv.getEquipped(EquipmentSlot.BOOTS)
    if (!boots || !(boots.blessed || objDef(boots.otyp).material === ObjectMaterial.SILVER)) {
      g.pline('The kick passes harmlessly through.')
      return true
    }
  }
  if (mon) {
    g.pline(`You kick ${g.monName(mon)}.`)
    const dmg = Math.max(1, g.rng.rnd(a.dexterity > 15 ? 5 : 3) + (acurrstr(a.strength) > 18 ? 1 : 0))
    if (mon.disposition === MonsterDisposition.PEACEFUL) mon.disposition = MonsterDisposition.HOSTILE
    mon.currentHP -= dmg
    if (mon.currentHP <= 0) {
      g.pline(`You kill ${g.monName(mon)}!`)
      g.killMonster(mon, true)
    }
    return true
  }
  const loc = L.at(x, y)
  if (loc.typ === Terrain.ALTAR) {
    if (g.hasIntrinsic('levitation') || g.w.hero.timeouts.levitation) {
      g.pline('Dumb move!  You strain a muscle.')
      return true
    }
    g.pline(`You kick ${g.heroBlind() ? 'something' : 'the altar'}.`)
    altarWrath(g, x, y)
    if (!g.rng.rn2(3)) {
      g.pline('Ouch!  That hurts!')
      g.losehp(g.rng.rnd(acurrstr(a.strength) > 18 ? 2 : 4) + 1, 'kicking an altar', 'killed by')
    }
    return true
  }
  if (loc.typ === Terrain.THRONE || loc.typ === Terrain.SINK) {
    if (g.hasIntrinsic('levitation') || g.w.hero.timeouts.levitation) {
      g.pline('Dumb move!  You strain a muscle.')
      return true
    }
    if (loc.typ === Terrain.THRONE ? kickThrone(g, x, y) : kickSink(g, x, y)) return true
    g.pline('Ouch!  That hurts!')
    g.losehp(g.rng.rnd(a.constitution > 15 ? 3 : 5), loc.typ === Terrain.THRONE ? 'kicking a throne' : 'kicking a sink', 'killed by')
    return true
  }
  if (loc.typ === Terrain.DOOR && (loc.door === DoorState.CLOSED || loc.door === DoorState.LOCKED)) {
    const avrg = Math.floor((acurrstr(a.strength) + a.dexterity + a.constitution) / 3)
    const martial = g.w.hero.player.role === 'Monk' || g.w.hero.player.role === 'Samurai'
    if (rnl(g, 35) < avrg + (martial ? a.dexterity : 0)) {
      if (a.strength > 18 && !g.rng.rn2(5)) {
        g.exercise('dexterity', true)
        g.pline('As you kick the door, it shatters to pieces!')
        loc.door = DoorState.NODOOR
      } else {
        g.exercise('dexterity', true)
        g.pline('As you kick the door, it crashes open!')
        loc.door = DoorState.BROKEN
      }
      g.updateVision()
      watchKickDoor(g, x, y, true)
      // dokick.c: a shop's door
      if (shopRoomAt(L, x, y) >= 0) {
        addDamage(g, x, y, 400)
        payForDamage(g, 'break', false)
      }
    } else {
      g.pline('WHAMMM!!!')
      watchKickDoor(g, x, y, false)
    }
    return true
  }
  if (IS_ROCK(loc.typ)) {
    g.pline('Ouch!  That hurts!')
    g.losehp(g.rng.rnd(a.constitution > 15 ? 3 : 5), 'kicking a wall', 'killed by')
    return true
  }
  if (L.objectsAt(x, y).length) {
    g.pline('Thump!')
    return true
  }
  g.pline('Dumb move!  You strain a muscle.')
  return true
}

/* ------------------------------------------------------------------ */
/* looking                                                             */
/* ------------------------------------------------------------------ */

export function doLook(g: GameEngine): void {
  const { x, y } = g.heroPos
  const objs = g.level.objectsAt(x, y)
  const typ = g.level.at(x, y).typ
  const lines: string[] = []
  if (typ === Terrain.UPSTAIR) lines.push('There is a staircase up here.')
  if (typ === Terrain.DNSTAIR) lines.push('There is a staircase down here.')
  if (typ === Terrain.FOUNTAIN) lines.push('There is a fountain here.')
  if (!objs.length) {
    g.pline(lines.length ? lines.join('  ') : 'You see no objects here.')
    return
  }
  if (objs.length === 1 && !lines.length) {
    g.pline(`You see here ${g.itemName(objs[0])}.`)
    return
  }
  g.textWindow('Things that are here:', [...lines, ...[...objs].reverse().map(o => g.itemName(o))])
}

const CLASS_WORD: Partial<Record<ObjectClass, string>> = {
  [ObjectClass.AMULET_CLASS]: 'amulet', [ObjectClass.SCROLL_CLASS]: 'scroll', [ObjectClass.SPBOOK_CLASS]: 'spellbook',
  [ObjectClass.POTION_CLASS]: 'potion', [ObjectClass.RING_CLASS]: 'ring', [ObjectClass.WAND_CLASS]: 'wand', [ObjectClass.GEM_CLASS]: 'gem'
}

/** o_init.c dodiscovered(): what the hero has identified or named, by class (the Discoveries tab) */
export function discoveries(g: GameEngine): Array<{ heading: string; items: string[] }> {
  const out: Array<{ heading: string; items: string[] }> = []
  const classes: Array<[ObjectClass, string]> = [
    [ObjectClass.AMULET_CLASS, 'Amulets'], [ObjectClass.WEAPON_CLASS, 'Weapons'], [ObjectClass.ARMOR_CLASS, 'Armor'],
    [ObjectClass.SCROLL_CLASS, 'Scrolls'], [ObjectClass.SPBOOK_CLASS, 'Spellbooks'], [ObjectClass.POTION_CLASS, 'Potions'],
    [ObjectClass.RING_CLASS, 'Rings'], [ObjectClass.WAND_CLASS, 'Wands'], [ObjectClass.TOOL_CLASS, 'Tools'], [ObjectClass.GEM_CLASS, 'Gems/Stones']
  ]
  const k = g.w.knowledge
  // artifact.c disp_artifact_discoveries()
  const artis = g.w.artifacts.discovered
  if (artis.length) {
    out.push({
      heading: 'Artifacts',
      items: artis.map(m => {
        const a = ARTIFACTS[m]
        const align = a.alignment === null ? 'unaligned' : ['chaotic', 'neutral', 'lawful'][a.alignment + 1]
        return `${a.name} [${align} ${OBJECT_LIST.find(d => d.id === a.otyp)?.name ?? ''}]`
      })
    })
  }
  for (const [c, heading] of classes) {
    const found = OBJECT_LIST.filter(d => d.objectClass === c && d.description && !d.nameKnown &&
      (k.isKnown(d.id) || k.calledName(d.id)))
    if (!found.length) continue
    out.push({
      heading,
      items: found.map(d => k.isKnown(d.id)
        ? `${fullObjectName(d)} (${k.appearance(d.id)})`
        : `${CLASS_WORD[c] ?? d.name} called ${k.calledName(d.id)} (${k.appearance(d.id)})`)
    })
  }
  return out
}


/* ------------------------------------------------------------------ */
/* read.c recharge()                                                   */
/* ------------------------------------------------------------------ */

const isWeptool = (o: ItemInstance) => cls(o) === ObjectClass.TOOL_CLASS && (objDef(o.otyp).skill ?? 0) !== 0

/** read.c is_chargeable() */
export function isChargeable(g: GameEngine, obj: ItemInstance): boolean {
  const def = objDef(obj.otyp)
  if (cls(obj) === ObjectClass.WAND_CLASS) return true
  if (cls(obj) === ObjectClass.RING_CLASS) return def.charged && (obj.known || g.w.knowledge.isKnown(obj.otyp))
  if (isWeptool(obj)) return false
  if (cls(obj) === ObjectClass.TOOL_CLASS) return def.charged
  return false
}

/** read.c recharge(): curseBless is -1 cursed, 0 uncursed, +1 blessed */
export function recharge(g: GameEngine, obj: ItemInstance, curseBless: number): void {
  const h = g.w.hero
  const def = objDef(obj.otyp)
  const isCursed = curseBless < 0
  const isBlessed = curseBless > 0
  const yname = () => `Your ${xname(obj, g.w.knowledge)}`
  const pGlow1 = () => g.pline(`${yname()} ${g.heroBlind() ? 'vibrates' : 'glows'} briefly.`)
  const pGlow2 = (color: string) => g.pline(g.heroBlind() ? `${yname()} vibrates for a moment.` : `${yname()} glows ${hcolor(g, color)} for a moment.`)
  const stripspe = () => {
    if (obj.blessed || obj.spe <= 0) g.pline('Nothing happens.')
    else {
      obj.spe = 0
      if (obj.otyp === ObjectType.OIL_LAMP || obj.otyp === ObjectType.BRASS_LANTERN) obj.age = 0
      g.pline(`${yname()} vibrates briefly.`)
    }
  }
  if (cls(obj) === ObjectClass.WAND_CLASS) {
    const lim = obj.otyp === ObjectType.WAN_WISHING ? 3 : def.direction !== DirectionType.NODIR ? 8 : 15
    if (obj.spe === -1) obj.spe = 0
    const n = obj.recharged ?? 0
    if (n > 0 && (obj.otyp === ObjectType.WAN_WISHING || n * n * n > g.rng.rn2(7 * 7 * 7))) {
      wandExplode(g, obj, g.rng.rnd(lim))
      return
    }
    obj.recharged = n + 1
    if (isCursed) stripspe()
    else {
      let k = lim === 3 ? 3 : g.rng.rn1(5, lim + 1 - 5)
      if (!isBlessed) k = g.rng.rnd(k)
      if (obj.spe < k) obj.spe = k
      else obj.spe++
      if (obj.otyp === ObjectType.WAN_WISHING && obj.spe > 3) {
        wandExplode(g, obj, 1)
        return
      }
      if (obj.spe >= lim) pGlow2('blue')
      else pGlow1()
    }
  } else if (cls(obj) === ObjectClass.RING_CLASS && def.charged) {
    const s = isBlessed ? g.rng.rnd(3) : isCursed ? -g.rng.rnd(2) : 1
    if (obj.spe > g.rng.rn2(7) || obj.spe <= -5) {
      g.pline(`${yname()} pulsates momentarily, then explodes!`)
      const dmg = g.rng.rnd(3 * Math.abs(obj.spe))
      if (h.inv.isWorn(obj)) h.inv.remove(obj)
      h.inv.useUp(obj)
      g.losehp(dmg, 'exploding ring', 'killed by a')
    } else {
      g.pline(`Your ${xname(obj, g.w.knowledge)} spins ${s < 0 ? 'counter' : ''}clockwise for a moment.`)
      obj.spe += s
    }
  } else if (cls(obj) === ObjectClass.TOOL_CLASS) {
    const rechrg = obj.recharged ?? 0
    if (def.charged && rechrg < 7) obj.recharged = rechrg + 1
    switch (obj.otyp) {
      case ObjectType.BELL_OF_OPENING:
        if (isCursed) stripspe()
        else if (isBlessed) obj.spe += g.rng.rnd(3)
        else obj.spe += 1
        if (obj.spe > 5) obj.spe = 5
        break
      case ObjectType.MAGIC_MARKER:
      case ObjectType.TINNING_KIT:
      case ObjectType.EXPENSIVE_CAMERA:
        if (isCursed) stripspe()
        else if (rechrg && obj.otyp === ObjectType.MAGIC_MARKER) {
          obj.recharged = 1
          if (obj.spe < 3) g.pline('Your marker seems permanently dried out.')
          else g.pline('Nothing happens.')
        } else {
          const n = isBlessed ? g.rng.rn1(16, 15) : g.rng.rn1(11, 10)
          if (obj.spe + n <= 50) obj.spe = 50
          else if (isBlessed && obj.spe + n <= 75) obj.spe = 75
          else obj.spe = Math.min(127, obj.spe + n)
          pGlow2(isBlessed ? 'blue' : 'white')
        }
        break
      case ObjectType.OIL_LAMP:
      case ObjectType.BRASS_LANTERN:
        if (isCursed) {
          stripspe()
          if (obj.lamplit) {
            if (!g.heroBlind()) g.pline(`${yname()} goes out!`)
            obj.lamplit = false
          }
        } else if (isBlessed) {
          obj.spe = 1
          obj.age = 1500
          pGlow2('blue')
        } else {
          obj.spe = 1
          obj.age = Math.min(1500, obj.age + 750)
          pGlow1()
        }
        break
      case ObjectType.CRYSTAL_BALL:
        if (isCursed) stripspe()
        else if (isBlessed) {
          obj.spe = 6
          pGlow2('blue')
        } else if (obj.spe < 5) {
          obj.spe++
          pGlow1()
        } else g.pline('Nothing happens.')
        break
      case ObjectType.HORN_OF_PLENTY:
      case ObjectType.BAG_OF_TRICKS:
      case ObjectType.CAN_OF_GREASE:
        if (isCursed) stripspe()
        else if (isBlessed) {
          obj.spe += obj.spe <= 10 ? g.rng.rn1(10, 6) : g.rng.rn1(5, 6)
          if (obj.spe > 50) obj.spe = 50
          pGlow2('blue')
        } else {
          obj.spe = Math.min(50, obj.spe + g.rng.rnd(5))
          pGlow1()
        }
        break
      case ObjectType.MAGIC_FLUTE:
      case ObjectType.MAGIC_HARP:
      case ObjectType.FROST_HORN:
      case ObjectType.FIRE_HORN:
      case ObjectType.DRUM_OF_EARTHQUAKE:
        if (isCursed) stripspe()
        else if (isBlessed) {
          obj.spe = Math.min(20, obj.spe + g.rng.dice(2, 4))
          pGlow2('blue')
        } else {
          obj.spe = Math.min(20, obj.spe + g.rng.rnd(4))
          pGlow1()
        }
        break
      default:
        g.pline('You have a feeling of loss.')
    }
  } else g.pline('You have a feeling of loss.')
}

/** read.c wand_explode() (also used by breaking a wand) */
export function wandExplode(g: GameEngine, obj: ItemInstance, chg: number): void {
  const expl = !obj.spe ? 'suddenly' : 'vibrates violently and'
  const n = Math.max(2, obj.spe + (chg || 2))
  const k = obj.otyp === ObjectType.WAN_WISHING ? 12
    : [ObjectType.WAN_CANCELLATION, ObjectType.WAN_DEATH, ObjectType.WAN_POLYMORPH, ObjectType.WAN_UNDEAD_TURNING].includes(obj.otyp) ? 10
      : [ObjectType.WAN_COLD, ObjectType.WAN_FIRE, ObjectType.WAN_LIGHTNING, ObjectType.WAN_MAGIC_MISSILE].includes(obj.otyp) ? 8
        : obj.otyp === ObjectType.WAN_NOTHING ? 4 : 6
  const dmg = g.rng.dice(n, k)
  g.pline(`Your ${xname(obj, g.w.knowledge)} ${expl} explodes!`)
  g.w.hero.inv.useUp(obj)
  g.losehp(dmg, 'exploding wand', 'killed by a')
}

/** dothrow.c gem_accept(): a unicorn takes a gem; luck depends on what you knew and its alignment */
function gemAccept(g: GameEngine, mon: GameMonster, obj: ItemInstance): boolean {
  const buddy = Math.sign(mon.monsterClass.alignment) === Math.sign(g.heroAlign())
  const isGem = objDef(obj.otyp).material === ObjectMaterial.GEMSTONE
  let buf = g.monName(mon, true)
  mon.disposition = MonsterDisposition.PEACEFUL
  mon.mavenge = false
  let take = true
  const nogood = ' is not interested in your junk.'
  if (g.w.knowledge.known.has(obj.otyp)) {
    // properly identified
    if (isGem) {
      if (buddy) { buf += ' gratefully'; changeLuck(g, 5) } else { buf += ' hesitatingly'; changeLuck(g, g.rng.rn2(7) - 3) }
    } else { buf += nogood; take = false }
  } else if (obj.oname || g.w.knowledge.calledName(obj.otyp)) {
    // making guesses
    if (isGem) {
      if (buddy) { buf += ' gratefully'; changeLuck(g, 2) } else { buf += ' hesitatingly'; changeLuck(g, g.rng.rn2(3) - 1) }
    } else { buf += nogood; take = false }
  } else if (isGem) {
    // value completely unknown to you
    if (buddy) { buf += ' gratefully'; changeLuck(g, 1) } else { buf += ' hesitatingly'; changeLuck(g, g.rng.rn2(3) - 1) }
  } else buf += ' graciously'
  if (take) {
    buf += ' accepts your gift.'
    mpickobj(mon, obj)
  }
  if (!g.heroBlind()) g.pline(buf)
  if (!g.level.flags.noteleport) g.rlocMonster(mon)
  return take
}

/** explode.c explode_oil() + splatter_burning_oil(): a burning potion of oil bursts into flame */
export function explodeOil(g: GameEngine, obj: ItemInstance, x: number, y: number): void {
  obj.lamplit = false
  explode(g, x, y, 11, g.rng.dice(obj.odiluted ? 3 : 4, 4), 'oil')
  g.updateVision()
}

/** read.c forget_levels(): lose the memory of percent% of the other levels */
export function forgetLevels(g: GameEngine, percent: number): void {
  const others = [...g.w.levels.values()].filter(L => L !== g.level)
  const count = Math.floor((others.length * percent) / 100)
  for (let i = 0; i < count; i++) {
    const j = g.rng.rn2(others.length - i) + i
    ;[others[i], others[j]] = [others[j], others[i]]
    for (const col of others[i].locs) for (const loc of col) {
      loc.memory = null
      loc.seenOnce = false
    }
  }
}

/** read.c forget_objects(): forget percent% of the identified object types */
export function forgetObjects(g: GameEngine, percent: number): void {
  const learned = [...g.w.knowledge.known].filter(otyp => !objDef(otyp).nameKnown)
  const count = Math.floor((learned.length * percent) / 100)
  for (let i = 0; i < count; i++) {
    const j = g.rng.rn2(learned.length - i) + i
    ;[learned[i], learned[j]] = [learned[j], learned[i]]
    g.w.knowledge.known.delete(learned[i])
  }
}
