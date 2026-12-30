import { LinguiConfigNormalized } from "@lingui/conf"
import { Catalog } from "../catalog.js"
import { WorkersOptions } from "../resolveWorkersOptions.js"
import type { MissingTranslationFinding } from "../catalog/translations.js"
import type { MissingBehavior } from "../catalog/getTranslationsForCatalog.js"

export type CheckFindingBase = {
  catalogPath: string
  message: string
}

export type CheckName = "sync" | "missing" | "translations"
export const checkSpecificOptions = [
  "clean",
  "overwrite",
  "missingBehavior",
] as const
export type CheckSpecificOption = (typeof checkSpecificOptions)[number]
export type CheckCliOptionName = "clean" | "overwrite" | "mode"

export type CheckCliExample = {
  description: string
  command: string
}

export type CheckCliOptionDefinition = {
  name: CheckCliOptionName
  runOption: CheckSpecificOption
  description: string
}

export type CatalogOutOfSyncFinding = CheckFindingBase & {
  code: "catalog_out_of_sync"
  locale: string
}

export type ExtractFailedFinding = CheckFindingBase & {
  code: "extract_failed"
}

export type InvalidTranslationFinding = CheckFindingBase & {
  code: "broken_translation" | "missing_placeholder" | "unknown_placeholder"
  locale: string
}

export type CheckFinding =
  | MissingTranslationFinding
  | CatalogOutOfSyncFinding
  | ExtractFailedFinding
  | InvalidTranslationFinding

export type CheckResult = {
  name: CheckName
  passed: boolean
  findings: CheckFinding[]
  summary: string
}

export type CheckContext = {
  config: LinguiConfigNormalized
  catalogs: Catalog[]
  locales: string[]
  workersOptions: WorkersOptions
  clean: boolean
  overwrite: boolean
  missingBehavior: MissingBehavior
}

export type CheckRunOptions = {
  locale?: string[]
  workersOptions: WorkersOptions
  clean?: boolean
  overwrite?: boolean
  missingBehavior?: MissingBehavior
}

export type CheckDefinition = {
  name: CheckName
  description: string
  cli: {
    options: readonly CheckCliOptionDefinition[]
    examples: readonly CheckCliExample[]
  }
  run: (ctx: CheckContext) => Promise<CheckResult>
}

export function finalizeCheckResult(
  name: CheckName,
  findings: CheckFinding[],
  passMessage: string,
  failMessage: (count: number) => string,
): CheckResult {
  return {
    name,
    passed: findings.length === 0,
    findings,
    summary: findings.length === 0 ? passMessage : failMessage(findings.length),
  }
}
