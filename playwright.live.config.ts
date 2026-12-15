import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './e2e-live',
  fullyParallel: false,
  workers: 1,
  retries: 1,
  timeout: 180_000,
  expect: { timeout: 60_000 },
  reporter: 'list',
  use: {
    baseURL: process.env.KUBECUBE_LIVE_BASE_URL || 'http://127.0.0.1:4331',
    // The console follows the browser's language when nothing is saved. The
    // Live suite asserts the Chinese copy, and a bare Playwright browser
    // reports en-US, which translates the shell (account menu, nav) out from
    // under the assertions. Pin the locale the mock suite already pins through
    // localStorage.
    locale: 'zh-CN',
    // The chart terminates browser TLS in the console's nginx with the
    // certificate its pre-install job mints (certs.mode: auto), so a default
    // install serves a self-signed certificate and redirects the HTTP
    // NodePort to it. The Live suite exists to run against that install.
    ignoreHTTPSErrors: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
})
