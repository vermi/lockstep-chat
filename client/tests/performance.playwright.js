/**
 * J-PAKE Performance Tests with Playwright
 *
 * Cross-browser performance testing for the J-PAKE protocol implementation.
 * Tests measure:
 * - Handshake latency (Round 1, Round 2, Key Confirmation)
 * - Schnorr proof generation/verification
 * - Modular exponentiation count (vs RFC 8236 estimate of 14)
 * - Cryptographic primitive performance
 * - Message sizes
 * - Memory usage
 *
 * Tests run on: Chromium, Firefox, WebKit (desktop + mobile emulation)
 *
 * Note: Mobile tests use device emulation, not real hardware.
 * Performance on real iOS/Android devices may differ.
 */

import { test, expect } from '@playwright/test';
import { injectPerformanceCollector } from './helpers/performanceCollector.js';
import {
  generateConsoleReport,
  generateComparisonReport,
  generateRFCComparisonReport,
  generateMarkdownReport,
} from './helpers/reporter.js';
import { calculateStats } from './helpers/statistics.js';
import fs from 'fs';
import path from 'path';

// Test configuration
const TEST_ITERATIONS = 5; // Number of iterations for statistical significance
const ROOM_ID = 'perf-test-room';
const PASSWORD = 'test-password-123';
const USERNAME_A = 'alice-perf';
const USERNAME_B = 'bob-perf';

// Store results across browsers
let allResults = {};

/**
 * Setup: Inject performance collector into page
 */
async function setupPerformanceCollection(page) {
  await page.evaluate(injectPerformanceCollector);

  // Verify collector is available
  const collectorAvailable = await page.evaluate(() => {
    return typeof window.perfCollector !== 'undefined';
  });

  expect(collectorAvailable).toBe(true);
}

/**
 * Instrument JPAKEProtocol to count exponentiations and measure timing
 */
async function instrumentJPAKE(page) {
  await page.evaluate(() => {
    // Save original modPow function
    const originalModPow = window.JPAKEProtocol.prototype.modPow;

    // Wrap modPow to count exponentiations
    window.JPAKEProtocol.prototype.modPow = function (base, exp, mod) {
      window.perfCollector.incrementCounter('exponentiations');
      return originalModPow.call(this, base, exp, mod);
    };

    // Instrument generateSchnorrProof
    const originalGenerateProof = window.JPAKEProtocol.prototype.generateSchnorrProof;
    window.JPAKEProtocol.prototype.generateSchnorrProof = async function (...args) {
      window.perfCollector.startTimer('schnorr_proof_generation');
      const result = await originalGenerateProof.apply(this, args);
      window.perfCollector.stopTimer('schnorr_proof_generation');
      return result;
    };

    // Instrument verifySchnorrProof
    const originalVerifyProof = window.JPAKEProtocol.prototype.verifySchnorrProof;
    window.JPAKEProtocol.prototype.verifySchnorrProof = async function (...args) {
      window.perfCollector.startTimer('schnorr_proof_verification');
      const result = await originalVerifyProof.apply(this, args);
      window.perfCollector.stopTimer('schnorr_proof_verification');
      return result;
    };

    // Instrument password-to-scalar mapping
    const originalPasswordToScalar = window.JPAKEProtocol.prototype.passwordToScalar;
    window.JPAKEProtocol.prototype.passwordToScalar = async function (...args) {
      window.perfCollector.startTimer('password_to_scalar');
      const result = await originalPasswordToScalar.apply(this, args);
      window.perfCollector.stopTimer('password_to_scalar');
      return result;
    };

    // Instrument AES-GCM encryption
    const originalEncrypt = window.JPAKEProtocol.prototype.encryptMessage;
    if (originalEncrypt) {
      window.JPAKEProtocol.prototype.encryptMessage = async function (...args) {
        window.perfCollector.startTimer('aes_gcm_encrypt');
        const result = await originalEncrypt.apply(this, args);
        window.perfCollector.stopTimer('aes_gcm_encrypt');
        return result;
      };
    }

    // Instrument AES-GCM decryption
    const originalDecrypt = window.JPAKEProtocol.prototype.decryptMessage;
    if (originalDecrypt) {
      window.JPAKEProtocol.prototype.decryptMessage = async function (...args) {
        window.perfCollector.startTimer('aes_gcm_decrypt');
        const result = await originalDecrypt.apply(this, args);
        window.perfCollector.stopTimer('aes_gcm_decrypt');
        return result;
      };
    }
  });
}

/**
 * Get protocol message sizes
 */
async function measureMessageSizes(page) {
  return await page.evaluate(() => {
    // This will need to be implemented based on actual protocol messages
    // For now, return placeholder structure
    return {
      round1_message: 0,
      round2_message: 0,
      key_confirmation: 0,
      encrypted_message: 0,
    };
  });
}

test.describe('J-PAKE Protocol Performance', () => {
  test.beforeEach(async ({ page }) => {
    // Navigate to app
    await page.goto('http://localhost:3000');

    // Setup performance collection
    await setupPerformanceCollection(page);

    // Wait for app to be ready
    await page.waitForLoadState('networkidle');
  });

  // Note: These are template tests. The actual functional test is in
  // performance-handshake.playwright.js which tests the full two-client protocol.

  test.skip('measure handshake latency', async ({ page, browserName }) => {
    console.log(`\n Testing handshake latency on ${browserName}...`);

    // Instrument the protocol
    await instrumentJPAKE(page);

    // TODO: Implement actual handshake test
    // This is a placeholder structure showing how the test will work

    // 1. Start timer
    await page.evaluate(() => {
      window.perfCollector.startTimer('handshake_total');
      window.perfCollector.resetCounter('exponentiations');
    });

    // 2. Simulate/trigger handshake
    // (Will need to interact with actual app UI or protocol directly)

    // 3. Stop timer
    await page.evaluate(() => {
      window.perfCollector.stopTimer('handshake_total');
    });

    // 4. Collect measurements
    const measurements = await page.evaluate(() => {
      return window.perfCollector.getMeasurements();
    });

    // Store results for this browser
    if (!allResults[browserName]) {
      allResults[browserName] = {
        timings: {},
        counters: {},
        memory: null,
      };
    }

    // Merge results
    for (const [key, values] of Object.entries(measurements.timings)) {
      if (!allResults[browserName].timings[key]) {
        allResults[browserName].timings[key] = [];
      }
      allResults[browserName].timings[key].push(...values);
    }

    Object.assign(allResults[browserName].counters, measurements.counters);
    allResults[browserName].memory = measurements.memory;

    console.log(` Handshake latency test completed for ${browserName}`);
  });

  test.skip('measure Schnorr proof performance', async ({ page, browserName }) => {
    console.log(`\n Testing Schnorr proof performance on ${browserName}...`);

    // Instrument the protocol
    await instrumentJPAKE(page);

    // TODO: Implement Schnorr proof benchmarks
    // Test individual proof generation and verification

    console.log(` Schnorr proof test completed for ${browserName}`);
  });

  test.skip('count modular exponentiations', async ({ page, browserName }) => {
    console.log(`\n Counting exponentiations on ${browserName}...`);

    // Instrument the protocol
    await instrumentJPAKE(page);

    // TODO: Run full protocol and count exponentiations
    // Compare against RFC 8236 estimate of 14 per party

    console.log(` Exponentiation count test completed for ${browserName}`);
  });

  test.skip('measure cryptographic primitive performance', async ({ page, browserName }) => {
    console.log(`\n Testing cryptographic primitives on ${browserName}...`);

    await page.evaluate(() => {
      // Benchmark HKDF
      window.perfCollector.startTimer('hkdf_derive');
      // TODO: Call HKDF
      window.perfCollector.stopTimer('hkdf_derive');

      // Benchmark HMAC
      window.perfCollector.startTimer('hmac_compute');
      // TODO: Call HMAC
      window.perfCollector.stopTimer('hmac_compute');

      // Benchmark SHA-256
      window.perfCollector.startTimer('sha256_hash');
      // TODO: Call SHA-256
      window.perfCollector.stopTimer('sha256_hash');
    });

    console.log(` Cryptographic primitive test completed for ${browserName}`);
  });
});

// After all tests complete, generate reports
test.afterAll(async () => {
  console.log('\n Generating performance reports...\n');

  // Generate console reports
  generateConsoleReport(allResults, 'J-PAKE Performance Test Results');
  generateComparisonReport(allResults, 'chromium');
  generateRFCComparisonReport(allResults);

  // Generate markdown report
  const markdownReport = generateMarkdownReport(allResults, {
    date: new Date().toISOString(),
    nodeVersion: process.version,
    platform: process.platform,
  });

  // Save results
  const resultsDir = path.join(process.cwd(), 'tests', 'results');
  if (!fs.existsSync(resultsDir)) {
    fs.mkdirSync(resultsDir, { recursive: true });
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');

  // Save JSON
  const jsonPath = path.join(resultsDir, `performance-${timestamp}.json`);
  fs.writeFileSync(jsonPath, JSON.stringify(allResults, null, 2));
  console.log(`\n JSON results saved to: ${jsonPath}`);

  // Save Markdown
  const mdPath = path.join(resultsDir, `performance-${timestamp}.md`);
  fs.writeFileSync(mdPath, markdownReport);
  console.log(` Markdown report saved to: ${mdPath}`);

  console.log('\n Performance testing complete!\n');
});
