import { defineConfig, devices } from '@playwright/test';

/**
 * The pre-production scenarios (docs/STAGING-AND-RELEASE.md, e2e/README.md).
 *
 * Start them with `npm run e2e`, not `npx playwright test`: e2e/run.mjs brings
 * up the throwaway database and the app first. `npx playwright test` on its own
 * works only when both are already running (E2E_BASE_URL).
 *
 * One worker, files in name order: the scenarios share one seeded studio and
 * some build on each other (a lead is added, then quoted, then converted), the
 * way a day at the studio does.
 */
const CI = Boolean(process.env.CI);

export default defineConfig({
  testDir: './e2e/scenarios',
  outputDir: './e2e/.results',
  fullyParallel: false,
  workers: 1,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: [
    ['list'],
    ['./e2e/support/functionality-reporter.ts'],
    ['html', { outputFolder: './e2e/.report', open: 'never' }],
  ],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3210',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    locale: 'en-IN',
    timezoneId: 'Asia/Kolkata',
    actionTimeout: 15_000,
    navigationTimeout: 45_000,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 900 } } }],
});
