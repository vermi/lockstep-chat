/**
 * Statistical Utilities for Performance Analysis
 *
 * Calculates descriptive statistics for performance measurements:
 * - Mean, median, standard deviation
 * - Percentiles (p50, p95, p99)
 * - Min, max, range
 */

/**
 * Calculate mean (average) of an array of numbers
 * @param {number[]} values - Array of numeric values
 * @returns {number} Mean value
 */
export function mean(values) {
  if (!values || values.length === 0) return 0;
  const sum = values.reduce((acc, val) => acc + val, 0);
  return sum / values.length;
}

/**
 * Calculate median (50th percentile) of an array of numbers
 * @param {number[]} values - Array of numeric values
 * @returns {number} Median value
 */
export function median(values) {
  if (!values || values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);

  if (sorted.length % 2 === 0) {
    return (sorted[mid - 1] + sorted[mid]) / 2;
  }
  return sorted[mid];
}

/**
 * Calculate standard deviation
 * @param {number[]} values - Array of numeric values
 * @returns {number} Standard deviation
 */
export function stdDev(values) {
  if (!values || values.length === 0) return 0;
  const avg = mean(values);
  const squareDiffs = values.map(value => Math.pow(value - avg, 2));
  const avgSquareDiff = mean(squareDiffs);
  return Math.sqrt(avgSquareDiff);
}

/**
 * Calculate percentile
 * @param {number[]} values - Array of numeric values
 * @param {number} percentile - Percentile to calculate (0-100)
 * @returns {number} Percentile value
 */
export function percentile(values, percentile) {
  if (!values || values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = (percentile / 100) * (sorted.length - 1);
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  const weight = index % 1;

  if (lower === upper) {
    return sorted[lower];
  }
  return sorted[lower] * (1 - weight) + sorted[upper] * weight;
}

/**
 * Calculate comprehensive statistics for a dataset
 * @param {number[]} values - Array of numeric values
 * @returns {Object} Statistics object with multiple metrics
 */
export function calculateStats(values) {
  if (!values || values.length === 0) {
    return {
      count: 0,
      min: 0,
      max: 0,
      mean: 0,
      median: 0,
      stdDev: 0,
      p50: 0,
      p95: 0,
      p99: 0,
    };
  }

  const sorted = [...values].sort((a, b) => a - b);

  return {
    count: values.length,
    min: sorted[0],
    max: sorted[sorted.length - 1],
    mean: mean(values),
    median: median(values),
    stdDev: stdDev(values),
    p50: percentile(values, 50),
    p95: percentile(values, 95),
    p99: percentile(values, 99),
  };
}

/**
 * Format a duration in milliseconds to a human-readable string
 * @param {number} ms - Duration in milliseconds
 * @returns {string} Formatted duration
 */
export function formatDuration(ms) {
  if (ms < 1) {
    return `${(ms * 1000).toFixed(2)}μs`;
  } else if (ms < 1000) {
    return `${ms.toFixed(2)}ms`;
  } else {
    return `${(ms / 1000).toFixed(2)}s`;
  }
}

/**
 * Format bytes to human-readable size
 * @param {number} bytes - Size in bytes
 * @returns {string} Formatted size
 */
export function formatBytes(bytes) {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${(bytes / Math.pow(k, i)).toFixed(2)} ${sizes[i]}`;
}

/**
 * Calculate performance comparison between two measurements
 * @param {number} baseline - Baseline measurement
 * @param {number} comparison - Comparison measurement
 * @returns {Object} Comparison result with percentage difference
 */
export function comparePerformance(baseline, comparison) {
  const diff = comparison - baseline;
  const percentDiff = ((diff / baseline) * 100).toFixed(1);
  const faster = diff < 0;

  return {
    diff,
    percentDiff: Math.abs(percentDiff),
    faster,
    description: faster
      ? `${Math.abs(percentDiff)}% faster`
      : `${percentDiff}% slower`,
  };
}

/**
 * Aggregate measurements from multiple runs
 * @param {Object} measurements - Object with measurement arrays
 * @returns {Object} Aggregated statistics for each measurement
 */
export function aggregateMeasurements(measurements) {
  const aggregated = {};

  for (const [name, values] of Object.entries(measurements)) {
    if (Array.isArray(values) && values.length > 0) {
      aggregated[name] = calculateStats(values);
    }
  }

  return aggregated;
}

/**
 * Compare two sets of measurements (e.g., between browsers)
 * @param {Object} baselineStats - Baseline statistics
 * @param {Object} comparisonStats - Comparison statistics
 * @returns {Object} Comparison results
 */
export function compareMeasurements(baselineStats, comparisonStats) {
  const comparison = {};

  for (const [name, baselineStat] of Object.entries(baselineStats)) {
    if (comparisonStats[name]) {
      comparison[name] = {
        baseline: baselineStat,
        comparison: comparisonStats[name],
        performance: comparePerformance(
          baselineStat.mean,
          comparisonStats[name].mean
        ),
      };
    }
  }

  return comparison;
}
