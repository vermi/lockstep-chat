# Lockstep Chat

A secure, end-to-end encrypted messaging application implementing the J-PAKE (Password Authenticated Key Exchange by Juggling) protocol for cryptographically secure communication without prior key distribution.

## Academic Context

This project was developed as an academic exercise for **CYBS 5041: Applied Cryptography** at New Mexico Institute of Mining and Technology (New Mexico Tech) in Fall 2025. The implementation demonstrates practical application of advanced cryptographic protocols in a real-world context, serving both as a learning tool and a reference implementation for secure password-authenticated key exchange.

### Educational Objectives

- Practical implementation of the J-PAKE protocol (RFC 8236)
- Understanding of zero-knowledge proofs in cryptographic systems
- Experience with end-to-end encryption in distributed systems
- Application of HKDF (SHA-256) for key separation and transcript binding
- Integration of cryptographic primitives with modern web technologies

## Overview

Lockstep Chat demonstrates a practical implementation of the J-PAKE protocol (RFC 8236) in a real-world messaging application. The system ensures that messages are end-to-end encrypted, with the server acting solely as a relay without access to passwords, session keys, or message content.

## Features

- **Password-Authenticated Key Exchange**: Secure key establishment using only a shared password
- **End-to-End Encryption**: Messages encrypted with AES-256-GCM using derived session keys
- **Zero-Knowledge Proofs**: Schnorr proofs prevent man-in-the-middle attacks
- **Perfect Forward Secrecy**: Each session generates unique ephemeral keys
- HKDF-based key separation (enc, mac) and dedicated key-confirmation key (k')
- **Secure Password Handling**: Passwords are immediately hashed and never stored in plaintext
- **Real-time Communication**: WebSocket-based messaging with Socket.IO
- **Modern UI**: Responsive design with light/dark theme support
- **Privacy by Design**: Server has zero knowledge of passwords or message content

## Architecture

### System Components

```
┌──────────────┐         ┌──────────────┐         ┌──────────────┐
│   Client A   │◄────────┤    Server    ├────────►│   Client B   │
│   (React)    │         │  (Node.js)   │         │   (React)    │
└──────────────┘         └──────────────┘         └──────────────┘
       │                                                  │
       │                                                  │
       └───────────── E2E Encrypted Channel ──────────────┘
                    (Established via J-PAKE)
```

### Technology Stack

**Frontend**
- React 18.2.0
- Socket.IO Client 4.6.0
- React Icons 5.3.0
- Web Crypto API
- Modern CSS with CSS Variables

**Backend**
- Node.js
- Express 4.18.2
- Socket.IO 4.6.0
- CORS middleware

## Installation

### Prerequisites

- Node.js (v14 or higher)
- npm (v6 or higher)

### Quick Start

1. Clone the repository:
```bash
git clone https://github.com/vermi/lockstep-chat.git
cd lockstep-chat
```

2. Run the application with a single command:

**macOS/Linux:**
```bash
./start.sh
```

**Windows:**
```batch
start.bat
```

**Cross-platform (Node.js):**
```bash
node start.js
```

The startup script will:
- Check for Node.js installation
- Install dependencies automatically if needed
- Start both server and client
- Open your browser to the application

### Manual Setup

If you prefer to run components separately:

1. Install server dependencies:
```bash
cd server
npm install
```

2. Install client dependencies:
```bash
cd ../client
npm install
```

## Usage

### Starting the Application

#### Using Startup Scripts (Recommended)

Simply run the appropriate startup script for your platform:
- `./start.sh` (macOS/Linux)
- `start.bat` (Windows)
- `node start.js` (Cross-platform)

#### Manual Start

1. Start the server:
```bash
cd server
npm start
```
The server will run on `http://localhost:3001`

2. Start the client (in a new terminal):
```bash
cd client
npm start
```
The client will open at `http://localhost:3000`

### Establishing Secure Communication

1. Open two browser windows at `http://localhost:3000`
2. Enter the following in both windows:
   - **Username**: Unique identifier for each participant
   - **Room ID**: Same room identifier for both participants
   - **Shared Password**: Same password (this is never transmitted)
3. Click "Join Room" in both windows
4. The J-PAKE protocol will automatically establish a secure session
5. Once connected, messages are end-to-end encrypted

## Cryptographic Implementation

### Security Enhancements

This implementation includes several security enhancements beyond the base J-PAKE protocol:

1. **Immediate Password Hashing**: Passwords are hashed with SHA-256 immediately upon entry, using the room ID as salt. The plaintext password is never stored in memory or passed to the J-PAKE protocol.

2. **HKDF-based Key Separation**: From the shared secret K, derive encKey and macKey via HKDF(SHA-256) with salt = H(transcript) and info = "lockstep/v1:enc|mac"; derive a dedicated key-confirmation key k' with info = "lockstep/v1:kc".

3. **Secure Memory Management**: All sensitive data (password hashes, session keys) are explicitly cleared from memory when no longer needed, reducing the risk of memory disclosure attacks.
4. **Transcript/Context Binding**: ZKP challenges and HKDF salts bind the session context and a canonical protocol transcript to prevent mix-and-match or MITM.

### J-PAKE Protocol Flow

The implementation follows RFC 8236 specification:

#### Round 1
1. Each party generates random exponents `x1`, `x2`
2. Computes `g1 = g^x1` and `g2 = g^x2`
3. Generates Schnorr zero-knowledge proofs for `x1` and `x2`
4. Exchanges `g1`, `g2` and proofs

#### Round 2
1. Each party computes a combined generator
2. Derives value `A` or `B` using password-derived scalar `s`
3. Generates zero-knowledge proof for the combined exponent
4. Exchanges computed values and proofs

Note: Round 2 is ordered deterministically to avoid race conditions. Alice sends `A` first; after receiving `A`, Bob sends `B`.

#### Key Derivation
1. Both parties compute the shared secret `K`
2. Derive `encKey` and `macKey` using HKDF(SHA-256) with `salt = H(transcript)` and `info = "lockstep/v1:enc|mac"` (512 bits total)
3. Derive a dedicated key-confirmation key `k'` using HKDF(SHA-256) with `info = "lockstep/v1:kc"`
4. Establish AES-256-GCM using `encKey`; AAD = contextBytes || messageCounter

### Security Parameters

- **Prime Group**: 2048-bit safe prime (RFC 3526 Group 14)
- **Generator**: q-subgroup generator derived from 2 (g = 2^2 mod p), validated
- **Password Hashing**: SHA-256 with room ID as salt (immediate hashing)
- **Password-to-Scalar Mapping**: The password hash is mapped to s via HKDF and reduced to [1, q-1] (never 0 mod q).
- **Key Derivation**: HKDF(SHA-256) for encKey/macKey (`info="lockstep/v1:enc|mac"`) and k' for key confirmation (`info="lockstep/v1:kc"`), salt = transcript hash
- **Encryption**: AES-256-GCM with 96-bit IVs (12 bytes: 4 random + 8 counter), AAD binds session context and counter; replay protection and IV-reuse prevention enforced
- **Zero-Knowledge Proofs**: Schnorr NIZK (RFC 8235) with SHA-256 challenge binding p, q, generator, value, commitment V, session context, transcript hash, and label
- **Memory Security**: Sensitive data (passwords, keys) cleared from memory after use

### Security Properties

1. **Mutual Authentication**: Both parties prove knowledge of the shared password
2. **Forward Secrecy**: Compromise of long-term secrets doesn't affect past sessions
3. **Resistance to Dictionary Attacks**: Online attacks only; offline attacks prevented
4. **No PKI Required**: No certificates or pre-shared keys needed
5. **Memory Protection**: Passwords never stored in plaintext; sensitive data cleared after use
6. **Replay Protection**: Counters and IV-reuse guards prevent message replays and nonce reuse

## API Reference

### WebSocket Events

#### Client → Server

| Event | Payload | Description |
|-------|---------|-------------|
| `join_room` | `{roomId, username}` | Join a room |
| `jpake_round1` | Round 1 data | J-PAKE round 1 exchange |
| `jpake_round2` | Round 2 data | J-PAKE round 2 exchange |
| `kc1` | `{tag}` | Key confirmation (Alice tag) |
| `kc2` | `{tag}` | Key confirmation response (Bob tag) |
| `secure_message` | `{message, ctr}` | Encrypted message with counter |

#### Server → Client

| Event | Payload | Description |
|-------|---------|-------------|
| `room_joined` | Room info | Confirmation of room join |
| `participant_joined` | User info | New participant notification |
| `participant_left` | User info | Participant departure |
| `ready_for_protocol` | `{isInitiator, participantCount, participants, sessionId}` | Signal to start J-PAKE (participants are sorted; initiator is join order) |
| `jpake_round1` | Round 1 data | Relay round 1 from peer |
| `jpake_round2` | Round 2 data | Relay round 2 from peer |
| `kc1` | `{tag}` | Relay key confirmation (Alice tag) |
| `kc2` | `{tag}` | Relay key confirmation (Bob tag) |
| `secure_message` | `{sender, message, ctr}` | Relay encrypted message with counter |

### REST Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/status` | Server status and statistics |
| GET | `/api/rooms` | List active rooms (debugging) |

## Project Structure

```
lockstep-chat/
├── client/                         # React frontend
│   ├── public/
│   │   ├── index.html              # HTML template
│   │   └── favicon.ico             # Application icon
│   ├── src/
│   │   ├── components/             # React components
│   │   │   └── SecurityTooltip.js  # Security details modal
│   │   ├── utils/                  # Utility modules
│   │   │   ├── validation.js       # Input validation
│   │   │   ├── crypto.js           # Cryptographic utilities
│   │   │   └── time.js             # Time formatting
│   │   ├── App.js                  # Main application component
│   │   ├── App.css                 # Styles with theme support
│   │   ├── jpake.js                # J-PAKE protocol implementation
│   │   └── index.js                # React entry point
│   └── package.json                # Client dependencies
├── server/                         # Node.js backend
│   ├── server.js                   # WebSocket relay server
│   └── package.json                # Server dependencies
├── start.sh                        # Startup script (macOS/Linux)
├── start.bat                       # Startup script (Windows)
├── start.js                        # Startup script (Node.js)
├── README.md                       # This file
└── LICENSE                         # MIT License
```

## Testing

This project includes comprehensive test suites validating **cryptographic correctness**, **protocol security**, and **end-to-end integration**. See **[TESTING.md](TESTING.md)** for detailed documentation.

### Test Suites

1. **Unit Tests** (`jpake.test.js`) - Cryptographic primitives, RFC 8236 compliance, state machine
2. **Integration Tests** (`integration.test.js`) - Full client-server protocol flows over Socket.IO
3. **Security Tests** (`security.test.js`) - Attack resistance, input validation, authorization

### Prerequisites

* **Node.js ≥ 18** (for native ESM and WebCrypto)
* From the repo root, tests are run **inside** the `client/` directory

### Quick Start

```bash
cd client/
npm install        # Install dependencies
npm test           # Run all test suites
```

### Running Specific Test Suites

```bash
npm run test:unit         # Unit tests only (~5 seconds)
npm run test:integration  # Integration tests only (~20 seconds)
npm run test:security     # Security tests only (~15 seconds)
npm run test:watch        # Watch mode (auto-rerun on changes)
npm run test:coverage     # Generate coverage report
```

### What's Tested

✅ **Cryptography:** J-PAKE protocol, Schnorr ZKPs, AES-256-GCM, HKDF key derivation
✅ **Security:** Input validation, replay protection, context binding, attack resistance
✅ **Integration:** Room management, protocol signaling, encrypted messaging
✅ **Compliance:** RFC 8236 UserID validation, state machine enforcement

### Project Test Layout

```
client/
  src/
    jpake.js                # JPAKEProtocol class (all cryptography)
  tests/
    jpake.test.js           # Unit tests (cryptographic correctness)
    integration.test.js     # Integration tests (client-server flows)
    security.test.js        # Security tests (attack scenarios)
    helpers.js              # Shared test utilities
    setup.mjs               # WebCrypto shim for Node/Jest
  jest.config.mjs           # Jest ESM configuration
  package.json              # Test scripts
```

For comprehensive testing documentation, attack scenarios, and debugging tips, see **[TESTING.md](TESTING.md)**.

## What the tests cover

### 1) Group Math & Subgroup Checks

* Verifies the generator lies in the **order-q subgroup**: $g^q \equiv 1 \pmod p$ and $g \neq 1$.
* Confirms subgroup membership checks behave as expected.

**Why it matters:** J-PAKE and Schnorr proofs assume a **prime-order subgroup** to avoid cofactor attacks and to make proofs sound.

### 2) Password → Scalar Mapping (HKDF)

* Determinism for the **same password + room**.
* Difference when **room/context** changes.

**Why it matters:** Correctly maps a low-entropy password into a uniform scalar $s \in [1, q-1]$; context binding reduces cross-room reuse risks.

### 3) Round Flows, Proofs, and Key Agreement

* Full **two-round** exchange with Schnorr NIZKs per RFC 8235.
* Both sides independently derive the **same session key** when passwords match.
* **Explicit key confirmation** (KC\_1\_U / KC2) succeeds on match, fails on mismatch.

**Why it matters:** Exercises the exact state machine and ensures active tampering or wrong passwords are detected before data flows.

### 4) Negative Tests: Proofs & Transcript Binding

* Rejects **tampered proofs** in Round 1 and Round 2.
* **Context mismatch** causes Round-1 proof verification to fail (challenge binds context/transcript).

**Why it matters:** Validates non-interactive zero-knowledge proofs are actually checked and that transcript/identity binding prevents replay/reflection.

### 5) AEAD Channel Policy

* **IV uniqueness** (random prefix + counter) and **replay/out-of-order** detection.
* AAD binds **context + counter**; decrypt fails with wrong AAD/counter.
* Detects **IV reuse**.

**Why it matters:** Prevents catastrophic AES-GCM nonce reuse and ensures packets can’t be replayed or reordered undetected.

### 6) State Machine Integrity

* Disallows **Round-2** generation/processing before Round-1 completes.
* Rejects out-of-order API calls (e.g., processing peer messages in the wrong phase).

**Why it matters:** Cryptographic protocols are brittle; strict sequencing avoids subtle attacks and logic bugs.

## Troubleshooting

* **WebCrypto undefined**: The setup file (`tests/setup.mjs`) must run; confirm it’s listed in `setupFiles` and that Node ≥ 18 is used.
* **“Cannot use import statement outside a module”**: Ensure `package.json` in `client/` has `"type": "module"` and that Jest runs with the provided `jest.config.mjs`.
* **Top-level await / dynamic import errors**: Avoid top-level `await import(...)` in runtime modules. The provided setup uses only static imports.

## Security Considerations

### Production Deployment

1. **HTTPS Required**: Always use TLS in production
2. **Password Requirements**: Enforce strong password policies
3. **Rate Limiting**: Implement rate limiting to prevent brute force
4. **Input Validation**: Validate all inputs on both client and server
5. **Content Security Policy**: Implement CSP headers

### Known Limitations

1. **Password Quality**: Security depends on password entropy
2. **Online Attacks**: Vulnerable to online dictionary attacks (mitigated by Argon2)
3. **Side Channels**: JavaScript timing attacks possible
4. **Browser Security**: Relies on browser's crypto implementation

## Contributing

Contributions are welcome! Please follow these guidelines:

1. Fork the repository
2. Create a feature branch
3. Commit your changes
4. Push to the branch
5. Open a Pull Request

### Code Style

- ES6+ JavaScript
- Functional React components with hooks
- Consistent error handling
- Comprehensive comments for complex operations

## License

MIT License - see LICENSE file for details

## Acknowledgments

- J-PAKE protocol designed by F. Hao and P. Ryan
- RFC 8236 specification by F. Hao
- React team for the excellent framework
- Socket.IO team for real-time capabilities

## Changelog

### Version 2.1.0 - Code Organization and Documentation
- Refactored: Extracted utility functions into dedicated modules (validation, crypto, time)
- Refactored: Extracted SecurityTooltip component for better maintainability
- Improved: Added comprehensive JSDoc documentation to all exported functions
- Improved: Added inline comments explaining critical cryptographic operations
- Fixed: Corrected secureClear() to properly document JavaScript string immutability
- Enhanced: Better separation of concerns and code organization

### Version 2.0.0 - Protocol Hardening and Interop
- Changed: HKDF(SHA-256)-based key separation for `encKey`/`macKey`; dedicated key `k'` for key confirmation
- Changed: Password-to-scalar mapping `s ∈ [1, q-1]` via HKDF with room-bound pre-hash
- Improved: Transcript-bound HKDF salt and canonical transcript ordering (R1 and R2)
- Improved: Deterministic Round 2 ordering (Alice sends `A` first; Bob sends `B` after receipt)
- Improved: Deterministic KC_1_U roles and name binding to sorted usernames
- Improved: AES-GCM AAD binds session context and message counter; added replay protection and IV-reuse guard
- Fixed: Correct combined generator usage and session key derivation alignment with RFC 8236

### Version 1.0.0 - Initial Release
- Complete J-PAKE protocol implementation
- AES-256-GCM encryption
- WebSocket-based real-time communication
- React-based UI with theme support

## Citation

If you use this implementation in your research, teaching, or projects, please cite it as follows:

```bibtex
@software{vermillion2025lockstep,
  author       = {Vermillion, Justin},
  title        = {Lockstep Chat: A J-PAKE Secure Messaging Application},
  year         = {2025},
  month        = {December},
  institution  = {New Mexico Institute of Mining and Technology},
  course       = {CYBS 5041: Applied Cryptography},
  url          = {https://github.com/vermi/lockstep-chat},
  note         = {Academic project implementing J-PAKE protocol with enhanced security features}
}
```

### Alternative Citation Format (ACM Style)

Justin Vermillion. 2025. Lockstep Chat: A J-PAKE Secure Messaging Application. Academic Project, New Mexico Institute of Mining and Technology, CYBS 5041: Applied Cryptography. Retrieved from [https://github.com/vermi/lockstep-chat](https://github.com/vermi/lockstep-chat)

## References

- [RFC 8236: J-PAKE: Password-Authenticated Key Exchange by Juggling](https://datatracker.ietf.org/doc/html/rfc8236)
- [RFC 3526: More Modular Exponential (MODP) Diffie-Hellman groups](https://datatracker.ietf.org/doc/html/rfc3526)
- [NIST SP 800-38D: Galois/Counter Mode (GCM)](https://nvlpubs.nist.gov/nistpubs/Legacy/SP/nistspecialpublication800-38d.pdf)

## Support

For issues, questions, or suggestions, please open an issue on GitHub.

---

**Academic Disclaimer**: This implementation was created as an educational project for CYBS 5041 at New Mexico Tech. While it demonstrates proper cryptographic principles and includes security enhancements, it is intended primarily for learning and demonstration purposes. For production use, consider additional security measures, professional cryptographic review, and compliance with relevant security standards.

**Research and Educational Use**: This project is available for academic and research purposes. Students and educators are encouraged to use this implementation to study J-PAKE protocol mechanics, cryptographic implementation practices, and secure communication system design.
