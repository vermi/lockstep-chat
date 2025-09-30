// tests/helpers.js
export const utf8 = (s) => new TextEncoder().encode(s);

// Same pre-hash you use before HKDF→scalar (room-bound):contentReference[oaicite:2]{index=2}
export async function hashPassword(password, salt) {
  const data = utf8(`room:${salt}\x00pw:${password}`);
  const h = await crypto.subtle.digest("SHA-256", data);
  return new Uint8Array(h);
}

// Build the same context string you bind into challenges/HKDF salt:contentReference[oaicite:3]{index=3}
export function makeContext(sessionId, roomId, alice, bob) {
  const sorted = [alice, bob].slice().sort();
  const ctx = `lockstep/v1|sid:${sessionId}|room:${roomId}|users:${sorted.join(',')}`;
  return utf8(ctx);
}

