import { i18n } from "@lingui/core"
import { registerChunkI18n } from "@lingui/vite-plugin/runtime"

declare const __LINGUI_STRATEGY__:
  | "dynamic-import"
  | "import-map"
  | "virtual-path"

export const ACTIVE_STRATEGY =
  typeof __LINGUI_STRATEGY__ !== "undefined"
    ? __LINGUI_STRATEGY__
    : "dynamic-import"

function detectInitialLocale(): string {
  if (typeof window !== "undefined") {
    const urlLang = new URLSearchParams(window.location.search).get("lang")
    if (urlLang) return urlLang
    const cookieMatch = document.cookie.match(/(?:^|;\s*)lingui_locale=([^;]+)/)
    if (cookieMatch?.[1]) return cookieMatch[1]
    if (document.documentElement.lang) return document.documentElement.lang
  }
  return "en"
}

export const chunkI18n = registerChunkI18n(i18n, {
  initialLocale: detectInitialLocale(),
})

/**
 * Switches the active locale:
 * - In `dynamic-import` mode: Hot-switches in-place via `chunkI18n.activateLocale`,
 *   fetching the new locale's mini-catalogs only for chunks loaded so far.
 * - In `import-map` / `virtual-path` modes: Reloads with `?lang=<newLocale>` so the
 *   server injects the updated `<script type="importmap">` or sets the locale cookie.
 */
export async function switchLocale(newLocale: string): Promise<void> {
  if (ACTIVE_STRATEGY === "dynamic-import") {
    await chunkI18n.activateLocale(newLocale)
    return
  }

  const url = new URL(window.location.href)
  url.searchParams.set("lang", newLocale)
  window.location.href = url.toString()
}

export { i18n }
