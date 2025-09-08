// server/server.js
const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.json());

const server = http.createServer(app);
const io = socketIo(server, {
  cors: {
    origin: "http://localhost:3000",
    methods: ["GET", "POST"]
  }
});

// Room management
const rooms = new Map();

// Helper functions
function createRoom(roomId) {
  rooms.set(roomId, {
    participants: new Map(),
    createdAt: Date.now()
  });
  console.log(`🏠 Created room: ${roomId}`);
  return rooms.get(roomId);
}

function getRoom(roomId) {
  return rooms.get(roomId);
}

function addParticipant(roomId, username, socketId) {
  let room = getRoom(roomId);
  if (!room) {
    room = createRoom(roomId);
  }
  
  room.participants.set(socketId, {
    username,
    joinedAt: Date.now()
  });
  
  console.log(`✅ ${username} joined room ${roomId} (${room.participants.size}/2 participants)`);
  return room;
}

function removeParticipant(socketId) {
  let removedUser = null;
  let affectedRoom = null;
  
  for (const [roomId, room] of rooms.entries()) {
    if (room.participants.has(socketId)) {
      removedUser = room.participants.get(socketId);
      room.participants.delete(socketId);
      affectedRoom = { roomId, room };
      
      // Clean up empty rooms
      if (room.participants.size === 0) {
        rooms.delete(roomId);
        console.log(`🗑️ Deleted empty room: ${roomId}`);
      }
      break;
    }
  }
  
  return { removedUser, affectedRoom };
}

function getRoomParticipants(room) {
  return Array.from(room.participants.values()).map(p => p.username);
}

// Socket.IO connection handling
io.on('connection', (socket) => {
  console.log(`🔌 Client connected: ${socket.id}`);
  
  // Handle room joining
  socket.on('join_room', ({ roomId, username }) => {
    console.log(`📥 Join request: ${username} → ${roomId}`);
    
    // Leave any existing rooms
    const currentRooms = Array.from(socket.rooms);
    currentRooms.forEach(room => {
      if (room !== socket.id) {
        socket.leave(room);
      }
    });
    
    // Join the new room
    socket.join(roomId);
    const room = addParticipant(roomId, username, socket.id);
    const participants = getRoomParticipants(room);
    
    // Notify the joining user
    socket.emit('room_joined', {
      roomId,
      participantCount: room.participants.size,
      participants
    });
    
    // Notify other participants
    socket.to(roomId).emit('participant_joined', {
      username,
      participants
    });
    
    // If we have exactly 2 participants, notify both to start J-PAKE
    if (room.participants.size === 2) {
      console.log(`🚀 Room ${roomId} ready for J-PAKE protocol`);
      
      // Determine who should initiate (first person to join)
      const participantsList = Array.from(room.participants.entries());
      const firstParticipantId = participantsList[0][0];
      const isInitiator = (socketId) => socketId === firstParticipantId;
      
      // Send ready signal with initiator flag to each participant
      participantsList.forEach(([socketId, participant]) => {
        io.to(socketId).emit('ready_for_protocol', {
          isInitiator: isInitiator(socketId),
          participantCount: 2
        });
        console.log(`📢 Notified ${participant.username} (initiator: ${isInitiator(socketId)})`);
      });
    }
  });
  
  // Handle J-PAKE Round 1
  socket.on('jpake_round1', (data) => {
    const userInfo = getUserFromSocket(socket.id);
    if (!userInfo) {
      console.log('❌ Round 1: User not in any room');
      return;
    }
    
    console.log(`🔐 J-PAKE Round 1 from ${userInfo.username} in room ${userInfo.roomId}`);
    console.log(`   Data keys: ${Object.keys(data).join(', ')}`);
    
    // Broadcast to other participant in the room
    socket.to(userInfo.roomId).emit('jpake_round1', data);
    console.log(`📡 Broadcasted Round 1 to room ${userInfo.roomId}`);
  });
  
  // Handle J-PAKE Round 2
  socket.on('jpake_round2', (data) => {
    const userInfo = getUserFromSocket(socket.id);
    if (!userInfo) {
      console.log('❌ Round 2: User not in any room');
      return;
    }
    
    console.log(`🔐 J-PAKE Round 2 from ${userInfo.username} in room ${userInfo.roomId}`);
    console.log(`   Data keys: ${Object.keys(data).join(', ')}`);
    
    // Broadcast to other participant in the room
    socket.to(userInfo.roomId).emit('jpake_round2', data);
    console.log(`📡 Broadcasted Round 2 to room ${userInfo.roomId}`);
  });
  
  // Handle secure messages
  socket.on('secure_message', (data) => {
    const userInfo = getUserFromSocket(socket.id);
    if (!userInfo) {
      console.log('❌ Message: User not in any room');
      return;
    }
    
    console.log(`💬 Encrypted message from ${userInfo.username} in room ${userInfo.roomId}`);
    
    // Broadcast to other participant with sender info
    socket.to(userInfo.roomId).emit('secure_message', {
      sender: userInfo.username,
      message: data.message
    });
  });
  
  // Handle disconnection
  socket.on('disconnect', () => {
    console.log(`🔌 Client disconnected: ${socket.id}`);
    
    const { removedUser, affectedRoom } = removeParticipant(socket.id);
    
    if (removedUser && affectedRoom) {
      console.log(`👋 ${removedUser.username} left room ${affectedRoom.roomId}`);
      
      // Notify remaining participants
      const participants = getRoomParticipants(affectedRoom.room);
      socket.to(affectedRoom.roomId).emit('participant_left', {
        username: removedUser.username,
        participants
      });
    }
  });
});

// Helper to get user info from socket ID
function getUserFromSocket(socketId) {
  for (const [roomId, room] of rooms.entries()) {
    if (room.participants.has(socketId)) {
      return {
        roomId,
        username: room.participants.get(socketId).username
      };
    }
  }
  return null;
}

// REST API endpoints
app.get('/api/status', (req, res) => {
  res.json({
    status: 'online',
    rooms: rooms.size,
    totalParticipants: Array.from(rooms.values()).reduce((sum, room) => sum + room.participants.size, 0)
  });
});

app.get('/api/rooms', (req, res) => {
  const roomList = Array.from(rooms.entries()).map(([roomId, room]) => ({
    roomId,
    participants: getRoomParticipants(room),
    createdAt: room.createdAt
  }));
  res.json(roomList);
});

// Start server
const PORT = process.env.PORT || 3001;
server.listen(PORT, () => {
  console.log(`
🚀 J-PAKE Secure Chat Server
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
📡 Server: http://localhost:${PORT}
🔌 WebSocket: ws://localhost:${PORT}
📊 Status: http://localhost:${PORT}/api/status
🏠 Rooms: http://localhost:${PORT}/api/rooms
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
🔒 Server cannot see:
   • Passwords
   • Session keys  
   • Decrypted messages
   
📦 Server only relays:
   • Encrypted J-PAKE protocol messages
   • Encrypted chat messages
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  `);
});
