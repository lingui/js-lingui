# Per-Chunk i18n Catalog Splitting PoC (`@lingui/vite-plugin`)

This example demonstrates **per-chunk message catalog splitting** in `@lingui/vite-plugin` (`lingui({ macroTransform: true, splitByChunk: ... })`), implementing all three runtime loading strategies proposed in [RFC Discussion #2672](https://github.com/lingui/js-lingui/discussions/2672).

Instead of bundling a monolithic `<locale>/messages.js` catalog or manually maintaining route-level catalogs, the Vite plugin automatically:
1. Maps every Rollup/Rolldown/Vite chunk (`main` entry + `React.lazy(() => import("./LazyPanel"))`) to the exact set of message IDs referenced by the modules inside that chunk.
2. Compiles and emits a separate per-chunk, per-locale catalog asset (`dist/assets/<locale>/<chunk>-messages-<hash>.js`).
3. Injects a tiny catalog loader prelude at the top of each chunk and enriches `.vite/manifest.json` (and `plugin.api.getMessageCatalogs()`) with `messageVirtualImport` and `messageCatalogs`.

---

## Quick Start

From `examples/vite-project-chunk-split`:

```bash
# Build and run any strategy interactively at http://localhost:3000
yarn start:dynamic
yarn start:import-map
yarn start:virtual-path
```

Open:
- `http://localhost:3000/?lang=en` (English)
- `http://localhost:3000/?lang=es` (Spanish)
- `http://localhost:3000/?lang=en-XA` (Pseudolocale: Accented `⟦ ... ⟧`)
- `http://localhost:3000/?lang=en-XB` (Pseudolocale: Right-to-Left)

Click **"Load Lazy Chunk"** to dynamically import `LazyPanel.tsx` and observe in DevTools Network that only `LazyPanel-messages-<hash>.js` for the active locale is downloaded.

---

## The 3 Runtime Loading Strategies

### 1. `strategy: "dynamic-import"` (Default, Zero Server Requirements)
- **How it works**: Each chunk registers its locale-to-asset map on `globalThis.__linguiCatalogMap[chunkFile]` and awaits `globalThis.__linguiLoadChunk(chunkFile)` (using ES2022+ top-level `await`) before rendering.
- **Hot locale switching**: [`src/i18n.ts`](./src/i18n.ts) registers its `I18n` instance via `registerChunkI18n` from `@lingui/vite-plugin/runtime`. Calling `chunkI18n.activateLocale(newLocale)` fetches the new locale catalogs for all currently loaded chunks in parallel without reloading the page.
- **Trade-offs**:
  - **1-hop & chained fetch waterfalls**: Without a server injecting `<link rel="modulepreload">`, the browser downloads `LazyPanel-<hash>.js` first and then discovers `LazyPanel-messages-<hash>.js`. Top-level `await` (TLA) also serializes static chunk dependency chains into sequential catalog fetches and can invert evaluation order relative to non-localized sibling modules that do not use TLA.
  - **Initial locale initialization**: When `<html lang>` can differ from the client-detected locale (e.g. from a cookie, query param, or `localStorage`), set `globalThis.__linguiActiveLocale` in an inline `<head>` script before `<script type="module">` so initial chunks fetch the matching locale on the first request.

### 2. `strategy: "import-map"` (Recommended for SSR / Custom HTML Servers)
- **How it works**:
  - Chunks contain a static import: `import { messages as __lingui_chunk_messages__ } from "@messages/assets/LazyPanel-<hash>.js";`.
  - The plugin automatically marks `@messages/*` as external in client builds so users do not need manual bundler external configuration.
  - At request time, [`server.mjs`](./server.mjs) reads `.vite/manifest.json`, resolves the user's locale (`?lang=`, cookie, or `Accept-Language`), and injects `<link rel="modulepreload">` plus a single `<script type="importmap">` via `injectImportMapAndPreloads`.
- **Benefits**:
  - **Zero network waterfall**: `<link rel="modulepreload">` fetches the entry JS and its locale catalog in parallel, with no top-level `await`.
  - **Per-locale cache isolation**: JS chunk files (`assets/LazyPanel-<hash>.js`) never contain locale hashes. Updating a Spanish translation only changes `assets/es/LazyPanel-messages-<hash>.js`; the JS chunk hash and all other locale catalog hashes remain unchanged.
- **Production considerations**:
  - **Vite 8 `build.chunkImportMap` merging**: Browsers such as Firefox reject documents with multiple `<script type="importmap">` tags. `injectImportMapAndPreloads` in [`server.mjs`](./server.mjs) merges `@messages/*` entries into any existing `<script type="importmap">` in place (preserving attributes like `nonce`/`integrity` and existing entries) rather than appending a second tag.
  - **Inline import-map size at 500+ chunks**: Listing every lazy chunk inline can add ~40-200 KB of JSON per HTML response at 500+ localized chunks. Use `splitByChunk.groupChunk` (see the [Vite plugin reference](../../website/docs/ref/vite-plugin.md#grouping-chunk-catalogs)) to consolidate chunks into fewer shared domain catalogs.

### 3. `strategy: "virtual-path"` (Server Route / Edge Worker Resolution)
- **How it works**:
  - Chunks import from a fixed server path: `import { messages as __lingui_chunk_messages__ } from "/__i18n/catalogs/assets/LazyPanel-<hash>.js";`.
  - [`server.mjs`](./server.mjs) intercepts `GET /__i18n/catalogs/*`, looks up the active locale's compiled asset in `.vite/manifest.json`, and serves it with:
    ```http
    Cache-Control: public, max-age=0, must-revalidate
    ETag: "LazyPanel-messages-CF7ABML7"
    Vary: Cookie, Accept-Language
    ```
  - Repeat requests with a matching `If-None-Match` header immediately receive `304 Not Modified`.
- **CDN caching caveat**: On shared CDNs (CloudFront, Fastly, Cloudflare), `Vary: Cookie` keys the cache on the entire raw `Cookie` header (including session, CSRF, and analytics cookies), collapsing cache hit ratios. In production, configure an edge worker or CDN cache policy to normalize the cache key strictly to the locale cookie (and `Accept-Language` if used).

---

## Performance Note: Catalog `origins` vs. Code Scanning Fallback

For fastest builds, keep `origins: true` (the default in `@lingui/format-po`) in your `lingui.config.ts`. With `origins: true`, `ChunkCatalogCompiler` indexes file-to-message mappings directly from your source `.po` catalog headers (`#: src/LazyPanel.tsx:16`) at startup with zero per-module parsing overhead during `vite build`.

If your team prefers `origins: false` in version control to reduce git diff noise, you can either:
1. Rely on the plugin's automatic fallback (which scans transformed chunk code for macro-generated `id: "<msgId>"` tokens), or
2. Use a dedicated build config (e.g. `lingui({ configPath: "./lingui.build.config.ts", splitByChunk: true })`) that enables `origins: true` during CI/CD extraction right before building.
