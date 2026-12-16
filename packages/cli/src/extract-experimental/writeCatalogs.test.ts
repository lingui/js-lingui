import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { makeConfig, OrderByFn } from "@lingui/conf"
import { formatter } from "@lingui/format-po"
import { FormatterWrapper } from "../api/formats/index.js"
import { ExtractedCatalogType } from "../api/index.js"
import { writeCatalogs } from "./writeCatalogs.js"

const messages: ExtractedCatalogType = {
  b: {
    message: "Second",
    origin: [["b.ts", 1]],
    comments: [],
    placeholders: {},
  },
  a: {
    message: "First",
    origin: [["a.ts", 1]],
    comments: [],
    placeholders: {},
  },
}

const byMessageId: OrderByFn = (a, b) => (a.messageId < b.messageId ? -1 : 1)

describe("writeCatalogs", () => {
  let rootDir: string

  beforeEach(async () => {
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"))
    rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "lingui-write-catalogs-"))
  })

  afterEach(async () => {
    vi.useRealTimers()
    await fs.rm(rootDir, { recursive: true, force: true })
  })

  async function write(
    dir: string,
    locales: string[],
    orderBy: OrderByFn = byMessageId,
  ) {
    const linguiConfig = makeConfig(
      {
        rootDir,
        sourceLocale: "en",
        locales: ["en", "de", "fr", "pl"],
        orderBy,
      },
      { skipValidation: true },
    )

    return writeCatalogs({
      entryPoint: path.join(rootDir, "page.ts"),
      outputPattern: path.join(rootDir, dir, "{locale}"),
      linguiConfig,
      locales,
      overwrite: false,
      format: new FormatterWrapper(formatter(), "en"),
      clean: false,
      messages,
    })
  }

  const read = (dir: string, locale: string) =>
    fs.readFile(path.join(rootDir, dir, `${locale}.po`), "utf-8")

  it("should write the same catalogs as when each locale is written separately", async () => {
    const existing = `msgid ""
msgstr ""
"Language: pl\\n"

#. js-lingui-explicit-id
msgid "a"
msgstr "Pierwszy"
`
    for (const dir of ["together", "separately"]) {
      await fs.mkdir(path.join(rootDir, dir))
      await fs.writeFile(path.join(rootDir, dir, "pl.po"), existing)
    }

    // the source and translated catalogs are in between the untranslated ones
    const locales = ["de", "en", "pl", "fr"]

    const result = await write("together", locales)
    for (const locale of locales) {
      await write("separately", [locale])
    }

    for (const locale of locales) {
      expect(await read("together", locale)).toBe(
        await read("separately", locale),
      )
    }

    expect(await read("together", "de")).toContain('"Language: de\\n"')
    expect(await read("together", "fr")).toContain('"Language: fr\\n"')
    expect(await read("together", "en")).toContain('msgstr "First"')
    expect(await read("together", "pl")).toContain('msgstr "Pierwszy"')
    expect(result).toMatchObject({
      type: "catalogs",
      // [total, missing]
      stats: {
        de: [2, 2],
        fr: [2, 2],
        pl: [2, 1],
      },
    })
  })

  it("should sort the untranslated catalog only once", async () => {
    const orderBy = vi.fn(byMessageId)

    await write("single", ["de"], orderBy)
    const callsForSingleLocale = orderBy.mock.calls.length
    expect(callsForSingleLocale).toBeGreaterThan(0)

    orderBy.mockClear()
    await write("multiple", ["de", "fr", "pl"], orderBy)
    expect(orderBy).toHaveBeenCalledTimes(callsForSingleLocale)
  })
})
