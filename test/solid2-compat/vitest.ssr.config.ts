import { defineConfig } from "vitest/config"

export default defineConfig({
  resolve: {
    dedupe: ["solid-js", "@solidjs/web", "@lingui/core"],
    conditions: ["node"],
  },
  test: { environment: "node", include: ["ssr.test.ts"] },
})
