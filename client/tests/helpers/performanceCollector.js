/**
 * Performance Measurement Utilities for J-PAKE Protocol Testing
 *
 * Provides browser-side performance collection utilities that can be
 * injected into page context via Playwright's page.evaluate().
 *
 * These utilities measure:
 * - High-resolution timing via performance.mark/measure
 * - Operation counts (exponentiations, etc.)
 * - Message sizes
 * - Memory usage (where available)
 */

/**
 * Create a performance collector in browser context.
 * This object will be available as window.perfCollector.
 *
 * @returns {Object} Performance collector with measurement methods
 */
export function createPerformanceCollector() {
  return {
    measurements: {},
    counters: {},
    startTimes: {},

    /**
     * Start timing an operation
     * @param {string} name - Operation name
     */
    startTimer(name) {
      this.startTimes[name] = performance.now();
      performance.mark(`${name}-start`);
    },

    /**
     * Stop timing an operation and record duration
     * @param {string} name - Operation name
     * @returns {number} Duration in milliseconds
     */
    stopTimer(name) {
      const endTime = performance.now();
      performance.mark(`${name}-end`);

      try {
        performance.measure(name, `${name}-start`, `${name}-end`);
        const measure = performance.getEntriesByName(name, 'measure')[0];
        const duration = measure ? measure.duration : (endTime - this.startTimes[name]);

        if (!this.measurements[name]) {
          this.measurements[name] = [];
        }
        this.measurements[name].push(duration);

        return duration;
      } catch (e) {
        // Fallback if performance.measure fails
        const duration = endTime - this.startTimes[name];
        if (!this.measurements[name]) {
          this.measurements[name] = [];
        }
        this.measurements[name].push(duration);
        return duration;
      }
    },

    /**
     * Increment a counter
     * @param {string} name - Counter name
     * @param {number} amount - Amount to increment (default: 1)
     */
    incrementCounter(name, amount = 1) {
      if (!this.counters[name]) {
        this.counters[name] = 0;
      }
      this.counters[name] += amount;
    },

    /**
     * Reset a counter
     * @param {string} name - Counter name
     */
    resetCounter(name) {
      this.counters[name] = 0;
    },

    /**
     * Get current counter value
     * @param {string} name - Counter name
     * @returns {number} Counter value
     */
    getCounter(name) {
      return this.counters[name] || 0;
    },

    /**
     * Record a measurement directly
     * @param {string} name - Measurement name
     * @param {number} value - Value to record
     */
    recordMeasurement(name, value) {
      if (!this.measurements[name]) {
        this.measurements[name] = [];
      }
      this.measurements[name].push(value);
    },

    /**
     * Get memory usage (if available)
     * @returns {Object|null} Memory info or null
     */
    getMemoryUsage() {
      if (performance.memory) {
        return {
          usedJSHeapSize: performance.memory.usedJSHeapSize,
          totalJSHeapSize: performance.memory.totalJSHeapSize,
          jsHeapSizeLimit: performance.memory.jsHeapSizeLimit,
        };
      }
      return null;
    },

    /**
     * Get all measurements
     * @returns {Object} All recorded measurements
     */
    getMeasurements() {
      return {
        timings: this.measurements,
        counters: this.counters,
        memory: this.getMemoryUsage(),
      };
    },

    /**
     * Clear all measurements
     */
    clear() {
      this.measurements = {};
      this.counters = {};
      this.startTimes = {};
      performance.clearMarks();
      performance.clearMeasures();
    },
  };
}

/**
 * Inject performance collector into page context.
 * Call this in Playwright tests via page.evaluate().
 *
 * Usage in test:
 *   await page.evaluate(injectPerformanceCollector);
 *   await page.evaluate(() => {
 *     window.perfCollector.startTimer('my-operation');
 *     // ... do work ...
 *     window.perfCollector.stopTimer('my-operation');
 *   });
 */
export function injectPerformanceCollector() {
  window.perfCollector = {
    measurements: {},
    counters: {},
    startTimes: {},

    startTimer(name) {
      this.startTimes[name] = performance.now();
      performance.mark(`${name}-start`);
    },

    stopTimer(name) {
      const endTime = performance.now();
      performance.mark(`${name}-end`);

      try {
        performance.measure(name, `${name}-start`, `${name}-end`);
        const measure = performance.getEntriesByName(name, 'measure')[0];
        const duration = measure ? measure.duration : (endTime - this.startTimes[name]);

        if (!this.measurements[name]) {
          this.measurements[name] = [];
        }
        this.measurements[name].push(duration);

        return duration;
      } catch (e) {
        const duration = endTime - this.startTimes[name];
        if (!this.measurements[name]) {
          this.measurements[name] = [];
        }
        this.measurements[name].push(duration);
        return duration;
      }
    },

    incrementCounter(name, amount = 1) {
      if (!this.counters[name]) {
        this.counters[name] = 0;
      }
      this.counters[name] += amount;
    },

    resetCounter(name) {
      this.counters[name] = 0;
    },

    getCounter(name) {
      return this.counters[name] || 0;
    },

    recordMeasurement(name, value) {
      if (!this.measurements[name]) {
        this.measurements[name] = [];
      }
      this.measurements[name].push(value);
    },

    getMemoryUsage() {
      if (performance.memory) {
        return {
          usedJSHeapSize: performance.memory.usedJSHeapSize,
          totalJSHeapSize: performance.memory.totalJSHeapSize,
          jsHeapSizeLimit: performance.memory.jsHeapSizeLimit,
        };
      }
      return null;
    },

    getMeasurements() {
      return {
        timings: this.measurements,
        counters: this.counters,
        memory: this.getMemoryUsage(),
      };
    },

    clear() {
      this.measurements = {};
      this.counters = {};
      this.startTimes = {};
      performance.clearMarks();
      performance.clearMeasures();
    },
  };
}
