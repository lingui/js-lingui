import { defineConfig } from "vitest/config"
import solid from "@solidjs/vite-plugin"

export default defineConfig({
  plugins: [solid({ ssr: true, solid: { hydratable: true } })],
  resolve: {
    dedupe: ["solid-js", "@solidjs/web", "@lingui/core"],
    conditions: ["browser", "development"],
  },
  test: { environment: "happy-dom", include: ["hydration.test.tsx"] },
})
