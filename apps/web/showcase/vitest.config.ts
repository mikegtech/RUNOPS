import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: { include: ['showcase/**/*.test.ts'], environment: 'node' },
})
