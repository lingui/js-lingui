import { transformSync } from "@babel/core"
import { makeConfig } from "@lingui/conf"
import linguiMacro from "@lingui/babel-plugin-lingui-macro"
import { defineConfig } from "./config"

describe("Solid 2 macro configuration", () => {
  it("transforms JSX and useLingui macros to the Solid 2 runtime", () => {
    const config = makeConfig(
      defineConfig({ locales: ["en"], sourceLocale: "en", catalogs: [] }),
      { skipValidation: true },
    )
    const result = transformSync(
      `import { Trans, useLingui } from "@lingui/solid/macro";
       function App() { const { t } = useLingui(); return <Trans>{t\`Hello\`}</Trans> }`,
      {
        filename: "App.tsx",
        babelrc: false,
        configFile: false,
        parserOpts: { plugins: ["jsx", "typescript"] },
        plugins: [[linguiMacro, { linguiConfig: config }]],
      },
    )
    expect(result?.code).toContain('from "@lingui/solid"')
    expect(result?.code).not.toContain('from "@lingui/solid/macro"')
  })

  it("preserves custom runtime and macro configuration", () => {
    const config = defineConfig({
      locales: ["en"],
      sourceLocale: "en",
      catalogs: [],
      runtimeConfigModule: { i18n: ["./i18n", "i18n"] },
      macro: { jsxPackage: ["my-macro"] },
    })
    expect(config.runtimeConfigModule).toMatchObject({
      i18n: ["./i18n", "i18n"],
      Trans: ["@lingui/solid", "Trans"],
      useLingui: ["@lingui/solid", "useLingui"],
    })
    expect(config.macro?.jsxPackage).toEqual(
      expect.arrayContaining(["my-macro", "@lingui/solid/macro"]),
    )
  })
})
