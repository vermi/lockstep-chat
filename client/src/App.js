import React, { useState, useEffect, useCallback, useRef } from 'react';
import io from 'socket.io-client';
import { FaLock, FaMoon, FaSun, FaPaperPlane, FaUsers, FaShieldAlt, FaSignOutAlt, FaPlay, FaExclamationCircle } from 'react-icons/fa';
import './App.css';
import { JPAKEProtocol } from './jpake.js';

// ===== Password pre-hash (for s mapping) =====
const hashPassword = async (password, salt) => {
  const encoder = new TextEncoder();
  const data = encoder.encode(`room:${salt}\x00pw:${password}`);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  return new Uint8Array(hashBuffer);
};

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
  const [showSecurityTooltip, setShowSecurityTooltip] = useState(false);
  const [formError, setFormError] = useState('');
  const [messageError, setMessageError] = useState('');
  const encoder = new TextEncoder();
  const kcTimeoutRef = useRef(null);

  // SecurityTooltip component
  const SecurityTooltip = ({ visible, serverUrl, onClose }) => {
    if (!visible) return null;

    const getProtocolStatusText = () => {
      switch (protocolState) {
        case 'complete': return 'Secure Session Active';
        case 'kc1_sent': case 'kc_wait': return 'Finalizing Encryption';
        case 'round2_sent': case 'round2_wait': return 'Negotiating Keys';
        case 'round1_sent': return 'Establishing Protocol';
        case 'ready': return 'Initializing Security';
        default: return 'Security Pending';
      }
    };

    const getEncryptionDetails = () => {
      if (!keyEstablished || !jpake) return null;
      return {
        algorithm: 'AES-256-GCM',
        keyExchange: 'J-PAKE (RFC 8236)',
        forward: 'Perfect Forward Secrecy',
        authentication: 'HMAC-SHA256'
      };
    };

    const encryptionDetails = getEncryptionDetails();

    return (
      <div className="security-tooltip-overlay" onClick={onClose}>
        <div className="security-tooltip" onClick={(e) => e.stopPropagation()}>
          <div className="security-tooltip-header">
            <FaShieldAlt className="security-tooltip-icon" />
            <h3>Connection Security Details</h3>
          </div>
          
          <div className="security-tooltip-content">
            <div className="security-detail">
              <label>Server Connection:</label>
              <span className="security-value">{serverUrl || 'Unknown'}</span>
            </div>
            
            <div className="security-detail">
              <label>Connection Status:</label>
              <span className={`security-status ${connected ? 'connected' : 'disconnected'}`}>
                {connected ? 'Connected' : 'Disconnected'}
              </span>
            </div>
            
            <div className="security-detail">
              <label>Protocol Status:</label>
              <span className="security-value">{getProtocolStatusText()}</span>
            </div>
            
            <div className="security-detail">
              <label>Room ID:</label>
              <span className="security-value">{roomId}</span>
            </div>
            
            <div className="security-detail">
              <label>Participants:</label>
              <span className="security-value">{participants.join(', ') || 'None'}</span>
            </div>
            
            {encryptionDetails && (
              <>
                <div className="security-separator"></div>
                <div className="security-section-title">Encryption Details</div>
                
                <div className="security-detail">
                  <label>Cipher:</label>
                  <span className="security-value">{encryptionDetails.algorithm}</span>
                </div>
                
                <div className="security-detail">
                  <label>Key Exchange:</label>
                  <span className="security-value">{encryptionDetails.keyExchange}</span>
                </div>
                
                <div className="security-detail">
                  <label>Forward Secrecy:</label>
                  <span className="security-value">{encryptionDetails.forward}</span>
                </div>
                
                <div className="security-detail">
                  <label>Authentication:</label>
                  <span className="security-value">{encryptionDetails.authentication}</span>
                </div>
              </>
            )}
          </div>
          
          <div className="security-tooltip-footer">
            <small>End-to-end encrypted communication</small>
          </div>
        </div>
      </div>
    );
  };

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('theme', theme);
  }, [theme]);

  useEffect(() => {
    const savedTheme = localStorage.getItem('theme') || 'light';
    setTheme(savedTheme);
    document.documentElement.setAttribute('data-theme', savedTheme);
  }, []);

  const toggleTheme = () => setTheme(prev => prev === 'light' ? 'dark' : 'light');

  const addLog = useCallback((message, type = 'info') => {
    const timestamp = new Date().toLocaleTimeString();
    setLogs(prev => [...prev, { timestamp, message, type }]);
    console.log(`[${type}] ${message}`);
  }, []);

  // Store server URL for tooltip
  const [serverUrl, setServerUrl] = useState('');

  const handleJoin = async () => {
    if (!username || !roomId || !password) {
      addLog('Please fill in all fields', 'error');
      return;
    }

    addLog('Securing password...', 'info');
    const passwordHash = await hashPassword(password, roomId);
    // Clear password from memory as soon as possible
    setPassword('');

    addLog('Connecting to server...', 'info');
    const SERVER_URL = process.env.REACT_APP_SERVER_URL || 'http://localhost:3001';
    setServerUrl(SERVER_URL);
    const newSocket = io(SERVER_URL, { transports: ['websocket', 'polling'] });

    let jpakeRef = null;

    newSocket.on('connect', () => {
      addLog('Connected to server', 'success');
      setConnected(true);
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

    newSocket.on('room_full', () => {
      addLog('Room is full (2 participants max).', 'error');
      newSocket.disconnect();
    });

    newSocket.on('ready_for_protocol', (data) => {
      addLog('Both parties present. Starting J-PAKE protocol...', 'success');
      setProtocolState('ready');
      // Note: isInitiator and peerName data available in data object if needed
      const sortedUsers = (data.participants || [username]).slice().sort();

      const ctxStr = `lockstep/v1|sid:${data.sessionId}|room:${roomId}|users:${sortedUsers.join(',')}`;
      const contextBytes = encoder.encode(ctxStr);
      const isAlice = username === sortedUsers[0];

      const jpakeInstance = new JPAKEProtocol(passwordHash, contextBytes, isAlice, sortedUsers[0], sortedUsers[1]);
      setJpake(jpakeInstance);
      jpakeRef = jpakeInstance;

      if (data.isInitiator) {
        addLog('You are the protocol initiator (joined first)', 'info');
        setTimeout(async () => {
          try {
            await startJPAKE(newSocket, jpakeInstance);
          } catch (e) {
            addLog(`Protocol start failed: ${e.message}`, 'error');
          }
        }, 300);
      } else {
        addLog('Waiting for protocol initiation from peer (they joined first)', 'info');
      }
    });

    newSocket.on('jpake_round1', async (data) => {
      addLog('Received Round 1 data from peer', 'info');
      await handleRound1(newSocket, data, jpakeRef || jpake);
    });

    newSocket.on('jpake_round2', async (data) => {
      addLog('Received Round 2 data from peer', 'info');
      await handleRound2(newSocket, data, jpakeRef || jpake);
    });

    // Key confirmation relay
    newSocket.on('kc1', async ({ tag }) => {
      try {
        // Peer is Alice for KC1
        const ok = await (jpakeRef || jpake).kcVerifyKC1U(true, tag);
        if (!ok) throw new Error('KC1 tag mismatch - incorrect password?');
        addLog('Key confirmation (KC_1_U) verified. Sending KC2...', 'success');
        const tag2 = await (jpakeRef || jpake).kcTagKC1U(false); // Send Bob tag as KC2
        newSocket.emit('kc2', { tag: tag2 });
        addLog('Session key established!', 'success');
        if (kcTimeoutRef.current) clearTimeout(kcTimeoutRef.current);
        setKeyEstablished(true);
        setProtocolState('complete');
      } catch (err) {
        addLog(`Key confirmation failed: ${err.message}`, 'error');
        if (kcTimeoutRef.current) clearTimeout(kcTimeoutRef.current);
        setFormError('Key confirmation failed - incorrect password?');
        setTimeout(() => handleDisconnect(), 2000);
      }
    });

    newSocket.on('kc2', async ({ tag }) => {
      try {
        // Peer is Bob for KC2
        const ok = await (jpakeRef || jpake).kcVerifyKC1U(false, tag);
        if (!ok) throw new Error('KC2 tag mismatch - incorrect password?');
        addLog('Key confirmation (KC_1_U) verified. Session established!', 'success');
        if (kcTimeoutRef.current) clearTimeout(kcTimeoutRef.current);
        setKeyEstablished(true);
        setProtocolState('complete');
      } catch (err) {
        addLog(`Key confirmation failed: ${err.message}`, 'error');
        if (kcTimeoutRef.current) clearTimeout(kcTimeoutRef.current);
        setFormError('Key confirmation failed - incorrect password?');
        setTimeout(() => handleDisconnect(), 2000);
      }
    });

    newSocket.on('secure_message', async (data) => {
      const jpakeToUse = jpakeRef || jpake;
      if (jpakeToUse && jpakeToUse.sessionKey) {
        try {
          const decrypted = await jpakeToUse.decrypt(data.message, data.ctr);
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
      const errorMsg = error?.message || error || 'Unknown error';
      addLog(`Socket error: ${errorMsg}`, 'error');

      // Show user-friendly error in form if not yet joined
      if (!joined) {
        setFormError(errorMsg);
      }
    });

    setSocket(newSocket);
  };

  const startJPAKE = async (sock, jpakeInstance) => {
    try {
      addLog('Generating Round 1 data...', 'info');
      const round1Data = await jpakeInstance.generateRound1();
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
        const round1Data = await jpakeToUse.generateRound1();
        addLog('Sending Round 1 data to peer', 'info');
        sock.emit('jpake_round1', round1Data);
        setProtocolState('round1_sent');
      }

      addLog('Processing peer Round 1 data...', 'info');
      await jpakeToUse.processRound1(data);
      addLog('Round 1 data verified successfully', 'success');

      // Deterministic ordering to avoid race: Alice sends Round 2 first; Bob waits
      if ((jpakeToUse).isAlice) {
        addLog('Generating Round 2 data...', 'info');
        const round2Data = await jpakeToUse.generateRound2();
        addLog('Sending Round 2 data to peer', 'info');
        sock.emit('jpake_round2', round2Data);
        setProtocolState('round2_sent');
      } else {
        addLog('Waiting for Alice to send Round 2...', 'info');
        setProtocolState('round2_wait');
      }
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
      // If we haven't generated our Round 2 yet (Bob's side), do it now and send
      if (jpakeToUse.state === 'round1_processed') {
        addLog('Generating Round 2 data...', 'info');
        const round2Data = await jpakeToUse.generateRound2();
        addLog('Sending Round 2 data to peer', 'info');
        sock.emit('jpake_round2', round2Data);
        setProtocolState('round2_sent');
      }

      await jpakeToUse.processRound2(data);
      addLog('Round 2 data verified successfully', 'success');
      addLog('Deriving session keys...', 'info');

      // Start KC timeout (30 seconds)
      if (kcTimeoutRef.current) clearTimeout(kcTimeoutRef.current);
      kcTimeoutRef.current = setTimeout(() => {
        if (!keyEstablished) {
          addLog('Key confirmation timeout - incorrect password?', 'error');
          setFormError('Key confirmation timeout - incorrect password?');
          setTimeout(() => handleDisconnect(), 2000);
        }
      }, 30000);

      // Use deterministic role to avoid deadlock: Alice sends KC1 first
      if ((jpakeToUse).isAlice) {
        addLog('Sending key confirmation (KC_1_U)...', 'info');
        const tag1 = await (jpakeToUse).kcTagKC1U(true); // Alice sends Alice tag as KC1
        sock.emit('kc1', { tag: tag1 });
        setProtocolState('kc1_sent');
      } else {
        setProtocolState('kc_wait');
      }
    } catch (err) {
      addLog(`Round 2 processing failed: ${err.message}`, 'error');
    }
  };

  const sendMessage = async () => {
    if (!inputMessage || !jpake || !keyEstablished) {
      console.error('sendMessage prerequisites:', { inputMessage, jpake: !!jpake, keyEstablished });
      return;
    }

    // Validate message size (50KB limit to match server)
    const messageSize = new TextEncoder().encode(inputMessage).length;
    const MAX_MESSAGE_SIZE = 48000; // Slightly under 50KB to account for encryption overhead
    if (messageSize > MAX_MESSAGE_SIZE) {
      const sizeKB = (messageSize / 1024).toFixed(1);
      const maxKB = (MAX_MESSAGE_SIZE / 1024).toFixed(1);
      setMessageError(`Message too large (${sizeKB} KB / ${maxKB} KB max)`);
      return;
    }

    try {
      setMessageError(''); // Clear any previous errors
      const { b64, ctr } = await jpake.encrypt(inputMessage);
      socket.emit('secure_message', { message: b64, ctr });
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
      setMessageError(`Failed to send: ${err.message}`);
    }
  };

  const handleDisconnect = () => {
    if (socket) {
      socket.disconnect();
      setSocket(null);
    }

    if (jpake) {
      jpake.cleanup();
    }

    // Clear KC timeout if exists
    if (kcTimeoutRef.current) {
      clearTimeout(kcTimeoutRef.current);
      kcTimeoutRef.current = null;
    }

    setConnected(false);
    setJoined(false);
    setKeyEstablished(false);
    setJpake(null);
    setProtocolState('waiting');
    setMessages([]);
    setLogs([]);
    setPassword('');
    setFormError('');
    setMessageError('');
  };

  return (
    <div className="app-container">
      <header className="app-header">
        <div className="app-title"><FaLock style={{ marginRight: '0.5rem' }} />Lockstep Chat</div>
        <button className="theme-toggle" onClick={toggleTheme}>{theme === 'light' ? <FaMoon /> : <FaSun />}</button>
      </header>
      <div className="main-content">
        {!joined ? (
          <div className="setup-container">
            <h2 className="setup-title">Join Secure Room</h2>
            <p className="setup-subtitle">Enter credentials to establish encrypted communication</p>
            {formError && (
              <div className="form-error">
                <FaExclamationCircle className="form-error-icon" />
                <span>{formError}</span>
              </div>
            )}
            <div className="form-group"><label className="form-label">Username</label><input className="form-input" type="text" value={username} onChange={(e) => { setUsername(e.target.value); setFormError(''); }} placeholder="Enter your username" /></div>
            <div className="form-group"><label className="form-label">Room ID</label><input className="form-input" type="text" value={roomId} onChange={(e) => { setRoomId(e.target.value); setFormError(''); }} placeholder="Enter room ID" /></div>
            <div className="form-group"><label className="form-label">Shared Password</label><input className="form-input" type="password" value={password} onChange={(e) => { setPassword(e.target.value); setFormError(''); }} placeholder="Enter shared password" /></div>
            <button onClick={handleJoin} className="btn btn-primary"><FaPlay style={{ marginRight: '0.5rem', fontSize: '0.875rem' }} />Join Room</button>
          </div>
        ) : keyEstablished ? (
          <div className="chat-container">
            <div className="chat-header">
              <div className="chat-info">
                <div className="chat-room">Room: {roomId}</div>
                <div className="chat-status"><FaUsers style={{ marginRight: '0.25rem', fontSize: '0.875rem' }} /><span>{participants.join(', ')}</span></div>
              </div>
              <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                <button 
                  className="icon-btn encryption-indicator" 
                  title="Click for security details"
                  onClick={() => setShowSecurityTooltip(true)}
                >
                  <FaShieldAlt />
                </button>
                <button onClick={handleDisconnect} className="icon-btn btn-danger" title="Disconnect"><FaSignOutAlt /></button>
              </div>
            </div>
            <div className="messages-container">
              {messages.map((msg, idx) => (
                <div key={idx} className={`message ${msg.isSelf ? 'own' : ''}`}>
                  <div className="message-content">
                    <div className="message-header"><span className="message-username">{msg.sender}</span><span className="message-time">{msg.timestamp}</span></div>
                    <div className="message-bubble">{msg.content}</div>
                  </div>
                </div>
              ))}
            </div>
            <div className="message-input-container">
              {messageError && (
                <div className="message-error">
                  <FaExclamationCircle className="message-error-icon" />
                  <span>{messageError}</span>
                </div>
              )}
              <div className="message-input-wrapper">
                <input className="message-input" type="text" value={inputMessage} onChange={(e) => { setInputMessage(e.target.value); setMessageError(''); }} onKeyDown={(e) => e.key === 'Enter' && sendMessage()} placeholder="Type encrypted message..." />
                <button onClick={sendMessage} className="send-button" aria-label="Send message"><FaPaperPlane /></button>
              </div>
            </div>
          </div>
        ) : (
          <div className="protocol-container">
            <h2 className="protocol-title">J-PAKE Protocol Status</h2>
            <div className="status-card"><div className="status-label">Connection Status</div><div className="status-value"><span className={`status-indicator ${connected ? 'ready' : 'waiting'}`}></span>{connected ? 'Connected' : 'Disconnected'}</div></div>
            <div className="status-card"><div className="status-label">Room</div><div className="status-value">{roomId}</div></div>
            <div className="status-card"><div className="status-label">Participants</div><div className="status-value">{participants.join(', ') || 'Waiting...'}</div></div>
            <div className="status-card"><div className="status-label">Protocol State</div><div className="status-value"><span className={`status-indicator ${protocolState}`}></span>
              {protocolState === 'waiting' && 'Waiting for peer...'}
              {protocolState === 'ready' && 'Initializing protocol...'}
              {protocolState === 'round1_sent' && 'Round 1 in progress...'}
              {protocolState === 'round2_sent' && 'Round 2 in progress...'}
              {protocolState === 'kc1_sent' && 'Key confirmation sent...'}
              {protocolState === 'kc_wait' && 'Waiting for peer confirmation...'}
              {protocolState === 'complete' && 'Key established!'}
            </div></div>
            <div className="protocol-log">{logs.slice(-10).map((log, idx) => (<div key={idx} className="log-entry">[{log.timestamp}] {log.message}</div>))}</div>
            <div style={{ display: 'flex', justifyContent: 'center', marginTop: '1.5rem' }}><button onClick={handleDisconnect} className="icon-btn btn-danger" title="Leave Room"><FaSignOutAlt /></button></div>
          </div>
        )}
      </div>
      
      {/* Security Tooltip */}
      <SecurityTooltip 
        visible={showSecurityTooltip} 
        serverUrl={serverUrl}
        onClose={() => setShowSecurityTooltip(false)}
      />
    </div>
  );
}

export default App;
