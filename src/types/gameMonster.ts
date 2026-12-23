// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * NetHack Monster Instance System
 * 
 * This module defines individual monster instances that exist in the game world,
 * as opposed to the monster class definitions which are templates.
 */

import { MonsterClassData } from '../types/monsters';
import type { ItemInstance } from '../game/items/Items';

/** shk.c struct eshk: a shopkeeper's bookkeeping */
export interface ShopkeeperState {
    shopRoom: number;                  // index into Level.rooms
    shopType: number;                  // RoomType of the shop
    shopLevel: number;                 // level key
    door: { x: number; y: number };    // shd: the shop door
    pos: { x: number; y: number };     // shk: where the shopkeeper waits
    name: string;                      // shknam (with its gender/title prefix)
    bill: Array<{ oid: number; price: number; quan: number; usedUp?: boolean }>;
    usedUp: ItemInstance[];            // billobjs: unpaid items that were used up
    credit: number;
    debit: number;
    robbed: number;
    following: boolean;
    surcharge: boolean;
    visitct: number;
    customer: string;
}

/** priest.c struct epri */
/** vault.h struct egd: a vault guard's state */
export interface GuardState {
    /** the temporary corridor and what each square used to be */
    fakecorr: Array<{ fx: number; fy: number; ftyp: number }>;
    fcbeg: number;
    /** where the guard is leading the hero */
    gdx: number;
    gdy: number;
    /** the guard's previous position */
    ogx: number;
    ogy: number;
    /** level key of the guard's vault */
    gdlevel: number;
    /** room index of the vault */
    vroom: number;
    warncnt: number;
    gddone: boolean;
    /** GD_EATGOLD 1 / GD_DESTROYGOLD 2 */
    witness: number;
    /** waiting for the hero's name */
    asking?: boolean;
    /** died but kept around until the corridor is gone */
    semiDead?: boolean;
}

export interface PriestState {
    templeRoom: number;
    shrine: { x: number; y: number };
    shrineLevel: number;
    align: number;                     // A_LAWFUL 1 / A_NEUTRAL 0 / A_CHAOTIC -1
}

/** dog.c struct edog */
export interface PetState {
    droptime: number;
    dropdist: number;
    apport: number;
    whistletime: number;
    hungrytime: number;
    ogoal: { x: number; y: number };
    abuse: number;
    revivals: number;
    mhpmaxPenalty: number;
    killedByU: boolean;
}

// Monster AI states
export enum MonsterAIState {
    SLEEPING = 0,
    WANDERING = 1,
    HUNTING = 2,
    FLEEING = 3,
    CONFUSED = 4,
    STUNNED = 5,
    PARALYZED = 6,
    PEACEFUL = 7,
    DOMESTIC = 8
}

// Monster dispositions
export enum MonsterDisposition {
    HOSTILE = -1,
    NEUTRAL = 0,
    PEACEFUL = 1,
    TAME = 2
}

// Individual monster instance in the game world
export interface GameMonster {
    // Monster type reference
    monsterClass: MonsterClassData;
    
    // Instance-specific properties
    id: string;                      // unique instance ID
    name?: string;                   // custom name (for pets, uniques)
    
    // Current stats
    currentHP: number;               // current hit points
    maxHP: number;                   // maximum hit points
    currentAC: number;               // current armor class
    currentMR: number;               // current magic resistance
    level: number;                   // current monster level
    
    // Position and movement
    position: { x: number; y: number; z: number }; // world position
    lastPosition?: { x: number; y: number; z: number }; // previous position
    movePoints: number;              // movement points remaining
    
    // AI and behavior
    aiState: MonsterAIState;         // current AI state
    disposition: MonsterDisposition; // attitude toward player
    target?: string;                 // ID of target (player or other monster)
    
    // Status effects
    statusEffects: Set<string>;      // active status effects
    turnsSinceAction: number;        // turns since last action
    
    // Inventory and equipment
    inventory: string[];             // IDs of carried objects
    wieldedWeapon?: string;          // ID of wielded weapon
    wornArmor: Map<string, string>;  // armor slot -> object ID
    
    // Special properties
    intrinsicResistances: number;    // gained resistances
    temporaryResistances: number;    // temporary resistances
    
    // Experience and advancement
    experience: number;              // monster's experience points
    hitDiceBonus: number;            // extra hit dice from advancement
    
    // Age and history
    age: number;                     // turns since creation
    createdOn: number;               // turn number when created
    killedBy?: string;               // what killed this monster
    
    // Special monster properties
    isUnique: boolean;               // is a unique monster
    isGenerated: boolean;            // was randomly generated
    wasSeenByPlayer: boolean;        // has player seen this monster
    
    // Lycanthropy and shape-changing
    originalForm?: string;           // original monster type (for were-creatures)
    shapeChangeCooldown: number;     // turns until can change shape again
    
    // Turn-by-turn state used by the game engine (struct monst fields)
    mndx?: number;                   // index into mons[] (PM_* number)
    fleeing?: boolean;               // mflee
    fleeTimer?: number;              // mfleetim (0 = until healed)
    frozenTimer?: number;            // mfrozen: turns unable to move
    confusedTimer?: number;          // mconf
    stunned?: boolean;               // mstun
    specUsed?: number;               // mspec_used: turns until it can cast again

    // possessions (struct monst minvent / mw / worn armor)
    minvent?: ItemInstance[];
    mwOid?: number;                  // o_id of the wielded weapon
    wornOids?: number[];             // o_ids of worn armor and accessories
    // traps and senses
    mtrapped?: boolean;
    mtrapseen?: number;              // bit (ttyp-1) set: knows that kind of trap
    mcansee?: boolean;
    wsegs?: { x: number; y: number }[]; // long worm tail segments, tail end first (worm.c wtails..wheads)
    wgrowtime?: number;              // worm.c wgrowtime[]
    mux?: number;                    // where it thinks the hero is (set_apparxy)
    muy?: number;
    mblindedTimer?: number;
    mcan?: boolean;                  // cancelled
    meating?: number;                // turns left eating
    minvis?: boolean;
    msleepTimer?: number;            // timed sleep (sleeping gas)
    mspeedBonus?: -1 | 0 | 1;        // MSLOW / normal / MFAST
    mavenge?: boolean;
    mstrategy?: number;
    cham?: number;                   // shapeshifter's true form (vampires)
    conflictTurn?: number;           // the turn conflict last turned it against everyone
    mundetected?: boolean;           // hiding under an object (or in water, for eels)
    female?: boolean;
    // special roles
    isshk?: ShopkeeperState;
    ispriest?: PriestState;
    isminion?: { align: number };   // emin: a god's minion
    iswiz?: boolean;
    isgd?: GuardState;               // vault guard (egd)
    mlstmv?: number;                 // turn of the last move (parked guards)
    mleashed?: boolean;              // on the hero's leash
    ridden?: boolean;                // the hero's steed (u.usteed)
    mtame?: number;                  // tameness (0 = not tame)
    edog?: PetState;
    /** monster is an Oracle / peaceful townsperson that never moves */
    msessile?: boolean;
    /** a mimic pretending to be an object or furniture (m_ap_type / mappearance) */
    disguise?: { symbol: string; color: number };

    // Pet-specific properties
    petLoyalty?: number;             // loyalty level (for pets)
    petHunger?: number;              // hunger level (for pets)
    petTraining?: Map<string, number>; // skill -> training level
}

// Factory function to create new monster instances
export const createMonster = (
    monsterClass: MonsterClassData,
    position: { x: number; y: number; z: number },
    options: Partial<Omit<GameMonster, 'monsterClass' | 'id' | 'position' | 'age' | 'createdOn'>> = {}
): GameMonster => {
    const currentTurn = Date.now(); // TODO: Use actual game turn counter
    
    // Calculate hit points (1d8 per level + CON bonus)
    const baseHP = Math.max(1, monsterClass.level * (Math.floor(Math.random() * 8) + 1));
    const maxHP = options.maxHP ?? baseHP;
    
    return {
        monsterClass,
        id: `mon_${Math.random().toString(36).substr(2, 9)}`,
        name: options.name,
        currentHP: options.currentHP ?? maxHP,
        maxHP,
        currentAC: options.currentAC ?? monsterClass.armorClass,
        currentMR: options.currentMR ?? monsterClass.magicResistance,
        level: options.level ?? monsterClass.level,
        position,
        lastPosition: options.lastPosition,
        movePoints: options.movePoints ?? monsterClass.moveSpeed,
        aiState: options.aiState ?? MonsterAIState.WANDERING,
        disposition: options.disposition ?? MonsterDisposition.HOSTILE,
        target: options.target,
        statusEffects: options.statusEffects ?? new Set(),
        turnsSinceAction: options.turnsSinceAction ?? 0,
        inventory: options.inventory ?? [],
        wieldedWeapon: options.wieldedWeapon,
        wornArmor: options.wornArmor ?? new Map(),
        intrinsicResistances: options.intrinsicResistances ?? monsterClass.resistances,
        temporaryResistances: options.temporaryResistances ?? 0,
        experience: options.experience ?? 0,
        hitDiceBonus: options.hitDiceBonus ?? 0,
        age: 0,
        createdOn: currentTurn,
        killedBy: options.killedBy,
        isUnique: options.isUnique ?? false,
        isGenerated: options.isGenerated ?? true,
        wasSeenByPlayer: options.wasSeenByPlayer ?? false,
        originalForm: options.originalForm,
        shapeChangeCooldown: options.shapeChangeCooldown ?? 0,
        petLoyalty: options.petLoyalty,
        petHunger: options.petHunger,
        petTraining: options.petTraining,
        ...options
    };
};

// Helper functions for monster properties
export const MonsterUtils = {
    // Get display name for a monster
    getDisplayName: (monster: GameMonster): string => {
        if (monster.name) {
            return monster.name;
        }
        
        let name = monster.monsterClass.name;
        
        // Add status indicators
        if (monster.aiState === MonsterAIState.SLEEPING) {
            name = `sleeping ${name}`;
        } else if (monster.aiState === MonsterAIState.CONFUSED) {
            name = `confused ${name}`;
        } else if (monster.aiState === MonsterAIState.STUNNED) {
            name = `stunned ${name}`;
        }
        
        // Add disposition indicators
        if (monster.disposition === MonsterDisposition.PEACEFUL) {
            name = `peaceful ${name}`;
        } else if (monster.disposition === MonsterDisposition.TAME) {
            name = `tame ${name}`;
        }
        
        return name;
    },
    
    // Check if monster is alive
    isAlive: (monster: GameMonster): boolean => {
        return monster.currentHP > 0;
    },
    
    // Check if monster can move
    canMove: (monster: GameMonster): boolean => {
        return monster.movePoints > 0 && 
               monster.aiState !== MonsterAIState.PARALYZED &&
               monster.aiState !== MonsterAIState.SLEEPING;
    },
    
    // Check if monster can act
    canAct: (monster: GameMonster): boolean => {
        return monster.aiState !== MonsterAIState.PARALYZED &&
               monster.aiState !== MonsterAIState.SLEEPING &&
               monster.aiState !== MonsterAIState.STUNNED;
    },
    
    // Check if monster is hostile to player
    isHostile: (monster: GameMonster): boolean => {
        return monster.disposition === MonsterDisposition.HOSTILE;
    },
    
    // Check if monster is peaceful
    isPeaceful: (monster: GameMonster): boolean => {
        return monster.disposition === MonsterDisposition.PEACEFUL ||
               monster.disposition === MonsterDisposition.TAME;
    },
    
    // Check if monster is tame
    isTame: (monster: GameMonster): boolean => {
        return monster.disposition === MonsterDisposition.TAME;
    },
    
    // Calculate monster's total armor class
    getTotalAC: (monster: GameMonster): number => {
        const ac = monster.currentAC;
        
        // TODO: Add armor bonuses from worn equipment
        // TODO: Add temporary AC bonuses/penalties
        
        return ac;
    },
    
    // Calculate monster's total magic resistance
    getTotalMR: (monster: GameMonster): number => {
        const mr = monster.currentMR;
        
        // TODO: Add equipment bonuses
        // TODO: Add temporary bonuses
        
        return Math.min(127, mr); // Cap at 127 like NetHack
    },
    
    // Check if monster has a specific resistance
    hasResistance: (monster: GameMonster, resistance: number): boolean => {
        return (monster.intrinsicResistances & resistance) !== 0 ||
               (monster.temporaryResistances & resistance) !== 0;
    },
    
    // Damage the monster
    takeDamage: (monster: GameMonster, damage: number): number => {
        const actualDamage = Math.min(damage, monster.currentHP);
        monster.currentHP -= actualDamage;
        return actualDamage;
    },
    
    // Heal the monster
    heal: (monster: GameMonster, amount: number): number => {
        const actualHealing = Math.min(amount, monster.maxHP - monster.currentHP);
        monster.currentHP += actualHealing;
        return actualHealing;
    },
    
    // Calculate monster difficulty for experience
    getDifficulty: (monster: GameMonster): number => {
        let difficulty = monster.monsterClass.difficulty;
        
        // Add bonuses for level advancement
        difficulty += monster.hitDiceBonus;
        
        return difficulty;
    },
    
    // Calculate experience points for killing this monster
    getExperienceValue: (monster: GameMonster): number => {
        const difficulty = MonsterUtils.getDifficulty(monster);
        const level = monster.level;
        
        // NetHack experience formula: roughly level * difficulty * 10
        return Math.max(1, level * difficulty * 10);
    },
    
    // Check if monster should regenerate HP
    shouldRegenerate: (monster: GameMonster): boolean => {
        // Most monsters regenerate 1 HP per turn if they have the regeneration flag
        return (monster.monsterClass.flags1 & 0x00800000) !== 0; // M1_REGEN
    },
    
    // Update monster's status for one turn
    updateForTurn: (monster: GameMonster): void => {
        monster.age++;
        monster.turnsSinceAction++;
        
        // Regeneration
        if (MonsterUtils.shouldRegenerate(monster) && monster.currentHP < monster.maxHP) {
            MonsterUtils.heal(monster, 1);
        }
        
        // Restore movement points
        monster.movePoints = monster.monsterClass.moveSpeed;
        
        // Process status effects
        // TODO: Implement status effect countdown and removal
        
        // Update shape-change cooldown
        if (monster.shapeChangeCooldown > 0) {
            monster.shapeChangeCooldown--;
        }
    }
};

export default GameMonster;

/** mstrategy bits (monst.h STRAT_*) */
export const STRAT_WAITFORU = 0x1
export const STRAT_CLOSE = 0x2
export const STRAT_WAITMASK = STRAT_WAITFORU | STRAT_CLOSE
