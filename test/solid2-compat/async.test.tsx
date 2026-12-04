import { afterEach, describe, expect, it } from "vitest"
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { setupI18n, type I18n } from "@lingui/core"
import {
  createEffect,
  createMemo,
  createSignal,
  Errored,
  flush,
  Loading,
} from "solid-js"
import { I18nProvider, Trans, useLingui } from "@lingui/solid"

afterEach(cleanup)

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe("Solid 2 async reactivity", () => {
  it("shows Loading until an async i18n instance resolves", async () => {
    const pending = deferred<I18n>()
    const App = () => {
      const i18n = createMemo(() => pending.promise)
      return (
        <Loading fallback={<p>Loading catalog</p>}>
          <I18nProvider i18n={i18n()}>
            <Trans id="greeting" />
          </I18nProvider>
        </Loading>
      )
    }
    const { getByText, queryByText } = render(() => <App />)
    expect(getByText("Loading catalog")).toBeTruthy()
    pending.resolve(
      setupI18n({ locale: "en", messages: { en: { greeting: "Hello" } } }),
    )
    await waitFor(() => expect(getByText("Hello")).toBeTruthy())
    expect(queryByText("Loading catalog")).toBeNull()
  })

  it("routes an async loading failure to Errored", async () => {
    const pending = deferred<I18n>()
    const App = () => {
      const i18n = createMemo(() => pending.promise)
      return (
        <Errored fallback={(error) => <p>Failed: {String(error())}</p>}>
          <Loading fallback={<p>Loading catalog</p>}>
            <I18nProvider i18n={i18n()}>
              <Trans id="greeting" />
            </I18nProvider>
          </Loading>
        </Errored>
      )
    }
    const { getByText } = render(() => <App />)
    expect(getByText("Loading catalog")).toBeTruthy()
    pending.reject(new Error("Catalog unavailable"))
    await waitFor(() =>
      expect(getByText("Failed: Error: Catalog unavailable")).toBeTruthy(),
    )
  })

  it("batches a locale change with another reactive value", async () => {
    const i18n = setupI18n({
      locale: "en",
      messages: { en: { greeting: "Hello" }, id: { greeting: "Halo" } },
    })
    const seen: string[] = []
    let setName!: (value: string) => void
    const Observer = () => {
      const { _ } = useLingui()
      const [name, updateName] = createSignal("Jane")
      setName = updateName
      createEffect(
        () => `${_("greeting")} ${name()}`,
        (value) => {
          seen.push(value)
        },
      )
      return (
        <p>
          {_("greeting")} {name()}
        </p>
      )
    }
    const { container } = render(() => (
      <I18nProvider i18n={i18n}>
        <Observer />
      </I18nProvider>
    ))
    flush()
    expect(container.textContent).toBe("Hello Jane")
    seen.length = 0
    i18n.activate("id")
    setName("Budi")
    await waitFor(() => expect(container.textContent).toBe("Halo Budi"))
    expect(seen).toEqual(["Halo Budi"])
  })
})
