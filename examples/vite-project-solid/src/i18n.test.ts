import { describe, expect, it, vi } from "vitest"
import { setupI18n, type Messages } from "@lingui/core"
import { createCatalogLoader } from "./i18n"

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe("asynchronous catalog loading", () => {
  it("keeps the latest requested locale when an older request finishes last", async () => {
    const en = deferred<Messages>()
    const pl = deferred<Messages>()
    const load = createCatalogLoader((locale) =>
      locale === "en" ? en.promise : pl.promise,
    )
    const i18n = setupI18n({ locale: "en", messages: { en: {} } })
    const earlier = load("en", i18n)
    const later = load("pl", i18n)
    pl.resolve({ greeting: "Cześć" })
    await later
    expect(i18n.locale).toBe("pl")
    en.resolve({ greeting: "Hello" })
    await earlier
    expect(i18n.locale).toBe("pl")
    expect(i18n._("greeting")).toBe("Cześć")
  })

  it("does not let an older request win when the latest request fails", async () => {
    const en = deferred<Messages>()
    const pl = deferred<Messages>()
    const load = createCatalogLoader((locale) =>
      locale === "en" ? en.promise : pl.promise,
    )
    const i18n = setupI18n({
      locale: "id",
      messages: { id: { greeting: "Halo" } },
    })
    const earlier = load("en", i18n)
    const later = load("pl", i18n)
    const failure = new Error("Catalog unavailable")
    const rejection = expect(later).rejects.toThrow("Catalog unavailable")
    pl.reject(failure)
    await rejection
    en.resolve({ greeting: "Hello" })
    await earlier
    expect(i18n.locale).toBe("id")
    expect(i18n._("greeting")).toBe("Halo")
  })

  it("tracks requests separately for each i18n instance", async () => {
    const en = deferred<Messages>()
    const pl = deferred<Messages>()
    const fetch = vi.fn((locale: string) =>
      locale === "en" ? en.promise : pl.promise,
    )
    const load = createCatalogLoader(fetch)
    const first = setupI18n({ locale: "id", messages: { id: {} } })
    const second = setupI18n({ locale: "id", messages: { id: {} } })
    const firstRequest = load("en", first)
    const secondRequest = load("pl", second)
    pl.resolve({ greeting: "Cześć" })
    await secondRequest
    en.resolve({ greeting: "Hello" })
    await firstRequest
    expect(first.locale).toBe("en")
    expect(second.locale).toBe("pl")
  })
})
