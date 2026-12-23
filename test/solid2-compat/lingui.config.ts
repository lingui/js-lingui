import { defineConfig } from "@lingui/solid/config"

export default defineConfig({
  locales: ["en", "id"],
  sourceLocale: "en",
  catalogs: [{ path: "locales/{locale}", include: ["."] }],
})
