import pseudoLocalize from "./pseudoLocalize.js"

describe("PseudoLocalization", () => {
  it("should pseudolocalize strings", () => {
    expect(pseudoLocalize("Martin Černý")).toEqual("Ḿàŕţĩń Čēŕńý")
  })

  it("should not pseudolocalize HTML tags", () => {
    expect(pseudoLocalize('Martin <span id="spanId">Černý</span>')).toEqual(
      'Ḿàŕţĩń <span id="spanId">Čēŕńý</span>',
    )
    expect(
      pseudoLocalize("Martin Cerny  123a<span id='id'>Černý</span>"),
    ).toEqual("Ḿàŕţĩń Ćēŕńŷ  123à<span id='id'>Čēŕńý</span>")
    expect(pseudoLocalize("Martin <a title='>>'>a</a>")).toEqual(
      "Ḿàŕţĩń <a title='>>'>à</a>",
    )
    expect(pseudoLocalize("<a title=TITLE>text</a>")).toEqual(
      "<a title=TITLE>ţēxţ</a>",
    )
  })

  it("should not pseudolocalize named placeholders", () => {
    expect(
      pseudoLocalize("Read the <docs-link>docs</docs-link><line-break/>"),
    ).toEqual("Ŕēàď ţĥē <docs-link>ďōćś</docs-link><line-break/>")
    expect(pseudoLocalize("Read the <nav.link>docs</nav.link>")).toEqual(
      "Ŕēàď ţĥē <nav.link>ďōćś</nav.link>",
    )
  })

  describe("Plurals", () => {
    it("with value", () => {
      expect(
        pseudoLocalize("{value, plural, one {# book} other {# books}}"),
      ).toEqual("{value, plural, one {# ƀōōķ} other {# ƀōōķś}}")
    })

    it("with variable placeholder", () => {
      expect(
        pseudoLocalize(
          "{count, plural, one {{countString} book} other {{countString} books}}",
        ),
      ).toEqual(
        "{count, plural, one {{countString} ƀōōķ} other {{countString} ƀōōķś}}",
      )
    })

    it("with offset", () => {
      expect(
        pseudoLocalize(
          "{count, plural, offset:1 zero {There are no messages} other {There are # messages in your inbox}}",
        ),
      ).toEqual(
        "{count, plural, offset:1 zero {Ţĥēŕē àŕē ńō ḿēśśàĝēś} other {Ţĥēŕē àŕē # ḿēśśàĝēś ĩń ŷōũŕ ĩńƀōx}}",
      )
    })

    it("with HTML tags", () => {
      expect(
        pseudoLocalize(
          "{count, plural, zero {There's # <span>message</span>} other {There are # messages}}",
        ),
      ).toEqual(
        "{count, plural, zero {Ţĥēŕē'ś # <span>ḿēśśàĝē</span>} other {Ţĥēŕē àŕē # ḿēśśàĝēś}}",
      )
    })

    it("with exact number", () => {
      expect(
        pseudoLocalize(
          "{count, plural, =0 {There's # <span>message</span>} other {There are # messages}}",
        ),
      ).toEqual(
        "{count, plural, =0 {Ţĥēŕē'ś # <span>ḿēśśàĝē</span>} other {Ţĥēŕē àŕē # ḿēśśàĝēś}}",
      )
    })
  })

  it("SelectOrdinal", () => {
    expect(
      pseudoLocalize(
        "{count, selectordinal, offset:1 one {#st} two {#nd} few {#rd} =4 {4th} many {testMany} other {#th}}",
      ),
    ).toEqual(
      "{count, selectordinal, offset:1 one {#śţ} two {#ńď} few {#ŕď} =4 {4ţĥ} many {ţēśţḾàńŷ} other {#ţĥ}}",
    )
  })

  it("Select", () => {
    expect(
      pseudoLocalize(
        "{gender, select, male {He} female {She} other {<span>Other</span>}}",
      ),
    ).toEqual(
      "{gender, select, male {Ĥē} female {Śĥē} other {<span>Ōţĥēŕ</span>}}",
    )
  })

  it("should not pseudolocalize variables", () => {
    expect(pseudoLocalize("replace {count}")).toEqual("ŕēƥĺàćē {count}")
    expect(pseudoLocalize("replace { count }")).toEqual("ŕēƥĺàćē { count }")
  })

  it("should pseudolocalize several plurals in one message", () => {
    expect(
      pseudoLocalize(
        "{bcount, plural, one {boy} other {# boys}} {gcount, plural, one {girl} other {# girls}}",
      ),
    ).toEqual(
      "{bcount, plural, one {ƀōŷ} other {# ƀōŷś}} {gcount, plural, one {ĝĩŕĺ} other {# ĝĩŕĺś}}",
    )
  })

  it.each([
    ["Price {price, number, usd}", "Ƥŕĩćē {price, number, usd}"],
    ["On {d, date} at {t, time, short}", "Ōń {d, date} àţ {t, time, short}"],
    ["On {d, date, ::yyyyMMMd}", "Ōń {d, date, ::yyyyMMMd}"],
    ["Bio: {bio, truncate, some param}", "ßĩō: {bio, truncate, some param}"],
  ])("should not pseudolocalize the format of an argument: %s", (from, to) => {
    expect(pseudoLocalize(from)).toEqual(to)
  })

  it("should pseudolocalize nested plurals and selects", () => {
    expect(
      pseudoLocalize(
        "{n , plural, one {{pet, select, cat {# cat} other {# pet}}} other {{price, number} pets}} left",
      ),
    ).toEqual(
      "{n , plural, one {{pet, select, cat {# ćàţ} other {# ƥēţ}}} other {{price, number} ƥēţś}} ĺēƒţ",
    )
  })

  it("should pseudolocalize quoted text and keep the quotes", () => {
    expect(pseudoLocalize("It's '{name}' for {name}")).toEqual(
      "Ĩţ'ś '{ńàḿē}' ƒōŕ {name}",
    )
  })

  it("should not change a tag with an argument in it", () => {
    expect(pseudoLocalize('<a title="{title}">{label} link</a>')).toEqual(
      '<a title="{title}">{label} ĺĩńķ</a>',
    )
  })

  it("should return a message with a syntax error as it is", () => {
    expect(pseudoLocalize("Hello {name")).toEqual("Hello {name")
  })

  describe("options", () => {
    it("should prepend and append the configured markers", () => {
      expect(
        pseudoLocalize("Martin Černý", { prepend: "[!!", append: "!!]" }),
      ).toEqual("[!!Ḿàŕţĩń Čēŕńý!!]")
    })

    it("should override every (non-token) character", () => {
      expect(pseudoLocalize("replace {count}", { override: "_" })).toEqual(
        "________{count}",
      )
    })

    it("should extend the string length", () => {
      expect(pseudoLocalize("Hello", { extend: 1 }).length).toBeGreaterThan(
        pseudoLocalize("Hello").length,
      )
    })

    it("should use the configured character when extending a message", () => {
      expect(
        pseudoLocalize("Hello", { extend: 1, extendCharacter: "." }),
      ).toEqual("..Ĥēĺĺō..")
    })

    it("should emulate right-to-left languages", () => {
      expect(pseudoLocalize("Hello", { rightToLeft: true })).toEqual(
        "\u202EHǝʅʅo\u202C",
      )
    })

    it("should ignore an attempt to override the internal delimiter", () => {
      expect(
        pseudoLocalize("Martin <span>Černý</span>", {
          // @ts-expect-error delimiter is not part of the public options
          delimiter: "%",
        }),
      ).toEqual("Ḿàŕţĩń <span>Čēŕńý</span>")
    })
  })
})
