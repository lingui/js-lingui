import { expect, it } from "vitest"
import { createComponent } from "solid-js"
import { renderToString } from "@solidjs/web"
import { setupI18n } from "@lingui/core"
import { I18nProvider, Trans } from "@lingui/solid"

it("server-renders the built Solid 2 package", () => {
  const i18n = setupI18n({
    locale: "en",
    messages: { en: { greeting: "Hello" } },
  })
  const html = renderToString(() =>
    createComponent(I18nProvider, {
      i18n,
      get children() {
        return createComponent(Trans, { id: "greeting" })
      },
    }),
  )
  expect(html).toContain("Hello")
})
