import { afterEach, describe, expect, it } from "vitest"
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { setupI18n } from "@lingui/core"
import { I18nProvider } from "@lingui/solid"
import { Trans } from "@lingui/solid/macro"

afterEach(cleanup)

describe("Solid 2 native macro transform", () => {
  it("renders and translates a Trans macro with an inline element", async () => {
    const i18n = setupI18n({
      locale: "en",
      messages: {
        en: { "native.rich": "Read <0>the docs</0>" },
        id: { "native.rich": "Baca <0>dokumentasi</0>" },
      },
    })
    const { container, getByRole } = render(() => (
      <I18nProvider i18n={i18n}>
        <Trans id="native.rich">
          Read <a href="/docs">the docs</a>
        </Trans>
      </I18nProvider>
    ))

    await waitFor(() => expect(container.textContent).toBe("Read the docs"))
    expect(getByRole("link", { name: "the docs" }).getAttribute("href")).toBe(
      "/docs",
    )

    i18n.activate("id")
    await waitFor(() => expect(container.textContent).toBe("Baca dokumentasi"))
    expect(
      getByRole("link", { name: "dokumentasi" }).getAttribute("href"),
    ).toBe("/docs")
  })
})
