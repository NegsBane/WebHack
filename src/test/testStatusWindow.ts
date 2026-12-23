/**
 * Status Window System Tests for WebHack
 * 
 * Comprehensive test suite for the Status Window system, testing both the
 * manager and React component implementations.
 */

import { StatusWindowManager } from '../systems/statusWindowManager.js';
import { StatusData } from '../types/status.js';

export class StatusWindowTests {
    private manager: StatusWindowManager;
    private testResults: { name: string; passed: boolean; error?: string }[] = [];

    constructor() {
        this.manager = new StatusWindowManager();
    }

    /**
     * Run all status window tests
     */
    public async runAllTests(): Promise<boolean> {
        console.log('🧪 Starting Status Window System Tests...\n');

        try {
            await this.testManagerInitialization();
            await this.testStatusDataBuilding();
            await this.testStatusSubscriptions();
            await this.testStatusHighlighting();
            await this.testConditionFormatting();
            await this.testStrengthFormatting();
            await this.testStatusUpdates();
            await this.testStatusPersistence();

            this.printResults();
            return this.testResults.every(result => result.passed);

        } catch (error) {
            console.error('❌ Status window tests failed:', error);
            return false;
        }
    }

    private async testManagerInitialization(): Promise<void> {
        this.runTest('Status Window Manager Initialization', () => {
            this.manager.initialize({
                style: 'tty',
                showScore: true,
                showTime: true,
                showExp: true
            });

            const status = this.manager.getCurrentStatus();
            return status === null; // Should be null until first update
        });
    }

    private async testStatusDataBuilding(): Promise<void> {
        this.runTest('Status Data Building', () => {
            this.manager.updateStatus({
                name: 'TestHero',
                rank: 'Warrior',
                level: 5,
                hitPoints: 42,
                maxHitPoints: 50,
                power: 15,
                maxPower: 20,
                attributes: {
                    strength: 18,
                    strengthPercent: 75,
                    dexterity: 14,
                    constitution: 16,
                    intelligence: 12,
                    wisdom: 13,
                    charisma: 10
                }
            });

            const status = this.manager.getCurrentStatus();
            return status !== null &&
                   status.name === 'TestHero' &&
                   status.rank === 'Warrior' &&
                   status.level === 5 &&
                   status.hitPoints === 42 &&
                   status.maxHitPoints === 50;
        });
    }

    private async testStatusSubscriptions(): Promise<void> {
        this.runTest('Status Subscriptions', () => {
            let receivedStatus: StatusData | null = null;
            let callCount = 0;

            const unsubscribe = this.manager.subscribe((status: StatusData) => {
                receivedStatus = status;
                callCount++;
            });

            this.manager.updateStatus({ name: 'SubscriptionTest' });

            unsubscribe();

            // Test that unsubscribed callback is not called
            this.manager.updateStatus({ name: 'AfterUnsubscribe' });

            return receivedStatus !== null &&
                   (receivedStatus as StatusData).name === 'SubscriptionTest' &&
                   callCount === 1;
        });
    }

    private async testStatusHighlighting(): Promise<void> {
        this.runTest('Status Field Highlighting', () => {
            let highlightedFields: string[] = [];

            const unsubscribe = this.manager.subscribeToHighlights((fields) => {
                highlightedFields = fields;
            });

            // Initialize with some status
            this.manager.updateStatus({
                hitPoints: 50,
                power: 20,
                level: 5
            });

            // Update with changes that should trigger highlights
            this.manager.updateStatus({
                hitPoints: 40,  // Damage taken
                power: 25,     // Power gained
                level: 6       // Level up
            });

            unsubscribe();

            return highlightedFields.includes('hitPoints') &&
                   highlightedFields.includes('power') &&
                   highlightedFields.includes('level');
        });
    }

    private async testConditionFormatting(): Promise<void> {
        this.runTest('Status Condition Formatting', () => {
            const testConditions = [
                {
                    name: 'Blind',
                    display: 'Blind',
                    severity: 'bad' as const,
                    temporary: true
                },
                {
                    name: 'Stone',
                    display: 'Stone',
                    severity: 'fatal' as const,
                    temporary: true,
                    timeout: 5
                },
                {
                    name: 'Levitating',
                    display: 'Lev',
                    severity: 'neutral' as const,
                    temporary: false
                }
            ];

            this.manager.updateStatus({
                conditions: testConditions
            });

            const status = this.manager.getCurrentStatus();
            return status !== null &&
                   status.conditions.length === 3 &&
                   status.conditions.some(c => c.name === 'Blind') &&
                   status.conditions.some(c => c.name === 'Stone') &&
                   status.conditions.some(c => c.name === 'Levitating');
        });
    }

    private async testStrengthFormatting(): Promise<void> {
        this.runTest('Strength Display Formatting', () => {
            // Test regular strength
            this.manager.updateStatus({
                attributes: { strength: 15 }
            });
            let status = this.manager.getCurrentStatus();
            if (!status || status.strength !== 15) return false;

            // Test 18/xx strength
            this.manager.updateStatus({
                attributes: { strength: 18, strengthPercent: 50 }
            });
            status = this.manager.getCurrentStatus();
            if (!status || status.strength !== 18 || status.strengthPercent !== 50) return false;

            // Test exceptional strength
            this.manager.updateStatus({
                attributes: { strength: 25 }
            });
            status = this.manager.getCurrentStatus();
            return status !== null && status.strength === 25;
        });
    }

    private async testStatusUpdates(): Promise<void> {
        this.runTest('Real-time Status Updates', () => {
            let updateCount = 0;
            const unsubscribe = this.manager.subscribe(() => {
                updateCount++;
            });

            // Simulate multiple status changes
            this.manager.simulateStatusUpdate({ hitPoints: 45 });
            this.manager.simulateStatusUpdate({ power: 18 });
            this.manager.simulateStatusUpdate({ gold: 150 });

            unsubscribe();

            return updateCount === 3;
        });
    }

    private async testStatusPersistence(): Promise<void> {
        this.runTest('Status Data Persistence', () => {
            // Set up a complex status
            this.manager.updateStatus({
                name: 'PersistTest',
                level: 10,
                hitPoints: 75,
                maxHitPoints: 100,
                gold: 500,
                dungeonLevel: 'Dlvl:5',
                alignment: 'Chaotic' as const,
                hunger: 'Hungry' as const,
                encumbrance: 'Burdened' as const,
                conditions: [
                    {
                        name: 'Confused',
                        display: 'Conf',
                        severity: 'bad' as const,
                        temporary: true
                    }
                ]
            });

            const status = this.manager.getCurrentStatus();
            return status !== null &&
                   status.name === 'PersistTest' &&
                   status.level === 10 &&
                   status.hitPoints === 75 &&
                   status.gold === 500 &&
                   status.alignment === 'Chaotic' &&
                   status.hunger === 'Hungry' &&
                   status.encumbrance === 'Burdened' &&
                   status.conditions.length === 1 &&
                   status.conditions[0].name === 'Confused';
        });
    }

    private runTest(name: string, testFn: () => boolean): void {
        try {
            const passed = testFn();
            this.testResults.push({ name, passed });
            
            if (passed) {
                console.log(`  ✅ ${name}`);
            } else {
                console.log(`  ❌ ${name}: Test assertion failed`);
            }
        } catch (error) {
            this.testResults.push({ 
                name, 
                passed: false, 
                error: error instanceof Error ? error.message : String(error)
            });
            console.log(`  ❌ ${name}: ${error}`);
        }
    }

    private printResults(): void {
        const passed = this.testResults.filter(r => r.passed).length;
        const total = this.testResults.length;
        
        console.log(`\n📊 Status Window Tests: ${passed}/${total} passed`);
        
        if (passed === total) {
            console.log('🎉 All status window tests passed!');
        } else {
            console.log('❌ Some status window tests failed');
            this.testResults
                .filter(r => !r.passed)
                .forEach(r => {
                    console.log(`   - ${r.name}${r.error ? `: ${r.error}` : ''}`);
                });
        }
    }

    /**
     * Get test statistics
     */
    public getTestStats(): { passed: number; total: number; success: boolean } {
        const passed = this.testResults.filter(r => r.passed).length;
        const total = this.testResults.length;
        return {
            passed,
            total,
            success: passed === total
        };
    }

    /**
     * Cleanup test resources
     */
    public cleanup(): void {
        this.manager.shutdown();
        this.testResults = [];
    }
}

// Export test instance
export const statusWindowTests = new StatusWindowTests();
