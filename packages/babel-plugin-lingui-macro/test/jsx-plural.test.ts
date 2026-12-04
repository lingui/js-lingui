import { macroTester } from "./macroTester"

describe.skip("", () => {})

macroTester({
  cases: [
    {
      code: `
        import { Plural } from '@lingui/react/macro';
        <Plural
          value={count}
          offset="1"
          _0="Zero items"
          few={\`\${count} items\`}
          other={<a href="/more">A lot of them</a>}
        />;
      `,
    },
    {
      name: "Plural macro could be renamed",
      code: `
        import { Plural as Plural2 } from '@lingui/react/macro';
        <Plural2
          value={count}
          one={"..."}
          other={"..."}
        />;
      `,
    },
    {
      name: "Should preserve reserved props: `comment`, `context`, `render`, `id`",
      code: `
        import { Plural } from '@lingui/react/macro';
        <Plural
          comment="Comment for translator"
          context="translation context"
          id="custom.id"
          render={() => {}}
          value={count}
          offset="1"
          _0="Zero items"
          few={\`\${count} items\`}
          other={<a href="/more">A lot of them</a>}
        />;
      `,
    },
    {
      code: `
        import { Trans, Plural } from '@lingui/react/macro';
        <Plural
          value={count}
          one={
            <Trans>
              <strong>#</strong> slot added
            </Trans>
          }
          other={
            <Trans>
              <strong>#</strong> slots added
            </Trans>
          }
        />;
      `,
    },
    {
      name: "Should return cases without leading or trailing spaces for nested Trans inside Plural",
      code: `
        import { Trans, Plural } from '@lingui/react/macro';
        <Plural
              one={
                <Trans>
                  One hello
                </Trans>
              }
              other={
                <Trans>
                  Other hello
                </Trans>
              }
              value={count}
        />;
      `,
    },
    {
      code: `
        import { Plural } from '@lingui/react/macro';
        <Plural
          id="msg.plural"
          render="strong"
          value={count}
          offset="1"
          _0="Zero items"
          few={\`\${count} items\`}
          other={<a href="/more">A lot of them</a>}
        />;
      `,
    },
    {
      code: `
        import { Trans, Plural } from '@lingui/react/macro';
        <Trans id="inner-id-removed">
          Looking for{" "}
          <Plural
            value={items.length}
            offset={1}
            _0="zero items"
            few={\`\${items.length} items \${42}\`}
            other={<a href="/more">a lot of them</a>}
          />
        </Trans>
      `,
    },
    {
      code: `
        import { Plural } from '@lingui/react/macro';
        <Plural
          value={count}
          _0="Zero items"
          one={oneText}
          other={<a href="/more">A lot of them</a>}
        />;
      `,
    },
    {
      name: "With labeled expression as value",
      code: `
        import { Plural } from '@lingui/react/macro';
        <Plural
          value={{count: getCount()}}
          one={"oneText"}
          other={<a href="/more">A lot of them</a>}
        />;
      `,
    },
    {
      name: "Should pick only related attributes and pass thru other",
      code: `
        import { Plural } from '@lingui/react/macro';
        <Plural
          comment="Comment for translator"
          context="translation context"
          id="custom.id"
          render={() => {}}
          value={count}
          offset="1"
          _0="Zero items"
          few={"few value"}
          other={"other value"}
          data-sentry-source-file="file.tsx"
        />;
      `,
    },
    {
      name: "With labeled expression as value with ph",
      code: `
        import { Plural } from '@lingui/react/macro';
        import { ph } from '@lingui/core/macro';
        <Plural
          value={ph({count: getCount()})}
          one={"oneText"}
          other={<a href="/more">A lot of them</a>}
        />;
      `,
    },
    {
      name: "Should decode html entities in string options",
      code: `
        import { Plural } from '@lingui/react/macro';
        <Plural
          value={count}
          one="# R&amp;D item"
          other="# R&amp;D items"
        />;
      `,
    },

    {
      filename: `jsx-plural-select-nested.js`,
    },
    {
      name: "Should throw when an option is a fragment",
      code: `
        import { Plural } from '@lingui/react/macro';
        <Plural
          value={count}
          one={<><strong>#</strong> book</>}
          other="# books"
        />;
      `,
      shouldThrow: true,
    },
  ],
})
