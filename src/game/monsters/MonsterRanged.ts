// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Monsters at a distance and monsters using items - ports of NetHack 3.6.7:
 *   mthrowu.c  thrwmu() / m_throw() / monmulti() / drop_throw(),
 *              spitmu(), breamu(), linedup()
 *   mhitu.c    gazemu()
 *   mcastu.c   buzzmu() (ray spells at range)
 *   zap.c      buzz() (rays from monsters: breath, wands), zap_hit(), zhitu()
 *   muse.c     find_defensive()/use_defensive(), find_offensive()/
 *              use_offensive(), find_misc()/use_misc()
 *   potion.c   potionhit() / potionbreathe() for potions thrown at the hero
 */

import type { GameEngine } from '../GameEngine'
import { hcolor, rndmonnam } from '../Hallucination'
import type { GameMonster } from '../../types/gameMonster'
import { MonsterAIState, MonsterDisposition } from '../../types/gameMonster'
import type { MonsterAttack } from '../../types/monsters'
import { MonsterAttackType as AT, DamageType as AD, MonsterResistance, MonsterFlags1 } from '../../data/generated/nethackConstants'
import { Terrain, IS_ROCK, TrapType, type Point, type Trap } from '../world/Level'
import { ObjectClass } from '../../types/objects'
import { EquipmentSlot } from '../../types/inventory'
import { ObjectType, objDef, xname, type ItemInstance } from '../items/Items'
import { MONSTER_LIST } from '../../data/monsters'
import { monsterManager } from '../../systems/monsterManager'
import { dmgval, isUndead, hatesSilver, bigmonst } from '../combat/Combat'
import { ArmorType, ObjectMaterial } from '../../types/objects'
import { monsterScrollOfEarth } from '../magic/Regions'
import { burnarmor } from '../items/Erode'
import { animMissile, animBeam } from '../Anim'
import { DungeonNum } from '../world/Dungeon'
import { makemon } from './MonsterGen'
import { selectRwep, wieldedWeapon, monWieldItem, mpickstuff, isAnimal, mindless, nohands, launcherFor, wornIn, strongmonst, mpickobj } from './MonsterItems'
import { thitu, wakeNearby, shipObject, mintrap } from '../actions/TrapActions'
import { explode } from '../magic/Zap'
import { shadeMiss } from './MonFight'
import { zapOverFloor } from '../magic/ZapFloor'
import { waterDamage, ER as WER } from '../actions/Fountains'
import { isFlammable } from '../items/Items'
import { rayDestroys, bottleOccupant } from '../actions/ItemActions'
import { canDigDown } from '../world/MakeLevel'

const O = ObjectType
const BOLT_LIM = 8
const HUMAN = MONSTER_LIST.find(m => m.name === 'human')!

const distmin = (x0: number, y0: number, x1: number, y1: number) => Math.max(Math.abs(x0 - x1), Math.abs(y0 - y1))
const sgn = (n: number) => (n > 0 ? 1 : n < 0 ? -1 : 0)

/** mthrowu.c linedup(): the monster can shoot along a line at the hero */
export function linedUp(g: GameEngine, mon: GameMonster): { dx: number; dy: number } | null {
  const tbx = g.heroPos.x - mon.position.x
  const tby = g.heroPos.y - mon.position.y
  if (!tbx && !tby) return null
  if ((!tbx || !tby || Math.abs(tbx) === Math.abs(tby)) && distmin(tbx, tby, 0, 0) < BOLT_LIM) {
    if (g.clearPath(mon.position.x, mon.position.y, g.heroPos.x, g.heroPos.y)) return { dx: sgn(tbx), dy: sgn(tby) }
  }
  return null
}

/* ------------------------------------------------------------------ */
/* rays (zap.c buzz)                                                   */
/* ------------------------------------------------------------------ */

/** ray kinds: 0 magic missile, 1 fire, 2 cold, 3 sleep, 4 death/disintegration, 5 lightning, 6 poison gas, 7 acid */
const FLASH = ['magic missile', 'bolt of fire', 'bolt of cold', 'sleep ray', 'death ray', 'bolt of lightning', 'blast of poison gas', 'blast of acid']
const BREATH = ['fragments', 'fire', 'frost', 'sleep gas', 'a disintegration blast', 'lightning', 'poison gas', 'acid']

/** zap.c zap_hit() */
function zapHit(g: GameEngine, ac: number): boolean {
  const chance = g.rng.rn2(20)
  if (!chance) return g.rng.rnd(10) < ac
  const acv = ac >= 0 ? ac : -g.rng.rnd(-ac)
  return 3 - chance < acv
}

const resists = (m: GameMonster, r: number) => (m.monsterClass.resistances & r) !== 0

/**
 * zap.c buzz() for rays that start at a monster: kind 0..7, breath=true for
 * breath weapons (death becomes disintegration).
 */
export function buzz(g: GameEngine, kind: number, nd: number, sx: number, sy: number, dxIn: number, dyIn: number, breath: boolean, source: GameMonster | null, spell = false): void {
  const L = g.level
  let dx = dxIn
  let dy = dyIn
  const name = breath ? (kind === 4 ? 'disintegration blast' : `blast of ${BREATH[kind]}`) : FLASH[kind]
  let range = g.rng.rn1(7, 7)
  let x = sx
  let y = sy
  const hitMons = new Set<string>()
  let heroHit = false
  const beam: Array<{ x: number; y: number; dx: number; dy: number }> = []
  while (range-- > 0 && !g.isGameOver()) {
    const nx = x + dx
    const ny = y + dy
    if (!L.isOk(nx, ny) || IS_ROCK(L.at(nx, ny).typ)) {
      animBeam(g, beam.splice(0), kind)
      if (g.cansee(x, y)) g.pline(`The ${name} bounces!`)
      dx = -dx
      dy = -dy
      continue
    }
    x = nx
    y = ny
    beam.push({ x, y, dx, dy })
    range += zapOverFloor(g, x, y, kind, breath ? 'breath' : spell ? 'spell' : 'wand', false)
    if (monsterManager.getMonsterAt(x, y, L.key) || (x === g.heroPos.x && y === g.heroPos.y)) animBeam(g, beam.splice(0), kind)
    const mon = monsterManager.getMonsterAt(x, y, L.key)
    if (mon && mon !== source && !hitMons.has(mon.id)) {
      if (zapHit(g, mon.currentAC)) {
        hitMons.add(mon.id)
        rayHitsMonster(g, mon, kind, nd, name, breath)
        range -= 2
      } else if (g.canSeeMonster(mon)) g.pline(`The ${name} misses ${g.monName(mon)}.`)
    }
    if (x === g.heroPos.x && y === g.heroPos.y && !heroHit) {
      if (zapHit(g, g.heroAC())) {
        heroHit = true
        if (g.hasIntrinsic('reflection')) {
          g.pline(`But it reflects from your ${g.w.hero.inv.getEquipped(EquipmentSlot.SHIELD)?.otyp === O.SHIELD_OF_REFLECTION ? 'shield' : 'amulet'}!`)
          dx = -dx
          dy = -dy
        } else {
          g.pline(`The ${name} hits you!`)
          rayHitsHero(g, kind, nd, name, breath, source, spell)
        }
        range -= 2
      } else g.pline(`The ${name} whizzes by you!`)
    }
  }
  animBeam(g, beam, kind)
}

function rayHitsHero(g: GameEngine, kind: number, nd: number, name: string, breath: boolean, source: GameMonster | null, spell: boolean): void {
  const h = g.w.hero
  // zhitu(): Half_spell_damage for monster spells
  const half = (n: number) => spell && g.hasIntrinsic('half_spell_damage') ? Math.floor((n + 1) / 2) : n
  const killer = source ? `${name}` : name
  switch (kind) {
    case 0:
      if (g.hasIntrinsic('magic_resistance')) g.pline('But it reflects from your armor... the missiles bounce off!')
      else g.losehp(half(g.rng.dice(nd, 6)), 'magic missile', 'killed by a')
      break
    case 1:
      if (g.hasIntrinsic('fire_resistance')) {
        g.pline("You don't feel hot!")
        g.ugolemeffects(AD.AD_FIRE, g.rng.dice(nd, 6))
      } else g.losehp(half(g.rng.dice(nd, 6)), killer, 'killed by a')
      g.burnAwaySlime()
      burnarmor(g, 'hero')
      rayDestroys(g, AD.AD_FIRE)
      break
    case 2:
      if (g.hasIntrinsic('cold_resistance')) g.pline("You don't feel cold.")
      else g.losehp(half(g.rng.dice(nd, 6)), killer, 'killed by a')
      rayDestroys(g, AD.AD_COLD)
      break
    case 3:
      if (g.hasIntrinsic('sleep_resistance')) g.pline("You don't feel sleepy.")
      else g.makeHelpless(g.rng.dice(nd, 25), 'sleeping', 'You wake up.')
      break
    case 4:
      if (breath) {
        const shield = h.inv.getEquipped(EquipmentSlot.SHIELD)
        if (g.hasIntrinsic('disint_resistance')) g.pline('You are not disintegrated.')
        else if (shield) {
          g.pline(`Your ${xname(shield, g.w.knowledge)} crumbles away!`)
          h.inv.removeItem(shield)
        } else {
          g.pline('You are disintegrated!')
          g.done('died', `disintegrated by a ${name}`)
        }
      } else if (g.hasIntrinsic('magic_resistance') || isUndeadHero(g)) g.pline('You seem unaffected.')
      else g.done('died', `killed by a ${name}`)
      break
    case 5:
      if (g.hasIntrinsic('shock_resistance')) {
        g.pline("You aren't affected.")
        g.ugolemeffects(AD.AD_ELEC, g.rng.dice(nd, 6))
      } else g.losehp(half(g.rng.dice(nd, 6)), killer, 'killed by a')
      rayDestroys(g, AD.AD_ELEC)
      if (!h.timeouts.blind && !g.rng.rn2(3)) {
        g.pline('You are blinded by the flash!')
        h.timeouts.blind += g.rng.rnd(50)
      }
      break
    case 6:
      g.poisoned('blast', 'dexterity', 'poisoned blast', 15)
      break
    case 7:
      if (g.hasIntrinsic('acid_resistance')) g.pline('You seem unaffected.')
      else {
        g.pline('The acid burns!')
        g.losehp(half(g.rng.dice(nd, 6)), killer, 'killed by a')
      }
      break
  }
}

const isUndeadHero = (_g: GameEngine) => false

function rayHitsMonster(g: GameEngine, mon: GameMonster, kind: number, nd: number, name: string, breath: boolean): void {
  const seen = g.canSeeMonster(mon)
  let dmg = 0
  switch (kind) {
    case 0: if (mon.monsterClass.magicResistance < 50) dmg = g.rng.dice(nd, 6); break
    case 1:
      if (!resists(mon, MonsterResistance.MR_FIRE)) dmg = g.rng.dice(nd, 6)
      burnarmor(g, mon)
      break
    case 2: if (!resists(mon, MonsterResistance.MR_COLD)) dmg = g.rng.dice(nd, 6); break
    case 3:
      if (!resists(mon, MonsterResistance.MR_SLEEP)) mon.frozenTimer = (mon.frozenTimer ?? 0) + g.rng.dice(nd, 25)
      if (seen) g.pline(`The ${name} hits ${g.monName(mon)}.`)
      return
    case 4:
      if (breath ? resists(mon, MonsterResistance.MR_DISINT) : isUndead(mon.monsterClass) || mon.monsterClass.symbol === '&') {
        if (seen) g.pline(`${g.monName(mon, true)} seems unaffected.`)
        return
      }
      dmg = mon.currentHP + 1
      break
    case 5: if (!resists(mon, MonsterResistance.MR_ELEC)) dmg = g.rng.dice(nd, 6); break
    case 6: if (!resists(mon, MonsterResistance.MR_POISON)) dmg = g.rng.dice(nd, 6); break
    case 7: if (!resists(mon, MonsterResistance.MR_ACID)) dmg = g.rng.dice(nd, 6); break
  }
  if (seen) g.pline(`The ${name} ${dmg ? 'hits' : 'misses'} ${g.monName(mon)}${dmg ? '!' : '.'}`)
  if (!dmg) return
  mon.currentHP -= dmg
  if (mon.aiState === MonsterAIState.SLEEPING) mon.aiState = MonsterAIState.WANDERING
  if (mon.currentHP <= 0) {
    if (seen) g.pline(`${g.monName(mon, true)} is ${kind === 4 && breath ? 'disintegrated' : 'killed'}!`)
    g.killMonster(mon, false)
  }
}

/* ------------------------------------------------------------------ */
/* missiles (mthrowu.c)                                                */
/* ------------------------------------------------------------------ */

/** mthrowu.c monmulti() */
function monmulti(g: GameEngine, mon: GameMonster, otmp: ItemInstance, launcher: ItemInstance | undefined): number {
  let multishot = 1
  const isAmmo = !!launcher
  if (otmp.quan > 1 && (isAmmo || objDef(otmp.otyp).objectClass === ObjectClass.WEAPON_CLASS) && !mon.confusedTimer) {
    const m = mon.monsterClass
    if (m.flags2 & 0x00000800 /* M2_PRINCE */) multishot += 2
    else if (m.flags2 & 0x00000400 /* M2_LORD */) multishot++
    if (otmp.otyp === O.ELVEN_ARROW && !otmp.cursed) multishot++
    if (launcher && launcher.otyp === O.ELVEN_BOW && !launcher.cursed) multishot++
    if (launcher && launcher.spe > 1) multishot += Math.round(launcher.spe / 3)
    multishot = g.rng.rnd(multishot)
    const nm = m.name
    if ((nm.includes('elf') || nm === 'Elvenking') && otmp.otyp === O.ELVEN_ARROW && launcher?.otyp === O.ELVEN_BOW) multishot++
    if (m.symbol === 'o' && otmp.otyp === O.ORCISH_ARROW && launcher?.otyp === O.ORCISH_BOW) multishot++
    if (m.symbol === 'G' && otmp.otyp === O.CROSSBOW_BOLT && launcher?.otyp === O.CROSSBOW) multishot++
  }
  return Math.max(1, Math.min(multishot, otmp.quan))
}

/** take one object off a monster's stack */
function splitOne(mon: GameMonster, obj: ItemInstance, g: GameEngine): ItemInstance {
  if (obj.quan > 1) {
    obj.quan--
    return { ...obj, quan: 1, oid: g.newObject(O.ROCK, false).oid, otyp: obj.otyp }
  }
  mon.minvent = (mon.minvent ?? []).filter(o => o !== obj)
  if (mon.mwOid === obj.oid) mon.mwOid = undefined
  return obj
}

/** trap.c lava_damage(): true if the object burns up */
function lavaDamage(g: GameEngine, obj: ItemInstance, x: number, y: number): boolean {
  const c = objDef(obj.otyp).objectClass
  if (obj.erodeproof || obj.oartifact || obj.otyp === O.SCR_FIRE || obj.otyp === O.SPE_FIREBALL) return false
  if (!(isFlammable(obj.otyp) || c === ObjectClass.POTION_CLASS || c === ObjectClass.SCROLL_CLASS || c === ObjectClass.SPBOOK_CLASS)) return false
  if (g.cansee(x, y)) g.pline(`The ${xname(obj, g.w.knowledge)} ${obj.quan > 1 ? 'burn' : 'burns'} up!`)
  return true
}

/** do.c flooreffects() for a missile landing in water or lava; true if it is gone */
function missileFloorEffects(g: GameEngine, obj: ItemInstance, x: number, y: number): boolean {
  const L = g.level
  if (L.isLavaAt(x, y)) return lavaDamage(g, obj, x, y)
  if (L.isPoolAt(x, y)) return waterDamage(g, obj, false) === WER.DESTROYED
  return false
}

/** mthrowu.c drop_throw(): what is left of a missile lands; true if it is gone */
function dropThrow(g: GameEngine, obj: ItemInstance, ohit: boolean, x: number, y: number): boolean {
  const def = objDef(obj.otyp)
  let create: boolean
  if (obj.otyp === O.CREAM_PIE || def.objectClass === ObjectClass.VENOM_CLASS || (ohit && obj.otyp === O.EGG)) create = false
  else if (ohit && (obj.otyp === O.ROCK || (def.objectClass === ObjectClass.WEAPON_CLASS && (def.skill ?? 0) < 0))) create = !g.rng.rn2(3)
  else create = true
  if (def.objectClass === ObjectClass.POTION_CLASS) create = false
  const L = g.level
  if (!create || !L.isOk(x, y)) return true
  // a monster trapped in a pit there gets in the way
  const mtmp = monsterManager.getMonsterAt(x, y, L.key)
  const t = L.trapAt(x, y)
  if (mtmp?.mtrapped && t && (t.ttyp === TrapType.PIT || t.ttyp === TrapType.SPIKED_PIT)) return true
  if (shipObject(g, obj, x, y)) return true
  if (missileFloorEffects(g, obj, x, y)) return true
  L.placeObject(obj, x, y)
  return false
}

/** zap.c resist(mon, POTION_CLASS) */
const resistPotion = (g: GameEngine, mon: GameMonster) => g.rng.rn2(100 + 6 - Math.max(1, Math.min(50, mon.level))) < mon.monsterClass.magicResistance

/** potion.c potionhit() for a monster struck by a thrown potion */
function potionhitMon(g: GameEngine, obj: ItemInstance, mon: GameMonster): void {
  const m = mon.monsterClass
  const seen = g.canSeeMonster(mon)
  const Mon = () => g.monName(mon, true)
  const silent = m.sound === 0
  if (g.cansee(mon.position.x, mon.position.y)) g.pline(`The bottle crashes on ${g.monName(mon)} and breaks into shards.`)
  else g.pline('You hear something shatter!')
  if (g.rng.rn2(5) && mon.currentHP > 1) mon.currentHP--
  if (mon.aiState === MonsterAIState.SLEEPING) mon.aiState = MonsterAIState.WANDERING
  const heal = () => {
    if (mon.currentHP < mon.maxHP) {
      mon.currentHP = mon.maxHP
      if (seen) g.pline(`${Mon()} looks sound and hale again.`)
    }
  }
  const ill = () => {
    if (mon.maxHP > 3 && !resistPotion(g, mon)) mon.maxHP = Math.floor(mon.maxHP / 2)
    if (mon.currentHP > 2 && !resistPotion(g, mon)) mon.currentHP = Math.floor(mon.currentHP / 2)
    mon.currentHP = Math.min(mon.currentHP, mon.maxHP)
    if (seen) g.pline(`${Mon()} looks rather ill.`)
  }
  switch (obj.otyp) {
    case O.POT_WATER:
      if (isUndead(m) || (m.flags2 & 0x00000100 /* M2_DEMON */) || (m.flags2 & 0x00000004 /* M2_WERE */)) {
        if (obj.blessed) {
          g.pline(`${Mon()} ${silent ? 'writhes' : 'shrieks'}!`)
          mon.currentHP -= g.rng.dice(2, 6)
          if (mon.currentHP <= 0) {
            if (seen) g.pline(`${Mon()} is killed!`)
            g.killMonster(mon, false)
          }
        } else if (obj.cursed) {
          if (seen) g.pline(`${Mon()} looks healthier.`)
          mon.currentHP = Math.min(mon.maxHP, mon.currentHP + g.rng.dice(2, 6))
        }
      }
      break
    case O.POT_HEALING:
    case O.POT_EXTRA_HEALING:
    case O.POT_FULL_HEALING:
      if (m.name === 'Pestilence') ill()
      else heal()
      break
    case O.POT_RESTORE_ABILITY:
    case O.POT_GAIN_ABILITY:
      heal()
      break
    case O.POT_SICKNESS:
      if (m.name === 'Pestilence') heal()
      else if (m.attacks.some(a => a.damageType === AD.AD_DISE || a.damageType === AD.AD_PEST) || resists(mon, MonsterResistance.MR_POISON)) {
        if (seen) g.pline(`${Mon()} looks unharmed.`)
      } else ill()
      break
    case O.POT_CONFUSION:
    case O.POT_BOOZE:
      if (!resistPotion(g, mon)) mon.confusedTimer = Math.max(mon.confusedTimer ?? 0, 1)
      break
    case O.POT_INVISIBILITY:
      mon.minvis = true
      break
    case O.POT_SLEEPING:
      if (!resists(mon, MonsterResistance.MR_SLEEP) && !resistPotion(g, mon)) {
        mon.frozenTimer = Math.max(mon.frozenTimer ?? 0, g.rng.rnd(12))
        g.pline(`${Mon()} falls asleep.`)
      }
      break
    case O.POT_PARALYSIS:
      if (!mon.frozenTimer) mon.frozenTimer = g.rng.rnd(25)
      break
    case O.POT_SPEED:
      if (mon.mspeedBonus !== 1) mon.mspeedBonus = ((mon.mspeedBonus ?? 0) + 1) as 0 | 1
      break
    case O.POT_BLINDNESS:
      if (!(m.flags1 & MonsterFlags1.M1_NOEYES)) {
        const btmp = 64 + g.rng.rn2(32) + g.rng.rn2(32) * (resistPotion(g, mon) ? 0 : 1) + (mon.mblindedTimer ?? 0)
        mon.mblindedTimer = Math.min(btmp, 127)
        mon.mcansee = false
      }
      break
    case O.POT_ACID:
      if (!resists(mon, MonsterResistance.MR_ACID) && !resistPotion(g, mon)) {
        g.pline(`${Mon()} ${silent ? 'writhes' : 'shrieks'} in pain!`)
        mon.currentHP -= g.rng.dice(obj.cursed ? 2 : 1, obj.blessed ? 5 : 10)
        if (mon.currentHP <= 0) {
          if (seen) g.pline(`${Mon()} is killed!`)
          g.killMonster(mon, false)
        }
      }
      break
  }
}

/** mthrowu.c ohitmon(): a missile meets a monster in its path; true if the missile stops */
function ohitmon(g: GameEngine, mon: GameMonster, otmp: ItemInstance, range: number, archer: GameMonster | null, x: number, y: number): boolean {
  const vis = g.cansee(x, y)
  const m = mon.monsterClass
  const oname = () => {
    const n = xname({ ...otmp, quan: 1 }, g.w.knowledge)
    return `the ${n}`
  }
  const Oname = () => { const s = oname(); return s[0].toUpperCase() + s.slice(1) }
  let tmp = 5 + mon.currentAC
  if (archer && archer.level > 5) tmp += archer.level - 5
  if (tmp < g.rng.rnd(20)) {
    if (vis) g.pline(`${Oname()} misses ${g.monName(mon)}.`)
    if (!range) {
      dropThrow(g, otmp, false, mon.position.x, mon.position.y)
      return true
    }
    return false
  }
  if (objDef(otmp.otyp).objectClass === ObjectClass.POTION_CLASS) {
    potionhitMon(g, otmp, mon)
    return true
  }
  let damage = dmgval(g.rng, otmp, m)
  if (otmp.otyp === O.ACID_VENOM && resists(mon, MonsterResistance.MR_ACID)) damage = 0
  if (mon.aiState === MonsterAIState.SLEEPING) mon.aiState = MonsterAIState.WANDERING
  const isEgg = otmp.otyp === O.EGG
  if (vis) {
    if (isEgg) g.pline(`Splat!  ${g.monName(mon, true)} is hit with ${otmp.known && otmp.corpsenm !== undefined ? (/^[aeiou]/i.test(MONSTER_LIST[otmp.corpsenm].name) ? 'an ' : 'a ') + MONSTER_LIST[otmp.corpsenm].name : 'an'} egg!`)
    else g.pline(`${Oname()} hits ${g.monName(mon)}${damage > 6 ? '!' : '.'}`)
  }
  if (otmp.opoisoned && objDef(otmp.otyp).objectClass === ObjectClass.WEAPON_CLASS) {
    if (resists(mon, MonsterResistance.MR_POISON)) {
      if (vis) g.pline(`The poison doesn't seem to affect ${g.monName(mon)}.`)
    } else if (g.rng.rn2(30)) damage += g.rng.rnd(6)
    else {
      if (vis) g.pline('The poison was deadly...')
      damage = mon.currentHP
    }
  }
  if (objDef(otmp.otyp).material === ObjectMaterial.SILVER && hatesSilver(m) && vis) {
    const flesh = m.symbol !== ' ' && !(m.flags1 & MonsterFlags1.M1_AMORPHOUS)
    g.pline(`The silver sears ${g.monName(mon)}${flesh ? "'s flesh" : ''}!`)
  }
  if (otmp.otyp === O.ACID_VENOM && g.cansee(mon.position.x, mon.position.y)) {
    if (resists(mon, MonsterResistance.MR_ACID)) { if (vis) g.pline(`${g.monName(mon, true)} is unaffected.`) }
    else if (vis) g.pline(`The acid burns ${g.monName(mon)}!`)
  }
  if (isEgg && otmp.corpsenm !== undefined && /^c(ock|hick)atrice$/.test(MONSTER_LIST[otmp.corpsenm].name)) {
    if (!resists(mon, MonsterResistance.MR_STONE)) {
      if (!munstone(g, mon)) {
        // minstapetrify()
        if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} turns to stone!`)
        const statue = g.newObject(O.STATUE, false)
        statue.corpsenm = mon.mndx
        const { x: sx, y: sy } = mon.position
        g.killMonster(mon, false, true)
        g.level.placeObject(statue, sx, sy)
        return true
      }
    } else damage = 0
  }
  if (mon.currentHP > 0) {
    mon.currentHP -= damage
    if (mon.currentHP <= 0) {
      if (vis) g.pline(`${g.monName(mon, true)} is ${(m.flags2 & 0x00000002 /* M2_UNDEAD */) || m.symbol === "'" || !g.canSpotMonster(mon) ? 'destroyed' : 'killed'}!`)
      g.killMonster(mon, false)
      return dropThrow(g, otmp, true, x, y) || true
    }
    if (mon.mtame && archer && archer.disposition === MonsterDisposition.HOSTILE) mon.aiState = MonsterAIState.WANDERING
  }
  // blinding venom and cream pies
  if (mon.currentHP > 0 && (otmp.otyp === O.CREAM_PIE || otmp.otyp === O.BLINDING_VENOM) && !(m.flags1 & MonsterFlags1.M1_NOEYES)) {
    if (vis && mon.mcansee !== false) g.pline(`${g.monName(mon, true)} is blinded by ${oname()}.`)
    mon.mcansee = false
    mon.mblindedTimer = Math.min(127, (mon.mblindedTimer ?? 0) + g.rng.rnd(25) + 20)
  }
  dropThrow(g, otmp, true, x, y)
  return true
}

/** mhitu.c can_blnd() for a missile in the hero's face */
function canBlindHero(g: GameEngine, otyp: number): boolean {
  const h = g.w.hero
  if (g.hasIntrinsic('blind_resistance')) return false
  const blindf = h.blindfolded !== undefined ? h.inv.findById(h.blindfolded) : undefined
  // a blindfold or towel keeps the pie off your eyes; anything over them stops venom
  if (otyp === O.CREAM_PIE) return !blindf || blindf.otyp === O.LENSES
  if (blindf || (h.ucreamed ?? 0) > 0) return false
  const helm = h.inv.getEquipped(EquipmentSlot.HELMET)
  return !(helm && g.w.knowledge.appearance(helm.otyp) === 'visored helmet')
}

/** mthrowu.c m_throw(): one missile flying from (x,y) */
export function mThrow(g: GameEngine, mon: GameMonster, x0: number, y0: number, dxIn: number, dyIn: number, rangeIn: number, single: ItemInstance, multishot = 1): void {
  const L = g.level
  const h = g.w.hero
  let dx = dxIn
  let dy = dyIn
  let range = rangeIn
  let x = x0
  let y = y0
  let mesgGiven = false
  let blindinc = 0
  if ((single.cursed) && (dx || dy) && !g.rng.rn2(7)) {
    if (g.canSeeMonster(mon)) g.pline(launcherFor(mon, single) ? `${g.monName(mon, true)} misfires!` : `The ${xname(single, g.w.knowledge)} slips as ${g.monName(mon)} throws it!`)
    dx = g.rng.rn2(3) - 1
    dy = g.rng.rn2(3) - 1
    if (!dx && !dy) {
      dropThrow(g, single, false, x, y)
      return
    }
  }
  const sname = () => xname({ ...single, quan: 1 }, g.w.knowledge)
  const onm = () => {
    const n = sname()
    return `${/^[aeiou]/i.test(n) ? 'an' : 'a'} ${n}`
  }
  const path: Array<{ x: number; y: number }> = []
  let landed = false
  while (range-- > 0) {
    const nx = x + dx
    const ny = y + dy
    if (!L.isOk(nx, ny) || !L.isPassable(nx, ny) || L.at(nx, ny).typ === Terrain.IRONBARS) { range = 0; break }
    x = nx
    y = ny
    path.push({ x, y })
    if (monsterManager.getMonsterAt(x, y, L.key) || (x === g.heroPos.x && y === g.heroPos.y)) animMissile(g, path.splice(0), single)
    let target = monsterManager.getMonsterAt(x, y, L.key)
    // mthrowu.c: a shade lets the missile pass harmlessly through
    if (target && target !== mon && shadeMiss(g, g.monName(mon, true), target, single, true, true)) target = undefined
    if (target && target !== mon && !(x === g.heroPos.x && y === g.heroPos.y)) {
      if (ohitmon(g, target, single, range, mon, x, y)) { landed = true; break }
    } else if (x === g.heroPos.x && y === g.heroPos.y) {
      g.stopOccupation()
      if (objDef(single.otyp).objectClass === ObjectClass.POTION_CLASS) {
        potionhit(g, single, mon)
        return
      }
      const oldumort = h.umortality ?? 0
      let hitu: boolean
      if (single.otyp === O.EGG || single.otyp === O.CREAM_PIE || single.otyp === O.BLINDING_VENOM) {
        hitu = thitu(g, 8, 0, single.otyp === O.BLINDING_VENOM ? 'blinding venom' : onm(), single.otyp === O.BLINDING_VENOM ? 'venom' : sname(), single)
      } else {
        let dam = dmgval(g.rng, single, HUMAN)
        let hitv = 3 - distmin(g.heroPos.x, g.heroPos.y, mon.position.x, mon.position.y)
        if (hitv < -4) hitv = -4
        const elf = mon.monsterClass.name.includes('elf') || mon.monsterClass.name === 'Elvenking'
        if (elf && (objDef(single.otyp).skill ?? 0) === -21 /* P_BOW */) {
          hitv++
          if (wieldedWeapon(mon)?.otyp === O.ELVEN_BOW) hitv++
          if (single.otyp === O.ELVEN_ARROW) dam++
        }
        if (bigmonst(g.heroForm() ?? HUMAN)) hitv++
        hitv += 8 + single.spe
        if (dam < 1) dam = 1
        hitu = thitu(g, hitv, dam, single.otyp === O.ACID_VENOM ? 'a splash of venom' : onm(), single.otyp === O.ACID_VENOM ? 'splash of venom' : sname(), single)
      }
      if (!hitu) mesgGiven = true
      if (hitu && single.opoisoned && objDef(single.otyp).objectClass === ObjectClass.WEAPON_CLASS && !g.isGameOver()) {
        // if the damage triggered life saving, poison only weakens
        g.poisoned(sname(), 'strength', sname(), (h.umortality ?? 0) > oldumort ? 0 : 10)
      }
      if (hitu && (single.otyp === O.CREAM_PIE || single.otyp === O.BLINDING_VENOM) && canBlindHero(g, single.otyp)) {
        blindinc = g.rng.rnd(25)
        if (single.otyp === O.CREAM_PIE) g.pline(!g.heroBlind() ? "Yecch!  You've been creamed." : "There's something sticky all over your face.")
        else g.pline(!g.heroBlind() ? 'The venom blinds you.' : 'Your eyes sting.')
      }
      if (hitu && single.otyp === O.EGG && single.corpsenm !== undefined && /^c(ock|hick)atrice$/.test(MONSTER_LIST[single.corpsenm].name)) {
        g.startStoning(`${/^[aeiou]/i.test(MONSTER_LIST[single.corpsenm].name) ? 'an' : 'a'} ${MONSTER_LIST[single.corpsenm].name} egg`)
      }
      if (hitu) {
        dropThrow(g, single, true, x, y)
        landed = true
        break
      }
    }
  }
  if (!landed) {
    // reached the end of its path
    if (path.length) animMissile(g, path.splice(0), single)
    if (multishot > 1 && (!mesgGiven || x !== g.heroPos.x || y !== g.heroPos.y) && (g.cansee(x, y) || g.canSeeMonster(mon))) {
      g.pline(`The ${sname()} misses.`)
    }
    dropThrow(g, single, false, x, y)
  }
  if (blindinc) {
    h.ucreamed = (h.ucreamed ?? 0) + blindinc
    h.timeouts.blind += blindinc
  }
  g.updateVision()
}

/** weapon.c pwep[]: the polearms (and lance) a monster may thrust with, best first */
const PWEP = [O.HALBERD, O.BARDICHE, O.SPETUM, O.BILL_GUISARME, O.VOULGE, O.RANSEUR, O.GUISARME, O.GLAIVE, O.LUCERN_HAMMER, O.BEC_DE_CORBIN, O.FAUCHARD, O.PARTISAN, O.LANCE]
const POLE_LIM = 5

/**
 * select_rwep() + thrwmu(), is_pole: a monster with a polearm thrusts it at the
 * hero up to two squares away; null if it has no polearm it can use from here
 */
function polearmThrust(g: GameEngine, mon: GameMonster): boolean | null {
  const { x, y } = mon.position
  const { x: hx, y: hy } = g.heroPos
  if ((x - hx) ** 2 + (y - hy) ** 2 > POLE_LIM || !g.clearPath(x, y, hx, hy)) return null
  const inv = mon.minvent ?? []
  const shield = wornIn(mon, ArmorType.ARM_SHIELD)
  const strong = strongmonst(mon.monsterClass)
  let pole: ItemInstance | undefined
  for (const otyp of PWEP) {
    const big = !!objDef(otyp).big
    if ((strong || !big) && !(shield && big)) pole = inv.find(o => o.otyp === otyp)
    if (pole) break
  }
  if (!pole) return null
  const wielded = wieldedWeapon(mon)
  if (wielded !== pole) {
    // wielding it takes the turn
    if (wielded?.cursed) return null
    mon.mwOid = pole.oid
    if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} wields ${g.itemName({ ...pole, quan: 1 })}!`)
    return true
  }
  const what = g.itemName({ ...pole, quan: 1 })
  if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} thrusts ${what}.`)
  const dam = Math.max(1, dmgval(g.rng, pole, g.heroForm() ?? HUMAN))
  let hitv = 3 - distmin(hx, hy, x, y)
  if (hitv < -4) hitv = -4
  if (bigmonst(g.heroForm() ?? HUMAN)) hitv++
  hitv += 8 + pole.spe
  thitu(g, hitv, dam, what.replace(/^(a|an) /, 'the '), xname({ ...pole, quan: 1 }, g.w.knowledge))
  g.stopOccupation()
  return true
}

/** mthrowu.c thrwmu(): throw or fire something at the hero; true if it acted */
function thrwmu(g: GameEngine, mon: GameMonster): boolean {
  const choice = selectRwep(mon)
  if (!choice || ![O.EGG, O.CREAM_PIE, O.BOULDER].includes(choice.missile.otyp)) {
    const thrust = polearmThrust(g, mon)
    if (thrust !== null) return thrust
  }
  if (!choice) return false
  const line = linedUp(g, mon)
  if (!line) return false
  const { x, y } = mon.position
  // the hero is running away: give chase instead, unless getting too far
  const d = distmin(x, y, g.heroPos.x, g.heroPos.y)
  const prev = g.w.track[1]
  const retreating = prev && distmin(x, y, prev.x, prev.y) < d
  if (retreating && g.rng.rn2(BOLT_LIM - d)) return false
  const { missile, launcher } = choice
  if (launcher && wieldedWeapon(mon) !== launcher) {
    // must wield the launcher first (a turn)
    if (launcher.cursed && wieldedWeapon(mon)?.cursed) return false
    mon.mwOid = launcher.oid
    if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} wields ${g.itemName({ ...launcher, quan: 1 })}!`)
    return true
  }
  const n = monmulti(g, mon, missile, launcher)
  const what = xname({ ...missile, quan: n }, g.w.knowledge)
  if (g.canSeeMonster(mon)) {
    const verb = launcher ? 'shoots' : 'throws'
    g.pline(`${g.monName(mon, true)} ${verb} ${n > 1 ? `${n} ${what}` : /^[aeiou]/i.test(what) ? `an ${what}` : `a ${what}`}!`)
  } else g.pline('You hear something being thrown.')
  const range = missile.otyp === O.BOULDER ? 20 : BOLT_LIM
  for (let i = 0; i < n && !g.isGameOver(); i++) {
    if (!missile.quan) break
    const single = splitOne(mon, missile, g)
    mThrow(g, mon, x, y, line.dx, line.dy, range, single, n)
  }
  return true
}

/** mthrowu.c spitmu() */
function spitmu(g: GameEngine, mon: GameMonster, mattk: MonsterAttack): boolean {
  if (mon.mcan) {
    g.pline(`A dry rattle comes from ${g.monName(mon)}'s throat.`)
    return false
  }
  const line = linedUp(g, mon)
  if (!line) return false
  const d = distmin(mon.position.x, mon.position.y, g.heroPos.x, g.heroPos.y)
  if (g.rng.rn2(BOLT_LIM - d)) return false
  const venom = g.newObject(mattk.damageType === AD.AD_ACID ? O.ACID_VENOM : O.BLINDING_VENOM, false)
  if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} spits venom!`)
  mThrow(g, mon, mon.position.x, mon.position.y, line.dx, line.dy, d, venom)
  return true
}

/** mthrowu.c breamu() */
function breamu(g: GameEngine, mon: GameMonster, mattk: MonsterAttack): boolean {
  const line = linedUp(g, mon)
  if (!line) return false
  if (mon.mcan) {
    if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} coughs.`)
    else g.pline('You hear a cough.')
    return false
  }
  if (mon.specUsed || !g.rng.rn2(3)) return false
  let typ = mattk.damageType
  if (typ === AD.AD_RBRE) typ = g.rng.rnd(AD.AD_ACID)
  if (typ < AD.AD_MAGM || typ > AD.AD_ACID) return false
  const kind = typ - 1
  if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} breathes ${BREATH[kind]}!`)
  buzz(g, kind, mattk.diceNumber, mon.position.x, mon.position.y, line.dx, line.dy, true, mon)
  if (!g.rng.rn2(3)) mon.specUsed = 10 + g.rng.rn2(20)
  if (typ === AD.AD_SLEE && !g.hasIntrinsic('sleep_resistance')) mon.specUsed = (mon.specUsed ?? 0) + g.rng.rnd(20)
  return true
}

/** mcastu.c buzzmu(): a spellcaster zaps a ray at a distance */
function buzzmu(g: GameEngine, mon: GameMonster, mattk: MonsterAttack): boolean {
  if (mattk.damageType > AD.AD_ACID || mattk.damageType < AD.AD_MAGM) return false
  if (mon.mcan) {
    if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} points at you, then curses.`)
    return false
  }
  const line = linedUp(g, mon)
  if (!line || !g.rng.rn2(3)) return false
  const kind = mattk.damageType - 1
  if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} zaps you with a ${FLASH[kind]}!`)
  buzz(g, kind, mattk.diceNumber, mon.position.x, mon.position.y, line.dx, line.dy, false, mon, true)
  return true
}

/* ------------------------------------------------------------------ */
/* gazes (mhitu.c gazemu)                                              */
/* ------------------------------------------------------------------ */

export function gazemu(g: GameEngine, mon: GameMonster, mattk: MonsterAttack): boolean {
  const h = g.w.hero
  const seen = g.canSeeMonster(mon) && g.clearPath(mon.position.x, mon.position.y, g.heroPos.x, g.heroPos.y)
  const Mon = g.monName(mon, true)
  if (mon.mcan || !seen) return false
  switch (mattk.damageType) {
    case AD.AD_STON:
      if (g.hasIntrinsic('reflection') && mon.monsterClass.name === 'Medusa') {
        g.pline(`${Mon}'s gaze is reflected by your ${g.w.hero.inv.getEquipped(EquipmentSlot.SHIELD)?.otyp === ObjectType.SHIELD_OF_REFLECTION ? 'shield' : 'amulet'}.`)
        // mon_reflects(): she has her own means of reflection
        if ((mon.minvent ?? []).some(o => o.otyp === ObjectType.SHIELD_OF_REFLECTION || o.otyp === ObjectType.AMULET_OF_REFLECTION)) {
          g.pline(`The gaze is reflected away by ${g.monName(mon)}'s shield!`)
          return true
        }
        if (g.hasIntrinsic('invisible') && !(mon.monsterClass.flags1 & MonsterFlags1.M1_SEE_INVIS)) {
          g.pline(`${Mon} doesn't seem to notice that her gaze was reflected.`)
          return true
        }
        g.pline(`${Mon} is turned to stone!`)
        g.killMonster(mon, true, true)
        const statue = g.newObject(ObjectType.STATUE, false)
        statue.corpsenm = mon.mndx
        g.level.placeObject(statue, mon.position.x, mon.position.y)
        return true
      }
      if (g.hasIntrinsic('stone_resistance')) return false
      g.pline(`You meet ${g.monName(mon)}'s gaze.`)
      g.stopOccupation()
      g.pline('You turn to stone...')
      g.done('stoning', `petrified by ${mon.monsterClass.name}`)
      return true
    case AD.AD_CONF:
      if (!mon.specUsed && g.rng.rn2(5)) {
        const conf = g.rng.dice(3, 4)
        mon.specUsed = (mon.specUsed ?? 0) + conf + g.rng.rn2(6)
        g.pline(h.timeouts.confusion ? 'You are getting more and more confused.' : `${Mon}'s gaze confuses you!`)
        h.timeouts.confusion += conf
        return true
      }
      return false
    case AD.AD_STUN:
      if (!mon.specUsed && g.rng.rn2(5)) {
        const stun = g.rng.dice(2, 6)
        mon.specUsed = (mon.specUsed ?? 0) + stun + g.rng.rn2(6)
        g.pline(`${Mon} stares piercingly at you!`)
        h.timeouts.stun += stun
        return true
      }
      return false
    case AD.AD_BLND:
      if (!h.timeouts.blind && distmin(mon.position.x, mon.position.y, g.heroPos.x, g.heroPos.y) <= BOLT_LIM) {
        const blnd = g.rng.dice(mattk.diceNumber || 1, mattk.diceSides || 1)
        g.pline(`You are blinded by ${g.monName(mon)}'s radiance!`)
        h.timeouts.blind += blnd
        return true
      }
      return false
    case AD.AD_FIRE:
      if (g.rng.rn2(4)) return false
      g.pline(`${Mon} attacks you with a fiery gaze!`)
      if (g.hasIntrinsic('fire_resistance')) g.pline("The fire doesn't feel hot!")
      else g.losehp(g.rng.dice(2, 6), `${mon.monsterClass.name}'s gaze`, 'killed by a')
      return true
    case AD.AD_SLEE:
      if (!mon.specUsed && h.helpless === 0 && !g.rng.rn2(5) && !g.hasIntrinsic('sleep_resistance')) {
        g.pline(`${Mon}'s gaze makes you very sleepy...`)
        g.makeHelpless(g.rng.rnd(10), 'sleeping', 'You wake up.')
        mon.specUsed = (mon.specUsed ?? 0) + g.rng.rnd(10)
        return true
      }
      return false
    case AD.AD_SLOW:
      if (h.timeouts.fast && !g.rng.rn2(4)) {
        h.timeouts.fast = 0
        g.pline('You feel yourself slowing down.')
        return true
      }
      return false
  }
  return false
}

/* ------------------------------------------------------------------ */
/* potions thrown at the hero (potion.c potionhit)                    */
/* ------------------------------------------------------------------ */

function potionhit(g: GameEngine, obj: ItemInstance, mon: GameMonster): void {
  const h = g.w.hero
  g.pline('The bottle crashes on your head and breaks into shards.')
  g.losehp(1, 'thrown potion', 'killed by a')
  if (g.isGameOver()) return
  void mon
  switch (obj.otyp) {
    case O.POT_ACID:
      if (!g.hasIntrinsic('acid_resistance')) {
        g.pline('This burns!')
        g.losehp(g.rng.dice(obj.cursed ? 2 : 1, obj.blessed ? 5 : 10), 'potion of acid', 'killed by a')
      }
      break
  }
  // potionbreathe()
  switch (obj.otyp) {
    case O.POT_PARALYSIS:
      if (!g.hasIntrinsic('free_action')) {
        g.pline('Something seems to be holding you.')
        g.makeHelpless(g.rng.rnd(5), 'frozen by a potion', 'You can move again.')
      } else g.pline('You stiffen momentarily.')
      break
    case O.POT_SLEEPING:
      if (!g.hasIntrinsic('free_action') && !g.hasIntrinsic('sleep_resistance')) {
        g.pline('You yawn.')
        g.makeHelpless(g.rng.rnd(5), 'sleeping', 'You wake up.')
      }
      break
    case O.POT_BLINDNESS:
      if (!h.timeouts.blind) g.pline('It suddenly gets dark.')
      h.timeouts.blind += g.rng.rnd(5)
      break
    case O.POT_CONFUSION:
      if (!h.timeouts.confusion) g.pline('You feel somewhat dizzy.')
      h.timeouts.confusion += g.rng.rnd(5)
      break
  }
  g.updateVision()
}

/* ------------------------------------------------------------------ */
/* muse.c: offensive items                                             */
/* ------------------------------------------------------------------ */

function spendCharge(o: ItemInstance): boolean {
  if (o.spe <= 0) return false
  o.spe--
  return true
}

function mzapmsg(g: GameEngine, mon: GameMonster, o: ItemInstance, self: boolean): void {
  if (!g.canSeeMonster(mon)) g.pline('You hear a distant zap.')
  else g.pline(`${g.monName(mon, true)} zaps ${self ? 'itself with ' : ''}${g.itemName({ ...o, quan: 1 }).replace(/ \(.*\)$/, '')}!`)
  g.w.knowledge.discover(o.otyp)
}

function museCapable(mon: GameMonster): boolean {
  const m = mon.monsterClass
  return !isAnimal(m) && !mindless(m) && !nohands(m)
}

/** muse.c mplayhorn() */
function mplayhorn(g: GameEngine, mon: GameMonster, o: ItemInstance): void {
  if (g.canSeeMonster(mon)) {
    g.pline(`${g.monName(mon, true)} plays ${g.itemName({ ...o, quan: 1 }).replace(/ \(.*\)$/, '')}!`)
    g.w.knowledge.discover(o.otyp)
  } else g.pline('You hear a horn being played.')
  wakeNearby(g, mon.position.x, mon.position.y, mon.level * 20)
}

/** muse.c find_offensive(), MUSE_SCR_EARTH: will it read the scroll of earth at the hero? */
function wantsScrollOfEarth(g: GameEngine, mon: GameMonster, o: ItemInstance): boolean {
  if (o.otyp !== O.SCR_EARTH) return false
  const m = mon.monsterClass
  const helmet = wornIn(mon, ArmorType.ARM_HELM)
  const metal = helmet && objDef(helmet.otyp).material >= ObjectMaterial.IRON && objDef(helmet.otyp).material <= ObjectMaterial.MITHRIL
  const safe = metal || (mon.confusedTimer ?? 0) > 0 ||
    (m.flags1 & (MonsterFlags1.M1_AMORPHOUS | MonsterFlags1.M1_WALLWALK | MonsterFlags1.M1_UNSOLID)) !== 0 || m.symbol === ' ' || !g.rng.rn2(10)
  const L = g.level
  return safe && (mon.position.x - g.heroPos.x) ** 2 + (mon.position.y - g.heroPos.y) ** 2 <= 2 &&
    mon.mcansee !== false && !(m.flags1 & MonsterFlags1.M1_NOEYES) && !L.flags.rogue &&
    (L.id.dnum !== DungeonNum.ENDGAME || L.special === 'earth')
}

/** muse.c find_offensive() + use_offensive(); true if the monster acted */
function tryOffensiveItem(g: GameEngine, mon: GameMonster): boolean {
  if (!museCapable(mon) || mon.disposition !== MonsterDisposition.HOSTILE) return false
  const line = linedUp(g, mon)
  if (!line) return false
  const inv = mon.minvent ?? []
  const reflectionSkip = g.hasIntrinsic('reflection') && g.rng.rn2(2)
  const find = (otyp: number, needCharge = true) => inv.find(o => o.otyp === otyp && (!needCharge || o.spe > 0))
  const h = g.w.hero
  // fire and frost horns blow rays like the wands
  const rays: Array<[number, number]> = [[O.WAN_DEATH, 4], [O.WAN_SLEEP, 3], [O.WAN_FIRE, 1], [O.FIRE_HORN, 1], [O.WAN_COLD, 2], [O.FROST_HORN, 2], [O.WAN_LIGHTNING, 5], [O.WAN_MAGIC_MISSILE, 0]]
  for (const [otyp, kind] of rays) {
    if (reflectionSkip) break
    if (otyp === O.WAN_SLEEP && h.helpless) continue
    const w = find(otyp)
    if (!w) continue
    const horn = otyp === O.FIRE_HORN || otyp === O.FROST_HORN
    if (horn) mplayhorn(g, mon, w)
    else mzapmsg(g, mon, w, false)
    spendCharge(w)
    buzz(g, kind, horn ? g.rng.rn1(6, 6) : otyp === O.WAN_MAGIC_MISSILE ? 2 : 6, mon.position.x, mon.position.y, line.dx, line.dy, false, mon)
    return true
  }
  const striking = find(O.WAN_STRIKING)
  if (striking && distmin(mon.position.x, mon.position.y, g.heroPos.x, g.heroPos.y) <= 7) {
    mzapmsg(g, mon, striking, false)
    spendCharge(striking)
    if (g.hasIntrinsic('magic_resistance')) g.pline('Boing!')
    else if (g.rng.rnd(20) < 10 + g.heroAC()) {
      g.pline('The wand hits you!')
      g.losehp(g.rng.dice(2, 12), 'wand of striking', 'killed by a')
    } else g.pline('The wand misses you.')
    return true
  }
  const potions: number[] = []
  if (!h.helpless) potions.push(O.POT_PARALYSIS)
  if (!h.timeouts.blind) potions.push(O.POT_BLINDNESS)
  if (!h.timeouts.confusion) potions.push(O.POT_CONFUSION)
  potions.push(O.POT_SLEEPING, O.POT_ACID)
  for (const otyp of potions) {
    const p = find(otyp, false)
    if (!p) continue
    if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} throws ${g.itemName({ ...p, quan: 1 })}!`)
    const single = splitOne(mon, p, g)
    mThrow(g, mon, mon.position.x, mon.position.y, line.dx, line.dy, distmin(mon.position.x, mon.position.y, g.heroPos.x, g.heroPos.y), single)
    return true
  }
  const earth = inv.find(o => wantsScrollOfEarth(g, mon, o))
  if (earth) {
    mUseup(mon, earth)
    monsterScrollOfEarth(g, mon, earth)
    return true
  }
  return false
}

/* ------------------------------------------------------------------ */
/* muse.c: defensive and miscellaneous items                           */
/* ------------------------------------------------------------------ */

function mquaffmsg(g: GameEngine, mon: GameMonster, o: ItemInstance): void {
  if (g.canSeeMonster(mon)) {
    g.pline(`${g.monName(mon, true)} drinks ${g.itemName({ ...o, quan: 1 })}!`)
    g.w.knowledge.discover(o.otyp)
  } else g.pline('You hear a chugging sound.')
}

function mUseup(mon: GameMonster, o: ItemInstance): void {
  if (o.quan > 1) o.quan--
  else mon.minvent = (mon.minvent ?? []).filter(i => i !== o)
}

/** muse.c find_defensive(), MUSE_UNICORN_HORN: cure confusion, stunning or blindness */
function unicornHornCure(g: GameEngine, mon: GameMonster): boolean {
  const m = mon.monsterClass
  if (isAnimal(m) || mindless(m)) return false
  if ((mon.position.x - g.heroPos.x) ** 2 + (mon.position.y - g.heroPos.y) ** 2 > 25) return false
  const blind = mon.mcansee === false
  if (!(mon.confusedTimer ?? 0) && !mon.stunned && !blind) return false
  // unicorns use their own horn
  const isUnicorn = m.symbol === 'u' && / unicorn$/.test(m.name)
  const horn = !isUnicorn && !nohands(m) ? (mon.minvent ?? []).find(o => o.otyp === O.UNICORN_HORN && !o.cursed) : undefined
  if (!horn && !isUnicorn) return false
  const vis = g.canSeeMonster(mon)
  if (vis) g.pline(horn ? `${g.monName(mon, true)} uses a unicorn horn!` : `The tip of ${g.monName(mon)}'s horn glows!`)
  if (blind) {
    mon.mcansee = true
    mon.mblindedTimer = 0
    if (vis) g.pline(`${g.monName(mon, true)} can see again.`)
  } else {
    mon.confusedTimer = 0
    mon.stunned = false
    if (vis) g.pline(`${g.monName(mon, true)} seems steadier now.`)
  }
  return true
}

const isMercenary = (mon: GameMonster) => (mon.monsterClass.flags2 & 0x00000200 /* M2_MERC */) !== 0
const isLizard = (o: ItemInstance) => o.corpsenm !== undefined && MONSTER_LIST[o.corpsenm]?.name === 'lizard'

/** muse.c mcould_eat_tin(): can it open a tin? */
function mcouldEatTin(mon: GameMonster): boolean {
  const m = mon.monsterClass
  if (nohands(m) || m.size < 1) return false
  if (m.flags2 & 0x00004000 /* M2_STRONG */) return true
  return (mon.minvent ?? []).some(o => o.otyp === O.TIN_OPENER || o.otyp === O.DAGGER || o.otyp === O.ELVEN_DAGGER || o.otyp === O.ORCISH_DAGGER ||
    o.otyp === O.ATHAME || o.otyp === O.KNIFE || o.otyp === O.STILETTO || o.otyp === O.SCALPEL || o.otyp === O.CRYSKNIFE)
}

/** muse.c mon_consume_unstone(): eat a lizard or acidic corpse, or quaff acid */
export function monConsumeUnstone(g: GameEngine, mon: GameMonster, obj: ItemInstance, stoning: boolean): void {
  const vis = g.canSeeMonster(mon)
  const tinned = obj.otyp === O.TIN
  const food = obj.otyp === O.CORPSE || tinned
  const corpse = food && obj.corpsenm !== undefined ? MONSTER_LIST[obj.corpsenm] : undefined
  const acid = obj.otyp === O.POT_ACID || (!!corpse && (corpse.flags1 & MonsterFlags1.M1_ACID) !== 0)
  const lizard = food && isLizard(obj)
  if (stoning && (mon.mspeedBonus ?? 0) > -1) mon.mspeedBonus = -1
  if (vis) g.pline(`${g.monName(mon, true)} ${obj.otyp === O.POT_ACID ? 'quaffs' : tinned ? 'opens and eats the contents of' : 'eats'} ${g.itemName({ ...obj, quan: 1 })}.`)
  else g.pline(`You hear ${obj.otyp === O.POT_ACID ? 'drinking' : 'chewing'}.`)
  mUseup(mon, obj)
  if (acid && !tinned && !(mon.monsterClass.resistances & MonsterResistance.MR_ACID)) {
    mon.currentHP -= g.rng.rnd(15)
    if (vis) g.pline(`${g.monName(mon, true)} has a very bad case of stomach acid.`)
    if (mon.currentHP <= 0) {
      g.pline(`${g.monName(mon, true)} dies!`)
      g.killMonster(mon, false)
      return
    }
  }
  if (stoning && vis) g.pline(g.hallucinating() ? `What a pity - ${g.monName(mon)} just ruined a future piece of art!` : `${g.monName(mon, true)} seems limber!`)
  if (lizard && ((mon.confusedTimer ?? 0) > 0 || mon.stunned)) {
    mon.confusedTimer = 0
    mon.stunned = false
    if (vis && mon.monsterClass.symbol !== 'B' && mon.monsterClass.name !== 'stalker') g.pline(`${g.monName(mon, true)} seems steadier now.`)
  }
  // uses up its next move
  mon.movePoints -= 12
}

/** muse.c munstone(): a monster turning to stone saves itself if it can; true if it did */
export function munstone(g: GameEngine, mon: GameMonster): boolean {
  if (mon.monsterClass.resistances & MonsterResistance.MR_STONE) return false
  if (mon.meating || (mon.frozenTimer ?? 0) > 0 || mon.aiState === MonsterAIState.SLEEPING) return false
  const tinok = mcouldEatTin(mon)
  const cures = (o: ItemInstance) => {
    if (o.otyp === O.POT_ACID) return true
    if (o.otyp !== O.CORPSE && (o.otyp !== O.TIN || !tinok)) return false
    if (o.corpsenm === undefined) return false
    const c = MONSTER_LIST[o.corpsenm]
    // acidic ones too, but green slime only for the slime-proof
    return c.name === 'lizard' || ((c.flags1 & MonsterFlags1.M1_ACID) !== 0 && c.name !== 'green slime')
  }
  const obj = (mon.minvent ?? []).find(cures)
  if (!obj) return false
  monConsumeUnstone(g, mon, obj, true)
  return true
}

/** music.c awaken_soldiers(): reveille */
function awakenSoldiers(g: GameEngine, bugler: GameMonster): void {
  const distance = bugler.level * 30
  let heard = false
  for (const mon of monsterManager.getMonstersOnLevel(g.z)) {
    if (isMercenary(mon) && mon.monsterClass.name !== 'guard') {
      if (mon.disposition === MonsterDisposition.PEACEFUL && !mon.isshk) mon.disposition = MonsterDisposition.HOSTILE
      mon.aiState = MonsterAIState.WANDERING
      mon.frozenTimer = 0
      if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} is now ready for battle!`)
      else if (!heard) {
        g.pline('You hear the rattle of battle gear being readied.')
        heard = true
      }
    } else {
      const d = (mon.position.x - bugler.position.x) ** 2 + (mon.position.y - bugler.position.y) ** 2
      if (d < distance) {
        if (mon.aiState === MonsterAIState.SLEEPING) mon.aiState = MonsterAIState.WANDERING
        mon.frozenTimer = 0
        if (d < distance / 3 && g.rng.rn2(100 + mon.level * 2) >= mon.monsterClass.magicResistance) {
          mon.fleeing = true
          mon.fleeTimer = 0
        }
      }
    }
  }
}

/** muse.c find_defensive() + use_defensive(); true if the monster acted */
function tryDefensiveItem(g: GameEngine, mon: GameMonster): boolean {
  if (unicornHornCure(g, mon)) return true
  // a lizard corpse (or tin) steadies the confused and stunned
  if (((mon.confusedTimer ?? 0) > 0 || mon.stunned) && !isAnimal(mon.monsterClass) && !mindless(mon.monsterClass)) {
    const inv = mon.minvent ?? []
    const corpse = inv.find(o => o.otyp === O.CORPSE && isLizard(o))
    const tin = inv.find(o => o.otyp === O.TIN && isLizard(o))
    const use = corpse ?? (tin && mcouldEatTin(mon) && g.rng.rn2(3) ? tin : undefined)
    if (use) {
      monConsumeUnstone(g, mon, use, false)
      return true
    }
  }
  if (!museCapable(mon) || mon.isshk || mon.ispriest) return false
  const ulevel = g.w.hero.player.level
  const fraction = ulevel < 10 ? 5 : ulevel < 14 ? 4 : 3
  if (mon.currentHP >= mon.maxHP || (mon.currentHP >= 10 && mon.currentHP * fraction >= mon.maxHP)) return false
  const { x, y } = mon.position
  if ((x - g.heroPos.x) ** 2 + (y - g.heroPos.y) ** 2 > 25) return false
  const L = g.level
  const inv = mon.minvent ?? []
  const find = (otyp: number) => inv.find(o => o.otyp === otyp)
  // healing first
  for (const otyp of [O.POT_FULL_HEALING, O.POT_EXTRA_HEALING, O.POT_HEALING]) {
    const p = find(otyp)
    if (!p) continue
    if (precheckPotion(g, mon, p)) return true
    mquaffmsg(g, mon, p)
    const heal = otyp === O.POT_FULL_HEALING ? mon.maxHP : g.rng.dice(otyp === O.POT_EXTRA_HEALING ? 6 + 2 * (p.blessed ? 1 : 0) : 6 + 2 * (p.blessed ? 1 : 0), otyp === O.POT_EXTRA_HEALING ? 8 : 4)
    mon.currentHP = Math.min(mon.maxHP + (otyp === O.POT_FULL_HEALING ? (p.blessed ? 8 : 4) : otyp === O.POT_EXTRA_HEALING ? (p.blessed ? 5 : 2) : p.blessed ? 1 : 0), mon.currentHP + heal)
    if (mon.currentHP > mon.maxHP) mon.maxHP = mon.currentHP
    if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} looks ${otyp === O.POT_HEALING ? 'better' : 'much better'}.`)
    mUseup(mon, p)
    return true
  }
  // escape: stairs, teleportation, digging down
  const onStairs = (L.upstair && L.upstair.x === x && L.upstair.y === y) || (L.dnstair && L.dnstair.x === x && L.dnstair.y === y)
  if (onStairs && !mon.mtrapped) {
    if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} escapes ${L.upstair && L.upstair.x === x && L.upstair.y === y ? 'upstairs' : 'downstairs'}!`)
    g.monsterLeavesLevel(mon, L.upstair && L.upstair.x === x && L.upstair.y === y ? L.id.dlevel - 1 : L.id.dlevel + 1)
    return true
  }
  // MUSE_BUGLE: a soldier rouses its sleeping comrades
  const bugle = isMercenary(mon) ? inv.find(o => o.otyp === O.BUGLE) : undefined
  if (bugle && monsterManager.getMonstersOnLevel(g.z).some(o => o !== mon && isMercenary(o) && o.monsterClass.name !== 'guard' &&
    Math.max(Math.abs(o.position.x - x), Math.abs(o.position.y - y)) <= 3 && (o.aiState === MonsterAIState.SLEEPING || (o.frozenTimer ?? 0) > 0))) {
    if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} plays ${g.itemName({ ...bugle, quan: 1 })}!`)
    else g.pline('You hear a bugle playing reveille!')
    awakenSoldiers(g, mon)
    return true
  }
  if (!L.flags.noteleport) {
    const wand = inv.find(o => o.otyp === O.WAN_TELEPORTATION && o.spe > 0)
    if (wand) {
      mzapmsg(g, mon, wand, true)
      spendCharge(wand)
      g.rlocMonster(mon)
      return true
    }
    const scroll = find(O.SCR_TELEPORTATION)
    if (scroll) {
      if (g.canSeeMonster(mon)) {
        g.pline(`${g.monName(mon, true)} reads ${g.itemName({ ...scroll, quan: 1 })}!`)
        g.w.knowledge.discover(scroll.otyp)
      }
      mUseup(mon, scroll)
      if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} suddenly disappears!`)
      g.rlocMonster(mon)
      return true
    }
  }
  const dig = inv.find(o => o.otyp === O.WAN_DIGGING && o.spe > 0)
  if (dig && canDigDown(g, L) && !L.shopAt(x, y) && L.at(x, y).typ === Terrain.ROOM && !mon.isshk && mon.monsterClass.symbol !== 'e') {
    mzapmsg(g, mon, dig, true)
    spendCharge(dig)
    if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} has made a hole in the floor.`)
    g.pline(`${g.monName(mon, true)} falls through...`)
    g.monsterLeavesLevel(mon, L.id.dlevel + 1)
    return true
  }
  const create = inv.find(o => (o.otyp === O.WAN_CREATE_MONSTER && o.spe > 0) || o.otyp === O.SCR_CREATE_MONSTER)
  if (create) {
    if (create.otyp === O.WAN_CREATE_MONSTER) {
      mzapmsg(g, mon, create, false)
      spendCharge(create)
    } else {
      if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} reads ${g.itemName({ ...create, quan: 1 })}!`)
      mUseup(mon, create)
    }
    const spot = nearSpot(g, mon.position)
    if (spot) makemon(g.rng, null, spot.x, spot.y, L, g.heroForMonsters(), g.w.turn)
    g.updateVision()
    return true
  }
  return false
}

function nearSpot(g: GameEngine, p: Point): Point | null {
  const L = g.level
  for (let dx = -1; dx <= 1; dx++)
    for (let dy = -1; dy <= 1; dy++) {
      const x = p.x + dx
      const y = p.y + dy
      if ((dx || dy) && L.isOk(x, y) && L.isDryPassable(x, y) && !monsterManager.getMonsterAt(x, y, L.key) && !(x === g.heroPos.x && y === g.heroPos.y)) return { x, y }
    }
  return null
}

/** muse.c find_misc() + use_misc(), MUSE_BULLWHIP: try to yank the hero's weapon away */
function bullwhipDisarm(g: GameEngine, mon: GameMonster): boolean {
  const h = g.w.hero
  const whip = wieldedWeapon(mon)
  const uwep = h.inv.weapon
  if (!whip || whip.otyp !== O.BULLWHIP || mon.disposition !== MonsterDisposition.HOSTILE || !uwep || g.rng.rn2(5)) return false
  if ((mon.position.x - g.heroPos.x) ** 2 + (mon.position.y - g.heroPos.y) ** 2 > 2) return false
  const swap = h.inv.twoweap ? h.inv.swapWeapon : undefined
  const canletgo = (o: ItemInstance | undefined) => !!o && !h.inv.isWorn(o)
  if (!canletgo(uwep) && !canletgo(swap)) return false
  const vis = g.canSeeMonster(mon)
  const theWhip = vis ? 'The bullwhip' : 'A whip'
  let whereTo = g.rng.rn2(4)
  let obj: ItemInstance | undefined = uwep
  if (!canletgo(obj) || (swap && canletgo(swap) && g.rng.rn2(2))) obj = swap
  if (!obj) return false
  const theWeapon = `the ${xname(obj, g.w.knowledge)}`
  const bimanual = !!objDef(obj.otyp).big
  const hand = bimanual ? 'hands' : 'hand'
  if (vis) g.pline(`${g.monName(mon, true)} flicks a bullwhip towards your ${hand}!`)
  if (obj.otyp === O.HEAVY_IRON_BALL) {
    g.pline(`${theWhip} fails to wrap around ${theWeapon}.`)
    return true
  }
  g.pline(`${theWhip} wraps around ${theWeapon} you're wielding!`)
  // a cursed wielded weapon is welded to the hero's hand
  if (obj.cursed && obj === uwep) {
    g.pline(`${obj.quan > 1 ? 'They are' : 'It is'} welded to your ${hand}${obj.bknown ? '.' : '!'}`)
    obj.bknown = true
    whereTo = 0
  }
  if (!whereTo) {
    g.pline('The whip slips free.')
    return true
  }
  if (whereTo === 3 && hatesSilver(mon.monsterClass) && objDef(obj.otyp).material === ObjectMaterial.SILVER) whereTo = 2
  if (obj === uwep) h.inv.wield(null)
  h.inv.removeItem(obj)
  const the = theWeapon.replace(/^the /, 'your ')
  switch (whereTo) {
    case 1:
      g.pline(`${g.monName(mon, true)} yanks ${the} from your ${hand}!`)
      g.level.placeObject(obj, mon.position.x, mon.position.y)
      break
    case 2:
      g.pline(`${g.monName(mon, true)} yanks ${the} to the floor!`)
      g.level.placeObject(obj, g.heroPos.x, g.heroPos.y)
      break
    default:
      g.pline(`${g.monName(mon, true)} snatches ${the}!`)
      mpickobj(mon, obj)
  }
  return true
}

/** muse.c find_misc() + use_misc() */
function tryMiscItem(g: GameEngine, mon: GameMonster): boolean {
  if (!museCapable(mon) || mon.isshk || mon.ispriest) return false
  if (bullwhipDisarm(g, mon)) return true
  const { x, y } = mon.position
  if ((x - g.heroPos.x) ** 2 + (y - g.heroPos.y) ** 2 > 36) return false
  const inv = mon.minvent ?? []
  const gain = inv.find(o => o.otyp === O.POT_GAIN_LEVEL && (!o.cursed || g.level.id.dlevel > 1))
  if (gain) {
    if (precheckPotion(g, mon, gain)) return true
    mquaffmsg(g, mon, gain)
    mUseup(mon, gain)
    if (gain.cursed) {
      if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} rises up, through the ceiling!`)
      g.monsterLeavesLevel(mon, g.level.id.dlevel - 1)
    } else {
      mon.level++
      mon.maxHP += g.rng.rnd(8)
      mon.currentHP = mon.maxHP
      if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} seems more experienced.`)
    }
    return true
  }
  if (!mon.minvis && mon.disposition === MonsterDisposition.HOSTILE) {
    const inv2 = inv.find(o => o.otyp === O.POT_INVISIBILITY || (o.otyp === O.WAN_MAKE_INVISIBLE && o.spe > 0))
    if (inv2) {
      if (inv2.otyp === O.WAN_MAKE_INVISIBLE) {
        mzapmsg(g, mon, inv2, true)
        spendCharge(inv2)
      } else {
        if (precheckPotion(g, mon, inv2)) return true
        mquaffmsg(g, mon, inv2)
        mUseup(mon, inv2)
      }
      const seen = g.canSeeMonster(mon)
      mon.minvis = true
      mon.statusEffects.add('invisible')
      if (seen && !g.canSeeMonster(mon)) g.pline(`Suddenly you cannot see ${g.monName(mon)}.`)
      return true
    }
  }
  if ((mon.mspeedBonus ?? 0) < 1) {
    const sp = inv.find(o => o.otyp === O.POT_SPEED || (o.otyp === O.WAN_SPEED_MONSTER && o.spe > 0))
    if (sp) {
      if (sp.otyp === O.WAN_SPEED_MONSTER) {
        mzapmsg(g, mon, sp, true)
        spendCharge(sp)
      } else {
        if (precheckPotion(g, mon, sp)) return true
        mquaffmsg(g, mon, sp)
        mUseup(mon, sp)
      }
      mon.mspeedBonus = 1
      if (g.canSeeMonster(mon)) g.pline(`${g.monName(mon, true)} is suddenly moving faster.`)
      return true
    }
  }
  if (mon.monsterClass.difficulty < 6) {
    const poly = inv.find(o => o.otyp === O.POT_POLYMORPH || (o.otyp === O.WAN_POLYMORPH && o.spe > 0))
    if (poly && !g.rng.rn2(2)) {
      if (poly.otyp === O.WAN_POLYMORPH) {
        mzapmsg(g, mon, poly, true)
        spendCharge(poly)
      } else {
        if (precheckPotion(g, mon, poly)) return true
        mquaffmsg(g, mon, poly)
        mUseup(mon, poly)
      }
      g.polymorphMonster(mon)
      return true
    }
  }
  return false
}

/* ------------------------------------------------------------------ */
/* entry points used by the monster AI                                 */
/* ------------------------------------------------------------------ */

/** mattacku() at range: offensive items, missiles, breath, spit, gaze, ray spells */
export function rangedAttack(g: GameEngine, mon: GameMonster): boolean {
  if (mon.disposition !== MonsterDisposition.HOSTILE || g.isGameOver()) return false
  if (tryOffensiveItem(g, mon)) return true
  let acted = false
  for (const mattk of mon.monsterClass.attacks) {
    if (g.isGameOver()) break
    switch (mattk.attackType) {
      case AT.AT_WEAP:
        if (!acted) acted = thrwmu(g, mon)
        break
      case AT.AT_BREA:
        acted = breamu(g, mon, mattk) || acted
        break
      case AT.AT_SPIT:
        acted = spitmu(g, mon, mattk) || acted
        break
      case AT.AT_GAZE:
        acted = gazemu(g, mon, mattk) || acted
        break
      case AT.AT_MAGC:
        acted = buzzmu(g, mon, mattk) || acted
        break
    }
    if (mon.currentHP <= 0) return true
  }
  return acted
}

/** Does the monster have a reason to stay at range? (ranged_attk) */
export function hasRangedAttack(mon: GameMonster): boolean {
  return mon.monsterClass.attacks.some(a => a.attackType === AT.AT_BREA || a.attackType === AT.AT_SPIT || a.attackType === AT.AT_GAZE ||
    (a.attackType === AT.AT_MAGC && a.damageType >= AD.AD_MAGM && a.damageType <= AD.AD_ACID)) ||
    (mon.monsterClass.attacks.some(a => a.attackType === AT.AT_WEAP) && !!selectRwep(mon))
}

/** mattacku(): next to the hero, offensive items come first too; true if one was used */
export function meleeOffensiveItem(g: GameEngine, mon: GameMonster): boolean {
  if (g.isGameOver()) return false
  return tryOffensiveItem(g, mon)
}

/** dochug(): defensive or miscellaneous item use before attacking; true if it used its move */
export function monsterUsesItem(g: GameEngine, mon: GameMonster): boolean {
  if (g.isGameOver()) return false
  if (tryDefensiveItem(g, mon)) return true
  if (tryMiscItem(g, mon)) return true
  // weapon_check: wield something before closing in
  if (mon.disposition === MonsterDisposition.HOSTILE && !wieldedWeapon(mon) && mon.monsterClass.attacks.some(a => a.attackType === AT.AT_WEAP)) {
    const d = distmin(mon.position.x, mon.position.y, g.heroPos.x, g.heroPos.y)
    if (d <= 2 && monWieldItem(g, mon)) return true
  }
  return false
}

/** after moving: pick things up */
export function monsterPicksUp(g: GameEngine, mon: GameMonster): void {
  if (mon.currentHP <= 0 || mon.mtame) return
  mpickstuff(g, mon)
  void MonsterFlags1
}

/** mthrowu.c monshoot(): mtmp fires or throws a volley at another monster */
export function monshoot(g: GameEngine, mtmp: GameMonster, mtarg: GameMonster, missile: ItemInstance, launcher: ItemInstance | undefined, dx: number, dy: number, dm: number): void {
  const n = monmulti(g, mtmp, missile, launcher)
  if (g.canSeeMonster(mtmp)) {
    const what = xname({ ...missile, quan: n }, g.w.knowledge)
    const onm = n > 1 ? `${n} ${what}` : `${/^[aeiou]/i.test(what) ? 'an' : 'a'} ${what}`
    let trg = g.monName(mtarg)
    if (trg === 'it') trg = humanoidMon(mtmp) ? 'someone' : 'something'
    g.pline(`${g.monName(mtmp, true)} ${launcher ? 'shoots' : 'throws'} ${onm} at ${trg}!`)
  }
  for (let i = 0; i < n && !g.isGameOver() && mtmp.currentHP > 0; i++) {
    if (!missile.quan) break
    mThrow(g, mtmp, mtmp.position.x, mtmp.position.y, dx, dy, dm, splitOne(mtmp, missile, g), n)
  }
}
const humanoidMon = (m: GameMonster) => (m.monsterClass.flags1 & MonsterFlags1.M1_HUMANOID) !== 0

/** muse.c cures_sliming() */
const curesSliming = (mon: GameMonster, o: ItemInstance) =>
  o.otyp === O.SCR_FIRE || ((o.otyp === O.WAN_FIRE || (o.otyp === O.FIRE_HORN && !(mon.monsterClass.flags1 & MonsterFlags1.M1_NOHANDS))) && o.spe > 0)

/** muse.c munslime(): a monster turning into slime burns it off if it can; true if cured */
export function munslime(g: GameEngine, mon: GameMonster, byYou: boolean): boolean {
  const m = mon.monsterClass
  if (m.name === 'green slime' || /fire|flaming|salamander/.test(m.name) || m.symbol === ' ') return false
  if (mon.meating || mon.frozenTimer || mon.aiState === MonsterAIState.SLEEPING) return false
  mon.mstrategy = (mon.mstrategy ?? 0) & ~0x1
  if (!mon.mcan && !mon.specUsed && m.attacks.some(a => a.attackType === AT.AT_BREA && a.damageType === AD.AD_FIRE)) return museUnslime(g, mon, null, null, byYou)
  if (!isAnimal(m) && !mindless(m)) {
    const o = (mon.minvent ?? []).find(i => curesSliming(mon, i))
    if (o) return museUnslime(g, mon, o, null, byYou)
    const L = g.level
    let t = L.trapAt(mon.position.x, mon.position.y)
    if ((!t || t.ttyp !== TrapType.FIRE_TRAP) && m.moveSpeed && !mon.mtrapped) {
      const spots: Point[] = []
      for (let x = mon.position.x - 1; x <= mon.position.x + 1; x++)
        for (let y = mon.position.y - 1; y <= mon.position.y + 1; y++)
          if (L.isOk(x, y) && L.isPassable(x, y) && !monsterManager.getMonsterAt(x, y, L.key) && (x !== g.heroPos.x || y !== g.heroPos.y)) spots.push({ x, y })
      for (let i = 0; i < spots.length; i++) {
        const r = g.rng.rn1(spots.length - i, i);
        [spots[i], spots[r]] = [spots[r], spots[i]]
        t = L.trapAt(spots[i].x, spots[i].y)
        if (t && t.ttyp === TrapType.FIRE_TRAP) break
      }
    }
    if (t && t.ttyp === TrapType.FIRE_TRAP) return museUnslime(g, mon, null, t, byYou)
  }
  return false
}

/** muse.c muse_unslime() */
function museUnslime(g: GameEngine, mon: GameMonster, obj: ItemInstance | null, trap: Trap | null, byYou: boolean): boolean {
  let visible = g.canSeeMonster(mon)
  let res = true
  let dmg = 0
  const Mon = () => g.monName(mon, true)
  const fireDmg = (nd: number) => (mon.monsterClass.resistances & MonsterResistance.MR_FIRE) ? 0 : g.rng.dice(nd, 6)
  if (visible) g.pline(`${Mon()} starts turning ${mon.monsterClass.name.includes('green') ? 'into ooze' : hcolor(g, 'green')}.`)
  mon.mspeedBonus = mon.mspeedBonus === 1 ? 0 : mon.mspeedBonus
  if (trap) {
    if (mon.position.x === trap.x && mon.position.y === trap.y) {
      if (visible) g.pline(`${Mon()} triggers ${trap.tseen ? 'the' : 'a'} fire trap!`)
    } else {
      monsterManager.moveMonster(mon.id, { x: trap.x, y: trap.y, z: g.level.key })
      if (visible) g.pline(`${Mon()} moves ${(mon.monsterClass.flags1 & MonsterFlags1.M1_FLY) ? 'over' : 'onto'} ${trap.tseen ? 'the' : 'a'} fire trap!`)
    }
    mon.mtrapseen = (mon.mtrapseen ?? 0) & ~(1 << (TrapType.FIRE_TRAP - 1))
    mintrap(g, mon)
  } else if (!obj) {
    if (visible) g.pline(`${Mon()} breathes fire on ${mon.female ? 'her' : (mon.monsterClass.flags1 & MonsterFlags1.M1_HUMANOID) ? 'him' : 'it'}self.`)
    if (!g.rng.rn2(3)) mon.specUsed = g.rng.rn1(10, 5)
    dmg = fireDmg(1)
  } else if (obj.otyp === O.SCR_FIRE) {
    if (visible) g.pline(`${Mon()} reads ${g.itemName({ ...obj, quan: 1 })}!`)
    if (mon.confusedTimer) {
      if (g.cansee(mon.position.x, mon.position.y)) g.pline('Oh, what a pretty fire!')
      mUseup(mon, obj)
      visible = false
      res = false
    } else {
      const d = Math.floor((2 * (g.rng.rn1(3, 3) + 2 * (obj.blessed ? 1 : obj.cursed ? -1 : 0)) + 1) / 3)
      mUseup(mon, obj)
      explode(g, mon.position.x, mon.position.y, -11, d, 'scroll')
    }
  } else {
    if (obj.otyp === O.FIRE_HORN) mplayhorn(g, mon, obj)
    else mzapmsg(g, mon, obj, true)
    obj.spe--
    dmg = fireDmg(2)
  }
  if (dmg) {
    mon.currentHP -= dmg
    if (mon.currentHP <= 0) {
      if (visible) g.pline(`${Mon()} is ${(mon.monsterClass.flags2 & 0x2) ? 'destroyed' : 'killed'} by the fire!`)
      g.killMonster(mon, byYou)
    } else if (visible) g.pline(`${Mon()} is burned${dmg > 6 ? '!' : '.'}`)
  }
  if (visible) {
    if (res && mon.currentHP > 0) g.pline(`${Mon().endsWith('s') ? `${Mon()}'` : `${Mon()}'s`} slime is burned away!`)
    if (obj) g.w.knowledge.discover(obj.otyp)
  }
  mon.movePoints -= 12
  mon.mlstmv = g.w.turn
  return res
}

/** muse.c precheck(): a ghost or djinni in the bottle a monster opens; true if it used the move */
function precheckPotion(g: GameEngine, mon: GameMonster, obj: ItemInstance): boolean {
  const occupant = bottleOccupant(g, obj)
  if (!occupant) return false
  const visible = g.cansee(mon.position.x, mon.position.y)
  const cc = g.nearbyFree(mon.position)
  if (!cc) return false
  mquaffmsg(g, mon, obj)
  mUseup(mon, obj)
  const m = makemon(g.rng, MONSTER_LIST.findIndex(p => p.name === occupant), cc.x, cc.y, g.level, g.heroForMonsters(), g.w.turn)
  if (!m) {
    if (visible) g.pline('The potion turns out to be empty.')
    return true
  }
  g.updateVision()
  if (occupant === 'ghost') {
    if (visible) {
      g.pline(`As ${g.monName(mon)} opens the bottle, an enormous ${g.hallucinating() ? rndmonnam(g) : 'ghost'} emerges!`)
      g.pline(`${g.monName(mon, true)} is frightened to death, and unable to move.`)
    }
    mon.frozenTimer = 3
  } else {
    if (visible) g.pline(`In a cloud of smoke, ${g.monName(m).replace(/^the /, 'a ')} emerges!`)
    g.pline(`${visible ? g.monName(m, true) : 'Something'} speaks.`)
    if (g.rng.rn2(2)) {
      g.pline('"You freed me!"')
      m.disposition = MonsterDisposition.PEACEFUL
    } else {
      g.pline('"It is about time."')
      if (visible) g.pline(`${g.monName(m, true)} vanishes.`)
      monsterManager.destroyMonster(m.id)
      g.updateVision()
    }
  }
  return true
}
