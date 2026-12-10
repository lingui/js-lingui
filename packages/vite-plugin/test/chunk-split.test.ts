import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"

import { type CatalogFormatter, makeConfig } from "@lingui/conf"
import { i18n as globalI18n, setupI18n } from "@lingui/core"
import { formatter as jsonFormatter } from "@lingui/format-json"
import { formatter } from "@lingui/format-po"
import {
  build,
  createBuilder,
  createLogger,
  type Plugin,
  resolveConfig,
  type ResolvedConfig,
} from "vite"
import { afterEach, describe, expect, it, vi } from "vitest"

import {
  type ChunkGroupContext,
  type ChunkSplitPluginAPI,
  type ChunkSplitStrategy,
  createChunkSplitPlugin,
  lingui,
  type LinguiChunkSplitOptions,
} from "../src"
import { ChunkCatalogCompiler } from "../src/chunkCatalogCompiler"
import { registerChunkI18n } from "../src/runtime"

interface PoEntry {
  id: string
  msgstr?: string
  origin?: string | string[]
  explicitId?: boolean
}

function makePo(entries: PoEntry[]): string {
  const header =
    'msgid ""\nmsgstr ""\n"Content-Type: text/plain; charset=UTF-8\\n"'
  const blocks = entries.map(
    ({ id, msgstr = "", origin, explicitId = true }) => {
      const lines: string[] = []
      if (explicitId) lines.push("#. js-lingui-explicit-id")
      for (const loc of Array.isArray(origin)
        ? origin
        : origin
          ? [origin]
          : []) {
        lines.push(`#: ${loc}`)
      }
      lines.push(
        `msgid ${JSON.stringify(id)}`,
        `msgstr ${JSON.stringify(msgstr)}`,
      )
      return lines.join("\n")
    },
  )
  return [header, ...blocks].join("\n\n")
}

function makeLinguiConfigJs(opts: {
  sourceLocale?: string
  locales: string[]
  extra?: string
}): string {
  return `export default {
  sourceLocale: ${JSON.stringify(opts.sourceLocale ?? "en")},
  locales: ${JSON.stringify(opts.locales)},
  ${opts.extra ?? ""}
  catalogs: [{ path: "<rootDir>/locales/{locale}/messages", include: ["src"] }],
}`
}

function makeTestConfig(
  rootDir: string,
  overrides: Partial<Parameters<typeof makeConfig>[0]> = {},
) {
  return makeConfig(
    {
      rootDir,
      sourceLocale: "en",
      locales: ["en", "es"],
      format: formatter({ origins: true }),
      catalogs: [
        { path: "<rootDir>/locales/{locale}/messages", include: ["src"] },
      ],
      ...overrides,
    },
    { skipValidation: true },
  )
}

function resetRuntimeGlobals() {
  const g = globalThis as Record<string, unknown>
  delete g.__linguiLoad
  delete g.__linguiQueue
  delete g.__linguiLoadChunk
  delete g.__linguiLoadedChunks
  delete g.__linguiCatalogMap
  delete g.__linguiChunkLoads
  delete g.__linguiActiveLocale
  delete g.__linguiRuntime
}

function createTempProject(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(
    path.join(import.meta.dirname, ".tmp-chunk-split-"),
  )
  for (const [relPath, content] of Object.entries(files)) {
    const absPath = path.join(dir, relPath)
    fs.mkdirSync(path.dirname(absPath), { recursive: true })
    fs.writeFileSync(absPath, content, "utf8")
  }
  return dir
}

async function buildFixture(opts: {
  root: string
  strategy?: ChunkSplitStrategy
  splitOpts?: Omit<LinguiChunkSplitOptions, "cwd" | "configPath">
  outDir?: string
  base?: string
  manifest?: boolean
  minify?: boolean
  input?: string | Record<string, string>
  output?: Record<string, unknown> | Record<string, unknown>[]
  lib?: Record<string, unknown>
  customLogger?: ReturnType<typeof createLogger>
  useLinguiSplitOption?: boolean
}) {
  const configPath = path.join(opts.root, "lingui.config.mjs")
  const splitConfig: LinguiChunkSplitOptions = {
    strategy: opts.strategy ?? "dynamic-import",
    ...opts.splitOpts,
  }
  let api: ChunkSplitPluginAPI | undefined
  const plugins: (Plugin | Plugin[])[] = opts.useLinguiSplitOption
    ? [
        lingui({
          cwd: opts.root,
          configPath,
          macroTransform: true,
          splitByChunk: splitConfig,
        }),
        {
          name: "test-api-inspector",
          configResolved(cfg) {
            api = cfg.plugins.find(
              (p) => p.name === "vite-plugin-lingui-chunk-split",
            )?.api as ChunkSplitPluginAPI | undefined
          },
        },
      ]
    : (() => {
        const chunkPlugin = createChunkSplitPlugin({
          cwd: opts.root,
          configPath,
          ...splitConfig,
        })
        api = chunkPlugin.api
        return [
          ...lingui({ cwd: opts.root, configPath, macroTransform: true }),
          chunkPlugin,
        ]
      })()

  await build({
    root: opts.root,
    base: opts.base ?? "./",
    logLevel: opts.customLogger ? undefined : "silent",
    customLogger: opts.customLogger,
    configFile: false,
    plugins,
    build: {
      outDir: opts.outDir ?? "dist",
      manifest: opts.manifest ?? false,
      minify: opts.minify ?? false,
      ...(opts.lib ? { lib: opts.lib as any } : {}),
      rolldownOptions: {
        ...(opts.lib
          ? {}
          : { input: opts.input ?? path.join(opts.root, "src/entry.ts") }),
        external: ["@lingui/core"],
        ...(opts.lib ? {} : { preserveEntrySignatures: "exports-only" }),
        ...(opts.output ? { output: opts.output as any } : {}),
      },
    },
  })

  return { outDir: path.join(opts.root, opts.outDir ?? "dist"), api: api! }
}

function readManifest(outDir: string) {
  return JSON.parse(
    fs.readFileSync(path.join(outDir, ".vite/manifest.json"), "utf8"),
  ) as Record<
    string,
    {
      file: string
      isEntry?: boolean
      messageVirtualImport?: string
      messageCatalogs?: Record<string, string>
    }
  >
}

describe("per-chunk catalog splitting (@lingui/vite-plugin)", () => {
  const tempDirs: string[] = []

  afterEach(() => {
    resetRuntimeGlobals()
    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
    }
  })

  it("splits catalogs 1:1 with minified Vite 8 chunks, supports base: './', omits unused messages, replaces placeholders, and hot-switches locales", async () => {
    const root = createTempProject({
      "lingui.config.mjs": makeLinguiConfigJs({
        locales: ["en", "es", "en-XA"],
        extra: `pseudoLocale: { locale: "en-XA", prepend: "⟦ ", append: " ⟧" },`,
      }),
      "src/entry.ts": `
        import { t } from "@lingui/core/macro"
        export const renderEntry = () => t({ id: "entry_greeting", message: "Hello Entry" })
        export const loadLazy = () => import("./lazy")
      `,
      "src/lazy.ts": `
        import { t } from "@lingui/core/macro"
        export const renderLazy = () => t({ id: "lazy_title", message: "Lazy Panel" })
      `,
      "locales/en/messages.po": makePo([
        {
          id: "entry_greeting",
          msgstr: "Hello Entry",
          origin: "src/entry.ts:3",
        },
        { id: "lazy_title", msgstr: "Lazy Panel", origin: "src/lazy.ts:3" },
        {
          id: "unused_staging",
          msgstr: "Unused Pretranslated String",
          origin: "src/unreferencedStaging.ts:10",
        },
      ]),
      "locales/es/messages.po": makePo([
        {
          id: "entry_greeting",
          msgstr: "Hola Entrada",
          origin: "src/entry.ts:3",
        },
        { id: "lazy_title", msgstr: "Panel Diferido", origin: "src/lazy.ts:3" },
        {
          id: "unused_staging",
          msgstr: "Cadena No Usada",
          origin: "src/unreferencedStaging.ts:10",
        },
      ]),
      "locales/en-XA/messages.po": makePo([]),
    })
    tempDirs.push(root)

    const { outDir } = await buildFixture({
      root,
      manifest: true,
      minify: true,
      useLinguiSplitOption: true,
    })

    const chunksWithCatalogs = Object.values(readManifest(outDir)).filter(
      (item) => item.messageCatalogs,
    )
    expect(chunksWithCatalogs).toHaveLength(2)

    for (const chunkMeta of chunksWithCatalogs) {
      const chunkSource = fs.readFileSync(
        path.join(outDir, chunkMeta.file),
        "utf8",
      )
      expect(chunkSource).not.toContain("__LINGUI_CHUNK_MAP_")
      for (const relAsset of Object.values(chunkMeta.messageCatalogs!)) {
        const assetSource = fs.readFileSync(path.join(outDir, relAsset), "utf8")
        expect(assetSource).not.toContain("Unused Pretranslated String")
        expect(assetSource).not.toContain("Cadena No Usada")
      }
    }

    // Execute real minified ESM bundle in Node (`import.meta.url` resolves `./` relative paths)
    const entryMeta = chunksWithCatalogs.find((c) => c.isEntry)!
    const chunkI18n = registerChunkI18n(globalI18n, { initialLocale: "en" })

    const entryMod = (await import(
      pathToFileURL(path.join(outDir, entryMeta.file)).href
    )) as {
      renderEntry: () => string
      loadLazy: () => Promise<{ renderLazy: () => string }>
    }

    expect(entryMod.renderEntry()).toBe("Hello Entry")
    const lazyMod = await entryMod.loadLazy()
    expect(lazyMod.renderLazy()).toBe("Lazy Panel")

    await chunkI18n.activateLocale("es")
    expect(entryMod.renderEntry()).toBe("Hola Entrada")
    expect(lazyMod.renderLazy()).toBe("Panel Diferido")

    await chunkI18n.activateLocale("en-XA")
    expect(entryMod.renderEntry()).toMatch(/^⟦ .+ ⟧$/)
    expect(lazyMod.renderLazy()).toMatch(/^⟦ .+ ⟧$/)

    chunkI18n.dispose()
  })

  it("updates chunk filename hash on .po changes in dynamic-import while keeping JS chunk hashes stable in import-map and virtual-path", async () => {
    const po = (greeting: string) =>
      makePo([{ id: "greeting", msgstr: greeting, origin: "src/entry.ts:3" }])

    const root = createTempProject({
      "lingui.config.mjs": makeLinguiConfigJs({ locales: ["en", "es"] }),
      "src/entry.ts": `
        import { t } from "@lingui/core/macro"
        export const greet = () => t({ id: "greeting", message: "Hello" })
      `,
      "locales/en/messages.po": po("Hello"),
      "locales/es/messages.po": po("Hola v1"),
    })
    tempDirs.push(root)

    async function buildStrategy(strategy: ChunkSplitStrategy, outDir: string) {
      const { api } = await buildFixture({
        root,
        strategy,
        outDir,
        useLinguiSplitOption: true,
      })
      const map = api.getMessageCatalogs()
      expect(map.size).toBe(1)
      const [chunkFile, meta] = [...map.entries()][0]!
      return { chunkFile, meta }
    }

    const dynV1 = await buildStrategy("dynamic-import", "dist-dyn-1")
    const impV1 = await buildStrategy("import-map", "dist-imp-1")
    const virV1 = await buildStrategy("virtual-path", "dist-vir-1")

    fs.writeFileSync(
      path.join(root, "locales/es/messages.po"),
      po("Hola v2 actualizado"),
      "utf8",
    )

    const dynV2 = await buildStrategy("dynamic-import", "dist-dyn-2")
    const impV2 = await buildStrategy("import-map", "dist-imp-2")
    const virV2 = await buildStrategy("virtual-path", "dist-vir-2")

    expect(dynV2.chunkFile).not.toBe(dynV1.chunkFile)

    expect(impV2.chunkFile).toBe(impV1.chunkFile)
    expect(impV2.meta.messageCatalogs.en).toBe(impV1.meta.messageCatalogs.en)
    expect(impV2.meta.messageCatalogs.es).not.toBe(
      impV1.meta.messageCatalogs.es,
    )
    expect(impV2.meta.messageVirtualImport).toBe(`@messages/${impV2.chunkFile}`)

    expect(virV2.chunkFile).toBe(virV1.chunkFile)
    expect(virV2.meta.messageCatalogs.en).toBe(virV1.meta.messageCatalogs.en)
    expect(virV2.meta.messageCatalogs.es).not.toBe(
      virV1.meta.messageCatalogs.es,
    )
    expect(virV2.meta.messageVirtualImport).toBe(
      `/__i18n/catalogs/${virV2.chunkFile}`,
    )
  })

  it("avoids basename collisions across multiple index route chunks and preserves underscore locales verbatim", async () => {
    const root = createTempProject({
      "lingui.config.mjs": makeLinguiConfigJs({
        locales: ["en", "pt_BR", "es_419", "es"],
        extra: `fallbackLocales: { es_419: "es" },`,
      }),
      "src/pages/home/index.ts": `
        import { t } from "@lingui/core/macro"
        export const home = () => t({ id: "home_msg", message: "Home" })
      `,
      "src/pages/admin/index.ts": `
        import { t } from "@lingui/core/macro"
        export const admin = () => t({ id: "admin_msg", message: "Admin" })
      `,
      "locales/en/messages.po": makePo([
        { id: "home_msg", msgstr: "Home", origin: "src/pages/home/index.ts:3" },
        {
          id: "admin_msg",
          msgstr: "Admin",
          origin: "src/pages/admin/index.ts:3",
        },
      ]),
      "locales/pt_BR/messages.po": makePo([
        {
          id: "home_msg",
          msgstr: "Início",
          origin: "src/pages/home/index.ts:3",
        },
        {
          id: "admin_msg",
          msgstr: "Administração",
          origin: "src/pages/admin/index.ts:3",
        },
      ]),
      "locales/es/messages.po": makePo([
        {
          id: "home_msg",
          msgstr: "Inicio ES",
          origin: "src/pages/home/index.ts:3",
        },
      ]),
      "locales/es_419/messages.po": makePo([]),
      // Unconfigured extra locale on disk must NOT be emitted
      "locales/ja/messages.po": 'msgid "home_msg"\nmsgstr "ホーム"\n',
    })
    tempDirs.push(root)

    const { outDir, api } = await buildFixture({
      root,
      input: {
        home: path.join(root, "src/pages/home/index.ts"),
        admin: path.join(root, "src/pages/admin/index.ts"),
      },
      output: { entryFileNames: "assets/[name]/index-[hash].js" },
    })

    const catalogs = api.getMessageCatalogs()
    expect(catalogs.size).toBe(2)
    for (const [, meta] of catalogs) {
      expect(Object.keys(meta.messageCatalogs)).toEqual([
        "en",
        "pt_BR",
        "es_419",
        "es",
      ])
    }

    const handle = registerChunkI18n(globalI18n, { initialLocale: "pt_BR" })
    const [fileA, fileB] = [...catalogs.keys()]
    const modA = await import(pathToFileURL(path.join(outDir, fileA!)).href)
    const modB = await import(pathToFileURL(path.join(outDir, fileB!)).href)

    expect(
      [modA.home?.() ?? modA.admin?.(), modB.home?.() ?? modB.admin?.()].sort(),
    ).toEqual(["Administração", "Início"])

    await handle.activateLocale("es_419")
    expect(
      [modA.home?.() ?? modA.admin?.(), modB.home?.() ?? modB.admin?.()].sort(),
    ).toEqual(["Admin", "Inicio ES"])

    handle.dispose()
  })

  it("supports origins: false scanning (apostrophes, minified Vite 8 backticks, ignoring template interpolations), directive preservation, and custom [hash] outputFormat", async () => {
    const root = createTempProject({
      "lingui.config.mjs": makeLinguiConfigJs({ locales: ["en", "es"] }),
      "src/entry.ts": `
        import { t } from "@lingui/core/macro"
        export const renderEntry = () =>
          t({ id: 'Don\\'t "minify" away', message: "Entry Quoted" })
        export const loadLazy = () => import("./lazy")
      `,
      "src/lazy.ts": `
        import { t } from "@lingui/core/macro"
        export const renderLazy = () =>
          t({ id: "lazy_no_origins", message: "Lazy Without Origins" })
      `,
      "locales/en/messages.po": makePo([
        { id: "Don't save", msgstr: "Don't save changes" },
        { id: 'Don\'t "minify" away', msgstr: "Entry Quoted" },
        { id: "lazy_no_origins", msgstr: "Lazy Without Origins" },
        { id: "backtick_id", msgstr: "Backtick ID" },
        { id: 'Don\'t "quote" me', msgstr: "Quoted ID" },
        { id: "escaped_${literal}", msgstr: "Escaped Dollar" },
        { id: "dynamic_${x}", msgstr: "Should Not Match" },
        { id: "slashes\\\\${x}", msgstr: "Should Not Match Even Slashes" },
      ]),
      "locales/es/messages.po": makePo([
        { id: 'Don\'t "minify" away', msgstr: "Entrada Citada" },
        { id: "lazy_no_origins", msgstr: "Panel Sin Orígenes" },
      ]),
      "locales/de/messages.po": makePo([
        { id: "Don't save", msgstr: "Nicht speichern" },
      ]),
    })
    tempDirs.push(root)

    // Directive preservation, source map, apostrophe ID, and custom [hash] outputFormat
    const linguiConfig = makeTestConfig(root, {
      locales: ["en", "de"],
      format: formatter({ origins: false }),
    })
    const plugin = createChunkSplitPlugin({
      linguiConfig,
      strategy: "import-map",
      importPathFormat: "@custom-i18n/[file]",
      outputFormat: "i18n/[locale]/[name].[hash].js",
    })
    ;(plugin.configResolved as (c: ResolvedConfig) => void)({
      command: "build",
      root,
      build: { manifest: false, sourcemap: true },
    } as unknown as ResolvedConfig)

    const code = `"use client";export const label = i18n._({ id: "Don't save" });\n`
    const chunk = {
      type: "chunk" as const,
      fileName: "assets/editor-1a2b.js",
      name: "editor",
      moduleIds: [path.join(root, "src/Editor.tsx")],
      code,
    }
    const rendered = await (
      plugin.renderChunk as (
        code: string,
        chunk: unknown,
        opts: { format?: string },
        meta?: { magicString?: unknown },
      ) => Promise<{ code: unknown; map?: { mappings: string } | null } | null>
    ).call({}, code, chunk, { format: "es" }, undefined)

    const renderedCode = rendered!.code as string
    expect(
      renderedCode.startsWith(
        '"use client";\nimport { messages as __lingui_chunk_messages__ } from "@custom-i18n/assets/editor-1a2b.js";',
      ),
    ).toBe(true)
    expect(renderedCode).toContain(
      '(__lingui_chunk_messages__, undefined, "@custom-i18n/assets/editor-1a2b.js");',
    )
    expect(rendered!.map?.mappings).toBe("AAAA;;;AAAA;AACA")

    chunk.code = renderedCode
    const emitted: { fileName?: string; source: string }[] = []
    await (
      plugin.generateBundle as (
        opts: unknown,
        bundle: Record<string, unknown>,
      ) => Promise<void>
    ).call(
      {
        warn: vi.fn(),
        emitFile: (f: { fileName?: string; source: string }) => {
          emitted.push(f)
          return String(emitted.length - 1)
        },
        getFileName: (ref: string) => emitted[Number(ref)]!.fileName!,
      },
      {},
      { [chunk.fileName]: chunk },
    )
    expect(emitted).toHaveLength(2)
    expect(emitted[0]!.fileName).toMatch(
      /^i18n\/en\/editor\.[A-Za-z0-9_-]{8}\.js$/,
    )
    expect(emitted[1]!.source).toContain("Nicht speichern")
    expect(emitted[1]!.source).toContain('export const locale="de";')

    // Minified Vite 8 builds across dynamic-import and import-map with origins: false
    for (const strategy of ["dynamic-import", "import-map"] as const) {
      const { outDir, api } = await buildFixture({
        root,
        strategy,
        outDir: `dist-${strategy}`,
        minify: true,
        useLinguiSplitOption: true,
      })
      const catalogs = api.getMessageCatalogs()
      expect(catalogs.size).toBe(2)

      const enAssets: string[] = []
      const esAssets: string[] = []
      for (const [chunkFile, meta] of catalogs) {
        expect(
          fs.readFileSync(path.join(outDir, chunkFile), "utf8"),
        ).not.toContain("__LINGUI_CHUNK_MAP_")
        enAssets.push(
          fs.readFileSync(path.join(outDir, meta.messageCatalogs.en!), "utf8"),
        )
        esAssets.push(
          fs.readFileSync(path.join(outDir, meta.messageCatalogs.es!), "utf8"),
        )
      }
      expect(enAssets.join("\n")).toContain("Entry Quoted")
      expect(enAssets.join("\n")).toContain("Lazy Without Origins")
      expect(esAssets.join("\n")).toContain("Entrada Citada")
      expect(esAssets.join("\n")).toContain("Panel Sin Orígenes")
    }

    // Backtick-quoted IDs match statically while ignoring `${...}` interpolations
    const compiler = new ChunkCatalogCompiler({
      linguiConfig: makeTestConfig(root, {
        locales: ["en"],
        format: formatter({ origins: false }),
      }),
    })
    expect(await compiler.init()).toBe(true)
    const ids = compiler.getMessageIdsForModules(
      [],
      [
        "a({id:`backtick_id`});",
        'b({id:`Don\'t "quote" me`});',
        "c({id:`escaped_\\${literal}`});",
        "d({id:`dynamic_${x}`});",
        "e({id:`slashes\\\\${x}`});",
      ].join("\n"),
    )
    expect([...ids].sort()).toEqual([
      'Don\'t "quote" me',
      "backtick_id",
      "escaped_${literal}",
    ])
  })

  it("scopes configEnvironment externals for Rollup and Rolldown without forcing nativeMagicString, and consumes meta.magicString opportunistically", async () => {
    const root = createTempProject({
      "locales/en/messages.po": makePo([
        { id: "hello", msgstr: "Hello", origin: "src/App.tsx:1" },
      ]),
    })
    tempDirs.push(root)

    const linguiConfig = makeTestConfig(root, { locales: ["en"] })
    const importMapPlugin = createChunkSplitPlugin({
      linguiConfig,
      strategy: "import-map",
    })
    const configEnv = importMapPlugin.configEnvironment as unknown as (
      this: { meta?: Record<string, unknown> },
      name: string,
      envConfig: Record<string, any>,
      env: Record<string, any>,
    ) => Record<string, any> | undefined

    const rollupCfg = configEnv.call(
      { meta: { rollupVersion: "4.0.0" } },
      "client",
      {},
      { command: "build" },
    )
    expect(rollupCfg?.build?.rollupOptions?.external).toEqual([/^@messages\//])
    expect(rollupCfg?.build?.rolldownOptions).toBeUndefined()

    const rolldownCfg = configEnv.call(
      { meta: { rolldownVersion: "1.2.0" } },
      "client",
      {},
      { command: "build" },
    )
    expect(rolldownCfg?.build?.rolldownOptions?.external).toEqual([
      /^@messages\//,
    ])
    expect(rolldownCfg?.build?.rolldownOptions?.experimental).toBeUndefined()
    expect(rolldownCfg?.build?.rollupOptions).toBeUndefined()

    // Skips SSR, build.ssr, serve, dynamic-import, and already-configured regex/wrapped functions
    expect(
      configEnv.call(
        { meta: { rolldownVersion: "1.2.0" } },
        "ssr",
        {},
        { command: "build" },
      ),
    ).toBeUndefined()
    expect(
      configEnv.call(
        { meta: { rolldownVersion: "1.2.0" } },
        "client",
        {},
        { command: "build", isSsrBuild: true },
      ),
    ).toBeUndefined()
    expect(
      configEnv.call(
        { meta: { rolldownVersion: "1.2.0" } },
        "client",
        { build: { ssr: true } },
        { command: "build" },
      ),
    ).toBeUndefined()
    expect(
      configEnv.call(
        { meta: { rolldownVersion: "1.2.0" } },
        "client",
        {},
        { command: "serve" },
      ),
    ).toBeUndefined()
    expect(
      configEnv.call(
        { meta: { rolldownVersion: "1.2.0" } },
        "client",
        { build: { rolldownOptions: { external: ["react", /^@messages\//] } } },
        { command: "build" },
      ),
    ).toBeUndefined()

    const userExtFn = vi.fn((id: string) => id === "my-ext")
    const wrappedFn = configEnv.call(
      { meta: { rolldownVersion: "1.2.0" } },
      "client",
      { build: { rolldownOptions: { external: userExtFn } } },
      { command: "build" },
    )?.build?.rolldownOptions?.external
    expect(wrappedFn("@messages/assets/app.js", undefined, false)).toBe(true)
    expect(wrappedFn("my-ext", undefined, false)).toBe(true)
    expect(wrappedFn("./local.js", undefined, false)).toBe(false)
    expect(
      configEnv.call(
        { meta: { rolldownVersion: "1.2.0" } },
        "client",
        { build: { rolldownOptions: { external: wrappedFn } } },
        { command: "build" },
      ),
    ).toBeUndefined()

    const dynConfigEnv = createChunkSplitPlugin({
      linguiConfig,
      strategy: "dynamic-import",
    }).configEnvironment as unknown as typeof configEnv
    expect(
      dynConfigEnv.call(
        { meta: { rolldownVersion: "1.2.0" } },
        "client",
        {},
        { command: "build" },
      ),
    ).toBeUndefined()

    // Real Vite 8 resolveConfig leaves nativeMagicString unset and preserves explicit opt-out
    const defaultResolved = await resolveConfig(
      {
        root,
        configFile: false,
        logLevel: "silent",
        plugins: [
          createChunkSplitPlugin({ linguiConfig, strategy: "import-map" }),
        ],
      },
      "build",
    )
    expect(
      (defaultResolved.build.rolldownOptions as any)?.experimental
        ?.nativeMagicString,
    ).toBeUndefined()

    const optOutResolved = await resolveConfig(
      {
        root,
        configFile: false,
        logLevel: "silent",
        plugins: [
          createChunkSplitPlugin({ linguiConfig, strategy: "import-map" }),
        ],
        build: {
          rolldownOptions: {
            experimental: { nativeMagicString: false },
          } as Record<string, unknown>,
        },
      },
      "build",
    )
    expect(
      (optOutResolved.build.rolldownOptions as any)?.experimental
        ?.nativeMagicString,
    ).toBe(false)

    // Opportunistic meta.magicString fast-path + string fallback
    ;(importMapPlugin.configResolved as (c: ResolvedConfig) => void)({
      command: "build",
      root,
      build: {},
    } as unknown as ResolvedConfig)
    const renderChunk = importMapPlugin.renderChunk as unknown as (
      code: string,
      chunk: unknown,
      outputOpts: Record<string, unknown>,
      meta?: { magicString?: unknown },
    ) => Promise<{ code: unknown; map?: unknown } | null>

    const fakeMs = { prepend: vi.fn(), appendRight: vi.fn() }
    const res = await renderChunk.call(
      {},
      "export const x = 1;\n",
      {
        fileName: "assets/app.js",
        name: "app",
        moduleIds: [path.join(root, "src/App.tsx")],
      },
      { format: "es" },
      { magicString: fakeMs },
    )
    expect(fakeMs.prepend).toHaveBeenCalledOnce()
    expect(res?.code).toBe(fakeMs)

    const fakeMsDirective = { prepend: vi.fn(), appendRight: vi.fn() }
    const dirRes = await renderChunk.call(
      {},
      '"use client";\nexport const x = 1;\n',
      {
        fileName: "assets/client-app.js",
        name: "client-app",
        moduleIds: [path.join(root, "src/App.tsx")],
      },
      { format: "es" },
      { magicString: fakeMsDirective },
    )
    expect(fakeMsDirective.appendRight).toHaveBeenCalledOnce()
    expect(fakeMsDirective.prepend).not.toHaveBeenCalled()
    expect(dirRes?.code).toBe(fakeMsDirective)

    const fallbackRes = await renderChunk.call(
      {},
      "export const x = 1;\n",
      {
        fileName: "assets/fallback-app.js",
        name: "fallback-app",
        moduleIds: [path.join(root, "src/App.tsx")],
      },
      { format: "es" },
      undefined,
    )
    expect(fallbackRes?.code).toContain(
      'import { messages as __lingui_chunk_messages__ } from "@messages/assets/fallback-app.js";',
    )
  })

  it("isolates client and SSR environments in Vite 8 createBuilder() and merges root externals without duplication", async () => {
    const root = createTempProject({
      "lingui.config.mjs": makeLinguiConfigJs({ locales: ["en", "es"] }),
      "src/client.ts": `
        import { t } from "@lingui/core/macro"
        export const renderClient = () => t({ id: "client_hello", message: "Hello Client" })
        export const loadLazy = () => import("./lazy")
      `,
      "src/lazy.ts": `
        import { t } from "@lingui/core/macro"
        export const renderLazy = () => t({ id: "lazy_hello", message: "Hello Lazy" })
      `,
      "src/ssr.ts": `
        import { t } from "@lingui/core/macro"
        export const renderSsr = () => t({ id: "client_hello", message: "Hello Client" })
      `,
      "locales/en/messages.po": makePo([
        {
          id: "client_hello",
          msgstr: "Hello Client",
          origin: ["src/client.ts:3", "src/ssr.ts:3"],
        },
        { id: "lazy_hello", msgstr: "Hello Lazy", origin: "src/lazy.ts:3" },
      ]),
      "locales/es/messages.po": makePo([
        {
          id: "client_hello",
          msgstr: "Hola Cliente",
          origin: ["src/client.ts:3", "src/ssr.ts:3"],
        },
        { id: "lazy_hello", msgstr: "Hola Diferido", origin: "src/lazy.ts:3" },
      ]),
    })
    tempDirs.push(root)

    const configPath = path.join(root, "lingui.config.mjs")
    const chunkPlugin = createChunkSplitPlugin({
      cwd: root,
      configPath,
      strategy: "import-map",
    })
    const builder = await createBuilder({
      root,
      configFile: false,
      logLevel: "silent",
      plugins: [
        ...lingui({ cwd: root, configPath, macroTransform: true }),
        chunkPlugin,
      ],
      environments: {
        client: {
          build: {
            outDir: "dist/client",
            manifest: true,
            minify: false,
            rolldownOptions: {
              input: path.join(root, "src/client.ts"),
              external: ["some-ext", "@lingui/core"],
              preserveEntrySignatures: "exports-only",
            },
          },
        },
        ssr: {
          build: {
            outDir: "dist/ssr",
            ssr: true,
            minify: false,
            rolldownOptions: {
              input: path.join(root, "src/ssr.ts"),
              external: ["@lingui/core"],
            },
          },
        },
      },
    })

    const isMessagesRe = (x: unknown) =>
      x instanceof RegExp && x.source === "^@messages\\/"
    const clientExt = builder.environments.client!.config.build.rolldownOptions
      .external as unknown[]
    expect(clientExt.filter((x) => x === "some-ext")).toHaveLength(1)
    expect(clientExt.filter(isMessagesRe)).toHaveLength(1)

    const ssrExt =
      builder.environments.ssr!.config.build.rolldownOptions.external
    expect((Array.isArray(ssrExt) ? ssrExt : [ssrExt]).some(isMessagesRe)).toBe(
      false,
    )

    await builder.buildApp()

    const catalogs = chunkPlugin.api!.getMessageCatalogs()
    expect(catalogs.size).toBe(2)

    const clientEntries = Object.values(
      readManifest(path.join(root, "dist/client")),
    ).filter((e) => e.messageCatalogs)
    expect(clientEntries).toHaveLength(2)
    for (const entry of clientEntries) {
      expect(entry.messageVirtualImport).toBe(
        catalogs.get(entry.file)!.messageVirtualImport,
      )
      expect(entry.messageCatalogs).toEqual(
        catalogs.get(entry.file)!.messageCatalogs,
      )
      expect(
        fs.readFileSync(path.join(root, "dist/client", entry.file), "utf8"),
      ).toContain("import { messages as __lingui_chunk_messages__ }")
    }

    const ssrFiles = fs.readdirSync(path.join(root, "dist/ssr"), {
      recursive: true,
    }) as string[]
    expect(ssrFiles.some((f) => f.includes("-messages"))).toBe(false)
    for (const relJs of ssrFiles.filter((f) => f.endsWith(".js"))) {
      const ssrCode = fs.readFileSync(
        path.join(root, "dist/ssr", relJs),
        "utf8",
      )
      expect(ssrCode).not.toContain("__lingui_chunk_messages__")
      expect(ssrCode).not.toContain("@messages/")
      expect(ssrCode).not.toContain("__linguiLoad")
    }

    // Single-env resolveConfig: string, regex, function externals & legacy build.ssr
    const makePlugin = () =>
      createChunkSplitPlugin({ cwd: root, configPath, strategy: "import-map" })

    const resolvedStr = await resolveConfig(
      {
        root,
        configFile: false,
        logLevel: "silent",
        plugins: [makePlugin()],
        build: { rolldownOptions: { external: "some-ext" } },
      },
      "build",
    )
    const strExt = resolvedStr.environments.client!.build.rolldownOptions
      .external as unknown[]
    expect(strExt).toContain("some-ext")
    expect(strExt.some(isMessagesRe)).toBe(true)

    const resolvedFn = await resolveConfig(
      {
        root,
        configFile: false,
        logLevel: "silent",
        plugins: [makePlugin()],
        build: {
          rolldownOptions: { external: (id: string) => id === "custom-dep" },
        },
      },
      "build",
    )
    const fnExt = resolvedFn.environments.client!.build.rolldownOptions
      .external as (id: string) => boolean
    expect(fnExt("@messages/assets/index.js")).toBe(true)
    expect(fnExt("custom-dep")).toBe(true)
    expect(fnExt("./local.ts")).toBe(false)

    const resolvedLegacySsr = await resolveConfig(
      {
        root,
        configFile: false,
        logLevel: "silent",
        plugins: [makePlugin()],
        build: { ssr: path.join(root, "src/ssr.ts") },
      },
      "build",
    )
    const legacyExt =
      resolvedLegacySsr.environments.client!.build.rolldownOptions.external
    expect(
      (Array.isArray(legacyExt) ? legacyExt : [legacyExt]).some(isMessagesRe),
    ).toBe(false)
  })

  it("recovers broken non-source ICU messages to sourceLocale by default, and throws when failOnCompileError or failOnMissing is enabled", async () => {
    const root = createTempProject({
      "locales/en/messages.po": makePo([
        { id: "valid_msg", msgstr: "Valid English", origin: "src/App.tsx:1" },
        { id: "broken_icu", msgstr: "Hello {name}", origin: "src/App.tsx:2" },
      ]),
      "locales/de/messages.po": makePo([
        { id: "valid_msg", msgstr: "Gültig Deutsch", origin: "src/App.tsx:1" },
        { id: "broken_icu", msgstr: "Hallo {name", origin: "src/App.tsx:2" },
      ]),
      "locales/fr/messages.po": makePo([
        { id: "valid_msg", msgstr: "Valide Français", origin: "src/App.tsx:1" },
      ]),
    })
    tempDirs.push(root)

    const linguiConfig = makeTestConfig(root, { locales: ["en", "de", "fr"] })

    const warnings: string[] = []
    const deCompiled = await new ChunkCatalogCompiler({
      linguiConfig,
    }).compileChunkCatalog("de", ["valid_msg", "broken_icu"], (msg) =>
      warnings.push(msg),
    )
    expect(warnings).toHaveLength(1)
    expect(deCompiled).toContain("Gültig Deutsch")
    expect(deCompiled).toContain("Hello ")

    await expect(
      new ChunkCatalogCompiler({
        linguiConfig,
        failOnCompileError: true,
      }).compileChunkCatalog("de", ["valid_msg", "broken_icu"]),
    ).rejects.toThrow(/failOnCompileError=true/)

    await expect(
      new ChunkCatalogCompiler({
        linguiConfig,
        failOnMissing: true,
      }).compileChunkCatalog("fr", ["valid_msg", "broken_icu"]),
    ).rejects.toThrow(/failOnMissing=true/)
  })

  it("supports vite dev DX: transformIndexHtml, deduplicated initial fetch, scoped watcher invalidation, live HMR, and build/SSR no-op", async () => {
    const po = (text: string) =>
      makePo([{ id: "dev_greeting", msgstr: text, origin: "src/entry.ts:3" }])

    const root = createTempProject({
      "package.json": JSON.stringify({ name: "dev-dx-fixture" }),
      "src/data.json": JSON.stringify({ unrelated: true }),
      "lingui.config.mjs": makeLinguiConfigJs({ locales: ["en", "es"] }),
      "src/entry.ts": `
        import "virtual:lingui-chunk-dev"
        import { t } from "@lingui/core/macro"
        export const greet = () => t({ id: "dev_greeting", message: "Dev Hello v1" })
      `,
      "locales/en/messages.po": po("Dev Hello v1"),
      "locales/es/messages.po": po("Dev Hola v1"),
    })
    tempDirs.push(root)

    const linguiConfig = makeTestConfig(root)
    const devPlugin = createChunkSplitPlugin({ linguiConfig })
    ;(devPlugin.configResolved as (c: ResolvedConfig) => void)({
      command: "serve",
      root,
      base: "/",
      build: {},
    } as unknown as ResolvedConfig)

    // transformIndexHtml, resolveId, and load (client dev vs dev SSR)
    expect(
      (
        devPlugin.transformIndexHtml as { handler: () => unknown[] }
      ).handler.call({}),
    ).toEqual([
      {
        tag: "script",
        attrs: { type: "module" },
        children: 'import "virtual:lingui-chunk-dev";',
        injectTo: "head-prepend",
      },
    ])

    const resolveId = devPlugin.resolveId as unknown as (
      id: string,
    ) => string | null
    const load = devPlugin.load as unknown as (
      id: string,
      opts?: { ssr?: boolean },
    ) => Promise<string | null>
    expect(resolveId.call({}, "virtual:lingui-chunk-dev")).toBe(
      "\0virtual:lingui-chunk-dev",
    )
    expect(
      await load.call({}, "\0virtual:lingui-chunk-dev", { ssr: true }),
    ).toBe("export {};\n")
    expect(
      await load.call(
        { environment: { name: "ssr" } },
        "\0virtual:lingui-chunk-dev",
      ),
    ).toBe("export {};\n")

    const devModuleCode = await load.call({}, "\0virtual:lingui-chunk-dev")
    expect(devModuleCode).toContain("__lingui_chunk_dev/")

    // Execute generated virtual:lingui-chunk-dev: deduplicated initial fetch + HMR reload
    let resolveInitialFetch!: (mod: {
      messages: Record<string, string>
      locale: string
    }) => void
    const initialFetchPromise = new Promise<{
      messages: Record<string, string>
      locale: string
    }>((resolve) => {
      resolveInitialFetch = resolve
    })

    const importCalls: string[] = []
    const mockImport = vi.fn((url: string) => {
      importCalls.push(url)
      return importCalls.length === 1
        ? initialFetchPromise
        : Promise.resolve({
            messages: { dev_greeting: "Dev Hello v2" },
            locale: "en",
          })
    })
    const hotListeners = new Map<string, () => void>()
    const runnable = devModuleCode!
      .replace(/import\(\s*\/\* @vite-ignore \*\/\s*/g, "__mockImport(")
      .replace(/import\.meta\.hot/g, "__mockHot")
    new Function("__mockImport", "__mockHot", runnable)(mockImport, {
      on: (event: string, cb: () => void) => hotListeners.set(event, cb),
    })

    const devI18n = setupI18n()
    const devHandle = registerChunkI18n(devI18n, { initialLocale: "en" })
    const loadPromise = devHandle.loadLocale("en")
    expect(mockImport).toHaveBeenCalledTimes(1)

    resolveInitialFetch({
      messages: { dev_greeting: "Dev Hello v1" },
      locale: "en",
    })
    await loadPromise
    expect(mockImport).toHaveBeenCalledTimes(1)
    expect(devI18n._("dev_greeting")).toBe("Dev Hello v1")

    hotListeners.get("lingui:catalog-update")!()
    await vi.waitFor(() => {
      expect(devI18n._("dev_greeting")).toBe("Dev Hello v2")
    })
    expect(mockImport).toHaveBeenCalledTimes(2)
    expect(importCalls[1]).toContain("/__lingui_chunk_dev/en.js?t=")
    expect(
      (globalThis as Record<string, any>).__linguiRuntime.batches,
    ).toHaveLength(1)
    devHandle.dispose()

    // Middleware + watcher invalidation strictly scoped to getWatchFiles()
    let watcherChangeHandler: ((id: string) => Promise<void>) | undefined
    let middleware:
      | ((
          req: { url?: string },
          res: {
            statusCode: number
            setHeader: (k: string, v: string) => void
            end: (body: string) => void
          },
          next: (err?: unknown) => void,
        ) => Promise<void>)
      | undefined
    const hotSend = vi.fn()

    ;(devPlugin.configureServer as (srv: unknown) => void)({
      config: { base: "/", logger: { warn: vi.fn() } },
      watcher: {
        add: vi.fn(),
        on: (event: string, fn: (id: string) => Promise<void>) => {
          if (event === "change") watcherChangeHandler = fn
        },
      },
      environments: { client: { hot: { send: hotSend } } },
      middlewares: {
        use(fn: typeof middleware) {
          middleware = fn
        },
      },
    })

    const fetchDevCatalog = async (locale: string) => {
      let status = 0
      let body = ""
      await middleware!(
        { url: `/__lingui_chunk_dev/${locale}.js?t=${Date.now()}` },
        {
          get statusCode() {
            return status
          },
          set statusCode(v) {
            status = v
          },
          setHeader: vi.fn(),
          end(b) {
            body = b
          },
        },
        vi.fn(),
      )
      return { status, body }
    }

    const esRes = await fetchDevCatalog("es")
    expect(esRes.status).toBe(200)
    expect(esRes.body).toContain("Dev Hola v1")
    expect(esRes.body).toContain('export const locale="es";')
    expect((await fetchDevCatalog("en")).body).toContain("Dev Hello v1")

    const enPoPath = path.join(root, "locales/en/messages.po")
    fs.writeFileSync(enPoPath, po("Dev Hello Updated"), "utf8")

    await watcherChangeHandler!(path.join(root, "package.json"))
    await watcherChangeHandler!(path.join(root, "src/data.json"))
    ;(devPlugin.watchChange as (id: string) => void)(
      path.join(root, "package.json"),
    )
    expect(hotSend).not.toHaveBeenCalled()
    expect((await fetchDevCatalog("en")).body).toContain("Dev Hello v1")

    await watcherChangeHandler!(enPoPath)
    expect(hotSend).toHaveBeenCalledWith({
      type: "custom",
      event: "lingui:catalog-update",
      data: expect.objectContaining({ file: path.resolve(enPoPath) }),
    })
    expect((await fetchDevCatalog("en")).body).toContain("Dev Hello Updated")

    // Build mode resolves virtual:lingui-chunk-dev to empty no-op
    const buildPlugin = createChunkSplitPlugin({ linguiConfig })
    ;(buildPlugin.configResolved as (c: ResolvedConfig) => void)({
      command: "build",
      root,
      base: "/",
      build: {},
    } as unknown as ResolvedConfig)
    expect(
      await (
        buildPlugin.load as unknown as (id: string) => Promise<string | null>
      ).call({}, "\0virtual:lingui-chunk-dev"),
    ).toBe("export {};\n")

    const { outDir } = await buildFixture({ root, useLinguiSplitOption: true })
    const builtEntry = fs
      .readdirSync(path.join(outDir, "assets"))
      .find((f) => f.endsWith(".js"))!
    expect(
      fs.readFileSync(path.join(outDir, "assets", builtEntry), "utf8"),
    ).not.toContain("__lingui_chunk_dev/")
  })

  it("supports multiple independent I18n instances, clones messages safely, avoids untagged cross-talk, and retries failed chunk loads", async () => {
    const g = globalThis as Record<string, any>
    const sharedCatalog = { early_msg: "Early English" }
    g.__linguiQueue = [[sharedCatalog, "en"]]

    let failNextDeLoad = true
    g.__linguiLoadedChunks = new Set(["assets/main.js"])
    g.__linguiLoadChunk = vi.fn(async (_chunk: string, locale?: string) => {
      if (locale === "de" && failNextDeLoad) {
        failNextDeLoad = false
        throw new Error("Transient network failure")
      }
      if (locale === "de") {
        g.__linguiLoad(
          { early_msg: "Frühes Deutsch", second_msg: "Zweite" },
          "de",
        )
      } else if (locale === "es") {
        g.__linguiLoad(
          { early_msg: "Español Temprano", second_msg: "Segunda" },
          "es",
        )
      }
    })

    const primary = setupI18n({ locale: "en" })
    const primaryHandle = registerChunkI18n(primary)
    const scoped = setupI18n()
    const scopedHandle = registerChunkI18n(scoped, {
      initialLocale: "es",
      syncGlobalLocale: false,
    })

    g.__linguiLoad({ second_msg: "Second English" }, "en")
    expect(sharedCatalog).toEqual({ early_msg: "Early English" })
    expect(primary._("early_msg")).toBe("Early English")
    expect(primary._("second_msg")).toBe("Second English")

    await scopedHandle.activateLocale("es")
    expect(scoped._("early_msg")).toBe("Español Temprano")
    expect(g.__linguiActiveLocale).toBeUndefined()

    await expect(primaryHandle.activateLocale("de")).rejects.toThrow(
      "Transient network failure",
    )
    await primaryHandle.activateLocale("de")
    expect(primary._("early_msg")).toBe("Frühes Deutsch")
    expect(scoped._("early_msg")).toBe("Español Temprano")

    const lateInstance = setupI18n()
    const lateHandle = registerChunkI18n(lateInstance, {
      initialLocale: "de",
      syncGlobalLocale: false,
    })
    expect(lateInstance._("second_msg")).toBe("Zweite")

    primaryHandle.dispose()
    scopedHandle.dispose()
    lateHandle.dispose()
  })

  it("hardens runtime.ts with per-chunk attribution, per-locale batching, zero-reload cache hits, monotonic race guards, failure rollback, and bounded dev batches", async () => {
    const g = globalThis as Record<string, any>

    // Per-chunk attribution & targeted mismatched-instance sync
    {
      const i18nA = setupI18n()
      const handleA = registerChunkI18n(i18nA, { initialLocale: "en" })
      g.__linguiLoad({ msg_a: "A in EN" }, "en", "A")
      expect(g.__linguiRuntime.fetched.has("A\0en")).toBe(true)
      expect(g.__linguiRuntime.fetched.has("B\0en")).toBe(false)

      g.__linguiLoadedChunks = new Set(["A", "B"])
      const fetchCalls: [string, string | undefined][] = []
      g.__linguiLoadChunk = vi.fn(async (chunk: string, locale?: string) => {
        fetchCalls.push([chunk, locale])
        g.__linguiLoad(
          { [`msg_${chunk.toLowerCase()}`]: `${chunk} in ${locale}` },
          locale,
          chunk,
        )
      })

      await handleA.loadLocale("en")
      expect(fetchCalls).toEqual([["B", "en"]])
      expect(i18nA._("msg_a")).toBe("A in EN")
      expect(i18nA._("msg_b")).toBe("B in en")

      const secondary = setupI18n({ locale: "es" })
      secondary.load("es", {})
      secondary.activate("es")
      const secondaryHandle = registerChunkI18n(secondary, {
        syncGlobalLocale: false,
      })
      fetchCalls.length = 0
      g.__linguiLoadedChunks.add("C")
      g.__linguiLoadedChunks.add("D")
      g.__linguiLoad({ msg_c: "C in EN" }, "en", "C")
      await Promise.resolve()
      await Promise.resolve()
      expect(fetchCalls).toEqual([["C", "es"]])

      secondaryHandle.dispose()
      handleA.dispose()
      resetRuntimeGlobals()
    }

    // Per-locale batching (10 chunks -> 1 load), zero-reload cache hits,
    //    late replay batching, and active-locale non-starvation
    {
      const chunks = Array.from({ length: 10 }, (_, idx) => `chunk-${idx}`)
      g.__linguiLoadedChunks = new Set(chunks)
      let resolveSlowFr!: () => void
      const slowFrPromise = new Promise<void>((r) => {
        resolveSlowFr = r
      })
      const loadChunkSpy = vi.fn(async (chunk: string, locale?: string) => {
        if (locale === "fr") await slowFrPromise
        g.__linguiLoad({ [`k_${chunk}`]: `${locale}:${chunk}` }, locale, chunk)
      })
      g.__linguiLoadChunk = loadChunkSpy

      const i18n = setupI18n()
      const loadSpy = vi.spyOn(i18n, "load")
      const handle = registerChunkI18n(i18n, { initialLocale: "en" })

      await vi.waitFor(() => expect(i18n._("k_chunk-9")).toBe("en:chunk-9"))
      expect(
        loadSpy.mock.calls.filter(([loc]) => loc === "en").length,
      ).toBeLessThanOrEqual(2)

      loadSpy.mockClear()
      loadChunkSpy.mockClear()

      await handle.activateLocale("es")
      expect(loadChunkSpy).toHaveBeenCalledTimes(10)
      expect(loadSpy.mock.calls.filter(([loc]) => loc === "es")).toHaveLength(1)
      expect(i18n._("k_chunk-0")).toBe("es:chunk-0")
      expect(i18n._("k_chunk-9")).toBe("es:chunk-9")

      // Cache-hit loadLocale("es") fetches nothing AND triggers zero redundant i18n.load() calls
      loadChunkSpy.mockClear()
      loadSpy.mockClear()
      await handle.loadLocale("es")
      expect(loadChunkSpy).not.toHaveBeenCalled()
      expect(loadSpy).not.toHaveBeenCalled()

      // Late registration replays all 10 cached "es" chunks in a single i18n.load("es")
      const lateI18n = setupI18n()
      const lateLoadSpy = vi.spyOn(lateI18n, "load")
      const lateHandle = registerChunkI18n(lateI18n, {
        initialLocale: "es",
        syncGlobalLocale: false,
      })
      expect(
        lateLoadSpy.mock.calls.filter(([loc]) => loc === "es"),
      ).toHaveLength(1)
      expect(lateI18n._("k_chunk-5")).toBe("es:chunk-5")
      lateHandle.dispose()

      // Active-locale non-starvation during slow "fr" switch
      const pendingFr = handle.activateLocale("fr")
      g.__linguiLoad({ lazy_active: "Activo ahora" }, "es", "lazy-es")
      expect(i18n._("lazy_active")).toBe("Activo ahora")
      expect(i18n.locale).toBe("es")

      resolveSlowFr()
      await pendingFr
      expect(i18n.locale).toBe("fr")
      expect(i18n._("k_chunk-0")).toBe("fr:chunk-0")

      handle.dispose()
      resetRuntimeGlobals()
    }

    // Monotonic race guard, failure rollback, and post-dispose no-op
    {
      let resolveSlowEs!: () => void
      const slowEs = new Promise<void>((r) => {
        resolveSlowEs = r
      })
      let rejectSlowFr!: (err: Error) => void
      const slowFr = new Promise<void>((_, rej) => {
        rejectSlowFr = rej
      })
      let deferFr = false

      g.__linguiLoadedChunks = new Set(["main"])
      const loadChunkSpy = vi.fn(async (chunk: string, locale?: string) => {
        if (locale === "es") {
          await slowEs
          g.__linguiLoad({ hello: "Hola" }, "es", chunk)
        } else if (locale === "fr") {
          if (deferFr) return slowFr
          throw new Error("fr network error")
        } else {
          g.__linguiLoad({ hello: `hello-${locale}` }, locale, chunk)
        }
      })
      g.__linguiLoadChunk = loadChunkSpy

      const i18n = setupI18n()
      const handle = registerChunkI18n(i18n, { initialLocale: "en" })
      await vi.waitFor(() => expect(i18n._("hello")).toBe("hello-en"))

      // Immediate rejection rolls back __linguiActiveLocale to "en"
      await expect(handle.activateLocale("fr")).rejects.toThrow(
        "fr network error",
      )
      expect(i18n.locale).toBe("en")
      expect(g.__linguiActiveLocale).toBe("en")

      // Slow "es" + fast "de" -> "de" wins; overlapping stale "fr" rejection does NOT roll back "de"
      deferFr = true
      const esPromise = handle.activateLocale("es")
      const frPromise = handle.activateLocale("fr")
      const dePromise = handle.activateLocale("de")
      await dePromise
      expect(i18n.locale).toBe("de")
      expect(g.__linguiActiveLocale).toBe("de")

      resolveSlowEs()
      await esPromise
      rejectSlowFr(new Error("stale fr failure"))
      await expect(frPromise).rejects.toThrow("stale fr failure")
      expect(i18n.locale).toBe("de")
      expect(g.__linguiActiveLocale).toBe("de")
      expect(i18n._("hello")).toBe("hello-de")

      // dispose() cancels future loadLocale / activateLocale calls
      loadChunkSpy.mockClear()
      handle.dispose()
      await handle.loadLocale("ja")
      await handle.activateLocale("ja")
      expect(loadChunkSpy).not.toHaveBeenCalled()
      expect(i18n.locale).toBe("de")
      resetRuntimeGlobals()
    }

    // Bounded dev state.batches (in-place overwrite + MAX_DEV_BATCHES = 32 cap)
    {
      const i18n = setupI18n()
      const handle = registerChunkI18n(i18n, { initialLocale: "en" })
      for (let i = 0; i < 50; i++) {
        g.__linguiLoad({ dev_msg: `version-${i}` }, "en", "__dev__")
      }
      expect(g.__linguiRuntime.batches).toHaveLength(1)
      expect(i18n._("dev_msg")).toBe("version-49")

      for (let i = 0; i < 40; i++) {
        g.__linguiLoad({ dev_msg: `locale-${i}` }, `loc-${i}`, "__dev__")
      }
      expect(g.__linguiRuntime.batches).toHaveLength(32)
      const retained = g.__linguiRuntime.batches.map(
        ([, loc]: [unknown, string]) => loc,
      )
      expect(retained).toContain("loc-39")
      expect(retained).not.toContain("en")
      handle.dispose()
    }
  })

  it("supports sourceLocale: '' with and without .pot templates, failOnMissing, ICU repair, and dynamic-import fallback", async () => {
    // Part A: sourceLocale: "" WITH .pot template
    const potRoot = createTempProject({
      "locales/messages.pot": makePo([
        { id: "Hello {name}", origin: "src/App.tsx:1", explicitId: false },
        { id: "Template Only", origin: "src/App.tsx:2", explicitId: false },
        { id: "explicit_key", origin: "src/App.tsx:3" },
      ]),
      "locales/fr/messages.po": makePo([
        {
          id: "Hello {name}",
          msgstr: "Bonjour {name}",
          origin: "src/App.tsx:1",
          explicitId: false,
        },
        {
          id: "Template Only",
          msgstr: "Modèle Uniquement",
          origin: "src/App.tsx:2",
          explicitId: false,
        },
        {
          id: "explicit_key",
          msgstr: "Clé Française",
          origin: "src/App.tsx:3",
        },
      ]),
      "locales/de/messages.po": makePo([
        {
          id: "Hello {name}",
          msgstr: "Hallo {name",
          origin: "src/App.tsx:1",
          explicitId: false,
        },
        {
          id: "explicit_key",
          msgstr: "Deutscher Schlüssel",
          origin: "src/App.tsx:3",
        },
      ]),
    })
    tempDirs.push(potRoot)

    const potConfig = makeTestConfig(potRoot, {
      sourceLocale: "",
      locales: ["fr", "de"],
    })
    const potCompiler = new ChunkCatalogCompiler({ linguiConfig: potConfig })
    expect(potCompiler.sourceLocale).toBe("")
    expect(await potCompiler.init()).toBe(true)
    expect(
      (await potCompiler.getWatchFiles()).some((f) =>
        f.endsWith("messages.pot"),
      ),
    ).toBe(true)

    const appIds = [
      ...potCompiler.getMessageIdsForModules([
        path.join(potRoot, "src/App.tsx"),
      ]),
    ]
    expect(appIds).toHaveLength(3)

    const warnings: string[] = []
    const deCompiled = await potCompiler.compileChunkCatalog(
      "de",
      appIds,
      (msg) => warnings.push(msg),
    )
    expect(warnings).toHaveLength(1)
    expect(deCompiled).toContain("Deutscher Schlüssel")
    expect(deCompiled).toContain("Template Only")
    expect(deCompiled).not.toContain("Modèle Uniquement")
    expect(deCompiled).toContain("Hello ")
    expect(deCompiled).not.toContain("Bonjour")

    await expect(
      new ChunkCatalogCompiler({
        linguiConfig: potConfig,
        failOnMissing: true,
      }).compileChunkCatalog("de", appIds),
    ).rejects.toThrow(/failOnMissing=true/)

    // Part B: sourceLocale: "" WITHOUT .pot template (catalog-union) + real Vite build
    const unionRoot = createTempProject({
      "lingui.config.mjs": makeLinguiConfigJs({
        sourceLocale: "",
        locales: ["fr", "de"],
      }),
      "src/entry.ts": `
        import { t } from "@lingui/core/macro"
        export const getA = () => t({ id: "union_a", message: "union_a" })
        export const getB = () => t({ id: "union_b", message: "union_b" })
      `,
      "locales/fr/messages.po": makePo([
        { id: "union_a", msgstr: "Bonjour A", origin: "src/entry.ts:3" },
        { id: "union_b", msgstr: "Bonjour B", origin: "src/entry.ts:4" },
      ]),
      "locales/de/messages.po": makePo([
        { id: "union_a", msgstr: "Hallo A", origin: "src/entry.ts:3" },
        { id: "union_b", msgstr: "", origin: "src/entry.ts:4" },
      ]),
    })
    tempDirs.push(unionRoot)

    const unionConfig = makeTestConfig(unionRoot, {
      sourceLocale: "",
      locales: ["fr", "de"],
    })
    const unionDe = await new ChunkCatalogCompiler({
      linguiConfig: unionConfig,
    }).getChunkTranslations("de", ["union_a", "union_b"])
    expect(unionDe.messages.union_a).toBe("Hallo A")
    expect(unionDe.messages.union_b).toBe("union_b")
    expect(unionDe.missing.map((m) => m.id)).toEqual(["union_b"])

    await expect(
      new ChunkCatalogCompiler({
        linguiConfig: unionConfig,
        failOnMissing: true,
      }).compileChunkCatalog("de", ["union_a", "union_b"]),
    ).rejects.toThrow(/failOnMissing=true/)

    const { outDir, api } = await buildFixture({ root: unionRoot })
    const [entryFile] = [...api.getMessageCatalogs().keys()]
    const entryMod = (await import(
      pathToFileURL(path.join(outDir, entryFile!)).href
    )) as { getA: () => string; getB: () => string }

    const handle = registerChunkI18n(globalI18n, { initialLocale: "fr" })
    expect(entryMod.getA()).toBe("Bonjour A")
    expect(entryMod.getB()).toBe("Bonjour B")

    await handle.activateLocale("ja-JP")
    expect(entryMod.getA()).toBe("Bonjour A")
    expect(entryMod.getB()).toBe("Bonjour B")

    await handle.activateLocale("de")
    expect(entryMod.getA()).toBe("Hallo A")
    expect(entryMod.getB()).toBe("union_b")
    handle.dispose()
  })

  it("handles prototype-key locales and message IDs safely without Object.prototype pollution", async () => {
    const root = createTempProject({
      "locales/en/messages.json": `{
        "constructor": { "translation": "Constructor EN", "origin": [["src/entry.ts", 3]] },
        "toString": { "translation": "ToString EN", "origin": [["src/entry.ts", 4]] },
        "__proto__": { "translation": "Proto EN", "origin": [["src/entry.ts", 5]] }
      }`,
      "locales/constructor/messages.json": `{
        "constructor": { "translation": "Constructor Locale Value", "origin": [["src/entry.ts", 3]] }
      }`,
      "locales/toString/messages.json": `{
        "toString": { "translation": "ToString Locale Value", "origin": [["src/entry.ts", 4]] }
      }`,
    })
    tempDirs.push(root)

    const compiler = new ChunkCatalogCompiler({
      linguiConfig: makeTestConfig(root, {
        locales: ["en", "constructor", "toString"],
        fallbackLocales: { constructor: "en", default: "en" },
        format: jsonFormatter({ origins: true }),
      }),
    })
    expect(await compiler.init()).toBe(true)

    const ctorTrans = await compiler.getChunkTranslations("constructor", [
      "constructor",
      "toString",
      "__proto__",
    ])
    expect(Object.getPrototypeOf(ctorTrans.messages)).toBeNull()
    expect(ctorTrans.messages.constructor).toBe("Constructor Locale Value")
    expect(ctorTrans.messages.toString).toBe("ToString EN")
    expect(ctorTrans.messages["__proto__"]).toBe("Proto EN")

    const valueOfTrans = await compiler.getChunkTranslations("valueOf", [
      "constructor",
      "toString",
      "__proto__",
    ])
    expect(valueOfTrans.messages.constructor).toBe("Constructor EN")
    expect(valueOfTrans.messages["__proto__"]).toBe("Proto EN")

    const compiledToString = await compiler.compileChunkCatalog("toString", [
      "constructor",
      "toString",
      "__proto__",
    ])
    expect(compiledToString).toContain("ToString Locale Value")
    expect(compiledToString).toContain('export const locale="toString";')

    // Runtime null-proto cloning with own "__proto__" key
    const runtimeI18n = setupI18n()
    const runtimeHandle = registerChunkI18n(runtimeI18n, {
      initialLocale: "en",
    })
    ;(globalThis as Record<string, any>).__linguiLoad(
      JSON.parse(
        '{"constructor":"Constructor Runtime","toString":"ToString Runtime","__proto__":"Proto Runtime"}',
      ),
      "en",
      "proto-chunk",
    )
    expect(runtimeI18n._("constructor")).toBe("Constructor Runtime")
    expect(runtimeI18n._("toString")).toBe("ToString Runtime")
    expect(runtimeI18n._("__proto__")).toBe("Proto Runtime")
    runtimeHandle.dispose()
    resetRuntimeGlobals()

    // Real dynamic-import build: unconfigured prototype-key locales fall back safely
    const safeRoot = createTempProject({
      "lingui.config.mjs": makeLinguiConfigJs({ locales: ["en"] }),
      "src/entry.ts": `
        import { t } from "@lingui/core/macro"
        export const getCtor = () => t({ id: "constructor", message: "Constructor EN" })
        export const getToStr = () => t({ id: "toString", message: "ToString EN" })
      `,
      "locales/en/messages.po": makePo([
        {
          id: "constructor",
          msgstr: "Constructor EN",
          origin: "src/entry.ts:3",
        },
        { id: "toString", msgstr: "ToString EN", origin: "src/entry.ts:4" },
      ]),
    })
    tempDirs.push(safeRoot)

    const { outDir, api } = await buildFixture({ root: safeRoot })
    const [entryFile] = [...api.getMessageCatalogs().keys()]
    const handle = registerChunkI18n(globalI18n, { initialLocale: "en" })
    const entryMod = (await import(
      pathToFileURL(path.join(outDir, entryFile!)).href
    )) as { getCtor: () => string; getToStr: () => string }

    for (const protoLocale of ["toString", "constructor", "__proto__"]) {
      await handle.activateLocale(protoLocale)
      expect(entryMod.getCtor()).toBe("Constructor EN")
      expect(entryMod.getToStr()).toBe("ToString EN")
    }
    expect(Object.prototype.hasOwnProperty.call({}, "polluted")).toBe(false)
    handle.dispose()

    // Explicit "__proto__" locale key serializes via JSON.parse() as an own property
    const protoPlugin = createChunkSplitPlugin({
      linguiConfig: makeTestConfig(safeRoot, { locales: ["en", "__proto__"] }),
      strategy: "dynamic-import",
    })
    ;(protoPlugin.configResolved as (c: ResolvedConfig) => void)({
      command: "build",
      root: safeRoot,
      build: {},
    } as unknown as ResolvedConfig)
    const chunkObj = {
      type: "chunk" as const,
      fileName: "assets/proto.js",
      name: "proto",
      moduleIds: [path.join(safeRoot, "src/entry.ts")],
      code: "export const x = 1;\n",
    }
    chunkObj.code = (await (
      protoPlugin.renderChunk as (
        code: string,
        chunk: unknown,
        opts: { format: string },
      ) => Promise<{ code: string } | null>
    ).call({}, chunkObj.code, chunkObj, { format: "es" }))!.code
    const emitted: { name?: string; source: string }[] = []
    await (
      protoPlugin.generateBundle as (
        opts: { format: string },
        bundle: Record<string, unknown>,
      ) => Promise<void>
    ).call(
      {
        warn: vi.fn(),
        emitFile: (f: { name?: string; source: string }) => {
          emitted.push(f)
          return String(emitted.length - 1)
        },
        getFileName: (ref: string) => `assets/${emitted[Number(ref)]!.name!}`,
      },
      { format: "es" },
      { [chunkObj.fileName]: chunkObj },
    )
    expect(chunkObj.code).toContain("JSON.parse(")
    expect(chunkObj.code).toContain('\\"__proto__\\"')
  })

  it("resolves BCP-47 locale fallback cascade in a real dynamic-import bundle without regional cache collisions", async () => {
    const po = (greeting: string) =>
      makePo([
        { id: "bcp_greeting", msgstr: greeting, origin: "src/entry.ts:3" },
      ])
    const root = createTempProject({
      "lingui.config.mjs": makeLinguiConfigJs({
        locales: ["en", "zh-Hant", "zh", "pt_BR", "fr-CA"],
      }),
      "src/entry.ts": `
        import { t } from "@lingui/core/macro"
        export const greet = () => t({ id: "bcp_greeting", message: "Hello EN" })
      `,
      "locales/en/messages.po": po("Hello EN"),
      "locales/zh-Hant/messages.po": po("你好 繁體"),
      "locales/zh/messages.po": po("你好 中文"),
      "locales/pt_BR/messages.po": po("Olá Brasil"),
      "locales/fr-CA/messages.po": po("Bonjour Canada"),
    })
    tempDirs.push(root)

    const { outDir, api } = await buildFixture({ root })
    const [entryFile] = [...api.getMessageCatalogs().keys()]
    const handle = registerChunkI18n(globalI18n, { initialLocale: "en-US" })
    const entryMod = (await import(
      pathToFileURL(path.join(outDir, entryFile!)).href
    )) as { greet: () => string }

    expect(globalI18n.locale).toBe("en-US")
    expect(entryMod.greet()).toBe("Hello EN")

    const cases: [string, string][] = [
      ["en-GB", "Hello EN"],
      ["zh-Hant-TW", "你好 繁體"],
      ["zh_Hant_TW", "你好 繁體"],
      ["zh-Hans-CN", "你好 中文"],
      ["pt-BR", "Olá Brasil"],
      ["fr_CA", "Bonjour Canada"],
      ["ja-JP", "Hello EN"],
    ]
    for (const [loc, expected] of cases) {
      await handle.activateLocale(loc)
      expect(globalI18n.locale).toBe(loc)
      expect(entryMod.greet()).toBe(expected)
    }
    handle.dispose()
  })

  it("gates non-ESM output formats, preserves ES catalogs across multi-output ['es', 'cjs'], skips groupChunk/augmentChunkHash on CJS, and warns in non-Vite environments", async () => {
    const po = (greeting: string) =>
      makePo([
        { id: "multi_fmt_hello", msgstr: greeting, origin: "src/entry.ts:3" },
      ])
    const root = createTempProject({
      "lingui.config.mjs": makeLinguiConfigJs({ locales: ["en", "es"] }),
      "src/entry.ts": `
        import { t } from "@lingui/core/macro"
        export const greet = () => t({ id: "multi_fmt_hello", message: "Hello Multi" })
      `,
      "locales/en/messages.po": po("Hello Multi"),
      "locales/es/messages.po": po("Hola Multi v1"),
    })
    tempDirs.push(root)

    // CJS-only build skips completely with a warning
    {
      const warnings: string[] = []
      const logger = createLogger("warn")
      logger.warn = (msg: string) => warnings.push(msg)
      const { outDir, api } = await buildFixture({
        root,
        outDir: "dist-cjs-only",
        customLogger: logger,
        lib: {
          entry: path.join(root, "src/entry.ts"),
          formats: ["cjs"],
          fileName: "lib",
        },
      })
      expect(
        warnings.some((w) => w.includes("non-ESM") && w.includes('"cjs"')),
      ).toBe(true)
      expect(api.getMessageCatalogs().size).toBe(0)
      const files = fs.readdirSync(outDir, { recursive: true }) as string[]
      expect(files.some((f) => f.includes("-messages"))).toBe(false)
      const cjsCode = fs.readFileSync(
        path.join(
          outDir,
          files.find((f) => f.endsWith(".cjs") || f.endsWith(".js"))!,
        ),
        "utf8",
      )
      expect(cjsCode).not.toContain("__linguiLoadChunk")
    }

    // Multi-format build.lib.formats: ["es", "cjs"] preserves ES getMessageCatalogs()
    for (const strategy of ["dynamic-import", "import-map"] as const) {
      const warnings: string[] = []
      const logger = createLogger("warn")
      logger.warn = (msg: string) => warnings.push(msg)
      const { outDir, api } = await buildFixture({
        root,
        strategy,
        outDir: `dist-lib-${strategy}`,
        customLogger: logger,
        lib: {
          entry: path.join(root, "src/entry.ts"),
          formats: ["es", "cjs"],
          fileName: "lib",
        },
      })
      expect(
        warnings.some((w) => w.includes("non-ESM") && w.includes('"cjs"')),
      ).toBe(true)
      expect(api.getMessageCatalogs().size).toBe(1)
      const [esFile, esMeta] = [...api.getMessageCatalogs().entries()][0]!
      expect(esFile).toMatch(/\.js$/)
      expect(Object.keys(esMeta.messageCatalogs).sort()).toEqual(["en", "es"])

      const files = fs.readdirSync(outDir, { recursive: true }) as string[]
      expect(files.filter((f) => f.includes("-messages"))).toHaveLength(2)
      const cjsCode = fs.readFileSync(
        path.join(
          outDir,
          files.find((f) => f.endsWith(".cjs"))!,
        ),
        "utf8",
      )
      expect(cjsCode).not.toContain("__linguiLoadChunk")
      expect(cjsCode).not.toContain("__lingui_chunk_catalog__")
      expect(cjsCode).not.toContain("@messages/")
    }

    // Hashed multi-output [es, cjs] with groupChunk: .po edit updates ES hash, CJS stays identical
    const buildMulti = async (outDirName: string) => {
      const seenGroupFiles: string[] = []
      const { outDir, api } = await buildFixture({
        root,
        outDir: outDirName,
        splitOpts: {
          groupChunk(chunk) {
            seenGroupFiles.push(chunk.fileName)
            return "shared"
          },
        },
        output: [
          { format: "es", entryFileNames: "es-[name]-[hash].js" },
          { format: "cjs", entryFileNames: "cjs-[name]-[hash].cjs" },
        ],
      })
      const files = fs.readdirSync(outDir)
      const esFile = files.find(
        (f) => f.startsWith("es-") && f.endsWith(".js"),
      )!
      const cjsFile = files.find(
        (f) => f.startsWith("cjs-") && f.endsWith(".cjs"),
      )!
      expect(seenGroupFiles.some((f) => f.endsWith(".cjs"))).toBe(false)
      expect(api.getMessageCatalogs().has(esFile)).toBe(true)
      return { esFile, cjsFile }
    }
    const multiV1 = await buildMulti("dist-multi-v1")
    fs.writeFileSync(
      path.join(root, "locales/es/messages.po"),
      po("Hola Multi v2 actualizado"),
      "utf8",
    )
    const multiV2 = await buildMulti("dist-multi-v2")
    expect(multiV2.esFile).not.toBe(multiV1.esFile)
    expect(multiV2.cjsFile).toBe(multiV1.cjsFile)

    // Non-Vite Rolldown environment warns once and skips
    const standalone = createChunkSplitPlugin({
      cwd: root,
      configPath: path.join(root, "lingui.config.mjs"),
    })
    const nonViteWarn = vi.fn()
    const nonViteEmit = vi.fn()
    const nonViteCtx = {
      meta: { rolldownVersion: "1.2.15", rollupVersion: "4.0.0" },
      warn: nonViteWarn,
      emitFile: nonViteEmit,
    }
    await (standalone.buildStart as () => Promise<void>).call(nonViteCtx)
    const renderRes = await (
      standalone.renderChunk as (
        code: string,
        chunk: unknown,
        opts: { format: string },
      ) => Promise<unknown>
    ).call(
      nonViteCtx,
      "export const x = 1;",
      { fileName: "entry.js", name: "entry", moduleIds: [] },
      { format: "es" },
    )
    await (
      standalone.generateBundle as (
        opts: { format: string },
        bundle: Record<string, unknown>,
      ) => Promise<void>
    ).call(nonViteCtx, { format: "es" }, {})
    expect(nonViteWarn).toHaveBeenCalledOnce()
    expect(nonViteWarn.mock.calls[0]![0]).toContain("Non-Vite")
    expect(renderRes).toBeNull()
    expect(nonViteEmit).not.toHaveBeenCalled()
  })

  it("isolates zero-message vendor chunk hashes from .po edits when origins: false", async () => {
    const po = (text: string) => makePo([{ id: "only_in_entry", msgstr: text }])
    const root = createTempProject({
      "lingui.config.mjs": makeLinguiConfigJs({ locales: ["en", "es"] }),
      "src/entry.ts": `
        import { t } from "@lingui/core/macro"
        export const greet = () => t({ id: "only_in_entry", message: "Entry Hello" })
        export const loadVendor = () => import("./vendor")
      `,
      "src/vendor.ts": `export const add = (a: number, b: number) => a + b`,
      "locales/en/messages.po": po("Entry Hello"),
      "locales/es/messages.po": po("Hola v1"),
    })
    tempDirs.push(root)

    const compiler = new ChunkCatalogCompiler({
      linguiConfig: makeTestConfig(root, {
        format: formatter({ origins: false }),
      }),
    })
    await compiler.preloadMessageDigests(["en", "es"], false)
    expect(compiler.hasOriginMetadata).toBe(false)
    expect(
      compiler.getMessageIdsForModules([path.join(root, "src/vendor.ts")]).size,
    ).toBe(0)

    const runBuild = async (outDirName: string) => {
      const { outDir } = await buildFixture({
        root,
        outDir: outDirName,
        manifest: true,
        useLinguiSplitOption: true,
      })
      const entries = Object.values(readManifest(outDir))
      return {
        entryFile: entries.find((m) => m.isEntry)!.file,
        vendorFile: entries.find((m) => m.file.includes("vendor"))!.file,
      }
    }
    const v1 = await runBuild("dist-v1")
    fs.writeFileSync(
      path.join(root, "locales/es/messages.po"),
      po("Hola v2 modificado"),
      "utf8",
    )
    const v2 = await runBuild("dist-v2")
    expect(v2.entryFile).not.toBe(v1.entryFile)
    expect(v2.vendorFile).toBe(v1.vendorFile)
  })

  it("streams compact per-message digests in preloadMessageDigests with bounded O(1) locale cache", async () => {
    const po = (m1: string, m2: string) =>
      makePo([
        { id: "msg_1", msgstr: m1, origin: "src/entry.ts:1" },
        { id: "msg_2", msgstr: m2, origin: "src/entry.ts:2" },
      ])
    const locales = ["en", "es", "fr", "de", "it", "pt"]
    const root = createTempProject({
      "locales/en/messages.po": po("One EN", "Two EN"),
      "locales/es/messages.po": po("Uno ES", "Dos ES"),
      "locales/fr/messages.po": po("Un FR", "Deux FR"),
      "locales/de/messages.po": po("Eins DE", "Zwei DE"),
      "locales/it/messages.po": po("Uno IT", "Due IT"),
      "locales/pt/messages.po": po("Um PT", "Dois PT"),
    })
    tempDirs.push(root)

    const compiler = new ChunkCatalogCompiler({
      linguiConfig: makeTestConfig(root, {
        locales,
        fallbackLocales: { pt: "es" },
      }),
    })
    await compiler.preloadMessageDigests(locales, false)
    expect(compiler.cachedLocaleCount).toBeLessThanOrEqual(2)

    const h1v1 = compiler.computeMessageIdsHash(locales, ["msg_1"])
    const h2v1 = compiler.computeMessageIdsHash(locales, ["msg_2"])

    fs.writeFileSync(
      path.join(root, "locales/it/messages.po"),
      po("Uno IT v2", "Due IT"),
      "utf8",
    )
    compiler.invalidate()
    await compiler.preloadMessageDigests(locales, false)

    expect(compiler.cachedLocaleCount).toBeLessThanOrEqual(2)
    expect(compiler.computeMessageIdsHash(locales, ["msg_1"])).not.toBe(h1v1)
    expect(compiler.computeMessageIdsHash(locales, ["msg_2"])).toBe(h2v1)
  })

  it("supports groupChunk merging, custom [group] formats, $-sign chunk names, validation, determinism, and augmentChunkHash group coverage", async () => {
    const esPo = (checkoutBText: string) =>
      makePo([
        {
          id: "checkout_a",
          msgstr: "Dirección de Envío",
          origin: "src/checkout/stepA.ts:3",
        },
        {
          id: "checkout_b",
          msgstr: checkoutBText,
          origin: "src/checkout/stepB.ts:3",
        },
        {
          id: "settings_title",
          msgstr: "Configuración de Cuenta",
          origin: "src/settings/index.ts:3",
        },
      ])

    const root = createTempProject({
      "lingui.config.mjs": makeLinguiConfigJs({ locales: ["en", "es"] }),
      "src/entry.ts": `
        export const loadCheckoutA = () => import("./checkout/stepA")
        export const loadCheckoutB = () => import("./checkout/stepB")
        export const loadSettings = () => import("./settings/index")
        export const loadPure = () => import("./pure")
      `,
      "src/checkout/stepA.ts": `
        import { t } from "@lingui/core/macro"
        export const renderStepA = () => t({ id: "checkout_a", message: "Shipping Address" })
      `,
      "src/checkout/stepB.ts": `
        import { t } from "@lingui/core/macro"
        export const renderStepB = () => t({ id: "checkout_b", message: "Payment Method" })
      `,
      "src/settings/index.ts": `
        import { t } from "@lingui/core/macro"
        export const renderSettings = () => t({ id: "settings_title", message: "Account Settings" })
      `,
      "src/pure.ts": `export const pureValue = 42`,
      "locales/en/messages.po": makePo([
        {
          id: "checkout_a",
          msgstr: "Shipping Address",
          origin: "src/checkout/stepA.ts:3",
        },
        {
          id: "checkout_b",
          msgstr: "Payment Method",
          origin: "src/checkout/stepB.ts:3",
        },
        {
          id: "settings_title",
          msgstr: "Account Settings",
          origin: "src/settings/index.ts:3",
        },
      ]),
      "locales/es/messages.po": esPo("Método de Pago"),
    })
    tempDirs.push(root)

    const checkoutGroup = (chunk: ChunkGroupContext) =>
      chunk.localizedModuleIds.some((m) => m.startsWith("src/checkout/"))
        ? "checkout"
        : null

    // import-map mode: shared catalog, zero proxy JS chunks, manifest parity
    {
      const seenContexts: ChunkGroupContext[] = []
      const { outDir, api } = await buildFixture({
        root,
        strategy: "import-map",
        outDir: "dist-import-map",
        manifest: true,
        splitOpts: {
          groupChunk(chunk) {
            seenContexts.push(chunk)
            return checkoutGroup(chunk)
          },
        },
      })

      expect(seenContexts.some((c) => c.name.includes("pure"))).toBe(false)
      const stepACtx = seenContexts.find((c) =>
        c.localizedModuleIds.includes("src/checkout/stepA.ts"),
      )!
      expect(stepACtx.isDynamicEntry).toBe(true)
      expect(stepACtx.facadeModuleId).toBe("src/checkout/stepA.ts")
      expect(stepACtx.moduleIds.length).toBeGreaterThan(0)

      const catalogs = api.getMessageCatalogs()
      expect(catalogs.size).toBe(3)
      const files = [...catalogs.keys()]
      const fileA = files.find((f) => f.includes("stepA"))!
      const fileB = files.find((f) => f.includes("stepB"))!
      const fileSettings = files.find(
        (f) => !f.includes("stepA") && !f.includes("stepB"),
      )!

      const metaA = catalogs.get(fileA)!
      const metaB = catalogs.get(fileB)!
      const metaSettings = catalogs.get(fileSettings)!
      expect(metaA.messageVirtualImport).toBe("@messages/groups/checkout.js")
      expect(metaB.messageVirtualImport).toBe("@messages/groups/checkout.js")
      expect(metaA.messageCatalogs).toEqual(metaB.messageCatalogs)
      expect(metaSettings.messageVirtualImport).toBe(
        `@messages/${fileSettings}`,
      )

      const enGroup = fs.readFileSync(
        path.join(outDir, metaA.messageCatalogs.en!),
        "utf8",
      )
      expect(enGroup).toContain("Shipping Address")
      expect(enGroup).toContain("Payment Method")
      expect(enGroup).not.toContain("Account Settings")

      // Zero proxy JS chunks: strictly the 5 real chunks (entry, stepA, stepB, settings, pure)
      expect(
        fs
          .readdirSync(path.join(outDir, "assets"))
          .filter((f) => f.endsWith(".js")),
      ).toHaveLength(5)
      for (const f of [fileA, fileB]) {
        expect(fs.readFileSync(path.join(outDir, f), "utf8")).toContain(
          'import { messages as __lingui_chunk_messages__ } from "@messages/groups/checkout.js";',
        )
      }

      const manifest = Object.values(readManifest(outDir))
      expect(manifest.find((m) => m.file === fileA)!.messageCatalogs).toEqual(
        metaA.messageCatalogs,
      )
      expect(manifest.find((m) => m.file === fileB)!.messageVirtualImport).toBe(
        "@messages/groups/checkout.js",
      )
    }

    // dynamic-import mode: shared runtime fetch ("group:checkout") & hot-switch
    {
      const { outDir, api } = await buildFixture({
        root,
        strategy: "dynamic-import",
        outDir: "dist-dynamic",
        manifest: true,
        splitOpts: { groupChunk: checkoutGroup },
      })
      const catalogs = api.getMessageCatalogs()
      const fileA = [...catalogs.keys()].find((f) => f.includes("stepA"))!
      const fileB = [...catalogs.keys()].find((f) => f.includes("stepB"))!
      expect(catalogs.get(fileA)!.messageVirtualImport).toBe("group:checkout")
      expect(catalogs.get(fileB)!.messageVirtualImport).toBe("group:checkout")
      expect(catalogs.get(fileA)!.messageCatalogs).toEqual(
        catalogs.get(fileB)!.messageCatalogs,
      )

      const entryFile = Object.values(readManifest(outDir)).find(
        (m) => m.isEntry,
      )!.file
      const handle = registerChunkI18n(globalI18n, { initialLocale: "en" })
      const entryMod = (await import(
        pathToFileURL(path.join(outDir, entryFile)).href
      )) as {
        loadCheckoutA: () => Promise<{ renderStepA: () => string }>
        loadCheckoutB: () => Promise<{ renderStepB: () => string }>
        loadSettings: () => Promise<{ renderSettings: () => string }>
      }
      const modA = await entryMod.loadCheckoutA()
      const modB = await entryMod.loadCheckoutB()
      const g = globalThis as Record<string, any>
      expect([...g.__linguiLoadedChunks]).toEqual(["group:checkout"])
      expect(Object.keys(g.__linguiChunkLoads)).toEqual(["group:checkout\0en"])
      expect(modA.renderStepA()).toBe("Shipping Address")
      expect(modB.renderStepB()).toBe("Payment Method")

      const modSettings = await entryMod.loadSettings()
      expect(modSettings.renderSettings()).toBe("Account Settings")

      await handle.activateLocale("es")
      expect(modA.renderStepA()).toBe("Dirección de Envío")
      expect(modB.renderStepB()).toBe("Método de Pago")
      expect(modSettings.renderSettings()).toBe("Configuración de Cuenta")
      handle.dispose()
      resetRuntimeGlobals()
    }

    // virtual-path default, custom [group] formats, and $-sign chunk filenames
    {
      const linguiConfig = makeTestConfig(root, { locales: ["en"] })
      const vpPlugin = createChunkSplitPlugin({
        linguiConfig,
        strategy: "virtual-path",
        groupChunk: (c) => (c.name === "stepA" ? "checkout" : undefined),
      })
      ;(vpPlugin.configResolved as (c: ResolvedConfig) => void)({
        command: "build",
        root,
        build: {},
      } as unknown as ResolvedConfig)
      const vpRes = await (
        vpPlugin.renderChunk as (
          code: string,
          chunk: unknown,
          opts: { format: string },
        ) => Promise<{ code: string } | null>
      ).call(
        {},
        "export const a = 1;\n",
        {
          fileName: "assets/stepA-1234.js",
          name: "stepA",
          moduleIds: [path.join(root, "src/checkout/stepA.ts")],
        },
        { format: "es" },
      )
      expect(vpRes!.code).toContain(
        'import { messages as __lingui_chunk_messages__ } from "/__i18n/catalogs/groups/checkout.js";',
      )

      const customPlugin = createChunkSplitPlugin({
        linguiConfig,
        strategy: "import-map",
        importPathFormat: "@i18n/[group].js",
        outputFormat: "catalogs/[locale]/[group].[hash].js",
        groupChunk: (c) =>
          c.name === "stepA" ? "features/checkout" : undefined,
      })
      ;(customPlugin.configResolved as (c: ResolvedConfig) => void)({
        command: "build",
        root,
        build: {},
      } as unknown as ResolvedConfig)
      const render = customPlugin.renderChunk as (
        code: string,
        chunk: unknown,
        opts: { format: string },
      ) => Promise<{ code: string } | null>

      const groupedChunk = {
        type: "chunk" as const,
        fileName: "assets/stepA-1234.js",
        name: "stepA",
        moduleIds: [path.join(root, "src/checkout/stepA.ts")],
        code: "export const a = 1;\n",
      }
      const dollarChunk = {
        type: "chunk" as const,
        fileName: "assets/$id-abc123.js",
        name: "$id",
        moduleIds: [path.join(root, "src/settings/index.ts")],
        code: "export const s = 1;\n",
      }
      groupedChunk.code = (await render.call(
        {},
        groupedChunk.code,
        groupedChunk,
        { format: "es" },
      ))!.code
      dollarChunk.code = (await render.call({}, dollarChunk.code, dollarChunk, {
        format: "es",
      }))!.code
      expect(groupedChunk.code).toContain(
        'import { messages as __lingui_chunk_messages__ } from "@i18n/features/checkout.js";',
      )
      expect(dollarChunk.code).toContain(
        'import { messages as __lingui_chunk_messages__ } from "@i18n/assets/$id-abc123.js";',
      )

      const emitted: { fileName?: string; source: string }[] = []
      await (
        customPlugin.generateBundle as (
          opts: { format: string },
          bundle: Record<string, unknown>,
        ) => Promise<void>
      ).call(
        {
          warn: vi.fn(),
          emitFile: (f: { fileName?: string; source: string }) => {
            emitted.push(f)
            return String(emitted.length - 1)
          },
          getFileName: (ref: string) => emitted[Number(ref)]!.fileName!,
        },
        { format: "es" },
        {
          [groupedChunk.fileName]: groupedChunk,
          [dollarChunk.fileName]: dollarChunk,
        },
      )
      expect(emitted[0]!.fileName).toMatch(
        /^catalogs\/en\/features\/checkout\.[A-Za-z0-9_-]{8}\.js$/,
      )
      expect(emitted[1]!.fileName).toMatch(
        /^catalogs\/en\/_id\.[A-Za-z0-9_-]{8}\.js$/,
      )
    }

    // Group name validation & non-string error
    {
      const linguiConfig = makeTestConfig(root)
      const invalidNames = [
        "../escape",
        "a/../b",
        "/leading",
        "trailing/",
        "a\\b",
        "foo bar",
        "foo\0bar",
        "",
        ".",
        "..",
        "a//b",
        ".hidden",
      ]
      for (const invalidName of invalidNames) {
        const plugin = createChunkSplitPlugin({
          linguiConfig,
          strategy: "import-map",
          groupChunk: () => invalidName,
        })
        ;(plugin.configResolved as (c: ResolvedConfig) => void)({
          command: "build",
          root,
          build: {},
        } as unknown as ResolvedConfig)
        await expect(
          (
            plugin.renderChunk as (
              code: string,
              chunk: unknown,
              opts: { format: string },
            ) => Promise<unknown>
          ).call(
            {},
            "export const a = 1;\n",
            {
              fileName: "assets/stepA.js",
              name: "stepA",
              moduleIds: [path.join(root, "src/checkout/stepA.ts")],
            },
            { format: "es" },
          ),
        ).rejects.toThrow(/Invalid groupChunk name/)
      }

      const nonStrPlugin = createChunkSplitPlugin({
        linguiConfig,
        strategy: "import-map",
        groupChunk: () => 123 as unknown as string,
      })
      ;(nonStrPlugin.configResolved as (c: ResolvedConfig) => void)({
        command: "build",
        root,
        build: {},
      } as unknown as ResolvedConfig)
      await expect(
        (
          nonStrPlugin.renderChunk as (
            code: string,
            chunk: unknown,
            opts: { format: string },
          ) => Promise<unknown>
        ).call(
          {},
          "export const a = 1;\n",
          {
            fileName: "assets/stepA.js",
            name: "stepA",
            moduleIds: [path.join(root, "src/checkout/stepA.ts")],
          },
          { format: "es" },
        ),
      ).rejects.toThrow(/must return a string, null, or undefined/)
    }

    // Determinism enforcement across renderChunk vs generateBundle
    for (const secondReturn of ["group-b", null] as const) {
      const counts = new Map<string, number>()
      await expect(
        buildFixture({
          root,
          strategy: "import-map",
          outDir: `dist-nondet-${String(secondReturn)}`,
          useLinguiSplitOption: true,
          splitOpts: {
            groupChunk(chunk) {
              const key = chunk.localizedModuleIds.join(",")
              const next = (counts.get(key) ?? 0) + 1
              counts.set(key, next)
              return next === 1 ? "group-a" : secondReturn
            },
          },
        }),
      ).rejects.toThrow(/Non-deterministic groupChunk result/)
    }

    // augmentChunkHash group coverage: editing stepB busts stepA & stepB, leaves settings stable
    const buildGroupedHash = async (outDirName: string) => {
      const { api } = await buildFixture({
        root,
        outDir: outDirName,
        splitOpts: { groupChunk: checkoutGroup },
      })
      const files = [...api.getMessageCatalogs().keys()]
      return {
        checkoutA: files.find((f) => f.includes("stepA"))!,
        checkoutB: files.find((f) => f.includes("stepB"))!,
        settings: files.find(
          (f) => !f.includes("stepA") && !f.includes("stepB"),
        )!,
      }
    }
    const groupedV1 = await buildGroupedHash("dist-group-hash-v1")
    fs.writeFileSync(
      path.join(root, "locales/es/messages.po"),
      esPo("Método de Pago v2 cambiado"),
      "utf8",
    )
    const groupedV2 = await buildGroupedHash("dist-group-hash-v2")
    expect(groupedV2.checkoutB).not.toBe(groupedV1.checkoutB)
    expect(groupedV2.checkoutA).not.toBe(groupedV1.checkoutA)
    expect(groupedV2.settings).toBe(groupedV1.settings)
  })

  it("prevents stale cache poisoning when invalidate() runs while init() or getLocaleCatalog() is in-flight", async () => {
    const po = (text: string) =>
      makePo([{ id: "race_msg", msgstr: text, origin: "src/entry.ts:1" }])
    const root = createTempProject({
      "locales/en/messages.po": po("English v1"),
      "locales/es/messages.po": po("Spanish v1"),
    })
    tempDirs.push(root)

    const basePoFormatter = formatter({ origins: true })
    let pauseTarget: "en" | "es" | null = "en"
    let signalPaused!: () => void
    let pausedPromise = new Promise<void>((r) => {
      signalPaused = r
    })
    let releaseRead!: () => void
    let gatePromise = new Promise<void>((r) => {
      releaseRead = r
    })

    const deferringFormatter: CatalogFormatter = {
      catalogExtension: basePoFormatter.catalogExtension,
      templateExtension: basePoFormatter.templateExtension,
      serialize: basePoFormatter.serialize,
      parse(content, ctx) {
        const parsed = basePoFormatter.parse(content, ctx)
        if (pauseTarget && ctx.locale === pauseTarget) {
          pauseTarget = null
          signalPaused()
          return gatePromise.then(() => parsed) as unknown as ReturnType<
            CatalogFormatter["parse"]
          >
        }
        return parsed
      },
    }

    const compiler = new ChunkCatalogCompiler({
      linguiConfig: makeTestConfig(root, { format: deferringFormatter }),
    })

    // Overlapping invalidate() while init() is reading `en`
    const initPromise = compiler.init()
    await pausedPromise
    fs.writeFileSync(
      path.join(root, "locales/en/messages.po"),
      po("English v2"),
      "utf8",
    )
    compiler.invalidate()
    releaseRead()
    expect(await initPromise).toBe(true)
    expect(
      (await compiler.getChunkTranslations("en", ["race_msg"])).messages
        .race_msg,
    ).toBe("English v2")

    // Overlapping invalidate() while getLocaleCatalog("es") is reading `es`
    pauseTarget = "es"
    pausedPromise = new Promise<void>((r) => {
      signalPaused = r
    })
    gatePromise = new Promise<void>((r) => {
      releaseRead = r
    })
    const esPromise = compiler.getLocaleCatalog("es")
    await pausedPromise
    fs.writeFileSync(
      path.join(root, "locales/es/messages.po"),
      po("Spanish v2"),
      "utf8",
    )
    compiler.invalidate()
    releaseRead()
    expect((await esPromise).race_msg?.translation).toBe("Spanish v2")
    expect((await compiler.getLocaleCatalog("es")).race_msg?.translation).toBe(
      "Spanish v2",
    )
  })

  it("deduplicates and filters empty entries from explicit options.locales", async () => {
    const po = (text: string) =>
      makePo([{ id: "dedupe_hello", msgstr: text, origin: "src/entry.ts:3" }])
    const root = createTempProject({
      "lingui.config.mjs": makeLinguiConfigJs({ locales: ["en", "es", "fr"] }),
      "src/entry.ts": `
        import { t } from "@lingui/core/macro"
        export const greet = () => t({ id: "dedupe_hello", message: "Hello" })
      `,
      "locales/en/messages.po": po("Hello"),
      "locales/es/messages.po": po("Hola"),
      "locales/fr/messages.po": po("Bonjour"),
    })
    tempDirs.push(root)

    const compiler = new ChunkCatalogCompiler({
      linguiConfig: makeTestConfig(root, { locales: ["en", "es", "fr"] }),
      locales: ["en", "", "en", "es"],
    })
    expect(compiler.availableLocales).toEqual(["en", "es"])
    expect(await compiler.init()).toBe(true)
    expect(compiler.availableLocales).toEqual(["en", "es"])

    for (const strategy of ["import-map", "dynamic-import"] as const) {
      const { outDir, api } = await buildFixture({
        root,
        strategy,
        outDir: `dist-dedupe-${strategy}`,
        splitOpts: { locales: ["en", "", "en", "es"] },
      })
      const [, meta] = [...api.getMessageCatalogs().entries()][0]!
      expect(Object.keys(meta.messageCatalogs)).toEqual(["en", "es"])
      const emittedCatalogs = (
        fs.readdirSync(outDir, { recursive: true }) as string[]
      ).filter((f) => f.includes("-messages"))
      expect(emittedCatalogs).toHaveLength(2)
    }
  })

  describe("import-map server fallback locale", () => {
    async function buildResolvedChunk(servedLocale: "en" | "es") {
      const root = createTempProject({
        "lingui.config.mjs": makeLinguiConfigJs({ locales: ["en", "es"] }),
        "src/entry.ts": `
          import { t } from "@lingui/core/macro"
          export const greet = () => t({ id: "fallback_greet", message: "Hello World" })
        `,
        "locales/en/messages.po": makePo([
          {
            id: "fallback_greet",
            msgstr: "Hello World",
            origin: "src/entry.ts:3",
          },
        ]),
        "locales/es/messages.po": makePo([
          {
            id: "fallback_greet",
            msgstr: "Hola Mundo",
            origin: "src/entry.ts:3",
          },
        ]),
      })
      tempDirs.push(root)

      const { outDir, api } = await buildFixture({
        root,
        strategy: "import-map",
      })
      const [entryFile, meta] = [...api.getMessageCatalogs().entries()][0]!
      const catalogUrl = pathToFileURL(
        path.join(outDir, meta.messageCatalogs[servedLocale]!),
      ).href
      const resolvedFile = path.join(outDir, `entry-${servedLocale}.mjs`)
      fs.writeFileSync(
        resolvedFile,
        fs
          .readFileSync(path.join(outDir, entryFile), "utf8")
          .replace(
            JSON.stringify(meta.messageVirtualImport),
            JSON.stringify(catalogUrl),
          ),
        "utf8",
      )
      return pathToFileURL(resolvedFile).href
    }

    it("loads a fallback catalog into registerChunkI18n's active initialLocale", async () => {
      const chunkUrl = await buildResolvedChunk("en")
      const entryMod = (await import(chunkUrl)) as { greet: () => string }
      const handle = registerChunkI18n(globalI18n, { initialLocale: "en-US" })
      expect(entryMod.greet()).toBe("Hello World")
      handle.dispose()
    })

    it("leaves locale undefined for custom __linguiLoad hooks so they default to i18n.locale", async () => {
      const chunkUrl = await buildResolvedChunk("en")
      const customI18n = setupI18n({
        locale: "en-US",
        messages: { "en-US": {} },
      })
      let receivedLocale: string | undefined = "sentinel"
      ;(globalThis as Record<string, any>).__linguiLoad = (
        messages: Record<string, any>,
        locale = customI18n.locale,
      ) => {
        receivedLocale = locale
        customI18n.load(locale, messages)
      }

      await import(chunkUrl)
      expect(receivedLocale).toBe("en-US")
      expect(customI18n._("fallback_greet")).toBe("Hello World")
    })

    it("falls back to document.documentElement.lang when initialLocale is omitted", async () => {
      const chunkUrl = await buildResolvedChunk("es")
      const g = globalThis as Record<string, any>
      const prevDoc = g.document
      g.document = { documentElement: { lang: "es-AR" } }
      try {
        await import(chunkUrl)
        const docI18n = setupI18n()
        const handle = registerChunkI18n(docI18n)
        docI18n.activate("es-AR")
        expect(docI18n._("fallback_greet")).toBe("Hola Mundo")
        handle.dispose()
      } finally {
        if (prevDoc === undefined) {
          delete g.document
        } else {
          g.document = prevDoc
        }
      }
    })
  })

  describe("monorepo sub-app root resolution", () => {
    function createMonorepoFixture() {
      const monorepoRoot = createTempProject({
        "lingui.config.mjs": makeLinguiConfigJs({ locales: ["en", "es"] }),
        "packages/shared/banner.ts": `
          import { t } from "@lingui/core/macro"
          export const renderBanner = () => t({ id: "mono_banner", message: "Shared Banner" })
        `,
        "apps/web/src/entry.ts": `
          import { t } from "@lingui/core/macro"
          import { renderBanner } from "../../../packages/shared/banner"
          export const renderEntry = () =>
            t({ id: "mono_entry", message: "App Entry" }) + " | " + renderBanner()
          export const loadLazy = () => import("./lazy")
        `,
        "apps/web/src/lazy.ts": `
          import { t } from "@lingui/core/macro"
          export const renderLazy = () => t({ id: "mono_lazy", message: "Lazy Route" })
        `,
        "locales/en/messages.po": makePo([
          {
            id: "mono_banner",
            msgstr: "Shared Banner",
            origin: "packages/shared/banner.ts:3",
          },
          {
            id: "mono_entry",
            msgstr: "App Entry",
            origin: "apps/web/src/entry.ts:4",
          },
          {
            id: "mono_lazy",
            msgstr: "Lazy Route",
            origin: "apps/web/src/lazy.ts:3",
          },
        ]),
        "locales/es/messages.po": makePo([
          {
            id: "mono_banner",
            msgstr: "Banner Compartido",
            origin: "packages/shared/banner.ts:3",
          },
          {
            id: "mono_entry",
            msgstr: "Entrada App",
            origin: "apps/web/src/entry.ts:4",
          },
          {
            id: "mono_lazy",
            msgstr: "Ruta Perezosa",
            origin: "apps/web/src/lazy.ts:3",
          },
        ]),
      })
      tempDirs.push(monorepoRoot)
      return path.join(monorepoRoot, "apps/web")
    }

    async function buildSubApp(appRoot: string, plugins: any[]) {
      const outDir = path.join(appRoot, "dist")
      await build({
        root: appRoot,
        configFile: false,
        logLevel: "silent",
        plugins,
        build: {
          outDir,
          manifest: true,
          rolldownOptions: {
            input: path.join(appRoot, "src/entry.ts"),
            external: ["@lingui/core"],
            preserveEntrySignatures: "exports-only",
          },
        },
      })
      return outDir
    }

    it("matches root PO origins and normalizes facadeModuleId relative to linguiConfig.rootDir", async () => {
      const appRoot = createMonorepoFixture()
      const seenContexts: ChunkGroupContext[] = []
      const plugins = lingui({
        cwd: appRoot,
        macroTransform: true,
        splitByChunk: {
          strategy: "import-map",
          groupChunk(chunk) {
            seenContexts.push(chunk)
            return chunk.facadeModuleId?.startsWith("apps/web/src/lazy")
              ? "lazy-route"
              : null
          },
        },
      })
      const outDir = await buildSubApp(appRoot, plugins)
      const chunkPlugin = plugins.find(
        (p) => p.name === "vite-plugin-lingui-chunk-split",
      )!
      const catalogs = (
        chunkPlugin.api as ChunkSplitPluginAPI
      ).getMessageCatalogs()
      expect(catalogs.size).toBe(2)

      expect(
        seenContexts.find((c) => c.facadeModuleId === "apps/web/src/entry.ts")
          ?.localizedModuleIds,
      ).toEqual(["apps/web/src/entry.ts", "packages/shared/banner.ts"])
      expect(
        seenContexts.find((c) => c.facadeModuleId === "apps/web/src/lazy.ts")
          ?.localizedModuleIds,
      ).toEqual(["apps/web/src/lazy.ts"])

      const entryMeta = [...catalogs.entries()].find(([f]) =>
        f.includes("entry"),
      )![1]
      const lazyMeta = [...catalogs.entries()].find(([f]) =>
        f.includes("lazy"),
      )![1]
      expect(lazyMeta.messageVirtualImport).toBe(
        "@messages/groups/lazy-route.js",
      )
      expect(
        fs.readFileSync(
          path.join(outDir, entryMeta.messageCatalogs.es!),
          "utf8",
        ),
      ).toContain("Banner Compartido")
      expect(
        fs.readFileSync(
          path.join(outDir, lazyMeta.messageCatalogs.es!),
          "utf8",
        ),
      ).toContain("Ruta Perezosa")
    })

    it("discovers linguiConfig.rootDir from Vite root when createChunkSplitPlugin omits cwd", async () => {
      const appRoot = createMonorepoFixture()
      const chunkPlugin = createChunkSplitPlugin({ strategy: "import-map" })
      await buildSubApp(appRoot, [
        ...lingui({ cwd: appRoot, macroTransform: true }),
        chunkPlugin,
      ])
      expect(
        (chunkPlugin.api as ChunkSplitPluginAPI).getMessageCatalogs().size,
      ).toBe(2)
    })
  })
})
