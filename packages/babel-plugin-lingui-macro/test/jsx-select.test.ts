import { macroTester } from "./macroTester"
describe.skip("", () => {})

macroTester({
  cases: [
    {
      code: `
        import { Select } from '@lingui/react/macro';
        <Select
          value={count}
          _male="He"
          _female={\`She\`}
          other={<strong>Other</strong>}
        />;
      `,
    },
    {
      code: `
        import { Select } from '@lingui/react/macro';
        <Select
          id="msg.select"
          render="strong"
          value={user.gender}
          _male="He"
          _female={\`She\`}
          other={<strong>Other</strong>}
        />;
      `,
    },
    {
      name: "Select should support JSX elements in cases",
      code: `
        import { Select, Trans } from '@lingui/react/macro';
        <Select
          value="happy"
          _happy={
            <Trans>Hooray! <Icon /></Trans>
          }
          _sad={
            <Trans>Oh no! <Icon /></Trans>
          }
          other="Dunno"
        />
      `,
    },
    {
      code: `
        import { Select } from '@lingui/react/macro';
        <Select
          id="msg.select"
          render="strong"
          value={user.gender}
          _male="He"
          _female={\`She\`}
          other={otherText}
        />;
      `,
    },
    {
      name: "Select should throw when a case is a fragment",
      code: `
        import { Select } from '@lingui/react/macro';
        <Select
          value={change}
          _joined={<><b>{name}</b> joined</>}
          other="Unknown"
        />;
      `,
      shouldThrow: true,
    },
    {
      name: "Numbers and `offset` are plain cases of Select",
      code: `
        import { Select } from '@lingui/react/macro';
        <Select
          value={status}
          _0="Draft"
          _1="Published"
          _step_2="Second step"
          _offset="Offset"
          other="Unknown"
        />;
      `,
    },
  ],
})
