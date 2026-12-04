import { execFileSync } from "node:child_process";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import electron from "vite-plugin-electron/simple";

function gitShortCommit(): string {
  try {
    return execFileSync("git", ["rev-parse", "--short=7", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "unknown";
  }
}

// A build is a version: it is named by the day it was built and its commit, and What's new reads both.
const now = new Date();
const buildDate = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, "0"), String(now.getDate()).padStart(2, "0")].join("-");
const buildStamp = { version: process.env.npm_package_version ?? "0.0.0", commit: gitShortCommit(), date: buildDate };

export default defineConfig({
  define: { __SDP_BUILD__: JSON.stringify(buildStamp) },
  plugins: [
    react(),
    electron({
      main: {
        entry: "electron/main.ts",
      },
      preload: {
        input: "electron/preload.ts",
      },
    }),
  ],
  server: {
    host: "127.0.0.1",
  },
});
