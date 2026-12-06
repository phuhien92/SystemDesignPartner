import { defineConfig } from "vitest/config";

export default defineConfig({
  // `pnpm run build` emits .js files beside the sources; resolve .ts first so tests always
  // exercise the source rather than a stale build output.
  resolve: { extensions: [".ts", ".tsx", ".mjs", ".js", ".json"] },
  test: {
    environment: "node",
    include: ["tests/chatgpt-plan/**/*.test.ts", "tests/orb/live/**/*.test.ts", "tests/interviews/**/*.test.ts", "tests/ai/**/*.test.ts", "tests/tutor/**/*.test.ts", "tests/whats-new/**/*.test.ts", "tests/window/**/*.test.ts", "tests/updates/**/*.test.ts"],
  },
});
