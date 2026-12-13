import type { JSXElement } from "./types"
import { MacroJSX } from "./macroJsx"
import {
  transformSync,
  types,
  type PluginItem,
  type PluginPass,
} from "@babel/core"
import type { NodePath } from "@babel/traverse"
import { JsxMacroName } from "./constants"
import { makeConfig } from "@lingui/conf"
import Module from "node:module"

const require = Module.createRequire(import.meta.url)

const parseExpression = (expression: string) => {
  let path: NodePath<JSXElement>

  const importExp = `import {Trans, Plural, Select, SelectOrdinal} from "@lingui/react/macro";\n`

  transformSync(importExp + expression, {
    filename: "unit-test.js",
    configFile: false,
    presets: [],
    plugins: [
      require.resolve("@babel/plugin-syntax-jsx"),
      // Babel 8 accepts only a plugin name or factory here
      (() => ({
        visitor: {
          JSXElement: (d: NodePath<JSXElement>, state: PluginPass) => {
            state.set("linguiConfig", makeConfig({}, { skipValidation: true }))

            path = d
            path.context.state = state
            d.stop()
          },
        },
      })) as PluginItem,
    ],
  })

  return path
}

function createMacro(getDirective?: (line: number) => any) {
  return new MacroJSX(
    { types },
    {
      descriptorFields: "all",
      transImportName: "Trans",
      isLinguiIdentifier: () => true,
      getDirective,
    },
  )
}

describe("jsx macro", () => {
  describe("tokenizeTrans", () => {
    it("simple message without arguments", () => {
      const macro = createMacro()
      const exp = parseExpression("<Trans>Message</Trans>")
      const tokens = macro.tokenizeTrans(exp)
      expect(tokens).toEqual([
        {
          type: "text",
          value: "Message",
        },
      ])
    })

    it("message with named argument", () => {
      const macro = createMacro()
      const exp = parseExpression("<Trans>Message {name}</Trans>")
      const tokens = macro.tokenizeTrans(exp)
      expect(tokens).toEqual([
        {
          type: "text",
          value: "Message ",
        },
        {
          type: "arg",
          name: "name",
          value: expect.objectContaining({
            name: "name",
            type: "Identifier",
          }),
        },
      ])
    })

    it("message with positional argument", () => {
      const macro = createMacro()
      const exp = parseExpression("<Trans>Message {obj.name}</Trans>")
      const tokens = macro.tokenizeTrans(exp)
      expect(tokens).toEqual([
        {
          type: "text",
          value: "Message ",
        },
        {
          type: "arg",
          name: "0",
          value: expect.objectContaining({
            type: "MemberExpression",
          }),
        },
      ])
    })

    it("message with plural", () => {
      const macro = createMacro()
      const exp = parseExpression(
        "<Trans>Message <Plural value={count} /></Trans>",
      )
      const tokens = macro.tokenizeTrans(exp)
      expect(tokens).toEqual([
        {
          type: "text",
          value: "Message ",
        },
        {
          type: "arg",
          name: "count",
          value: expect.objectContaining({
            type: "Identifier",
          }),
          format: "plural",
          options: {},
        },
      ])
    })
  })

  describe("tokenizeChoiceComponent", () => {
    it("plural", () => {
      const macro = createMacro()
      const exp = parseExpression(
        "<Plural value={count} one='# book' other='# books' />",
      )
      const tokens = macro.tokenizeChoiceComponent(exp, JsxMacroName.Plural)
      expect(tokens).toEqual({
        type: "arg",
        name: "count",
        value: expect.objectContaining({
          name: "count",
          type: "Identifier",
        }),
        format: "plural",
        options: {
          one: "# book",
          other: "# books",
        },
      })
    })

    it("plural with offset", () => {
      const macro = createMacro()
      const exp = parseExpression(
        `<Plural
          value={count}
          offset={1}
          _0='No books'
          one='# book'
          other='# books'
         />`,
      )
      const tokens = macro.tokenizeChoiceComponent(exp, JsxMacroName.Plural)
      expect(tokens).toEqual({
        type: "arg",
        name: "count",
        value: expect.objectContaining({
          name: "count",
          type: "Identifier",
        }),
        format: "plural",
        options: {
          offset: 1,
          "=0": "No books",
          one: "# book",
          other: "# books",
        },
      })
    })

    it("plural with key should be omitted", () => {
      const macro = createMacro()
      const exp = parseExpression(
        `<Plural
          key='somePLural'
          value={count}
          _0='No books'
          one='# book'
          other='# books'
         />`,
      )
      const tokens = macro.tokenizeChoiceComponent(exp, JsxMacroName.Plural)
      expect(tokens).toEqual({
        type: "arg",
        name: "count",
        value: expect.objectContaining({
          name: "count",
          type: "Identifier",
        }),
        format: "plural",
        options: {
          "=0": "No books",
          one: "# book",
          other: "# books",
        },
      })
    })

    it("plural with template literal", () => {
      const macro = createMacro()
      const exp = parseExpression(
        "<Plural value={count} one={`# glass of ${drink}`} other={`# glasses of ${drink}`} />",
      )
      const tokens = macro.tokenizeChoiceComponent(exp, JsxMacroName.Plural)
      expect(tokens).toEqual({
        type: "arg",
        name: "count",
        value: expect.objectContaining({
          name: "count",
          type: "Identifier",
        }),
        format: "plural",
        options: {
          one: [
            {
              type: "text",
              value: "# glass of ",
            },
            {
              type: "arg",
              name: "drink",
              value: expect.objectContaining({
                name: "drink",
                type: "Identifier",
              }),
            },
          ],
          other: [
            {
              type: "text",
              value: "# glasses of ",
            },
            {
              type: "arg",
              name: "drink",
              value: expect.objectContaining({
                name: "drink",
                type: "Identifier",
              }),
            },
          ],
        },
      })
    })

    it("plural with select", () => {
      const macro = createMacro()
      const exp = parseExpression(
        `<Plural
          value={count}
          one={
            <Select
              value={gender}
              _male="he"
              _female="she"
              other="they"
            />
          }
        />`,
      )
      const tokens = macro.tokenizeChoiceComponent(exp, JsxMacroName.Plural)
      expect(tokens).toEqual({
        type: "arg",
        name: "count",
        value: expect.objectContaining({
          name: "count",
          type: "Identifier",
        }),
        format: "plural",
        options: {
          one: [
            {
              type: "arg",
              name: "gender",
              value: expect.objectContaining({
                name: "gender",
                type: "Identifier",
              }),
              format: "select",
              options: {
                male: "he",
                female: "she",
                other: "they",
              },
            },
          ],
        },
      })
    })

    it("Select", () => {
      const macro = createMacro()
      const exp = parseExpression(
        `<Select
          value={gender}
          _male="he"
          one="heone"
          _female="she"
          other="they"
        />`,
      )
      const tokens = macro.tokenizeNode(exp)
      expect(tokens[0]).toMatchObject({
        format: "select",
        name: "gender",
        options: {
          female: "she",
          male: "he",
          offset: undefined,
          other: "they",
        },
        type: "arg",
        value: {
          name: "gender",
          type: "Identifier",
        },
      })
    })
  })

  describe("replacePath", () => {
    it("prefixes explicit static ids when idPrefixLeader is unset", () => {
      const macro = createMacro(() => ({ idPrefix: "module." }))
      const exp = parseExpression('<Trans id="greeting">Hello</Trans>')
      const node = macro.replacePath(exp) as JSXElement
      const spread = node.openingElement
        .attributes[0] as types.JSXSpreadAttribute
      const descriptor = spread.argument as types.ObjectExpression
      const idProp = descriptor.properties[0] as types.ObjectProperty

      expect(idProp.value).toEqual(types.stringLiteral("module.greeting"))
    })

    it("preserves dynamic expression id attributes", () => {
      const macro = createMacro(() => undefined)
      const exp = parseExpression("<Trans id={dynId}>Hello</Trans>")
      const node = macro.replacePath(exp) as JSXElement
      const spread = node.openingElement
        .attributes[0] as types.JSXSpreadAttribute
      const descriptor = spread.argument as types.ObjectExpression
      const idProp = descriptor.properties[0] as types.ObjectProperty

      expect(types.isIdentifier(idProp.value, { name: "dynId" })).toBe(true)
    })

    it("preserves dynamic id without applying static idPrefix", () => {
      const macro = createMacro(() => ({ idPrefix: "module." }))
      const exp = parseExpression("<Trans id={getId()}>Hello</Trans>")
      const node = macro.replacePath(exp) as JSXElement
      const spread = node.openingElement
        .attributes[0] as types.JSXSpreadAttribute
      const descriptor = spread.argument as types.ObjectExpression
      const idProp = descriptor.properties[0] as types.ObjectProperty

      expect(types.isCallExpression(idProp.value)).toBe(true)
    })

    it("falls back to generated id for boolean JSX id attributes", () => {
      const macro = createMacro(() => undefined)
      const exp = parseExpression("<Trans id>Hello</Trans>")
      const node = macro.replacePath(exp) as JSXElement
      const spread = node.openingElement
        .attributes[0] as types.JSXSpreadAttribute
      const descriptor = spread.argument as types.ObjectExpression
      const idProp = descriptor.properties[0] as types.ObjectProperty

      expect(types.isStringLiteral(idProp.value)).toBe(true)
    })
  })
})
