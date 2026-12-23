import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@citeready/core": path.resolve(__dirname, "packages/core/src/index.ts"),
    },
  },
  test: {
    include: [
      "packages/*/test/**/*.test.ts",
      "apps/*/test/**/*.test.ts",
      "adapters/*/test/**/*.test.ts",
    ],
    environment: "node",
    testTimeout: 15000,
  },
});
