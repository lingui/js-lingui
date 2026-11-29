import { execFileSync } from "node:child_process"
import {
  cpSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"

const registry = "http://127.0.0.1:4873/"
async function main() {
  const stage = mkdtempSync(join(tmpdir(), "lingui-verdaccio-"))

  try {
    execFileSync("pnpm", ["release:build"], { stdio: "inherit" })
    const user = "lingui-test-" + crypto.randomUUID()
    const response = await fetch(registry + "-/user/org.couchdb.user:" + user, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: user, password: user }),
    })
    if (!response.ok)
      throw new Error("Verdaccio login failed: " + response.status)
    const { token } = (await response.json()) as { token: string }
    const authFile = join(stage, ".npmrc")
    writeFileSync(authFile, "//127.0.0.1:4873/:_authToken=" + token + "\n", {
      mode: 0o600,
    })
    for (const file of [
      "package.json",
      "pnpm-workspace.yaml",
      "LICENSE",
      "packages",
    ]) {
      cpSync(file, join(stage, file), {
        recursive: true,
        filter: (path) => basename(path) !== "node_modules",
      })
    }
    const suffix = "-local." + Date.now()
    for (const dir of readdirSync(join(stage, "packages"))) {
      const file = join(stage, "packages", dir, "package.json")
      const manifest: { version: string; private?: boolean } = JSON.parse(
        readFileSync(file, "utf8"),
      )
      if (manifest.private) continue
      manifest.version = manifest.version.split("-")[0] + suffix
      writeFileSync(file, JSON.stringify(manifest, null, 2) + "\n")
    }
    execFileSync(
      "pnpm",
      [
        "publish",
        "-r",
        "--no-git-checks",
        "--access",
        "public",
        "--registry",
        registry,
        "--tag",
        "local",
        "--userconfig",
        authFile,
      ],
      { cwd: stage, stdio: "inherit" },
    )
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}

void main()
