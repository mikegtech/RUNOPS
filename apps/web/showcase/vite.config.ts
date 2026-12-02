import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'

const root = import.meta.dirname

export default defineConfig({
  root,
  base: '/',
  publicDir: false,
  envDir: false,
  plugins: [react()],
  build: {
    outDir: resolve(root, '../dist/showcase'),
    emptyOutDir: true,
    assetsDir: 'assets',
    assetsInlineLimit: 0,
    rolldownOptions: {
      input: [resolve(root, 'index.html'), resolve(root, 'demo/incident/index.html')],
    },
  },
})
