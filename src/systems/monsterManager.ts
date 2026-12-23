// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * NetHack Monster Manager
 * 
 * Central system for managing all monsters in the game world,
 * including creation, AI processing, and lifecycle management.
 */

import { MonsterClassData } from '../types/monsters';
import { GameMonster, createMonster, MonsterAIState, MonsterDisposition, MonsterUtils } from '../types/gameMonster';
import { MONSTERS, MONSTER_LIST } from '../data/monsters';
import { GenerationFlags } from '../data/generated/nethackConstants';
import { rndmonst } from '../game/monsters/MonsterGen';
import type { RandomNumberGenerator } from '../utils/rng';

export class MonsterManager {
    private static instance: MonsterManager;
    private monsterClasses: Map<string, MonsterClassData> = new Map();
    private gameMonsters: Map<string, GameMonster> = new Map();
    private monstersByPosition: Map<string, string> = new Map(); // position key -> monster ID
    
    private constructor() {
        this.initializeMonsterClasses();
    }
    
    public static getInstance(): MonsterManager {
        if (!MonsterManager.instance) {
            MonsterManager.instance = new MonsterManager();
        }
        return MonsterManager.instance;
    }
    
    /**
     * Initialize all monster class definitions
     */
    private initializeMonsterClasses(): void {
        // Load all monster definitions
        Object.entries(MONSTERS).forEach(([name, monsterData]) => {
            this.monsterClasses.set(name, monsterData);
        });
        
        console.log(`Loaded ${this.monsterClasses.size} monster class definitions`);
    }
    
    /**
     * Get monster class by name
     */
    public getMonsterClass(name: string): MonsterClassData | undefined {
        return this.monsterClasses.get(name);
    }
    
    /**
     * Get all monster classes with a specific symbol
     */
    public getMonsterClassesBySymbol(symbol: string): MonsterClassData[] {
        return Array.from(this.monsterClasses.values())
            .filter(monster => monster.symbol === symbol);
    }
    
    /**
     * Create a new monster instance
     */
    public createMonster(
        className: string,
        position: { x: number; y: number; z: number },
        options: Partial<Omit<GameMonster, 'monsterClass' | 'id' | 'position' | 'age' | 'createdOn'>> = {}
    ): GameMonster | null {
        const monsterClass = this.getMonsterClass(className);
        if (!monsterClass) {
            console.error(`Unknown monster class: ${className}`);
            return null;
        }
        
        const monster = createMonster(monsterClass, position, options);
        this.gameMonsters.set(monster.id, monster);
        
        // Update position tracking
        const posKey = `${position.x},${position.y},${position.z}`;
        this.monstersByPosition.set(posKey, monster.id);
        
        return monster;
    }
    
    /**
     * Get monster instance by ID
     */
    public getMonster(id: string): GameMonster | undefined {
        return this.gameMonsters.get(id);
    }
    
    /**
     * Remove monster from the game world
     */
    public destroyMonster(id: string): boolean {
        const monster = this.getMonster(id);
        if (!monster) return false;
        
        // Remove from position tracking
        const posKey = `${monster.position.x},${monster.position.y},${monster.position.z}`;
        this.monstersByPosition.delete(posKey);
        
        return this.gameMonsters.delete(id);
    }
    
    /**
     * Get monster at a specific position
     */
    public getMonsterAt(x: number, y: number, z: number): GameMonster | undefined {
        const posKey = `${x},${y},${z}`;
        const monsterId = this.monstersByPosition.get(posKey);
        return monsterId ? this.getMonster(monsterId) : undefined;
    }
    
    /**
     * Get all monsters in a rectangular area
     */
    public getMonstersInArea(
        x1: number, y1: number, x2: number, y2: number, z: number
    ): GameMonster[] {
        const monsters: GameMonster[] = [];
        
        for (let x = Math.min(x1, x2); x <= Math.max(x1, x2); x++) {
            for (let y = Math.min(y1, y2); y <= Math.max(y1, y2); y++) {
                const monster = this.getMonsterAt(x, y, z);
                if (monster) {
                    monsters.push(monster);
                }
            }
        }
        
        return monsters;
    }
    
    /**
     * Move monster to a new position
     */
    public moveMonster(
        monsterId: string,
        newPosition: { x: number; y: number; z: number }
    ): boolean {
        const monster = this.getMonster(monsterId);
        if (!monster) return false;
        
        // Remove from old position
        const oldPosKey = `${monster.position.x},${monster.position.y},${monster.position.z}`;
        this.monstersByPosition.delete(oldPosKey);
        
        // Update monster position
        monster.lastPosition = { ...monster.position };
        monster.position = { ...newPosition };
        
        // Add to new position
        const newPosKey = `${newPosition.x},${newPosition.y},${newPosition.z}`;
        this.monstersByPosition.set(newPosKey, monsterId);
        
        return true;
    }
    
    /**
     * Generate a random monster for a dungeon level (makemon.c rndmonst):
     * difficulty between depth/6 and (depth + hero level)/2, weighted by
     * frequency, never G_NOGEN / G_UNIQ / Gehennom-only species.
     */
    public generateRandomMonster(
        position: { x: number; y: number; z: number },
        maxDifficulty: number = 10,
        symbol?: string
    ): GameMonster | null {
        const depth = Math.max(1, position.z);
        const heroLevel = Math.max(1, maxDifficulty * 2 - depth);
        const rng = { rnd: (n: number) => 1 + Math.floor(Math.random() * n) } as unknown as RandomNumberGenerator;
        if (symbol) {
            const candidates = this.getMonsterClassesBySymbol(symbol).filter(m =>
                m.difficulty <= maxDifficulty &&
                (m.generationFlags & (GenerationFlags.G_NOGEN | GenerationFlags.G_UNIQ | GenerationFlags.G_HELL)) === 0 &&
                (m.generationFlags & GenerationFlags.G_FREQ) > 0);
            if (candidates.length === 0) return null;
            const total = candidates.reduce((sum, m) => sum + (m.generationFlags & GenerationFlags.G_FREQ), 0);
            let roll = rng.rnd(total);
            for (const candidate of candidates) {
                if ((roll -= candidate.generationFlags & GenerationFlags.G_FREQ) <= 0) {
                    return this.createMonster(candidate.name, position);
                }
            }
            return null;
        }
        const idx = rndmonst(rng, depth, heroLevel);
        return idx === null ? null : this.createMonster(MONSTER_LIST[idx].name, position);
    }

    /**
     * All living monsters on dungeon level z
     */
    public getMonstersOnLevel(z: number): GameMonster[] {
        return Array.from(this.gameMonsters.values()).filter(m => m.position.z === z && m.currentHP > 0);
    }

    /**
     * worm.c place_worm_seg(): a long worm's tail segment occupies (x, y)
     */
    public placeSegment(monsterId: string, x: number, y: number, z: number): void {
        this.monstersByPosition.set(`${x},${y},${z}`, monsterId);
    }

    /**
     * remove_monster() for a tail segment, if that worm is still there
     */
    public removeSegment(monsterId: string, x: number, y: number, z: number): void {
        const key = `${x},${y},${z}`;
        if (this.monstersByPosition.get(key) === monsterId) this.monstersByPosition.delete(key);
    }

    /**
     * Forget every monster instance (new game / restore)
     */
    public reset(): void {
        this.gameMonsters.clear();
        this.monstersByPosition.clear();
    }

    /**
     * Re-register a monster restored from a saved game
     */
    public restoreMonster(monster: GameMonster): void {
        this.gameMonsters.set(monster.id, monster);
        this.monstersByPosition.set(`${monster.position.x},${monster.position.y},${monster.position.z}`, monster.id);
        for (const seg of monster.wsegs ?? []) this.monstersByPosition.set(`${seg.x},${seg.y},${monster.position.z}`, monster.id);
    }

    /**
     * Process AI for all monsters (called once per game turn)
     */
    public processAllMonsterAI(): void {
        for (const monster of this.gameMonsters.values()) {
            if (MonsterUtils.isAlive(monster)) {
                this.processMonsterAI(monster);
                MonsterUtils.updateForTurn(monster);
            }
        }
    }
    
    /**
     * Process AI for a single monster
     */
    private processMonsterAI(monster: GameMonster): void {
        if (!MonsterUtils.canAct(monster)) {
            return;
        }
        
        switch (monster.aiState) {
            case MonsterAIState.SLEEPING:
                // TODO: Check for wake-up conditions
                break;
                
            case MonsterAIState.WANDERING:
                // TODO: Random movement, looking for targets
                break;
                
            case MonsterAIState.HUNTING:
                // TODO: Move toward and attack target
                break;
                
            case MonsterAIState.FLEEING:
                // TODO: Move away from threats
                break;
                
            case MonsterAIState.CONFUSED:
                // TODO: Random movement
                break;
                
            case MonsterAIState.PEACEFUL:
                // TODO: Peaceful behavior
                break;
                
            case MonsterAIState.DOMESTIC:
                // TODO: Pet behavior
                break;
        }
        
        monster.turnsSinceAction = 0;
    }
    
    /**
     * Get all tame monsters (pets)
     */
    public getTameMonsters(): GameMonster[] {
        return Array.from(this.gameMonsters.values())
            .filter(monster => MonsterUtils.isTame(monster));
    }
    
    /**
     * Get all hostile monsters
     */
    public getHostileMonsters(): GameMonster[] {
        return Array.from(this.gameMonsters.values())
            .filter(monster => MonsterUtils.isHostile(monster));
    }
    
    /**
     * Get monster symbol for display
     */
    public getMonsterSymbol(monster: GameMonster): string {
        return monster.monsterClass.symbol;
    }
    
    /**
     * Get all available monster names
     */
    public getMonsterNames(): string[] {
        return Object.keys(MONSTERS);
    }
    
    /**
     * Create a specific monster for testing/debugging
     */
    public createSpecificMonster(
        monsterName: string,
        position: { x: number; y: number; z: number },
        options: Partial<Omit<GameMonster, 'monsterClass' | 'id' | 'position' | 'age' | 'createdOn'>> = {}
    ): GameMonster | null {
        return this.createMonster(monsterName, position, options);
    }
    
    /**
     * Debug: Get statistics about loaded monsters
     */
    public getStats(): { 
        monsterClasses: number; 
        gameMonsters: number; 
        byClass: Record<string, number>;
        bySymbol: Record<string, number>;
        byDisposition: Record<string, number>;
    } {
        const byClass: Record<string, number> = {};
        const bySymbol: Record<string, number> = {};
        const byDisposition: Record<string, number> = {};
        
        Array.from(this.gameMonsters.values()).forEach(monster => {
            const className = monster.monsterClass.name;
            byClass[className] = (byClass[className] || 0) + 1;
            
            const symbol = monster.monsterClass.symbol;
            bySymbol[symbol] = (bySymbol[symbol] || 0) + 1;
            
            const disposition = MonsterDisposition[monster.disposition];
            byDisposition[disposition] = (byDisposition[disposition] || 0) + 1;
        });
        
        return {
            monsterClasses: this.monsterClasses.size,
            gameMonsters: this.gameMonsters.size,
            byClass,
            bySymbol,
            byDisposition
        };
    }
}

// Export singleton instance
export const monsterManager = MonsterManager.getInstance();

// Export for testing and direct access
export default MonsterManager;
