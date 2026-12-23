import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'path'
import { readFileSync } from 'fs'
import { createHash } from 'crypto'

/** files from public/ that the service worker keeps for offline play */
const PUBLIC_FILES = ['manifest.json', 'favicon.svg', 'icons/icon-192.png', 'icons/icon-512.png']

/** writes sw.js, the service worker, listing this build's files (for offline play) */
function serviceWorker(): Plugin {
  return {
    name: 'webhack-service-worker',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const files = Object.keys(bundle).filter(f => !f.endsWith('.map') && f !== 'index.html').sort()
      const version = createHash('sha256').update(files.join('\n')).digest('hex').slice(0, 12)
      // relative to sw.js, which sits next to index.html
      const precache = ['./', ...files, ...PUBLIC_FILES]
      const source = readFileSync(resolve(import.meta.dirname, 'scripts/sw-template.js'), 'utf8')
        .replace('__VERSION__', version)
        .replace('__PRECACHE__', JSON.stringify(precache, null, 2))
      this.emitFile({ type: 'asset', fileName: 'sw.js', source })
    }
  }
}

// https://vitejs.dev/config/
export default defineConfig({
  // relative, so a build works in any folder: GitHub Pages serves it under /WebHack/
  base: './',
  plugins: [react(), serviceWorker()],
  resolve: {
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
  server: {
    port: 3000,
    host: true
  },
  build: {
    target: 'esnext',
    outDir: 'dist',
    sourcemap: true,
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html')
      },
      output: {
        // the generated NetHack tables change rarely; cache them separately
        manualChunks(id) {
          if (id.includes('/src/data/')) return 'nethack-data'
          if (id.includes('node_modules')) return 'vendor'
          return undefined
        }
      }
    }
  },
  define: {
    __DEV__: JSON.stringify(process.env.NODE_ENV === 'development'),
    __VERSION__: JSON.stringify(process.env.npm_package_version)
  }
})
