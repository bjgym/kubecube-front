import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  timeout: 45_000,
  expect: { timeout: 12_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]],
  use: {
    baseURL: 'http://127.0.0.1:4330/',
    // Product copy is Chinese; fixing the browser locale keeps both assertions
    // and visual baselines independent of the developer machine's language.
    locale: 'zh-CN',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'npm run dev -- --host 127.0.0.1',
      url: 'http://127.0.0.1:4330/',
      reuseExistingServer: !process.env.CI,
      env: { VITE_USE_MOCK: 'true' },
      timeout: 120_000,
    },
    {
      command: 'npm run plugin-server',
      url: 'http://127.0.0.1:3456/api/plugins',
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
  ],
})
