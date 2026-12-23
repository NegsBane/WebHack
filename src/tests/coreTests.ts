/**
 * Test suite for core WebHack systems
 * 
 * Tests the Random Number Generator, Command Parser, and Save Game Manager
 * to ensure they work correctly before building the rest of the game.
 */

import { RandomNumberGenerator } from '@/utils/rng'
import { CommandParser } from '@/game/commands'
import { SaveGameManager } from '@/game/save'
import { testMonsterSystem } from '@/test/testMonsterSystem'
import { statusWindowTests } from '@/test/testStatusWindow'

/**
 * Test the Random Number Generator
 */
function testRandomNumberGenerator(): boolean {
  console.log('Testing Random Number Generator...')
  
  const rng = new RandomNumberGenerator()
  rng.initialize(12345) // Use fixed seed for reproducible tests
  
  // Test basic functionality
  const random1 = rng.rn2(100)
  const random2 = rng.rnd(6) // Like a dice roll
  const random3 = rng.rn1(10, 5) // Range [5, 14]
  
  console.log(`RNG Results: rn2(100)=${random1}, rnd(6)=${random2}, rn1(10,5)=${random3}`)
  
  // Test reproducibility with same seed
  rng.setSeed(12345)
  const reproducible = rng.rn2(100)
  
  console.log(`Reproducibility test: ${random1} === ${reproducible} ? ${random1 === reproducible}`)
  
  // Test dice rolling
  const diceResult = rng.dice(3, 6, 2) // 3d6+2
  console.log(`Dice roll 3d6+2: ${diceResult}`)
  
  // Test probability functions
  const chance50 = rng.chance(0.5)
  const oneIn20 = rng.oneIn(20)
  console.log(`50% chance: ${chance50}, 1 in 20: ${oneIn20}`)
  
  return random1 === reproducible // Basic test that seed works
}

/**
 * Test the Command Parser
 */
function testCommandParser(): boolean {
  console.log('Testing Command Parser...')
  
  const parser = new CommandParser()
  
  // Test movement commands
  const moveCommand = parser.parseKeystroke('h', { shift: false, ctrl: false, alt: false })
  console.log('Move command:', moveCommand)
  
  // Test running (shift + movement)
  const runCommand = parser.parseKeystroke('H', { shift: true, ctrl: false, alt: false })
  console.log('Run command:', runCommand)
  
  // Test inventory command
  const invCommand = parser.parseKeystroke('i', { shift: false, ctrl: false, alt: false })
  console.log('Inventory command:', invCommand)
  
  // Test extended command
  parser.parseKeystroke('#', { shift: false, ctrl: false, alt: false })
  parser.parseKeystroke('s', { shift: false, ctrl: false, alt: false })
  parser.parseKeystroke('i', { shift: false, ctrl: false, alt: false })
  parser.parseKeystroke('t', { shift: false, ctrl: false, alt: false })
  const extendedCommand = parser.parseKeystroke('Enter', { shift: false, ctrl: false, alt: false })
  console.log('Extended command (#sit):', extendedCommand)
  
  return moveCommand?.type === 'move' && moveCommand?.direction === 'west'
}

/**
 * Test the Save Game Manager
 */
async function testSaveGameManager(): Promise<boolean> {
  console.log('Testing Save Game Manager...')
  
  const saveManager = new SaveGameManager()
  
  // Create mock game state
  const mockGameState = {
    isRunning: true,
    isPaused: false,
    currentTurn: 100,
    gameMode: 'normal' as const,
    player: {
      id: 'test-player',
      name: 'TestHero',
      role: 'Valkyrie' as const,
      race: 'Human' as const,
      alignment: 'Lawful' as const,
      level: 5,
      experience: 1000,
      hitPoints: 50,
      maxHitPoints: 50,
      energy: 30,
      maxEnergy: 30,
      position: { x: 10, y: 10 },
      attributes: {
        strength: 18,
        dexterity: 16,
        constitution: 17,
        intelligence: 12,
        wisdom: 14,
        charisma: 15
      },
      intrinsics: new Set(['fire_resistance']),
      equipment: {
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
      },
      inventory: []
    },
    currentLevel: 3,
    gameTime: Date.now(),
    rngState: { seed: 12345 },
    turns: 100,
    lastUpdate: Date.now(),
    phase: 'playing' as const
  }
  
  try {
    // Test saving
    const saveId = await saveManager.saveGame(mockGameState, 'test-save')
    console.log('Save successful:', saveId)
    
    // Test loading
    const loadedState = await saveManager.loadGame('test-save')
    console.log('Load successful:', loadedState.player?.name)
    
    // Test save listing
    const saves = await saveManager.listSaves()
    console.log('Available saves:', saves.length)
    
    // Test auto-save
    await saveManager.autoSave(mockGameState)
    console.log('Auto-save successful')
    
    // Cleanup
    await saveManager.deleteSave('test-save')
    
    return loadedState.player?.name === 'TestHero'
  } catch (error) {
    console.error('Save/Load test failed:', error)
    return false
  }
}

/**
 * Run all tests
 */
export async function runCoreTests(): Promise<void> {
  console.log('=== WebHack Core Systems Test ===')
  
  const rngTest = testRandomNumberGenerator()
  const parserTest = testCommandParser()
  const saveTest = await testSaveGameManager()
  
  console.log('\n=== Monster System Test ===')
  const monsterTest = testMonsterSystem()
  
  console.log('\n=== Status Window Tests ===')
  const statusWindowTest = await statusWindowTests.runAllTests()

  console.log('\n=== Test Results ===')
  console.log(`Random Number Generator: ${rngTest ? 'PASS' : 'FAIL'}`)
  console.log(`Command Parser: ${parserTest ? 'PASS' : 'FAIL'}`)
  console.log(`Save Game Manager: ${saveTest ? 'PASS' : 'FAIL'}`)
  console.log(`Monster System: ${monsterTest ? 'PASS' : 'FAIL'}`)
  console.log(`Status Window: ${statusWindowTest ? 'PASS' : 'FAIL'}`)
  
  const allPassed = rngTest && parserTest && saveTest && monsterTest && statusWindowTest
  console.log(`\nOverall: ${allPassed ? 'ALL TESTS PASSED' : 'SOME TESTS FAILED'}`)
  
  if (allPassed) {
    console.log('✅ All core systems are working correctly!')
    console.log('Ready to implement the next phase: Inventory Management System')
  } else {
    console.log('❌ Fix failing tests before continuing')
  }
}
