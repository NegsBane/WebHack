import { it, expect } from 'vitest'
import { GameEngine } from '@/game/GameEngine'
import { DungeonNum } from '@/game/world/Dungeon'

/**
 * Random play through the Mines, Sokoban and deeper levels with every
 * command that takes input; the engine must not throw.
 */
it('random play across branches raises no engine errors', () => {
  const errors: string[] = []
  const orig = console.error
  console.error = (...a: unknown[]) => { errors.push(String((a[1] as Error)?.stack ?? a[0])) }
  const roles = ['Valkyrie', 'Wizard', 'Samurai', 'Caveman', 'Healer', 'Knight'] as const
  try {
    for (let seed = 1; seed <= roles.length; seed++) {
      const g = new GameEngine()
      g.newGame({ name: 'S', role: roles[seed - 1], mode: 'wizard', seed })
      const keys = ['h', 'j', 'k', 'l', 'y', 'u', 'b', 'n', 'H', 'J', 'L', 'K', 's', ',', '>', '<', 'a', 'E', 'p', '^', 'F']
      for (let t = 0; t < 400 && !g.isGameOver(); t++) {
        if (t === 80) g.scheduleGoto({ dnum: DungeonNum.MINES, dlevel: 1 + (seed % 3) }, 'random')
        if (t === 160) g.scheduleGoto({ dnum: DungeonNum.SOKOBAN, dlevel: 4 }, 'random')
        if (t === 240) g.scheduleGoto({ dnum: DungeonNum.MINES, dlevel: 3 + (seed % 2) }, 'random')
        if (t === 320) g.changeLevelTo(8 + (seed % 6))
        // these keys' commands are on the command bar
        const key = keys[g.rng.rn2(keys.length)]
        const bar = ({ s: 'search', ',': 'pickup', '>': 'stairs', '<': 'stairs', p: 'pay', F: 'fight', '^': 'idtrap' } as const)[key as 's' | ',' | '>' | '<' | 'p' | 'F' | '^']
        const ext = ({ a: 'apply', E: 'engrave' } as const)[key as 'a' | 'E']
        if (bar) g.runCommand(bar)
        else if (ext) g.runExtended(ext)
        else g.handleKey({ key })
        for (let k = 0; k < 3; k++) g.handleKey({ key: k === 0 ? 'l' : 'Escape' })
        g.getView()
      }
    }
  } finally {
    console.error = orig
  }
  expect(errors.slice(0, 3)).toEqual([])
}, 120000)
