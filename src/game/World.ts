// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Mutable game world state (the parts of NetHack's `struct you`, the level
 * chain and global counters that the engine needs).
 */

import type { QuestStatus } from './quest/Quest'
import type { Player } from '../types'
import type { Level, LevelId, Point } from './world/Level'
import type { DungeonLayout } from './world/Dungeon'
import type { WebHackInventoryManager } from '../systems/inventoryManager'
import type { ObjectKnowledge, ItemInstance } from './items/Items'
import type { SkillState } from './hero/StartingKit'
import type { ArtifactState } from './items/Artifacts'
import type { KnownSpell } from './magic/Spells'

/** u.uhs hunger states (eat.c) */
export enum HungerState {
  SATIATED = 0,
  NOT_HUNGRY = 1,
  HUNGRY = 2,
  WEAK = 3,
  FAINTING = 4,
  FAINTED = 5,
  STARVED = 6
}

export const HUNGER_NAMES: Record<HungerState, string> = {
  [HungerState.SATIATED]: 'Satiated',
  [HungerState.NOT_HUNGRY]: '',
  [HungerState.HUNGRY]: 'Hungry',
  [HungerState.WEAK]: 'Weak',
  [HungerState.FAINTING]: 'Fainting',
  [HungerState.FAINTED]: 'Fainted',
  [HungerState.STARVED]: 'Starved'
}

/** Timed conditions (timeout.c / youprop.h), counted in turns */
export interface HeroTimeouts {
  confusion: number
  stun: number
  blind: number
  fast: number          // Very_fast from potions
  stoned: number        // 0 = not turning to stone; counts down 5..1
  sick: number          // food poisoning countdown
  sickFrom: string
  levitation: number    // timed levitation (potion); rings/boots add to it
  woundedLegs: number   // Wounded_legs from bear traps and land mines
  deaf: number
  /** Glib: slippery fingers */
  glib?: number
  /** Strangled */
  strangled?: number
  /** Hallucination */
  hallu?: number
  /** Vomiting: the countdown to throwing up */
  vomiting?: number
  /** the sickness is food poisoning, which vomiting cures (SICK_VOMITABLE) */
  sickVomitable?: boolean
  /** Detect_monsters (timed): every monster on the level is sensed */
  detectMonsters?: number
  /** Slimed: the countdown to turning into green slime */
  slimed?: number
  /** how the death will read if the slime wins */
  slimedFrom?: string
  /** HSee_invisible timeout (potion of see invisible) */
  seeInvis?: number
  /** HInvis timeout (potion of invisibility) */
  invis?: number
  /** HSleepy: turns until the amulet of restful sleep puts you to sleep */
  sleepy?: number
}

/** u.utraptype */
export type TrapKind = '' | 'beartrap' | 'pit' | 'web' | 'lava' | 'infloor'

export interface Hero {
  player: Player
  inv: WebHackInventoryManager
  skills: SkillState[]
  weaponSlots: number
  hunger: number          // u.uhunger
  uhs: HungerState
  movement: number        // youmonst.movement
  helpless: number        // turns of paralysis/sleep/fainting left (-multi)
  helplessReason: string
  wakeMessage: string
  timeouts: HeroTimeouts
  luck: number
  alignRecord: number
  urexp: number           // score accumulator (u.urexp)
  umoney0: number         // starting gold for the score
  hpIncreases: number[]   // u.uhpinc per level, for level drain
  enIncreases: number[]
  moved: boolean          // u.umoved this turn
  prayerTimeout: number   // u.ublesscnt
  deepest: number
  kills: number
  spells: KnownSpell[]
  spellProtection: number // u.uspellprot
  utrap: number           // turns left stuck in a trap
  /** o_id of the blindfold or towel over the hero's eyes */
  blindfolded?: number
  /** u.uevent oracle consultations */
  oracle?: { minor: boolean; major: boolean; seen: number[] }
  /** divine protection bought from priests (u.ublessed) */
  ublessed?: number
  /** u.umconf: the next hits confuse monsters (the scroll of confuse monster) */
  umconf?: number
  /** intrinsics gained from experience levels (FROMEXPER), lost again with the level */
  experIntrinsics?: string[]
  /** u.ucreamed: turns of blindness from cream pies (and venom) on the face */
  ucreamed?: number
  /** u.umortality: times the hero has died (and been saved) */
  umortality?: number
  /** ATEMP(A_STR) < 0: a point of strength lost to weakness from hunger */
  weakStr?: boolean
  /** AEXE(): exercise (+) and abuse (-) of strength, wisdom, dexterity and constitution */
  aexe?: Partial<Record<'strength' | 'wisdom' | 'dexterity' | 'constitution', number>>
  /** context.next_attrib_check: the turn exercise is next tested */
  nextAttribCheck?: number
  /** AMAX(): the highest each attribute has been (restore ability brings it back) */
  amax?: Partial<Record<'strength' | 'intelligence' | 'wisdom' | 'dexterity' | 'constitution' | 'charisma', number>>
  /** u.uhitinc / u.udaminc from eaten rings (worn rings of increase accuracy and damage add theirs) */
  uhitinc?: number
  udaminc?: number
  utraptype: TrapKind
  /** Sokoban penalties */
  sokobanPenalties?: number
  /** u.uconduct: the voluntary challenges broken (see Conduct.ts) */
  uconduct?: import('./Conduct').ConductCounts
  /** u.ugangr: god anger */
  ugangr?: number
  /** u.uinvulnerable while praying */
  uinvulnerable?: boolean
  /** u.uevent.uhand_of_elbereth: 1 lawful, 2 neutral, 3 chaotic crowning */
  uhandOfElbereth?: number
  /** u.uevent.uheard_tune and uopened_dbridge */
  uheardTune?: number
  uopenedDbridge?: boolean
  /** u.ulevelmax: highest experience level reached */
  ulevelmax?: number
  /** can_pray() results kept until prayer_done() */
  prayer?: { ptype: number; palign: number; ptrouble: number }
  /** afternmv: what to do when a helpless spell ends */
  afternmv?: 'prayer' | 'stealarm'
  /** steal.c stealoid / stealmid: armor being taken off for a thief */
  stealoid?: number
  stealmid?: string
  /** u.ualignbase[A_ORIGINAL] once converted */
  ualignBase?: Player['alignment']
  converted?: boolean
  /** u.ulycn: the lycanthrope species the hero is infected with */
  ulycn?: number
  /** u.uinvault: turns spent in a vault */
  uinvault?: number
  /** u.uevent.gehennom_entered */
  gehennomEntered?: boolean
  /** u.uundetected: hiding (polymorphed into a hider); umimic: mimicking an object */
  uundetected?: boolean
  umimic?: boolean
  /** u.ugallop: turns of galloping left */
  ugallop?: number
  /** HLevitation & I_SPECIAL: levitating from a blessed potion, the hero may come down with > */
  levitationSpecial?: boolean
  /** Punished: the heavy iron ball chained to the hero */
  punished?: { ballOid: number }
  /** u.uevent.invoked: the invocation ritual opened the way to the Sanctum */
  invoked?: boolean
  /** u.uevent.udemigod and u.udg_cnt: the Wizard was killed (or the invocation done); turns until he intervenes */
  udemigod?: boolean
  udgCnt?: number
  /** u.uevent.uvibrated: felt the vibrating square */
  uvibrated?: boolean
  /** polymorphed into this monster (u.umonnum when Upolyd) */
  upolyd?: number
  /** u.mh / u.mhmax: hit points of the monster form */
  mh?: number
  mhmax?: number
  /** u.mtimedone: turns left in the form */
  mtimedone?: number
  /** u.macurr / u.mfemale: the hero's own attributes and sex while polymorphed */
  mattributes?: Player['attributes']
  mfemale?: boolean
  /** u.uswallow / u.ustuck: engulfed by (or stuck to) a monster */
  uswallow?: boolean
  ustuck?: string
  /** u.usteed: the monster the hero rides */
  usteed?: string
  /** u.urideturns: turns ridden toward the next riding practice */
  urideturns?: number
  /** u.uinwater */
  uinwater?: boolean
  /** u.uswldtim: turns until the engulfer expels or digests the hero */
  uswldtim?: number
  female?: boolean
}

export interface Occupation {
  name: string
  /** one turn of work; return false when finished */
  step: () => boolean
  /** called if a monster interrupts */
  interrupted?: () => void
  /** the spot being worked on (lock picking, digging), for the watch */
  pos?: { x: number; y: number }
  /** context.digging.warned: a watchman already complained */
  warned?: boolean
}

export interface World {
  /** mvitals[].mvflags & G_GENOD: the species genocided */
  genocided?: number[]
  /** mvitals[].born: how many of each species have been created */
  born?: number[]
  hero: Hero
  /** every level visited so far, by levelKey() */
  levels: Map<number, Level>
  /** objects that fell to another level (migrating_objs), delivered on arrival */
  migratingObjects?: Array<{ key: number; obj: ItemInstance; to: 'stairs' | 'ladder' | 'random' }>
  /** the dungeon structure rolled at the start of the game */
  dungeon: DungeonLayout
  /** the current level (u.uz) */
  uz: LevelId
  /** absolute depth of the current level (what the status line shows) */
  depth: number
  turn: number            // `moves`
  knowledge: ObjectKnowledge
  track: Point[]          // u.utrack, newest first
  messageHistory: string[]
  gameSeed: number
  /** artiexist[], artidisco[], u.ugifts */
  artifacts: ArtifactState
  /** mvitals[].died: kills of each species */
  deaths?: number[]
  /** the named fruits (ffruit), context.current_fruit and flags.made_fruit */
  fruits?: { list: string[]; current: number; made: boolean }
  /** quest_status and the u.uevent quest flags */
  quest?: QuestStatus
}

export const UTSZ = 50 // track size (hack.c)
