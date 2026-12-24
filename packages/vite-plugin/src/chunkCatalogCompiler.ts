import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"

import {
  type CatalogType,
  createCompilationErrorMessage,
  createCompiledCatalog,
  createMissingErrorMessage,
  type FailOnMissingOption,
  formatFailOnMissingOption,
  getCatalogDependentFiles,
  getCatalogs,
  getFailOnMissingBehavior,
  isFailOnMissingEnabled,
} from "@lingui/cli/api"
import {
  getConfig,
  type LinguiConfigNormalized,
  type MessageOrigin,
  type MessageType,
} from "@lingui/conf"

type CatalogInstance = Awaited<ReturnType<typeof getCatalogs>>[number]
type MissingTranslation = Parameters<
  typeof createMissingErrorMessage
>[1][number]
type FallbackLocaleMap = Record<string, string | string[]>

export interface ChunkTranslations {
  messages: Record<string, string>
  missing: MissingTranslation[]
}

export interface ChunkCatalogCompilerOptions {
  rootDir?: string
  configPath?: string
  skipValidation?: boolean
  linguiConfig?: LinguiConfigNormalized
  locales?: string[]
  failOnCompileError?: boolean
  failOnMissing?: FailOnMissingOption
}

function createNullProtoRecord<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>
}

/**
 * Copies a string into a fresh UTF-8 allocation so V8 sliced strings do not
 * pin multi-megabyte `.po` file buffers in memory across many locales.
 */
function detachString(value: string): string {
  return Buffer.from(value, "utf8").toString("utf8")
}

// Match both POSIX underscore (`pt_BR`) and BCP-47 hyphen (`pt-BR`) locale tags.
function sameLocale(a: string, b: string): boolean {
  return a === b || a.replace(/_/g, "-") === b.replace(/_/g, "-")
}

/**
 * Returns the ordered, deduplicated fallback locales for `locale` from a
 * null-prototype `fallbackLocales` map. Checks exact, hyphen (`-`), and
 * underscore (`_`) keys, appends `fallbackLocales.default` last, and excludes
 * `locale` itself.
 */
function getFallbackLocalesForLocale(
  fallbackLocales: FallbackLocaleMap,
  locale: string,
): string[] {
  const hyphenLocale = locale.replace(/_/g, "-")
  const underscoreLocale = locale.replace(/-/g, "_")
  const result: string[] = []
  const seen = new Set<string>([hyphenLocale])

  const addCandidate = (candidate: unknown) => {
    if (typeof candidate !== "string") {
      return
    }
    const norm = candidate.replace(/_/g, "-")
    if (norm && !seen.has(norm)) {
      seen.add(norm)
      result.push(candidate)
    }
  }

  const mapping =
    fallbackLocales[locale] ??
    fallbackLocales[hyphenLocale] ??
    fallbackLocales[underscoreLocale]

  if (mapping) {
    if (Array.isArray(mapping)) {
      for (const item of mapping) {
        addCandidate(item)
      }
    } else {
      addCandidate(mapping)
    }
  }

  if (typeof fallbackLocales.default === "string") {
    addCandidate(fallbackLocales.default)
  }

  return result
}

/**
 * Matches macro-emitted message descriptor IDs (`id: "..."`, `id: '...'`, or
 * static `` id: `...` ``) inside compiled JS chunks, capturing `[quote, rawId]`.
 * Used as a fallback scanner when catalogs were extracted with `origins: false`.
 */
const CODE_ID_RE = /\bid\s*:\s*(["'`])((?:\\.|(?!\1)[^\\])+)\1/g

/**
 * Internal catalog indexer and per-chunk compiler for `@lingui/vite-plugin`.
 */
export class ChunkCatalogCompiler {
  readonly rootDir: string
  readonly sourceLocale: string

  private readonly linguiConfig: LinguiConfigNormalized
  private readonly fallbackLocales: FallbackLocaleMap
  private readonly explicitLocales?: string[]
  private readonly failOnCompileError: boolean
  private readonly failOnMissing?: FailOnMissingOption

  private initialized = false
  private initPromise?: Promise<boolean>
  private cacheEpoch = 0
  private _hasOrigins = false
  private catalogs: CatalogInstance[] = []
  private _availableLocales: string[] = []
  private templateCatalog: Record<string, MessageType> =
    createNullProtoRecord<MessageType>()
  private readonly protectedCacheLocales = new Set<string>()
  private readonly _knownMessageIds = new Set<string>()
  private readonly catalogCache = new Map<string, Record<string, MessageType>>()
  private readonly fileToMessageIds = new Map<string, Set<string>>()
  private readonly messageIdDigests = new Map<string, string>()
  private messageDigestsLocalesKey = ""

  constructor(options?: ChunkCatalogCompilerOptions) {
    const searchRoot = path.resolve(
      options?.rootDir ?? options?.linguiConfig?.rootDir ?? process.cwd(),
    )
    this.linguiConfig =
      options?.linguiConfig ??
      getConfig({
        cwd: searchRoot,
        configPath: options?.configPath,
        skipValidation: options?.skipValidation,
      })
    // PO origin paths are relative to `linguiConfig.rootDir` (e.g. a monorepo root
    // above a nested Vite app root), so normalize module IDs against that root.
    this.rootDir = path.resolve(this.linguiConfig.rootDir || searchRoot)
    this.sourceLocale = this.linguiConfig.sourceLocale ?? ""
    const rawFallbacks = this.linguiConfig.fallbackLocales
    this.fallbackLocales =
      rawFallbacks && typeof rawFallbacks === "object"
        ? Object.assign(
            createNullProtoRecord<string | string[]>(),
            rawFallbacks,
          )
        : createNullProtoRecord<string | string[]>()
    this.explicitLocales = options?.locales
    this.failOnCompileError = options?.failOnCompileError ?? false
    this.failOnMissing = options?.failOnMissing
    this._availableLocales = this.computeAvailableLocales()
  }

  get availableLocales(): readonly string[] {
    return this._availableLocales
  }

  get hasOriginMetadata(): boolean {
    return this._hasOrigins
  }

  get knownMessageIds(): ReadonlySet<string> {
    return this._knownMessageIds
  }

  get cachedLocaleCount(): number {
    return this.catalogCache.size
  }

  private isSourceLocale(locale: string): boolean {
    return !!this.sourceLocale && sameLocale(locale, this.sourceLocale)
  }

  /**
   * Resolves the deduplicated locales to emit, honoring explicit `locales`
   * overrides and appending `sourceLocale` if omitted from `lingui.config`.
   * Example: `config.locales = ["es", "fr"]`, `sourceLocale = "en"` -> `["es", "fr", "en"]`.
   */
  private computeAvailableLocales(): string[] {
    const configured =
      this.explicitLocales ??
      (this.linguiConfig.locales.length > 0
        ? this.linguiConfig.locales
        : this.sourceLocale
          ? [this.sourceLocale]
          : [])

    const seenLocales = new Set<string>()
    const localesList: string[] = []
    for (const loc of configured) {
      if (loc && !seenLocales.has(loc)) {
        seenLocales.add(loc)
        localesList.push(loc)
      }
    }
    if (
      !this.explicitLocales &&
      this.sourceLocale &&
      !localesList.some((loc) => sameLocale(loc, this.sourceLocale))
    ) {
      localesList.push(this.sourceLocale)
    }

    return localesList
  }

  /**
   * Normalizes a Vite/Rollup module ID or PO origin path to a root-relative POSIX
   * path without query/hash suffixes, returning `""` for empty or virtual (`\0...`) IDs.
   * Example: `"/repo/src/App.tsx?import"` -> `"src/App.tsx"`.
   */
  normalizePath(filePath?: string | null): string {
    if (!filePath) {
      return ""
    }
    const clean = filePath.split("?")[0]!.split("#")[0]!
    if (!clean || clean.startsWith("\0")) {
      return ""
    }
    const rel = path.isAbsolute(clean)
      ? path.relative(this.rootDir, clean)
      : clean
    return path
      .normalize(rel)
      .replace(/\\/g, "/")
      .replace(/^(\.\/)/, "")
  }

  invalidate(): void {
    this.cacheEpoch++
    this.initialized = false
    this.initPromise = undefined
    this._hasOrigins = false
    this.catalogs = []
    this.templateCatalog = createNullProtoRecord<MessageType>()
    this.catalogCache.clear()
    this.fileToMessageIds.clear()
    this._knownMessageIds.clear()
    this.protectedCacheLocales.clear()
    this.messageIdDigests.clear()
    this.messageDigestsLocalesKey = ""
  }

  /**
   * Evicts target-locale catalogs after a build to bound memory across large
   * locale sets, while retaining `sourceLocale` as the base fallback catalog.
   */
  clearLocaleCache(): void {
    if (!this.sourceLocale) {
      this.catalogCache.clear()
      return
    }
    const sourceKey = this.sourceLocale.replace(/_/g, "-")
    const sourceCatalog = this.catalogCache.get(sourceKey)
    this.catalogCache.clear()
    if (sourceCatalog) {
      this.catalogCache.set(sourceKey, sourceCatalog)
    }
  }

  evictLocaleIfTransient(locale: string): void {
    const key = locale.replace(/_/g, "-")
    if (!this.protectedCacheLocales.has(key)) {
      this.catalogCache.delete(key)
    }
  }

  async init(): Promise<boolean> {
    if (this.initialized) {
      return true
    }
    if (!this.initPromise) {
      const epoch = this.cacheEpoch
      const pending = this.doInit(epoch).then(
        (result) => {
          // Drop the cached promise if `invalidate()` bumped `cacheEpoch` while `doInit`
          // was in flight so subsequent callers re-read fresh catalogs from disk.
          if (
            this.initPromise === pending &&
            (!result || epoch !== this.cacheEpoch)
          ) {
            this.initPromise = undefined
          }
          return result
        },
        (error) => {
          if (this.initPromise === pending) {
            this.initPromise = undefined
          }
          throw error
        },
      )
      this.initPromise = pending
    }
    const result = await this.initPromise
    if (result && !this.initialized) {
      return this.init()
    }
    return result
  }

  private async doInit(epoch: number): Promise<boolean> {
    const nextCatalogs = await getCatalogs(this.linguiConfig)
    if (nextCatalogs.length === 0) {
      return false
    }

    const localesList = this.computeAvailableLocales()
    const baseCatalog = createNullProtoRecord<MessageType>()
    const nextFileToMessageIds = new Map<string, Set<string>>()
    const nextKnownMessageIds = new Set<string>()
    let nextHasOrigins = false
    let foundAnyCatalog = false

    const recordOrigins = (id: string, origins?: MessageOrigin[]) => {
      if (!origins?.length) {
        return
      }
      nextHasOrigins = true
      for (const [rawOrigin] of origins) {
        const normalized = this.normalizePath(rawOrigin)
        if (!normalized) continue
        let idSet = nextFileToMessageIds.get(normalized)
        if (!idSet) {
          idSet = new Set()
          nextFileToMessageIds.set(detachString(normalized), idSet)
        }
        idSet.add(id)
      }
    }

    // Merges parsed catalog entries into `baseCatalog`, `nextKnownMessageIds`, and origin maps.
    // `source` keeps source translations/messages; `template` and `locale-union` keep messages
    // only (preferring template text) so `sourceLocale: ""` never leaks target translations.
    const mergeEntries = (
      parsed: CatalogType | undefined,
      mode: "source" | "template" | "locale-union",
    ): boolean => {
      if (!parsed) {
        return false
      }
      for (const [rawId, item] of Object.entries(parsed)) {
        if (item?.obsolete ?? !item) {
          continue
        }
        const id = detachString(rawId)
        const existing = baseCatalog[id]
        const candidateMsg = item.message
          ? detachString(item.message)
          : undefined
        baseCatalog[id] =
          mode === "source"
            ? {
                translation: item.translation
                  ? detachString(item.translation)
                  : undefined,
                message: candidateMsg,
              }
            : {
                message:
                  mode === "template"
                    ? candidateMsg || existing?.message
                    : existing?.message || candidateMsg,
              }
        nextKnownMessageIds.add(id)
        recordOrigins(id, item.origin)
      }
      return true
    }

    for (const catalog of nextCatalogs) {
      if (this.sourceLocale) {
        const sourceFile = this.resolveExistingCatalogFile(
          catalog,
          this.sourceLocale,
        )
        const parsed = sourceFile
          ? ((await catalog.format.read(sourceFile, this.sourceLocale)) as
              CatalogType | undefined)
          : await catalog.readTemplate()
        if (mergeEntries(parsed, "source")) {
          foundAnyCatalog = true
        }
      } else {
        if (mergeEntries(await catalog.readTemplate(), "template")) {
          foundAnyCatalog = true
        }
        for (const loc of localesList) {
          const localeFile = this.resolveExistingCatalogFile(catalog, loc)
          if (!localeFile) {
            continue
          }
          const parsed = (await catalog.format.read(localeFile, loc)) as
            CatalogType | undefined
          if (mergeEntries(parsed, "locale-union")) {
            foundAnyCatalog = true
          }
        }
      }
    }

    if (!foundAnyCatalog) {
      return false
    }

    if (epoch !== this.cacheEpoch) {
      return this.init()
    }

    this.catalogs = nextCatalogs
    this.templateCatalog = baseCatalog
    this.fileToMessageIds.clear()
    for (const [filePath, ids] of nextFileToMessageIds) {
      this.fileToMessageIds.set(filePath, ids)
    }
    this._knownMessageIds.clear()
    for (const id of nextKnownMessageIds) {
      this._knownMessageIds.add(id)
    }
    this._hasOrigins = nextHasOrigins
    this._availableLocales = localesList
    this.protectedCacheLocales.clear()

    if (this.sourceLocale) {
      const sourceKey = this.sourceLocale.replace(/_/g, "-")
      this.catalogCache.set(sourceKey, baseCatalog)
      this.protectedCacheLocales.add(sourceKey)
    }

    for (const loc of localesList) {
      for (const fb of getFallbackLocalesForLocale(this.fallbackLocales, loc)) {
        this.protectedCacheLocales.add(fb.replace(/_/g, "-"))
      }
    }

    this.initialized = true
    return true
  }

  private resolveExistingCatalogFile(
    catalog: CatalogInstance,
    locale: string,
  ): string | undefined {
    if (!locale) {
      return undefined
    }

    // Try exact locale plus `-`/`_` separator variants so POSIX filenames (`pt_BR.po`)
    // work seamlessly with BCP-47 locale configs (`pt-BR`) and vice versa.
    const candidates = new Set<string>([
      catalog.getFilename(locale),
      catalog.getFilename(locale.replace(/-/g, "_")),
      catalog.getFilename(locale.replace(/_/g, "-")),
    ])

    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        return candidate
      }
    }
    return undefined
  }

  /**
   * Streams one locale at a time to build a compact SHA-256 digest per message ID
   * for synchronous `augmentChunkHash`, evicting transient locales immediately when
   * not in watch mode so peak memory stays O(1) non-protected locales.
   */
  async preloadMessageDigests(
    locales: readonly string[],
    isWatch = false,
  ): Promise<void> {
    this.messageIdDigests.clear()
    this.messageDigestsLocalesKey = ""

    const initialized = await this.init()
    const epoch = this.cacheEpoch
    if (!initialized || locales.length === 0) {
      return
    }

    const knownIds = [...this._knownMessageIds]
    const localesKey = locales.join("\0")
    if (knownIds.length === 0) {
      this.messageDigestsLocalesKey = localesKey
      return
    }

    const digests = new Map(
      knownIds.map((id) => [id, crypto.createHash("sha256")]),
    )

    for (const locale of locales) {
      const fallbacks = !this.isSourceLocale(locale)
        ? getFallbackLocalesForLocale(this.fallbackLocales, locale)
        : []

      if (!this.isSourceLocale(locale)) {
        await this.getLocaleCatalog(locale)
        for (const fb of fallbacks) {
          if (!this.isSourceLocale(fb)) {
            await this.getLocaleCatalog(fb)
          }
        }
      }

      const { messages } = this.resolveMessagesSync(locale, knownIds, true)
      const pseudoLocaleConfig = this.linguiConfig.pseudoLocale.find((item) =>
        sameLocale(item.locale, locale),
      )
      const localeHeader = pseudoLocaleConfig
        ? `\0${locale}\0${JSON.stringify(pseudoLocaleConfig.options ?? {})}\0`
        : `\0${locale}\0`

      for (const [id, hash] of digests) {
        hash.update(localeHeader).update(messages[id] ?? "")
      }

      if (!isWatch) {
        this.evictLocaleIfTransient(locale)
        for (const fb of fallbacks) {
          this.evictLocaleIfTransient(fb)
        }
      }
    }

    if (epoch !== this.cacheEpoch) {
      return this.preloadMessageDigests(locales, isWatch)
    }

    this.messageIdDigests.clear()
    for (const [id, hash] of digests) {
      this.messageIdDigests.set(id, hash.digest("base64url").slice(0, 16))
    }
    this.messageDigestsLocalesKey = localesKey
  }

  async getWatchFiles(): Promise<string[]> {
    await this.init()
    const files = new Set<string>()

    for (const catalog of this.catalogs) {
      if (catalog.templateFile && fs.existsSync(catalog.templateFile)) {
        files.add(catalog.templateFile)
      }
      for (const locale of this._availableLocales) {
        const resolved = this.resolveExistingCatalogFile(catalog, locale)
        if (resolved) {
          files.add(resolved)
        }
        for (const dep of await getCatalogDependentFiles(catalog, locale)) {
          files.add(dep)
        }
      }
    }

    return [...files]
  }

  getLocalizedModuleIds(moduleIds: Iterable<string>): string[] {
    if (!this._hasOrigins) {
      return []
    }
    const localized = new Set<string>()
    for (const modId of moduleIds) {
      const normalized = this.normalizePath(modId)
      if (!normalized) continue
      if (this.fileToMessageIds.get(normalized)?.size) {
        localized.add(normalized)
      }
    }
    // Sort so `groupChunk` callbacks see deterministic ordering (e.g. `localizedModuleIds[0]`).
    return [...localized].sort()
  }

  getMessageIdsForModules(
    moduleIds: Iterable<string>,
    chunkCode?: string,
  ): Set<string> {
    const ids = new Set<string>()
    for (const modId of moduleIds) {
      const normalized = this.normalizePath(modId)
      if (!normalized) continue
      this.fileToMessageIds.get(normalized)?.forEach((id) => ids.add(id))
    }

    // Fallback when catalogs were extracted with `origins: false`
    if (!this._hasOrigins && chunkCode && this._knownMessageIds.size > 0) {
      for (const [, quote, raw] of chunkCode.matchAll(CODE_ID_RE)) {
        if (!raw) continue
        if (quote === "`" && /(?:^|[^\\])(?:\\\\)*\$\{/.test(raw)) continue
        const unescaped = raw.replace(/\\(["'`\\$])/g, "$1")
        if (this._knownMessageIds.has(unescaped)) {
          ids.add(unescaped)
        }
      }
    }

    return ids
  }

  /**
   * Loads and merges all configured catalogs for `locale` from disk, detaching strings
   * and caching the result by normalized locale key. Used when compiling chunk catalogs
   * and preloading per-message digests.
   */
  async getLocaleCatalog(locale: string): Promise<Record<string, MessageType>> {
    await this.init()
    const epoch = this.cacheEpoch
    if (!locale) {
      return createNullProtoRecord<MessageType>()
    }
    const cacheKey = locale.replace(/_/g, "-")
    const cached = this.catalogCache.get(cacheKey)
    if (cached) {
      return cached
    }

    const fileCatalogs: Record<string, MessageType>[] = []

    for (const catalog of this.catalogs) {
      const filePath = this.resolveExistingCatalogFile(catalog, locale)
      if (!filePath) {
        continue
      }

      const parsed = (await catalog.format.read(filePath, locale)) as
        CatalogType | undefined
      if (!parsed) {
        continue
      }

      const detachedEntries = createNullProtoRecord<MessageType>()
      for (const [rawId, entry] of Object.entries(parsed)) {
        const translation = entry?.obsolete ? undefined : entry?.translation
        if (typeof translation === "string" && translation.trim().length > 0) {
          detachedEntries[detachString(rawId)] = {
            translation: detachString(translation),
          }
        }
      }

      fileCatalogs.push(detachedEntries)
    }

    if (epoch !== this.cacheEpoch) {
      return this.getLocaleCatalog(locale)
    }

    const resolvedCatalog =
      fileCatalogs.length === 1
        ? fileCatalogs[0]!
        : Object.assign(createNullProtoRecord<MessageType>(), ...fileCatalogs)

    this.catalogCache.set(cacheKey, resolvedCatalog)
    return resolvedCatalog
  }

  /**
   * Synchronously resolves translations and missing entries for `messageIds` from
   * already-cached catalogs using Lingui's fallback chain:
   * direct locale -> `fallbackLocales` -> `sourceLocale`/template -> message ID.
   */
  private resolveMessagesSync(
    locale: string,
    messageIds: Iterable<string>,
    alreadyOrderedUnique = false,
  ): ChunkTranslations {
    const emptyCatalog = createNullProtoRecord<MessageType>()
    const baseCatalog = this.templateCatalog
    const isSource = this.isSourceLocale(locale)
    const localeCatalog = !isSource
      ? (this.catalogCache.get(locale.replace(/_/g, "-")) ?? emptyCatalog)
      : emptyCatalog
    const fallbackKeys = !isSource
      ? getFallbackLocalesForLocale(this.fallbackLocales, locale).map((fb) => {
          const fbIsSource = this.isSourceLocale(fb)
          return {
            isSource: fbIsSource,
            catalog: fbIsSource
              ? baseCatalog
              : (this.catalogCache.get(fb.replace(/_/g, "-")) ?? emptyCatalog),
          }
        })
      : []

    const missingBehavior = getFailOnMissingBehavior(this.failOnMissing)
    const messages = createNullProtoRecord<string>()
    const missing: MissingTranslation[] = []

    // Sort IDs so compiled catalog exports have deterministic key order and content hashes.
    const orderedIds = alreadyOrderedUnique
      ? messageIds
      : [...new Set(messageIds)].sort()
    for (const id of orderedIds) {
      const baseEntry = baseCatalog[id]
      const sourceText =
        (this.sourceLocale ? baseEntry?.translation : undefined) ||
        baseEntry?.message ||
        id

      if (isSource) {
        messages[id] = sourceText
        continue
      }

      const direct = localeCatalog[id]?.translation
      if (typeof direct === "string" && direct.trim().length > 0) {
        messages[id] = direct
        continue
      }

      let resolvedFallback: string | undefined
      for (const fb of fallbackKeys) {
        const fbEntry = fb.catalog[id]
        const candidate = fb.isSource
          ? fbEntry?.translation || fbEntry?.message
          : fbEntry?.translation
        if (typeof candidate === "string" && candidate.trim().length > 0) {
          resolvedFallback = candidate
          break
        }
      }

      if (resolvedFallback !== undefined) {
        messages[id] = resolvedFallback
        if (missingBehavior === "catalog") {
          missing.push({ id, source: sourceText })
        }
      } else {
        messages[id] = sourceText
        missing.push({ id, source: sourceText })
      }
    }

    return { messages, missing }
  }

  async getChunkTranslations(
    locale: string,
    messageIds: Iterable<string>,
  ): Promise<ChunkTranslations> {
    await this.init()
    const epoch = this.cacheEpoch
    if (!this.isSourceLocale(locale)) {
      await this.getLocaleCatalog(locale)
      for (const fb of getFallbackLocalesForLocale(
        this.fallbackLocales,
        locale,
      )) {
        if (!this.isSourceLocale(fb)) {
          await this.getLocaleCatalog(fb)
        }
      }
    }
    if (epoch !== this.cacheEpoch) {
      return this.getChunkTranslations(locale, messageIds)
    }
    return this.resolveMessagesSync(locale, messageIds)
  }

  /**
   * Synchronously computes a deterministic hash over resolved translations for
   * the given message IDs across `locales`, using preloaded per-message digests
   * when available.
   */
  computeMessageIdsHash(
    locales: readonly string[],
    messageIds: Iterable<string>,
    extraSalt = "",
  ): string {
    const uniqueIds = new Set(messageIds)
    if (uniqueIds.size === 0) {
      return ""
    }

    // Sort IDs so chunk hash is independent of Rollup/Rolldown module traversal order.
    const sortedIds = [...uniqueIds].sort()
    const localesKey = locales.join("\0")
    const hash = crypto.createHash("sha256")
    hash.update(extraSalt)
    hash.update(`\0${localesKey}\0`)

    if (
      this.messageIdDigests.size > 0 &&
      this.messageDigestsLocalesKey === localesKey
    ) {
      for (const id of sortedIds) {
        hash.update(`${id}=${this.messageIdDigests.get(id) ?? ""}\n`)
      }
    } else {
      for (const locale of locales) {
        const { messages } = this.resolveMessagesSync(locale, sortedIds, true)
        const pseudoLocaleConfig = this.linguiConfig.pseudoLocale.find((item) =>
          sameLocale(item.locale, locale),
        )
        hash.update(`\0${locale}\0`)
        if (pseudoLocaleConfig) {
          hash.update(`${JSON.stringify(pseudoLocaleConfig.options ?? {})}\0`)
        }
        for (const id of sortedIds) {
          hash.update(`${id}=${messages[id] ?? ""}\n`)
        }
      }
    }

    return hash.digest("base64url").slice(0, 12)
  }

  async compileChunkCatalog(
    locale: string,
    messageIds: Iterable<string>,
    onWarning?: (warningMessage: string) => void,
  ): Promise<string> {
    const { messages, missing } = await this.getChunkTranslations(
      locale,
      messageIds,
    )

    const pseudoLocaleConfig = this.linguiConfig.pseudoLocale.find((item) =>
      sameLocale(item.locale, locale),
    )

    if (
      isFailOnMissingEnabled(this.failOnMissing) &&
      !pseudoLocaleConfig &&
      !this.isSourceLocale(locale) &&
      missing.length > 0
    ) {
      const message = createMissingErrorMessage(
        locale,
        missing,
        getFailOnMissingBehavior(this.failOnMissing),
      )
      throw new Error(
        `${message}\nYou see this error because \`failOnMissing=${formatFailOnMissingOption(this.failOnMissing)}\` in Vite Plugin configuration.`,
      )
    }

    const babelOpts = this.linguiConfig.compilerBabelOptions
      ? { compilerBabelOptions: this.linguiConfig.compilerBabelOptions }
      : {}
    const pseudoOpts = pseudoLocaleConfig
      ? {
          pseudoLocale: locale,
          pseudoLocaleOptions: pseudoLocaleConfig.options,
        }
      : {}

    const compiled = createCompiledCatalog(locale, messages, {
      namespace: "es",
      strict: false,
      ...pseudoOpts,
      ...babelOpts,
    })

    let source = compiled.source

    if (compiled.errors.length > 0) {
      const errMsg = createCompilationErrorMessage(locale, compiled.errors)
      if (this.failOnCompileError) {
        throw new Error(
          errMsg +
            `These errors fail build because \`failOnCompileError=true\` in Lingui Vite plugin configuration.`,
        )
      }

      onWarning?.(
        errMsg +
          `You can fail the build on these errors by setting \`failOnCompileError=true\` in Lingui Vite Plugin configuration.`,
      )

      if (!this.isSourceLocale(locale)) {
        const repairedMessages = Object.assign(
          createNullProtoRecord<string>(),
          messages,
        )
        let replaced = false
        for (const err of compiled.errors) {
          const baseEntry = this.templateCatalog[err.id]
          const fallback =
            (this.sourceLocale ? baseEntry?.translation : undefined) ||
            baseEntry?.message ||
            err.id
          if (fallback && repairedMessages[err.id] !== fallback) {
            repairedMessages[err.id] = fallback
            replaced = true
          }
        }
        if (replaced) {
          source = createCompiledCatalog(locale, repairedMessages, {
            namespace: "es",
            strict: false,
            ...pseudoOpts,
            ...babelOpts,
          }).source
        }
      }
    }

    return `${source}\nexport const locale=${JSON.stringify(locale)};\n`
  }

  computeContentHash(content: string, length = 8): string {
    return crypto
      .createHash("sha256")
      .update(content)
      .digest("base64url")
      .slice(0, length)
  }
}
