// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Traps in play - ports of NetHack 3.6.7:
 *   trap.c   dotrap() (the hero), mintrap() (monsters), fall_through(),
 *            blow_up_landmine(), launch_obj() (rolling boulders),
 *            dofiretrap(), domagictrap(), climb_pit(), float_down(),
 *            thitm(), fill_pit(), seetrap(), dountrap()/untrap() (disarming)
 *   hack.c   moverock() (pushing boulders, Sokoban rules), trapmove()
 *   mhitu.c  thitu()
 *   teleport.c tele_trap() / level_tele_trap() / random_teleport_level()
 *   detect.c dosearch0() trap finding
 *   do.c     flooreffects() / boulder_hits_pool()
 */

import type { GameEngine } from '../GameEngine'
import type { GameMonster } from '../../types/gameMonster'
import { MonsterAIState, MonsterDisposition } from '../../types/gameMonster'
import { Terrain, DoorState, TrapType, IS_POOL, IS_LAVA, type Trap, type Point } from '../world/Level'
import { TRAP_DEFS, isPit, isHole, randomTeleportDepth, maketrap } from '../world/Traps'
import { canFallThru } from '../world/MakeLevel'
import { dungeonOf } from '../world/Dungeon'
import { ObjectType, objDef, xname, weight, type ItemInstance } from '../items/Items'
import { ObjectClass, ArmorType } from '../../types/objects'
import { EquipmentSlot, Encumbrance } from '../../types/inventory'
import { MONSTER_LIST } from '../../data/monsters'
import { MonsterFlags1, MonsterFlags2, MonsterResistance, MonsterAttackType as AT, DamageType as AD } from '../../data/generated/nethackConstants'
import { destroyItem } from '../items/Destroy'
import { monsterManager } from '../../systems/monsterManager'
import { dmgval } from '../combat/Combat'
import { makemon } from '../monsters/MonsterGen'
import { vaultTele } from '../monsters/Vault'
import { isStronghold, inHell, inEndgame, inQuest, DungeonNum } from '../world/Dungeon'
import { polyself } from '../hero/Polyself'
import { burnarmor } from '../items/Erode'
import { rnl } from './ItemActions'
import { abuseDog } from '../monsters/Pets'
import { burnFloorObjects, meltIce } from '../magic/ZapFloor'
import { hatesSilver } from '../combat/Combat'
import { ObjectMaterial } from '../../types/objects'

const HUMAN = MONSTER_LIST.find(m => m.name === 'human')!

/** a/your for trap messages (a_your[trap->madeby_u]) */
const aYour = (t: Trap) => (t.madeByHero ? 'your' : 'a')
const AYour = (t: Trap) => (t.madeByHero ? 'Your' : 'A')

export function trapName(ttyp: TrapType): string {
  return TRAP_DEFS[ttyp].name
}

/* ------------------------------------------------------------------ */
/* hero properties used by traps                                       */
/* ------------------------------------------------------------------ */

export function Levitation(g: GameEngine): boolean {
  return g.w.hero.timeouts.levitation > 0 || g.hasIntrinsic('levitation')
}

const Sokoban = (g: GameEngine) => !!g.level.flags.sokoban && !g.level.flags.sokobanSolved

/** trap.c seetrap() */
export function seetrap(g: GameEngine, t: Trap): void {
  if (!t.tseen) {
    t.tseen = true
    g.updateVision()
  }
}

/** sokoban_guilt(): luck penalty for cheating in Sokoban */
export function sokobanGuilt(g: GameEngine): void {
  if (Sokoban(g)) {
    g.w.hero.luck = Math.max(-10, g.w.hero.luck - 1)
    g.w.hero.sokobanPenalties = (g.w.hero.sokobanPenalties ?? 0) + 1
  }
}

/** trap.c maybe_finish_sokoban(): no pits or holes left -> the rules are lifted */
function maybeFinishSokoban(g: GameEngine): void {
  const L = g.level
  if (!Sokoban(g)) return
  for (const t of L.traps.values()) {
    if (t.madeByHero) continue
    if (t.ttyp === TrapType.PIT || t.ttyp === TrapType.HOLE) return
  }
  L.flags.sokobanSolved = true
}

function deltrap(g: GameEngine, t: Trap): void {
  g.level.removeTrap(t.x, t.y)
  maybeFinishSokoban(g)
}

/** mhitu.c thitu(): a missile from a trap hits the hero? */
export function thitu(g: GameEngine, tlev: number, dam: number, onm: string, knm: string, obj?: ItemInstance): boolean {
  const dieroll = g.rng.rnd(20)
  const uac = g.heroAC()
  if (uac + tlev <= dieroll) {
    if (g.w.hero.timeouts.blind) g.pline('It misses.')
    else if (uac + tlev <= dieroll - 2) g.pline(`${onm[0].toUpperCase()}${onm.slice(1)} misses you.`)
    else g.pline(`You are almost hit by ${onm}.`)
    return false
  }
  g.pline(g.heroBlind() ? `You are hit${dam > 6 ? '!' : '.'}` : `You are hit by ${onm}${dam > 6 ? '!' : '.'}`)
  const h = g.w.hero
  const isAcid = obj?.otyp === ObjectType.ACID_VENOM
  if (isAcid && g.hasIntrinsic('acid_resistance')) {
    g.pline("It doesn't seem to hurt you.")
    return true
  }
  if (obj && objDef(obj.otyp).material === ObjectMaterial.SILVER && (h.ulycn !== undefined || (h.upolyd !== undefined && hatesSilver(MONSTER_LIST[h.upolyd])))) {
    g.pline('The silver sears your flesh!')
    g.exercise('constitution', false)
  }
  if (isAcid) g.pline('It burns!')
  g.losehp(dam, knm, 'killed by a')
  g.exercise('strength', false)
  return true
}

/** dokick.c ship_object(): an object dropped on a hole or stairs may fall to the level below; true if it went */
export function shipObject(g: GameEngine, obj: ItemInstance, x: number, y: number): boolean {
  const L = g.level
  const t = L.trapAt(x, y)
  let gate: string | null = null
  let to: 'stairs' | 'ladder' | 'random' = 'random'
  if (L.dnstair && L.dnstair.x === x && L.dnstair.y === y) { gate = 'down the stairs'; to = 'stairs' }
  else if (L.dnladder && L.dnladder.x === x && L.dnladder.y === y) { gate = 'down the ladder'; to = 'ladder' }
  else if (t && t.tseen && isHole(t.ttyp)) gate = t.ttyp === TrapType.TRAPDOOR ? 'through the trap door' : 'through the hole'
  if (!gate || obj.otyp === ObjectType.BOULDER) return false
  if (to === 'random' && !canFallThru(g, L)) return false
  if (L.id.dlevel >= dungeonOf(g.w.dungeon, L.id).numLevels) return false
  const nodrop = to !== 'ladder' && !!g.rng.rn2(3)
  const others = L.objectsAt(x, y).filter(o => o !== obj).reduce((n, o) => n + o.quan, 0)
  if (g.cansee(x, y)) {
    const name = xname(obj, g.w.knowledge)
    const The = `The ${name}`
    const pl = obj.quan > 1
    if (others) g.pline(`${The} ${pl ? 'hit' : 'hits'} ${others === 1 ? 'another' : 'other'} object${others > 1 ? 's' : ''}${nodrop ? '.' : ` and ${pl ? 'fall' : 'falls'} ${gate}.`}`)
    else if (!nodrop) g.pline(`${The} ${pl ? 'fall' : 'falls'} ${gate}.`)
  }
  if (nodrop) return false
  const key = L.id.dnum * 64 + L.id.dlevel + 1
  ;(g.w.migratingObjects ??= []).push({ key, obj, to })
  return true
}

/** a single arrow/dart/rock made by a trap (t_missile) */
function tMissile(g: GameEngine, otyp: number): ItemInstance {
  const o = g.newObject(otyp, true)
  o.quan = 1
  o.opoisoned = false
  return o
}

/* ------------------------------------------------------------------ */
/* the hero steps on a trap (trap.c dotrap)                            */
/* ------------------------------------------------------------------ */

export interface DotrapFlags {
  /** FORCETRAP: no chance to escape a seen trap */
  force?: boolean
  /** RECURSIVETRAP: land mine pit */
  recursive?: boolean
  /** TOOKPLUNGE: deliberately going down with '>' */
  plunged?: boolean
}

export function dotrap(g: GameEngine, trap: Trap, fl: DotrapFlags = {}): void {
  const h = g.w.hero
  const ttype = trap.ttyp
  const alreadySeen = trap.tseen
  const forcetrap = !!fl.force
  const lev = Levitation(g)
  g.stopOccupation()

  if (Sokoban(g) && (isPit(ttype) || isHole(ttype))) {
    g.pline(`Air currents pull you down into ${aYour(trap)} ${trapName(ttype)}!`)
  } else if (alreadySeen && !forcetrap) {
    if (lev && (isPit(ttype) || ttype === TrapType.HOLE || ttype === TrapType.BEAR_TRAP)) {
      g.pline(`You float over ${aYour(trap)} ${trapName(ttype)}.`)
      return
    }
    if (ttype !== TrapType.MAGIC_PORTAL && ttype !== TrapType.VIBRATING_SQUARE && ttype !== TrapType.ANTI_MAGIC &&
      !fl.plunged && !g.rng.rn2(5)) {
      g.pline(`You escape ${ttype === TrapType.ARROW_TRAP && !trap.madeByHero ? 'an' : aYour(trap)} ${trapName(ttype)}.`)
      return
    }
  }
  const { x: ux, y: uy } = g.heroPos
  const L = g.level

  switch (ttype) {
    case TrapType.ARROW_TRAP:
    case TrapType.DART_TRAP: {
      const arrow = ttype === TrapType.ARROW_TRAP
      if (trap.once && trap.tseen && !g.rng.rn2(15)) {
        g.pline(arrow ? 'You hear a loud click!' : 'You hear a soft click.')
        deltrap(g, trap)
        break
      }
      trap.once = true
      seetrap(g, trap)
      g.pline(arrow ? 'An arrow shoots out at you!' : 'A little dart shoots out at you!')
      const otmp = tMissile(g, arrow ? ObjectType.ARROW : ObjectType.DART)
      if (!arrow && !g.rng.rn2(6)) otmp.opoisoned = true
      if (thitu(g, arrow ? 8 : 7, dmgval(g.rng, otmp, HUMAN), arrow ? 'an arrow' : 'a little dart', arrow ? 'arrow' : 'little dart')) {
        if (otmp.opoisoned && !g.isGameOver()) g.poisoned('dart', 'constitution', 'little dart', 10)
      } else L.placeObject(otmp, ux, uy)
      break
    }
    case TrapType.ROCKTRAP: {
      if (trap.once && trap.tseen && !g.rng.rn2(15)) {
        g.pline('A trap door in the ceiling opens, but nothing falls out!')
        deltrap(g, trap)
        break
      }
      let dmg = g.rng.dice(2, 6)
      trap.once = true
      seetrap(g, trap)
      const rock = tMissile(g, ObjectType.ROCK)
      L.placeObject(rock, ux, uy)
      g.pline('A trap door in the ceiling opens and a rock falls on your head!')
      const helmet = h.inv.getEquipped(EquipmentSlot.HELMET)
      if (helmet) {
        const mat = objDef(helmet.otyp).material
        if (mat >= 11 && mat <= 17) {
          g.pline('Fortunately, you are wearing a hard hat.')
          dmg = 2
        } else g.pline(`Your ${xname(helmet, g.w.knowledge)} does not protect you.`)
      }
      g.losehp(dmg, 'falling rock', 'killed by a')
      break
    }
    case TrapType.SQKY_BOARD: {
      const notes = ['C note', 'D flat', 'D note', 'E flat', 'E note', 'F note', 'F sharp', 'G note', 'G sharp', 'A note', 'B flat', 'B note']
      const tn = notes[trap.tnote ?? 0]
      if (lev && !forcetrap) {
        if (!h.timeouts.blind) {
          seetrap(g, trap)
          g.pline('You notice a loose board below you.')
        }
      } else {
        seetrap(g, trap)
        g.pline(`A board beneath you squeaks ${/^[AEF]/.test(tn) ? 'an' : 'a'} ${tn} loudly.`)
        wakeNearby(g, ux, uy, 20 * g.w.hero.player.level)
      }
      break
    }
    case TrapType.BEAR_TRAP: {
      const dmg = g.rng.dice(2, 4)
      if (lev && !forcetrap) break
      seetrap(g, trap)
      g.pline(`${AYour(trap)} bear trap closes on your foot!`)
      h.utrap = g.rng.rn1(4, 4)
      h.utraptype = 'beartrap'
      h.timeouts.woundedLegs = Math.max(h.timeouts.woundedLegs, g.rng.rn1(10, 10))
      g.losehp(dmg, 'bear trap', 'killed by a')
      break
    }
    case TrapType.SLP_GAS_TRAP:
      seetrap(g, trap)
      if (g.hasIntrinsic('sleep_resistance')) g.pline('You are enveloped in a cloud of gas!')
      else {
        g.pline('A cloud of gas puts you to sleep!')
        g.makeHelpless(g.rng.rnd(25), 'sleeping', 'You wake up.')
      }
      break
    case TrapType.RUST_TRAP: {
      seetrap(g, trap)
      const r = g.rng.rn2(5)
      if (r === 0) {
        g.pline('A gush of water hits you on the head!')
        waterDamage(g, h.inv.getEquipped(EquipmentSlot.HELMET))
      } else if (r === 1) {
        g.pline('A gush of water hits your left arm!')
        if (!waterDamage(g, h.inv.getEquipped(EquipmentSlot.SHIELD))) waterDamage(g, h.inv.getEquipped(EquipmentSlot.GLOVES))
      } else if (r === 2) {
        g.pline('A gush of water hits your right arm!')
        waterDamage(g, h.inv.weapon ?? undefined)
        waterDamage(g, h.inv.getEquipped(EquipmentSlot.GLOVES))
      } else {
        g.pline('A gush of water hits you!')
        for (const o of h.inv.getItems()) if (o.lamplit && o !== h.inv.weapon) { o.lamplit = false; g.pline(`Your ${xname(o, g.w.knowledge)} goes out!`) }
        waterDamage(g, h.inv.getEquipped(EquipmentSlot.CLOAK) ?? h.inv.getEquipped(EquipmentSlot.SUIT) ?? h.inv.getEquipped(EquipmentSlot.SHIRT))
      }
      break
    }
    case TrapType.FIRE_TRAP:
      seetrap(g, trap)
      dofiretrap(g)
      break
    case TrapType.PIT:
    case TrapType.SPIKED_PIT: {
      if (!Sokoban(g) && lev) break
      seetrap(g, trap)
      if (!Sokoban(g)) g.pline(`You ${fl.plunged ? 'plunge' : 'fall'} into ${aYour(trap)} pit!`)
      if (ttype === TrapType.SPIKED_PIT) g.pline('You land on a set of sharp iron spikes!')
      h.utrap = g.rng.rn1(6, 2)
      h.utraptype = 'pit'
      if (ttype === TrapType.SPIKED_PIT) {
        g.losehp(g.rng.rnd(10), fl.plunged ? 'deliberately plunged into a pit of iron spikes' : 'fell into a pit of iron spikes', 'killed by')
        if (!g.rng.rn2(6) && !g.isGameOver()) g.poisoned('spikes', 'strength', 'fall onto poison spikes', 8)
      } else {
        g.losehp(g.rng.rnd(6), fl.plunged ? 'deliberately plunged into a pit' : 'fell into a pit', 'killed by')
      }
      g.updateVision()
      break
    }
    case TrapType.HOLE:
    case TrapType.TRAPDOOR:
      if (!canFallThru(g, L)) {
        seetrap(g, trap)
        break
      }
      fallThrough(g, true, !!fl.plunged)
      break
    case TrapType.TELEP_TRAP:
      seetrap(g, trap)
      if (g.hasIntrinsic('magic_resistance')) g.pline('You feel a wrenching sensation.')
      else if (L.flags.noteleport) g.pline('A mysterious force prevents you from teleporting!')
      else if (trap.once) {
        // teleport.c tele_trap(): the vault closet teleporter
        deltrap(g, trap)
        if (!vaultTele(g)) g.teleportHero()
      } else g.teleportHero()
      break
    case TrapType.LEVEL_TELEP:
      seetrap(g, trap)
      levelTeleTrap(g, trap)
      break
    case TrapType.WEB: {
      seetrap(g, trap)
      const pm = h.player.race
      void pm
      g.pline(`You ${forcetrap ? 'are caught by' : lev ? 'float into' : 'stumble into'} ${aYour(trap)} spider web!`)
      const str = h.player.attributes.strength
      let tim: number
      if (str <= 3) tim = g.rng.rn1(6, 6)
      else if (str < 6) tim = g.rng.rn1(6, 4)
      else if (str < 9) tim = g.rng.rn1(4, 4)
      else if (str < 12) tim = g.rng.rn1(4, 2)
      else if (str < 15) tim = g.rng.rn1(2, 2)
      else if (str < 18) tim = g.rng.rnd(2)
      else if (str < 69) tim = 1
      else {
        tim = 0
        g.pline(`You tear through ${aYour(trap)} web!`)
        deltrap(g, trap)
      }
      h.utrap = tim
      h.utraptype = tim ? 'web' : ''
      break
    }
    case TrapType.STATUE_TRAP:
      activateStatueTrap(g, trap, ux, uy)
      break
    case TrapType.MAGIC_TRAP:
      seetrap(g, trap)
      if (!g.rng.rn2(30)) {
        deltrap(g, trap)
        g.pline('You are caught in a magical explosion!')
        g.losehp(g.rng.rnd(10), 'magical explosion', 'killed by a')
        g.pline('Your body absorbs some of the magical energy!')
        h.player.maxEnergy += 2
        h.player.energy = h.player.maxEnergy
      } else domagictrap(g)
      break
    case TrapType.ANTI_MAGIC:
      seetrap(g, trap)
      if (!g.hasIntrinsic('magic_resistance')) {
        const n = g.rng.rnd(h.player.level) + 1
        const p = h.player
        if (p.energy < n) {
          p.maxEnergy = Math.max(0, p.maxEnergy - g.rng.rnd(n - p.energy))
          p.energy = 0
        } else p.energy -= n
        g.pline('You feel your magical energy drain away.')
      } else {
        const dmg = g.rng.rnd(4)
        const hp = h.player.hitPoints
        g.pline(dmg >= hp ? 'You feel unbearably torpid!' : dmg >= hp / 4 ? 'You feel very lethargic.' : 'You feel sluggish.')
        g.losehp(dmg, 'anti-magic implosion', 'killed by a')
      }
      break
    case TrapType.POLY_TRAP:
      seetrap(g, trap)
      g.pline(`You ${lev ? 'float' : 'step'} onto a polymorph trap!`)
      if (g.hasIntrinsic('magic_resistance')) g.pline('You feel momentarily different.')
      else {
        deltrap(g, trap)
        g.pline('You feel a change coming over you.')
        polyself(g, 0)
      }
      break
    case TrapType.LANDMINE: {
      if (lev && !forcetrap) {
        if (!alreadySeen && g.rng.rn2(3)) break
        seetrap(g, trap)
        g.pline(`${alreadySeen ? 'There is' : 'You discover'} ${trap.madeByHero ? 'the trigger of your mine' : 'a trigger'} in a pile of soil below you.`)
        if (alreadySeen && g.rng.rn2(3)) break
        g.pline(`KAABLAMM!!!  The air currents set ${alreadySeen ? `${aYour(trap)} land mine` : 'it'} off!`)
      } else {
        seetrap(g, trap)
        g.pline(`KAABLAMM!!!  You triggered ${aYour(trap)} land mine!`)
        h.timeouts.woundedLegs = Math.max(h.timeouts.woundedLegs, g.rng.rn1(35, 41))
      }
      blowUpLandmine(g, trap)
      g.losehp(g.rng.rnd(16), 'land mine', 'killed by a')
      if (g.isGameOver()) break
      const pit = L.trapAt(ux, uy)
      if (pit) dotrap(g, pit, { recursive: true, force: true })
      break
    }
    case TrapType.ROLLING_BOULDER_TRAP:
      seetrap(g, trap)
      g.pline('Click!  You trigger a rolling boulder trap!')
      if (!launchBoulder(g, trap)) {
        deltrap(g, trap)
        g.pline('Fortunately for you, no boulder was released.')
      }
      break
    case TrapType.MAGIC_PORTAL:
      seetrap(g, trap)
      domagicportal(g, trap)
      break
    case TrapType.VIBRATING_SQUARE:
      seetrap(g, trap)
      break
  }
  g.updateVision()
}

/** trap.c water_damage() for one worn/wielded item: rust for metal, nothing else here */
function waterDamage(g: GameEngine, obj: ItemInstance | undefined): boolean {
  if (!obj) return false
  const def = objDef(obj.otyp)
  if (def.material !== 11 /* IRON */ || obj.erodeproof) return false
  const name = xname(obj, g.w.knowledge)
  if ((obj.oeroded ?? 0) < 3) {
    obj.oeroded = (obj.oeroded ?? 0) + 1
    g.pline(`Your ${name} ${obj.oeroded === 1 ? 'rusts' : obj.oeroded === 2 ? 'rusts further' : 'is completely rusty'}!`)
  } else g.pline(`Your ${name} looks completely rusty.`)
  return true
}

/** trap.c dofiretrap() */
function dofiretrap(g: GameEngine): void {
  const h = g.w.hero
  g.pline('A tower of flame erupts from the floor!')
  let num: number
  const form = g.heroForm()
  if (g.hasIntrinsic('fire_resistance')) {
    num = g.rng.rn2(2)
  } else if (form && h.mhmax !== undefined) {
    // burnable golems take more
    const mhmax = h.mhmax
    num = g.rng.dice(2, 4)
    const alt = ({ 'paper golem': mhmax, 'straw golem': mhmax / 2, 'wood golem': mhmax / 4, 'leather golem': mhmax / 8 } as Record<string, number>)[form.name] ?? 0
    if (alt > num) num = Math.floor(alt)
    if (mhmax > form.level) h.mhmax = mhmax - g.rng.rn2(Math.min(mhmax, num + 1))
  } else {
    num = g.rng.dice(2, 4)
    if (h.player.maxHitPoints > h.player.level) {
      h.player.maxHitPoints -= g.rng.rn2(Math.min(h.player.maxHitPoints, num + 1))
      h.player.hitPoints = Math.min(h.player.hitPoints, h.player.maxHitPoints)
    }
  }
  if (!num) g.pline('You are uninjured.')
  else g.losehp(num, 'tower of flame', 'killed by a')
  g.burnAwaySlime()
  // scrolls, spellbooks and potions may burn
  if (burnarmor(g, 'hero') || g.rng.rn2(3)) {
    destroyItem(g, ObjectClass.SCROLL_CLASS, AD.AD_FIRE)
    destroyItem(g, ObjectClass.SPBOOK_CLASS, AD.AD_FIRE)
    destroyItem(g, ObjectClass.POTION_CLASS, AD.AD_FIRE)
  }
  const { x, y } = g.heroPos
  const seeIt = !g.heroBlind()
  if (burnFloorObjects(g, x, y, seeIt, true) && !seeIt) g.pline('You smell paper burning.')
  if (g.level.at(x, y).typ === Terrain.ICE) meltIce(g, x, y)
}

/** trap.c domagictrap() */
function domagictrap(g: GameEngine): void {
  const h = g.w.hero
  const fate = g.rng.rnd(20)
  const { x, y } = g.heroPos
  if (fate < 10) {
    let cnt = g.rng.rnd(4)
    if (!h.timeouts.blind) {
      g.pline('You are momentarily blinded by a flash of light!')
      h.timeouts.blind += g.rng.rn1(5, 10)
    }
    g.pline('You hear a deafening roar!')
    h.timeouts.deaf += g.rng.rn1(20, 30)
    while (cnt--) {
      const spot = g.nearbyFree({ x, y })
      if (spot) makemon(g.rng, null, spot.x, spot.y, g.level, g.heroForMonsters(), g.w.turn)
    }
    wakeNearby(g, x, y, 7 * 7)
    return
  }
  switch (fate) {
    case 12: dofiretrap(g); break
    case 13: g.pline('A shiver runs up and down your spine!'); break
    case 14: g.pline('You hear distant howling.'); break
    case 15: g.pline('You suddenly yearn for your distant homeland.'); break
    case 16: g.pline('Your pack shakes violently!'); break
    case 17: g.pline('You smell charred flesh.'); break
    case 18: g.pline('You feel tired.'); break
    case 19:
      // tame nearby monsters
      g.adjAttrib('charisma', 1)
      for (let i = -1; i <= 1; i++)
        for (let j = -1; j <= 1; j++) {
          const mon = monsterManager.getMonsterAt(x + i, y + j, g.z)
          if (mon) g.tamedog(mon, null)
        }
      break
    case 20: {
      // uncurse stuff
      const pseudo = g.newObject(ObjectType.SCR_REMOVE_CURSE, false)
      pseudo.blessed = false
      pseudo.cursed = false
      const conf = h.timeouts.confusion
      h.timeouts.confusion = 0
      g.readScrollEffect(pseudo)
      h.timeouts.confusion = conf
      break
    }
  }
}

/** trap.c activate_statue_trap(): the statue comes alive */
export function activateStatueTrap(g: GameEngine, trap: Trap, x: number, y: number): GameMonster | null {
  const L = g.level
  deltrap(g, trap)
  const statue = L.objectsAt(x, y).find(o => o.otyp === ObjectType.STATUE)
  if (!statue || statue.corpsenm === undefined) return null
  const mon = makemon(g.rng, statue.corpsenm, x, y, L, g.heroForMonsters(), g.w.turn, { hostile: true, noInventory: true })
  if (!mon) return null
  L.removeObject(statue, x, y)
  mon.minvent = [...(mon.minvent ?? []), ...(statue.contents ?? [])]
  mon.aiState = MonsterAIState.WANDERING
  if (x === g.heroPos.x && y === g.heroPos.y) {
    // a monster can't share the hero's square: move it next to the hero
    const spot = g.nearbyFree({ x, y })
    if (spot) monsterManager.moveMonster(mon.id, { x: spot.x, y: spot.y, z: L.key })
    g.pline(`The statue comes to life!`)
  } else g.pline(`You find ${g.monName(mon)} posing as a statue.`)
  g.stopOccupation()
  g.updateVision()
  return mon
}

/* ------------------------------------------------------------------ */
/* falling and level teleporting                                       */
/* ------------------------------------------------------------------ */

/** trap.c fall_through(): trap door, hole, or a hole dug through the floor */
export function fallThrough(g: GameEngine, td: boolean, plunged = false): void {
  const L = g.level
  const h = g.w.hero
  const lev = Levitation(g)
  if (h.timeouts.blind && lev && !Sokoban(g)) return
  const d = dungeonOf(g.w.dungeon, L.id)
  const bottom = d.numLevels
  let newlevel = L.id.dlevel
  do newlevel++
  while (!g.rng.rn2(4) && newlevel < bottom)
  const t = L.trapAt(g.heroPos.x, g.heroPos.y)
  if (td) {
    if (t) seetrap(g, t)
    if (!Sokoban(g) && !plunged) g.pline(t?.ttyp === TrapType.TRAPDOOR ? 'A trap door opens up under you!' : "There's a gaping hole under you!")
  } else g.pline('The floor opens up under you!')
  let dontFall: string | null = null
  if (Sokoban(g) && canFallThru(g, L)) {
    // you can't escape the Sokoban level traps
  } else if (lev || !canFallThru(g, L) || (inHell(g.w.dungeon, L.id) && newlevel === bottom)) dontFall = "You don't fall in."
  if (dontFall) {
    g.pline(dontFall)
    if (!td) g.pline('The opening under you closes up.')
    return
  }
  // the Castle's trap doors lead to the Valley of the Dead (find_hell)
  if (isStronghold(g.w.dungeon, L.id)) {
    g.scheduleGoto({ dnum: DungeonNum.GEHENNOM, dlevel: 1 }, 'random', td ? undefined : 'The hole in the ceiling above you closes up.')
    return
  }
  const dist = newlevel - L.id.dlevel
  if (dist > 1) g.pline(`You fall down a ${dist > 3 ? 'very ' : ''}${dist > 2 ? 'deep ' : ''}shaft!`)
  if (Sokoban(g)) newlevel = L.id.dlevel + 1
  g.scheduleGoto({ dnum: L.id.dnum, dlevel: newlevel }, 'random', td ? undefined : 'The hole in the ceiling above you closes up.')
}

/** trap.c domagicportal() */
function domagicportal(g: GameEngine, trap: Trap): void {
  if (!trap.dst) return
  g.pline('You activated a magic portal!')
  g.scheduleGoto(trap.dst, 'portal', 'You feel dizzy for a moment, but the sensation passes.')
}

/** teleport.c level_tele_trap() */
function levelTeleTrap(g: GameEngine, trap: Trap): void {
  g.pline(`You ${Levitation(g) ? 'float' : 'step'} onto a level teleport trap!`)
  if (g.hasIntrinsic('magic_resistance')) {
    g.pline('You feel a wrenching sensation.')
    return
  }
  g.pline(g.heroBlind() ? 'You are momentarily disoriented.' : 'You are momentarily blinded by a flash of light.')
  deltrap(g, trap)
  if (g.level.flags.noteleport || g.level.flags.sokoban) {
    g.pline('You feel very disoriented for a moment.')
    return
  }
  levelTeleport(g)
}

/** teleport.c level_tele() without teleport control */
export function levelTeleport(g: GameEngine): void {
  const L = g.level
  if (g.carryingAmulet() || inEndgame(L.id) || (L.flags.sokoban && !L.flags.sokobanSolved)) {
    g.pline('You feel very disoriented for a moment.')
    return
  }
  const d = dungeonOf(g.w.dungeon, L.id)
  const cur = L.depth
  const maxDepth = d.depthStart + d.numLevels - 1
  const random = () => {
    // random_teleport_level(): the Quest keeps you inside it
    const nlev = randomTeleportDepth(g.rng, cur, inQuest(L.id) ? d.depthStart : 1, maxDepth, L.id.dlevel === d.numLevels)
    if (nlev === cur) {
      g.pline('You shudder for a moment.')
      return
    }
    g.changeLevelTo(nlev)
  }
  if (!(g.hasIntrinsic('teleport_control') && !g.w.hero.timeouts.stun) && g.gameMode !== 'wizard') return random()
  let tries = 0
  const ask = () => {
    const q = 'To what level do you want to teleport?' + (++tries >= 2 ? ' [type a number or name]' : '')
    g.getlin(q, text => {
      const t = (text ?? '').trim()
      if (text === null) {
        if (g.w.hero.timeouts.confusion && rnl(g, 5)) {
          g.pline('Oops...')
          random()
        }
        return
      }
      if (t === '*') return random()
      if (g.w.hero.timeouts.confusion && rnl(g, 5)) {
        g.pline('Oops...')
        return random()
      }
      let newlev = parseInt(t, 10)
      if (Number.isNaN(newlev)) {
        if (tries < 10) return ask()
        return random()
      }
      if (newlev === 0) {
        g.yn('Go to Nowhere.  Are you sure?', c => {
          if (c !== 'y') return
          g.pline('You scream in agony as your body begins to warp...')
          g.pline('You cease to exist.')
          g.done('died', 'committed suicide')
        })
        return
      }
      // in Fort Ludios positive requests stay put
      if (L.special === 'knox' && newlev > 0) {
        g.pline('You shudder for a moment.')
        return
      }
      // the Quest's levels are numbered from its home
      if (inQuest(L.id) && newlev > 0) newlev += d.depthStart - 1
      if (newlev < 0) {
        if (newlev <= -10) {
          g.pline('You arrive in heaven.')
          g.pline('"Thou art early, but we\'ll admit thee."')
          g.done('died', 'went to heaven prematurely')
          return
        }
        if (newlev === -9) {
          g.pline('You feel deliriously happy.')
          g.pline("(In fact, you're on Cloud 9!)")
        } else g.pline('You are now high above the clouds...')
        if (Levitation(g)) g.pline('You float gently down to earth.')
        else if (g.hasIntrinsic('flying')) g.pline('You fly down to the ground.')
        else {
          g.pline("Unfortunately, you don't know how to fly.")
          g.pline('You plummet a few thousand feet to your death.')
          g.done('died', 'teleported out of the dungeon and fell to his death')
          return
        }
        g.done('escaped', 'escaped the dungeon')
        return
      }
      // get_level(): past the bottom, the bottom; above the top, back up the dungeons
      if (newlev > maxDepth) newlev = maxDepth
      if (newlev < d.depthStart && d.depthStart > 1) newlev = Math.max(1, newlev)
      if (newlev === cur) {
        g.pline('You shudder for a moment.')
        return
      }
      g.changeLevelTo(newlev)
    })
  }
  ask()
}

/* ------------------------------------------------------------------ */
/* land mines and rolling boulders                                     */
/* ------------------------------------------------------------------ */

/** trap.c blow_up_landmine(): the mine becomes a pit */
export function blowUpLandmine(g: GameEngine, trap: Trap): void {
  const L = g.level
  const { x, y } = trap
  // scatter(): objects here are thrown about
  for (const o of [...L.objectsAt(x, y)]) {
    if (o.otyp === ObjectType.BOULDER) continue
    const dx = g.rng.rn2(3) - 1
    const dy = g.rng.rn2(3) - 1
    const nx = x + dx * g.rng.rnd(4)
    const ny = y + dy * g.rng.rnd(4)
    if (L.isOk(nx, ny) && L.isPassable(nx, ny)) {
      L.removeObject(o, x, y)
      L.placeObject(o, nx, ny)
    }
  }
  L.engravings.delete(`${x},${y}`)
  wakeNearby(g, x, y, 400)
  if (L.at(x, y).typ === Terrain.DOOR) L.at(x, y).door = DoorState.BROKEN
  trap.ttyp = TrapType.PIT
  trap.madeByHero = false
  trap.tseen = true
}

/** trap.c launch_obj() for a rolling boulder trap; false if there was no boulder */
export function launchBoulder(g: GameEngine, trap: Trap): boolean {
  const L = g.level
  if (!trap.launch || !trap.launch2) return false
  let { x: x1, y: y1 } = trap.launch
  let { x: x2, y: y2 } = trap.launch2
  let boulder = L.boulderAt(x1, y1)
  if (!boulder) {
    boulder = L.boulderAt(x2, y2)
    if (!boulder) return false
    ;[x1, y1, x2, y2] = [x2, y2, x1, y1]
  }
  L.removeObject(boulder, x1, y1)
  const dx = Math.sign(x2 - x1)
  const dy = Math.sign(y2 - y1)
  let dist = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1))
  let x = x1
  let y = y1
  g.pline('You hear rumbling in the distance.')
  while (dist-- > 0) {
    x += dx
    y += dy
    const mon = monsterManager.getMonsterAt(x, y, L.key)
    if (mon) {
      if (mon.monsterClass.flags2 & MonsterFlags2.M2_ROCKTHROW && g.rng.rn2(3)) {
        if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} snatches the boulder.`)
        mon.minvent = [...(mon.minvent ?? []), boulder]
        return true
      }
      if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} is hit by a boulder!`)
      mon.currentHP -= g.rng.rnd(20)
      if (mon.currentHP <= 0) g.killMonster(mon, false)
    } else if (x === g.heroPos.x && y === g.heroPos.y) {
      thitu(g, 9 + boulder.spe, g.rng.rnd(20), 'a boulder', 'boulder')
      if (g.isGameOver()) return true
    }
    const t = L.trapAt(x, y)
    if (t) {
      if (t.ttyp === TrapType.LANDMINE && g.rng.rn2(10)) {
        g.pline('KAABLAMM!!!  You hear an explosion in the distance!')
        blowUpLandmine(g, t)
      } else if (isPit(t.ttyp) || isHole(t.ttyp)) {
        if (flooreffects(g, boulder, x, y, 'fall')) return true
        break
      }
    }
    if (L.at(x, y).typ === Terrain.DOOR && (L.at(x, y).door === DoorState.CLOSED || L.at(x, y).door === DoorState.LOCKED)) {
      g.pline('The door crashes open!')
      L.at(x, y).door = DoorState.BROKEN
    }
    if (IS_POOL(L.at(x, y).typ)) {
      if (boulderHitsPool(g, boulder, x, y, false)) return true
    }
    const nx = x + dx
    const ny = y + dy
    if (!L.isOk(nx, ny) || !L.isPassable(nx, ny) || L.boulderAt(nx, ny)) break
  }
  L.placeObject(boulder, x, y)
  g.updateVision()
  return true
}

/** do.c boulder_hits_pool() */
export function boulderHitsPool(g: GameEngine, boulder: ItemInstance, rx: number, ry: number, pushing: boolean): boolean {
  const L = g.level
  const typ = L.at(rx, ry).typ
  if (!IS_POOL(typ) && !IS_LAVA(typ)) return false
  const lava = IS_LAVA(typ)
  const chance = g.rng.rn2(10)
  const fills = lava ? chance === 0 : chance !== 0
  const what = lava ? 'lava' : typ === Terrain.MOAT ? 'moat' : 'water'
  if (fills) {
    L.at(rx, ry).typ = Terrain.ROOM
    L.removeTrap(rx, ry)
    if (pushing) {
      g.pline(`You push the boulder into the ${what}.`)
      g.pline('Now you can cross it!')
    }
  }
  if (!fills || !pushing) {
    g.pline(`There is a large splash as the boulder ${fills ? 'fills' : 'falls into'} the ${what}.`)
    if (!fills) g.pline('It sinks without a trace!')
  }
  void boulder
  g.updateVision()
  return true
}

/** do.c flooreffects() for a boulder falling into a pit or hole; true if it is used up */
function flooreffects(g: GameEngine, boulder: ItemInstance, x: number, y: number, verb: string): boolean {
  const L = g.level
  if (boulderHitsPool(g, boulder, x, y, false)) return true
  const t = L.trapAt(x, y)
  if (!t || !(isPit(t.ttyp) || isHole(t.ttyp))) return false
  const mon = monsterManager.getMonsterAt(x, y, L.key)
  const heroHere = g.heroPos.x === x && g.heroPos.y === y && g.w.hero.utrap > 0
  if ((mon && mon.mtrapped) || heroHere) {
    g.pline(`The boulder ${verb}s into the pit${mon ? '' : ' with you'}.`)
    if (mon) {
      mon.currentHP -= g.rng.rnd(20)
      if (mon.currentHP <= 0) {
        if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} is killed!`)
        g.killMonster(mon, false)
      } else return false
    } else {
      g.losehp(g.rng.rnd(15), 'squished under a boulder', 'killed by')
      return false
    }
  }
  g.pline(`The boulder ${t.ttyp === TrapType.TRAPDOOR && !t.tseen ? 'triggers and ' : ''}${t.ttyp === TrapType.TRAPDOOR ? 'plugs a trap door' : t.ttyp === TrapType.HOLE ? 'plugs a hole' : 'fills a pit'}.`)
  deltrap(g, t)
  g.updateVision()
  return true
}

/** trap.c fill_pit(): a boulder on a pit falls in */
export function fillPit(g: GameEngine, x: number, y: number): void {
  const L = g.level
  const t = L.trapAt(x, y)
  const b = L.boulderAt(x, y)
  if (t && isPit(t.ttyp) && b) {
    L.removeObject(b, x, y)
    if (!flooreffects(g, b, x, y, 'settle')) L.placeObject(b, x, y)
  }
}

/* ------------------------------------------------------------------ */
/* pushing boulders (hack.c moverock)                                  */
/* ------------------------------------------------------------------ */

/** Returns 0 if the hero may move into the boulder's square, -1 if blocked */
export function moverock(g: GameEngine, dx: number, dy: number): 0 | -1 {
  const L = g.level
  const { x: ux, y: uy } = g.heroPos
  const sx = ux + dx
  const sy = uy + dy
  let otmp: ItemInstance | undefined
  while ((otmp = L.boulderAt(sx, sy))) {
    const rx = ux + 2 * dx
    const ry = uy + 2 * dy
    if (Levitation(g)) {
      g.pline("You don't have enough leverage to push the boulder.")
      return -1
    }
    const rloc = L.isOk(rx, ry) ? L.at(rx, ry) : null
    const doorBlocks = rloc && rloc.typ === Terrain.DOOR && dx && dy && rloc.door !== DoorState.NODOOR && rloc.door !== DoorState.BROKEN
    if (rloc && rloc.typ >= Terrain.POOL && rloc.typ !== Terrain.IRONBARS && !doorBlocks && !L.boulderAt(rx, ry)) {
      const ttmp = L.trapAt(rx, ry)
      const mtmp = monsterManager.getMonsterAt(rx, ry, L.key)
      if (Sokoban(g) && dx && dy) {
        g.pline("The boulder won't roll diagonally on this floor.")
        return cannotPush(g, sx, sy, dx, dy)
      }
      if (mtmp && !(mtmp.mtrapped && ttmp && isPit(ttmp.ttyp))) {
        if (g.canSeeMonster(mtmp)) g.pline(`There's ${g.monName(mtmp).replace(/^the /, 'a ')} on the other side.`)
        else g.pline('You hear a monster behind the boulder.')
        g.pline("Perhaps that's why you cannot move it.")
        return cannotPush(g, sx, sy, dx, dy)
      }
      if (ttmp) {
        switch (ttmp.ttyp) {
          case TrapType.LANDMINE:
            if (g.rng.rn2(10)) {
              L.removeObject(otmp, sx, sy)
              L.placeObject(otmp, rx, ry)
              g.pline(`KAABLAMM!!!  The boulder triggers ${ttmp.madeByHero ? 'your' : 'a'} land mine.`)
              blowUpLandmine(g, ttmp)
              fillPit(g, rx, ry)
              g.updateVision()
              return L.boulderAt(sx, sy) ? -1 : 0
            }
            break
          case TrapType.SPIKED_PIT:
          case TrapType.PIT:
            L.removeObject(otmp, sx, sy)
            if (!flooreffects(g, otmp, rx, ry, 'fall')) L.placeObject(otmp, rx, ry)
            g.updateVision()
            return L.boulderAt(sx, sy) ? -1 : 0
          case TrapType.HOLE:
          case TrapType.TRAPDOOR:
            g.pline(`The boulder ${ttmp.ttyp === TrapType.TRAPDOOR ? 'triggers' : 'falls into'} and plugs a ${ttmp.ttyp === TrapType.TRAPDOOR ? 'trap door' : 'hole'} in the floor!`)
            L.removeObject(otmp, sx, sy)
            deltrap(g, ttmp)
            g.updateVision()
            return L.boulderAt(sx, sy) ? -1 : 0
          case TrapType.LEVEL_TELEP:
          case TrapType.TELEP_TRAP:
            g.pline('You push the boulder and suddenly it disappears!')
            L.removeObject(otmp, sx, sy)
            if (ttmp.ttyp === TrapType.TELEP_TRAP) {
              const spot = g.randomFreeSpotOn(L)
              L.placeObject(otmp, spot.x, spot.y)
            }
            seetrap(g, ttmp)
            g.updateVision()
            return L.boulderAt(sx, sy) ? -1 : 0
        }
      }
      if (rloc.typ === Terrain.DOOR && (rloc.door === DoorState.CLOSED || rloc.door === DoorState.LOCKED)) {
        g.pline('You try to move the boulder, but in vain.')
        return cannotPush(g, sx, sy, dx, dy)
      }
      if (IS_POOL(rloc.typ) || IS_LAVA(rloc.typ)) {
        L.removeObject(otmp, sx, sy)
        boulderHitsPool(g, otmp, rx, ry, true)
        continue
      }
      if (g.w.turn > (g.lastBoulderPush ?? -10) + 2 || g.w.turn < (g.lastBoulderPush ?? 0)) g.pline('With great effort you move the boulder.')
      g.lastBoulderPush = g.w.turn
      g.exercise('strength', true)
      L.removeObject(otmp, sx, sy)
      L.placeObject(otmp, rx, ry)
      g.updateVision()
    } else {
      g.pline('You try to move the boulder, but in vain.')
      return cannotPush(g, sx, sy, dx, dy)
    }
  }
  return 0
}

function cannotPush(g: GameEngine, sx: number, sy: number, dx: number, dy: number): 0 | -1 {
  const h = g.w.hero
  const L = g.level
  const { x: ux, y: uy } = g.heroPos
  // a nearly empty-handed hero can squeeze past
  const invWeight = h.inv.totalWeight() - h.inv.weightCap(g.carryStats())
  if ((!h.inv.size || invWeight <= -850) && (!dx || !dy || (L.at(ux, sy).typ < Terrain.POOL && L.at(sx, uy).typ < Terrain.POOL))) {
    g.pline('However, you can squeeze yourself into a small opening.')
    sokobanGuilt(g)
    return 0
  }
  return -1
}

/* ------------------------------------------------------------------ */
/* being stuck in a trap (hack.c trapmove, trap.c climb_pit)           */
/* ------------------------------------------------------------------ */

/** Returns true if the hero gets to move this turn */
export function trapmove(g: GameEngine, dx: number, dy: number, desttrap: Trap | undefined): boolean {
  const h = g.w.hero
  if (!h.utrap) return true
  switch (h.utraptype) {
    case 'beartrap':
      g.pline('You are caught in a bear trap.')
      if ((dx && dy) || !g.rng.rn2(5)) h.utrap--
      if (!h.utrap) {
        h.utraptype = ''
        g.pline('You finally wriggle free.')
      }
      return false
    case 'pit':
      if (desttrap && desttrap.tseen && isPit(desttrap.ttyp)) return true
      climbPit(g)
      return false
    case 'web':
      if (--h.utrap) g.pline('You are stuck to the web.')
      else {
        h.utraptype = ''
        g.pline('You disentangle yourself.')
      }
      return false
    default:
      h.utrap = 0
      return true
  }
}

/** trap.c climb_pit() */
export function climbPit(g: GameEngine): void {
  const h = g.w.hero
  if (!h.utrap || h.utraptype !== 'pit') return
  const { x, y } = g.heroPos
  if (!g.rng.rn2(2) && g.level.boulderAt(x, y)) {
    g.pline('Your leg gets stuck in a crevice.')
    g.pline('You free your leg.')
  } else if (!--h.utrap) {
    h.utraptype = ''
    g.pline(Sokoban(g) && Levitation(g) ? 'You struggle against the air currents and float to the edge of the pit.' : 'You crawl to the edge of the pit.')
    fillPit(g, x, y)
    g.updateVision()
  } else g.pline('You are still in a pit.')
}

/** trap.c float_down(): levitation ends */
export function floatDown(g: GameEngine): void {
  const { x, y } = g.heroPos
  const L = g.level
  g.pline('You float gently to the floor.')
  const t = L.trapAt(x, y)
  const typ = L.at(x, y).typ
  if (IS_POOL(typ) || IS_LAVA(typ)) {
    g.spoteffects()
    return
  }
  if (t && (isPit(t.ttyp) || isHole(t.ttyp) || t.ttyp === TrapType.BEAR_TRAP || t.ttyp === TrapType.LANDMINE || t.ttyp === TrapType.MAGIC_PORTAL)) {
    dotrap(g, t, { force: true })
  } else g.describeFloor()
}

/* ------------------------------------------------------------------ */
/* monsters and traps (trap.c mintrap)                                  */
/* ------------------------------------------------------------------ */

const isFlyer = (m: GameMonster) => (m.monsterClass.flags1 & MonsterFlags1.M1_FLY) !== 0
const isFloater = (m: GameMonster) => m.monsterClass.symbol === 'e'
const isClinger = (m: GameMonster) => (m.monsterClass.flags1 & MonsterFlags1.M1_CLING) !== 0
const amorphous = (m: GameMonster) => (m.monsterClass.flags1 & MonsterFlags1.M1_AMORPHOUS) !== 0
const unsolid = (m: GameMonster) => (m.monsterClass.flags1 & MonsterFlags1.M1_UNSOLID) !== 0
const isWhirly = (m: GameMonster) => m.monsterClass.symbol === 'v'
const webmaker = (m: GameMonster) => m.monsterClass.name === 'cave spider' || m.monsterClass.name === 'giant spider'
const mresists = (m: GameMonster, r: number) => (m.monsterClass.resistances & r) !== 0

/** thitm(): a trap missile or effect hits a monster; true if it died */
function thitm(g: GameEngine, tlev: number, mon: GameMonster, obj: ItemInstance | null, dOverride: number): boolean {
  let strike: boolean
  if (dOverride) strike = true
  else if (obj) strike = mon.currentAC + tlev + obj.spe <= g.rng.rnd(20)
  else strike = mon.currentAC + tlev <= g.rng.rnd(20)
  const seen = g.canSeeMonster(mon)
  if (!strike) {
    if (obj && seen) g.pline(`${g.monName(mon, true)} is almost hit by ${g.itemName(obj)}!`)
  } else {
    if (obj && seen) g.pline(`${g.monName(mon, true)} is hit by ${g.itemName(obj)}!`)
    let dam = 1
    if (dOverride) dam = dOverride
    else if (obj) dam = Math.max(1, dmgval(g.rng, obj, mon.monsterClass))
    mon.currentHP -= dam
    if (mon.currentHP <= 0) {
      if (seen) g.pline(`${g.monName(mon, true)} is killed!`)
      g.killMonster(mon, false)
      return true
    }
  }
  if (obj && (!strike || dOverride)) g.level.placeObject(obj, mon.position.x, mon.position.y)
  return false
}

/** trap.c mintrap(): 0 = not trapped, 1 = trapped, 2 = died */
export function mintrap(g: GameEngine, mon: GameMonster): 0 | 1 | 2 {
  const L = g.level
  const trap = L.trapAt(mon.position.x, mon.position.y)
  if (!trap) {
    mon.mtrapped = false
    return 0
  }
  const m = mon.monsterClass
  if (mon.mtrapped) {
    if (!trap.tseen && g.canSeeMonster(mon) && (isPit(trap.ttyp) || trap.ttyp === TrapType.BEAR_TRAP || trap.ttyp === TrapType.HOLE || trap.ttyp === TrapType.WEB)) seetrap(g, trap)
    if (!g.rng.rn2(40)) {
      if (L.boulderAt(mon.position.x, mon.position.y) && isPit(trap.ttyp)) {
        if (!g.rng.rn2(2)) {
          mon.mtrapped = false
          if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} pulls free...`)
          fillPit(g, mon.position.x, mon.position.y)
        }
      } else mon.mtrapped = false
    } else if (m.flags1 & MonsterFlags1.M1_METALLIVORE) {
      if (trap.ttyp === TrapType.BEAR_TRAP) {
        if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} eats a bear trap!`)
        deltrap(g, trap)
        mon.meating = 5
        mon.mtrapped = false
      } else if (trap.ttyp === TrapType.SPIKED_PIT) {
        if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} munches on some spikes!`)
        trap.ttyp = TrapType.PIT
        mon.meating = 5
      }
    }
    return mon.mtrapped ? 1 : 0
  }
  const tt = trap.ttyp
  const inescapable = (tt === TrapType.HOLE || tt === TrapType.PIT) && Sokoban(g) && !trap.madeByHero
  const seen = mon.mtrapseen ?? 0
  if (!inescapable && ((seen & (1 << (tt - 1))) !== 0 || (tt === TrapType.HOLE && !(m.flags1 & MonsterFlags1.M1_MINDLESS)))) {
    if (g.rng.rn2(4)) return 0
  } else mon.mtrapseen = seen | (1 << (tt - 1))
  if (trap.madeByHero && rnl(g, 5)) {
    if (mon.disposition !== MonsterDisposition.HOSTILE && !mon.mtame) mon.disposition = MonsterDisposition.HOSTILE
  }
  const inSight = g.canSeeMonster(mon)
  const Mon = () => g.monName(mon, true)
  let trapkilled = false
  switch (tt) {
    case TrapType.ARROW_TRAP:
    case TrapType.DART_TRAP:
    case TrapType.ROCKTRAP: {
      if (trap.once && trap.tseen && !g.rng.rn2(15)) {
        if (inSight) g.pline(tt === TrapType.ROCKTRAP ? `A trap door above ${g.monName(mon)} opens, but nothing falls out!` : `${Mon()} triggers a trap but nothing happens.`)
        deltrap(g, trap)
        break
      }
      trap.once = true
      const otmp = tMissile(g, tt === TrapType.ARROW_TRAP ? ObjectType.ARROW : tt === TrapType.DART_TRAP ? ObjectType.DART : ObjectType.ROCK)
      if (tt === TrapType.DART_TRAP && !g.rng.rn2(6)) otmp.opoisoned = true
      if (inSight) seetrap(g, trap)
      if (tt === TrapType.ROCKTRAP) {
        trapkilled = thitm(g, 0, mon, otmp, g.rng.dice(2, 6))
      } else trapkilled = thitm(g, tt === TrapType.ARROW_TRAP ? 8 : 7, mon, otmp, 0)
      break
    }
    case TrapType.SQKY_BOARD:
      if (isFlyer(mon)) break
      if (inSight) {
        g.pline(`A board beneath ${g.monName(mon)} squeaks loudly.`)
        seetrap(g, trap)
      } else g.pline('You hear a distant squeak.')
      wakeNearby(g, mon.position.x, mon.position.y, 40)
      break
    case TrapType.BEAR_TRAP:
      if (m.size > 1 && !amorphous(mon) && !isFlyer(mon) && !isWhirly(mon) && !unsolid(mon)) {
        mon.mtrapped = true
        if (inSight) {
          g.pline(`${Mon()} is caught in ${aYour(trap)} bear trap!`)
          seetrap(g, trap)
        } else if (m.name === 'owlbear' || m.name === 'bugbear') g.pline('You hear the roaring of an angry bear!')
      }
      if (mon.mtrapped) trapkilled = thitm(g, 0, mon, null, g.rng.dice(2, 4))
      break
    case TrapType.SLP_GAS_TRAP:
      if (!mresists(mon, MonsterResistance.MR_SLEEP) && mon.aiState !== MonsterAIState.SLEEPING && !mon.frozenTimer) {
        mon.frozenTimer = g.rng.rnd(25)
        if (inSight) {
          g.pline(`${Mon()} suddenly falls asleep!`)
          seetrap(g, trap)
        }
      }
      break
    case TrapType.RUST_TRAP:
      if (inSight) {
        seetrap(g, trap)
        g.pline(`A gush of water hits ${g.monName(mon)}!`)
      }
      if (m.name === 'iron golem') {
        if (inSight) g.pline(`${Mon()} falls to pieces!`)
        g.killMonster(mon, false)
        trapkilled = true
      }
      break
    case TrapType.FIRE_TRAP:
      if (inSight) g.pline(`A tower of flame erupts from the floor under ${g.monName(mon)}!`)
      if (mresists(mon, MonsterResistance.MR_FIRE)) {
        if (inSight) g.pline(`${Mon()} is uninjured.`)
      } else {
        const num = g.rng.dice(2, 4)
        trapkilled = thitm(g, 0, mon, null, num)
        if (!trapkilled) mon.maxHP -= g.rng.rn2(num + 1)
      }
      {
        const { x: mx, y: my } = mon.position
        if (burnFloorObjects(g, mx, my, inSight, false) && !inSight && (mx - g.heroPos.x) ** 2 + (my - g.heroPos.y) ** 2 <= 9) g.pline('You smell smoke.')
        if (g.level.at(mx, my).typ === Terrain.ICE) meltIce(g, mx, my)
      }
      if (inSight) seetrap(g, trap)
      break
    case TrapType.PIT:
    case TrapType.SPIKED_PIT: {
      let fallverb = 'falls'
      if (isFlyer(mon) || isFloater(mon) || isClinger(mon)) {
        if (!inescapable) break
        fallverb = 'is dragged'
      }
      if (!(m.flags1 & MonsterFlags1.M1_WALLWALK)) mon.mtrapped = true
      if (inSight) {
        g.pline(`${Mon()} ${fallverb} into ${aYour(trap)} pit!`)
        seetrap(g, trap)
      }
      trapkilled = thitm(g, 0, mon, null, g.rng.rnd(tt === TrapType.PIT ? 6 : 10))
      break
    }
    case TrapType.HOLE:
    case TrapType.TRAPDOOR:
      if (!canFallThru(g, L)) break
      if (isFlyer(mon) || isFloater(mon) || m.name === 'wumpus' || m.size >= 4) {
        if (inescapable) {
          if (inSight) g.pline(`${Mon()} seems to be yanked down!`)
        } else break
      }
      return mlevelTeleTrap(g, mon, trap, inSight)
    case TrapType.LEVEL_TELEP:
      if (L.flags.noteleport) break
      return mlevelTeleTrap(g, mon, trap, inSight)
    case TrapType.TELEP_TRAP:
      if (L.flags.noteleport) break
      if (inSight) seetrap(g, trap)
      g.rlocMonster(mon)
      if (inSight) g.pline(`${Mon()} suddenly disappears!`)
      break
    case TrapType.WEB: {
      if (webmaker(mon)) break
      if (amorphous(mon) || isWhirly(mon) || unsolid(mon)) {
        if (inSight) g.pline(`${Mon()} flows through ${aYour(trap)} spider web.`)
        break
      }
      const tear = m.symbol === 'H' || (m.symbol === 'D' && !m.name.startsWith('baby')) ||
        ['titanothere', 'baluchitherium', 'purple worm', 'jabberwock', 'iron golem', 'balrog', 'kraken', 'mastodon'].includes(m.name)
      if (tear) {
        if (inSight) g.pline(`${Mon()} tears through ${aYour(trap)} spider web!`)
        deltrap(g, trap)
      } else {
        mon.mtrapped = true
        if (inSight) {
          g.pline(`${Mon()} is caught in ${aYour(trap)} spider web.`)
          seetrap(g, trap)
        }
      }
      break
    }
    case TrapType.STATUE_TRAP:
      break
    case TrapType.MAGIC_TRAP:
      if (!g.rng.rn2(21)) {
        if (inSight) g.pline(`A tower of flame erupts from the floor under ${g.monName(mon)}!`)
        if (!mresists(mon, MonsterResistance.MR_FIRE)) trapkilled = thitm(g, 0, mon, null, g.rng.dice(2, 4))
      }
      break
    case TrapType.ANTI_MAGIC:
      if (mon.monsterClass.magicResistance < 50) {
        if (m.attacks.some(a => a.attackType === AT.AT_MAGC || a.attackType === AT.AT_BREA)) {
          mon.specUsed = (mon.specUsed ?? 0) + g.rng.dice(2, 2)
          if (inSight) {
            seetrap(g, trap)
            g.pline(`${Mon()} seems lethargic.`)
          }
        }
      } else {
        if (inSight) seetrap(g, trap)
        trapkilled = thitm(g, 0, mon, null, g.rng.rnd(4))
      }
      break
    case TrapType.LANDMINE:
      if (g.rng.rn2(3)) break
      if (isFlyer(mon)) {
        if (inSight && !trap.tseen) {
          g.pline(`A trigger appears in a pile of soil below ${g.monName(mon)}.`)
          seetrap(g, trap)
        }
        if (g.rng.rn2(3)) break
        if (inSight) g.pline('The air currents set it off!')
      } else if (inSight) g.pline(`KAABLAMM!!!  ${Mon()} triggers ${aYour(trap)} land mine!`)
      if (!inSight) g.pline('Kaablamm!  You hear an explosion in the distance!')
      blowUpLandmine(g, trap)
      trapkilled = thitm(g, 0, mon, null, g.rng.rnd(16))
      if (!trapkilled && mintrap(g, mon) === 2) trapkilled = true
      break
    case TrapType.POLY_TRAP:
      if (inSight) seetrap(g, trap)
      if (mon.monsterClass.magicResistance < g.rng.rn2(100)) g.polymorphMonster(mon)
      break
    case TrapType.ROLLING_BOULDER_TRAP:
      if (!isFlyer(mon)) {
        if (inSight) g.pline(`Click!  ${Mon()} triggers ${trap.tseen ? 'a rolling boulder trap' : 'something'}.`)
        if (launchBoulder(g, trap)) {
          if (inSight) trap.tseen = true
          if (mon.currentHP <= 0) trapkilled = true
        } else deltrap(g, trap)
      }
      break
  }
  if (trapkilled || mon.currentHP <= 0) return 2
  return mon.mtrapped ? 1 : 0
}

/** teleport.c mlevel_tele_trap(): the monster leaves the level */
function mlevelTeleTrap(g: GameEngine, mon: GameMonster, trap: Trap, inSight: boolean): 2 {
  const tt = trap.ttyp
  if (inSight) {
    g.pline(tt === TrapType.LEVEL_TELEP ? `${g.monName(mon, true)} seems to shimmer for a moment.` : `${g.monName(mon, true)} falls through...`)
    seetrap(g, trap)
  }
  g.monsterLeavesLevel(mon, tt === TrapType.LEVEL_TELEP ? null : g.level.id.dlevel + 1)
  return 2
}

/** monmove.c-style "should a monster avoid this trap square?" (mfndpos ALLOW_TRAPS) */
export function monsterAvoidsTrap(mon: GameMonster, t: Trap, sokoban: boolean): boolean {
  const tt = t.ttyp
  const m = mon.monsterClass
  const relevant = (tt !== TrapType.RUST_TRAP || m.name === 'iron golem') && tt !== TrapType.STATUE_TRAP && tt !== TrapType.VIBRATING_SQUARE &&
    ((!isPit(tt) && !isHole(tt)) || (!isFlyer(mon) && !isFloater(mon) && !isClinger(mon)) || sokoban) &&
    (tt !== TrapType.SLP_GAS_TRAP || !mresists(mon, MonsterResistance.MR_SLEEP)) &&
    (tt !== TrapType.BEAR_TRAP || (m.size > 1 && !amorphous(mon) && !isFlyer(mon) && !isWhirly(mon) && !unsolid(mon))) &&
    (tt !== TrapType.FIRE_TRAP || !mresists(mon, MonsterResistance.MR_FIRE)) &&
    (tt !== TrapType.SQKY_BOARD || !isFlyer(mon)) &&
    (tt !== TrapType.WEB || (!amorphous(mon) && !webmaker(mon) && !isWhirly(mon) && !unsolid(mon)))
  if (!relevant) return false
  return ((mon.mtrapseen ?? 0) & (1 << (tt - 1))) !== 0
}

/** monmove.c wake_nearto() */
export function wakeNearby(g: GameEngine, x: number, y: number, distance: number): void {
  for (const mon of monsterManager.getMonstersOnLevel(g.z)) {
    const d = (mon.position.x - x) ** 2 + (mon.position.y - y) ** 2
    if (d < distance) {
      if (mon.aiState === MonsterAIState.SLEEPING) mon.aiState = MonsterAIState.WANDERING
      if (mon.msessile) continue
    }
  }
}

/* ------------------------------------------------------------------ */
/* finding and disarming traps                                         */
/* ------------------------------------------------------------------ */

/** detect.c dosearch0(): look for hidden traps around the hero */
export function searchTraps(g: GameEngine): void {
  const L = g.level
  const { x: ux, y: uy } = g.heroPos
  for (let x = ux - 1; x <= ux + 1; x++)
    for (let y = uy - 1; y <= uy + 1; y++) {
      if (!L.isOk(x, y) || (x === ux && y === uy)) continue
      const t = L.trapAt(x, y)
      if (!t || t.tseen || rnl(g, 8)) continue
      // statue traps animate when found
      if (t.ttyp === TrapType.STATUE_TRAP) {
        activateStatueTrap(g, t, x, y)
        continue
      }
      seetrap(g, t)
      g.stopOccupation()
      g.pline(`You find ${/^[aeiou]/.test(trapName(t.ttyp)) ? 'an' : 'a'} ${trapName(t.ttyp)}.`)
    }
}

/** cmd.c doidtrap(): the ^ command */
export function doidtrap(g: GameEngine): void {
  g.getdir('Where?', (dx, dy) => {
    const L = g.level
    const x = g.heroPos.x + dx
    const y = g.heroPos.y + dy
    const t = L.isOk(x, y) ? L.trapAt(x, y) : undefined
    if (t && t.tseen) {
      g.pline(`That is ${/^[aeiou]/.test(trapName(t.ttyp)) ? 'an' : 'a'} ${trapName(t.ttyp)}${t.madeByHero ? ' (set by you)' : ''}.`)
      return
    }
    g.pline("I can't see a trap there.")
  })
}

/** trap.c untrap_prob() */
function untrapProb(g: GameEngine, t: Trap): number {
  let chance = 3
  if (t.ttyp === TrapType.WEB && g.w.hero.player.race !== 'Elf') chance = 30
  if (g.w.hero.timeouts.confusion || g.w.hero.timeouts.stun) chance++
  if (g.w.hero.timeouts.blind) chance++
  if (g.w.hero.player.role === 'Rogue') {
    if (g.rng.rn2(2 * 30) < g.w.hero.player.level) chance--
  }
  return g.rng.rn2(chance)
}

/** trap.c reward_untrap(): a freed monster may be grateful; a lawful hero did the right thing */
function rewardUntrap(g: GameEngine, t: Trap, mon: GameMonster): void {
  if (t.madeByHero) return
  if (rnl(g, 10) < 8 && mon.disposition !== MonsterDisposition.PEACEFUL && mon.aiState !== MonsterAIState.SLEEPING && !mon.frozenTimer &&
    !(mon.monsterClass.flags1 & MonsterFlags1.M1_MINDLESS) && mon.monsterClass.symbol !== '@') {
    mon.disposition = MonsterDisposition.PEACEFUL
    g.pline(`${g.monName(mon, true)} is grateful.`)
  }
  if (!g.rng.rn2(3) && !rnl(g, 8) && g.heroAlign() === 1) {
    g.adjalign(1)
    g.pline('You feel that you did the right thing.')
  }
}

/** trap.c try_lift(): can the hero haul it out? */
function tryLift(g: GameEngine, mon: GameMonster, t: Trap, wt: number, stuff: boolean): boolean {
  const wc = g.w.hero.inv.weightCap(g.carryStats())
  if (Math.floor((wt * 2) / Math.max(1, wc)) >= Encumbrance.HVY_ENCUMBER) {
    g.pline(`${g.monName(mon, true)} is ${stuff ? 'carrying too much' : 'too heavy'} for you to lift.`)
    if (!t.madeByHero && mon.disposition !== MonsterDisposition.PEACEFUL && !mon.frozenTimer && !(mon.monsterClass.flags1 & MonsterFlags1.M1_MINDLESS) &&
      mon.monsterClass.symbol !== '@' && rnl(g, 10) < 3) {
      mon.disposition = MonsterDisposition.PEACEFUL
      g.pline(`${g.monName(mon, true)} thinks it was nice of you to try.`)
    }
    return false
  }
  return true
}

/** trap.c help_monster_out(): pull a monster out of a pit */
function helpMonsterOut(g: GameEngine, mon: GameMonster, t: Trap): boolean {
  const h = g.w.hero
  if (!mon.mtrapped) {
    g.pline(`${g.monName(mon, true)} isn't trapped.`)
    return false
  }
  if (h.inv.capacity(g.carryStats()) >= Encumbrance.EXT_ENCUMBER) {
    g.pline("You can't do that while carrying so much stuff.")
    return true
  }
  const awake = mon.aiState !== MonsterAIState.SLEEPING && !mon.frozenTimer
  const uprob = untrapProb(g, t)
  if (uprob && awake) {
    g.pline(`You try to reach out your arms, but ${g.monName(mon)} backs away skeptically.`)
    return true
  }
  // a cockatrice, grabbed bare-handed
  const n = mon.monsterClass.name
  if ((n === 'cockatrice' || n === 'chickatrice') && !h.inv.getEquipped(EquipmentSlot.GLOVES) && !g.hasIntrinsic('stone_resistance')) {
    g.pline(`You grab the trapped ${n} using your bare hands.`)
    g.startStoning(`trying to help ${n === 'cockatrice' ? 'a' : 'a'} ${n} out of a pit`)
    return true
  }
  if (uprob) {
    g.pline(`You try to grab ${g.monName(mon)}, but cannot get a firm grasp.`)
    if (mon.aiState === MonsterAIState.SLEEPING) {
      mon.aiState = MonsterAIState.WANDERING
      g.pline(`${g.monName(mon, true)} awakens.`)
    }
    return true
  }
  g.pline(`You reach out your arms and grab ${g.monName(mon)}.`)
  if (mon.aiState === MonsterAIState.SLEEPING) {
    mon.aiState = MonsterAIState.WANDERING
    g.pline(`${g.monName(mon, true)} awakens.`)
  } else if (mon.frozenTimer && !g.rng.rn2(mon.frozenTimer)) {
    mon.frozenTimer = 0
    g.pline(`${g.monName(mon, true)} stirs.`)
  }
  // inv_weight(): what the hero carries beyond capacity, plus the monster
  const wc = h.inv.weightCap(g.carryStats())
  let wt = h.inv.totalWeight() - wc + mon.monsterClass.corpseWeight
  if (!tryLift(g, mon, t, wt, false)) return true
  for (const o of mon.minvent ?? []) wt += weight(o)
  if (!tryLift(g, mon, t, wt, true)) return true
  g.pline(`You pull ${g.monName(mon)} out of the pit.`)
  mon.mtrapped = false
  rewardUntrap(g, t, mon)
  fillPit(g, mon.position.x, mon.position.y)
  return true
}

/** trap.c dountrap() / untrap(): #untrap a trap next to the hero */
export function dountrap(g: GameEngine): void {
  g.getdir('In what direction?', (dx, dy) => {
    g.timed(() => {
      const L = g.level
      const x = g.heroPos.x + dx
      const y = g.heroPos.y + dy
      if (!L.isOk(x, y)) return false
      const t = L.trapAt(x, y)
      if (!t || !t.tseen) {
        // maybe a door or a box
        const box = L.objectsAt(x, y).find(o => o.otyp === ObjectType.LARGE_BOX || o.otyp === ObjectType.CHEST)
        if (box) {
          g.pline(box.otrapped && !rnl(g, 10) ? `You find a trap on the ${xname(box, g.w.knowledge)}!` : `You find no traps on the ${xname(box, g.w.knowledge)}.`)
          if (box.otrapped) g.yn('Disarm it?', c => {
            if (c !== 'y') return
            if (untrapProb(g, { ttyp: TrapType.NO_TRAP, x, y, tseen: true })) g.pline('You set it off!')
            else {
              box.otrapped = false
              g.pline('You disarm it!')
            }
          })
          return true
        }
        g.pline('You know of no traps there.')
        return false
      }
      const tt = t.ttyp
      const mon = monsterManager.getMonsterAt(x, y, L.key)
      // pits: there's nothing to disarm, but a monster can be pulled out
      if (tt === TrapType.PIT || tt === TrapType.SPIKED_PIT) {
        if (dx === 0 && dy === 0) {
          g.pline('You are already on the edge of the pit.')
          return false
        }
        if (!mon) {
          g.pline('Try filling the pit instead.')
          return false
        }
        return helpMonsterOut(g, mon, t)
      }
      if (dx === 0 && dy === 0) {
        g.pline('You cannot disarm a trap you are standing on.')
        return false
      }
      // try_disarm(): a monster is in the way, unless it's caught in a bear trap or web
      const holding = tt === TrapType.BEAR_TRAP || tt === TrapType.WEB
      if (mon && (!mon.mtrapped || !holding)) {
        g.pline(`${g.monName(mon, true)} is in the way.`)
        return false
      }
      if (mon && holding) {
        if (untrapProb(g, t)) {
          if (rnl(g, 5)) {
            g.pline('Whoops...')
            if (tt === TrapType.BEAR_TRAP) {
              if (mon.mtame) abuseDog(g, mon)
              mon.currentHP -= g.rng.rnd(4)
              if (mon.currentHP <= 0) {
                g.pline(`You kill ${g.monName(mon)}!`)
                g.killMonster(mon, true)
              }
            } else if (!g.heroForm()?.name.includes('spider')) {
              const web = maketrap(L, g.heroPos.x, g.heroPos.y, TrapType.WEB)
              if (web) {
                g.pline("The webbing sticks to you.  You're caught too!")
                dotrap(g, web, { force: true })
              }
            }
          } else g.pline(`${g.monName(mon, true)} remains entangled.`)
          return true
        }
        // disarm_holdingtrap(): free the monster
        mon.mtrapped = false
        g.pline(`You remove ${t.madeByHero ? 'your' : 'the'} ${tt === TrapType.BEAR_TRAP ? 'bear trap' : 'webbing'} from ${g.monName(mon)}.`)
        rewardUntrap(g, t, mon)
        return true
      }
      if (untrapProb(g, t)) {
        // failed: may set it off
        g.pline(`You fail to disarm ${aYour(t)} ${trapName(tt)}.`)
        if (!g.rng.rn2(10)) {
          g.pline('Whoops...')
          const old = { ...g.heroPos }
          g.w.hero.player.position = { x, y }
          dotrap(g, t, { force: true })
          if (!g.isGameOver() && g.level === L) g.w.hero.player.position = old
          g.afterHeroMoved()
        }
        return true
      }
      switch (tt) {
        case TrapType.BEAR_TRAP:
        case TrapType.WEB:
        case TrapType.LANDMINE:
        case TrapType.SQKY_BOARD:
        case TrapType.ARROW_TRAP:
        case TrapType.DART_TRAP: {
          g.pline(`You disarm ${aYour(t)} ${trapName(tt)}.`)
          deltrap(g, t)
          // cnv_trap_obj(): what the trap was made of
          const items: Array<[number, number]> = tt === TrapType.BEAR_TRAP ? [[ObjectType.BEARTRAP, 1]] : tt === TrapType.LANDMINE
            ? [[ObjectType.LAND_MINE, 1]] : tt === TrapType.ARROW_TRAP ? [[ObjectType.ARROW, 50 - rnl(g, 50)]]
              : tt === TrapType.DART_TRAP ? [[ObjectType.DART, 50 - rnl(g, 50)]] : []
          for (const [otyp, n] of items) {
            const o = g.newObject(otyp, true)
            o.quan = Math.max(1, n)
            o.opoisoned = false
            L.placeObject(o, x, y)
          }
          break
        }
        default:
          g.pline('You cannot disable that trap.')
          return false
      }
      g.updateVision()
      return true
    })
  })
}

/* ------------------------------------------------------------------ */
/* water and lava (hack.c / trap.c drown, lava_effects)                */
/* ------------------------------------------------------------------ */

/** trap.c drown(): the hero walked into water; true if moved out or died */
export function drown(g: GameEngine): boolean {
  const h = g.w.hero
  g.pline('You fall into the water!  You sink like a rock.')
  // everything gets wet
  for (const o of h.inv.getItems()) {
    const cls = objDef(o.otyp).objectClass
    if (cls === ObjectClass.SCROLL_CLASS && o.otyp !== ObjectType.SCR_BLANK_PAPER && !g.rng.rn2(3)) o.otyp = ObjectType.SCR_BLANK_PAPER
    if (cls === ObjectClass.POTION_CLASS && o.otyp !== ObjectType.POT_WATER && !g.rng.rn2(3)) {
      o.otyp = ObjectType.POT_WATER
      o.blessed = false
      o.cursed = false
    }
    if (cls === ObjectClass.SPBOOK_CLASS && o.otyp !== ObjectType.SPE_BLANK_PAPER && !g.rng.rn2(3)) o.otyp = ObjectType.SPE_BLANK_PAPER
  }
  g.pline('You try to crawl out of the water.')
  const L = g.level
  const { x, y } = g.heroPos
  const spots: Point[] = []
  for (let dx = -1; dx <= 1; dx++)
    for (let dy = -1; dy <= 1; dy++) {
      const nx = x + dx
      const ny = y + dy
      if ((dx || dy) && L.isOk(nx, ny) && L.isDryPassable(nx, ny) && !L.boulderAt(nx, ny) && !monsterManager.getMonsterAt(nx, ny, L.key)) spots.push({ x: nx, y: ny })
    }
  if (spots.length && h.inv.capacity(g.carryStats()) < 3) {
    const p = spots[g.rng.rn2(spots.length)]
    g.w.hero.player.position = p
    g.pline('Pheew!  That was close.')
    g.afterHeroMoved()
    return true
  }
  g.pline('You drown.')
  g.done('drowning', 'drowned')
  return true
}

/** trap.c lava_effects() */
export function lavaEffects(g: GameEngine): void {
  if (g.hasIntrinsic('fire_resistance')) {
    g.pline('The lava here burns you!')
    g.losehp(g.rng.dice(6, 6), 'molten lava', 'killed by')
    return
  }
  g.pline('You fall into the lava!')
  g.pline('You burn to a crisp...')
  g.done('burning', 'burned by molten lava')
}

export { ArmorType }
