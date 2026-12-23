/**
 * Monster System Test
 * 
 * Quick test to verify the monster definitions system is working correctly
 */

import { monsterManager } from '../systems/monsterManager';
import { MonsterDisposition, MonsterAIState } from '../types/gameMonster';

export const testMonsterSystem = (): boolean => {
    console.log('=== Testing Monster System ===');
    
    let allTestsPassed = true;
    
    try {
        // Test 1: Basic monster creation
        console.log('\n1. Testing basic monster creation...');
        const ant = monsterManager.createMonster('giant ant', { x: 5, y: 5, z: 0 });
        
        if (ant) {
            console.log(`Created: ${ant.monsterClass.name}`);
            console.log(`HP: ${ant.currentHP}/${ant.maxHP}`);
            console.log(`AC: ${ant.currentAC}`);
            console.log(`Level: ${ant.level}`);
            console.log(`Symbol: ${monsterManager.getMonsterSymbol(ant)}`);
            console.log(`Difficulty: ${ant.monsterClass.difficulty}`);
            console.log('✓ Basic monster creation PASSED');
        } else {
            console.log('✗ Basic monster creation FAILED');
            allTestsPassed = false;
        }
        
        // Test 2: Different monster types
        console.log('\n2. Testing different monster types...');
        const monsters = ['killer bee', 'soldier ant', 'fire ant', 'acid blob', 'quivering blob'];
        let monsterTestsPassed = 0;
        monsters.forEach((monsterName, index) => {
            const monster = monsterManager.createMonster(monsterName, { x: index, y: 0, z: 0 });
            if (monster) {
                console.log(`${monster.monsterClass.name} (${monster.monsterClass.symbol})`);
                monsterTestsPassed++;
            }
        });
        
        if (monsterTestsPassed === monsters.length) {
            console.log(`✓ Created ${monsterTestsPassed}/${monsters.length} monsters PASSED`);
        } else {
            console.log(`✗ Created ${monsterTestsPassed}/${monsters.length} monsters FAILED`);
            allTestsPassed = false;
        }
        
        // Test 3: Monster positioning
        console.log('\n3. Testing monster positioning...');
        if (ant) {
            const monsterAtPosition = monsterManager.getMonsterAt(5, 5, 0);
            if (monsterAtPosition && monsterAtPosition.id === ant.id) {
                console.log(`✓ Monster positioning PASSED: Monster found at (5, 5)`);
            } else {
                console.log('✗ Monster positioning FAILED');
                allTestsPassed = false;
            }
        } else {
            console.log('✗ Monster positioning FAILED - no monster');
            allTestsPassed = false;
        }
        
        // Test 4: Monster AI states
        console.log('\n4. Testing monster AI states...');
        if (ant) {
            ant.aiState = MonsterAIState.HUNTING;
            ant.disposition = MonsterDisposition.HOSTILE;
            console.log(`AI State: ${ant.aiState}, Disposition: ${ant.disposition}`);
            console.log('✓ Monster AI states PASSED');
        } else {
            console.log('✗ Monster AI states FAILED');
            allTestsPassed = false;
        }
        
        // Test 5: Random monster generation
        console.log('\n5. Testing random monster generation...');
        const randomMonster = monsterManager.generateRandomMonster({ x: 10, y: 10, z: 0 }, 1);
        if (randomMonster) {
            console.log(`Random monster: ${randomMonster.monsterClass.name}`);
            console.log('✓ Random monster generation PASSED');
        } else {
            console.log('✗ Random monster generation FAILED');
            allTestsPassed = false;
        }
        
        // Test 6: System statistics
        console.log('\n6. Testing system statistics...');
        const stats = monsterManager.getStats();
        if (stats.gameMonsters > 0) {
            console.log(`Game monsters: ${stats.gameMonsters}`);
            console.log(`Monster classes: ${stats.monsterClasses}`);
            console.log('✓ System statistics PASSED');
        } else {
            console.log('✗ System statistics FAILED');
            allTestsPassed = false;
        }
        
        console.log('\n=== Monster System Test Complete ===');
        return allTestsPassed;
        
    } catch (error) {
        console.error('Monster system test failed with error:', error);
        return false;
    }
};

export default testMonsterSystem;
