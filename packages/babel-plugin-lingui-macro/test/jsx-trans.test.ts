import { macroTester } from "./macroTester"
import { makeConfig } from "@lingui/conf"
describe.skip("", () => {})

macroTester({
  cases: [
    {
      name: "Generate ID from message",
      code: `
        import { Trans } from '@lingui/react/macro';
        <Trans>Hello World</Trans>;
      `,
    },
    {
      name: "Generate different id when context provided",
      code: `
        import { Trans } from '@lingui/react/macro';
        <Trans>Hello World</Trans>;
        <Trans context="my context">Hello World</Trans>;
      `,
    },
    {
      name: "Preserve custom ID (string literal)",
      code: `
        import { Trans } from '@lingui/react/macro';
        <Trans id="msg.hello">Hello World</Trans>;
      `,
    },
    {
      name: "Preserve custom ID (literal expression)",
      code: `
        import { Trans } from '@lingui/react/macro';
        <Trans id={"msg.hello"}>Hello World</Trans>;
      `,
    },
    {
      name: "Preserve custom ID (template expression)",
      code: `
        import { Trans } from '@lingui/react/macro';
        <Trans id={\`msg.hello\`}>Hello World</Trans>;
      `,
    },
    {
      name: "Preserve custom ID (dynamic expression)",
      code: `
        import { Trans } from '@lingui/react/macro';
        const dynId = "dynamic";
        <Trans id={dynId}>Hello World</Trans>;
        <Trans id={getId()}>Hello World</Trans>;
        <Trans id={\`msg.\${key}\`}>Hello World</Trans>;
      `,
      expected: `
        import { Trans as _Trans } from "@lingui/react";
        const dynId = "dynamic";
        <_Trans
          {
            /** i18n */
            ...{
              id: dynId,
              message: "Hello World",
            }
          }
        />;
        <_Trans
          {
            /** i18n */
            ...{
              id: getId(),
              message: "Hello World",
            }
          }
        />;
        <_Trans
          {
            /** i18n */
            ...{
              id: \`msg.\${key}\`,
              message: "Hello World",
            }
          }
        />;
      `,
    },
    {
      name: "Preserve dynamic ID on choice JSX macros",
      code: `
        import { Plural } from '@lingui/react/macro';
        <Plural id={dynId} value={count} one="# book" other="# books" />;
      `,
      expected: `
        import { Trans as _Trans } from "@lingui/react";
        <_Trans
          {
            /** i18n */
            ...{
              id: dynId,
              message: "{count, plural, one {# book} other {# books}}",
              values: {
                count: count,
              },
            }
          }
        />;
      `,
    },
    {
      name: "Should preserve reserved props: `comment`, `context`, `render`, `id`",
      code: `
        import { Trans } from '@lingui/react/macro';
        <Trans
          comment="Comment for translator"
          context="translation context"
          id="custom.id"
          render={() => {}}
        >Hello World</Trans>;
      `,
    },
    {
      name: "Trans macro could be renamed",
      code: `
        import { Trans as Trans2 } from '@lingui/react/macro';
        <Trans2>Hello World</Trans2>;
      `,
    },
    {
      name: "Variables are converted to named arguments",
      code: `
        import { Trans } from '@lingui/react/macro';
        <Trans>Hi {yourName}, my name is {myName}</Trans>;
      `,
    },
    {
      name: "Labeled expressions are supported",
      code: `
        import { Trans } from '@lingui/react/macro';
        <Trans>Hi {{name: getUserName()}}, my name is {{myName: getMyName()}}</Trans>;
      `,
    },
    {
      name: "Labeled expressions with ph helper",
      code: `
        import { Trans } from '@lingui/react/macro';
        import { ph } from '@lingui/core/macro';
        <Trans>Hi {ph({name: getUserName()})}, my name is {ph({myName: getMyName()})}</Trans>;
      `,
    },
    {
      useTypescriptPreset: true,
      name: "Labeled expressions with `as` expression",
      code: `
        import { Trans } from '@lingui/react/macro';
        import { ph } from '@lingui/core/macro';
        <Trans>Hi {{name: getUserName()} as any}, my name is {{myName: getMyName()} as any}</Trans>;
      `,
    },
    {
      name: "Variables are deduplicated",
      code: `
        import { Trans } from '@lingui/react/macro';
        <Trans>{duplicate} variable {duplicate}</Trans>;
      `,
    },
    {
      name: "Quoted JSX attributes are handled",
      code: `
        import { Trans } from '@lingui/react/macro';
        <Trans>Speak "friend"!</Trans>;
        <Trans id="custom-id">Speak "friend"!</Trans>;
      `,
    },
    {
      name: "HTML attributes are handled",
      code: `
        import { Trans } from '@lingui/react/macro';
        <Trans>
          <Text>This should work &nbsp;</Text>
        </Trans>;
      `,
    },
    {
      name: "Template literals as children",
      code: `
        import { Trans } from '@lingui/react/macro';
        <Trans>{\`How much is \${expression}? \${count}\`}</Trans>;
      `,
    },
    {
      name: "Strings as children are preserved",
      code: `
        import { Trans } from '@lingui/react/macro';
        <Trans>{"hello {count, plural, one {world} other {worlds}}"}</Trans>;
      `,
    },
    {
      name: "Expressions are converted to positional arguments",
      code: `
        import { Trans } from '@lingui/react/macro';
        <Trans>
          Property {props.name},
          function {random()},
          array {array[index]},
          constant {42},
          object {new Date()},
          everything {props.messages[index].value()}
        </Trans>;
      `,
    },
    {
      name: "JSX Macro inside JSX conditional expressions",
      code: `
       import { Trans } from '@lingui/react/macro';
       <Trans>Hello, {props.world ? <Trans>world</Trans> : <Trans>guys</Trans>}</Trans>
      `,
    },
    {
      name: "JSX Macro inside JSX multiple nested conditional expressions",
      code: `
      import { Trans } from '@lingui/react/macro';
      <Trans>Hello, {props.world ? <Trans>world</Trans> : (
        props.b
          ? <Trans>nested</Trans>
          : <Trans>guys</Trans>
      )
    }</Trans>
      `,
    },
    {
      name: "Elements are replaced with placeholders",
      code: `
        import { Trans } from '@lingui/react/macro';
        <Trans>
          Hello <strong>World!</strong><br />
          <p>
            My name is <a href="/about">{" "}
            <em>{name}</em></a>
          </p>
        </Trans>;
      `,
    },
    {
      name: "Elements inside expression container",
      code: `
        import { Trans } from '@lingui/react/macro';
        <Trans>{<span>Component inside expression container</span>}</Trans>;
      `,
    },
    {
      name: "Elements without children",
      code: `
        import { Trans } from '@lingui/react/macro';
        <Trans>{<br />}</Trans>;
      `,
    },
    {
      name: "descriptorFields: id-only - message prop is removed",
      macroOpts: {
        descriptorFields: "id-only",
      },
      code: `
      import { Trans } from '@lingui/react/macro';
      <Trans id="msg.hello">Hello World</Trans>
    `,
    },
    {
      name: "Production - only essential props are kept",
      production: true,
      code: `
        import { Trans } from '@lingui/react/macro';
        <Trans id="msg.hello" context="my context" comment="Hello World">Hello World</Trans>
      `,
    },
    {
      name: "Production - message and context kept with descriptorFields: message",
      production: true,
      macroOpts: {
        descriptorFields: "message",
      },
      code: `
      import { Trans } from '@lingui/react/macro';
      <Trans id="msg.hello" comment="Hello World">Hello World</Trans>
    `,
    },
    {
      name: "Production - all props kept with descriptorFields: all",
      production: true,
      macroOpts: {
        descriptorFields: "all",
      },
      code: `
        import { Trans } from '@lingui/react/macro';
        <Trans id="msg.hello" comment="Hello World">Hello World</Trans>
      `,
    },
    {
      name: "Production - import type doesn't interference on normal import",
      production: true,
      useTypescriptPreset: true,
      code: `
        import type { withI18nProps } from '@lingui/react'
        import { Trans } from '@lingui/react/macro';
        <Trans id="msg.hello" comment="Hello World">Hello World</Trans>
      `,
    },
    {
      name: "Strip whitespace around arguments",
      code: `
        import { Trans } from "@lingui/react/macro";
        <Trans>
          Strip whitespace around arguments: '
          {name}
          '
        </Trans>
      `,
    },
    {
      name: "Strip whitespace around tags but keep forced spaces",
      code: `
        import { Trans } from "@lingui/react/macro";
        <Trans>
          Strip whitespace around tags, but keep{" "}
          <strong>forced spaces</strong>
          !
        </Trans>
      `,
    },
    {
      name: "Strip whitespace around tags but keep whitespaces in JSX containers",
      code: `
      import { Trans } from "@lingui/react/macro";
        <Trans>
        {"Wonderful framework "}
        <a href="https://nextjs.org">Next.js</a>
        {" say hi. And "}
        <a href="https://nextjs.org">Next.js</a>
        {" say hi."}
      </Trans>
      `,
    },
    {
      name: "Produce the same ID regardless of CRLF, LF, and CR line endings",
      code:
        'import { Trans } from "@lingui/react/macro";\n' +
        "<Trans>\nhello\n</Trans>;\n" +
        "<Trans>\r\nhello\r\n</Trans>;\n" +
        "<Trans>\rhello\r</Trans>;\n",
    },
    {
      name: "Keep forced newlines",
      filename: "./jsx-keep-forced-newlines.js",
    },
    {
      name: "Use a js macro inside a JSX Attribute of a component handled by JSX macro",
      code: `
        import { Trans } from '@lingui/react/macro';
        import { t } from '@lingui/core/macro';
        <Trans>Read <a href="/more" title={t\`Full content of \${articleName}\`}>more</a></Trans>
      `,
    },
    {
      name: "Use a js macro inside a JSX Attribute of a non macro JSX component",
      code: `
        import { plural } from '@lingui/core/macro';
        <a href="/about" title={plural(count, {
          one: "# book",
          other: "# books"
        })}>About</a>
      `,
    },
    {
      name: "Ignore JSXEmptyExpression",
      code: `
        import { Trans } from '@lingui/react/macro';
        <Trans>Hello {/* and I cannot stress this enough */} World</Trans>;
      `,
    },
    {
      name: "JSX comment should not affect expression index",
      code: `
        import { Trans } from '@lingui/react/macro';
        // Without comment - expression gets index 0
        <Trans>
          Click here
          <Link>
            {getText()}
          </Link>
        </Trans>;
        // With comment before expression - expression should STILL get index 0
        <Trans>
          Click here
          <Link>
            {/* @ts-expect-error */}
            {getText()}
          </Link>
        </Trans>;
      `,
    },
    {
      name: "Use decoded html entities",
      code: `
        import { Trans } from "@lingui/react/macro";
        <Trans>&amp;</Trans>
      `,
    },
    {
      name: "Should not process non JSXElement nodes",
      useTypescriptPreset: true,
      code: `
        import { Trans } from "@lingui/react/macro";
        type X = typeof Trans;
        const cmp = <Trans>Hello</Trans>
      `,
    },
    {
      name: "should respect runtimeConfigModule",
      macroOpts: {
        linguiConfig: makeConfig(
          {
            runtimeConfigModule: {
              Trans: ["@my/lingui", "myTrans"],
            },
          },
          { skipValidation: true },
        ),
      },
      code: `
        import { Trans } from '@lingui/react/macro';
        <Trans>Hello World</Trans>;
      `,
    },
    {
      name: "should generate Solid components",
      macroOpts: {
        linguiConfig: makeConfig(
          {
            macro: {
              jsxPackage: ["@lingui/solid/macro"],
              jsxRuntime: "solid",
            },
            runtimeConfigModule: {
              Trans: ["@lingui/solid", "Trans"],
            },
          },
          { skipValidation: true },
        ),
      },
      code: `
        import { Trans } from '@lingui/solid/macro';
        <Trans>Hello <a href="/docs">docs</a>.</Trans>;
      `,
    },
    {
      name: "should point non-JSX references of macro components to the runtime Trans",
      macroOpts: {
        linguiConfig: makeConfig(
          {
            macro: {
              jsxPackage: ["@lingui/vue/macro"],
              jsxRuntime: "vue",
            },
            runtimeConfigModule: {
              Trans: ["@lingui/vue", "Trans"],
              useLingui: ["@lingui/vue", "useLingui"],
            },
          },
          { skipValidation: true },
        ),
      },
      code: `
        import { Trans, Plural, useLingui } from '@lingui/vue/macro';

        // Vue SFC compiled in dev mode: bindings are returned to the template
        export default {
          setup() {
            const { t } = useLingui();
            const __returned__ = { Trans, Plural, t };
            return __returned__;
          },
        };

        // inline template (production): components referenced as values
        createVNode(Trans, { id: "x" });
        createVNode(Plural, { id: "y" });
        <Trans>Hello World</Trans>;
      `,
    },
    {
      name: "should not point non-JSX references of macro components to the runtime Trans outside of the vue runtime",
      code: `
        import { Trans, Plural } from '@lingui/react/macro';

        const T = Trans;
        const P = Plural;
        <Trans>Hello World</Trans>;
      `,
    },
    {
      name: "should detects macro imported from config.macro.jsxPackage",
      macroOpts: {
        linguiConfig: makeConfig(
          {
            macro: {
              jsxPackage: ["@my-lingui/macro"],
            },
          },
          { skipValidation: true },
        ),
      },
      skipBabelMacroTest: true,
      code: `
        import { Trans } from '@my-lingui/macro';
        <Trans>Hello World</Trans>;
      `,
    },
  ],
})
