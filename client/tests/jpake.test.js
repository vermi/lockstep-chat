// tests/jpake.test.js
import { describe, it, expect } from "@jest/globals";
import { JPAKEProtocol } from "../src/jpake.js";
import { hashPassword, makeContext } from "./helpers.js";

const alice = "alice";
const bob = "bob";
const roomId = "room-123";
const sessionId = "sess-xyz";

async function newPair(pwA = "hunter2", pwB = "hunter2") {
  const ctx = makeContext(sessionId, roomId, alice, bob);
  const phA = await hashPassword(pwA, roomId);
  const phB = await hashPassword(pwB, roomId);

  // Role assignment (alphabetical) matches client behavior
  const A = new JPAKEProtocol(phA, ctx, true,  alice, bob);
  const B = new JPAKEProtocol(phB, ctx, false, alice, bob);
  return { A, B };
}

describe("J-PAKE finite-field math & subgroup properties", () => {
  it("uses a q-subgroup generator (g^q == 1 mod p, g != 1)", async () => {
    const { A } = await newPair();
    const gPowQ = A.modPow(A.g, A.q, A.p);
    expect(gPowQ).toBe(1n);
    expect(A.g).not.toBe(1n);
  });

  it("accepts only elements in the q-subgroup", async () => {
    const { A } = await newPair();
    expect(A.inQSubgroup(1n)).toBe(true); // identity is in subgroup (separate checks may reject it in protocol)
    expect(A.inQSubgroup(A.g)).toBe(true);
    const candidate = A.p - 2n;
    const isIn = A.modPow(candidate, A.q, A.p) === 1n;
    expect(A.inQSubgroup(candidate)).toBe(isIn);
  });
});

describe("Password→scalar mapping", () => {
  it("is deterministic for same password+room", async () => {
    const { A } = await newPair("pw", "pw");
    const s1 = await A.passwordHashToScalar();
    const s2 = await A.passwordHashToScalar();
    expect(s1).toBe(s2);
    expect(s1 > 0n && s1 < A.q).toBe(true);
  });

  it("changes when the room context changes", async () => {
    const ctx1 = makeContext(sessionId, "r1", alice, bob);
    const ctx2 = makeContext(sessionId, "r2", alice, bob);
    const ph1 = await hashPassword("pw", "r1");
    const ph2 = await hashPassword("pw", "r2");

    const P1 = new JPAKEProtocol(ph1, ctx1, true,  alice, bob);
    const P2 = new JPAKEProtocol(ph2, ctx2, true,  alice, bob);

    const s1 = await P1.passwordHashToScalar();
    const s2 = await P2.passwordHashToScalar();
    expect(s1).not.toBe(s2);
  });
});

describe("Round flows, proofs, and key agreement", () => {
  it("establishes identical session keys for matching passwords", async () => {
    const { A, B } = await newPair();

    // Round 1
    const r1A = await A.generateRound1();
    const r1B = await B.generateRound1();
    await A.processRound1(r1B);
    await B.processRound1(r1A);

    // Round 2 (each side must generate before processing peer's)
    const r2A = await A.generateRound2();
    const r2B = await B.generateRound2();
    await B.processRound2({ A: r2A.A, zkpA: r2A.zkpA });
    await A.processRound2({ A: r2B.A, zkpA: r2B.zkpA });

    // Key confirmation
    const tag1 = await A.kcTagKC1U(true);
    const ok1  = await B.kcVerifyKC1U(true, tag1);
    expect(ok1).toBe(true);

    const tag2 = await B.kcTagKC1U(false);
    const ok2  = await A.kcVerifyKC1U(false, tag2);
    expect(ok2).toBe(true);

    // Encrypt/decrypt sanity (AAD binds context+counter)
    const msg = "hello";
    const ct = await A.encrypt(msg);
    const pt = await B.decrypt(ct.b64, ct.ctr);
    expect(pt).toBe(msg);
  });

  it("fails explicit key confirmation for mismatched passwords", async () => {
    const { A, B } = await newPair("alpha", "bravo");

    const r1A = await A.generateRound1();
    const r1B = await B.generateRound1();
    await A.processRound1(r1B);
    await B.processRound1(r1A);

    const r2A = await A.generateRound2();
    const r2B = await B.generateRound2();
    await B.processRound2({ A: r2A.A, zkpA: r2A.zkpA });
    await A.processRound2({ A: r2B.A, zkpA: r2B.zkpA });

    const tag1 = await A.kcTagKC1U(true);
    const ok1  = await B.kcVerifyKC1U(true, tag1);
    expect(ok1).toBe(false);
  });
});

describe("Negative tests for proofs and transcript binding", () => {
  it("rejects invalid Round 1 proofs", async () => {
    const { A, B } = await newPair();

    const r1A = await A.generateRound1();
    const r1B = await B.generateRound1();

    // Tamper Bob's zkp2 (flip a hex nibble)
    r1B.zkp2.r = r1B.zkp2.r.replace(/^[0-9a-f]/i, (c) => (c === "0" ? "1" : "0"));
    await expect(A.processRound1(r1B)).rejects.toThrow(/R1 ZKP2 fail|Peer R1 not in subgroup|fail/i);
  });

  it("rejects invalid Round 2 proof", async () => {
    const { A, B } = await newPair();

    const r1A = await A.generateRound1();
    const r1B = await B.generateRound1();
    await A.processRound1(r1B);
    await B.processRound1(r1A);

    const r2A = await A.generateRound2();
    // Tamper Alice's Round 2 proof
    const bad = { A: r2A.A, zkpA: { ...r2A.zkpA, r: r2A.zkpA.r.replace(/.$/, "f") } };

    await B.generateRound2(); // ensure B is in 'round2_generated'
    await expect(B.processRound2(bad)).rejects.toThrow(/R2 ZKP fail/i);
  });

  it("detects transcript/context mismatch (context binding) at Round 1", async () => {
    // Same password, but different context strings → R1 proofs fail (challenge binds context)
    const phA = await hashPassword("pw", roomId);
    const phB = await hashPassword("pw", roomId);

    const ctx1 = makeContext(sessionId, roomId, alice, bob);
    const ctx2 = makeContext(sessionId, roomId + "-other", alice, bob); // changed

    const A = new JPAKEProtocol(phA, ctx1, true,  alice, bob);
    const B = new JPAKEProtocol(phB, ctx2, false, alice, bob);

    const r1A = await A.generateRound1();
    const r1B = await B.generateRound1();

    // Either side processing the other's R1 should fail ZKP verification
    await expect(A.processRound1(r1B)).rejects.toThrow(/R1 ZKP(1|2) fail/i);
  });
});

describe("AEAD policy: IV uniqueness, AAD binding, and replay protection", () => {
  it("enforces out-of-order/replay rejection via counter/AAD", async () => {
    const { A, B } = await newPair();
    const r1A = await A.generateRound1(); const r1B = await B.generateRound1();
    await A.processRound1(r1B); await B.processRound1(r1A);

    const r2A = await A.generateRound2();
    const r2B = await B.generateRound2();
    await B.processRound2({ A: r2A.A, zkpA: r2A.zkpA });
    await A.processRound2({ A: r2B.A, zkpA: r2B.zkpA });

    const tag1 = await A.kcTagKC1U(true);  const ok1 = await B.kcVerifyKC1U(true, tag1);
    const tag2 = await B.kcTagKC1U(false); const ok2 = await A.kcVerifyKC1U(false, tag2);
    expect(ok1 && ok2).toBe(true);

    const c1 = await A.encrypt("m1");
    const c2 = await A.encrypt("m2");

    // Normal order works
    expect(await B.decrypt(c1.b64, c1.ctr)).toBe("m1");
    expect(await B.decrypt(c2.b64, c2.ctr)).toBe("m2");

    // Replay of c1 should fail (counter/IV reuse detection)
    await expect(B.decrypt(c1.b64, c1.ctr)).rejects.toThrow(/Out-of-order|replay|IV reuse/i);
  });

  it("detects IV reuse", async () => {
    const { A, B } = await newPair();
    const r1A = await A.generateRound1(); const r1B = await B.generateRound1();
    await A.processRound1(r1B); await B.processRound1(r1A);

    const r2A = await A.generateRound2();
    const r2B = await B.generateRound2();
    await B.processRound2({ A: r2A.A, zkpA: r2A.zkpA });
    await A.processRound2({ A: r2B.A, zkpA: r2B.zkpA });

    const tag1 = await A.kcTagKC1U(true);  const ok1 = await B.kcVerifyKC1U(true, tag1);
    const tag2 = await B.kcTagKC1U(false); const ok2 = await A.kcVerifyKC1U(false, tag2);
    expect(ok1 && ok2).toBe(true);

    const c = await A.encrypt("dup");
    expect(await B.decrypt(c.b64, c.ctr)).toBe("dup");
    // Same packet again: IV already seen → error
    await expect(B.decrypt(c.b64, c.ctr)).rejects.toThrow(/IV reuse|replay|Out-of-order/i);
  });

  it("fails decrypt if counter (AAD) is wrong", async () => {
    const { A, B } = await newPair();
    const r1A = await A.generateRound1(); const r1B = await B.generateRound1();
    await A.processRound1(r1B); await B.processRound1(r1A);

    const r2A = await A.generateRound2();
    const r2B = await B.generateRound2();
    await B.processRound2({ A: r2A.A, zkpA: r2A.zkpA });
    await A.processRound2({ A: r2B.A, zkpA: r2B.zkpA });

    const tag1 = await A.kcTagKC1U(true);  const ok1 = await B.kcVerifyKC1U(true, tag1);
    const tag2 = await B.kcTagKC1U(false); const ok2 = await A.kcVerifyKC1U(false, tag2);
    expect(ok1 && ok2).toBe(true);

    const c = await A.encrypt("aad-bound");
    // Supply wrong counter → AAD mismatch → decrypt should fail
    const wrongCtr = (BigInt(c.ctr) + 1n).toString();
    await expect(B.decrypt(c.b64, wrongCtr)).rejects.toThrow();
  });
});

describe("State machine integrity", () => {
  it("rejects Round 2 generation before Round 1 is processed", async () => {
    const { A } = await newPair();
    await A.generateRound1();
    await expect(A.generateRound2()).rejects.toThrow(/Invalid state/i);
  });

  it("rejects processing of Round 1/2 in wrong order", async () => {
    const { A, B } = await newPair();
    const r1A = await A.generateRound1();
    // Bob hasn't generated/processed his own Round 1 yet
    await expect(B.processRound1(r1A)).rejects.toThrow(/Invalid state|R1 ZKP/i);
  });
});

describe("RFC 8236 §2.2 compliance: UserID in ZKP challenge", () => {
  it("rejects ZKP when proverID equals verifierID", async () => {
    // This test verifies RFC 8236 §2.2 requirement:
    // "Upon receiving a Schnorr NIZK proof, Alice shall check the prover's
    // UserID is a valid identity and is different from her own identity."
    const ctx = makeContext(sessionId, roomId, alice, bob);
    const ph = await hashPassword("test", roomId);
    const P = new JPAKEProtocol(ph, ctx, true, alice, bob);

    // Generate a valid ZKP
    const x = P.generateRandomExponent();
    const value = P.modPow(P.g, x, P.p);
    const zkp = await P.generateZKP(x, P.g, value, alice, bob, "test");

    // Verify should succeed with different IDs
    const valid = await P.verifyZKP(P.g, value, zkp, alice, bob, "test");
    expect(valid).toBe(true);

    // Verify should FAIL when proverID === verifierID (same user)
    const invalid = await P.verifyZKP(P.g, value, zkp, alice, alice, "test");
    expect(invalid).toBe(false);
  });

  it("includes UserID in challenge hash computation", async () => {
    // Verify that changing UserID changes the challenge hash
    const ctx = makeContext(sessionId, roomId, alice, bob);
    const ph = await hashPassword("test", roomId);
    const P = new JPAKEProtocol(ph, ctx, true, alice, bob);

    const x = P.generateRandomExponent();
    const value = P.modPow(P.g, x, P.p);

    // Generate ZKP with alice->bob
    const zkp1 = await P.generateZKP(x, P.g, value, alice, bob, "test");

    // Generate ZKP with bob->alice (reversed IDs)
    const zkp2 = await P.generateZKP(x, P.g, value, bob, alice, "test");

    // The proofs should be different because UserIDs are part of challenge
    expect(zkp1.V).not.toBe(zkp2.V);
  });
});

