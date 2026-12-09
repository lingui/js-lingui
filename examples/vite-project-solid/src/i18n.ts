import type { I18n, Messages } from "@lingui/core"

/**
 * Load and activate the most recently requested locale for each i18n instance.
 * This application-level helper can be adapted to fetch catalogs from an API.
 */
export function createCatalogLoader(
  load: (locale: string) => Promise<Messages>,
) {
  const latestRequests = new WeakMap<I18n, object>()

  return async (locale: string, i18n: I18n) => {
    const request = {}
    latestRequests.set(i18n, request)

    try {
      const messages = await load(locale)
      if (latestRequests.get(i18n) === request) {
        i18n.loadAndActivate({ locale, messages })
      }
    } finally {
      if (latestRequests.get(i18n) === request) {
        latestRequests.delete(i18n)
      }
    }
  }
}

export const loadCatalog = createCatalogLoader(async (locale) => {
  const catalog = await import(`./locales/${locale}.po`)
  return catalog.messages
})
