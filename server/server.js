const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const cors = require('cors');
const { randomBytes } = require('crypto');

const app = express();
app.use(cors());
app.use(express.json());

const server = http.createServer(app);
const io = socketIo(server, { cors: { origin: 'http://localhost:3000', methods: ['GET', 'POST'] } });

// Room storage
const rooms = new Map();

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

io.on('connection', (socket) => {
  socket.on('join_room', ({ roomId, username }) => {
    const currentRooms = Array.from(socket.rooms); currentRooms.forEach(room => { if (room !== socket.id) socket.leave(room); });
    socket.join(roomId);
    const { room, rejected } = addParticipant(roomId, username, socket.id);
    if (rejected) { socket.emit('room_full'); socket.leave(roomId); return; }
    const participants = getRoomParticipants(room);

    socket.emit('room_joined', { roomId, participantCount: room.participants.size, participants });
    socket.to(roomId).emit('participant_joined', { username, participants });

    if (room.participants.size === 2) {
      console.log(`[PROTOCOL] Room ${roomId} ready`);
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

  socket.on('jpake_round1', (data) => { const u = getUserFromSocket(socket.id); if (!u) return; socket.to(u.roomId).emit('jpake_round1', data); });
  socket.on('jpake_round2', (data) => { const u = getUserFromSocket(socket.id); if (!u) return; socket.to(u.roomId).emit('jpake_round2', data); });

  // Key confirmation relay
  socket.on('kc1', (data) => { const u = getUserFromSocket(socket.id); if (!u) return; socket.to(u.roomId).emit('kc1', { tag: data.tag }); });
  socket.on('kc2', (data) => { const u = getUserFromSocket(socket.id); if (!u) return; socket.to(u.roomId).emit('kc2', { tag: data.tag }); });

  socket.on('secure_message', (data) => {
    const u = getUserFromSocket(socket.id); if (!u) return;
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

function getUserFromSocket(socketId) {
  for (const [roomId, room] of rooms.entries()) {
    if (room.participants.has(socketId)) {
      return { roomId, username: room.participants.get(socketId).username };
    }
  }
  return null;
}

// API endpoints
app.get('/api/status', (req, res) => {
  res.json({ status: 'online', rooms: rooms.size, totalParticipants: Array.from(rooms.values()).reduce((s, r) => s + r.participants.size, 0) });
});
app.get('/api/rooms', (req, res) => {
  const roomList = Array.from(rooms.entries()).map(([roomId, room]) => ({ roomId, participants: getRoomParticipants(room), createdAt: room.createdAt }));
  res.json(roomList);
});

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => { console.log(`\n[SERVER] Lockstep Chat Server running on port ${PORT}`); console.log(`[SERVER] WebSocket endpoint: ws://localhost:${PORT}`); });