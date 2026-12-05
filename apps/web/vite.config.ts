import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig(({ mode }) => ({
  base: mode === 'workspace' ? '/workspace/' : '/',
  server: { port: 3000 },
  plugins: [tanstackStart(), react()],
}))
