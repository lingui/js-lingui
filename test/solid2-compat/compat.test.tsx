import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { setupI18n } from "@lingui/core"
import { createSignal } from "solid-js"
import { I18nProvider, Trans, useLingui } from "@lingui/solid"
import {
  Trans as MacroTrans,
  useLingui as useLinguiMacro,
} from "@lingui/solid/macro"

afterEach(cleanup)

function makeI18n() {
  return setupI18n({
    locale: "en",
    messages: {
      en: { greeting: "Hello", rich: "Hello <0>friend</0>" },
      id: { greeting: "Halo", rich: "Halo <0>kawan</0>" },
    },
  })
}

describe("@lingui/solid with Solid 2", () => {
  it("renders translations and updates Trans and useLingui when locale changes", async () => {
    const i18n = makeI18n()
    const Consumer = () => {
      const { _ } = useLingui()
      return <span data-hook>{_("greeting")}</span>
    }
    const { container: element } = render(() => (
      <I18nProvider i18n={i18n}>
        <Trans id="greeting" />
        <Consumer />
      </I18nProvider>
    ))
    await waitFor(() => expect(element.textContent).toBe("HelloHello"))
    i18n.activate("id")
    await waitFor(() => expect(element.textContent).toBe("HaloHalo"))
  })

  it("compiles and renders Solid 2 macros through the Vite plugin", async () => {
    const i18n = makeI18n()
    const MacroView = () => {
      const { t } = useLinguiMacro()
      return (
        <>
          <MacroTrans id="greeting">Hello</MacroTrans>
          <span>{t({ id: "greeting", message: "Hello" })}</span>
        </>
      )
    }
    const { container: element } = render(() => (
      <I18nProvider i18n={i18n}>
        <MacroView />
      </I18nProvider>
    ))
    await waitFor(() => expect(element.textContent).toBe("HelloHello"))
    i18n.activate("id")
    await waitFor(() => expect(element.textContent).toBe("HaloHalo"))
  })

  it("tracks reactive message IDs without untracked-read warnings", async () => {
    const i18n = setupI18n({
      locale: "en",
      messages: { en: { first: "First", second: "Second" } },
    })
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      let setId!: (id: string) => void
      const App = () => {
        const [id, updateId] = createSignal("first")
        setId = updateId
        return (
          <I18nProvider i18n={i18n}>
            <Trans id={id()} />
          </I18nProvider>
        )
      }
      const { container } = render(() => <App />)
      await waitFor(() => expect(container.textContent).toBe("First"))
      setId("second")
      await waitFor(() => expect(container.textContent).toBe("Second"))
      expect(warn.mock.calls.flat().join(" ")).not.toContain(
        "STRICT_READ_UNTRACKED",
      )
    } finally {
      warn.mockRestore()
    }
  })

  it("renders rich translation elements", async () => {
    const i18n = makeI18n()
    const { container: element } = render(() => (
      <I18nProvider i18n={i18n}>
        <Trans
          id="rich"
          components={{ 0: (props) => <strong>{props.children}</strong> }}
        />
      </I18nProvider>
    ))
    await waitFor(() =>
      expect(element.innerHTML).toContain("<strong>friend</strong>"),
    )
  })

  it("keeps rich text and wrappers reactive when the locale changes", async () => {
    const i18n = makeI18n()
    const { container: element } = render(() => (
      <I18nProvider
        i18n={i18n}
        defaultComponent={(props) => <p>{props.children}</p>}
      >
        <Trans
          id="rich"
          components={{ 0: (props) => <strong>{props.children}</strong> }}
        />
      </I18nProvider>
    ))
    await waitFor(() =>
      expect(element.innerHTML).toContain(
        "<p>Hello <strong>friend</strong></p>",
      ),
    )
    i18n.activate("id")
    await waitFor(() =>
      expect(element.innerHTML).toContain("<p>Halo <strong>kawan</strong></p>"),
    )
  })

  it("updates interpolated values when a signal changes", async () => {
    const i18n = setupI18n({
      locale: "en",
      messages: { en: { greeting: "Hello {name}" } },
    })
    let updateName!: (name: string) => void
    const App = () => {
      const [name, setName] = createSignal("Jane")
      updateName = setName
      return (
        <I18nProvider i18n={i18n}>
          <Trans id="greeting" values={{ name: name() }} />
        </I18nProvider>
      )
    }
    const { container: element } = render(() => <App />)
    await waitFor(() => expect(element.textContent).toBe("Hello Jane"))
    updateName("Budi")
    await waitFor(() => expect(element.textContent).toBe("Hello Budi"))
  })

  it("waits for locale activation before rendering children", async () => {
    const i18n = setupI18n()
    const { container: element } = render(() => (
      <I18nProvider i18n={i18n}>
        <span>Ready</span>
      </I18nProvider>
    ))
    expect(element.textContent).toBe("")
    i18n.load("en", {})
    i18n.activate("en")
    await waitFor(() => expect(element.textContent).toBe("Ready"))
  })

  it("updates translations when a catalog is replaced for the current locale", async () => {
    const i18n = makeI18n()
    const { container: element } = render(() => (
      <I18nProvider i18n={i18n}>
        <Trans id="greeting" />
      </I18nProvider>
    ))
    await waitFor(() => expect(element.textContent).toBe("Hello"))
    i18n.load("en", { greeting: "Welcome" })
    await waitFor(() => expect(element.textContent).toBe("Welcome"))
  })

  it("switches i18n instances and unsubscribes from the previous instance", async () => {
    const first = makeI18n()
    const second = setupI18n({
      locale: "id",
      messages: { id: { greeting: "Halo" } },
    })
    const originalOn = first.on.bind(first)
    const unsubscribe = vi.fn()
    const firstOn = vi.spyOn(first, "on").mockImplementation((...args) => {
      const dispose = originalOn(...args)
      return () => {
        unsubscribe()
        dispose()
      }
    })
    let switchInstance!: (i18n: typeof first) => void
    const App = () => {
      const [current, setCurrent] = createSignal(first)
      switchInstance = setCurrent
      return (
        <I18nProvider i18n={current()}>
          <Trans id="greeting" />
        </I18nProvider>
      )
    }
    const { container: element } = render(() => <App />)
    await waitFor(() => expect(element.textContent).toBe("Hello"))
    await waitFor(() => expect(firstOn).toHaveBeenCalled())
    switchInstance(second)
    await waitFor(() => expect(element.textContent).toBe("Halo"))
    await waitFor(() => expect(unsubscribe).toHaveBeenCalled())
    first.activate("id")
    await waitFor(() => expect(element.textContent).toBe("Halo"))
  })

  it("unsubscribes when provider is disposed", async () => {
    const i18n = makeI18n()
    const unsubscribe = vi.fn()
    const subscribe = vi.spyOn(i18n, "on").mockReturnValue(unsubscribe)
    const { unmount } = render(() => (
      <I18nProvider i18n={i18n}>
        <span>Ready</span>
      </I18nProvider>
    ))
    await waitFor(() => expect(subscribe).toHaveBeenCalled())
    unmount()
    expect(unsubscribe).toHaveBeenCalled()
  })
})
