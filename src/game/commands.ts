// SPDX-License-Identifier: NGPL
// Derived from NetHack 3.6.7, copyright 1985-2023 Stichting Mathematisch Centrum
// and M. Stephenson. Changed for WebHack, October 2026. See LICENSE.txt and NOTICE.txt.

/**
 * Command Parser for WebHack
 * 
 * Handles parsing and executing player commands, converting NetHack's
 * traditional keyboard commands to modern web input handling.
 */

import type { 
  Direction, 
  Command, 
  CommandResult,
  GameState,
  Player,
  Position 
} from '@/types'

/**
 * Command definitions mapping keys to actions
 * Based on NetHack's traditional command set
 */
export const COMMAND_MAP: Record<string, Command> = {
  // Movement commands
  'h': { type: 'move', direction: 'west', shift: false },
  'j': { type: 'move', direction: 'south', shift: false },
  'k': { type: 'move', direction: 'north', shift: false },
  'l': { type: 'move', direction: 'east', shift: false },
  'y': { type: 'move', direction: 'northwest', shift: false },
  'u': { type: 'move', direction: 'northeast', shift: false },
  'b': { type: 'move', direction: 'southwest', shift: false },
  'n': { type: 'move', direction: 'southeast', shift: false },
  
  // Running (shift + movement)
  'H': { type: 'move', direction: 'west', shift: true },
  'J': { type: 'move', direction: 'south', shift: true },
  'K': { type: 'move', direction: 'north', shift: true },
  'L': { type: 'move', direction: 'east', shift: true },
  'Y': { type: 'move', direction: 'northwest', shift: true },
  'U': { type: 'move', direction: 'northeast', shift: true },
  'B': { type: 'move', direction: 'southwest', shift: true },
  'N': { type: 'move', direction: 'southeast', shift: true },

  // Arrow keys
  'ArrowLeft': { type: 'move', direction: 'west', shift: false },
  'ArrowDown': { type: 'move', direction: 'south', shift: false },
  'ArrowUp': { type: 'move', direction: 'north', shift: false },
  'ArrowRight': { type: 'move', direction: 'east', shift: false },

  // Inventory commands
  'i': { type: 'inventory', action: 'show' },
  'd': { type: 'inventory', action: 'drop' },
  'p': { type: 'inventory', action: 'pickup' },
  'w': { type: 'inventory', action: 'wield' },
  'W': { type: 'inventory', action: 'wear' },
  'T': { type: 'inventory', action: 'takeoff' },
  'P': { type: 'inventory', action: 'puton' },
  'R': { type: 'inventory', action: 'remove' },
  'q': { type: 'inventory', action: 'quaff' },
  'r': { type: 'inventory', action: 'read' },
  'z': { type: 'inventory', action: 'zap' },
  'a': { type: 'inventory', action: 'apply' },

  // Action commands
  'o': { type: 'action', action: 'open' },
  'c': { type: 'action', action: 'close' },
  's': { type: 'action', action: 'search' },
  '>': { type: 'action', action: 'descend' },
  '<': { type: 'action', action: 'ascend' },
  '.': { type: 'action', action: 'wait' },
  ',': { type: 'action', action: 'pickup' },
  ':': { type: 'action', action: 'look' },
  ';': { type: 'action', action: 'lookaround' },

  // Combat commands
  'f': { type: 'combat', action: 'fire' },
  't': { type: 'combat', action: 'throw' },
  'F': { type: 'combat', action: 'fight' },

  // Magic commands
  'Z': { type: 'magic', action: 'cast' },
  '#pray': { type: 'magic', action: 'pray' },
  
  // System commands
  'S': { type: 'system', action: 'save' },
  'Q': { type: 'system', action: 'quit' },
  '?': { type: 'system', action: 'help' },
  '/': { type: 'system', action: 'whatisthat' },
  'v': { type: 'system', action: 'version' },
  
  // Extended commands (accessed via #)
  '#sit': { type: 'action', action: 'sit' },
  '#conduct': { type: 'action', action: 'conduct' },
  '#chat': { type: 'action', action: 'chat' },
  '#turn': { type: 'action', action: 'turn' },
  '#jump': { type: 'action', action: 'jump' },
  '#dip': { type: 'action', action: 'dip' },
  '#rub': { type: 'action', action: 'rub' },
  '#invoke': { type: 'action', action: 'invoke' },
  '#offer': { type: 'action', action: 'offer' },
  '#enhance': { type: 'action', action: 'enhance' }
}

/**
 * Direction vectors for movement
 */
export const DIRECTION_VECTORS: Record<Direction, Position> = {
  north: { x: 0, y: -1 },
  south: { x: 0, y: 1 },
  east: { x: 1, y: 0 },
  west: { x: -1, y: 0 },
  northeast: { x: 1, y: -1 },
  northwest: { x: -1, y: -1 },
  southeast: { x: 1, y: 1 },
  southwest: { x: -1, y: 1 }
}

/**
 * Command execution context
 */
interface CommandContext {
  gameState: GameState
  currentLevel: unknown
  player: Player | undefined
}

/**
 * Command Parser class that handles input processing and command execution
 */
export class CommandParser {
  private extendedCommandMode: boolean = false
  private extendedCommandBuffer: string = ''
  private commandHistory: string[] = []
  private maxHistorySize: number = 100

  constructor() {
    this.reset()
  }

  /**
   * Initialize the command parser
   */
  async initialize(): Promise<void> {
    // Set up any necessary initialization
    this.reset()
  }

  /**
   * Process pending commands
   */
  processCommands(): void {
    // TODO: Implement command queue processing
    // This would handle any queued commands from input
  }

  /**
   * Reset parser state
   */
  public reset(): void {
    this.extendedCommandMode = false
    this.extendedCommandBuffer = ''
  }

  /**
   * Parse a keystroke into a command
   */
  public parseKeystroke(key: string, modifiers: { shift: boolean; ctrl: boolean; alt: boolean }): Command | null {
    // Handle extended command mode
    if (this.extendedCommandMode) {
      return this.handleExtendedCommand(key)
    }

    // Check for extended command trigger
    if (key === '#') {
      this.extendedCommandMode = true
      this.extendedCommandBuffer = '#'
      return null
    }

    // Handle modified keys
    const modifiedKey = this.getModifiedKey(key, modifiers)

    // Look up command in command map
    const command = COMMAND_MAP[modifiedKey] || COMMAND_MAP[key]

    if (command) {
      this.addToHistory(key)
      return { ...command }
    }

    return null
  }

  /**
   * Handle extended command input (commands starting with #)
   */
  private handleExtendedCommand(key: string): Command | null {
    if (key === 'Enter') {
      const commandKey = this.extendedCommandBuffer
      this.extendedCommandMode = false
      this.extendedCommandBuffer = ''

      const command = COMMAND_MAP[commandKey]
      if (command) {
        this.addToHistory(commandKey)
        return { ...command }
      }
      return null
    }

    if (key === 'Escape') {
      this.extendedCommandMode = false
      this.extendedCommandBuffer = ''
      return null
    }

    if (key === 'Backspace') {
      if (this.extendedCommandBuffer.length > 1) {
        this.extendedCommandBuffer = this.extendedCommandBuffer.slice(0, -1)
      } else {
        this.extendedCommandMode = false
        this.extendedCommandBuffer = ''
      }
      return null
    }

    // Add character to buffer
    if (key.length === 1) {
      this.extendedCommandBuffer += key
    }

    return null
  }

  /**
   * Get modified key string for shift/ctrl/alt combinations
   */
  private getModifiedKey(key: string, modifiers: { shift: boolean; ctrl: boolean; alt: boolean }): string {
    if (modifiers.shift && key.length === 1 && /[a-z]/.test(key)) {
      return key.toUpperCase()
    }

    if (modifiers.ctrl) {
      return `Ctrl+${key}`
    }

    if (modifiers.alt) {
      return `Alt+${key}`
    }

    return key
  }

  /**
   * Execute a parsed command
   */
  public executeCommand(command: Command, context: CommandContext): CommandResult {
    try {
      switch (command.type) {
        case 'move':
          return this.executeMovement(command, context)
        case 'inventory':
          return this.executeInventoryCommand(command, context)
        case 'action':
          return this.executeActionCommand(command, context)
        case 'combat':
          return this.executeCombatCommand(command, context)
        case 'magic':
          return this.executeMagicCommand(command, context)
        case 'system':
          return this.executeSystemCommand(command, context)
        default:
          return {
            success: false,
            message: 'Unknown command type',
            turnUsed: false
          }
      }
    } catch (error) {
      return {
        success: false,
        message: `Command execution error: ${error}`,
        turnUsed: false
      }
    }
  }

  /**
   * Execute movement command
   */
  private executeMovement(command: Command, _context: CommandContext): CommandResult {
    if (!command.direction) {
      return {
        success: false,
        message: 'No direction specified for movement',
        turnUsed: false
      }
    }

    const vector = DIRECTION_VECTORS[command.direction]
    const isRunning = command.shift || false

    // TODO: Implement actual movement logic
    // This would interact with the game state, check for obstacles,
    // handle running mode, etc.

    return {
      success: true,
      message: `Moving ${command.direction}${isRunning ? ' (running)' : ''}`,
      turnUsed: true,
      data: {
        direction: command.direction,
        vector,
        running: isRunning
      }
    }
  }

  /**
   * Execute inventory command
   */
  private executeInventoryCommand(command: Command, _context: CommandContext): CommandResult {
    // TODO: Implement inventory commands
    return {
      success: true,
      message: `Inventory action: ${command.action}`,
      turnUsed: command.action !== 'show' // Showing inventory doesn't use a turn
    }
  }

  /**
   * Execute action command
   */
  private executeActionCommand(command: Command, _context: CommandContext): CommandResult {
    // TODO: Implement action commands
    return {
      success: true,
      message: `Action: ${command.action}`,
      turnUsed: true
    }
  }

  /**
   * Execute combat command
   */
  private executeCombatCommand(command: Command, _context: CommandContext): CommandResult {
    // TODO: Implement combat commands
    return {
      success: true,
      message: `Combat action: ${command.action}`,
      turnUsed: true
    }
  }

  /**
   * Execute magic command
   */
  private executeMagicCommand(command: Command, _context: CommandContext): CommandResult {
    // TODO: Implement magic commands
    return {
      success: true,
      message: `Magic action: ${command.action}`,
      turnUsed: true
    }
  }

  /**
   * Execute system command
   */
  private executeSystemCommand(command: Command, _context: CommandContext): CommandResult {
    // TODO: Implement system commands
    return {
      success: true,
      message: `System action: ${command.action}`,
      turnUsed: false // System commands typically don't use turns
    }
  }

  /**
   * Add command to history
   */
  private addToHistory(command: string): void {
    this.commandHistory.push(command)
    if (this.commandHistory.length > this.maxHistorySize) {
      this.commandHistory.shift()
    }
  }

  /**
   * Get command history
   */
  public getHistory(): string[] {
    return [...this.commandHistory]
  }

  /**
   * Check if currently in extended command mode
   */
  public isInExtendedMode(): boolean {
    return this.extendedCommandMode
  }

  /**
   * Get current extended command buffer
   */
  public getExtendedBuffer(): string {
    return this.extendedCommandBuffer
  }

  /**
   * Validate if a key combination is a valid command
   */
  public isValidCommand(key: string, modifiers: { shift: boolean; ctrl: boolean; alt: boolean }): boolean {
    const modifiedKey = this.getModifiedKey(key, modifiers)
    return !!(COMMAND_MAP[modifiedKey] || COMMAND_MAP[key])
  }

  /**
   * Get all available commands
   */
  public getAvailableCommands(): Record<string, Command> {
    return { ...COMMAND_MAP }
  }

  /**
   * Get help text for commands
   */
  public getCommandHelp(): string {
    return `
WebHack Commands:

Movement:
  h,j,k,l or arrow keys - Move west/south/north/east
  y,u,b,n - Move diagonally
  H,J,K,L,Y,U,B,N - Run in direction

Inventory:
  i - Show inventory
  d - Drop item
  p - Pick up item
  w - Wield weapon
  W - Wear armor
  T - Take off armor
  P - Put on accessory
  R - Remove accessory
  q - Quaff potion
  r - Read scroll/book
  z - Zap wand
  a - Apply tool

Actions:
  o - Open door/container
  c - Close door
  s - Search for secret doors/traps
  > - Go down stairs
  < - Go up stairs
  . - Wait/rest
  , - Pick up item
  : - Look at item under cursor
  ; - Look around

Combat:
  f - Fire projectile
  t - Throw item
  F - Fight monster (even if peaceful)

Magic:
  Z - Cast spell
  #pray - Pray to your god

System:
  S - Save game
  Q - Quit game
  ? - Help
  / - What is that symbol?
  v - Version info

Extended Commands (start with #):
  #sit, #chat, #turn, #jump, #dip, #rub, #invoke, #offer, #enhance
    `
  }
}
