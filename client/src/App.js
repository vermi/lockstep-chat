/* global BigInt */
import React, { useState, useEffect, useCallback } from 'react';
import io from 'socket.io-client';
import { FaLock, FaMoon, FaSun, FaPaperPlane, FaUsers, FaShieldAlt, FaSignOutAlt, FaPlay } from 'react-icons/fa';
import './App.css';

// ===== Password pre-hash (for s mapping) =====
const hashPassword = async (password, salt) => {
  const encoder = new TextEncoder();
  const data = encoder.encode(`room:${salt}\x00pw:${password}`);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  return new Uint8Array(hashBuffer);
};

const secureClear = (data) => {
  if (data instanceof Uint8Array) data.fill(0);
  if (typeof data === 'string') {
    // Overwrite string by creating a new array and clearing it
    const encoder = new TextEncoder();
    const encoded = encoder.encode(data);
    encoded.fill(0);
  }
};

// ===== Encoding helpers =====
const utf8 = (s) => new TextEncoder().encode(s);
const concatBytes = (...arrs) => {
  const len = arrs.reduce((s, a) => s + a.length, 0);
  const out = new Uint8Array(len);
  let off = 0;
  for (const a of arrs) { out.set(a, off); off += a.length; }
  return out;
};
const bigIntToBytes = (n, len) => {
  let hex = n.toString(16);
  if (hex.length % 2) hex = '0' + hex;
  const raw = Uint8Array.from(hex.match(/../g).map(h => parseInt(h, 16)));
  if (raw.length > len) throw new Error('bigIntToBytes overflow');
  const out = new Uint8Array(len);
  out.set(raw, len - raw.length);
  return out;
};
const bytesToBigInt = (u8) => { let v = 0n; for (const b of u8) v = (v << 8n) | BigInt(b); return v; };

// ===== J-PAKE (RFC 8236) =====
class JPAKEProtocol {
  constructor(passwordHash, contextBytes, isAlice, aliceName, bobName) {
    this.passwordHash = new Uint8Array(passwordHash); // Create a copy
    this.contextBytes = contextBytes; // binds sessionId|room|users into ZKPs, AAD, HKDF
    this.isAlice = !!isAlice;         // role determined by sorted usernames
    this.aliceName = aliceName;
    this.bobName = bobName;

    // MODP 2048-bit (RFC 3526 group 14)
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
    // q-subgroup generator g = 2^2 mod p (then verify)
    this.g = this.modPow(2n, 2n, this.p);
    if (this.modPow(this.g, this.q, this.p) !== 1n || this.g === 1n) throw new Error('Bad generator');
    this.intLen = ((this.p.toString(16).length + 1) >> 1);

    this.x1 = null; this.x2 = null; // our exponents (x1 may be 0; x2 != 0)
    this.g1 = null; this.g2 = null; // our round-1 values
    this.peerG3 = null; this.peerG4 = null; // peer round-1 values
    this.g3 = null; this.g4 = null; // our combined (g3) and round-2 (A or B) value (g4)
    this.peerRound2 = null;          // peer A/B value

    this.sessionKey = null; this.encKey = null; this.macKey = null;
    this.seenIvs = new Set(); this.txCtr = 0n; this.rxCtrMax = -1n;

    // transcript parts are appended AFTER verifies to ensure both sides hash the same bytes
    this._txParts = [];
    this._r1_out = null; this._r2_out = null; // staged until counterpart verified

    // Track protocol state to prevent replay/out-of-order attacks
    this.state = 'init';
  }

  // ----- math -----
  generateRandomExponent() { // non-zero
    const blen = this.intLen;
    while (true) {
      const r = new Uint8Array(blen); crypto.getRandomValues(r);
      let x = 0n; for (const b of r) x = (x << 8n) | BigInt(b);
      x = x % this.q; if (x !== 0n) return x;
    }
  }
  generateRandomExponentAllowZero() { // may be zero
    const blen = this.intLen;
    const r = new Uint8Array(blen); crypto.getRandomValues(r);
    let x = 0n; for (const b of r) x = (x << 8n) | BigInt(b);
    return x % this.q;
  }
  inQSubgroup(y) { return (typeof y === 'bigint') && y >= 1n && y < this.p && this.modPow(y, this.q, this.p) === 1n; }
  modPow(base, exp, mod) {
    if (mod === 1n) return 0n;
    let r = 1n;
    base %= mod;
    while (exp > 0n) {
      if (exp & 1n) r = (r * base) % mod;
      exp >>= 1n;
      base = (base * base) % mod;
    }
    return r;
  }
  modInverse(a, m) {
    const eg = (a, b) => {
      if (a === 0n) return [b, 0n, 1n];
      const [g, x1, y1] = eg(b % a, a);
      return [g, y1 - (b / a) * x1, x1];
    };
    const [g, x] = eg(a % m, m);
    if (g !== 1n) throw new Error('no inverse');
    return (x % m + m) % m;
  }

  // ----- transcript -----
  _push(tagBytes, ...elts) { this._txParts.push(concatBytes(tagBytes, ...elts)); }
  async _txHash() { const data = this._txParts.length ? concatBytes(...this._txParts) : new Uint8Array(0); const h = await crypto.subtle.digest('SHA-256', data); return new Uint8Array(h); }
  encodeCtr(ctr) { const out = new Uint8Array(8); for (let i = 7; i >= 0; i--) { out[i] = Number(ctr & 0xffn); ctr >>= 8n; } return out; }

  // ----- ZKP challenge (binds context + transcript-so-far) -----
  async challengeHash(generator, value, V, label) {
    const L = this.intLen; const th = await this._txHash();
    const h = await crypto.subtle.digest('SHA-256', concatBytes(
      bigIntToBytes(this.p, L), bigIntToBytes(this.q, L),
      bigIntToBytes(generator, L), bigIntToBytes(value, L), bigIntToBytes(V, L),
      this.contextBytes, th, utf8(label)
    ));
    return bytesToBigInt(new Uint8Array(h)) % this.q;
  }
  async generateZKP(exponent, generator, value, label) {
    const v = this.generateRandomExponentAllowZero();
    const V = this.modPow(generator, v, this.p);
    const h = await this.challengeHash(generator, value, V, label);
    let r = (v - (exponent * h)) % this.q;
    if (r < 0n) r += this.q;
    return { V: V.toString(16), r: r.toString(16) };
  }
  async verifyZKP(generator, value, zkp, label) {
    const V = BigInt('0x' + zkp.V);
    const r = BigInt('0x' + zkp.r);
    // Verify V is in the correct subgroup
    if (!this.inQSubgroup(V)) return false;

    const h = await this.challengeHash(generator, value, V, label);
    const gR = this.modPow(generator, r, this.p);
    const xH = this.modPow(value, h, this.p);
    return ((gR * xH) % this.p) === V;
  }

  // ----- Round 1 -----
  async generateRound1() {
    if (this.state !== 'init') throw new Error('Invalid state for round1 generation');

    // RFC 8236: x1 ∈ [0,q-1], x2 ∈ [1,q-1]
    this.x1 = this.generateRandomExponentAllowZero();
    this.x2 = this.generateRandomExponent();
    this.g1 = this.modPow(this.g, this.x1, this.p);
    this.g2 = this.modPow(this.g, this.x2, this.p);

    // Verify values are in the correct subgroup
    if (!this.inQSubgroup(this.g1) || !this.inQSubgroup(this.g2)) {
      throw new Error('Generated values not in subgroup');
    }

    const zkp1 = await this.generateZKP(this.x1, this.g, this.g1, 'round1/x1');
    const zkp2 = await this.generateZKP(this.x2, this.g, this.g2, 'round1/x2');
    // stage R1|OUT; we will append after we verify peer R1 so both sides hash same bytes
    this._r1_out = { g1: this.g1, g2: this.g2, zkp1, zkp2 };
    this.state = 'round1_generated';
    return { g1: this.g1.toString(16), g2: this.g2.toString(16), zkp1, zkp2 };
  }

  async processRound1(peerData) {
    if (this.state !== 'round1_generated') throw new Error('Invalid state for round1 processing');

    // map peer g1,g2 -> RFC g3,g4 from our perspective
    this.peerG3 = BigInt('0x' + peerData.g1);
    this.peerG4 = BigInt('0x' + peerData.g2);

    if (!this.inQSubgroup(this.peerG3) || !this.inQSubgroup(this.peerG4)) {
      throw new Error('Peer R1 not in subgroup');
    }
    if (this.peerG4 === 1n) throw new Error('Peer second generator is identity');

    if (!await this.verifyZKP(this.g, this.peerG3, peerData.zkp1, 'round1/x1')) {
      throw new Error('R1 ZKP1 fail');
    }
    if (!await this.verifyZKP(this.g, this.peerG4, peerData.zkp2, 'round1/x2')) {
      throw new Error('R1 ZKP2 fail');
    }

    // --- Canonical R1 transcript: always [Alice’s g1,g2] then [Bob’s g3,g4] ---
    const L = this.intLen;
    if (!this._r1_out) throw new Error('Local R1 not generated');

    const ours = this._r1_out; // { g1, g2, zkp1, zkp2 }
    if (this.isAlice) {
      // we are Alice: ours first as R1|A, then peer as R1|B
      this._push(utf8('R1|A'),
        bigIntToBytes(ours.g1, L), bigIntToBytes(ours.g2, L),
        utf8(ours.zkp1.V), utf8(ours.zkp1.r),
        utf8(ours.zkp2.V), utf8(ours.zkp2.r)
      );
      this._push(utf8('R1|B'),
        bigIntToBytes(this.peerG3, L), bigIntToBytes(this.peerG4, L),
        utf8(peerData.zkp1.V), utf8(peerData.zkp1.r),
        utf8(peerData.zkp2.V), utf8(peerData.zkp2.r)
      );
    } else {
      // we are Bob: peer (Alice) first as R1|A, then ours as R1|B
      this._push(utf8('R1|A'),
        bigIntToBytes(this.peerG3, L), bigIntToBytes(this.peerG4, L),
        utf8(peerData.zkp1.V), utf8(peerData.zkp1.r),
        utf8(peerData.zkp2.V), utf8(peerData.zkp2.r)
      );
      this._push(utf8('R1|B'),
        bigIntToBytes(ours.g1, L), bigIntToBytes(ours.g2, L),
        utf8(ours.zkp1.V), utf8(ours.zkp1.r),
        utf8(ours.zkp2.V), utf8(ours.zkp2.r)
      );
    }

    this.state = 'round1_processed';
    return true;
  }

  // map passwordHash bytes into Z_q scalar using HKDF to ensure proper distribution
  async passwordHashToScalar() {
    const info = utf8('JPAKE-pw-to-scalar');
    const baseKey = await crypto.subtle.importKey('raw', this.passwordHash, 'HKDF', false, ['deriveBits']);

    // Calculate the number of bytes needed to represent q, then convert to bits
    const bitLength = this.q.toString(2).length;
    // Round up to the nearest multiple of 8
    const derivedBitLength = Math.ceil(bitLength / 8) * 8;

    const bits = await crypto.subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info },
      baseKey,
      derivedBitLength
    );

    const derivedBytes = new Uint8Array(bits);
    const x = bytesToBigInt(derivedBytes) % (this.q - 1n);
    return x + 1n; // ensure s in [1, q-1]
  }

  // ----- Round 2 -----
  async generateRound2() {
    if (this.state !== 'round1_processed') throw new Error('Invalid state for round2 generation');
    if (!this.g1 || !this.peerG3 || !this.peerG4 || !this.x2) throw new Error('R2 preconditions');

    const L = this.intLen;
    // Alice: combined = g1*g3*g4; Bob: combined = g1*g2*g3
    const combined = this.isAlice ?
      ((this.g1 * this.peerG3 % this.p) * this.peerG4 % this.p) :
      ((this.peerG3 * this.peerG4 % this.p) * this.g1 % this.p);

    if (!this.inQSubgroup(combined) || combined === 1n) throw new Error('Bad combined generator');

    const s = await this.passwordHashToScalar();
    const x2s = (this.x2 * s) % this.q;
    const AorB = this.modPow(combined, x2s, this.p);

    // Verify the result is in the correct subgroup and not identity
    if (!this.inQSubgroup(AorB) || AorB === 1n) throw new Error('AorB not valid');

    const zkp = await this.generateZKP(x2s, combined, AorB, 'round2/x2s');
    this.g3 = combined;
    this.g4 = AorB;
    this._r2_out = { val: AorB, zkp };
    this.state = 'round2_generated';

    return { A: AorB.toString(16), zkpA: zkp };
  }

  async processRound2(peerData) {
    if (this.state !== 'round2_generated') throw new Error('Invalid state for round2 processing');

    this.peerRound2 = BigInt('0x' + peerData.A);

    // Verify the peer value is in the correct subgroup
    if (!this.inQSubgroup(this.peerRound2)) {
      throw new Error('Peer R2 not in subgroup');
    }

    // Calculate the combined generator the peer should have used
    // If we are Alice, peer is Bob → Bob used (g1*g2*g3)^(x4*s)
    // If we are Bob, peer is Alice → Alice used (g1*g3*g4)^(x2*s)
    const peerCombined = this.isAlice
      ? ((this.g1 * this.g2 % this.p) * this.peerG3 % this.p)  // Alice verifying Bob's B: g1*g2*g3
      : ((this.peerG3 * this.g1 % this.p) * this.g2 % this.p); // Bob verifying Alice's A: g1*g3*g4

    if (!this.inQSubgroup(peerCombined)) {
      throw new Error('Peer combined not in subgroup');
    }

    if (!await this.verifyZKP(peerCombined, this.peerRound2, peerData.zkpA, 'round2/x2s')) {
      throw new Error('R2 ZKP fail');
    }

    // --- Canonical R2 transcript ---
    if (!this._r2_out) throw new Error('Local R2 not generated');
    const L = this.intLen;
    const my = this._r2_out;
    if (this.isAlice) {
      this._push(utf8('R2|A'),
        bigIntToBytes(my.val, L), utf8(my.zkp.V), utf8(my.zkp.r)
      );
      this._push(utf8('R2|B'),
        bigIntToBytes(this.peerRound2, L), utf8(peerData.zkpA.V), utf8(peerData.zkpA.r)
      );
    } else {
      this._push(utf8('R2|A'),
        bigIntToBytes(this.peerRound2, L), utf8(peerData.zkpA.V), utf8(peerData.zkpA.r)
      );
      this._push(utf8('R2|B'),
        bigIntToBytes(my.val, L), utf8(my.zkp.V), utf8(my.zkp.r)
      );
    }

    this.state = 'round2_processed';
    return await this.calculateSessionKey();
  }

  // ----- Key derivation per RFC: Ka/Kb and HKDF over transcript -----
  async calculateSessionKey() {
    const s = await this.passwordHashToScalar();
    const x2s = (this.x2 * s) % this.q;
    let k;

    if (this.isAlice) {
      // K = (B / g4^(x2*s))^x2
      const divisor = this.modPow(this.peerG4, x2s, this.p);
      const inv = this.modInverse(divisor, this.p);
      const adjusted = (this.peerRound2 * inv) % this.p;
      k = this.modPow(adjusted, this.x2, this.p);
    } else {
      // K = (A / g2^(x2*s))^x2, where g2 is Alice's second value (peerG4)
      const divisor = this.modPow(this.peerG4, x2s, this.p);
      const inv = this.modInverse(divisor, this.p);
      const adjusted = (this.peerRound2 * inv) % this.p;
      k = this.modPow(adjusted, this.x2, this.p);
    }

    if (!this.inQSubgroup(k)) throw new Error('Session key not in subgroup');

    const { encKey, macKey } = await this.deriveKeysHKDF(k);
    this.encKey = encKey;
    this.macKey = macKey;
    this.kcKey = await this.deriveKCKey(k);
    this.sessionKey = encKey;

    this.state = 'keys_calculated';
    return this.encKey;
  }

  async deriveKeysHKDF(k) {
    const L = this.intLen;
    const ikm = bigIntToBytes(k, L);
    const baseKey = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
    const salt = await this._txHash(); // bind full transcript
    const info = utf8('lockstep/v1:enc|mac');
    const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, baseKey, 512);
    const out = new Uint8Array(bits);
    return { encKey: out.slice(0, 32), macKey: out.slice(32, 64) };
  }

  // Derive dedicated key for key confirmation (k')
  async deriveKCKey(k) {
    const L = this.intLen;
    const ikm = bigIntToBytes(k, L);
    const baseKey = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
    const salt = await this._txHash();
    const info = utf8('lockstep/v1:kc');
    const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, baseKey, 256);
    return new Uint8Array(bits);
  }

  // ----- RFC-style KC_1_U MAC (two-step to avoid deadlock) -----
  async kcTagKC1U(isAliceTag) {
    const L = this.intLen;
    // Map values consistently to protocol roles: Alice's g1,g2 and Bob's g3,g4
    const a1 = this.isAlice ? this.g1 : this.peerG3; // Alice's g1
    const a2 = this.isAlice ? this.g2 : this.peerG4; // Alice's g2
    const b3 = this.isAlice ? this.peerG3 : this.g1; // Bob's g3
    const b4 = this.isAlice ? this.peerG4 : this.g2; // Bob's g4

    const kcKey = await crypto.subtle.importKey('raw', this.kcKey || this.macKey, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const aliceName = this.aliceName;
    const bobName = this.bobName;

    const data = isAliceTag
      ? concatBytes(
        utf8('KC_1_U'), utf8(aliceName), utf8(bobName),
        bigIntToBytes(a1, L), bigIntToBytes(a2, L),
        bigIntToBytes(b3, L), bigIntToBytes(b4, L)
      )
      : concatBytes(
        utf8('KC_1_U'), utf8(bobName), utf8(aliceName),
        bigIntToBytes(b3, L), bigIntToBytes(b4, L),
        bigIntToBytes(a1, L), bigIntToBytes(a2, L)
      );

    const sig = await crypto.subtle.sign('HMAC', kcKey, data);
    return btoa(String.fromCharCode(...new Uint8Array(sig)));
  }

  async kcVerifyKC1U(isPeerAliceTag, tagB64FromPeer) {
    const expected = await this.kcTagKC1U(isPeerAliceTag);
    if (expected.length !== tagB64FromPeer.length) {
      // Still compute to avoid timing leaks but return false
      await this.kcTagKC1U(isPeerAliceTag);
      return false;
    }

    // Constant-time comparison to prevent timing attacks
    let result = 0;
    for (let i = 0; i < expected.length; i++) {
      result |= expected.charCodeAt(i) ^ tagB64FromPeer.charCodeAt(i);
    }
    return result === 0;
  }

  // ----- AEAD -----
  async encrypt(plaintext) {
    if (!this.encKey) throw new Error('No session key established');

    this.txCtr += 1n;
    const aad = concatBytes(this.contextBytes, this.encodeCtr(this.txCtr));

    // Use a combination of random and counter-based IV
    const iv = new Uint8Array(12);
    crypto.getRandomValues(iv.subarray(0, 4)); // 4 bytes random
    // Set remaining 8 bytes as counter
    const counterView = new DataView(iv.buffer, 4, 8);
    counterView.setBigUint64(0, this.txCtr);

    const key = await crypto.subtle.importKey('raw', this.encKey, { name: 'AES-GCM' }, false, ['encrypt']);
    const enc = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 },
      key,
      utf8(plaintext)
    );

    const combined = new Uint8Array(iv.length + enc.byteLength);
    combined.set(iv, 0);
    combined.set(new Uint8Array(enc), iv.length);

    return { b64: btoa(String.fromCharCode(...combined)), ctr: this.txCtr.toString() };
  }

  async decrypt(ciphertext, ctrStr) {
    if (!this.encKey) throw new Error('No session key established');

    const combined = Uint8Array.from(atob(ciphertext), c => c.charCodeAt(0));
    const iv = combined.slice(0, 12);
    const enc = combined.slice(12);

    const ctr = ctrStr ? BigInt(ctrStr) : 0n;
    if (ctr <= this.rxCtrMax) throw new Error('Out-of-order/replay');
    this.rxCtrMax = ctr;

    const aad = concatBytes(this.contextBytes, this.encodeCtr(ctr));

    // Check for IV reuse using a limited-size set with expiration
    const ivKey = Array.from(iv).map(b => b.toString(16).padStart(2, '0')).join('');
    if (this.seenIvs.has(ivKey)) throw new Error('IV reuse');

    // Limit the size of seen IVs to prevent memory exhaustion
    if (this.seenIvs.size > 1000) {
      this.seenIvs = new Set(Array.from(this.seenIvs).slice(-500));
    }
    this.seenIvs.add(ivKey);

    const key = await crypto.subtle.importKey('raw', this.encKey, { name: 'AES-GCM' }, false, ['decrypt']);
    const dec = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 },
      key,
      enc
    );

    return new TextDecoder().decode(dec);
  }

  // Clean up sensitive data
  cleanup() {
    if (this.passwordHash) secureClear(this.passwordHash);
    if (this.encKey) secureClear(this.encKey);
    if (this.macKey) secureClear(this.macKey);
    if (this.sessionKey && this.sessionKey !== this.encKey) secureClear(this.sessionKey);

    // Clear bigints by setting to 0
    this.x1 = 0n;
    this.x2 = 0n;
    this.g1 = 0n;
    this.g2 = 0n;
    this.peerG3 = 0n;
    this.peerG4 = 0n;
    this.g3 = 0n;
    this.g4 = 0n;
    this.peerRound2 = 0n;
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
  const [isInitiator, setIsInitiator] = useState(false);
  const [peerName, setPeerName] = useState('');
  const [showSecurityTooltip, setShowSecurityTooltip] = useState(false);
  const encoder = new TextEncoder();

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
      setIsInitiator(!!data.isInitiator);
      const sortedUsers = (data.participants || [username]).slice().sort();
      const other = sortedUsers.find(n => n !== username) || '';
      setPeerName(other);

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
        if (!ok) throw new Error('KC1 tag mismatch');
        addLog('Key confirmation (KC_1_U) verified. Sending KC2...', 'success');
        const tag2 = await (jpakeRef || jpake).kcTagKC1U(false); // Send Bob tag as KC2
        newSocket.emit('kc2', { tag: tag2 });
        addLog('Session key established!', 'success');
        setKeyEstablished(true);
        setProtocolState('complete');
      } catch (err) {
        addLog(`Key confirmation failed: ${err.message}`, 'error');
      }
    });

    newSocket.on('kc2', async ({ tag }) => {
      try {
        // Peer is Bob for KC2
        const ok = await (jpakeRef || jpake).kcVerifyKC1U(false, tag);
        if (!ok) throw new Error('KC2 tag mismatch');
        addLog('Key confirmation (KC_1_U) verified. Session established!', 'success');
        setKeyEstablished(true);
        setProtocolState('complete');
      } catch (err) {
        addLog(`Key confirmation failed: ${err.message}`, 'error');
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
      addLog(`Socket error: ${error}`, 'error');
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

    try {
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
        <div className="app-title"><FaLock style={{ marginRight: '0.5rem' }} />Lockstep Chat</div>
        <button className="theme-toggle" onClick={toggleTheme}>{theme === 'light' ? <FaMoon /> : <FaSun />}</button>
      </header>
      <div className="main-content">
        {!joined ? (
          <div className="setup-container">
            <h2 className="setup-title">Join Secure Room</h2>
            <p className="setup-subtitle">Enter credentials to establish encrypted communication</p>
            <div className="form-group"><label className="form-label">Username</label><input className="form-input" type="text" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Enter your username" /></div>
            <div className="form-group"><label className="form-label">Room ID</label><input className="form-input" type="text" value={roomId} onChange={(e) => setRoomId(e.target.value)} placeholder="Enter room ID" /></div>
            <div className="form-group"><label className="form-label">Shared Password</label><input className="form-input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Enter shared password" /></div>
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
              <input className="message-input" type="text" value={inputMessage} onChange={(e) => setInputMessage(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && sendMessage()} placeholder="Type encrypted message..." />
              <button onClick={sendMessage} className="send-button" aria-label="Send message"><FaPaperPlane /></button>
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
