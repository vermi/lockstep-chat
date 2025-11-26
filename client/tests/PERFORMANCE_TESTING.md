# J-PAKE Performance Testing Guide

This document describes the performance testing infrastructure for the Lockstep Chat J-PAKE implementation.

## Overview

The performance tests measure cryptographic operation timing, protocol flow latency, and cross-browser performance characteristics as specified in the project proposal. Tests use Playwright to automate browser interactions and collect high-resolution timing data.

## What We Measure

### Core Metrics (from Proposal)

1. **Handshake Latency** - Total time for complete J-PAKE protocol execution
2. **Proof Generation/Verification Time** - Schnorr NIZK performance
3. **Message Sizes** - Protocol overhead in all phases
4. **Exponentiation Count** - Validation against RFC 8236 estimate (14 per party)

### Additional Metrics

5. **Per-Phase Timing** - Round 1, Round 2, Key Confirmation breakdown
6. **Password-to-Scalar Mapping** - HKDF performance
7. **Key Derivation** - Session key calculation
8. **Cryptographic Primitives** - AES-GCM, HMAC, SHA-256
9. **Memory Usage** - Heap utilization during protocol
10. **Cross-Browser Comparison** - Chromium vs Firefox vs WebKit

## Test Structure

```
client/tests/
├── performance.playwright.js              # Main performance test (template)
├── performance-handshake.playwright.js    # Full handshake with two clients
├── helpers/
│   ├── performanceCollector.js            # Browser-side timing utilities
│   ├── statistics.js                       # Statistical analysis (mean, p95, etc.)
│   └── reporter.js                         # Report generation
└── results/                                 # Output directory (gitignored)
    ├── performance-TIMESTAMP.json
    ├── performance-TIMESTAMP.md
    └── playwright-report/
```

## Prerequisites

### 1. Install Dependencies

```bash
cd client
npm install
npx playwright install  # Downloads browser binaries
```

### 2. Start Services

The performance tests require both the server and client to be running:

**Terminal 1 - Start Server:**
```bash
cd server
npm install
npm start
# Server runs on http://localhost:3001
```

**Terminal 2 - Start Client:**
```bash
cd client
npm install
npm start
# Client runs on http://localhost:3000
```

**Terminal 3 - Run Performance Tests:**
```bash
cd client
npm run test:perf
```

## Running Tests

### All Browsers (Chromium, Firefox, WebKit)

```bash
npm run test:perf
```

### Individual Browsers

```bash
npm run test:perf:chromium   # Chromium (Chrome/Edge)
npm run test:perf:firefox    # Firefox
npm run test:perf:webkit     # WebKit (Safari engine)
```

### Mobile Emulation

```bash
npm run test:perf:mobile     # iPhone 13 Pro, Pixel 5 emulation
```

**Note:** Mobile tests use device emulation, not real hardware. Results may differ from actual iOS/Android devices due to:
- CPU performance differences
- Thermal throttling on real devices
- JavaScript engine variations (especially iOS Safari vs WebKit)

### Headed Mode (Visual Browser)

```bash
npm run test:perf:headed     # See browser UI during tests
```

## Test Output

### Console Output

```
🧪 Testing full J-PAKE handshake on chromium...

✅ Handshake completed in 1245ms (wall clock)

👤 ALICE (chromium):
   Total handshake: 1.23s
   Exponentiations: 14
   Round 1 gen: 215.45ms
   Round 2 gen: 187.32ms

👤 BOB (chromium):
   Total handshake: 1.21s
   Exponentiations: 14
   Round 1 gen: 218.67ms
   Round 2 gen: 189.11ms

📖 RFC 8236 Compliance:
   Expected: 14 exponentiations per party
   Alice: 14 (✅)
   Bob: 14 (✅)
```

### Generated Files

After tests complete, results are saved to `tests/results/`:

- **JSON** - Machine-readable raw data
- **Markdown** - Human-readable report
- **HTML** - Playwright's built-in HTML report

```bash
# View HTML report
npx playwright show-report tests/results/playwright-report
```

## Interpreting Results

### Handshake Latency

**Expected Performance (Desktop):**
- Chromium: < 1500ms
- Firefox: < 2000ms (typically 20-35% slower than Chromium)
- WebKit: < 1800ms (typically 10-15% slower than Chromium)

**Mobile Emulation:**
- iPhone 13 Pro: < 3000ms
- Pixel 5: < 2500ms

### Exponentiation Count

**RFC 8236 Specification:** 14 exponentiations per party

Protocol breakdown:
- Round 1 generation: 4 exponentiations (X₁, X₂ + 2 proofs)
- Round 1 verification: 4 exponentiations (peer's proofs)
- Round 2 generation: 3 exponentiations (A/B + proof)
- Round 2 verification: 2 exponentiations (peer's proof)
- Key derivation: 1 exponentiation

**Total:** 14 per party ✓

Any deviation from 14 indicates:
- Implementation error
- Missing/extra proof steps
- Incorrect instrumentation

### Cross-Browser Differences

Performance variations are expected due to:

1. **JavaScript Engine**
   - V8 (Chromium) - Fastest BigInt arithmetic
   - SpiderMonkey (Firefox) - Typically 20-35% slower
   - JavaScriptCore (WebKit) - Middle ground

2. **WebCrypto Implementation**
   - AES-GCM, SHA-256, HKDF performance varies
   - Firefox often slower for HKDF operations

3. **Memory Management**
   - GC behavior affects peak timing measurements
   - Firefox typically uses more memory

## Instrumentation Details

### Performance Collector

The `performanceCollector.js` utility is injected into the browser page context. It provides:

```javascript
// Start timing
window.perfCollector.startTimer('operation_name');

// Stop timing
window.perfCollector.stopTimer('operation_name');

// Count operations
window.perfCollector.incrementCounter('counter_name');

// Get results
const measurements = window.perfCollector.getMeasurements();
```

### Protocol Instrumentation

The handshake test automatically instruments:

- `modPow()` - Counts exponentiations
- `generateRound1()` / `processRound1()` - Round 1 timing
- `generateRound2()` / `processRound2()` - Round 2 timing
- `calculateSessionKey()` - Key derivation timing
- `kcTagKC1U()` / `kcVerifyKC1U()` - Key confirmation timing
- `generateZKP()` / `verifyZKP()` - Schnorr proof timing
- `passwordHashToScalar()` - Password mapping timing

## Troubleshooting

### "Cannot connect to server"

Ensure both server (port 3001) and client (port 3000) are running before starting tests.

### "Handshake did not complete within timeout"

Possible causes:
- Server not running
- Network connectivity issues
- Browser too slow (try increasing timeout in test file)
- Protocol implementation error

### "Exponentiation count mismatch"

If count ≠ 14:
- Check that `modPow()` instrumentation is working
- Verify full protocol completion (not partial)
- Look for implementation changes to protocol

### WebKit Shows Errors

WebKit's JavaScript engine has stricter behavior:
- Ensure proper async/await handling
- Check for BigInt compatibility issues
- Verify Web Crypto API usage

## Caveats and Limitations

### Mobile Testing

**⚠️ Important:** Mobile tests use **device emulation**, not real hardware.

Differences from real devices:
- **CPU Performance:** Desktop CPU is faster than mobile ARM processors
- **Thermal Throttling:** Real devices slow down when hot
- **iOS Safari:** WebKit emulation ≠ actual iOS Safari JavaScript engine
- **Network:** No real cellular network latency

For academic purposes, we document this limitation in the performance report. Real device testing would require:
- Physical devices or cloud services (BrowserStack, etc.)
- Manual test execution or expensive automation
- Outside scope of this project

### Statistical Significance

- Tests run multiple iterations (default: 5)
- Results include mean, median, P95, P99
- Single-threaded execution ensures fairness
- System load affects results (close other apps)

### Browser Version Dependency

Results depend on browser versions:
- Chromium 141.x (Playwright build)
- Firefox 142.x (Playwright build)
- WebKit 26.x (Playwright build)

Performance may vary with different versions.

## Next Steps

### Remaining Implementations

1. **Message Size Measurement** - Capture actual byte sizes of protocol messages
2. **AES-GCM Benchmarks** - Measure encryption/decryption at various sizes (1KB, 10KB, 50KB)
3. **WebSocket Overhead** - Measure network relay latency
4. **BigInt vs Web Crypto** - Comparative performance analysis
5. **Performance Report Generation** - Automated markdown reports with charts

### Running Individual Benchmarks

(To be implemented - see `performance.playwright.js` template)

```bash
# Schnorr proofs only
npm run test:perf -- --grep "Schnorr proof"

# Cryptographic primitives
npm run test:perf -- --grep "cryptographic primitive"

# Memory profiling
npm run test:perf -- --grep "memory"
```

## References

- RFC 8236: J-PAKE Protocol Specification
- RFC 8235: Schnorr NIZKs
- Playwright Documentation: https://playwright.dev
- Project Proposal: `../vermillion-proposal.pdf`

---

**Last Updated:** 2025-10-30
**Test Framework:** Playwright v1.56+
**Node.js Version:** ≥18 (WebCrypto required)
