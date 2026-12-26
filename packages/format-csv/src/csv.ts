import Papa from "papaparse"

import type { CatalogFormatter, CatalogType, MessageType } from "@lingui/conf"

const otherDelimiters = [";", "|", "\t", Papa.RECORD_SEP, Papa.UNIT_SEP]

const serialize = (catalog: CatalogType) => {
  const rawArr = Object.keys(catalog).map((key) => [
    key,
    catalog[key].translation,
  ])
  return Papa.unparse(rawArr, {
    // Keep alternate separators inside the ID from looking like extra columns.
    quotes: (value: string, column: number) =>
      column === 0 &&
      otherDelimiters.some((delimiter) => value.includes(delimiter)),
  })
}

const deserialize = (raw: string): { [key: string]: MessageType } => {
  // Skip the trailing line break that editors and spreadsheets add on save.
  let rawCatalog = Papa.parse<string[]>(raw, { skipEmptyLines: true })

  // Repeated separators in the translation can make Papa guess the wrong
  // delimiter. Retry our two-column format if the first field contains a comma.
  if (
    rawCatalog.meta.delimiter !== "," &&
    rawCatalog.data.some((row) => row.length > 2 && row[0].includes(","))
  ) {
    const csv = Papa.parse<string[]>(raw, {
      delimiter: ",",
      skipEmptyLines: true,
    })
    if (!csv.errors.length && csv.data.every((row) => row.length === 2)) {
      rawCatalog = csv
    }
  }

  const messages: CatalogType = {}
  if (rawCatalog.errors.length) {
    throw new Error(
      rawCatalog.errors.map((err) => JSON.stringify(err)).join(";"),
    )
  }
  rawCatalog.data.forEach(([key, translation]) => {
    messages[key] = {
      translation,
      obsolete: false,
      message: null,
      origin: [],
    }
  })
  return messages
}

export function formatter(): CatalogFormatter {
  return {
    catalogExtension: ".csv",

    parse(content: string): CatalogType {
      return deserialize(content)
    },

    serialize(catalog) {
      return serialize(catalog)
    },
  }
}
