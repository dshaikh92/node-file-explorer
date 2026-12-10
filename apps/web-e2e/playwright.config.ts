import { defineConfig } from '@playwright/test';

export default defineConfig({
  tsconfig: './tsconfig.json',
  testDir: './src',
  outputDir: '../../dist/test-results/web-e2e',
  use: {
    browserName: 'chromium',
    channel: process.env.PLAYWRIGHT_CHROMIUM_CHANNEL,
    trace: 'retain-on-failure',
  },
});
