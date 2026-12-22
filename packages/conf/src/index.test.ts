import path from "path"
import { getConfig } from "./getConfig"
import { makeConfig } from "./makeConfig"
import { mockConsole, getConsoleMockCalls } from "@lingui/test-utils"
import { defineConfig } from "./defineConfig"
import { LinguiConfig } from "./types"

describe("@lingui/conf", () => {
  describe("defineConfig", () => {
    it("Should simply return a passed config", () => {
      const config: LinguiConfig = { locales: ["en", "pl"], sourceLocale: "en" }

      expect(defineConfig(config)).toStrictEqual(config)
    })
  })

  it("should return default config", () => {
    mockConsole((console) => {
      const config = getConfig({
        cwd: path.resolve(import.meta.dirname, path.join("fixtures", "valid")),
      })
      expect(console.error).not.toBeCalled()
      expect(console.warn).not.toBeCalled()
      expect(config).toMatchSnapshot({
        resolvedConfigPath: expect.stringContaining("lingui.config.js"),
        rootDir: expect.stringContaining("fixtures/valid"),
        catalogs: [
          {
            include: [expect.stringContaining("fixtures/valid/src")],
            path: expect.stringContaining(
              "fixtures/valid/locale/{locale}/messages",
            ),
          },
        ],
      })
    })
  })

  it("should throw error if config is not discovered", () => {
    mockConsole((console) => {
      const exec = () =>
        getConfig({
          cwd: path.resolve(import.meta.dirname, path.join("fixtures")),
        })

      expect(exec).toThrow()
      expect(getConsoleMockCalls(console.error)).toMatchSnapshot()

      expect(console.warn).not.toBeCalled()
    })
  })

  it("should validate `locale`", () => {
    mockConsole((console) => {
      makeConfig({})
      expect(console.warn).not.toBeCalled()
      expect(console.error).toBeCalledWith(
        expect.stringContaining("No locales defined"),
      )
    })
  })

  it("should accept a custom `orderBy` function", () => {
    mockConsole((console) => {
      const orderBy = () => 0
      const config = makeConfig({ locales: ["en"], orderBy })

      expect(config.orderBy).toBe(orderBy)
      expect(console.warn).not.toBeCalled()
      expect(console.error).not.toBeCalled()
    })
  })

  it("should not leak `rootDir` between calls or mutate the passed config", () => {
    const userCatalogs = [
      { path: "<rootDir>/locales/{locale}", include: ["<rootDir>/src"] },
    ]

    const first = makeConfig(
      { locales: ["en"], rootDir: "/project-a" },
      { skipValidation: true },
    )
    const second = makeConfig(
      { locales: ["en"], rootDir: "/project-b" },
      { skipValidation: true },
    )
    const third = makeConfig(
      { locales: ["en"], rootDir: "/project-c", catalogs: userCatalogs },
      { skipValidation: true },
    )

    expect(first.catalogs[0].path).toBe("/project-a/locale/{locale}/messages")
    expect(second.catalogs[0].path).toBe("/project-b/locale/{locale}/messages")
    expect(second.catalogs[0].include).toEqual(["/project-b"])
    expect(third.catalogs[0].path).toBe("/project-c/locales/{locale}")
    expect(userCatalogs).toEqual([
      { path: "<rootDir>/locales/{locale}", include: ["<rootDir>/src"] },
    ])
  })

  it("should validate `format` and throw error if old string format passed (remove in v7)", () => {
    expect(() =>
      makeConfig({
        locales: ["en"],
        // @ts-expect-error this we are validating
        format: "po",
      }),
    ).toThrowErrorMatchingInlineSnapshot(`
      [Error: String formats like \`{format: po}\` are no longer supported.

      Formatters must now be installed as separate packages and provided via format in lingui config:

      import { formatter } from "@lingui/format-po"

      export default {
        [...]
        format: formatter({lineNumbers: false}),
      }]
    `)
  })

  describe("config file", () => {
    it("searches for a lingui.config.js config file", () => {
      const config = getConfig({
        cwd: path.resolve(import.meta.dirname, path.join("fixtures", "valid")),
      })
      expect(config.locales).toEqual(["en", "fr"])
    })

    it("allows specific config file to be loaded with configPath parameter", () => {
      const config = getConfig({
        configPath: path.resolve(
          import.meta.dirname,
          path.join("fixtures", "valid", "custom.config.js"),
        ),
      })
      expect(config.locales).toEqual(["cs", "sk"])
    })

    it("loads TypeScript config", () => {
      const config = getConfig({
        configPath: path.resolve(
          import.meta.dirname,
          path.join("fixtures", "valid", "custom.config.ts"),
        ),
      })
      expect(config.locales).toEqual(["pl"])
    })
  })

  describe("normalize pseudoLocale", () => {
    it("defaults to an empty array", () => {
      const config = makeConfig({ locales: ["en"] })
      expect(config.pseudoLocale).toEqual([])
    })

    it("handles empty string", () => {
      const config = makeConfig({ locales: ["en"], pseudoLocale: "" })
      expect(config.pseudoLocale).toEqual([])
    })

    it("handles empty array", () => {
      const config = makeConfig({ locales: ["en"], pseudoLocale: [] })
      expect(config.pseudoLocale).toEqual([])
    })

    it("expands the string form into array with empty options", () => {
      const config = makeConfig({ locales: ["en"], pseudoLocale: "pseudo" })
      expect(config.pseudoLocale).toEqual([{ locale: "pseudo", options: {} }])
    })

    it("splits the object form into array with options", () => {
      const config = makeConfig({
        locales: ["en"],
        pseudoLocale: {
          locale: "pseudo",
          prepend: "⟦ ",
          append: " ⟧",
          extend: 0.4,
        },
      })
      expect(config.pseudoLocale).toEqual([
        {
          locale: "pseudo",
          options: { prepend: "⟦ ", append: " ⟧", extend: 0.4 },
        },
      ])
    })

    it("normalizes an array of pseudolocale objects", () => {
      const config = makeConfig({
        locales: ["en", "ar"],
        pseudoLocale: [
          {
            locale: "en-pseudo",
            prepend: "⟦ ",
            append: " ⟧",
            extend: 0.4,
          },
          {
            locale: "ar-pseudo",
            rightToLeft: true,
          },
        ],
      })
      expect(config.pseudoLocale).toEqual([
        {
          locale: "en-pseudo",
          options: { prepend: "⟦ ", append: " ⟧", extend: 0.4 },
        },
        {
          locale: "ar-pseudo",
          options: { rightToLeft: true },
        },
      ])
    })
  })

  describe("experimental.runtimeMacro", () => {
    it("is off by default", () => {
      const config = makeConfig({}, { skipValidation: true })
      expect(config.macro.corePackage).toEqual(["@lingui/core/macro"])
    })

    it("adds the runtime macro to macro.corePackage", () => {
      mockConsole((console) => {
        const config = makeConfig({
          locales: ["en"],
          experimental: { runtimeMacro: true },
        })
        expect(console.error).not.toBeCalled()
        expect(console.warn).not.toBeCalled()
        expect(config.macro.corePackage).toEqual([
          "@lingui/core/macro",
          "@lingui/core/runtime-macro",
        ])
      })
    })

    it("keeps a custom macro.corePackage and does not duplicate the entry", () => {
      const config = makeConfig(
        {
          macro: {
            corePackage: ["@acme/macro", "@lingui/core/runtime-macro"],
          },
          experimental: { runtimeMacro: true },
        },
        { skipValidation: true },
      )
      expect(config.macro.corePackage).toEqual([
        "@acme/macro",
        "@lingui/core/runtime-macro",
      ])
    })
  })

  describe("Build parent cldr fallbackLocales", () => {
    it("if fallbackLocales.default is defined, we dont build the cldr", () => {
      const config = makeConfig({
        locales: ["en-US", "es-MX"],
        fallbackLocales: {
          "en-US": ["en"],
          default: "en",
        },
      })

      expect(config.fallbackLocales).toEqual({
        "en-US": ["en"],
        default: "en",
      })
    })

    it("if fallbackLocales.default is not defined, we build the cldr", () => {
      const config = makeConfig({
        locales: ["en-US", "es-MX"],
      })

      expect(config.fallbackLocales).toEqual({
        "en-US": "en",
        "es-MX": "es",
      })
    })

    it("regional locales fall back to their cldr parent before the base language", () => {
      const config = makeConfig({
        locales: ["zh-Hant-HK", "zh-Hant-MO", "pt-AO", "pt-PT"],
      })

      expect(config.fallbackLocales).toEqual({
        "zh-Hant-HK": ["zh-Hant", "zh"],
        "zh-Hant-MO": ["zh-Hant-HK", "zh-Hant", "zh"],
        "pt-AO": ["pt-PT", "pt"],
        "pt-PT": "pt",
      })
    })

    it("prefers a configured Latin American Spanish catalog", () => {
      const config = makeConfig({
        locales: ["es-MX", "es-US", "es-JP", "es-ES", "es-AR", "ES-419", "es"],
        fallbackLocales: { "es-AR": ["es", "ES-419"] },
      })

      expect(config.fallbackLocales).toEqual({
        "es-MX": ["ES-419", "es"],
        "es-US": ["ES-419", "es"],
        "es-JP": ["ES-419", "es"],
        "es-ES": "es",
        "es-AR": ["es", "ES-419"],
      })
    })

    it("only adds configured parents for Spanish in Japan", () => {
      const withoutRegion = makeConfig({ locales: ["es-JP", "es"] })
      const { fallbackLocales } = makeConfig({ locales: ["es-JP", "es-419"] })

      expect(withoutRegion.fallbackLocales).toEqual({})
      expect(fallbackLocales).toEqual({ "es-JP": "es-419" })
    })

    it("if fallbackLocales = false, we dont build the cldr", () => {
      const config = makeConfig({
        locales: ["en-US", "es-MX"],
        fallbackLocales: false,
      })

      expect(config.fallbackLocales).toEqual({})
    })

    it("descriptorFields defaults to auto and can be set in config", () => {
      expect(makeConfig({ locales: ["en"] }).descriptorFields).toEqual("auto")

      expect(
        makeConfig({ locales: ["en"], descriptorFields: "id-only" })
          .descriptorFields,
      ).toEqual("id-only")
    })
  })
})
