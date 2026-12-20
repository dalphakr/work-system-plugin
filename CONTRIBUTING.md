# Contribute a Work System plugin

You can add a standalone app, a thread tool or a file handler. A plugin can use a framework of your choice or plain HTML and JavaScript. See [Register a plugin](docs/catalog.md) for an example, the directory schema and the archive checks.

For a file editor, read [Working with project files](docs/file-workspace.md) before adding an import, save or export command.

## Start a contribution

Fork this repository, create a branch and pick a stable, unique plugin ID. Put the plugin in `plugins/<id>/`. Reuse the folder for future versions so existing installations can recognize the package. For a change to someone else’s plugin, explain the reason and the compatibility impact in the pull request.

Include the following files.

| Path | Purpose |
| --- | --- |
| `README.md` | Describe the tool, supported screens, permissions, install and usage steps, test commands, maintainer contact and limitations. |
| `plugin.json` | Declare the package name, version, screens and optional file types. |
| `directory.json` | Set a category and, for editors, distinguish writable and conditional extensions. |
| `package.json` | Supply reproducible `pack` and `check` commands. Keep dependencies scoped to your folder where possible. |
| Source, tests and notices | Include the code, required assets, license terms and applicable third-party attributions. |

Explain any domains, Agent skills, binaries, external programs and device access. Use synthetic data in examples. Never include access tokens, credentials or files from private workspaces. Only submit material you have permission to distribute.

## Test your plugin

Use Node.js 22.24 or a compatible newer version, pnpm 12.23.0, Git and `zip`. Run `node scripts/bootstrap.mjs` in a clean checkout. It installs the pinned host packages and workspace dependencies. Update the lockfile for dependency changes and test again from a clean checkout.

```sh
pnpm run check:catalog
pnpm --filter ./plugins/team-calendar run check
pnpm --filter ./plugins/team-calendar run pack
node scripts/directory.mjs --verify team-calendar
node scripts/plugin-index.mjs
```

Replace `team-calendar` with your ID. Try the generated ZIP in a separate test workspace. Check installation, permission denial, cancellation, errors and removal. For an editor, include a round trip and a read-only example. Document what must remain intact if an operation fails. For updates, test the previous version's files and settings.

## Submit a pull request

Describe the member workflow, compatibility, permissions and test results. Attach screenshots for visible changes. Keep credentials and private paths out of the PR. Include the source and updated directory index. Keep generated ZIPs, dependencies and build caches out of Git.

A maintainer reviews the changes and the package produced by the build. Merging a PR updates the source tree. Installation through the app becomes available when the package is included in a [published release](docs/release.md).

## Report a problem

For public bugs, include the plugin ID, plugin and host versions, operating system, reproduction steps and expected outcome. Follow the [security policy](https://github.com/dalphakr/work-system/security/policy) for private reports.
