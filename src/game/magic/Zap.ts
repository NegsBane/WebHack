// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Wands and objects - a port of NetHack 3.6.7:
 *   zap.c     bhito() and bhitpile(): IMMEDIATE wands hitting objects
 *             (polymorph, teleport, cancellation, striking, undead turning,
 *             opening and locking), poly_obj(), obj_shudders(),
 *             do_osshock(), create_polymon() (golems from polypiles),
 *             cancel_item(), zapyourself() for the IMMEDIATE wands
 *   lock.c    boxlock()
 *   apply.c   do_break_wand()
 *   explode.c explode(): the 3x3 blast of a broken wand and similar
 */

import type { GameEngine } from '../GameEngine'
import { breakConduct } from '../Conduct'
import { animExplosion } from '../Anim'
import { zapOverFloor } from './ZapFloor'
import type { ItemInstance } from '../items/Items'
import { ObjectType, objDef, mkobj, xname } from '../items/Items'
import { ObjectClass, DirectionType, ObjectMaterial } from '../../types/objects'
import { MonsterDisposition, MonsterAIState } from '../../types/gameMonster'
import { DamageType as AD, MonsterResistance, MonsterFlags2 } from '../../data/generated/nethackConstants'
import { MONSTER_LIST } from '../../data/monsters'
import { monsterManager } from '../../systems/monsterManager'
import { makemon } from '../monsters/MonsterGen'
import { destroyItem } from '../items/Destroy'
import { OBJECT_LIST } from '../../data/generated/objectData'
import { Terrain, IS_ROCK, type Point } from '../world/Level'
import { polymon } from '../hero/Polyself'

const O = ObjectType
const cls = (o: ItemInstance) => objDef(o.otyp).objectClass
const isBox = (o: ItemInstance) => o.otyp === O.LARGE_BOX || o.otyp === O.CHEST || o.otyp === O.ICE_BOX
const rndClass = (g: GameEngine, a: number, b: number) => g.rng.rn1(b - a + 1, a)

/* ------------------------------------------------------------------ */
/* explode.c explode()                                                 */
/* ------------------------------------------------------------------ */

/** zap types (abs(type) % 10) */
const EXPLOSIONS: Record<number, { str: string; adtyp: number; res: string; mres: number }> = {
  0: { str: 'magical blast', adtyp: AD.AD_MAGM, res: 'magic_resistance', mres: 0 },
  1: { str: 'fireball', adtyp: AD.AD_FIRE, res: 'fire_resistance', mres: MonsterResistance.MR_FIRE },
  2: { str: 'ball of cold', adtyp: AD.AD_COLD, res: 'cold_resistance', mres: MonsterResistance.MR_COLD },
  4: { str: 'death field', adtyp: AD.AD_DISN, res: 'disint_resistance', mres: MonsterResistance.MR_DISINT },
  5: { str: 'ball of lightning', adtyp: AD.AD_ELEC, res: 'shock_resistance', mres: MonsterResistance.MR_ELEC },
  6: { str: 'poison gas cloud', adtyp: AD.AD_DRST, res: 'poison_resistance', mres: MonsterResistance.MR_POISON },
  7: { str: 'splash of acid', adtyp: AD.AD_ACID, res: 'acid_resistance', mres: MonsterResistance.MR_ACID }
}

/**
 * explode(): a 3x3 blast at x,y.  type is the zap type (0 magic missile,
 * 1 fire, 2 cold, 4 death, 5 lightning...); a broken wand passes -otyp.
 * olet 'wand' for broken wands (retributive strike), 'scroll' for fire.
 */
export function explode(g: GameEngine, x: number, y: number, typeIn: number, dam: number, olet: 'wand' | 'scroll' | 'oil' | 'other', killerName?: string): void {
  const L = g.level
  const h = g.w.hero
  let type = typeIn
  let damu = dam
  if (olet === 'wand') {
    if (type < 0) {
      const wtyp = -type
      const def = objDef(wtyp)
      type = def && def.direction === DirectionType.RAY && wtyp !== O.WAN_DIGGING && wtyp !== O.WAN_SLEEP ? wtyp - O.WAN_MAGIC_MISSILE : 0
    }
    // retributive strike: spellcasters and the like take less
    const role = h.player.role
    if (role === 'Priest' || role === 'Monk' || role === 'Wizard') damu = Math.floor(damu / 5)
    else if (role === 'Healer' || role === 'Knight') damu = Math.floor(damu / 2)
  }
  const e = EXPLOSIONS[Math.abs(type) % 10] ?? EXPLOSIONS[0]
  const str = olet === 'oil' && e.adtyp === AD.AD_FIRE ? 'burning oil' : olet === 'scroll' && e.adtyp === AD.AD_FIRE ? 'tower of flame' : olet === 'wand' && e.adtyp === AD.AD_DISN ? 'death field' : e.str
  let uhurt = 0
  let visible = false
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if (L.isOk(x + i, y + j) && g.cansee(x + i, y + j)) visible = true
  if (!visible && !h.timeouts.deaf && olet !== 'scroll') g.pline('You hear a blast.')
  // explode.c: the burst in its explosion's color
  animExplosion(g, x, y, ({ [AD.AD_FIRE]: 9, [AD.AD_COLD]: 15, [AD.AD_DISN]: 0, [AD.AD_DRST]: 2, [AD.AD_ACID]: 2 } as Record<number, number>)[e.adtyp] ?? 5)
  if (dam) {
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        const xx = x + i, yy = y + j
        if (!L.isOk(xx, yy)) continue
        if (type >= 0 && !h.uswallow) zapOverFloor(g, xx, yy, Math.abs(type) % 10, 'wand', true, olet === 'wand')
        if (xx === g.heroPos.x && yy === g.heroPos.y) {
          const resists = e.adtyp === AD.AD_DISN && olet === 'wand' ? g.heroIsUndead() || g.heroIsDemon() : g.hasIntrinsic(e.res)
          uhurt = resists ? 1 : 2
        }
        const mon = monsterManager.getMonsterAt(xx, yy, L.key)
        if (!mon || mon.currentHP <= 0) continue
        const m = mon.monsterClass
        const resists = e.adtyp === AD.AD_DISN && olet === 'wand'
          ? (m.flags2 & (MonsterFlags2.M2_UNDEAD | MonsterFlags2.M2_DEMON)) !== 0
          : e.mres ? (m.resistances & e.mres) !== 0 : e.adtyp === AD.AD_MAGM && m.magicResistance >= 100
        if (g.cansee(xx, yy)) g.pline(`${g.monName(mon, true)} is caught in the ${str}!`)
        if (!resists) {
          let mdam = dam
          if (g.rng.rn2(100 + mon.level * 2) < m.magicResistance) {
            if (g.cansee(xx, yy)) g.pline(`${g.monName(mon, true)} resists the ${str}!`)
            mdam = Math.floor((dam + 1) / 2)
          }
          if (m.resistances & MonsterResistance.MR_COLD && e.adtyp === AD.AD_FIRE) mdam *= 2
          else if (m.resistances & MonsterResistance.MR_FIRE && e.adtyp === AD.AD_COLD) mdam *= 2
          mon.currentHP -= mdam
        }
        if (mon.currentHP <= 0) {
          if (g.cansee(xx, yy)) g.pline(`${g.monName(mon, true)} is killed!`)
          g.killMonster(mon, true)
        } else if (mon.disposition === MonsterDisposition.PEACEFUL) mon.disposition = MonsterDisposition.HOSTILE
      }
    }
  }
  if (uhurt) {
    if (olet !== 'scroll' || typeIn < 0) g.pline(`You are caught in the ${str}!`)
    for (const c of [ObjectClass.SCROLL_CLASS, ObjectClass.SPBOOK_CLASS, ObjectClass.POTION_CLASS, ObjectClass.RING_CLASS, ObjectClass.WAND_CLASS]) destroyItem(g, c, e.adtyp)
    if (uhurt === 2 && damu > 0) {
      const killer = killerName ?? (olet === 'wand' ? `caught ${'him'}self in ${'his'} own ${str}` : str)
      g.losehp(damu, killer, olet === 'wand' ? 'killed by' : /^(tower of flame|fireball)$/.test(str) ? 'killed by a' : 'killed by')
    }
  }
}

/* ------------------------------------------------------------------ */
/* objects hit by IMMEDIATE wands                                       */
/* ------------------------------------------------------------------ */

/** zap.c obj_shudders(): a polymorphed object may fall apart instead */
function objShudders(g: GameEngine, obj: ItemInstance): boolean {
  let zapOdds = cls(obj) === ObjectClass.WAND_CLASS || obj.cursed ? 3 : obj.blessed ? 12 : 8
  if (obj.quan > 4) zapOdds = Math.floor(zapOdds / 2)
  return !g.rng.rn2(zapOdds)
}

/** materials that golems can be made of (create_polymon) */
const GOLEM_MATERIAL: Partial<Record<number, string>> = {
  [ObjectMaterial.IRON]: 'iron golem', [ObjectMaterial.METAL]: 'iron golem', [ObjectMaterial.COPPER]: 'iron golem',
  [ObjectMaterial.SILVER]: 'iron golem', [ObjectMaterial.GOLD]: 'gold golem', [ObjectMaterial.GLASS]: 'glass golem',
  [ObjectMaterial.MINERAL]: 'stone golem', [ObjectMaterial.BONE]: 'skeleton', [ObjectMaterial.CLOTH]: 'rope golem',
  [ObjectMaterial.LEATHER]: 'leather golem', [ObjectMaterial.WOOD]: 'wood golem', [ObjectMaterial.FLESH]: 'flesh golem',
  [ObjectMaterial.VEGGY]: 'straw golem', [ObjectMaterial.PAPER]: 'paper golem', [ObjectMaterial.WAX]: 'paper golem'
}

/** zap.c poly_obj(obj, STRANGE_OBJECT): a random object of the same class */
export function polyObj(g: GameEngine, obj: ItemInstance): ItemInstance {
  breakConduct(g, 'polypiles')
  const c = cls(obj)
  const magic = !!objDef(obj.otyp).magic
  let otmp: ItemInstance | null = null
  for (let tries = 3; tries > 0; tries--) {
    otmp = mkobj(g.ctxCreate(), c)
    if (!!objDef(otmp.otyp).magic === magic) break
  }
  const n = otmp!
  n.quan = obj.quan
  n.noCharge = obj.noCharge
  // eggs laid by the hero stay so
  if (obj.otyp === O.EGG && obj.spe) n.spe = 1
  if ([ObjectClass.WAND_CLASS, ObjectClass.WEAPON_CLASS, ObjectClass.ARMOR_CLASS, ObjectClass.RING_CLASS].includes(cls(n))) n.spe = obj.spe
  n.recharged = obj.recharged
  n.cursed = obj.cursed
  n.blessed = obj.blessed
  n.oeroded = obj.oeroded
  n.oeroded2 = obj.oeroded2
  n.erodeproof = obj.erodeproof
  if (obj.otrapped && isBox(n)) n.otrapped = true
  if (obj.otyp === O.CORPSE && obj.corpsenm !== undefined && MONSTER_LIST[obj.corpsenm]?.name === 'crocodile') {
    // crocodile corpses turn into shoes
    n.otyp = O.LOW_BOOTS
    n.spe = 0
    n.oeroded = 0
    n.erodeproof = true
    n.quan = 1
    n.cursed = false
  }
  n.contents = isBox(n) ? [] : n.contents
  const mergeable = !!objDef(n.otyp).mergeable
  if (n.quan > 1 && (!mergeable || n.quan > g.rng.rn2(1000))) n.quan = 1
  switch (cls(n)) {
    case ObjectClass.TOOL_CLASS:
      if (n.otyp === O.MAGIC_LAMP) {
        n.otyp = O.OIL_LAMP
        n.lightTurns = 1500
      } else if (n.otyp === O.MAGIC_MARKER) n.recharged = 1
      break
    case ObjectClass.WAND_CLASS:
      while (n.otyp === O.WAN_WISHING || n.otyp === O.WAN_POLYMORPH) n.otyp = rndClass(g, O.WAN_LIGHT, O.WAN_LIGHTNING)
      if ((n.recharged ?? 0) < g.rng.rn2(7)) n.recharged = (n.recharged ?? 0) + 1
      break
    case ObjectClass.POTION_CLASS:
      while (n.otyp === O.POT_POLYMORPH) n.otyp = rndClass(g, O.POT_GAIN_ABILITY, O.POT_WATER)
      break
    case ObjectClass.SPBOOK_CLASS:
      while (n.otyp === O.SPE_POLYMORPH) n.otyp = rndClass(g, O.SPE_DIG, O.SPE_BLANK_PAPER)
      if (n.otyp !== O.SPE_BLANK_PAPER) {
        n.recharged = (obj.recharged ?? 0) + 1
        if (n.recharged > 3) {
          n.otyp = O.SPE_BLANK_PAPER
          n.recharged = g.rng.rn2(n.recharged)
        }
      }
      break
    case ObjectClass.GEM_CLASS:
      if (n.quan > g.rng.rnd(4) && objDef(obj.otyp).material === ObjectMaterial.MINERAL && objDef(n.otyp).material !== ObjectMaterial.MINERAL) {
        n.otyp = O.ROCK
        n.quan = Math.max(1, Math.floor(n.quan / 2))
      }
      break
  }
  return n
}

/** lock.c boxlock(): opening and locking boxes; true if something happened */
function boxlock(g: GameEngine, box: ItemInstance, wand: number): boolean {
  if (wand === O.WAN_LOCKING || wand === O.SPE_WIZARD_LOCK) {
    if (!box.obroken && !box.olocked) {
      g.pline('Klunk!')
      box.olocked = true
      return true
    }
  } else if (wand === O.WAN_OPENING || wand === O.SPE_KNOCK) {
    if (box.olocked) {
      g.pline('Klick!')
      box.olocked = false
      return true
    }
  } else if (wand === O.WAN_POLYMORPH || wand === O.SPE_POLYMORPH) {
    box.olocked = false
  }
  return false
}

/** cancel_item(): the object loses its magic */
export function cancelItem(obj: ItemInstance): void {
  const c = cls(obj)
  const def = objDef(obj.otyp)
  if (obj.otyp === O.EGG) obj.corpsenm = undefined
  if ((c === ObjectClass.WEAPON_CLASS || c === ObjectClass.ARMOR_CLASS || (c === ObjectClass.RING_CLASS && def.charged) || (c === ObjectClass.TOOL_CLASS && def.charged)) && obj.spe > 0 && !obj.oartifact) obj.spe = 0
  if (c === ObjectClass.WAND_CLASS && obj.otyp !== O.WAN_CANCELLATION) obj.spe = -1
  if (c === ObjectClass.SCROLL_CLASS && obj.otyp !== O.SCR_BLANK_PAPER) obj.otyp = O.SCR_BLANK_PAPER
  if (c === ObjectClass.SPBOOK_CLASS && obj.otyp !== O.SPE_CANCELLATION && obj.otyp !== O.SPE_NOVEL && obj.otyp !== O.SPE_BOOK_OF_THE_DEAD) obj.otyp = O.SPE_BLANK_PAPER
  if (c === ObjectClass.POTION_CLASS && obj.otyp !== O.POT_WATER && obj.otyp !== O.POT_OIL) {
    obj.otyp = obj.otyp === O.POT_SICKNESS || obj.otyp === O.POT_SEE_INVISIBLE ? O.POT_FRUIT_JUICE : O.POT_WATER
  }
  if (!obj.oartifact) {
    obj.blessed = false
    obj.cursed = false
  }
}

/** a corpse comes back to life (zap.c revive() for undead turning) */
function reviveCorpse(g: GameEngine, corpse: ItemInstance, x: number, y: number): boolean {
  if (corpse.corpsenm === undefined) return false
  const L = g.level
  const spot = monsterManager.getMonsterAt(x, y, L.key) || (x === g.heroPos.x && y === g.heroPos.y) ? g.nearbyFree({ x, y }) : { x, y }
  if (!spot) return false
  const mon = makemon(g.rng, corpse.corpsenm, spot.x, spot.y, L, g.heroForMonsters(), g.w.turn, { noInventory: true })
  if (!mon) return false
  L.removeObject(corpse, x, y)
  mon.aiState = MonsterAIState.HUNTING
  if (g.cansee(x, y)) g.pline(`${g.monName(mon, true)} is resurrected!`)
  return true
}

/** zap.c bhito(): what an IMMEDIATE wand does to one object on the floor; true if it was affected */
export function bhito(g: GameEngine, obj: ItemInstance, wand: number, x: number, y: number, learn: () => void): boolean {
  const L = g.level
  switch (wand) {
    case O.WAN_POLYMORPH:
    case O.SPE_POLYMORPH: {
      if (obj.otyp === O.WAN_POLYMORPH || obj.otyp === O.SPE_POLYMORPH || obj.otyp === O.POT_POLYMORPH || (obj.oartifact && g.rng.rn2(100) < 95) || g.rng.rn2(100) < 5 && obj.otyp === O.AMULET_OF_YENDOR) return false
      if (isBox(obj)) boxlock(g, obj, wand)
      if (objShudders(g, obj)) {
        // do_osshock(): it falls apart; with luck a golem may form from the pieces
        if (g.cansee(x, y)) learn()
        if (g.cansee(x, y)) g.pline('You feel shuddering vibrations.')
        for (let i = obj.quan; i > 0; i--) {
          if (!g.rng.rn2(g.luckTotal() + 45)) {
            const golem = GOLEM_MATERIAL[objDef(obj.otyp).material]
            const idx = golem ? MONSTER_LIST.findIndex(m => m.name === golem) : -1
            const spot = g.nearbyFree({ x, y }) ?? { x, y }
            if (idx >= 0 && makemon(g.rng, idx, spot.x, spot.y, L, g.heroForMonsters(), g.w.turn) && g.cansee(spot.x, spot.y)) g.pline('Some objects in the pile merge.')
            break
          }
        }
        if (obj.quan > 1) obj.quan -= g.rng.rnd(obj.quan - 1)
        else L.removeObject(obj, x, y)
        return true
      }
      const n = polyObj(g, obj)
      L.removeObject(obj, x, y)
      L.placeObject(n, x, y)
      return true
    }
    case O.WAN_PROBING:
      if (isBox(obj) || obj.otyp === O.STATUE) {
        const c = obj.contents ?? []
        if (!c.length) g.pline(`${xname(obj, g.w.knowledge)[0].toUpperCase() + xname(obj, g.w.knowledge).slice(1)} is empty.`)
        else g.textWindow(`Contents of ${g.itemName(obj)}`, c.map(o => g.itemName(o)))
        learn()
        return true
      }
      return false
    case O.WAN_STRIKING:
    case O.SPE_FORCE_BOLT:
      if (obj.otyp === O.BOULDER) {
        if (g.cansee(x, y)) g.pline('The boulder falls apart.')
        else g.pline('You hear a crumbling sound.')
        // fracture_rock()
        L.removeObject(obj, x, y)
        const rocks = g.newObject(O.ROCK, false)
        rocks.quan = g.rng.rn1(60, 7)
        L.placeObject(rocks, x, y)
        g.updateVision()
        learn()
        return true
      }
      if (obj.otyp === O.STATUE) {
        // break_statue(): the contents spill out
        L.removeObject(obj, x, y)
        for (const o of obj.contents ?? []) L.placeObject(o, x, y)
        const rocks = g.newObject(O.ROCK, false)
        rocks.quan = Math.max(1, Math.floor(objDef(O.STATUE).weight / 10))
        L.placeObject(rocks, x, y)
        if (g.cansee(x, y)) g.pline('The statue shatters.')
        else g.pline('You hear a crumbling sound.')
        learn()
        return true
      }
      return false
    case O.WAN_CANCELLATION:
    case O.SPE_CANCELLATION:
      cancelItem(obj)
      return true
    case O.WAN_TELEPORTATION:
    case O.SPE_TELEPORT_AWAY: {
      // rloco(): the object lands somewhere random on the level
      if (L.flags.noteleport) return false
      const spot = g.randomFreeSpotOn(L)
      L.removeObject(obj, x, y)
      L.placeObject(obj, spot.x, spot.y)
      g.updateVision()
      return true
    }
    case O.WAN_UNDEAD_TURNING:
    case O.SPE_TURN_UNDEAD:
      if (obj.otyp === O.CORPSE && reviveCorpse(g, obj, x, y)) {
        learn()
        return true
      }
      return false
    case O.WAN_OPENING:
    case O.SPE_KNOCK:
    case O.WAN_LOCKING:
    case O.SPE_WIZARD_LOCK:
      if (isBox(obj) && boxlock(g, obj, wand)) {
        learn()
        return true
      }
      return false
    case O.SPE_DRAIN_LIFE:
      return drainItem(g, obj)
    case O.SPE_STONE_TO_FLESH:
      return stoneToFleshObj(g, obj, x, y, false)
  }
  return false
}

/** zap.c drain_item(): drain life takes a point of enchantment or charge */
export function drainItem(g: GameEngine, obj: ItemInstance): boolean {
  const def = objDef(obj.otyp)
  if ((!def.charged && def.objectClass !== ObjectClass.WEAPON_CLASS && def.objectClass !== ObjectClass.ARMOR_CLASS) || obj.spe <= 0) return false
  if (obj.oartifact && g.rng.rn2(100) < 90) return false
  obj.spe--
  return true
}

/** zap.c stone_to_flesh_obj(): stone things become meat (statues come alive) */
export function stoneToFleshObj(g: GameEngine, obj: ItemInstance, x: number, y: number, carried: boolean): boolean {
  const def = objDef(obj.otyp)
  if (def.material !== ObjectMaterial.MINERAL && def.material !== ObjectMaterial.GEMSTONE) return false
  if (obj.oartifact && g.rng.rn2(100) < 98) return false
  let smell = false
  const become = (otyp: number) => {
    obj.otyp = otyp
    obj.spe = 0
    obj.known = false
    smell = true
  }
  const remove = () => {
    if (carried) g.w.hero.inv.removeItem(obj)
    else g.level.removeObject(obj, x, y)
  }
  let res = true
  switch (def.objectClass) {
    case ObjectClass.ROCK_CLASS:
    case ObjectClass.TOOL_CLASS:
      if (obj.otyp === O.BOULDER) become(O.HUGE_CHUNK_OF_MEAT)
      else if ((obj.otyp === O.STATUE || obj.otyp === O.FIGURINE) && obj.corpsenm !== undefined) {
        let ptr = MONSTER_LIST[obj.corpsenm]
        const golem = ptr.symbol === "'"
        const golemXform = golem && ptr.name !== 'flesh golem'
        if (!golem && isVegetarian(ptr)) {
          // things that were never flesh
          become(O.MEATBALL)
          break
        }
        if (golemXform) ptr = MONSTER_LIST.find(m => m.name === 'flesh golem')!
        const at = carried ? g.heroPos : { x, y }
        const spot = carried || (at.x === g.heroPos.x && at.y === g.heroPos.y) ? g.nearbyFree(at) : at
        const mon = spot ? makemon(g.rng, MONSTER_LIST.indexOf(ptr), spot.x, spot.y, g.level, g.heroForMonsters(), g.w.turn, { noInventory: true }) : null
        if (mon) {
          remove()
          mon.minvent = [...(mon.minvent ?? []), ...(obj.contents ?? [])]
          const what = obj.otyp === O.STATUE ? (carried ? 'Your statue' : `The statue of ${/^[aeiou]/i.test(MONSTER_LIST[obj.corpsenm].name) ? 'an' : 'a'} ${MONSTER_LIST[obj.corpsenm].name}`) : 'The figurine'
          if (g.cansee(mon.position.x, mon.position.y)) g.pline(`${what} ${golemXform ? 'turns to flesh' : obj.otyp === O.FIGURINE ? 'animates' : 'comes to life'}!`)
          g.updateVision()
        } else if (ptr.generationFlags & 0x10 /* G_NOCORPSE */ || ptr.generationFlags & 0x1000 /* G_UNIQ */) res = false
        else {
          obj.otyp = O.CORPSE
          obj.age = g.w.turn
        }
      } else res = false
      break
    case ObjectClass.RING_CLASS:
      become(O.MEAT_RING)
      break
    case ObjectClass.WAND_CLASS:
      become(O.MEAT_STICK)
      break
    case ObjectClass.GEM_CLASS:
      become(O.MEATBALL)
      break
    default:
      res = false
  }
  if (smell) {
    const form = g.heroForm()
    const carnivore = !form || (form.flags1 & 0x20000000) !== 0
    g.pline(g.w.hero.player.role === 'Monk' || !carnivore ? 'You smell the odor of meat.' : 'You smell a delicious smell.')
  }
  return res
}

/** mondata.h vegetarian(): the never-fleshy kinds */
function isVegetarian(m: (typeof MONSTER_LIST)[number]): boolean {
  return 'bjFvyP'.includes(m.symbol) && m.name !== 'black pudding' || (m.symbol === 'E' && m.name !== 'stalker') ||
    (m.symbol === "'" && m.name !== 'flesh golem' && m.name !== 'leather golem') || m.symbol === ' '
}

/** bhitpile(): every object on a square; returns how many were affected */
export function bhitpile(g: GameEngine, wand: number, x: number, y: number, learn: () => void): number {
  let hits = 0
  for (const o of [...g.level.objectsAt(x, y)]) if (bhito(g, o, wand, x, y, learn)) hits++
  return hits
}

/* ------------------------------------------------------------------ */
/* breaking a wand (apply.c do_break_wand)                             */
/* ------------------------------------------------------------------ */

const XDIR = [-1, -1, 0, 1, 1, 1, 0, -1, 0]
const YDIR = [0, -1, -1, -1, 0, 1, 1, 1, 0]

export interface BreakWandHooks {
  /** zap.c bhitm() for a monster next to the hero */
  bhitm(mon: ReturnType<typeof monsterManager.getMonsterAt>, wand: ItemInstance): void
  /** zap.c zapyourself(); returns damage */
  zapyourself(wand: ItemInstance): number
  /** dig a pit or hole at x,y */
  digHole(x: number, y: number, hole: boolean): void
  /** light the room */
  litroom(): void
  makeknown(otyp: number): void
}

/** apply.c do_break_wand(); returns true if it took the turn */
export function doBreakWand(g: GameEngine, obj: ItemInstance, hooks: BreakWandHooks, onDone: (tookTime: boolean) => void): void {
  const h = g.w.hero
  const fragile = (OBJECT_LIST[obj.otyp].description ?? '') === 'balsa'
  const name = `your ${xname(obj, g.w.knowledge)}`
  g.paranoidQuery(g.paranoid('wand-break'), `Are you really sure you want to break ${name}?`, yes => {
    if (!yes) {
      onDone(false)
      return
    }
    const form = g.heroForm()
    if (form && form.flags1 & 0x00002000 /* M1_NOHANDS */) {
      g.pline(`You can't break ${name} without hands!`)
      onDone(false)
      return
    }
    if (h.player.attributes.strength < (fragile ? 5 : 10)) {
      g.pline(`You don't have the strength to break ${name}!`)
      onDone(false)
      return
    }
    g.pline(`Raising ${name} high above your head, you ${fragile ? 'snap' : 'break'} it in two!`)
    h.inv.removeItem(obj)
    // zappable(): a wand with no charges left just breaks
    if (obj.spe < 0 || (obj.spe === 0 && g.rng.rn2(121))) {
      g.pline('But nothing else happens...')
      onDone(true)
      return
    }
    if (!obj.spe) obj.spe = g.rng.rnd(3)
    let dmg = obj.spe * 4
    let affectsObjects = false
    const { x: ux, y: uy } = g.heroPos
    switch (obj.otyp) {
      case O.WAN_WISHING: case O.WAN_NOTHING: case O.WAN_LOCKING: case O.WAN_PROBING:
      case O.WAN_ENLIGHTENMENT: case O.WAN_OPENING: case O.WAN_SECRET_DOOR_DETECTION:
        g.pline('But nothing else happens...')
        onDone(true)
        return
      case O.WAN_DEATH:
      case O.WAN_LIGHTNING:
        explode(g, ux, uy, -obj.otyp, dmg * 4, 'wand')
        hooks.makeknown(obj.otyp)
        onDone(true)
        return
      case O.WAN_FIRE:
      case O.WAN_COLD:
        explode(g, ux, uy, -obj.otyp, dmg * 2, 'wand')
        hooks.makeknown(obj.otyp)
        onDone(true)
        return
      case O.WAN_MAGIC_MISSILE:
        explode(g, ux, uy, -obj.otyp, dmg, 'wand')
        hooks.makeknown(obj.otyp)
        onDone(true)
        return
      case O.WAN_STRIKING:
        g.pline('A wall of force smashes down around you!')
        dmg = g.rng.dice(1 + obj.spe, 6)
        affectsObjects = true
        break
      case O.WAN_CANCELLATION: case O.WAN_POLYMORPH: case O.WAN_TELEPORTATION: case O.WAN_UNDEAD_TURNING:
        affectsObjects = true
        break
    }
    // the magical explosion happens first
    explode(g, ux, uy, -obj.otyp, g.rng.rnd(dmg), 'wand')
    if (g.isDead()) {
      onDone(true)
      return
    }
    const learn = () => hooks.makeknown(obj.otyp)
    for (let i = 0; i <= 8; i++) {
      const x = ux + XDIR[i], y = uy + YDIR[i]
      if (!g.level.isOk(x, y)) continue
      if (obj.otyp === O.WAN_DIGGING) {
        const loc = g.level.at(x, y)
        if (IS_ROCK(loc.typ) || loc.typ === Terrain.UPSTAIR || loc.typ === Terrain.DNSTAIR ||
          loc.typ === Terrain.ALTAR || loc.typ === Terrain.THRONE || loc.nondiggable || g.level.flags.hardfloor) continue
        hooks.digHole(x, y, !(g.rng.rn2(obj.spe) < 3))
        continue
      } else if (obj.otyp === O.WAN_CREATE_MONSTER) {
        const spot = g.nearbyFree(g.heroPos)
        if (spot) makemon(g.rng, null, spot.x, spot.y, g.level, g.heroForMonsters(), g.w.turn)
        continue
      } else if (x !== ux || y !== uy) {
        const mon = monsterManager.getMonsterAt(x, y, g.z)
        if (mon) hooks.bhitm(mon, obj)
        if (affectsObjects) bhitpile(g, obj.otyp, x, y, learn)
      } else {
        if (affectsObjects) bhitpile(g, obj.otyp, x, y, learn)
        const damage = hooks.zapyourself(obj)
        if (damage) g.losehp(damage, 'killed himself by breaking a wand', 'killed by')
      }
      if (g.isDead()) break
    }
    if (obj.otyp === O.WAN_LIGHT) hooks.litroom()
    onDone(true)
  })
}

/** the squares a wand beam passes, for bhitpile along an IMMEDIATE zap */
export function zapObjectsAt(g: GameEngine, wand: ItemInstance, p: Point, learn: () => void): number {
  if (!g.level.objectsAt(p.x, p.y).length) return 0
  return bhitpile(g, wand.otyp, p.x, p.y, learn)
}


/* ------------------------------------------------------------------ */
/* zap.c zapyourself()                                                 */
/* ------------------------------------------------------------------ */

/** zapyourself(): the hero is hit by their own wand; returns the damage still to be taken */
export function zapyourself(g: GameEngine, obj: ItemInstance, ordinary: boolean, polyself: () => void, learn: () => void): number {
  const h = g.w.hero
  const p = h.player
  let damage = 0
  switch (obj.otyp) {
    case O.WAN_STRIKING:
      learn()
      if (g.hasIntrinsic('magic_resistance')) g.pline('Boing!')
      else if (ordinary) {
        g.pline('You bash yourself!')
        damage = g.rng.dice(2, 12)
      } else damage = g.rng.dice(1 + obj.spe, 6)
      break
    case O.WAN_LIGHTNING:
      learn()
      if (!g.hasIntrinsic('shock_resistance')) {
        g.pline('You shock yourself!')
        damage = g.rng.dice(12, 6)
      } else g.pline('You zap yourself, but seem unharmed.')
      destroyItem(g, ObjectClass.WAND_CLASS, AD.AD_ELEC)
      destroyItem(g, ObjectClass.RING_CLASS, AD.AD_ELEC)
      if (!g.heroBlind()) {
        g.pline('You are blinded by the flash!')
        h.timeouts.blind += g.rng.rnd(100)
        g.updateVision()
      }
      break
    case O.WAN_FIRE:
      learn()
      if (g.hasIntrinsic('fire_resistance')) g.pline('You feel rather warm.')
      else {
        g.pline("You've set yourself afire!")
        damage = g.rng.dice(12, 6)
      }
      g.burnAwaySlime()
      for (const c of [ObjectClass.SCROLL_CLASS, ObjectClass.POTION_CLASS, ObjectClass.SPBOOK_CLASS, ObjectClass.FOOD_CLASS]) destroyItem(g, c, AD.AD_FIRE)
      break
    case O.WAN_COLD:
      learn()
      if (g.hasIntrinsic('cold_resistance')) g.pline('You feel a little chill.')
      else {
        g.pline('You imitate a popsicle!')
        damage = g.rng.dice(12, 6)
      }
      destroyItem(g, ObjectClass.POTION_CLASS, AD.AD_COLD)
      break
    case O.WAN_MAGIC_MISSILE:
      learn()
      if (g.hasIntrinsic('magic_resistance')) g.pline('The missiles bounce!')
      else {
        damage = g.rng.dice(4, 6)
        g.pline("Idiot!  You've shot yourself!")
      }
      break
    case O.WAN_POLYMORPH:
      if (!g.hasIntrinsic('unchanging')) {
        learn()
        polyself()
      }
      break
    case O.WAN_CANCELLATION:
      // cancel_monst(&youmonst): your possessions lose their magic
      if (g.hasIntrinsic('magic_resistance')) break
      g.pline('You are covered in sparkling lights!')
      for (const o of h.inv.getItems()) cancelItem(o)
      if (h.upolyd !== undefined) g.rehumanize()
      break
    case O.WAN_MAKE_INVISIBLE: {
      const msg = !g.hasIntrinsic('invisible') && !g.heroBlind()
      p.intrinsics.add('invisible')
      if (msg) {
        learn()
        g.pline("Gee!  All of a sudden, you can't see yourself.")
      }
      break
    }
    case O.WAN_SPEED_MONSTER:
      if (!p.intrinsics.has('speed')) {
        learn()
        g.pline(g.hasIntrinsic('speed') ? 'Your quickness feels more natural.' : 'You speed up.')
      }
      p.intrinsics.add('speed')
      break
    case O.WAN_SLEEP:
      learn()
      if (g.hasIntrinsic('sleep_resistance')) g.pline("You don't feel sleepy!")
      else {
        g.pline('The sleep ray hits you!')
        g.makeHelpless(g.rng.rnd(50), 'sleeping', 'You wake up.')
      }
      break
    case O.WAN_SLOW_MONSTER:
      if (p.intrinsics.has('speed') || h.timeouts.fast) {
        learn()
        g.pline('You slow down.')
        p.intrinsics.delete('speed')
        h.timeouts.fast = 0
      }
      break
    case O.WAN_TELEPORTATION:
      g.teleportHero()
      learn()
      break
    case O.WAN_DEATH: {
      const form = g.heroForm()
      if (form && (form.flags2 & (MonsterFlags2.M2_UNDEAD | MonsterFlags2.M2_DEMON) || form.symbol === "'")) {
        g.pline('The wand shoots an apparently harmless beam at you.')
        break
      }
      learn()
      g.pline('You irradiate yourself with pure energy!')
      g.pline('You die.')
      g.done('died', 'shot himself with a death ray')
      break
    }
    case O.WAN_UNDEAD_TURNING:
      learn()
      if (g.heroIsUndead()) {
        g.pline(`You feel frightened and ${h.timeouts.stun ? 'even more ' : ''}stunned.`)
        h.timeouts.stun += g.rng.rnd(30)
      } else g.pline('You shudder in dread.')
      break
    case O.WAN_LIGHT:
      // a broken wand of light
      damage = g.rng.dice(obj.spe, 25) + g.rng.rnd(25)
      if (!g.heroBlind()) {
        g.pline('You are blinded by the flash!')
        h.timeouts.blind += damage
        g.updateVision()
        learn()
      }
      damage = 0
      break
    case O.WAN_OPENING:
      if (h.punished) {
        learn()
        g.unpunish()
      }
      if (h.utrap) {
        g.pline(`You are released from the ${h.utraptype === 'web' ? 'web' : h.utraptype === 'pit' ? 'pit' : 'bear trap'}.`)
        h.utrap = 0
        h.utraptype = ''
        learn()
      } else for (const o of h.inv.getItems()) if (isBox(o)) boxlock(g, o, obj.otyp)
      break
    case O.WAN_PROBING: {
      learn()
      g.pline(`You probe yourself: ${p.hitPoints}(${p.maxHitPoints}) hit points, level ${p.level}.`)
      g.textWindow('Your inventory', h.inv.getItems().map(o => `${o.invlet} - ${g.itemName(o)}`))
      break
    }
    case O.WAN_LOCKING:
    case O.WAN_DIGGING:
    case O.WAN_NOTHING:
      break
    case O.SPE_DRAIN_LIFE:
      if (!g.hasIntrinsic('drain_resistance')) g.loseLevel('life drainage')
      break
    case O.SPE_STONE_TO_FLESH: {
      const form = g.heroForm()
      if (form?.name === 'stone golem') {
        learn()
        polymon(g, MONSTER_LIST.findIndex(m => m.name === 'flesh golem'))
      }
      if (h.timeouts.stoned) {
        learn()
        h.timeouts.stoned = 0
        g.pline('You feel limber!')
      }
      // but at a cost...
      for (const o of [...h.inv.getItems()]) if (stoneToFleshObj(g, o, g.heroPos.x, g.heroPos.y, true)) learn()
      break
    }
  }
  return damage
}

