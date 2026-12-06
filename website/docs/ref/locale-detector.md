---
title: Locale Detection
description: Detect the user's locale with the `@lingui/detect-locale` package
---

# Locale Detection

The `@lingui/detect-locale` is a lightweight package _(only ~1 kB Gzip)_ providing several methods and helpers to determine the user's locale using different detection strategies.

Most of the detectors accept custom document, location or window objects as parameters, which is especially useful for testing purposes or when implementing server-side detection strategies.

Detection only tells you what the user asked for. It does not check that your application ships a catalog for that locale, so a detected value usually still has to be mapped to one of your available locales before you load and activate it. See [Mapping a detected locale to an available locale](#mapping-a-detected-locale-to-an-available-locale).

## Installation

```bash npm2yarn
npm install --save @lingui/detect-locale
```

## Reference

### `detect`

The `detect` method accepts multiple detectors as arguments and returns the first valid locale detected.

### `multipleDetect`

The `multipleDetect` method also accepts multiple detectors as arguments and returns an array with all locales detected by each detector.

### `fromCookie(key: string)` {#fromCookie}

Accepts a key as a parameter and retrieves the locale value from the browser's cookies based on that key.

### `fromHtmlTag(tag: string)` {#fromHtmlTag}

Looks for the specified attribute in the HTML document (commonly `lang` or `xml:lang`) to detect the locale.

### `fromNavigator()` {#fromNavigator}

Retrieves the user's language setting from the browser, compatible with older browsers such as IE11.

### `fromPath(localePathIndex: number)` {#fromPath}

Splits `location.pathname` into an array, requiring you to specify the index where the locale is located.

### `fromStorage(key: string, { useSessionStorage: boolean })` {#fromStorage}

Searches for the item with the specified key in `localStorage` by default. If the `useSessionStorage` parameter is passed, it will search in `sessionStorage`.

### `fromSubdomain(localeSubdomainIndex: number)` {#fromSubdomain}

Splits `location.href` by subdomain segments, requiring the index where the locale is specified.

### `fromUrl(parameter: string)` {#fromUrl}

Uses a query string parser to find the locale by the specified parameter in the URL.

## Usage Examples

### Usage with `detect`

```jsx
import { detect, fromUrl, fromStorage, fromNavigator } from "@lingui/detect-locale";

// can be a function with custom logic or just a string, `detect` method will handle it
const DEFAULT_FALLBACK = () => "en";

const result = detect(fromUrl("lang"), fromStorage("lang"), fromNavigator(), DEFAULT_FALLBACK);

console.log(result); // "en"
```

### Usage with `multipleDetect`

```jsx
import { multipleDetect, fromUrl, fromStorage, fromNavigator } from "@lingui/detect-locale";

// can be a function with custom logic or just a string, `detect` method will handle it
const DEFAULT_FALLBACK = () => "en";

const result = multipleDetect(fromUrl("lang"), fromStorage("lang"), fromNavigator(), DEFAULT_FALLBACK);

console.log(result); // ["en", "es"]
```

## Mapping a detected locale to an available locale

The detectors return the raw value they found. `@lingui/detect-locale` does not validate it against your Lingui configuration and does not map it to a locale you actually ship. A browser commonly reports a regional tag such as `en-US`, `es-MX`, or `de-DE`, while the application may only ship `en` and `es` catalogs, so passing the detected value straight to a dynamic import or to `i18n.activate` can try to load a catalog that does not exist. Map every candidate to your available locales first, in this order:

1. Normalize the tag. BCP 47 tags are case-insensitive, and some sources use underscores (`en_US`), so canonicalize before comparing and return the spelling from your available list.
2. Apply explicit aliases for decisions that string matching cannot make, for example `zh-TW` to a shipped `zh-Hant` catalog.
3. Try the full tag, then progressively remove the last subtag: `zh-Hant-HK` to `zh-Hant`, `es-MX` to `es`. An exact regional catalog still wins over the generic one, so `en-GB` stays `en-GB` when you ship both `en` and `en-GB`.
4. If no truncated form is available, use an explicit default for the language. This matters when you ship `en-GB` and `en-US` but no plain `en`: an `en-AU` visitor has to be assigned one of the regional catalogs, and which one is a product decision, not something to guess from list order.
5. Move on to the next candidate, for example the next entry in `navigator.languages`, and finally fall back to a default locale that is itself in the available list.

### Resolver example

```ts title="resolveLocale.ts"
const availableLocales = ["en", "en-GB", "es", "zh-Hant"];
const defaultLocale = "en";
// Aliases truncation cannot decide (lowercase keys); regional default if no generic catalog.
const localeAliases: Record<string, string> = { "zh-tw": "zh-Hant", "zh-hk": "zh-Hant" };
const languageDefaults: Record<string, string> = { en: "en-GB" };

function normalize(tag: string): string | null {
  try {
    return Intl.getCanonicalLocales(tag.replace(/_/g, "-"))[0] ?? null;
  } catch {
    return null;
  }
}

export function resolveLocale(
  candidates: readonly (string | null | undefined)[],
  available: readonly string[] = availableLocales,
  fallback: string = defaultLocale
): string {
  const byLowerCase = new Map(available.map((locale) => [locale.toLowerCase(), locale]));
  for (const candidate of candidates) {
    const normalized = candidate ? normalize(candidate) : null;
    if (!normalized) continue;
    const alias = localeAliases[normalized.toLowerCase()];
    const aliasMatch = alias && byLowerCase.get(alias.toLowerCase());
    if (aliasMatch) return aliasMatch;
    let tag: string | undefined = normalized;
    while (tag) {
      const match = byLowerCase.get(tag.toLowerCase());
      if (match) return match;
      const cut = tag.lastIndexOf("-");
      tag = cut > 0 ? tag.slice(0, cut) : undefined;
    }
    const languageDefault = languageDefaults[normalized.split("-")[0].toLowerCase()];
    const languageMatch = languageDefault && byLowerCase.get(languageDefault.toLowerCase());
    if (languageMatch) return languageMatch;
  }
  return fallback;
}
```

The `normalize` helper uses `Intl.getCanonicalLocales`, which older browsers such as IE11 do not provide; if you still target those browsers, replace it with manual casing of the language, script, and region subtags, or load a polyfill. With the available locales above, the resolver behaves as follows:

| Candidates            | Resolved locale | Why                                                       |
| --------------------- | --------------- | --------------------------------------------------------- |
| `en-US`               | `en`            | No `en-US` catalog, so the region subtag is removed       |
| `en-GB`               | `en-GB`         | The exact regional catalog is preferred over generic `en` |
| `ES_mx`               | `es`            | Underscores and casing are normalized first               |
| `zh-TW`               | `zh-Hant`       | Explicit alias, because truncation would only reach `zh`  |
| `zh-Hans-CN`          | `en`            | Simplified Chinese is not silently served Traditional     |
| `de-DE`, then `es-MX` | `es`            | An unsupported candidate falls through to the next one    |

:::caution Scripts are not regions
Removing a region subtag (`es-MX` to `es`) is usually safe. Removing or swapping a script subtag is not: `zh-Hans` and `zh-Hant`, or `sr-Latn` and `sr-Cyrl`, are different writing systems. Only map across scripts through an explicit alias that your team has deliberately chosen.
:::

### Using the resolver with detection and activation

`fromNavigator()` returns only `navigator.language`, the single most preferred language. To respect the user's full ordered preference list, pass `navigator.languages` as additional candidates. Explicit choices from the URL or storage can come first, so they win over the browser setting, while an unsupported stored value still falls through instead of breaking startup:

```ts title="i18n.ts"
import { i18n } from "@lingui/core";
import { fromNavigator, fromStorage, fromUrl, multipleDetect } from "@lingui/detect-locale";
import { resolveLocale } from "./resolveLocale";

export async function activateDetectedLocale() {
  const detected = multipleDetect(fromUrl("lang"), fromStorage("lang"), fromNavigator());
  const languages = typeof navigator !== "undefined" ? (navigator.languages ?? []) : [];
  const locale = resolveLocale([...detected, ...languages]);
  const { messages } = await import(`./locales/${locale}/messages`);
  i18n.loadAndActivate({ locale, messages });
}
```

Because `resolveLocale` only returns a value from your available list, as long as the default locale is in that list, the dynamic import path always names a catalog you ship. See [Dynamic Loading of Message Catalogs](/guides/dynamic-loading-catalogs) for the loading side of this setup.

### How this differs from `fallbackLocales`

Runtime mapping and [`fallbackLocales`](/ref/conf#fallbacklocales) solve different problems: mapping chooses which shipped catalog a detected tag activates before loading, while `fallbackLocales` fills a message missing from a locale at extract and compile time. For example, detected `es-AR` can activate the shipped `es`, but `fallbackLocales` alone does not make that happen, and runtime mapping does not fill gaps inside a regional catalog. Applications with regional catalogs may therefore need both.
