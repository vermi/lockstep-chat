/**
 * Performance Report Generator
 *
 * Generates formatted reports from performance test results.
 * Outputs in multiple formats: console, JSON, markdown.
 */

import { calculateStats, formatDuration, formatBytes, compareMeasurements } from './statistics.js';

/**
 * Generate a console-friendly performance report
 * @param {Object} results - Test results by browser
 * @param {string} testName - Name of the test
 */
export function generateConsoleReport(results, testName = 'Performance Test') {
  console.log('\n' + '='.repeat(80));
  console.log(`  ${testName}`);
  console.log('='.repeat(80) + '\n');

  // Group results by browser
  for (const [browser, data] of Object.entries(results)) {
    console.log(`\n ${browser.toUpperCase()}`);
    console.log('-'.repeat(80));

    if (data.timings) {
      console.log('\n    Timing Measurements:');
      for (const [operation, values] of Object.entries(data.timings)) {
        if (Array.isArray(values) && values.length > 0) {
          const stats = calculateStats(values);
          console.log(`    ${operation}:`);
          console.log(`      Mean:   ${formatDuration(stats.mean)}`);
          console.log(`      Median: ${formatDuration(stats.median)}`);
          console.log(`      P95:    ${formatDuration(stats.p95)}`);
          console.log(`      P99:    ${formatDuration(stats.p99)}`);
          console.log(`      Min:    ${formatDuration(stats.min)}`);
          console.log(`      Max:    ${formatDuration(stats.max)}`);
        }
      }
    }

    if (data.counters) {
      console.log('\n   Counters:');
      for (const [name, value] of Object.entries(data.counters)) {
        console.log(`    ${name}: ${value}`);
      }
    }

    if (data.memory) {
      console.log('\n   Memory Usage:');
      console.log(`    Used JS Heap:  ${formatBytes(data.memory.usedJSHeapSize)}`);
      console.log(`    Total JS Heap: ${formatBytes(data.memory.totalJSHeapSize)}`);
      console.log(`    Heap Limit:    ${formatBytes(data.memory.jsHeapSizeLimit)}`);
    }

    if (data.messageSizes) {
      console.log('\n   Message Sizes:');
      for (const [phase, size] of Object.entries(data.messageSizes)) {
        console.log(`    ${phase}: ${formatBytes(size)}`);
      }
    }
  }

  console.log('\n' + '='.repeat(80) + '\n');
}

/**
 * Generate a cross-browser comparison report
 * @param {Object} results - Test results by browser
 * @param {string} baselineBrowser - Browser to use as baseline (default: 'chromium')
 * @returns {Object} Comparison data
 */
export function generateComparisonReport(results, baselineBrowser = 'chromium') {
  const baseline = results[baselineBrowser];
  if (!baseline) {
    console.error(`Baseline browser '${baselineBrowser}' not found in results`);
    return null;
  }

  console.log('\n' + '='.repeat(80));
  console.log(`  Cross-Browser Performance Comparison (vs ${baselineBrowser})`);
  console.log('='.repeat(80) + '\n');

  const comparisons = {};

  for (const [browser, data] of Object.entries(results)) {
    if (browser === baselineBrowser) continue;

    console.log(`\n ${browser.toUpperCase()} vs ${baselineBrowser.toUpperCase()}`);
    console.log('-'.repeat(80));

    if (baseline.timings && data.timings) {
      const baselineStats = {};
      const comparisonStats = {};

      for (const [operation, values] of Object.entries(baseline.timings)) {
        if (Array.isArray(values) && values.length > 0) {
          baselineStats[operation] = calculateStats(values);
        }
      }

      for (const [operation, values] of Object.entries(data.timings)) {
        if (Array.isArray(values) && values.length > 0) {
          comparisonStats[operation] = calculateStats(values);
        }
      }

      const comparison = compareMeasurements(baselineStats, comparisonStats);
      comparisons[browser] = comparison;

      for (const [operation, comp] of Object.entries(comparison)) {
        const { baseline: base, comparison: target, performance: perf } = comp;
        const symbol = perf.faster ? '' : '';
        console.log(`  ${symbol} ${operation}:`);
        console.log(`      ${baselineBrowser}: ${formatDuration(base.mean)}`);
        console.log(`      ${browser}: ${formatDuration(target.mean)}`);
        console.log(`      Difference: ${perf.description}`);
      }
    }
  }

  console.log('\n' + '='.repeat(80) + '\n');

  return comparisons;
}

/**
 * Generate RFC 8236 comparison report
 * @param {Object} results - Test results with exponentiation counts
 */
export function generateRFCComparisonReport(results) {
  const RFC_EXPECTED_EXPONENTIATIONS = 14;

  console.log('\n' + '='.repeat(80));
  console.log('  RFC 8236 Compliance Check');
  console.log('='.repeat(80) + '\n');

  console.log(` RFC 8236 Expected Exponentiations per Party: ${RFC_EXPECTED_EXPONENTIATIONS}\n`);

  for (const [browser, data] of Object.entries(results)) {
    if (data.counters && data.counters.exponentiations !== undefined) {
      const actual = data.counters.exponentiations;
      const diff = actual - RFC_EXPECTED_EXPONENTIATIONS;
      const match = diff === 0;
      const symbol = match ? '' : '';

      console.log(`${symbol} ${browser.toUpperCase()}:`);
      console.log(`   Actual: ${actual} exponentiations`);
      if (!match) {
        console.log(`   Difference: ${diff > 0 ? '+' : ''}${diff} (${((diff / RFC_EXPECTED_EXPONENTIATIONS) * 100).toFixed(1)}%)`);
      } else {
        console.log(`   ✓ Matches RFC 8236 estimate`);
      }
      console.log('');
    }
  }

  console.log('='.repeat(80) + '\n');
}

/**
 * Generate markdown report for documentation
 * @param {Object} results - Test results by browser
 * @param {Object} metadata - Test metadata (date, environment, etc.)
 * @returns {string} Markdown formatted report
 */
export function generateMarkdownReport(results, metadata = {}) {
  let md = '# J-PAKE Performance Test Results\n\n';

  if (metadata.date) {
    md += `**Test Date:** ${metadata.date}\n\n`;
  }

  if (metadata.nodeVersion) {
    md += `**Node.js Version:** ${metadata.nodeVersion}\n\n`;
  }

  if (metadata.platform) {
    md += `**Platform:** ${metadata.platform}\n\n`;
  }

  md += '---\n\n';

  // Summary table
  md += '## Summary\n\n';
  md += '| Browser | Handshake (ms) | Exponentiations | Memory (MB) |\n';
  md += '|---------|----------------|-----------------|-------------|\n';

  for (const [browser, data] of Object.entries(results)) {
    const handshake = data.timings?.handshake_total
      ? calculateStats(data.timings.handshake_total).mean.toFixed(2)
      : 'N/A';
    const exps = data.counters?.exponentiations || 'N/A';
    const memory = data.memory
      ? (data.memory.usedJSHeapSize / 1024 / 1024).toFixed(2)
      : 'N/A';

    md += `| ${browser} | ${handshake} | ${exps} | ${memory} |\n`;
  }

  md += '\n---\n\n';

  // Detailed results per browser
  for (const [browser, data] of Object.entries(results)) {
    md += `## ${browser.charAt(0).toUpperCase() + browser.slice(1)}\n\n`;

    if (data.timings) {
      md += '### Timing Measurements\n\n';
      md += '| Operation | Mean (ms) | Median (ms) | P95 (ms) | P99 (ms) |\n';
      md += '|-----------|-----------|-------------|----------|----------|\n';

      for (const [operation, values] of Object.entries(data.timings)) {
        if (Array.isArray(values) && values.length > 0) {
          const stats = calculateStats(values);
          md += `| ${operation} | ${stats.mean.toFixed(2)} | ${stats.median.toFixed(2)} | ${stats.p95.toFixed(2)} | ${stats.p99.toFixed(2)} |\n`;
        }
      }
      md += '\n';
    }

    if (data.counters) {
      md += '### Counters\n\n';
      for (const [name, value] of Object.entries(data.counters)) {
        md += `- **${name}:** ${value}\n`;
      }
      md += '\n';
    }

    if (data.messageSizes) {
      md += '### Message Sizes\n\n';
      for (const [phase, size] of Object.entries(data.messageSizes)) {
        md += `- **${phase}:** ${formatBytes(size)}\n`;
      }
      md += '\n';
    }

    md += '---\n\n';
  }

  return md;
}

/**
 * Save results to JSON file
 * @param {Object} results - Test results
 * @param {string} filepath - Output file path
 */
export function saveResultsJSON(results, filepath) {
  const fs = require('fs');
  const path = require('path');

  // Ensure directory exists
  const dir = path.dirname(filepath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  fs.writeFileSync(filepath, JSON.stringify(results, null, 2));
  console.log(` Results saved to: ${filepath}`);
}
