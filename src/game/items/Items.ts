// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Object instances, generation and naming.
 *
 * Ports of NetHack 3.6.7:
 *  - mkobj.c   mkobj(), mksobj(), mkbox_cnts(), blessorcurse(), rne(), mkgold()
 *  - o_init.c  shuffle_all() / obj_shuffle_range() (random appearances)
 *  - objnam.c  xname() / doname() / makeplural() / an()
 *
 * Object types come from the generated objects[] table (OBJECT_LIST),
 * addressed by their NetHack object number (ObjectType).
 */

import type { ObjectDefinition } from '../../types/objects'
import { ObjectClass, ArmorType, DirectionType, ObjectMaterial, WeaponSkill } from '../../types/objects'
import { OBJECT_LIST, ObjectType, EXTRA_DESCRIPTIONS } from '../../data/generated/objectData'
import { MONSTER_LIST } from '../../data/generated/monsterData'
import { NetHackSkill } from '../../data/generated/nethackConstants'
import type { RandomNumberGenerator } from '../../utils/rng'
import { mkArtifact, getArtifact } from './Artifacts'
import { initFood, foodName } from './FoodData'

export { ObjectType }

/** One object in the world (a subset of NetHack's struct obj). */
export interface ItemInstance {
  oid: number          // unique id (o_id)
  otyp: number         // object type (index into objects[])
  quan: number
  spe: number          // enchantment or charges
  blessed: boolean
  cursed: boolean
  known: boolean       // enchantment / charges known
  bknown: boolean      // bless/curse status known
  invlet?: string      // inventory letter when carried
  corpsenm?: number    // monster type for corpses
  age: number          // turn created (corpse freshness)
  recharged?: number
  /** a heavy iron ball made heavier by repeated punishment */
  extraWeight?: number
  /** an egg: the turn it hatches */
  hatchAt?: number
  /** a Rider's corpse: the turn it rises again */
  reviveAt?: number
  /** #invoke turned this artifact's property on (W_ARTI) */
  invoked?: boolean
  /** container contents (Has_contents / cobj) */
  contents?: ItemInstance[]
  olocked?: boolean    // box or chest is locked
  obroken?: boolean    // its lock is broken
  otrapped?: boolean   // box or chest, or a door, is booby-trapped
  lamplit?: boolean    // lamp, lantern or candle is burning
  opoisoned?: boolean  // poisoned missile
  oeroded?: number     // rust / burn (0..3)
  oeroded2?: number    // corrosion / rot (0..3)
  erodeproof?: boolean
  rknown?: boolean     // erodeproofing known
  greased?: boolean    // coated with grease (protects from rust and corrosion)
  /** shop state: unpaid when picked up in a shop, no_charge when the shk lets you have it */
  unpaid?: boolean
  noCharge?: boolean
  /** statue/figurine flags, or a corpse that will revive */
  ospe?: number
  /** user-assigned type or object name */
  oname?: string
  /** the hero dropped or threw it (a pet treat counts as a reward) */
  fromHero?: boolean
  /** was_thrown: the hero threw it (pickup_thrown) */
  wasThrown?: boolean
  /** a leash: the monster it is tied to (leashmon) */
  leashmon?: string
  /** a corpse of a former pet (has_omonst with mtame) */
  wasTame?: boolean
  /** potion.c: a diluted potion */
  odiluted?: boolean
  /** artifact number (artilist index), 0 or undefined if none */
  oartifact?: number
  /** turns of light left for lamps/candles */
  lightTurns?: number
}

/** objects[] indexed by object number (placeholders are undefined). */
const OBJECTS: (ObjectDefinition | undefined)[] = []
for (const def of OBJECT_LIST) OBJECTS[def.id] = def

export function objDef(otyp: number): ObjectDefinition {
  const def = OBJECTS[otyp]
  if (!def) throw new Error(`no object type ${otyp}`)
  return def
}

/** First object number of each class (o_init.c bases[]) */
const bases: Record<number, number> = {}
for (let i = OBJECTS.length - 1; i >= 0; i--) {
  const def = OBJECTS[i]
  if (def) bases[def.objectClass] = i
}

let nextOid = 1
export function setNextOid(n: number): void {
  nextOid = n
}
export function getNextOid(): number {
  return nextOid
}

/* ------------------------------------------------------------------ */
/* Random helpers                                                      */
/* ------------------------------------------------------------------ */

/** rne(x): mostly 1, occasionally higher (rnd.c) */
export function rne(rng: RandomNumberGenerator, x: number, ulevel: number): number {
  const utmp = ulevel < 15 ? 5 : Math.floor(ulevel / 3)
  let tmp = 1
  while (tmp < utmp && !rng.rn2(x)) tmp++
  return tmp
}

function blessorcurse(rng: RandomNumberGenerator, obj: ItemInstance, chance: number): void {
  if (obj.blessed || obj.cursed) return
  if (!rng.rn2(chance)) {
    if (!rng.rn2(2)) obj.cursed = true
    else obj.blessed = true
  }
}

function curse(obj: ItemInstance): void {
  obj.blessed = false
  obj.cursed = true
}

const isMultigen = (def: ObjectDefinition) =>
  def.objectClass === ObjectClass.WEAPON_CLASS &&
  (def.skill ?? 0) >= -NetHackSkill.P_SHURIKEN && (def.skill ?? 0) <= -NetHackSkill.P_BOW

/* ------------------------------------------------------------------ */
/* Object creation                                                     */
/* ------------------------------------------------------------------ */

export interface CreateContext {
  rng: RandomNumberGenerator
  turn: number
  ulevel: number
  /** picks a random monster number for corpses/figurines (rndmonnum) */
  randomMonster?: () => number
  /** level difficulty, for gold inside boxes */
  depth?: number
}

/** Create an object of a given type (mksobj); artif allows a random artifact. */
export function mksobj(ctx: CreateContext, otyp: number, init = true, artif = false): ItemInstance {
  const { rng } = ctx
  const def = objDef(otyp)
  const obj: ItemInstance = {
    oid: nextOid++,
    otyp,
    quan: 1,
    spe: 0,
    blessed: false,
    cursed: false,
    known: !def.usesKnown,
    bknown: false,
    age: ctx.turn
  }

  if (init) {
    switch (def.objectClass) {
      case ObjectClass.WEAPON_CLASS:
        obj.quan = isMultigen(def) ? rng.rn1(6, 6) : 1
        if (!rng.rn2(11)) {
          obj.spe = rne(rng, 3, ctx.ulevel)
          obj.blessed = !!rng.rn2(2)
        } else if (!rng.rn2(10)) {
          curse(obj)
          obj.spe = -rne(rng, 3, ctx.ulevel)
        } else blessorcurse(rng, obj, 10)
        if (artif && !rng.rn2(20)) mkArtifact(n => rng.rn2(n), obj)
        break
      case ObjectClass.FOOD_CLASS:
        if (otyp === ObjectType.SLIME_MOLD) {
          obj.spe = currentFruitId
          madeFruit = true
        }
        if (otyp === ObjectType.CORPSE) {
          obj.corpsenm = ctx.randomMonster ? ctx.randomMonster() : 0
        } else if ((otyp === ObjectType.TIN || otyp === ObjectType.EGG) && ctx.randomMonster) {
          initFood(rng, obj, ctx.randomMonster, ctx.turn)
          if (!rng.rn2(6)) obj.quan = 2
        } else if (otyp === ObjectType.KELP_FROND) {
          obj.quan = rng.rnd(2)
        } else if (otyp !== ObjectType.MEAT_RING && !rng.rn2(6)) {
          obj.quan = 2
        }
        break
      case ObjectClass.GEM_CLASS:
        if (otyp === ObjectType.LOADSTONE) curse(obj)
        else if (otyp === ObjectType.ROCK) obj.quan = rng.rn1(6, 6)
        else if (otyp !== ObjectType.LUCKSTONE && !rng.rn2(6)) obj.quan = 2
        break
      case ObjectClass.TOOL_CLASS:
        switch (otyp) {
          case ObjectType.CHEST:
          case ObjectType.LARGE_BOX:
            obj.olocked = !!rng.rn2(5)
            obj.otrapped = !rng.rn2(10)
            mkboxContents(ctx, obj)
            break
          case ObjectType.ICE_BOX:
          case ObjectType.SACK:
          case ObjectType.OILSKIN_SACK:
          case ObjectType.BAG_OF_HOLDING:
            mkboxContents(ctx, obj)
            break
          case ObjectType.TALLOW_CANDLE:
          case ObjectType.WAX_CANDLE:
            obj.spe = 1
            obj.lightTurns = otyp === ObjectType.WAX_CANDLE ? 400 : 200
            obj.quan = 1 + (rng.rn2(2) ? rng.rn2(7) : 0)
            blessorcurse(rng, obj, 5)
            break
          case ObjectType.BRASS_LANTERN:
          case ObjectType.OIL_LAMP:
            obj.spe = 1
            obj.lightTurns = rng.rn1(500, 1000)
            blessorcurse(rng, obj, 5)
            break
          case ObjectType.MAGIC_LAMP:
            obj.spe = 1
            blessorcurse(rng, obj, 2)
            break
          case ObjectType.EXPENSIVE_CAMERA:
          case ObjectType.TINNING_KIT:
          case ObjectType.MAGIC_MARKER:
            obj.spe = rng.rn1(70, 30)
            break
          case ObjectType.CAN_OF_GREASE:
            obj.spe = rng.rnd(25)
            blessorcurse(rng, obj, 10)
            break
          case ObjectType.CRYSTAL_BALL:
            obj.spe = rng.rnd(5)
            blessorcurse(rng, obj, 2)
            break
          case ObjectType.HORN_OF_PLENTY:
          case ObjectType.BAG_OF_TRICKS:
            obj.spe = rng.rnd(20)
            break
          case ObjectType.FIGURINE:
            obj.corpsenm = ctx.randomMonster ? ctx.randomMonster() : 0
            blessorcurse(rng, obj, 4)
            break
          case ObjectType.BELL_OF_OPENING:
            obj.spe = 3
            break
          case ObjectType.MAGIC_FLUTE:
          case ObjectType.MAGIC_HARP:
          case ObjectType.FROST_HORN:
          case ObjectType.FIRE_HORN:
          case ObjectType.DRUM_OF_EARTHQUAKE:
            obj.spe = rng.rn1(5, 4)
            break
        }
        break
      case ObjectClass.AMULET_CLASS:
        if (rng.rn2(10) && (otyp === ObjectType.AMULET_OF_STRANGULATION ||
          otyp === ObjectType.AMULET_OF_CHANGE || otyp === ObjectType.AMULET_OF_RESTFUL_SLEEP)) {
          curse(obj)
        } else blessorcurse(rng, obj, 10)
        break
      case ObjectClass.POTION_CLASS:
      case ObjectClass.SCROLL_CLASS:
        blessorcurse(rng, obj, 4)
        break
      case ObjectClass.SPBOOK_CLASS:
        blessorcurse(rng, obj, 17)
        break
      case ObjectClass.ARMOR_CLASS:
        if (rng.rn2(10) && (otyp === ObjectType.FUMBLE_BOOTS || otyp === ObjectType.LEVITATION_BOOTS ||
          otyp === ObjectType.HELM_OF_OPPOSITE_ALIGNMENT || otyp === ObjectType.GAUNTLETS_OF_FUMBLING ||
          !rng.rn2(11))) {
          curse(obj)
          obj.spe = -rne(rng, 3, ctx.ulevel)
        } else if (!rng.rn2(10)) {
          obj.blessed = !!rng.rn2(2)
          obj.spe = rne(rng, 3, ctx.ulevel)
        } else blessorcurse(rng, obj, 10)
        if (artif && !rng.rn2(40)) mkArtifact(n => rng.rn2(n), obj)
        break
      case ObjectClass.WAND_CLASS:
        if (otyp === ObjectType.WAN_WISHING) obj.spe = rng.rnd(3)
        else obj.spe = rng.rn1(5, def.direction === DirectionType.NODIR ? 11 : 4)
        blessorcurse(rng, obj, 17)
        obj.recharged = 0
        break
      case ObjectClass.RING_CLASS:
        if (def.charged) {
          blessorcurse(rng, obj, 3)
          if (rng.rn2(10)) {
            const sign = obj.blessed ? 1 : obj.cursed ? -1 : 0
            if (rng.rn2(10) && sign) obj.spe = sign * rne(rng, 3, ctx.ulevel)
            else obj.spe = rng.rn2(2) ? rne(rng, 3, ctx.ulevel) : -rne(rng, 3, ctx.ulevel)
          }
          if (obj.spe === 0) obj.spe = rng.rn2(4) - rng.rn2(3)
          if (obj.spe < 0 && rng.rn2(5)) curse(obj)
        } else if (rng.rn2(10) && (otyp === ObjectType.RIN_TELEPORTATION || otyp === ObjectType.RIN_POLYMORPH ||
          otyp === ObjectType.RIN_AGGRAVATE_MONSTER || otyp === ObjectType.RIN_HUNGER || !rng.rn2(9))) {
          curse(obj)
        }
        break
      case ObjectClass.ROCK_CLASS:
        if (otyp === ObjectType.STATUE) obj.corpsenm = ctx.randomMonster ? ctx.randomMonster() : 0
        break
    }
  }
  if (otyp === ObjectType.CORPSE && obj.corpsenm === undefined) {
    obj.corpsenm = ctx.randomMonster ? ctx.randomMonster() : 0
  }
  return obj
}

/** Contents of a box (mkobj.c boxiprobs[]) */
const BOX_PROBS: Array<[number, ObjectClass]> = [
  [18, ObjectClass.GEM_CLASS],
  [15, ObjectClass.FOOD_CLASS],
  [18, ObjectClass.POTION_CLASS],
  [18, ObjectClass.SCROLL_CLASS],
  [12, ObjectClass.SPBOOK_CLASS],
  [7, ObjectClass.COIN_CLASS],
  [6, ObjectClass.WAND_CLASS],
  [5, ObjectClass.RING_CLASS],
  [1, ObjectClass.AMULET_CLASS]
]

/** Containers carried in starting inventory begin empty (mkbox_cnts: moves <= 1) */
let creatingStartingKit = false
export function setCreatingStartingKit(on: boolean): void {
  creatingStartingKit = on
}

/** mkobj.c mkbox_cnts(): fill a new container */
function mkboxContents(ctx: CreateContext, box: ItemInstance): void {
  const { rng } = ctx
  box.contents = []
  let n: number
  switch (box.otyp) {
    case ObjectType.ICE_BOX: n = 20; break
    case ObjectType.CHEST: n = box.olocked ? 7 : 5; break
    case ObjectType.LARGE_BOX: n = box.olocked ? 5 : 3; break
    case ObjectType.SACK:
    case ObjectType.OILSKIN_SACK:
      n = creatingStartingKit ? 0 : 1
      break
    case ObjectType.BAG_OF_HOLDING: n = creatingStartingKit ? 0 : 1; break
    default: n = 0
  }
  for (n = rng.rn2(n + 1); n > 0; n--) {
    let otmp: ItemInstance
    if (box.otyp === ObjectType.ICE_BOX) {
      otmp = mksobj(ctx, ObjectType.CORPSE, true)
      otmp.age = 0 // ages differently while on ice
    } else {
      let tprob = rng.rnd(100)
      let i = 0
      while ((tprob -= BOX_PROBS[i][0]) > 0) i++
      const oclass = BOX_PROBS[i][1]
      if (oclass === ObjectClass.COIN_CLASS) {
        otmp = mksobj(ctx, ObjectType.GOLD_PIECE, false)
        otmp.quan = rng.rnd((ctx.depth ?? 1) + 2) * rng.rnd(75)
      } else {
        otmp = mkobj(ctx, oclass)
        while (otmp.otyp === ObjectType.ROCK) {
          otmp.otyp = ObjectType.DILITHIUM_CRYSTAL + rng.rn2(ObjectType.LOADSTONE - ObjectType.DILITHIUM_CRYSTAL + 1)
          if (otmp.quan > 2) otmp.quan = 1
          if (otmp.otyp === ObjectType.LOADSTONE) curse(otmp)
        }
      }
      if (box.otyp === ObjectType.BAG_OF_HOLDING) {
        if (isMagicBag(otmp.otyp)) {
          otmp.otyp = ObjectType.SACK
          otmp.spe = 0
          otmp.contents = []
        } else {
          while (otmp.otyp === ObjectType.WAN_CANCELLATION) {
            otmp.otyp = ObjectType.WAN_LIGHT + rng.rn2(ObjectType.WAN_LIGHTNING - ObjectType.WAN_LIGHT + 1)
          }
        }
      }
    }
    box.contents.push(otmp)
  }
}

/** Is_mbag(): bags whose weight/contents are magic */
export const isMagicBag = (otyp: number) => otyp === ObjectType.BAG_OF_HOLDING || otyp === ObjectType.BAG_OF_TRICKS

/** Is_container() */
export const isContainer = (otyp: number) =>
  otyp === ObjectType.LARGE_BOX || otyp === ObjectType.CHEST || otyp === ObjectType.ICE_BOX ||
  otyp === ObjectType.SACK || otyp === ObjectType.OILSKIN_SACK || otyp === ObjectType.BAG_OF_HOLDING

/** Is_box() */
export const isBox = (otyp: number) => otyp === ObjectType.LARGE_BOX || otyp === ObjectType.CHEST

/** Object class probabilities for random objects (mkobj.c mkobjprobs[]) */
const MKOBJ_PROBS: Array<[number, ObjectClass]> = [
  [10, ObjectClass.WEAPON_CLASS],
  [10, ObjectClass.ARMOR_CLASS],
  [20, ObjectClass.FOOD_CLASS],
  [8, ObjectClass.TOOL_CLASS],
  [8, ObjectClass.GEM_CLASS],
  [16, ObjectClass.POTION_CLASS],
  [16, ObjectClass.SCROLL_CLASS],
  [4, ObjectClass.SPBOOK_CLASS],
  [4, ObjectClass.WAND_CLASS],
  [3, ObjectClass.RING_CLASS],
  [1, ObjectClass.AMULET_CLASS]
]

/** Create a random object, optionally of a given class (mkobj). */
export function mkobj(ctx: CreateContext, oclass: ObjectClass = ObjectClass.RANDOM_CLASS): ItemInstance {
  const { rng } = ctx
  if (oclass === ObjectClass.RANDOM_CLASS) {
    let tprob = rng.rnd(100)
    let i = 0
    while ((tprob -= MKOBJ_PROBS[i][0]) > 0) i++
    oclass = MKOBJ_PROBS[i][1]
  }
  let prob = rng.rnd(1000)
  let i = bases[oclass]
  // classes whose probabilities are all zero get even odds (o_init.c)
  const members = OBJECTS.filter(d => d && d.objectClass === oclass) as ObjectDefinition[]
  const total = members.reduce((s, d) => s + d.probability, 0)
  if (total === 0) return mksobj(ctx, members[rng.rn2(members.length)].id, true, true)
  while (i < OBJECTS.length) {
    const def = OBJECTS[i]
    if (def && def.objectClass === oclass && (prob -= def.probability) <= 0) break
    i++
  }
  if (!OBJECTS[i] || OBJECTS[i]!.objectClass !== oclass) i = members[members.length - 1].id
  return mksobj(ctx, i, true, true)
}

/** Gold for a room (mkobj.c mkgold with amount 0). */
export function mkgoldAmount(rng: RandomNumberGenerator, depth: number): number {
  const mul = rng.rnd(Math.floor(30 / Math.max(12 - depth, 2)))
  return 1 + rng.rnd(depth + 2) * mul
}

/* ------------------------------------------------------------------ */
/* Appearances and discoveries                                         */
/* ------------------------------------------------------------------ */

/**
 * objects[] slots including the unnamed extra-appearance rows, which take
 * part in the shuffle exactly as in o_init.c.
 */
interface Slot { cls: number; descr?: string; color: number; nameKnown: boolean; magic: boolean; unique: boolean }
const SLOTS: Slot[] = []
for (const def of OBJECT_LIST) {
  SLOTS[def.id] = { cls: def.objectClass, descr: def.description, color: def.color, nameKnown: def.nameKnown, magic: def.magic, unique: def.unique }
}
for (const extra of EXTRA_DESCRIPTIONS) {
  SLOTS[extra.id] = { cls: extra.objectClass, descr: extra.description, color: extra.color, nameKnown: false, magic: true, unique: false }
}

/**
 * Per-game object knowledge: shuffled appearances (o_init.c) and the set of
 * discovered object types (o_init.c discover_object / oc_name_known).
 */
export class ObjectKnowledge {
  /** otyp -> slot whose description (and color) it currently uses */
  descrIdx: number[] = []
  /** object types whose identity is known */
  known = new Set<number>()
  /** names the hero gave to object types (#call, oc_uname) */
  called = new Map<number, string>()

  constructor(rng?: RandomNumberGenerator) {
    for (let i = 0; i < SLOTS.length; i++) {
      this.descrIdx[i] = i
      if (SLOTS[i]?.nameKnown) this.known.add(i)
    }
    if (rng) this.shuffleAll(rng)
  }

  /** o_init.c shuffle(): swap descriptions among not-pre-known slots */
  private shuffle(rng: RandomNumberGenerator, lo: number, hi: number): void {
    const named = (j: number) => SLOTS[j]?.nameKnown ?? true
    let count = 0
    for (let j = lo; j <= hi; j++) if (!named(j)) count++
    if (count < 2) return
    for (let j = lo; j <= hi; j++) {
      if (named(j)) continue
      let i: number
      do i = j + rng.rn2(hi - j + 1)
      while (named(i))
      const sw = this.descrIdx[j]
      this.descrIdx[j] = this.descrIdx[i]
      this.descrIdx[i] = sw
    }
  }

  /** whole class (rings, wands) */
  private classRange(cls: ObjectClass): [number, number] {
    const lo = bases[cls]
    let hi = lo
    while (SLOTS[hi + 1]?.cls === cls) hi++
    return [lo, hi]
  }

  /** leading magic, non-unique members of a class (amulets, scrolls, books) */
  private magicPrefix(cls: ObjectClass): [number, number] {
    const lo = bases[cls]
    let i = lo
    while (SLOTS[i]?.cls === cls && !SLOTS[i].unique && SLOTS[i].magic) i++
    return [lo, i - 1]
  }

  private shuffleAll(rng: RandomNumberGenerator): void {
    const ranges: Array<[number, number]> = [
      this.magicPrefix(ObjectClass.AMULET_CLASS),
      [bases[ObjectClass.POTION_CLASS], ObjectType.POT_WATER - 1],
      this.classRange(ObjectClass.RING_CLASS),
      this.magicPrefix(ObjectClass.SCROLL_CLASS),
      this.magicPrefix(ObjectClass.SPBOOK_CLASS),
      this.classRange(ObjectClass.WAND_CLASS),
      [ObjectType.HELMET, ObjectType.HELM_OF_TELEPATHY],
      [ObjectType.LEATHER_GLOVES, ObjectType.GAUNTLETS_OF_DEXTERITY],
      [ObjectType.CLOAK_OF_PROTECTION, ObjectType.CLOAK_OF_DISPLACEMENT],
      [ObjectType.SPEED_BOOTS, ObjectType.LEVITATION_BOOTS]
    ]
    for (const [lo, hi] of ranges) this.shuffle(rng, lo, hi)
  }

  isKnown(otyp: number): boolean {
    return this.known.has(otyp)
  }

  discover(otyp: number): boolean {
    if (this.known.has(otyp)) return false
    this.known.add(otyp)
    return true
  }

  /** Current appearance text of an object type. */
  appearance(otyp: number): string {
    return SLOTS[this.descrIdx[otyp]]?.descr ?? objDef(otyp).description ?? objDef(otyp).name
  }

  /** Display color of an object type (follows its appearance). */
  color(otyp: number): number {
    return SLOTS[this.descrIdx[otyp]]?.color ?? objDef(otyp).color
  }

  /** the hero's name for an object type, if any */
  calledName(otyp: number): string | undefined {
    return this.called.get(otyp)
  }

  serialize(): { descrIdx: number[]; known: number[]; called?: Array<[number, string]> } {
    return { descrIdx: [...this.descrIdx], known: [...this.known], called: [...this.called] }
  }

  static deserialize(data: { descrIdx: number[]; known: number[]; called?: Array<[number, string]> }): ObjectKnowledge {
    const k = new ObjectKnowledge()
    k.descrIdx = [...data.descrIdx]
    k.known = new Set(data.known)
    k.called = new Map(data.called ?? [])
    return k
  }
}

/* ------------------------------------------------------------------ */
/* Naming                                                              */
/* ------------------------------------------------------------------ */

const isBoots = (def: ObjectDefinition) => def.objectClass === ObjectClass.ARMOR_CLASS && def.armorType === ArmorType.ARM_BOOTS
const isGloves = (def: ObjectDefinition) => def.objectClass === ObjectClass.ARMOR_CLASS && def.armorType === ArmorType.ARM_GLOVES

/** English plural of a noun phrase (objnam.c makeplural, simplified). */
export function makeplural(phrase: string): string {
  // pluralize the head noun before "of"/"labeled"/"called"
  const m = phrase.match(/^(.*?)( of | labeled | called )(.*)$/)
  if (m && !/^(pair|set)$/.test(m[1].split(' ').pop()!)) {
    return makeplural(m[1]) + m[2] + m[3]
  }
  if (/^(pair|set) of /.test(phrase)) return phrase.replace(/^(pair|set)/, '$1s')
  const irregular: Record<string, string> = {
    tooth: 'teeth', foot: 'feet', knife: 'knives', staff: 'staves', man: 'men', woman: 'women',
    mouse: 'mice', louse: 'lice', ox: 'oxen', child: 'children', elf: 'elves', dwarf: 'dwarves',
    leaf: 'leaves', loaf: 'loaves', wolf: 'wolves', thief: 'thieves', fungus: 'fungi', cyclops: 'cyclopes',
    homunculus: 'homunculi', lotus: 'lotuses', gnome: 'gnomes', ya: 'ya', shuriken: 'shuriken'
  }
  const words = phrase.split(' ')
  const last = words[words.length - 1]
  const lower = last.toLowerCase()
  let plural: string
  if (irregular[lower]) plural = irregular[lower]
  else if (/(s|x|z|ch|sh)$/.test(lower)) plural = last + 'es'
  else if (/[^aeiou]y$/.test(lower)) plural = last.slice(0, -1) + 'ies'
  else if (/fe$/.test(lower)) plural = last.slice(0, -2) + 'ves'
  else plural = last + 's'
  words[words.length - 1] = plural
  return words.join(' ')
}

/** "a"/"an" article (objnam.c just_an). */
export function an(text: string): string {
  if (/^(the |a |an )/i.test(text)) return text
  const c = text[0]?.toLowerCase() ?? ''
  const useAn = 'aeiou'.includes(c) && !/^(one|eu|uni|use|usa)/i.test(text)
  return (useAn ? 'an ' : 'a ') + text
}

/** Name without quantity/BUC/enchantment prefix (objnam.c xname). */
export function xname(obj: ItemInstance, k: ObjectKnowledge, singular = false): string {
  const def = objDef(obj.otyp)
  const nn = k.isKnown(obj.otyp)
  const actualn = def.name
  const dn = def.description ? k.appearance(obj.otyp) : actualn
  const un = k.calledName?.(obj.otyp)
  const pluralize = obj.quan !== 1 && !singular
  let buf = ''

  switch (def.objectClass) {
    case ObjectClass.AMULET_CLASS:
      if (obj.otyp === ObjectType.AMULET_OF_YENDOR || obj.otyp === ObjectType.CHEAP_PLASTIC_IMITATION_OF_THE_AMULET_OF_YENDOR) {
        buf = obj.known ? actualn : dn
      } else buf = nn ? actualn : un ? `amulet called ${un}` : `${dn} amulet`
      break
    case ObjectClass.WEAPON_CLASS:
    case ObjectClass.VENOM_CLASS:
    case ObjectClass.TOOL_CLASS:
      buf = (obj.otyp === ObjectType.LENSES ? 'pair of ' : '') + (nn ? actualn : un ? `${dn} called ${un}` : dn)
      if (obj.otyp === ObjectType.FIGURINE && obj.corpsenm !== undefined) {
        buf += ` of ${an(MONSTER_LIST[obj.corpsenm].name)}`
      }
      break
    case ObjectClass.ARMOR_CLASS:
      if (obj.otyp >= ObjectType.GRAY_DRAGON_SCALES && obj.otyp <= ObjectType.YELLOW_DRAGON_SCALES) {
        buf = `set of ${actualn}`
        break
      }
      buf = (isBoots(def) || isGloves(def) ? 'pair of ' : '') + (nn ? actualn : un ? `${dn} called ${un}` : dn)
      break
    case ObjectClass.FOOD_CLASS:
      if (obj.otyp === ObjectType.CORPSE && obj.corpsenm !== undefined) {
        const mon = MONSTER_LIST[obj.corpsenm]
        const proper = (mon.flags2 & 0x00080000) !== 0 // M2_PNAME
        buf = proper ? `${mon.name}'s corpse` : `${mon.name} corpse`
      } else if (obj.otyp === ObjectType.TIN) {
        buf = foodName(obj, obj.known) ?? 'tin'
      } else if (obj.otyp === ObjectType.SLIME_MOLD) {
        buf = fruitFromIndx(obj.spe)
      } else buf = foodName(obj, nn) ?? actualn
      break
    case ObjectClass.COIN_CLASS:
    case ObjectClass.CHAIN_CLASS:
      buf = actualn
      break
    case ObjectClass.ROCK_CLASS:
      buf = obj.otyp === ObjectType.STATUE && obj.corpsenm !== undefined
        ? `statue of ${an(MONSTER_LIST[obj.corpsenm].name)}`
        : actualn
      break
    case ObjectClass.BALL_CLASS:
      buf = 'heavy iron ball'
      break
    case ObjectClass.POTION_CLASS:
      if (obj.odiluted) buf = 'diluted '
      if (nn) {
        buf += 'potion of '
        if (obj.otyp === ObjectType.POT_WATER && obj.bknown && (obj.blessed || obj.cursed)) {
          buf += obj.blessed ? 'holy ' : 'unholy '
        }
        buf += actualn
      } else buf += un ? `potion called ${un}` : `${dn} potion`
      break
    case ObjectClass.SCROLL_CLASS:
      if (nn) buf = `scroll of ${actualn}`
      else if (un) buf = `scroll called ${un}`
      else if (def.magic) buf = `scroll labeled ${dn}`
      else buf = `${dn} scroll`
      break
    case ObjectClass.WAND_CLASS:
      buf = nn ? `wand of ${actualn}` : un ? `wand called ${un}` : `${dn} wand`
      break
    case ObjectClass.SPBOOK_CLASS:
      if (obj.otyp === ObjectType.SPE_NOVEL) buf = nn ? actualn : `${dn} book`
      else if (nn) buf = obj.otyp === ObjectType.SPE_BOOK_OF_THE_DEAD ? actualn : `spellbook of ${actualn}`
      else buf = un ? `spellbook called ${un}` : `${dn} spellbook`
      break
    case ObjectClass.RING_CLASS:
      buf = nn ? `ring of ${actualn}` : un ? `ring called ${un}` : `${dn} ring`
      break
    case ObjectClass.GEM_CLASS: {
      const rock = def.material === ObjectMaterial.MINERAL ? 'stone' : 'gem'
      buf = nn ? actualn : un ? `${rock} called ${un}` : `${dn} ${rock}`
      break
    }
    default:
      buf = actualn
  }
  if (pluralize) buf = makeplural(buf)
  if (objIsPname(obj)) return obj.oname!.replace(/^The /, '')
  if (obj.oname) buf += ` named ${obj.oname}`
  return buf
}

/** objnam.c ffruit: the named fruits by fid (1..), and context.current_fruit */
let fruitList: string[] = ['slime mold']
let currentFruitId = 1
/** flags.made_fruit: a slime mold has been made since the fruit was last set */
let madeFruit = false

export function setFruits(list: string[], current: number, made = true): void {
  fruitList = list
  currentFruitId = current
  madeFruit = made
}
export const getFruits = () => ({ list: fruitList, current: currentFruitId, made: madeFruit })
/** fruit_from_indx() */
export const fruitFromIndx = (fid: number) => fruitList[(fid || 1) - 1] ?? 'slime mold'
export const currentFruit = () => currentFruitId

/** objnam.c fruitname(): the fruit's name without "... of ", optionally as a juice */
export function fruitname(juice: boolean): string {
  const f = fruitList[currentFruitId - 1] ?? 'slime mold'
  const i = f.indexOf(' of ')
  return `${i >= 0 ? f.slice(i + 4) : f}${juice ? ' juice' : ''}`
}

/** options.c fruitadd(): make a fruit name current, adding it if it is new */
export function fruitadd(name: string): void {
  let n = name
  // a fruit may not be named after another food
  const foods = OBJECT_LIST.filter(d => d.objectClass === ObjectClass.FOOD_CLASS && d.name !== 'slime mold').map(d => d.name)
  if (foods.includes(n) || /^tin of /.test(n) || / corpse$/.test(n) || / egg$/.test(n) || n === 'corpse' || n === 'egg' || n === 'tin') n = `candied ${n}`.slice(0, 31)
  const have = fruitList.indexOf(n)
  if (have >= 0) currentFruitId = have + 1
  else if (!madeFruit) fruitList[currentFruitId - 1] = n
  else {
    fruitList.push(n)
    currentFruitId = fruitList.length
  }
  madeFruit = false
}

/** objnam.c obj_is_pname(): a fully identified artifact goes by its own name */
export const objIsPname = (obj: ItemInstance) => !!obj.oartifact && !!obj.oname && obj.known && obj.bknown


export interface WornState {
  wielded?: boolean
  worn?: boolean
  /** the secondary weapon (uswapwep), not wielded / wielded for two-weapon combat */
  alternate?: boolean
  otherHand?: boolean
  /** uquiver */
  quivered?: boolean
}

/** Full inventory-style name (objnam.c doname). */
export function doname(obj: ItemInstance, k: ObjectKnowledge, state: WornState = {}): string {
  const def = objDef(obj.otyp)
  if (def.objectClass === ObjectClass.COIN_CLASS) {
    return obj.quan === 1 ? 'a gold piece' : `${obj.quan} gold pieces`
  }
  let prefix = ''
  if (obj.bknown) {
    if (obj.cursed) prefix += 'cursed '
    else if (obj.blessed) prefix += 'blessed '
    else if (!obj.known || !def.charged || def.objectClass === ObjectClass.ARMOR_CLASS ||
      def.objectClass === ObjectClass.RING_CLASS) prefix += 'uncursed '
  }
  // objnam.c: "greased ", then add_erosion_words() for things that erode
  const cls = def.objectClass
  if (obj.greased && !(cls === ObjectClass.WEAPON_CLASS || cls === ObjectClass.ARMOR_CLASS || cls === ObjectClass.BALL_CLASS || cls === ObjectClass.CHAIN_CLASS || (cls === ObjectClass.TOOL_CLASS && (def.skill ?? 0) !== 0))) prefix += 'greased '
  else if (cls === ObjectClass.WEAPON_CLASS || cls === ObjectClass.ARMOR_CLASS || cls === ObjectClass.BALL_CLASS || cls === ObjectClass.CHAIN_CLASS || (cls === ObjectClass.TOOL_CLASS && (def.skill ?? 0) !== 0)) prefix += erosionWords(obj)
  const showSpe = obj.known && (
    def.objectClass === ObjectClass.WEAPON_CLASS || def.objectClass === ObjectClass.ARMOR_CLASS ||
    (def.objectClass === ObjectClass.TOOL_CLASS && def.skill !== undefined && def.skill !== 0) ||
    (def.objectClass === ObjectClass.RING_CLASS && def.charged && k.isKnown(obj.otyp)))
  if (showSpe) prefix += (obj.spe >= 0 ? '+' : '') + obj.spe + ' '

  let name = prefix + xname(obj, k)
  if (obj.quan !== 1) name = `${obj.quan} ${name}`
  else if (objIsPname(obj)) name = `the ${prefix}${obj.oname!.replace(/^The /, '')}`
  else if (def.unique && k.isKnown(obj.otyp)) name = `the ${name}`
  else name = an(name)

  if ((def.objectClass === ObjectClass.WAND_CLASS || (def.objectClass === ObjectClass.TOOL_CLASS && def.charged)) && obj.known) {
    name += ` (${obj.recharged ?? 0}:${obj.spe})`
  }
  if (obj.otyp === ObjectType.LEASH && obj.leashmon) name += ' (in use)'
  if (state.worn) name += ' (being worn)'
  if (state.wielded) name += obj.quan !== 1 ? ' (wielded)' : def.big ? ' (weapon in hands)' : ' (weapon in hand)'
  if (state.alternate) name += ' (alternate weapon; not wielded)'
  if (state.otherHand) name += ' (wielded in other hand)'
  // objnam.c doname_base(): W_QUIVER
  if (state.quivered) {
    const s = def.skill ?? 0
    const ammo = (cls === ObjectClass.WEAPON_CLASS || cls === ObjectClass.GEM_CLASS) && s >= -WeaponSkill.P_CROSSBOW && s <= -WeaponSkill.P_BOW
    if (cls === ObjectClass.WEAPON_CLASS) name += ammo ? (s === -WeaponSkill.P_BOW ? ' (in quiver)' : ' (in quiver pouch)') : ' (at the ready)'
    else if (cls === ObjectClass.RING_CLASS || cls === ObjectClass.AMULET_CLASS || cls === ObjectClass.WAND_CLASS || cls === ObjectClass.GEM_CLASS) name += ' (in quiver pouch)'
    else name += ' (at the ready)'
  }
  return name
}

/** Display symbol for an object class. */
export function objectSymbol(otyp: number): string {
  return objDef(otyp).symbol
}

/** Can two objects stack (invent.c mergable, simplified)? */
export function canMerge(a: ItemInstance, b: ItemInstance): boolean {
  if (a === b || a.otyp !== b.otyp) return false
  const def = objDef(a.otyp)
  if (!def.mergeable) return false
  if (def.objectClass === ObjectClass.COIN_CLASS) return true
  // shop merchandise never stacks with the hero's own things
  if (!!a.unpaid !== !!b.unpaid || !!a.noCharge !== !!b.noCharge) return false
  if (getArtifact(a) || getArtifact(b) || (a.oname ?? '') !== (b.oname ?? '')) return false
  return a.spe === b.spe && a.blessed === b.blessed && a.cursed === b.cursed &&
    a.known === b.known && a.bknown === b.bknown && a.corpsenm === b.corpsenm && !!a.odiluted === !!b.odiluted
}

/** Weight of an object stack (mkobj.c weight). */
export function weight(obj: ItemInstance): number {
  const def = objDef(obj.otyp)
  if (obj.otyp === ObjectType.CORPSE && obj.corpsenm !== undefined) {
    return MONSTER_LIST[obj.corpsenm].corpseWeight
  }
  if (def.objectClass === ObjectClass.COIN_CLASS) return Math.floor((obj.quan + 50) / 100)
  if (obj.otyp === ObjectType.STATUE && obj.corpsenm !== undefined) {
    return Math.floor((3 * MONSTER_LIST[obj.corpsenm].corpseWeight) / 2) + (obj.contents ?? []).reduce((s, o) => s + weight(o), 0)
  }
  let wt = def.weight * obj.quan + (obj.extraWeight ?? 0)
  if (obj.contents && obj.contents.length) {
    // mkobj.c weight(): a bag of holding makes its contents lighter (or heavier if cursed)
    const cwt = obj.contents.reduce((s, o) => s + weight(o), 0)
    if (obj.otyp === ObjectType.BAG_OF_HOLDING) {
      wt += obj.cursed ? cwt * 2 : obj.blessed ? Math.floor((cwt + 3) / 4) : Math.floor((cwt + 1) / 2)
    } else wt += cwt
  }
  return wt
}

/** Allocate a fresh object id (context.ident++) */
export function allocOid(): number {
  return nextOid++
}

/* ------------------------------------------------------------------ */
/* erosion (mkobj.c, objclass.h, objnam.c)                              */
/* ------------------------------------------------------------------ */

/** mkobj.c is_flammable() */
export function isFlammable(otyp: number): boolean {
  const def = objDef(otyp)
  if ([ObjectType.WAX_CANDLE, ObjectType.TALLOW_CANDLE].includes(otyp)) return false
  if ([ObjectType.RED_DRAGON_SCALES, ObjectType.RED_DRAGON_SCALE_MAIL, ObjectType.RIN_FIRE_RESISTANCE, ObjectType.WAN_FIRE].includes(otyp)) return false
  return (def.material <= ObjectMaterial.WOOD && def.material !== ObjectMaterial.LIQUID) || def.material === ObjectMaterial.PLASTIC
}
/** mkobj.c is_rottable() */
export const isRottable = (otyp: number) => objDef(otyp).material <= ObjectMaterial.WOOD && objDef(otyp).material !== ObjectMaterial.LIQUID
export const isRustprone = (otyp: number) => objDef(otyp).material === ObjectMaterial.IRON
export const isCorrodeable = (otyp: number) => objDef(otyp).material === ObjectMaterial.COPPER || objDef(otyp).material === ObjectMaterial.IRON
export const isDamageable = (otyp: number) => isRustprone(otyp) || isFlammable(otyp) || isRottable(otyp) || isCorrodeable(otyp)

/** objnam.c add_erosion_words() (and "greased "): the words before an object's name */
export function erosionWords(obj: ItemInstance): string {
  let s = obj.greased ? 'greased ' : ''
  const iscrys = obj.otyp === ObjectType.CRYSKNIFE
  if (!isDamageable(obj.otyp) && !iscrys) return s
  const deg = (n: number) => (n === 2 ? 'very ' : n === 3 ? 'thoroughly ' : '')
  if (obj.oeroded && !iscrys) s += `${deg(obj.oeroded)}${isRustprone(obj.otyp) ? 'rusty' : 'burnt'} `
  if (obj.oeroded2 && !iscrys) s += `${deg(obj.oeroded2)}${isCorrodeable(obj.otyp) ? 'corroded' : 'rotted'} `
  if (obj.rknown && obj.erodeproof) {
    s += iscrys ? 'fixed ' : isRustprone(obj.otyp) ? 'rustproof ' : isCorrodeable(obj.otyp) ? 'corrodeproof ' : isFlammable(obj.otyp) ? 'fireproof ' : ''
  }
  return s
}
