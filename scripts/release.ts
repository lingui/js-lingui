import { execFileSync } from "node:child_process"
import { readFileSync, readdirSync } from "node:fs"

const [operation, channel] = process.argv.slice(2)
if (!["latest", "next"].includes(channel)) throw new Error("Invalid channel")

const manifests = readdirSync("packages")
  .map((dir) => "packages/" + dir + "/package.json")
  .filter((file) => !manifest(file).private)
const filters = manifests.flatMap((file) => ["--filter", manifest(file).name])
const branch = channel === "latest" ? "main" : "next"

function manifest(file: string): {
  name: string
  version: string
  private?: boolean
} {
  return JSON.parse(readFileSync(file, "utf8"))
}

function pnpm(...args: string[]) {
  execFileSync("pnpm", args, { stdio: "inherit" })
}

if (
  process.env.GITHUB_ACTIONS &&
  process.env.GITHUB_REF !== "refs/heads/" + branch
) {
  throw new Error(
    "Select branch " + branch + " for the " + channel + " channel",
  )
}

if (operation === "version") {
  pnpm(...filters, "lane", branch)
  pnpm("version", "-r", "--dry-run")
  pnpm("version", "-r", "--no-git-checks")
  pnpm("install", "--lockfile-only", "--no-frozen-lockfile")
} else if (operation === "publish") {
  const { version } = manifest("packages/core/package.json")
  const pattern =
    channel === "next" ? /^\d+\.\d+\.\d+-next\.\d+$/ : /^\d+\.\d+\.\d+$/
  if (
    !pattern.test(version) ||
    manifests.some((file) => manifest(file).version !== version)
  ) {
    throw new Error(
      "Expected one shared " + channel + " version across public packages",
    )
  }
  pnpm(
    ...filters,
    "publish",
    "-r",
    "--access",
    "public",
    "--tag",
    channel,
    "--publish-branch",
    branch,
  )
} else {
  throw new Error("Unknown release operation")
}
