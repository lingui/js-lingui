import { Catalog } from "../catalog.js"
import {
  comparePlaceholders,
  getPlaceholders,
} from "../catalog/placeholders.js"
import { runBounded } from "../runBounded.js"
import { toRootRelativePath } from "../utils.js"
import {
  CheckContext,
  CheckDefinition,
  finalizeCheckResult,
  InvalidTranslationFinding,
} from "./types.js"

function describeProblems(
  translation: string,
  source: string | undefined,
): Pick<InvalidTranslationFinding, "code" | "message">[] {
  let translationPlaceholders

  try {
    translationPlaceholders = getPlaceholders(translation)
  } catch (error) {
    return [
      {
        code: "broken_translation",
        message: `cannot be compiled: ${(error as Error).message}`,
      },
    ]
  }

  if (!source) {
    return []
  }

  let sourcePlaceholders

  try {
    sourcePlaceholders = getPlaceholders(source)
  } catch {
    // The translation is not to blame for a source message that cannot be compiled
    return []
  }

  const { unknown, missing } = comparePlaceholders(
    sourcePlaceholders,
    translationPlaceholders,
  )

  return [
    ...missing.map((name) => ({
      code: "missing_placeholder" as const,
      message: `placeholder ${name} is missing in the translation`,
    })),
    ...unknown.map((name) => ({
      code: "unknown_placeholder" as const,
      message: `placeholder ${name} is not in the source message`,
    })),
  ]
}

async function getInvalidTranslationFindings(
  catalog: Catalog,
  locale: string,
): Promise<InvalidTranslationFinding[]> {
  const { pseudoLocale, rootDir, sourceLocale } = catalog.config

  // Lingui generates the source messages, so only translations are checked
  if (
    locale === sourceLocale ||
    pseudoLocale.some((item) => item.locale === locale)
  ) {
    return []
  }

  const catalogs = await catalog.readAll([
    ...new Set([locale, sourceLocale].filter(Boolean)),
  ])
  const sourceCatalog = catalogs[sourceLocale] ?? {}
  const catalogPath = toRootRelativePath(rootDir, catalog.getFilename(locale))

  return Object.entries(catalogs[locale] ?? {}).flatMap(([id, entry]) => {
    if (entry.obsolete || !entry.translation) {
      return []
    }

    // Catalogs do not store the source message of an explicit id. It is only
    // available as the translation of the source locale.
    const source =
      entry.message ||
      sourceCatalog[id]?.message ||
      sourceCatalog[id]?.translation

    return describeProblems(entry.translation, source).map(
      ({ code, message }) => ({
        code,
        locale,
        catalogPath,
        message: `${entry.message || id}: ${message}`,
      }),
    )
  })
}

export const translationsCheck: CheckDefinition = {
  name: "translations",
  description:
    "Verify that translations are valid and use the same placeholders as the source messages.",
  cli: {
    options: [],
    examples: [
      {
        description:
          "Check for broken translations and placeholder differences",
        command: "check translations --verbose",
      },
    ],
  },
  async run(ctx: CheckContext) {
    const tasks = ctx.locales.flatMap((locale) =>
      ctx.catalogs.map((catalog) => ({ locale, catalog })),
    )

    const findings = (
      await runBounded(
        tasks,
        ctx.workersOptions.poolSize,
        ({ locale, catalog }) => getInvalidTranslationFindings(catalog, locale),
      )
    ).flat()

    return finalizeCheckResult(
      "translations",
      findings,
      "No problems found in translations.",
      (count) => `Found ${count} problem(s) in translations.`,
    )
  },
}
