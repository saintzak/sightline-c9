import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    globals: false,
    // Tests never read a developer's local GRID cache: they run on synthetic fixtures only.
    env: { SIGHTLINE_DATA_DIR: ".vitest-no-grid-cache", SIGHTLINE_AGGREGATE_DIR: ".vitest-no-aggregates" },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
