import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

const executablePath = process.env.CHROMIUM_PATH
  ?? (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 30_000,
  expect: { timeout: 9_000 },
  workers: 1,
  reporter: 'list',
  use: {
    browserName: 'chromium',
    actionTimeout: 9_000,
    navigationTimeout: 12_000,
    launchOptions: { executablePath },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', testMatch: '*.desktop.spec.ts', use: { viewport: { width: 1440, height: 900 } } },
    { name: 'mobile', testMatch: '*.mobile.spec.ts', use: devices['Pixel 7'] },
  ],
});
