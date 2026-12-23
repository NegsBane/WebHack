// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * NetHack Monster Definitions System
 * Converted from NetHack 3.6 src/monst.c and include/permonst.h
 * 
 * This module provides the complete monster type system for WebHack,
 * including all attack types, sizes, sounds, and monster flags.
 */

// Attack/damage types, sounds, sizes, resistances and generation flags are
// generated directly from NetHack 3.6.7 monattk.h / monflag.h by
// scripts/convert-nethack-data.mjs so the numeric values match the C source.
export {
    MonsterAttackType as AttackType,
    DamageType,
    MonsterSound,
    MonsterSize,
    MonsterResistance,
    GenerationFlags,
    MonsterFlags1,
    MonsterFlags2,
    MonsterFlags3
} from "../data/generated/nethackConstants";
import { MonsterAttackType as AttackType, DamageType, MonsterSound, MonsterSize } from "../data/generated/nethackConstants";

// Monster attack structure
export interface MonsterAttack {
    attackType: AttackType;
    damageType: DamageType;
    diceNumber: number;      // number of dice
    diceSides: number;       // sides per die
}

// Core monster class definition
export interface MonsterClassData {
    // Basic information
    name: string;
    symbol: string;           // display character
    level: number;           // base monster level
    moveSpeed: number;       // movement speed
    armorClass: number;      // base armor class
    magicResistance: number; // base magic resistance (0-127)
    alignment: number;       // basic alignment (-128 to 127)
    
    // Generation information
    generationFlags: number; // G_* flags combined
    frequency: number;       // generation frequency (0-7)
    
    // Attack patterns
    attacks: MonsterAttack[]; // up to 6 attacks
    
    // Physical properties
    corpseWeight: number;    // weight of corpse
    nutrition: number;       // nutritional value
    sound: MonsterSound;     // sounds it makes
    size: MonsterSize;       // physical size
    
    // Resistances and immunities
    resistances: number;     // MR_* flags combined
    resistancesConveyed: number; // resistances conveyed by eating
    
    // Behavior flags
    flags1: number;          // M1_* flags
    flags2: number;          // M2_* flags
    flags3: number;          // M3_* flags
    
    // Difficulty and appearance
    difficulty: number;      // monster difficulty rating
    color: string;          // display color (CSS)
    colorIndex?: number;    // NetHack color number (color.h)
}

// Monster symbol constants (from monsym.h)
export const MONSTER_SYMBOLS = {
    S_ANT: 'a',        // ants and other insects
    S_BLOB: 'b',       // blobs
    S_COCKATRICE: 'c', // cockatrice
    S_DOG: 'd',        // dogs and other canines
    S_EYE: 'e',        // eyes and spheres
    S_FELINE: 'f',     // cats and other felines
    S_GREMLIN: 'g',    // gremlins and gargoyles
    S_HUMANOID: 'h',   // humanoids
    S_IMP: 'i',        // imps and other minor demons
    S_JELLY: 'j',      // jellies
    S_KOBOLD: 'k',     // kobolds
    S_LEPRECHAUN: 'l', // leprechauns
    S_MIMIC: 'm',      // mimics
    S_NYMPH: 'n',      // nymphs
    S_ORC: 'o',        // orcs
    S_PIERCER: 'p',    // piercers
    S_QUADRUPED: 'q',  // quadrupeds
    S_RODENT: 'r',     // rodents
    S_SPIDER: 's',     // spiders, scorpions, and other arachnids
    S_TRAPPER: 't',    // trappers and lurkers
    S_UNICORN: 'u',    // unicorns and horses
    S_VORTEX: 'v',     // vortices
    S_WORM: 'w',       // worms
    S_XAN: 'x',        // xan and other insects
    S_LIGHT: 'y',      // lights
    S_ZRUTY: 'z',      // zruty
    S_ANGEL: 'A',      // angels
    S_BAT: 'B',        // bats
    S_CENTAUR: 'C',    // centaurs
    S_DRAGON: 'D',     // dragons
    S_ELEMENTAL: 'E',  // elementals
    S_FUNGUS: 'F',     // fungi
    S_GNOME: 'G',      // gnomes
    S_GIANT: 'H',      // giants
    S_INVISIBLE: 'I',  // invisible monsters
    S_JABBERWOCK: 'J', // jabberwock
    S_KOP: 'K',        // Keystone Kops
    S_LICH: 'L',       // liches
    S_MUMMY: 'M',      // mummies
    S_NAGA: 'N',       // nagas
    S_OGRE: 'O',       // ogres
    S_PUDDING: 'P',    // puddings and oozes
    S_QUANTMECH: 'Q',  // quantum mechanics
    S_RUSTMONST: 'R',  // rust monsters
    S_SNAKE: 'S',      // snakes
    S_TROLL: 'T',      // trolls
    S_UMBER: 'U',      // umber hulks
    S_VAMPIRE: 'V',    // vampires
    S_WRAITH: 'W',     // wraiths
    S_XORN: 'X',       // xorns
    S_APE: 'Y',        // apes
    S_ZOMBIE: 'Z',     // zombies
    S_HUMAN: '@',      // humans
    S_GHOST: ' ',      // ghosts
    S_GOLEM: '\'',     // golems
    S_DEMON: '&',      // demons
    S_EEL: ';',        // sea monsters
    S_LIZARD: ':',     // lizards
} as const;

// Helper function to create no attack
export const NO_ATTACK: MonsterAttack = {
    attackType: AttackType.AT_NONE,
    damageType: DamageType.AD_PHYS,
    diceNumber: 0,
    diceSides: 0
};

// Helper function to create attack
export const createAttack = (
    attackType: AttackType,
    damageType: DamageType,
    diceNumber: number,
    diceSides: number
): MonsterAttack => ({
    attackType,
    damageType,
    diceNumber,
    diceSides
});

// Color constants for monsters
export const MonsterColors = {
    CLR_BLACK: '#000000',
    CLR_RED: '#FF0000',
    CLR_GREEN: '#00FF00',
    CLR_BROWN: '#8B4513',
    CLR_BLUE: '#0000FF',
    CLR_MAGENTA: '#FF00FF',
    CLR_CYAN: '#00FFFF',
    CLR_GRAY: '#808080',
    CLR_WHITE: '#FFFFFF',
    CLR_ORANGE: '#FFA500',
    CLR_BRIGHT_GREEN: '#90EE90',
    CLR_YELLOW: '#FFFF00',
    CLR_BRIGHT_BLUE: '#87CEEB',
    CLR_BRIGHT_MAGENTA: '#FF69B4',
    CLR_BRIGHT_CYAN: '#E0FFFF',
    HI_LORD: '#FF00FF',        // special color for rulers
    HI_DOMESTIC: '#FFFFFF'     // special color for pets/friendlies
} as const;

export type MonsterColor = keyof typeof MonsterColors;
