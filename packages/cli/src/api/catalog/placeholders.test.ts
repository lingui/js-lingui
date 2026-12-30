import { comparePlaceholders, getPlaceholders } from "./placeholders.js"

function compare(source: string, translation: string) {
  return comparePlaceholders(
    getPlaceholders(source),
    getPlaceholders(translation),
  )
}

const same = { unknown: [], missing: [] }

describe("comparePlaceholders", () => {
  it.each([
    ["a changed order", "{a} of {b}", "{b}: {a}"],
    ["a format added by the translation", "{when}", "{when, date, short}"],
    [
      "other plural forms",
      "{count, plural, one {# line} other {# lines}}",
      "{count, plural, other {# baris}}",
    ],
    [
      "a plural whose number is written as an argument",
      "{count, plural, one {# line} other {# lines}}",
      "{count} baris",
    ],
    [
      "a plural with an offset",
      "{count, plural, offset:1 =0 {none} other {# more}}",
      "{count, plural, offset:1 other {# lagi}}",
    ],
    [
      "a select which the translation does not need",
      "{gender, select, male {his {item}} other {their {item}}}",
      "{item}-nya",
    ],
    [
      "a plural which displays no number and which the translation does not need",
      "{count, plural, one {file} other {files}}",
      "berkas",
    ],
    ["moved elements", "<0>Read</0> <1/> now", "<1/> <0>Baca</0>"],
    ["escaped braces", "Use '{name}'", "Pakai '{nama}'"],
  ])("Should accept %s", (_, source, translation) => {
    expect(compare(source, translation)).toEqual(same)
  })

  it.each([
    ["{name}", "{nama}", ["{nama}"], ["{name}"]],
    [
      "{count, plural, one {# line} other {# lines}}",
      "{jumlah, plural, other {# baris}}",
      ["{jumlah}"],
      ["{count}"],
    ],
    [
      "{count, plural, one {# line} other {# lines}}",
      "beberapa baris",
      [],
      ["{count}"],
    ],
    [
      "{gender, select, male {his {item}} other {their {item}}}",
      "{gender, select, other {miliknya}}",
      [],
      ["{item}"],
    ],
    ["Read <0>docs</0>", "Baca <1>docs</1>", ["<1>"], ["<0>"]],
    ["Read <docs.link/>", "Baca", [], ["<docs.link>"]],
  ])("Should compare %j with %j", (source, translation, unknown, missing) => {
    expect(compare(source, translation)).toEqual({ unknown, missing })
  })

  it("Should throw for a message that is not valid", () => {
    expect(() => getPlaceholders("{count, plural, other {# lines}")).toThrow()
  })
})
