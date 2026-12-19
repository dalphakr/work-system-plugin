# Craft plugin kit

The shared kit connects an application engine to Work System. Each plugin supplies one [adapter](types.ts), its manifest, entry points and any engine-specific bridge. The [adapter guide](../../docs/adapter-guide.md) explains how to add another application.

| Responsibility | Implementation |
| --- | --- |
| Pinned release, JS glue, engine compression, self-contained HTML and ZIP | [build.mjs](build.mjs), [notices.mjs](notices.mjs) |
| Page API, readiness, save events and WebAssembly startup | [craft-engine.ts](craft-engine.ts) |
| Project list and open action | [global-screen.tsx](global-screen.tsx), [global-resource.ts](global-resource.ts) |
| Host initialization, file tabs, preview, comments and Agent context | [file-screen.tsx](file-screen.tsx), [host.ts](host.ts) |
| Conditional writes, reloading, drafts and conflicts | [document-sync.ts](document-sync.ts), [file-resource.ts](file-resource.ts) |
| Keyboard routing and read-only guards | [host-keys.ts](host-keys.ts), [read-only.ts](read-only.ts) |

## Engine contract

The normal bridge listens to a `data-host="page"` canvas and calls `window[id]` through `CraftPage`. The engine identifies itself with an app-specific ready event. A custom bridge can adapt another ABI. The build bundles the verified engine bytes in `file.html` and reuses the file entry point for Preview. The Global list runs separately without loading the engine.

Loading an original file, selecting a reference image and moving around a document are reads. Mutations must target the project file identified by the current host URI. Wait for the correct document to open before advertising that it can be saved. On a save, capture the bytes of the bound document and keep its format. The host acknowledges a revision only after the resource write succeeds.

Most engines distinguish a dirty document from an undo back to a saved state. A separate export can clear that same flag. The kit tracks the engine's last save independently of the bytes committed to Work System. An export cannot resolve a pending file write. Engines that report multiple documents or exports with identical flags need their own document filter.

## Local checks

Run `pnpm run check` from this folder for type checks, formatting, and the sync, read-only, keyboard and packaging tests. After a shared change rebuild every ZIP from the root and recheck each installed plugin. See [Releases](../../docs/release.md).
