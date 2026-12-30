import type { LinguiConfig } from "@lingui/conf"
import { renderCheckResult, runCheck } from "../lingui-check.js"
import { createFixtures, readFsToListing } from "../tests.js"
import { getTestConfig, workersOptions } from "./checkTestUtils.js"

async function check(
  catalogs: { en?: string; pl: string },
  config: Partial<LinguiConfig> = {},
  locale?: string[],
) {
  const rootDir = await createFixtures({
    "locales/en/messages.po": catalogs.en ?? "",
    "locales/pl/messages.po": catalogs.pl,
  })
  const before = readFsToListing(rootDir)
  const result = await runCheck(
    getTestConfig(rootDir, config),
    "translations",
    {
      locale,
      workersOptions,
    },
  )
  expect(readFsToListing(rootDir)).toEqual(before)
  return result
}

const wrongPlaceholder = `
msgid "Hello {name}"
msgstr "Czesc {imie}"
`

describe("Check: translations", () => {
  it("Should pass when placeholders match", async () => {
    const result = await check({
      pl: `
msgid "Hello {name}, read <0>this</0>"
msgstr "<0>To</0> dla {name}"
`,
    })

    expect(result.passed).toBeTruthy()
    expect(renderCheckResult(result, false).join("\n")).toContain(
      "PASS translations",
    )
  })

  it("Should fail when a placeholder is renamed", async () => {
    const result = await check({ pl: wrongPlaceholder })

    expect(result.passed).toBeFalsy()
    expect(result.findings).toEqual([
      {
        code: "placeholder_mismatch",
        locale: "pl",
        catalogPath: "locales/pl/messages.po",
        message:
          "Hello {name}: placeholders do not match the source message: unknown {imie}; missing {name}",
      },
    ])
  })

  it("Should fail when a translation cannot be compiled", async () => {
    const result = await check({
      pl: `
msgid "Hello {name}"
msgstr "Czesc {name"
`,
    })

    expect(result.findings).toEqual([
      expect.objectContaining({ code: "broken_translation", locale: "pl" }),
    ])
  })

  const explicitId = {
    en: `
#. js-lingui-explicit-id
msgid "order.lines"
msgstr "{count, plural, one {# line} other {# lines}}"
`,
    pl: `
#. js-lingui-explicit-id
msgid "order.lines"
msgstr "{ile, plural, other {# linii}}"
`,
  }

  it("Should compare an explicit id with the source locale", async () => {
    const result = await check(explicitId)

    expect(result.findings).toEqual([
      expect.objectContaining({
        code: "placeholder_mismatch",
        locale: "pl",
        message: expect.stringContaining("unknown {ile}; missing {count}"),
      }),
    ])
  })

  it("Should not guess the source of an explicit id without sourceLocale", async () => {
    const result = await check(explicitId, { sourceLocale: "" })

    expect(result.passed).toBeTruthy()
  })

  it("Should leave missing translations to the missing check", async () => {
    const result = await check({
      pl: `
msgid "Hello {name}"
msgstr ""
`,
    })

    expect(result.passed).toBeTruthy()
  })

  it("Should ignore obsolete messages", async () => {
    const result = await check({
      pl: `
#~ msgid "Hello {name}"
#~ msgstr "Czesc {imie}"
`,
    })

    expect(result.passed).toBeTruthy()
  })

  it("Should skip pseudo locales", async () => {
    const result = await check(
      { pl: wrongPlaceholder },
      { pseudoLocale: [{ locale: "pl" }] },
    )

    expect(result.passed).toBeTruthy()
  })

  it("Should respect locale filter", async () => {
    const result = await check({ pl: wrongPlaceholder }, {}, ["en"])

    expect(result.passed).toBeTruthy()
  })
})
