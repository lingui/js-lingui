import { transform } from "@solidjs/compiler"
import { defineBuildConfig } from "unbuild"

export default defineBuildConfig({
  entries: ["src/index.ts", "src/config.ts"],
  declaration: "node16",
  externals: ["solid-js", "@solidjs/web", "@lingui/core"],
  rollup: {
    commonjs: false,
    esbuild: { jsx: "preserve" },
  },
  hooks: {
    "rollup:options": (_, options) => {
      options.plugins.unshift({
        name: "solid-2-compiler",
        transform(code, id) {
          if (!id.endsWith(".tsx")) return
          return transform(code, { filename: id, generate: "dom" })
        },
      })
    },
  },
})
