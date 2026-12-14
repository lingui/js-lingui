[![License][badge-license]][license]
[![Version][badge-version]][package]
[![Downloads][badge-downloads]][package]

# @lingui/vite-plugin

> Vite plugin that compiles Lingui message catalogs on the fly, so .po files can be imported directly

`@lingui/vite-plugin` is part of [Lingui][documentation]. Lingui is a lightweight, open-source internationalization (i18n) library for JavaScript and TypeScript. It brings compile-time macros and a CLI for message extraction to React, React Native, Vue, SolidJS, Astro, Svelte, and Node.js.

The plugin compiles catalogs when they are imported, so there is no `lingui compile` step to run. With `lingui({ macroTransform: true })` it also transforms Lingui macros natively via `@lingui/native-tools`, so no Babel or SWC plugin is needed for Lingui. With `lingui({ splitByChunk: true })`, it can also split compiled catalogs per output chunk so each route or lazy component downloads only the translations it uses.

## Usage

See the [Vite setup][installation] in the installation guide and the [Vite plugin reference][reference] (including [per-chunk catalog splitting][split-by-chunk]).

## License

This package is licensed under the [MIT][license] license.

[license]: https://github.com/lingui/js-lingui/blob/main/LICENSE
[documentation]: https://lingui.dev
[installation]: https://lingui.dev/installation#vite
[reference]: https://lingui.dev/ref/vite-plugin
[split-by-chunk]: https://lingui.dev/ref/vite-plugin#per-chunk-catalog-splitting
[package]: https://www.npmjs.com/package/@lingui/vite-plugin
[badge-downloads]: https://img.shields.io/npm/dw/@lingui/vite-plugin.svg
[badge-version]: https://img.shields.io/npm/v/@lingui/vite-plugin.svg
[badge-license]: https://img.shields.io/npm/l/@lingui/vite-plugin.svg
