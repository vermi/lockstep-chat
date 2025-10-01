# Testing Guide for Lockstep Chat

This document describes the comprehensive test suites for Lockstep Chat, an academic implementation of the J-PAKE protocol with end-to-end encrypted messaging.

## Test Suite Overview

The project includes three types of tests:

1. **Unit Tests** (`client/tests/jpake.test.js`) - Cryptographic primitives and protocol logic
2. **Integration Tests** (`client/tests/integration.test.js`) - Client-server communication and full protocol flows
3. **Security Tests** (`client/tests/security.test.js`) - Attack resistance and security boundary validation

## Prerequisites

- Node.js ≥18 (required for native WebCrypto and ESM support)
- Both `client/` and `server/` dependencies installed

```bash
# Install dependencies if not already done
cd client && npm install
cd ../server && npm install
```

## Running Tests

### Quick Start - All Tests

```bash
# From project root
cd client
npm test
```

### Running Specific Test Suites

```bash
# Unit tests only (cryptographic primitives)
npm test -- tests/jpake.test.js

# Integration tests only (client-server protocol)
npm test -- tests/integration.test.js

# Security tests only (attack scenarios)
npm test -- tests/security.test.js
```

### Watch Mode

```bash
# Auto-run tests on file changes
npm test -- --watch
```

### Verbose Output

```bash
# Show detailed test output
npm test -- --verbose
```

### Coverage Report

```bash
# Generate test coverage report
npm test -- --coverage
```

## Test Suite Details

### 1. Unit Tests (`jpake.test.js`)

**Purpose:** Validates cryptographic correctness and RFC 8236 compliance

**Coverage:**
- ✅ Finite-field mathematics (Group 14 MODP, q-subgroup validation)
- ✅ Password-to-scalar mapping (deterministic, context-bound)
- ✅ Schnorr zero-knowledge proofs (generation and verification)
- ✅ Full J-PAKE protocol flow (Round 1, Round 2, key derivation)
- ✅ Key confirmation mechanism (explicit KC₁/KC₂ exchange)
- ✅ AES-256-GCM AEAD channel (encryption, decryption, AAD binding)
- ✅ Replay protection (IV uniqueness, counter tracking)
- ✅ State machine integrity (sequential round enforcement)
- ✅ RFC 8236 §2.2 compliance (UserID validation in ZKPs)

**Key Tests:**
```javascript
// Cryptographic correctness
- "uses a q-subgroup generator (g^q == 1 mod p, g != 1)"
- "establishes identical session keys for matching passwords"
- "fails explicit key confirmation for mismatched passwords"

// Attack resistance
- "rejects invalid Round 1 proofs"
- "detects transcript/context mismatch at Round 1"
- "enforces out-of-order/replay rejection via counter/AAD"
- "detects IV reuse"

// RFC compliance
- "rejects ZKP when proverID equals verifierID"
- "includes UserID in challenge hash computation"
```

**Runtime:** ~2-5 seconds (no network I/O)

---

### 2. Integration Tests (`integration.test.js`)

**Purpose:** Validates end-to-end protocol execution over Socket.IO

**Coverage:**
- ✅ Room management (join, leave, capacity limits)
- ✅ Participant tracking and notifications
- ✅ Protocol initiation (ready_for_protocol signaling)
- ✅ Role assignment (isInitiator determinism)
- ✅ Full J-PAKE exchange over WebSocket
- ✅ Key confirmation over network
- ✅ Encrypted message delivery
- ✅ Message ordering and bidirectional communication

**Infrastructure:**
- Spawns isolated test server on port 3002
- Creates Socket.IO clients programmatically
- Manages test lifecycle (setup/teardown)
- Implements helper functions for common patterns

**Key Tests:**
```javascript
// Room management
- "allows two clients to join same room"
- "rejects duplicate usernames in same room"
- "rejects third client when room is full"
- "notifies other participant when client joins/leaves"

// Protocol execution
- "server signals ready_for_protocol when both clients join"
- "participants array is sorted consistently"
- "completes full J-PAKE exchange and sends encrypted messages"
- "fails key confirmation with mismatched passwords"

// Message delivery
- "delivers multiple messages in order"
- "handles bidirectional messaging"
```

**Runtime:** ~15-30 seconds (includes server startup, network I/O)

**Note:** Integration tests spawn a dedicated server instance to avoid port conflicts with development servers.

---

### 3. Security Tests (`security.test.js`)

**Purpose:** Validates defensive security controls and attack resistance

**Coverage:**
- ✅ Input validation (injection prevention, size limits)
- ✅ Authorization enforcement (room membership checks)
- ✅ Cryptographic attack resistance (tampered proofs, subgroup attacks)
- ✅ Context binding (cross-room/session attack prevention)
- ✅ Replay and reorder protection
- ✅ AAD tampering detection
- ✅ State machine enforcement (protocol sequencing)
- ✅ RFC 8236 UserID validation

**Attack Scenarios Tested:**

#### Input Validation Attacks
```javascript
- Empty/null room IDs and usernames
- XSS injection attempts (<script> tags)
- Oversized payloads (>50KB limit)
- Length limit violations (room ID >64 chars, username >32 chars)
- Special character injection
```

#### Protocol Authorization Attacks
```javascript
- Sending protocol messages before joining room
- Unauthorized message relay attempts
```

#### Cryptographic Attacks
```javascript
- Tampered ZKP commitments (V value)
- Tampered ZKP responses (r value)
- Subgroup confinement attacks (invalid group elements)
- Cross-room attack via context mismatch
- Cross-session attack via session ID manipulation
- Participant substitution (MITM impersonation)
```

#### Replay/Reorder Attacks
```javascript
- Replayed encrypted messages (IV reuse detection)
- Out-of-order message delivery
- Counter manipulation (AAD tampering)
```

#### State Machine Violations
```javascript
- Round 2 generation before Round 1 completion
- Encryption before key derivation
- Key confirmation before protocol completion
- Non-sequential round processing
```

**Runtime:** ~10-20 seconds (cryptographic operations + network tests)

---

## Test Architecture

### Directory Structure

```
client/
├── tests/
│   ├── setup.mjs              # WebCrypto polyfill for Node.js
│   ├── helpers.js             # Shared test utilities
│   ├── jpake.test.js          # Unit tests
│   ├── integration.test.js    # Integration tests
│   └── security.test.js       # Security tests
├── jest.config.mjs            # Jest ESM configuration
└── package.json               # Test scripts
```

### Shared Test Helpers (`helpers.js`)

```javascript
// Password hashing (room-salted SHA-256)
hashPassword(password, salt) → Uint8Array

// Context string generation (session/room/users binding)
makeContext(sessionId, roomId, alice, bob) → Uint8Array
```

### Common Patterns

#### Creating Test Protocol Instances
```javascript
async function newPair(pwA = "hunter2", pwB = "hunter2") {
  const ctx = makeContext(sessionId, roomId, alice, bob);
  const phA = await hashPassword(pwA, roomId);
  const phB = await hashPassword(pwB, roomId);
  const A = new JPAKEProtocol(phA, ctx, true,  alice, bob);
  const B = new JPAKEProtocol(phB, ctx, false, alice, bob);
  return { A, B };
}
```

#### Creating Test Socket.IO Clients
```javascript
async function createTestClient(roomId, username) {
  const socket = io(SERVER_URL, { transports: ["websocket"] });
  await waitForEvent(socket, "connect");
  socket.emit("join_room", { roomId, username });
  const joinData = await waitForEvent(socket, "room_joined");
  return { socket, joinData };
}
```

#### Waiting for Socket Events
```javascript
function waitForEvent(socket, event, timeout = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout`)), timeout);
    socket.once(event, (data) => {
      clearTimeout(timer);
      resolve(data);
    });
  });
}
```

---

## Test Server Management

Integration and security tests spawn isolated server instances:

- **Integration tests:** Port 3002
- **Security tests:** Port 3003
- **Development server:** Port 3001 (default, not affected)

Server lifecycle:
1. `beforeAll`: Spawn server via `child_process.spawn`
2. Wait 2 seconds for server startup
3. Run all tests
4. `afterAll`: Kill server process

**Note:** Tests use `stdio: "ignore"` to suppress server logs. For debugging, change to `stdio: "inherit"`.

---

## Debugging Failed Tests

### Common Issues

#### 1. Server Startup Timeout
```
Error: Server failed to start
```
**Solution:** Increase timeout in `beforeAll` or check port availability
```javascript
beforeAll(async () => { /* ... */ }, 15000); // Increase from 10000
```

#### 2. WebCrypto Not Available
```
ReferenceError: crypto is not defined
```
**Solution:** Ensure Node.js ≥18 and `tests/setup.mjs` is loaded
```javascript
// jest.config.mjs
setupFiles: ["<rootDir>/tests/setup.mjs"]
```

#### 3. ESM Import Errors
```
SyntaxError: Cannot use import statement outside a module
```
**Solution:** Verify `"type": "module"` in `package.json`

#### 4. Test Timeouts (Integration/Security)
```
Timeout - Async callback was not invoked within the 5000 ms timeout
```
**Solution:** Increase test timeout for network-bound tests
```javascript
test("slow test", async () => { /* ... */ }, 15000); // 15 second timeout
```

### Debugging Tips

1. **Enable server logs:**
   ```javascript
   serverProcess = spawn("node", ["server.js"], {
     cwd: "../server",
     env: { ...process.env, PORT: SERVER_PORT },
     stdio: "inherit" // Shows server output
   });
   ```

2. **Add console logs in protocol:**
   ```javascript
   const r1A = await A.generateRound1();
   console.log("Round 1 A:", r1A);
   ```

3. **Test single file:**
   ```bash
   npm test -- tests/security.test.js --verbose
   ```

4. **Run single test:**
   ```bash
   npm test -- -t "rejects tampered Round 1 ZKP"
   ```

---

## Test Coverage Goals

| Component | Target Coverage | Current Status |
|-----------|----------------|----------------|
| J-PAKE Protocol | ≥95% | ✅ Achieved |
| Server Relay Logic | ≥90% | ✅ Achieved |
| Input Validation | 100% | ✅ Achieved |
| Security Controls | ≥95% | ✅ Achieved |

**Critical Paths (Must be 100% covered):**
- ZKP generation and verification
- Key derivation (HKDF)
- AEAD encryption/decryption
- Input sanitization
- Authorization checks

---

## Continuous Integration

### Recommended CI Configuration

```yaml
# .github/workflows/test.yml
name: Test Suite
on: [push, pull_request]
jobs:
  test:
    runs-on: ubuntu-latest
    strategy:
      matrix:
        node-version: [18.x, 20.x]
    steps:
      - uses: actions/checkout@v3
      - uses: actions/setup-node@v3
        with:
          node-version: ${{ matrix.node-version }}
      - name: Install dependencies
        run: |
          cd client && npm install
          cd ../server && npm install
      - name: Run unit tests
        run: cd client && npm test -- tests/jpake.test.js
      - name: Run integration tests
        run: cd client && npm test -- tests/integration.test.js
      - name: Run security tests
        run: cd client && npm test -- tests/security.test.js
      - name: Generate coverage
        run: cd client && npm test -- --coverage
```

---

## Security Testing Best Practices

### What These Tests Cover

✅ **Input validation** - All user inputs sanitized
✅ **Authorization** - Room membership enforced
✅ **Cryptographic correctness** - RFC 8236 compliance
✅ **Attack resistance** - MITM, replay, tampering
✅ **Protocol sequencing** - State machine integrity
✅ **Context binding** - Cross-session/room isolation

### What These Tests Do NOT Cover

❌ **Performance/load testing** - Not stress-tested
❌ **Network resilience** - Connection drops, latency
❌ **Browser compatibility** - Only tested in Node.js
❌ **UI/UX testing** - No React component tests
❌ **Timing attacks** - Constant-time not validated
❌ **Production deployment** - HTTPS/WSS not tested

### Additional Testing Recommendations

For production deployment, add:

1. **Load Testing:** Apache JMeter, Artillery.io
2. **Penetration Testing:** OWASP ZAP, Burp Suite
3. **Timing Analysis:** Constant-time validation for crypto ops
4. **Browser Testing:** Selenium, Playwright for cross-browser
5. **Fuzz Testing:** Random input generation for edge cases

---

## Academic Context

This test suite demonstrates **defensive security engineering** principles for CYBS 5041:

1. **Defense in Depth:** Multiple validation layers (input → protocol → crypto)
2. **Fail-Safe Defaults:** Reject invalid states explicitly
3. **Complete Mediation:** Every operation checks authorization
4. **Least Privilege:** Server has zero knowledge of keys/plaintext
5. **Separation of Concerns:** Clear boundaries between relay and crypto logic

**Educational Value:**
- Shows how to test cryptographic protocols systematically
- Demonstrates attack scenarios and mitigations
- Provides reusable patterns for secure system testing
- Validates RFC compliance programmatically

---

## Contributing

When adding new features:

1. **Write tests first** (TDD approach)
2. **Cover attack scenarios** (think like an adversary)
3. **Test state transitions** (invalid sequences should fail)
4. **Validate edge cases** (empty inputs, max sizes, null values)
5. **Update this document** (explain new test categories)

### Test Naming Convention

```javascript
// Good: Describes behavior and expected outcome
test("rejects tampered Round 1 ZKP commitment (V value)", ...)

// Bad: Vague or implementation-focused
test("test round 1", ...)
```

### Assertion Best Practices

```javascript
// Good: Specific error message patterns
await expect(fn()).rejects.toThrow(/R1 ZKP1 fail/i);

// Good: Explicit value checks
expect(verifyResult).toBe(false);

// Avoid: Truthy checks for booleans
expect(verifyResult).toBeFalsy(); // Less clear
```

---

## Troubleshooting

### Port Already in Use

If tests fail with `EADDRINUSE`:

```bash
# Find and kill process on port 3002
lsof -ti:3002 | xargs kill -9

# Or use different test ports in test files
const SERVER_PORT = 3004; // Change in both integration.test.js and security.test.js
```

### Module Resolution Errors

If Jest can't find modules:

```bash
# Clear Jest cache
npm test -- --clearCache

# Reinstall dependencies
rm -rf node_modules package-lock.json
npm install
```

### Flaky Integration Tests

If tests occasionally fail due to timing:

1. Increase timeouts in `waitForEvent` calls
2. Add delays between rapid socket emissions
3. Ensure server is fully started (increase `beforeAll` timeout)

---

## Quick Reference

```bash
# Run all tests
npm test

# Run specific suite
npm test -- tests/jpake.test.js
npm test -- tests/integration.test.js
npm test -- tests/security.test.js

# Run specific test
npm test -- -t "rejects tampered"

# Watch mode
npm test -- --watch

# Coverage
npm test -- --coverage

# Verbose
npm test -- --verbose

# Debug single file
node --inspect-brk node_modules/.bin/jest tests/jpake.test.js
```

---

## References

- [RFC 8236: J-PAKE](https://www.rfc-editor.org/rfc/rfc8236.html)
- [RFC 3526: MODP Groups](https://www.rfc-editor.org/rfc/rfc3526.html)
- [Jest Documentation](https://jestjs.io/)
- [Socket.IO Testing Guide](https://socket.io/docs/v4/testing/)
- [OWASP Secure Coding Practices](https://owasp.org/www-project-secure-coding-practices-quick-reference-guide/)

---

**Version:** 1.0
**Last Updated:** 2025-10-01
**Maintained By:** CYBS 5041 Project Team
