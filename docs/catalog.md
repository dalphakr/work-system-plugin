# Register a plugin

The directory lists installable Work System screen packages. Each contribution lives in `plugins/<name>/`. The catalog discovers these folders automatically. Choose your own UI framework and build tools. A standalone Global or Thread screen can ship without a file handler, icon, skill or editor kit.

## Start with a small screen

Create `plugins/team-calendar/plugin.json` with the metadata the host will read at install time.

```json
{
  "name": "team-calendar",
  "version": "1.0.0",
  "description": "Check the team's meeting schedule.",
  "interface": { "displayName": "Team Calendar" },
  "extensions": {
    "work-system": {
      "screens": [{ "type": "global", "resource": "index.html" }]
    }
  }
}
```

Add `plugins/team-calendar/directory.json`. This file controls the listing and stays in the repository.

```json
{
  "category": "Team & Planning"
}
```

Save the screen as `plugins/team-calendar/index.html`.

```html
<!doctype html>
<html lang="en">
  <meta charset="utf-8">
  <title>Team Calendar</title>
  <style>body { color-scheme: light dark; font: 1rem system-ui; padding: 1rem; }</style>
  <main hidden><h1>Team Calendar</h1><p>Monday at 10 AM · Weekly planning</p></main>
  <script>
    function receive(event) {
      const { jsonrpc, id, result } = event.data ?? {};
      if (event.source !== parent || jsonrpc !== "2.0" || id !== 1 || !result) return;
      window.removeEventListener("message", receive);
      parent.postMessage({ jsonrpc, method: "ui/notifications/initialized" }, "*");
      document.querySelector("main").hidden = false;
    }
    window.addEventListener("message", receive);
    parent.postMessage({
      jsonrpc: "2.0", id: 1, method: "ui/initialize",
      params: {
        protocolVersion: "2026-01-26",
        appInfo: { name: "Team Calendar", version: "1.0.0" },
        appCapabilities: {}
      }
    }, "*");
  </script>
</html>
```

Use the repository's Node and pnpm versions and the `zip` command. Run `node scripts/bootstrap.mjs` once in a clean checkout to install the pinned Work System packages and workspace dependencies. Run the following from the repository root to verify just this sample.

```sh
(
  set -eu
  cd plugins/team-calendar
  mkdir -p build
  zip -qX - plugin.json index.html > build/team-calendar.zip
)
node scripts/directory.mjs --verify team-calendar
```

This checks source registrations and validates the named ZIP without building the other plugins or writing release artifacts. In Work System, choose **Custom Apps → + → Add plugin… → Package**, select the ZIP and review the name, version and screens in a test workspace.

## Include the package in a clean build

The catalog reads `plugin.json`, `directory.json` and `build/<name>.zip`. It runs no contributor code. The full workspace build runs each package's `pack` script first. Supply a reproducible build command so maintainers can create the ZIP from source. A small example for `plugins/team-calendar/package.json` follows.

```json
{
  "name": "team-calendar",
  "version": "1.0.0",
  "private": true,
  "scripts": {
    "pack": "mkdir -p build && zip -qX - plugin.json index.html > build/team-calendar.zip"
  }
}
```

Add a `check` script for your own tests. Update the workspace lockfile with the pinned pnpm version when adding a workspace package. Commit source, reproducible build instructions, tests and attribution. Generated ZIPs, dependencies and the `artifacts/` directory stay out of source control.

## Listing fields

| Field | Source and rules |
| --- | --- |
| `name` | Use the same stable ID in the folder name, `plugin.json` and ZIP filename. Start with a lowercase letter and use 2–40 lowercase ASCII letters, digits or hyphens. |
| `version` | Use a numeric `major.minor.patch` up to 32 characters, without leading zeros in a component. Bump it when the package changes. The directory release comes from the repository's root `package.json`. |
| `displayName`, `description` | Supply a short description of 1–300 characters in the manifest. The display name comes from `interface.displayName` and defaults to the plugin name. It can contain 1–80 characters. The host prefers `extensions["com.openai"].interface` if present. |
| `category` | Required in `directory.json`. Choose an English label of 1–40 printable ASCII characters after trimming. Spaces and punctuation are allowed. |
| `extensions` | The catalog derives up to 160 unique extensions from `extensions["work-system"].fileTypes`. Use 1–20 lowercase ASCII letters or digits without a dot. Omitting file types produces `[]`. Different plugins may handle the same format. One plugin may declare a folder and a regular file with the same extension. Each kind and extension pair must be unique. The directory lists the extension once. The host registers both types on installation and preserves existing default choices. |
| `editable`, `conditional` | Optional arrays in `directory.json`, both defaulting to `[]`. A declared extension can appear once across both lists. Include it in `editable` for ordinary in-place saves or `conditional` if only some inputs can be saved in place. Omit read-only formats and exports. The host still controls write access. |
| `icon` | Optional. Reference a local file with `interface.composerIcon`, for example `./assets/calendar.png`. Include it in the ZIP. The generator can create a compact PNG thumbnail from a self-contained PNG or SVG. It omits unavailable thumbnails. |
| `size`, `sha256` | Calculated from the exact ZIP bytes. The host selects the release download URL. |

Only `category`, `editable` and `conditional` belong in `directory.json`. For example, a drawing tool that declares `drawing`, `vector` and a read-only `poster` type can use this listing.

```json
{
  "category": "Illustration",
  "editable": ["drawing"],
  "conditional": ["vector"]
}
```

## Package checks

- Put exactly one `plugin.json` at the ZIP root. Its parsed contents must match the source manifest. Declare one or more screens with nonempty UTF-8 HTML resources. Omit MCP server declarations and configuration files.
- Global and Thread screens take no extensions. File and Preview screens reference declared file types. Each file type needs a File screen. Preview is optional. A sidebar menu requires a Global screen. Include all referenced icons and required folder template files.
- Use a single-disk ZIP with stored or deflated entries, ASCII or UTF-8 flagged names and ordinary relative paths. Keep the ZIP and total expanded contents within 100 MiB each. ZIP64, path overrides, encrypted entries, links, conflicting paths and duplicate names are rejected. The reader checks sizes and CRCs in memory.
- The pinned Work System runtime checks the package manifest and entry points. Workspace libraries can add package checks for their own consumers. A standalone screen only needs the checks that apply to its declared capabilities.
- Use `node scripts/plugin-index.mjs` after editing a listing to rebuild the directory that readers browse on GitHub. The generator sorts entries by plugin ID. The v1 catalog supports up to 200 entries and 512 KiB. A failed package check stops publication of all new outputs.

## Review and verification

Include the maintainer contact, source and upstream versions, license and attribution, build and test commands, and a short test-workspace walkthrough in your contribution. Explain each screen, file format, write condition, permission, external domain, skill and known limitation that applies. Use synthetic examples. Follow the [contribution checklist](../CONTRIBUTING.md).

| Command from the root | What it checks or writes |
| --- | --- |
| `pnpm run check:catalog` | Source registrations and isolated catalog tests. No plugin builds. |
| `pnpm run check` | Catalog checks, per-plugin READMEs, generated directory and package tests. |
| `pnpm --filter team-calendar run pack` | Creates the sample ZIP using the workspace script. |
| `node scripts/directory.mjs --verify` | All previously built ZIPs without updating release files. Append one plugin ID for a focused check. |
| `pnpm run catalog` | Validates previously built packages and writes ZIPs, `catalog.json` and `SHA256SUMS` under `artifacts/`. |
| `pnpm run build` | Checks listings, runs workspace pack scripts serially and generates the catalog. |

For a release, verify the exact files listed in `SHA256SUMS` using `(cd artifacts && shasum -a 256 -c SHA256SUMS)` and follow the [release process](release.md).

## Create a folder document

In `extensions["work-system"].fileTypes`, declare `kind: "folder"`, the extension, the package’s template directory and the relative member paths required to recognize an existing document. The workspace registers the type on installation. The first eligible handler becomes the default for that kind and extension. Installing another handler preserves the existing choice. Project Files offers creation in its context menu when the local project is writable.

Keep the outer resource URI for opening the document and anchoring comments. Read it to obtain the host’s member list. Use the actual member URI and its own revision for drafts and conditional writes. Never infer a member from a basename or initialize a damaged document during a read. For a legacy single-file format, declare a separate file type with the same extension and verify both paths. See the [Design manifest](../plugins/figcraft/plugin.json) and [template](../plugins/figcraft/template/).
