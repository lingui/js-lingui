import { execFileSync } from "node:child_process"
import { resolve } from "node:path"
import { expect, it } from "vitest"
import { setupI18n } from "@lingui/core"
import { hydrate } from "@solidjs/web"
import { flush } from "solid-js"
import { HydrationApp } from "./hydration-app"

it("hydrates server-rendered translations and reacts to locale changes", () => {
  const server = resolve(process.cwd(), "hydration-server.mjs")
  const html = execFileSync(process.execPath, [server], { encoding: "utf8" })
  const container = document.createElement("div")
  container.innerHTML = html
  document.body.append(container)
  const original = container.querySelector("span")
  expect(original?.textContent).toBe("Hello")

  Object.assign(globalThis, {
    _$HY: { events: [], completed: new WeakSet(), r: {}, fe() {} },
  })
  const i18n = setupI18n({
    locale: "en",
    messages: { en: { greeting: "Hello" }, id: { greeting: "Halo" } },
  })
  const dispose = hydrate(() => <HydrationApp i18n={i18n} />, container)
  try {
    flush()
    expect(container.querySelectorAll("span")).toHaveLength(1)
    expect(container.querySelector("span")).toBe(original)
    i18n.activate("id")
    flush()
    expect(original?.textContent).toBe("Halo")
  } finally {
    dispose()
    container.remove()
    Reflect.deleteProperty(globalThis, "_$HY")
  }
})
