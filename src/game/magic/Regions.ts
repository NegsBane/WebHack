// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Gas clouds and falling rocks - a port of NetHack 3.6.7:
 *   region.c  create_gas_cloud(), inside_gas_cloud(), expire_gas_cloud()
 *             (the poison clouds of the scroll of stinking cloud)
 *   read.c    the scroll of stinking cloud; the scroll of earth with
 *             drop_boulder_on_player() and drop_boulder_on_monster()
 */

import type { GameEngine } from '../GameEngine'
import type { ItemInstance } from '../items/Items'
import { ObjectType, objDef, doname } from '../items/Items'
import type { Level } from '../world/Level'
import { Terrain, DoorState, TrapType, IS_ROCK } from '../world/Level'
import { MonsterDisposition, MonsterAIState } from '../../types/gameMonster'
import type { GameMonster } from '../../types/gameMonster'
import { MonsterFlags1, MonsterResistance } from '../../data/generated/nethackConstants'
import { EquipmentSlot } from '../../types/inventory'
import { ObjectMaterial, ArmorType } from '../../types/objects'
import { monsterManager } from '../../systems/monsterManager'
import { DungeonNum } from '../world/Dungeon'

export interface GasCloud {
  /** "x,y" of each square */
  cells: string[]
  ttl: number
  damage: number
  byHero: boolean
}

export const gasCloudAt = (L: Level, x: number, y: number): GasCloud | undefined =>
  L.flags.gasClouds?.find(c => c.cells.includes(`${x},${y}`))

/** region.c create_gas_cloud(): a diamond of poison gas of the given radius */
export function createGasCloud(g: GameEngine, cx: number, cy: number, radius: number, damage: number, byHero: boolean): void {
  const L = g.level
  const cells: string[] = []
  for (let x = cx - radius; x <= cx + radius; x++) {
    for (let y = cy - radius; y <= cy + radius; y++) {
      if (Math.abs(x - cx) + Math.abs(y - cy) > radius || !L.isOk(x, y)) continue
      const typ = L.at(x, y).typ
      if (IS_ROCK(typ) || (typ === Terrain.DOOR && (L.at(x, y).door === DoorState.CLOSED || L.at(x, y).door === DoorState.LOCKED))) continue
      cells.push(`${x},${y}`)
    }
  }
  L.flags.gasClouds ??= []
  L.flags.gasClouds.push({ cells, ttl: g.rng.rn1(3, 4), damage, byHero })
  g.updateVision()
}

/** inside_gas_cloud(): once a turn for everything in a cloud; then the clouds age */
export function runRegions(g: GameEngine): void {
  const L = g.level
  const clouds = L.flags.gasClouds
  if (!clouds?.length) return
  const h = g.w.hero
  const heroCloud = gasCloudAt(L, g.heroPos.x, g.heroPos.y)
  if (heroCloud && !g.isDead()) {
    const form = g.heroForm()
    const breathless = form && (form.flags1 & MonsterFlags1.M1_BREATHLESS)
    if (!breathless && !h.uinwater) {
      if (!g.heroBlind()) {
        g.pline('Your eyes sting.')
        h.timeouts.blind = Math.max(h.timeouts.blind, 1)
      }
      if (!g.hasIntrinsic('poison_resistance')) {
        g.pline('Something is burning your lungs!')
        g.pline('You cough and spit blood!')
        g.losehp(g.rng.rnd(heroCloud.damage) + 5, 'gas cloud', 'killed by a')
      } else g.pline('You cough!')
    }
  }
  for (const mon of monsterManager.getMonstersOnLevel(L.key)) {
    const cloud = gasCloudAt(L, mon.position.x, mon.position.y)
    if (!cloud || mon.currentHP <= 0) continue
    const m = mon.monsterClass
    const nonliving = m.symbol === 'Z' || m.symbol === 'M' || m.symbol === "'" || m.symbol === 'V' || m.symbol === 'W' || m.symbol === 'X'
    if (nonliving || m.flags1 & MonsterFlags1.M1_BREATHLESS || (m.symbol === ';' && L.isPoolAt(mon.position.x, mon.position.y))) continue
    if (g.cansee(mon.position.x, mon.position.y)) g.pline(`${g.monName(mon, true)} coughs!`)
    if (cloud.byHero && mon.disposition === MonsterDisposition.PEACEFUL) mon.disposition = MonsterDisposition.HOSTILE
    if (mon.aiState === MonsterAIState.SLEEPING) mon.aiState = MonsterAIState.WANDERING
    if (m.resistances & MonsterResistance.MR_POISON) continue
    mon.currentHP -= g.rng.rnd(cloud.damage) + 5
    if (mon.currentHP <= 0) {
      if (g.cansee(mon.position.x, mon.position.y)) g.pline(`${g.monName(mon, true)} is killed!`)
      g.killMonster(mon, cloud.byHero)
    }
  }
  // expire_gas_cloud(): a strong cloud lingers on, weaker
  for (const c of clouds) {
    if (--c.ttl > 0) continue
    if (c.damage >= 5) {
      c.damage = Math.floor(c.damage / 2)
      c.ttl = 2
    }
  }
  L.flags.gasClouds = clouds.filter(c => c.ttl > 0)
  g.updateVision()
}

/** read.c: the scroll of stinking cloud */
export function stinkingCloud(g: GameEngine, sobj: ItemInstance): void {
  const known = g.w.knowledge.isKnown(sobj.otyp)
  if (!known) g.pline('You have found a scroll of stinking cloud!')
  g.w.knowledge.discover(sobj.otyp)
  const bcsign = sobj.blessed ? 1 : sobj.cursed ? -1 : 0
  g.getpos(`Where do you want to center the ${known ? 'stinking ' : ''}cloud?`, p => {
    if (!p) {
      g.pline('Never mind.')
      return
    }
    if (!g.cansee(p.x, p.y) || (p.x - g.heroPos.x) ** 2 + (p.y - g.heroPos.y) ** 2 >= 32) {
      g.pline('You smell rotten eggs.')
      return
    }
    createGasCloud(g, p.x, p.y, 3 + bcsign, 8 + 4 * bcsign, true)
  })
}

/** dmgval() of a falling rock or boulder */
const rockDamage = (g: GameEngine, boulder: boolean) => (boulder ? g.rng.rnd(20) : g.rng.rnd(3))

/** flooreffects(): a falling boulder fills a pool or a pit; true if it vanished */
function flooreffects(g: GameEngine, obj: ItemInstance, x: number, y: number): boolean {
  const L = g.level
  if (obj.otyp !== ObjectType.BOULDER) return false
  const loc = L.at(x, y)
  if (loc.typ === Terrain.POOL || loc.typ === Terrain.MOAT) {
    if (g.cansee(x, y)) g.pline('There is a large splash as the boulder fills a pool.')
    loc.typ = Terrain.ROOM
    return true
  }
  const t = L.trapAt(x, y)
  if (t && (t.ttyp === TrapType.PIT || t.ttyp === TrapType.SPIKED_PIT || t.ttyp === TrapType.HOLE || t.ttyp === TrapType.TRAPDOOR)) {
    if (g.cansee(x, y)) g.pline(`The boulder ${t.ttyp === TrapType.TRAPDOOR ? 'plugs a trap door' : t.ttyp === TrapType.HOLE ? 'plugs a hole' : 'fills a pit'}.`)
    L.removeTrap(x, y)
    return true
  }
  return false
}

/** drop_boulder_on_monster() */
function dropBoulderOnMonster(g: GameEngine, x: number, y: number, confused: boolean): boolean {
  const L = g.level
  const rock = g.newObject(confused ? ObjectType.ROCK : ObjectType.BOULDER, false)
  rock.quan = confused ? g.rng.rn1(5, 2) : 1
  const mon = monsterManager.getMonsterAt(x, y, L.key)
  if (mon && !(mon.monsterClass.flags1 & (MonsterFlags1.M1_AMORPHOUS | MonsterFlags1.M1_WALLWALK | MonsterFlags1.M1_UNSOLID))) {
    if (g.cansee(x, y)) g.pline(`${g.monName(mon, true)} is hit by ${doname(rock, g.w.knowledge)}!`)
    let mdmg = rockDamage(g, !confused) * rock.quan
    const helmet = (mon.minvent ?? []).find(o => (mon.wornOids ?? []).includes(o.oid) && objDef(o.otyp).armorType === ArmorType.ARM_HELM)
    if (helmet) {
      const mat = objDef(helmet.otyp).material
      if (mat >= ObjectMaterial.IRON && mat <= ObjectMaterial.MITHRIL) {
        if (g.canSeeMonster(mon)) g.pline(`Fortunately, ${g.monName(mon)} is wearing a hard hat.`)
        if (mdmg > 2) mdmg = 2
      }
    }
    mon.currentHP -= mdmg
    if (mon.currentHP <= 0) g.killMonster(mon, true)
    else {
      if (mon.aiState === MonsterAIState.SLEEPING) mon.aiState = MonsterAIState.WANDERING
      if (mon.disposition === MonsterDisposition.PEACEFUL) mon.disposition = MonsterDisposition.HOSTILE
    }
  }
  if (!flooreffects(g, rock, x, y)) L.placeObject(rock, x, y)
  return true
}

/** drop_boulder_on_player() */
function dropBoulderOnPlayer(g: GameEngine, confused: boolean, helmetProtects: boolean): void {
  const h = g.w.hero
  const rock = g.newObject(confused ? ObjectType.ROCK : ObjectType.BOULDER, false)
  rock.quan = confused ? g.rng.rn1(5, 2) : 1
  let dmg = 0
  const form = g.heroForm()
  if (!(form && form.flags1 & (MonsterFlags1.M1_AMORPHOUS | MonsterFlags1.M1_WALLWALK | MonsterFlags1.M1_UNSOLID))) {
    g.pline(`You are hit by ${doname(rock, g.w.knowledge)}!`)
    dmg = rockDamage(g, !confused) * rock.quan
    const helm = h.inv.getEquipped(EquipmentSlot.HELMET)
    if (helm && helmetProtects) {
      const mat = objDef(helm.otyp).material
      if (mat >= ObjectMaterial.IRON && mat <= ObjectMaterial.MITHRIL) {
        g.pline('Fortunately, you are wearing a hard hat.')
        if (dmg > 2) dmg = 2
      } else g.pline(`Your ${doname(helm, g.w.knowledge).replace(/^an? /, '')} does not protect you.`)
    }
  }
  if (!flooreffects(g, rock, g.heroPos.x, g.heroPos.y)) g.level.placeObject(rock, g.heroPos.x, g.heroPos.y)
  if (dmg) g.losehp(dmg, 'scroll of earth', 'killed by a')
}

/** read.c: the scroll of earth; true if it was identified */
export function scrollOfEarth(g: GameEngine, sobj: ItemInstance, confused: boolean): boolean {
  const L = g.level
  const endgameOk = L.id.dnum !== DungeonNum.ENDGAME || L.special === 'earth'
  if (!endgameOk || L.special === 'astral' || L.special === 'air' || L.special === 'water') return false
  const h = g.w.hero
  if (h.uswallow) g.pline('You hear rumbling.')
  else g.pline(`The ceiling rumbles ${sobj.blessed ? 'around' : 'above'} you!`)
  let nboulders = 0
  if (!sobj.cursed) {
    for (let x = g.heroPos.x - 1; x <= g.heroPos.x + 1; x++) {
      for (let y = g.heroPos.y - 1; y <= g.heroPos.y + 1; y++) {
        if (!L.isOk(x, y) || (x === g.heroPos.x && y === g.heroPos.y)) continue
        const loc = L.at(x, y)
        if ((loc.typ === Terrain.DOOR && (loc.door === DoorState.CLOSED || loc.door === DoorState.LOCKED)) || IS_ROCK(loc.typ) || loc.typ === Terrain.AIR) continue
        if (dropBoulderOnMonster(g, x, y, confused)) nboulders++
      }
    }
  }
  if (!sobj.blessed) dropBoulderOnPlayer(g, confused, !sobj.cursed)
  else if (!nboulders) g.pline('But nothing else happens.')
  g.updateVision()
  return true
}

/** muse.c use_offensive() MUSE_SCR_EARTH: a monster reads the scroll of earth near the hero */
export function monsterScrollOfEarth(g: GameEngine, mon: GameMonster, sobj: ItemInstance): void {
  const L = g.level
  const { x: mx, y: my } = mon.position
  const confused = (mon.confusedTimer ?? 0) > 0
  const seen = g.canSeeMonster(mon)
  if (seen) {
    g.pline(`${g.monName(mon, true)} reads ${g.itemName({ ...sobj, quan: 1 })}!`)
    g.w.knowledge.discover(sobj.otyp)
  }
  if (g.cansee(mx, my)) g.pline(`The ceiling rumbles ${sobj.blessed ? 'around' : 'above'} ${g.monName(mon)}!`)
  else g.pline('You hear rumbling.')
  for (let x = mx - 1; x <= mx + 1; x++) {
    for (let y = my - 1; y <= my + 1; y++) {
      if (!L.isOk(x, y) || (x === g.heroPos.x && y === g.heroPos.y)) continue
      const loc = L.at(x, y)
      if ((loc.typ === Terrain.DOOR && (loc.door === DoorState.CLOSED || loc.door === DoorState.LOCKED)) || IS_ROCK(loc.typ) || loc.typ === Terrain.AIR) continue
      // its own square unless blessed, the others unless cursed
      if (x === mx && y === my ? sobj.blessed : sobj.cursed) continue
      dropBoulderOnMonster(g, x, y, confused)
    }
  }
  // and on the hero, if next to it
  if (!sobj.cursed && Math.max(Math.abs(mx - g.heroPos.x), Math.abs(my - g.heroPos.y)) === 1) dropBoulderOnPlayer(g, confused, true)
  g.updateVision()
}
