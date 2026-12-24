---
title: Lingui Vite Plugin
description: Use Lingui with Vite and compile your message catalogs on the fly
---

# Vite Plugin

Vite is a blazing fast frontend build tool powering the next generation of web applications.

The `@lingui/vite-plugin` is a Vite plugin that compiles Lingui catalogs on the fly, can transform Lingui macros natively and provides the necessary configuration for seamless integration with Vite.

[![npm-version](https://img.shields.io/npm/v/@lingui/vite-plugin?logo=npm&cacheSeconds=1800)](https://www.npmjs.com/package/@lingui/vite-plugin)
[![npm-downloads](https://img.shields.io/npm/dt/@lingui/vite-plugin?cacheSeconds=500)](https://www.npmjs.com/package/@lingui/vite-plugin)

## Installation

Install `@lingui/vite-plugin` as a development dependency:

```bash npm2yarn
npm install --save-dev @lingui/vite-plugin
```

For a complete installation guide, see [Installation and Setup](/installation#vite).

## Usage

To integrate Lingui with Vite, add the `@lingui/vite-plugin` inside your `vite.config.ts` as follows:

```ts title="vite.config.ts"
import { UserConfig } from "vite";
import { lingui } from "@lingui/vite-plugin";

const config: UserConfig = {
  plugins: [lingui({ macroTransform: true })],
};
```

With `macroTransform: true`, the plugin also transforms Lingui macros, so you don't need a separate Babel or SWC plugin for Lingui. This is the recommended setup. See [Native Macro Transform](#native-macro-transform) for details.

Then use [dynamic imports](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Statements/import#dynamic_imports) in your code to load only necessary catalog:

```ts
export async function dynamicActivate(locale: string) {
  const { messages } = await import(`./locales/${locale}.po`);

  i18n.load(locale, messages);
  i18n.activate(locale);
}
```

Remember that the file extension is mandatory.

:::tip
If you are using a format that has a different extension than `*.po`, you need to specify the `?lingui` suffix:

```ts
const { messages } = await import(`./locales/${language}.json?lingui`);
```

:::

## Native Macro Transform

The plugin can transform Lingui macros (`t`, `msg`, `<Trans>`, and others) natively using [`@lingui/native-tools`](https://www.npmjs.com/package/@lingui/native-tools), a Rust and SWC based toolchain. When enabled, `@rolldown/plugin-babel` with `linguiTransformerBabelPreset`, `@lingui/babel-plugin-lingui-macro` or `@lingui/swc-plugin` are no longer needed for Lingui macros.

The native transform is up to 2.5x faster than SWC with the Lingui plugin and up to 29x faster than Babel. It is disabled by default and will become the default in the next major release.

```ts title="vite.config.ts"
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { lingui } from "@lingui/vite-plugin";

export default defineConfig({
  plugins: [react(), lingui({ macroTransform: true })],
});
```

This works with `@vitejs/plugin-react`, `@vitejs/plugin-react-swc` and Vite 8+ with Rolldown. The transform runs in the `pre` stage and only touches files that import Lingui macros.

:::caution
The native transform doesn't support [`macro.jsxRuntime: "vue"`](/ref/conf#macrojsxruntime) yet and fails with an error when it is set. Vue projects should keep transforming macros with `@lingui/babel-plugin-lingui-macro`, see the [Vue tutorial](/tutorials/vue#configure-vite).
:::

Macro options such as `macro.corePackage`, `macro.jsxPackage`, `macro.jsxPlaceholderAttribute`, `macro.jsxPlaceholderDefaults`, `macro.jsxRuntime`, `macro.idPrefixLeader` and `runtimeConfigModule` are read from your [Lingui configuration](/ref/conf), so in most cases `true` is all you need.

Production builds emit `id`-only message descriptors, while development builds keep the `message` as well. This matches the behavior of the Babel and SWC plugins. To change it, set `descriptorFields` in the `macro` overrides, for example `"message"` to keep messages in production builds.

:::info
`@lingui/native-tools` ships prebuilt binaries for macOS, Linux, Windows and Android. There is no WASM fallback, so make sure your build environment matches one of the supported platforms. The binary is loaded lazily, only when `macroTransform` is enabled.
:::

:::note
`lingui extract` still uses Babel by default. Use the [native extractor](/guides/custom-extractor#native-extractor) to extract without Babel as well.
:::

### Options Reference

`macroTransform` accepts `true` to enable the transform with default options, or an object to fine-tune it:

```ts title="vite.config.ts"
lingui({
  macroTransform: {
    macro: {
      jsxPlaceholderAttribute: "_t",
    },
    parser: {
      syntax: "typescript",
      decorators: true,
    },
  },
});
```

- `macro` - overrides for the macro options derived from your Lingui configuration. Accepts a partial [`LinguiMacroOptions`](https://www.npmjs.com/package/@lingui/native-tools) object from `@lingui/native-tools`, for example `corePackage`, `jsxPackage`, `jsxPlaceholderAttribute`, `jsxPlaceholderDefaults`, `runtimeModules`, `idPrefixLeader` or `descriptorFields`. Explicit values take precedence over the values from `lingui.config`.
- `parser` - SWC parser options, the same as [`jsc.parser`](https://swc.rs/docs/configuration/compilation#jscparser) in `.swcrc`. The actual syntax (ECMAScript or TypeScript) and JSX support are inferred from the file name, Decorators are enabled by default. A custom `parser` replaces the defaults, so set `decorators: true` yourself if you need them.

## Per-Chunk Catalog Splitting

Enable `splitByChunk` to automatically split compiled message catalogs 1:1 with Vite/Rollup output chunks so each route or lazy component downloads only the translations it uses, instead of shipping one monolithic catalog per locale.

### Setup

1. Enable `splitByChunk` in `vite.config.ts`:

```ts title="vite.config.ts"
import { defineConfig } from "vite";
import { lingui } from "@lingui/vite-plugin";

export default defineConfig({
  plugins: [
    lingui({
      macroTransform: true,
      splitByChunk: true, // or { strategy: "dynamic-import" | "import-map" | "virtual-path", ... }
    }),
  ],
});
```

2. Connect your `I18n` instance using the zero-dependency `@lingui/vite-plugin/runtime` helper:

```ts title="src/i18n.ts"
import { i18n } from "@lingui/core";
import { registerChunkI18n } from "@lingui/vite-plugin/runtime";

export const chunkI18n = registerChunkI18n(i18n, { initialLocale: "en" });

// Fetches the active chunks' catalogs for "es" and calls i18n.activate("es")
await chunkI18n.activateLocale("es");
```

`registerChunkI18n` supports multiple concurrent or late-mounted `I18n` instances (pass `syncGlobalLocale: false` for scoped secondary instances).

:::tip
Keep `origins: true` (the default in `@lingui/format-po`) in `lingui.config` for fastest builds so the plugin indexes file-to-message mappings directly from catalog origins. If your catalogs are extracted with `origins: false`, the plugin falls back automatically to scanning compiled chunk code for macro-generated message IDs.
:::

### Runtime Loading Strategies

- **`"dynamic-import"` (default)**: Zero-server SPA mode targeting ES2022+ ESM output (non-ESM formats such as `cjs`, `iife`, or `umd` are skipped with a warning). Each chunk resolves its locale-to-asset URLs via `import.meta.url` (compatible with `base: "/"`, `"/subpath/"`, and `"./"`), applies a BCP-47 locale fallback cascade (`zh-Hant-TW` -> `zh-Hant` -> `zh`, `en-US` -> `en` -> `sourceLocale` -> first available locale), and supports in-place locale switching without page reloads.
- **`"import-map"`**: Injects bare specifier imports (`@messages/[file]`, or `@messages/groups/[group].js` when grouped) and marks them external automatically in client builds. An SSR or custom HTML server maps each specifier to the active locale's hashed asset via `<script type="importmap">` and `<link rel="modulepreload">` for zero network waterfall, no top-level `await`, and per-locale cache isolation.
- **`"virtual-path"`**: Injects root-relative imports (`/__i18n/catalogs/[file]`, or `/__i18n/catalogs/groups/[group].js` when grouped) resolved dynamically by an HTTP server or edge worker using `Cookie` / `Accept-Language` and per-locale `ETag` headers, keeping JS chunk hashes stable without top-level `await` or an inline import map.

:::caution

- **Top-level `await` (`dynamic-import`)**: Top-level `await` can invert module evaluation order relative to non-localized sibling modules and turns static chunk dependency chains into sequential catalog fetches. If `<html lang>` can differ from the client-detected locale (cookie, query string, or `localStorage`), set `globalThis.__linguiActiveLocale` in an inline `<head>` script before `<script type="module">`.
- **Vite 8 `build.chunkImportMap` (`import-map`)**: Browsers such as Firefox reject documents with multiple `<script type="importmap">` tags. If Vite 8's `build.chunkImportMap` already emits a `<script type="importmap">`, merge `@messages/*` entries into that existing tag in place (preserving attributes like `nonce`) instead of appending a second tag.
- **CDN caching (`virtual-path`)**: Returning `Vary: Cookie` directly behind shared CDNs keys the cache on the full raw `Cookie` header (session, CSRF, analytics cookies). Configure an edge worker or CDN cache policy to key strictly on the locale cookie (and `Accept-Language` if used).

:::

### Locale Tag Separators (`-` and `_`)

Catalog file discovery, `fallbackLocales` lookup, and `dynamic-import` runtime matching treat hyphens (`-`) and underscores (`_`) interchangeably. For example, a catalog stored on disk as `pt_BR/messages.po` or configured in `lingui.config` as `pt_BR` matches requests for `pt-BR` (and vice versa), while preserving your configured locale keys verbatim in manifests and emitted asset paths.

### Grouping Chunk Catalogs

At scale (500+ localized chunks), 1:1 per-chunk catalogs can bloat inline `<script type="importmap">` payloads (~40-200 KB) and increase HTTP/2 request counts. Provide `groupChunk` to merge selected chunks into shared compiled catalogs emitted once per `(group, locale)` with zero proxy JS chunks:

```ts title="vite.config.ts"
import { defineConfig } from "vite";
import { lingui, type ChunkGroupContext } from "@lingui/vite-plugin";

function groupChunk(chunk: ChunkGroupContext): string | null {
  // Derive groups from stable source paths rather than chunk.fileName hashes
  const match = chunk.localizedModuleIds[0]?.match(/^src\/features\/([^/]+)\//);
  return match ? match[1] : null; // null falls back to 1:1 splitting
}

export default defineConfig({
  plugins: [
    lingui({
      macroTransform: true,
      splitByChunk: {
        strategy: "import-map",
        groupChunk,
      },
    }),
  ],
});
```

- `ChunkGroupContext` provides `name`, `fileName` (note: may contain a pre-hash placeholder during `renderChunk`, so derive groups from source paths rather than hash suffixes), `facadeModuleId` (normalized root-relative POSIX path, or `null` for shared/virtual chunks), `isDynamicEntry`, `moduleIds`, and `localizedModuleIds` (normalized root-relative POSIX paths; empty when catalogs were extracted with `origins: false`).
- Return a relative POSIX group path using `[A-Za-z0-9._-]` segments (no `.`, `..`, dotfiles, leading/trailing slashes, backslashes, or whitespace), or `null`/`undefined` for standard 1:1 splitting. `groupChunk` must return the same value for a chunk across `renderChunk` and `generateBundle`.
- Default grouped specifiers use `@messages/groups/[group].js` (`import-map`), `/__i18n/catalogs/groups/[group].js` (`virtual-path`), and `group:[group]` (`dynamic-import`); default grouped output assets use `[locale]/groups/[group]-messages.js`. Custom `importPathFormat` and `outputFormat` strings also support the `[group]` placeholder.

### Development Mode (`virtual:lingui-chunk-dev`)

During `vite dev`, the plugin serves compiled catalogs on demand from `/__lingui_chunk_dev/<locale>.js`, deduplicates the initial catalog fetch, watches only catalog files, and pushes live HMR updates (`lingui:catalog-update`) on `.po` edits.

For standard Vite HTML apps, `transformIndexHtml` injects `import "virtual:lingui-chunk-dev";` automatically. For backend-rendered HTML dev servers (Django, Rails, Laravel, custom SSR) where `transformIndexHtml` does not run, import it once in your client entry:

```ts
import "virtual:lingui-chunk-dev";
```

In production builds and SSR, `virtual:lingui-chunk-dev` compiles to an empty module (`export {};`).

### Accessing Metadata Without `build.manifest`

When `build.manifest` is enabled, the plugin augments `.vite/manifest.json` with `messageVirtualImport` and `messageCatalogs`. When `build.manifest` is `false`, custom SSR or manifest plugins can read `plugin.api.getMessageCatalogs()` directly after `generateBundle`:

```ts
import type { ChunkSplitPluginAPI } from "@lingui/vite-plugin";
import type { Plugin } from "vite";

function customSsrManifestPlugin(): Plugin {
  let chunkSplitApi: ChunkSplitPluginAPI | undefined;
  return {
    name: "custom-ssr-manifest",
    configResolved(config) {
      chunkSplitApi = config.plugins.find((p) => p.name === "vite-plugin-lingui-chunk-split")?.api as
        ChunkSplitPluginAPI | undefined;
    },
    writeBundle() {
      const catalogs = chunkSplitApi?.getMessageCatalogs();
      // ReadonlyMap<chunkFileName, { messageVirtualImport, messageCatalogs }>
    },
  };
}
```

## Options

### `failOnMissing`

Fail the build when missing translations are detected.

- `true` or `"resolved"`: fail only if a translation is still missing after `fallbackLocales` are applied.
- `"catalog"`: fail if the target locale catalog itself has missing translations before `fallbackLocales` are applied.
- `false` or omitted: do not fail the build on missing translations.

### `failOnCompileError`

Fail the build when message compilation produces errors.

### `macroTransform`

Enable the native macro transform. Accepts `true` or an object with `macro` and `parser` overrides. Default: `false`. See [Native Macro Transform](#native-macro-transform).

### `splitByChunk`

Enable automatic per-chunk message catalog splitting. Accepts `true` (defaults to `strategy: "dynamic-import"`) or a `LinguiChunkSplitOptions` object (`strategy`, `groupChunk`, `importPathFormat`, `outputFormat`, `locales`). Default: `false`. See [Per-Chunk Catalog Splitting](#per-chunk-catalog-splitting).

## `linguiTransformerBabelPreset`

If you use `@rolldown/plugin-babel`, `@lingui/vite-plugin` exports `linguiTransformerBabelPreset` as a convenience helper for macro transformation:

```ts title="vite.config.ts"
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import babel from "@rolldown/plugin-babel";
import { lingui, linguiTransformerBabelPreset } from "@lingui/vite-plugin";

export default defineConfig({
  plugins: [
    react(),
    lingui(),
    babel({
      presets: [linguiTransformerBabelPreset()],
    }),
  ],
});
```

The preset prints a notice recommending the native macro transform. Set the `LINGUI_SUPPRESS_BABEL_WARNING=1` environment variable to hide it. The preset is not deprecated, but the native transform will become the default in the next major release.

### Migrating to the Native Macro Transform

1.  Enable the native transform: `lingui({ macroTransform: true })`.
2.  Remove `linguiTransformerBabelPreset` from the `@rolldown/plugin-babel` presets. If Babel was only used for Lingui, remove `@rolldown/plugin-babel` entirely, together with `@lingui/babel-plugin-lingui-macro` if nothing else uses it.
3.  If you keep `@rolldown/plugin-babel` for other presets (for example React Compiler), place `lingui()` before `babel()` in the `plugins` array so macros are transformed first.

```ts title="vite.config.ts"
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { lingui } from "@lingui/vite-plugin";

export default defineConfig({
  plugins: [react(), lingui({ macroTransform: true })],
});
```

## See Also

- [Dynamic Loading](/guides/dynamic-loading-catalogs)
- [Dynamic Import in Vite](https://vitejs.dev/guide/features.html#dynamic-import)
- [Per-Chunk Catalog Splitting Example](https://github.com/lingui/js-lingui/tree/main/examples/vite-project-chunk-split)
