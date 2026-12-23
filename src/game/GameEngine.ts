// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Core Game Engine for WebHack
 *
 * A turn-based port of NetHack's moveloop() (allmain.c): the hero acts on
 * a key press; time then advances for monsters (movemon / dochug) until the
 * hero has enough movement to act again, running the once-per-turn
 * bookkeeping (regeneration, hunger, timeouts, random monster generation).
 *
 * The engine owns the world state and an input state machine (prompts,
 * menus, direction requests) and publishes an immutable GameView that the
 * React UI renders.
 */

import { version } from '../../package.json'
import type { GameConfig, GameState, Player, PlayerRole, PlayerRace, Alignment } from '@/types'
import { hcolor, rndmonnam, theRndmonnam } from './Hallucination'
import { RandomNumberGenerator } from '@/utils/rng'
import { CharacterCreator, CharacterValidator } from '@/game/CharacterCreator'
import { ExperienceManager } from '@/game/ExperienceManager'
import { CommandParser } from '@/game/commands'
import { SaveGameManager } from '@/game/save'
import { ROLE_DEFINITIONS, RACE_DEFINITIONS } from '@/data/roleData'
import { MONSTER_LIST } from '@/data/monsters'
import { monsterManager } from '@/systems/monsterManager'
import { WebHackInventoryManager, EquipmentSlot, Encumbrance, ENCUMBRANCE_NAMES, setSortFull } from '@/systems/inventoryManager'
import { ObjectClass } from '@/types/objects'
import { GameMonster, MonsterAIState, MonsterDisposition } from '@/types/gameMonster'
import { MonsterFlags1, MonsterFlags2, GenerationFlags, MonsterAttackType as AT, DamageType as AD } from '@/data/generated/nethackConstants'
import { Level, Terrain, TERRAIN_V2, type Glyph, type MapSym, type Memory, DoorState, TrapType, RoomType, COLNO, ROWNO, IS_ROCK, IS_POOL, IS_LAVA, levelKey, type Point, type LevelId, type Trap } from './world/Level'
import { Vision } from './world/Vision'
import { createDungeonLayout, dungeonOf, depthOf, sameLevel, DungeonNum, upgradeLayout, inHell, isValley, inEndgame } from './world/Dungeon'
import { QUEST_ROLES } from '../data/generated/questData'
import { OBJECT_LIST } from '../data/generated/objectData'
import * as Quest from './quest/Quest'
import * as Endgame from './quest/Endgame'
import * as Minion from './monsters/Minion'
import * as Shapeshift from './monsters/Shapeshift'
import * as Food from './actions/Food'
import * as Bubbles from './world/Bubbles'
import * as Furniture from './actions/Furniture'
import * as Jump from './hero/Jump'
import * as Moon from './Moon'
import * as Conduct from './Conduct'
import * as Anim from './Anim'
import { setGenocided } from './monsters/MonsterGen'
import { hidesUnder, hideunder } from './monsters/MonsterGen'
import * as Bones from './world/Bones'
import * as Punish from './hero/Punish'
import * as Regions from './magic/Regions'
import * as TwoWeapon from './hero/TwoWeapon'
import { loadOptions, saveOptions, PICKUP_CLASSES, parseMenuColor, parseStatusHilite, type GameOptions, type ColorAttr } from './Options'
import { castFromAfar } from './monsters/MonsterSpells'
import { doinvoke, INVOKED_PROPS } from './actions/Invoke'
import { createLevel } from './world/MakeLevel'
import { TRAP_DEFS, isPit, isHole } from './world/Traps'
import * as Traps from './actions/TrapActions'
import * as Shops from './shops/Shops'
import { priMove, priestTalk, priestName, alignGodName } from './shops/Temples'
import { A_NONE } from './world/SpecialLevels'
import { initMonsterInventory, mongetsObj } from './monsters/MonsterItems'
import { setMakemonHooks } from './monsters/MonsterGen'
import * as Pets from './monsters/Pets'
import * as MonFight from './monsters/MonFight'
import * as Steal from './monsters/Steal'
import * as Worm from './monsters/Worm'
import * as MonEat from './monsters/MonEat'
import * as InvCmd from './actions/InvCommands'
import * as Look from './actions/Look'
import { statusHilites, type FieldValue, type ChangeLog } from './StatusHilites'
import { cmapGlyph, showsym, setSymset, getSymset, setRogueSymset, setRogueLevel, isRogueLevel, rogueHasColor, trapSym, objClassSym, monClassSym, OC_SYMNAME, type Cmap } from './Symbols'
import { objectTile, monsterTile, cmapTile, trapTile, warningTile } from './Tiles'
import * as Ext from './actions/ExtCommands'
import { isAmmo, isMissile } from '../systems/rangedCombat'
import * as ZapFloor from './magic/ZapFloor'
import * as Oracle from './monsters/Oracle'
import * as MonsterRanged from './monsters/MonsterRanged'
import * as Tools from './actions/ToolActions'
import * as Arti from './items/Artifacts'
import * as Naming from './actions/NameActions'
import { dodip } from './actions/Dip'
import * as Pray from './actions/Pray'
import * as Vault from './monsters/Vault'
import * as Poly from './hero/Polyself'
import * as Steed from './monsters/Steed'
import * as Watch from './monsters/Watch'
import * as Sounds from './world/Sounds'
import { newArtifactState, setArtifactState, type ArtifactState } from './items/Artifacts'
import {
  mksobj, mkobj, doname, xname, an, makeplural, objDef, weight, ObjectKnowledge, ObjectType,
  getNextOid, setNextOid, setFruits, getFruits, fruitadd, setCreatingStartingKit, type ItemInstance, type CreateContext
} from './items/Items'
import { buildStartingKit, practiceNeeded } from './hero/StartingKit'
import { RACE_STATS, ROLE_STATS, newhp, newpw, attributeMax, attributeMin } from './hero/HeroStats'
import { makemon, type HeroForMonsters, type LevelRef } from './monsters/MonsterGen'
import { dochug, mcalcmove, monRegen, type MonsterTurnContext } from './monsters/MonsterAI'
import { heroAttack, mattacku, slotsRequired } from './combat/Melee'
import * as Melee from './combat/Melee'
import { NORMAL_SPEED, experienceFor, corpseChance } from './combat/Combat'
import { HungerState, HUNGER_NAMES, UTSZ, type World, type Hero, type Occupation } from './World'
import * as Actions from './actions/ItemActions'
import { studyBook, docast, ageSpells, initialSpells, spellRows, type SpellRow } from './magic/Spells'

/* ------------------------------------------------------------------ */
/* View model                                                          */
/* ------------------------------------------------------------------ */

export type GamePhaseView = 'title' | 'playing' | 'gameover'

export interface MapGlyph {
  /** tiled_map: the tile (src/assets/nhtiles.png) */
  tile?: number
  /** a 24-bit color from the symbol set */
  rgb?: string
  ch: string
  color: number      // NetHack color index (color.h)
  remembered: boolean // shown from memory, not currently in sight
  inverse?: boolean
}

export interface OverlayLine {
  text: string
  letter?: string
  selected?: boolean
  heading?: boolean
  /** menucolors: the line's color (NetHack color index) and attribute */
  color?: number
  attr?: string
  /** the inventory panel: worn, wielded or otherwise in use (invent.c doprinuse) */
  inUse?: boolean
  /** the inventory panel: the object, and what its right-click menu offers */
  oid?: number
  actions?: ItemAction[]
}

/** the extended commands (formerly #name), on the command bar: GameEngine.runExtended(id); #call is #name */
export const EXT_COMMANDS = ['pray', 'offer', 'enhance', 'conduct', 'chat', 'kick', 'sit', 'jump', 'loot', 'force', 'untrap', 'tip',
  'apply', 'engrave', 'dip', 'rub', 'wipe', 'invoke', 'turn', 'monster', 'ride', 'teleport', 'name', 'adjust', 'terrain', 'version',
  'quit', 'polyself'] as const
export type ExtCommandId = typeof EXT_COMMANDS[number]

/** a command on the command bar under the map: GameEngine.runCommand(id) */
export type CommandId = 'rest' | 'search' | 'look' | 'pickup' | 'stairs' | 'pay' | 'twoweapon' |
  'eat' | 'quaff' | 'read' | 'zap' | 'cast' | 'throw' | 'fire' | 'quiver' | 'door' | 'fight' | 'idtrap' | 'whatis'

/** an inventory right-click menu entry: GameEngine.inventoryAction(id, [oid]) */
export interface ItemAction {
  id: 'wield' | 'unwield' | 'ready' | 'unready' | 'wear' | 'takeoff' | 'puton' | 'remove' | 'eat' | 'quaff' | 'drop' | 'dropone'
  label: string
}

export interface Overlay {
  title?: string
  lines: OverlayLine[]
  footer?: string
  /** called when the window is dismissed */
  onClose?: () => void
  /** com_pager/qt_pager story text, shown in a panel at the top of the map area */
  story?: boolean
}

export interface StatusView {
  name: string
  rank: string
  role: string
  race: string
  alignment: string
  attributes: Player['attributes']
  dlvl: number
  gold: number
  hp: number
  maxHp: number
  pw: number
  maxPw: number
  ac: number
  xlvl: number
  exp: number
  /** exper.c newuexp(): the experience points the next level needs (none at level 30) */
  expNext?: number
  turn: number
  hunger: string
  /** u.uhunger: nutrition left (Hungry below 150, Weak below 50, Fainting at 0) */
  nutrition: number
  encumbrance: string
  conditions: string[]
  /** showscore: botl_score() */
  score?: number
  /** hilite_status: field -> color&attr */
  hilites?: Record<string, ColorAttr>
}

export interface GameOverView {
  title: string
  lines: string[]
  score: number
  highScores: HighScore[]
}

export interface HighScore {
  name: string
  role: string
  race: string
  score: number
  depth: number
  turn: number
  death: string
  date: string
}

/** the Dungeon tab: a dungeon branch and the levels of it the hero has visited */
export interface DungeonOverview {
  name: string
  from: number
  to: number
  levels: Array<{ depth: number; here: boolean; notes: string[]; annotation?: string }>
}

/** the Attributes tab: facts about the hero, intrinsics and skills */
export interface AttributesView {
  facts: Array<[string, string]>
  /** a prayer now would be safe (pray.c can_pray) */
  prayerSafe: boolean
  /** attrib.c AEXE(): exercise (+) or abuse (-) building up, and the turns to the next check */
  exercise: Array<{ attr: 'strength' | 'dexterity' | 'constitution' | 'wisdom'; value: number }>
  nextExerciseCheck: number
  intrinsics: string[]
  /** the skills that aren't restricted, with practice toward the next level (weapon.c P_ADVANCE) */
  skills: Array<{ name: string; level: string; max: string; practice: number; needed: number; canAdvance: boolean }>
}

/** one entry in the Character tab's Conditions section */
export interface ConditionView {
  name: string
  /** turns left, or how it came about */
  detail?: string
  /** its hilite_status field, for coloring */
  field?: string
}

export interface GameView {
  /** the game options (the interface reads the display ones) */
  options: GameOptions
  /** the answers of the yes/no question being asked, for answer buttons */
  choices?: string | null
  phase: GamePhaseView
  map: MapGlyph[][]          // [y][x]
  cursor: Point
  messages: string[]
  /** the message history (^P), oldest first, for the game log */
  log?: string[]
  /** the welcome (or welcome back) greeting, for the title bar */
  greeting?: string | null
  /** the Attributes tab (cmd.c doattributes) */
  attributes?: AttributesView
  /** the Character tab's Conditions section */
  conditions?: ConditionView[]
  /** the Discoveries tab (o_init.c dodiscovered) */
  discoveries?: Array<{ heading: string; items: string[] }>
  /** the Dungeon tab (dungeon.c dooverview), and the deepest level reached (u.uz max depth) */
  dungeon?: DungeonOverview[]
  deepest?: number
  /** the Spells tab (spell.c dovspell) */
  spells?: SpellRow[]
  /** the hero's tile (role, sex and polymorph form), for the map symbols key */
  heroTile?: number
  /** two-weapon combat is on (the command bar shows its button pressed) */
  twoWeapon?: boolean
  /** debug (wizard) mode: the command bar adds its debug commands */
  wizard?: boolean
  prompt: string | null
  overlay: Overlay | null
  status: StatusView | null
  gameOver: GameOverView | null
  hasSavedGame: boolean
  /** missiles, rays and explosions to play over the map (seq changes for each new set) */
  effects?: { seq: number; frames: Anim.EffectFrame[] }
  /** the inventory, for the inventory panel (always showing) */
  inventory?: OverlayLine[]
}

export interface KeyInput {
  key: string
  ctrl?: boolean
  shift?: boolean
  alt?: boolean
}

/* ------------------------------------------------------------------ */
/* Input modes                                                         */
/* ------------------------------------------------------------------ */

/** where goto_level() puts the hero */
export type Arrival = 'up' | 'down' | 'branch' | 'random' | 'upladder' | 'dnladder' | 'portal'

interface MenuEntry {
  letter?: string
  text: string
  heading?: boolean
  value?: unknown
  selected?: boolean
}

type Mode =
  | { kind: 'normal' }
  | { kind: 'getobj'; prompt: string; filter: (o: ItemInstance) => boolean; onPick: (o: ItemInstance | null) => void; allowHands?: boolean; verb: string }
  | { kind: 'getdir'; prompt: string; onDir: (dx: number, dy: number, dz: number) => void }
  | { kind: 'yn'; prompt: string; choices: string; def: string; onAnswer: (c: string) => void }
  | { kind: 'menu'; title: string; entries: MenuEntry[]; pick: 'none' | 'one' | 'any'; onDone: (chosen: MenuEntry[]) => void }
  | { kind: 'getlin'; prompt: string; text: string; onDone: (text: string | null) => void }
  | { kind: 'getpos'; prompt: string; pos: Point; onPick: (p: Point | null, key?: string) => void }
  | { kind: 'anykey'; prompt: string; onKey: (key: string, ctrl: boolean) => void }

const DIRS: Record<string, [number, number]> = {
  h: [-1, 0], j: [0, 1], k: [0, -1], l: [1, 0], y: [-1, -1], u: [1, -1], b: [-1, 1], n: [1, 1],
  ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1], ArrowRight: [1, 0],
  Home: [-1, -1], PageUp: [1, -1], End: [-1, 1], PageDown: [1, 1]
}

const ALIGN_VALUE: Record<Alignment, number> = { Lawful: 1, Neutral: 0, Chaotic: -1 }
/** attrib.c AVAL: the most exercise or abuse that can build up */
const AVAL = 50
const SAVE_ID = 'webhack2-current'
/** how often the game checkpoints itself, besides on every level change */
const CHECKPOINT_TURNS = 100

/** [typ, door, lit, roomNo, seenOnce, memory symbol, memory color, flags] */
type SavedLocation = [Terrain, DoorState, number, number, number, string | null, number, number?, number?, number?, (Glyph | null)?]

export type SavedMonster = Omit<GameMonster, 'monsterClass' | 'statusEffects' | 'wornArmor'> & {
  monsterClass: string
  statusEffects: string[]
  wornArmor: Array<[string, string]>
}

/** Everything needed to resume a game (stored in GameState.world) */
export interface WorldSnapshot {
  version: number
  /** normal, explore (discovery) or wizard (debug) mode */
  mode?: 'normal' | 'explore' | 'wizard'
  turn: number
  depth: number
  uz?: LevelId
  dungeon?: World['dungeon']
  seed: number
  rng: { seed: number; initialized: boolean }
  nextOid: number
  knowledge: ReturnType<ObjectKnowledge['serialize']>
  artifacts?: ArtifactState
  quest?: World['quest']
  genocided?: number[]
  born?: number[]
  deaths?: number[]
  migratingObjects?: World['migratingObjects']
  fruits?: World['fruits']
  track: Point[]
  messageHistory: string[]
  hero: Omit<Hero, 'player' | 'inv'> & {
    player: Omit<Player, 'intrinsics'> & { intrinsics: string[] }
    inv: ReturnType<WebHackInventoryManager['serialize']>
  }
  levels: Array<{
    depth: number
    id?: LevelId
    locs: SavedLocation[][]
    rooms: Level['rooms']
    upstair: Point | null
    dnstair: Point | null
    sstairs?: Level['sstairs']
    objects: Array<[string, ItemInstance[]]>
    traps?: Trap[]
    flags?: Level['flags']
    special?: string
    engravings?: Array<[string, NonNullable<ReturnType<Level['engravings']['get']>>]>
    buried?: Array<[string, ItemInstance[]]>
    upArrival?: Level['upArrival']
    downArrival?: Level['downArrival']
    upladder?: Level['upladder']
    dnladder?: Level['dnladder']
  }>
  monsters: SavedMonster[]
}
const HIGHSCORE_KEY = 'webhack2-highscores'

/* ------------------------------------------------------------------ */
/* Engine                                                              */
/* ------------------------------------------------------------------ */

export class GameEngine {
  readonly rng = new RandomNumberGenerator()
  private characterCreator: CharacterCreator
  private experienceManager: ExperienceManager
  private commandParser = new CommandParser()
  private saveManager = new SaveGameManager()
  private vision = new Vision()
  private listeners = new Set<(view: GameView) => void>()

  /** world state; undefined until a game is started */
  w!: World
  private phase: GamePhaseView = 'title'
  private mode: Mode = { kind: 'normal' }
  private messages: string[] = []
  /** allmain.c welcome(): shown in the title bar */
  private greeting: string | null = null
  private overlay: Overlay | null = null
  /** options.c: the player's option settings */
  options: GameOptions = loadOptions()
  /** text windows waiting for the current one to be dismissed */
  private overlayQueue: Overlay[] = []
  private count = ''
  private occupation: Occupation | null = null
  private gameOver: GameOverView | null = null
  private savedGameExists = false
  private dead = false
  /** 'normal', 'explore' (discover) or 'wizard' (debug) mode (flags.debug / flags.explore) */
  gameMode: 'normal' | 'explore' | 'wizard' = 'normal'

  constructor(_config?: Partial<GameConfig>) {
    this.rng.initialize(Math.floor(Math.random() * 2 ** 30))
    this.characterCreator = new CharacterCreator(this.rng)
    this.experienceManager = new ExperienceManager(this.rng)
    setSortFull(this.options.sortloot === 'full')
    setSymset(this.options.symset)
    setRogueSymset(this.options.roguesymset)
    void this.refreshSaveFlag()
  }

  /* ---------------- subscription ---------------- */

  subscribe(listener: (view: GameView) => void): () => void {
    this.listeners.add(listener)
    listener(this.getView())
    return () => this.listeners.delete(listener)
  }

  private emit(): void {
    const view = this.getView()
    this.listeners.forEach(l => l(view))
  }

  /* ---------------- accessors used by action modules ---------------- */

  get level(): Level {
    return this.w.levels.get(levelKey(this.w.uz))!
  }

  /** the current level's key: the z coordinate of monsters on it */
  get z(): number {
    return levelKey(this.w.uz)
  }

  monsterAt(x: number, y: number): GameMonster | undefined {
    return monsterManager.getMonsterAt(x, y, this.z)
  }

  /** a level change requested by a trap door, hole or level teleporter (deferred_goto) */
  private pendingGoto: { id: LevelId; arrive: Arrival; msg?: string } | null = null
  /** turn of the last "With great effort you move the boulder" */
  lastBoulderPush?: number

  get hero(): Hero {
    return this.w.hero
  }

  get heroPos(): Point {
    return this.w.hero.player.position
  }

  isGameOver(): boolean {
    return this.dead
  }

  pline(msg: string): void {
    this.messages.push(msg)
    this.w?.messageHistory.push(msg)
    if (this.w && this.w.messageHistory.length > 200) this.w.messageHistory.shift()
  }

  hasIntrinsic(name: string): boolean {
    const h = this.w.hero
    // a cornuthaum blocks clairvoyance for anyone but a Wizard (BClairvoyant)
    if (name === 'clairvoyant' && this.clairvoyanceBlocked()) return false
    // youprop.h: Amphibious includes Magical_breathing
    if (name === 'amphibious' && this.hasIntrinsic('magical_breathing')) return true
    if (h.player.intrinsics.has(name)) return true
    const t = h.timeouts
    if ((name === 'see_invisible' && t.seeInvis) || (name === 'invisible' && t.invis)) return true
    if (h.upolyd !== undefined && Poly.formConfers(this, name)) return true
    return this.hasExtrinsic(name)
  }

  /** the role's name for the hero's sex (Caveman/Cavewoman, Priest/Priestess) */
  heroRoleName(): string {
    const rd = ROLE_DEFINITIONS[this.w.hero.player.role]
    return this.w.hero.female ? rd.female : rd.male
  }

  /** botl.c rank_of(): the hero's title for level and sex */
  heroRank(level = this.w.hero.player.level): string {
    return CharacterValidator.getTitle(this.w.hero.player.role, level, this.w.hero.female ? 'female' : 'male')
  }

  /** BClairvoyant: a cornuthaum on anyone but a Wizard */
  clairvoyanceBlocked(): boolean {
    const h = this.w.hero
    return h.player.role !== 'Wizard' && h.inv.getEquipped(EquipmentSlot.HELMET)?.otyp === ObjectType.CORNUTHAUM
  }

  /** the E* part of a property: worn and wielded items and artifacts */
  hasExtrinsic(name: string): boolean {
    const h = this.w.hero
    // extrinsics from worn equipment (prop.h via objects[].oc_oprop)
    const PROP_NAMES: Record<string, number[]> = {
      fire_resistance: [ObjectType.RIN_FIRE_RESISTANCE, ObjectType.RED_DRAGON_SCALE_MAIL, ObjectType.RED_DRAGON_SCALES],
      cold_resistance: [ObjectType.RIN_COLD_RESISTANCE, ObjectType.WHITE_DRAGON_SCALE_MAIL, ObjectType.WHITE_DRAGON_SCALES],
      poison_resistance: [ObjectType.RIN_POISON_RESISTANCE, ObjectType.AMULET_VERSUS_POISON, ObjectType.GREEN_DRAGON_SCALE_MAIL, ObjectType.GREEN_DRAGON_SCALES],
      shock_resistance: [ObjectType.RIN_SHOCK_RESISTANCE, ObjectType.BLUE_DRAGON_SCALE_MAIL, ObjectType.BLUE_DRAGON_SCALES],
      sleep_resistance: [ObjectType.ORANGE_DRAGON_SCALE_MAIL, ObjectType.ORANGE_DRAGON_SCALES],
      free_action: [ObjectType.RIN_FREE_ACTION],
      magic_resistance: [ObjectType.CLOAK_OF_MAGIC_RESISTANCE, ObjectType.GRAY_DRAGON_SCALE_MAIL, ObjectType.GRAY_DRAGON_SCALES],
      see_invisible: [ObjectType.RIN_SEE_INVISIBLE],
      stealth: [ObjectType.RIN_STEALTH, ObjectType.ELVEN_CLOAK, ObjectType.ELVEN_BOOTS],
      speed: [ObjectType.SPEED_BOOTS],
      regeneration: [ObjectType.RIN_REGENERATION],
      searching: [ObjectType.RIN_SEARCHING],
      slow_digestion: [ObjectType.RIN_SLOW_DIGESTION],
      teleport_control: [ObjectType.RIN_TELEPORT_CONTROL],
      warning: [ObjectType.RIN_WARNING],
      aggravate_monster: [ObjectType.RIN_AGGRAVATE_MONSTER],
      hunger: [ObjectType.RIN_HUNGER],
      invisible: [ObjectType.RIN_INVISIBILITY, ObjectType.CLOAK_OF_INVISIBILITY],
      reflection: [ObjectType.AMULET_OF_REFLECTION, ObjectType.SHIELD_OF_REFLECTION, ObjectType.SILVER_DRAGON_SCALE_MAIL, ObjectType.SILVER_DRAGON_SCALES],
      acid_resistance: [ObjectType.YELLOW_DRAGON_SCALE_MAIL, ObjectType.YELLOW_DRAGON_SCALES],
      telepathy: [ObjectType.AMULET_OF_ESP, ObjectType.HELM_OF_TELEPATHY],
      levitation: [ObjectType.RIN_LEVITATION, ObjectType.LEVITATION_BOOTS],
      fumbling: [ObjectType.FUMBLE_BOOTS, ObjectType.GAUNTLETS_OF_FUMBLING],
      jumping: [ObjectType.JUMPING_BOOTS],
      protection_from_shape_changers: [ObjectType.RIN_PROTECTION_FROM_SHAPE_CHANGERS],
      water_walking: [ObjectType.WATER_WALKING_BOOTS],
      displaced: [ObjectType.CLOAK_OF_DISPLACEMENT],
      conflict: [ObjectType.RIN_CONFLICT],
      polymorph: [ObjectType.RIN_POLYMORPH],
      polymorph_control: [ObjectType.RIN_POLYMORPH_CONTROL],
      unchanging: [ObjectType.AMULET_OF_UNCHANGING],
      teleportitis: [ObjectType.RIN_TELEPORTATION],
      sustain_ability: [ObjectType.RIN_SUSTAIN_ABILITY],
      restful_sleep: [ObjectType.AMULET_OF_RESTFUL_SLEEP],
      magical_breathing: [ObjectType.AMULET_OF_MAGICAL_BREATHING],
      life_saving: [ObjectType.AMULET_OF_LIFE_SAVING],
      protection: [ObjectType.RIN_PROTECTION, ObjectType.CLOAK_OF_PROTECTION],
      flying: [],
      clairvoyant: [ObjectType.CORNUTHAUM]
    }
    const types = PROP_NAMES[name]
    // artifacts: wielded or worn (defn/spfx), or just carried (cary/cspfx)
    for (const i of h.inv.getItems()) {
      if (!i.oartifact) continue
      if (i.invoked && INVOKED_PROPS[Arti.ARTIFACTS[i.oartifact].inv] === name) return true
      if (Arti.artifactConfers(i, name, h.inv.weapon === i || h.inv.isWorn(i)) || Arti.artifactConfers(i, name, false)) return true
    }
    if (!types) return false
    return h.inv.getItems().some(i => types.includes(i.otyp) && (h.inv.isWorn(i)))
  }

  heroAC(): number {
    // find_ac(): the form's own AC, worn armor, rings of protection, divine protection and the protection spell
    const form = Poly.heroForm(this)
    return this.w.hero.inv.armorClass(form ? form.armorClass : 10) - this.w.hero.spellProtection - (this.w.hero.ublessed ?? 0)
  }

  /** u.ualign.type as a number */
  heroAlign(): number {
    return ALIGN_VALUE[this.w.hero.player.alignment]
  }

  alignSign(): number {
    return Math.sign(this.heroAlign())
  }

  /** attrib.c adjalign() */
  adjalign(n: number): void {
    const h = this.w.hero
    const newalign = h.alignRecord + n
    if (n < 0) {
      if (newalign < h.alignRecord) h.alignRecord = newalign
    } else if (newalign > h.alignRecord) {
      h.alignRecord = Math.min(newalign, 10 + Math.floor(this.w.turn / 200))
    }
  }

  /** mkroom.c induced_align(): the Mines are lawful, Sokoban neutral */
  inducedAlign(L: Level, pct: number): number {
    const dungeonAlign = L.id.dnum === DungeonNum.MINES ? 1 : L.id.dnum === DungeonNum.SOKOBAN ? 0 : null
    if (dungeonAlign !== null && this.rng.rn2(100) < pct) return dungeonAlign
    return this.rng.rn2(3) - 1
  }

  itemName(obj: ItemInstance): string {
    const inv = this.w.hero.inv
    return doname(obj, this.w.knowledge, inv.wornState(obj)) + Shops.priceTag(this, obj, true)
  }

  ctxCreate(): CreateContext {
    return {
      rng: this.rng,
      turn: this.w?.turn ?? 1,
      ulevel: this.w?.hero.player.level ?? 1,
      depth: this.w ? this.w.depth : 1,
      randomMonster: () => {
        // rndmonnum(): a random monster that can leave a corpse
        for (let tries = 0; tries < 50; tries++) {
          const i = this.rng.rn2(MONSTER_LIST.length - 1)
          const m = MONSTER_LIST[i]
          if (!(m.generationFlags & (GenerationFlags.G_NOGEN | GenerationFlags.G_UNIQ | GenerationFlags.G_NOCORPSE))) return i
        }
        return MONSTER_LIST.findIndex(m => m.name === 'human')
      }
    }
  }

  newObject(otyp: number, init = true): ItemInstance {
    return mksobj(this.ctxCreate(), otyp, init)
  }

  randomObject(cls?: ObjectClass): ItemInstance {
    return mkobj(this.ctxCreate(), cls)
  }

  /** rndmonnum() for statues and figurines */
  randomStatueMonster(_depth: number): number {
    return this.ctxCreate().randomMonster!()
  }

  /** makemon.c mongets(): give a monster an object */
  mongets(mon: GameMonster, otyp: number): ItemInstance | null {
    return mongetsObj(this, mon, otyp)
  }

  /** m_initweap() + m_initinv() */
  initMonsterInventory(mon: GameMonster, L: LevelRef): void {
    initMonsterInventory(this, mon, L)
  }

  /* ---------------- game setup ---------------- */

  async refreshSaveFlag(): Promise<void> {
    try {
      this.savedGameExists = await this.saveManager.saveExists(SAVE_ID)
    } catch {
      this.savedGameExists = false
    }
    this.emit()
  }

  getCharacterCreator(): CharacterCreator {
    return this.characterCreator
  }

  /** Start a new game (u_init + makelevel + u_on_upstairs) */
  newGame(opts: { name: string; role?: PlayerRole; race?: PlayerRace; alignment?: Alignment; gender?: 'male' | 'female'; mode?: 'normal' | 'explore' | 'wizard'; seed?: number }): void {
    this.gameMode = opts.mode ?? 'normal'
    this.saveGeneration++
    setGenocided([])
    const seed = opts.seed ?? Math.floor(Math.random() * 2 ** 30)
    this.rng.initialize(seed)
    monsterManager.reset()
    setNextOid(1)
    this.dead = false
    this.gameOver = null
    this.messages = []
    this.overlay = null
    this.overlayQueue = []
    this.mode = { kind: 'normal' }
    this.occupation = null

    const created = this.characterCreator.createCharacter({
      name: opts.name, role: opts.role, race: opts.race, alignment: opts.alignment
    })
    const player = created.player
    const knowledge = new ObjectKnowledge(this.rng)
    const inv = new WebHackInventoryManager()
    const hero: Hero = {
      player,
      inv,
      skills: [],
      weaponSlots: 0,
      hunger: 900,
      uhs: HungerState.NOT_HUNGRY,
      movement: NORMAL_SPEED,
      helpless: 0,
      helplessReason: '',
      wakeMessage: '',
      timeouts: { confusion: 0, stun: 0, blind: 0, fast: 0, stoned: 0, sick: 0, sickFrom: '', levitation: 0, woundedLegs: 0, deaf: 0 },
      luck: 0,
      alignRecord: ROLE_STATS[player.role].initrecord,
      urexp: 0,
      umoney0: 0,
      hpIncreases: [],
      enIncreases: [],
      moved: false,
      prayerTimeout: 300,
      deepest: 1,
      kills: 0,
      spells: [],
      spellProtection: 0,
      utrap: 0,
      utraptype: '',
      // role.c: Valkyries are always female; otherwise as chosen (or at random)
      female: player.role === 'Valkyrie' ? true : opts.gender ? opts.gender === 'female' : !!this.rng.rn2(2)
    }
    const dungeon = createDungeonLayout(this.rng, QUEST_ROLES[player.role]?.filecode)
    const artifacts = newArtifactState()
    setArtifactState(artifacts)
    setSymset(this.options.symset)
    setRogueSymset(this.options.roguesymset)
    setSortFull(this.options.sortloot === 'full')
    this.statusPrev = {}
    this.statusChanges = {}
    // options.c: the fruit option names slime molds
    setFruits(['slime mold'], 1, false)
    fruitadd(this.options.fruit || 'slime mold')
    this.w = { hero, levels: new Map(), dungeon, uz: { dnum: DungeonNum.DOOM, dlevel: 1 }, depth: 1, turn: 1, knowledge, track: [], messageHistory: [], gameSeed: seed, artifacts }
    Quest.roleInit(this)
    this.w.quest = Quest.newQuestStatus(this)
    this.installMakemonHooks()

    setCreatingStartingKit(true)
    const kit = buildStartingKit(player.role, player.race, this.ctxCreate(), knowledge)
    setCreatingStartingKit(false)
    hero.skills = kit.skills
    for (const item of kit.items) inv.addItem(item)
    hero.spells = initialSpells(kit.items)
    if (kit.gold > 0) {
      const gold = this.newObject(ObjectType.GOLD_PIECE, false)
      gold.quan = kit.gold
      inv.addItem(gold)
      hero.umoney0 = kit.gold
    }
    this.equipStartingKit()

    this.goToLevel({ dnum: DungeonNum.DOOM, dlevel: 1 }, 'up')
    Pets.makedog(this)
    // u_init.c: Knights can jump (like the chess piece)
    if (player.role === 'Knight') player.intrinsics.add('jumping')
    this.phase = 'playing'
    const p = player
    // allmain.c welcome(): "a neutral female human Archeologist", "a lawful dwarvish Valkyrie"
    const rd = ROLE_DEFINITIONS[p.role]
    const sexWord = rd.female === rd.male && p.role !== 'Valkyrie' ? ` ${hero.female ? 'female' : 'male'}` : ''
    const desc = `${p.alignment.toLowerCase()}${sexWord} ${RACE_DEFINITIONS[p.race].adjective} ${this.heroRoleName()}`
    this.greeting = `Hello ${p.name}, welcome to WebHack!  You are a${/^[aeiou]/i.test(desc) ? 'n' : ''} ${desc}.`
    if (this.gameMode !== 'normal') this.pline(this.gameMode === 'wizard' ? 'You are in debug mode.' : 'You are in non-scoring discovery mode.')
    this.realWorldEffects()
    this.afterHeroMoved()
    this.emit()
  }

  /** u_init.c ini_inv(): wear armor, wield the first weapon */
  private equipStartingKit(): void {
    const inv = this.w.hero.inv
    for (const item of inv.getItems()) {
      const def = objDef(item.otyp)
      if (def.objectClass === ObjectClass.ARMOR_CLASS) {
        if (inv.canWear(item).success) inv.wear(item)
      }
    }
    // ammo and missiles go in the quiver, the first other weapon is wielded, the next is the alternate
    for (const item of inv.getItems()) {
      const def = objDef(item.otyp)
      if (def.objectClass !== ObjectClass.WEAPON_CLASS) continue
      if (isAmmo(item) || isMissile(item)) {
        if (!inv.quiver) inv.setQuiver(item)
      } else if (!inv.weapon && !(def.big && inv.getEquipped(EquipmentSlot.SHIELD))) inv.wield(item)
      else if (!inv.swapWeapon && inv.weapon !== item) inv.setSwapWeapon(item)
    }
  }

  /** makemon() gets possessions and companions through these hooks */
  private installMakemonHooks(): void {
    setMakemonHooks({
      initInventory: (mon, lvl) => initMonsterInventory(this, mon, lvl),
      initGroup: (mon, lvl, large) => this.initGroup(mon, lvl, large),
      onBorn: idx => { const b = this.w.born ?? (this.w.born = []); b[idx] = (b[idx] ?? 0) + 1 },
      initWorm: (mon, lvl, n) => Worm.initworm(this, mon, lvl instanceof Level ? lvl : this.w.levels.get(lvl.key) ?? this.level, n)
    })
  }

  /** makemon.c m_initgrp(): a group of the same species around a new monster */
  private initGroup(mon: GameMonster, lvl: LevelRef, large: boolean): void {
    const ulevel = this.w.hero.player.level
    let cnt = this.rng.rnd(large ? 10 : 3)
    cnt = Math.floor(cnt / (ulevel < 3 ? 4 : ulevel < 5 ? 2 : 1))
    if (!cnt) cnt++
    const L = this.w.levels.get(lvl.key)
    const { x, y } = mon.position
    for (let r = 1; cnt > 0 && r < 4; r++)
      for (let dx = -r; dx <= r && cnt > 0; dx++)
        for (let dy = -r; dy <= r && cnt > 0; dy++) {
          const nx = x + dx
          const ny = y + dy
          if (L) {
            if (!L.isOk(nx, ny) || !L.isDryPassable(nx, ny) || L.boulderAt(nx, ny)) continue
          } else if (nx < 1 || ny < 0 || nx >= COLNO || ny >= ROWNO) continue
          if (monsterManager.getMonsterAt(nx, ny, lvl.key)) continue
          if (lvl.key === this.z && nx === this.heroPos?.x && ny === this.heroPos?.y) continue
          const m2 = makemon(this.rng, mon.mndx ?? null, nx, ny, lvl, this.heroForMonsters(), this.w.turn, { noGroup: true })
          if (m2) {
            m2.disposition = mon.disposition
            m2.aiState = mon.aiState
          }
          cnt--
        }
  }

  heroForMonsters(): HeroForMonsters {
    const p = this.w.hero.player
    return {
      ulevel: p.level,
      alignment: ALIGN_VALUE[p.alignment],
      alignRecord: this.w.hero.alignRecord,
      raceLovemask: RACE_STATS[p.race].lovemask,
      raceHatemask: RACE_STATS[p.race].hatemask,
      quest: QUEST_ROLES[p.role],
      excalibur: this.w.hero.inv.weapon?.oartifact === Arti.ART.EXCALIBUR
    }
  }

  /** makemon() of a named species at a spot on the current level */
  createMonsterAt(name: string, x: number, y: number): GameMonster | null {
    const idx = MONSTER_LIST.findIndex(m => m.name.toLowerCase() === name.toLowerCase())
    if (idx < 0) return null
    const mon = makemon(this.rng, idx, x, y, this.level, this.heroForMonsters(), this.w.turn)
    this.updateVision()
    return mon
  }

  /**
   * do.c goto_level(): create (or revisit) a level and put the hero on it.
   * arrive: 'up' = on the up staircase (came down), 'down' = on the down
   * staircase, 'branch' = on the branch staircase, 'random' = anywhere.
   */
  goToLevel(id: LevelId, arriveOn: Arrival): void {
    this.checkpointDue = true
    const key = levelKey(id)
    const fromDepth = this.w.levels.size ? this.w.depth : 0
    // remember when the hero left
    const leaving = this.w.levels.size ? this.w.levels.get(levelKey(this.w.uz)) : undefined
    if (leaving && leaving.key !== key) leaving.flags.leftTurn = this.w.turn
    let level = this.w.levels.get(key)
    // getlev(): the monsters there catch up on the time away
    if (level && level.flags.leftTurn !== undefined && level.key !== leaving?.key) {
      const elapsed = this.w.turn - level.flags.leftTurn
      for (const mon of monsterManager.getMonstersOnLevel(key)) Pets.monCatchup(this, mon, elapsed)
    }
    this.w.uz = { ...id }
    this.w.depth = depthOf(this.w.dungeon, id)
    if (!level) {
      level = createLevel(this, id)
      this.w.levels.set(key, level)
    }
    this.w.hero.deepest = Math.max(this.w.hero.deepest, this.w.depth)
    // obj_delivery(): objects that fell here
    if (this.w.migratingObjects?.length) {
      const lvl = level
      for (const m of this.w.migratingObjects.filter(o => o.key === key)) {
        const at = (m.to === 'stairs' ? lvl.upstair : m.to === 'ladder' ? lvl.upladder : null) ?? this.randomFreeSpot(lvl)
        lvl.placeObject(m.obj, at.x, at.y)
      }
      this.w.migratingObjects = this.w.migratingObjects.filter(o => o.key !== key)
    }
    let spot: Point | null = null
    if (arriveOn === 'up') spot = level.upstair ?? (level.sstairs?.up ? level.sstairs : null)
    else if (arriveOn === 'down') spot = level.dnstair ?? (level.sstairs && !level.sstairs.up ? level.sstairs : null)
    else if (arriveOn === 'branch') spot = level.sstairs
    else if (arriveOn === 'upladder') spot = level.upladder ?? null
    else if (arriveOn === 'dnladder') spot = level.dnladder ?? null
    else if (arriveOn === 'portal' && !inEndgame(id)) {
      // the portal back to where the hero came from
      const back = [...level.traps.values()].find(t => t.ttyp === TrapType.MAGIC_PORTAL && t.dst && sameLevel(t.dst, this.portalFrom ?? id))
        ?? [...level.traps.values()].find(t => t.ttyp === TrapType.MAGIC_PORTAL)
      if (back) {
        back.tseen = true
        spot = { x: back.x, y: back.y }
      }
    }
    if (!spot) {
      // u_on_rndspot(): going up uses the level's "up" teleport region;
      // falling, level teleports and going down use the "down" one
      const goingUp = arriveOn === 'random' ? this.carryingAmulet() : this.w.depth < fromDepth
      const region = goingUp ? level.upArrival : level.downArrival
      spot = region ? this.spotInRegion(level, region) : null
      spot = spot ?? this.randomFreeSpot(level)
    }
    // a monster standing there is moved out of the way (mnexto)
    const blocker = monsterManager.getMonsterAt(spot.x, spot.y, key)
    if (blocker) this.rlocMonster(blocker)
    this.w.hero.player.position = { x: spot.x, y: spot.y }
    this.w.hero.utrap = 0
    this.w.hero.utraptype = ''
    this.w.track = []
    if (level.flags.sokoban && !level.special?.endsWith('visited')) {
      // first arrival in a Sokoban level
    }
  }

  private spotInRegion(L: Level, r: NonNullable<Level['upArrival']>): Point | null {
    const ex = r.exclude
    const excluded = (x: number, y: number) => !(ex.x1 === 0 && ex.x2 === 0) && x >= ex.x1 && x <= ex.x2 && y >= ex.y1 && y <= ex.y2
    for (let tries = 0; tries < 500; tries++) {
      const x = this.rng.rn1(r.hx - r.lx + 1, r.lx)
      const y = this.rng.rn1(r.hy - r.ly + 1, r.ly)
      if (L.isOk(x, y) && L.isDryPassable(x, y) && !excluded(x, y) && !L.boulderAt(x, y) && !monsterManager.getMonsterAt(x, y, L.key)) return { x, y }
    }
    return null
  }

  /** a random free floor square on the current level */
  randomFreeSpotOn(L: Level): Point {
    return this.randomFreeSpot(L)
  }

  private randomFreeSpot(level: Level): Point {
    const ok = (x: number, y: number) => {
      const t = level.at(x, y).typ
      return (t === Terrain.ROOM || t === Terrain.CORR) && !monsterManager.getMonsterAt(x, y, level.key) && !level.boulderAt(x, y) &&
        !(level.key === this.z && x === this.heroPos?.x && y === this.heroPos?.y)
    }
    if (level.rooms.length) {
      for (let tries = 0; tries < 2000; tries++) {
        const room = level.rooms[this.rng.rn2(level.rooms.length)]
        const p = level.randomSpotInRoom(room, n => this.rng.rn2(n))
        if (level.at(p.x, p.y).typ === Terrain.ROOM && ok(p.x, p.y)) return p
      }
    }
    for (let tries = 0; tries < 4000; tries++) {
      const x = this.rng.rn1(COLNO - 2, 1)
      const y = this.rng.rn2(ROWNO)
      if (ok(x, y)) return { x, y }
    }
    return level.upstair ?? level.dnstair ?? level.sstairs ?? { x: 1, y: 1 }
  }

  /* ---------------- input ---------------- */

  handleKey(input: KeyInput): void {
    if (this.phase !== 'playing' || !this.w) return
    if (input.key === 'Shift' || input.key === 'Control' || input.key === 'Alt' || input.key === 'Meta') return
    this.messages = []
    // a monster detection display lasts until the next key
    this.detectingMonsters = false
    this.effects = []
    try {
      this.dispatchKey(input)
    } catch (err) {
      console.error(err)
      this.pline(`[engine error: ${(err as Error).message}]`)
    }
    this.emit()
  }

  private dispatchKey(input: KeyInput): void {
    const m = this.mode
    const key = input.key
    switch (m.kind) {
      case 'getobj': return this.keyGetobj(m, key)
      case 'getdir': return this.keyGetdir(m, key)
      case 'yn': return this.keyYn(m, key)
      case 'menu': return this.keyMenu(m, key)
      case 'getlin': return this.keyGetlin(m, key)
      case 'getpos': return this.keyGetpos(m, key)
      case 'anykey':
        this.mode = { kind: 'normal' }
        return m.onKey(key, !!input.ctrl)
    }
    if (this.overlay) {
      // dismiss a text window
      this.dismissOverlay()
      return
    }
    // after death only the end-of-game questions remain
    if (this.dead) return
    this.normalCommand(input)
  }

  private keyGetobj(m: Extract<Mode, { kind: 'getobj' }>, key: string): void {
    if (key === 'Escape') {
      this.mode = { kind: 'normal' }
      this.pline('Never mind.')
      return
    }
    if (key === '-' && m.allowHands) {
      this.mode = { kind: 'normal' }
      m.onPick(null)
      return
    }
    if (key === '?' || key === '*') {
      const filter = key === '*' ? () => true : m.filter
      const entries: MenuEntry[] = []
      for (const sec of this.w.hero.inv.sections(this.w.knowledge, filter)) {
        entries.push({ text: sec.heading, heading: true })
        for (const line of sec.lines) entries.push({ letter: line.letter, text: line.text, value: line.item })
      }
      const prior = m
      this.mode = {
        kind: 'menu', title: `What do you want to ${m.verb}?`, entries, pick: 'one',
        onDone: chosen => {
          this.mode = { kind: 'normal' }
          if (chosen.length) prior.onPick(chosen[0].value as ItemInstance)
          else this.pline('Never mind.')
        }
      }
      return
    }
    const obj = this.w.hero.inv.findByLetter(key)
    if (!obj) {
      if (key.length === 1) this.pline("You don't have that object.")
      this.mode = { kind: 'normal' }
      return
    }
    this.mode = { kind: 'normal' }
    m.onPick(obj)
  }

  private keyGetdir(m: Extract<Mode, { kind: 'getdir' }>, key: string): void {
    this.mode = { kind: 'normal' }
    if (key === 'Escape') {
      this.pline('Never mind.')
      return
    }
    if (key === '<') return m.onDir(0, 0, -1)
    if (key === '>') return m.onDir(0, 0, 1)
    if (key === '.' || key === 's') return m.onDir(0, 0, 0)
    const d = DIRS[key] ?? DIRS[key.toLowerCase()]
    if (!d) {
      this.pline('What a strange direction!')
      return
    }
    m.onDir(d[0], d[1], 0)
  }

  /** do_name.c getpos(): move the cursor with the direction keys, pick with . , ; or : */
  private keyGetpos(m: Extract<Mode, { kind: 'getpos' }>, key: string): void {
    if (key === 'Escape') {
      this.mode = { kind: 'normal' }
      m.onPick(null)
      return
    }
    if (key === '.' || key === ',' || key === ';' || key === ':' || key === 'Enter') {
      this.mode = { kind: 'normal' }
      m.onPick({ ...m.pos }, key)
      return
    }
    if (key === '@') {
      m.pos = { ...this.heroPos }
      return
    }
    const d = DIRS[key] ?? DIRS[key.toLowerCase()]
    if (!d) return
    const step = key.length === 1 && key !== key.toLowerCase() ? 8 : 1
    m.pos = { x: Math.max(0, Math.min(COLNO - 1, m.pos.x + d[0] * step)), y: Math.max(0, Math.min(ROWNO - 1, m.pos.y + d[1] * step)) }
  }

  /** pick a map position (getpos), starting at the hero */
  getpos(prompt: string, onPick: (p: Point | null, key?: string) => void): void {
    this.pline(prompt)
    this.mode = { kind: 'getpos', prompt: '(For instructions type a ?)', pos: { ...this.heroPos }, onPick }
  }

  /** a map click chooses a position while picking one (mouse/touch) */
  pickPosition(p: Point): void {
    if (this.mode.kind !== 'getpos') return
    const m = this.mode
    this.mode = { kind: 'normal' }
    m.onPick({ ...p })
    this.emit()
  }

  private keyYn(m: Extract<Mode, { kind: 'yn' }>, key: string): void {
    let c = key === 'Escape' ? (m.choices.includes('q') ? 'q' : m.choices.includes('n') ? 'n' : m.def) : key
    if (key === 'Enter' || key === ' ') c = m.def
    if (!m.choices.includes(c)) return
    this.mode = { kind: 'normal' }
    m.onAnswer(c)
  }

  private keyMenu(m: Extract<Mode, { kind: 'menu' }>, key: string): void {
    if (key === 'Escape') {
      this.mode = { kind: 'normal' }
      m.onDone([])
      return
    }
    if (m.pick === 'none') {
      this.mode = { kind: 'normal' }
      m.onDone([])
      return
    }
    if (key === 'Enter' || key === ' ') {
      this.mode = { kind: 'normal' }
      m.onDone(m.entries.filter(e => e.selected))
      return
    }
    if (m.pick === 'any' && (key === ',' || key === '.')) {
      const all = m.entries.filter(e => e.letter)
      const anyUnselected = all.some(e => !e.selected)
      all.forEach(e => (e.selected = anyUnselected))
      return
    }
    const entry = m.entries.find(e => e.letter === key)
    if (!entry) return
    if (m.pick === 'one') {
      this.mode = { kind: 'normal' }
      m.onDone([entry])
    } else {
      entry.selected = !entry.selected
    }
  }

  private keyGetlin(m: Extract<Mode, { kind: 'getlin' }>, key: string): void {
    if (key === 'Escape') {
      this.mode = { kind: 'normal' }
      m.onDone(null)
    } else if (key === 'Enter') {
      this.mode = { kind: 'normal' }
      m.onDone(m.text)
    } else if (key === 'Backspace') {
      m.text = m.text.slice(0, -1)
    } else if (key.length === 1) {
      m.text += key
    }
  }

  /* ---------------- prompts used by actions ---------------- */

  getobj(verb: string, filter: (o: ItemInstance) => boolean, onPick: (o: ItemInstance | null) => void, allowHands = false): void {
    const inv = this.w.hero.inv
    const letters = inv.letterList(filter)
    if (!letters && !allowHands) {
      this.pline(`You don't have anything to ${verb}.`)
      return
    }
    const choices = `${allowHands ? '- ' : ''}${letters ? letters + ' ' : ''}or ?*`
    this.mode = { kind: 'getobj', prompt: `What do you want to ${verb}? [${choices}]`, filter, onPick, allowHands, verb }
  }

  getdir(prompt: string, onDir: (dx: number, dy: number, dz: number) => void): void {
    this.mode = { kind: 'getdir', prompt: prompt || 'In what direction?', onDir }
  }

  yn(prompt: string, onAnswer: (c: string) => void, choices = 'yn', def = 'n'): void {
    this.mode = { kind: 'yn', prompt: `${prompt} [${choices}] (${def})`, choices, def, onAnswer }
  }

  menu(title: string, entries: MenuEntry[], pick: 'none' | 'one' | 'any', onDone: (chosen: MenuEntry[]) => void): void {
    this.mode = { kind: 'menu', title, entries, pick, onDone }
  }

  /** paranoid_confirmation: is this kind of question set to want "yes"? */
  paranoid(kind: string): boolean {
    return this.options.paranoid.split(/\s+/).includes(kind)
  }

  /**
   * cmd.c paranoid_query(): with the option set, "yes" must be typed out
   * (and with Confirm, "no" too); otherwise an ordinary y/n.
   */
  paranoidQuery(beParanoid: boolean, prompt: string, onAnswer: (yes: boolean) => void): void {
    if (!beParanoid) return this.yn(prompt, c => onAnswer(c === 'y'), 'yn', 'n')
    const confirm = this.paranoid('Confirm')
    const ask = (q: string) => this.getlin(q, t => {
      const a = (t ?? '').trim().toLowerCase()
      if (a === 'yes') return onAnswer(true)
      if (t === null || !confirm || a === 'no') return onAnswer(false)
      ask('Yes or No:')
    })
    ask(`${prompt} (yes|no)`)
  }

  /** yn_function() with no choices: any one key */
  anyKey(prompt: string, onKey: (key: string, ctrl: boolean) => void): void {
    this.mode = { kind: 'anykey', prompt, onKey }
  }

  getlin(prompt: string, onDone: (text: string | null) => void): void {
    this.mode = { kind: 'getlin', prompt, text: '', onDone }
  }

  private dismissOverlay(): void {
    const closed = this.overlay
    this.overlay = this.overlayQueue.shift() ?? null
    closed?.onClose?.()
  }

  textWindow(title: string, lines: string[], onClose?: () => void, story = false): void {
    const win: Overlay = { title, lines: lines.map(text => ({ text })), footer: '--More--', onClose, story: story || undefined }
    if (this.overlay) this.overlayQueue.push(win)
    else this.overlay = win
  }

  /* ---------------- normal-mode commands ---------------- */

  private normalCommand(input: KeyInput): void {
    const { key } = input
    // number_pad: the digits move (n starts a count)
    const NUMPAD: Record<string, [number, number]> = { 1: [-1, 1], 2: [0, 1], 3: [1, 1], 4: [-1, 0], 6: [1, 0], 7: [-1, -1], 8: [0, -1], 9: [1, -1] }
    if (this.options.numberPad && NUMPAD[key] && !input.ctrl && !this.count) {
      const [dx, dy] = NUMPAD[key]
      return this.startMove(dx, dy, !!input.shift, 0)
    }
    if (this.options.numberPad && key === 'n' && !input.ctrl) {
      this.count = this.count || ' '
      this.pline('Count:')
      return
    }
    // count prefix (number_pad off): digits before a command
    if (/^[0-9]$/.test(key) && !input.ctrl) {
      this.count += key
      this.pline(`Count: ${this.count}`)
      return
    }
    const count = this.count.trim() ? Math.min(parseInt(this.count, 10), 32767) : 0
    this.count = ''

    if (input.ctrl && this.gameMode === 'wizard' && this.wizardCommand(key.toLowerCase())) return
    if (input.ctrl) {
      switch (key.toLowerCase()) {
        case 'r': return
      }
      return
    }

    // movement
    const lower = key.length === 1 ? key.toLowerCase() : key
    if (DIRS[key]) return this.startMove(DIRS[key][0], DIRS[key][1], false, count)
    if (key.length === 1 && key !== lower && DIRS[lower]) return this.startMove(DIRS[lower][0], DIRS[lower][1], true, 0)

    // the extended commands (#) are on the command bar; don't let the parser start collecting one
    if (key === '#') return this.pline("Unknown command '#'.")
    // everything else goes through the CommandParser key map
    const cmd = this.commandParser.parseKeystroke(key, { shift: !!input.shift, ctrl: false, alt: !!input.alt })
    switch (key) {
      // rest, search, look here, pick up, the stairs, pay, two-weapon, eat, quaff, read, zap, cast, throw,
      // fire, quiver, open, close, fight and identify trap are on the command bar;
      // drop, wield, swap weapons, wear, take off, put on and remove are on the inventory's right-click menu;
      // travel (_) is a click on the map; what is in use () [ = " () shows in the inventory;
      // what is a symbol (/) and what does a key do (&) are gone (the map symbols key and the help panel)
      case 'Escape': return
    }
    if (cmd) {
      this.pline(`That command (${cmd.action ?? cmd.type}) is not implemented yet.`)
    } else if (key.length === 1) {
      this.pline(`Unknown command '${key}'.`)
    }
  }

  /** the command bar's extended commands (formerly typed after #) */
  runExtended(id: ExtCommandId): void {
    this.panelCommand(() => {
      if (id === 'polyself' && this.gameMode !== 'wizard') return this.pline('#polyself: unknown extended command.')
      this.extendedCommands()[id]()
    })
  }

  /** dokick.c dokick() (formerly ^D): mounted, you kick your steed; otherwise ask for a direction */
  private dokick(): void {
    if (this.w.hero.usteed) {
      return this.yn('Kick your steed?', c => {
        if (c !== 'y') return
        const steed = Steed.steedOf(this)
        if (steed) this.pline(`You kick ${this.monName(steed)}.`)
        Steed.kickSteed(this)
        this.endHeroTurn()
      }, 'yn', 'y')
    }
    this.getdir('In what direction?', (dx, dy) => this.timed(() => Actions.doKick(this, dx, dy)))
  }

  private extendedCommands(): Record<ExtCommandId, () => void> {
    return {
      pray: () => {
        const go = () => {
          if (this.gameMode === 'wizard') {
            this.yn('Force the gods to be pleased?', f => {
              this.wizardForcePrayer = f === 'y'
              this.timed(() => Pray.dopray(this))
            })
          } else this.timed(() => Pray.dopray(this))
        }
        // paranoid_confirmation:pray asks first (it is on by default)
        if (!this.paranoid('pray')) return go()
        this.paranoidQuery(this.paranoid('Confirm'), 'Are you sure you want to pray?', yes => { if (yes) go() })
      },
      offer: () => Pray.dosacrifice(this),
      conduct: () => this.textWindow('Voluntary challenges', Conduct.conductLines(this, false).slice(1)),
      enhance: () => this.doEnhance(),
      quit: () => this.paranoidQuery(this.paranoid('quit'), 'Really quit?', yes => { if (yes) this.done('quit', 'quit') }),
      version: () => this.pline(`WebHack ${version}, a web port of NetHack 3.6.7 game data.`),
      kick: () => this.dokick(),
      chat: () => this.getdir('Talk to whom? (in what direction)', (dx, dy) => this.timed(() => this.dochat(dx, dy))),
      sit: () => this.timed(() => this.dosit()),
      jump: () => Jump.jump(this, 0, took => { if (took) this.endHeroTurn() }),
      untrap: () => Traps.dountrap(this),
      loot: () => Tools.doloot(this),
      force: () => Tools.doforce(this),
      apply: () => Tools.doapply(this),
      engrave: () => Tools.doengrave(this),
      terrain: () => Look.doterrain(this),
      adjust: () => Ext.doorganize(this),
      tip: () => Tools.dotip(this),
      turn: () => Ext.doturn(this),
      wipe: () => Ext.dowipe(this),
      rub: () => Ext.dorub(this),
      teleport: () => Ext.dotele(this),
      name: () => Naming.docallcmd(this),
      dip: () => dodip(this),
      monster: () => Poly.domonability(this),
      ride: () => Steed.doride(this),
      polyself: () => Poly.polyself(this, 1),
      invoke: () => doinvoke(this)
    }
  }

  /** Run an action that may take time */
  timed(action: () => boolean): void {
    if (action()) this.endHeroTurn()
  }

  timedIf(action: () => boolean): void {
    this.timed(action)
  }

  private repeat(times: number, name: string, step: () => boolean): void {
    let left = times
    this.occupation = {
      name,
      step: () => {
        step()
        return --left > 0
      }
    }
    this.runOccupation()
  }

  setOccupation(occ: Occupation): void {
    this.occupation = occ
    this.runOccupation()
  }

  private runOccupation(): void {
    let safety = 5000
    while (this.occupation && !this.dead && safety-- > 0) {
      const occ = this.occupation
      const more = occ.step()
      this.endHeroTurn()
      if (this.occupation !== occ) break
      if (!more) {
        this.occupation = null
        break
      }
      if (this.monsterNearby()) {
        occ.interrupted?.()
        this.occupation = null
        this.pline(`You stop ${occ.name}.`)
      }
    }
  }

  currentOccupation(): Occupation | null {
    return this.occupation
  }

  stopOccupation(): void {
    if (this.occupation) {
      this.occupation.interrupted?.()
      this.pline(`You stop ${this.occupation.name}.`)
      this.occupation = null
    }
  }

  /** hack.c monster_nearby(): a hostile monster next to the hero */
  private monsterNearby(): boolean {
    const { x, y } = this.heroPos
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) {
        if (!dx && !dy) continue
        const mon = monsterManager.getMonsterAt(x + dx, y + dy, this.z)
        if (mon && mon.disposition === MonsterDisposition.HOSTILE && this.canSeeMonster(mon)) return true
      }
    return false
  }

  /* ---------------- movement ---------------- */

  private startMove(dx: number, dy: number, rush: boolean, count: number): void {
    if (!rush && count <= 1) {
      this.timed(() => this.domove(dx, dy, false))
      return
    }
    // G-style rush: keep going until something interesting happens (lookaround)
    let steps = rush ? 200 : count
    const startHp = this.w.hero.player.hitPoints
    while (steps-- > 0 && !this.dead && this.mode.kind === 'normal') {
      const before = { ...this.heroPos }
      const moved = this.domove(dx, dy, true)
      if (!moved) break
      this.endHeroTurn()
      if (this.heroPos.x === before.x && this.heroPos.y === before.y) break
      if (this.w.hero.player.hitPoints < startHp || this.lookaroundStop(dx, dy)) break
    }
  }

  /** hack.c lookaround(): stop running next to interesting things */
  private lookaroundStop(dx: number, dy: number): boolean {
    const L = this.level
    const { x, y } = this.heroPos
    if (L.objectsAt(x, y).length) return true
    const here = L.at(x, y).typ
    if (here === Terrain.UPSTAIR || here === Terrain.DNSTAIR || here === Terrain.FOUNTAIN || here === Terrain.DOOR) return true
    for (let ix = -1; ix <= 1; ix++)
      for (let iy = -1; iy <= 1; iy++) {
        if (!ix && !iy) continue
        const nx = x + ix, ny = y + iy
        if (!L.isOk(nx, ny)) continue
        const mon = monsterManager.getMonsterAt(nx, ny, this.z)
        if (mon && this.canSeeMonster(mon)) return true
        const t = L.at(nx, ny).typ
        if ((t === Terrain.DOOR || t === Terrain.UPSTAIR || t === Terrain.DNSTAIR || t === Terrain.FOUNTAIN) && !(ix === -dx && iy === -dy)) {
          if (ix === dx || iy === dy) return true
        }
      }
    // stop where a corridor branches
    if (L.at(x, y).typ === Terrain.CORR) {
      let exits = 0
      for (let ix = -1; ix <= 1; ix++)
        for (let iy = -1; iy <= 1; iy++) {
          if (!ix && !iy) continue
          const nx = x + ix, ny = y + iy
          if (L.isOk(nx, ny) && (L.at(nx, ny).typ === Terrain.CORR || L.at(nx, ny).typ === Terrain.DOOR)) exits++
        }
      if (exits > 2) return true
    }
    return false
  }

  /** hack.c domove(); returns true if time passed */
  domove(dx: number, dy: number, running: boolean): boolean {
    const h = this.w.hero
    const L = this.level
    if (h.timeouts.stun > 0 || (h.timeouts.confusion > 0 && !this.rng.rn2(5))) {
      // confusion/stun: random direction (confdir)
      const dirs = Object.values(DIRS).slice(0, 8)
      ;[dx, dy] = dirs[this.rng.rn2(8)]
    }
    const { x, y } = this.heroPos
    if (h.uswallow) {
      const engulfer = h.ustuck ? monsterManager.getMonster(h.ustuck) : undefined
      if (engulfer) {
        heroAttack(this, engulfer)
        return true
      }
      Melee.unstuck(this, { id: h.ustuck } as GameMonster)
    }
    // hack.c domove(): something holding you lets go only now and then
    if (h.ustuck && !h.uswallow) {
      const holder = monsterManager.getMonster(h.ustuck)
      if (!holder || holder.currentHP <= 0 || Math.max(Math.abs(holder.position.x - x), Math.abs(holder.position.y - y)) > 1) h.ustuck = undefined
      else if (x + dx !== holder.position.x || y + dy !== holder.position.y) {
        const form = this.heroForm()
        const sticky = !!form && form.attacks.some(a => a.damageType === AD.AD_STCK || a.damageType === AD.AD_WRAP || a.attackType === AT.AT_HUGS)
        const asleep = !!holder.frozenTimer || holder.aiState === MonsterAIState.SLEEPING
        if (sticky) {
          // the hero is the one holding on
          this.pline(`You release ${this.monName(holder)}.`)
          h.ustuck = undefined
        } else {
          const roll = this.rng.rn2(asleep ? 8 : 40)
          if (roll === 3 && asleep) {
            holder.frozenTimer = 1
            if (holder.aiState === MonsterAIState.SLEEPING) holder.aiState = MonsterAIState.WANDERING
          }
          if (roll <= 2 || (holder.mtame && !this.hasIntrinsic('conflict') && !holder.confusedTimer)) {
            this.pline(`You pull free from ${this.monName(holder)}.`)
            h.ustuck = undefined
          } else {
            this.pline(`You cannot escape from ${this.monName(holder)}!`)
            return true
          }
        }
      }
    }
    // water_friction(): swimming on the Plane of Water, the current pushes you about
    if (L.special === 'water' && L.isPoolAt(x, y) && !Traps.Levitation(this)) [dx, dy] = Bubbles.waterFriction(this, dx, dy)
    const nx = x + dx
    const ny = y + dy
    if (!L.isOk(nx, ny)) return false
    // stuck in a trap?
    if (h.utrap) {
      if (!Traps.trapmove(this, dx, dy, L.trapAt(nx, ny))) {
        h.moved = false
        return true
      }
    }
    const mon = monsterManager.getMonsterAt(nx, ny, this.z)
    if (mon && mon.currentHP > 0) {
      if (running && !this.canSeeMonster(mon)) return false
      // uhitm.c attack_checks(): bumping into something hiding
      if (mon.mundetected && (hidesUnder(mon.monsterClass) || mon.monsterClass.symbol === ';')) {
        const sensed = this.senseMonster(mon)
        this.revealHidden(mon, 'bump')
        if (!sensed) return true
      }
      if (mon.disguise) {
        // "Wait!  That's a small mimic!"
        mon.disguise = undefined
        this.pline(`Wait!  That's ${this.monName(mon).replace(/^the /, /^[aeiou]/i.test(mon.monsterClass.name) ? 'an ' : 'a ')}!`)
        mon.aiState = MonsterAIState.WANDERING
        this.updateVision()
        return true
      }
      if (mon.mtame && !h.timeouts.confusion && this.canSeeMonster(mon) && !mon.mtrapped && this.options.safePet) {
        // swap places with a pet (domove: "You swap places with ...")
        if (dx && dy && (L.isDoorBlockingDiagonal(nx, ny) || L.isDoorBlockingDiagonal(x, y))) {
          this.pline(`You stop.  ${this.yMonName(mon, true)} is in your way.`)
          return false
        }
        monsterManager.moveMonster(mon.id, { x, y, z: this.z })
        h.player.position = { x: nx, y: ny }
        this.pline(`You swap places with ${this.yMonName(mon)}.`)
        h.moved = true
        this.afterHeroMoved({ x, y })
        return true
      }
      if (mon.disposition !== MonsterDisposition.HOSTILE && !mon.mtame && this.canSeeMonster(mon) && !h.timeouts.confusion && this.options.confirm) {
        if (mon.isshk || mon.ispriest || mon.msessile) {
          this.pline(`You stop.  ${this.monName(mon, true)} is in your way.`)
          return false
        }
        this.paranoidQuery(this.paranoid('attack'), `Really attack ${this.monName(mon)}?`, yes => {
          if (yes) this.timed(() => { heroAttack(this, mon); return true })
        })
        return false
      }
      Melee.setBhitpos(nx, ny)
      heroAttack(this, mon)
      return true
    }
    // worm_cross(): no squeezing diagonally between two segments of a worm
    const crossed = dx && dy ? Worm.wormCross(this, x, y, nx, ny) : null
    if (crossed) {
      this.pline(`${this.monName(crossed, true)} is in your way.`)
      return false
    }
    const loc = L.at(nx, ny)
    // a form that passes through walls (xorn) ignores rock and bars it may pass
    const phasing = this.hasIntrinsic('passes_walls') && !loc.nonpasswall && nx > 0 && nx < COLNO - 1 && ny > 0 && ny < ROWNO - 1
    if ((IS_ROCK(loc.typ) || loc.typ === Terrain.IRONBARS) && !phasing) {
      if (!running && loc.typ === Terrain.IRONBARS) this.pline('You cannot pass through the bars.')
      // hack.c test_move(): autodig with a wielded digging tool
      const wep = this.w.hero.inv.weapon
      if (loc.typ !== Terrain.IRONBARS && this.options.autodig && !running && wep && (wep.otyp === ObjectType.PICK_AXE || wep.otyp === ObjectType.DWARVISH_MATTOCK)) Tools.pickAxe2(this, wep, dx, dy, 0)
      return false
    }
    // diagonal squeezing between boulders or rock (test_move / cant_squeeze_thru)
    if (dx && dy) {
      const badRock = (bx: number, by: number) => L.isOk(bx, by) && (IS_ROCK(L.at(bx, by).typ) || !!L.boulderAt(bx, by))
      if (badRock(x, ny) && badRock(nx, y)) {
        if (Traps.Levitation(this) || (L.flags.sokoban && !L.flags.sokobanSolved)) {
          if (!running) this.pline('You cannot pass that way.')
          return false
        }
        if (h.inv.totalWeight() > 600) {
          if (!running) this.pline('You are carrying too much to get through.')
          return false
        }
      }
    }
    // a boulder in the way gets pushed
    if (L.boulderAt(nx, ny)) {
      if (running) return false
      if (Traps.moverock(this, dx, dy) < 0) return true
    }
    if (Steed.numberLeashed(this)) Steed.checkLeash(this, nx, ny)
    // water and lava: only step in on purpose
    if ((L.isPoolAt(nx, ny) || L.isLavaAt(nx, ny)) && !Traps.Levitation(this) && running) return false
    // known traps stop running
    const knownTrap = L.trapAt(nx, ny)
    if (running && knownTrap && knownTrap.tseen) return false
    if (loc.typ === Terrain.DOOR) {
      if (loc.door === DoorState.CLOSED || loc.door === DoorState.LOCKED) {
        if (running) return false
        if (dx && dy) {
          this.pline("You can't move diagonally into an intact doorway.")
          return false
        }
        // autoopen
        return Actions.doOpen(this, dx, dy)
      }
    }
    if (dx && dy && (L.isDoorBlockingDiagonal(nx, ny) || L.isDoorBlockingDiagonal(x, y))) {
      if (!running) this.pline(L.isDoorBlockingDiagonal(nx, ny) ? "You can't move diagonally into an intact doorway." : "You can't move diagonally out of an intact doorway.")
      return false
    }
    const cap = h.inv.capacity(this.carryStats())
    if (cap >= Encumbrance.OVERLOADED) {
      this.pline("You collapse under your load.")
      return false
    }
    // ball.c drag_ball(): punished, the ball comes along slowly
    const drag = h.punished ? Punish.dragBall(this, { x, y }, { x: nx, y: ny }) : 'ok'
    if (drag === 'stuck') return false
    h.player.position = { x: nx, y: ny }
    h.moved = true
    if (h.upolyd !== undefined) Poly.stopHiding(this)
    this.afterHeroMoved({ x, y })
    if (drag === 'drag') this.makeHelpless(2, 'dragging an iron ball', '')
    if (!running) this.describeFloor()
    this.spoteffects()
    if (!this.dead && sameLevel(L.id, this.w.uz) && (this.heroPos.x !== x || this.heroPos.y !== y)) Actions.autopickup(this)
    return true
  }

  /* ---------------- options ---------------- */

  /** change an option and remember it */
  setOption<K extends keyof GameOptions>(key: K, value: GameOptions[K]): void {
    const prev = this.options
    this.options = { ...this.options, [key]: value }
    saveOptions(this.options)
    this.optionsChanged(prev)
    this.emit()
  }

  /** options.c get_menu_coloring(): the last menucolor rule that matches a menu line */
  private menuColor(text: string): { color?: number; attr?: string } {
    if (!this.options.menucolors) return {}
    let found: { color?: number; attr?: string } = {}
    for (const rule of this.options.menuColorRules) {
      const p = parseMenuColor(rule)
      if (p && p.re.test(text)) found = { color: p.ca.color, attr: p.ca.attr }
    }
    return found
  }

  /** botl.c botl_score(): the score so far */
  botlScore(): number {
    const h = this.w.hero
    const gold = h.inv.getItems().filter(i => i.otyp === ObjectType.GOLD_PIECE).reduce((s, i) => s + i.quan, 0)
    let total = Math.max(0, gold - h.umoney0) + h.urexp + 50 * (h.deepest - 1)
    if (h.deepest > 20) total += 1000 * (h.deepest > 30 ? 10 : h.deepest - 20)
    return total
  }

  /** what changing an option does at once */
  private optionsChanged(prev: GameOptions): void {
    const o = this.options
    setSortFull(o.sortloot === 'full')
    if (prev.symset !== o.symset || prev.roguesymset !== o.roguesymset || prev.litCorridor !== o.litCorridor) this.refreshTerrainMemory()
  }

  /** options.c fruitadd() for the fruit option */
  fruitadd(name: string): void {
    fruitadd(name)
  }

  /** what an inventory object's right-click menu offers */
  private itemActions(o: ItemInstance): ItemAction[] {
    const inv = this.w.hero.inv
    const acts: ItemAction[] = []
    // equip / unequip: wield (w), wear (W) / take off (T), put on (P) / remove (R)
    if (inv.weapon === o) acts.push({ id: 'unwield', label: 'Unequip (unwield)' })
    else if (inv.swapWeapon === o) acts.push({ id: 'wield', label: 'Equip (swap to it)' }, { id: 'unready', label: 'Unequip (alternate weapon)' })
    else if (Actions.isWieldable(o)) acts.push({ id: 'wield', label: 'Equip (wield)' }, { id: 'ready', label: 'Ready as alternate weapon' })
    else if (objDef(o.otyp).objectClass === ObjectClass.ARMOR_CLASS) acts.push(inv.isWorn(o) ? { id: 'takeoff', label: 'Unequip (take off)' } : { id: 'wear', label: 'Equip (wear)' })
    else if (Actions.isAccessory(o)) acts.push(inv.isWorn(o) ? { id: 'remove', label: 'Unequip (remove)' } : { id: 'puton', label: 'Equip (put on)' })
    if (Actions.isEdible(this, o)) acts.push({ id: 'eat', label: 'Eat' })
    if (objDef(o.otyp).objectClass === ObjectClass.POTION_CLASS) acts.push({ id: 'quaff', label: 'Quaff' })
    acts.push({ id: 'drop', label: o.quan > 1 ? `Drop all ${o.quan}` : 'Drop' })
    // one of a stack (not of shop goods: the bill is for the whole stack)
    if (o.quan > 1 && !o.unpaid) acts.push({ id: 'dropone', label: 'Drop one' })
    return acts
  }

  /** the inventory's right-click menu: do this to these objects, as the key command would */
  inventoryAction(id: ItemAction['id'], oids: number[]): void {
    this.panelCommand(() => {
      const items = oids.map(oid => this.w.hero.inv.getItems().find(o => o.oid === oid)).filter((o): o is ItemInstance => !!o)
      if (!items.length) return
      const [o] = items
      switch (id) {
        case 'drop': return Actions.dropItems(this, items)
        case 'dropone': return Actions.dropItems(this, items, true)
        case 'wield': return Actions.wieldItem(this, o)
        case 'unwield': return Actions.wieldItem(this, null)
        case 'unready': return Actions.unreadyAlternate(this)
        case 'ready': return Actions.readyAlternate(this, o)
        case 'wear': return Actions.wearItem(this, o)
        case 'takeoff': return Actions.takeOffItem(this, o)
        case 'puton': return Actions.putOnItem(this, o)
        case 'remove': return Actions.removeAccessory(this, o)
        case 'eat': return Actions.eatItem(this, o)
        case 'quaff': return Actions.quaffItem(this, o)
      }
    })
  }

  /** the command bar under the map: run a command, as its key used to */
  runCommand(id: CommandId): void {
    this.panelCommand(() => {
      switch (id) {
        // "rest one move" (formerly .)
        case 'rest': return this.repeat(1, 'waiting', () => true)
        // "search" (formerly s): the squares around for hidden doors, passages, traps and monsters
        case 'search': return this.repeat(1, 'searching', () => {
          Actions.dosearch(this)
          return true
        })
        // "pick up" (formerly ,): one thing at once, or a menu of what is here
        case 'pickup': return Actions.doPickup(this)
        // "look here" (formerly :)
        case 'look': return Actions.doLook(this)
        // "go up / down" (formerly < and >): whichever way the stairs or ladder here go
        case 'stairs': return this.doStairs()
        // "pay a shopkeeper" (formerly p)
        case 'pay': return this.timed(() => Shops.dopay(this))
        // "two-weapon on/off" (formerly X)
        case 'twoweapon': return this.timedIf(() => TwoWeapon.dotwoweapon(this))
        // formerly e, q, r, z, Z, t, f, Q, o, c, F and ^
        case 'eat': return Actions.doEat(this)
        case 'quaff': return Actions.doQuaff(this)
        case 'read': return Actions.doRead(this)
        case 'zap': return Actions.doZap(this)
        case 'cast': return docast(this)
        case 'throw': return Actions.doThrow(this)
        case 'fire': return Actions.doFire(this, 0)
        case 'quiver': return Actions.dowieldquiver(this)
        // "open / close a door" (formerly o and c): an open door is closed, any other is opened
        case 'door': return this.getdir('In what direction?', (dx, dy) => this.timedIf(() => {
          const { x, y } = this.heroPos
          const loc = this.level.isOk(x + dx, y + dy) ? this.level.at(x + dx, y + dy) : undefined
          return loc?.typ === Terrain.DOOR && loc.door === DoorState.ISOPEN ? Actions.doClose(this, dx, dy) : Actions.doOpen(this, dx, dy)
        }))
        case 'fight': return this.getdir('In what direction?', (dx, dy) => this.fightDir(dx, dy))
        case 'idtrap': return Traps.doidtrap(this)
        // "what is that on the map" (formerly ;)
        case 'whatis': return Look.doquickwhatis(this)
      }
    })
  }

  /** a command from a panel rather than a key: as handleKey() would run it, when nothing else is under way */
  private panelCommand(run: () => void): void {
    if (this.phase !== 'playing' || !this.w || this.dead) return
    this.messages = []
    this.detectingMonsters = false
    this.effects = []
    if (this.mode.kind !== 'normal' || this.overlay) this.pline('Finish the current command first.')
    else {
      try {
        run()
      } catch (err) {
        console.error(err)
        this.pline(`[engine error: ${(err as Error).message}]`)
      }
    }
    this.emit()
  }

  /** the title bar menu's Save (dosave), when no command is under way */
  requestSave(): void {
    if (this.phase !== 'playing' || !this.w || this.dead) return
    this.messages = []
    if (this.mode.kind !== 'normal' || this.overlay) this.pline('Finish the current command first.')
    else this.yn('Really save?', c => { if (c === 'y') void this.saveAndExit() })
    this.emit()
  }

  /**
   * options.c doset() for the options panel: set a compound option typed
   * as text.  Returns why the value was refused, or null when it was set.
   */
  setOptionText(key: 'pickupTypes' | 'fruit' | 'dogname' | 'catname' | 'horsename' | 'disclose' | 'statushilites' | 'menuColorRules' | 'hiliteStatus', raw: string): string | null {
    const t = raw.trim()
    switch (key) {
      case 'pickupTypes': {
        const types = t === 'all' || t === '' ? '' : [...new Set(t.split('').filter(ch => PICKUP_CLASSES.some(p => p[0] === ch)))].join('')
        this.setOption('pickupTypes', types)
        return null
      }
      case 'fruit':
        if (!t) return 'Name a fruit.'
        this.setOption('fruit', t.slice(0, 31))
        this.fruitadd(t.slice(0, 31))
        return null
      case 'dogname': case 'catname': case 'horsename':
        this.setOption(key, t.slice(0, 62))
        return null
      case 'disclose':
        if (!/^([ynq+\-?#]?[iavgco]\s*)*$/i.test(t)) return 'Unknown disclose value.'
        this.setOption('disclose', t)
        return null
      case 'statushilites': {
        const n = parseInt(t, 10)
        if (isNaN(n) || n < 0) return 'Give a number of turns (0 = off).'
        this.setOption('statushilites', n)
        return null
      }
      case 'menuColorRules':
        if (!parseMenuColor(t)) return 'Bad menucolor rule.'
        this.setOption('menuColorRules', [...this.options.menuColorRules, t])
        return null
      case 'hiliteStatus':
        if (!parseStatusHilite(t)) return 'Bad hilite_status rule.'
        this.setOption('hiliteStatus', [...this.options.hiliteStatus, t])
        return null
    }
  }

  /** allmain.c: the legacy introduction (com_pager(1)) for a new game */
  showIntro(): void {
    if (!this.options.legacy || !this.w) return
    Quest.comPager(this, 1)
    this.emit()
  }

  /* ---------------- mouse and touch ---------------- */

  /**
   * A click or tap on the map square x,y: it picks a position or a
   * direction when one is being asked for; otherwise the hero moves there
   * (one step if adjacent, travel if further) or, on the hero, searches.
   */
  clickMap(x: number, y: number): void {
    if (this.phase !== 'playing' || !this.w) return
    if (this.mode.kind === 'getpos') return this.pickPosition({ x, y })
    if (this.overlay) {
      this.dismissOverlay()
      this.emit()
      return
    }
    const dx = Math.sign(x - this.heroPos.x)
    const dy = Math.sign(y - this.heroPos.y)
    const adjacent = Math.max(Math.abs(x - this.heroPos.x), Math.abs(y - this.heroPos.y)) <= 1
    if (this.mode.kind === 'getdir') {
      const key = Object.entries(DIRS).find(([k, d]) => k.length === 1 && d[0] === dx && d[1] === dy)?.[0] ?? '.'
      return this.handleKey({ key })
    }
    if (this.mode.kind !== 'normal') return
    // a click on the hero searches (the command bar's Search)
    if (!dx && !dy) return this.runCommand('search')
    this.messages = []
    if (adjacent) this.timed(() => this.domove(dx, dy, false))
    else this.travel(x, y)
    this.emit()
  }

  /**
   * hack.c findtravelpath(): the first step on the shortest known path to
   * x,y; if there is none, toward the reachable square closest to it (guess)
   */
  private travelStep(tx: number, ty: number): [number, number] | null {
    const L = this.level
    const start = this.heroPos
    const key = (x: number, y: number) => y * COLNO + x
    const first = new Map<number, [number, number]>()
    const queue: Point[] = [{ ...start }]
    first.set(key(start.x, start.y), [0, 0])
    const d2 = (x: number, y: number) => (x - tx) ** 2 + (y - ty) ** 2
    let best: Point | null = null
    while (queue.length) {
      const p = queue.shift()!
      for (let ddx = -1; ddx <= 1; ddx++) for (let ddy = -1; ddy <= 1; ddy++) {
        if (!ddx && !ddy) continue
        const nx = p.x + ddx, ny = p.y + ddy
        if (!L.isOk(nx, ny) || first.has(key(nx, ny))) continue
        if (ddx && ddy && (L.isDoorBlockingDiagonal(p.x, p.y) || L.isDoorBlockingDiagonal(nx, ny))) continue
        const loc = L.at(nx, ny)
        const isTarget = nx === tx && ny === ty
        if (!isTarget) {
          if (!loc.seenOnce || !L.isPassable(nx, ny) || L.boulderAt(nx, ny)) continue
          if (loc.typ === Terrain.DOOR && (loc.door === DoorState.CLOSED || loc.door === DoorState.LOCKED)) continue
          const trap = L.trapAt(nx, ny)
          if (trap && trap.tseen) continue
          if ((L.isPoolAt(nx, ny) || L.isLavaAt(nx, ny)) && !Traps.Levitation(this)) continue
        }
        const step = p.x === start.x && p.y === start.y ? [ddx, ddy] as [number, number] : first.get(key(p.x, p.y))!
        if (isTarget) return step
        first.set(key(nx, ny), step)
        if (!best || d2(nx, ny) < d2(best.x, best.y)) best = { x: nx, y: ny }
        queue.push({ x: nx, y: ny })
      }
    }
    if (best && d2(best.x, best.y) < d2(start.x, start.y)) return first.get(key(best.x, best.y)) ?? null
    return null
  }

  /** the _ travel command: walk to x,y, stopping when something interesting happens */
  travel(tx: number, ty: number): void {
    const startHp = this.w.hero.player.hitPoints
    for (let steps = 0; steps < 200 && !this.dead && this.mode.kind === 'normal'; steps++) {
      if (this.heroPos.x === tx && this.heroPos.y === ty) break
      const step = this.travelStep(tx, ty)
      if (!step) break
      const before = { ...this.heroPos }
      const z = this.z
      const moved = this.domove(step[0], step[1], true)
      if (!moved) break
      this.endHeroTurn()
      if (this.z !== z || (this.heroPos.x === before.x && this.heroPos.y === before.y)) break
      if (this.w.hero.player.hitPoints < startHp || this.monsterNearby()) break
      if (steps > 0 && this.lookaroundStop(step[0], step[1]) && this.level.objectsAt(this.heroPos.x, this.heroPos.y).length) break
    }
  }

  /** Hallucination (and not resisting it) */
  hallucinating(): boolean {
    return (this.w.hero.timeouts.hallu ?? 0) > 0 && !this.hasIntrinsic('halluc_resistance')
  }

  /** potion.c make_hallucinated() */
  makeHallucinated(turns: number, talk: boolean): void {
    const t = this.w.hero.timeouts
    const was = this.hallucinating()
    t.hallu = Math.max(0, turns)
    const now = this.hallucinating()
    if (talk && was !== now) {
      const verb = this.heroBlind() ? 'feels' : 'looks'
      this.pline(now ? `Oh wow!  Everything ${verb} so cosmic!` : `Everything ${verb} SO boring now.`)
    }
    this.updateVision()
  }

  /** timeout.c make_vomiting() */
  makeVomiting(turns: number): void {
    this.w.hero.timeouts.vomiting = Math.max(0, turns)
  }

  /** timeout.c vomiting_dialogue(): the countdown to throwing up */
  private vomitingDialogue(): void {
    const h = this.w.hero
    const t = h.timeouts
    const v = (t.vomiting ?? 0) - 1
    const form = this.heroForm()
    const cantvomit = !!form && (form.symbol === 'r' || ['rock mole', 'woodchuck'].includes(form.name))
    let txt: string | null = null
    switch (v) {
      case 14: txt = 'are feeling mildly nauseated.'; break
      case 11: txt = 'feel slightly confused.'; break
      case 6:
        t.stun += this.rng.dice(2, 4)
        this.stopOccupation()
        t.confusion += this.rng.dice(2, 4)
        break
      case 9: t.confusion += this.rng.dice(2, 4); break
      case 8: txt = "can't seem to think straight."; break
      case 5: txt = 'feel incredibly sick.'; break
      case 2: txt = cantvomit ? 'gag uncontrollably.' : this.hallucinating() ? 'are about to hurl!' : 'are about to vomit.'; break
      case 0:
        this.stopOccupation()
        if (!cantvomit) {
          h.hunger -= 20
          this.vomit()
        }
        break
    }
    if (txt) this.pline(`You ${txt}`)
  }

  /** eat.c vomit() */
  vomit(): void {
    const h = this.w.hero
    const form = this.heroForm()
    if (form && (form.symbol === 'r' || ['rock mole', 'woodchuck'].includes(form.name))) {
      this.pline('Your jaw gapes convulsively.')
    } else {
      // vomiting cures food poisoning
      if (h.timeouts.sick && h.timeouts.sickVomitable) {
        h.timeouts.sick = 0
        h.timeouts.sickVomitable = false
        this.pline('What a relief!')
      }
      if (h.uhs >= HungerState.FAINTING) this.pline('Your stomach heaves convulsively!')
    }
    this.makeHelpless(2, 'vomiting', 'You can move again.')
  }

  /** ball.c unpunish() */
  unpunish(): void {
    Punish.unpunish(this)
  }

  /** hack.c spoteffects(): what happens where the hero now stands */
  spoteffects(arriving = false): void {
    if (this.dead) return
    const L = this.level
    const { x, y } = this.heroPos
    if (!L.isPoolAt(x, y)) this.w.hero.uinwater = false
    if (!Traps.Levitation(this) && !this.hasIntrinsic('flying')) {
      if (L.isPoolAt(x, y) && !this.hasIntrinsic('water_walking')) {
        if (this.hasIntrinsic('swimming') || this.hasIntrinsic('amphibious')) {
          if (!this.w.hero.uinwater) this.pline('You fall into the water.')
          this.w.hero.uinwater = true
          return
        }
        Traps.drown(this)
        return
      }
      if (L.isLavaAt(x, y)) {
        Traps.lavaEffects(this)
        return
      }
    }
    Endgame.invocationMessage(this)
    const trap = L.trapAt(x, y)
    if (trap && !arriving) Traps.dotrap(this, trap)
    else if (trap && arriving && (isHole(trap.ttyp) || trap.ttyp === TrapType.MAGIC_PORTAL)) {
      // arriving on a hole doesn't make you fall again
    }
  }

  private fightDir(dx: number, dy: number): void {
    const { x, y } = this.heroPos
    const mon = monsterManager.getMonsterAt(x + dx, y + dy, this.z)
    if (!mon) {
      this.pline('You harmlessly attack thin air.')
      this.endHeroTurn()
      return
    }
    Melee.setBhitpos(x + dx, y + dy)
    this.timed(() => { heroAttack(this, mon); return true })
  }

  /** Called after the hero changes position */
  afterHeroMoved(from: Point | null = null): void {
    if (this.w.hero.usteed) Steed.moveSteedWithHero(this)
    const p = this.heroPos
    this.w.track.unshift({ ...p })
    if (this.w.track.length > UTSZ) this.w.track.pop()
    this.updateVision()
    if (from) Shops.checkSpecialRoom(this, from)
  }

  /** look_here() summary after stepping somewhere */
  describeFloor(): void {
    const L = this.level
    const { x, y } = this.heroPos
    const objs = L.objectsAt(x, y)
    const loc = L.at(x, y)
    const typ = loc.typ
    const feature = this.dfeatureAt(x, y)
    if (feature) this.pline(`There is ${feature} here.`)
    const engr = L.engravings.get(`${x},${y}`)
    if (engr && !Traps.Levitation(this) && this.w.hero.timeouts.blind === 0) {
      const how = engr.type === 'headstone' ? 'You read: ' : ''
      if (engr.type === 'headstone') this.pline(`${how}"${engr.text}".`)
      else {
        const where = engr.type === 'dust' ? 'written here in the dust' : engr.type === 'burn' ? 'burned into the floor here'
          : engr.type === 'engrave' ? 'engraved here on the floor' : engr.type === 'blood' ? 'scrawled here in blood' : 'graffiti on the floor here'
        this.pline(`${engr.type === 'mark' ? 'There\x27s some' : 'Something is'} ${where}.`)
        this.pline(`You read: "${engr.text}".`)
      }
      engr.read = true
    }
    void typ
    const name = (o: ItemInstance) => this.itemName(o) + Shops.floorPriceTag(this, o, x, y)
    if (objs.length === 1) this.pline(`You see here ${name(objs[0])}.`)
    else if (objs.length > 1 && objs.length <= 3) {
      this.pline(`Things that are here: ${[...objs].reverse().map(name).join(', ')}.`)
    } else if (objs.length > 3) this.pline('There are several objects here.')
  }

  /** do_screen_description/dfeature_at(): "a staircase down", "an altar to Mitra (lawful)" ... */
  dfeatureAt(x: number, y: number): string | null {
    const L = this.level
    const loc = L.at(x, y)
    const trap = L.trapAt(x, y)
    switch (loc.typ) {
      case Terrain.UPSTAIR: return L.sstairs && L.sstairs.x === x && L.sstairs.y === y && !L.sstairs.to ? 'a staircase up' : 'a staircase up'
      case Terrain.DNSTAIR: return 'a staircase down'
      case Terrain.FOUNTAIN: return 'a fountain'
      case Terrain.SINK: return 'a sink'
      case Terrain.THRONE: return 'an opulent throne'
      case Terrain.GRAVE: return 'a grave'
      case Terrain.TREE: return 'a tree'
      case Terrain.ICE: return 'ice'
      case Terrain.IRONBARS: return 'a set of iron bars'
      case Terrain.ALTAR: {
        const al = loc.altarAlign ?? 0
        const god = al === A_NONE ? 'Moloch' : alignGodName(this, al)
        const align = al === A_NONE ? 'unaligned' : al > 0 ? 'lawful' : al < 0 ? 'chaotic' : 'neutral'
        return `${loc.shrine ? 'an altar' : 'an altar'} to ${god} (${align})`
      }
    }
    if (trap && trap.tseen) return `${/^[aeiou]/.test(TRAP_DEFS[trap.ttyp].name) ? 'an' : 'a'} ${TRAP_DEFS[trap.ttyp].name}`
    return null
  }

  /** climb the stairs up from where the hero stands (the cursed potion of levitation) */
  climbUp(): void {
    this.doUp()
  }

  /**
   * the command bar's Go up / down: no square has both, so up on up stairs or
   * an up ladder, otherwise down (stairs, ladder, a known hole, trap door or
   * pit). Levitation you control comes first: the first press brings you down
   * (even on up stairs), a second press then climbs.
   */
  private doStairs(): void {
    const L = this.level
    const h = this.w.hero
    const { x, y } = this.heroPos
    const controlled = Traps.Levitation(this) && (!!h.levitationSpecial ||
      h.inv.getItems().some(o => o.invoked && o.oartifact && Arti.ARTIFACTS[o.oartifact].inv === 'levitation'))
    if (controlled) return this.doDown()
    const here = (p?: { x: number; y: number } | null) => !!p && p.x === x && p.y === y
    const up = (here(L.sstairs) && L.sstairs!.up) || here(L.upstair) || L.at(x, y).typ === Terrain.UPLADDER
    if (up) return this.doUp()
    const down = (here(L.sstairs) && !L.sstairs!.up) || here(L.dnstair) || L.at(x, y).typ === Terrain.DNLADDER
    const trap = L.trapAt(x, y)
    if (!down && !Traps.Levitation(this) && !(trap && trap.tseen && (isHole(trap.ttyp) || isPit(trap.ttyp)))) {
      return this.pline('There are no stairs or ladder here.')
    }
    this.doDown()
  }

  private doUp(): void {
    const L = this.level
    const h = this.w.hero
    const { x, y } = this.heroPos
    const onSstairs = !!L.sstairs && L.sstairs.x === x && L.sstairs.y === y && L.sstairs.up
    const onUp = !!L.upstair && L.upstair.x === x && L.upstair.y === y
    const onLadder = L.at(x, y).typ === Terrain.UPLADDER
    if (!onSstairs && !onUp && !onLadder) {
      this.pline("You can't go up here.")
      return
    }
    if (h.utrap) {
      this.pline(`You are ${h.utraptype === 'pit' ? 'still in a pit' : h.utraptype === 'web' ? 'stuck in the web' : 'caught in a bear trap'}.`)
      return
    }
    if (h.inv.capacity(this.carryStats()) > Encumbrance.SLT_ENCUMBER) {
      this.pline(`Your load is too heavy to climb the ${onLadder ? 'ladder' : 'stairs'}.`)
      return
    }
    if (onLadder) {
      this.changeLevel({ dnum: L.id.dnum, dlevel: L.id.dlevel - 1 }, 'dnladder', this.upMessage('ladder'))
      return
    }
    if (onSstairs) {
      const to = L.sstairs!.to
      if (!to) {
        this.yn('Beware, there will be no return!  Still climb?', c => {
          if (c !== 'y') return
          if (Endgame.haveAmulet(this)) this.changeLevel(Endgame.EARTH, 'random')
          else this.done('escaped', 'escaped the dungeon')
        })
        return
      }
      this.changeLevel(to, 'branch')
      return
    }
    this.changeLevel({ dnum: L.id.dnum, dlevel: L.id.dlevel - 1 }, 'down', this.upMessage('stairs'))
  }

  /** do.c goto_level(): "You climb up the stairs." (verbose, or with great effort) */
  private upMessage(what: 'stairs' | 'ladder'): string | undefined {
    const great = this.w.hero.inv.capacity(this.carryStats()) === Encumbrance.SLT_ENCUMBER && !this.hasIntrinsic('flying') && !Traps.Levitation(this)
    if (!this.options.verbose && !great) return undefined
    return `${great ? 'With great effort, you' : 'You'} ${Traps.Levitation(this) ? 'float' : this.hasIntrinsic('flying') ? 'fly' : 'climb'} up the ${what}.`
  }

  private doDown(): void {
    const L = this.level
    const h = this.w.hero
    const { x, y } = this.heroPos
    const onSstairs = !!L.sstairs && L.sstairs.x === x && L.sstairs.y === y && !L.sstairs.up
    const onDown = !!L.dnstair && L.dnstair.x === x && L.dnstair.y === y
    const onLadder = L.at(x, y).typ === Terrain.DNLADDER
    const trap = L.trapAt(x, y)
    if (Traps.Levitation(this)) {
      // do.c dodown(): controlled levitation can be ended at will
      const invoked = h.inv.getItems().find(o => o.invoked && o.oartifact && Arti.ARTIFACTS[o.oartifact].inv === 'levitation')
      if (h.levitationSpecial || invoked) {
        if (invoked) invoked.invoked = false
        h.timeouts.levitation = 0
        h.levitationSpecial = false
        if (!Traps.Levitation(this)) {
          Traps.floatDown(this)
          this.endHeroTurn()
          return
        }
      }
      this.pline(onSstairs || onDown ? 'You are floating high above the stairs.' : 'You are floating high above the floor.')
      return
    }
    if (onLadder && !h.utrap) {
      this.changeLevel({ dnum: L.id.dnum, dlevel: L.id.dlevel + 1 }, 'upladder', this.options.verbose ? (this.hasIntrinsic('flying') ? 'You fly down along the ladder.' : 'You climb down the ladder.') : undefined)
      return
    }
    if (!onSstairs && !onDown) {
      if (trap && trap.tseen && (isHole(trap.ttyp) || isPit(trap.ttyp))) {
        if (isPit(trap.ttyp) && h.utrap && h.utraptype === 'pit') {
          this.pline('You are already in the pit.')
          return
        }
        this.timed(() => {
          if (isHole(trap.ttyp)) Traps.fallThrough(this, true, true)
          else Traps.dotrap(this, trap, { plunged: true, force: true })
          return true
        })
        return
      }
      this.pline("You can't go down here.")
      return
    }
    if (h.utrap) {
      this.pline(`You are ${h.utraptype === 'pit' ? 'in a pit' : h.utraptype === 'web' ? 'stuck in a web' : 'caught in a bear trap'}, and cannot go down.`)
      return
    }
    if (onSstairs) {
      this.changeLevel(L.sstairs!.to!, 'branch')
      return
    }
    this.changeLevel({ dnum: L.id.dnum, dlevel: L.id.dlevel + 1 }, 'up', this.options.verbose && this.hasIntrinsic('flying') ? 'You fly down the stairs.' : undefined)
  }

  private changeLevel(id: LevelId, arriveOn: Arrival, msg?: string): void {
    if (Quest.blocksDescent(this, id)) return
    if (arriveOn !== 'portal') {
      const forced = Endgame.mysteriousForce(this, id)
      if (forced) {
        if (sameLevel(forced, this.w.uz)) {
          this.teleportHero()
          return
        }
        id = forced
        arriveOn = 'random'
      }
    }
    this.portalFrom = { ...this.w.uz }
    Shops.heroLeavingLevel(this)
    // adjacent monsters may follow (keepdogs): pets and stalkers
    const followers: GameMonster[] = []
    for (const mon of monsterManager.getMonstersOnLevel(this.z)) {
      const near = Math.max(Math.abs(mon.position.x - this.heroPos.x), Math.abs(mon.position.y - this.heroPos.y)) <= 1
      if (!near || mon.mtrapped || mon.msessile || mon.aiState === MonsterAIState.SLEEPING || (mon.frozenTimer ?? 0) > 0) continue
      const pet = !!mon.mtame
      const stalker = (mon.monsterClass.flags2 & MonsterFlags2.M2_STALK) !== 0 && mon.disposition === MonsterDisposition.HOSTILE
      const shk = !!mon.isshk?.following
      if (mon.ridden) continue
      if (pet || stalker || shk) followers.push(mon)
    }
    const steed = Steed.steedOf(this)
    for (const mon of monsterManager.getMonstersOnLevel(this.z)) {
      if (mon.mleashed && !followers.includes(mon)) {
        this.pline(`${this.monName(mon, true)}'s leash goes slack.`)
        Steed.mUnleash(this, mon, false)
      }
    }
    if (sameLevel(id, this.w.uz)) return
    // going down stairs while punished, the ball drags the hero; it comes along
    if (this.w.hero.punished && arriveOn === 'up' && id.dnum === this.w.uz.dnum && id.dlevel > this.w.uz.dlevel) Punish.dragDown(this)
    const ball = Punish.findBall(this)
    const oldLevel = this.level
    this.goToLevel(id, arriveOn)
    Punish.placebc(this, ball, oldLevel)
    if (steed) monsterManager.moveMonster(steed.id, { x: this.heroPos.x, y: this.heroPos.y, z: this.z })
    for (const mon of followers) {
      const spot = this.nearbyFree(this.heroPos)
      if (spot) monsterManager.moveMonster(mon.id, { x: spot.x, y: spot.y, z: this.z })
    }
    if (msg) this.pline(msg)
    this.afterHeroMoved()
    this.arrivalMessages()
    this.describeFloor()
    this.spoteffects(true)
    this.endHeroTurn()
  }

  /** messages on first arriving somewhere special */
  private arrivalMessages(): void {
    const L = this.level
    const h = this.w.hero
    // do.c goto_level(): arriving in Gehennom
    if (inHell(this.w.dungeon, L.id)) {
      if (isValley(this.w.dungeon, L.id) && !L.flags.visitedBefore) {
        this.pline('You arrive at the Valley of the Dead...')
        this.pline('The odor of burnt flesh and decay pervades the air.')
        this.pline('You hear groans and moans everywhere.')
      } else if (!L.flags.visitedBefore || !h.gehennomEntered) this.pline('It is hot here.  You smell smoke...')
      h.gehennomEntered = true
    }
    if (L.special === 'knox' && !L.flags.visitedBefore) {
      this.pline('You penetrated a high security area!')
      this.pline('An alarm sounds!')
      for (const m of monsterManager.getMonstersOnLevel(this.z)) if (m.aiState === MonsterAIState.SLEEPING) m.aiState = MonsterAIState.HUNTING
    }
    // do.c goto_level()
    if (L.flags.rogue && !L.flags.visitedBefore) this.pline('You enter what seems to be an older, more primitive world.')
    // the quest's arrival messages and the leader's call
    Quest.onArrival(this, this.portalFrom)
    // sp_lev.c deliver_splev_message(): a special level's own arrival message
    if (!L.flags.visitedBefore) for (const m of L.flags.messages ?? []) this.pline(Quest.convertLine(this, m))
    if (!L.flags.visitedBefore && L.special === 'astral') Endgame.finalLevel(this)
    L.flags.visitedBefore = true
    Shops.checkSpecialRoom(this, null)
  }

  /** do.c schedule_goto(): change levels once the current action is over */
  scheduleGoto(id: LevelId, arrive: Arrival, msg?: string): void {
    this.pendingGoto = { id, arrive, msg }
  }

  private runPendingGoto(): void {
    const p = this.pendingGoto
    if (!p || this.dead) return
    this.pendingGoto = null
    this.changeLevel(p.id, p.arrive, p.msg)
  }

  nearbyFree(p: Point): Point | null {
    const L = this.level
    for (let r = 1; r < 4; r++)
      for (let dx = -r; dx <= r; dx++)
        for (let dy = -r; dy <= r; dy++) {
          const x = p.x + dx, y = p.y + dy
          if (L.isPassable(x, y) && !L.boulderAt(x, y) && !IS_POOL(L.at(x, y).typ) && !IS_LAVA(L.at(x, y).typ) && !monsterManager.getMonsterAt(x, y, L.key) && !(x === this.heroPos.x && y === this.heroPos.y)) return { x, y }
        }
    return null
  }

  /* ---------------- time ---------------- */

  /** The hero used up an action: let the world catch up (moveloop) */
  endHeroTurn(): void {
    if (this.dead) return
    if (this.pendingGoto) this.runPendingGoto()
    if (this.dead) return
    const h = this.w.hero
    h.movement -= NORMAL_SPEED
    let safety = 10000
    do {
      if (this.dead) return
      let monscanmove: boolean
      do {
        monscanmove = this.movemon()
        if (this.dead) return
        if (h.movement >= NORMAL_SPEED) break
      } while (monscanmove)
      if (!monscanmove && h.movement < NORMAL_SPEED) this.newTurn()
      if (this.dead) return
      // a helpless hero loses the turn
      if (h.movement >= NORMAL_SPEED && h.helpless > 0) {
        h.movement -= NORMAL_SPEED
        if (--h.helpless === 0) {
          if (h.wakeMessage !== '') this.pline(h.wakeMessage ?? 'You can move again.')
          h.helplessReason = ''
          if (h.afternmv === 'prayer') {
            h.afternmv = undefined
            Pray.prayerDone(this)
          } else if (h.afternmv === 'stealarm') {
            h.afternmv = undefined
            Steal.stealarm(this)
          }
        }
      }
      if (this.pendingGoto) this.runPendingGoto()
    } while ((h.movement < NORMAL_SPEED || h.helpless > 0) && safety-- > 0)
    h.moved = false
    this.updateVision()
    // ask about anything dropped for sale in a shop
    Shops.processPendingSales(this)
  }

  /** mon.c movemon() */
  private movemon(): boolean {
    let somebodyCanMove = false
    const ctx = this.monsterTurnContext()
    const z = this.z
    const conflict = this.hasIntrinsic('conflict')
    for (const mon of monsterManager.getMonstersOnLevel(z)) {
      if (this.dead || this.pendingGoto) break
      // a vault guard parked at <0,0> until its corridor can be removed
      if (mon.isgd && !mon.position.x) {
        if (this.w.turn > (mon.mlstmv ?? 0)) {
          Vault.gdMove(this, mon)
          mon.mlstmv = this.w.turn
        }
        continue
      }
      if (mon.currentHP <= 0 || mon.position.z !== z) continue
      if (mon.ridden) {
        // the steed doesn't move on its own, but it eats
        if (mon.movePoints >= NORMAL_SPEED) Pets.steedMove(this, mon)
        mon.movePoints = 0
        continue
      }
      if (mon.movePoints < NORMAL_SPEED) continue
      mon.movePoints -= NORMAL_SPEED
      if (mon.movePoints >= NORMAL_SPEED) somebodyCanMove = true
      ctx.hero = this.heroPos
      if (mon.meating) {
        mon.meating--
        continue
      }
      // mon.c movemon(): conflict makes monsters near the hero fight whatever is next to them
      if (conflict && mon.aiState !== MonsterAIState.SLEEPING && !(mon.frozenTimer ?? 0) && !Endgame.isWizard(mon) &&
        this.clearPath(mon.position.x, mon.position.y, this.heroPos.x, this.heroPos.y) &&
        (mon.position.x - this.heroPos.x) ** 2 + (mon.position.y - this.heroPos.y) ** 2 <= 64 && !this.resistRing(mon)) {
        mon.conflictTurn = this.w.turn
        if (this.fightm(mon)) continue
      }
      // shopkeepers, priests and pets have their own movement rules
      if (mon.aiState !== MonsterAIState.SLEEPING && !(mon.frozenTimer ?? 0) && mon.conflictTurn !== this.w.turn) {
        if (mon.isshk && Shops.shkMove(this, mon)) continue
        if (mon.ispriest && priMove(this, mon)) continue
        if (mon.mtame && this.petMove(mon)) continue
        if (mon.isgd) {
          const r = Vault.gdMove(this, mon)
          if (r !== -1) continue
        }
        if (this.w.hero.uswallow && this.w.hero.ustuck === mon.id) {
          mattacku(this, mon)
          continue
        }
        // the watch will look around and see if you are up to no good
        if (Watch.isWatch(mon)) Watch.watchOnDuty(this, mon)
      }
      dochug(ctx, mon)
    }
    return somebodyCanMove
  }

  /** zap.c resist(mon, RING_CLASS): does the monster shrug off a ring's magic (conflict)? */
  resistRing(mon: GameMonster): boolean {
    const dlev = Math.max(1, Math.min(50, mon.level))
    return this.rng.rn2(100 + 5 - dlev) < mon.monsterClass.magicResistance
  }

  /** mon.c fightm(): under conflict, attack a monster next to it; true if it did */
  private fightm(mon: GameMonster): boolean {
    const { x, y } = mon.position
    const target = monsterManager.getMonstersOnLevel(this.z).find(m => m !== mon && m.currentHP > 0 && !m.ridden &&
      Math.max(Math.abs(m.position.x - x), Math.abs(m.position.y - y)) === 1)
    if (!target) return false
    // a monster holding the hero may let go to fight
    const h = this.w.hero
    if (!h.uswallow && h.ustuck === mon.id) {
      if (this.rng.rn2(4)) return false
      this.pline(`${this.monName(mon, true)} releases you!`)
      h.ustuck = undefined
    }
    const r = MonFight.mattackm(this, mon, target)
    if (r & MonFight.MM_AGR_DIED) return true
    if (h.uswallow && h.ustuck === mon.id) return false
    // the attacked monster may hit back
    if ((r & MonFight.MM_HIT) && !(r & MonFight.MM_DEF_DIED) && this.rng.rn2(4) && target.movePoints >= NORMAL_SPEED) {
      target.movePoints -= NORMAL_SPEED
      MonFight.mattackm(this, target, mon)
    }
    return (r & MonFight.MM_HIT) !== 0
    return true
  }

  /** pets (dog_move); returns true if the pet acted */
  petMove(mon: GameMonster): boolean {
    return Pets.dogMove(this, mon)
  }

  private monsterTurnContext(): MonsterTurnContext {
    const L = this.level
    return {
      rng: this.rng,
      level: L,
      hero: this.heroPos,
      heroStealthy: this.hasIntrinsic('stealth'),
      heroInvisible: this.hasIntrinsic('invisible'),
      heroAggravates: this.hasIntrinsic('aggravate_monster'),
      turn: this.w.turn,
      track: this.w.track,
      monsterAt: (x, y) => monsterManager.getMonsterAt(x, y, L.key),
      moveMonster: (mon, x, y) => {
        const { x: ox, y: oy } = mon.position
        monsterManager.moveMonster(mon.id, { x, y, z: L.key })
        // place a segment at the old position
        if (mon.wsegs) Worm.wormMove(this, mon, ox, oy)
        this.monsterMoved(mon)
      },
      wormHitu: mon => Worm.wormhitu(this, mon, m => mattacku(this, m)),
      afterMove: mon => MonEat.afterMonsterMove(this, mon),
      mintrap: mon => Traps.mintrap(this, mon),
      avoidsTrap: (mon, t) => Traps.monsterAvoidsTrap(mon, t, !!L.flags.sokoban && !L.flags.sokobanSolved),
      // mfndpos(): purple worms go for shriekers (mm_aggression); the Riders push others aside
      monsterInteraction: (mon, other) => {
        if (other === mon || other.ridden) return null
        if (mon.monsterClass.name === 'purple worm' && other.monsterClass.name === 'shrieker') return 'attack'
        return MonFight.mmDisplacement(mon, other) ? 'displace' : null
      },
      fightMonster: (mon, other) => {
        const r = MonFight.mattackm(this, mon, other)
        if (r & MonFight.MM_AGR_DIED) return 2
        if ((r & MonFight.MM_HIT) && !(r & MonFight.MM_DEF_DIED) && this.rng.rn2(4) && other.movePoints >= NORMAL_SPEED) {
          other.movePoints -= NORMAL_SPEED
          if (MonFight.mattackm(this, other, mon) & MonFight.MM_DEF_DIED) return 2
        }
        return 0
      },
      displaceMonster: (mon, other) => {
        const r = MonFight.mdisplacem(this, mon, other, false)
        return r & (MonFight.MM_AGR_DIED | MonFight.MM_DEF_DIED) ? 'died' : r & MonFight.MM_HIT ? 'moved' : 'failed'
      },
      rangedAttack: mon => MonsterRanged.rangedAttack(this, mon),
      useItem: mon => MonsterRanged.monsterUsesItem(this, mon),
      attackHero: mon => (MonsterRanged.meleeOffensiveItem(this, mon) ? mon.currentHP <= 0 : mattacku(this, mon)),
      doorOpened: (mon, x, y, how) => {
        // monmove.c: the door messages are all verbose ones
        if (!this.options.verbose) return
        const seen = this.vision.canSee(x, y)
        if (how === 'unlock') {
          if (seen && this.canSeeMonster(mon)) this.pline(`${this.monName(mon, true)} unlocks and opens a door.`)
          else this.pline(seen ? 'You see a door unlock and open.' : 'You hear a door unlock and open.')
        } else if (how === 'smash') {
          if (seen && this.canSeeMonster(mon)) this.pline(`${this.monName(mon, true)} smashes down a door.`)
          else this.pline(seen ? 'You see a door crash open.' : 'You hear a door crash open.')
        } else if (seen) this.pline('You see a door open.')
        else this.pline('You hear a door open.')
      },
      message: text => this.pline(text),
      dropRock: (x, y, boulder) => L.placeObject(this.newObject(boulder ? ObjectType.BOULDER : ObjectType.ROCK, true), x, y),
      clearPath: (x0, y0, x1, y1) => this.clearPath(x0, y0, x1, y1),
      onscary: (x, y, mon) => this.onscary(x, y, mon),
      questTalk: mon => Quest.questTalk(this, mon),
      tactics: mon => Endgame.tactics(this, mon),
      respond: mon => {
        const gaze = mon.monsterClass.attacks.find(a => a.attackType === AT.AT_GAZE)
        if (gaze && this.clearPath(mon.position.x, mon.position.y, this.heroPos.x, this.heroPos.y)) MonsterRanged.gazemu(this, mon, gaze)
        return mon.currentHP <= 0
      },
      demonTalk: mon => Minion.demonBlackmail(this, mon),
      castFromAfar: mon => castFromAfar(this, mon),
      canFog: mon => Shapeshift.isVampshifter(mon) && !mon.ridden,
      fogShift: mon => Shapeshift.fogUnderDoor(this, mon),
      cuss: mon => Endgame.cuss(this, mon),
      questStatCheck: mon => Quest.questStatCheck(this, mon)
    }
  }

  /** can the hero see this square right now? */
  /** vision.h couldsee(): a clear line of sight, lit or not */
  couldsee(x: number, y: number): boolean {
    return this.vision.couldSee(x, y)
  }

  cansee(x: number, y: number): boolean {
    return this.vision.canSee(x, y)
  }

  /** monmove.c onscary(): is a monster afraid to step on (x,y)? */
  onscary(x: number, y: number, mon: GameMonster): boolean {
    const L = this.level
    const m = mon.monsterClass
    // humans, minotaurs, shopkeepers, guards, priests and the Riders ignore it
    if (mon.isshk || mon.ispriest || mon.isgd || m.symbol === '@' || m.name === 'minotaur' || mon.mtame) return false
    if (L.objectsAt(x, y).some(o => o.otyp === ObjectType.SCR_SCARE_MONSTER)) return true
    const e = L.engravings.get(`${x},${y}`)
    return !!e && e.type !== 'headstone' && /^elbereth$/i.test(e.text.trim()) && x === this.heroPos.x && y === this.heroPos.y
  }

  clearPath(x0: number, y0: number, x1: number, y1: number): boolean {
    const L = this.level
    const line = (ax: number, ay: number, bx: number, by: number) => {
      const dx = Math.abs(bx - ax), dy = -Math.abs(by - ay)
      const sx = ax < bx ? 1 : -1, sy = ay < by ? 1 : -1
      let err = dx + dy, x = ax, y = ay
      for (;;) {
        if (x === bx && y === by) return true
        if ((x !== ax || y !== ay) && L.blocksSight(x, y)) return false
        const e2 = 2 * err
        if (e2 >= dy) { err += dy; x += sx }
        if (e2 <= dx) { err += dx; y += sy }
      }
    }
    return line(x0, y0, x1, y1) || line(x1, y1, x0, y0)
  }

  /** a monster finished moving to a new square */
  private monsterMoved(mon: GameMonster): void {
    // monsters pick up interesting things (mpickstuff), sleep in traps...
    MonsterRanged.monsterPicksUp(this, mon)
    // monmove.c m_move(): hiders slip under what they find
    const m = mon.monsterClass
    if ((hidesUnder(m) || m.symbol === ';') && mon.currentHP > 0 &&
      (mon.mundetected || (!(mon.frozenTimer ?? 0) && mon.aiState !== MonsterAIState.SLEEPING && this.rng.rn2(5)))) hideunder(this.level, mon)
  }

  /** uhitm.c attack_checks() and detect.c: a hidden monster comes out; the message names what it hid under */
  revealHidden(mon: GameMonster, how: 'bump' | 'attacked' | 'search'): void {
    mon.mundetected = false
    if (mon.aiState === MonsterAIState.SLEEPING && how === 'bump') mon.aiState = MonsterAIState.WANDERING
    const pile = this.level.objectsAt(mon.position.x, mon.position.y)
    const top = pile[pile.length - 1]
    const water = this.level.isPoolAt(mon.position.x, mon.position.y)
    const a = /^[aeiou]/i.test(mon.monsterClass.name) ? 'an' : 'a'
    if (how === 'search') this.pline(`You find ${a} ${mon.monsterClass.name}.`)
    else if (how === 'attacked') {
      if (top || water) this.pline(`${a[0].toUpperCase()}${a.slice(1)} ${mon.monsterClass.name} was hidden under ${water ? 'the water' : this.heroBlind() ? 'something' : this.itemName(top)}!`)
    } else if (this.hallucinating() && !this.heroBlind()) this.pline(`A ${mon.mtame ? 'tame' : 'wild'} ${this.monName(mon).replace(/^the /, '')} appeared!`)
    else if (this.heroBlind() || water) this.pline("Wait!  There's a hidden monster there!")
    else if (top) this.pline(`Wait!  There's ${a} ${mon.monsterClass.name} hiding under ${this.itemName(top)}!`)
    this.updateVision()
  }

  /** allmain.c: once-per-turn things */
  private newTurn(): void {
    const h = this.w.hero
    const p = h.player
    const L = this.level
    for (const mon of monsterManager.getMonstersOnLevel(this.z)) {
      mon.movePoints += mcalcmove(this.rng, mon)
      monRegen(mon, this.w.turn)
      if (mon.fleeTimer && --mon.fleeTimer === 0) mon.fleeing = false
      if (mon.frozenTimer) mon.frozenTimer--
      if (mon.confusedTimer) mon.confusedTimer--
      if (mon.specUsed) mon.specUsed--
      if (mon.monsterClass.flags2 & MonsterFlags2.M2_WERE) Poly.wereChange(this, mon)
      Shapeshift.decideToShapeshift(this, mon)
    }
    if (h.ugallop && --h.ugallop === 0) {
      const steed = Steed.steedOf(this)
      if (steed) this.pline(`${this.monName(steed, true)} stops galloping.`)
    }
    Shapeshift.reviveRiders(this)
    Food.hatchEggs(this)
    // allmain.c: the bubbles of the Planes of Water and Air drift
    if (this.level.special === 'water' || this.level.special === 'air') Bubbles.movebubbles(this)
    Regions.runRegions(this)
    // occasionally add another monster, out of sight
    const castle = this.w.dungeon.dungeons[DungeonNum.DOOM].numLevels
    if (!this.rng.rn2(h.udemigod ? 25 : this.w.depth > castle ? 50 : 70)) {
      for (let tries = 0; tries < 50; tries++) {
        const x = this.rng.rn1(COLNO - 3, 2)
        const y = this.rng.rn2(ROWNO)
        if (!L.isDryPassable(x, y) || L.at(x, y).typ === Terrain.DOOR || L.boulderAt(x, y)) continue
        if (monsterManager.getMonsterAt(x, y, L.key) || (x === this.heroPos.x && y === this.heroPos.y)) continue
        if (this.vision.canSee(x, y)) continue
        makemon(this.rng, null, x, y, L, this.heroForMonsters(), this.w.turn)
        break
      }
    }
    // hero movement allowance
    const wtcap = h.inv.capacity(this.carryStats())
    let moveamt = h.upolyd !== undefined ? MONSTER_LIST[h.upolyd].moveSpeed : NORMAL_SPEED
    // your speed doesn't augment the steed's
    const steed = Steed.steedOf(this)
    if (steed && h.moved) {
      moveamt = mcalcmove(this.rng, steed)
      // a galloping steed goes half again as fast
      if (h.ugallop) moveamt = Math.floor(((this.rng.rn2(2) ? 4 : 5) * moveamt) / 3)
    }
    Steed.exerciseSteed(this)
    if (h.timeouts.fast > 0 || this.hasIntrinsic('very_fast')) {
      if (this.rng.rn2(3) !== 0) moveamt += NORMAL_SPEED
    } else if (this.hasIntrinsic('speed')) {
      if (this.rng.rn2(3) === 0) moveamt += NORMAL_SPEED
    }
    switch (wtcap) {
      case Encumbrance.SLT_ENCUMBER: moveamt -= Math.floor(moveamt / 4); break
      case Encumbrance.MOD_ENCUMBER: moveamt -= Math.floor(moveamt / 2); break
      case Encumbrance.HVY_ENCUMBER: moveamt -= Math.floor((moveamt * 3) / 4); break
      case Encumbrance.EXT_ENCUMBER: moveamt -= Math.floor((moveamt * 7) / 8); break
    }
    h.movement = Math.max(0, h.movement + moveamt)
    this.w.turn++
    if (this.checkpointDue || this.w.turn % CHECKPOINT_TURNS === 0) this.checkpoint()

    this.nhTimeout()
    if (this.dead) return
    this.regenHp(wtcap)
    // moving around while encumbered is hard work
    if (wtcap > Encumbrance.MOD_ENCUMBER && h.moved) {
      if (!(wtcap < Encumbrance.EXT_ENCUMBER ? this.w.turn % 30 : this.w.turn % 10)) {
        if (p.hitPoints > 1) p.hitPoints--
        else {
          this.pline('You pass out from exertion!')
          this.makeHelpless(10, 'passed out from exertion', 'You regain consciousness.')
        }
      }
    }
    // energy regeneration
    if (p.energy < p.maxEnergy && ((wtcap < Encumbrance.MOD_ENCUMBER &&
      !(this.w.turn % Math.max(1, Math.floor(((30 + 8 - p.level) * (p.role === 'Wizard' ? 3 : 4)) / 6)))) || this.hasIntrinsic('energy_regeneration'))) {
      p.energy = Math.min(p.maxEnergy, p.energy + this.rng.rn1(Math.floor((p.attributes.wisdom + p.attributes.intelligence) / 15) + 1, 1))
    }
    if (this.hasIntrinsic('searching') && h.helpless === 0) Actions.dosearch0(this, true)
    // allmain.c: teleportitis
    if (!h.uinvulnerable && this.hasIntrinsic('teleportitis') && !this.rng.rn2(85)) {
      this.teleportHero()
      if (this.dead) return
    }
    // allmain.c: the Amulet or clairvoyance shows the vicinity now and then
    if ((Endgame.haveAmulet(this) || this.hasIntrinsic('clairvoyant')) && !inEndgame(this.w.uz) && !this.clairvoyanceBlocked() &&
      !(this.w.turn % 15) && !this.rng.rn2(2)) this.doVicinityMap()
    if (h.prayerTimeout > 0) h.prayerTimeout--
    Poly.polyTurn(this)
    Poly.polyChanceTurn(this)
    Sounds.dosounds(this)
    Bubbles.doStorms(this)
    Vault.invault(this)
    Endgame.everyTurn(this)
    // luck times out toward 0 (timeout.c nh_timeout)
    // a luckstone stops good luck (blessed), bad luck (cursed) or both from timing out
    const baseluck = (this.moonphase === Moon.FULL_MOON ? 1 : 0) - (this.friday13 ? 1 : 0)
    if (h.luck !== baseluck && this.w.turn % (Endgame.haveAmulet(this) || h.ugangr ? 300 : 600) === 0) {
      const timeLuck = this.stoneLuck(false)
      const nostone = !h.inv.getItems().some(o => o.otyp === ObjectType.LUCKSTONE) && !this.stoneLuck(true)
      if (h.luck > baseluck && (nostone || timeLuck < 0)) h.luck--
      else if (h.luck < baseluck && (nostone || timeLuck > 0)) h.luck++
    }
    this.exerchk()
    // the protection spell wears off (allmain.c u.usptime)
    if (h.spellProtection > 0 && this.w.turn % 10 === 0) h.spellProtection--
    ageSpells(this)
    this.gethungry()
  }

  /** allmain.c regen_hp() */
  private regenHp(wtcap: Encumbrance): void {
    const h = this.w.hero
    const p = h.player
    const encumbranceOk = wtcap < Encumbrance.MOD_ENCUMBER || !h.moved
    const regeneration = this.hasIntrinsic('regeneration')
    if (p.hitPoints < p.maxHitPoints && (encumbranceOk || regeneration)) {
      let heal = 0
      if (p.level > 9) {
        if (!(this.w.turn % 3)) {
          const con = p.attributes.constitution
          if (con <= 12) heal = 1
          else heal = Math.min(this.rng.rnd(con), p.level - 9)
        }
      } else if (!(this.w.turn % (Math.floor((30 + 12) / (p.level + 2)) + 1))) heal = 1
      if (regeneration && !heal) heal = 1
      if (heal) {
        p.hitPoints = Math.min(p.maxHitPoints, p.hitPoints + heal)
        if (p.hitPoints === p.maxHitPoints && this.occupation?.name === 'searching') {
          this.pline('You are in full health.')
          this.occupation = null
        }
      }
    }
  }

  /** eat.c gethungry() */
  gethungry(): void {
    const h = this.w.hero
    if (h.uinvulnerable) return
    const form = this.heroForm()
    // forms that don't eat burn nothing here (only the ring and amulet hunger below)
    const eats = !form || (form.flags1 & (MonsterFlags1.M1_CARNIVORE | MonsterFlags1.M1_HERBIVORE | MonsterFlags1.M1_METALLIVORE)) !== 0
    // a slow metabolic rate while asleep or fainted
    if ((h.helpless === 0 || !this.rng.rn2(10)) && eats && !this.hasIntrinsic('slow_digestion')) h.hunger--
    const moves = this.w.turn
    const rings = [h.inv.getEquipped(EquipmentSlot.LEFT_RING), h.inv.getEquipped(EquipmentSlot.RIGHT_RING)]
    const ringHungers = (r: ItemInstance | undefined) => !!r && (r.spe !== 0 || !objDef(r.otyp).charged)
    if (moves % 2) {
      // regeneration uses up food, unless from the form or a wielded or worn artifact
      if (h.player.intrinsics.has('regeneration') || rings.some(r => r?.otyp === ObjectType.RIN_REGENERATION)) h.hunger--
      if (h.inv.capacity(this.carryStats()) > Encumbrance.SLT_ENCUMBER) h.hunger--
    } else {
      if (this.hasIntrinsic('hunger')) h.hunger--
      // conflict uses up food too (not an artifact's)
      if (h.player.intrinsics.has('conflict') || rings.some(r => r?.otyp === ObjectType.RIN_CONFLICT)) h.hunger--
      // +0 charged rings do nothing, so cost nothing
      switch (moves % 20) {
        case 4: if (ringHungers(rings[0])) h.hunger--; break
        case 8: if (h.inv.getEquipped(EquipmentSlot.AMULET)) h.hunger--; break
        case 12: if (ringHungers(rings[1])) h.hunger--; break
        case 16: if (Endgame.haveAmulet(this)) h.hunger--; break
      }
    }
    this.newuhs(true)
  }

  /** eat.c newuhs(): the hunger state follows u.uhunger */
  newuhs(incr: boolean): void {
    const h = this.w.hero
    const hu = h.hunger
    let newhs = hu > 1000 ? HungerState.SATIATED : hu > 150 ? HungerState.NOT_HUNGRY : hu > 50 ? HungerState.HUNGRY
      : hu > 0 ? HungerState.WEAK : HungerState.FAINTING
    if (newhs === HungerState.FAINTING) {
      // u.uhunger is likely negative here
      const div10 = Math.sign(hu) * Math.floor((Math.abs(hu) + 5) / 10)
      const fainted = h.helplessReason === 'fainted from lack of food'
      if (fainted) newhs = HungerState.FAINTED
      if (h.uhs <= HungerState.WEAK || this.rng.rn2(20 - div10) >= 19) {
        if (!fainted && h.helpless === 0) {
          const duration = 10 - div10
          this.stopOccupation()
          this.pline('You faint from lack of food.')
          h.timeouts.deaf += duration
          this.makeHelpless(duration, 'fainted from lack of food', 'You regain consciousness.')
          newhs = HungerState.FAINTED
        }
      } else if (hu < -(100 + 10 * h.player.attributes.constitution)) {
        h.uhs = HungerState.STARVED
        this.pline('You die from starvation.')
        this.done('starvation', 'died of starvation')
        return
      }
    }
    if (newhs !== h.uhs) {
      // ATEMP(A_STR): being Weak costs a point of strength until you eat
      if (newhs >= HungerState.WEAK && h.uhs < HungerState.WEAK && !h.weakStr) {
        h.weakStr = true
        h.player.attributes.strength--
      } else if (newhs < HungerState.WEAK && h.uhs >= HungerState.WEAK && h.weakStr) {
        h.weakStr = false
        h.player.attributes.strength++
      }
      const hallu = this.hallucinating()
      const role = h.player.role
      if (newhs === HungerState.HUNGRY) {
        if (hallu) this.pline(!incr ? 'You now have a lesser case of the munchies.' : 'You are getting the munchies.')
        else this.pline(!incr ? 'You only feel hungry now.' : hu < 145 ? 'You feel hungry.' : 'You are beginning to feel hungry.')
        if (incr) this.stopOccupation()
      } else if (newhs === HungerState.WEAK) {
        if (hallu) this.pline(!incr ? 'You still have the munchies.' : 'The munchies are interfering with your motor capabilities.')
        else if (incr && (role === 'Wizard' || role === 'Valkyrie' || h.player.race === 'Elf')) this.pline(`${role === 'Wizard' || role === 'Valkyrie' ? role : 'Elf'} needs food, badly!`)
        else this.pline(!incr ? 'You feel weak now.' : hu < 45 ? 'You feel weak.' : 'You are beginning to feel weak.')
        if (incr) this.stopOccupation()
      }
      h.uhs = newhs
    }
  }

  /** timeout.c nh_timeout() for the conditions we track */
  private nhTimeout(): void {
    const t = this.w.hero.timeouts
    if (t.stoned) {
      const msgs = ['', 'You are a statue.', 'You have turned to stone.', 'Your limbs have turned to stone.', 'Your limbs are stiffening.', 'You are slowing down.']
      const msg = msgs[t.stoned]
      if (msg && t.stoned > 1) this.pline(msg)
      t.stoned--
      if (t.stoned === 0) {
        this.pline('You are a statue.')
        this.done('stoning', 'turned to stone')
        return
      }
    }
    if (t.slimed) {
      this.slimeDialogue()
      if (--t.slimed === 0) {
        // timeout.c slimed_to_death()
        if (this.heroForm()?.name !== 'green slime') {
          Poly.polymon(this, MONSTER_LIST.findIndex(m => m.name === 'green slime'))
          this.done('turned into slime', t.slimedFrom || 'turned into green slime')
          return
        }
      }
    }
    if (t.sick) {
      if (--t.sick === 0) {
        this.pline('You die from your illness.')
        this.done('sickness', `died of ${t.sickFrom}`)
        return
      }
    }
    if (t.detectMonsters && --t.detectMonsters === 0) this.updateVision()
    if (t.confusion && --t.confusion === 0) this.pline('You feel less confused now.')
    if (t.stun && --t.stun === 0) this.pline('You feel a bit steadier now.')
    if (t.blind && --t.blind === 0) {
      this.w.hero.ucreamed = 0
      this.pline('You can see again.')
    }
    if (t.hallu && --t.hallu === 0 && !this.hasIntrinsic('halluc_resistance')) {
      this.pline(`Everything ${this.heroBlind() ? 'feels' : 'looks'} SO boring now.`)
      this.updateVision()
    }
    if (t.vomiting) {
      this.vomitingDialogue()
      if (this.dead) return
      t.vomiting--
    }
    if (t.fast && --t.fast === 0) this.pline('You feel yourself slowing down.')
    if (t.invis && --t.invis === 0) {
      this.updateVision()
      if (!this.hasIntrinsic('invisible') && !this.heroBlind()) {
        this.pline(this.hasIntrinsic('see_invisible') ? 'You can no longer see through yourself.' : 'You are no longer invisible.')
        this.stopOccupation()
      }
    }
    if (t.seeInvis && --t.seeInvis === 0) {
      this.updateVision()
      this.stopOccupation()
    }
    // the amulet of restful sleep (HSleepy)
    if (this.hasExtrinsic('restful_sleep')) {
      if (!t.sleepy) t.sleepy = this.rng.rnd(100)
      else if (--t.sleepy === 0) {
        const h = this.w.hero
        if (h.helpless || this.hasIntrinsic('sleep_resistance')) t.sleepy = this.rng.rnd(100)
        else {
          this.pline('You fall asleep.')
          const sleeptime = this.rng.rnd(20)
          this.makeHelpless(sleeptime, 'sleeping', 'You wake up.')
          t.sleepy = sleeptime + this.rng.rnd(100)
        }
      }
    } else t.sleepy = 0
    if (t.woundedLegs && --t.woundedLegs === 0) this.pline('Your legs feel somewhat better.')
    if (t.deaf && --t.deaf === 0) this.pline('You can hear again.')
    if (t.glib) {
      // allmain.c: if (Glib) glibr()
      const wep = this.w.hero.inv.weapon
      if (wep && !wep.cursed) {
        this.pline(`Your ${xname(wep, this.w.knowledge)} ${wep.quan > 1 ? 'slip' : 'slips'} from your hands.`)
        this.w.hero.inv.wield(null)
        this.w.hero.inv.removeItem(wep)
        this.level.placeObject(wep, this.heroPos.x, this.heroPos.y)
      }
      t.glib--
    }
    if (t.levitation && --t.levitation === 0 && !this.hasIntrinsic('levitation')) Traps.floatDown(this)
    Tools.burnLights(this)
    Tools.burnOtherLights(this)
    ZapFloor.runIceTimers(this)
  }

  makeHelpless(turns: number, reason: string, wakeMessage: string): void {
    const h = this.w.hero
    h.helpless = Math.max(h.helpless, turns)
    h.helplessReason = reason
    h.wakeMessage = wakeMessage
    this.stopOccupation()
  }

  carryStats() {
    const a = this.w.hero.player.attributes
    return { strength: a.strength, constitution: a.constitution }
  }

  /* ---------------- damage, death, experience ---------------- */

  /** hack.c losehp() */
  losehp(n: number, killer: string, format: 'killed by' | 'killed by a'): void {
    // while polymorphed, the form takes the damage
    if (Poly.polyLosehp(this, n)) return
    const p = this.w.hero.player
    p.hitPoints -= n
    if (p.hitPoints < 1) {
      const article = format === 'killed by a' ? (/^[aeiou]/i.test(killer) ? 'an ' : 'a ') : ''
      this.pline('You die...')
      this.done('died', `killed by ${article}${killer}`)
    }
  }

  /** attrib.c adjattrib() */
  /** flags.moonphase and flags.friday13, set as each session starts */
  moonphase = Moon.phaseOfTheMoon()
  friday13 = Moon.friday13th()

  /** allmain.c moveloop() start: side effects from the real world */
  private realWorldEffects(): void {
    this.moonphase = Moon.phaseOfTheMoon()
    this.friday13 = Moon.friday13th()
    if (this.moonphase === Moon.FULL_MOON) {
      this.pline('You are lucky!  Full moon tonight.')
      Pray.changeLuck(this, 1)
    } else if (this.moonphase === Moon.NEW_MOON) this.pline('Be careful!  New moon tonight.')
    if (this.friday13) {
      this.pline('Watch out!  Bad things can happen on Friday the 13th.')
      Pray.changeLuck(this, -1)
    }
  }

  /** attrib.c stone_luck() */
  stoneLuck(parameter: boolean): number {
    let bon = 0
    for (const o of this.w.hero.inv.getItems()) {
      if (!Arti.confersLuck(o)) continue
      if (o.cursed) bon -= o.quan
      else if (o.blessed) bon += o.quan
      else if (parameter) bon += o.quan
    }
    return Math.sign(bon)
  }

  /** Luck: u.uluck plus u.moreluck, the luckstone's ±3 (set_moreluck()) */
  luckTotal(): number {
    const h = this.w.hero
    const bon = this.stoneLuck(true)
    const carrying = h.inv.getItems().some(o => o.otyp === ObjectType.LUCKSTONE)
    const moreluck = !bon && !carrying ? 0 : bon >= 0 ? 3 : -3
    return h.luck + moreluck
  }

  /** attrib.c exercise(): use builds strength, wisdom, dexterity and constitution up; abuse wears them down */
  exercise(attr: 'strength' | 'intelligence' | 'wisdom' | 'dexterity' | 'constitution' | 'charisma', inc: boolean): void {
    if (attr === 'intelligence' || attr === 'charisma') return
    const h = this.w.hero
    // no physical exercise while polymorphed; the body's temporary
    if (h.upolyd !== undefined && attr !== 'wisdom') return
    const aexe = h.aexe ?? (h.aexe = {})
    const cur = aexe[attr] ?? 0
    if (Math.abs(cur) < AVAL) {
      // gain is harder at higher values, loss even at all levels
      const acurr = attr === 'strength' ? Math.min(18, h.player.attributes.strength) : h.player.attributes[attr]
      aexe[attr] = cur + (inc ? (this.rng.rn2(19) > acurr ? 1 : 0) : -this.rng.rn2(2))
    }
  }

  /** attrib.c exerper(): hunger, burden and ailments exercise or abuse every few turns */
  private exerper(): void {
    const h = this.w.hero
    const t = h.timeouts
    const monk = h.player.role === 'Monk'
    const moves = this.w.turn
    if (!(moves % 10)) {
      const hs = h.hunger > 1000 ? HungerState.SATIATED : h.hunger > 150 ? HungerState.NOT_HUNGRY : h.hunger > 50 ? HungerState.HUNGRY : h.hunger > 0 ? HungerState.WEAK : HungerState.FAINTING
      switch (hs) {
        case HungerState.SATIATED:
          this.exercise('dexterity', false)
          if (monk) this.exercise('wisdom', false)
          break
        case HungerState.NOT_HUNGRY:
          this.exercise('constitution', true)
          break
        case HungerState.WEAK:
          this.exercise('strength', false)
          // fasting
          if (monk) this.exercise('wisdom', true)
          break
        case HungerState.FAINTING:
          this.exercise('constitution', false)
          break
      }
      switch (h.inv.capacity(this.carryStats())) {
        case Encumbrance.MOD_ENCUMBER:
          this.exercise('strength', true)
          break
        case Encumbrance.HVY_ENCUMBER:
          this.exercise('strength', true)
          this.exercise('dexterity', false)
          break
        case Encumbrance.EXT_ENCUMBER:
          this.exercise('dexterity', false)
          this.exercise('constitution', false)
          break
      }
    }
    if (!(moves % 5)) {
      if (this.hasIntrinsic('clairvoyant')) this.exercise('wisdom', true)
      if (h.player.intrinsics.has('regeneration')) this.exercise('strength', true)
      if (t.sick || t.vomiting) this.exercise('constitution', false)
      if (t.confusion || this.hallucinating()) this.exercise('wisdom', false)
      if ((t.woundedLegs && h.usteed === undefined) || this.hasIntrinsic('fumbling') || t.stun) this.exercise('dexterity', false)
    }
  }

  /** attrib.c exerchk(): now and then, exercise and abuse change the attributes */
  private exerchk(): void {
    const h = this.w.hero
    this.exerper()
    const next = h.nextAttribCheck ?? (h.nextAttribCheck = 600)
    if (this.w.turn < next || h.helpless) return
    const text: Record<string, [string, string]> = {
      strength: ['exercising diligently', 'exercising properly'], wisdom: ['very observant', 'paying attention'],
      dexterity: ['working on your reflexes', 'working on reflexes lately'], constitution: ['leading a healthy life-style', 'watching your health']
    }
    const aexe = h.aexe ?? (h.aexe = {})
    for (const attr of ['strength', 'wisdom', 'dexterity', 'constitution'] as const) {
      const ax = aexe[attr] ?? 0
      if (!ax) continue
      const mod = Math.sign(ax)
      const cur = h.player.attributes[attr]
      const lolim = attributeMin(h.player.race, attr)
      // exercise can't take an attribute past 18
      const hilim = Math.min(18, attributeMax(h.player.race, attr))
      const atLimit = ax < 0 ? cur <= lolim : cur >= hilim
      if (!atLimit && !(h.upolyd !== undefined && attr !== 'wisdom') &&
        this.rng.rn2(AVAL) <= (attr !== 'wisdom' ? Math.floor((Math.abs(ax) * 2) / 3) : Math.abs(ax)) &&
        this.adjAttrib(attr, mod, false)) {
        aexe[attr] = 0
        this.pline(`You ${mod > 0 ? 'must have been' : "haven't been"} ${text[attr][mod > 0 ? 0 : 1]}.`)
        continue
      }
      // the effects wear off over time
      aexe[attr] = Math.floor(Math.abs(ax) / 2) * mod
    }
    h.nextAttribCheck = next + this.rng.rn1(200, 800)
  }

  /** AMAX(): the attribute's peak, which restore ability brings it back to */
  attrMax(attr: keyof Player['attributes']): number {
    const h = this.w.hero
    return Math.max(h.amax?.[attr] ?? 0, h.player.attributes[attr])
  }

  adjAttrib(attr: keyof Player['attributes'], delta: number, msg = true): boolean {
    const h = this.w.hero
    // Fixed_abil: sustain ability stops every change
    if (this.hasIntrinsic('sustain_ability') || !delta) return false
    const p = h.player
    const cur = p.attributes[attr]
    const lim = delta > 0 ? attributeMax(p.race, attr) : attributeMin(p.race, attr)
    const next = delta > 0 ? Math.min(lim, cur + delta) : Math.max(lim, cur + delta)
    // attrib.c adjattrib(): gains raise the peak; losses leave it to be restored
    const amax = h.amax ?? (h.amax = {})
    if (amax[attr] === undefined) amax[attr] = cur
    if (delta > 0 && next > amax[attr]!) amax[attr] = next
    else if (delta < 0 && cur + delta < lim) amax[attr] = Math.max(lim, amax[attr]! + (cur + delta - lim))
    if (next === cur) {
      if (msg) this.pline(`You're already as ${delta > 0 ? { strength: 'strong', intelligence: 'smart', wisdom: 'wise', dexterity: 'agile', constitution: 'tough', charisma: 'charismatic' }[attr] : { strength: 'weak', intelligence: 'stupid', wisdom: 'foolish', dexterity: 'clumsy', constitution: 'fragile', charisma: 'repulsive' }[attr]} as you can get.`)
      return false
    }
    p.attributes[attr] = next
    if (!msg) return true
    const word = delta > 0
      ? { strength: 'strong', intelligence: 'smart', wisdom: 'wise', dexterity: 'agile', constitution: 'tough', charisma: 'charismatic' }
      : { strength: 'weak', intelligence: 'stupid', wisdom: 'foolish', dexterity: 'clumsy', constitution: 'fragile', charisma: 'repulsive' }
    this.pline(`You feel ${word[attr]}!`)
    return true
  }

  /** potion.c poisoned() */
  poisoned(reason: string, attr: keyof Player['attributes'], killer: string, fatal: number): void {
    this.pline(`${reason[0].toUpperCase()}${reason.slice(1)} was poisoned!`)
    if (this.hasIntrinsic('poison_resistance')) {
      this.pline("The poison doesn't seem to affect you.")
      return
    }
    const i = !fatal ? 1 : this.rng.rn2(fatal)
    if (i === 0 && attr !== 'charisma') {
      this.w.hero.player.hitPoints = -1
      this.pline('The poison was deadly...')
      this.done('poison', `killed by ${/^[aeiou]/i.test(killer) ? 'an' : 'a'} ${killer}`)
    } else if (i > 5) {
      this.losehp(this.rng.rn1(10, 6), killer, 'killed by a')
    } else {
      this.adjAttrib(attr, -this.rng.rn1(3, 3))
    }
  }

  /** potion.c make_slimed(): start (or with 0, stop) turning into green slime */
  makeSlimed(turns: number, msg: string | null, killer?: string): void {
    const t = this.w.hero.timeouts
    const was = !!t.slimed
    t.slimed = Math.max(0, turns)
    if (killer !== undefined) t.slimedFrom = killer
    if (msg && was !== !!t.slimed) this.pline(msg)
  }

  /** timeout.c burn_away_slime(): fire cures sliming */
  burnAwaySlime(): void {
    if (this.w.hero.timeouts.slimed) this.makeSlimed(0, 'The slime that covers you is burned away!')
  }

  /** polyself.c ugolemeffects() */
  ugolemeffects(damtype: number, dam: number): void {
    Poly.ugolemeffects(this, damtype, dam)
  }

  /** timeout.c slime_dialogue() */
  private slimeDialogue(): void {
    const h = this.w.hero
    const t = h.timeouts
    const left = t.slimed ?? 0
    const i = Math.floor(left / 2)
    const texts = ['You are turning a little green.', 'Your limbs are getting oozy.', 'Your skin begins to peel away.', 'You are turning into a green slime.', 'You have become a green slime.']
    if (left % 2 && i >= 0 && i < texts.length) {
      let txt = texts[texts.length - i - 1]
      const form = this.heroForm()
      if (form && (form.flags1 & 0x6000) === 0x6000 /* nolimbs */) txt = txt.replace('limbs', 'extremities')
      if (i < 2) txt = txt.replace('a green slime', an(this.hallucinating() ? rndmonnam(this) : 'green slime'))
      if (i === 4) txt = txt.replace('green', hcolor(this, 'green'))
      if (i !== 4 || !this.heroBlind()) this.pline(txt)
    }
    if (i === 3) {
      // the oozing limbs lose their intrinsic speed
      h.player.intrinsics.delete('speed')
      this.stopOccupation()
    }
    if (i === 1 && t.stoned) t.stoned = 0
  }

  startStoning(cause: string): void {
    const t = this.w.hero.timeouts
    if (t.stoned || this.hasIntrinsic('stone_resistance')) return
    t.stoned = 5
    t.sickFrom = cause
    this.pline('You are slowing down.')
  }

  /** exper.c losexp() */
  loseLevel(cause: string): void {
    const h = this.w.hero
    const p = h.player
    if (p.level > 1) {
      this.pline(`Goodbye level ${p.level}.`)
      p.level--
      const hpLoss = h.hpIncreases.pop() ?? 1
      const enLoss = h.enIncreases.pop() ?? 1
      p.maxHitPoints = Math.max(1, p.maxHitPoints - hpLoss)
      p.hitPoints = Math.min(p.hitPoints, p.maxHitPoints)
      p.maxEnergy = Math.max(0, p.maxEnergy - enLoss)
      p.energy = Math.min(p.energy, p.maxEnergy)
      p.experience = this.experienceManager.getExperienceRequired(p.level + 1) - 1
      this.adjabilLoss()
    } else {
      this.losehp(this.rng.dice(2, 6), cause, 'killed by')
    }
  }

  /** attrib.c adjabil(): intrinsics from levels no longer reached go away */
  private adjabilLoss(): void {
    const h = this.w.hero
    const p = h.player
    const lvl = p.level
    const GAIN: Record<string, string> = {
      speed: 'quick', cold_resistance: 'warm', fire_resistance: 'cool', poison_resistance: 'healthy', searching: 'perceptive',
      shock_resistance: 'insulated', stealth: 'stealthy', teleport_control: 'controlled', warning: 'sensitive', sleep_resistance: 'awake'
    }
    const LOSE: Record<string, string> = {
      speed: 'slow', cold_resistance: 'cooler', fire_resistance: 'warmer', searching: 'unaware', shock_resistance: 'conductive',
      teleport_control: 'uncontrolled', sleep_resistance: 'tired'
    }
    const data = [ROLE_DEFINITIONS[p.role], RACE_DEFINITIONS[p.race]]
    const kept: string[] = []
    for (const name of h.experIntrinsics ?? []) {
      const need = Math.min(...data.flatMap(d => d?.intrinsics ?? []).filter(i => i.intrinsic === name).map(i => i.level))
      if (need <= lvl) { kept.push(name); continue }
      p.intrinsics.delete(name)
      if (this.hasIntrinsic(name)) continue
      if (LOSE[name]) this.pline(`You feel ${LOSE[name]}!`)
      else if (GAIN[name]) this.pline(`You feel less ${GAIN[name]}!`)
    }
    h.experIntrinsics = kept
  }

  /** detect.c do_vicinity_map(): a glimpse of the map around the hero */
  doVicinityMap(): void {
    const L = this.level
    const { x: ux, y: uy } = this.heroPos
    for (let x = Math.max(1, ux - 9); x < Math.min(COLNO - 1, ux + 10); x++)
      for (let y = Math.max(0, uy - 5); y < Math.min(ROWNO - 1, uy + 6); y++) {
        if (!L.isOk(x, y)) continue
        const loc = L.at(x, y)
        if (loc.typ) { loc.seenOnce = true; loc.memory = this.terrainGlyphAt(x, y) }
        const t = L.trapAt(x, y)
        if (t) t.tseen = true
      }
  }

  /** exper.c more_experienced() + newexplevel()/pluslvl() */
  gainExperience(exp: number): void {
    const h = this.w.hero
    const p = h.player
    h.urexp += 4 * exp
    const before = p.level
    const hpBefore = p.maxHitPoints
    const enBefore = p.maxEnergy
    const had = new Set(p.intrinsics)
    const results = this.experienceManager.addExperience(p, exp)
    for (const r of results) {
      r.messages.forEach(msg => this.pline(msg))
      h.weaponSlots++
      // adjabil(): remember what came from experience
      for (const name of r.newIntrinsics) if (!had.has(name)) (h.experIntrinsics ??= []).push(name)
    }
    if (p.level > before) {
      h.ulevelmax = Math.max(h.ulevelmax ?? 0, p.level)
      const levels = p.level - before
      const hpGain = p.maxHitPoints - hpBefore
      const enGain = p.maxEnergy - enBefore
      for (let i = 0; i < levels; i++) {
        h.hpIncreases.push(Math.round(hpGain / levels))
        h.enIncreases.push(Math.round(enGain / levels))
      }
    }
  }

  /** mon.c lifesaved_monster(): its amulet of life saving saves it; true if it lives */
  private lifesavedMonster(mon: GameMonster): boolean {
    const amulet = MonFight.mlifesaver(mon)
    if (!amulet) return false
    const { x, y } = mon.position
    if (this.cansee(x, y)) {
      const name = this.monName(mon, true)
      this.pline('But wait...')
      this.pline(`${name.endsWith('s') ? `${name}'` : `${name}'s`} medallion begins to glow!`)
      this.w.knowledge.discover(ObjectType.AMULET_OF_LIFE_SAVING)
      if (this.canSeeMonster(mon)) {
        const boom = mon.monsterClass.attacks.some(a => a.attackType === AT.AT_EXPL || a.attackType === AT.AT_BOOM)
        this.pline(`${name} ${boom ? 'reconstitutes' : 'looks much better'}!`)
      }
      this.pline('The medallion crumbles to dust!')
    }
    mon.minvent = (mon.minvent ?? []).filter(o => o !== amulet)
    mon.wornOids = (mon.wornOids ?? []).filter(id => id !== amulet.oid)
    mon.frozenTimer = 0
    const genocided = mon.mndx !== undefined && (this.w.genocided ?? []).includes(mon.mndx)
    if (mon.mtame && !mon.isminion) Pets.waryDog(this, mon, genocided)
    if (mon.maxHP <= 0) mon.maxHP = 10
    mon.currentHP = mon.maxHP
    if (genocided) {
      if (this.cansee(x, y)) this.pline(`Unfortunately, ${this.monName(mon)} is still genocided!`)
      mon.currentHP = 0
      return false
    }
    return true
  }

  /** mon.c xkilled() / monkilled() */
  killMonster(mon: GameMonster, byHero: boolean, noCorpse = false): void {
    const L = this.level
    if (Shapeshift.vampRises(this, mon)) return
    const m = mon.monsterClass
    const { x, y } = mon.position
    if (this.lifesavedMonster(mon)) return
    if (mon.mndx !== undefined) {
      const deaths = this.w.deaths ?? (this.w.deaths = [])
      deaths[mon.mndx] = (deaths[mon.mndx] ?? 0) + 1
    }
    mon.currentHP = 0
    if (this.w.hero.ustuck === mon.id) Melee.unstuck(this, mon)
    if (mon.mleashed) Steed.mUnleash(this, mon, false)
    if (mon.ridden) {
      Steed.dismountSteed(this, 'generic')
      mon.currentHP = 0
    }
    if (mon.wsegs) Worm.wormgone(mon)
    // a dead vault guard waits at <0,0> until its corridor is gone (grddead)
    if (!mon.isgd || Vault.grddead(this, mon)) monsterManager.destroyMonster(mon.id)
    if (mon.isshk) Shops.shkgone(this, mon)
    if (mon.mtame && !byHero && !this.cansee(x, y)) this.pline(`You have a sad feeling for a moment, then it passes.`)
    if (mon.mtame && byHero) this.adjalign(-15)
    if (mon.ispriest && byHero) this.adjalign(this.heroAlign() === mon.ispriest.align ? -5 : 2)
    Quest.onMonsterDeath(this, mon, byHero)
    if (Endgame.isWizard(mon)) Endgame.wizdead(this)
    // drop its possessions (relobj)
    for (const o of mon.minvent ?? []) L.placeObject(o, x, y)
    mon.minvent = []
    if (byHero) {
      this.w.hero.kills++
      this.gainExperience(experienceFor(m, mon.level, mon.currentAC))
    }
    // gas spores explode when they die (AT_BOOM)
    const boom = m.attacks.find(a => a.attackType === AT.AT_BOOM)
    if (boom) {
      this.pline(`${this.monName(mon, true)} explodes!`)
      const dmg = this.rng.dice(boom.diceNumber, boom.diceSides)
      if (Math.max(Math.abs(x - this.heroPos.x), Math.abs(y - this.heroPos.y)) <= 1) {
        this.pline(`You are caught in the ${m.name}'s explosion!`)
        this.losehp(dmg, `${m.name}'s explosion`, 'killed by a')
      }
      return
    }
    // death drops: 1 in 6 a random object, sometimes a corpse
    if (byHero && !this.rng.rn2(6) && !(m.generationFlags & GenerationFlags.G_NOCORPSE) && m.symbol !== 'K') {
      L.placeObject(this.randomObject(), x, y)
    }
    const rider = Shapeshift.isRider(m.name)
    if ((rider || (!noCorpse && corpseChance(this.rng, m))) && mon.mndx !== undefined) {
      const corpse = this.newObject(ObjectType.CORPSE, false)
      corpse.corpsenm = mon.mndx
      corpse.age = this.w.turn
      if (rider) corpse.reviveAt = Shapeshift.riderReviveTime(this)
      else if (m.symbol === 'T') {
        // mkobj.c start_corpse_timeout(): a troll comes back, most of the time
        for (let age = 2; age <= 50; age++) {
          if (!this.rng.rn2(37)) {
            corpse.reviveAt = this.w.turn + age
            break
          }
        }
      }
      if (mon.mtame) corpse.wasTame = true
      L.placeObject(corpse, x, y)
    }
  }

  /** teleport.c rloc(): move a monster to a random spot on the level */
  rlocMonster(mon: GameMonster): void {
    const L = this.level
    if (this.w.hero.ustuck === mon.id && !this.w.hero.uswallow) this.w.hero.ustuck = undefined
    const spot = this.randomFreeSpot(L)
    monsterManager.moveMonster(mon.id, { x: spot.x, y: spot.y, z: L.key })
    mon.mtrapped = false
    if (mon.wsegs) Worm.relocateWorm(this, mon, L)
  }

  isDead(): boolean {
    return this.dead
  }

  /** the monster form the hero currently has (youmonst.data) */
  heroForm() {
    const h = this.w.hero
    return h.upolyd !== undefined ? MONSTER_LIST[h.upolyd] : null
  }

  heroIsDemon(): boolean {
    const f = this.heroForm()
    return !!f && (f.flags2 & MonsterFlags2.M2_DEMON) !== 0
  }

  heroIsUndead(): boolean {
    const f = this.heroForm()
    return !!f && (f.flags2 & MonsterFlags2.M2_UNDEAD) !== 0
  }

  /** polyself.c rehumanize(): return to normal form */
  rehumanize(): void {
    Poly.rehumanize(this)
  }

  /** were.c you_unwere() */
  youUnwere(purify: boolean): void {
    Poly.youUnwere(this, purify)
  }

  /** dungeon.c: the five-note passtune of the castle */
  castleTune(): string {
    const d = this.w.dungeon
    if (!d.tune) {
      let t = ''
      for (let i = 0; i < 5; i++) t += String.fromCharCode(65 + this.rng.rn2(7))
      d.tune = t
    }
    return d.tune
  }

  /** wizard mode: answer yes to "Force the gods to be pleased?" */
  wizardForcePrayer = false

  /** the level a magic portal was entered from */
  private portalFrom: LevelId | null = null

  /** exper.c newuexp(level - 1): the experience at the start of a level */
  experienceForLevel(level: number): number {
    return level <= 1 ? 0 : this.experienceManager.getExperienceRequired(level)
  }

  /** throw an object from the hero that isn't in the inventory (venom) */
  throwFromHero(obj: ItemInstance, dx: number, dy: number): void {
    this.w.hero.inv.addItem(obj)
    Actions.throwObject(this, obj, dx, dy, 0)
  }

  /** u.uhave.amulet */
  carryingAmulet(): boolean {
    return this.w.hero.inv.getItems().some(o => o.otyp === ObjectType.AMULET_OF_YENDOR)
  }

  /** teleport.c tele() */
  teleportHero(): void {
    if (this.level.flags.noteleport) {
      this.pline('A mysterious force prevents you from teleporting!')
      return
    }
    if (Endgame.haveAmulet(this) && !this.rng.rn2(3)) {
      this.pline('You feel disoriented for a moment.')
      return
    }
    if (this.controlledTeleport()) return
    const spot = this.randomFreeSpot(this.level)
    this.teleportHeroTo(spot.x, spot.y)
  }

  /** teleport.c teleok(): a square the hero may teleport to */
  private teleok(x: number, y: number): boolean {
    const L = this.level
    if (!L.isOk(x, y) || L.trapAt(x, y)) return false
    if (monsterManager.getMonsterAt(x, y, this.z) && !(x === this.heroPos.x && y === this.heroPos.y)) return false
    if (!L.isPassable(x, y) && !this.hasIntrinsic('passes_walls')) return false
    return !L.isPoolAt(x, y) && !L.isLavaAt(x, y)
  }

  /** tele(): with teleport control (and not stunned), the hero picks the spot; true if that took over */
  private controlledTeleport(): boolean {
    if (!(this.hasIntrinsic('teleport_control') && !this.w.hero.timeouts.stun) && this.gameMode !== 'wizard') return false
    if (this.w.hero.helpless > 0) {
      this.pline('Being unconscious, you cannot control your teleport.')
      return false
    }
    const steed = this.w.hero.usteed ? monsterManager.getMonster(this.w.hero.usteed) : undefined
    this.getpos(`Where do you${steed ? ` and ${this.monName(steed)}` : ''} want to be teleported?`, cc => {
      if (!cc) return
      if (this.teleok(cc.x, cc.y)) {
        this.teleportHeroTo(cc.x, cc.y)
        return
      }
      this.pline('Sorry...')
      const spot = this.randomFreeSpot(this.level)
      this.teleportHeroTo(spot.x, spot.y)
    })
    return true
  }

  /** teleport.c scrolltele(): the uncursed, unconfused scroll of teleportation */
  scrollTele(scroll: ItemInstance): void {
    if (this.level.flags.noteleport && this.gameMode !== 'wizard') {
      this.pline('A mysterious force prevents you from teleporting!')
      return
    }
    if ((Endgame.haveAmulet(this) || this.level.special?.startsWith('wizard')) && !this.rng.rn2(3)) {
      this.pline('You feel disoriented for a moment.')
      return
    }
    if (this.controlledTeleport()) return
    if (scroll.blessed) {
      this.yn('Do you wish to teleport?', c => {
        if (c === 'n') return
        const spot = this.randomFreeSpot(this.level)
        this.teleportHeroTo(spot.x, spot.y)
      })
      return
    }
    const spot = this.randomFreeSpot(this.level)
    this.teleportHeroTo(spot.x, spot.y)
  }

  /** teleport.c teleds() */
  teleportHeroTo(x: number, y: number): void {
    const from = { ...this.heroPos }
    const ball = Punish.findBall(this)
    if (ball && !ball.carried && ball.at) {
      this.level.removeObject(ball.obj, ball.at.x, ball.at.y)
      this.level.placeObject(ball.obj, x, y)
    }
    const wasInVault = Vault.vaultOccupied(this) >= 0
    this.w.hero.player.position = { x, y }
    this.w.hero.utrap = 0
    this.w.hero.utraptype = ''
    this.afterHeroMoved(from)
    if (wasInVault && Vault.vaultOccupied(this) < 0) {
      const grd = Vault.findgd(this)
      if (grd) Vault.uleftvault(this, grd)
    }
    this.spoteffects()
  }

  /** a monster fell through a hole or was level-teleported off this level */
  monsterLeavesLevel(mon: GameMonster, toDlevel: number | null): void {
    const L = this.level
    const d = dungeonOf(this.w.dungeon, L.id)
    const dlevel = toDlevel ?? this.rng.rnd(d.numLevels)
    const target: LevelId = { dnum: L.id.dnum, dlevel: Math.min(Math.max(1, dlevel), d.numLevels) }
    const key = levelKey(target)
    const dest = this.w.levels.get(key)
    if (!dest || sameLevel(target, L.id)) {
      // not generated yet: the monster is lost to the hero
      monsterManager.destroyMonster(mon.id)
      return
    }
    const spot = this.randomFreeSpot(dest)
    monsterManager.moveMonster(mon.id, { x: spot.x, y: spot.y, z: key })
    mon.mtrapped = false
  }

  /** polymorph a monster (newcham with a random form) */
  polymorphMonster(mon: GameMonster): void {
    for (let tries = 0; tries < 50; tries++) {
      const idx = this.rng.rn2(MONSTER_LIST.length - 1)
      const m = MONSTER_LIST[idx]
      if (m.generationFlags & (GenerationFlags.G_NOGEN | GenerationFlags.G_UNIQ)) continue
      const seen = this.canSeeMonster(mon)
      const before = this.monName(mon, true)
      mon.monsterClass = m
      mon.mndx = idx
      mon.level = Math.max(0, m.level)
      mon.maxHP = Math.max(1, this.rng.dice(Math.max(1, m.level), 8))
      mon.currentHP = Math.min(mon.currentHP, mon.maxHP)
      if (seen) this.pline(`${before} turns into ${/^[aeiou]/i.test(m.name) ? 'an' : 'a'} ${m.name}!`)
      return
    }
  }

  /** dog.c tamedog() */
  tamedog(mon: GameMonster, food: ItemInstance | null): boolean {
    return Pets.tamedog(this, mon, food)
  }

  /** read.c seffects() for scrolls applied by traps and the like */
  readScrollEffect(obj: ItemInstance): void {
    Actions.seffects(this, obj)
  }

  /** do.c fall_through() through a newly dug hole */
  fallThrough(td: boolean): void {
    Traps.fallThrough(this, td)
  }

  private dyingConfirmed = false

  /** cmd.c wizard-mode commands (^W ^F ^G ^I ^V ^T ^E) */
  private wizardCommand(key: string): boolean {
    switch (key) {
      case 'w': Actions.makewish(this); return true
      case 'f': {
        const fake = this.newObject(ObjectType.SCR_MAGIC_MAPPING, false)
        Actions.seffects(this, fake)
        return true
      }
      case 'g':
        this.getlin('Create what kind of monster?', text => {
          if (!text) return
          const spot = this.nearbyFree(this.heroPos)
          if (!spot || !this.createMonsterAt(text.trim(), spot.x, spot.y)) this.pline('No such monster.')
        })
        return true
      case 'i':
        for (const item of this.w.hero.inv.getItems()) {
          this.w.knowledge.discover(item.otyp)
          item.known = true
          item.bknown = true
          if (item.oartifact) Naming.discoverArtifact(this, item.oartifact)
        }
        this.pline('You identify all of your possessions.')
        return true
      case 'v':
        this.getlin('To what level do you want to teleport? (depth, or oracle, bigroom, mines [n], minetown, minend, sokoban [n], portal, quest [n], locate, goal, earth, air, fire, water, astral)', text => {
          const t = (text ?? '').trim().toLowerCase()
          const n = parseInt(t, 10)
          if (/^\d+$/.test(t)) {
            if (!n || n > 50) { this.pline('Never mind.'); return }
            this.changeLevelTo(n)
            return
          }
          // a special level or a branch by name (the wizard-mode level teleport menu)
          const d = this.w.dungeon
          const word = t.split(/\s+/)[0]
          const arg = parseInt(t.split(/\s+/)[1] ?? '', 10)
          let id: LevelId | null = null
          const special = (prefix: string) => {
            const e = Object.entries(d.specials).find(([, v]) => v.startsWith(prefix))
            return e ? { dnum: parseInt(e[0].split(':')[0], 10), dlevel: parseInt(e[0].split(':')[1], 10) } : null
          }
          if (word === 'mines') id = { dnum: DungeonNum.MINES, dlevel: Math.min(arg || 1, d.dungeons[DungeonNum.MINES].numLevels) }
          else if (word === 'sokoban') id = { dnum: DungeonNum.SOKOBAN, dlevel: Math.min(Math.max(arg || 4, 1), 4) }
          else if (word === 'minetown') id = special('minetn')
          else if (word === 'minend') id = special('minend')
          else if (word === 'oracle') id = special('oracle')
          else if (word === 'bigroom') id = special('bigrm')
          else if (word === 'medusa') id = special('medusa')
          else if (word === 'castle') id = special('castle')
          else if (word === 'valley') id = special('valley')
          else if (word === 'gehennom') id = { dnum: DungeonNum.GEHENNOM, dlevel: Math.min(Math.max(arg || 1, 1), d.dungeons[DungeonNum.GEHENNOM].numLevels - 1) }
          else if (['juiblex', 'orcus', 'asmodeus', 'baalz', 'wizard1', 'wizard2', 'wizard3', 'fakewiz1', 'fakewiz2', 'sanctum'].includes(word)) id = special(word)
          else if (word === 'vlad' || word === 'tower') id = { dnum: DungeonNum.VLAD, dlevel: Math.min(Math.max(arg || 3, 1), 3) }
          else if (['earth', 'air', 'fire', 'water', 'astral', 'rogue'].includes(word)) id = special(word)
          else if (word === 'quest' || word === 'home') id = { dnum: DungeonNum.QUEST, dlevel: Math.min(Math.max(arg || 1, 1), d.dungeons[DungeonNum.QUEST].numLevels) }
          else if (word === 'locate') id = { dnum: DungeonNum.QUEST, dlevel: 3 }
          else if (word === 'goal' || word === 'nemesis') id = { dnum: DungeonNum.QUEST, dlevel: d.dungeons[DungeonNum.QUEST].numLevels }
          else if (word === 'portal') id = Object.values(d.branches).find(b => b.to.dnum === DungeonNum.QUEST)?.from ?? null
          else if (word === 'knox' || word === 'ludios') id = this.w.dungeon.dungeons[DungeonNum.KNOX].depthStart ? { dnum: DungeonNum.KNOX, dlevel: 1 } : null
          if (!id) { this.pline(word === 'bigroom' ? 'There is no big room in this dungeon.' : 'Never mind.'); return }
          this.scheduleGoto(id, 'random')
          this.runPendingGoto()
        })
        return true
      case 't': this.teleportHero(); return true
      case 'e':
        for (let i = 0; i < 20; i++) Actions.dosearch0(this, true)
        return true
    }
    return false
  }

  /** end.c savelife(): back from the brink */
  private savelife(how: string): void {
    const h = this.w.hero
    const p = h.player
    const t = h.timeouts
    const uhpmin = Math.max(2 * p.level, 10)
    if (p.maxHitPoints < uhpmin) p.maxHitPoints = uhpmin
    p.hitPoints = p.maxHitPoints
    if (h.upolyd !== undefined && h.mhmax) h.mh = h.mhmax
    if (h.hunger < 500 || how === 'choking') {
      h.hunger = 900
      h.uhs = HungerState.NOT_HUNGRY
    }
    t.stoned = 0
    if (t.sick === 1 || how === 'sickness') t.sick = 0
    if (how === 'turned into slime') t.slimed = 0
    if (h.utrap && h.utraptype === 'lava') { h.utrap = 0; h.utraptype = '' }
    h.player.intrinsics.delete('unchanging')
    this.makeHelpless(1, 'recovering', 'You survived that attempt on your life.')
  }

  /** end.c done() */
  done(how: string, death: string): void {
    if (this.dead) return
    const mortal = how !== 'quit' && how !== 'escaped' && how !== 'ascended'
    const h0 = this.w.hero
    if (mortal) h0.umortality = (h0.umortality ?? 0) + 1
    const amulet = h0.inv.getEquipped(EquipmentSlot.AMULET)
    if (mortal && amulet?.otyp === ObjectType.AMULET_OF_LIFE_SAVING) {
      // end.c: Lifesaved
      this.pline('But wait...')
      this.w.knowledge.discover(ObjectType.AMULET_OF_LIFE_SAVING)
      this.pline(`Your medallion ${!this.heroBlind() ? 'begins to glow' : 'feels warm'}!`)
      if (how === 'choking') this.pline('You vomit ...')
      this.pline('You feel much better!')
      this.pline('The medallion crumbles to dust!')
      h0.inv.takeOff(amulet)
      h0.inv.removeItem(amulet)
      this.adjAttrib('constitution', -1, true)
      this.savelife(how)
      if (how !== 'genocide') return
      this.pline('Unfortunately you are still genocided...')
    }
    if (this.gameMode !== 'normal' && mortal && !this.dyingConfirmed) {
      // end.c: "Die?" in wizard/explore mode; refusing restores the hero
      this.pline('Die? [yn] (n)')
      this.pline(`OK, so you don\x27t ${how === 'choking' ? 'choke' : 'die'}.`)
      this.savelife(how)
      return
    }
    this.dead = true
    this.stopOccupation()
    this.mode = { kind: 'normal' }
    const h = this.w.hero
    const p = h.player
    const gold = h.inv.getItems().filter(i => i.otyp === ObjectType.GOLD_PIECE).reduce((s, i) => s + i.quan, 0)
    let tmp = Math.max(0, gold - h.umoney0)
    const died = how !== 'escaped' && how !== 'quit' && how !== 'ascended'
    if (died) tmp -= Math.floor(tmp / 10)
    let score = h.urexp + tmp + 50 * (h.deepest - 1)
    if (h.deepest > 20) score += 1000 * (h.deepest > 30 ? 10 : h.deepest - 20)
    // end.c: ascending doubles the score
    if (how === 'ascended') score *= 2
    const rank = this.heroRank()
    const deathText = how === 'escaped' ? 'escaped the dungeon' : how === 'quit' ? 'quit' : death
    const entry: HighScore = {
      name: p.name, role: p.role, race: p.race, score, depth: this.w.depth, turn: this.w.turn,
      death: deathText, date: new Date().toISOString().slice(0, 10)
    }
    const scores = this.recordScore(entry)
    // identify everything for the final inventory listing (DYWYPI)
    for (const item of h.inv.getItems()) {
      this.w.knowledge.discover(item.otyp)
      item.known = true
      item.bknown = true
    }
    const verb = how === 'escaped' ? 'escaped' : how === 'quit' ? 'quit' : 'died'
    // the game is over: no checkpoint may bring it back
    this.saveGeneration++
    void this.saveManager.deleteSave(SAVE_ID).catch(() => undefined).then(() => this.refreshSaveFlag())
    // end.c disclose(): the "Do you want ..." questions come before the tombstone
    this.disclose(() => this.finishGame(how, death, deathText, score, scores, rank, verb, died))
  }

  /** end.c disclose(): possessions, attributes, vanquished, genocided, conduct, overview */
  private disclose(finish: () => void): void {
    const h = this.w.hero
    const steps: Array<(next: () => void, stop: () => void) => void> = []
    // the disclose option: per category y/n (ask, with that default), + (show), - (skip), ? / # (vanquished sort)
    const mode = (cat: string) => this.options.disclose.match(new RegExp(`([-ynq+?#])${cat}`))?.[1] ?? 'n'
    const ask = (q: string, choices: string, show: (c: string, next: () => void) => void, cat: string) =>
      (next: () => void, stop: () => void) => {
        const m = mode(cat)
        if (m === '+' || m === '#') return show('y', next)
        if (m === '-') return next()
        this.yn(q, c => {
          if (c === 'q') return stop()
          if (c === 'y' || c === 'a') return show(c, next)
          next()
        }, choices, m === '?' ? (choices.includes('a') ? 'a' : 'y') : m === 'y' ? 'y' : m === 'q' ? 'q' : 'n')
      }
    if (h.inv.size) {
      steps.push(ask('Do you want your possessions identified?', 'ynq', (_c, next) => {
        const entries = h.inv.sections(this.w.knowledge).flatMap(sec => [
          { text: sec.heading, heading: true },
          ...sec.lines.map(l => ({ letter: l.letter, text: l.text }))
        ])
        this.menu('', entries, 'none', () => {
          // container_contents(): what each carried container holds
          const boxes = h.inv.getItems().filter(o => (o.contents ?? []).length)
          const showBox = (i: number): void => {
            if (i >= boxes.length) return next()
            const b = boxes[i]
            for (const o of b.contents!) {
              this.w.knowledge.discover(o.otyp)
              o.known = o.bknown = true
            }
            this.textWindow(`Contents of ${this.itemName(b).replace(/^(an?|the) /, 'the ')}:`, b.contents!.map(o => this.itemName(o)), () => showBox(i + 1))
          }
          showBox(0)
        })
      }, 'i'))
    }
    steps.push(ask('Do you want to see your attributes?', 'ynq', (_c, next) => {
      this.enlightenment()
      this.afterOverlays(next)
    }, 'a'))
    const deaths = this.w.deaths ?? []
    const killed = MONSTER_LIST.map((_m, i) => i).filter(i => (deaths[i] ?? 0) > 0)
    if (killed.length) {
      steps.push(ask('Do you want an account of creatures vanquished?', 'ynaq', (_c, next) => {
        // vanq_sortmode traditional: highest level first, then monster order
        killed.sort((a, b) => MONSTER_LIST[b].level - MONSTER_LIST[a].level || a - b)
        const uniq = (i: number) => (MONSTER_LIST[i].generationFlags & GenerationFlags.G_UNIQ) !== 0 && MONSTER_LIST[i].name !== 'high priest'
        let total = 0
        const lines = killed.map(i => {
          const n = deaths[i]
          total += n
          const m = MONSTER_LIST[i]
          let buf: string
          if (uniq(i)) {
            buf = `${m.flags2 & MonsterFlags2.M2_PNAME ? '' : 'the '}${m.name}`
            if (n > 1) buf += n === 2 ? ' (twice)' : n === 3 ? ' (thrice)' : ` (${n} times)`
          } else buf = n === 1 ? an(m.name) : `${String(n).padStart(3)} ${makeplural(m.name)}`
          const pfx = /^the /i.test(buf) ? 0 : /^an /i.test(buf) ? 1 : /^a /i.test(buf) ? 2 : !/[0-9]/.test(buf[2]) ? 4 : 0
          return ' '.repeat(pfx) + buf
        })
        if (killed.length > 1) lines.push('', `${total} creatures vanquished.`)
        this.textWindow('Vanquished creatures:', ['', ...lines], next)
      }, 'v'))
    }
    const genocided = new Set(this.w.genocided ?? [])
    // makemon.c: a species is extinct once its birth limit is reached
    const born = this.w.born ?? []
    const extinct = MONSTER_LIST.map((_m, i) => i).filter(i => !genocided.has(i) && !(MONSTER_LIST[i].generationFlags & (GenerationFlags.G_UNIQ | GenerationFlags.G_NOGEN)) &&
      (born[i] ?? 0) >= (MONSTER_LIST[i].flags2 & MonsterFlags2.M2_NASTY ? 60 : 120))
    if (genocided.size || extinct.length) {
      const ng = genocided.size
      const ne = extinct.length
      steps.push(ask(`Do you want a list of ${ne && !ng ? 'extinct ' : ''}species${ng ? ' genocided' : ''}${ne && ng ? ' and extinct' : ''}?`, 'ynq', (_c, next) => {
        const lines = ['']
        MONSTER_LIST.forEach((m, i) => {
          if (genocided.has(i)) lines.push(` ${makeplural(m.name)}`)
          else if (extinct.includes(i)) lines.push(` ${makeplural(m.name)} (extinct)`)
        })
        lines.push('')
        if (ng) lines.push(`${ng} species genocided.`)
        if (ne) lines.push(`${ne} species extinct.`)
        this.textWindow(`${ng ? 'Genocided' : 'Extinct'}${ne && ng ? ' or extinct' : ''} species:`, lines, next)
      }, 'g'))
    }
    steps.push(ask('Do you want to see your conduct?', 'ynq', (_c, next) => {
      const lines = Conduct.conductLines(this, true)
      this.textWindow(lines[0], lines.slice(1), next)
    }, 'c'))
    steps.push(ask('Do you want to see the dungeon overview?', 'ynq', (_c, next) => {
      this.doOverview()
      this.afterOverlays(next)
    }, 'o'))
    let done = false
    const stop = () => {
      if (done) return
      done = true
      finish()
    }
    const run = (i: number): void => {
      if (i >= steps.length) return stop()
      steps[i](() => run(i + 1), stop)
    }
    run(0)
  }

  /** run something once the text windows now showing are dismissed */
  private afterOverlays(then: () => void): void {
    const last = this.overlayQueue.length ? this.overlayQueue[this.overlayQueue.length - 1] : this.overlay
    if (!last) return then()
    const prev = last.onClose
    last.onClose = () => {
      prev?.()
      then()
    }
  }

  /** the tombstone, the score and bones once the questions are done */
  private finishGame(how: string, death: string, deathText: string, score: number, scores: HighScore[], rank: string, verb: string, died: boolean): void {
    const h = this.w.hero
    const p = h.player
    this.gameOver = {
      title: how === 'escaped' || how === 'quit' ? `Goodbye ${p.name} the ${rank}...` : 'REST IN PEACE',
      lines: [
        `${p.name} the ${rank}`,
        `${deathText[0].toUpperCase()}${deathText.slice(1)}`,
        `on dungeon level ${this.w.depth}, with ${score} points,`,
        `after ${this.w.turn} moves and ${h.kills} kills.`,
        `You ${verb} as a level ${p.level} ${p.race.toLowerCase()} ${p.role.toLowerCase()}.`
      ],
      score,
      highScores: scores
    }
    // end.c: a death may leave bones for a later game
    if (died && Bones.canMakeBones(this)) Bones.savebones(this, death)
    this.phase = 'gameover'
    this.emit()
  }

  private recordScore(entry: HighScore): HighScore[] {
    let list: HighScore[] = []
    try {
      list = JSON.parse(localStorage.getItem(HIGHSCORE_KEY) ?? '[]')
    } catch {
      list = []
    }
    list.push(entry)
    list.sort((a, b) => b.score - a.score)
    list = list.slice(0, 20)
    try {
      localStorage.setItem(HIGHSCORE_KEY, JSON.stringify(list))
    } catch {
      // storage unavailable: keep the in-memory list
    }
    return list
  }

  getHighScores(): HighScore[] {
    try {
      return JSON.parse(localStorage.getItem(HIGHSCORE_KEY) ?? '[]')
    } catch {
      return []
    }
  }

  returnToTitle(): void {
    this.phase = 'title'
    this.gameOver = null
    this.emit()
  }

  /* ---------------- information commands ---------------- */

  /** sounds.c dochat() */
  private dochat(dx: number, dy: number): boolean {
    const x = this.heroPos.x + dx
    const y = this.heroPos.y + dy
    if (!dx && !dy) {
      this.pline('Talking to yourself is a bad habit for a dungeoneer.')
      return false
    }
    const mon = this.monsterAt(x, y)
    if (!mon || !this.canSeeMonster(mon)) {
      this.pline("I don't see anybody there.")
      return false
    }
    if (mon.ispriest) {
      priestTalk(this, mon)
      return true
    }
    if (mon.isshk) {
      const s = mon.isshk
      if (mon.disposition === MonsterDisposition.HOSTILE) this.pline(`${Shops.shkName(mon)} mentions how much ${mon.female ? 'she' : 'he'} dislikes non-paying customers.`)
      else if (s.bill.length) this.pline(`${Shops.shkName(mon)} says that your bill comes to ${s.bill.reduce((t, b) => t + b.price * b.quan, 0)} zorkmids.`)
      else if (s.robbed) this.pline(`${Shops.shkName(mon)} complains about a recent robbery.`)
      else this.pline(`${Shops.shkName(mon)} talks about the problem of shoplifters.`)
      return true
    }
    if (mon.monsterClass.name === 'Oracle') {
      Oracle.doconsult(this, mon)
      return true
    }
    if (mon.aiState !== MonsterAIState.SLEEPING && !(mon.frozenTimer ?? 0) && Quest.questChat(this, mon)) return true
    Pets.domonnoise(this, mon)
    return true
  }

  /** sit.c dosit() */
  private dosit(): boolean {
    const L = this.level
    const { x, y } = this.heroPos
    const t = L.trapAt(x, y)
    if (Traps.Levitation(this)) {
      this.pline('You tumble in place.')
      return true
    }
    if (t && t.tseen) {
      if (isPit(t.ttyp)) this.pline('You sit down in the pit.')
      else {
        this.pline(`You sit down on the ${TRAP_DEFS[t.ttyp].name}.`)
        Traps.dotrap(this, t, { force: true })
      }
      return true
    }
    // polymorphed into an egg-layer, sitting lays an egg
    if (Food.layEgg(this)) return true
    if (L.at(x, y).typ === Terrain.THRONE) {
      Furniture.sitOnThrone(this)
      return true
    }
    if (L.at(x, y).typ === Terrain.SINK) {
      Furniture.sitOnSink(this)
      return true
    }
    this.pline(L.objectsAt(x, y).length ? `You sit on ${this.itemName(L.objectsAt(x, y)[L.objectsAt(x, y).length - 1])}.` : 'Having fun sitting on the floor?')
    return true
  }

  /** dungeon.c dooverview(): the levels visited so far */
  /** the end-of-game dungeon overview window */
  private doOverview(): void {
    const lines: string[] = []
    for (const d of this.overview()) {
      lines.push(`${d.name}: levels ${d.from} to ${d.to}`)
      for (const L of d.levels) {
        lines.push(`   Level ${L.depth}${L.here ? ' <- you are here' : ''}${L.notes.length ? `: ${L.notes.join(', ')}` : ''}`)
        if (L.annotation) lines.push(`      "${L.annotation}"`)
      }
    }
    this.textWindow('Dungeon overview', lines)
  }

  /** dungeon.c dooverview(): the dungeons and the levels visited, with what is notable on each (the Dungeon tab) */
  private overview(): DungeonOverview[] {
    const out: DungeonOverview[] = []
    for (const d of this.w.dungeon.dungeons) {
      const visited = [...this.w.levels.values()].filter(L => L.id.dnum === d.dnum).sort((a, b) => a.depth - b.depth)
      if (!visited.length) continue
      const entry: DungeonOverview = { name: d.name, from: d.depthStart, to: d.depthStart + d.numLevels - 1, levels: [] }
      out.push(entry)
      for (const L of visited) {
        const notes: string[] = []
        if (L.special === 'oracle') notes.push('oracle')
        if (L.flags.town) notes.push('a town')
        if (L.special?.startsWith('soko')) notes.push('Sokoban')
        if (L.special?.startsWith('bigrm')) notes.push('a very big room')
        const shops = L.rooms.filter(r => r.rtype >= RoomType.SHOPBASE).length
        if (shops) notes.push(shops > 1 ? `${shops} shops` : 'a shop')
        if (L.rooms.some(r => r.rtype === RoomType.TEMPLE)) notes.push('a temple')
        if ([...L.locs].some(col => col.some(l => l.typ === Terrain.ALTAR && l.seenOnce))) notes.push('an altar')
        if (L.sstairs && L.sstairs.to) {
          const br = this.w.dungeon.dungeons[L.sstairs.to.dnum]
          notes.push(`stairs ${L.sstairs.up ? 'up' : 'down'} to ${br.name}`)
        }
        entry.levels.push({ depth: L.depth, here: sameLevel(L.id, this.w.uz), notes, annotation: L.flags.annotation })
      }
    }
    return out
  }

  /** cmd.c doattributes() (^X), for the Attributes tab: who the hero is, and the skills it has */
  private attributesView(): AttributesView {
    const h = this.w.hero
    const p = h.player
    const names = ['', 'dagger', 'knife', 'axe', 'pick-axe', 'short sword', 'broadsword', 'long sword', 'two-handed sword',
      'scimitar', 'saber', 'club', 'mace', 'morning star', 'flail', 'hammer', 'quarterstaff', 'polearms', 'spear', 'trident',
      'lance', 'bow', 'sling', 'crossbow', 'dart', 'shuriken', 'boomerang', 'whip', 'unicorn horn', 'attack spells',
      'healing spells', 'divination spells', 'enchantment spells', 'clerical spells', 'escape spells', 'matter spells',
      'bare handed combat', 'two weapon combat', 'riding']
    const lvl = ['Restricted', 'Unskilled', 'Basic', 'Skilled', 'Expert', 'Master', 'Grand Master']
    const skills: AttributesView['skills'] = []
    h.skills.forEach((sk, i) => {
      if (!i || sk.level <= 0) return
      const needed = sk.level < sk.max ? practiceNeeded(sk.level) : 0
      skills.push({
        name: names[i], level: lvl[sk.level], max: lvl[sk.max], practice: sk.advance, needed,
        canAdvance: !!needed && sk.advance >= needed && h.weaponSlots >= slotsRequired(i, sk.level)
      })
    })
    // Luck fades toward its base (+1 at full moon, -1 on Friday the 13th; timeout.c nh_timeout),
    // faster with the Amulet or an angry god, unless a luckstone holds it
    const luck = this.luckTotal()
    const baseluck = (this.moonphase === Moon.FULL_MOON ? 1 : 0) - (this.friday13 ? 1 : 0)
    const stone = h.inv.getItems().some(o => o.otyp === ObjectType.LUCKSTONE)
    const fade = Endgame.haveAmulet(this) || h.ugangr ? 300 : 600
    const why = this.moonphase === Moon.FULL_MOON ? 'the full moon' : this.friday13 ? 'Friday the 13th' : ''
    const luckNote = h.luck === baseluck ? (why ? ` (${why})` : '')
      : stone ? ' (your luckstone may keep it from fading)'
      : ` (fades by 1 every ${fade} turns toward ${baseluck > 0 ? '+' : ''}${baseluck})`
    const pray = Pray.prayerOutlook(this)
    // who you are, experience, location and the turn are on the Character tab; the deepest level is in the Dungeon tab
    const facts: Array<[string, string]> = [
      ['Alignment record', `${h.alignRecord}`],
      ['Luck', `${luck > 0 ? '+' : ''}${luck}${luckNote}`],
      ['Prayer', `${pray.text} (prayer timeout ${h.prayerTimeout})`],
      ['God anger', `${h.ugangr ?? 0}`],
      ['Skill slots', `${h.weaponSlots}`]
    ]
    if (h.ublessed) facts.push(['Divine protection', `${h.ublessed} AC`])
    if (h.umortality) facts.push(['Saved from death', `${h.umortality} time${h.umortality === 1 ? '' : 's'}`])
    // attrib.c exerper()/exerchk(): exercise builds up until the next check
    const aexe = h.aexe ?? {}
    return {
      facts,
      prayerSafe: pray.safe,
      exercise: (['strength', 'dexterity', 'constitution', 'wisdom'] as const).map(a => ({ attr: a, value: aexe[a] ?? 0 })),
      nextExerciseCheck: Math.max(0, (h.nextAttribCheck ?? 600) - this.w.turn),
      intrinsics: [...p.intrinsics],
      skills
    }
  }

  /**
   * the Conditions section: everything timed or situational about the hero,
   * with the turns left where there is a count (the botl conditions name
   * their hilite_status field)
   */
  private conditionsView(): ConditionView[] {
    const h = this.w.hero
    const t = h.timeouts
    const out: ConditionView[] = []
    const turns = (n: number) => `${n} turn${n === 1 ? '' : 's'} left`
    const add = (name: string, detail?: string, field?: string) => out.push({ name, detail, field })
    const enc = ENCUMBRANCE_NAMES[h.inv.capacity(this.carryStats())]
    if (enc) add(enc, 'carrying too much slows you', 'carrying-capacity')
    if (t.stoned) add('Turning to stone', turns(t.stoned), 'condition-Stone')
    if (t.slimed) add('Turning into slime', turns(t.slimed), 'condition-Slime')
    if (t.strangled) add('Being strangled', turns(t.strangled))
    if (t.sick) add(t.sickVomitable ? 'Food poisoning' : 'Ill', turns(t.sick), 'condition-FoodPois')
    if (t.vomiting) add('Nauseated', turns(t.vomiting))
    if (this.heroBlind()) {
      const how = t.blind ? turns(t.blind) : h.ucreamed ? `cream on your face, ${turns(h.ucreamed)}` : 'blindfolded'
      add('Blind', how, 'condition-Blind')
    }
    if (t.confusion) add('Confused', turns(t.confusion), 'condition-Conf')
    if (t.stun) add('Stunned', turns(t.stun), 'condition-Stun')
    if (t.hallu) add('Hallucinating', turns(t.hallu), 'condition-Hallu')
    if (h.helpless) add(h.helplessReason.includes('sleep') ? 'Asleep' : 'Helpless', `${h.helplessReason ? h.helplessReason + ', ' : ''}${turns(h.helpless)}`,
      h.helplessReason.includes('sleep') ? 'condition-Sleep' : 'condition-Paralyzed')
    if (Traps.Levitation(this)) add('Levitating', t.levitation ? turns(t.levitation) : 'from something you wear', 'condition-Lev')
    if (h.utrap) add('Trapped', `${h.utraptype ? `in a ${h.utraptype === 'beartrap' ? 'bear trap' : h.utraptype === 'infloor' ? 'the floor' : h.utraptype}, ` : ''}${turns(h.utrap)}`, 'condition-Trapped')
    if (t.woundedLegs) add('Wounded legs', turns(t.woundedLegs))
    if (t.deaf) add('Deaf', turns(t.deaf))
    if (t.glib) add('Slippery fingers', turns(t.glib))
    if (t.sleepy) add('Drowsy', `you nod off in ${t.sleepy} turn${t.sleepy === 1 ? '' : 's'}`)
    if (t.fast) add('Very fast', turns(t.fast))
    if (t.seeInvis) add('Seeing invisible', turns(t.seeInvis))
    if (t.invis) add('Invisible', turns(t.invis))
    if (t.detectMonsters) add('Sensing monsters', turns(t.detectMonsters))
    if (h.upolyd !== undefined) add(`Polymorphed into ${an(MONSTER_LIST[h.upolyd]?.name ?? 'monster')}`, h.mtimedone ? turns(h.mtimedone) : undefined)
    if (h.ulycn !== undefined) add('Lycanthropy', `infected by ${an(MONSTER_LIST[h.ulycn]?.name ?? 'werecreature')}`)
    if (h.usteed) { const steed = Steed.steedOf(this); add('Riding', steed ? this.monName(steed) : undefined) }
    if (h.punished) add('Punished', 'chained to a heavy iron ball')
    if (h.spellProtection) add('Spell protection', `${h.spellProtection} AC, fading`)
    if (h.umconf) add('Hands glowing red', `the next ${h.umconf} hit${h.umconf === 1 ? '' : 's'} confuse${h.umconf === 1 ? 's' : ''}`)
    if (h.uinvault) add('In a vault', `a guard comes in ${Vault.VAULT_GUARD_TIME - (h.uinvault % Vault.VAULT_GUARD_TIME)} turns`)
    if (h.sokobanPenalties) add('Sokoban penalties', `${h.sokobanPenalties} (each cost Luck)`)
    if (h.udemigod && h.udgCnt) add('The Wizard of Yendor', `comes back in ${h.udgCnt} turns`)
    for (const acct of Shops.shopAccounts(this)) {
      if (acct.owe) add('Shop bill', `${acct.owe} zorkmids owed to ${acct.name}`)
      if (acct.credit) add('Shop credit', `${acct.credit} zorkmids with ${acct.name}`)
    }
    return out
  }

  /** cmd.c enlightenment(MAGICENLIGHTENMENT): what the hero is, plainly told */
  enlightenment(): void {
    const h = this.w.hero
    const rec = h.alignRecord
    const piety = rec >= 20 ? 'piously' : rec > 13 ? 'devoutly' : rec > 8 ? 'fervently' : rec > 3 ? 'stridently'
      : rec === 3 ? '' : rec > 0 ? 'haltingly' : rec === 0 ? 'nominally' : rec >= -3 ? 'strayed' : rec >= -8 ? 'sinned' : 'transgressed'
    const align = h.player.alignment.toLowerCase()
    const lines = ['Current Attributes:', '']
    lines.push(rec >= 0 ? `You are ${piety ? piety + ' ' : ''}aligned.` : `You have ${piety}.`)
    lines.push(`You are ${align}.`)
    if (this.luckTotal()) lines.push(`You are ${Math.abs(this.luckTotal()) >= 10 ? 'extremely' : Math.abs(this.luckTotal()) >= 5 ? 'very' : ''}${Math.abs(this.luckTotal()) >= 5 ? ' ' : ''}${this.luckTotal() > 0 ? 'lucky' : 'unlucky'}.`)
    const says: Record<string, string> = {
      fire_resistance: 'You are fire resistant.', cold_resistance: 'You are cold resistant.', sleep_resistance: 'You are sleep resistant.',
      shock_resistance: 'You are shock resistant.', poison_resistance: 'You are poison resistant.', disint_resistance: 'You are disintegration-resistant.',
      acid_resistance: 'You are acid resistant.', stone_resistance: 'You are petrification resistant.', magic_resistance: 'You are magic-protected.',
      reflection: 'You have reflection.', see_invisible: 'You see invisible.', telepathy: 'You are telepathic.', warning: 'You are warned.',
      searching: 'You have automatic searching.', infravision: 'You have infravision.', invisible: 'You are invisible.', stealth: 'You are stealthy.',
      speed: 'You are fast.', regeneration: 'You regenerate.', teleportitis: 'You have teleportitis.', teleport_control: 'You have teleport control.',
      polymorph: 'You are polymorphing.', polymorph_control: 'You have polymorph control.', levitation: 'You are levitating.', conflict: 'You cause conflict.',
      free_action: 'You have free action.', slow_digestion: 'You have slower digestion.', hunger: 'You hunger rapidly.', aggravate_monster: 'You aggravate monsters.',
      clairvoyant: 'You are clairvoyant.', displaced: 'You are displaced.', unchanging: 'You can not change from your current form.', fumbling: 'You fumble.'
    }
    for (const [prop, text] of Object.entries(says)) if (this.hasIntrinsic(prop)) lines.push(text)
    if (h.timeouts.levitation && !lines.includes(says.levitation)) lines.push(says.levitation)
    this.textWindow('Current Attributes', lines.slice(2))
  }

  /** invent.c hold_another_object(): into the pack, or onto the floor if it can't be carried */
  holdAnotherObject(obj: ItemInstance, dropMsg: string): void {
    const inv = this.w.hero.inv
    const before = inv.capacity(this.carryStats())
    if (inv.getItems().length >= 52 || inv.capacity(this.carryStats(), weight(obj)) > before) {
      this.pline(dropMsg)
      this.level.placeObject(obj, this.heroPos.x, this.heroPos.y)
      return
    }
    const held = inv.addItem(obj)
    this.pline(`${held.invlet} - ${this.itemName(held)}.`)
  }

  /** weapon.c enhance_weapon_skill() */
  private doEnhance(): void {
    const h = this.w.hero
    const lvl = ['Restricted', 'Unskilled', 'Basic', 'Skilled', 'Expert', 'Master', 'Grand Master']
    const names: Record<number, string> = {
      1: 'dagger', 2: 'knife', 3: 'axe', 4: 'pick-axe', 5: 'short sword', 6: 'broadsword', 7: 'long sword',
      8: 'two-handed sword', 9: 'scimitar', 10: 'saber', 11: 'club', 12: 'mace', 13: 'morning star', 14: 'flail',
      15: 'hammer', 16: 'quarterstaff', 17: 'polearms', 18: 'spear', 19: 'trident', 20: 'lance', 21: 'bow',
      22: 'sling', 23: 'crossbow', 24: 'dart', 25: 'shuriken', 26: 'boomerang', 27: 'whip', 28: 'unicorn horn',
      29: 'attack spells', 30: 'healing spells', 31: 'divination spells', 32: 'enchantment spells', 33: 'clerical spells',
      34: 'escape spells', 35: 'matter spells', 36: 'bare handed combat', 37: 'two weapon combat', 38: 'riding'
    }
    const entries: MenuEntry[] = [{ text: `Pick a skill to advance (${h.weaponSlots} slot${h.weaponSlots === 1 ? '' : 's'} available):`, heading: true }]
    let letter = 0
    h.skills.forEach((s, i) => {
      if (!i || s.level === 0) return
      const can = s.level < s.max && s.advance >= practiceNeeded(s.level) && h.weaponSlots >= slotsRequired(i, s.level)
      const tag = can ? '' : s.level >= s.max ? ' (max)' : ''
      entries.push({
        letter: can ? 'abcdefghijklmnopqrstuvwxyz'[letter++] : undefined,
        text: `${names[i].padEnd(20)} [${lvl[s.level]}]${tag}`,
        value: i
      })
    })
    if (letter === 0) {
      this.menu('Current skills', entries.slice(1), 'none', () => undefined)
      return
    }
    this.menu('', entries, 'one', chosen => {
      if (!chosen.length) return
      const i = chosen[0].value as number
      const s = h.skills[i]
      h.weaponSlots -= slotsRequired(i, s.level)
      s.level++
      this.pline(`You are now ${s.level >= s.max ? 'most' : 'more'} skilled in ${names[i]}.`)
    })
  }

  /* ---------------- monsters as seen by the hero ---------------- */

  /** Blind: blinded, or a blindfold on */
  heroBlind(): boolean {
    const h = this.w.hero
    return h.timeouts.blind > 0 || (h.blindfolded !== undefined && !!h.inv.findById(h.blindfolded))
  }

  /** hero melee attack with the usual Elbereth erosion (used by digging into a monster) */
  attackWith(mon: GameMonster): boolean {
    heroAttack(this, mon)
    return true
  }

  /** zap.c buzz() from the hero for horns and the like */
  zapRayFrom(obj: ItemInstance, dx: number, dy: number, dz: number, nd: number, name: string): void {
    Actions.zapRay(this, obj, dx, dy, dz, nd, name)
  }

  canSeeMonster(mon: GameMonster): boolean {
    if (this.heroBlind()) return false
    if (mon.position.z !== this.z) return false
    const invisible = (mon.statusEffects?.has?.('invisible') ?? false)
    if (invisible && !this.hasIntrinsic('see_invisible')) return false
    // mon_visible(): hidden under something
    if (mon.mundetected) return false
    const { x, y } = mon.position
    // display.h see_with_infrared(): warm bodies show in the dark
    return this.vision.canSee(x, y) ||
      (this.hasIntrinsic('infravision') && (mon.monsterClass.flags3 & 0x200 /* M3_INFRAVISIBLE */) !== 0 && this.vision.couldSee(x, y))
  }

  /** display.h sensemon(): telepathy and monster detection */
  senseMonster(mon: GameMonster): boolean {
    if (mon.position.z !== this.z) return false
    if ((this.w.hero.timeouts.detectMonsters ?? 0) > 0 || this.detectingMonsters) return true
    // tp_sensemon(): minds are felt by the blind, or nearby through a worn telepathic item
    if (mon.monsterClass.flags1 & 0x00010000 /* M1_MINDLESS */) return false
    if (this.heroBlind() && this.hasIntrinsic('telepathy')) return true
    const d2 = (mon.position.x - this.heroPos.x) ** 2 + (mon.position.y - this.heroPos.y) ** 2
    return this.hasExtrinsic('telepathy') && d2 <= 64
  }

  /** display.h canspotmon() */
  canSpotMonster(mon: GameMonster): boolean {
    return this.canSeeMonster(mon) || this.senseMonster(mon)
  }

  /** detect.c monster_detect(): the monsters on the map until the next key */
  detectingMonsters = false

  /** display.c warning_of(): 0-5 for a hostile monster the hero is warned of, or -1 */
  warningOf(mon: GameMonster): number {
    if (!this.hasIntrinsic('warning') || mon.disposition !== MonsterDisposition.HOSTILE) return -1
    if ((mon.position.x - this.heroPos.x) ** 2 + (mon.position.y - this.heroPos.y) ** 2 >= 100) return -1
    const lvl = Math.floor(mon.level / 4)
    // context.warnlevel is 1: the weakest go unnoticed
    if (lvl < 1) return -1
    return Math.min(5, lvl)
  }

  /** mon_nam() / Monnam(): "the little dog", "the saddled pony" */
  monName(mon: GameMonster, capitalize = false, your = false): string {
    let s: string
    if (!this.canSeeMonster(mon) && !mon.ridden) s = 'it'
    else if (this.hallucinating() && !mon.isshk) s = theRndmonnam(this)
    else if (mon.isshk) s = Shops.shkName(mon)
    else if (mon.ispriest) s = `the ${priestName(this, mon)}`
    else if (mon.name) s = mon.name // a named pet is just its name, even for y_monnam()
    else if (mon.monsterClass.flags2 & MonsterFlags2.M2_PNAME) s = mon.monsterClass.name
    else {
      const saddled = !mon.ridden && !your && (mon.minvent ?? []).some(o => o.otyp === ObjectType.SADDLE && (mon.wornOids ?? []).includes(o.oid))
      s = `${your && mon.mtame ? 'your' : 'the'} ${saddled ? 'saddled ' : ''}${mon.monsterClass.name}`
    }
    return capitalize ? s[0].toUpperCase() + s.slice(1) : s
  }

  /** y_monnam(): "your little dog" for pets */
  yMonName(mon: GameMonster, capitalize = false): string {
    return this.monName(mon, capitalize, true)
  }

  /* ---------------- vision & display ---------------- */

  updateVision(): void {
    const L = this.level
    if (!L) return
    const { x, y } = this.heroPos
    const h = this.w.hero
    this.vision.recalc(L, x, y, this.heroBlind() || !!h.uswallow, h.utrap > 0 && h.utraptype === 'pit', Tools.heroLightRadius(this), Tools.otherLightSources(this))
    for (let cx = 0; cx < COLNO; cx++)
      for (let cy = 0; cy < ROWNO; cy++) {
        if (!this.vision.visible[cx][cy]) continue
        const loc = L.locs[cx][cy]
        loc.seenOnce = true
        loc.memory = this.backgroundGlyph(L, cx, cy)
      }
  }

  /** what the hero would remember at a spot: top object, seen trap, or terrain */
  private backgroundGlyph(L: Level, x: number, y: number): MapSym {
    const objs = L.objectsAt(x, y)
    if (objs.length) return this.objectGlyph(objs[objs.length - 1])
    const t = L.trapAt(x, y)
    if (t && t.tseen) return this.trapGlyph(t)
    return this.terrainGlyphFor(L, x, y)
  }

  trapGlyph(t: Trap): MapSym {
    return this.glyphSym({ k: 'trap', t: t.ttyp })
  }

  /** Glyph of the terrain at a location (for mapping effects) */
  terrainGlyphAt(x: number, y: number): MapSym {
    return this.terrainGlyphFor(this.level, x, y)
  }

  /** Fall or teleport to another level by depth (dungeon.c get_level) */
  changeLevelTo(depth: number): void {
    const layout = this.w.dungeon
    let dnum = this.w.uz.dnum
    let d = dungeonOf(layout, { dnum, dlevel: 1 })
    let dlevel: number
    // the Sanctum can't be reached before the invocation
    const bottom = d.numLevels - (inHell(layout, { dnum, dlevel: 1 }) && !this.w.hero.invoked ? 1 : 0)
    if (depth > d.depthStart + bottom - 1) dlevel = bottom
    else {
      // climb to a parent dungeon that contains the depth
      while (depth < d.depthStart && dnum !== DungeonNum.DOOM) {
        dnum = d.parent ?? DungeonNum.DOOM
        d = dungeonOf(layout, { dnum, dlevel: 1 })
      }
      dlevel = Math.max(1, depth - d.depthStart + 1)
    }
    const id = { dnum, dlevel }
    if (sameLevel(id, this.w.uz)) {
      this.pline('You shudder for a moment.')
      return
    }
    this.scheduleGoto(id, 'random')
    this.runPendingGoto()
  }

  /** Reading a spellbook (spell.c study_book) */
  studySpellbook(obj: ItemInstance): void {
    studyBook(this, obj)
  }

  /** display.c: an object's glyph (a random one while hallucinating) */
  objectGlyph(obj: ItemInstance): MapSym {
    // random_object(): a random object's look
    if (this.hallucinating()) return this.glyphSym({ k: 'obj', o: 1 + this.rng.rn2(OBJECT_LIST.length - 1) })
    const cn = obj.otyp === ObjectType.CORPSE || obj.otyp === ObjectType.STATUE ? obj.corpsenm : undefined
    return this.glyphSym(cn !== undefined ? { k: 'obj', o: obj.otyp, cn } : { k: 'obj', o: obj.otyp })
  }

  /** back_to_glyph(): the glyph of a location's terrain */
  terrainGlyphFor(L: Level, x: number, y: number): MapSym {
    const c = this.terrainCmap(L, x, y, false)
    const loc = L.locs[x][y]
    const wall = c.endsWith('wall') || c.endsWith('corn')
    const region = !wall ? undefined : L.flags.sokoban ? 'sokoban' : L.id.dnum === DungeonNum.MINES ? 'mines'
      : L.special === 'knox' ? 'knox' : inHell(this.w.dungeon, L.id) ? 'gehennom' : undefined
    const gl: Glyph = { k: 'cmap', c }
    if (region) gl.r = region
    if (c === 'altar') gl.al = loc.altarAlign ?? 0
    return this.glyphSym(gl)
  }

  /**
   * mapglyph(): a glyph's symbol, color and tile in the current symbol set
   * (and the Rogue level's), the way the hero sees it now.
   */
  glyphSym(gl: Glyph): MapSym {
    const k = this.w.knowledge
    if (gl.k === 'cmap') {
      // lit_corridor: every corridor shows as lit
      const c: Cmap = gl.c === 'corr' && this.options.litCorridor ? 'litcorr' : gl.c
      const g = cmapGlyph(c, getSymset(), gl.r)
      return { ...g, tile: cmapTile(c, gl.r, gl.al), glyph: gl }
    }
    if (gl.k === 'trap') {
      const d = TRAP_DEFS[gl.t as TrapType]
      const color = isRogueLevel() ? (rogueHasColor() ? 5 : 8) : d.color
      return { symbol: trapSym(d.name, d.symbol), color, tile: trapTile(d.name), glyph: gl }
    }
    const def = objDef(gl.o)
    let symbol: string
    let color: number
    if (gl.o === ObjectType.BOULDER) {
      symbol = objClassSym('boulder')
      color = 7
    } else if (gl.o === ObjectType.STATUE && gl.cn !== undefined) {
      // display.c: a statue looks like the monster it shows
      symbol = monClassSym(MONSTER_LIST[gl.cn]?.symbol ?? '`')
      color = k.color(ObjectType.STATUE)
    } else {
      symbol = objClassSym(OC_SYMNAME[def.objectClass] ?? 'strange_obj')
      color = gl.o === ObjectType.CORPSE && gl.cn !== undefined ? MONSTER_LIST[gl.cn]?.colorIndex ?? 7 : k.color(gl.o)
    }
    if (isRogueLevel()) {
      color = !rogueHasColor() ? 8 : def.objectClass === ObjectClass.COIN_CLASS ? 11 : def.objectClass === ObjectClass.FOOD_CLASS ? 1 : 12
    }
    return { symbol, color, tile: objectTile(gl.o, k), glyph: gl }
  }

  /** a remembered square: its glyph as seen now, or (from an older save) its symbol */
  memorySym(mem: Memory): MapSym {
    return mem.glyph ? this.glyphSym(mem.glyph) : mem
  }

  /** a map square for the display */
  mapCell(s: MapSym, remembered: boolean, inverse = false): MapGlyph {
    const cell: MapGlyph = { ch: s.symbol, color: s.color, remembered }
    if (s.tile !== undefined) cell.tile = s.tile
    if (s.rgb) cell.rgb = s.rgb
    if (inverse) cell.inverse = true
    return cell
  }

  /** back_to_glyph(): which drawing.c defsyms[] entry a location's terrain shows */
  private terrainCmap(L: Level, x: number, y: number, litCorridor: boolean): Cmap {
    const loc = L.locs[x][y]
    const wallish = (ax: number, ay: number) => {
      if (!L.isOk(ax, ay)) return false
      const t = L.at(ax, ay).typ
      return (t >= Terrain.VWALL && t <= Terrain.TRWALL) || t === Terrain.SDOOR || t === Terrain.DOOR
    }
    switch (loc.typ) {
      case Terrain.STONE:
      case Terrain.SCORR: return 'stone'
      case Terrain.VWALL: return 'vwall'
      case Terrain.HWALL: return 'hwall'
      case Terrain.TLCORNER: return 'tlcorn'
      case Terrain.TRCORNER: return 'trcorn'
      case Terrain.BLCORNER: return 'blcorn'
      case Terrain.BRCORNER: return 'brcorn'
      case Terrain.CROSSWALL: return 'crwall'
      case Terrain.TUWALL: return 'tuwall'
      case Terrain.TDWALL: return 'tdwall'
      case Terrain.TLWALL: return 'tlwall'
      case Terrain.TRWALL: return 'trwall'
      // a secret door looks like the wall it is in
      case Terrain.SDOOR: return wallish(x, y - 1) && wallish(x, y + 1) ? 'vwall' : 'hwall'
      case Terrain.DOOR: {
        if (loc.door === DoorState.NODOOR || loc.door === DoorState.BROKEN) return 'ndoor'
        const inVerticalWall = wallish(x, y - 1) || wallish(x, y + 1)
        if (loc.door === DoorState.ISOPEN) return inVerticalWall ? 'vodoor' : 'hodoor'
        return inVerticalWall ? 'vcdoor' : 'hcdoor'
      }
      case Terrain.CORR: return loc.lit || litCorridor ? 'litcorr' : 'corr'
      case Terrain.ROOM: return 'room'
      case Terrain.UPSTAIR: return 'upstair'
      case Terrain.DNSTAIR: return 'dnstair'
      case Terrain.UPLADDER: return 'upladder'
      case Terrain.DNLADDER: return 'dnladder'
      case Terrain.DBWALL: return 'vcdbridge'
      case Terrain.DRAWBRIDGE_DOWN: return 'vodbridge'
      case Terrain.DRAWBRIDGE_UP:
        return loc.dbUnder === Terrain.LAVAPOOL ? 'lava' : loc.dbUnder === Terrain.ICE ? 'ice' : loc.dbUnder === Terrain.ROOM ? 'room' : 'pool'
      case Terrain.WATER: return 'water'
      case Terrain.FOUNTAIN: return 'fountain'
      case Terrain.THRONE: return 'throne'
      case Terrain.SINK: return 'sink'
      case Terrain.GRAVE: return 'grave'
      case Terrain.ALTAR: return 'altar'
      case Terrain.TREE: return 'tree'
      case Terrain.IRONBARS: return 'bars'
      case Terrain.POOL:
      case Terrain.MOAT: return 'pool'
      case Terrain.LAVAPOOL: return 'lava'
      case Terrain.ICE: return 'ice'
      case Terrain.AIR: return 'air'
      case Terrain.CLOUD: return 'cloud'
    }
    return 'stone'
  }

  /** after a symset, roguesymset or lit_corridor change (memory keeps glyphs, so it is simply drawn anew) */
  refreshTerrainMemory(): void {
    setSymset(this.options.symset)
    setRogueSymset(this.options.roguesymset)
    if (this.w && this.phase === 'playing') this.updateVision()
  }

  /** detect.c reveal_terrain(): #terrain shows this map in place of the real one until a position is picked */
  mapOverride: MapGlyph[][] | null = null

  /** the hero's own glyph: the role (or polymorphed form), white (HI_DOMESTIC) */
  private heroCell(): MapGlyph {
    const form = Poly.heroForm(this)
    const h = this.w.hero
    if (h.umimic) return this.mapCell({ symbol: objClassSym('strange_obj'), color: 7, tile: objectTile(ObjectType.STRANGE_OBJECT, this.w.knowledge) }, false)
    const letter = form ? form.symbol : '@'
    const color = isRogueLevel() ? (rogueHasColor() ? 11 : 8) : form ? form.colorIndex ?? 7 : 15
    const tile = form ? monsterTile(form.name, !!h.female) : monsterTile(this.heroRoleName().toLowerCase(), !!h.female) ?? monsterTile(ROLE_DEFINITIONS[h.player.role].male.toLowerCase(), !!h.female)
    return this.mapCell({ symbol: monClassSym(letter), color, tile }, false)
  }

  /** a monster as it shows: its class symbol (in the symbol set) and tile */
  private monsterCell(m: { name: string; symbol: string; colorIndex?: number }, female: boolean, inverse: boolean): MapGlyph {
    const color = isRogueLevel() ? 8 : m.colorIndex ?? 7
    return this.mapCell({ symbol: monClassSym(m.symbol), color, tile: monsterTile(m.name, female) }, false, inverse)
  }

  private buildMap(): MapGlyph[][] {
    const rows: MapGlyph[][] = []
    const L = this.level
    if (this.mapOverride) return this.mapOverride
    setRogueLevel(!!L.flags.rogue)
    // display.c swallowed(): only the inside of the engulfer shows
    if (this.w.hero.uswallow) {
      const eng = this.w.hero.ustuck ? monsterManager.getMonster(this.w.hero.ustuck) : undefined
      const color = eng?.monsterClass.colorIndex ?? 7
      const { x: hx, y: hy } = this.heroPos
      const SW: Array<Array<Cmap | null>> = [['sw_tl', 'sw_tc', 'sw_tr'], ['sw_ml', null, 'sw_mr'], ['sw_bl', 'sw_bc', 'sw_br']]
      for (let y = 0; y < ROWNO; y++) {
        const row: MapGlyph[] = []
        for (let x = 0; x < COLNO; x++) {
          const dx = x - hx + 1, dy = y - hy + 1
          if (dx >= 0 && dx <= 2 && dy >= 0 && dy <= 2) {
            const c = SW[dy][dx]
            row.push(c ? this.mapCell({ symbol: showsym(c), color, tile: cmapTile(c) }, false) : this.heroCell())
          } else row.push({ ch: ' ', color: 7, remembered: false })
        }
        rows.push(row)
      }
      return rows
    }
    const monsters = new Map<string, GameMonster>()
    const tails = new Map<string, GameMonster>()
    for (const mon of monsterManager.getMonstersOnLevel(this.z)) {
      if (mon.position.x) monsters.set(`${mon.position.x},${mon.position.y}`, mon)
      for (const seg of mon.wsegs ?? []) tails.set(`${seg.x},${seg.y}`, mon)
    }
    const hilite = this.options.hilitePet
    for (let y = 0; y < ROWNO; y++) {
      const row: MapGlyph[] = []
      for (let x = 0; x < COLNO; x++) {
        const loc = L.locs[x][y]
        const visible = this.vision.visible[x][y]
        if (x === this.heroPos.x && y === this.heroPos.y) {
          row.push(this.heroCell())
          continue
        }
        const mon = monsters.get(`${x},${y}`)
        if (mon && !this.canSpotMonster(mon)) {
          // display_warning(): a number for its danger
          const wl = this.hallucinating() ? 1 + this.rng.rn2(5) : this.warningOf(mon)
          if (wl >= 0) {
            row.push(this.mapCell({ symbol: String(wl), color: isRogueLevel() ? 8 : [15, 1, 1, 1, 5, 13][wl], tile: warningTile(wl) }, false))
            continue
          }
        }
        if (mon && this.canSpotMonster(mon)) {
          if (mon.disguise) {
            row.push({ ch: mon.disguise.symbol, color: mon.disguise.color, remembered: false })
            continue
          }
          if (this.hallucinating()) {
            // display.c: a random monster in a random color
            const r = MONSTER_LIST[this.rng.rn2(MONSTER_LIST.length - 1)]
            row.push(this.monsterCell({ ...r, symbol: r.symbol === ' ' ? 'X' : r.symbol }, !!this.rng.rn2(2), !!mon.mtame && hilite))
            continue
          }
          row.push(this.monsterCell(mon.monsterClass, !!mon.female, !!mon.mtame && hilite))
          continue
        }
        // worm.c see_wsegs(): a long worm's tail
        const tailOf = tails.get(`${x},${y}`)
        if (tailOf && ((visible && (!tailOf.minvis || this.hasIntrinsic('see_invisible'))) || this.detectingMonsters)) {
          row.push(this.monsterCell({ name: 'long worm tail', symbol: Worm.WORM_TAIL?.symbol ?? '~', colorIndex: tailOf.monsterClass.colorIndex }, false, !!tailOf.mtame && hilite))
          continue
        }
        if (visible && Regions.gasCloudAt(L, x, y)) {
          row.push(this.mapCell({ ...cmapGlyph('poisoncloud'), tile: cmapTile('poisoncloud') }, false))
          continue
        }
        const mem = loc.memory
        row.push(mem ? this.mapCell(this.memorySym(mem), !visible) : { ch: ' ', color: 7, remembered: true })
      }
      rows.push(row)
    }
    return rows
  }

  private buildStatus(): StatusView {
    const h = this.w.hero
    const p = h.player
    const gold = h.inv.getItems().filter(i => i.otyp === ObjectType.GOLD_PIECE).reduce((s, i) => s + i.quan, 0)
    const conditions: string[] = []
    if (h.timeouts.stoned) conditions.push('Stone')
    if (h.timeouts.slimed) conditions.push('Slime')
    if (h.timeouts.sick) conditions.push('FoodPois')
    if (this.heroBlind()) conditions.push('Blind')
    if (h.timeouts.confusion) conditions.push('Conf')
    if (h.timeouts.stun) conditions.push('Stun')
    if (this.hallucinating()) conditions.push('Hallu')
    if (h.helpless && h.helplessReason.includes('sleep')) conditions.push('Sleep')
    else if (h.helpless) conditions.push('Paralyzed')
    if (Traps.Levitation(this)) conditions.push('Lev')
    if (h.utrap) conditions.push('Trapped')
    const view: StatusView = {
      name: p.name,
      rank: this.heroRank(),
      role: p.role,
      race: p.race,
      alignment: p.alignment,
      attributes: { ...p.attributes },
      dlvl: this.w.depth,
      gold,
      hp: Math.max(0, h.upolyd !== undefined ? h.mh ?? 0 : p.hitPoints),
      maxHp: h.upolyd !== undefined ? h.mhmax ?? 0 : p.maxHitPoints,
      pw: p.energy,
      maxPw: p.maxEnergy,
      ac: this.heroAC(),
      xlvl: p.level,
      exp: p.experience,
      expNext: p.level < 30 ? this.experienceManager.getExperienceRequired(p.level + 1) : undefined,
      turn: this.w.turn,
      hunger: HUNGER_NAMES[h.uhs],
      nutrition: h.hunger,
      encumbrance: ENCUMBRANCE_NAMES[h.inv.capacity(this.carryStats())],
      conditions,
      score: this.options.showScore ? this.botlScore() : undefined
    }
    // botl.c status hilites
    const at = p.attributes
    const fields: Record<string, FieldValue> = {
      title: { text: `${view.name} the ${view.rank}` }, strength: { num: at.strength }, dexterity: { num: at.dexterity },
      constitution: { num: at.constitution }, intelligence: { num: at.intelligence }, wisdom: { num: at.wisdom }, charisma: { num: at.charisma },
      alignment: { text: view.alignment }, 'carrying-capacity': { text: view.encumbrance || 'unencumbered' }, gold: { num: gold },
      power: { num: view.pw, max: view.maxPw }, 'power-max': { num: view.maxPw }, 'experience-level': { num: view.xlvl },
      'armor-class': { num: view.ac }, time: { num: view.turn }, hunger: { text: view.hunger || 'not hungry' },
      hitpoints: { num: view.hp, max: view.maxHp }, 'hitpoints-max': { num: view.maxHp }, 'dungeon-level': { num: view.dlvl },
      experience: { num: view.exp }, score: { num: this.botlScore() }
    }
    view.hilites = statusHilites(this.options.hiliteStatus, this.options.statushilites, fields, conditions, this.statusPrev, this.statusChanges, this.w.turn)
    return view
  }

  /** botl.c: the last status values and recent changes, for hilite_status up/down/changed */
  private statusPrev: Record<string, FieldValue> = {}
  private statusChanges: ChangeLog = {}

  getView(): GameView {
    if (!this.w || this.phase === 'title') {
      return { options: this.options, phase: 'title', map: [], cursor: { x: 0, y: 0 }, messages: [], prompt: null, overlay: null, status: null, gameOver: null, hasSavedGame: this.savedGameExists }
    }
    let prompt: string | null = null
    let overlay = this.overlay
    const m = this.mode
    if (m.kind === 'getobj' || m.kind === 'getdir' || m.kind === 'yn' || m.kind === 'anykey') prompt = m.prompt
    else if (m.kind === 'getpos') prompt = 'Pick a position with the direction keys, then . or , (Esc to cancel)'
    else if (m.kind === 'getlin') prompt = `${m.prompt} ${m.text}_`
    else if (m.kind === 'menu') {
      overlay = {
        title: m.title,
        lines: m.entries.map(e => ({ text: e.text, letter: e.letter, selected: e.selected, heading: e.heading, ...(e.heading ? {} : this.menuColor(e.text)) })),
        footer: m.pick === 'none' ? '(end)' : m.pick === 'any' ? '(select with letters, Enter to accept)' : '(pick one, Esc to cancel)'
      }
    }
    return {
      options: this.options,
      choices: m.kind === 'yn' ? m.choices : null,
      phase: this.phase,
      map: this.buildMap(),
      cursor: m.kind === 'getpos' ? { ...m.pos } : { ...this.heroPos },
      messages: [...this.messages],
      log: this.w.messageHistory.slice(),
      prompt,
      overlay,
      status: this.buildStatus(),
      gameOver: this.gameOver,
      hasSavedGame: this.savedGameExists,
      greeting: this.greeting,
      attributes: this.attributesView(),
      conditions: this.conditionsView(),
      discoveries: Actions.discoveries(this),
      dungeon: this.overview(),
      deepest: this.w.hero.deepest,
      spells: spellRows(this),
      heroTile: this.heroCell().tile,
      twoWeapon: this.w.hero.inv.twoweap,
      wizard: this.gameMode === 'wizard',
      effects: this.effects.length ? { seq: this.effectSeq, frames: this.effects } : undefined,
      inventory: this.w.hero.inv.sections(this.w.knowledge).flatMap(sec => [
        { text: sec.heading, heading: true },
        ...sec.lines.map(l => ({ letter: l.letter, text: l.text, oid: l.item.oid, inUse: InvCmd.itemInUse(this, l.item) || undefined, actions: this.itemActions(l.item), ...this.menuColor(l.text) }))
      ])
    }
  }

  /** frames recorded during this key (see Anim.ts) */
  private effects: Anim.EffectFrame[] = []
  private effectSeq = 0

  /** queue animation frames to be shown over the map */
  addEffect(frames: Anim.EffectFrame[]): void {
    if (!frames.length) return
    if (!this.effects.length) this.effectSeq++
    this.effects.push(...frames)
  }

  /* ---------------- save / restore ---------------- */

  private serializeWorld(): WorldSnapshot {
    const w = this.w
    const levels = [...w.levels.values()].map(L => this.serializeLevel(L))
    const monsters = [...w.levels.keys()].flatMap(z => monsterManager.getMonstersOnLevel(z)).map(mon => this.serializeMonster(mon))
    const h = w.hero
    return {
      version: 3,
      mode: this.gameMode,
      turn: w.turn,
      depth: w.depth,
      uz: w.uz,
      dungeon: w.dungeon,
      seed: w.gameSeed,
      rng: this.rng.serialize(),
      nextOid: getNextOid(),
      knowledge: w.knowledge.serialize(),
      artifacts: w.artifacts,
      quest: w.quest,
      genocided: w.genocided,
      born: w.born,
      deaths: w.deaths,
      migratingObjects: w.migratingObjects,
      fruits: getFruits(),
      track: w.track,
      messageHistory: w.messageHistory.slice(-100),
      hero: {
        ...h,
        player: { ...h.player, intrinsics: [...h.player.intrinsics] },
        inv: h.inv.serialize()
      },
      levels,
      monsters
    }
  }

  /** one level as saved data (also used for bones) */
  serializeLevel(L: Level): WorldSnapshot['levels'][number] {
    return {
      depth: L.depth,
      id: L.id,
      locs: L.locs.map(col => col.map((l): SavedLocation => [l.typ, l.door, l.lit ? 1 : 0, l.roomNo, l.seenOnce ? 1 : 0, l.memory ? l.memory.symbol : null, l.memory ? l.memory.color : 0,
        (l.nondiggable ? 1 : 0) | (l.nonpasswall ? 2 : 0) | (l.shrine ? 4 : 0) | (l.blessedftn ? 8 : 0) | (l.fountainLooted ? 16 : 0) |
        (l.fountainWarned ? 32 : 0) | (l.watchWarned ? 64 : 0) | (l.horizontal ? 128 : 0) | ((l.looted ?? 0) << 8), l.altarAlign ?? 0, l.dbUnder !== undefined ? l.dbUnder + 256 * (l.dbDir ?? 0) : -1, l.memory?.glyph ?? null])),
      rooms: L.rooms,
      upstair: L.upstair,
      dnstair: L.dnstair,
      sstairs: L.sstairs,
      objects: [...L.objects.entries()],
      traps: [...L.traps.values()],
      flags: L.flags,
      special: L.special,
      engravings: [...L.engravings.entries()],
      buried: [...L.buried.entries()],
      upArrival: L.upArrival,
      downArrival: L.downArrival,
      upladder: L.upladder,
      dnladder: L.dnladder
    }
  }

  /** saved data back into a level */
  deserializeLevel(ld: WorldSnapshot['levels'][number], version: number): Level {
    const L = new Level(ld.id ?? { dnum: 0, dlevel: ld.depth }, ld.depth)
    ld.locs.forEach((col, x) => col.forEach((c, y) => {
      const loc = L.locs[x][y]
      const [typ0, door, lit, roomNo, seenOnce, symbol, color, bits, align, dbUnder, glyph] = c
      // version 2 saves numbered terrain before drawbridges and ladders existed
      const typ = version < 3 ? Terrain[TERRAIN_V2[typ0 as number] as keyof typeof Terrain] : typ0
      if (dbUnder !== undefined && dbUnder >= 0) {
        loc.dbUnder = dbUnder & 255
        loc.dbDir = dbUnder >> 8
      }
      loc.typ = typ; loc.door = door; loc.lit = !!lit; loc.roomNo = roomNo; loc.seenOnce = !!seenOnce
      loc.memory = symbol !== null ? (glyph ? { symbol, color, glyph } : { symbol, color }) : null
      if (bits) {
        if (bits & 1) loc.nondiggable = true
        if (bits & 2) loc.nonpasswall = true
        if (bits & 4) loc.shrine = true
        if (bits & 8) loc.blessedftn = true
        if (bits & 16) loc.fountainLooted = true
        if (bits & 32) loc.fountainWarned = true
        if (bits & 64) loc.watchWarned = true
        if (bits & 128) loc.horizontal = true
        if (bits >> 8) loc.looted = bits >> 8
      }
      if (typ === Terrain.ALTAR) loc.altarAlign = align ?? 0
    }))
    L.rooms = ld.rooms
    L.upstair = ld.upstair
    L.dnstair = ld.dnstair
    L.sstairs = ld.sstairs ?? null
    L.objects = new Map(ld.objects)
    for (const t of ld.traps ?? []) L.addTrap(t)
    L.flags = ld.flags ?? {}
    L.special = ld.special
    L.engravings = new Map(ld.engravings ?? [])
    L.buried = new Map(ld.buried ?? [])
    L.upArrival = ld.upArrival
    L.downArrival = ld.downArrival
    L.upladder = ld.upladder ?? null
    L.dnladder = ld.dnladder ?? null
    return L
  }

  serializeMonster(mon: GameMonster): SavedMonster {
    return {
      ...mon,
      monsterClass: mon.monsterClass.name,
      statusEffects: [...(mon.statusEffects ?? [])],
      wornArmor: [...(mon.wornArmor ?? new Map<string, string>())],
      petTraining: undefined
    } as SavedMonster
  }

  /** a saved monster back into the world (null if its species is unknown) */
  deserializeMonster(md: SavedMonster): GameMonster | null {
    const cls = monsterManager.getMonsterClass(md.monsterClass)
    if (!cls) return null
    const mon: GameMonster = { ...md, monsterClass: cls, statusEffects: new Set(md.statusEffects), wornArmor: new Map(md.wornArmor) }
    monsterManager.restoreMonster(mon)
    return mon
  }

  private restoreWorld(data: WorldSnapshot): void {
    this.gameMode = data.mode ?? 'normal'
    monsterManager.reset()
    const levels = new Map<number, Level>()
    for (const ld of data.levels) {
      const L = this.deserializeLevel(ld, data.version ?? 2)
      levels.set(L.key, L)
    }
    for (const md of data.monsters) this.deserializeMonster(md)
    const hd = data.hero
    const hero: Hero = {
      ...hd,
      player: { ...hd.player, intrinsics: new Set(hd.player.intrinsics) },
      inv: WebHackInventoryManager.deserialize(hd.inv)
    }
    this.rng.deserialize(data.rng)
    setNextOid(data.nextOid)
    hero.utrap = hero.utrap ?? 0
    hero.utraptype = hero.utraptype ?? ''
    hero.timeouts = { ...hero.timeouts, levitation: hero.timeouts.levitation ?? 0, woundedLegs: hero.timeouts.woundedLegs ?? 0, deaf: hero.timeouts.deaf ?? 0 }
    const questCode = QUEST_ROLES[hero.player.role]?.filecode
    const dungeon = upgradeLayout(data.dungeon ?? createDungeonLayout(this.rng, questCode), this.rng, questCode)
    this.w = {
      hero, levels, dungeon, uz: data.uz ?? { dnum: 0, dlevel: data.depth }, depth: data.depth, turn: data.turn,
      knowledge: ObjectKnowledge.deserialize(data.knowledge), track: data.track, messageHistory: data.messageHistory, gameSeed: data.seed,
      artifacts: data.artifacts ?? newArtifactState(),
      quest: data.quest,
      genocided: data.genocided,
      born: data.born,
      deaths: data.deaths,
      migratingObjects: data.migratingObjects
    }
    if (data.fruits) setFruits(data.fruits.list, data.fruits.current, data.fruits.made)
    else setFruits(['slime mold'], 1, true)
    setSymset(this.options.symset)
    setRogueSymset(this.options.roguesymset)
    setArtifactState(this.w.artifacts)
    setGenocided(this.w.genocided ?? [])
    Quest.roleInit(this)
    this.installMakemonHooks()
  }

  /** bumped whenever the current game ends or another begins: a checkpoint still being written is then stale */
  private saveGeneration = 0
  /** a level change since the last checkpoint */
  private checkpointDue = false

  private saveState(): GameState {
    return {
      isRunning: true, isPaused: false, currentTurn: this.w.turn, gameMode: 'normal',
      player: this.w.hero.player, currentLevel: this.w.depth, turns: this.w.turn, lastUpdate: Date.now(),
      phase: 'playing', world: this.serializeWorld()
    }
  }

  /**
   * The checkpoint option (NetHack's ins_chkpt): keep the save file up to
   * date, so a closed tab or a crash loses little. `now` writes at once,
   * uncompressed, for when the page is going away.
   */
  checkpoint(now = false): void {
    if (!this.w || this.phase !== 'playing' || this.dead || this.gameOver || !this.options.checkpoint) return
    this.checkpointDue = false
    const gen = this.saveGeneration
    try {
      const state = this.saveState()
      if (now) {
        this.saveManager.saveGameNow(state, SAVE_ID)
        this.savedGameExists = true
        return
      }
      void this.saveManager.saveGame(state, SAVE_ID).then(() => {
        // the game ended while this was being written: it must not come back
        if (gen !== this.saveGeneration && (this.phase !== 'playing' || this.dead)) void this.saveManager.deleteSave(SAVE_ID).catch(() => undefined)
        else this.savedGameExists = true
      }).catch(() => undefined)
    } catch {
      // storage full or unavailable: keep playing
    }
  }

  async saveAndExit(): Promise<void> {
    try {
      await this.saveManager.saveGame(this.saveState(), SAVE_ID)
      this.saveGeneration++
      this.phase = 'title'
      this.savedGameExists = true
    } catch (err) {
      this.pline(`Save failed: ${(err as Error).message}`)
    }
    this.emit()
  }

  async restoreSavedGame(): Promise<boolean> {
    try {
      const state = await this.saveManager.loadGame(SAVE_ID)
      if (!state.world) return false
      this.restoreWorld(state.world as WorldSnapshot)
      // NetHack removes the save file once it is restored
      await this.saveManager.deleteSave(SAVE_ID)
      this.savedGameExists = false
      this.dead = false
      this.gameOver = null
      this.mode = { kind: 'normal' }
      this.overlay = null
      this.overlayQueue = []
      this.messages = []
      this.phase = 'playing'
      this.updateVision()
      this.greeting = `Hello ${this.w.hero.player.name}, welcome back to WebHack!`
      this.realWorldEffects()
      this.emit()
      return true
    } catch (err) {
      console.error('restore failed', err)
      return false
    }
  }

  /** gain HP/energy as on level-up (used by potions of gain level) */
  levelUp(): void {
    const p = this.w.hero.player
    const need = this.experienceManager.getExperienceRequired(p.level + 1)
    this.gainExperience(Math.max(0, need - p.experience))
  }

  /** newhp/newpw for effects that grant max HP outright */
  rollLevelGains(): [number, number] {
    const p = this.w.hero.player
    return [
      newhp(this.rng, p.role, p.race, p.level, p.attributes.constitution, false),
      newpw(this.rng, p.role, p.race, p.level, p.attributes.wisdom, false)
    ]
  }

  roleDefinition() {
    return ROLE_DEFINITIONS[this.w.hero.player.role]
  }

}
