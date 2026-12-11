/**
 * Structural subset of `@lingui/core`'s `I18n` used by chunk-split catalogs.
 * Kept dependency-free so `@lingui/vite-plugin/runtime` adds zero external imports
 * to client bundles and works with custom or multiple `I18n` instances.
 */
export interface ChunkI18nLike {
  readonly locale?: string
  load(locale: string, messages: Record<string, any>): void
  activate?(locale: string): void
}

export interface RegisterChunkI18nOptions {
  /**
   * Optional initial locale to initialize and activate immediately on registration.
   */
  initialLocale?: string

  /**
   * Whether `activateLocale` (and `initialLocale`) should update
   * `globalThis.__linguiActiveLocale`, which newly imported chunks read by default
   * in `"dynamic-import"` mode.
   *
   * Set to `false` for scoped or secondary `I18n` instances that maintain an
   * independent locale from the primary application instance.
   *
   * @default true
   */
  syncGlobalLocale?: boolean
}

export interface ChunkI18nHandle {
  /**
   * Ensures all currently loaded chunks have their compiled catalogs for `locale`
   * loaded into this `I18n` instance without changing the active locale.
   */
  loadLocale(locale: string): Promise<void>

  /**
   * Loads all currently loaded chunk catalogs for `locale` and calls
   * `i18n.activate(locale)` on this `I18n` instance.
   */
  activateLocale(locale: string): Promise<void>

  /**
   * Unregisters this `I18n` instance from receiving future chunk catalogs.
   */
  dispose(): void
}

type RawChunkMessages = Record<string, unknown>
type QueuedBatch = [RawChunkMessages, string?, string?]

const DEV_CHUNK_NAME = "__dev__"
const MAX_DEV_BATCHES = 32

interface RuntimeEntry {
  i18n: ChunkI18nLike
  loadedLocales: Set<string>
}

interface RuntimeState {
  entries: Set<RuntimeEntry>
  batches: QueuedBatch[]
  fetched: Set<string>
  inflight: Map<string, Promise<void>>
  drainDepth: number
  batchDepthByLocale: Map<string, number>
  pendingLoads: Map<RuntimeEntry, Map<string, RawChunkMessages>>
}

interface LinguiChunkGlobal {
  __linguiLoad?: (
    messages: RawChunkMessages,
    locale?: string,
    chunkName?: string,
  ) => void
  __linguiQueue?: QueuedBatch[]
  __linguiLoadChunk?: (chunkName: string, locale?: string) => Promise<void>
  __linguiLoadedChunks?: Set<string>
  __linguiCatalogMap?: Record<string, Record<string, string>>
  __linguiChunkLoads?: Record<string, Promise<void>>
  __linguiActiveLocale?: string
  __linguiRuntime?: RuntimeState
  document?: { documentElement?: { lang?: string } }
}

const cloneMessages = (source?: RawChunkMessages): RawChunkMessages =>
  Object.assign(Object.create(null) as RawChunkMessages, source)

const getChunkGlobal = (): LinguiChunkGlobal =>
  globalThis as unknown as LinguiChunkGlobal

function getRuntimeState(): RuntimeState {
  const g = getChunkGlobal()
  return (g.__linguiRuntime ??= {
    entries: new Set(),
    batches: [],
    fetched: new Set(),
    inflight: new Map(),
    drainDepth: 0,
    batchDepthByLocale: new Map(),
    pendingLoads: new Map(),
  })
}

function loadMessagesIntoEntry(
  entry: RuntimeEntry,
  locale: string,
  messages: RawChunkMessages,
): void {
  // Always receives a fresh null-prototype object so `I18n.load`'s internal
  // `Object.assign` never mutates shared catalog exports or touches `Object.prototype`.
  entry.i18n.load(locale, messages)
  entry.loadedLocales.add(locale)
}

function queuePendingLoad(
  state: RuntimeState,
  entry: RuntimeEntry,
  locale: string,
  messages: RawChunkMessages,
): void {
  let byLocale = state.pendingLoads.get(entry)
  if (!byLocale) {
    byLocale = new Map()
    state.pendingLoads.set(entry, byLocale)
  }
  let merged = byLocale.get(locale)
  if (!merged) {
    merged = cloneMessages()
    byLocale.set(locale, merged)
  }
  Object.assign(merged, messages)
}

function flushPending(
  state: RuntimeState,
  entry: RuntimeEntry,
  locale: string,
): boolean {
  const byLocale = state.pendingLoads.get(entry)
  const merged = byLocale?.get(locale)
  if (!byLocale || !merged) {
    return false
  }
  byLocale.delete(locale)
  if (byLocale.size === 0) {
    state.pendingLoads.delete(entry)
  }
  if (!state.entries.has(entry)) {
    return false
  }
  loadMessagesIntoEntry(entry, locale, merged)
  return true
}

function fetchChunkOnce(
  state: RuntimeState,
  chunkName: string,
  locale: string,
): Promise<void> {
  const g = getChunkGlobal()
  if (typeof g.__linguiLoadChunk !== "function") {
    return Promise.resolve()
  }
  const key = `${chunkName}\0${locale}`
  const isDev = chunkName === DEV_CHUNK_NAME
  if (!isDev && state.fetched.has(key)) {
    return Promise.resolve()
  }
  const existing = state.inflight.get(key)
  if (existing) {
    return existing
  }

  let promise: Promise<void>
  try {
    promise = Promise.resolve(g.__linguiLoadChunk(chunkName, locale)).then(
      () => {
        if (!isDev) {
          state.fetched.add(key)
        }
      },
    )
  } catch (err) {
    return Promise.reject(err)
  }

  const tracked = promise.finally(() => {
    if (state.inflight.get(key) === tracked) {
      state.inflight.delete(key)
    }
  })
  state.inflight.set(key, tracked)
  return tracked
}

async function fetchChunksBatched(
  state: RuntimeState,
  chunks: string[],
  locale: string,
  opts?: { swallowErrors?: boolean; trackedEntry?: RuntimeEntry },
): Promise<boolean> {
  const run = (chunkName: string) =>
    opts?.swallowErrors
      ? fetchChunkOnce(state, chunkName, locale).catch(() => {})
      : fetchChunkOnce(state, chunkName, locale)

  if (chunks.length === 1 && !opts?.trackedEntry) {
    await run(chunks[0]!)
    return false
  }

  state.batchDepthByLocale.set(
    locale,
    (state.batchDepthByLocale.get(locale) ?? 0) + 1,
  )
  let flushedTracked = false
  try {
    await Promise.all(chunks.map(run))
  } finally {
    const next = (state.batchDepthByLocale.get(locale) ?? 1) - 1
    if (next > 0) {
      state.batchDepthByLocale.set(locale, next)
      flushedTracked = opts?.trackedEntry
        ? flushPending(state, opts.trackedEntry, locale)
        : false
    } else {
      state.batchDepthByLocale.delete(locale)
      for (const entry of [...state.pendingLoads.keys()]) {
        if (
          flushPending(state, entry, locale) &&
          entry === opts?.trackedEntry
        ) {
          flushedTracked = true
        }
      }
    }
  }
  return flushedTracked
}

function getUnfetchedChunks(
  state: RuntimeState,
  chunks: Iterable<string>,
  locale: string,
  excludeDev = false,
): string[] {
  const result: string[] = []
  for (const chunkName of chunks) {
    if (excludeDev && chunkName === DEV_CHUNK_NAME) {
      continue
    }
    if (
      chunkName === DEV_CHUNK_NAME ||
      !state.fetched.has(`${chunkName}\0${locale}`)
    ) {
      result.push(chunkName)
    }
  }
  return result
}

function recordBatch(
  state: RuntimeState,
  messages: RawChunkMessages,
  locale?: string,
  chunkName?: string,
): void {
  if (chunkName) {
    const idx = state.batches.findIndex(
      ([, loc, cn]) => cn === chunkName && loc === locale,
    )
    if (idx !== -1) {
      state.batches[idx] = [messages, locale, chunkName]
      return
    }
    state.batches.push([messages, locale, chunkName])
    if (chunkName === DEV_CHUNK_NAME) {
      let devCount = state.batches.filter(
        ([, , cn]) => cn === DEV_CHUNK_NAME,
      ).length
      while (devCount > MAX_DEV_BATCHES) {
        const oldest = state.batches.findIndex(
          ([, , cn]) => cn === DEV_CHUNK_NAME,
        )
        state.batches.splice(oldest, 1)
        devCount--
      }
    }
    return
  }

  if (
    !state.batches.some(
      ([m, loc, cn]) => m === messages && loc === locale && cn === undefined,
    )
  ) {
    state.batches.push([messages, locale])
  }
}

function syncMismatchedInstances(
  state: RuntimeState,
  loadedLocale?: string,
  chunkName?: string,
): void {
  if (chunkName === DEV_CHUNK_NAME) {
    return
  }
  if (chunkName && loadedLocale) {
    state.fetched.add(`${chunkName}\0${loadedLocale}`)
  }
  const g = getChunkGlobal()
  if (
    !loadedLocale ||
    typeof g.__linguiLoadChunk !== "function" ||
    !g.__linguiLoadedChunks?.size
  ) {
    return
  }

  const targetChunks: Iterable<string> = chunkName
    ? [chunkName]
    : g.__linguiLoadedChunks
  const mismatchedLocales = new Set<string>()
  for (const entry of state.entries) {
    const instLocale = entry.i18n.locale
    if (instLocale && instLocale !== loadedLocale) {
      mismatchedLocales.add(instLocale)
    }
  }

  for (const instLocale of mismatchedLocales) {
    const unfetched = getUnfetchedChunks(state, targetChunks, instLocale, true)
    if (unfetched.length > 0) {
      void fetchChunksBatched(state, unfetched, instLocale, {
        swallowErrors: true,
      })
    }
  }
}

function dispatchChunkMessages(
  messages: RawChunkMessages,
  locale?: string,
  chunkName?: string,
): void {
  if (!messages || typeof messages !== "object") {
    return
  }

  const state = getRuntimeState()
  const g = getChunkGlobal()
  const normalizedChunkName =
    typeof chunkName === "string" && chunkName.length > 0
      ? chunkName
      : undefined

  recordBatch(state, messages, locale, normalizedChunkName)

  for (const entry of state.entries) {
    const targetLocale =
      locale ||
      entry.i18n.locale ||
      g.__linguiActiveLocale ||
      g.document?.documentElement?.lang ||
      "en"
    if (
      state.drainDepth > 0 ||
      (state.batchDepthByLocale.get(targetLocale) ?? 0) > 0
    ) {
      queuePendingLoad(state, entry, targetLocale, messages)
    } else {
      loadMessagesIntoEntry(entry, targetLocale, cloneMessages(messages))
    }
  }

  syncMismatchedInstances(state, locale, normalizedChunkName)
}

function ensureDispatcher(): RuntimeState {
  const g = getChunkGlobal()
  const state = getRuntimeState()
  g.__linguiLoad = dispatchChunkMessages

  const pending = g.__linguiQueue
  if (Array.isArray(pending) && pending.length > 0) {
    g.__linguiQueue = undefined
    state.drainDepth++
    try {
      for (const item of pending) {
        if (Array.isArray(item)) {
          dispatchChunkMessages(item[0], item[1], item[2])
        }
      }
    } finally {
      state.drainDepth--
      if (state.drainDepth === 0) {
        for (const entry of [...state.pendingLoads.keys()]) {
          const byLocale = state.pendingLoads.get(entry)
          if (!byLocale) continue
          for (const loc of [...byLocale.keys()]) {
            if ((state.batchDepthByLocale.get(loc) ?? 0) === 0) {
              flushPending(state, entry, loc)
            }
          }
        }
      }
    }
  }

  return state
}

/**
 * Connects a Lingui `I18n` instance to per-chunk message catalogs emitted by
 * `@lingui/vite-plugin` (`splitByChunk`).
 *
 * Supports multiple concurrent or late-mounted `I18n` instances on the same page
 * by fanning out newly loaded chunk catalogs and replaying already-loaded chunks.
 */
export function registerChunkI18n(
  i18n: ChunkI18nLike,
  options?: RegisterChunkI18nOptions,
): ChunkI18nHandle {
  const syncGlobalLocale = options?.syncGlobalLocale ?? true
  const g = getChunkGlobal()
  const state = ensureDispatcher()

  const entry: RuntimeEntry = {
    i18n,
    loadedLocales: new Set(),
  }

  if (options?.initialLocale && syncGlobalLocale) {
    g.__linguiActiveLocale = options.initialLocale
  }

  const replayByLocale = new Map<string, RawChunkMessages>()
  for (const [messages, batchLocale] of state.batches) {
    const targetLocale =
      batchLocale ||
      options?.initialLocale ||
      i18n.locale ||
      g.__linguiActiveLocale ||
      g.document?.documentElement?.lang ||
      "en"
    let merged = replayByLocale.get(targetLocale)
    if (!merged) {
      merged = cloneMessages()
      replayByLocale.set(targetLocale, merged)
    }
    Object.assign(merged, messages)
  }

  if (options?.initialLocale && !replayByLocale.has(options.initialLocale)) {
    replayByLocale.set(options.initialLocale, cloneMessages())
  }

  for (const [loc, merged] of replayByLocale) {
    loadMessagesIntoEntry(entry, loc, merged)
  }

  if (options?.initialLocale) {
    i18n.activate?.(options.initialLocale)
  }

  state.entries.add(entry)

  const targetInitialLocale = options?.initialLocale ?? i18n.locale
  if (
    targetInitialLocale &&
    typeof g.__linguiLoadChunk === "function" &&
    g.__linguiLoadedChunks?.size
  ) {
    const unfetched = getUnfetchedChunks(
      state,
      g.__linguiLoadedChunks,
      targetInitialLocale,
    )
    if (unfetched.length > 0) {
      void fetchChunksBatched(state, unfetched, targetInitialLocale, {
        swallowErrors: true,
      })
    }
  }

  let activateSeq = 0
  let disposed = false

  async function loadLocale(locale: string): Promise<void> {
    if (disposed) {
      return
    }
    const currentState = ensureDispatcher()

    let cachedMerged: RawChunkMessages | undefined
    if (!entry.loadedLocales.has(locale)) {
      for (const [messages, batchLocale] of currentState.batches) {
        if (batchLocale === locale) {
          Object.assign((cachedMerged ??= cloneMessages()), messages)
        }
      }
    }

    const chunksToFetch =
      typeof g.__linguiLoadChunk === "function" && g.__linguiLoadedChunks?.size
        ? getUnfetchedChunks(currentState, g.__linguiLoadedChunks, locale)
        : []

    if (chunksToFetch.length === 0) {
      if (!entry.loadedLocales.has(locale)) {
        loadMessagesIntoEntry(entry, locale, cachedMerged ?? cloneMessages())
      }
      return
    }

    if (cachedMerged) {
      queuePendingLoad(currentState, entry, locale, cachedMerged)
    }

    const flushed = await fetchChunksBatched(
      currentState,
      chunksToFetch,
      locale,
      { trackedEntry: entry },
    )
    if (!disposed && !flushed && !entry.loadedLocales.has(locale)) {
      loadMessagesIntoEntry(entry, locale, cloneMessages())
    }
  }

  async function activateLocale(locale: string): Promise<void> {
    if (disposed) {
      return
    }
    const reqId = ++activateSeq
    const previousGlobalLocale = g.__linguiActiveLocale
    if (syncGlobalLocale) {
      g.__linguiActiveLocale = locale
    }
    try {
      await loadLocale(locale)
    } catch (err) {
      if (
        syncGlobalLocale &&
        !disposed &&
        reqId === activateSeq &&
        g.__linguiActiveLocale === locale
      ) {
        const rollbackLocale = i18n.locale || previousGlobalLocale
        if (rollbackLocale === undefined) {
          delete g.__linguiActiveLocale
        } else {
          g.__linguiActiveLocale = rollbackLocale
        }
      }
      throw err
    }
    if (disposed || reqId !== activateSeq) {
      return
    }
    i18n.activate?.(locale)
  }

  function dispose(): void {
    disposed = true
    state.entries.delete(entry)
    state.pendingLoads.delete(entry)
  }

  return {
    loadLocale,
    activateLocale,
    dispose,
  }
}
