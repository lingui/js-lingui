import { number } from "./formats"

describe("@lingui/core/formats", () => {
  describe("number", () => {
    it("should pass format options", () => {
      expect(number(["en"], 1000, { style: "currency", currency: "EUR" })).toBe(
        "€1,000.00",
      )

      expect(number(["en"], 1000, { maximumSignificantDigits: 3 })).toBe(
        "1,000",
      )
    })

    it.each([
      {
        first: ["fr", "ca"],
        second: ["fr-ca"],
        format: { maximumFractionDigits: 1 },
      },
      {
        first: ["fr-ca"],
        second: ["fr", "ca"],
        format: { maximumFractionDigits: 2 },
      },
      {
        first: ["de", "ch"],
        second: ["de-ch"],
        format: { maximumFractionDigits: 1 },
      },
      {
        first: ["de-ch"],
        second: ["de", "ch"],
        format: { maximumFractionDigits: 2 },
      },
    ])(
      "should preserve locale list boundaries",
      ({ first, second, format }) => {
        const value = 12345.6
        const expectedA = new Intl.NumberFormat(first, format).format(value)
        const expectedB = new Intl.NumberFormat(second, format).format(value)

        expect(expectedA).not.toBe(expectedB)
        expect(number(first, value, format)).toBe(expectedA)
        expect(number(second, value, format)).toBe(expectedB)
        expect(number(first, value, format)).toBe(expectedA)
      },
    )

    it("should respect passed locale(s)", () => {
      expect(number(["pl"], 1000, { style: "currency", currency: "EUR" })).toBe(
        "1000,00 €",
      )

      expect(
        number(["pl", "en-US"], 1000, { style: "currency", currency: "EUR" }),
      ).toBe("1000,00 €")
      expect(
        number(["en-US", "pl"], 1000, { style: "currency", currency: "EUR" }),
      ).toBe("€1,000.00")
    })
  })
})
