// tests/setup.js
import { webcrypto } from "crypto";
global.crypto = webcrypto;

if (typeof TextEncoder === "undefined" || typeof TextDecoder === "undefined") {
  // In Node ESM:
  const { TextEncoder, TextDecoder } = await import("util");
  global.TextEncoder = TextEncoder;
  global.TextDecoder = TextDecoder;
}

