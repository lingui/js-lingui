/// <reference types="vitest/config" />
import { defineConfig } from "vite"
import solid from "@solidjs/vite-plugin"
import { lingui } from "@lingui/vite-plugin"

export default defineConfig({
  plugins: [lingui({ macroTransform: true }), solid()],
  test: {
    environment: "happy-dom",
  },
})
