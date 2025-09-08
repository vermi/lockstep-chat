# WARP.md

This file provides guidance to WARP (warp.dev) when working with code in this repository.

## Project Overview

This is a **J-PAKE Secure Chat** application demonstrating real cryptographic protocol implementation over a client-server architecture. The project implements the J-PAKE (JSON Password Authenticated Key Exchange) protocol for secure end-to-end encrypted communication between two clients through a WebSocket relay server.

## Project Structure

```
jpake-secure-chat/
├── client/                 # React frontend application
│   ├── src/
│   │   ├── App.js         # Main component with J-PAKE implementation
│   │   ├── App.css        # Styling
│   │   └── index.js       # React entry point
│   ├── public/
│   │   ├── index.html     # HTML template
│   │   └── favicon.ico    # App icon
│   ├── package.json       # Client dependencies
│   └── .gitignore         # Git ignore rules
├── server/                # Node.js backend server
│   ├── server.js          # Main server with Socket.IO
│   └── package.json       # Server dependencies
└── WARP.md               # This documentation file
```

## Architecture

### Client-Server Model
- **Client**: React application (`client/` directory) - handles UI, J-PAKE protocol, and encryption/decryption
- **Server**: Node.js/Express WebSocket server (`server/` directory) - relays encrypted messages without access to keys or plaintext

### Key Components

#### Client Architecture (`client/src/App.js`)
- **JPAKEProtocol class**: Complete J-PAKE protocol implementation with cryptographic primitives
  - Modular exponentiation with BigInt for large integers (2048-bit safe prime)
  - Schnorr zero-knowledge proofs for authentication
  - Session key derivation using custom key derivation
  - AES-GCM encryption/decryption for secure messaging
- **React Component**: Multi-step UI (setup → protocol execution → secure chat)
- **WebSocket Integration**: Real-time communication via Socket.IO client
- **State Management**: Protocol state tracking (waiting → ready → complete)

#### Server Architecture (`server/server.js`)
- **Room Management**: In-memory room system supporting max 2 participants
- **Protocol Relay**: Forwards J-PAKE messages without inspection
- **Message Broker**: Routes encrypted messages between clients
- **Zero-Knowledge Design**: Server cannot access passwords, keys, or plaintext

## Common Development Commands

### Client Development
```bash
# Navigate to client directory first
cd client

# Install dependencies
npm install

# Start development server (runs on http://localhost:3000)
npm start

# Run tests
npm test

# Run specific test files
npm test -- --testPathPattern=App.test.js

# Build for production
npm run build

# Lint code
npx eslint src/

# Lint and fix issues
npx eslint src/ --fix
```

### Server Development
```bash
# Navigate to server directory first
cd server

# Install dependencies (if package.json gets updated)
npm install

# Start server (production mode on port 3001)
npm start

# Start development server with auto-restart
npm run dev

# Check server status
curl http://localhost:3001/api/status

# List active rooms (debugging)
curl http://localhost:3001/api/rooms
```

### Full Application Setup
```bash
# Start both client and server simultaneously

# Terminal 1 - Start server
cd server && npm start

# Terminal 2 - Start client
cd client && npm start
```

## Testing the Application

### Manual Testing Flow
1. Start server: `cd server && npm start`
2. Start client: `cd client && npm start` 
3. Open two browser windows to http://localhost:3000
4. Use same Room ID and shared password in both windows
5. Different user names for each client
6. Verify J-PAKE protocol completion and secure messaging

### Unit Testing
```bash
cd client
npm test -- --coverage  # Run with coverage report
npm test -- --watchAll  # Run in watch mode
npm test -- --verbose   # Detailed output
```

## Key Implementation Details

### J-PAKE Protocol Flow
1. **Setup Phase**: Users enter room ID, username, and shared password
2. **Round 1**: Each client generates g1, g2 values with zero-knowledge proofs
3. **Round 2**: Clients exchange A/B values and verify proofs
4. **Key Derivation**: Session key computed from shared secret and used for AES-GCM

### Security Architecture
- **Safe Prime**: Uses 2048-bit RFC 3526 Group 14 safe prime for cryptographic operations
- **Password-to-Secret Conversion**: Simple byte-based hash for demo (use PBKDF2/scrypt in production)
- **BigInt Cryptography**: All modular arithmetic uses JavaScript BigInt for precision
- **Zero-Knowledge Proofs**: Schnorr proofs prevent man-in-the-middle attacks
- **Session Key Derivation**: Custom key derivation with PBKDF2-like stretching
- **Perfect Forward Secrecy**: Session keys are ephemeral and not stored

### WebSocket Events
- **Protocol Events**: `jpake_round1`, `jpake_round2`
- **Room Events**: `join_room`, `room_joined`, `participant_joined/left`
- **Message Events**: `secure_message` (encrypted payload)
- **Status Events**: `ready_for_protocol`, `room_full`

## Configuration

### Client Configuration
- **Server URL**: Hardcoded to `http://localhost:3001` in App.js (socket connection)
- **Dependencies**: React 18.2.0, Socket.IO Client 4.6.0
- **Build**: Standard Create React App configuration (react-scripts 5.0.1)

### Server Configuration  
- **Port**: Environment variable `PORT` or default 3001
- **CORS**: Configured for localhost:3000 origin only
- **Dependencies**: Express 4.18.2, Socket.IO 4.6.0, CORS 2.8.5
- **Development**: Nodemon 3.0.0 for auto-restart
- **Room Limit**: Maximum 2 participants per room (enforced in server logic)

## Development Notes

### When Adding J-PAKE Features
- All cryptographic operations use BigInt - never use regular numbers
- Zero-knowledge proofs must be verified before proceeding to next round
- Use `.toString(16)` for BigInt to hex conversion
- Session key derivation includes PBKDF2-like key stretching
- Protocol state management uses: waiting → ready → round1_sent → round2_sent → complete

### When Modifying Server
- Server must remain cryptographically unaware - never access keys/passwords
- All message payloads should be treated as opaque encrypted data
- Room cleanup happens automatically when participants disconnect
- Use broadcast methods to avoid sending messages to sender
- Server provides detailed console logging with emojis for debugging
- Room management uses Map-based in-memory storage

### When Adding UI Features
- Protocol state machine: setup → protocol → chat
- Connection status indicators should reflect both WebSocket and protocol state
- Message rendering must distinguish between own messages and peer messages
- Real-time updates require proper React state management

## Production Considerations

### Security Improvements Needed
- Replace simple password hash with PBKDF2/Argon2
- Add proper random number generation verification
- Implement message authentication codes (MAC)
- Add rate limiting and DoS protection

### Scalability Changes
- Replace in-memory room storage with Redis/database
- Add horizontal scaling with sticky sessions
- Implement proper logging and monitoring
- Add health checks and graceful shutdown
