// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Random Number Generator for WebHack
 * 
 * Implements a high-quality PRNG system based on NetHack's ISAAC64 RNG.
 * Provides both compatibility with NetHack's random mechanics and 
 * modern JavaScript cryptographic randomness.
 */

/**
 * Simple Linear Congruential Generator for deterministic gameplay
 * Based on NetHack's RNG characteristics for game logic consistency
 */
class NetHackCompatibleRNG {
  private seed: number
  private readonly a = 1103515245
  private readonly c = 12345
  private readonly m = 2 ** 31

  constructor(seed: number = Date.now()) {
    this.seed = Math.abs(seed) % this.m
  }

  /**
   * Generate next random number (equivalent to NetHack's rn2())
   */
  public next(): number {
    // The LCG step must be exact: a * seed exceeds 2^53, so doing it in
    // floating point loses bits and can drop the generator into a short cycle.
    // Math.imul gives the low 32 bits of the product; mod 2^31 keeps 31 of them.
    this.seed = (Math.imul(this.a, this.seed) + this.c) & 0x7fffffff
    // The low bits of a power-of-two LCG are weak; temper the output
    // (an integer hash) so every bit of the result is usable.
    let x = this.seed
    x ^= x >>> 15
    x = Math.imul(x, 0x2c1b3c6d)
    x ^= x >>> 12
    x = Math.imul(x, 0x297a2d39)
    x ^= x >>> 15
    return (x >>> 1) % this.m
  }

  /**
   * Get random integer in range [0, n) - equivalent to NetHack's rn2(n)
   */
  public rn2(n: number): number {
    if (n <= 0) return 0
    return Math.floor((this.next() / this.m) * n)
  }

  /**
   * Get random integer in range [1, n] - equivalent to NetHack's rnd(n)
   */
  public rnd(n: number): number {
    if (n <= 0) return 1
    return this.rn2(n) + 1
  }

  /**
   * Get random integer in range [x, x+n-1] - equivalent to NetHack's rn1(n,x)
   */
  public rn1(n: number, x: number): number {
    return this.rn2(n) + x
  }

  /**
   * Get current seed for save/load compatibility
   */
  public getSeed(): number {
    return this.seed
  }

  /**
   * Set seed for deterministic replay
   */
  public setSeed(seed: number): void {
    this.seed = Math.abs(seed) % this.m
  }
}

/**
 * Cryptographically secure random number generator for non-gameplay purposes
 */
class SecureRNG {
  /**
   * Generate cryptographically secure random bytes
   */
  public getRandomBytes(length: number): Uint8Array {
    return crypto.getRandomValues(new Uint8Array(length))
  }

  /**
   * Generate secure random integer in range [0, max)
   */
  public getRandomInt(max: number): number {
    if (max <= 0) return 0
    
    const bytes = this.getRandomBytes(4)
    const value = (bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]
    return Math.abs(value) % max
  }

  /**
   * Generate secure random float in range [0, 1)
   */
  public getRandomFloat(): number {
    const bytes = this.getRandomBytes(4)
    const value = (bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]
    return Math.abs(value) / (2 ** 32)
  }
}

/**
 * Main Random Number Generator class that provides both deterministic 
 * and secure random number generation for different game purposes
 */
export class RandomNumberGenerator {
  private gameRng: NetHackCompatibleRNG
  private secureRng: SecureRNG
  private initialized: boolean = false

  constructor() {
    this.gameRng = new NetHackCompatibleRNG()
    this.secureRng = new SecureRNG()
  }

  /**
   * Initialize the RNG with a seed
   */
  public initialize(seed?: number): void {
    const finalSeed = seed ?? this.secureRng.getRandomInt(9000)
    this.gameRng.setSeed(finalSeed)
    this.initialized = true
  }

  /**
   * Check if RNG is initialized
   */
  public isInitialized(): boolean {
    return this.initialized
  }

  // === Game Logic RNG (Deterministic) ===
  
  /**
   * Random integer in range [0, n) - for game mechanics
   * Equivalent to NetHack's rn2(n)
   */
  public rn2(n: number): number {
    if (!this.initialized) {
      throw new Error('RNG not initialized')
    }
    return this.gameRng.rn2(n)
  }

  /**
   * Random integer in range [1, n] - for game mechanics  
   * Equivalent to NetHack's rnd(n)
   */
  public rnd(n: number): number {
    if (!this.initialized) {
      throw new Error('RNG not initialized')
    }
    return this.gameRng.rnd(n)
  }

  /**
   * Random integer in range [x, x+n-1] - for game mechanics
   * Equivalent to NetHack's rn1(n,x)
   */
  public rn1(n: number, x: number): number {
    if (!this.initialized) {
      throw new Error('RNG not initialized')
    }
    return this.gameRng.rn1(n, x)
  }

  /**
   * Random boolean with probability p (0.0 to 1.0)
   */
  public chance(probability: number): boolean {
    return this.rn2(1000) < (probability * 1000)
  }

  /**
   * Random boolean with 1 in n chance
   * Equivalent to NetHack's !rn2(n)
   */
  public oneIn(n: number): boolean {
    return this.rn2(n) === 0
  }

  /**
   * Dice roll: roll nd+plus dice
   * Equivalent to NetHack's d(num, sides) + plus
   */
  public dice(num: number, sides: number, plus: number = 0): number {
    let total = plus
    for (let i = 0; i < num; i++) {
      total += this.rnd(sides)
    }
    return total
  }

  // === Secure RNG (Non-deterministic) ===

  /**
   * Cryptographically secure random for non-gameplay purposes
   */
  public secureRandom(): number {
    return this.secureRng.getRandomFloat()
  }

  /**
   * Secure random integer for session IDs, etc.
   */
  public secureRandomInt(max: number): number {
    return this.secureRng.getRandomInt(max)
  }

  /**
   * Generate secure random ID string
   */
  public generateId(length: number = 16): string {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
    let result = ''
    for (let i = 0; i < length; i++) {
      result += chars.charAt(this.secureRandomInt(chars.length))
    }
    return result
  }

  // === State Management ===

  /**
   * Get current seed for save/load
   */
  public getSeed(): number {
    return this.gameRng.getSeed()
  }

  /**
   * Set seed for deterministic replay
   */
  public setSeed(seed: number): void {
    this.gameRng.setSeed(seed)
    this.initialized = true
  }

  /**
   * Serialize RNG state for saving
   */
  public serialize(): { seed: number; initialized: boolean } {
    return {
      seed: this.gameRng.getSeed(),
      initialized: this.initialized
    }
  }

  /**
   * Restore RNG state from saved data
   */
  public deserialize(data: { seed: number; initialized: boolean }): void {
    this.gameRng.setSeed(data.seed)
    this.initialized = data.initialized
  }
}
