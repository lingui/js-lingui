import { defineConfig } from "@lingui/conf"
import { formatter } from "@lingui/format-po"

export default defineConfig({
  sourceLocale: "en",
  locales: ["en", "es", "en-XA", "en-XB"],
  pseudoLocale: [
    {
      locale: "en-XA",
      prepend: "⟦ ",
      append: " ⟧",
    },
    {
      locale: "en-XB",
      prepend: "⟪ ",
      append: " ⟫",
      rightToLeft: true,
    },
  ],
  format: formatter({ origins: true, lineNumbers: true }),
  catalogs: [
    {
      path: "<rootDir>/src/locales/{locale}/messages",
      include: ["src"],
    },
  ],
})
