/**
 * Runs the original hand-written test suites in src/test/ under vitest.
 *
 * Those suites print their results to the console and return a pass flag
 * (or nothing); they used to run only in the browser console on page load.
 */

import { describe, it, expect, vi, afterEach } from 'vitest'
import { testMonsterSystem } from '@/test/testMonsterSystem'
import { StatusWindowTests } from '@/test/testStatusWindow'
import { InventoryTests } from '@/test/testInventory'
import { runCoreTests } from '@/tests/coreTests'

/** Collect console output while a suite runs */
async function capture<T>(fn: () => T | Promise<T>): Promise<{ result: T; lines: string[] }> {
  const lines: string[] = []
  const push = (...args: unknown[]) => lines.push(args.map(String).join(' '))
  const spies = [
    vi.spyOn(console, 'log').mockImplementation(push),
    vi.spyOn(console, 'error').mockImplementation(push),
    vi.spyOn(console, 'warn').mockImplementation(push)
  ]
  try {
    const result = await fn()
    return { result, lines }
  } finally {
    spies.forEach(s => s.mockRestore())
  }
}

const failures = (lines: string[]) => lines.filter(l => /❌|\bFAIL(ED)?\b|✗/.test(l) && !/0 failed|Failed: 0/.test(l))

afterEach(() => {
  vi.restoreAllMocks()
})

describe('legacy test suites (src/test)', () => {
  it('core systems (RNG, command parser, save manager, all suites)', async () => {
    const { lines } = await capture(() => runCoreTests())
    expect(lines.some(l => l.includes('ALL TESTS PASSED'))).toBe(true)
  })

  it('monster system', async () => {
    const { result, lines } = await capture(() => testMonsterSystem())
    expect(failures(lines)).toEqual([])
    expect(result).toBe(true)
  })

  it('status window', async () => {
    const { result, lines } = await capture(() => new StatusWindowTests().runAllTests())
    expect(failures(lines)).toEqual([])
    expect(result).toBe(true)
  })

  it('inventory (demo page suite)', async () => {
    const { result, lines } = await capture(() => new InventoryTests().runAllTests())
    expect(failures(lines)).toEqual([])
    expect(result).toBe(true)
  })

})
