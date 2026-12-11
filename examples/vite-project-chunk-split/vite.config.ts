import { lingui, type ChunkSplitStrategy } from "@lingui/vite-plugin"
import { defineConfig } from "vite"

const strategy = (process.env.STRATEGY ??
  "dynamic-import") as ChunkSplitStrategy

export default defineConfig({
  define: {
    __LINGUI_STRATEGY__: JSON.stringify(strategy),
  },
  plugins: [
    lingui({
      macroTransform: true,
      splitByChunk: {
        strategy,
      },
    }),
  ],
  build: {
    outDir: "dist",
    manifest: true,
    emptyOutDir: true,
  },
})
