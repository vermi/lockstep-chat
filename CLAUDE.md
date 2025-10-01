# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Lockstep Chat is an **academic cryptography implementation** demonstrating J-PAKE (Password Authenticated Key Exchange by Juggling) protocol per RFC 8236. This is a secure, end-to-end encrypted messaging application built for CYBS 5041: Applied Cryptography at New Mexico Tech.

**Core Security Features:**
- J-PAKE protocol with Schnorr zero-knowledge proofs
- AES-256-GCM authenticated encryption with AAD binding
- HKDF-based key separation (encKey, macKey, key-confirmation key k')
- Immediate password hashing (SHA-256, room-salted)
- Transcript/context binding to prevent MITM
- Perfect forward secrecy with ephemeral keys

## Development Commands

### Quick Start
```bash
# Run entire application (starts both server and client)
./start.sh          # macOS/Linux
start.bat           # Windows
node start.js       # Cross-platform
```

### Server (Node.js/Express/Socket.IO)
```bash
cd server
npm install         # Install dependencies
npm start           # Production mode (port 3001)
npm run dev         # Development mode with nodemon
```

### Client (React/CRACO)
```bash
cd client
npm install         # Install dependencies
npm start           # Development mode (port 3000)
npm run build       # Production build
npm test            # Run Jest test suite
npm test -- --watch # Watch mode
npm test -- tests/jpake.test.js  # Run single test file
```

## Architecture

### High-Level Structure

```
┌─────────────────┐         ┌──────────────┐         ┌─────────────────┐
│   Client A      │◄───────►│   Server     │◄───────►│   Client B      │
│   (React SPA)   │ Socket  │  (Relay)     │ Socket  │   (React SPA)   │
│   - J-PAKE      │   .IO   │  - No crypto │   .IO   │   - J-PAKE      │
│   - AES-GCM     │         │  - No keys   │         │   - AES-GCM     │
└─────────────────┘         └──────────────┘         └─────────────────┘
         │                                                     │
         └──────────────── E2E Encrypted Channel ─────────────┘
                      (Server cannot decrypt messages)
```

**Key Principle:** Server is a **zero-knowledge relay**. It has no access to passwords, session keys, or message plaintext. All cryptography happens client-side.

### Protocol Flow

1. **Room Join**: Both parties join same room with identical password
2. **Role Assignment**: Server assigns deterministic roles (Alice/Bob) based on sorted usernames
3. **J-PAKE Round 1**: Exchange g₁, g₂ with Schnorr proofs (validates x₁, x₂)
4. **J-PAKE Round 2**: Ordered exchange - Alice sends A first, Bob sends B after receiving A
5. **Key Derivation**: Both compute shared secret K, derive encKey/macKey via HKDF(SHA-256)
6. **Key Confirmation**: Explicit KC₁/KC₂ exchange using HMAC(k', transcript)
7. **Secure Messaging**: AES-256-GCM with AAD = contextBytes || counter, replay protection enforced

### Cryptographic Implementation

**File:** `client/src/jpake.js` - JPAKEProtocol class
- RFC 3526 Group 14 (2048-bit MODP, safe prime p, generator g = 2² mod p)
- Password → scalar mapping: `s ∈ [1, q-1]` via HKDF, never 0 mod q
- Schnorr NIZK proofs bind: p, q, g, value, commitment V, session context, transcript hash, label
- HKDF salt = H(transcript), info = "lockstep/v1:enc|mac" (512 bits) or "lockstep/v1:kc"
- AES-GCM IV: 12 bytes (4 random prefix + 8-byte counter), reuse guarded
- AAD binds contextBytes (sessionId|room|users) and message counter
- State machine strictly enforces: init → round1_generated → round1_processed → round2_generated → round2_processed → keys_calculated

**Key Security Invariants:**
- Passwords never stored in plaintext (immediately SHA-256 hashed with room salt)
- Transcript ordering is canonical (sorted ZKP data, deterministic Round 2)
- IV reuse prevented (random prefix + counter, explicit checks)
- Replay attacks blocked (counter tracking, out-of-order rejection)
- Memory cleared after use (secureClear on Uint8Arrays)

### Component Organization

**Client Structure:**
```
client/src/
  App.js              # Main React component, socket event handlers, UI state
  jpake.js            # JPAKEProtocol class (all cryptography)
  components/
    SecurityTooltip.js  # Security details modal
  utils/
    crypto.js         # hashPassword, calculateMessageSize
    time.js           # getRelativeTime
    validation.js     # validateRoomId, validateUsername
  tests/
    jpake.test.js         # Unit tests (math, ZKPs, AEAD, state machine)
    integration.test.js   # Integration tests (client-server protocol flows)
    security.test.js      # Security tests (attack resistance, input validation)
    helpers.js            # Test utilities
    setup.mjs             # WebCrypto shim for Node/Jest
```

**Server Structure:**
```
server/
  server.js           # Express + Socket.IO relay, room management, validation
```

### WebSocket Event Flow

**Client → Server:**
- `join_room` → Server validates, assigns role (isInitiator based on join order)
- `jpake_round1`, `jpake_round2` → Relayed to peer (server never inspects crypto data)
- `kc1`, `kc2` → Key confirmation tags relayed
- `secure_message` → Encrypted message + counter relayed

**Server → Client:**
- `ready_for_protocol` → Signals both parties present, provides `{isInitiator, sessionId, participants (sorted)}`
- `jpake_round1`, `jpake_round2`, `kc1`, `kc2`, `secure_message` → Relayed from peer

**Critical:** Server enforces max 2 participants per room, validates message sizes (50KB limit), sanitizes inputs, but **never** decrypts or inspects cryptographic payloads.

## Testing

**See [TESTING.md](TESTING.md) for comprehensive testing guide.**

The project includes three test suites:

### 1. Unit Tests (`client/tests/jpake.test.js`)
Validates cryptographic correctness and RFC 8236 compliance:
- Group math (MODP Group 14, q-subgroup validation)
- Password-to-scalar mapping (deterministic, context-bound)
- Schnorr zero-knowledge proofs
- Full J-PAKE protocol flow (Round 1, Round 2, key derivation)
- Key confirmation mechanism
- AES-256-GCM AEAD channel (IV uniqueness, AAD binding)
- Replay/reorder protection
- State machine integrity
- RFC 8236 UserID validation

### 2. Integration Tests (`client/tests/integration.test.js`)
Validates end-to-end protocol execution over Socket.IO:
- Room management (join, leave, capacity limits, notifications)
- Protocol initiation (ready_for_protocol signaling, role assignment)
- Full J-PAKE exchange over WebSocket
- Key confirmation over network
- Encrypted message delivery (ordering, bidirectional)
- Password mismatch detection

### 3. Security Tests (`client/tests/security.test.js`)
Validates defensive security controls and attack resistance:
- Input validation (injection prevention, size limits, sanitization)
- Authorization enforcement (room membership checks)
- Cryptographic attack resistance (tampered proofs, subgroup attacks)
- Context binding (cross-room/session attack prevention)
- Replay and reorder protection
- AAD tampering detection
- State machine enforcement
- RFC 8236 UserID validation in attacks

**Requirements:**
- Node.js ≥18 (for native ESM + WebCrypto)
- Tests run inside `client/` directory
- ESM mode: `"type": "module"` in `package.json`, `jest.config.mjs`

**Quick Test Commands:**
```bash
cd client
npm test                  # All test suites
npm run test:unit         # Unit tests only
npm run test:integration  # Integration tests only
npm run test:security     # Security tests only
npm run test:watch        # Watch mode
npm run test:coverage     # Coverage report
```

**Debugging Tips:**
- If WebCrypto undefined: Ensure `tests/setup.mjs` runs and Node ≥18
- If "Cannot use import outside module": Check `"type": "module"` in `package.json`
- Tests use `@jest/globals` imports (`describe`, `test`, `expect`)
- Integration/security tests spawn isolated servers (ports 3002/3003)

## Code Style & Conventions

**JavaScript:**
- ES6+ syntax (arrow functions, destructuring, async/await)
- Functional React components with hooks
- Comprehensive JSDoc on exported functions
- Inline comments for cryptographic operations (explain **why**, not just **what**)

**Cryptographic Code:**
- Always clear sensitive data: `secureClear(passwordHash)`, `secureClear(encKey)`
- Document security properties in comments (e.g., "binds transcript to prevent replay")
- Use canonical orderings for transcript binding (sorted usernames, sorted ZKP data)
- Validate all inputs before cryptographic operations

**Error Handling:**
- Validate inputs on both client and server
- Provide user-friendly error messages (hide implementation details)
- Log security-relevant events with structured logging (server uses custom `log()`)

## Security Considerations

**When Modifying Cryptographic Code:**
1. **Never** change protocol flow without updating transcript binding
2. **Never** reuse IVs (check counter increments, random prefix used)
3. **Never** skip ZKP verification (proofs are not optional)
4. **Always** bind session context to keys/proofs (use contextBytes consistently)
5. **Always** clear sensitive data from memory after use

**Academic Context:**
This is an educational implementation. For production:
- Add rate limiting (prevent online dictionary attacks)
- Implement HTTPS/WSS (TLS required)
- Consider Argon2 for password hashing (current SHA-256 is fast, educational)
- Add CSRF protection
- Implement comprehensive audit logging
- Professional cryptographic review required

## Build & Deployment

**Development:**
- CRACO config (`client/craco.config.js`) adds Node.js polyfills for browser (path, etc.)
- Server runs on `:3001`, client dev server on `:3000`
- CORS configured for localhost during development

**Production:**
- Client: Static React build (`npm run build` in `client/`)
- Server: Node.js process (`npm start` in `server/`)
- Environment variable `CLIENT_ORIGINS` (comma-separated) for CORS whitelist
- Server uses Helmet for security headers

## Common Development Tasks

**Adding New Socket Events:**
1. Define event handler in `client/src/App.js` (useEffect with socket listeners)
2. Add relay logic in `server/server.js` (validate, log, relay)
3. Update both sides with matching event names
4. Add input validation (size limits, sanitization)

**Modifying Cryptography:**
1. **Read RFC 8236 first** - protocol is subtle, deviations break security
2. Update `client/src/jpake.js` JPAKEProtocol class
3. **Always** add corresponding tests to `client/tests/jpake.test.js`
4. Update transcript binding if changing message formats
5. Verify state machine transitions still enforce correct ordering

**UI Changes:**
1. React components in `client/src/App.js` or `client/src/components/`
2. Styles in `client/src/App.css` (CSS variables for theming)
3. Theme system uses `data-theme` attribute on `<html>`
4. Icons from `react-icons/fa`

## Key Files Reference

| File | Purpose | Notes |
|------|---------|-------|
| `client/src/jpake.js` | J-PAKE protocol, all crypto | RFC 8236 implementation, state machine |
| `client/src/App.js` | React UI, socket handlers | Main application logic |
| `server/server.js` | Socket.IO relay, room mgmt | Zero-knowledge relay, no crypto |
| `client/tests/jpake.test.js` | Protocol test suite | Math, ZKPs, AEAD, state machine |
| `start.sh` / `start.js` | Startup scripts | Auto-install deps, start both services |

## Dependencies

**Client:**
- React 19, Socket.IO Client 4.8, React Icons 5.5
- argon2-wasm (future password hardening)
- CRACO (Webpack config override)
- Jest 27 (testing)

**Server:**
- Express 4.18, Socket.IO 4.6
- Helmet 7.1 (security headers)
- CORS 2.8

**Both require Node.js ≥18** for WebCrypto and ESM support.

## Troubleshooting

**"Module not found" errors:**
- Run `npm install` in both `client/` and `server/`
- Check `client/craco.config.js` for browser polyfills

**Socket connection failures:**
- Verify server running on `:3001`
- Check CORS configuration in `server/server.js`
- CLIENT_ORIGINS environment variable must include client URL

**Cryptographic errors:**
- Check browser console for detailed error messages
- Verify both parties using **identical** password (case-sensitive)
- Ensure usernames are different (protocol requires distinct parties)
- Check state machine logs (protocol must complete sequentially)

**Test failures:**
- Ensure Node.js ≥18 (WebCrypto required)
- Check `"type": "module"` in `client/package.json`
- Verify `tests/setup.mjs` is loaded (setupFiles in jest.config.mjs)
