/**
 * Playwright Configuration for J-PAKE Performance Testing
 *
 * Tests cryptographic performance across Chromium, Firefox, and WebKit browsers.
 * Mobile testing uses device emulation (note: not identical to real mobile hardware).
 */

import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.playwright.js',

  // Performance tests may take time (cryptographic operations)
  timeout: 60000,
  expect: {
    timeout: 10000,
  },

  // Run tests sequentially for accurate performance measurements
  fullyParallel: false,
  workers: 1,

  // Fail the build on CI if tests fail
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,

  // Reporter configuration
  reporter: [
    ['list'],
    ['json', { outputFile: 'tests/results/performance-results.json' }],
    ['html', { outputFolder: 'tests/results/playwright-report' }]
  ],

  use: {
    // Base URL for testing
    baseURL: 'http://localhost:3000',

    // Capture traces on failure for debugging
    trace: 'retain-on-failure',

    // Screenshot on failure
    screenshot: 'only-on-failure',

    // No video recording (adds overhead to performance tests)
    video: 'off',
  },

  // Browser projects for cross-browser testing
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        // Enable precise timing
        timezoneId: 'America/Denver',
        locale: 'en-US',
      },
    },
    {
      name: 'firefox',
      use: {
        ...devices['Desktop Firefox'],
        timezoneId: 'America/Denver',
        locale: 'en-US',
      },
    },
    {
      name: 'webkit',
      use: {
        ...devices['Desktop Safari'],
        timezoneId: 'America/Denver',
        locale: 'en-US',
      },
    },
    // Mobile emulation (WebKit for iOS, Chromium for Android)
    {
      name: 'mobile-ios',
      use: {
        ...devices['iPhone 13 Pro'],
        // Note: This is emulation, not real iOS Safari
      },
    },
    {
      name: 'mobile-android',
      use: {
        ...devices['Pixel 5'],
        // Note: This is emulation, not real Android Chrome
      },
    },
  ],

  // Development server configuration
  // Uncomment if you want Playwright to start the dev server automatically
  // webServer: {
  //   command: 'npm start',
  //   url: 'http://localhost:3000',
  //   reuseExistingServer: !process.env.CI,
  //   timeout: 120 * 1000,
  // },
});
