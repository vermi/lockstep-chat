// tests/integration.test.js
import { describe, test, expect, beforeAll, afterAll, beforeEach, afterEach } from "@jest/globals";
import { io } from "socket.io-client";
import { spawn } from "child_process";
import { JPAKEProtocol } from "../src/jpake.js";
import { hashPassword, makeContext } from "./helpers.js";

// Server management
let serverProcess = null;
const SERVER_PORT = 3002; // Use different port for testing
const SERVER_URL = `http://localhost:${SERVER_PORT}`;

// Start server before all tests
beforeAll(async () => {
  await new Promise((resolve, reject) => {
    serverProcess = spawn("node", ["server.js"], {
      cwd: "../server",
      env: { ...process.env, PORT: SERVER_PORT },
      stdio: "ignore"
    });

    serverProcess.on("error", reject);

    // Give server time to start
    setTimeout(() => {
      if (serverProcess.exitCode !== null) {
        reject(new Error("Server failed to start"));
      } else {
        resolve();
      }
    }, 2000);
  });
}, 10000);

// Stop server after all tests
afterAll(async () => {
  if (serverProcess) {
    serverProcess.kill();
    await new Promise(resolve => {
      serverProcess.on("exit", resolve);
      setTimeout(resolve, 1000);
    });
  }
}, 5000);

// Helper to create connected socket
function createSocket() {
  return io(SERVER_URL, {
    transports: ["websocket"],
    reconnection: false
  });
}

// Helper to wait for event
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

// Helper to create a test client that joins a room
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

describe("Integration: Room Management", () => {
  let clientA, clientB;

  afterEach(async () => {
    if (clientA?.socket) clientA.socket.disconnect();
    if (clientB?.socket) clientB.socket.disconnect();
    await new Promise(resolve => setTimeout(resolve, 100));
  });

  test("allows two clients to join same room", async () => {
    const roomId = "test-room-1";

    clientA = await createTestClient(roomId, "alice");
    expect(clientA.joinData.roomId).toBe(roomId);
    expect(clientA.joinData.participantCount).toBe(1);

    clientB = await createTestClient(roomId, "bob");
    expect(clientB.joinData.roomId).toBe(roomId);
    expect(clientB.joinData.participantCount).toBe(2);
  });

  test("rejects duplicate usernames in same room", async () => {
    const roomId = "test-room-2";

    clientA = await createTestClient(roomId, "alice");

    // Try to join with same username
    const socketDup = createSocket();
    await new Promise(resolve => socketDup.once("connect", resolve));

    socketDup.emit("join_room", { roomId, username: "alice" });
    const error = await waitForEvent(socketDup, "error");

    expect(error.message).toMatch(/already taken/i);
    socketDup.disconnect();
  });

  test("rejects third client when room is full", async () => {
    const roomId = "test-room-3";

    clientA = await createTestClient(roomId, "alice");
    clientB = await createTestClient(roomId, "bob");

    // Try to join as third client
    const socketC = createSocket();
    await new Promise(resolve => socketC.once("connect", resolve));

    socketC.emit("join_room", { roomId, username: "charlie" });
    await waitForEvent(socketC, "room_full");

    socketC.disconnect();
  });

  test("notifies other participant when client joins", async () => {
    const roomId = "test-room-4";

    clientA = await createTestClient(roomId, "alice");

    const joinPromise = waitForEvent(clientA.socket, "participant_joined");
    clientB = await createTestClient(roomId, "bob");

    const notification = await joinPromise;
    expect(notification.username).toBe("bob");
    expect(notification.participants).toEqual(expect.arrayContaining(["alice", "bob"]));
  });

  test("notifies other participant when client leaves", async () => {
    const roomId = "test-room-5";

    clientA = await createTestClient(roomId, "alice");
    clientB = await createTestClient(roomId, "bob");

    const leftPromise = waitForEvent(clientA.socket, "participant_left");
    clientB.socket.disconnect();

    const notification = await leftPromise;
    expect(notification.username).toBe("bob");
    expect(notification.participants).toEqual(["alice"]);
  });
});

describe("Integration: Protocol Initiation", () => {
  let clientA, clientB;

  afterEach(async () => {
    if (clientA?.socket) clientA.socket.disconnect();
    if (clientB?.socket) clientB.socket.disconnect();
    await new Promise(resolve => setTimeout(resolve, 100));
  });

  test("server signals ready_for_protocol when both clients join", async () => {
    const roomId = "test-proto-1";

    clientA = await createTestClient(roomId, "alice");
    const readyPromise = waitForEvent(clientA.socket, "ready_for_protocol");

    clientB = await createTestClient(roomId, "bob");

    const [readyA, readyB] = await Promise.all([
      readyPromise,
      waitForEvent(clientB.socket, "ready_for_protocol")
    ]);

    expect(readyA.participantCount).toBe(2);
    expect(readyA.sessionId).toBeTruthy();
    expect(readyA.participants).toEqual(expect.arrayContaining(["alice", "bob"]));

    // Check role assignment (one initiator, one responder)
    expect(readyA.isInitiator).not.toBe(readyB.isInitiator);
  });

  test("participants array is sorted consistently", async () => {
    const roomId = "test-proto-2";

    clientA = await createTestClient(roomId, "zebra");
    const readyPromise = waitForEvent(clientA.socket, "ready_for_protocol");

    clientB = await createTestClient(roomId, "apple");

    const [readyA, readyB] = await Promise.all([
      readyPromise,
      waitForEvent(clientB.socket, "ready_for_protocol")
    ]);

    // Both should receive same sorted order
    expect(readyA.participants).toEqual(["apple", "zebra"]);
    expect(readyB.participants).toEqual(["apple", "zebra"]);
  });
});

describe("Integration: Full J-PAKE Protocol over Socket.IO", () => {
  let clientA, clientB;
  let protocolA, protocolB;

  afterEach(async () => {
    if (clientA?.socket) clientA.socket.disconnect();
    if (clientB?.socket) clientB.socket.disconnect();
    await new Promise(resolve => setTimeout(resolve, 100));
  });

  test("completes full J-PAKE exchange and sends encrypted messages", async () => {
    const roomId = "test-full-1";
    const password = "secure-password-123";

    // Both clients join
    clientA = await createTestClient(roomId, "alice");
    const readyPromiseA = waitForEvent(clientA.socket, "ready_for_protocol");

    clientB = await createTestClient(roomId, "bob");

    const [readyA, readyB] = await Promise.all([
      readyPromiseA,
      waitForEvent(clientB.socket, "ready_for_protocol")
    ]);

    // Initialize J-PAKE protocols
    const phA = await hashPassword(password, roomId);
    const phB = await hashPassword(password, roomId);
    const ctx = makeContext(readyA.sessionId, roomId, "alice", "bob");

    protocolA = new JPAKEProtocol(phA, ctx, readyA.isInitiator, "alice", "bob");
    protocolB = new JPAKEProtocol(phB, ctx, readyB.isInitiator, "alice", "bob");

    // Round 1 exchange
    const r1A = await protocolA.generateRound1();
    const r1B = await protocolB.generateRound1();

    clientA.socket.emit("jpake_round1", r1A);
    clientB.socket.emit("jpake_round1", r1B);

    const [r1BReceived, r1AReceived] = await Promise.all([
      waitForEvent(clientA.socket, "jpake_round1"),
      waitForEvent(clientB.socket, "jpake_round1")
    ]);

    await protocolA.processRound1(r1BReceived);
    await protocolB.processRound1(r1AReceived);

    // Round 2 exchange
    const r2A = await protocolA.generateRound2();
    const r2B = await protocolB.generateRound2();

    clientA.socket.emit("jpake_round2", r2A);
    clientB.socket.emit("jpake_round2", r2B);

    const [r2BReceived, r2AReceived] = await Promise.all([
      waitForEvent(clientA.socket, "jpake_round2"),
      waitForEvent(clientB.socket, "jpake_round2")
    ]);

    await protocolA.processRound2({ A: r2BReceived.A, zkpA: r2BReceived.zkpA });
    await protocolB.processRound2({ A: r2AReceived.A, zkpA: r2AReceived.zkpA });

    // Key confirmation
    const kc1A = await protocolA.kcTagKC1U(readyA.isInitiator);
    clientA.socket.emit("kc1", { tag: kc1A });

    const kc1Received = await waitForEvent(clientB.socket, "kc1");
    const verifyB = await protocolB.kcVerifyKC1U(readyA.isInitiator, kc1Received.tag);
    expect(verifyB).toBe(true);

    const kc2B = await protocolB.kcTagKC1U(readyB.isInitiator);
    clientB.socket.emit("kc2", { tag: kc2B });

    const kc2Received = await waitForEvent(clientA.socket, "kc2");
    const verifyA = await protocolA.kcVerifyKC1U(readyB.isInitiator, kc2Received.tag);
    expect(verifyA).toBe(true);

    // Test encrypted messaging
    const testMessage = "Hello from Alice!";
    const encrypted = await protocolA.encrypt(testMessage);

    clientA.socket.emit("secure_message", { message: encrypted.b64, ctr: encrypted.ctr });

    const receivedMsg = await waitForEvent(clientB.socket, "secure_message");
    expect(receivedMsg.sender).toBe("alice");

    const decrypted = await protocolB.decrypt(receivedMsg.message, receivedMsg.ctr);
    expect(decrypted).toBe(testMessage);
  }, 15000);

  test("fails key confirmation with mismatched passwords", async () => {
    const roomId = "test-full-2";

    clientA = await createTestClient(roomId, "alice");
    const readyPromiseA = waitForEvent(clientA.socket, "ready_for_protocol");

    clientB = await createTestClient(roomId, "bob");

    const [readyA, readyB] = await Promise.all([
      readyPromiseA,
      waitForEvent(clientB.socket, "ready_for_protocol")
    ]);

    // Different passwords
    const phA = await hashPassword("password-A", roomId);
    const phB = await hashPassword("password-B", roomId);
    const ctx = makeContext(readyA.sessionId, roomId, "alice", "bob");

    protocolA = new JPAKEProtocol(phA, ctx, readyA.isInitiator, "alice", "bob");
    protocolB = new JPAKEProtocol(phB, ctx, readyB.isInitiator, "alice", "bob");

    // Round 1
    const r1A = await protocolA.generateRound1();
    const r1B = await protocolB.generateRound1();
    clientA.socket.emit("jpake_round1", r1A);
    clientB.socket.emit("jpake_round1", r1B);

    const [r1BRec, r1ARec] = await Promise.all([
      waitForEvent(clientA.socket, "jpake_round1"),
      waitForEvent(clientB.socket, "jpake_round1")
    ]);

    await protocolA.processRound1(r1BRec);
    await protocolB.processRound1(r1ARec);

    // Round 2
    const r2A = await protocolA.generateRound2();
    const r2B = await protocolB.generateRound2();
    clientA.socket.emit("jpake_round2", r2A);
    clientB.socket.emit("jpake_round2", r2B);

    const [r2BRec, r2ARec] = await Promise.all([
      waitForEvent(clientA.socket, "jpake_round2"),
      waitForEvent(clientB.socket, "jpake_round2")
    ]);

    await protocolA.processRound2({ A: r2BRec.A, zkpA: r2BRec.zkpA });
    await protocolB.processRound2({ A: r2ARec.A, zkpA: r2ARec.zkpA });

    // Key confirmation should fail
    const kc1A = await protocolA.kcTagKC1U(readyA.isInitiator);
    clientA.socket.emit("kc1", { tag: kc1A });

    const kc1Rec = await waitForEvent(clientB.socket, "kc1");
    const verify = await protocolB.kcVerifyKC1U(readyA.isInitiator, kc1Rec.tag);

    expect(verify).toBe(false);
  }, 15000);
});

describe("Integration: Message Ordering and Delivery", () => {
  let clientA, clientB, protocolA, protocolB;

  beforeEach(async () => {
    const roomId = `test-msg-order-${Date.now()}`;
    const password = "test-pass";

    clientA = await createTestClient(roomId, "alice");
    const readyPromiseA = waitForEvent(clientA.socket, "ready_for_protocol");
    clientB = await createTestClient(roomId, "bob");

    const [readyA, readyB] = await Promise.all([
      readyPromiseA,
      waitForEvent(clientB.socket, "ready_for_protocol")
    ]);

    const phA = await hashPassword(password, roomId);
    const phB = await hashPassword(password, roomId);
    const ctx = makeContext(readyA.sessionId, roomId, "alice", "bob");

    protocolA = new JPAKEProtocol(phA, ctx, readyA.isInitiator, "alice", "bob");
    protocolB = new JPAKEProtocol(phB, ctx, readyB.isInitiator, "alice", "bob");

    // Complete protocol
    const r1A = await protocolA.generateRound1();
    const r1B = await protocolB.generateRound1();
    clientA.socket.emit("jpake_round1", r1A);
    clientB.socket.emit("jpake_round1", r1B);
    const [r1BRec, r1ARec] = await Promise.all([
      waitForEvent(clientA.socket, "jpake_round1"),
      waitForEvent(clientB.socket, "jpake_round1")
    ]);
    await protocolA.processRound1(r1BRec);
    await protocolB.processRound1(r1ARec);

    const r2A = await protocolA.generateRound2();
    const r2B = await protocolB.generateRound2();
    clientA.socket.emit("jpake_round2", r2A);
    clientB.socket.emit("jpake_round2", r2B);
    const [r2BRec, r2ARec] = await Promise.all([
      waitForEvent(clientA.socket, "jpake_round2"),
      waitForEvent(clientB.socket, "jpake_round2")
    ]);
    await protocolA.processRound2({ A: r2BRec.A, zkpA: r2BRec.zkpA });
    await protocolB.processRound2({ A: r2ARec.A, zkpA: r2ARec.zkpA });

    const kc1 = await protocolA.kcTagKC1U(readyA.isInitiator);
    clientA.socket.emit("kc1", { tag: kc1 });
    await waitForEvent(clientB.socket, "kc1");

    const kc2 = await protocolB.kcTagKC1U(readyB.isInitiator);
    clientB.socket.emit("kc2", { tag: kc2 });
    await waitForEvent(clientA.socket, "kc2");
  }, 15000);

  afterEach(async () => {
    if (clientA?.socket) clientA.socket.disconnect();
    if (clientB?.socket) clientB.socket.disconnect();
    await new Promise(resolve => setTimeout(resolve, 100));
  });

  test("delivers multiple messages in order", async () => {
    const messages = ["msg1", "msg2", "msg3"];
    const received = [];

    const allReceived = new Promise((resolve) => {
      clientB.socket.on("secure_message", (data) => {
        received.push(data);
        if (received.length === messages.length) {
          resolve();
        }
      });
    });

    // Send messages rapidly
    for (const msg of messages) {
      const encrypted = await protocolA.encrypt(msg);
      clientA.socket.emit("secure_message", { message: encrypted.b64, ctr: encrypted.ctr });
    }

    await allReceived;

    const decrypted = await Promise.all(
      received.map(r => protocolB.decrypt(r.message, r.ctr))
    );

    expect(decrypted).toEqual(messages);
  });

  test("handles bidirectional messaging", async () => {
    const msgAtoB = "Alice to Bob";
    const msgBtoA = "Bob to Alice";

    const [encA, encB] = await Promise.all([
      protocolA.encrypt(msgAtoB),
      protocolB.encrypt(msgBtoA)
    ]);

    const promiseAtB = waitForEvent(clientB.socket, "secure_message");
    const promiseBtA = waitForEvent(clientA.socket, "secure_message");

    clientA.socket.emit("secure_message", { message: encA.b64, ctr: encA.ctr });
    clientB.socket.emit("secure_message", { message: encB.b64, ctr: encB.ctr });

    const [recvAtB, recvBtA] = await Promise.all([promiseAtB, promiseBtA]);

    const [decAtB, decBtA] = await Promise.all([
      protocolB.decrypt(recvAtB.message, recvAtB.ctr),
      protocolA.decrypt(recvBtA.message, recvBtA.ctr)
    ]);

    expect(decAtB).toBe(msgAtoB);
    expect(decBtA).toBe(msgBtoA);
  });
});
