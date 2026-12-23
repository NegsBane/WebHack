// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Character Creation System for WebHack
 * 
 * Handles the character creation process including role/race selection,
 * attribute generation, and player initialization based on NetHack's
 * character creation system from u_init.c and role.c
 */

import type { 
  Player, 
  PlayerRole, 
  PlayerRace, 
  Alignment, 
  PlayerAttributes,
  Equipment 
} from '@/types'
import { ROLE_DEFINITIONS, RACE_DEFINITIONS, type RoleDefinition, type RaceDefinition } from '@/data/roleData'
import { RandomNumberGenerator } from '@/utils/rng'
import { initAttributes, newhp, newpw } from '@/game/hero/HeroStats'

/**
 * Character creation options
 */
export interface CharacterCreationOptions {
  name?: string
  role?: PlayerRole
  race?: PlayerRace
  alignment?: Alignment
  gender?: 'male' | 'female'
  randomizeAttributes?: boolean
  manualAttributes?: Partial<PlayerAttributes>
}

/**
 * Character creation result
 */
/** a starting inventory entry from the role definition (the real kit comes from hero/StartingKit) */
export interface StartingItemSummary {
  type: string
  quantity: number
  enchantment: number
  blessed: string
}

export interface CharacterCreationResult {
  player: Player
  messages: string[]
  startingItems: StartingItemSummary[]
}

/**
 * Character Creation System
 */
export class CharacterCreator {
  private rng: RandomNumberGenerator

  constructor(rng: RandomNumberGenerator) {
    this.rng = rng
  }

  /**
   * Create a new character with the given options
   */
  public createCharacter(options: CharacterCreationOptions): CharacterCreationResult {
    const messages: string[] = []
    
    // Validate and select role/race/alignment
    const { role, race, alignment } = this.validateAndSelectRoleRaceAlignment(options, messages)
    const roleData = ROLE_DEFINITIONS[role]
    const raceData = RACE_DEFINITIONS[race]
    
    // Generate or use provided attributes
    const attributes = this.generateAttributes(roleData, raceData, options, messages)
    
    // Calculate derived stats
    const hitPoints = this.calculateHitPoints(roleData, raceData, attributes)
    const energy = this.calculateEnergy(roleData, raceData, attributes)
    
    // Create player object
    const player: Player = {
      id: this.generatePlayerId(),
      name: options.name || this.generateDefaultName(role, race),
      role,
      race,
      alignment,
      level: 1,
      experience: 0,
      position: { x: 0, y: 0 }, // Will be set when placed in dungeon
      hitPoints,
      maxHitPoints: hitPoints,
      energy,
      maxEnergy: energy,
      attributes,
      intrinsics: this.generateStartingIntrinsics(roleData, raceData),
      inventory: [],
      equipment: this.generateStartingEquipment()
    }

    // Generate starting items
    const startingItems = this.generateStartingItems(roleData, messages)
    
    messages.push(`Welcome, ${player.name} the ${race} ${role}!`)
    messages.push(`You are ${this.getAlignmentDescription(alignment)}.`)
    
    return {
      player,
      messages,
      startingItems
    }
  }

  /**
   * Get all valid role/race/alignment combinations
   */
  public getValidCombinations(): Array<{role: PlayerRole, race: PlayerRace, alignment: Alignment}> {
    const combinations: Array<{role: PlayerRole, race: PlayerRace, alignment: Alignment}> = []
    
    for (const roleName of Object.keys(ROLE_DEFINITIONS) as PlayerRole[]) {
      const role = ROLE_DEFINITIONS[roleName]
      
      for (const raceName of role.allowedRaces) {
        const race = RACE_DEFINITIONS[raceName]
        
        // Find alignments allowed by both role and race
        const validAlignments = role.allowedAlignments.filter(
          alignment => race.allowedAlignments.includes(alignment)
        )
        
        for (const alignment of validAlignments) {
          combinations.push({ role: roleName, race: raceName, alignment })
        }
      }
    }
    
    return combinations
  }

  /**
   * Get role recommendations for a race
   */
  public getRoleRecommendations(race: PlayerRace): PlayerRole[] {
    const raceData = RACE_DEFINITIONS[race]
    const recommendations: PlayerRole[] = []
    
    for (const roleName of Object.keys(ROLE_DEFINITIONS) as PlayerRole[]) {
      const role = ROLE_DEFINITIONS[roleName]
      
      if (role.allowedRaces.includes(race)) {
        // Check if alignments are compatible
        const hasCompatibleAlignment = role.allowedAlignments.some(
          alignment => raceData.allowedAlignments.includes(alignment)
        )
        
        if (hasCompatibleAlignment) {
          recommendations.push(roleName)
        }
      }
    }
    
    return recommendations
  }

  /**
   * Get race recommendations for a role
   */
  public getRaceRecommendations(role: PlayerRole): PlayerRace[] {
    return ROLE_DEFINITIONS[role].allowedRaces
  }

  /**
   * Get valid alignments for a role/race combination
   */
  public getValidAlignments(role: PlayerRole, race: PlayerRace): Alignment[] {
    const roleData = ROLE_DEFINITIONS[role]
    const raceData = RACE_DEFINITIONS[race]
    
    return roleData.allowedAlignments.filter(
      alignment => raceData.allowedAlignments.includes(alignment)
    )
  }

  // === Private Helper Methods ===

  /**
   * Validate and select role/race/alignment, using random selection if needed
   */
  private validateAndSelectRoleRaceAlignment(
    options: CharacterCreationOptions, 
    messages: string[]
  ): { role: PlayerRole, race: PlayerRace, alignment: Alignment } {
    let { role, race, alignment } = options
    
    // If no role specified, pick random valid one
    if (!role) {
      const roles = Object.keys(ROLE_DEFINITIONS) as PlayerRole[]
      role = roles[this.rng.rn2(roles.length)]
      messages.push(`Randomly selected role: ${role}`)
    }
    
    // If no race specified, pick random valid one for the role
    if (!race) {
      const validRaces = this.getRaceRecommendations(role)
      race = validRaces[this.rng.rn2(validRaces.length)]
      messages.push(`Randomly selected race: ${race}`)
    }
    
    // Validate race is allowed for role
    if (!ROLE_DEFINITIONS[role].allowedRaces.includes(race)) {
      throw new Error(`${race} cannot be a ${role}`)
    }
    
    // If no alignment specified, pick random valid one
    if (!alignment) {
      const validAlignments = this.getValidAlignments(role, race)
      alignment = validAlignments[this.rng.rn2(validAlignments.length)]
      messages.push(`Randomly selected alignment: ${alignment}`)
    }
    
    // Validate alignment is allowed for both role and race
    const validAlignments = this.getValidAlignments(role, race)
    if (!validAlignments.includes(alignment)) {
      throw new Error(`${alignment} alignment not valid for ${race} ${role}`)
    }
    
    return { role, race, alignment }
  }

  /**
   * Generate character attributes (attrib.c init_attr: 75 points spread by
   * the role's attrbase/attrdist, capped by racial limits)
   */
  private generateAttributes(
    roleData: RoleDefinition,
    raceData: RaceDefinition,
    options: CharacterCreationOptions,
    messages: string[]
  ): PlayerAttributes {
    if (options.manualAttributes) {
      // Use provided attributes (validate they're in valid ranges)
      const attrs = this.validateAttributeRanges(options.manualAttributes, raceData)
      messages.push('Using manually specified attributes')
      return attrs
    }

    const attributes = initAttributes(this.rng, roleData.name, raceData.name)
    messages.push(`Generated attributes: STR:${attributes.strength} INT:${attributes.intelligence} WIS:${attributes.wisdom} DEX:${attributes.dexterity} CON:${attributes.constitution} CHA:${attributes.charisma}`)
    return attributes
  }

  /**
   * Validate attribute ranges against racial limits
   */
  private validateAttributeRanges(
    attrs: Partial<PlayerAttributes>, 
    raceData: RaceDefinition
  ): PlayerAttributes {
    const validated: PlayerAttributes = {
      strength: 10,
      intelligence: 10,
      wisdom: 10,
      dexterity: 10,
      constitution: 10,
      charisma: 10
    }
    
    for (const attr of Object.keys(validated) as Array<keyof PlayerAttributes>) {
      if (attrs[attr] !== undefined) {
        const value = attrs[attr]!
        validated[attr] = Math.max(
          raceData.attributeMin[attr], 
          Math.min(raceData.attributeMax[attr], value)
        )
      }
    }
    
    return validated
  }

  /**
   * Calculate starting hit points (exper.c newhp at level 0)
   */
  private calculateHitPoints(
    roleData: RoleDefinition,
    raceData: RaceDefinition,
    attributes: PlayerAttributes
  ): number {
    return newhp(this.rng, roleData.name, raceData.name, 0, attributes.constitution, true)
  }

  /**
   * Calculate starting energy (exper.c newpw at level 0)
   */
  private calculateEnergy(
    roleData: RoleDefinition,
    raceData: RaceDefinition,
    attributes: PlayerAttributes
  ): number {
    return newpw(this.rng, roleData.name, raceData.name, 0, attributes.wisdom, true)
  }

  /**
   * Generate starting intrinsics from role and race
   */
  private generateStartingIntrinsics(
    roleData: RoleDefinition,
    raceData: RaceDefinition
  ): Set<string> {
    const intrinsics = new Set<string>()
    
    // Add level 1 role intrinsics
    for (const intrinsic of roleData.intrinsics) {
      if (intrinsic.level <= 1) {
        intrinsics.add(intrinsic.intrinsic)
      }
    }
    
    // Add level 1 racial intrinsics
    for (const intrinsic of raceData.intrinsics) {
      if (intrinsic.level <= 1) {
        intrinsics.add(intrinsic.intrinsic)
      }
    }
    
    return intrinsics
  }

  /**
   * Generate starting equipment slots (empty)
   */
  private generateStartingEquipment(): Equipment {
    return {
      weapon: undefined,
      armor: undefined,
      shield: undefined,
      helmet: undefined,
      gloves: undefined,
      boots: undefined,
      cloak: undefined,
      amulet: undefined,
      leftRing: undefined,
      rightRing: undefined
    }
  }

  /**
   * Generate starting items from role definition
   */
  private generateStartingItems(roleData: RoleDefinition, messages: string[]): StartingItemSummary[] {
    const items: StartingItemSummary[] = []
    
    for (const itemDef of roleData.startingInventory) {
      // TODO: Create actual item objects when item system is implemented
      items.push({
        type: itemDef.type,
        quantity: itemDef.quantity,
        enchantment: itemDef.enchantment || 0,
        blessed: itemDef.blessed || 'uncursed'
      })
    }
    
    messages.push(`Starting with ${items.length} items`)
    return items
  }

  /**
   * Generate a unique player ID
   */
  private generatePlayerId(): string {
    return `player_${Date.now()}_${this.rng.rn2(10000)}`
  }

  /**
   * Generate a default name if none provided
   */
  private generateDefaultName(_role: PlayerRole, race: PlayerRace): string {
    const names = {
      'Human': ['Alex', 'Jordan', 'Taylor', 'Morgan', 'Casey'],
      'Elf': ['Legolas', 'Arwen', 'Elrond', 'Galadriel', 'Thranduil'],
      'Dwarf': ['Gimli', 'Thorin', 'Dain', 'Balin', 'Dwalin'],
      'Gnome': ['Bilbo', 'Frodo', 'Samwise', 'Meriadoc', 'Peregrin'],
      'Orc': ['Azog', 'Bolg', 'Grishnakh', 'Ugluk', 'Lurtz']
    }
    
    const raceNames = names[race] || names['Human']
    return raceNames[this.rng.rn2(raceNames.length)]
  }

  /**
   * Get alignment description
   */
  private getAlignmentDescription(alignment: Alignment): string {
    switch (alignment) {
      case 'Lawful': return 'lawfully aligned'
      case 'Neutral': return 'neutrally aligned'
      case 'Chaotic': return 'chaotically aligned'
    }
  }
}

/**
 * Utility functions for character validation
 */
export class CharacterValidator {
  /**
   * Check if a role/race combination is valid
   */
  static isValidRoleRace(role: PlayerRole, race: PlayerRace): boolean {
    return ROLE_DEFINITIONS[role].allowedRaces.includes(race)
  }

  /**
   * Check if a role/race/alignment combination is valid
   */
  static isValidCombination(role: PlayerRole, race: PlayerRace, alignment: Alignment): boolean {
    if (!this.isValidRoleRace(role, race)) return false
    
    const roleData = ROLE_DEFINITIONS[role]
    const raceData = RACE_DEFINITIONS[race]
    
    return roleData.allowedAlignments.includes(alignment) && 
           raceData.allowedAlignments.includes(alignment)
  }

  /**
   * Get the NetHack title for a character at a given level
   */
  static getTitle(role: PlayerRole, level: number, gender: 'male' | 'female' = 'male'): string {
    const roleData = ROLE_DEFINITIONS[role]
    const titles = gender === 'female' ? roleData.titles.female : roleData.titles.male
    
    // botl.c xlev_to_rank(): ranks change at levels 3, 6, 10, 14, 18, 22, 26 and 30
    const titleIndex = Math.min(level <= 2 ? 0 : level <= 30 ? Math.floor((level + 2) / 4) : 8, titles.length - 1)
    return titles[titleIndex] || titles[0]
  }

  /**
   * Check if a role can use a specific item/spell
   */
  static canUse(role: PlayerRole, itemType: string): boolean {
    const restrictions = ROLE_DEFINITIONS[role].restrictions
    
    // Check role-specific restrictions
    if (restrictions.includes('no_weapons') && itemType.includes('weapon')) return false
    if (restrictions.includes('no_armor') && itemType.includes('armor')) return false
    if (restrictions.includes('no_edged_weapons') && itemType.includes('edged')) return false
    
    return true
  }
}
