# PdfCraft for Work System

Plugin 0.1.0 runs [PdfCraft 0.23.2](https://github.com/storytold/pdfcraft/releases/tag/v0.23.2) in the File and Preview screens. It packages the release's WebAssembly application and the two OCR models. Open a PDF from a project or the plugin's file list. Use the app's menus, tool panels and command search to read, find text, annotate, organize pages, edit content or work with forms. The available tools depend on the document's permissions and the web runtime.

## Files and collaboration

* Work System owns the source, revision, save and conflict decisions. Keep one linked document per file screen. Split views of that document share the source. Close any unrelated PdfCraft tabs before continuing. Use the host to open another project file.
* Edits to writable working PDFs autosave after input settles. Use Work System Save to flush the pending edit. Resolve conflicts in Work System. Preview, attachments, historical versions and files without write permission cannot update the original.
* A Work System comment points to a physical page or selected pages. Page numbers follow the current document, so page reordering can change the content at an anchor. Embedded PDF annotations remain part of the file. The Agent receives a bounded description of the current page, selection, tool and view. The bundled skill describes how to inspect the saved PDF.
* Work System handles shell and file shortcuts first. Use the corresponding PdfCraft controls for shortcuts reserved by Work System. Use the in-app search field to find commands.
* Only an in-place PDF can update the source. Save As, exports, copies including applied redactions, and newly created documents are outside this save path. A PDF downloaded or marked saved inside the engine does not establish that a project write succeeded. Check host save status. Use the skill for separate outputs where authorized.

## Runtime and packaging

The screen needs WebAssembly SIMD, WebGL 2 and gzip decompression in the host web view. The host sandbox has no native file paths, system dialogs, persistent preferences, external network access or worker permission. Recognition uses PdfCraft's in-thread fallback. Large scans may take time. Desktop integrations such as OS file watching, external converters, native printing and certificate stores are outside this plugin. The optional CLI is separate from the viewer.

Run `pnpm run check`, `pnpm run build` and `pnpm run pack` in this plugin folder. The kit verifies the release archive, writes the screens under `dist` and packages `build/pdfcraft.zip`. The initial build needs the pinned archive in the kit cache or access to its release URL. The adapter maps the canvas name, supplies the packaged OCR assets and enables the web command API. The upstream application WASM is unchanged.

The release's MIT and Apache-2.0 texts, NOTICE, attribution and third-party license files are in `licenses`. Icon notices are in `assets`. The PdfCraft contributor artwork and PDF document icon come from the same tag.
