// Global type definitions for WebHack


// Core game types
export interface Position {
  x: number
  y: number
}

export type Coordinate = Position

export interface GameState {
  isRunning: boolean
  isPaused: boolean
  currentTurn: number
  gameMode: 'normal' | 'explore' | 'debug' | 'wizard'
  player?: Player
  currentLevel?: number
  gameTime?: number
  rngState?: unknown
  turns: number
  lastUpdate: number
  phase: GamePhase
  /** complete serialized world (levels, monsters, objects) for saves */
  world?: unknown
}

/**
 * Game Phases
 */
export type GamePhase = 'initialization' | 'character_creation' | 'playing' | 'inventory' | 'dead' | 'victory' | 'quit'

/**
 * Game State
 */

// Player types
export interface Player {
  id: string
  name: string
  role: PlayerRole
  race: PlayerRace
  alignment: Alignment
  level: number
  experience: number
  position: Position
  hitPoints: number
  maxHitPoints: number
  energy: number
  maxEnergy: number
  attributes: PlayerAttributes
  intrinsics: Set<string>
  inventory: Item[]
  equipment: Equipment
  spells?: Spell[] // Known spells array
}

export type PlayerRole = 
  | 'Archeologist' | 'Barbarian' | 'Caveman' | 'Healer' 
  | 'Knight' | 'Monk' | 'Priest' | 'Ranger' 
  | 'Rogue' | 'Samurai' | 'Tourist' | 'Valkyrie' | 'Wizard'

export type PlayerRace = 'Human' | 'Elf' | 'Dwarf' | 'Gnome' | 'Orc'

export type Alignment = 'Lawful' | 'Neutral' | 'Chaotic'

export interface PlayerAttributes {
  strength: number
  intelligence: number
  wisdom: number
  dexterity: number
  constitution: number
  charisma: number
}

// Item types
export interface Item {
  id: string
  type: ItemType
  name: string
  description: string
  weight: number
  quantity: number
  identified: boolean
  blessed: BlessedState
  enchantment: number
  material: Material
  properties: Set<string>
}

export type ItemType = 
  | 'weapon' | 'armor' | 'potion' | 'scroll' | 'wand' 
  | 'ring' | 'amulet' | 'tool' | 'food' | 'gem' | 'book'

export type BlessedState = 'blessed' | 'uncursed' | 'cursed'

export type Material = 
  | 'iron' | 'wood' | 'cloth' | 'leather' | 'glass' 
  | 'paper' | 'bone' | 'silver' | 'gold' | 'mithril'

export interface Equipment {
  weapon?: Item
  armor?: Item
  shield?: Item
  helmet?: Item
  gloves?: Item
  boots?: Item
  cloak?: Item
  amulet?: Item
  leftRing?: Item
  rightRing?: Item
}

// Monster types
export interface Monster {
  id: string
  type: string
  name: string
  symbol: string
  position: Position
  hitPoints: number
  maxHitPoints: number
  level: number
  hostile: boolean
  peaceful: boolean
  asleep: boolean
  paralyzed: boolean
  attributes: MonsterAttributes
  inventory: Item[]
}

export interface MonsterAttributes {
  speed: number
  armorClass: number
  attackPower: number
  resistances: Set<string>
  abilities: Set<string>
}

// Level/Dungeon types
export interface Level {
  depth: number
  width: number
  height: number
  tiles: Tile[][]
  monsters: Monster[]
  items: Item[]
  features: Feature[]
}

export interface Tile {
  type: TileType
  visible: boolean
  explored: boolean
  lit: boolean
  blocked: boolean
  items: Item[]
}

export type TileType = 
  | 'floor' | 'wall' | 'door' | 'corridor' | 'water' 
  | 'lava' | 'stairs_up' | 'stairs_down' | 'altar' | 'fountain'

export interface Feature {
  type: FeatureType
  position: Position
  properties: Record<string, unknown>
}

export type FeatureType = 
  | 'door' | 'trap' | 'altar' | 'fountain' | 'shop' 
  | 'temple' | 'throne' | 'grave' | 'sink'

// Spell types
export interface Spell {
  id: string
  name: string
  school: SpellSchool
  level: number
  energy: number
  direction: SpellDirection
  known: boolean
  memory: number
}

export type SpellSchool = 
  | 'attack' | 'healing' | 'divination' | 'enchantment' 
  | 'clerical' | 'escape' | 'matter'

export type SpellDirection = 'none' | 'immediate' | 'ray'

// UI types
export interface UIState {
  activeWindow: WindowType
  messageHistory: Message[]
  keyboardMode: boolean
  showHelp: boolean
}

export type WindowType = 'game' | 'inventory' | 'spells' | 'help' | 'options'

export interface Message {
  id: string
  text: string
  type: MessageType
  timestamp: number
  turn: number
}

export type MessageType = 'normal' | 'warning' | 'error' | 'system' | 'combat'

// Game engine types
export interface GameConfig {
  debug: boolean
  autoSave: boolean
  tileSize: number
  soundEnabled: boolean
  musicEnabled: boolean
  keyBindings: Record<string, string>
}

// Event system types
export interface GameEvent {
  type: string
  payload: unknown
  timestamp: number
}

// Utility types
export type Direction = 'north' | 'south' | 'east' | 'west' | 
                       'northeast' | 'northwest' | 'southeast' | 'southwest'

export type ActionResult = {
  success: boolean
  message?: string
  timeElapsed: number
}

/**
 * Command Types
 */
export type CommandType = 'move' | 'inventory' | 'action' | 'combat' | 'magic' | 'system'

export interface Command {
  type: CommandType
  direction?: Direction
  action?: string
  shift?: boolean
  target?: Position
  item?: string
  data?: unknown
}

export interface CommandResult {
  success: boolean
  message: string
  turnUsed: boolean
  data?: unknown
  error?: string
}

/**
 * Save Data Structure
 */
export interface SaveData {
  version: string
  timestamp: number
  gameState: unknown
  metadata: {
    characterName: string
    characterLevel: number
    characterClass: string
    dungeonLevel: number
  }
}

// Module augmentation for global types
declare global {
  interface Window {
    __WEBHACK_DEV__: boolean
    __WEBHACK_VERSION__: string
  }
}

export {}
