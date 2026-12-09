import { expect, it } from "vitest"
import { createComponent, createMemo, Loading } from "solid-js"
import { renderToStream, renderToString } from "@solidjs/web"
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

it("waits for an asynchronous catalog during streaming SSR", async () => {
  let resolve!: (value: string) => void
  const pending = new Promise<string>((done) => {
    resolve = done
  })
  const stream = renderToStream(() => {
    const greeting = createMemo(() => pending)
    return createComponent(Loading, {
      fallback: "Loading catalog",
      get children() {
        return createComponent(I18nProvider, {
          get i18n() {
            return setupI18n({
              locale: "en",
              messages: { en: { greeting: greeting() } },
            })
          },
          get children() {
            return createComponent(Trans, { id: "greeting" })
          },
        })
      },
    })
  })
  resolve("Hello from async SSR")
  const html = await stream
  expect(html).toContain("Hello from async SSR")
})
