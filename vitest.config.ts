import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/chatgpt-plan/**/*.test.ts"],
  },
});
