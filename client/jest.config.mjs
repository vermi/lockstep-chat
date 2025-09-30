// jest.config.mjs
export default {
  testEnvironment: "node",
  // No transform: we're running native ESM in Node ≥18
  transform: {},
  // Point to your crypto setup shim
  setupFiles: ["<rootDir>/tests/setup.mjs"],
  testMatch: ["<rootDir>/tests/**/*.test.js"],
  // Optional but helpful when using @jest/globals imports
  injectGlobals: false
};

