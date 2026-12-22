import type { ExtractedMessage } from "@lingui/conf"
import { makeConfig } from "@lingui/conf"
import { mockConsole } from "@lingui/test-utils"
import { describe, expect, it, vi } from "vitest"
import type { ExtractWorkerPool } from "../workerPools.js"

vi.mock(import("../extractors/index.js"), () => ({
  default: vi.fn().mockResolvedValue(true),
}))

import {
  extractFromFilesWithWorkerPool,
  mergeExtractedMessage,
} from "./extractFromFiles.js"

describe("mergeExtractedMessage", () => {
  const rootDir = "/project"

  it("sorts origins by file path then line number", () => {
    const config = makeConfig(
      { rootDir, sourceLocale: "en", locales: ["en"] },
      { skipValidation: true },
    )
    const messages = {}

    const base = (line: number): ExtractedMessage => ({
      id: "shared",
      message: "Hello",
      origin: [`${rootDir}/src/x.ts`, line],
    })

    mergeExtractedMessage(base(20), messages, config)
    mergeExtractedMessage(base(5), messages, config)

    expect(messages).toMatchObject({
      shared: {
        origin: [
          ["src/x.ts", 5],
          ["src/x.ts", 20],
        ],
      },
    })
  })

  it("does not repeat a comment shared by several usages of a message", () => {
    const config = makeConfig(
      { rootDir, sourceLocale: "en", locales: ["en"] },
      { skipValidation: true },
    )
    const messages = {}

    const usage = (file: string, comment: string): ExtractedMessage => ({
      id: "shared",
      message: "Save",
      comment,
      origin: [`${rootDir}/src/${file}`, 1],
    })

    mergeExtractedMessage(usage("a.ts", "Button label"), messages, config)
    mergeExtractedMessage(usage("b.ts", "Button label"), messages, config)
    mergeExtractedMessage(usage("c.ts", "Another note"), messages, config)

    expect(messages).toMatchObject({
      shared: {
        comments: ["Another note", "Button label"],
      },
    })
  })
})

describe("extractFromFilesWithWorkerPool", () => {
  const rootDir = "/project"
  const resolvedConfigPath = "/project/lingui.config.js"

  it("merges each file in paths order (not worker completion order)", async () => {
    const config = makeConfig(
      {
        rootDir,
        sourceLocale: "en",
        locales: ["en"],
      },
      { skipValidation: true, resolvedConfigPath },
    )

    const paths = [`${rootDir}/z.ts`, `${rootDir}/a.ts`]

    const msg = (file: string): ExtractedMessage => ({
      id: "one",
      message: "Hi",
      origin: [file, 1],
    })

    const run = vi.fn(async (filename: string) => {
      if (filename.endsWith("z.ts")) {
        await new Promise((r) => setTimeout(r, 5))
        return { success: true as const, messages: [msg(`${rootDir}/z.ts`)] }
      }
      return { success: true as const, messages: [msg(`${rootDir}/a.ts`)] }
    })

    const pool = { run, destroy: vi.fn() } as unknown as ExtractWorkerPool

    const catalog = await extractFromFilesWithWorkerPool(pool, paths, config)

    expect(run).toHaveBeenCalledTimes(2)
    expect(catalog?.one?.origin).toEqual([
      ["a.ts", 1],
      ["z.ts", 1],
    ])
  })

  it("reports conflicting default messages instead of throwing", async () => {
    const config = makeConfig(
      {
        rootDir,
        sourceLocale: "en",
        locales: ["en"],
      },
      { skipValidation: true, resolvedConfigPath },
    )

    const paths = [`${rootDir}/a.ts`, `${rootDir}/b.ts`]

    const run = vi.fn(async (filename: string) => ({
      success: true as const,
      messages: [
        {
          id: "one",
          message: filename.endsWith("a.ts") ? "Hi" : "Hello",
          origin: [filename, 1],
        } satisfies ExtractedMessage,
      ],
    }))

    const pool = { run, destroy: vi.fn() } as unknown as ExtractWorkerPool

    await mockConsole(async (console) => {
      const catalog = await extractFromFilesWithWorkerPool(pool, paths, config)

      expect(catalog).toBeUndefined()
      expect(console.error).toHaveBeenCalledWith(
        expect.stringContaining(
          `Cannot process file ${rootDir}/b.ts Encountered different default translations for message`,
        ),
      )
    })
  })
})
