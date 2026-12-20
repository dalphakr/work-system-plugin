# PdfCraft for Work System

**Plugin 0.2.0** brings [PdfCraft 0.23.2](https://github.com/storytold/pdfcraft/releases/tag/v0.23.2), the PDF editor in the [ArtCraft suite](https://github.com/storytold/artcraft), to a Work System file tab. It runs the upstream WebAssembly application and both OCR models locally. Use it to find text, review annotations, rearrange pages, fill forms and recognize scanned pages.

## Install and open

1. In **Custom Apps → Browse plugins**, find **PdfCraft**, review the version and permissions, then choose **Install** and **Add**. For a manual install, get [pdfcraft.zip](https://github.com/dalphakr/work-system-plugin/releases/latest/download/pdfcraft.zip) and choose **Custom Apps → + → Add plugin… → Package**. Check that the package you select is version 0.2.0.
2. Open a project PDF. If the built-in reader is the default, use **Open with → PdfCraft**. The plugin's Global screen lists accessible project PDFs.
3. Use a Work System version that supports the Craft file export, settings and desktop actions. The editor needs WebAssembly SIMD, WebGL 2 and gzip decompression. The browser works offline after installation. The optional Agent CLI needs the pinned binary in its cache or permission to download it on first use.

## Choose where to save

The only registered source format is **.pdf**. Work System controls file access, conflict handling and the destination dialog.

| Task | How it works |
| --- | --- |
| Edit the project PDF | Changes autosave after input settles. **Save** flushes changes to the same file with a revision check. Resolve external changes in Work System. Close unrelated PdfCraft tabs before saving the original. |
| Copy the linked project file | **Save a copy** in the Work System bar saves pending source edits first, then reads the project file. Use it while the linked project PDF is active. |
| Create another PDF | In a writable PDF tab, use **File → New blank PDF** or create a PDF from images. Choose **Save** in the new document and select its destination. Creating a tab alone sends no output. |
| Use **Save as…** | PdfCraft sends its PDF bytes to the host as a separate file. Further saves in that editor tab also prompt for a separate destination. Reopen the project PDF to resume in-place edits. If you cancel, retry Save before closing the tab. |
| Export text or images | Choose **Export to text…** or **Export to image…** and confirm the range. Text produces a .txt file. Page images use PNG, JPEG or TIFF. Work System asks for one destination per output. Canceling a batch stops its remaining prompts. |
| Extract embedded images | Choose **Export All Images**. Each embedded image is saved once, with a minimum size filter available. The engine keeps JPEG images as JPEG and emits other images as PNG. |

Export and Save As never grant access to a new project path. An engine progress message can precede the host's decision. Confirm the destination in Work System. Preview, historical revisions, attachments and read-only views cannot write the original. Open a password-protected document in a File tab to use PdfCraft's own password prompt.

## Annotations, preferences and the Agent

* Embedded PDF comments travel with the PDF. A Work System comment refers to a physical page, selected pages or an annotation number. A missing page is marked outdated. Reordering pages or deleting a single annotation can change the meaning of a numbered anchor.
* Local settings follow the member, workspace and plugin on this device. They include reading defaults, rulers, page shadows, tool choices, annotation styles, font sizes and a custom author. Work System supplies the initial theme. The editor starts in English unless a saved language overrides it. Some settings, including author and comment styles, are written on the engine's periodic settings flush. Preview keeps no preferences.
* The plugin filters the app's configuration before persisting it. Document bytes, passwords, saved signatures, certificates, recent files, custom actions and output paths are excluded.
* [The Agent skill](skills/pdfcraft/SKILL.md) uses the matching macOS or Linux CLI. Work System shares bounded page, selection, tool and view metadata for the linked PDF. The skill explains how to inspect saved text, render pages and verify requested edits.

## When to use the desktop editor

Choose **Open in PdfCraft desktop** for the linked project file on a supported host with PdfCraft installed. Work System handles this explicit handoff. Native printing, operating-system certificate stores, local cross-PDF links, external converters, Tesseract and native path pickers depend on the desktop environment. In the pinned web release, Office and XFDF exports require a path picker before the app supplies bytes. Adding or replacing an image on an existing page also needs desktop support. Creating a new PDF from images works in the browser.

Embedded images and attachments are part of the PDF. The web engine has no automatic external media relinking API. The plugin does not fetch arbitrary URLs or local paths named by a document. Browser OCR uses the bundled in-thread fallback and may be slow on large scans.

## Verification and licensing

Run `pnpm run check`, `pnpm run build` and `pnpm run pack` in this folder. The shared kit verifies the pinned [web archive](https://github.com/storytold/pdfcraft/releases/download/v0.23.2/pdfcraft-web-0.23.2.zip) and writes `build/pdfcraft.zip`. The WASM is unchanged. The loader binds the Work System canvas, restricted settings store and packaged OCR resources.

Headless Chrome checks with synthetic PDFs and a simulated host covered conditional writes, saving blank and image-based PDFs, separate PDF copies, cancellation and retry, text, PNG, JPEG and TIFF exports, annotation reopening and preference restoration. Extracting the embedded PNG returned the same bytes as the imported image. **Save a copy** returned an exact copy of the clean source. The desktop request was intercepted in the test host. No native application was launched.

The upstream [source](https://github.com/storytold/pdfcraft/tree/v0.23.2) is available under [MIT](https://github.com/storytold/pdfcraft/blob/v0.23.2/LICENSE-MIT) or [Apache-2.0](https://github.com/storytold/pdfcraft/blob/v0.23.2/LICENSE-APACHE). The package includes upstream notices, attribution, third-party licenses and OCR model licenses in `licenses`. App and document icon credits are in `assets`.
