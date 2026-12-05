import { readFile } from "node:fs/promises"
import { transform } from "@solidjs/compiler"
import ts from "typescript"
import { createComponent } from "solid-js"
import { renderToString } from "@solidjs/web"
import { setupI18n } from "@lingui/core"

const source = await readFile(
  new URL("./hydration-app.tsx", import.meta.url),
  "utf8",
)
const { code } = transform(source, {
  filename: "hydration-app.tsx",
  generate: "ssr",
  hydratable: true,
})
const javascript = ts.transpileModule(code, {
  compilerOptions: {
    module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ES2023,
  },
}).outputText
const resolved = javascript.replace(
  /from\s+(["'])([^"']+)\1/g,
  (_, quote, specifier) =>
    `from ${quote}${import.meta.resolve(specifier)}${quote}`,
)
const { HydrationApp } = await import(
  `data:text/javascript;base64,${Buffer.from(resolved).toString("base64")}`
)
const i18n = setupI18n({
  locale: "en",
  messages: { en: { greeting: "Hello" }, id: { greeting: "Halo" } },
})
process.stdout.write(
  renderToString(() => createComponent(HydrationApp, { i18n })),
)
