// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Experience and Leveling System for WebHack
 * 
 * Handles player experience gain, level advancement, and attribute improvements
 * based on NetHack's experience system from exper.c and attrib.c
 */

import type { Player, PlayerAttributes } from '@/types'
import { ROLE_DEFINITIONS, RACE_DEFINITIONS } from '@/data/roleData'
import { RandomNumberGenerator } from '@/utils/rng'
import { newhp, newpw } from '@/game/hero/HeroStats'
import { newuexp } from '@/game/combat/Combat'

/** Highest experience level (MAXULEV) */
const MAXULEV = 30

/**
 * Level advancement result
 */
export interface LevelAdvancementResult {
  newLevel: number
  hitPointGain: number
  energyGain: number
  attributeGains: Partial<PlayerAttributes>
  newIntrinsics: string[]
  messages: string[]
}

/**
 * Experience and Leveling System
 */
/** role or race data that grants intrinsics at experience levels */
interface LevelIntrinsics {
  intrinsics: Array<{ level: number; intrinsic: string }>
}

export class ExperienceManager {
  private rng: RandomNumberGenerator

  constructor(rng: RandomNumberGenerator) {
    this.rng = rng
  }

  /**
   * Get experience required for a specific level
   */
  public getExperienceRequired(level: number): number {
    // exper.c newuexp(): experience needed to advance past level-1
    return newuexp(level - 1)
  }

  /**
   * Get the level for a given experience amount
   */
  public getLevelForExperience(experience: number): number {
    for (let level = MAXULEV; level >= 1; level--) {
      if (experience >= this.getExperienceRequired(level)) {
        return level
      }
    }
    return 1
  }

  /**
   * Calculate experience needed for next level
   */
  public getExperienceToNextLevel(player: Player): number {
    const nextLevelExp = this.getExperienceRequired(player.level + 1)
    return Math.max(0, nextLevelExp - player.experience)
  }

  /**
   * Add experience to a player and handle level advancement
   */
  public addExperience(player: Player, amount: number): LevelAdvancementResult[] {
    const oldLevel = player.level
    player.experience += amount
    const newLevel = this.getLevelForExperience(player.experience)
    
    const advancements: LevelAdvancementResult[] = []
    
    // Handle multiple level gains
    for (let level = oldLevel + 1; level <= newLevel; level++) {
      const advancement = this.advanceLevel(player, level)
      advancements.push(advancement)
    }
    
    return advancements
  }

  /**
   * Advance player to a specific level
   */
  public advanceLevel(player: Player, newLevel: number): LevelAdvancementResult {
    const oldLevel = player.level
    player.level = newLevel
    
    const roleData = ROLE_DEFINITIONS[player.role]
    const raceData = RACE_DEFINITIONS[player.race]
    
    // Calculate hit point gain
    const hitPointGain = this.calculateHitPointGain(player, roleData, raceData)
    player.hitPoints += hitPointGain
    player.maxHitPoints += hitPointGain
    
    // Calculate energy gain
    const energyGain = this.calculateEnergyGain(player, roleData, raceData)
    player.energy += energyGain
    player.maxEnergy += energyGain
    
    // Check for attribute improvements
    const attributeGains = this.checkAttributeTraining(player)
    
    // Check for new intrinsics
    const newIntrinsics = this.checkNewIntrinsics(player, roleData, raceData, newLevel)
    
    // Add new intrinsics to player
    for (const intrinsic of newIntrinsics) {
      player.intrinsics.add(intrinsic)
    }
    
    // Generate level-up messages
    const messages = this.generateLevelUpMessages(player, oldLevel, newLevel, hitPointGain, energyGain, attributeGains, newIntrinsics)
    
    return {
      newLevel,
      hitPointGain,
      energyGain,
      attributeGains,
      newIntrinsics,
      messages
    }
  }

  /**
   * Check if player can train attributes and apply training
   */
  public trainAttributes(player: Player, exercisedAttributes: Partial<PlayerAttributes>): Partial<PlayerAttributes> {
    const gains: Partial<PlayerAttributes> = {}
    const raceData = RACE_DEFINITIONS[player.race]
    
    for (const [attr, exercised] of Object.entries(exercisedAttributes) as Array<[keyof PlayerAttributes, number]>) {
      if (exercised > 0 && this.canTrainAttribute(player, attr)) {
        // NetHack's attribute training is based on level and current attribute
        const trainChance = this.getAttributeTrainingChance(player, attr)
        
        if (this.rng.rn2(100) < trainChance) {
          const currentValue = player.attributes[attr]
          const maxValue = raceData.attributeMax[attr]
          
          if (currentValue < maxValue) {
            player.attributes[attr]++
            gains[attr] = 1
          }
        }
      }
    }
    
    return gains
  }

  /**
   * Apply attribute enhancement (magical/potion-based)
   */
  public enhanceAttribute(player: Player, attribute: keyof PlayerAttributes, amount: number): boolean {
    const raceData = RACE_DEFINITIONS[player.race]
    const currentValue = player.attributes[attribute]
    const maxValue = raceData.attributeMax[attribute]
    
    if (currentValue >= maxValue) {
      return false // Already at maximum
    }
    
    const newValue = Math.min(maxValue, currentValue + amount)
    player.attributes[attribute] = newValue
    
    return newValue > currentValue
  }

  /**
   * Apply attribute damage/drain
   */
  public damageAttribute(player: Player, attribute: keyof PlayerAttributes, amount: number): boolean {
    const raceData = RACE_DEFINITIONS[player.race]
    const currentValue = player.attributes[attribute]
    const minValue = raceData.attributeMin[attribute]
    
    if (currentValue <= minValue) {
      return false // Already at minimum
    }
    
    const newValue = Math.max(minValue, currentValue - amount)
    player.attributes[attribute] = newValue
    
    return newValue < currentValue
  }

  // === Private Helper Methods ===

  /**
   * Calculate hit point gain for level up
   */
  private calculateHitPointGain(player: Player, _roleData: unknown, _raceData: unknown): number {
    // exper.c newhp(), using the level being left (u.ulevel before increment)
    return newhp(this.rng, player.role, player.race, player.level - 1, player.attributes.constitution, false)
  }

  /**
   * Calculate energy gain for level up
   */
  private calculateEnergyGain(player: Player, _roleData: unknown, _raceData: unknown): number {
    // exper.c newpw()
    return newpw(this.rng, player.role, player.race, player.level - 1, player.attributes.wisdom, false)
  }

  /**
   * Check for automatic attribute training on level up
   */
  private checkAttributeTraining(_player: Player): Partial<PlayerAttributes> {
    // NetHack never raises attributes on level gain; they change through
    // exercise (attrib.c exerchk), potions, and other effects.
    return {}
  }

  /**
   * Check if an attribute can be trained
   */
  private canTrainAttribute(player: Player, attribute: keyof PlayerAttributes): boolean {
    const raceData = RACE_DEFINITIONS[player.race]
    const currentValue = player.attributes[attribute]
    const maxValue = raceData.attributeMax[attribute]
    
    return currentValue < maxValue
  }

  /**
   * Get attribute training chance percentage
   */
  private getAttributeTrainingChance(player: Player, attribute: keyof PlayerAttributes): number {
    // Training becomes harder at higher levels and higher attribute values
    const currentValue = player.attributes[attribute]
    const level = player.level
    
    // Base chance decreases with attribute value and level
    const chance = 100 - (currentValue * 2) - (level * 2)
    
    // Minimum 5% chance, maximum 50% chance
    return Math.max(5, Math.min(50, chance))
  }

  /**
   * Check for new intrinsics gained at this level
   */
  private checkNewIntrinsics(_player: Player, roleData: LevelIntrinsics, raceData: LevelIntrinsics, newLevel: number): string[] {
    const newIntrinsics: string[] = []
    
    // Check role intrinsics
    for (const intrinsic of roleData.intrinsics) {
      if (intrinsic.level === newLevel) {
        newIntrinsics.push(intrinsic.intrinsic)
      }
    }
    
    // Check racial intrinsics
    for (const intrinsic of raceData.intrinsics) {
      if (intrinsic.level === newLevel) {
        newIntrinsics.push(intrinsic.intrinsic)
      }
    }
    
    return newIntrinsics
  }

  /**
   * Generate level-up messages
   */
  private generateLevelUpMessages(
    _player: Player,
    _oldLevel: number,
    newLevel: number,
    hitPointGain: number,
    energyGain: number,
    attributeGains: Partial<PlayerAttributes>,
    newIntrinsics: string[]
  ): string[] {
    const messages: string[] = []
    
    // exper.c pluslvl(): HP/energy gains are not announced
    void hitPointGain
    void energyGain
    messages.push('You feel more experienced.')
    messages.push(`Welcome to experience level ${newLevel}.`)
    
    // Attribute gain messages
    for (const [attr, gain] of Object.entries(attributeGains)) {
      if (gain && gain > 0) {
        messages.push(`You feel ${this.getAttributeGainMessage(attr as keyof PlayerAttributes)}.`)
      }
    }
    
    // Intrinsic gain messages
    for (const intrinsic of newIntrinsics) {
      const message = this.getIntrinsicGainMessage(intrinsic)
      if (message) {
        messages.push(message)
      }
    }
    
    return messages
  }

  /**
   * Get attribute gain message
   */
  private getAttributeGainMessage(attribute: keyof PlayerAttributes): string {
    const messages = {
      strength: 'stronger',
      intelligence: 'smarter',
      wisdom: 'wiser', 
      dexterity: 'more agile',
      constitution: 'tougher',
      charisma: 'more charismatic'
    }
    return messages[attribute]
  }

  /**
   * Get intrinsic gain message
   */
  private getIntrinsicGainMessage(intrinsic: string): string {
    const messages: Record<string, string> = {
      'stealth': 'You feel stealthy.',
      'speed': 'You feel quick.',
      'searching': 'You feel perceptive.',
      'warning': 'You feel sensitive.',
      'poison_resistance': 'You feel healthy.',
      'fire_resistance': 'You feel cool.',
      'cold_resistance': 'You feel warm.',
      'shock_resistance': 'You feel insulated.',
      'sleep_resistance': 'You feel wide awake.',
      'see_invisible': 'Your eyes feel very sharp.',
      'infravision': 'Your eyes glow red.',
      'teleport_control': 'You feel controlled.'
    }
    return messages[intrinsic] || `You gained ${intrinsic}.`
  }
}
