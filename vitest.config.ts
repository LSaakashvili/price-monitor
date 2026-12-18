import { defineConfig } from "vitest/config";

// Tests run against the server code in Node; kept apart from vite.config.ts, whose root
// is the web app.
export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    testTimeout: 30_000,
  },
});
