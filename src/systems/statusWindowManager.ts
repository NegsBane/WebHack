// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Status Window Manager for WebHack
 * 
 * Manages the status display system, converting NetHack's botl.c functionality
 * to modern web-based status updates with highlighting and event handling.
 */

import { 
    StatusData, 
    StatusLineConfig, 
    StatusField, 
    StatusCondition,
    DEFAULT_STATUS_CONFIG
} from '../types/status.js';


/** A condition as the game reports it (only the name is required) */
export interface StatusConditionInput {
    name: string;
    display?: string;
    severity?: StatusCondition['severity'];
    timeout?: number;
    temporary?: boolean;
}

/** What updateStatus() accepts: any subset of the status fields */
export type StatusPlayerData = Partial<Omit<StatusData, 'conditions' | 'time'>> & {
    attributes?: Partial<Pick<StatusData, 'strength' | 'strengthPercent' | 'dexterity' | 'constitution' | 'intelligence' | 'wisdom' | 'charisma'>>;
    conditions?: StatusConditionInput[];
};

export class StatusWindowManager {
    private config: StatusLineConfig;
    private currentStatus: StatusData | null = null;
    private highlightedFields: Set<string> = new Set();
    private subscribers: ((status: StatusData) => void)[] = [];
    private highlightSubscribers: ((fields: string[]) => void)[] = [];
    private updateTimer: number | null = null;

    constructor() {
        this.config = { ...DEFAULT_STATUS_CONFIG };
    }

    /**
     * Initialize the status window manager
     */
    public initialize(config: Partial<StatusLineConfig> = {}): void {
        this.config = { ...DEFAULT_STATUS_CONFIG, ...config };
        console.log('Status window manager initialized');
    }

    /**
     * Subscribe to status updates
     */
    public subscribe(callback: (status: StatusData) => void): () => void {
        this.subscribers.push(callback);
        return () => {
            const index = this.subscribers.indexOf(callback);
            if (index > -1) {
                this.subscribers.splice(index, 1);
            }
        };
    }

    /**
     * Subscribe to highlight changes
     */
    public subscribeToHighlights(callback: (fields: string[]) => void): () => void {
        this.highlightSubscribers.push(callback);
        return () => {
            const index = this.highlightSubscribers.indexOf(callback);
            if (index > -1) {
                this.highlightSubscribers.splice(index, 1);
            }
        };
    }

    /**
     * Update status with current player state
     */
    public updateStatus(playerData?: StatusPlayerData): void {
        const status = this.buildStatusData(playerData);
        const oldStatus = this.currentStatus;
        
        this.currentStatus = status;
        
        // Check for highlights if we had previous status
        if (oldStatus) {
            this.updateHighlights(oldStatus, status);
        }
        
        // Notify subscribers
        this.notifySubscribers(status);
    }

    /**
     * Get current status data
     */
    public getCurrentStatus(): StatusData | null {
        return this.currentStatus;
    }

    /**
     * Force highlight specific fields
     */
    public highlightFields(fields: StatusField[]): void {
        this.highlightedFields.clear();
        fields.forEach(field => this.highlightedFields.add(field));
        this.notifyHighlightSubscribers();
    }

    /**
     * Clear all highlights
     */
    public clearHighlights(): void {
        this.highlightedFields.clear();
        this.notifyHighlightSubscribers();
    }

    private buildStatusData(playerData?: StatusPlayerData): StatusData {
        // Build status from current game state
        // This would normally come from the game engine
        const status: StatusData = {
            name: playerData?.name ?? 'Player',
            rank: playerData?.rank ?? 'Novice',
            level: playerData?.level ?? 1,
            experience: playerData?.experience ?? 0,
            
            // Attributes
            strength: playerData?.attributes?.strength ?? 16,
            strengthPercent: playerData?.attributes?.strengthPercent,
            dexterity: playerData?.attributes?.dexterity ?? 12,
            constitution: playerData?.attributes?.constitution ?? 14,
            intelligence: playerData?.attributes?.intelligence ?? 13,
            wisdom: playerData?.attributes?.wisdom ?? 15,
            charisma: playerData?.attributes?.charisma ?? 11,
            
            alignment: playerData?.alignment ?? 'Neutral',
            
            // Health
            hitPoints: playerData?.hitPoints ?? 15,
            maxHitPoints: playerData?.maxHitPoints ?? 15,
            power: playerData?.power ?? 4,
            maxPower: playerData?.maxPower ?? 4,
            armorClass: playerData?.armorClass ?? 10,
            
            // Resources
            gold: playerData?.gold ?? 0,
            
            // Location
            dungeonLevel: playerData?.dungeonLevel ?? 'Dlvl:1',
            dungeon: playerData?.dungeon ?? 'Dungeons of Doom',
            
            // Time
            moves: playerData?.moves ?? 1,
            time: this.config.showTime ? this.formatTime(playerData?.moves ?? 1) : undefined,
            
            // Status
            hunger: playerData?.hunger ?? 'Not Hungry',
            encumbrance: playerData?.encumbrance ?? 'Unencumbered',
            conditions: this.buildConditions(playerData?.conditions ?? []),
            
            // Optional
            score: this.config.showScore ? (playerData?.score ?? 0) : undefined
        };
        
        return status;
    }

    private buildConditions(rawConditions: StatusConditionInput[]): StatusCondition[] {
        const conditions: StatusCondition[] = [];
        
        // Add conditions based on game state
        rawConditions.forEach(condition => {
            conditions.push({
                name: condition.name,
                display: condition.display || condition.name,
                severity: condition.severity || 'neutral',
                timeout: condition.timeout,
                temporary: condition.temporary || false
            });
        });
        
        return conditions;
    }

    private formatTime(moves: number): string {
        return `T:${moves}`;
    }

    private updateHighlights(oldStatus: StatusData, newStatus: StatusData): void {
        const newHighlights = new Set<string>();
        
        // Check for changes that should trigger highlights
        if (oldStatus.hitPoints !== newStatus.hitPoints) {
            newHighlights.add('hitPoints');
            if (newStatus.hitPoints < oldStatus.hitPoints) {
                newHighlights.add('damage'); // Damage taken
            }
        }
        
        if (oldStatus.power !== newStatus.power) {
            newHighlights.add('power');
        }
        
        if (oldStatus.strength !== newStatus.strength) {
            newHighlights.add('strength');
        }
        
        if (oldStatus.level !== newStatus.level) {
            newHighlights.add('level');
            newHighlights.add('experience');
        }
        
        // Update highlighted fields
        this.highlightedFields = newHighlights;
        this.notifyHighlightSubscribers();
        
        // Clear highlights after delay
        if (this.updateTimer) {
            clearTimeout(this.updateTimer);
        }
        this.updateTimer = window.setTimeout(() => {
            this.highlightedFields.clear();
            this.notifyHighlightSubscribers();
        }, 2000);
    }

    private notifySubscribers(status: StatusData): void {
        this.subscribers.forEach(callback => {
            try {
                callback(status);
            } catch (error) {
                console.error('Error in status subscriber:', error);
            }
        });
    }

    private notifyHighlightSubscribers(): void {
        const fields = Array.from(this.highlightedFields);
        this.highlightSubscribers.forEach(callback => {
            try {
                callback(fields);
            } catch (error) {
                console.error('Error in highlight subscriber:', error);
            }
        });
    }

    /**
     * Simulate status updates for testing
     */
    public simulateStatusUpdate(changes: Partial<StatusData>): void {
        if (!this.currentStatus) {
            this.updateStatus();
        }
        
        const updatedStatus = { ...this.currentStatus!, ...changes };
        this.currentStatus = updatedStatus;
        this.notifySubscribers(updatedStatus);
    }

    /**
     * Cleanup
     */
    public shutdown(): void {
        if (this.updateTimer) {
            clearTimeout(this.updateTimer);
        }
        this.subscribers.length = 0;
        this.highlightSubscribers.length = 0;
        this.highlightedFields.clear();
    }
}

// Export singleton instance
export const statusWindowManager = new StatusWindowManager();
