// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * NetHack Role and Race Data
 * 
 * Contains the complete definitions for all 13 player roles and 5 races,
 * converted from the original NetHack C data structures in role.c and u_init.c
 */

import type { PlayerRole, PlayerRace, Alignment } from '@/types'

/**
 * Starting inventory item definition
 */
export interface StartingItem {
  type: string
  enchantment?: number
  itemClass: string
  quantity: number
  blessed?: 'blessed' | 'cursed' | 'uncursed' | 'random'
}

/**
 * Role-specific intrinsic ability gained at certain levels
 */
export interface RoleIntrinsic {
  level: number
  intrinsic: string
  gainMessage?: string
  loseMessage?: string
}

/**
 * Complete role definition data
 */
export interface RoleDefinition {
  name: PlayerRole
  filecode: string // 3-letter code for save files
  male: string
  female: string
  
  // Role progression titles (level-based)
  titles: {
    male: string[]
    female: string[]
  }
  
  // Pantheon (gods)
  godNames: {
    lawful: string
    neutral: string  
    chaotic: string
  }
  
  // Home location names
  homeLocation: string
  questLocation: string
  
  // Allowed alignments
  allowedAlignments: Alignment[]
  
  // Allowed races
  allowedRaces: PlayerRace[]
  
  // Attribute modifiers
  attributeBase: {
    strength: number
    intelligence: number
    wisdom: number
    dexterity: number
    constitution: number
    charisma: number
  }
  
  // Hit points and energy
  hitPointBonus: number
  energyBonus: number
  
  // Starting inventory
  startingInventory: StartingItem[]
  
  // Role intrinsics gained by level
  intrinsics: RoleIntrinsic[]
  
  // Restricted items/spells
  restrictions: string[]
}

/**
 * Race definition data
 */
export interface RaceDefinition {
  name: PlayerRace
  adjective: string // "human", "elven", etc.
  collective: string // "humanity", "elvenkind", etc.
  filecode: string // 3-letter code
  
  // Gender names (if different from role)
  genderNames?: {
    male?: string
    female?: string
  }
  
  // Allowed alignments
  allowedAlignments: Alignment[]
  
  // Attribute limits
  attributeMin: {
    strength: number
    intelligence: number
    wisdom: number
    dexterity: number
    constitution: number
    charisma: number
  }
  
  attributeMax: {
    strength: number
    intelligence: number
    wisdom: number
    dexterity: number
    constitution: number
    charisma: number
  }
  
  // Hit points and energy bonuses
  hitPointBonus: {
    initial: number
    perLevel: number
    constitution: number
  }
  
  energyBonus: {
    initial: number
    perLevel: number
    wisdom: number
  }
  
  // Racial intrinsics
  intrinsics: RoleIntrinsic[]
}

/**
 * All 13 NetHack roles with complete data
 */
export const ROLE_DEFINITIONS: Record<PlayerRole, RoleDefinition> = {
  'Archeologist': {
    name: 'Archeologist',
    filecode: 'Arc',
    male: 'Archeologist',
    female: 'Archeologist',
    titles: {
      male: ['Digger', 'Field Worker', 'Investigator', 'Exhumer', 'Excavator', 
             'Spelunker', 'Speleologist', 'Collector', 'Curator'],
      female: ['Digger', 'Field Worker', 'Investigator', 'Exhumer', 'Excavator', 
               'Spelunker', 'Speleologist', 'Collector', 'Curator']
    },
    godNames: {
      lawful: 'Quetzalcoatl',
      neutral: 'Camaxtli', 
      chaotic: 'Huhetotl'
    },
    homeLocation: 'the College of Archeology',
    questLocation: 'the Tomb of the Toltec Kings',
    allowedAlignments: ['Lawful', 'Neutral'],
    allowedRaces: ['Human', 'Dwarf', 'Gnome'],
    attributeBase: { strength: 7, intelligence: 10, wisdom: 10, dexterity: 7, constitution: 7, charisma: 7 },
    hitPointBonus: 11,
    energyBonus: 1,
    startingInventory: [
      { type: 'bullwhip', enchantment: 2, itemClass: 'weapon', quantity: 1 },
      { type: 'leather_jacket', enchantment: 0, itemClass: 'armor', quantity: 1 },
      { type: 'fedora', enchantment: 0, itemClass: 'armor', quantity: 1 },
      { type: 'food_ration', itemClass: 'food', quantity: 3, blessed: 'uncursed' },
      { type: 'pick_axe', itemClass: 'tool', quantity: 1 },
      { type: 'tinning_kit', itemClass: 'tool', quantity: 1 },
      { type: 'touchstone', itemClass: 'gem', quantity: 1, blessed: 'uncursed' },
      { type: 'sack', itemClass: 'tool', quantity: 1, blessed: 'uncursed' }
    ],
    intrinsics: [
      { level: 1, intrinsic: 'stealth' },
      { level: 1, intrinsic: 'speed' },
      { level: 10, intrinsic: 'searching', gainMessage: 'perceptive' }
    ],
    restrictions: []
  },

  'Barbarian': {
    name: 'Barbarian',
    filecode: 'Bar',
    male: 'Barbarian',
    female: 'Barbarian',
    titles: {
      male: ['Plunderer', 'Pillager', 'Bandit', 'Brigand', 'Raider', 
             'Reaver', 'Slayer', 'Chieftain', 'Conqueror'],
      female: ['Plunderer', 'Pillager', 'Bandit', 'Brigand', 'Raider', 
               'Reaver', 'Slayer', 'Chieftain', 'Conqueror']
    },
    godNames: {
      lawful: 'Mitra',
      neutral: 'Crom',
      chaotic: 'Set'
    },
    homeLocation: 'the Camp of the Duali Tribe',
    questLocation: 'the Duali Tribe',
    allowedAlignments: ['Neutral', 'Chaotic'],
    allowedRaces: ['Human', 'Orc'],
    attributeBase: { strength: 16, intelligence: 7, wisdom: 7, dexterity: 15, constitution: 16, charisma: 6 },
    hitPointBonus: 14,
    energyBonus: 1,
    startingInventory: [
      { type: 'two_handed_sword', enchantment: 0, itemClass: 'weapon', quantity: 1 },
      { type: 'axe', enchantment: 0, itemClass: 'weapon', quantity: 1 },
      { type: 'ring_mail', enchantment: 0, itemClass: 'armor', quantity: 1 },
      { type: 'food_ration', itemClass: 'food', quantity: 1, blessed: 'uncursed' }
    ],
    intrinsics: [
      { level: 1, intrinsic: 'poison_resistance' },
      { level: 7, intrinsic: 'speed', gainMessage: 'quick', loseMessage: 'slow' },
      { level: 15, intrinsic: 'stealth', gainMessage: 'stealthy' }
    ],
    restrictions: []
  },

  'Caveman': {
    name: 'Caveman',
    filecode: 'Cav',
    male: 'Caveman',
    female: 'Cavewoman',
    titles: {
      male: ['Troglodyte', 'Aborigine', 'Wanderer', 'Vagrant', 'Wayfarer',
             'Roamer', 'Nomad', 'Rover', 'Pioneer'],
      female: ['Troglodyte', 'Aborigine', 'Wanderer', 'Vagrant', 'Wayfarer',
               'Roamer', 'Nomad', 'Rover', 'Pioneer']
    },
    godNames: {
      lawful: 'Anu',
      neutral: 'Ishtar',
      chaotic: 'Anshar'
    },
    homeLocation: 'the Caves of the Ancestors',
    questLocation: 'the Dragon Caves',
    allowedAlignments: ['Lawful', 'Neutral'],
    allowedRaces: ['Human', 'Dwarf', 'Gnome'],
    attributeBase: { strength: 10, intelligence: 7, wisdom: 7, dexterity: 7, constitution: 8, charisma: 6 },
    hitPointBonus: 14,
    energyBonus: 1,
    startingInventory: [
      { type: 'club', enchantment: 1, itemClass: 'weapon', quantity: 1 },
      { type: 'sling', enchantment: 2, itemClass: 'weapon', quantity: 1 },
      { type: 'flint', itemClass: 'gem', quantity: 15 },
      { type: 'rock', itemClass: 'gem', quantity: 3, blessed: 'uncursed' },
      { type: 'leather_armor', enchantment: 0, itemClass: 'armor', quantity: 1 }
    ],
    intrinsics: [
      { level: 7, intrinsic: 'speed', gainMessage: 'quick', loseMessage: 'slow' },
      { level: 15, intrinsic: 'warning', gainMessage: 'sensitive' }
    ],
    restrictions: []
  },

  'Healer': {
    name: 'Healer',
    filecode: 'Hea',
    male: 'Healer',
    female: 'Healer',
    titles: {
      male: ['Rhizotomist', 'Empiric', 'Embalmer', 'Dresser', 'Medico',
             'Alienist', 'Chirurgeon', 'Surgeon', 'Physician'],
      female: ['Rhizotomist', 'Empiric', 'Embalmer', 'Dresser', 'Medico',
               'Alienist', 'Chirurgeon', 'Surgeon', 'Physician']
    },
    godNames: {
      lawful: 'Athena',
      neutral: 'Hermes',
      chaotic: 'Poseidon'
    },
    homeLocation: 'the Temple of Epidaurus',
    questLocation: 'the Temple of Epidaurus',
    allowedAlignments: ['Neutral'],
    allowedRaces: ['Human', 'Gnome'],
    attributeBase: { strength: 7, intelligence: 7, wisdom: 13, dexterity: 7, constitution: 11, charisma: 16 },
    hitPointBonus: 11,
    energyBonus: 1,
    startingInventory: [
      { type: 'scalpel', enchantment: 0, itemClass: 'weapon', quantity: 1 },
      { type: 'leather_gloves', enchantment: 1, itemClass: 'armor', quantity: 1 },
      { type: 'stethoscope', itemClass: 'tool', quantity: 1, blessed: 'uncursed' },
      { type: 'potion_of_healing', itemClass: 'potion', quantity: 4 },
      { type: 'potion_of_extra_healing', itemClass: 'potion', quantity: 4 },
      { type: 'wand_of_sleep', itemClass: 'wand', quantity: 1 },
      { type: 'spellbook_of_healing', itemClass: 'spellbook', quantity: 1, blessed: 'blessed' },
      { type: 'spellbook_of_extra_healing', itemClass: 'spellbook', quantity: 1, blessed: 'blessed' },
      { type: 'spellbook_of_stone_to_flesh', itemClass: 'spellbook', quantity: 1, blessed: 'blessed' },
      { type: 'apple', itemClass: 'food', quantity: 5, blessed: 'uncursed' }
    ],
    intrinsics: [
      { level: 1, intrinsic: 'poison_resistance' },
      { level: 15, intrinsic: 'warning', gainMessage: 'sensitive' }
    ],
    restrictions: ['no_edged_weapons']
  },

  'Knight': {
    name: 'Knight',
    filecode: 'Kni',
    male: 'Knight',
    female: 'Knight',
    titles: {
      male: ['Gallant', 'Esquire', 'Bachelor', 'Sergeant', 'Knight',
             'Banneret', 'Chevalier', 'Seignieur', 'Paladin'],
      female: ['Gallant', 'Esquire', 'Bachelor', 'Sergeant', 'Dame',
               'Banneret', 'Chevalier', 'Seignieur', 'Paladin']
    },
    godNames: {
      lawful: 'Lugh',
      neutral: 'Brigit',
      chaotic: 'Manannan Mac Lir'
    },
    homeLocation: 'Camelot Castle',
    questLocation: 'the Isle of Glass',
    allowedAlignments: ['Lawful'],
    allowedRaces: ['Human'],
    attributeBase: { strength: 13, intelligence: 7, wisdom: 14, dexterity: 8, constitution: 10, charisma: 17 },
    hitPointBonus: 14,
    energyBonus: 1,
    startingInventory: [
      { type: 'long_sword', enchantment: 1, itemClass: 'weapon', quantity: 1 },
      { type: 'lance', enchantment: 1, itemClass: 'weapon', quantity: 1 },
      { type: 'ring_mail', enchantment: 1, itemClass: 'armor', quantity: 1 },
      { type: 'helmet', enchantment: 0, itemClass: 'armor', quantity: 1 },
      { type: 'small_shield', enchantment: 0, itemClass: 'armor', quantity: 1 },
      { type: 'leather_gloves', enchantment: 0, itemClass: 'armor', quantity: 1 },
      { type: 'apple', itemClass: 'food', quantity: 10, blessed: 'uncursed' },
      { type: 'carrot', itemClass: 'food', quantity: 10, blessed: 'uncursed' }
    ],
    intrinsics: [
      { level: 7, intrinsic: 'speed', gainMessage: 'quick', loseMessage: 'slow' }
    ],
    restrictions: []
  },

  'Monk': {
    name: 'Monk',
    filecode: 'Mon',
    male: 'Monk',
    female: 'Monk',
    titles: {
      male: ['Candidate', 'Novice', 'Initiate', 'Student of Stones', 'Student of Waters',
             'Student of Metals', 'Student of Winds', 'Student of Fire', 'Master'],
      female: ['Candidate', 'Novice', 'Initiate', 'Student of Stones', 'Student of Waters',
               'Student of Metals', 'Student of Winds', 'Student of Fire', 'Master']
    },
    godNames: {
      lawful: 'Shan Lai Ching',
      neutral: 'Chih Sung-tzu',
      chaotic: 'Huan Ti'
    },
    homeLocation: 'the Monastery of Chan-Sune',
    questLocation: 'the Monastery of the Earth-Lord',
    allowedAlignments: ['Lawful', 'Neutral', 'Chaotic'],
    allowedRaces: ['Human'],
    attributeBase: { strength: 10, intelligence: 7, wisdom: 8, dexterity: 8, constitution: 7, charisma: 7 },
    hitPointBonus: 12,
    energyBonus: 2,
    startingInventory: [
      { type: 'leather_gloves', enchantment: 2, itemClass: 'armor', quantity: 1 },
      { type: 'robe', enchantment: 1, itemClass: 'armor', quantity: 1 },
      { type: 'random_spellbook', itemClass: 'spellbook', quantity: 1, blessed: 'blessed' },
      { type: 'random_scroll', itemClass: 'scroll', quantity: 1 },
      { type: 'potion_of_healing', itemClass: 'potion', quantity: 3 },
      { type: 'food_ration', itemClass: 'food', quantity: 3, blessed: 'uncursed' },
      { type: 'apple', itemClass: 'food', quantity: 5 },
      { type: 'orange', itemClass: 'food', quantity: 5 },
      { type: 'fortune_cookie', itemClass: 'food', quantity: 3 }
    ],
    intrinsics: [
      { level: 1, intrinsic: 'speed' },
      { level: 1, intrinsic: 'sleep_resistance' },
      { level: 1, intrinsic: 'see_invisible' },
      { level: 3, intrinsic: 'poison_resistance', gainMessage: 'healthy' },
      { level: 5, intrinsic: 'stealth', gainMessage: 'stealthy' },
      { level: 7, intrinsic: 'warning', gainMessage: 'sensitive' },
      { level: 9, intrinsic: 'searching', gainMessage: 'perceptive', loseMessage: 'unaware' },
      { level: 11, intrinsic: 'fire_resistance', gainMessage: 'cool', loseMessage: 'warmer' },
      { level: 13, intrinsic: 'cold_resistance', gainMessage: 'warm', loseMessage: 'cooler' },
      { level: 15, intrinsic: 'shock_resistance', gainMessage: 'insulated', loseMessage: 'conductive' },
      { level: 17, intrinsic: 'teleport_control', gainMessage: 'controlled', loseMessage: 'uncontrolled' }
    ],
    restrictions: ['no_weapons', 'no_armor']
  },

  'Priest': {
    name: 'Priest',
    filecode: 'Pri',
    male: 'Priest',
    female: 'Priestess',
    titles: {
      male: ['Aspirant', 'Acolyte', 'Adept', 'Priest', 'Curate',
             'Canon', 'Lama', 'Patriarch', 'High Priest'],
      female: ['Aspirant', 'Acolyte', 'Adept', 'Priestess', 'Curate',
               'Canon', 'Lama', 'Matriarch', 'High Priestess']
    },
    godNames: {
      lawful: 'Ptah',
      neutral: 'Thoth', 
      chaotic: 'Anhur'
    },
    homeLocation: 'the Great Temple',
    questLocation: 'the Temple of Nalzok',
    allowedAlignments: ['Lawful', 'Neutral', 'Chaotic'],
    allowedRaces: ['Human', 'Elf'],
    attributeBase: { strength: 7, intelligence: 7, wisdom: 10, dexterity: 7, constitution: 7, charisma: 7 },
    hitPointBonus: 12,
    energyBonus: 4,
    startingInventory: [
      { type: 'mace', enchantment: 1, itemClass: 'weapon', quantity: 1 },
      { type: 'robe', enchantment: 0, itemClass: 'armor', quantity: 1 },
      { type: 'small_shield', enchantment: 0, itemClass: 'armor', quantity: 1 },
      { type: 'clove_of_garlic', itemClass: 'food', quantity: 1, blessed: 'uncursed' },
      { type: 'sprig_of_wolfsbane', itemClass: 'food', quantity: 1, blessed: 'uncursed' },
      { type: 'spellbook_of_healing', itemClass: 'spellbook', quantity: 1, blessed: 'blessed' },
      { type: 'spellbook_of_detect_monsters', itemClass: 'spellbook', quantity: 1, blessed: 'blessed' },
      { type: 'potion_of_water', itemClass: 'potion', quantity: 4, blessed: 'blessed' }
    ],
    intrinsics: [
      { level: 15, intrinsic: 'warning', gainMessage: 'sensitive' },
      { level: 20, intrinsic: 'fire_resistance', gainMessage: 'cool', loseMessage: 'warmer' }
    ],
    restrictions: ['no_edged_weapons']
  },

  'Ranger': {
    name: 'Ranger',
    filecode: 'Ran',
    male: 'Ranger',
    female: 'Ranger',
    titles: {
      male: ['Tenderfoot', 'Lookout', 'Trailblazer', 'Reconnoiterer', 'Scout',
             'Arbalester', 'Archer', 'Sharpshooter', 'Marksman'],
      female: ['Tenderfoot', 'Lookout', 'Trailblazer', 'Reconnoiterer', 'Scout',
               'Arbalester', 'Archer', 'Sharpshooter', 'Markswoman']
    },
    godNames: {
      lawful: 'Mercury',
      neutral: 'Venus',
      chaotic: 'Mars'
    },
    homeLocation: 'Orion\'s camp',
    questLocation: 'the Hunting Lodge of the Legendary Tracker',
    allowedAlignments: ['Neutral', 'Chaotic'],
    allowedRaces: ['Human', 'Elf', 'Gnome', 'Orc'],
    attributeBase: { strength: 13, intelligence: 13, wisdom: 13, dexterity: 9, constitution: 13, charisma: 7 },
    hitPointBonus: 13,
    energyBonus: 1,
    startingInventory: [
      { type: 'elven_dagger', enchantment: 1, itemClass: 'weapon', quantity: 1 },
      { type: 'elven_bow', enchantment: 1, itemClass: 'weapon', quantity: 1 },
      { type: 'elven_arrow', enchantment: 2, itemClass: 'weapon', quantity: 50 },
      { type: 'elven_cloak', enchantment: 2, itemClass: 'armor', quantity: 1 },
      { type: 'cram_ration', itemClass: 'food', quantity: 4, blessed: 'uncursed' }
    ],
    intrinsics: [
      { level: 1, intrinsic: 'searching' },
      { level: 7, intrinsic: 'stealth', gainMessage: 'stealthy' },
      { level: 15, intrinsic: 'see_invisible' }
    ],
    restrictions: []
  },

  'Rogue': {
    name: 'Rogue',
    filecode: 'Rog',
    male: 'Rogue',
    female: 'Rogue',
    titles: {
      male: ['Footpad', 'Cutpurse', 'Rogue', 'Pilferer', 'Robber',
             'Burglar', 'Filcher', 'Sharper', 'Magsman'],
      female: ['Footpad', 'Cutpurse', 'Rogue', 'Pilferer', 'Robber',
               'Burglar', 'Filcher', 'Sharper', 'Magsman']
    },
    godNames: {
      lawful: 'Issek',
      neutral: 'Mog',
      chaotic: 'Kos'
    },
    homeLocation: 'the Thieves\' Guild Hall',
    questLocation: 'the Assassins\' Guild Hall',
    allowedAlignments: ['Chaotic'],
    allowedRaces: ['Human', 'Orc'],
    attributeBase: { strength: 7, intelligence: 7, wisdom: 7, dexterity: 10, constitution: 7, charisma: 6 },
    hitPointBonus: 10,
    energyBonus: 1,
    startingInventory: [
      { type: 'short_sword', enchantment: 0, itemClass: 'weapon', quantity: 1 },
      { type: 'dagger', enchantment: 0, itemClass: 'weapon', quantity: 10 },
      { type: 'leather_armor', enchantment: 1, itemClass: 'armor', quantity: 1 },
      { type: 'lock_pick', itemClass: 'tool', quantity: 1, blessed: 'uncursed' },
      { type: 'sack', itemClass: 'tool', quantity: 1, blessed: 'uncursed' }
    ],
    intrinsics: [
      { level: 1, intrinsic: 'stealth' },
      { level: 10, intrinsic: 'searching', gainMessage: 'perceptive' }
    ],
    restrictions: []
  },

  'Samurai': {
    name: 'Samurai',
    filecode: 'Sam',
    male: 'Samurai',
    female: 'Samurai',
    titles: {
      male: ['Hatamoto', 'Ronin', 'Ninja', 'Joshu', 'Ryoshu',
             'Kokushu', 'Daimyo', 'Kuge', 'Shogun'],
      female: ['Hatamoto', 'Ronin', 'Kunoichi', 'Joshu', 'Ryoshu',
               'Kokushu', 'Daimyo', 'Kuge', 'Shogun']
    },
    godNames: {
      lawful: 'Amaterasu Omikami',
      neutral: 'Raijin',
      chaotic: 'Susanowo'
    },
    homeLocation: 'the Castle of the Taro Clan',
    questLocation: 'the Shogun\'s Castle',
    allowedAlignments: ['Lawful', 'Neutral'],
    allowedRaces: ['Human'],
    attributeBase: { strength: 10, intelligence: 8, wisdom: 7, dexterity: 10, constitution: 17, charisma: 6 },
    hitPointBonus: 13,
    energyBonus: 1,
    startingInventory: [
      { type: 'katana', enchantment: 0, itemClass: 'weapon', quantity: 1 },
      { type: 'wakizashi', enchantment: 0, itemClass: 'weapon', quantity: 1 },
      { type: 'yumi', enchantment: 0, itemClass: 'weapon', quantity: 1 },
      { type: 'ya', enchantment: 0, itemClass: 'weapon', quantity: 25 },
      { type: 'splint_mail', enchantment: 0, itemClass: 'armor', quantity: 1 }
    ],
    intrinsics: [
      { level: 1, intrinsic: 'speed' },
      { level: 15, intrinsic: 'stealth', gainMessage: 'stealthy' }
    ],
    restrictions: []
  },

  'Tourist': {
    name: 'Tourist',
    filecode: 'Tou',
    male: 'Tourist',
    female: 'Tourist',
    titles: {
      male: ['Rambler', 'Sightseer', 'Excursionist', 'Peregrinator', 'Traveler',
             'Journeyer', 'Voyager', 'Explorer', 'Adventurer'],
      female: ['Rambler', 'Sightseer', 'Excursionist', 'Peregrinator', 'Traveler',
               'Journeyer', 'Voyager', 'Explorer', 'Adventurer']
    },
    godNames: {
      lawful: 'Blind Io',
      neutral: 'The Lady',
      chaotic: 'Offler'
    },
    homeLocation: 'Ankh-Morpork',
    questLocation: 'the Thieves\' Guild Hall',
    allowedAlignments: ['Neutral'],
    allowedRaces: ['Human'],
    attributeBase: { strength: 7, intelligence: 10, wisdom: 6, dexterity: 7, constitution: 7, charisma: 10 },
    hitPointBonus: 8,
    energyBonus: 1,
    startingInventory: [
      { type: 'dart', enchantment: 2, itemClass: 'weapon', quantity: 25 },
      { type: 'hawaiian_shirt', enchantment: 0, itemClass: 'armor', quantity: 1 },
      { type: 'expensive_camera', itemClass: 'tool', quantity: 1, blessed: 'uncursed' },
      { type: 'credit_card', itemClass: 'tool', quantity: 1, blessed: 'uncursed' },
      { type: 'food_ration', itemClass: 'food', quantity: 10, blessed: 'uncursed' },
      { type: 'potion_of_extra_healing', itemClass: 'potion', quantity: 2, blessed: 'uncursed' }
    ],
    intrinsics: [
      { level: 10, intrinsic: 'searching', gainMessage: 'perceptive' },
      { level: 20, intrinsic: 'poison_resistance', gainMessage: 'hardy' }
    ],
    restrictions: []
  },

  'Valkyrie': {
    name: 'Valkyrie',
    filecode: 'Val',
    male: 'Valkyrie',
    female: 'Valkyrie',
    titles: {
      male: ['Stripling', 'Skirmisher', 'Fighter', 'Man-at-arms', 'Warrior',
             'Swashbuckler', 'Hero', 'Champion', 'Lord'],
      female: ['Stripling', 'Skirmisher', 'Fighter', 'Woman-at-arms', 'Warrior',
               'Swashbuckler', 'Heroine', 'Champion', 'Lady']
    },
    godNames: {
      lawful: 'Tyr',
      neutral: 'Odin',
      chaotic: 'Loki'
    },
    homeLocation: 'the Shrine of Destiny',
    questLocation: 'the Shrine of Destiny',
    allowedAlignments: ['Lawful', 'Neutral'],
    allowedRaces: ['Human', 'Dwarf'],
    attributeBase: { strength: 10, intelligence: 7, wisdom: 7, dexterity: 7, constitution: 10, charisma: 7 },
    hitPointBonus: 14,
    energyBonus: 1,
    startingInventory: [
      { type: 'long_sword', enchantment: 1, itemClass: 'weapon', quantity: 1 },
      { type: 'dagger', enchantment: 0, itemClass: 'weapon', quantity: 1 },
      { type: 'small_shield', enchantment: 3, itemClass: 'armor', quantity: 1 },
      { type: 'food_ration', itemClass: 'food', quantity: 1, blessed: 'uncursed' }
    ],
    intrinsics: [
      { level: 1, intrinsic: 'cold_resistance' },
      { level: 1, intrinsic: 'stealth' },
      { level: 7, intrinsic: 'speed', gainMessage: 'quick', loseMessage: 'slow' }
    ],
    restrictions: []
  },

  'Wizard': {
    name: 'Wizard',
    filecode: 'Wiz',
    male: 'Wizard',
    female: 'Wizard',
    titles: {
      male: ['Evoker', 'Conjurer', 'Thaumaturge', 'Magician', 'Enchanter',
             'Sorcerer', 'Necromancer', 'Wizard', 'Mage'],
      female: ['Evoker', 'Conjurer', 'Thaumaturge', 'Magician', 'Enchantress',
               'Sorceress', 'Necromancress', 'Wizard', 'Mage']
    },
    godNames: {
      lawful: 'Ptah',
      neutral: 'Thoth',
      chaotic: 'Anhur'
    },
    homeLocation: 'the Lonely Tower',
    questLocation: 'the Tower of Darkness',
    allowedAlignments: ['Neutral', 'Chaotic'],
    allowedRaces: ['Human', 'Elf', 'Gnome', 'Orc'],
    attributeBase: { strength: 7, intelligence: 10, wisdom: 7, dexterity: 7, constitution: 7, charisma: 7 },
    hitPointBonus: 10,
    energyBonus: 4,
    startingInventory: [
      { type: 'quarterstaff', enchantment: 1, itemClass: 'weapon', quantity: 1 },
      { type: 'dagger', enchantment: 0, itemClass: 'weapon', quantity: 1 },
      { type: 'cloak_of_magic_resistance', enchantment: 0, itemClass: 'armor', quantity: 1 },
      { type: 'spellbook_of_force_bolt', itemClass: 'spellbook', quantity: 1, blessed: 'blessed' },
      { type: 'spellbook_of_magic_missile', itemClass: 'spellbook', quantity: 1, blessed: 'blessed' },
      { type: 'potion_of_restore_ability', itemClass: 'potion', quantity: 2, blessed: 'blessed' }
    ],
    intrinsics: [
      { level: 15, intrinsic: 'warning', gainMessage: 'sensitive' },
      { level: 17, intrinsic: 'teleport_control', gainMessage: 'controlled', loseMessage: 'uncontrolled' }
    ],
    restrictions: []
  }
}

/**
 * All 5 NetHack races with complete data
 */
export const RACE_DEFINITIONS: Record<PlayerRace, RaceDefinition> = {
  'Human': {
    name: 'Human',
    adjective: 'human',
    collective: 'humanity', 
    filecode: 'Hum',
    allowedAlignments: ['Lawful', 'Neutral', 'Chaotic'],
    attributeMin: { strength: 3, intelligence: 3, wisdom: 3, dexterity: 3, constitution: 3, charisma: 3 },
    attributeMax: { strength: 118, intelligence: 18, wisdom: 18, dexterity: 18, constitution: 18, charisma: 18 },
    hitPointBonus: { initial: 2, perLevel: 0, constitution: 2 },
    energyBonus: { initial: 1, perLevel: 0, wisdom: 2 },
    intrinsics: []
  },

  'Elf': {
    name: 'Elf',
    adjective: 'elven',
    collective: 'elvenkind',
    filecode: 'Elf',
    allowedAlignments: ['Chaotic'],
    attributeMin: { strength: 3, intelligence: 3, wisdom: 3, dexterity: 3, constitution: 3, charisma: 3 },
    attributeMax: { strength: 18, intelligence: 20, wisdom: 20, dexterity: 18, constitution: 16, charisma: 18 },
    hitPointBonus: { initial: 1, perLevel: 0, constitution: 1 },
    energyBonus: { initial: 2, perLevel: 0, wisdom: 3 },
    intrinsics: [
      { level: 1, intrinsic: 'infravision' },
      { level: 4, intrinsic: 'sleep_resistance', gainMessage: 'awake', loseMessage: 'tired' }
    ]
  },

  'Dwarf': {
    name: 'Dwarf',
    adjective: 'dwarvish',
    collective: 'dwarvenkind',
    filecode: 'Dwa',
    allowedAlignments: ['Lawful'],
    attributeMin: { strength: 3, intelligence: 3, wisdom: 3, dexterity: 3, constitution: 3, charisma: 3 },
    attributeMax: { strength: 118, intelligence: 16, wisdom: 16, dexterity: 20, constitution: 20, charisma: 16 },
    hitPointBonus: { initial: 4, perLevel: 0, constitution: 3 },
    energyBonus: { initial: 0, perLevel: 0, wisdom: 0 },
    intrinsics: [
      { level: 1, intrinsic: 'infravision' }
    ]
  },

  'Gnome': {
    name: 'Gnome',
    adjective: 'gnomish',
    collective: 'gnomehood',
    filecode: 'Gno',
    allowedAlignments: ['Neutral'],
    attributeMin: { strength: 3, intelligence: 3, wisdom: 3, dexterity: 3, constitution: 3, charisma: 3 },
    attributeMax: { strength: 68, intelligence: 19, wisdom: 18, dexterity: 18, constitution: 18, charisma: 18 },
    hitPointBonus: { initial: 1, perLevel: 0, constitution: 1 },
    energyBonus: { initial: 2, perLevel: 0, wisdom: 2 },
    intrinsics: [
      { level: 1, intrinsic: 'infravision' }
    ]
  },

  'Orc': {
    name: 'Orc',
    adjective: 'orcish',
    collective: 'orcdom',
    filecode: 'Orc',
    allowedAlignments: ['Chaotic'],
    attributeMin: { strength: 3, intelligence: 3, wisdom: 3, dexterity: 3, constitution: 3, charisma: 3 },
    attributeMax: { strength: 68, intelligence: 16, wisdom: 16, dexterity: 18, constitution: 18, charisma: 16 },
    hitPointBonus: { initial: 1, perLevel: 0, constitution: 1 },
    energyBonus: { initial: 1, perLevel: 0, wisdom: 1 },
    intrinsics: [
      { level: 1, intrinsic: 'infravision' }
    ]
  }
}
