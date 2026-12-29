import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { readdirSync, readFileSync } from "node:fs";

const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));

function sourceRevision() {
  let hash = 2166136261;
  for (const dir of ["src", "electron", "server", "android/app/src/main"]) {
    let names: string[] = [];
    try {
      names = readdirSync(dir, { recursive: true, encoding: "utf8" }) as string[];
    } catch {
      continue;
    }
    for (const file of names.map((f) => f.replaceAll("\\", "/")).sort()) {
      if (!/\.(?:[jt]sx?|css|cjs|java|kt|xml)$/.test(file)) continue;
      const contents = file + readFileSync(dir + "/" + file, "utf8").replaceAll("\r", "");
      for (let i = 0; i < contents.length; i++) hash = Math.imul(hash ^ contents.charCodeAt(i), 16777619);
    }
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
const buildId = (process.env.ARGENT_REVISION?.trim() || sourceRevision()) + " · " + new Date().toISOString().slice(0, 10);

export default defineConfig({
  plugins: [react()],
  // The app version (package.json), shown in Settings and sent to Jellyfin with every request.
  define: { __APP_VERSION__: JSON.stringify(version), __BUILD_ID__: JSON.stringify(buildId) },
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  server: {
    port: 5173,
    host: true,
    // Build output that the dev server never serves. Desktop and Android packaging wipe and
    // recreate these folders, which can leave the file watcher rescanning in a busy loop.
    watch: {
      ignored: ["**/android/**", "**/release/**", "**/dist/**", "**/build/**", "**/.claude/**"],
    },
  },
  preview: { port: 4173, host: true },
  build: {
    target: "es2022",
    sourcemap: true,
    // hls.js (~580 kB) is its own chunk, loaded only when a stream is transcoded to HLS.
    chunkSizeWarningLimit: 650,
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
