// server/server.js
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');     // prefer class import
const cors = require('cors');
const helmet = require('helmet');
const { randomBytes } = require('crypto');

const app = express();

// behind Render's proxy
app.set('trust proxy', 1);

// security headers (CSP off because you’re not serving a frontend here)
app.use(helmet({ contentSecurityPolicy: false }));

// ---------- CORS CONFIG ----------
/**
 * Set CLIENT_ORIGINS in Render → Environment as a comma-separated list, e.g.:
 *   https://your-client.vercel.app,https://staging-client.vercel.app
 * We'll include localhost during development automatically.
 */
const CLIENT_ORIGINS = (process.env.CLIENT_ORIGINS || '')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);

if (!CLIENT_ORIGINS.includes('http://localhost:3000')) {
  CLIENT_ORIGINS.push('http://localhost:3000'); // dev
}

app.use(cors({ origin: CLIENT_ORIGINS, methods: ['GET', 'POST'] }));
app.use(express.json({ limit: '10kb' })); // Limit JSON payload size

// ---------- HTTP + SOCKET.IO ----------
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: CLIENT_ORIGINS, methods: ['GET', 'POST'] },
  transports: ['websocket', 'polling'],
});

// ---------- UTILITY FUNCTIONS ----------

// Input validation and sanitization
function validateRoomId(roomId) {
  if (!roomId || typeof roomId !== 'string') return { valid: false, error: 'Room ID must be a non-empty string' };
  if (roomId.length < 1 || roomId.length > 64) return { valid: false, error: 'Room ID must be 1-64 characters' };
  if (!/^[a-zA-Z0-9_-]+$/.test(roomId)) return { valid: false, error: 'Room ID contains invalid characters' };
  return { valid: true, sanitized: roomId };
}

function validateUsername(username) {
  if (!username || typeof username !== 'string') return { valid: false, error: 'Username must be a non-empty string' };
  if (username.length < 1 || username.length > 32) return { valid: false, error: 'Username must be 1-32 characters' };
  // Remove potentially dangerous characters
  const sanitized = username.replace(/[<>]/g, '').trim();
  if (sanitized.length === 0) return { valid: false, error: 'Username cannot be empty after sanitization' };
  return { valid: true, sanitized };
}

// Message size validation
function validateMessageSize(data, maxSize = 50000) {
  const dataStr = JSON.stringify(data || {});
  if (dataStr.length > maxSize) {
    return { valid: false, error: `Message too large (${dataStr.length} bytes, max ${maxSize})` };
  }
  return { valid: true };
}

// ---------- ROOM MANAGEMENT ----------

const rooms = new Map();
const ROOM_TIMEOUT = 60 * 60 * 1000; // 1 hour

function createRoom(roomId) { rooms.set(roomId, { participants: new Map(), createdAt: Date.now(), sessionId: null }); return rooms.get(roomId); }
function getRoom(roomId) { return rooms.get(roomId); }
function getRoomParticipants(room) { return Array.from(room.participants.values()).map(p => p.username); }

function addParticipant(roomId, username, socketId) {
  let room = getRoom(roomId); if (!room) room = createRoom(roomId);
  if (room.participants.size >= 2 && !room.participants.has(socketId)) { console.log(`[ROOM] ${roomId} is full. Rejecting ${username}`); return { room, rejected: true }; }
  room.participants.set(socketId, { username, joinedAt: Date.now() });
  console.log(`[ROOM] ${username} joined ${roomId} (${room.participants.size}/2)`);
  return { room, rejected: false };
}

function removeParticipant(socketId) {
  let removedUser = null, affectedRoom = null;
  for (const [roomId, room] of rooms.entries()) {
    if (room.participants.has(socketId)) {
      removedUser = room.participants.get(socketId);
      room.participants.delete(socketId);
      affectedRoom = { roomId, room };
      if (room.participants.size === 0) rooms.delete(roomId);
      break;
    }
  }
  return { removedUser, affectedRoom };
}

// Room cleanup: Remove stale empty rooms periodically
setInterval(() => {
  const now = Date.now();
  for (const [roomId, room] of rooms.entries()) {
    if (room.participants.size === 0 && (now - room.createdAt) > ROOM_TIMEOUT) {
      console.log(`[CLEANUP] Removing stale room ${roomId}`);
      rooms.delete(roomId);
    }
  }
}, 5 * 60 * 1000); // Check every 5 minutes

io.on('connection', (socket) => {
  // Message size middleware - validate all incoming messages
  socket.use((packet, next) => {
    const [event, data] = packet;
    const sizeCheck = validateMessageSize(data);
    if (!sizeCheck.valid) {
      console.log(`[SECURITY] ${socket.id} sent oversized message: ${sizeCheck.error}`);
      socket.emit('error', { message: sizeCheck.error });
      return next(new Error(sizeCheck.error));
    }
    next();
  });

  socket.on('join_room', ({ roomId, username }) => {
    // Validate and sanitize inputs
    const roomCheck = validateRoomId(roomId);
    if (!roomCheck.valid) {
      socket.emit('error', { message: roomCheck.error });
      return;
    }

    const userCheck = validateUsername(username);
    if (!userCheck.valid) {
      socket.emit('error', { message: userCheck.error });
      return;
    }

    const sanitizedRoomId = roomCheck.sanitized;
    const sanitizedUsername = userCheck.sanitized;

    // Check for duplicate usernames in room
    const existingRoom = getRoom(sanitizedRoomId);
    if (existingRoom) {
      const existingUsernames = getRoomParticipants(existingRoom);
      if (existingUsernames.includes(sanitizedUsername)) {
        socket.emit('error', { message: 'Username already taken in this room' });
        return;
      }
    }

    // Track on socket for fast lookup
    socket.data.roomId = sanitizedRoomId;
    socket.data.username = sanitizedUsername;

    const currentRooms = Array.from(socket.rooms); currentRooms.forEach(room => { if (room !== socket.id) socket.leave(room); });
    socket.join(sanitizedRoomId);

    const { room, rejected } = addParticipant(sanitizedRoomId, sanitizedUsername, socket.id);
    if (rejected) { socket.emit('room_full'); socket.leave(sanitizedRoomId); return; }
    const participants = getRoomParticipants(room);

    socket.emit('room_joined', { roomId: sanitizedRoomId, participantCount: room.participants.size, participants });
    socket.to(sanitizedRoomId).emit('participant_joined', { username: sanitizedUsername, participants });

    if (room.participants.size === 2) {
      console.log(`[PROTOCOL] Room ${sanitizedRoomId} ready`);
      if (!room.sessionId) room.sessionId = randomBytes(16).toString('hex');
      const participantsList = Array.from(room.participants.entries());
      const firstParticipantId = participantsList[0][0];
      const isInitiator = (socketId) => socketId === firstParticipantId;
      const stableParticipants = participants.slice().sort();
      participantsList.forEach(([sid, participant]) => {
        io.to(sid).emit('ready_for_protocol', {
          isInitiator: isInitiator(sid),
          participantCount: 2,
          participants: stableParticipants,
          sessionId: room.sessionId
        });
      });
    }
  });

  socket.on('jpake_round1', (data) => {
    const u = validateSocketInRoom(socket);
    if (!u) return;
    socket.to(u.roomId).emit('jpake_round1', data);
  });

  socket.on('jpake_round2', (data) => {
    const u = validateSocketInRoom(socket);
    if (!u) return;
    socket.to(u.roomId).emit('jpake_round2', data);
  });

  socket.on('kc1', (data) => {
    const u = validateSocketInRoom(socket);
    if (!u) return;
    socket.to(u.roomId).emit('kc1', { tag: data.tag });
  });

  socket.on('kc2', (data) => {
    const u = validateSocketInRoom(socket);
    if (!u) return;
    socket.to(u.roomId).emit('kc2', { tag: data.tag });
  });

  socket.on('secure_message', (data) => {
    const u = validateSocketInRoom(socket);
    if (!u) return;
    socket.to(u.roomId).emit('secure_message', { sender: u.username, message: data.message, ctr: data.ctr });
  });

  socket.on('disconnect', () => {
    const { removedUser, affectedRoom } = removeParticipant(socket.id);
    if (removedUser && affectedRoom) {
      console.log(`[ROOM] ${removedUser.username} left ${affectedRoom.roomId}`);
      const participants = getRoomParticipants(affectedRoom.room);
      socket.to(affectedRoom.roomId).emit('participant_left', { username: removedUser.username, participants });
    }
  });
});

function getUserFromSocket(socket) {
  // fast path if you set socket.data in join_room
  if (socket?.data?.roomId) return { roomId: socket.data.roomId, username: socket.data.username };
  // fallback to scan (your original)
  for (const [roomId, room] of rooms.entries()) {
    if (room.participants.has(socket.id)) {
      return { roomId, username: room.participants.get(socket.id).username };
    }
  }
  return null;
}

// Validate socket is authorized for room operations
function validateSocketInRoom(socket) {
  const user = getUserFromSocket(socket);
  if (!user) {
    console.log(`[SECURITY] Unauthorized socket ${socket.id} attempted operation`);
    socket.emit('error', { message: 'Not authorized - join a room first' });
    return null;
  }
  if (!socket.rooms.has(user.roomId)) {
    console.log(`[SECURITY] Socket ${socket.id} not in claimed room ${user.roomId}`);
    socket.emit('error', { message: 'Not in room' });
    return null;
  }
  return user;
}

// ---------- API ----------
app.get('/', (req, res) => res.send('OK'));

app.get('/health', (req, res) => {
  res.status(200).json({
    status: 'healthy',
    uptime: process.uptime(),
    memory: process.memoryUsage(),
    timestamp: new Date().toISOString()
  });
});

app.get('/api/status', (req, res) => {
  res.json({ status: 'online', rooms: rooms.size, totalParticipants: Array.from(rooms.values()).reduce((s, r) => s + r.participants.size, 0) });
});

app.get('/api/rooms', (req, res) => {
  const roomList = Array.from(rooms.entries()).map(([roomId, room]) => ({ roomId, participants: getRoomParticipants(room), createdAt: room.createdAt }));
  res.json(roomList);
});

// ---------- BOOT ----------
const PORT = process.env.PORT || 3001;
server.listen(PORT, '0.0.0.0', () => {
  const publicUrl = process.env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`;
  const wsUrl = publicUrl.replace(/^http/, 'ws');
  console.log(`[SERVER] Lockstep Chat Server listening on ${publicUrl}`);
  console.log(`[SERVER] WebSocket endpoint: ${wsUrl}`);
});
