import { defineConfig } from "vitest/config"
import { lingui } from "@lingui/vite-plugin"
import solid from "@solidjs/vite-plugin"

export default defineConfig({
  plugins: [lingui({ macroTransform: true }), solid()],
  resolve: {
    dedupe: ["solid-js", "@solidjs/web", "@lingui/core"],
    conditions: ["browser", "development"],
  },
  test: { environment: "happy-dom", include: ["native.test.tsx"] },
})
