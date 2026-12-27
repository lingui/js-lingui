import { compileMessage as compile } from "@lingui/message-utils/compileMessage"
import { interpolate } from "./interpolate"
import { Formatters, Locale, Locales } from "./i18n"
import { mockConsole } from "@lingui/test-utils"

describe("interpolate", () => {
  const prepare = (translation: string, locale?: Locale, locales?: Locales) => {
    const tokens = compile(translation)
    return interpolate(tokens, locale || "en", locales)
  }

  it("should process string chunks with provided map fn", () => {
    const tokens = compile(
      "Message {value, plural, one {{value} Book} other {# Books}}",
      (text) => `<${text}>`,
    )
    expect(tokens).toEqual([
      "<Message >",
      [
        "value",
        "plural",
        {
          one: [["value"], "< Book>"],
          other: ["#", "< Books>"],
        },
      ],
    ])
  })

  it("should interpolate message with variable", () => {
    const cache = compile("Hey {name}!")
    expect(interpolate(cache, "en", [])({ name: "Joe" })).toEqual("Hey Joe!")
  })

  it("should not interpolate escaped placeholder", () => {
    const msg = prepare("Hey '{name}'!")

    expect(msg({ name: "Joe" })).toEqual("Hey {name}!")
  })

  it("should interpolate plurals", () => {
    const plural = prepare(
      "{value, plural, one {{value} Book} =4 {Four books} =99 { Books with problems } other {# Books}}",
    )
    expect(plural({ value: 1 })).toEqual("1 Book")
    expect(plural({ value: 2 })).toEqual("2 Books")
    expect(plural({ value: 4 })).toEqual("Four books")
    expect(plural({ value: 99 })).toEqual(" Books with problems ")

    const offset = prepare(
      "{value, plural, offset:1 =0 {No Books} one {# Book} other {# Books}}",
    )
    expect(offset({ value: 0 })).toEqual("No Books")
    expect(offset({ value: 2 })).toEqual("1 Book")
    expect(offset({ value: 3 })).toEqual("2 Books")
  })

  it("should interpolate plurals with falsy value choice", () => {
    const plural = prepare("{value, plural, one {} other {# Books}}")
    expect(plural({ value: 1 })).toEqual("")
    expect(plural({ value: 2 })).toEqual("2 Books")
  })

  it("should not replace `#` symbol passed in the variable in the jsx expression", () => {
    const plural = prepare(
      "{value, plural, one {There is a notification in <1>{documentTitle}</1>} other {There are # notifications in <1>{documentTitle}</1>}}",
    )

    expect(plural({ value: 1, documentTitle: "Title #1" })).toEqual(
      "There is a notification in <1>Title #1</1>",
    )
    expect(plural({ value: 2, documentTitle: "Title #1" })).toEqual(
      "There are 2 notifications in <1>Title #1</1>",
    )
  })

  it("should not replace `#` symbol outside plural and selectordinal", () => {
    const cache = compile("#{place} in best seller list")
    expect(interpolate(cache, "en", [])({ place: 7 })).toEqual(
      "#7 in best seller list",
    )
  })

  it("should replace more than one octothorpe symbols in message", () => {
    const plural = prepare("{value, plural, one {} other {# and #}}")

    expect(plural({ value: 2 })).toEqual("2 and 2")
  })

  it("when a value is defined (even when empty) plural will return it. Conversely, if a value is not defined, plural defaults to 'other'", () => {
    const plural = prepare("{value, plural, =0 {} other {#% discount}}")
    expect(plural({ value: 0 })).toEqual("")
    expect(plural({ value: 1 })).toEqual("1% discount")
    expect(plural({ value: 30 })).toEqual("30% discount")
  })

  it("should interpolate selectordinal", () => {
    const cache = prepare(
      "{value, selectordinal, one {#st Book} two {#nd Book}}",
    )
    expect(cache({ value: 1 })).toEqual("1st Book")
    expect(cache({ value: 2 })).toEqual("2nd Book")
  })

  it("should support nested choice components", () => {
    const cache = prepare(
      `{
      gender, select,
      male {{numOfGuests, plural, one {He invites one guest} other {He invites # guests}}}
      female {{numOfGuests, plural, one {She invites one guest} other {She invites # guests}}}
      other {They is {gender}}}`,
    )

    expect(cache({ numOfGuests: 1, gender: "male" })).toEqual(
      "He invites one guest",
    )
    expect(cache({ numOfGuests: 3, gender: "male" })).toEqual(
      "He invites 3 guests",
    )
    expect(cache({ numOfGuests: 1, gender: "female" })).toEqual(
      "She invites one guest",
    )
    expect(cache({ numOfGuests: 3, gender: "female" })).toEqual(
      "She invites 3 guests",
    )
    expect(cache({ numOfGuests: 3, gender: "unknown" })).toEqual(
      "They is unknown",
    )
  })

  it("should replace the octothorpe inside a select nested in a plural", () => {
    const cache = prepare(
      "{count, plural, one {# item} other {{gender, select, male {# items for him} female {# items for her} other {# items}}}}",
    )
    expect(cache({ count: 3, gender: "male" })).toEqual("3 items for him")
    expect(cache({ count: 3, gender: "female" })).toEqual("3 items for her")
    expect(cache({ count: 3, gender: "unknown" })).toEqual("3 items")
    expect(cache({ count: 1, gender: "male" })).toEqual("1 item")

    const ordinal = prepare(
      "{place, selectordinal, other {{gender, select, male {#th man} other {#th place}}}}",
    )
    expect(ordinal({ place: 4, gender: "male" })).toEqual("4th man")
  })

  it("should keep the octothorpe of the innermost plural", () => {
    const cache = prepare(
      "{count, plural, other {{count2, plural, other {# inner}} # outer}}",
    )
    expect(cache({ count: 9, count2: 2 })).toEqual("2 inner 9 outer")
  })

  it("should interpolate select", () => {
    const cache = prepare("{value, select, female {She} other {They}}")
    expect(cache({ value: "female" })).toEqual("She")
    expect(cache({ value: "n/a" })).toEqual("They")
  })

  it("should support select with empty string choice", () => {
    const cache = prepare("{value, select, female {} other {They}}")
    expect(cache({ value: "female" })).toEqual("")
    expect(cache({ value: "n/a" })).toEqual("They")
    const cache2 = prepare("{value, select, female {0} other {They}}")
    expect(cache2({ value: "female" })).toEqual("0")
    expect(cache2({ value: "n/a" })).toEqual("They")
  })

  it("should use the other choice for a value inherited from Object.prototype", () => {
    const cache = prepare("{value, select, female {She} other {They}}")
    expect(cache({ value: "constructor" })).toEqual("They")
    expect(cache({ value: "toString" })).toEqual("They")
    expect(cache({ value: "hasOwnProperty" })).toEqual("They")
  })

  it("should not fill placeholders named like Object.prototype members with the inherited member", () => {
    expect(prepare("Hi {constructor}")({})).toEqual("Hi ")
    expect(prepare("Hi {toString}")({})).toEqual("Hi ")
    expect(prepare("Hi {constructor}")({ constructor: "Bob" })).toEqual(
      "Hi Bob",
    )
    expect(prepare("Hi {toString}")({}, undefined, {})).toEqual("Hi ")
    expect(
      prepare("Hi {toString}")({}, undefined, { toString: "Bob" }),
    ).toEqual("Hi Bob")
  })

  describe("Custom format", () => {
    const testVector = [
      ["en", undefined, "0.1", "10%", "20%", "€0.10", "€1.00"],
      ["fr", undefined, "0,1", "10 %", "20 %", "0,10 €", "1,00 €"],
      ["fr", "fr-CH", "0,1", "10%", "20%", "0.10 €", "1.00 €"],
    ] as const
    testVector.forEach((tc) => {
      const [
        locale,
        locales,
        expectedNumber,
        expectedPercent1,
        expectedPercent2,
        expectedCurrency1,
        expectedCurrency2,
      ] = tc

      it(`should interpolate custom format for locale=${locale} and locales=${locales}`, () => {
        const number = prepare("{value, number}", locale, locales)
        expect(number({ value: 0.1 })).toEqual(expectedNumber)

        const percent = prepare("{value, number, percent}", locale, locales)
        expect(percent({ value: 0.1 })).toEqual(expectedPercent1)
        expect(percent({ value: 0.2 })).toEqual(expectedPercent2)

        const formats = {
          currency: {
            style: "currency",
            currency: "EUR",
            minimumFractionDigits: 2,
          } satisfies Intl.NumberFormatOptions,
        }
        const currency = prepare("{value, number, currency}", locale, locales)
        expect(currency({ value: 0.1 }, formats)).toEqual(expectedCurrency1)
        expect(currency({ value: 1 }, formats)).toEqual(expectedCurrency2)
      })
    })
  })

  it("should not decode escape sequences in interpolated values", () => {
    const cache = compile("Hey {name}!")
    expect(interpolate(cache, "en", [])({ name: "Joe\\xaa" })).toEqual(
      "Hey Joe\\xaa!",
    )
  })

  it("should not decode escape sequences in interpolated values if the same string goes twice in a row", () => {
    const cache = compile("Hey {name}!")
    expect(interpolate(cache, "en", [])({ name: "Joe\\xaa" })).toEqual(
      "Hey Joe\\xaa!",
    )
    expect(interpolate(cache, "en", [])({ name: "Joe\\xaa" })).toEqual(
      "Hey Joe\\xaa!",
    )
  })

  it("should keep a Windows path in an interpolated value unchanged", () => {
    const path = String.raw`C:\tools\x64\setup.exe`
    expect(prepare("Path: {path}")({ path })).toEqual(`Path: ${path}`)
  })

  it("should keep a literal unicode escape in an interpolated value unchanged", () => {
    const value = String.raw`\u00fc`
    expect(prepare("Value: {value}")({ value })).toEqual(`Value: ${value}`)
  })

  it("should not decode an escape sequence split across adjacent values", () => {
    expect(
      prepare("{first}{second}")({ first: String.raw`\u00`, second: "fc" }),
    ).toEqual(String.raw`\u00fc`)
  })

  it("should not decode escape sequences in values inside a plural branch", () => {
    const path = String.raw`C:\tools\x64\setup.exe`
    const msg = prepare(
      "{count, plural, one {{path} file} other {{path} files}}",
    )

    expect(msg({ count: 1, path })).toEqual(`${path} file`)
    expect(msg({ count: 2, path })).toEqual(`${path} files`)
  })

  it("should still decode escape sequences in message text", () => {
    expect(prepare(String.raw`Hello \u00fc, {name}!`)({ name: "Joe" })).toEqual(
      "Hello ü, Joe!",
    )
  })

  it("should decode escape sequences in plain string plural branches", () => {
    const msg = interpolate(
      [
        [
          "count",
          "plural",
          {
            one: String.raw`\u00fc file`,
            other: String.raw`\u00fc files`,
          },
        ],
      ] as any,
      "en",
      [],
    )

    expect(msg({ count: 1 })).toEqual("ü file")
    expect(msg({ count: 2 })).toEqual("ü files")
  })

  describe("default variables", () => {
    it("should interpolate default variables when values are not provided", () => {
      const cache = compile("Hello {name} from {appName}!")
      expect(
        interpolate(cache, "en", [])({}, undefined, {
          name: "World",
          appName: "Lingui",
        }),
      ).toEqual("Hello World from Lingui!")
    })

    it("should prioritize caller-provided values over default variables", () => {
      const cache = compile("Hello {name}!")
      expect(
        interpolate(cache, "en", [])({ name: "Alice" }, undefined, {
          name: "Bob",
        }),
      ).toEqual("Hello Alice!")

      expect(
        interpolate(cache, "en", [])({ name: undefined }, undefined, {
          name: "Bob",
        }),
      ).toEqual("Hello Bob!")
    })

    it("should evaluate function variables on demand", () => {
      let callCount = 0
      const cache = compile("Hello {name}!")
      const format = interpolate(cache, "en", [])
      const variables = {
        name: () => {
          callCount++
          return "Dynamic"
        },
        unused: () => {
          throw new Error("should not be called")
        },
      }

      expect(format({}, undefined, variables)).toEqual("Hello Dynamic!")
      expect(callCount).toEqual(1)
    })

    it("should not call functions passed in values", () => {
      const cache = compile("Hello {name}!")
      const format = interpolate(cache, "en", [])
      const fn = vi.fn(() => "ShouldNotBeCalled")

      format({ name: fn }, undefined, { name: "Default" })
      expect(fn).not.toHaveBeenCalled()
    })
  })
  describe("custom formatters", () => {
    const formatters: Formatters = {
      upper: (value, { locale }) => String(value).toLocaleUpperCase(locale),
      wrap: (value, { param }) => `${param ?? "?"}${value}${param ?? "?"}`,
      ctx: (_value, ctx) => JSON.stringify(ctx),
      empty: () => null,
    }

    const prepareCustom = (
      translation: string,
      locale: Locale = "en",
      locales?: Locales,
    ) => interpolate(compile(translation), locale, locales, formatters)

    it("should call a custom formatter with the value", () => {
      const msg = prepareCustom("{type, upper} was removed")
      expect(msg({ type: "album" })).toEqual("ALBUM was removed")
    })

    it("should pass the trimmed param", () => {
      expect(prepareCustom("{value, wrap,  * }")({ value: "x" })).toEqual("*x*")
      expect(prepareCustom("{value, wrap}")({ value: "x" })).toEqual("?x?")
    })

    it("should pass locale and locales in the context", () => {
      expect(prepareCustom("{value, ctx}", "tr")({ value: 1 })).toEqual(
        '{"locale":"tr"}',
      )
      expect(
        prepareCustom("{value, ctx, p}", "fr", ["fr-CH", "fr"])({ value: 1 }),
      ).toEqual('{"locale":"fr","locales":["fr-CH","fr"],"param":"p"}')
    })

    it("should use the locale for case mapping", () => {
      expect(
        prepareCustom("{value, upper}", "tr")({ value: "istanbul" }),
      ).toEqual("İSTANBUL")
    })

    it("should render nothing when the formatter returns null", () => {
      expect(prepareCustom("a{value, empty}b")({ value: "x" })).toEqual("ab")
    })

    it("should work inside plural and select branches", () => {
      const msg = prepareCustom(
        "{count, plural, one {{type, upper} item} other {# {type, upper} items}}",
      )
      expect(msg({ count: 1, type: "song" })).toEqual("SONG item")
      expect(msg({ count: 2, type: "song" })).toEqual("2 SONG items")
    })

    it("should apply custom formatters to default variables", () => {
      const msg = prepareCustom("{appName, upper}")
      expect(msg({}, undefined, { appName: "lingui" })).toEqual("LINGUI")
    })

    it("should render the plain value and warn for unknown formatters", () => {
      mockConsole((console) => {
        expect(
          prepareCustom("{type, unknown} was removed")({ type: "album" }),
        ).toEqual("album was removed")
        expect(console.warn).toHaveBeenCalledWith(
          expect.stringContaining('Unknown formatter "unknown"'),
        )
      })
    })

    it("should not resolve formatters inherited from Object.prototype", () => {
      mockConsole((console) => {
        expect(prepareCustom("{value, toString}")({ value: "x" })).toEqual("x")
        expect(prepareCustom("{value, constructor}")({ value: "x" })).toEqual(
          "x",
        )
        expect(console.warn).toHaveBeenCalledTimes(2)
      })
    })
  })
})
