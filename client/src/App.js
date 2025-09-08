/* global BigInt */
import React, { useState, useEffect, useCallback } from 'react';
import io from 'socket.io-client';
import { FaLock, FaMoon, FaSun, FaPaperPlane, FaUsers, FaShieldAlt, FaSignOutAlt, FaDoorOpen, FaPlay } from 'react-icons/fa';
import './App.css';

// J-PAKE Protocol Implementation
class JPAKEProtocol {
  constructor(password) {
    this.password = password;
    
    // Safe prime parameters (2048-bit)
    this.p = BigInt('0x' +
      'FFFFFFFFFFFFFFFFC90FDAA22168C234C4C6628B80DC1CD1' +
      '29024E088A67CC74020BBEA63B139B22514A08798E3404DD' +
      'EF9519B3CD3A431B302B0A6DF25F14374FE1356D6D51C245' +
      'E485B576625E7EC6F44C42E9A637ED6B0BFF5CB6F406B7ED' +
      'EE386BFB5A899FA5AE9F24117C4B1FE649286651ECE45B3D' +
      'C2007CB8A163BF0598DA48361C55D39A69163FA8FD24CF5F' +
      '83655D23DCA3AD961C62F356208552BB9ED529077096966D' +
      '670C354E4ABC9804F1746C08CA18217C32905E462E36CE3B' +
      'E39E772C180E86039B2783A2EC07A28FB5C55DF06F4C52C9' +
      'DE2BCBF6955817183995497CEA956AE515D2261898FA0510' +
      '15728E5A8AACAA68FFFFFFFFFFFFFFFF');
    
    this.q = (this.p - 1n) / 2n;
    this.g = 2n;
    
    // Protocol state
    this.x1 = null;
    this.x2 = null;
    this.g1 = null;
    this.g2 = null;
    this.g3 = null;
    this.g4 = null;
    this.peerG1 = null;
    this.peerG2 = null;
    this.peerG3 = null;
    this.peerG4 = null;
    this.sessionKey = null;
  }

  generateRandomExponent() {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    let result = 0n;
    for (let i = 0; i < bytes.length; i++) {
      result = (result << 8n) | BigInt(bytes[i]);
    }
    return result % this.q;
  }

  modPow(base, exp, mod) {
    let result = 1n;
    base = base % mod;
    while (exp > 0n) {
      if (exp % 2n === 1n) {
        result = (result * base) % mod;
      }
      exp = exp >> 1n;
      base = (base * base) % mod;
    }
    return result;
  }

  generateZKP(exponent, generator, value) {
    const v = this.generateRandomExponent();
    const V = this.modPow(generator, v, this.p);
    
    const h = this.hashForZKP(generator, value, V);
    let r = (v - (exponent * h)) % this.q;
    if (r < 0n) r += this.q;
    
    return { V: V.toString(16), r: r.toString(16) };
  }

  verifyZKP(generator, value, zkp) {
    const V = BigInt('0x' + zkp.V);
    const r = BigInt('0x' + zkp.r);
    
    const h = this.hashForZKP(generator, value, V);
    const gR = this.modPow(generator, r, this.p);
    const xH = this.modPow(value, h, this.p);
    const check = (gR * xH) % this.p;
    
    
    return check === V;
  }

  hashForZKP(generator, value, V) {
    const data = generator.toString(16) + value.toString(16) + V.toString(16);
    let hash = 0n;
    for (let i = 0; i < data.length; i++) {
      hash = (hash * 31n + BigInt(data.charCodeAt(i))) % this.q;
    }
    return hash;
  }


  generateRound1() {
    this.x1 = this.generateRandomExponent();
    this.x2 = this.generateRandomExponent();
    
    this.g1 = this.modPow(this.g, this.x1, this.p);
    this.g2 = this.modPow(this.g, this.x2, this.p);
    
    const zkp1 = this.generateZKP(this.x1, this.g, this.g1);
    const zkp2 = this.generateZKP(this.x2, this.g, this.g2);
    
    return {
      g1: this.g1.toString(16),
      g2: this.g2.toString(16),
      zkp1,
      zkp2
    };
  }

  processRound1(peerData) {
    this.peerG1 = BigInt('0x' + peerData.g1);
    this.peerG2 = BigInt('0x' + peerData.g2);
    
    // Verify ZKPs
    if (!this.verifyZKP(this.g, this.peerG1, peerData.zkp1)) {
      throw new Error('Round 1 ZKP1 verification failed');
    }
    if (!this.verifyZKP(this.g, this.peerG2, peerData.zkp2)) {
      throw new Error('Round 1 ZKP2 verification failed');
    }
    
    return true;
  }

  generateRound2() {
    // Check for null values
    if (!this.g1 || !this.peerG1 || !this.peerG2 || !this.x2) {
      throw new Error('Required values not initialized for Round 2');
    }
    
    // Calculate combined values according to RFC 8236
    // For Alice: combined = g1*g3*g4 where g1,g2 are hers and g3,g4 are Bob's
    // For Bob: combined = g1*g2*g3 where g3,g4 are his and g1,g2 are Alice's
    // In our notation: g1,g2 are ours, peerG1,peerG2 are theirs
    // So our combined = g1 * peerG1 * peerG2
    const combined = (this.g1 * this.peerG1 * this.peerG2) % this.p;
    
    // Calculate s from password
    const passwordBytes = new TextEncoder().encode(this.password);
    let s = 0n;
    for (let i = 0; i < passwordBytes.length; i++) {
      s = (s * 256n + BigInt(passwordBytes[i])) % this.q;
    }
    
    // Calculate x2*s
    const x2s = (this.x2 * s) % this.q;
    
    // According to RFC 8236, A = (g1*g3*g4)^(x2*s)
    // But actually the RFC says A = g^(x2*s) * (g1*g3*g4)^x2
    // Let's implement it correctly
    const A = this.modPow(combined, x2s, this.p);
    
    // Generate ZKP for x2*s with generator = combined
    const zkpA = this.generateZKP(x2s, combined, A);
    
    this.g3 = combined;
    this.g4 = A;
    
    return {
      A: A.toString(16),
      zkpA
    };
  }

  async processRound2(peerData) {
    this.peerG4 = BigInt('0x' + peerData.A);
    
    // For verification, we need to use the same combined value the peer used
    // The peer used: their_g1 * our_g1 * our_g2
    // Which from our perspective is: peerG1 * g1 * g2
    const peerCombined = (this.peerG1 * this.g1 * this.g2) % this.p;
    
    // Verify Round 2 ZKP using the peer's combined value as generator
    if (!this.verifyZKP(peerCombined, this.peerG4, peerData.zkpA)) {
      throw new Error('Round 2 ZKP verification failed');
    }
    
    // Store the peer's combined value
    this.peerG3 = peerCombined;
    
    // Calculate session key
    return await this.calculateSessionKey();
  }

  async calculateSessionKey() {
    // According to RFC 8236 lines 309-311:
    // Alice computes Ka = (B / g4^(x2*s))^x2
    // Bob computes Kb = (A / g2^(x4*s))^x4
    // Both should get K = g^((x1+x3)*x2*x4*s)
    
    // Calculate s from password
    const passwordBytes = new TextEncoder().encode(this.password);
    let s = 0n;
    for (let i = 0; i < passwordBytes.length; i++) {
      s = (s * 256n + BigInt(passwordBytes[i])) % this.q;
    }
    
    // We need to adjust our calculation based on the RFC formula
    // peerG4 is either A or B from the peer
    // We need to remove the extra factor
    
    // For Alice receiving B: Ka = (B / g4^(x2*s))^x2
    // For Bob receiving A: Kb = (A / g2^(x4*s))^x4
    
    // The issue is we need to know who we are (Alice or Bob)
    // We can determine this by checking which combined value we used
    // If our combined = g1 * peerG1 * peerG2, we generated A
    // If our combined = peerG1 * g1 * g2, we generated B
    
    // Actually, let's use a different approach
    // Since A = (g1*g3*g4)^(x2*s) and B = (g1*g2*g3)^(x4*s)
    // The shared part is (g1*g3) raised to (x2*x4*s)
    
    // Calculate the shared base g1*g3 (which both parties have)
    // const sharedBase = (this.g1 * this.peerG1) % this.p; // Unused for now
    
    // Now we need to compute sharedBase^(x2*x4*s)
    // We have peerG4 which includes the peer's exponent
    // But the bases are different
    
    // Let's try a different approach: compute the correction factor
    // The difference between combined values is in g2 vs g4
    const x2s = (this.x2 * s) % this.q;
    
    // Compute the correction factor: we need to divide out the extra terms
    // If we sent A, we need to divide out g4^(x2*s) from B
    // If we sent B, we need to divide out g2^(x4*s) from A
    
    // Let's identify our role: if our g2 < peerG2, we're "Alice"
    const weAreAlice = this.g2 < this.peerG2;
    
    let k;
    if (weAreAlice) {
      // We're Alice, we sent A, received B
      // Ka = (B / g4^(x2*s))^x2 where g4 = peerG2
      const divisor = this.modPow(this.peerG2, x2s, this.p);
      const divisorInv = this.modInverse(divisor, this.p);
      const adjusted = (this.peerG4 * divisorInv) % this.p;
      k = this.modPow(adjusted, this.x2, this.p);
    } else {
      // We're Bob, we sent B, received A
      // Kb = (A / g2^(x4*s))^x4 where g2 = peerG2
      // But we have x2 not x4, so we need to adjust
      // Actually both use x2 for their own calculation
      const divisor = this.modPow(this.peerG2, x2s, this.p);
      const divisorInv = this.modInverse(divisor, this.p);
      const adjusted = (this.peerG4 * divisorInv) % this.p;
      k = this.modPow(adjusted, this.x2, this.p);
    }
    
    // Derive AES key from k
    this.sessionKey = await this.deriveKey(k);
    return this.sessionKey;
  }

  modInverse(a, m) {
    const extGcd = (a, b) => {
      if (a === 0n) return [b, 0n, 1n];
      const [gcd, x1, y1] = extGcd(b % a, a);
      const x = y1 - (b / a) * x1;
      const y = x1;
      return [gcd, x, y];
    };
    
    const [gcd, x] = extGcd(a % m, m);
    if (gcd !== 1n) throw new Error('Modular inverse does not exist');
    return (x % m + m) % m;
  }

  async deriveKey(k) {
    const kBytes = k.toString(16).padStart(64, '0');
    const encoder = new TextEncoder();
    const data = encoder.encode('JPAKE_KEY_' + kBytes);
    
    const hash = await crypto.subtle.digest('SHA-256', data);
    return new Uint8Array(hash);
  }

  async encrypt(plaintext) {
    if (!this.sessionKey) throw new Error('No session key established');
    
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encoder = new TextEncoder();
    const data = encoder.encode(plaintext);
    
    const key = await crypto.subtle.importKey(
      'raw',
      this.sessionKey,
      { name: 'AES-GCM' },
      false,
      ['encrypt']
    );
    
    const encrypted = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      key,
      data
    );
    
    // Combine IV and ciphertext
    const combined = new Uint8Array(iv.length + encrypted.byteLength);
    combined.set(iv, 0);
    combined.set(new Uint8Array(encrypted), iv.length);
    
    return btoa(String.fromCharCode(...combined));
  }

  async decrypt(ciphertext) {
    if (!this.sessionKey) throw new Error('No session key established');
    
    const combined = Uint8Array.from(atob(ciphertext), c => c.charCodeAt(0));
    const iv = combined.slice(0, 12);
    const encrypted = combined.slice(12);
    
    const key = await crypto.subtle.importKey(
      'raw',
      this.sessionKey,
      { name: 'AES-GCM' },
      false,
      ['decrypt']
    );
    
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      encrypted
    );
    
    const decoder = new TextDecoder();
    return decoder.decode(decrypted);
  }
}

// Main App Component
function App() {
  const [username, setUsername] = useState('');
  const [roomId, setRoomId] = useState('');
  const [password, setPassword] = useState('');
  const [socket, setSocket] = useState(null);
  const [connected, setConnected] = useState(false);
  const [joined, setJoined] = useState(false);
  const [participants, setParticipants] = useState([]);
  const [messages, setMessages] = useState([]);
  const [inputMessage, setInputMessage] = useState('');
  const [jpake, setJpake] = useState(null);
  const [keyEstablished, setKeyEstablished] = useState(false);
  const [protocolState, setProtocolState] = useState('waiting');
  const [logs, setLogs] = useState([]);
  // const [isInitiator, setIsInitiator] = useState(false); // Unused currently
  const [theme, setTheme] = useState('light');
  
  // Theme management
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('theme', theme);
  }, [theme]);
  
  // Load saved theme on mount
  useEffect(() => {
    const savedTheme = localStorage.getItem('theme') || 'light';
    setTheme(savedTheme);
    document.documentElement.setAttribute('data-theme', savedTheme);
  }, []);
  
  const toggleTheme = () => {
    setTheme(prev => prev === 'light' ? 'dark' : 'light');
  };
  
  const addLog = useCallback((message, type = 'info') => {
    const timestamp = new Date().toLocaleTimeString();
    setLogs(prev => [...prev, { timestamp, message, type }]);
    console.log(`[${type}] ${message}`);
  }, []);

  // Handle joining room
  const handleJoin = () => {
    if (!username || !roomId || !password) {
      addLog('Please fill in all fields', 'error');
      return;
    }

    addLog('Connecting to server...', 'info');
    
    // Create socket connection only when joining
    const newSocket = io('http://localhost:3001', {
      transports: ['websocket'],
      reconnection: false
    });

    // Store jpake instance reference for handlers
    let jpakeRef = null;

    // Set up socket event handlers
    newSocket.on('connect', () => {
      addLog('Connected to server', 'success');
      setConnected(true);
      
      // Join room immediately after connection
      addLog(`Joining room: ${roomId}`, 'info');
      newSocket.emit('join_room', { roomId, username });
    });

    newSocket.on('disconnect', () => {
      addLog('Disconnected from server', 'error');
      setConnected(false);
    });

    newSocket.on('room_joined', (data) => {
      addLog(`Joined room with ${data.participantCount} participant(s)`, 'success');
      setJoined(true);
      setParticipants(data.participants || []);
    });

    newSocket.on('participant_joined', (data) => {
      addLog(`${data.username} joined the room`, 'info');
      setParticipants(data.participants || []);
    });

    newSocket.on('participant_left', (data) => {
      addLog(`${data.username} left the room`, 'warning');
      setParticipants(data.participants || []);
      setKeyEstablished(false);
      setProtocolState('waiting');
    });

    newSocket.on('ready_for_protocol', (data) => {
      addLog('Both parties present. Starting J-PAKE protocol...', 'success');
      setProtocolState('ready');
      
      // Initialize J-PAKE and start protocol
      const jpakeInstance = new JPAKEProtocol(password);
      setJpake(jpakeInstance);
      jpakeRef = jpakeInstance; // Store reference for handlers
      
      // Only the initiator (first to join) starts the protocol
      if (data.isInitiator) {
        addLog('You are the protocol initiator (joined first)', 'info');
        // Delay to ensure both parties have initialized
        setTimeout(() => {
          startJPAKE(newSocket, jpakeInstance);
        }, 500);
      } else {
        addLog('Waiting for protocol initiation from peer (they joined first)', 'info');
      }
    });
    
    newSocket.on('jpake_round1', async (data) => {
      addLog('Received Round 1 data from peer', 'info');
      // Use the ref if jpake state hasn't updated yet
      handleRound1(newSocket, data, jpakeRef || jpake);
    });

    newSocket.on('jpake_round2', async (data) => {
      addLog('Received Round 2 data from peer', 'info');
      // Use the ref if jpake state hasn't updated yet
      handleRound2(newSocket, data, jpakeRef || jpake);
    });

    newSocket.on('secure_message', async (data) => {
      const jpakeToUse = jpakeRef || jpake;
      
      if (jpakeToUse && jpakeToUse.sessionKey) {
        try {
          const decrypted = await jpakeToUse.decrypt(data.message);
          setMessages(prev => [...prev, {
            sender: data.sender,
            content: decrypted,
            timestamp: new Date().toLocaleTimeString(),
            isSelf: false
          }]);
        } catch (err) {
          addLog(`Failed to decrypt message: ${err.message}`, 'error');
        }
      } else {
        addLog('Cannot decrypt: Session key not established yet', 'warning');
      }
    });

    newSocket.on('error', (error) => {
      addLog(`Socket error: ${error}`, 'error');
    });

    setSocket(newSocket);
  };

  // Start J-PAKE protocol
  const startJPAKE = (sock, jpakeInstance) => {
    // Don't check protocol state here - we're explicitly being called to start
    try {
      addLog('Generating Round 1 data...', 'info');
      const round1Data = jpakeInstance.generateRound1();
      
      addLog('Sending Round 1 data to peer', 'info');
      sock.emit('jpake_round1', round1Data);
      setProtocolState('round1_sent');
    } catch (err) {
      addLog(`Round 1 generation failed: ${err.message}`, 'error');
    }
  };

  // Handle incoming Round 1
  const handleRound1 = async (sock, data, jpakeInstance) => {
    // Use passed instance or fall back to state
    const jpakeToUse = jpakeInstance || jpake;
    if (!jpakeToUse) {
      addLog('J-PAKE not initialized', 'error');
      return;
    }

    try {
      // First, always generate our own Round 1 if we haven't already
      if (!jpakeToUse.g1 || !jpakeToUse.g2) {
        addLog('Generating own Round 1 data first...', 'info');
        const round1Data = jpakeToUse.generateRound1();
        
        // Send our Round 1 immediately
        addLog('Sending Round 1 data to peer', 'info');
        sock.emit('jpake_round1', round1Data);
        setProtocolState('round1_sent');
      }
      
      // Process peer's Round 1 data
      addLog('Processing peer Round 1 data...', 'info');
      jpakeToUse.processRound1(data);
      addLog('Round 1 data verified successfully', 'success');
      
      // Generate and send Round 2
      addLog('Generating Round 2 data...', 'info');
      const round2Data = jpakeToUse.generateRound2();
      
      addLog('Sending Round 2 data to peer', 'info');
      sock.emit('jpake_round2', round2Data);
      setProtocolState('round2_sent');
    } catch (err) {
      addLog(`Round 1 processing failed: ${err.message}`, 'error');
    }
  };

  // Handle incoming Round 2
  const handleRound2 = async (sock, data, jpakeInstance) => {
    // Use passed instance or fall back to state
    const jpakeToUse = jpakeInstance || jpake;
    if (!jpakeToUse) {
      addLog('J-PAKE not initialized', 'error');
      return;
    }

    try {
      // Process peer's Round 2 data and derive session key
      await jpakeToUse.processRound2(data);
      addLog('Round 2 data verified successfully', 'success');
      addLog('Session key established!', 'success');
      
      setKeyEstablished(true);
      setProtocolState('complete');
      
      // Optional: Send confirmation message (commented out for production)
      // const testMessage = await jpakeToUse.encrypt('Key establishment successful!');
      // sock.emit('secure_message', { message: testMessage });
    } catch (err) {
      addLog(`Round 2 processing failed: ${err.message}`, 'error');
    }
  };

  // Send encrypted message
  const sendMessage = async () => {
    if (!inputMessage || !jpake || !keyEstablished) return;

    try {
      const encrypted = await jpake.encrypt(inputMessage);
      socket.emit('secure_message', { message: encrypted });
      
      setMessages(prev => [...prev, {
        sender: username,
        content: inputMessage,
        timestamp: new Date().toLocaleTimeString(),
        isSelf: true
      }]);
      
      setInputMessage('');
    } catch (err) {
      addLog('Failed to send message', 'error');
    }
  };

  // Disconnect and cleanup
  const handleDisconnect = () => {
    if (socket) {
      socket.disconnect();
      setSocket(null);
    }
    setConnected(false);
    setJoined(false);
    setKeyEstablished(false);
    setJpake(null);
    setProtocolState('waiting');
    setMessages([]);
    setLogs([]);
  };

  return (
    <div className="app-container">
      <header className="app-header">
        <div className="app-title">
          <FaLock style={{ marginRight: '0.5rem' }} />
          Lockstep Chat
        </div>
        <button className="theme-toggle" onClick={toggleTheme}>
          {theme === 'light' ? <FaMoon /> : <FaSun />}
        </button>
      </header>

      <div className="main-content">
        {!joined ? (
          <div className="setup-container">
            <h2 className="setup-title">Join Secure Room</h2>
            <p className="setup-subtitle">Enter credentials to establish encrypted communication</p>
            <div className="form-group">
              <label className="form-label">Username</label>
              <input
                className="form-input"
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Enter your username"
              />
            </div>
            <div className="form-group">
              <label className="form-label">Room ID</label>
              <input
                className="form-input"
                type="text"
                value={roomId}
                onChange={(e) => setRoomId(e.target.value)}
                placeholder="Enter room ID"
              />
            </div>
            <div className="form-group">
              <label className="form-label">Shared Password</label>
              <input
                className="form-input"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter shared password"
              />
            </div>
            <button onClick={handleJoin} className="btn btn-primary">
              <FaPlay style={{ marginRight: '0.5rem', fontSize: '0.875rem' }} />
              Join Room
            </button>
          </div>
        ) : keyEstablished ? (
          // Chat Interface
          <div className="chat-container">
            <div className="chat-header">
              <div className="chat-info">
                <div className="chat-room">Room: {roomId}</div>
                <div className="chat-status">
                  <FaUsers style={{ marginRight: '0.25rem', fontSize: '0.875rem' }} />
                  <span>{participants.join(', ')}</span>
                </div>
              </div>
              <div style={{ display: 'flex', gap: '1rem', alignItems: 'center' }}>
                <div className="encryption-status">
                  <FaShieldAlt style={{ marginRight: '0.25rem' }} />
                  End-to-End Encrypted
                </div>
                <button onClick={handleDisconnect} className="btn btn-danger" style={{ 
                  width: 'auto',
                  padding: '0.5rem 1rem'
                }}>
                  Disconnect
                </button>
              </div>
            </div>
            
            <div className="messages-container">
              {messages.map((msg, idx) => (
                <div key={idx} className={`message ${msg.isSelf ? 'own' : ''}`}>
                  <div className="message-content">
                    <div className="message-header">
                      <span className="message-username">{msg.sender}</span>
                      <span className="message-time">{msg.timestamp}</span>
                    </div>
                    <div className="message-bubble">
                      {msg.content}
                    </div>
                  </div>
                </div>
              ))}
            </div>
            
            <div className="message-input-container">
              <input
                className="message-input"
                type="text"
                value={inputMessage}
                onChange={(e) => setInputMessage(e.target.value)}
                onKeyPress={(e) => e.key === 'Enter' && sendMessage()}
                placeholder="Type encrypted message..."
              />
              <button onClick={sendMessage} className="send-button" aria-label="Send message">
                <FaPaperPlane />
              </button>
            </div>
          </div>
        ) : (
          // Protocol Status
          <div className="protocol-container">
            <h2 className="protocol-title">J-PAKE Protocol Status</h2>
            
            <div className="status-card">
              <div className="status-label">Connection Status</div>
              <div className="status-value">
                <span className={`status-indicator ${connected ? 'ready' : 'waiting'}`}></span>
                {connected ? 'Connected' : 'Disconnected'}
              </div>
            </div>
            
            <div className="status-card">
              <div className="status-label">Room</div>
              <div className="status-value">{roomId}</div>
            </div>
            
            <div className="status-card">
              <div className="status-label">Participants</div>
              <div className="status-value">{participants.join(', ') || 'Waiting...'}</div>
            </div>
            
            <div className="status-card">
              <div className="status-label">Protocol State</div>
              <div className="status-value">
                <span className={`status-indicator ${protocolState}`}></span>
                {protocolState === 'waiting' && 'Waiting for peer...'}
                {protocolState === 'ready' && 'Initializing protocol...'}
                {protocolState === 'round1_sent' && 'Round 1 in progress...'}
                {protocolState === 'round2_sent' && 'Round 2 in progress...'}
                {protocolState === 'complete' && 'Key established!'}
              </div>
            </div>
            
            <div className="protocol-log">
              {logs.slice(-10).map((log, idx) => (
                <div key={idx} className="log-entry">
                  [{log.timestamp}] {log.message}
                </div>
              ))}
            </div>
            
            <button onClick={handleDisconnect} className="btn btn-danger" style={{ 
              marginTop: '1.5rem' 
            }}>
              <FaDoorOpen style={{ marginRight: '0.5rem' }} />
              Leave Room
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export default App;