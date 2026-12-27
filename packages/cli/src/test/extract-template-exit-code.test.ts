import { spawn } from "node:child_process"
import path from "node:path"
import { createFixtures } from "../tests.js"

// the exit code is set by the executable itself, so it has to be spawned
const executable = path.resolve(
  import.meta.dirname,
  "../../dist/lingui-extract-template.js",
)

async function extractTemplate(source: string) {
  const cwd = await createFixtures({
    ".linguirc": JSON.stringify({
      locales: ["en"],
      catalogs: [
        { path: "<rootDir>/locales/{locale}", include: ["<rootDir>/src"] },
      ],
    }),
    "src/index.js": source,
  })

  return new Promise<number | null>((resolve, reject) => {
    spawn(process.execPath, [executable, "--workers", "1"], {
      cwd,
      stdio: "ignore",
    })
      .on("error", reject)
      .on("close", resolve)
  })
}

describe("CLI Command: extract-template exit code", () => {
  it("should exit with 0 when the extraction succeeds", async () => {
    expect(await extractTemplate("export const a = 1")).toBe(0)
  }, 30_000)

  it("should exit with 1 when a file cannot be processed", async () => {
    expect(await extractTemplate("export const a = (")).toBe(1)
  }, 30_000)
})
