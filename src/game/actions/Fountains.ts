// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Fountains and water damage.
 *
 *   fountain.c  drinkfountain(), dipfountain(), dryup(), dogushforth(),
 *               dowatersnakes(), dowaterdemon(), dowaternymph(), dofindgem()
 *   trap.c      water_damage(), water_damage_chain()
 */

import type { GameEngine } from '../GameEngine'
import { fruitname } from '../items/Items'
import { MonsterAIState } from '../../types/gameMonster'
import { ObjectClass } from '../../types/objects'
import { ObjectType, objDef, xname, type ItemInstance } from '../items/Items'
import { Terrain, DoorState } from '../world/Level'
import { monsterManager } from '../../systems/monsterManager'
import { monflee } from '../combat/Melee'
import { makewish } from './ItemActions'
import { oname, discoverArtifact } from './NameActions'
import { ART } from '../items/Artifacts'
import { warnFountain, angryGuards, inTown } from '../monsters/Watch'

export const enum ER { NOTHING, DAMAGED, DESTROYED }

const IRON = 11

/** trap.c erode_obj() for rust */
function rustObj(g: GameEngine, obj: ItemInstance, carried: boolean): ER {
  const def = objDef(obj.otyp)
  if (def.material !== IRON) return ER.NOTHING
  const name = xname(obj, g.w.knowledge)
  if (obj.erodeproof) {
    if (carried) g.pline(`Your ${name} ${obj.quan > 1 ? 'are' : 'is'} not affected.`)
    return ER.NOTHING
  }
  if ((obj.oeroded ?? 0) < 3) {
    obj.oeroded = (obj.oeroded ?? 0) + 1
    if (carried) g.pline(`Your ${name} ${obj.oeroded === 1 ? 'rusts' : obj.oeroded === 2 ? 'rusts further' : 'rusts completely'}!`)
    return ER.DAMAGED
  }
  if (carried) g.pline(`Your ${name} looks completely rusty.`)
  return ER.NOTHING
}

/** trap.c water_damage() */
export function waterDamage(g: GameEngine, obj: ItemInstance, force: boolean): ER {
  const h = g.w.hero
  const carried = h.inv.getItems().includes(obj)
  const name = xname(obj, g.w.knowledge)
  const d = objDef(obj.otyp)
  // snuff_lit()
  if (obj.lamplit && [ObjectType.OIL_LAMP, ObjectType.MAGIC_LAMP, ObjectType.BRASS_LANTERN, ObjectType.POT_OIL,
    ObjectType.WAX_CANDLE, ObjectType.TALLOW_CANDLE].includes(obj.otyp)) {
    if (carried) g.pline(`Your ${name} ${obj.quan > 1 ? 'go' : 'goes'} out!`)
    obj.lamplit = false
    return ER.DAMAGED
  }
  if (obj.otyp === ObjectType.CAN_OF_GREASE && obj.spe > 0) return ER.NOTHING
  if (obj.otyp === ObjectType.OILSKIN_SACK && !(obj.cursed && !g.rng.rn2(3))) {
    if (carried) g.pline(`Some water slides right off your ${name}.`)
    g.w.knowledge.discover(ObjectType.OILSKIN_SACK)
    return ER.DAMAGED
  }
  if (obj.contents && obj.otyp !== ObjectType.LARGE_BOX && obj.otyp !== ObjectType.CHEST && obj.otyp !== ObjectType.ICE_BOX) {
    if (carried) g.pline(`Water gets into your ${name}!`)
    for (const o of [...obj.contents]) {
      if (waterDamage(g, o, false) === ER.DESTROYED) obj.contents.splice(obj.contents.indexOf(o), 1)
    }
    return ER.DAMAGED
  }
  if (!force && g.luckTotal() + 5 > g.rng.rn2(20)) return ER.NOTHING
  switch (d.objectClass) {
    case ObjectClass.SCROLL_CLASS:
      if (obj.otyp === ObjectType.SCR_BLANK_PAPER) return ER.NOTHING
      if (carried) g.pline(`Your ${name} ${obj.quan > 1 ? 'fade' : 'fades'}.`)
      obj.otyp = ObjectType.SCR_BLANK_PAPER
      obj.spe = 0
      return ER.DAMAGED
    case ObjectClass.SPBOOK_CLASS:
      if (obj.otyp === ObjectType.SPE_BOOK_OF_THE_DEAD) {
        g.pline(`Steam rises from the ${name}.`)
        return ER.NOTHING
      }
      if (obj.otyp === ObjectType.SPE_BLANK_PAPER) return ER.NOTHING
      if (carried) g.pline(`Your ${name} ${obj.quan > 1 ? 'fade' : 'fades'}.`)
      obj.otyp = ObjectType.SPE_BLANK_PAPER
      obj.oname = undefined
      return ER.DAMAGED
    case ObjectClass.POTION_CLASS:
      if (obj.otyp === ObjectType.POT_ACID) {
        g.pline(`${obj.quan === 1 ? 'A' : 'Some'} ${xname({ ...obj, odiluted: false }, g.w.knowledge).replace(/^diluted /, '')} ${obj.quan === 1 ? 'explodes' : 'explode'}!`)
        if (carried) h.inv.useUp(obj, obj.quan)
        return ER.DESTROYED
      }
      if (obj.odiluted) {
        if (carried) g.pline(`Your ${name} ${obj.quan > 1 ? 'dilute' : 'dilutes'} further.`)
        obj.otyp = ObjectType.POT_WATER
        obj.blessed = obj.cursed = false
        obj.odiluted = false
        return ER.DAMAGED
      }
      if (obj.otyp !== ObjectType.POT_WATER) {
        if (carried) g.pline(`Your ${name} ${obj.quan > 1 ? 'dilute' : 'dilutes'}.`)
        obj.odiluted = true
        return ER.DAMAGED
      }
      return ER.NOTHING
    default:
      return rustObj(g, obj, carried)
  }
}

/** trap.c water_damage_chain() for a pile on the floor */
export function waterDamageChain(g: GameEngine, objs: ItemInstance[], x: number, y: number): void {
  for (const o of [...objs]) {
    if (waterDamage(g, o, false) === ER.DESTROYED) g.level.removeObject(o, x, y)
  }
}

function makeAt(g: GameEngine, name: string) {
  const spot = g.nearbyFree(g.heroPos)
  return spot ? g.createMonsterAt(name, spot.x, spot.y) : null
}

/** fountain.c dowatersnakes() */
function dowatersnakes(g: GameEngine): void {
  let num = g.rng.rn1(5, 2)
  if (!g.heroBlind()) g.pline('An endless stream of snakes pours forth!')
  else g.pline('You hear something hissing!')
  while (num-- > 0) makeAt(g, 'water moccasin')
}

/** fountain.c dowaterdemon() */
function dowaterdemon(g: GameEngine): void {
  const mon = makeAt(g, 'water demon')
  if (!mon) {
    g.pline('The fountain bubbles furiously for a moment, then calms.')
    return
  }
  if (!g.heroBlind()) g.pline(`You unleash ${g.monName(mon).replace(/^the /, 'a ')}!`)
  else g.pline('You feel the presence of evil.')
  // give those on low levels a (slightly) better chance of survival
  if (g.rng.rnd(100) > 80 + g.w.depth) {
    g.pline('Grateful for his release, he grants you a wish!')
    monsterManager.destroyMonster(mon.id)
    makewish(g)
  }
}

/** fountain.c dowaternymph() */
function dowaternymph(g: GameEngine): void {
  const mon = makeAt(g, 'water nymph')
  if (mon) {
    if (!g.heroBlind()) g.pline(`You attract ${g.monName(mon).replace(/^the /, 'a ')}!`)
    else g.pline('You hear a seductive voice.')
    mon.aiState = MonsterAIState.HUNTING
  } else if (!g.heroBlind()) g.pline('A large bubble rises to the surface and pops.')
  else g.pline('You hear a loud pop.')
}

/** fountain.c dogushforth() / gush() */
export function dogushforth(g: GameEngine, drinking: boolean): void {
  const L = g.level
  const { x: ux, y: uy } = g.heroPos
  let madepool = 0
  for (let x = ux - 7; x <= ux + 7; x++)
    for (let y = uy - 7; y <= uy + 7; y++) {
      if (!L.isOk(x, y) || !g.cansee(x, y)) continue
      if ((x + y) % 2 || (x === ux && y === uy)) continue
      const distmin = Math.max(Math.abs(x - ux), Math.abs(y - uy))
      if (g.rng.rn2(1 + distmin) || L.at(x, y).typ !== Terrain.ROOM) continue
      if (L.objectsAt(x, y).some(o => o.otyp === ObjectType.BOULDER)) continue
      let nearDoor = false
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          if (L.isOk(x + dx, y + dy) && L.at(x + dx, y + dy).typ === Terrain.DOOR) nearDoor = true
      if (nearDoor) continue
      if (L.trapAt(x, y)) continue
      if (!madepool++) g.pline('Water gushes forth from the overflowing fountain!')
      L.at(x, y).typ = Terrain.POOL
      L.at(x, y).door = DoorState.NODOOR
      L.engravings.delete(`${x},${y}`)
      waterDamageChain(g, L.objectsAt(x, y), x, y)
    }
  if (madepool) g.updateVision()
  else g.pline(drinking ? 'Your thirst is quenched.' : 'Water sprays all over you.')
}

/** fountain.c dofindgem() */
function dofindgem(g: GameEngine): void {
  g.pline(g.heroBlind() ? 'You feel a gem here!' : 'You spot a gem in the sparkling waters!')
  const otyp = ObjectType.DILITHIUM_CRYSTAL + g.rng.rn2(ObjectType.LUCKSTONE - ObjectType.DILITHIUM_CRYSTAL)
  g.level.placeObject(g.newObject(otyp, false), g.heroPos.x, g.heroPos.y)
  g.level.at(g.heroPos.x, g.heroPos.y).fountainLooted = true
}

/** fountain.c dryup() */
export function dryup(g: GameEngine, x: number, y: number, isyou: boolean): void {
  const loc = g.level.at(x, y)
  if (loc.typ !== Terrain.FOUNTAIN || !(!g.rng.rn2(3) || loc.fountainWarned)) return
  if (isyou && !loc.fountainWarned && warnFountain(g, x, y)) return
  loc.typ = Terrain.ROOM
  loc.blessedftn = false
  loc.fountainLooted = false
  loc.fountainWarned = false
  if (g.cansee(x, y)) g.pline('The fountain dries up!')
  g.updateVision()
  if (isyou && inTown(g, x, y)) angryGuards(g, false)
}

/** fountain.c drinkfountain() */
export function drinkfountain(g: GameEngine): void {
  const h = g.w.hero
  const { x, y } = g.heroPos
  const loc = g.level.at(x, y)
  const mgkftn = !!loc.blessedftn
  const fate = g.rng.rnd(30)
  if (g.hasIntrinsic('levitation') || h.timeouts.levitation) {
    g.pline('You are floating high above the fountain.')
    return
  }
  if (mgkftn && g.luckTotal() >= 0 && fate >= 10) {
    const littleluck = g.luckTotal() < 4
    g.pline('Wow!  This makes you feel great!')
    const attrs = ['strength', 'intelligence', 'wisdom', 'dexterity', 'constitution', 'charisma'] as const
    let i = g.rng.rn2(6)
    for (let ii = 0; ii < 6; ii++) {
      if (g.adjAttrib(attrs[i], 1) && littleluck) break
      if (++i >= 6) i = 0
    }
    g.pline('A wisp of vapor escapes the fountain...')
    loc.blessedftn = false
    return
  }
  if (fate < 10) {
    g.pline('The cool draught refreshes you.')
    h.hunger += g.rng.rnd(10)
    g.newuhs(false)
    if (mgkftn) return
  } else {
    switch (fate) {
      case 19:
        g.pline('You feel self-knowledgeable...')
        g.enlightenment()
        g.pline('The feeling subsides.')
        break
      case 20:
        g.pline('The water is foul!  You gag and vomit.')
        h.hunger -= g.rng.rn1(20, 11)
        g.newuhs(false)
        h.timeouts.confusion += 2
        h.timeouts.stun += 2
        break
      case 21:
        g.pline('The water is contaminated!')
        if (g.hasIntrinsic('poison_resistance')) {
          g.pline(`Perhaps it is runoff from the nearby ${fruitname(false)} farm.`)
          g.losehp(g.rng.rnd(4), 'unrefrigerated sip of juice', 'killed by a')
          break
        }
        g.adjAttrib('strength', -g.rng.rn1(4, 3))
        g.losehp(g.rng.rnd(10), 'contaminated water', 'killed by')
        break
      case 22:
        dowatersnakes(g)
        break
      case 23:
        dowaterdemon(g)
        break
      case 24:
        g.pline("This water's no good!")
        h.hunger -= g.rng.rn1(20, 11)
        g.newuhs(false)
        for (const o of h.inv.getItems()) if (!g.rng.rn2(5)) { o.blessed = false; o.cursed = true }
        break
      case 25:
        if (g.heroBlind()) g.pline('You feel very self-conscious.')
        else {
          g.pline('You see an image of someone stalking you.')
          g.pline('But it disappears.')
        }
        h.player.intrinsics.add('see_invisible')
        break
      case 26: {
        const mons = monsterManager.getMonstersOnLevel(g.z)
        if (!mons.length) g.pline('You feel threatened.')
        else {
          g.pline('You sense the presence of monsters.')
          g.textWindow('Monsters on this level', mons.map(m => `${m.monsterClass.symbol}  ${m.monsterClass.name}`))
        }
        break
      }
      case 27:
        if (!loc.fountainLooted) {
          dofindgem(g)
          break
        }
        dowaternymph(g)
        break
      case 28:
        dowaternymph(g)
        break
      case 29:
        g.pline('This water gives you bad breath!')
        for (const m of monsterManager.getMonstersOnLevel(g.z)) monflee(g, m, 0, false)
        break
      case 30:
        dogushforth(g, true)
        break
      default:
        g.pline('This tepid water is tasteless.')
    }
  }
  dryup(g, x, y, true)
}

/** fountain.c dipfountain() */
export function dipfountain(g: GameEngine, obj: ItemInstance): void {
  const h = g.w.hero
  const { x, y } = g.heroPos
  const loc = g.level.at(x, y)
  if (g.hasIntrinsic('levitation') || h.timeouts.levitation) {
    g.pline('You are floating high above the fountain.')
    return
  }
  // don't grant Excalibur when there's more than one object
  if (obj.otyp === ObjectType.LONG_SWORD && obj.quan === 1 && h.player.level >= 5 && !g.rng.rn2(6) &&
    !obj.oartifact && !g.w.artifacts.exist[ART.EXCALIBUR]) {
    if (g.heroAlign() !== 1) {
      // Ha!  Trying to cheat her.
      g.pline('A freezing mist rises from the water and envelopes the sword.')
      g.pline('The fountain disappears!')
      obj.blessed = false
      obj.cursed = true
      if (obj.spe > -6 && !g.rng.rn2(3)) obj.spe--
      obj.erodeproof = false
    } else {
      // the Lady of the Lake acts!
      g.pline('From the murky depths, a hand reaches up to bless the sword.')
      g.pline('As the hand retreats, the fountain disappears!')
      oname(g, obj, 'Excalibur')
      discoverArtifact(g, ART.EXCALIBUR)
      obj.blessed = true
      obj.cursed = false
      obj.oeroded = obj.oeroded2 = 0
      obj.erodeproof = true
    }
    loc.typ = Terrain.ROOM
    loc.blessedftn = false
    g.updateVision()
    if (inTown(g, x, y)) angryGuards(g, false)
    return
  }
  const er = waterDamage(g, obj, true)
  if (obj.otyp === ObjectType.POT_ACID && er !== ER.DESTROYED) {
    // acid and water don't mix
    h.inv.useUp(obj)
    return
  }
  if (er !== ER.NOTHING && !g.rng.rn2(2)) return

  switch (g.rng.rnd(30)) {
    case 16:
      obj.blessed = false
      obj.cursed = true
      break
    case 17: case 18: case 19: case 20:
      if (obj.cursed) {
        if (!g.heroBlind()) g.pline('The water glows for a moment.')
        obj.cursed = false
      } else g.pline('A feeling of loss comes over you.')
      break
    case 21:
      dowaterdemon(g)
      break
    case 22:
      dowaternymph(g)
      break
    case 23:
      dowatersnakes(g)
      break
    case 24:
      if (!loc.fountainLooted) {
        dofindgem(g)
        break
      }
      dogushforth(g, false)
      break
    case 25:
      dogushforth(g, false)
      break
    case 26:
      g.pline('A strange tingling runs up your arm.')
      break
    case 27:
      g.pline('You feel a sudden chill.')
      break
    case 28: {
      g.pline('An urge to take a bath overwhelms you.')
      const gold = h.inv.getItems().find(o => o.otyp === ObjectType.GOLD_PIECE)
      if (gold && gold.quan > 10) {
        // somegold() / 10
        const money = gold.quan
        const some = money < 50 ? money : money < 100 ? g.rng.rn1(money - 49, 50) : money < 500 ? g.rng.rn1(money - 99, 100)
          : money < 1000 ? g.rng.rn1(money - 499, 500) : money < 5000 ? g.rng.rn1(money - 999, 1000)
            : money < 10000 ? g.rng.rn1(money - 4999, 5000) : g.rng.rn1(money - 9999, 10000)
        h.inv.useUp(gold, Math.min(gold.quan, Math.floor(some / 10)))
        g.pline('You lost some of your money in the fountain!')
        loc.fountainLooted = false
      }
      break
    }
    case 29: {
      if (loc.fountainLooted) break
      loc.fountainLooted = true
      const gold = g.newObject(ObjectType.GOLD_PIECE, false)
      const dunlevs = g.w.dungeon.dungeons[g.w.uz.dnum].numLevels
      gold.quan = g.rng.rnd((dunlevs - g.w.uz.dlevel + 1) * 2) + 5
      g.level.placeObject(gold, x, y)
      if (!g.heroBlind()) g.pline('Far below you, you see coins glistening in the water.')
      break
    }
  }
  dryup(g, x, y, true)
}
