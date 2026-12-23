// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Status Line System Types for WebHack
 * 
 * Converted from NetHack's botl.c, implementing the classic status display
 * system with modern TypeScript patterns and web-friendly updates.
 */

// Core types will be used by status system implementations

/**
 * Status field identifiers matching NetHack's status system
 */
export type StatusField = 
  | 'name'
  | 'rank'
  | 'level'
  | 'experience'
  | 'strength'
  | 'dexterity'
  | 'constitution'
  | 'intelligence'
  | 'wisdom'
  | 'charisma'
  | 'alignment'
  | 'score'
  | 'hitpoints'
  | 'maxhitpoints'
  | 'power'
  | 'maxpower'
  | 'armorclass'
  | 'gold'
  | 'dungeon'
  | 'time'
  | 'hunger'
  | 'encumbrance'
  | 'condition'

/**
 * Status line configuration (2-line or fancy status)
 */
export interface StatusLineConfig {
  style: 'tty' | 'fancy'
  lines: number
  showScore: boolean
  showTime: boolean
  showExp: boolean
  colorCoding: boolean
  highlightThresholds: boolean
}

/**
 * Status field definition
 */
export interface StatusFieldDefinition {
  field: StatusField
  label: string
  format: string
  width: number
  alignment: 'left' | 'right' | 'center'
  color?: string
  highlight?: StatusHighlight
}

/**
 * Status highlighting thresholds (HILITE_STATUS)
 */
export interface StatusHighlight {
  enabled: boolean
  thresholds: StatusThreshold[]
  colors: Record<string, string>
}

export interface StatusThreshold {
  field: StatusField
  condition: 'percentage' | 'absolute' | 'change'
  value: number
  comparison: '<' | '<=' | '>' | '>=' | '=' | '!='
  color: string
  attribute?: 'bold' | 'dim' | 'inverse' | 'underline' | 'blink'
}

/**
 * Current status values
 */
export interface StatusData {
  // Player identification
  name: string
  rank: string
  level: number
  experience: number
  
  // Attributes (converted from NetHack's ACURR macros)
  strength: number
  strengthPercent?: number  // For 18/xx strength
  dexterity: number
  constitution: number
  intelligence: number
  wisdom: number
  charisma: number
  
  // Alignment
  alignment: 'Lawful' | 'Neutral' | 'Chaotic'
  
  // Health and power
  hitPoints: number
  maxHitPoints: number
  power: number
  maxPower: number
  armorClass: number
  
  // Resources
  gold: number
  
  // Location
  dungeonLevel: string
  dungeon: string
  
  // Time
  moves: number
  time?: string
  
  // Conditions (from NetHack's status condition system)
  hunger: HungerState
  encumbrance: EncumbranceState
  conditions: StatusCondition[]
  
  // Optional score (SCORE_ON_BOTL)
  score?: number
}

/**
 * Hunger states from NetHack's hunger system
 */
export type HungerState = 
  | 'Satiated'
  | 'Not Hungry' 
  | 'Hungry'
  | 'Weak'
  | 'Fainting'
  | 'Fainted'
  | 'Starved'

/**
 * Encumbrance states from NetHack's enc_stat[]
 */
export type EncumbranceState = 
  | 'Unencumbered'
  | 'Burdened'
  | 'Stressed'
  | 'Strained'
  | 'Overtaxed'
  | 'Overloaded'

/**
 * Status conditions from NetHack's condition system
 */
export interface StatusCondition {
  name: string
  display: string
  severity: 'fatal' | 'bad' | 'neutral' | 'good'
  timeout?: number
  temporary: boolean
}

/**
 * Standard NetHack status conditions
 */
export type StandardCondition = 
  | 'Stone'      // Stoned (fatal)
  | 'Slime'      // Slimed (fatal)
  | 'Strngl'     // Strangled (fatal)
  | 'FoodPois'   // Food poisoning (fatal)
  | 'TermIll'    // Terminal illness (fatal)
  | 'Blind'      // Blinded
  | 'Deaf'       // Deafened
  | 'Stun'       // Stunned
  | 'Conf'       // Confused
  | 'Hallu'      // Hallucinating
  | 'Lev'        // Levitating
  | 'Fly'        // Flying
  | 'Ride'       // Riding

/**
 * Status line layout for TTY-style status
 */
export interface StatusLineLayout {
  line1: StatusFieldDefinition[]
  line2: StatusFieldDefinition[]
  maxWidth: number
}

/**
 * Status update event
 */
export interface StatusUpdateEvent {
  field: StatusField
  oldValue: unknown
  newValue: unknown
  timestamp: number
  highlighted: boolean
}

/**
 * Status rendering options
 */
export interface StatusRenderOptions {
  container: HTMLElement
  style: StatusLineConfig
  layout: StatusLineLayout
  updateRate: number  // milliseconds between updates
}

/**
 * Status line manager interface
 */
export interface IStatusLineManager {
  // Configuration
  configure(config: StatusLineConfig): void
  setLayout(layout: StatusLineLayout): void
  
  // Data management
  updateStatus(data: Partial<StatusData>): void
  getStatus(): StatusData
  
  // Highlighting
  addHighlight(threshold: StatusThreshold): void
  removeHighlight(field: StatusField): void
  clearHighlights(): void
  
  // Rendering
  render(): void
  refresh(): void
  
  // Events
  onStatusChange(callback: (event: StatusUpdateEvent) => void): void
  
  // Lifecycle
  initialize(options: StatusRenderOptions): Promise<void>
  destroy(): void
}

/**
 * Helper functions for status formatting
 */
export interface StatusFormatters {
  formatStrength(strength: number): string
  formatGold(gold: number): string
  formatDungeon(level: string, dungeon: string): string
  formatConditions(conditions: StatusCondition[]): string
  formatHunger(state: HungerState): string
  formatEncumbrance(state: EncumbranceState): string
}

/**
 * Default status line configurations
 */
export const DEFAULT_STATUS_CONFIG: StatusLineConfig = {
  style: 'tty',
  lines: 2,
  showScore: false,
  showTime: false,
  showExp: false,
  colorCoding: true,
  highlightThresholds: true
}

/**
 * Standard TTY status layout (like classic NetHack)
 */
export const TTY_STATUS_LAYOUT: StatusLineLayout = {
  line1: [
    { field: 'name', label: '', format: '%-10s', width: 10, alignment: 'left' },
    { field: 'rank', label: 'the ', format: '%s', width: 15, alignment: 'left' },
    { field: 'strength', label: 'St:', format: '%s', width: 6, alignment: 'left' },
    { field: 'dexterity', label: 'Dx:', format: '%-2d', width: 5, alignment: 'left' },
    { field: 'constitution', label: 'Co:', format: '%-2d', width: 5, alignment: 'left' },
    { field: 'intelligence', label: 'In:', format: '%-2d', width: 5, alignment: 'left' },
    { field: 'wisdom', label: 'Wi:', format: '%-2d', width: 5, alignment: 'left' },
    { field: 'charisma', label: 'Ch:', format: '%-2d', width: 5, alignment: 'left' },
    { field: 'alignment', label: '', format: '%s', width: 8, alignment: 'left' }
  ],
  line2: [
    { field: 'dungeon', label: '', format: '%s', width: 20, alignment: 'left' },
    { field: 'gold', label: '$:', format: '%-6ld', width: 8, alignment: 'left' },
    { field: 'hitpoints', label: 'HP:', format: '%d', width: 6, alignment: 'left' },
    { field: 'maxhitpoints', label: '(', format: '%d)', width: 6, alignment: 'left' },
    { field: 'power', label: 'Pw:', format: '%d', width: 6, alignment: 'left' },
    { field: 'maxpower', label: '(', format: '%d)', width: 6, alignment: 'left' },
    { field: 'armorclass', label: 'AC:', format: '%-2d', width: 5, alignment: 'left' },
    { field: 'level', label: 'Exp:', format: '%d', width: 6, alignment: 'left' },
    { field: 'time', label: 'T:', format: '%ld', width: 8, alignment: 'left' }
  ],
  maxWidth: 80
}
