# Porting a Craft application

Start with [GridCraft](../gridcraft), the [adapter type](types.ts) and the kit's [responsibility map](README.md). Keep reusable lifecycle code in the kit and the engine's command names in its own package.

## 1. Inspect the actual release

Pin the engine archive URL and SHA-256 in the plugin's `build.mjs`. Confirm its license, attribution, asset permissions, entry module, WASM, fonts and auxiliary data. Supply the original license files to `buildCraftPlugin`. Test in the host's sandbox early. Desktop filesystem access, persistent browser storage and native services may be unavailable there.

- Use the default entry discovery for a standard Trunk build. For custom entry points, supply `entry` with `glue` and `wasm`. Use `wrapGlue` for launchers that need an explicit start call. The wrapper imports `craft-native`. See [EffectCraft](../effectcraft/build.mjs).
- Normalize split releases in `transformFiles`. Keep engine bytes intact. Ensure each additional download is pinned and verified. See [PdfCraft](../pdfcraft/build.mjs).
- Keep UI dependencies on the kit's copy of React. Let the build choose gzip or Zstandard. When decoding, consume just the typed array's byte range.
- For large files, use a streaming local server in tests. Exercise the installed archive under the host's real sandbox rules before publication.

## 2. Declare the file contract

Create `plugin.json` with a stable name, version, description, local icons and file types. Match each extension to File and Preview screens. Add Global for the project list. Use the same lowercase identifier throughout. Declare the category, in-place writers and conditional formats in [directory.json](../../docs/catalog.md). Confirm the generated labels agree with the adapter.

Use `save: "app"` for the engine's own format, `save: { encode: format }` for an explicit same-format writer, and omit `save` for read-only imports. Implement `canSaveOpened` if a specific document can be repaired, downgraded or missing private editing data. Recompute this on every open. A document may narrow the user's existing access.

### Source-preserving saves

An adapter can implement `transformSave(page, name, encoded)` for the linked file. The kit passes the linked name and the bytes from the engine save or the configured encoder. Return the complete replacement as a nonempty Uint8Array. Reject an unsupported change to leave the edit pending. Save As and separate exports do not use this hook. Keep the original bytes and a model snapshot per open. Compute the complete change from that snapshot on each attempt, including undo, retries and repeated saves. An engine event or a successful transform cannot establish that the host accepted a write.

For Office packages, call `openOpc(bytes)` from [opc.ts](opc.ts). Use exact names such as `word/document.xml` with `has`, `read` or `text`. Call `rewrite` with a map of changed names to UTF-8 strings, byte arrays or explicit removals (`null`). The helper validates archive structure and CRCs and copies untouched records verbatim. The adapter must validate document type, edit coverage, relationships, signatures specific to its format and all dependent changes. Refuse source edits on validation failure. The helper accepts classic single-disk stored or deflated ZIPs with up to 4,096 members, 100 MiB compressed, 64 MiB per part and 128 MiB expanded. Ambiguous paths, percent escapes, unsupported encodings, encryption, ZIP64 and signed OPC packages are rejected.

A `folderMember` binds storage to the exact listed child while the adapter receives the outer name. Keep the original single-file route and use the linked name for engine events. For authorized sidecars use the separate `work-system/files/companions` and `work-system/files/writeCompanion` requests through `bindHost`. Supply the current project file URI to both. Check the observed versions with normal reads, retain the observation token, and verify the conditional write acknowledgement before refreshing the baseline. Never substitute a different target or fall back to ordinary writes.

### Conflict targets and companion writes

Implement `canOverwrite(page, name, bytes)` to validate a replacement without opening it in the live editor. The kit rereads the linked file and checks the exact ETag before capturing an overwrite or restoring edits over unseen disk content. Return true only for a verified, writable target. Rejection, a missing validator for different bytes, or a changed ETag keeps the conflict pending. The host still enforces the conditional write.

For a writable companion paired with a non-writable original, implement `flushSeparate(page)`. Call `window.workSystemCraft.markSeparateDirty()` synchronously on every possible change before debouncing. Use `window.workSystemCraft.flush()` for the timer. The kit joins pending companion saves on blur and close. Return true from `flushSeparate` only after verifying the commit or confirming no change. Never call workspace flush from inside this hook. Failure leaves the edit pending. The kit will call the hook again for an edit received during the earlier save. Keep the original file's format guard in place.

## 3. Connect editing and collaboration

- Bind each open, inspect and save to the correct document ID. Cover same-name reloads and a second app-internal window. Preserve command order during initialization. Releasing a dirty document can require waiting for an engine dialog.
- Include changes merged into a single undo step in the inspection token. Report active editors and modals as busy. Handle permission revocation during editing. Use `readOnly` for additional protection when an engine cannot undo a gesture.
- Pass shell shortcuts through to Work System. Keep native text composition intact. Return the supported file commands from `fileShortcuts`. Handle ordinary text and navigation separately in a word processor.
- Return a compact, JSON-safe place for `selection`. Implement `reveal` and `missing` for the same reference. Use real engine identifiers where possible. Choose a document or canvas anchor when exact geometry is unavailable.
- Bound the Agent's `context` to the active document and selection. If the editor needs a separate reference asset, acquire it through the host's existing grants in `bindHost`. Never replace that reference with the output.
- Add an English skill and a CLI launcher. Pin archive digests for supported platforms. Keep native CLI work separate from the screen. Explain any exports, external media or machine-specific features outside the guest.

## 4. Separate file operations

Use `window.workSystemCraft.exportFile(name, bytes)` for exports, rendered frames and alternate formats. Check its boolean result. Preserve the active document identity and dirty flag after every attempt, including a cancel. Give each output a file name and use the format the member picked. Check PDF text extraction and font coverage, image dimensions and video decoding with an independent reader.

Reopen selected assets with `projectFile(uri)`. A reference is usable only in the open project with current read access. Check the media identity, handle moved files and keep missing or revoked media offline. Editors that embed copies should say so in their README. Use `preferences` for device settings and `remember` for document state. Never store file payloads, private keys or access tokens there.

Provide `print` for printable documents. Return PDF, PNG or JPEG bytes from the linked document without invoking the export dialog. The kit handles printing. Leave tab and pane placement to **⋮ → Open in** in Work System. For video work, provide `background` and pass a self-contained snapshot to `workSystemCraft.background`. See the [host contract](../../docs/file-workspace.md).

## 5. Prove the round trip

Use a synthetic multi-part document with a known expected value. Inspect the packaged screen, make one real edit, flush, then reopen the resulting bytes in a new frame. Check unrelated sheets, layers or metadata. Exercise undo, rapid edits, reload, conflict resolution, read-only imports, previews, attachments, historical versions and revoked access. A rejected write must preserve the original. Check Global search, comment restoration, host shortcuts and the Agent context after a selection change.

Add tests for fallback, invalid data and mismatched outputs. Run `pnpm run check` and `pnpm run pack` inside the plugin folder. Run the complete [release checks](../../docs/release.md) before publishing.
