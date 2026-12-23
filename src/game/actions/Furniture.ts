// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Thrones and sinks.
 *
 *   sit.c     dosit() on a throne, take_gold()
 *   fountain.c drinksink(), breaksink()
 *   do.c      dosinkring(), teleport_sink(), polymorph_sink()
 *   dokick.c  kicking thrones and sinks
 */

import type { GameEngine } from '../GameEngine'
import { fruitname, makeplural } from '../items/Items'
import { hcolor } from '../Hallucination'
import { ObjectClass } from '../../types/objects'
import { MonsterFlags1, MonsterFlags2 } from '../../data/generated/nethackConstants'
import { MONSTER_LIST } from '../../data/monsters'
import { ObjectType, objDef, type ItemInstance } from '../items/Items'
import { Terrain } from '../world/Level'
import { makemon } from '../monsters/MonsterGen'
import { courtmon } from '../world/SpecialRooms'
import { aggravate, rndcurse } from '../quest/Endgame'
import { polyself } from '../hero/Polyself'
import { changeLuck } from './Pray'
import { makewish, peffects, doMapping, identifyPack, doGenocide } from './ItemActions'

/** rm.h looted flags: a sink's pudding, dish washer and ring; a throne's treasure */
export const S_LPUDDING = 1
export const S_LDWASHER = 2
export const S_LRING = 4
export const T_LOOTED = 1

const ATTRS = ['strength', 'intelligence', 'wisdom', 'dexterity', 'constitution', 'charisma'] as const
const pm = (name: string) => MONSTER_LIST.findIndex(m => m.name === name)

/** a monster appears next to the hero (makemon at u.ux, u.uy) */
function makemonNear(g: GameEngine, mndx: number | null): ReturnType<typeof makemon> {
  const spot = g.nearbyFree(g.heroPos)
  if (!spot) return null
  const mon = makemon(g.rng, mndx, spot.x, spot.y, g.level, g.heroForMonsters(), g.w.turn)
  g.updateVision()
  return mon
}

/** a random object of a class, at a spot (mkobj_at) */
function mkobjAt(g: GameEngine, oclass: ObjectClass, x: number, y: number): ItemInstance {
  const o = g.randomObject(oclass)
  g.level.placeObject(o, x, y)
  return o
}

/* ------------------------------------------------------------------ */
/* thrones                                                             */
/* ------------------------------------------------------------------ */

/** sit.c take_gold() */
function takeGold(g: GameEngine): void {
  const h = g.w.hero
  const gold = h.inv.getItems().filter(o => o.otyp === ObjectType.GOLD_PIECE)
  for (const o of gold) h.inv.removeItem(o)
  g.pline(gold.length ? 'You notice you have no money!' : 'You feel a strange sensation.')
}

/** sit.c dosit(), IS_THRONE */
export function sitOnThrone(g: GameEngine): void {
  const h = g.w.hero
  const p = h.player
  const t = h.timeouts
  const { x, y } = g.heroPos
  const sire = h.female ? 'Dame' : 'Sire'
  g.pline('You sit on the opulent throne.')
  if (g.rng.rnd(6) > 4) {
    switch (g.rng.rnd(13)) {
      case 1:
        g.adjAttrib(ATTRS[g.rng.rn2(6)], -g.rng.rn1(4, 3))
        g.losehp(g.rng.rnd(10), 'cursed throne', 'killed by a')
        break
      case 2:
        g.adjAttrib(ATTRS[g.rng.rn2(6)], 1)
        break
      case 3: {
        const res = g.hasIntrinsic('shock_resistance')
        g.pline(`A${res ? 'n' : ' massive'} electric shock shoots through your body!`)
        g.losehp(res ? g.rng.rnd(6) : g.rng.rnd(30), 'electric chair', 'killed by a')
        break
      }
      case 4:
        g.pline('You feel much, much better!')
        if (p.hitPoints >= p.maxHitPoints - 5) p.maxHitPoints += 4
        p.hitPoints = p.maxHitPoints
        t.blind = 0
        t.sick = 0
        t.sickVomitable = false
        if (t.woundedLegs) {
          t.woundedLegs = 0
          g.pline('Your legs feel somewhat better.')
        }
        g.updateVision()
        break
      case 5:
        takeGold(g)
        break
      case 6:
        if (g.luckTotal() + g.rng.rn2(5) < 0) {
          g.pline('You feel your luck is changing.')
          changeLuck(g, 1)
        } else makewish(g)
        break
      case 7: {
        let cnt = g.rng.rnd(10)
        g.pline('A voice echoes:')
        g.pline(`"Thy audience hath been summoned, ${sire}!"`)
        while (cnt--) makemonNear(g, courtmon(g, g.level))
        break
      }
      case 8:
        g.pline('A voice echoes:')
        g.pline(`"By thine Imperious order, ${sire}..."`)
        doGenocide(g, true, false, true)
        break
      case 9:
        g.pline('A voice echoes:')
        g.pline('"A curse upon thee for sitting upon this most holy throne!"')
        if (g.luckTotal() > 0) {
          t.blind += g.rng.rn1(100, 250)
          g.updateVision()
          changeLuck(g, g.luckTotal() > 1 ? -g.rng.rnd(2) : -1)
        } else rndcurse(g)
        break
      case 10:
        if (g.luckTotal() < 0 || p.intrinsics.has('see_invisible')) {
          if (g.level.flags.nommap) {
            g.pline('A terrible drone fills your head!')
            t.confusion += g.rng.rnd(30)
          } else {
            g.pline('An image forms in your mind.')
            doMapping(g)
          }
        } else {
          g.pline('Your vision becomes clear.')
          p.intrinsics.add('see_invisible')
          g.updateVision()
        }
        break
      case 11:
        if (g.luckTotal() < 0) {
          g.pline('You feel threatened.')
          aggravate(g)
        } else {
          g.pline('You feel a wrenching sensation.')
          g.teleportHero()
        }
        break
      case 12:
        g.pline('You are granted an insight!')
        if (h.inv.getItems().length) identifyPack(g, g.rng.rn2(5))
        break
      case 13:
        g.pline('Your mind turns into a pretzel!')
        t.confusion += g.rng.rn1(7, 16)
        break
    }
  } else {
    const form = g.heroForm()
    g.pline(form && form.flags2 & MonsterFlags2.M2_PRINCE ? 'You feel very comfortable here.' : 'You feel somehow out of place...')
  }
  // the hero may have teleported away from it
  if (!g.rng.rn2(3) && g.level.at(x, y).typ === Terrain.THRONE) {
    g.level.at(x, y).typ = Terrain.ROOM
    g.level.at(x, y).looted = 0
    g.pline('The throne vanishes in a puff of logic.')
  }
}

/** dokick.c: kicking a throne; false means "Ouch!" */
export function kickThrone(g: GameEngine, x: number, y: number): boolean {
  const loc = g.level.at(x, y)
  if ((g.luckTotal() < 0 || loc.looted) && !g.rng.rn2(3)) {
    loc.typ = Terrain.ROOM
    loc.looted = 0
    mkgold(g, g.rng.rnd(200), x, y)
    g.pline(g.heroBlind() ? 'CRASH!  You destroy it.' : 'CRASH!  You destroy the throne.')
    g.updateVision()
    return true
  }
  if (g.luckTotal() > 0 && !g.rng.rn2(3) && !loc.looted) {
    mkgold(g, g.rng.rn1(201, 300), x, y)
    // ornamental gems: anything from dilithium crystals down to the worthless glass
    let i = Math.min(6, g.luckTotal() + 1)
    while (i--) {
      const o = g.newObject(g.rng.rn1(ObjectType.LUCKSTONE - ObjectType.DILITHIUM_CRYSTAL, ObjectType.DILITHIUM_CRYSTAL), false)
      g.level.placeObject(o, x, y)
    }
    g.pline(g.heroBlind() ? 'You kick something loose!' : 'You kick loose some ornamental coins and gems!')
    // no endless milking
    loc.looted = T_LOOTED
    return true
  }
  if (!g.rng.rn2(4)) {
    const d = g.w.dungeon.dungeons[g.level.id.dnum]
    if (g.level.id.dlevel < d.numLevels) {
      g.fallThrough(false)
      return true
    }
  }
  return false
}

function mkgold(g: GameEngine, amount: number, x: number, y: number): void {
  const o = g.newObject(ObjectType.GOLD_PIECE, false)
  o.quan = amount
  g.level.placeObject(o, x, y)
}

/* ------------------------------------------------------------------ */
/* sinks                                                               */
/* ------------------------------------------------------------------ */

/** fountain.c breaksink(): the pipes burst and leave a fountain */
export function breaksink(g: GameEngine, x: number, y: number): void {
  if (g.cansee(x, y) || (x === g.heroPos.x && y === g.heroPos.y)) g.pline('The pipes break!  Water spurts out!')
  const loc = g.level.at(x, y)
  loc.typ = Terrain.FOUNTAIN
  loc.looted = 0
  loc.blessedftn = false
  loc.fountainLooted = true
  g.updateVision()
}

/** fountain.c drinksink() */
export function drinksink(g: GameEngine): void {
  const h = g.w.hero
  const { x, y } = g.heroPos
  const loc = g.level.at(x, y)
  if (g.hasIntrinsic('levitation') || h.timeouts.levitation) {
    g.pline('You are floating high above the sink.')
    return
  }
  switch (g.rng.rn2(20)) {
    case 0:
      g.pline('You take a sip of very cold water.')
      break
    case 1:
      g.pline('You take a sip of very warm water.')
      break
    case 2:
      g.pline('You take a sip of scalding hot water.')
      if (g.hasIntrinsic('fire_resistance')) g.pline('It seems quite tasty.')
      else g.losehp(g.rng.rnd(6), 'sipping boiling water', 'killed by')
      break
    case 3: {
      const rat = makemonNear(g, pm('sewer rat'))
      if (!rat) g.pline('The sink seems quite dirty.')
      else g.pline(`Eek!  There's ${g.heroBlind() || !g.canSeeMonster(rat) ? 'something squirmy' : `a ${rat.monsterClass.name}`} in the sink!`)
      break
    }
    case 4: {
      // a random potion (never water) flows from the faucet, and is drunk
      let o = g.randomObject(ObjectClass.POTION_CLASS)
      while (o.otyp === ObjectType.POT_WATER) o = g.randomObject(ObjectClass.POTION_CLASS)
      const otyp = o.otyp
      o.cursed = o.blessed = false
      const color = (objDef(otyp).description ?? 'odd').replace(/ potion$/, '')
      g.pline(`Some ${g.heroBlind() ? 'odd' : hcolor(g, color)} liquid flows from the faucet.`)
      peffects(g, o)
      break
    }
    case 5:
      if (!((loc.looted ?? 0) & S_LRING)) {
        g.pline('You find a ring in the sink!')
        mkobjAt(g, ObjectClass.RING_CLASS, x, y)
        loc.looted = (loc.looted ?? 0) | S_LRING
      } else g.pline('Some dirty water backs up in the drain.')
      break
    case 6:
      breaksink(g, x, y)
      break
    case 7:
      g.pline('The water moves as though of its own will!')
      if (!makemonNear(g, pm('water elemental'))) g.pline('But it quiets down.')
      break
    case 8:
      g.pline('Yuk, this water tastes awful.')
      g.gainExperience(1)
      break
    case 9:
      g.pline('Gaggg... this tastes like sewage!  You vomit.')
      h.hunger -= g.rng.rn1(30 - h.player.attributes.constitution, 11)
      g.vomit()
      break
    case 10:
      g.pline('This water contains toxic wastes!')
      if (!g.hasIntrinsic('unchanging')) {
        g.pline('You undergo a freakish metamorphosis!')
        polyself(g, 0)
      }
      break
    case 11:
      g.pline('You hear clanking from the pipes...')
      break
    case 12:
      g.pline('You hear snatches of song from among the sewers...')
      break
    case 19:
      if (g.hallucinating()) g.pline('From the murky drain, a hand reaches up... --oops--')
      else sip(g)
      break
    default:
      sip(g)
  }
}

const sip = (g: GameEngine) => g.pline(`You take a sip of ${g.rng.rn2(3) ? (g.rng.rn2(2) ? 'cold' : 'warm') : 'hot'} water.`)

/** do.c polymorph_sink() */
function polymorphSink(g: GameEngine): void {
  const { x, y } = g.heroPos
  const loc = g.level.at(x, y)
  if (loc.typ !== Terrain.SINK) return
  const looted = !!loc.looted
  loc.looted = 0
  let what: string | null
  switch (g.rng.rn2(4)) {
    case 1:
      loc.typ = Terrain.THRONE
      if (looted) loc.looted = T_LOOTED
      what = 'a throne'
      break
    case 2:
      loc.typ = Terrain.ALTAR
      loc.altarAlign = g.rng.rn2(3) - 1
      what = 'an altar'
      break
    case 3:
      loc.typ = Terrain.GRAVE
      what = 'a grave'
      break
    default:
      loc.typ = Terrain.FOUNTAIN
      loc.blessedftn = false
      loc.fountainLooted = looted
      what = 'a fountain'
  }
  g.pline(what ? `The sink transforms into ${what}!` : 'The sink vanishes.')
  g.updateVision()
}

/** do.c teleport_sink(): true if the sink moved */
function teleportSink(g: GameEngine): boolean {
  const L = g.level
  let cx = 0
  let cy = 0
  let cnt = 0
  const ok = () => L.at(cx, cy).typ === Terrain.ROOM && !L.trapAt(cx, cy) && !L.engravings.has(`${cx},${cy}`)
  do {
    cx = g.rng.rnd(79)
    cy = g.rng.rn2(21)
  } while ((!L.isOk(cx, cy) || !ok() || g.cansee(cx, cy)) && cnt++ < 200)
  if (!L.isOk(cx, cy) || !ok()) return false
  const here = L.at(g.heroPos.x, g.heroPos.y)
  L.at(cx, cy).typ = Terrain.SINK
  L.at(cx, cy).looted = here.looted
  here.typ = Terrain.ROOM
  here.looted = 0
  g.updateVision()
  return true
}

/** do.c dosinkring(): a ring dropped down the drain shows what it does */
export function dosinkring(g: GameEngine, obj: ItemInstance): void {
  const h = g.w.hero
  const O = ObjectType
  const { x, y } = g.heroPos
  const blind = g.heroBlind()
  let ideed = true
  let nosink = false
  g.pline(`You drop ${g.itemName(obj)} down the drain.`)
  const giveBack = (msg: string) => {
    g.pline(msg)
    h.inv.removeItem(obj)
    obj.invlet = undefined
    g.level.placeObject(obj, x, y)
    g.w.knowledge.discover(obj.otyp)
  }
  switch (obj.otyp) {
    case O.RIN_SEARCHING:
      giveBack('You thought your ring got lost in the sink, but there it is!')
      return
    case O.RIN_SLOW_DIGESTION:
      giveBack('The ring is regurgitated!')
      return
    case O.RIN_LEVITATION: g.pline('The sink quivers upward for a moment.'); break
    case O.RIN_POISON_RESISTANCE: g.pline(`You smell rotten ${makeplural(fruitname(false))}.`); break
    case O.RIN_AGGRAVATE_MONSTER: g.pline(`Several ${g.hallucinating() ? 'mumakil' : 'flies'} buzz angrily around the sink.`); break
    case O.RIN_SHOCK_RESISTANCE: g.pline('Static electricity surrounds the sink.'); break
    case O.RIN_CONFLICT: g.pline('You hear loud noises coming from the drain.'); break
    case O.RIN_SUSTAIN_ABILITY: g.pline('The water flow seems fixed.'); break
    case O.RIN_GAIN_STRENGTH: g.pline(`The water flow seems ${obj.spe < 0 ? 'weak' : 'strong'}er now.`); break
    case O.RIN_GAIN_CONSTITUTION: g.pline(`The water flow seems ${obj.spe < 0 ? 'less' : 'great'}er now.`); break
    case O.RIN_INCREASE_ACCURACY: g.pline(`The water flow ${obj.spe < 0 ? 'misses' : 'hits'} the drain.`); break
    case O.RIN_INCREASE_DAMAGE: g.pline(`The water's force seems ${obj.spe < 0 ? 'small' : 'great'}er now.`); break
    case O.RIN_HUNGER: {
      ideed = false
      const pile = [...g.level.objectsAt(x, y)]
      for (const o of pile) {
        if (o.otyp === O.HEAVY_IRON_BALL || o.otyp === O.IRON_CHAIN || o.oartifact) continue
        if (!blind) {
          g.pline(`Suddenly, ${g.itemName(o)} ${o.quan > 1 ? 'vanish' : 'vanishes'} from the sink!`)
          ideed = true
        }
        g.level.removeObject(o, x, y)
      }
      break
    }
    case O.MEAT_RING: g.pline('Several flies buzz around the sink.'); break
    case O.RIN_TELEPORTATION:
      nosink = teleportSink(g)
      g.pline(`The sink ${nosink ? '' : 'momentarily '}vanishes.`)
      ideed = false
      break
    case O.RIN_POLYMORPH:
      polymorphSink(g)
      nosink = true
      ideed = g.level.at(x, y).typ !== Terrain.ROOM
      break
    default:
      ideed = false
  }
  if (!blind && !ideed) {
    ideed = true
    switch (obj.otyp) {
      case O.RIN_ADORNMENT: g.pline('The faucets flash brightly for a moment.'); break
      case O.RIN_REGENERATION: g.pline('The sink looks as good as new.'); break
      case O.RIN_INVISIBILITY: g.pline("You don't see anything happen to the sink."); break
      case O.RIN_FREE_ACTION: g.pline('You see the ring slide right down the drain!'); break
      case O.RIN_SEE_INVISIBLE: g.pline(`You see some ${g.hallucinating() ? 'oxygen molecules' : 'air'} in the sink.`); break
      case O.RIN_STEALTH: g.pline('The sink seems to blend into the floor for a moment.'); break
      case O.RIN_FIRE_RESISTANCE: g.pline('The hot water faucet flashes brightly for a moment.'); break
      case O.RIN_COLD_RESISTANCE: g.pline('The cold water faucet flashes brightly for a moment.'); break
      case O.RIN_PROTECTION_FROM_SHAPE_CHANGERS: g.pline('The sink looks nothing like a fountain.'); break
      case O.RIN_PROTECTION: g.pline(`The sink glows ${hcolor(g, obj.spe < 0 ? 'black' : 'silver')} for a moment.`); break
      case O.RIN_WARNING: g.pline(`The sink glows ${hcolor(g, 'white')} for a moment.`); break
      case O.RIN_TELEPORT_CONTROL: g.pline('The sink looks like it is being beamed aboard somewhere.'); break
      case O.RIN_POLYMORPH_CONTROL: g.pline('The sink momentarily looks like a regularly erupting geyser.'); break
      default: ideed = false
    }
  }
  // trycall(): the effect gives the ring away
  if (ideed) g.w.knowledge.discover(obj.otyp)
  else if (!nosink) g.pline('You hear the ring bouncing down the drainpipe.')
  h.inv.removeItem(obj)
  obj.invlet = undefined
  if (!g.rng.rn2(20) && !nosink) {
    g.pline(`The sink backs up, leaving ${g.itemName(obj)}.`)
    g.level.placeObject(obj, x, y)
  } else if (!g.rng.rn2(5)) {
    // it lodges in the pipes, to be dug up
    const key = `${x},${y}`
    g.level.buried.set(key, [...(g.level.buried.get(key) ?? []), obj])
  }
  g.updateVision()
}

/** dokick.c: kicking a sink; false means "Ouch!" */
export function kickSink(g: GameEngine, x: number, y: number): boolean {
  const loc = g.level.at(x, y)
  const looted = loc.looted ?? 0
  if (g.rng.rn2(5)) {
    g.pline('Klunk!  The pipes vibrate noisily.')
    return true
  }
  if (!(looted & S_LPUDDING) && !g.rng.rn2(3)) {
    if (g.heroBlind()) g.pline('You hear a gushing sound.')
    else g.pline(`A ${hcolor(g, 'black')} ooze gushes up from the drain!`)
    const spot = g.level.isDryPassable(x, y) ? { x, y } : g.nearbyFree({ x, y })
    if (spot) makemon(g.rng, pm('black pudding'), spot.x, spot.y, g.level, g.heroForMonsters(), g.w.turn)
    loc.looted = looted | S_LPUDDING
    g.updateVision()
    return true
  }
  if (!(looted & S_LDWASHER) && !g.rng.rn2(3)) {
    const female = !!g.w.hero.female
    const washer = female ? pm('incubus') : pm('succubus')
    g.pline(`${g.heroBlind() ? 'Something' : 'The dish washer'} returns!`)
    makemon(g.rng, washer, x, y, g.level, g.heroForMonsters(), g.w.turn)
    loc.looted = looted | S_LDWASHER
    g.updateVision()
    return true
  }
  if (!g.rng.rn2(3)) {
    g.pline(`Flupp! ${g.heroBlind() ? 'You hear a sloshing sound' : 'Muddy waste pops up from the drain'}.`)
    if (!(looted & S_LRING)) {
      if (!g.heroBlind()) g.pline('You see a ring shining in its midst.')
      mkobjAt(g, ObjectClass.RING_CLASS, x, y)
      loc.looted = looted | S_LRING
    }
    return true
  }
  return false
}

/** sit.c dosit() on a sink */
export function sitOnSink(g: GameEngine): void {
  const form = g.heroForm()
  g.pline('You sit on the sink.')
  g.pline(`Your ${form && !(form.flags1 & MonsterFlags1.M1_HUMANOID) ? 'underside' : 'rump'} gets wet.`)
}
