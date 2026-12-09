import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  // the rate limits and the admin reset are shared by everyone, so tests
  // running in parallel would interfere with each other
  workers: 1,
  fullyParallel: false,
  retries: process.env.CI ? 2 : 1,
  timeout: 60_000,
  reporter: [['list'], ['./src/score-reporter.ts']],
  use: {
    baseURL: process.env.BASE_URL || 'https://payment-testing-983614458473.europe-north1.run.app',
  },
});
