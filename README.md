# Work System Plugins

A community collection of installable plugins for [Work System](https://github.com/dalphakr/work-system). Find a tool for your workspace or publish one for other teams to use.

[Browse the collection](plugins/README.md) · [Download packages](https://github.com/dalphakr/work-system-plugin/releases/latest) · [Contribute a plugin](CONTRIBUTING.md) · [Report an issue](https://github.com/dalphakr/work-system-plugin/issues)

## Install a plugin

1. Open **Custom Apps → Add plugin → Browse plugins** in Work System. Search by name or extension, or choose a category.
2. Click **Install** to review the plugin. Check what it opens, which screens it adds and which Agent skills it includes.
3. Select **Add** to make it available to your workspace. Open it from Custom Apps or from a supported project file. Use **Open with** when more than one app handles a format.

<img src="docs/directory.png" alt="Work System’s Browse plugins dialog with name and file type search, categories and package sizes" width="560">

**Manual installation** · On a compatible host, download the individual plugin ZIP from [Releases](https://github.com/dalphakr/work-system-plugin/releases/latest). Go to **Custom Apps → Add plugin → Package**, select the unopened ZIP and review it. The GitHub source archives contain the repository. For an existing installation, open **Plugin details → Releases → Upload new version**, review the replacement and click **Update**.

**Compatibility** · The in-app directory requires a Work System build with [directory support](https://github.com/dalphakr/work-system/pull/13). For project exports and linked media, use a host with [file workspace support](https://github.com/dalphakr/work-system/pull/14). For printing and background jobs, use a Work System build with [in-app file tools](https://github.com/dalphakr/work-system/pull/15). The 0.5.0 sources use [project file templates](https://github.com/dalphakr/work-system/pull/23), [linked resources](https://github.com/dalphakr/work-system/pull/27), [document navigation](https://github.com/dalphakr/work-system/pull/29), [job controls](https://github.com/dalphakr/work-system/pull/30) and [file synchronization fixes](https://github.com/dalphakr/work-system/pull/32). Work System 0.1.1677 predates the directory. Check each plugin’s README for operating system and graphics requirements. Updates are opt-in.

## Plugin directory

[Compare editor formats, default handlers and in-place save limits](docs/editor-formats.md)

[Explore all plugins](plugins/README.md) or [browse the source folders](plugins/). Each plugin has its own installation steps, examples, supported actions and known limitations. The in-app directory reflects the latest published release. The default branch may contain changes that are still under review.

| What you want to do | Where to start |
| --- | --- |
| Open a tool in the sidebar | Look for a **Global** screen. |
| Use an interactive tool in a conversation | Look for a **Thread** screen. |
| Work with project files | Check the plugin’s **File** and **Preview** screens, supported extensions and write conditions. |
| Let an Agent use the tool | Review the included **Skills**, their dependencies and any external services they call. |

## Share a plugin

A team dashboard, a diagram viewer and an interactive planning board can all live here. You can start with a standalone screen, add support for a file format or include skills that help an Agent work with your tool. Choose your own implementation and build tools.

Start with the [minimal package example](docs/catalog.md#start-with-a-small-screen). For editors, see [working with project files](docs/file-workspace.md). Read the [Work System plugin guide](https://work-system.dalpha.so/docs/plugins/build/) and [contribution checklist](CONTRIBUTING.md). Add a folder under [plugins/](plugins/), document your plugin and open a pull request. Maintainers review the source and package before including it in a release. The current directory accepts screen packages without a server executable. Project, ZIP and remote server connections still use the host’s existing installation flows.

## Releases and trust

The [latest catalog](https://github.com/dalphakr/work-system-plugin/releases/latest/download/catalog.json) pairs plugin versions with their ZIP sizes and SHA-256 digests. Work System checks downloads against this list. For a manual download, compare the ZIP with [SHA256SUMS](https://github.com/dalphakr/work-system-plugin/releases/latest/download/SHA256SUMS). See [the release process](docs/release.md) for publication details.

Keep credentials, private workspace content and personal files out of issues and pull requests. Report suspected security issues through the [Work System security policy](https://github.com/dalphakr/work-system/security/policy).

## License

The [repository license](LICENSE) and [notice](NOTICE) cover Work System's own code. Check each plugin's README and included license files for terms that apply to that package and its dependencies. See [third-party notices](THIRD_PARTY_NOTICES.md).
