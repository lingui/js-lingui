import { getConfig, LinguiConfigNormalized } from "@lingui/conf"
import {
  createCompiledCatalog,
  getCatalogs,
  getCatalogForFile,
  getCatalogDependentFiles,
  createMissingErrorMessage,
  createCompilationErrorMessage,
  isFailOnMissingEnabled,
  getFailOnMissingBehavior,
  formatFailOnMissingOption,
} from "@lingui/cli/api"
import type { FailOnMissingOption } from "@lingui/cli/api"
import path from "path"
import type { Plugin } from "vite"
import { linguiTransformerBabelPreset } from "./linguiTransformerPreset"
import { buildMacroFilterRe } from "./buildMacroFilterRe"
import type { LinguiMacroOptions, TransformOptions } from "@lingui/native-tools"
import {
  createChunkSplitPlugin,
  createChunkSplitPluginInternal,
  type LinguiChunkSplitOptions,
  type ChunkSplitStrategy,
  type ChunkGroupContext,
  type ChunkMessageCatalogs,
  type ChunkSplitPluginAPI,
} from "./chunkSplitPlugin"

const fileRegex = /(\.po|\?lingui)$/

export type LinguiPluginOpts = {
  cwd?: string
  configPath?: string
  skipValidation?: boolean

  /**
   * If true would fail compilation on missing translations after fallbackLocales are applied
   **/
  failOnMissing?: FailOnMissingOption

  /**
   * If true would fail compilation on message compilation errors
   **/
  failOnCompileError?: boolean

  /**
   * Enable native macro transformation via `@lingui/native-tools`.
   * When enabled, you don't need `@rolldown/plugin-babel` or SWC pipeline for macro transformation.
   *
   * Native transform is up to 2.5x times faster than SWC + Plugin and 29x times faster than Babel.
   *
   * Will be a default option in the next major release
   *
   * Pass `true` to enable with default options, or an object to configure the transform.
   *
   * @default false
   **/
  macroTransform?:
    | boolean
    | Partial<{
        macro?: Partial<LinguiMacroOptions>
        parser: TransformOptions["parser"]
      }>

  /**
   * Opt-in automatic per-chunk catalog splitting.
   * Pass `true` for default options (`strategy: "dynamic-import"`) or a configuration object.
   */
  splitByChunk?: boolean | LinguiChunkSplitOptions
}

export function lingui({
  failOnMissing,
  failOnCompileError,
  macroTransform,
  splitByChunk,
  ...linguiConfigOpts
}: LinguiPluginOpts = {}): Plugin[] {
  let config: LinguiConfigNormalized

  // `getCatalogs()` globs the file system on every call (`{name}` catalogs and
  // `experimental.extractor.entries`), so it's resolved once and shared by all
  // catalog modules. Reset on `buildStart` and `watchChange`.
  let catalogs: ReturnType<typeof getCatalogs> | undefined

  let nativeTools: typeof import("@lingui/native-tools")

  const getOrLoadConfig = () => {
    if (!config) {
      config = getConfig(linguiConfigOpts)
    }
    return config
  }

  const getOrLoadCatalogs = () => {
    if (!catalogs) {
      const pending: ReturnType<typeof getCatalogs> = getCatalogs(config).catch(
        (error) => {
          // don't cache a failure, the next catalog module will retry
          if (catalogs === pending) {
            catalogs = undefined
          }
          throw error
        },
      )
      catalogs = pending
    }
    return catalogs
  }

  const resetCatalogs = () => {
    catalogs = undefined
  }

  const plugins: Plugin[] = [
    {
      name: "vite-plugin-lingui-get-config",
      enforce: "pre",

      configResolved: () => {
        getOrLoadConfig()
      },
    },
  ]

  if (macroTransform) {
    const earlyConfig = getOrLoadConfig()

    if (earlyConfig.macro?.jsxRuntime === "vue") {
      throw new Error(
        `[@lingui/vite-plugin] The native macro transform doesn't support macro.jsxRuntime: "vue" yet. ` +
          `Remove macroTransform from the plugin options and transform macros with @lingui/babel-plugin-lingui-macro instead. ` +
          `See https://lingui.dev/tutorials/vue#configure-vite`,
      )
    }

    const hasMacroRe = buildMacroFilterRe(earlyConfig)
    const transformOptions =
      typeof macroTransform === "object" ? macroTransform : undefined

    // Mirrors the approach used by rolldown plugins (e.g. @rolldown/plugin-emotion):
    // Vite provides `config.isProduction` via `configResolved`, while non-Vite
    // Rolldown-based tools (e.g. tsdown) don't have it, so fall back to NODE_ENV.
    let isDev = false

    plugins.push({
      name: "vite-plugin-lingui-macro-transform",
      enforce: "pre",
      configResolved(config) {
        isDev = !config.isProduction
      },
      outputOptions() {
        if ("viteVersion" in this.meta) return
        isDev = process.env.NODE_ENV === "development"
      },
      transform: {
        filter: {
          id: /\.(?:[jt]sx?|[cm][jt]s)(?:$|\?)/,
          code: hasMacroRe,
        },
        async handler(code, id) {
          if (!nativeTools) {
            nativeTools = await import("@lingui/native-tools")
          }

          const { transform, mapMacroOptions } = nativeTools

          // Vite ids can carry a query (e.g. React Router's `?__react-router-build-client-route`),
          // and the native parser picks TS/JSX syntax from the file extension, so strip it first.
          const filename = path.basename(id.replace(/\?.*$/, ""))

          const result = await transform(code, filename, {
            macro: {
              descriptorFields: isDev ? "all" : "id-only",
              ...mapMacroOptions(config, transformOptions?.macro),
            },
            parser: transformOptions?.parser,
          })

          return { code: result.code, map: result.map }
        },
      },
    })
  }

  plugins.push({
    name: "vite-plugin-lingui-load-catalog",
    buildStart: resetCatalogs,
    watchChange: resetCatalogs,
    transform: {
      filter: {
        id: fileRegex,
      },
      async handler(src, id) {
        // Additional check for backward compatibility, don't need for Rolldown powered Vite versions (8+)
        if (!fileRegex.test(id)) {
          return
        }

        id = id.split("?")[0]!

        const catalogRelativePath = path.relative(config.rootDir, id)

        let fileCatalog = getCatalogForFile(
          catalogRelativePath,
          await getOrLoadCatalogs(),
        )

        if (!fileCatalog) {
          // The catalog may have been created after the list was cached
          // without a `watchChange` reaching this plugin, so check a fresh list
          resetCatalogs()
          fileCatalog = getCatalogForFile(
            catalogRelativePath,
            await getOrLoadCatalogs(),
          )
        }

        if (!fileCatalog) {
          throw new Error(
            `Requested resource ${catalogRelativePath} is not matched to any of your catalogs paths specified in "lingui.config".

Resource: ${id}

Your catalogs:
${config.catalogs.map((c) => c.path).join("\n")}
Please check that catalogs.path is filled properly.\n`,
          )
        }

        const { locale, catalog } = fileCatalog

        const dependency = await getCatalogDependentFiles(catalog, locale)
        dependency.forEach((file) => this.addWatchFile(file))
        const missingBehavior = getFailOnMissingBehavior(failOnMissing)

        const { messages, missing: missingMessages } =
          await catalog.getTranslations(locale, {
            fallbackLocales: config.fallbackLocales,
            sourceLocale: config.sourceLocale,
            missingBehavior,
          })

        const pseudoLocaleConfig = config.pseudoLocale.find(
          (item) => item.locale === locale,
        )

        if (
          isFailOnMissingEnabled(failOnMissing) &&
          !pseudoLocaleConfig &&
          missingMessages.length > 0
        ) {
          const message = createMissingErrorMessage(
            locale,
            missingMessages,
            missingBehavior,
          )
          throw new Error(
            `${message}\nYou see this error because \`failOnMissing=${formatFailOnMissingOption(failOnMissing)}\` in Vite Plugin configuration.`,
          )
        }

        const { source: code, errors } = createCompiledCatalog(
          locale,
          messages,
          {
            namespace: "es",
            pseudoLocale: pseudoLocaleConfig?.locale,
            pseudoLocaleOptions: pseudoLocaleConfig?.options,
          },
        )

        if (errors.length) {
          const message = createCompilationErrorMessage(locale, errors)

          if (failOnCompileError) {
            throw new Error(
              message +
                `These errors fail build because \`failOnCompileError=true\` in Lingui Vite plugin configuration.`,
            )
          } else {
            this.warn(
              message +
                `You can fail the build on these errors by setting \`failOnCompileError=true\` in Lingui Vite Plugin configuration.`,
            )
          }
        }

        return {
          code,
          map: null, // provide source map if available
          // Vite 8+ (Rolldown) auto-detects module types by file extension.
          // Since .po files are transformed to JS, we must explicitly declare
          // the module type to avoid misinterpretation.
          moduleType: "js",
        }
      },
    },
  })

  if (splitByChunk) {
    const chunkOpts = typeof splitByChunk === "object" ? splitByChunk : {}
    plugins.push(
      createChunkSplitPluginInternal(
        {
          ...(linguiConfigOpts.cwd ? { cwd: linguiConfigOpts.cwd } : {}),
          ...(linguiConfigOpts.configPath
            ? { configPath: linguiConfigOpts.configPath }
            : {}),
          ...(linguiConfigOpts.skipValidation !== undefined
            ? { skipValidation: linguiConfigOpts.skipValidation }
            : {}),
          failOnCompileError,
          failOnMissing,
          ...chunkOpts,
        },
        () => config,
      ),
    )
  }

  return plugins
}

export default lingui
export { linguiTransformerBabelPreset, createChunkSplitPlugin }
export type {
  LinguiChunkSplitOptions,
  ChunkSplitStrategy,
  ChunkGroupContext,
  ChunkMessageCatalogs,
  ChunkSplitPluginAPI,
}
