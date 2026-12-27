# Craft plugin kit

The shared kit connects an application engine to Work System. Each plugin supplies one [adapter](types.ts), its manifest, entry points and any engine-specific bridge. The [adapter guide](adapter-guide.md) explains how to add another application.

| Responsibility | Implementation |
| --- | --- |
| Pinned release, JS glue, engine compression, self-contained HTML and ZIP | [build.mjs](build.mjs), [notices.mjs](notices.mjs) |
| Page API, readiness, save events and WebAssembly startup | [craft-engine.ts](craft-engine.ts) |
| Project list and open action | [global-screen.tsx](global-screen.tsx), [global-resource.ts](global-resource.ts) |
| Host initialization, file tabs, preview, comments and Agent context | [file-screen.tsx](file-screen.tsx), [host.ts](host.ts) |
| Conditional writes, reloading, drafts and conflicts | [document-sync.ts](document-sync.ts), [file-resource.ts](file-resource.ts) |
| Device preferences, document links, exports and printing | [workspace.ts](workspace.ts), [host contract](../../docs/file-workspace.md) |
| Keyboard routing and read-only guards | [host-keys.ts](host-keys.ts), [read-only.ts](read-only.ts) |

## Document controls

Register callbacks with [setFileActions](menu.ts) once the document is ready and dispose of them when it closes. The host owns the file header and the single overflow menu. Keep panel actions and contextual tools next to the selection. Implement `preview` with document content and reading navigation only. If an engine must open the file to render a preview, the kit keeps its canvas inert and outside the reading surface.

### Header groups

Import `FileAction` and `setFileActions` from `@work-system/craft-plugin-kit/menu`. Use `placement: "center"` for navigation and `placement: "toolbar"` for right-side commands. Unplaced commands remain in More. Keep a dropdown's rows together with the same `menu` and placement. The first row sets the trigger's `menuIcon`, falling back to its own `icon`. See the [icon names](menu-icons.ts). Set `separator: true` on the first row to start a toolbar group or on a later row to divide menu sections. A `shortcut` displays a keyboard hint. The adapter still handles the key.

The host folds labels and moves whole menus into More when space runs out. Use `presentation: "icon"` for tools that always show a symbol. Publish `checked` on the active tool or choice, and update `disabled` when availability changes. Republish the list on live changes with the same owner. If the editor provides its own narrow controls, omit the corresponding center actions while those controls are present.

A standalone `counter: { current, total }` accepts a one-based integer in `run(value)`. On an older host the callback can receive no value and open the editor's existing chooser. A zoom dropdown uses `menuValue` such as `"88%"` on its rows. For a named picker, keep a normal menu as the legacy fallback and set `navigation` to `"previous"`, `{ menu, name, current, total }` on each choice, or `"next"`. Its counter is display-only. Each choice invokes its own callback with no arguments. Keep names within 32 characters and labels within 80. The kit retries an unsupported registration once with the legacy toolbar description.

Follow the [source build instructions](engine-build.md) for engines adapted with `engine.patch`. Check both the host commands and the remaining engine menus against the pinned upstream source.

## Engine contract

The normal bridge listens to a `data-host="page"` canvas and calls `window[id]` through `CraftPage`. The engine identifies itself with an app-specific ready event. A custom bridge can adapt another ABI. The build bundles the verified engine bytes in `file.html` and reuses the file entry point for Preview. The Global list runs separately without loading the engine.

Loading an original file, selecting a reference image and moving around a document are reads. Mutations must target the project file identified by the current host URI. Wait for the correct document to open before advertising that it can be saved. On a save, capture the bytes of the bound document and keep its format. The host acknowledges a revision only after the resource write succeeds.

Most engines distinguish a dirty document from an undo back to a saved state. A separate export can clear that same flag. The kit tracks the engine's last save independently of the bytes committed to Work System. An export cannot resolve a pending file write. Engines that report multiple documents or exports with identical flags need their own document filter.

## Files, media and printing

Use `window.workSystemCraft` after host initialization. Its `resourceUri` tracks the current document. `projectFile(uri)` reads a file in the same project under current permissions. Use `remember` and `recall` for document metadata and `preferences` for display settings. Keep media bytes out of both stores.

Use `exportFile(name, bytes)` for one independent output and check the returned boolean. An adapter with a detached document can implement `saveSeparate(page)`. Return `undefined` to save the linked original as usual. Return `true` or `false` for a separate save accepted or canceled by the host. Only explicit Save consults this hook. Autosave and blur must never ask for a destination.

The kit offers **Save a copy** for the linked file. It flushes pending edits and reads back the stored bytes. **Print…** uses the adapter’s current document. Work System manages tabs and panes through **⋮ → Open in**. A job adapter can render a snapshot after the originating tab closes.

## Local checks

Run `pnpm run check` from this folder for type checks, formatting, and the sync, read-only, keyboard and packaging tests. After a shared change rebuild every ZIP from the root and recheck each installed plugin. See [Releases](../../docs/release.md).
