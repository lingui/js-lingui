import { defineConfig } from "vitest/config"
import solid from "@solidjs/vite-plugin"

export default defineConfig({
  plugins: [
    solid({ babel: { plugins: ["@lingui/babel-plugin-lingui-macro"] } }),
  ],
  resolve: {
    dedupe: ["solid-js", "@solidjs/web", "@lingui/core"],
    conditions: ["browser", "development"],
  },
  test: {
    environment: "happy-dom",
    include: ["compat.test.tsx", "async.test.tsx"],
  },
})
