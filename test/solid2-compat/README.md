# Solid 2 compatibility fixture

This workspace tests the built `@lingui/solid` entry point, its types, Lingui macros through both the Babel and native Vite transforms, async loading and errors, batched updates, streaming SSR, and hydration. It runs alongside the package unit suite in CI. The streaming test loads serializable catalog data before creating an i18n instance; Solid cannot serialize the instance itself.

From the repository root, build the Lingui packages first, then run:

```sh
yarn workspace lingui-solid2-compat test:e2e
yarn workspace lingui-solid2-compat check-types
```
