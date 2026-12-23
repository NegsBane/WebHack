/**
 * Vitest setup file for WebHack tests
 * Configures the testing environment for DOM and NetHack components
 */

import { vi } from 'vitest'

// In-memory Web Storage so save/load code can round-trip in tests
class MemoryStorage implements Storage {
  private data = new Map<string, string>()
  get length() { return this.data.size }
  clear() { this.data.clear() }
  getItem(key: string) { return this.data.has(key) ? this.data.get(key)! : null }
  key(index: number) { return [...this.data.keys()][index] ?? null }
  removeItem(key: string) { this.data.delete(key) }
  setItem(key: string, value: string) { this.data.set(key, String(value)) }
}

Object.defineProperty(window, 'localStorage', { value: new MemoryStorage(), configurable: true })
Object.defineProperty(window, 'sessionStorage', { value: new MemoryStorage(), configurable: true })

// jsdom has no canvas implementation; provide a 2D context that records nothing
const noop = () => undefined
HTMLCanvasElement.prototype.getContext = function getContext(this: HTMLCanvasElement) {
  return {
    canvas: this, fillStyle: '', strokeStyle: '', font: '', textAlign: 'left', textBaseline: 'top',
    imageSmoothingEnabled: false, globalAlpha: 1,
    fillRect: noop, clearRect: noop, strokeRect: noop, fillText: noop, strokeText: noop,
    beginPath: noop, closePath: noop, moveTo: noop, lineTo: noop, arc: noop, fill: noop, stroke: noop,
    save: noop, restore: noop, translate: noop, scale: noop, rotate: noop, setTransform: noop,
    drawImage: noop, measureText: (s: string) => ({ width: s.length * 8 }),
    getImageData: () => ({ data: new Uint8ClampedArray(4) }), putImageData: noop, createImageData: () => ({ data: new Uint8ClampedArray(4) })
  } as unknown as CanvasRenderingContext2D
} as unknown as typeof HTMLCanvasElement.prototype.getContext

// Mock HTMLElement methods that are commonly used
HTMLElement.prototype.scrollIntoView = vi.fn()
HTMLElement.prototype.focus = vi.fn()
HTMLElement.prototype.blur = vi.fn()

// Mock requestAnimationFrame
global.requestAnimationFrame = vi.fn((cb) => {
  setTimeout(cb, 16) // 60fps
  return 1
})

// Mock audio context for sound effects
global.AudioContext = vi.fn().mockImplementation(() => ({
  createOscillator: vi.fn().mockReturnValue({
    connect: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
    frequency: { value: 440 }
  }),
  createGain: vi.fn().mockReturnValue({
    connect: vi.fn(),
    gain: { value: 0.5 }
  }),
  destination: {}
}))

// Mock console methods to reduce test noise
console.debug = vi.fn()
console.info = vi.fn()
console.warn = vi.fn()

export {}
