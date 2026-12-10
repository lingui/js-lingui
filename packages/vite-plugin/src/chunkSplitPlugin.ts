import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"

import type { FailOnMissingOption } from "@lingui/cli/api"
import type { LinguiConfigNormalized } from "@lingui/conf"
import type { Plugin, ResolvedConfig } from "vite"

import { ChunkCatalogCompiler } from "./chunkCatalogCompiler"

export type ChunkSplitStrategy =
  "dynamic-import" | "import-map" | "virtual-path"

/**
 * Metadata passed to {@link LinguiChunkSplitOptions.groupChunk} for each localized chunk.
 */
export interface ChunkGroupContext {
  readonly name: string
  /**
   * Normalized POSIX chunk filename. Note: during `renderChunk` and `augmentChunkHash`,
   * Rollup/Rolldown may pass a pre-hash placeholder (e.g. `assets/chat-!~{000}~.js`),
   * whereas `generateBundle` receives the final hashed filename (`assets/chat-BZNtVh1O.js`).
   * Derive groups from `localizedModuleIds`, `name`, `facadeModuleId`, `moduleIds`,
   * or stable directory prefixes rather than the hash suffix.
   */
  readonly fileName: string
  /**
   * Normalized root-relative POSIX path of the chunk's facade module, or `null`
   * for shared or virtual-facade chunks.
   */
  readonly facadeModuleId: string | null
  readonly isDynamicEntry: boolean
  readonly moduleIds: readonly string[]
  /**
   * Normalized repo-relative POSIX paths of modules in the chunk that reference messages.
   * Empty when catalogs were extracted with `origins: false`.
   */
  readonly localizedModuleIds: readonly string[]
}

/**
 * Per-chunk message catalog metadata emitted during a client build, keyed by chunk `fileName`.
 */
export interface ChunkMessageCatalogs {
  /**
   * Virtual import specifier (in `"import-map"` / `"virtual-path"` modes)
   * or chunk/group identifier (in `"dynamic-import"` mode) for the chunk's messages.
   */
  readonly messageVirtualImport: string
  /**
   * Locale -> emitted asset file name of the chunk's compiled messages.
   */
  readonly messageCatalogs: Readonly<Record<string, string>>
}

/**
 * Public plugin API exposed on `plugin.api` by {@link createChunkSplitPlugin}.
 */
export interface ChunkSplitPluginAPI {
  /**
   * Returns the per-chunk message catalogs of the last client build, keyed by
   * normalized chunk `fileName` (e.g. `"assets/index-a1b2.js"`).
   *
   * Available after the `generateBundle` hook completes, including when
   * `build.manifest` is `false` (for custom SSR or asset manifest plugins).
   */
  getMessageCatalogs(): ReadonlyMap<string, ChunkMessageCatalogs>
}

/**
 * Configuration options for per-chunk catalog splitting.
 */
export interface LinguiChunkSplitOptions {
  /**
   * Runtime loading strategy:
   * - `"dynamic-import"` (default): Injects top-level `await globalThis.__linguiLoadChunk(...)`
   *   for static SPA hosting and hot locale switching without page reloads (requires ES2022+ target).
   * - `"import-map"`: Injects bare specifier imports (`@messages/[file]`, or
   *   `@messages/groups/[group].js` when grouped) resolved via `<script type="importmap">` +
   *   `<link rel="modulepreload">` injected by an SSR server.
   * - `"virtual-path"`: Injects root-relative imports (`/__i18n/catalogs/[file]`, or
   *   `/__i18n/catalogs/groups/[group].js` when grouped) resolved dynamically
   *   by an HTTP server or edge router via Cookie / `Accept-Language` headers.
   *
   * @default "dynamic-import"
   */
  strategy?: ChunkSplitStrategy

  /**
   * Import specifier pattern injected at the top of chunks in `"import-map"` and `"virtual-path"` modes.
   * Supports `[file]` (normalized chunk `fileName`, e.g. `assets/chat-1234.js`),
   * `[name]` (sanitized chunk base name), and `[group]` (resolved group name from `groupChunk`,
   * falling back to `[file]` without its extension for ungrouped chunks).
   *
   * Defaults to:
   * - `"@messages/[file]"` (ungrouped) / `"@messages/groups/[group].js"` (grouped) when `strategy === "import-map"`
   * - `"/__i18n/catalogs/[file]"` (ungrouped) / `"/__i18n/catalogs/groups/[group].js"` (grouped) when `strategy === "virtual-path"`
   */
  importPathFormat?: string

  /**
   * Emitted catalog asset naming pattern.
   * Supports placeholders:
   * - `[locale]`: Configured locale code (e.g. `en`, `es-419`, `pt_BR`)
   * - `[name]`: Sanitized chunk base name (e.g. `chat`)
   * - `[group]`: Resolved group name from `groupChunk` (falls back to `[name]` for ungrouped chunks)
   * - `[hash]`: Optional 8-character content hash of the compiled catalog.
   *   When `[hash]` is omitted (the default), the pattern is passed as `name` to Rollup's
   *   `emitFile({ type: "asset", name })` so Vite's `assetFileNames` appends `-[hash].js` automatically.
   *
   * Defaults to `"[locale]/[name]-messages.js"` for ungrouped chunks and
   * `"[locale]/groups/[group]-messages.js"` for grouped chunks when not customized.
   *
   * @default "[locale]/[name]-messages.js"
   */
  outputFormat?: string

  /**
   * Optional callback to group multiple localized chunks into shared compiled catalogs
   * emitted once per `(group, locale)` with zero proxy JS chunks.
   *
   * Return a non-empty relative POSIX group name (e.g. `"checkout"` or `"features/checkout"`)
   * to merge chunks into a shared group catalog, or `null`/`undefined` to preserve standard
   * 1:1 per-chunk splitting. Must return the same value for a chunk across `renderChunk`
   * and `generateBundle`.
   */
  groupChunk?: (chunk: ChunkGroupContext) => string | null | undefined

  /**
   * Explicit subset of locales to emit for each chunk.
   * Defaults to `locales` from `lingui.config`.
   */
  locales?: string[]

  /**
   * Project root directory override when calling `createChunkSplitPlugin` standalone.
   */
  cwd?: string

  /**
   * Custom path to `lingui.config` when calling `createChunkSplitPlugin` standalone.
   */
  configPath?: string

  /**
   * Skip `lingui.config` validation when calling `createChunkSplitPlugin` standalone.
   */
  skipValidation?: boolean

  /**
   * Pre-loaded normalized Lingui configuration.
   */
  linguiConfig?: LinguiConfigNormalized

  /**
   * Fail compilation when ICU message syntax errors are encountered.
   */
  failOnCompileError?: boolean

  /**
   * Fail compilation when translations are missing after `fallbackLocales` are applied.
   */
  failOnMissing?: FailOnMissingOption
}

const DEV_CATALOG_ROUTE = "__lingui_chunk_dev/"
const DEV_VIRTUAL_MODULE_ID = "virtual:lingui-chunk-dev"
const RESOLVED_DEV_VIRTUAL_MODULE_ID = "\0virtual:lingui-chunk-dev"
const DEV_HMR_EVENT = "lingui:catalog-update"

/**
 * Matches a safe POSIX path segment for `groupChunk` names (e.g. `"checkout"`,
 * `"v2.billing"`), rejecting `.`, `..`, dotfiles like `.hidden`, whitespace, and special chars.
 */
const GROUP_SEGMENT_RE = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/

/**
 * Matches leading comments/whitespace followed by one or more `"use client"` / `"use strict"`
 * directives so injected imports/loaders are placed right after module directives.
 */
const LEADING_DIRECTIVES_RE =
  /^(?:(?:\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|\s)*)(['"]use (?:client|strict)['"];?\s*)+/

function createNullProtoRecord<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>
}

/**
 * Builds a minimal v3 line-offset source map after injecting `injectedLineCount` lines
 * at `insertOffset` in `code`. Used as a zero-dependency fallback when `meta.magicString`
 * is not provided in `renderChunk` (on Vite 6/7 with Rollup, or on Vite 8 with Rolldown
 * when `experimental.nativeMagicString` is not enabled).
 */
function createInjectionSourceMap(
  fileName: string,
  code: string,
  insertOffset: number,
  injectedLineCount: number,
) {
  const splitMidLine = insertOffset > 0 && code[insertOffset - 1] !== "\n"
  const prefixLines =
    insertOffset > 0 ? code.slice(0, insertOffset).split("\n").length - 1 : 0
  const totalOriginalLines = code.split("\n").length
  const lineMappings: string[] = []
  let prevOriginalLine = -1

  const pushOriginalLine = (origLine: number) => {
    if (prevOriginalLine === -1) {
      // Initial mapping always starts from source line 0 (`AAAA`); when `origLine === 0`, delta is 0.
      lineMappings.push("AAAA")
    } else if (origLine === prevOriginalLine) {
      lineMappings.push("AAAA")
    } else {
      lineMappings.push("AACA")
    }
    prevOriginalLine = origLine
  }

  for (let i = 0; i < prefixLines; i++) {
    pushOriginalLine(i)
  }
  if (splitMidLine) {
    pushOriginalLine(prefixLines)
  }
  const unmappedLines = splitMidLine ? injectedLineCount - 1 : injectedLineCount
  for (let i = 0; i < unmappedLines; i++) {
    lineMappings.push("")
  }
  for (let i = prefixLines; i < totalOriginalLines; i++) {
    pushOriginalLine(i)
  }

  return {
    version: 3,
    file: fileName,
    sources: [fileName],
    sourcesContent: [code],
    names: [] as string[],
    mappings: lineMappings.join(";"),
  }
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

function replacePlaceholders(
  pattern: string,
  values: Record<string, string>,
): string {
  return pattern.replace(/\[([a-z]+)\]/g, (match, token: string) =>
    Object.prototype.hasOwnProperty.call(values, token)
      ? values[token]!
      : match,
  )
}

function serializeCatalogMapLiteral(
  relativeCatalogs: Record<string, string>,
): string {
  const json = JSON.stringify(relativeCatalogs)
  if (Object.prototype.hasOwnProperty.call(relativeCatalogs, "__proto__")) {
    return `JSON.parse(${JSON.stringify(json)})`
  }
  return json
}

function getDefaultImportPathFormat(strategy: ChunkSplitStrategy): string {
  if (strategy === "virtual-path") {
    return "/__i18n/catalogs/[file]"
  }
  return "@messages/[file]"
}

function deriveExternalPrefix(importPathFormat: string): string {
  const bracketIdx = importPathFormat.indexOf("[")
  const prefix =
    bracketIdx !== -1 ? importPathFormat.slice(0, bracketIdx) : importPathFormat
  return prefix || "@messages/"
}

function getChunkBaseName(chunk: { name?: string; fileName: string }): string {
  const cleanFileName = chunk.fileName.replace(/\\/g, "/")
  const rawName = chunk.name
    ? path.basename(chunk.name)
    : path.basename(cleanFileName, path.extname(cleanFileName))
  return rawName.replace(/[^a-zA-Z0-9_-]/g, "_")
}

function getChunkCacheKey(chunk: {
  name?: string
  moduleIds: readonly string[]
}): string {
  return `${chunk.name ?? ""}\0${chunk.moduleIds.join("\0")}`
}

function toRelativeChunkAssetPath(
  chunkFileName: string,
  assetFileName: string,
): string {
  const chunkDir = path.posix.dirname(chunkFileName)
  const rel = path.posix.relative(
    chunkDir === "." ? "" : chunkDir,
    assetFileName,
  )
  return rel.startsWith(".") ? rel : `./${rel}`
}

function resolveValidatedGroup(
  raw: unknown,
  chunkFileName: string,
): string | null {
  if (raw === null || raw === undefined) {
    return null
  }
  if (typeof raw !== "string") {
    throw new Error(
      `Lingui Chunk Split: groupChunk for "${chunkFileName}" must return a string, null, or undefined.`,
    )
  }
  const segments = raw.split("/")
  const isValid =
    raw.length > 0 &&
    !raw.startsWith("/") &&
    !raw.endsWith("/") &&
    segments.every((seg) => GROUP_SEGMENT_RE.test(seg))

  if (!isValid) {
    throw new Error(
      `Lingui Chunk Split: Invalid groupChunk name ${JSON.stringify(raw)} for chunk "${chunkFileName}". Group names must be non-empty relative POSIX path segments containing only [A-Za-z0-9._-] without ".", "..", leading/trailing slashes, backslashes, or whitespace.`,
    )
  }

  return raw
}

interface ChunkContextInput {
  readonly name?: string
  readonly fileName: string
  readonly facadeModuleId?: string | null
  readonly isDynamicEntry?: boolean
  readonly moduleIds: readonly string[]
}

function buildChunkGroupContext(
  chunk: ChunkContextInput,
  activeCompiler: ChunkCatalogCompiler,
): ChunkGroupContext {
  return {
    name: chunk.name ?? "",
    fileName: chunk.fileName.replace(/\\/g, "/"),
    facadeModuleId: activeCompiler.normalizePath(chunk.facadeModuleId) || null,
    isDynamicEntry: !!chunk.isDynamicEntry,
    moduleIds: Object.freeze([...chunk.moduleIds]),
    localizedModuleIds: Object.freeze(
      activeCompiler.getLocalizedModuleIds(chunk.moduleIds),
    ),
  }
}

function resolveCatalogSpecifier(params: {
  strategy: ChunkSplitStrategy
  importPathFormat: string
  hasCustomImportPathFormat: boolean
  cleanFileName: string
  baseName: string
  group: string | null
}): string {
  const {
    strategy,
    importPathFormat,
    hasCustomImportPathFormat,
    cleanFileName,
    baseName,
    group,
  } = params
  const cleanFileNameNoExt = cleanFileName.replace(/\.[^/.]+$/, "")

  if (strategy === "dynamic-import") {
    return group !== null ? `group:${group}` : cleanFileName
  }

  if (group !== null) {
    if (!hasCustomImportPathFormat) {
      return strategy === "virtual-path"
        ? `/__i18n/catalogs/groups/${group}.js`
        : `@messages/groups/${group}.js`
    }
    if (importPathFormat.includes("[group]")) {
      return replacePlaceholders(importPathFormat, {
        group,
        name: group,
        file: `groups/${group}.js`,
      })
    }
    return replacePlaceholders(importPathFormat, {
      file: `groups/${group}.js`,
      name: `groups/${group}`,
    })
  }

  return replacePlaceholders(importPathFormat, {
    file: cleanFileName,
    group: cleanFileNameNoExt,
    name: baseName,
  })
}

function buildDynamicImportLoaderInjection(
  cleanFileName: string,
  catalogKey: string,
  sourceLocale: string,
): string {
  const placeholder = JSON.stringify(`__LINGUI_CHUNK_MAP_${cleanFileName}__`)
  const keyJson = JSON.stringify(catalogKey)
  const srcJson = JSON.stringify(sourceLocale)
  // Emits the chunk prelude that registers catalog URLs on globalThis.__linguiCatalogMap
  // and installs/awaits globalThis.__linguiLoadChunk with BCP-47 fallback and dedupe.
  return `((m, b) => {
  const r = Object.create(null);
  for (const k of Object.keys(m)) r[k] = new URL(m[k], b).href;
  (globalThis.__linguiCatalogMap ??= Object.create(null))[${keyJson}] = r;
})(${placeholder}, import.meta.url);
await (globalThis.__linguiLoadChunk ??= async (n, l) => {
  const g = globalThis;
  (g.__linguiLoadedChunks ??= new Set()).add(n);
  const cm = g.__linguiCatalogMap;
  const map = cm && Object.hasOwn(cm, n) ? cm[n] : undefined;
  if (!map) return;
  const src = ${srcJson};
  const find = (t) => {
    if (!t) return;
    if (Object.hasOwn(map, t)) return t;
    const lo = t.replace(/_/g, "-").toLowerCase();
    return Object.keys(map).find((k) => k.replace(/_/g, "-").toLowerCase() === lo);
  };
  const req = l || g.__linguiActiveLocale || g.document?.documentElement?.lang || src;
  let key = find(req);
  if (!key && req) {
    const p = req.split(/[-_]/);
    while (p.length > 1 && !key) { p.pop(); key = find(p.join("-")); }
  }
  key ||= find(src) || Object.keys(map)[0];
  if (!key) return;
  const eff = req || key;
  const loads = (g.__linguiChunkLoads ??= Object.create(null));
  const lk = n + "\\u0000" + eff;
  if (Object.hasOwn(loads, lk)) return loads[lk];
  const pr = import(/* @vite-ignore */ map[key]).then((mod) => {
    const load = (g.__linguiLoad ??= (m, lc, cn) => (g.__linguiQueue ??= []).push([m, lc, cn]));
    load(mod.messages, eff, n);
    if (mod.locale && mod.locale !== eff && !g.__linguiRuntime?.entries?.size) load(mod.messages, mod.locale, n);
  }).catch((err) => {
    if (loads[lk] === pr) delete loads[lk];
    throw err;
  });
  return (loads[lk] = pr);
})(${keyJson});
`
}

/**
 * Creates the Vite/Rollup plugin that splits Lingui message catalogs per output JS chunk
 * (or per group when `groupChunk` is provided).
 */
export function createChunkSplitPlugin(
  options?: LinguiChunkSplitOptions,
): Plugin<ChunkSplitPluginAPI> {
  return createChunkSplitPluginInternal(options)
}

export function createChunkSplitPluginInternal(
  options?: LinguiChunkSplitOptions,
  getLinguiConfig?: () => LinguiConfigNormalized | undefined,
): Plugin<ChunkSplitPluginAPI> {
  const strategy: ChunkSplitStrategy = options?.strategy ?? "dynamic-import"
  const hasCustomImportPathFormat = options?.importPathFormat !== undefined
  const hasCustomOutputFormat = options?.outputFormat !== undefined
  const importPathFormat =
    options?.importPathFormat ?? getDefaultImportPathFormat(strategy)
  const outputFormat = options?.outputFormat ?? "[locale]/[name]-messages.js"
  const externalPrefix = deriveExternalPrefix(importPathFormat)
  const externalRegex = new RegExp(`^${escapeRegExp(externalPrefix)}`)

  let compiler: ChunkCatalogCompiler | undefined
  let compilerSearchRoot: string | undefined
  let config: ResolvedConfig | undefined
  let isBuild = false
  let warnedNonVite = false
  // Vite 8 invokes `buildStart` once per `build.lib.formats` pass (e.g. `es` then `cjs`),
  // so only clear `chunkI18nMap` on fresh `configResolved` or after `watchChange` rebuilds.
  let pendingCatalogMapReset = false
  let watchedCatalogFiles: Set<string> | undefined
  let refreshWatchFilesPromise: Promise<Set<string>> | undefined

  const chunkI18nMap = new Map<string, ChunkMessageCatalogs>()
  const renderedChunkMessageIds = new Map<string, Set<string>>()
  const renderedChunkGroups = new Map<string, string | null>()
  const renderedGroupMessageIds = new Map<string, Set<string>>()
  const skippedNonEsmChunks = new Set<string>()
  const warnedNonEsmFormats = new Set<string>()
  const wrappedExternals = new WeakSet<(...args: any[]) => unknown>()

  function buildCompiler(fallbackRoot?: string): ChunkCatalogCompiler {
    const sharedConfig = options?.linguiConfig ?? getLinguiConfig?.()
    const targetRoot = options?.cwd ?? fallbackRoot
    const resolvedTargetRoot = targetRoot ? path.resolve(targetRoot) : undefined
    compilerSearchRoot = resolvedTargetRoot
    const canReuseShared =
      !!options?.linguiConfig ||
      !!(
        sharedConfig &&
        (!resolvedTargetRoot ||
          path.resolve(sharedConfig.rootDir) === resolvedTargetRoot)
      )
    return new ChunkCatalogCompiler({
      rootDir:
        resolvedTargetRoot ??
        (canReuseShared ? sharedConfig?.rootDir : undefined),
      configPath: options?.configPath,
      skipValidation: options?.skipValidation,
      linguiConfig: canReuseShared ? sharedConfig : undefined,
      locales: options?.locales,
      failOnCompileError: options?.failOnCompileError,
      failOnMissing: options?.failOnMissing,
    })
  }

  function getCompiler(env?: {
    config?: ResolvedConfig
  }): ChunkCatalogCompiler {
    return (compiler ??= buildCompiler(env?.config?.root ?? config?.root))
  }

  function getActiveBuildConfig(env?: {
    config?: ResolvedConfig
  }): ResolvedConfig["build"] | undefined {
    return env?.config?.build ?? config?.build
  }

  function getActiveRoot(env?: { config?: ResolvedConfig }): string {
    return env?.config?.root ?? config?.root ?? process.cwd()
  }

  function isClientEnvironment(env?: {
    name?: string
    config?: ResolvedConfig
  }): boolean {
    if (env?.name) {
      return env.name === "client" && !env.config?.build?.ssr
    }
    return !config?.build?.ssr
  }

  function checkNonViteEnvironment(ctx?: {
    meta?: object
    warn?: (msg: string) => void
  }): boolean {
    if (ctx?.meta && !("viteVersion" in ctx.meta)) {
      if (!warnedNonVite) {
        warnedNonVite = true
        ctx.warn?.(
          "Lingui Chunk Split: Non-Vite Rollup/Rolldown environment detected (missing Vite plugin context). Skipping chunk catalog splitting because this plugin requires Vite.",
        )
      }
      return true
    }
    return false
  }

  function checkNonEsmFormat(
    ctx: { warn?: (msg: string) => void } | undefined,
    format?: string,
  ): boolean {
    if (format && format !== "es") {
      if (!warnedNonEsmFormats.has(format)) {
        warnedNonEsmFormats.add(format)
        ctx?.warn?.(
          `Lingui Chunk Split: Skipping chunk catalog splitting for non-ESM output format "${format}". Only ESM ("es") output is supported.`,
        )
      }
      return true
    }
    return false
  }

  async function refreshWatchFiles(watcher?: {
    add?: (paths: string | readonly string[]) => unknown
  }): Promise<Set<string>> {
    if (refreshWatchFilesPromise) {
      return refreshWatchFilesPromise
    }
    const pending = getCompiler()
      .getWatchFiles()
      .then((files) => {
        const normalized = new Set(files.map((f) => path.resolve(f)))
        watchedCatalogFiles = normalized
        if (normalized.size > 0) {
          watcher?.add?.([...normalized])
        }
        return normalized
      })
    const tracked = pending.finally(() => {
      if (refreshWatchFilesPromise === tracked) {
        refreshWatchFilesPromise = undefined
      }
    })
    refreshWatchFilesPromise = tracked
    return tracked
  }

  function mutateManifest(manifest: Record<string, unknown>): boolean {
    let mutated = false
    for (const item of Object.values(manifest)) {
      if (
        item &&
        typeof item === "object" &&
        "file" in item &&
        typeof (item as { file: unknown }).file === "string"
      ) {
        const manifestChunk = item as {
          file: string
          messageVirtualImport?: string
          messageCatalogs?: Readonly<Record<string, string>>
        }
        const cleanItemFile = manifestChunk.file.replace(/\\/g, "/")
        const chunkInfo = chunkI18nMap.get(cleanItemFile)
        if (chunkInfo) {
          manifestChunk.messageVirtualImport = chunkInfo.messageVirtualImport
          manifestChunk.messageCatalogs = chunkInfo.messageCatalogs
          mutated = true
        }
      }
    }
    return mutated
  }

  const api: ChunkSplitPluginAPI = {
    getMessageCatalogs() {
      return chunkI18nMap
    },
  }

  return {
    name: "vite-plugin-lingui-chunk-split",
    enforce: "post",
    api,

    configEnvironment(name, envConfig, env) {
      if (strategy === "dynamic-import") {
        return
      }
      if (
        name !== "client" ||
        env?.isSsrBuild ||
        (env as { ssrBuild?: boolean } | undefined)?.ssrBuild ||
        envConfig?.build?.ssr ||
        (env?.command && env.command !== "build")
      ) {
        return
      }

      const buildConfig = envConfig?.build as
        | {
            rollupOptions?: { external?: unknown }
            rolldownOptions?: { external?: unknown }
          }
        | undefined

      const isRolldown =
        !!(this?.meta as { rolldownVersion?: string } | undefined)
          ?.rolldownVersion || !!buildConfig?.rolldownOptions

      const existingExternal =
        buildConfig?.rolldownOptions?.external ??
        buildConfig?.rollupOptions?.external

      const hasMatchingRegex = (item: unknown): boolean =>
        item instanceof RegExp &&
        item.source === externalRegex.source &&
        item.flags === externalRegex.flags

      if (typeof existingExternal === "function") {
        const existingFn = existingExternal as (
          id: string,
          parentId?: string,
          isResolved?: boolean,
        ) => boolean | null | void
        if (wrappedExternals.has(existingFn)) {
          return
        }
        const wrapped = (
          id: string,
          parentId?: string,
          isResolved?: boolean,
        ) => {
          if (externalRegex.test(id)) {
            return true
          }
          return existingFn(id, parentId, !!isResolved)
        }
        wrappedExternals.add(wrapped)
        return {
          build: isRolldown
            ? { rolldownOptions: { external: wrapped } }
            : { rollupOptions: { external: wrapped } },
        }
      }

      if (
        hasMatchingRegex(existingExternal) ||
        (Array.isArray(existingExternal) &&
          existingExternal.some(hasMatchingRegex))
      ) {
        return
      }

      return {
        build: isRolldown
          ? { rolldownOptions: { external: [externalRegex] } }
          : { rollupOptions: { external: [externalRegex] } },
      }
    },

    configResolved(resolvedConfig) {
      if (!config || !resolvedConfig.build?.ssr) {
        config = resolvedConfig
        isBuild = resolvedConfig.command === "build"
        if (!resolvedConfig.build?.ssr) {
          chunkI18nMap.clear()
          warnedNonEsmFormats.clear()
          pendingCatalogMapReset = false
        }
      } else {
        isBuild = isBuild || resolvedConfig.command === "build"
      }

      const desiredRoot = options?.cwd ?? resolvedConfig.root
      const resolvedDesiredRoot = desiredRoot
        ? path.resolve(desiredRoot)
        : undefined
      if (
        !compiler ||
        (!options?.linguiConfig &&
          resolvedDesiredRoot &&
          compilerSearchRoot !== resolvedDesiredRoot)
      ) {
        compiler = buildCompiler(resolvedConfig.root)
      }
    },

    configureServer(server) {
      const basePrefix = server.config.base?.endsWith("/")
        ? server.config.base
        : `${server.config.base || ""}/`
      const routePrefix = `${basePrefix}${DEV_CATALOG_ROUTE}`

      void refreshWatchFiles(server.watcher).catch(() => {})

      const handleWatcherChange = async (id: string) => {
        const resolvedId = path.resolve(id)
        const knownFiles = watchedCatalogFiles
          ? watchedCatalogFiles
          : await refreshWatchFiles(server.watcher).catch(
              () => new Set<string>(),
            )
        if (!knownFiles.has(resolvedId)) {
          return
        }
        getCompiler().invalidate()
        watchedCatalogFiles = undefined
        void refreshWatchFiles(server.watcher).catch(() => {})
        const hotChannel = server.environments?.client?.hot ?? server.ws
        hotChannel?.send({
          type: "custom",
          event: DEV_HMR_EVENT,
          data: {
            file: resolvedId,
            timestamp: Date.now(),
          },
        })
      }

      server.watcher?.on?.("change", handleWatcherChange)

      server.middlewares.use(async (req, res, next) => {
        const rawUrl = req.url?.split("?")[0] ?? ""
        if (!rawUrl.startsWith(routePrefix) || !rawUrl.endsWith(".js")) {
          next()
          return
        }
        try {
          const locale = decodeURIComponent(
            rawUrl.slice(routePrefix.length, -3),
          )
          const activeCompiler = getCompiler()
          const initialized = await activeCompiler.init()
          if (!initialized) {
            res.statusCode = 404
            res.end("")
            return
          }
          if (!watchedCatalogFiles) {
            void refreshWatchFiles(server.watcher).catch(() => {})
          }
          const code = await activeCompiler.compileChunkCatalog(
            locale,
            activeCompiler.knownMessageIds,
            (msg) => server.config.logger.warn(msg),
          )
          res.statusCode = 200
          res.setHeader("Content-Type", "application/javascript; charset=utf-8")
          res.setHeader("Cache-Control", "no-store")
          res.end(code)
        } catch (err) {
          next(err)
        }
      })
    },

    transformIndexHtml: {
      order: "pre",
      handler() {
        if (isBuild || !config) {
          return
        }
        return [
          {
            tag: "script",
            attrs: { type: "module" },
            children: `import ${JSON.stringify(DEV_VIRTUAL_MODULE_ID)};`,
            injectTo: "head-prepend",
          },
        ]
      },
    },

    async buildStart() {
      if (checkNonViteEnvironment(this)) {
        return
      }
      if (!isClientEnvironment(this?.environment)) {
        return
      }

      if (pendingCatalogMapReset || !config) {
        chunkI18nMap.clear()
        warnedNonEsmFormats.clear()
        pendingCatalogMapReset = false
      }
      renderedChunkMessageIds.clear()
      renderedChunkGroups.clear()
      renderedGroupMessageIds.clear()
      skippedNonEsmChunks.clear()

      const activeCompiler = getCompiler(this?.environment)
      const initialized = await activeCompiler.init()

      if (!initialized) {
        const msg = `Lingui Chunk Split: Translation catalog not found in ${activeCompiler.rootDir}`
        if (isBuild) {
          this.error(msg)
        } else {
          this.warn(msg)
        }
        return
      }

      const watchFiles = await activeCompiler.getWatchFiles()
      watchedCatalogFiles = new Set(watchFiles.map((f) => path.resolve(f)))
      for (const watchFile of watchFiles) {
        this.addWatchFile?.(watchFile)
      }

      const activeBuildConfig = getActiveBuildConfig(this?.environment)
      if (isBuild && strategy === "dynamic-import") {
        await activeCompiler.preloadMessageDigests(
          activeCompiler.availableLocales,
          !!activeBuildConfig?.watch,
        )
      }
    },

    watchChange(id) {
      if (isBuild) {
        pendingCatalogMapReset = true
      }
      if (watchedCatalogFiles?.has(path.resolve(id))) {
        getCompiler().invalidate()
      }
    },

    resolveId(id) {
      if (id === DEV_VIRTUAL_MODULE_ID) {
        return RESOLVED_DEV_VIRTUAL_MODULE_ID
      }

      if (
        !isBuild ||
        strategy === "dynamic-import" ||
        !isClientEnvironment(this?.environment)
      ) {
        return null
      }

      const normalizedPrefix = externalPrefix.replace(/^\//, "")
      if (
        id.startsWith(externalPrefix) ||
        id.startsWith(`/${normalizedPrefix}`) ||
        id.startsWith(normalizedPrefix)
      ) {
        const cleanId = externalPrefix.startsWith("/")
          ? `/${id.replace(/^\//, "")}`
          : id.replace(/^\//, "")
        return { id: cleanId, external: true }
      }
      return null
    },

    async load(id, loadOptions) {
      if (id !== RESOLVED_DEV_VIRTUAL_MODULE_ID) {
        return null
      }
      if (
        isBuild ||
        loadOptions?.ssr ||
        !isClientEnvironment(this?.environment)
      ) {
        return "export {};\n"
      }

      const activeCompiler = getCompiler(this?.environment)
      await activeCompiler.init().catch(() => false)

      const base = this?.environment?.config?.base ?? config?.base
      const basePrefix = base?.endsWith("/") ? base : `${base || ""}/`
      const routePrefix = `${basePrefix}${DEV_CATALOG_ROUTE}`
      const fallbackLocale =
        activeCompiler.sourceLocale || activeCompiler.availableLocales[0] || ""

      // Emits the dev-mode virtual module that fetches compiled locale catalogs on demand
      // from the dev middleware and reloads active locales on catalog HMR updates.
      return `(globalThis.__linguiLoadedChunks ??= new Set()).add("__dev__");
const inflight = Object.create(null);
const loaded = Object.create(null);
const routePrefix = ${JSON.stringify(routePrefix)};
const fallbackLocale = ${JSON.stringify(fallbackLocale)};
const loadDev = (locale, force) => {
  const loc = locale || globalThis.__linguiActiveLocale || globalThis.document?.documentElement?.lang || fallbackLocale;
  if (!loc) return Promise.resolve();
  if (!force) {
    if (Object.hasOwn(inflight, loc)) return inflight[loc];
    if (Object.hasOwn(loaded, loc)) return Promise.resolve();
  }
  const p = import(/* @vite-ignore */ routePrefix + encodeURIComponent(loc) + ".js?t=" + Date.now()).then((mod) => {
    const resolvedLoc = mod.locale ?? loc;
    loaded[loc] = true;
    loaded[resolvedLoc] = true;
    (globalThis.__linguiLoad ??= (m, lc, cn) => (globalThis.__linguiQueue ??= []).push([m, lc, cn]))(mod.messages, resolvedLoc, "__dev__");
  }).finally(() => {
    if (inflight[loc] === p) delete inflight[loc];
  });
  inflight[loc] = p;
  return p;
};
globalThis.__linguiLoadChunk = (_chunkName, locale) => loadDev(locale, false);
if (import.meta.hot) {
  import.meta.hot.on(${JSON.stringify(DEV_HMR_EVENT)}, () => {
    const localesToReload = new Set(Object.keys(loaded));
    for (const k of localesToReload) delete loaded[k];
    const active = globalThis.__linguiActiveLocale || globalThis.document?.documentElement?.lang || fallbackLocale;
    if (active) localesToReload.add(active);
    for (const loc of localesToReload) {
      void loadDev(loc, true).catch(() => {});
    }
  });
}
void loadDev(undefined, false).catch(() => {});
`
    },

    augmentChunkHash(chunk) {
      if (
        !isBuild ||
        strategy !== "dynamic-import" ||
        !isClientEnvironment(this?.environment) ||
        (this?.meta && !("viteVersion" in this.meta))
      ) {
        return
      }

      const cleanFileName = chunk.fileName.replace(/\\/g, "/")
      if (skippedNonEsmChunks.has(cleanFileName)) {
        return undefined
      }

      const activeCompiler = getCompiler(this?.environment)
      const targetLocales = activeCompiler.availableLocales
      const cacheKey = getChunkCacheKey(chunk)

      let ids: ReadonlySet<string> | undefined =
        renderedChunkMessageIds.get(cleanFileName) ??
        renderedChunkMessageIds.get(cacheKey)
      let group: string | null = null

      if (ids !== undefined) {
        if (ids.size === 0) {
          return undefined
        }
        group =
          renderedChunkGroups.get(cleanFileName) ??
          renderedChunkGroups.get(cacheKey) ??
          null
        if (group !== null) {
          ids = renderedGroupMessageIds.get(group) ?? ids
        }
      } else {
        if (!activeCompiler.hasOriginMetadata) {
          return undefined
        }
        ids = activeCompiler.getMessageIdsForModules(chunk.moduleIds)
        if (ids.size === 0) {
          return undefined
        }
        if (options?.groupChunk) {
          group = resolveValidatedGroup(
            options.groupChunk(buildChunkGroupContext(chunk, activeCompiler)),
            cleanFileName,
          )
          if (group !== null) {
            ids = activeCompiler.knownMessageIds
          }
        }
      }

      const salt =
        group !== null ? `${outputFormat}\0group:${group}` : outputFormat
      return (
        activeCompiler.computeMessageIdsHash(targetLocales, ids, salt) ||
        undefined
      )
    },

    async renderChunk(code, chunk, outputOptions, meta) {
      if (checkNonViteEnvironment(this)) {
        return null
      }
      if (!isBuild || !config || !isClientEnvironment(this?.environment)) {
        return null
      }
      const cleanFileName = chunk.fileName.replace(/\\/g, "/")
      if (checkNonEsmFormat(this, outputOptions?.format)) {
        skippedNonEsmChunks.add(cleanFileName)
        return null
      }
      skippedNonEsmChunks.delete(cleanFileName)

      const activeCompiler = getCompiler(this?.environment)
      const initialized = await activeCompiler.init()
      if (!initialized) {
        this.error(
          `Lingui Chunk Split: Failed to initialize translation catalogs during renderChunk for ${chunk.fileName}`,
        )
        return null
      }

      if (cleanFileName.split("/").includes("..")) {
        throw new Error(
          `Invalid chunk filename containing directory traversal: ${chunk.fileName}`,
        )
      }

      const cacheKey = getChunkCacheKey(chunk)
      const chunkMessageIds = activeCompiler.getMessageIdsForModules(
        chunk.moduleIds,
        code,
      )
      renderedChunkMessageIds.set(cleanFileName, chunkMessageIds)
      renderedChunkMessageIds.set(cacheKey, chunkMessageIds)
      if (chunkMessageIds.size === 0) {
        return null
      }

      const group = options?.groupChunk
        ? resolveValidatedGroup(
            options.groupChunk(buildChunkGroupContext(chunk, activeCompiler)),
            cleanFileName,
          )
        : null

      renderedChunkGroups.set(cleanFileName, group)
      renderedChunkGroups.set(cacheKey, group)
      if (group !== null) {
        let groupIds = renderedGroupMessageIds.get(group)
        if (!groupIds) {
          groupIds = new Set<string>()
          renderedGroupMessageIds.set(group, groupIds)
        }
        for (const id of chunkMessageIds) {
          groupIds.add(id)
        }
      }

      const baseName = getChunkBaseName(chunk)
      const catalogKey = resolveCatalogSpecifier({
        strategy,
        importPathFormat,
        hasCustomImportPathFormat,
        cleanFileName,
        baseName,
        group,
      })

      let loaderInjection: string
      if (strategy === "dynamic-import") {
        loaderInjection = buildDynamicImportLoaderInjection(
          cleanFileName,
          catalogKey,
          activeCompiler.sourceLocale,
        )
      } else {
        // Leave `locale` undefined in server-selected single-locale modes so fallback
        // catalogs (e.g. "en" served for "en-US") load into the runtime's active locale.
        loaderInjection =
          `import { messages as __lingui_chunk_messages__ } from ${JSON.stringify(catalogKey)};\n` +
          `(globalThis.__linguiLoad ??= (m, l, cn) => (globalThis.__linguiQueue ??= []).push([m, l, cn]))(__lingui_chunk_messages__, undefined, ${JSON.stringify(catalogKey)});\n`
      }

      const directiveMatch = code.match(LEADING_DIRECTIVES_RE)
      const insertOffset = directiveMatch?.[0]?.length ?? 0
      if (insertOffset > 0 && code[insertOffset - 1] !== "\n") {
        loaderInjection = `\n${loaderInjection}`
      }

      if (meta?.magicString) {
        const ms = meta.magicString
        if (insertOffset > 0) {
          ms.appendRight(insertOffset, loaderInjection)
        } else {
          ms.prepend(loaderInjection)
        }
        return { code: ms }
      }

      const newCode = insertOffset
        ? code.slice(0, insertOffset) +
          loaderInjection +
          code.slice(insertOffset)
        : loaderInjection + code
      const injectedLineCount = loaderInjection.split("\n").length - 1
      const activeBuildConfig = getActiveBuildConfig(this?.environment)

      return {
        code: newCode,
        map: activeBuildConfig?.sourcemap
          ? createInjectionSourceMap(
              chunk.fileName,
              code,
              insertOffset,
              injectedLineCount,
            )
          : null,
      }
    },

    async generateBundle(outputOptions, bundle) {
      if (checkNonViteEnvironment(this)) {
        return
      }
      if (!isBuild || !config || !isClientEnvironment(this?.environment)) {
        return
      }
      if (checkNonEsmFormat(this, outputOptions?.format)) {
        return
      }

      const activeCompiler = getCompiler(this?.environment)
      const initialized = await activeCompiler.init()
      if (!initialized) {
        return
      }

      const targetLocales = activeCompiler.availableLocales
      const activeBuildConfig = getActiveBuildConfig(this?.environment)

      type OutputChunkItem = Extract<(typeof bundle)[string], { type: "chunk" }>
      interface ActiveChunkEntry {
        chunk: OutputChunkItem
        cleanFileName: string
        baseName: string
        messageIds: Set<string>
        group: string | null
      }
      interface CompileTarget {
        key: string
        group: string | null
        baseName: string
        messageIds: Set<string>
        chunks: ActiveChunkEntry[]
        messageCatalogs: Record<string, string>
      }

      const activeChunks: ActiveChunkEntry[] = []

      for (const [, item] of Object.entries(bundle)) {
        if (item.type !== "chunk") {
          continue
        }
        const cleanFileName = item.fileName.replace(/\\/g, "/")
        if (cleanFileName.split("/").includes("..")) {
          throw new Error(
            `Invalid chunk filename containing directory traversal: ${item.fileName}`,
          )
        }
        const cacheKey = getChunkCacheKey(item)
        const messageIds =
          renderedChunkMessageIds.get(cleanFileName) ??
          renderedChunkMessageIds.get(cacheKey) ??
          activeCompiler.getMessageIdsForModules(item.moduleIds, item.code)
        if (messageIds.size === 0) {
          continue
        }

        let group: string | null = null
        if (options?.groupChunk) {
          group = resolveValidatedGroup(
            options.groupChunk(buildChunkGroupContext(item, activeCompiler)),
            cleanFileName,
          )
          const hasRecordedGroup =
            renderedChunkGroups.has(cleanFileName) ||
            renderedChunkGroups.has(cacheKey)
          if (hasRecordedGroup) {
            const previousGroup = renderedChunkGroups.has(cleanFileName)
              ? renderedChunkGroups.get(cleanFileName)!
              : renderedChunkGroups.get(cacheKey)!
            if (previousGroup !== group) {
              throw new Error(
                `Lingui Chunk Split: Non-deterministic groupChunk result for "${cleanFileName}": renderChunk returned ${JSON.stringify(previousGroup)}, but generateBundle returned ${JSON.stringify(group)}. groupChunk must return the same group across renderChunk and generateBundle (avoid deriving groups from filename hashes).`,
              )
            }
          }
        }

        activeChunks.push({
          chunk: item,
          cleanFileName,
          baseName: getChunkBaseName(item),
          messageIds,
          group,
        })
      }

      const compileTargets: CompileTarget[] = []
      const groupedTargets = new Map<string, CompileTarget>()

      for (const entry of activeChunks) {
        if (entry.group !== null) {
          let target = groupedTargets.get(entry.group)
          if (!target) {
            target = {
              key: `group:${entry.group}`,
              group: entry.group,
              baseName: entry.group,
              messageIds: new Set<string>(),
              chunks: [],
              messageCatalogs: createNullProtoRecord<string>(),
            }
            groupedTargets.set(entry.group, target)
            compileTargets.push(target)
          }
          for (const id of entry.messageIds) {
            target.messageIds.add(id)
          }
          target.chunks.push(entry)
        } else {
          compileTargets.push({
            key: `chunk:${entry.cleanFileName}`,
            group: null,
            baseName: entry.baseName,
            messageIds: entry.messageIds,
            chunks: [entry],
            messageCatalogs: createNullProtoRecord<string>(),
          })
        }
      }

      // Stream locale-by-locale so non-fallback locale catalogs can be evicted immediately,
      // keeping peak heap bounded to a single target locale across 80+ locale builds.
      for (const locale of targetLocales) {
        for (const target of compileTargets) {
          const compiledSource = await activeCompiler.compileChunkCatalog(
            locale,
            target.messageIds,
            (warningMsg) => {
              this.warn(warningMsg)
            },
          )

          const pattern =
            target.group !== null && !hasCustomOutputFormat
              ? "[locale]/groups/[group]-messages.js"
              : outputFormat
          const values = createNullProtoRecord<string>()
          values.locale = locale
          if (target.group !== null) {
            if (pattern.includes("[group]")) {
              values.group = target.group
              values.name = target.group
            } else {
              values.name = `groups/${target.group}`
            }
          } else {
            values.name = target.baseName
            values.group = target.baseName
          }

          let referenceId: string
          if (pattern.includes("[hash]")) {
            values.hash = activeCompiler.computeContentHash(compiledSource)
            referenceId = this.emitFile({
              type: "asset",
              fileName: replacePlaceholders(pattern, values),
              source: compiledSource,
            })
          } else {
            referenceId = this.emitFile({
              type: "asset",
              name: replacePlaceholders(pattern, values),
              source: compiledSource,
            })
          }

          target.messageCatalogs[locale] = this.getFileName(
            referenceId,
          ).replace(/\\/g, "/")
        }

        if (!activeBuildConfig?.watch) {
          activeCompiler.evictLocaleIfTransient(locale)
        }
      }

      const seenVirtualImports = new Map<string, CompileTarget>()

      for (const target of compileTargets) {
        for (const entry of target.chunks) {
          const virtualImport = resolveCatalogSpecifier({
            strategy,
            importPathFormat,
            hasCustomImportPathFormat,
            cleanFileName: entry.cleanFileName,
            baseName: entry.baseName,
            group: target.group,
          })

          const existingTarget = seenVirtualImports.get(virtualImport)
          if (existingTarget && existingTarget !== target) {
            throw new Error(
              `Lingui Chunk Split: Catalog specifier collision for ${JSON.stringify(virtualImport)} between ${existingTarget.key} and ${target.key}. Customize importPathFormat or groupChunk to ensure distinct catalog specifiers.`,
            )
          }
          seenVirtualImports.set(virtualImport, target)

          if (strategy === "dynamic-import") {
            const rawPlaceholder = `__LINGUI_CHUNK_MAP_${entry.cleanFileName}__`
            const placeholderCandidates = [
              JSON.stringify(rawPlaceholder),
              `'${rawPlaceholder.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`,
              `\`${rawPlaceholder.replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${")}\``,
            ]
            const matchedPlaceholder = placeholderCandidates.find((candidate) =>
              entry.chunk.code.includes(candidate),
            )
            if (matchedPlaceholder) {
              const relativeCatalogs = createNullProtoRecord<string>()
              for (const loc of Object.keys(target.messageCatalogs)) {
                relativeCatalogs[loc] = toRelativeChunkAssetPath(
                  entry.cleanFileName,
                  target.messageCatalogs[loc]!,
                )
              }
              entry.chunk.code = entry.chunk.code.replace(
                matchedPlaceholder,
                () => serializeCatalogMapLiteral(relativeCatalogs),
              )
            }
          }

          chunkI18nMap.set(entry.cleanFileName, {
            messageVirtualImport: virtualImport,
            messageCatalogs: target.messageCatalogs,
          })
        }
      }

      if (!activeBuildConfig?.watch) {
        activeCompiler.clearLocaleCache()
      }
    },

    async writeBundle(outputOptions, bundle) {
      const activeBuildConfig = getActiveBuildConfig(this?.environment)
      // Augment Vite's manifest when `build.manifest` is enabled. When `build.manifest`
      // is `false`, custom SSR or manifest plugins can read `plugin.api.getMessageCatalogs()`
      // directly after `generateBundle`.
      if (
        !isBuild ||
        !activeBuildConfig?.manifest ||
        chunkI18nMap.size === 0 ||
        !isClientEnvironment(this?.environment)
      ) {
        return
      }

      const manifestFileName =
        typeof activeBuildConfig.manifest === "string"
          ? activeBuildConfig.manifest
          : ".vite/manifest.json"

      const outDir = outputOptions.dir ?? activeBuildConfig.outDir ?? "dist"
      const manifestPath = path.resolve(
        getActiveRoot(this?.environment),
        outDir,
        manifestFileName,
      )

      const asset = bundle[manifestFileName]
      let manifest: Record<string, unknown> | undefined

      try {
        const content = await readFile(manifestPath, "utf8")
        manifest = JSON.parse(content) as Record<string, unknown>
      } catch {
        if (asset?.type === "asset" && asset.source != null) {
          try {
            manifest = JSON.parse(asset.source.toString()) as Record<
              string,
              unknown
            >
          } catch {
            // Ignore manifest parsing errors from in-memory asset
          }
        }
      }

      if (!manifest) {
        return
      }

      if (mutateManifest(manifest)) {
        const updatedJson = `${JSON.stringify(manifest, null, 2)}\n`
        if (asset?.type === "asset") {
          asset.source = updatedJson
        }
        try {
          await mkdir(path.dirname(manifestPath), { recursive: true })
          await writeFile(manifestPath, updatedJson, "utf8")
        } catch (error) {
          this.warn(
            `Lingui Chunk Split: Failed to write updated manifest to ${manifestPath}: ${error}`,
          )
        }
      }
    },
  }
}
