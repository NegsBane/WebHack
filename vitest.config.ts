import { defineConfig } from 'vitest/config'
import { resolve } from 'path'

export default defineConfig({
  resolve: {
    // keep in sync with vite.config.ts
    alias: {
      '@': resolve(import.meta.dirname, 'src'),
      '@assets': resolve(import.meta.dirname, 'src/assets'),
      '@components': resolve(import.meta.dirname, 'src/components'),
      '@game': resolve(import.meta.dirname, 'src/game'),
      '@types': resolve(import.meta.dirname, 'src/types'),
      '@utils': resolve(import.meta.dirname, 'src/utils'),
      '@data': resolve(import.meta.dirname, 'src/data')
    }
  },
  test: {
    globals: true,
    environment: 'jsdom',
    // with the default pool, Vitest 5 loads twice and every test fails when the working
    // folder is spelled with a lowercase drive (c:), as VS Code does on Windows
    pool: 'vmThreads',
    // some tests build dozens of levels, which takes a while on a busy machine
    testTimeout: 30_000,
    setupFiles: ['./src/test/setup.ts'],
    include: ['**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    exclude: ['node_modules', 'dist', '.vite'],
    coverage: {
      reporter: ['text', 'json', 'html'],
      exclude: [
        'node_modules/',
        'src/test/',
        '**/*.d.ts',
        '**/*.config.*',
        '**/vite.config.*'
      ]
    }
  }
})
