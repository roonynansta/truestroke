import { defineConfig, devices } from '@playwright/test';

/** Opens the published app, at the address in LIVE_URL, the way a visitor does. Run after every deployment. */
export default defineConfig({
  testDir: 'tests/live',
  timeout: 120_000,
  retries: 2,
  reporter: 'list',
  outputDir: 'test-results/live',
  use: { baseURL: process.env.LIVE_URL },
  projects: [
    { name: 'computer', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
});
