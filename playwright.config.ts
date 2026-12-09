import { defineConfig, devices } from '@playwright/test';

// End-to-end tests run against a real deployment with a test Supabase project.
// Set E2E_BASE_URL. Without it the specs are skipped, so CI never sends email
// or touches a production database.
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  reporter: 'list',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop-chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile-android', use: { ...devices['Pixel 7'] } },
  ],
});
