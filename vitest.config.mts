import { defineConfig } from 'vitest/config'
import path from 'node:path'

// Unit / API tests only. Playwright specs live in tests/e2e and are run by `npm run test:e2e`.
export default defineConfig({
  resolve: {
    alias: { '@': path.resolve(__dirname, '.') },
  },
  test: {
    environment: 'node',
    include: ['tests/unit/**/*.test.ts'],
    exclude: ['tests/e2e/**', 'node_modules/**', '.next/**'],
  },
})
