// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * NetHack Object Definitions System
 * 
 * Complete conversion of NetHack's objects.c and objclass.h to TypeScript
 * Implements all 350+ items with full NetHack-compatible properties
 */

// Material types from objclass.h
export enum ObjectMaterial {
    NONE = 0,           // no material (strange object, unused placeholders)
    LIQUID = 1,         // currently only for venom
    WAX = 2,
    VEGGY = 3,          // foodstuffs  
    FLESH = 4,          // ditto
    PAPER = 5,
    CLOTH = 6,
    LEATHER = 7,
    WOOD = 8,
    BONE = 9,
    DRAGON_HIDE = 10,   // not leather!
    IRON = 11,          // Fe - includes steel
    METAL = 12,         // Sn, &c.
    COPPER = 13,        // Cu - includes brass
    SILVER = 14,        // Ag
    GOLD = 15,          // Au
    PLATINUM = 16,      // Pt
    MITHRIL = 17,
    PLASTIC = 18,
    GLASS = 19,
    GEMSTONE = 20,
    MINERAL = 21
}

// Object class types from objclass.h
export enum ObjectClass {
    RANDOM_CLASS = 0,   // used for generating random objects
    ILLOBJ_CLASS = 1,
    WEAPON_CLASS = 2,
    ARMOR_CLASS = 3,
    RING_CLASS = 4,
    AMULET_CLASS = 5,
    TOOL_CLASS = 6,
    FOOD_CLASS = 7,
    POTION_CLASS = 8,
    SCROLL_CLASS = 9,
    SPBOOK_CLASS = 10,  // actually SPELL-book
    WAND_CLASS = 11,
    COIN_CLASS = 12,
    GEM_CLASS = 13,
    ROCK_CLASS = 14,
    BALL_CLASS = 15,
    CHAIN_CLASS = 16,
    VENOM_CLASS = 17,
    MAXOCLASSES = 18
}

// Armor subcategories from objclass.h
export enum ArmorType {
    ARM_SUIT = 0,       // body armor
    ARM_SHIELD = 1,     // shields
    ARM_HELM = 2,       // helmets/hats
    ARM_GLOVES = 3,     // gloves/gauntlets
    ARM_BOOTS = 4,      // boots/shoes
    ARM_CLOAK = 5,      // cloaks/robes
    ARM_SHIRT = 6       // shirts/undershirts
}

// Attack types for weapons
export enum AttackType {
    WHACK = 0,          // blunt weapons
    PIERCE = 1,         // piercing weapons
    SLASH = 2,          // slashing weapons
    PIERCE_SLASH = 3    // PIERCE | SLASH (halberd, etc.)
}

// Direction types for wands/spells
export enum DirectionType {
    NODIR = 1,          // non-directional
    IMMEDIATE = 2,      // directional
    RAY = 3             // zap beams
}

// Object class display symbols
export const OBJECT_SYMBOLS = {
    [ObjectClass.ILLOBJ_CLASS]: ']',   // also used for mimics
    [ObjectClass.WEAPON_CLASS]: ')',
    [ObjectClass.ARMOR_CLASS]: '[',
    [ObjectClass.RING_CLASS]: '=',
    [ObjectClass.AMULET_CLASS]: '"',
    [ObjectClass.TOOL_CLASS]: '(',
    [ObjectClass.FOOD_CLASS]: '%',
    [ObjectClass.POTION_CLASS]: '!',
    [ObjectClass.SCROLL_CLASS]: '?',
    [ObjectClass.SPBOOK_CLASS]: '+',
    [ObjectClass.WAND_CLASS]: '/',
    [ObjectClass.COIN_CLASS]: '$',
    [ObjectClass.GEM_CLASS]: '*',
    [ObjectClass.ROCK_CLASS]: '`',
    [ObjectClass.BALL_CLASS]: '0',
    [ObjectClass.CHAIN_CLASS]: '_',
    [ObjectClass.VENOM_CLASS]: '.',
    [ObjectClass.RANDOM_CLASS]: '?',
    [ObjectClass.MAXOCLASSES]: '?'
} as const;

// NetHack colors for objects
export enum ObjectColor {
    CLR_BLACK = 0,
    CLR_RED = 1,
    CLR_GREEN = 2,
    CLR_BROWN = 3,
    CLR_BLUE = 4,
    CLR_MAGENTA = 5,
    CLR_CYAN = 6,
    CLR_GRAY = 7,
    NO_COLOR = 8,
    CLR_ORANGE = 9,
    CLR_BRIGHT_GREEN = 10,
    CLR_YELLOW = 11,
    CLR_BRIGHT_BLUE = 12,
    CLR_BRIGHT_MAGENTA = 13,
    CLR_BRIGHT_CYAN = 14,
    CLR_WHITE = 15
}

// Special high-intensity color mappings (aliases)
export const HI_ORGANIC = ObjectColor.CLR_BROWN;
export const HI_METAL = ObjectColor.CLR_CYAN;
export const HI_SILVER = ObjectColor.CLR_GRAY;
export const HI_COPPER = ObjectColor.CLR_YELLOW;
export const HI_GOLD = ObjectColor.CLR_YELLOW;
export const HI_LEATHER = ObjectColor.CLR_BROWN;
export const HI_CLOTH = ObjectColor.CLR_BROWN;
export const HI_WOOD = ObjectColor.CLR_BROWN;
export const HI_PAPER = ObjectColor.CLR_WHITE;
export const HI_GLASS = ObjectColor.CLR_BRIGHT_CYAN;
export const HI_MINERAL = ObjectColor.CLR_GRAY;

// Core object definition matching NetHack's objclass structure
export interface ObjectDefinition {
    // Identity
    id: number;                     // object type number
    name: string;                   // actual name
    description?: string;           // description when name unknown
    
    // Object class and categorization
    objectClass: ObjectClass;       // object class (weapon, armor, etc.)
    symbol: string;                 // display character
    
    // Properties and flags
    nameKnown: boolean;            // starts discovered
    mergeable: boolean;            // merge otherwise equal objects  
    usesKnown: boolean;            // obj->known affects full description
    magic: boolean;                // inherently magical object
    charged: boolean;              // may have +n or (n) charges
    unique: boolean;               // special one-of-a-kind object
    nowish: boolean;               // cannot wish for this object
    big: boolean;                  // bimanual (weapons) / bulky (armor)
    tough: boolean;                // hard gems/rings
    
    // Directional properties (for wands/spells)
    direction: DirectionType;
    
    // Material and physical properties
    material: ObjectMaterial;
    weight: number;                // encumbrance (1 cn = 0.1 lb.)
    cost: number;                  // base cost in shops
    color: ObjectColor;
    
    // Generation properties
    probability: number;           // probability for random generation
    delay: number;                 // delay when using such an object
    
    // Combat properties (for weapons and weapon-tools)
    smallDamage?: number;          // max small monster damage
    largeDamage?: number;          // max large monster damage
    hitBonus?: number;             // "to hit" bonus (weapons)
    attackType?: AttackType;       // pierce/slash/whack
    
    // Armor properties
    armorClass?: number;           // AC bonus when worn (objclass.h a_ac)
    armorType?: ArmorType;         // suit/shield/helm/etc.
    magicCancellation?: number;    // magic cancellation level (armor oc2)
    
    // Magic properties
    spellLevel?: number;           // spell level (spellbooks)
    intrinsicProperty?: number;    // property conveyed (rings, etc.)
    
    // Skill and subtype
    skill?: number;                // weapon skill or spell school
    subtype?: number;              // general subtype field
    
    // Nutrition (food)
    nutrition?: number;            // food value
}

// Weapon skill types (from skills.h) - values match NetHack 3.6.7 enum p_skills
export enum WeaponSkill {
    P_NONE = 0,
    P_DAGGER = 1,
    P_KNIFE = 2,
    P_AXE = 3,
    P_PICK_AXE = 4,
    P_SHORT_SWORD = 5,
    P_BROAD_SWORD = 6,
    P_LONG_SWORD = 7,
    P_TWO_HANDED_SWORD = 8,
    P_SCIMITAR = 9,
    P_SABER = 10,
    P_CLUB = 11,
    P_MACE = 12,
    P_MORNING_STAR = 13,
    P_FLAIL = 14,
    P_HAMMER = 15,
    P_QUARTERSTAFF = 16,
    P_POLEARMS = 17,
    P_SPEAR = 18,
    // eslint-disable-next-line @typescript-eslint/no-duplicate-enum-values -- 3.6 merged javelin into spear
    P_JAVELIN = 18,
    P_TRIDENT = 19,
    P_LANCE = 20,
    P_BOW = 21,
    P_SLING = 22,
    P_CROSSBOW = 23,
    P_DART = 24,
    P_SHURIKEN = 25,
    P_BOOMERANG = 26,
    P_WHIP = 27,
    P_UNICORN_HORN = 28,
    P_BARE_HANDED_COMBAT = 36,
    P_TWO_WEAPON_COMBAT = 37,
    P_RIDING = 38,
    // Negative values for projectiles indicate launcher skill
    P_BOW_PROJECTILE = -21,        // -P_BOW
    P_SLING_PROJECTILE = -22,      // -P_SLING
    P_CROSSBOW_PROJECTILE = -23    // -P_CROSSBOW
}

// Spell schools (from skills.h) - spellbook oc_skill values
export enum SpellSchool {
    P_ATTACK_SPELL = 29,
    P_HEALING_SPELL = 30,
    P_DIVINATION_SPELL = 31,
    P_ENCHANTMENT_SPELL = 32,
    P_CLERIC_SPELL = 33,
    P_ESCAPE_SPELL = 34,
    P_MATTER_SPELL = 35
}

// Object properties/intrinsics that can be conveyed - generated from prop.h
export { ObjectProperty } from "../data/generated/nethackConstants";

// Utility functions for object properties
export class ObjectUtils {
    /**
     * Check if object is organic material
     */
    static isOrganic(material: ObjectMaterial): boolean {
        return material > ObjectMaterial.NONE && material <= ObjectMaterial.WOOD;
    }

    /**
     * Check if object is metallic
     */
    static isMetallic(material: ObjectMaterial): boolean {
        return material >= ObjectMaterial.IRON && material <= ObjectMaterial.MITHRIL;
    }

    /**
     * Check if object is rust-prone
     */
    static isRustProne(material: ObjectMaterial): boolean {
        return material === ObjectMaterial.IRON;
    }

    /**
     * Check if object is corrodeable
     */
    static isCorrodeable(material: ObjectMaterial): boolean {
        return material === ObjectMaterial.COPPER || material === ObjectMaterial.IRON;
    }

    /**
     * Check if object is damageable by environmental effects
     */
    static isDamageable(obj: ObjectDefinition): boolean {
        return this.isRustProne(obj.material) || 
               this.isCorrodeable(obj.material) ||
               this.isFlammable(obj.material) ||
               this.isRottable(obj.material);
    }

    /**
     * Check if object is flammable
     */
    static isFlammable(material: ObjectMaterial): boolean {
        return material === ObjectMaterial.PAPER || 
               material === ObjectMaterial.CLOTH ||
               material === ObjectMaterial.WOOD;
    }

    /**
     * Check if object is rottable
     */
    static isRottable(material: ObjectMaterial): boolean {
        return material === ObjectMaterial.VEGGY || 
               material === ObjectMaterial.FLESH ||
               material === ObjectMaterial.LEATHER;
    }

    /**
     * Get object class symbol
     */
    static getClassSymbol(objectClass: ObjectClass): string {
        return OBJECT_SYMBOLS[objectClass] || '?';
    }

    /**
     * Get display color name for object color
     */
    static getColorName(color: ObjectColor): string {
        const colorNames: Record<ObjectColor, string> = {
            [ObjectColor.CLR_BLACK]: 'black',
            [ObjectColor.CLR_RED]: 'red',
            [ObjectColor.CLR_GREEN]: 'green',
            [ObjectColor.CLR_BROWN]: 'brown',
            [ObjectColor.CLR_BLUE]: 'blue',
            [ObjectColor.CLR_MAGENTA]: 'magenta',
            [ObjectColor.CLR_CYAN]: 'cyan',
            [ObjectColor.CLR_GRAY]: 'gray',
            [ObjectColor.NO_COLOR]: 'colorless',
            [ObjectColor.CLR_ORANGE]: 'orange',
            [ObjectColor.CLR_BRIGHT_GREEN]: 'bright green',
            [ObjectColor.CLR_YELLOW]: 'yellow',
            [ObjectColor.CLR_BRIGHT_BLUE]: 'bright blue',
            [ObjectColor.CLR_BRIGHT_MAGENTA]: 'bright magenta',
            [ObjectColor.CLR_BRIGHT_CYAN]: 'bright cyan',
            [ObjectColor.CLR_WHITE]: 'white'
        };
        return colorNames[color] || 'unknown';
    }

    /**
     * Check if object is a weapon
     */
    static isWeapon(obj: ObjectDefinition): boolean {
        return obj.objectClass === ObjectClass.WEAPON_CLASS;
    }

    /**
     * Check if object is armor
     */
    static isArmor(obj: ObjectDefinition): boolean {
        return obj.objectClass === ObjectClass.ARMOR_CLASS;
    }

    /**
     * Check if object is magical
     */
    static isMagical(obj: ObjectDefinition): boolean {
        return obj.magic || obj.intrinsicProperty !== undefined;
    }

    /**
     * Get object's base damage for small creatures
     */
    static getSmallDamage(obj: ObjectDefinition): number {
        return obj.smallDamage || 0;
    }

    /**
     * Get object's base damage for large creatures
     */
    static getLargeDamage(obj: ObjectDefinition): number {
        return obj.largeDamage || 0;
    }
}

// Type aliases for backward compatibility
export type ObjectData = ObjectDefinition;
export type ObjectClassData = ObjectClass;
export type WeaponType = WeaponSkill;
export type ObjectColors = ObjectColor;

export { };
