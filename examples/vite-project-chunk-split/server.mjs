/**
 * @fileoverview Minimal zero-dependency HTTP server for running this example app
 * after building with any `splitByChunk` strategy (`dynamic-import`, `import-map`,
 * or `virtual-path`). Demonstrates SSR `<script type="importmap">` + preload
 * injection and locale-aware `/__i18n/catalogs/*` serving with ETag caching.
 */
import fs from "node:fs"
import http from "node:http"
import path from "node:path"
import { fileURLToPath } from "node:url"

const distDir = path.resolve(import.meta.dirname, "dist")
const manifestPath = path.join(distDir, ".vite", "manifest.json")
const port = Number(process.env.PORT ?? 3000)

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
}

function loadManifest() {
  if (!fs.existsSync(manifestPath)) {
    throw new Error(
      `Manifest not found at ${manifestPath}. Run "yarn build:dynamic", "yarn build:import-map", or "yarn build:virtual-path" first.`,
    )
  }
  return JSON.parse(fs.readFileSync(manifestPath, "utf8"))
}

function parseCookies(cookieHeader = "") {
  return Object.fromEntries(
    cookieHeader
      .split(";")
      .map((part) => part.trim().split("="))
      .filter(([k, v]) => k && v),
  )
}

const SUPPORTED_LOCALES = new Set(["en", "es", "en-XA", "en-XB"])

function resolveRequestLocale(reqUrl, req) {
  const urlLang =
    reqUrl.searchParams.get("lang") ?? reqUrl.searchParams.get("locale")
  if (urlLang && SUPPORTED_LOCALES.has(urlLang)) return urlLang

  const cookies = parseCookies(req.headers.cookie)
  const cookieLocale = cookies.lingui_locale ?? cookies.locale
  if (cookieLocale && SUPPORTED_LOCALES.has(cookieLocale)) {
    return cookieLocale
  }

  const acceptLang = req.headers["accept-language"] ?? ""
  if (acceptLang.toLowerCase().startsWith("es")) return "es"

  return "en"
}

const IMPORT_MAP_RE =
  /<!--[\s\S]*?(?:-->|$)|(<script\b[^>]*\btype\s*=\s*["']?importmap["']?[^>]*>)([\s\S]*?)<\/script\s*>/gi

/**
 * Injects `<link rel="modulepreload">` tags and merges `@messages/*` entries into a single
 * `<script type="importmap">` tag (compatible with Vite 8's `build.chunkImportMap`),
 * preserving pre-existing entries and opening-tag attributes like `nonce`.
 */
export function injectImportMapAndPreloads(html, imports, preloadTags = []) {
  const preloads = [...new Set(preloadTags)].join("\n    ")
  const serialize = (obj) =>
    JSON.stringify(obj, null, 2).replace(/</g, "\\u003c")

  if (Object.keys(imports).length === 0) {
    return html.replace("<!--__LINGUI_SSR_HEAD__-->", () => preloads)
  }

  let merged = false
  const nextHtml = html.replace(IMPORT_MAP_RE, (full, openTag, body) => {
    if (!openTag || merged) return full
    merged = true
    let existing = {}
    try {
      const parsed = JSON.parse(body.trim() || "{}")
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        existing = parsed
      }
    } catch {
      // Fall back to empty map if existing body is invalid JSON
    }
    const prevImports =
      existing.imports &&
      typeof existing.imports === "object" &&
      !Array.isArray(existing.imports)
        ? existing.imports
        : {}
    return `${openTag}\n${serialize({ ...existing, imports: { ...prevImports, ...imports } })}\n    </script>`
  })

  if (merged) {
    return nextHtml.replace("<!--__LINGUI_SSR_HEAD__-->", () => preloads)
  }

  const tag = `<script type="importmap">\n${serialize({ imports })}\n    </script>`
  const head = preloads ? `${preloads}\n    ${tag}` : tag
  return html.replace("<!--__LINGUI_SSR_HEAD__-->", () => head)
}

/**
 * Creates an HTTP server handling all three per-chunk catalog strategies:
 * - `dynamic-import`: static file serving of `dist/`.
 * - `import-map`: injects/merges `<script type="importmap">` and `<link rel="modulepreload">` into `index.html`.
 * - `virtual-path`: intercepts `GET /__i18n/catalogs/*` and serves the matching locale catalog with ETag + `Vary`.
 */
export function createPocServer() {
  return http.createServer((req, res) => {
    const reqUrl = new URL(
      req.url ?? "/",
      `http://${req.headers.host ?? "localhost"}`,
    )
    const locale = resolveRequestLocale(reqUrl, req)
    const manifest = loadManifest()

    // Intercept `/__i18n/catalogs/*` requests for `virtual-path` builds
    if (reqUrl.pathname.startsWith("/__i18n/catalogs/")) {
      const chunkEntry = Object.values(manifest).find(
        (entry) => entry.messageVirtualImport === reqUrl.pathname,
      )
      const catalogRelPath =
        chunkEntry?.messageCatalogs?.[locale] ??
        chunkEntry?.messageCatalogs?.["en"]

      if (!catalogRelPath) {
        res.writeHead(404, { "Content-Type": "text/plain" })
        res.end("Catalog not found")
        return
      }

      // Extract the per-locale content hash from the emitted asset filename for ETag caching.
      // Note: On shared CDNs (CloudFront, Fastly, Cloudflare), `Vary: Cookie` fragments cache
      // keys by the entire raw `Cookie` header; normalize the CDN/edge cache key strictly to
      // the locale cookie (and `Accept-Language` if used) in production.
      const etag = `"${path.basename(catalogRelPath, ".js")}"`
      if (req.headers["if-none-match"] === etag) {
        res.writeHead(304, {
          ETag: etag,
          Vary: "Cookie, Accept-Language",
        })
        res.end()
        return
      }

      const catalogFile = path.resolve(distDir, catalogRelPath)
      if (!catalogFile.startsWith(distDir + path.sep)) {
        res.writeHead(400, { "Content-Type": "text/plain" })
        res.end("Invalid catalog path")
        return
      }
      res.writeHead(200, {
        "Content-Type": "application/javascript; charset=utf-8",
        "Cache-Control": "public, max-age=0, must-revalidate",
        ETag: etag,
        Vary: "Cookie, Accept-Language",
      })
      res.end(fs.readFileSync(catalogFile))
      return
    }

    // Serve static assets from `dist/`
    if (reqUrl.pathname !== "/" && reqUrl.pathname !== "/index.html") {
      const filePath = path.resolve(distDir, reqUrl.pathname.replace(/^\//, ""))
      if (
        filePath.startsWith(distDir + path.sep) &&
        fs.existsSync(filePath) &&
        fs.statSync(filePath).isFile()
      ) {
        const ext = path.extname(filePath)
        res.writeHead(200, {
          "Content-Type": MIME_TYPES[ext] ?? "application/octet-stream",
          "Cache-Control": "public, max-age=31536000, immutable",
        })
        res.end(fs.readFileSync(filePath))
        return
      }
    }

    // Serve `index.html` (injecting/merging `<script type="importmap">` when built with `import-map`)
    let html = fs.readFileSync(path.join(distDir, "index.html"), "utf8")
    html = html.replace('<html lang="en">', () => `<html lang="${locale}">`)

    const imports = {}
    const preloadTags = []
    for (const chunk of Object.values(manifest)) {
      if (
        chunk.messageVirtualImport?.startsWith("@") &&
        chunk.messageCatalogs?.[locale]
      ) {
        const assetUrl = `/${chunk.messageCatalogs[locale].replace(/^\//, "")}`
        imports[chunk.messageVirtualImport] = assetUrl
        if (chunk.isEntry) {
          preloadTags.push(`<link rel="modulepreload" href="${assetUrl}" />`)
        }
      }
    }

    html = injectImportMapAndPreloads(html, imports, preloadTags)

    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Set-Cookie": `lingui_locale=${locale}; Path=/; SameSite=Lax`,
    })
    res.end(html)
  })
}

const isMainModule =
  !!process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isMainModule) {
  const server = createPocServer()
  server.listen(port, () => {
    console.log(`PoC Server listening at http://localhost:${port}`)
    console.log(
      `Try opening http://localhost:${port}/?lang=en or http://localhost:${port}/?lang=es`,
    )
  })
}
