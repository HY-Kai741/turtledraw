import { defineConfig } from "vitest/config";
import path from "node:path";

// Node-environment unit tests for the client-side daily-preview interpreter.
// Kept separate from vite.config.ts so it doesn't pull in the React plugin.
export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "./src") } },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
