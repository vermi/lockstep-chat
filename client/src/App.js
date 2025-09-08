/* global BigInt */
import React, { useState, useEffect, useCallback } from 'react';
import io from 'socket.io-client';
import { FaLock, FaMoon, FaSun, FaPaperPlane, FaUsers, FaShieldAlt, FaSignOutAlt, FaPlay } from 'react-icons/fa';
import argon2 from 'argon2-wasm';
import './App.css';

// Password security utilities
const hashPassword = async (password, salt) => {
  // SHA-256 hash with salt for immediate password obfuscation
  const encoder = new TextEncoder();
  const data = encoder.encode(salt + password);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  return new Uint8Array(hashBuffer);
};

const secureClear = (data) => {
  if (data instanceof Uint8Array) {
    // Zero-fill memory for sensitive data cleanup
    data.fill(0);
  }
};

// J-PAKE Protocol Implementation (RFC 8236)
class JPAKEProtocol {
  constructor(passwordHash) {
    // Initialize with password hash to prevent plaintext storage
    this.passwordHash = passwordHash;
    
    // 2048-bit safe prime (RFC 3526 Group 14)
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
    
    if (!this.verifyZKP(this.g, this.peerG1, peerData.zkp1)) {
      throw new Error('Round 1 ZKP1 verification failed');
    }
    if (!this.verifyZKP(this.g, this.peerG2, peerData.zkp2)) {
      throw new Error('Round 1 ZKP2 verification failed');
    }
    
    return true;
  }

  // Convert password hash to scalar in Zq for J-PAKE computations
  passwordHashToScalar() {
    let s = 0n;
    for (let i = 0; i < this.passwordHash.length; i++) {
      s = (s * 256n + BigInt(this.passwordHash[i])) % this.q;
    }
    return s;
  }

  generateRound2() {
    if (!this.g1 || !this.peerG1 || !this.peerG2 || !this.x2) {
      throw new Error('Required values not initialized for Round 2');
    }
    
    // Calculate combined generator: g1 * g3 * g4 mod p
    const combined = (this.g1 * this.peerG1 * this.peerG2) % this.p;
    
    // Derive scalar from password hash
    const s = this.passwordHashToScalar();
    
    const x2s = (this.x2 * s) % this.q;
    
    // Compute A = combined^(x2*s) mod p
    const A = this.modPow(combined, x2s, this.p);
    
    // Generate Schnorr ZKP for x2*s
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
    
    // Calculate peer's combined generator: g3 * g1 * g2 mod p
    const peerCombined = (this.peerG1 * this.g1 * this.g2) % this.p;
    
    if (!this.verifyZKP(peerCombined, this.peerG4, peerData.zkpA)) {
      throw new Error('Round 2 ZKP verification failed');
    }
    
    this.peerG3 = peerCombined;
    
    return await this.calculateSessionKey();
  }

  async calculateSessionKey() {
    // Derive J-PAKE shared secret K
    
    const s = this.passwordHashToScalar();
    const x2s = (this.x2 * s) % this.q;
    
    // Role determination based on g2 comparison
    const weAreAlice = this.g2 < this.peerG2;
    
    let k;
    if (weAreAlice) {
      // Alice: K = (B / g4^(x2*s))^x2 mod p
      const divisor = this.modPow(this.peerG2, x2s, this.p);
      const divisorInv = this.modInverse(divisor, this.p);
      const adjusted = (this.peerG4 * divisorInv) % this.p;
      k = this.modPow(adjusted, this.x2, this.p);
    } else {
      // Bob: K = (A / g4^(x2*s))^x2 mod p
      const divisor = this.modPow(this.peerG2, x2s, this.p);
      const divisorInv = this.modInverse(divisor, this.p);
      const adjusted = (this.peerG4 * divisorInv) % this.p;
      k = this.modPow(adjusted, this.x2, this.p);
    }
    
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
    // Argon2id KDF for session key derivation
    const kBytes = k.toString(16).padStart(64, '0');
    
    try {
      const salt = new TextEncoder().encode('JPAKE_SESSION_KEY');
      const password = new TextEncoder().encode(kBytes);
      
      const result = await argon2.hash({
        password: password,
        salt: salt,
        parallelism: 1,
        iterations: 3,
        memorySize: 4096, // 4MB memory cost
        hashLength: 32,   // 256-bit output for AES-256
        outputType: 'binary'
      });
      
      // Extract hash from Argon2 result object
      if (result.hash instanceof Uint8Array) {
        return result.hash;
      } else if (Array.isArray(result.hash)) {
        return new Uint8Array(result.hash);
      } else {
        throw new Error('Unexpected Argon2 hash format');
      }
    } catch (err) {
      console.error('Argon2 KDF failed, falling back to SHA-256:', err);
      // SHA-256 fallback for compatibility
      const encoder = new TextEncoder();
      const data = encoder.encode('JPAKE_KEY_' + kBytes);
      const hash = await crypto.subtle.digest('SHA-256', data);
      return new Uint8Array(hash);
    }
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
  const [theme, setTheme] = useState('light');
  
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('theme', theme);
  }, [theme]);
  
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

  const handleJoin = async () => {
    if (!username || !roomId || !password) {
      addLog('Please fill in all fields', 'error');
      return;
    }

    addLog('Securing password...', 'info');
    
    // SHA-256 hash with room ID salt for deterministic derivation
    const passwordHash = await hashPassword(password, roomId);
    
    // Clear plaintext from React state
    setPassword('');
    
    addLog('Connecting to server...', 'info');
    
    const newSocket = io('http://localhost:3001', {
      transports: ['websocket'],
      reconnection: false
    });

    let jpakeRef = null;

    newSocket.on('connect', () => {
      addLog('Connected to server', 'success');
      setConnected(true);
      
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
      
      const jpakeInstance = new JPAKEProtocol(passwordHash);
      setJpake(jpakeInstance);
      jpakeRef = jpakeInstance;
      
      if (data.isInitiator) {
        addLog('You are the protocol initiator (joined first)', 'info');
        setTimeout(() => {
          startJPAKE(newSocket, jpakeInstance);
        }, 500);
      } else {
        addLog('Waiting for protocol initiation from peer (they joined first)', 'info');
      }
    });
    
    newSocket.on('jpake_round1', async (data) => {
      addLog('Received Round 1 data from peer', 'info');
      handleRound1(newSocket, data, jpakeRef || jpake);
    });

    newSocket.on('jpake_round2', async (data) => {
      addLog('Received Round 2 data from peer', 'info');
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

  const startJPAKE = (sock, jpakeInstance) => {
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

  const handleRound1 = async (sock, data, jpakeInstance) => {
    const jpakeToUse = jpakeInstance || jpake;
    if (!jpakeToUse) {
      addLog('J-PAKE not initialized', 'error');
      return;
    }

    try {
      if (!jpakeToUse.g1 || !jpakeToUse.g2) {
        addLog('Generating own Round 1 data first...', 'info');
        const round1Data = jpakeToUse.generateRound1();
        
        addLog('Sending Round 1 data to peer', 'info');
        sock.emit('jpake_round1', round1Data);
        setProtocolState('round1_sent');
      }
      
      addLog('Processing peer Round 1 data...', 'info');
      jpakeToUse.processRound1(data);
      addLog('Round 1 data verified successfully', 'success');
      
      addLog('Generating Round 2 data...', 'info');
      const round2Data = jpakeToUse.generateRound2();
      
      addLog('Sending Round 2 data to peer', 'info');
      sock.emit('jpake_round2', round2Data);
      setProtocolState('round2_sent');
    } catch (err) {
      addLog(`Round 1 processing failed: ${err.message}`, 'error');
    }
  };

  const handleRound2 = async (sock, data, jpakeInstance) => {
    const jpakeToUse = jpakeInstance || jpake;
    if (!jpakeToUse) {
      addLog('J-PAKE not initialized', 'error');
      return;
    }

    try {
      await jpakeToUse.processRound2(data);
      addLog('Round 2 data verified successfully', 'success');
      addLog('Session key established!', 'success');
      
      setKeyEstablished(true);
      setProtocolState('complete');
      
    } catch (err) {
      addLog(`Round 2 processing failed: ${err.message}`, 'error');
    }
  };

  const sendMessage = async () => {
    if (!inputMessage || !jpake || !keyEstablished) {
      console.error('sendMessage prerequisites:', { inputMessage, jpake: !!jpake, keyEstablished });
      return;
    }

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
      console.error('Failed to send message:', err);
      addLog(`Failed to send message: ${err.message}`, 'error');
    }
  };

  const handleDisconnect = () => {
    if (socket) {
      socket.disconnect();
      setSocket(null);
    }
    // Zero-fill sensitive memory regions
    if (jpake && jpake.passwordHash) {
      secureClear(jpake.passwordHash);
    }
    if (jpake && jpake.sessionKey) {
      secureClear(jpake.sessionKey);
    }
    // Reset connection state
    setConnected(false);
    setJoined(false);
    setKeyEstablished(false);
    setJpake(null);
    setProtocolState('waiting');
    setMessages([]);
    setLogs([]);
    setPassword('');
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
          <div className="chat-container">
            <div className="chat-header">
              <div className="chat-info">
                <div className="chat-room">Room: {roomId}</div>
                <div className="chat-status">
                  <FaUsers style={{ marginRight: '0.25rem', fontSize: '0.875rem' }} />
                  <span>{participants.join(', ')}</span>
                </div>
              </div>
              <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                <button className="icon-btn encryption-indicator" title="End-to-End Encrypted" disabled>
                  <FaShieldAlt />
                </button>
                <button onClick={handleDisconnect} className="icon-btn btn-danger" title="Disconnect">
                  <FaSignOutAlt />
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
            
            <div style={{ display: 'flex', justifyContent: 'center', marginTop: '1.5rem' }}>
              <button onClick={handleDisconnect} className="icon-btn btn-danger" title="Leave Room">
                <FaSignOutAlt />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default App;