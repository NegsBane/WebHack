/**
 * Save Game Manager for WebHack
 * 
 * Handles saving and loading game state, supporting both browser storage
 * and potential server-side save management in the future.
 */

import type { GameState, SaveData } from '@/types'

/**
 * Save game metadata
 */
interface SaveGameInfo {
  id: string
  timestamp: number
  characterName: string
  characterLevel: number
  characterClass: string
  dungeonLevel: number
  version: string
  size: number
}

/**
 * Storage backend interface
 */
interface StorageBackend {
  save(key: string, data: string): Promise<void>
  load(key: string): Promise<string | null>
  delete(key: string): Promise<void>
  list(): Promise<string[]>
  exists(key: string): Promise<boolean>
}

/**
 * Browser localStorage backend
 */
class LocalStorageBackend implements StorageBackend {
  // not version 1's names: both versions are played on the same site
  private prefix = 'webhack2_save_'

  async save(key: string, data: string): Promise<void> {
    try {
      localStorage.setItem(this.prefix + key, data)
    } catch (error) {
      throw new Error(`Failed to save to localStorage: ${error}`)
    }
  }

  async load(key: string): Promise<string | null> {
    try {
      return localStorage.getItem(this.prefix + key)
    } catch (error) {
      throw new Error(`Failed to load from localStorage: ${error}`)
    }
  }

  async delete(key: string): Promise<void> {
    try {
      localStorage.removeItem(this.prefix + key)
    } catch (error) {
      throw new Error(`Failed to delete from localStorage: ${error}`)
    }
  }

  async list(): Promise<string[]> {
    try {
      const keys: string[] = []
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i)
        if (key && key.startsWith(this.prefix)) {
          keys.push(key.substring(this.prefix.length))
        }
      }
      return keys
    } catch (error) {
      throw new Error(`Failed to list localStorage keys: ${error}`)
    }
  }

  async exists(key: string): Promise<boolean> {
    try {
      return localStorage.getItem(this.prefix + key) !== null
    } catch {
      return false
    }
  }
}

/**
 * Browser IndexedDB backend for larger saves
 */
class IndexedDBBackend implements StorageBackend {
  private dbName = 'WebHack2Saves'
  private dbVersion = 1
  private storeName = 'saves'
  private db: IDBDatabase | null = null

  private async initDB(): Promise<IDBDatabase> {
    if (this.db) return this.db

    return new Promise((resolve, reject) => {
      const request = indexedDB.open(this.dbName, this.dbVersion)

      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        this.db = request.result
        resolve(this.db)
      }

      request.onupgradeneeded = () => {
        const db = request.result
        if (!db.objectStoreNames.contains(this.storeName)) {
          db.createObjectStore(this.storeName, { keyPath: 'id' })
        }
      }
    })
  }

  async save(key: string, data: string): Promise<void> {
    const db = await this.initDB()
    return new Promise((resolve, reject) => {
      const transaction = db.transaction([this.storeName], 'readwrite')
      const store = transaction.objectStore(this.storeName)
      const request = store.put({ id: key, data, timestamp: Date.now() })

      request.onerror = () => reject(request.error)
      request.onsuccess = () => resolve()
    })
  }

  async load(key: string): Promise<string | null> {
    const db = await this.initDB()
    return new Promise((resolve, reject) => {
      const transaction = db.transaction([this.storeName], 'readonly')
      const store = transaction.objectStore(this.storeName)
      const request = store.get(key)

      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const result = request.result
        resolve(result ? result.data : null)
      }
    })
  }

  async delete(key: string): Promise<void> {
    const db = await this.initDB()
    return new Promise((resolve, reject) => {
      const transaction = db.transaction([this.storeName], 'readwrite')
      const store = transaction.objectStore(this.storeName)
      const request = store.delete(key)

      request.onerror = () => reject(request.error)
      request.onsuccess = () => resolve()
    })
  }

  async list(): Promise<string[]> {
    const db = await this.initDB()
    return new Promise((resolve, reject) => {
      const transaction = db.transaction([this.storeName], 'readonly')
      const store = transaction.objectStore(this.storeName)
      const request = store.getAllKeys()

      request.onerror = () => reject(request.error)
      request.onsuccess = () => resolve(request.result as string[])
    })
  }

  async exists(key: string): Promise<boolean> {
    const db = await this.initDB()
    return new Promise((resolve, reject) => {
      const transaction = db.transaction([this.storeName], 'readonly')
      const store = transaction.objectStore(this.storeName)
      const request = store.count(key)

      request.onerror = () => reject(request.error)
      request.onsuccess = () => resolve(request.result > 0)
    })
  }
}

/**
 * Main Save Game Manager
 */
/** GameState as stored: the intrinsics Set becomes an array */
type SerializedGameState = Omit<GameState, 'player'> & {
  player?: Omit<NonNullable<GameState['player']>, 'intrinsics'> & { intrinsics: string[] }
}

export class SaveGameManager {
  private backend: StorageBackend
  private useCompression: boolean = true
  /** the save format's version: a new first number makes older saves unusable, so it doesn't follow package.json */
  private gameVersion: string = '2.0.0'

  constructor(useIndexedDB: boolean = false) {
    this.backend = useIndexedDB ? new IndexedDBBackend() : new LocalStorageBackend()
  }

  /**
   * Initialize the save manager
   */
  async initialize(): Promise<void> {
    // Initialize the backend if needed
    if (this.backend instanceof IndexedDBBackend) {
      // IndexedDB initialization happens on first use
    }
  }

  /**
   * Save complete game state
   */
  async saveGame(gameState: GameState, saveId?: string): Promise<string> {
    try {
      const id = saveId || this.generateSaveId()
      
      // Create save data structure
      const saveData: SaveData = {
        version: this.gameVersion,
        timestamp: Date.now(),
        gameState: this.serializeGameState(gameState),
        metadata: this.extractMetadata(gameState)
      }

      // Serialize and optionally compress
      let serialized = JSON.stringify(saveData)
      if (this.useCompression && 'CompressionStream' in window) {
        serialized = await this.compress(serialized)
      }

      // Save to backend
      await this.backend.save(id, serialized)

      return id
    } catch (error) {
      throw new Error(`Failed to save game: ${error}`)
    }
  }

  /** a save written at once (uncompressed), for when the page is closing */
  saveGameNow(gameState: GameState, saveId: string): void {
    const saveData: SaveData = {
      version: this.gameVersion,
      timestamp: Date.now(),
      gameState: this.serializeGameState(gameState),
      metadata: this.extractMetadata(gameState)
    }
    // the localStorage backend writes before its promise settles
    void this.backend.save(saveId, JSON.stringify(saveData)).catch(() => undefined)
  }

  /**
   * Load game state by save ID
   */
  async loadGame(saveId: string): Promise<GameState> {
    try {
      const serialized = await this.backend.load(saveId)
      if (!serialized) {
        throw new Error(`Save file not found: ${saveId}`)
      }

      // Decompress if needed
      let data = serialized
      if (this.useCompression && this.isCompressed(data)) {
        data = await this.decompress(data)
      }

      // Parse save data
      const saveData: SaveData = JSON.parse(data)

      // Version compatibility check
      if (!this.isCompatibleVersion(saveData.version)) {
        throw new Error(`Incompatible save version: ${saveData.version}`)
      }

      // Deserialize game state
      return this.deserializeGameState(saveData.gameState as SerializedGameState)
    } catch (error) {
      throw new Error(`Failed to load game: ${error}`)
    }
  }

  /**
   * Delete a save file
   */
  async deleteSave(saveId: string): Promise<void> {
    try {
      await this.backend.delete(saveId)
    } catch (error) {
      throw new Error(`Failed to delete save: ${error}`)
    }
  }

  /**
   * List all available saves
   */
  async listSaves(): Promise<SaveGameInfo[]> {
    try {
      const saveIds = await this.backend.list()
      const saves: SaveGameInfo[] = []

      for (const id of saveIds) {
        try {
          const info = await this.getSaveInfo(id)
          if (info) saves.push(info)
        } catch (error) {
          // Skip corrupted saves
          console.warn(`Skipping corrupted save: ${id}`, error)
        }
      }

      // Sort by timestamp (newest first)
      return saves.sort((a, b) => b.timestamp - a.timestamp)
    } catch (error) {
      throw new Error(`Failed to list saves: ${error}`)
    }
  }

  /**
   * Get save file information without loading the full game state
   */
  async getSaveInfo(saveId: string): Promise<SaveGameInfo | null> {
    try {
      const serialized = await this.backend.load(saveId)
      if (!serialized) return null

      // For performance, try to extract just the metadata
      let data = serialized
      if (this.useCompression && this.isCompressed(data)) {
        data = await this.decompress(data)
      }

      const saveData: SaveData = JSON.parse(data)
      
      return {
        id: saveId,
        timestamp: saveData.timestamp,
        characterName: saveData.metadata.characterName,
        characterLevel: saveData.metadata.characterLevel,
        characterClass: saveData.metadata.characterClass,
        dungeonLevel: saveData.metadata.dungeonLevel,
        version: saveData.version,
        size: serialized.length
      }
    } catch (error) {
      console.error(`Failed to get save info for ${saveId}:`, error)
      return null
    }
  }

  /**
   * Check if a save exists
   */
  async saveExists(saveId: string): Promise<boolean> {
    return this.backend.exists(saveId)
  }

  /**
   * Auto-save the current game state
   */
  async autoSave(gameState: GameState): Promise<void> {
    const autoSaveId = 'autosave'
    await this.saveGame(gameState, autoSaveId)
  }

  /**
   * Load the auto-save if it exists
   */
  async loadAutoSave(): Promise<GameState | null> {
    try {
      if (await this.saveExists('autosave')) {
        return await this.loadGame('autosave')
      }
      return null
    } catch (error) {
      console.error('Failed to load auto-save:', error)
      return null
    }
  }

  // === Private Helper Methods ===

  /**
   * Generate a unique save ID
   */
  private generateSaveId(): string {
    return `save_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`
  }

  /**
   * Serialize game state for storage
   */
  private serializeGameState(gameState: GameState): SerializedGameState {
    // Everything is plain data except the player's intrinsics Set
    return {
      ...gameState,
      player: gameState.player
        ? { ...gameState.player, intrinsics: [...(gameState.player.intrinsics ?? [])] }
        : undefined
    }
  }

  /**
   * Deserialize game state from storage
   */
  private deserializeGameState(serializedState: SerializedGameState): GameState {
    const state = { ...serializedState } as GameState
    if (serializedState.player) {
      state.player = { ...serializedState.player, intrinsics: new Set(serializedState.player.intrinsics ?? []) }
    }
    return state
  }

  /**
   * Extract metadata for save listing
   */
  private extractMetadata(gameState: GameState): SaveData['metadata'] {
    return {
      characterName: gameState.player?.name || 'Unknown',
      characterLevel: gameState.player?.level || 1,
      characterClass: gameState.player?.role || 'Unknown',
      dungeonLevel: gameState.currentLevel || 1
    }
  }

  /**
   * Compress data string
   */
  private async compress(data: string): Promise<string> {
    if (!('CompressionStream' in window)) {
      return data // Fallback: no compression
    }

    try {
      const stream = new CompressionStream('gzip')
      const writer = stream.writable.getWriter()
      const reader = stream.readable.getReader()

      writer.write(new TextEncoder().encode(data))
      writer.close()

      const chunks: Uint8Array[] = []
      let result = await reader.read()
      while (!result.done) {
        chunks.push(result.value)
        result = await reader.read()
      }

      const compressed = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.length, 0))
      let offset = 0
      for (const chunk of chunks) {
        compressed.set(chunk, offset)
        offset += chunk.length
      }

      return 'GZIP:' + btoa(String.fromCharCode(...compressed))
    } catch (error) {
      console.warn('Compression failed, using uncompressed data:', error)
      return data
    }
  }

  /**
   * Decompress data string
   */
  private async decompress(data: string): Promise<string> {
    if (!data.startsWith('GZIP:')) {
      return data // Not compressed
    }

    try {
      const compressed = Uint8Array.from(atob(data.slice(5)), c => c.charCodeAt(0))
      const stream = new DecompressionStream('gzip')
      const writer = stream.writable.getWriter()
      const reader = stream.readable.getReader()

      writer.write(compressed)
      writer.close()

      const chunks: Uint8Array[] = []
      let result = await reader.read()
      while (!result.done) {
        chunks.push(result.value)
        result = await reader.read()
      }

      const decompressed = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.length, 0))
      let offset = 0
      for (const chunk of chunks) {
        decompressed.set(chunk, offset)
        offset += chunk.length
      }

      return new TextDecoder().decode(decompressed)
    } catch (error) {
      throw new Error(`Decompression failed: ${error}`)
    }
  }

  /**
   * Check if data is compressed
   */
  private isCompressed(data: string): boolean {
    return data.startsWith('GZIP:')
  }

  /**
   * Check version compatibility
   */
  private isCompatibleVersion(version: string): boolean {
    // TODO: Implement proper semantic version checking
    // For now, just check if it's the same major version
    const currentMajor = this.gameVersion.split('.')[0]
    const saveMajor = version.split('.')[0]
    return currentMajor === saveMajor
  }
}
