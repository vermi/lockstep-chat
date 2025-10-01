// tests/security.test.js
import { describe, test, expect, beforeAll, afterAll, afterEach } from "@jest/globals";
import { io } from "socket.io-client";
import { spawn } from "child_process";
import { JPAKEProtocol } from "../src/jpake.js";
import { hashPassword, makeContext } from "./helpers.js";

// Server management
let serverProcess = null;
const SERVER_PORT = 3003; // Different port for security tests
const SERVER_URL = `http://localhost:${SERVER_PORT}`;

beforeAll(async () => {
  await new Promise((resolve, reject) => {
    serverProcess = spawn("node", ["server.js"], {
      cwd: "../server",
      env: { ...process.env, PORT: SERVER_PORT },
      stdio: "ignore"
    });

    serverProcess.on("error", reject);

    setTimeout(() => {
      if (serverProcess.exitCode !== null) {
        reject(new Error("Server failed to start"));
      } else {
        resolve();
      }
    }, 2000);
  });
}, 10000);

afterAll(async () => {
  if (serverProcess) {
    serverProcess.kill();
    await new Promise(resolve => {
      serverProcess.on("exit", resolve);
      setTimeout(resolve, 1000);
    });
  }
}, 5000);

function createSocket() {
  return io(SERVER_URL, {
    transports: ["websocket"],
    reconnection: false
  });
}

function waitForEvent(socket, event, timeout = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timeout waiting for event: ${event}`));
    }, timeout);

    socket.once(event, (data) => {
      clearTimeout(timer);
      resolve(data);
    });
  });
}

async function createTestClient(roomId, username) {
  const socket = createSocket();

  await new Promise((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("connect_error", reject);
    setTimeout(() => reject(new Error("Connection timeout")), 3000);
  });

  socket.emit("join_room", { roomId, username });
  const joinData = await waitForEvent(socket, "room_joined");

  return { socket, joinData };
}

describe("Security: Input Validation - Room ID", () => {
  let socket;

  afterEach(() => {
    if (socket) socket.disconnect();
  });

  test("rejects empty room ID", async () => {
    socket = createSocket();
    await new Promise(resolve => socket.once("connect", resolve));

    socket.emit("join_room", { roomId: "", username: "alice" });
    const error = await waitForEvent(socket, "error");

    expect(error.message).toMatch(/room id/i);
  });

  test("rejects null/undefined room ID", async () => {
    socket = createSocket();
    await new Promise(resolve => socket.once("connect", resolve));

    socket.emit("join_room", { roomId: null, username: "alice" });
    const error = await waitForEvent(socket, "error");

    expect(error.message).toMatch(/room id/i);
  });

  test("rejects room ID with special characters", async () => {
    socket = createSocket();
    await new Promise(resolve => socket.once("connect", resolve));

    socket.emit("join_room", { roomId: "test<script>alert(1)</script>", username: "alice" });
    const error = await waitForEvent(socket, "error");

    expect(error.message).toMatch(/invalid characters/i);
  });

  test("rejects room ID exceeding length limit", async () => {
    socket = createSocket();
    await new Promise(resolve => socket.once("connect", resolve));

    const longRoomId = "a".repeat(65);
    socket.emit("join_room", { roomId: longRoomId, username: "alice" });
    const error = await waitForEvent(socket, "error");

    expect(error.message).toMatch(/64 characters/i);
  });

  test("accepts valid alphanumeric room ID with hyphens and underscores", async () => {
    socket = createSocket();
    await new Promise(resolve => socket.once("connect", resolve));

    socket.emit("join_room", { roomId: "valid-room_123", username: "alice" });
    const joinData = await waitForEvent(socket, "room_joined");

    expect(joinData.roomId).toBe("valid-room_123");
  });
});

describe("Security: Input Validation - Username", () => {
  let socket;

  afterEach(() => {
    if (socket) socket.disconnect();
  });

  test("rejects empty username", async () => {
    socket = createSocket();
    await new Promise(resolve => socket.once("connect", resolve));

    socket.emit("join_room", { roomId: "test", username: "" });
    const error = await waitForEvent(socket, "error");

    expect(error.message).toMatch(/username/i);
  });

  test("rejects username exceeding length limit", async () => {
    socket = createSocket();
    await new Promise(resolve => socket.once("connect", resolve));

    const longUsername = "a".repeat(33);
    socket.emit("join_room", { roomId: "test", username: longUsername });
    const error = await waitForEvent(socket, "error");

    expect(error.message).toMatch(/32 characters/i);
  });

  test("sanitizes username with dangerous characters", async () => {
    socket = createSocket();
    await new Promise(resolve => socket.once("connect", resolve));

    socket.emit("join_room", { roomId: "test-sanitize", username: "<script>evil</script>" });
    const joinData = await waitForEvent(socket, "room_joined");

    // Username should be sanitized (< > removed)
    expect(joinData.participants[0]).not.toContain("<");
    expect(joinData.participants[0]).not.toContain(">");
  });

  test("rejects username that becomes empty after sanitization", async () => {
    socket = createSocket();
    await new Promise(resolve => socket.once("connect", resolve));

    socket.emit("join_room", { roomId: "test", username: "  <>  " });
    const error = await waitForEvent(socket, "error");

    expect(error.message).toMatch(/empty|sanitization/i);
  });
});

describe("Security: Message Size Limits", () => {
  let clientA, clientB;

  afterEach(() => {
    if (clientA?.socket) clientA.socket.disconnect();
    if (clientB?.socket) clientB.socket.disconnect();
  });

  test("rejects oversized message payload", async () => {
    const socket = createSocket();
    await new Promise(resolve => socket.once("connect", resolve));

    // Create a payload larger than 50KB limit
    const largePayload = "x".repeat(51000);
    const errorPromise = waitForEvent(socket, "error");

    socket.emit("join_room", {
      roomId: "test",
      username: "alice",
      extraData: largePayload
    });

    const error = await errorPromise;
    expect(error.message).toMatch(/too large/i);

    socket.disconnect();
  });
});

describe("Security: Protocol Authorization", () => {
  let socket;

  afterEach(() => {
    if (socket) socket.disconnect();
  });

  test("rejects protocol messages before joining room", async () => {
    socket = createSocket();
    await new Promise(resolve => socket.once("connect", resolve));

    // Try to send protocol message without joining
    const errorPromise = waitForEvent(socket, "error");
    socket.emit("jpake_round1", { g1: "fake", g2: "fake" });

    const error = await errorPromise;
    expect(error.message).toMatch(/not authorized|join a room/i);
  });

  test("prevents unauthorized secure message relay", async () => {
    socket = createSocket();
    await new Promise(resolve => socket.once("connect", resolve));

    // Try to send secure message without joining room
    const errorPromise = waitForEvent(socket, "error");
    socket.emit("secure_message", { message: "fake", ctr: "0" });

    const error = await errorPromise;
    expect(error.message).toMatch(/not authorized|join a room/i);
  });
});

describe("Security: Cryptographic Attack Resistance", () => {
  test("detects tampered Round 1 ZKP commitment (V value)", async () => {
    const password = "test";
    const roomId = "attack-r1-v";
    const ctx = makeContext("sess", roomId, "alice", "bob");
    const phA = await hashPassword(password, roomId);
    const phB = await hashPassword(password, roomId);

    const A = new JPAKEProtocol(phA, ctx, true, "alice", "bob");
    const B = new JPAKEProtocol(phB, ctx, false, "alice", "bob");

    const r1A = await A.generateRound1();
    await B.generateRound1();

    // Tamper with V in zkp1 (change last character)
    r1A.zkp1.V = r1A.zkp1.V.slice(0, -1) + "f";

    await expect(B.processRound1(r1A)).rejects.toThrow(/R1 ZKP1 fail/i);
  });

  test("detects tampered Round 1 ZKP response (r value)", async () => {
    const password = "test";
    const roomId = "attack-r1-r";
    const ctx = makeContext("sess", roomId, "alice", "bob");
    const phA = await hashPassword(password, roomId);
    const phB = await hashPassword(password, roomId);

    const A = new JPAKEProtocol(phA, ctx, true, "alice", "bob");
    const B = new JPAKEProtocol(phB, ctx, false, "alice", "bob");

    const r1A = await A.generateRound1();
    await B.generateRound1();

    // Tamper with r in zkp2
    r1A.zkp2.r = r1A.zkp2.r.replace(/[0-9a-f]$/, "0");

    await expect(B.processRound1(r1A)).rejects.toThrow(/R1 ZKP2 fail/i);
  });

  test("detects tampered Round 2 ZKP", async () => {
    const password = "test";
    const roomId = "attack-r2";
    const ctx = makeContext("sess", roomId, "alice", "bob");
    const phA = await hashPassword(password, roomId);
    const phB = await hashPassword(password, roomId);

    const A = new JPAKEProtocol(phA, ctx, true, "alice", "bob");
    const B = new JPAKEProtocol(phB, ctx, false, "alice", "bob");

    // Complete Round 1
    const r1A = await A.generateRound1();
    const r1B = await B.generateRound1();
    await A.processRound1(r1B);
    await B.processRound1(r1A);

    // Generate and tamper Round 2
    const r2A = await A.generateRound2();
    await B.generateRound2();

    // Tamper with zkpA response
    const tampered = {
      A: r2A.A,
      zkpA: {
        V: r2A.zkpA.V,
        r: r2A.zkpA.r.slice(0, -4) + "dead"
      }
    };

    await expect(B.processRound2(tampered)).rejects.toThrow(/R2 ZKP fail/i);
  });

  test("rejects Round 2 value not in q-subgroup", async () => {
    const password = "test";
    const roomId = "attack-subgroup";
    const ctx = makeContext("sess", roomId, "alice", "bob");
    const phA = await hashPassword(password, roomId);
    const phB = await hashPassword(password, roomId);

    const A = new JPAKEProtocol(phA, ctx, true, "alice", "bob");
    const B = new JPAKEProtocol(phB, ctx, false, "alice", "bob");

    const r1A = await A.generateRound1();
    const r1B = await B.generateRound1();
    await A.processRound1(r1B);
    await B.processRound1(r1A);

    await A.generateRound2();
    await B.generateRound2();

    // Try to inject a value outside the subgroup (p-1 is not in q-subgroup for safe primes)
    const badValue = (A.p - 1n).toString(16);
    const badPayload = {
      A: badValue,
      zkpA: { V: "0", r: "0" } // Will fail ZKP check anyway
    };

    await expect(B.processRound2(badPayload)).rejects.toThrow();
  });
});

describe("Security: Context Binding Attacks", () => {
  test("prevents cross-room attack via context mismatch", async () => {
    const password = "shared-pw";
    const phA = await hashPassword(password, "room-A");
    const phB = await hashPassword(password, "room-B");

    // Same session ID but different rooms
    const ctxA = makeContext("sess", "room-A", "alice", "bob");
    const ctxB = makeContext("sess", "room-B", "alice", "bob");

    const A = new JPAKEProtocol(phA, ctxA, true, "alice", "bob");
    const B = new JPAKEProtocol(phB, ctxB, false, "alice", "bob");

    const r1A = await A.generateRound1();
    await B.generateRound1();

    // B tries to process A's Round 1 from different room
    await expect(B.processRound1(r1A)).rejects.toThrow(/R1 ZKP/i);
  });

  test("prevents cross-session attack via session ID binding", async () => {
    const password = "shared-pw";
    const roomId = "same-room";
    const phA = await hashPassword(password, roomId);
    const phB = await hashPassword(password, roomId);

    // Different session IDs
    const ctxA = makeContext("session-1", roomId, "alice", "bob");
    const ctxB = makeContext("session-2", roomId, "alice", "bob");

    const A = new JPAKEProtocol(phA, ctxA, true, "alice", "bob");
    const B = new JPAKEProtocol(phB, ctxB, false, "alice", "bob");

    const r1A = await A.generateRound1();
    await B.generateRound1();

    // Different session IDs should cause ZKP failure
    await expect(B.processRound1(r1A)).rejects.toThrow(/R1 ZKP/i);
  });

  test("prevents participant substitution attack", async () => {
    const password = "test";
    const roomId = "test-room";
    const phA = await hashPassword(password, roomId);
    const phMallory = await hashPassword(password, roomId);

    // Alice expects to talk to Bob
    const ctxA = makeContext("sess", roomId, "alice", "bob");
    // Mallory tries to impersonate Bob
    const ctxMallory = makeContext("sess", roomId, "alice", "mallory");

    const A = new JPAKEProtocol(phA, ctxA, true, "alice", "bob");
    const Mallory = new JPAKEProtocol(phMallory, ctxMallory, false, "alice", "mallory");

    const r1A = await A.generateRound1();
    await Mallory.generateRound1();

    // Different participant names in context should fail
    await expect(Mallory.processRound1(r1A)).rejects.toThrow(/R1 ZKP/i);
  });
});

describe("Security: Replay and Reorder Protection", () => {
  test("rejects replayed encrypted message", async () => {
    const password = "test";
    const roomId = "replay-test";
    const ctx = makeContext("sess", roomId, "alice", "bob");
    const phA = await hashPassword(password, roomId);
    const phB = await hashPassword(password, roomId);

    const A = new JPAKEProtocol(phA, ctx, true, "alice", "bob");
    const B = new JPAKEProtocol(phB, ctx, false, "alice", "bob");

    // Complete protocol
    const r1A = await A.generateRound1();
    const r1B = await B.generateRound1();
    await A.processRound1(r1B);
    await B.processRound1(r1A);

    const r2A = await A.generateRound2();
    const r2B = await B.generateRound2();
    await B.processRound2({ A: r2A.A, zkpA: r2A.zkpA });
    await A.processRound2({ A: r2B.A, zkpA: r2B.zkpA });

    // Send and decrypt message
    const msg = "original message";
    const ct = await A.encrypt(msg);
    expect(await B.decrypt(ct.b64, ct.ctr)).toBe(msg);

    // Replay should fail
    await expect(B.decrypt(ct.b64, ct.ctr)).rejects.toThrow(/IV reuse|replay|Out-of-order/i);
  });

  test("rejects out-of-order encrypted messages", async () => {
    const password = "test";
    const roomId = "ooo-test";
    const ctx = makeContext("sess", roomId, "alice", "bob");
    const phA = await hashPassword(password, roomId);
    const phB = await hashPassword(password, roomId);

    const A = new JPAKEProtocol(phA, ctx, true, "alice", "bob");
    const B = new JPAKEProtocol(phB, ctx, false, "alice", "bob");

    // Complete protocol
    const r1A = await A.generateRound1();
    const r1B = await B.generateRound1();
    await A.processRound1(r1B);
    await B.processRound1(r1A);

    const r2A = await A.generateRound2();
    const r2B = await B.generateRound2();
    await B.processRound2({ A: r2A.A, zkpA: r2A.zkpA });
    await A.processRound2({ A: r2B.A, zkpA: r2B.zkpA });

    // Encrypt two messages
    const ct1 = await A.encrypt("msg1");
    const ct2 = await A.encrypt("msg2");

    // Receive in correct order
    await B.decrypt(ct1.b64, ct1.ctr);
    await B.decrypt(ct2.b64, ct2.ctr);

    // Try to receive ct1 again (old counter)
    await expect(B.decrypt(ct1.b64, ct1.ctr)).rejects.toThrow(/Out-of-order|replay|IV reuse/i);
  });

  test("detects AAD tampering via counter manipulation", async () => {
    const password = "test";
    const roomId = "aad-test";
    const ctx = makeContext("sess", roomId, "alice", "bob");
    const phA = await hashPassword(password, roomId);
    const phB = await hashPassword(password, roomId);

    const A = new JPAKEProtocol(phA, ctx, true, "alice", "bob");
    const B = new JPAKEProtocol(phB, ctx, false, "alice", "bob");

    // Complete protocol
    const r1A = await A.generateRound1();
    const r1B = await B.generateRound1();
    await A.processRound1(r1B);
    await B.processRound1(r1A);

    const r2A = await A.generateRound2();
    const r2B = await B.generateRound2();
    await B.processRound2({ A: r2A.A, zkpA: r2A.zkpA });
    await A.processRound2({ A: r2B.A, zkpA: r2B.zkpA });

    const ct = await A.encrypt("test message");

    // Try to decrypt with wrong counter (AAD mismatch)
    const wrongCounter = (BigInt(ct.ctr) + 1n).toString();
    await expect(B.decrypt(ct.b64, wrongCounter)).rejects.toThrow();
  });
});

describe("Security: State Machine Enforcement", () => {
  test("rejects Round 2 generation before Round 1 completion", async () => {
    const password = "test";
    const roomId = "state-test-1";
    const ctx = makeContext("sess", roomId, "alice", "bob");
    const ph = await hashPassword(password, roomId);

    const P = new JPAKEProtocol(ph, ctx, true, "alice", "bob");

    await P.generateRound1();

    // Try to generate Round 2 without processing peer's Round 1
    await expect(P.generateRound2()).rejects.toThrow(/Invalid state/i);
  });

  test("rejects encryption before key derivation", async () => {
    const password = "test";
    const roomId = "state-test-2";
    const ctx = makeContext("sess", roomId, "alice", "bob");
    const ph = await hashPassword(password, roomId);

    const P = new JPAKEProtocol(ph, ctx, true, "alice", "bob");

    // Try to encrypt without completing protocol
    await expect(P.encrypt("message")).rejects.toThrow(/No session key|keys not|Invalid state/i);
  });

  test("rejects key confirmation before Round 2 completion", async () => {
    const password = "test";
    const roomId = "state-test-3";
    const ctx = makeContext("sess", roomId, "alice", "bob");
    const phA = await hashPassword(password, roomId);
    const phB = await hashPassword(password, roomId);

    const A = new JPAKEProtocol(phA, ctx, true, "alice", "bob");
    const B = new JPAKEProtocol(phB, ctx, false, "alice", "bob");

    // Complete only Round 1
    const r1A = await A.generateRound1();
    const r1B = await B.generateRound1();
    await A.processRound1(r1B);
    await B.processRound1(r1A);

    // Try key confirmation without Round 2 (should fail due to missing keys)
    await expect(A.kcTagKC1U(true)).rejects.toThrow();
  });

  test("enforces sequential round processing", async () => {
    const password = "test";
    const roomId = "state-test-4";
    const ctx = makeContext("sess", roomId, "alice", "bob");
    const phA = await hashPassword(password, roomId);
    const phB = await hashPassword(password, roomId);

    const A = new JPAKEProtocol(phA, ctx, true, "alice", "bob");
    const B = new JPAKEProtocol(phB, ctx, false, "alice", "bob");

    const r1A = await A.generateRound1();

    // B hasn't generated own Round 1 yet, can't process peer's
    await expect(B.processRound1(r1A)).rejects.toThrow(/Invalid state/i);
  });
});

describe("Security: RFC 8236 UserID Validation", () => {
  test("rejects ZKP when prover and verifier have same UserID", async () => {
    const password = "test";
    const roomId = "userid-test";
    const ctx = makeContext("sess", roomId, "alice", "bob");
    const ph = await hashPassword(password, roomId);

    const P = new JPAKEProtocol(ph, ctx, true, "alice", "bob");

    const x = P.generateRandomExponent();
    const value = P.modPow(P.g, x, P.p);

    // Generate valid ZKP with alice->bob
    const zkp = await P.generateZKP(x, P.g, value, "alice", "bob", "test");

    // Verify with correct IDs should succeed
    expect(await P.verifyZKP(P.g, value, zkp, "alice", "bob", "test")).toBe(true);

    // Verify with same proverID and verifierID should fail (RFC 8236 §2.2)
    expect(await P.verifyZKP(P.g, value, zkp, "alice", "alice", "test")).toBe(false);
  });

  test("ZKP challenge binds UserID (changing ID invalidates proof)", async () => {
    const password = "test";
    const roomId = "userid-binding";
    const ctx = makeContext("sess", roomId, "alice", "bob");
    const ph = await hashPassword(password, roomId);

    const P = new JPAKEProtocol(ph, ctx, true, "alice", "bob");

    const x = P.generateRandomExponent();
    const value = P.modPow(P.g, x, P.p);

    // Generate ZKP with alice->bob
    const zkp = await P.generateZKP(x, P.g, value, "alice", "bob", "label");

    // Verification with different verifierID should fail
    expect(await P.verifyZKP(P.g, value, zkp, "alice", "charlie", "label")).toBe(false);

    // Verification with different proverID should fail
    expect(await P.verifyZKP(P.g, value, zkp, "mallory", "bob", "label")).toBe(false);
  });
});
