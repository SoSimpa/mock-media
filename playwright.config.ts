import { defineConfig, devices } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const PORT = Number(process.env.E2E_PORT ?? 3100)
const baseURL = 'http://127.0.0.1:' + PORT

// Isolated throwaway SQLite DB in /tmp so E2E never touches data/app.db.
// The config is re-evaluated in each worker process, so the path is chosen once
// in the main process and shared through the environment.
if (!process.env.E2E_DATABASE_PATH) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-media-e2e-'))
  process.env.E2E_DATABASE_PATH = path.join(dir, 'e2e.db')
}
const DATABASE_PATH = process.env.E2E_DATABASE_PATH
if (path.resolve(DATABASE_PATH).startsWith(path.resolve(__dirname, 'data'))) {
  throw new Error('E2E_DATABASE_PATH must not point inside data/')
}
// Full E2E suite exceeds demo login/signup windows; unit tests cover the limiter.
process.env.RATE_LIMIT_DISABLED = process.env.RATE_LIMIT_DISABLED ?? '1'

// Keep webServer + test process on the same JWT_SECRET (prefer .env.local).
function resolveJwtSecret(): string {
  if (process.env.JWT_SECRET && process.env.JWT_SECRET.length >= 32) return process.env.JWT_SECRET
  try {
    const env = fs.readFileSync(path.join(__dirname, '.env.local'), 'utf8')
    const line = env.split('\n').find((l) => l.startsWith('JWT_SECRET='))
    const v = line?.slice('JWT_SECRET='.length).trim().replace(/^["']|["']$/g, '')
    if (v && v.length >= 32) return v
  } catch {
    /* no .env.local */
  }
  return 'e2e-jwt-secret-mock-media-32chars-min!!'
}
const JWT_SECRET = resolveJwtSecret()
process.env.JWT_SECRET = JWT_SECRET

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: {
    baseURL,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
      // Mobile-critical suite runs only on the mobile project below.
      testIgnore: /mobile-critical\.spec\.ts/,
    },
    {
      name: 'mobile-chrome',
      use: { ...devices['Pixel 5'] },
      testMatch: /mobile-critical\.spec\.ts/,
    },
  ],
  webServer: {
    // Production server; run `npm run build` first (or set E2E_DEV=1 to use `next dev`).
    command: process.env.E2E_DEV ? 'npx next dev -p ' + PORT + ' -H 127.0.0.1' : 'npx next start -p ' + PORT + ' -H 127.0.0.1',
    url: baseURL,
    // Never attach to an unrelated server (which could be using data/app.db).
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      DATABASE_PATH,
      NODE_ENV: process.env.E2E_DEV ? 'development' : 'production',
      // Full E2E suite exceeds the demo login/signup windows; rate limits are covered in unit tests
      // and a dedicated e2e that uses a unique X-Forwarded-For (skipped when this flag is set).
      RATE_LIMIT_DISABLED: '1',
      // Allow /dev/outbox + debug gates against `next start` (NODE_ENV=production).
      DEBUG_ENDPOINTS: '1',
      JWT_SECRET,
    },
  },
})
