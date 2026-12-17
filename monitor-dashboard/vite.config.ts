import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { mockAirlineLogos } from './vite/mockApi.ts'

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    // TODO: API call to fetch airline logos required (GET /api/airlines/{icao}/logo); remove this dummy handler once the service serves it.
    mockAirlineLogos(fileURLToPath(new URL('../data/logos', import.meta.url))),
  ],
  server: {
    // Routes fetch('/api/...') calls to the Aircraft Monitor controller.
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
        secure: false,
      }
    }
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  }
})
