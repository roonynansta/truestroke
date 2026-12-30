import { defineConfig, devices } from '@playwright/test';

/** Tests run against the production build, served the way a static host would serve it. */
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  fullyParallel: true,
  workers: process.env.CI ? 3 : 2,
  retries: 0,
  reporter: [['list'], ['json', { outputFile: 'test-results/results.json' }], ['html', { open: 'never' }]],
  use: { baseURL: 'http://localhost:4173/', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  webServer: { command: 'npm run build && npm run preview', url: 'http://localhost:4173/', reuseExistingServer: !process.env.CI, timeout: 120_000 },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } }, testIgnore: /touch|look|speed/ },
    { name: 'speed', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } }, testMatch: /speed/ },
    { name: 'touch', use: { ...devices['Desktop Chrome'] }, testMatch: /touch/ },
    { name: 'look', use: { ...devices['Desktop Chrome'], deviceScaleFactor: 1, launchOptions: { args: ['--font-render-hinting=none'] } }, testMatch: /look/ },
    { name: 'firefox', use: { ...devices['Desktop Firefox'], viewport: { width: 1280, height: 800 } }, testMatch: /workflow|colour|templates/ },
    { name: 'webkit', use: { ...devices['Desktop Safari'], viewport: { width: 1280, height: 800 } }, testMatch: /workflow|colour|templates/ },
  ],
});
