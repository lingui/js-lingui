# Contributing

:tada: First off, thanks for taking the time to contribute! :tada:

The following is a set of guidelines for contributing to Lingui. These are mostly guidelines, not rules. Use your best judgment, and feel free to propose changes to this document in a pull request.

This project and everyone participating in it are governed by the [Code of Conduct](/CODE_OF_CONDUCT.md). We expect that all community members adhere to the guidelines within.

**Working on your first Pull Request?** You can learn how from this _free_ series [How to Contribute to an Open Source Project on GitHub](https://egghead.io/courses/how-to-contribute-to-an-open-source-project-on-github).

## Contributing to the docs

The documentation is based on [Docusaurus](https://docusaurus.io/) framework. Source inside the [website](https://github.com/lingui/js-lingui/tree/main/website) directory.

- Go to the `website` directory:

  ```sh
  cd website
  ```

- Install dependencies:

  ```sh
  pnpm install
  ```

- To build the docs, watch for changes and preview documentation locally at [http://localhost:3000/](http://localhost:3000/):

  ```sh
  pnpm start
  ```

- It's also possible to run `pnpm build` for single build. Incremental builds are much faster than the first one as only changed files are built.

- Please lint and validate the documentation before submitting any changes:

  ```sh
  pnpm lint
  pnpm checkFormat
  ```

## Contributing the code

Install the [pnpm][pnpminstall] version pinned in the root `package.json`. The website and each example have their own lockfile. Run `pnpm install` from the directory you intend to work in.

### Setup local environment

1. Clone project

   ```sh
   git clone https://github.com/lingui/js-lingui.git
   cd js-lingui
   ```

2. Install development packages. This project uses [pnpm workspaces](https://pnpm.io/workspaces), so running `pnpm install` installs all development packages and also dependencies for all workspaces (inside `packages/*` and `test/*`).

   ```sh
   pnpm install
   ```

3. Build packages. Several integration tests and packages depend on compiled distribution files (`dist/`) of workspace packages, so you must build them before running tests.

   ```sh
   pnpm release:build
   ```

4. Run tests

   ```sh
   # Watch mode
   pnpm exec vitest

   # Single run
   pnpm test
   ```

### Using development version in your project

After you successfully fix a bug or add a new feature, you most probably want to test it in a real-world project as soon as possible.

There are two documented ways to do this: first is a generic way described in the next paragraph, second uses the [React Native example](./examples/react-native).

#### Testing changes using Verdaccio

`jsLingui` uses [verdaccio](https://verdaccio.org/), a lightweight local NPM registry, to install local build of packages in examples. You can do the same in your project:

1. Start an isolated local registry from the repository root.

   ```sh
   registry_dir=$(mktemp -d)
   cp .github/verdaccio/config.yaml "$registry_dir/config.yaml"
   pnpm dlx verdaccio@6.5.2 --config "$registry_dir/config.yaml"
   ```

2. In a second terminal run `pnpm verdaccio:release`. This builds the packages and publishes a unique prerelease under the `local` tag.
3. In a disposable copy of the consumer project, append the registry settings from `.github/verdaccio/consumer.yaml` to its `pnpm-workspace.yaml` and run `pnpm update '@lingui/*' --tag local`.

### Recording a release

For a user-facing change, run `pnpm change` and commit the generated file in `.changeset/`. Describe the change for package users and select its semver impact. Preview pending releases with `pnpm change status`.

Maintainers run the **version-bump** workflow on `main` for a stable release or `next` for a prerelease. Review and merge the generated PR, then run **release** on the same branch and publish the GitHub Release tagged `v<version>`. All public packages share one version.

#### Testing changes using the React Native example

As an alternative to Verdaccio, you can use the example app for React Native included in the repo and test out the changes on iOS or Android.

The process is described in the [React Native example](./examples/react-native) readme.

### Finalize changes

Please make sure that all tests pass and linter doesn't report any error before submitting a PR (Don't worry though! If you can't figure out the problem, create a PR anyway, and we'll help you).

- `pnpm release:build` - Build all packages (required before running `pnpm test`)
- `pnpm lint:all` - Linting & Type testing
- `pnpm test` - Quick test suite (sufficient)
- `pnpm release:test` - Full test suite: builds packages, runs unit tests, e2e tests, and type tests (recommended)

`pnpm release:test` builds all packages, simulates creating packages for NPM, runs unit tests and finally runs integration tests using production build.

Now you can create PR and let CI service do their work!

> **Note**
> This project uses the [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) specification for commit messages and PR titles.

If you need any help, just raise an issue or submit a working draft of PR.

[pnpminstall]: https://pnpm.io/installation
