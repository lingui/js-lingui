# Solid 2 compatibility fixture

This workspace tests the built `@lingui/solid` entry point, its types, Lingui macros through the Solid 2 Vite plugin, and basic server rendering. It runs alongside the package unit suite in CI.

From the repository root, build the Lingui packages first, then run:

```sh
yarn workspace lingui-solid2-compat test
yarn workspace lingui-solid2-compat check-types
```
