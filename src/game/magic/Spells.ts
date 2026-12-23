// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Spellcasting - a port of NetHack 3.6.7 spell.c:
 *   study_book() / learn() / cursed_book()   learning from spellbooks
 *   percent_success()                         failure rate
 *   spelleffects()                            casting (energy, hunger, effects)
 *   age_spells()                              spell memory decay
 *
 * Spell effects reuse the wand implementations where NetHack does the same
 * (force bolt = striking, cone of cold = a cold ray, ...).
 */

import type { GameEngine } from '../GameEngine'
import { hcolor } from '../Hallucination'
import type { PlayerRole } from '../../types'
import { ObjectClass, ObjectMaterial } from '../../types/objects'
import { EquipmentSlot, Encumbrance } from '../../types/inventory'
import { MonsterSound, MonsterFlags1 } from '../../data/generated/nethackConstants'
import { NetHackSkill as P, SkillLevel } from '../../data/generated/nethackConstants'
import { OBJECT_LIST } from '../../data/generated/objectData'
import { objDef, ObjectType, an, type ItemInstance } from '../items/Items'
import { zapImmediate, zapRay, zapNodir, litroom, seffects, healup, peffects, spellDamageBonus } from '../actions/ItemActions'
import { explode } from './Zap'
import { makeFamiliar } from '../monsters/Pets'
import { jump } from '../hero/Jump'
import { maybeTame } from '../actions/ItemActions'
import { monsterManager } from '../../systems/monsterManager'
import { deadbook, haveAmulet } from '../quest/Endgame'
import { IS_STWALL } from '../world/Level'
import { checkUnpaidUsage } from '../shops/Shops'
import { breakConduct } from '../Conduct'

export const KEEN = 20000
const MAX_SPELL_STUDY = 3

export interface KnownSpell {
  otyp: number   // spellbook object type
  know: number   // turns until forgotten (spellknow)
}

interface RoleSpellStats {
  spelbase: number
  spelheal: number
  spelshld: number
  spelarmr: number
  spelstat: 'intelligence' | 'wisdom'
  spelspec: number
  spelsbon: number
}

/** role.c spell statistics */
const ROLE_SPELLS: Record<PlayerRole, RoleSpellStats> = {
  Archeologist: { spelbase: 5, spelheal: 0, spelshld: 2, spelarmr: 10, spelstat: 'intelligence', spelspec: ObjectType.SPE_MAGIC_MAPPING, spelsbon: -4 },
  Barbarian: { spelbase: 14, spelheal: 0, spelshld: 0, spelarmr: 8, spelstat: 'intelligence', spelspec: ObjectType.SPE_HASTE_SELF, spelsbon: -4 },
  Caveman: { spelbase: 12, spelheal: 0, spelshld: 1, spelarmr: 8, spelstat: 'intelligence', spelspec: ObjectType.SPE_DIG, spelsbon: -4 },
  Healer: { spelbase: 3, spelheal: -3, spelshld: 2, spelarmr: 10, spelstat: 'wisdom', spelspec: ObjectType.SPE_CURE_SICKNESS, spelsbon: -4 },
  Knight: { spelbase: 8, spelheal: -2, spelshld: 0, spelarmr: 9, spelstat: 'wisdom', spelspec: ObjectType.SPE_TURN_UNDEAD, spelsbon: -4 },
  Monk: { spelbase: 8, spelheal: -2, spelshld: 2, spelarmr: 20, spelstat: 'wisdom', spelspec: ObjectType.SPE_RESTORE_ABILITY, spelsbon: -4 },
  Priest: { spelbase: 3, spelheal: -2, spelshld: 2, spelarmr: 10, spelstat: 'wisdom', spelspec: ObjectType.SPE_REMOVE_CURSE, spelsbon: -4 },
  Rogue: { spelbase: 8, spelheal: 0, spelshld: 1, spelarmr: 9, spelstat: 'intelligence', spelspec: ObjectType.SPE_DETECT_TREASURE, spelsbon: -4 },
  Ranger: { spelbase: 9, spelheal: 2, spelshld: 1, spelarmr: 10, spelstat: 'intelligence', spelspec: ObjectType.SPE_INVISIBILITY, spelsbon: -4 },
  Samurai: { spelbase: 10, spelheal: 0, spelshld: 0, spelarmr: 8, spelstat: 'intelligence', spelspec: ObjectType.SPE_CLAIRVOYANCE, spelsbon: -4 },
  Tourist: { spelbase: 5, spelheal: 1, spelshld: 2, spelarmr: 10, spelstat: 'intelligence', spelspec: ObjectType.SPE_CHARM_MONSTER, spelsbon: -4 },
  Valkyrie: { spelbase: 10, spelheal: -2, spelshld: 0, spelarmr: 9, spelstat: 'wisdom', spelspec: ObjectType.SPE_CONE_OF_COLD, spelsbon: -4 },
  Wizard: { spelbase: 1, spelheal: 0, spelshld: 3, spelarmr: 10, spelstat: 'intelligence', spelspec: ObjectType.SPE_MAGIC_MISSILE, spelsbon: -4 }
}

const isMetallic = (otyp: number) => {
  const m = objDef(otyp).material
  return m >= ObjectMaterial.IRON && m <= ObjectMaterial.MITHRIL
}

export const spellLevel = (otyp: number) => objDef(otyp).spellLevel ?? 1
const spellSkill = (otyp: number) => objDef(otyp).skill ?? P.P_ATTACK_SPELL
const spellName = (otyp: number) => objDef(otyp).name

/** spell.c percent_success() */
export function percentSuccess(g: GameEngine, otyp: number): number {
  const h = g.w.hero
  const p = h.player
  const r = ROLE_SPELLS[p.role]
  const inv = h.inv
  let splcaster = r.spelbase
  const special = r.spelheal
  const statused = p.attributes[r.spelstat]
  const suit = inv.getEquipped(EquipmentSlot.SUIT)
  const cloak = inv.getEquipped(EquipmentSlot.CLOAK)
  const shield = inv.getEquipped(EquipmentSlot.SHIELD)
  const helm = inv.getEquipped(EquipmentSlot.HELMET)
  const gloves = inv.getEquipped(EquipmentSlot.GLOVES)
  const boots = inv.getEquipped(EquipmentSlot.BOOTS)
  if (suit && isMetallic(suit.otyp)) splcaster += cloak?.otyp === ObjectType.ROBE ? Math.floor(r.spelarmr / 2) : r.spelarmr
  else if (cloak?.otyp === ObjectType.ROBE) splcaster -= r.spelarmr
  if (shield) splcaster += r.spelshld
  if (helm && isMetallic(helm.otyp) && helm.otyp !== ObjectType.HELM_OF_BRILLIANCE) splcaster += 4
  if (gloves && isMetallic(gloves.otyp)) splcaster += 6
  if (boots && isMetallic(boots.otyp)) splcaster += 2
  if (otyp === r.spelspec) splcaster += r.spelsbon
  if ([ObjectType.SPE_HEALING, ObjectType.SPE_EXTRA_HEALING, ObjectType.SPE_CURE_BLINDNESS, ObjectType.SPE_CURE_SICKNESS,
    ObjectType.SPE_RESTORE_ABILITY, ObjectType.SPE_REMOVE_CURSE].includes(otyp)) splcaster += special
  if (splcaster > 20) splcaster = 20

  let chance = Math.floor((11 * statused) / 2)
  const skill = Math.max(h.skills[spellSkill(otyp)]?.level ?? SkillLevel.P_UNSKILLED, SkillLevel.P_UNSKILLED) - 1
  const lev = spellLevel(otyp)
  const difficulty = (lev - 1) * 4 - (skill * 6 + Math.floor(p.level / 3) + 1)
  if (difficulty > 0) chance -= Math.floor(Math.sqrt(900 * difficulty + 2000))
  else {
    const learning = Math.floor((15 * -difficulty) / lev)
    chance += learning > 20 ? 20 : learning
  }
  if (chance < 0) chance = 0
  if (chance > 120) chance = 120
  if (shield && objDef(shield.otyp).weight > objDef(ObjectType.SMALL_SHIELD).weight) {
    chance = otyp === r.spelspec ? Math.floor(chance / 2) : Math.floor(chance / 4)
  }
  chance = Math.floor((chance * (20 - splcaster)) / 15) - splcaster
  return Math.max(0, Math.min(100, chance))
}

/** u_init.c initialspell(): starting spellbooks are already known */
export function initialSpells(items: ItemInstance[]): KnownSpell[] {
  return items
    .filter(i => objDef(i.otyp).objectClass === ObjectClass.SPBOOK_CLASS && i.otyp !== ObjectType.SPE_BLANK_PAPER)
    .map(i => ({ otyp: i.otyp, know: KEEN }))
}

/** spell.c cursed_book(): returns true if the book is destroyed */
function cursedBook(g: GameEngine, book: ItemInstance): boolean {
  const lev = spellLevel(book.otyp)
  switch (g.rng.rn2(lev)) {
    case 0:
      g.pline('You feel a wrenching sensation.')
      g.teleportHero()
      break
    case 1:
      g.pline('You feel threatened.')
      for (const mon of monsterManager.getMonstersOnLevel(g.z)) mon.aiState = 1
      break
    case 2:
      g.pline('Everything suddenly goes dark.')
      g.w.hero.timeouts.blind += g.rng.rn1(100, 250)
      break
    case 3:
      if (g.w.hero.inv.getEquipped(EquipmentSlot.GLOVES)) g.pline('Your gloves seem unaffected.')
      else {
        g.pline('The book was coated with contact poison!')
        g.adjAttrib('strength', -g.rng.rn1(2, 1))
        g.losehp(g.rng.rnd(10), 'contact-poisoned spellbook', 'killed by a')
      }
      break
    case 4:
      g.pline('The book explodes!')
      g.losehp(2 * g.rng.rnd(10) + 5, 'exploding rune', 'killed by a')
      return true
    default:
      g.pline('You feel a strange tingling.')
  }
  return false
}

/** spell.c study_book() */
export function studyBook(g: GameEngine, book: ItemInstance): void {
  const h = g.w.hero
  const otyp = book.otyp
  if (otyp === ObjectType.SPE_BOOK_OF_THE_DEAD) {
    deadbook(g, book)
    g.endHeroTurn()
    return
  }
  if (otyp === ObjectType.SPE_BLANK_PAPER) {
    g.pline('This spellbook is all blank.')
    g.w.knowledge.discover(otyp)
    return
  }
  if (otyp === ObjectType.SPE_NOVEL) {
    g.pline('You read: "As you open the novel, you notice it is a fine volume of Terry Pratchett."')
    return
  }
  const known = h.spells.find(s => s.otyp === otyp)
  if (known && known.know > KEEN / 10) {
    g.pline(`You know "${spellName(otyp)}" quite well already.`)
    return
  }
  const lev = spellLevel(otyp)
  const delay = objDef(otyp).delay * lev
  let tooHard = false
  if (!book.blessed) {
    if (book.cursed) tooHard = true
    else {
      const readAbility = h.player.attributes.intelligence + 4 + Math.floor(h.player.level / 2) - 2 * lev
      if (g.rng.rnd(20) > readAbility) tooHard = true
    }
  }
  if (tooHard) {
    g.timed(() => {
      const gone = cursedBook(g, book)
      g.w.knowledge.discover(otyp)
      if (gone || !g.rng.rn2(3)) {
        if (!gone) g.pline('The spellbook crumbles to dust!')
        h.inv.useUp(book)
      }
      return true
    })
    return
  }
  checkUnpaidUsage(g, book)
  breakConduct(g, 'literate')
  g.pline('You begin to memorize the runes.')
  // you're studying
  g.exercise('wisdom', true)
  let left = delay
  g.setOccupation({
    name: 'studying',
    step: () => {
      if (--left > 0) return true
      g.w.knowledge.discover(otyp)
      const studied = (book.recharged ?? 0) + 1
      book.recharged = studied
      if (known) {
        known.know = KEEN
        g.pline(`Your knowledge of "${spellName(otyp)}" is keener.`)
      } else if (h.spells.length >= 52) {
        g.pline('You cannot learn any more spells.')
      } else {
        h.spells.push({ otyp, know: KEEN })
        g.pline(`You learn "${spellName(otyp)}".`)
      }
      if (studied > MAX_SPELL_STUDY) {
        g.pline('This spellbook is too faint to be read any more.')
        book.otyp = ObjectType.SPE_BLANK_PAPER
      }
      return false
    },
    interrupted: () => g.pline('You stop studying.')
  })
}

/** spell.c age_spells() */
export function ageSpells(g: GameEngine): void {
  for (const s of g.w.hero.spells) if (s.know > 0) s.know--
}

/** one known spell as spell.c dospellmenu() lists it (the Spells tab and the cast menu) */
export interface SpellRow {
  letter: string
  name: string
  level: number
  school: string
  /** chance of failure, percent */
  fail: number
  /** how well it is remembered, percent; 0 when forgotten */
  retention: number
}

export function spellRows(g: GameEngine): SpellRow[] {
  const letters = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'
  const school = (otyp: number) => ['attack', 'healing', 'divination', 'enchantment', 'clerical', 'escape', 'matter'][spellSkill(otyp) - P.P_ATTACK_SPELL] ?? '?'
  return g.w.hero.spells.map((s, i) => ({
    letter: letters[i],
    name: spellName(s.otyp),
    level: spellLevel(s.otyp),
    school: school(s.otyp),
    fail: 100 - percentSuccess(g, s.otyp),
    retention: s.know <= 0 ? 0 : Math.ceil((s.know / KEEN) * 100)
  }))
}

/** the spell menu's lines (spell.c dospellmenu()) */
function spellEntries(g: GameEngine) {
  const spells = g.w.hero.spells
  return [
    { text: '    Name                 Level Category     Fail Retention', heading: true },
    ...spellRows(g).map((r, i) => ({
      letter: r.letter,
      text: `${r.name.padEnd(20)} ${String(r.level).padStart(4)}  ${r.school.padEnd(12)} ${String(r.fail).padStart(3)}%  ${r.retention ? `${r.retention}%` : '(gone)'}`,
      value: spells[i]
    }))
  ]
}

/** spell.c docast(): pick a spell from the menu and cast it */
export function docast(g: GameEngine): void {
  const h = g.w.hero
  if (!h.spells.length) {
    g.pline("You don't know any spells right now.")
    return
  }
  const entries = spellEntries(g)
  // getspell(): rejections before choosing a spell
  if (rejectCasting(g)) return
  g.menu('Choose which spell to cast', entries, 'one', chosen => {
    if (!chosen.length) return
    castSpell(g, chosen[0].value as KnownSpell)
  })
}

/** spell.c rejectcasting(): stunned, unable to chant, or no free hand; true if refused */
function rejectCasting(g: GameEngine): boolean {
  const h = g.w.hero
  const form = g.heroForm()
  if (h.timeouts.stun) {
    g.pline('You are too impaired to cast a spell.')
    return true
  }
  // can_chant()
  if (h.timeouts.strangled || (form && (form.sound === MonsterSound.MS_SILENT || form.sound === MonsterSound.MS_BUZZ ||
    form.sound === MonsterSound.MS_BURBLE || (form.flags1 & MonsterFlags1.M1_NOHEAD)))) {
    g.pline('You are unable to chant the incantation.')
    return true
  }
  // freehand(): a welded two-hander, or a welded weapon and a cursed shield
  const wep = h.inv.weapon
  const welded = wep && wep.cursed && (objDef(wep.otyp).objectClass === ObjectClass.WEAPON_CLASS || wep.otyp === ObjectType.TIN_OPENER || (objDef(wep.otyp).skill ?? 0) !== 0)
  const shield = h.inv.getEquipped(EquipmentSlot.SHIELD)
  if (welded && (objDef(wep.otyp).big || shield?.cursed)) {
    g.pline('Your arms are not free to cast!')
    return true
  }
  return false
}

/** spell.c spell_backfire(): casting a forgotten spell */
function spellBackfire(g: GameEngine, otyp: number): void {
  const t = g.w.hero.timeouts
  const duration = (spellLevel(otyp) + 1) * 3
  switch (g.rng.rn2(10)) {
    case 0: case 1: case 2: case 3:
      t.confusion += duration
      break
    case 4: case 5: case 6:
      t.confusion += Math.floor((2 * duration) / 3)
      t.stun += Math.floor(duration / 3)
      break
    case 7: case 8:
      t.stun += Math.floor((2 * duration) / 3)
      t.confusion += Math.floor(duration / 3)
      break
    default:
      t.stun += duration
  }
}

/** spell.c spelleffects() */
export function castSpell(g: GameEngine, spell: KnownSpell, atme = false): void {
  const h = g.w.hero
  const p = h.player
  const otyp = spell.otyp
  const energy = spellLevel(otyp) * 5
  if (rejectCasting(g)) return
  if (spell.know <= 0) {
    g.pline('Your knowledge of this spell is twisted.')
    g.pline('It invokes nightmarish images in your mind...')
    g.timed(() => {
      spellBackfire(g, otyp)
      return true
    })
    return
  } else if (spell.know <= KEEN / 200) g.pline('You strain to recall the spell.')
  else if (spell.know <= KEEN / 40) g.pline('You have difficulty remembering the spell.')
  else if (spell.know <= KEEN / 20) g.pline('Your knowledge of this spell is growing faint.')
  else if (spell.know <= KEEN / 10) g.pline('Your recall of this spell is gradually fading.')
  if (h.hunger <= 10 && otyp !== ObjectType.SPE_DETECT_FOOD) {
    g.pline('You are too hungry to cast that spell.')
    return
  }
  if (p.attributes.strength < 4 && otyp !== ObjectType.SPE_RESTORE_ABILITY) {
    g.pline('You lack the strength to cast spells.')
    return
  }
  // check_capacity()
  if (h.inv.capacity(g.carryStats()) >= Encumbrance.EXT_ENCUMBER) {
    g.pline('Your concentration falters while carrying so much stuff.')
    g.timed(() => true)
    return
  }
  // the Amulet drains energy; the turn is used even if the spell then can't be cast
  let res = false
  if (haveAmulet(g) && p.energy >= energy) {
    g.pline('You feel the amulet draining your energy away.')
    p.energy = Math.max(0, p.energy - g.rng.rnd(2 * energy))
    res = true
  }
  if (energy > p.energy) {
    g.pline("You don't have enough energy to cast that spell.")
    if (res) g.timed(() => true)
    return
  }
  // hunger cost (Wizards with high Int pay less; detect food costs none)
  let hungr = otyp === ObjectType.SPE_DETECT_FOOD ? 0 : energy * 2
  if (p.role === 'Wizard') {
    const intel = p.attributes.intelligence
    if (intel >= 17) hungr = 0
    else if (intel === 16) hungr = Math.floor(hungr / 4)
    else if (intel === 15) hungr = Math.floor(hungr / 2)
  }
  if (hungr > h.hunger - 3) hungr = Math.max(0, h.hunger - 3)
  const doCast = (dx: number, dy: number, dz: number) => g.timed(() => {
    h.hunger -= hungr
    g.newuhs(true)
    const chance = percentSuccess(g, otyp)
    if (h.timeouts.confusion || g.rng.rnd(100) > chance) {
      g.pline('You fail to cast the spell correctly.')
      p.energy -= Math.floor(energy / 2)
      return true
    }
    p.energy -= energy
    // exercise the school
    const sk = h.skills[spellSkill(otyp)]
    if (sk && sk.level > 0) sk.advance += spellLevel(otyp)
    g.exercise('wisdom', true)
    spellEffect(g, otyp, dx, dy, dz)
    return true
  })
  const def = objDef(otyp)
  // skilled fireballs and cones of cold are aimed at a spot, not a direction
  const thrown = (otyp === ObjectType.SPE_FIREBALL || otyp === ObjectType.SPE_CONE_OF_COLD) && roleSkill(g, otyp) >= SkillLevel.P_SKILLED
  // jumping picks its own spot (spelleffects() asks no direction for it)
  if (atme || def.direction === 1 || thrown || otyp === ObjectType.SPE_JUMPING) doCast(0, 0, 0)
  else g.getdir('In what direction?', doCast)
}

/** P_SKILL(spell_skilltype()): the hero's skill in the spell's school */
function roleSkill(g: GameEngine, otyp: number): number {
  return g.w.hero.skills[spellSkill(otyp)]?.level ?? SkillLevel.P_UNSKILLED
}

/** spell.c throwspell() and the explosions of a skilled fireball or cone of cold */
function throwSpell(g: GameEngine, otyp: number): void {
  const h = g.w.hero
  if (g.level.special === 'water') {
    g.pline('You had better wait for the sun to come out.')
    return
  }
  g.getpos('Where do you want to cast the spell?', cc => {
    if (!cc) return
    if (Math.max(Math.abs(cc.x - g.heroPos.x), Math.abs(cc.y - g.heroPos.y)) > 10) {
      g.pline('The spell dissipates over the distance!')
      return
    }
    if (h.uswallow) {
      g.pline('The spell is cut short!')
      cc = { ...g.heroPos }
    } else if ((!g.cansee(cc.x, cc.y) && !monsterManager.getMonsterAt(cc.x, cc.y, g.z)) || IS_STWALL(g.level.at(cc.x, cc.y).typ)) {
      g.pline('Your mind fails to lock onto that location!')
      return
    }
    const type = otyp - ObjectType.SPE_MAGIC_MISSILE + 10
    let n = g.rng.rnd(8) + 1
    let x = cc.x
    let y = cc.y
    while (n-- && !g.isGameOver()) {
      explode(g, x, y, type, spellDamageBonus(g, Math.floor(h.player.level / 2) + 1), 'other', `${otyp === ObjectType.SPE_FIREBALL ? 'fireball' : 'cone of cold'}`)
      x = cc.x + g.rng.rnd(3) - 2
      y = cc.y + g.rng.rnd(3) - 2
      // off the map, out of sight or into a wall: back to the center
      if (!g.level.isOk(x, y) || !g.cansee(x, y) || IS_STWALL(g.level.at(x, y).typ) || h.uswallow) {
        x = cc.x
        y = cc.y
      }
    }
    g.updateVision()
  })
}

/** The effects, mostly by delegating to the matching wand or scroll */
function spellEffect(g: GameEngine, otyp: number, dx: number, dy: number, dz: number): void {
  const h = g.w.hero
  const p = h.player
  const asItem = (t: number): ItemInstance => ({ oid: 0, otyp: t, quan: 1, spe: 1, blessed: false, cursed: false, known: true, bknown: true, age: g.w.turn })
  const nd = Math.floor(p.level / 2) + 1
  switch (otyp) {
    case ObjectType.SPE_FORCE_BOLT: return zapImmediate(g, asItem(ObjectType.WAN_STRIKING), dx, dy, dz)
    case ObjectType.SPE_MAGIC_MISSILE: return zapRay(g, asItem(ObjectType.WAN_MAGIC_MISSILE), dx, dy, dz, nd)
    case ObjectType.SPE_SLEEP: return zapRay(g, asItem(ObjectType.WAN_SLEEP), dx, dy, dz, nd)
    case ObjectType.SPE_CONE_OF_COLD:
      if (roleSkill(g, otyp) >= SkillLevel.P_SKILLED) return throwSpell(g, otyp)
      return zapRay(g, asItem(ObjectType.WAN_COLD), dx, dy, dz, nd, 'cone of cold')
    case ObjectType.SPE_FIREBALL:
      if (roleSkill(g, otyp) >= SkillLevel.P_SKILLED) return throwSpell(g, otyp)
      return zapRay(g, asItem(ObjectType.WAN_FIRE), dx, dy, dz, nd, 'fireball')
    case ObjectType.SPE_DRAIN_LIFE:
    case ObjectType.SPE_STONE_TO_FLESH:
      return zapImmediate(g, asItem(otyp), dx, dy, dz)
    case ObjectType.SPE_CREATE_FAMILIAR:
      makeFamiliar(g, g.heroPos.x, g.heroPos.y)
      return
    case ObjectType.SPE_LEVITATION:
    case ObjectType.SPE_RESTORE_ABILITY: {
      // high skill acts like a blessed potion
      const pseudo = asItem(otyp)
      pseudo.blessed = roleSkill(g, otyp) >= SkillLevel.P_SKILLED
      peffects(g, pseudo)
      return
    }
    case ObjectType.SPE_JUMPING:
      jump(g, Math.max(roleSkill(g, otyp), 1), took => { if (!took) g.pline('Nothing happens.') })
      return
    case ObjectType.SPE_FINGER_OF_DEATH: return zapRay(g, asItem(ObjectType.WAN_DEATH), dx, dy, dz, nd)
    case ObjectType.SPE_DIG: return zapRay(g, asItem(ObjectType.WAN_DIGGING), dx, dy, dz)
    case ObjectType.SPE_KNOCK: return zapImmediate(g, asItem(ObjectType.WAN_OPENING), dx, dy, dz)
    case ObjectType.SPE_WIZARD_LOCK: return zapImmediate(g, asItem(ObjectType.WAN_LOCKING), dx, dy, dz)
    case ObjectType.SPE_SLOW_MONSTER: return zapImmediate(g, asItem(ObjectType.WAN_SLOW_MONSTER), dx, dy, dz)
    case ObjectType.SPE_TELEPORT_AWAY: return zapImmediate(g, asItem(ObjectType.WAN_TELEPORTATION), dx, dy, dz)
    case ObjectType.SPE_POLYMORPH: return zapImmediate(g, asItem(ObjectType.WAN_POLYMORPH), dx, dy, dz)
    case ObjectType.SPE_CANCELLATION: return zapImmediate(g, asItem(ObjectType.WAN_CANCELLATION), dx, dy, dz)
    case ObjectType.SPE_TURN_UNDEAD: return zapImmediate(g, asItem(ObjectType.WAN_UNDEAD_TURNING), dx, dy, dz)
    case ObjectType.SPE_LIGHT: return litroom(g, true)
    case ObjectType.SPE_DETECT_UNSEEN: return zapNodir(g, asItem(ObjectType.WAN_SECRET_DOOR_DETECTION))
    case ObjectType.SPE_CREATE_MONSTER: return zapNodir(g, asItem(ObjectType.WAN_CREATE_MONSTER))
    case ObjectType.SPE_HEALING:
      g.pline('You feel better.')
      return healup(g, g.rng.dice(6, 4), 0, false, false)
    case ObjectType.SPE_EXTRA_HEALING:
      g.pline('You feel much better.')
      return healup(g, g.rng.dice(6, 8), 0, false, false)
    case ObjectType.SPE_CURE_BLINDNESS:
      return healup(g, 0, 0, false, true)
    case ObjectType.SPE_CURE_SICKNESS:
      if (h.timeouts.sick) g.pline('You are no longer ill.')
      if (h.timeouts.slimed) g.makeSlimed(0, 'The slime disappears!')
      h.timeouts.sick = 0
      h.timeouts.sickVomitable = false
      return
    case ObjectType.SPE_HASTE_SELF:
      g.pline('You are suddenly moving much faster.')
      h.timeouts.fast += g.rng.rn1(10, 100)
      return
    case ObjectType.SPE_INVISIBILITY:
      g.pline("Gee!  All of a sudden, you can't see yourself.")
      p.intrinsics.add('invisible')
      return
    case ObjectType.SPE_PROTECTION: {
      const gain = Math.max(1, Math.floor(p.level / 10) + 1)
      h.spellProtection = (h.spellProtection ?? 0) + gain
      g.pline(`The air around you begins to shimmer with ${an(hcolor(g, 'golden'))} haze.`)
      return
    }
    case ObjectType.SPE_DETECT_MONSTERS: {
      // high skill works like a blessed potion
      const pseudo = asItem(otyp)
      pseudo.blessed = roleSkill(g, otyp) >= SkillLevel.P_SKILLED
      peffects(g, pseudo)
      return
    }
    case ObjectType.SPE_DETECT_FOOD:
      seffects(g, asItem(ObjectType.SCR_FOOD_DETECTION))
      return
    case ObjectType.SPE_DETECT_TREASURE:
      seffects(g, asItem(ObjectType.SCR_GOLD_DETECTION))
      return
    case ObjectType.SPE_MAGIC_MAPPING:
      seffects(g, asItem(ObjectType.SCR_MAGIC_MAPPING))
      return
    case ObjectType.SPE_CLAIRVOYANCE:
      if (g.clairvoyanceBlocked()) {
        g.pline('You sense a pointy hat on top of your head.')
        return
      }
      g.doVicinityMap()
      g.pline('You have a vision of your surroundings.')
      return
    case ObjectType.SPE_IDENTIFY:
      seffects(g, asItem(ObjectType.SCR_IDENTIFY))
      return
    case ObjectType.SPE_REMOVE_CURSE:
      seffects(g, asItem(ObjectType.SCR_REMOVE_CURSE))
      return
    case ObjectType.SPE_CONFUSE_MONSTER:
      seffects(g, asItem(ObjectType.SCR_CONFUSE_MONSTER))
      return
    case ObjectType.SPE_CAUSE_FEAR:
      seffects(g, asItem(ObjectType.SCR_SCARE_MONSTER))
      return
    case ObjectType.SPE_CHARM_MONSTER:
      for (const mon of monsterManager.getMonstersOnLevel(g.z)) {
        // spell.c: charm monster works like an uncursed scroll of taming
        if (Math.max(Math.abs(mon.position.x - g.heroPos.x), Math.abs(mon.position.y - g.heroPos.y)) <= 1 && !mon.ridden) maybeTame(g, mon, false)
      }
      return
    default:
      g.pline(`You cast ${spellName(otyp)}, but its effect is not ported yet.`)
  }
}

/** for the spells menu in tests */
export const SPELLBOOKS = OBJECT_LIST.filter(d => d.objectClass === ObjectClass.SPBOOK_CLASS)
