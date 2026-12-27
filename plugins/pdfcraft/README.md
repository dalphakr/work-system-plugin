# PDF Editor for Work System

Create a project PDF, fill in a form, add annotations or rearrange pages. PDF Editor can also recognize text offline.

![PDF Editor with a project file open in Work System](docs/editor.png)

**Source** · Adapted from [PdfCraft 0.23.2](https://github.com/storytold/pdfcraft/tree/1955e5635f37405e001a086eb00f06762d3296a7) ([repository](https://github.com/storytold/pdfcraft)). This plugin keeps the `pdfcraft` package ID for existing workspaces, links and skills. The Work System plugin icon is original artwork.

**Plugin 0.5.0** brings [PdfCraft 0.23.2](https://github.com/storytold/pdfcraft/releases/tag/v0.23.2), the PDF editor in the [ArtCraft suite](https://github.com/storytold/artcraft), to a Work System file tab. It runs the adapted WebAssembly editor and both OCR models locally. Use it to find text, review annotations, rearrange pages, fill forms and recognize scanned pages.

## Install and open

1. In **Custom Apps → Add plugin → Browse plugins**, find **PDF Editor**, review the version and permissions, then choose **Install** and **Add**. For a manual install, get [pdfcraft.zip](https://github.com/dalphakr/work-system-plugin/releases/latest/download/pdfcraft.zip) and choose **Custom Apps → Add plugin → Package**. Check that the package you select is version 0.5.0.
2. Open a project PDF. If the built-in reader is the default, use **Open with → PDF Editor**. The plugin's Global screen lists accessible project PDFs.
3. Use a Work System version that supports the Craft file export, settings and printing. The editor needs WebAssembly SIMD, WebGL 2 and gzip decompression. The browser works offline after installation. The optional Agent CLI needs the pinned binary in its cache or permission to download it on first use.

## Create a project PDF

Choose **PDF document** in the Project Files creation menu and enter the file name. Work System creates a single .pdf with one blank A4 page. Installing PDF Editor leaves the built-in reader and existing handler choices in place. Use **Open with → PDF Editor** to edit an existing PDF. The in-editor **Create PDF** action still creates a separate draft.

## Read and edit

The file header contains **Find in PDF**, **Annotate**, and **Fill & Sign**. When space runs out, open **⋮ → Tools**. Use **Find tools and commands…** there for the full native command search. **Edit PDF**, **All PDF tools** and **Toggle quick tools** open contextual controls.

Enter a page number in the header. Open the percentage menu to fit a page, fit its width or enter a custom zoom. In a narrow pane the controls sit at the bottom of the document. In a wide pane use **Pages** to navigate, reorder pages or switch to the outline, embedded annotations, attachments or layers. **Pages → Toggle thumbnails** reopens the list. Adjust the thumbnails at the bottom of the list. Use **View** for additional panels. For scanned pages use **Recognize text**.

**Annotate** and **Fill & Sign** change the PDF itself. **Annotate → Color** offers five presets. **More annotation colors…** keeps the full palette available. Select text to copy it, mark it or add a note. **Find in PDF** supports case-sensitive and whole-word matches.

**Add signature** and **Add initials** place visible marks. Draw, type, or choose an image. Use **Image → Scan** for the photo controls. In Draw, use **⌘Z** or right-click for Undo. **Save for later use** retains the mark within this editor session. Clear the checkbox to place the new mark once. These tools do not provide certificate-based signing.

Use the Work System **Comments** button or **⇧⌘M** to talk to teammates. Initials next to a visible PDF page or annotation open the corresponding Work System threads. They are separate from the PDF and its exports. A message preview renders the PDF pages directly without opening the editor.

Layer visibility is a viewing preference for the current document. Changing it alone does not rewrite the PDF's initial layer settings.

## Protect the original

PDF Editor opens a digitally signed PDF, a PDF with protected usage rights or a document that required structural repair in read-only mode. An empty signature field alone does not prevent editing. A password and the permissions it grants still apply. An unreadable document structure can prevent editing even when a page renders.

Normal edits use native PDF objects. An incremental save retains earlier revisions, which may contain replaced text. Replacing text or covering it with an annotation does not remove it from the file. Some operations such as deleting pages from an unsigned document require a full rewrite. Check the result before sharing.

## Choose where to save

The only registered source format is **.pdf**. Work System controls file access, conflict handling and the destination dialog.

| Task | How it works |
| --- | --- |
| Edit the project PDF | Changes autosave after input settles. **Save** flushes changes to the same file with a revision check. Resolve external changes in Work System. Save and close any separate drafts before saving the original. |
| Copy the linked project file | **⋮ → Save a copy** saves pending source edits first, then reads the project file. Use it while the linked project PDF is active. |
| Create another PDF | Choose **⋮ → Tools → Create PDF** and start with a blank PDF or images. Use **⌘S** in the draft and select a destination. The document selector switches between drafts and the original. |
| Use **⋮ → Export → PDF** | This uses **Save as…**. PDF Editor sends its PDF bytes to the host as a separate file. Further saves in that editor tab also prompt for a separate destination. Reopen the project PDF to resume in-place edits. If you cancel, retry Save before closing the tab. |
| Export text or images | Choose **⋮ → Export** and a format, then confirm the range. Text produces a .txt file. Page images use PNG, JPEG or TIFF. Work System asks for one destination per output. Canceling a batch stops its remaining prompts. |
| Export PDF annotations | With annotations in an editable PDF, use **Annotate → PDF annotations → More options → Export all to data file…**, search for **XFDF** in **Find tools and commands…**, or choose **⋮ → Export → PDF annotations**. Choose **Download** for a separate .xfdf file. This includes embedded PDF annotations only. Canceling leaves the original unchanged. |
| Extract embedded images | Choose **⋮ → Export → Embedded images…**. Each embedded image is saved once, with a minimum size filter available. The engine keeps JPEG images as JPEG and emits other images as PNG. |

A **Compressed PDF** is a separate output. If compression cannot reduce the file size, no copy is made.

Export and Save As never grant access to a new project path. An engine progress message can precede the host's decision. Confirm the destination in Work System. Preview, historical revisions, attachments and read-only views cannot write the original. Open a password-protected document in a File tab to use PdfCraft's own password prompt.

## Annotations, preferences and the Agent

* Embedded PDF comments travel with the PDF. A Work System comment refers to a physical page, selected pages or an annotation number. A missing page is marked outdated. Reordering pages or deleting a single annotation can change the meaning of a numbered anchor.
* Local settings follow the member, workspace and plugin on this device. They include reading defaults, rulers, page shadows, tool choices, annotation styles, font sizes and a custom author. Work System supplies the initial theme. The editor starts in English unless a saved language overrides it. Some settings, including author and comment styles, are written on the engine's periodic settings flush. Preview keeps no preferences.
* The plugin filters the app's configuration before persisting it. Document bytes, passwords, saved signatures, certificates, recent files, custom actions and output paths are excluded.
* [The Agent skill](skills/pdfcraft/SKILL.md) uses the matching macOS or Linux CLI. Work System shares bounded page, selection, tool and view metadata for the linked PDF. The skill explains how to inspect saved text, render pages and verify requested edits.

## Printing and format support

Choose **Print…** or press **⌘P** to print the latest saved PDF, including saved annotations. To compare views, open the Work System file menu (⋮) and choose **Open in → New tab** or **Open in → Split view**. The web engine can make a new PDF from images. It cannot replace page images or provide Office or form-data exports that require direct filesystem access.

Embedded images and attachments are part of the PDF. The web engine has no automatic external media relinking API. The plugin does not fetch arbitrary URLs or local paths named by a document. Browser OCR uses the bundled in-thread fallback and may be slow on large scans.

## Verification and licensing

Run `pnpm run check`, `pnpm run build` and `pnpm run pack` in this folder. The shared kit verifies the pinned [web archive](https://github.com/storytold/pdfcraft/releases/download/v0.23.2/pdfcraft-web-0.23.2.zip) and rebuilds the engine from the pinned source and [engine.patch](engine.patch) before writing `build/pdfcraft.zip`. See the [engine build instructions](../craft-kit/engine-build.md). The loader binds the Work System canvas, restricted settings store and packaged OCR resources.

Checks of the previous engine in headless Chrome with synthetic PDFs and a simulated host covered conditional writes, saving blank and image-based PDFs, separate PDF copies, cancellation and retry, text, PNG, JPEG and TIFF exports, annotation reopening and preference restoration. Extracting the embedded PNG returned the same bytes as the imported image. **Save a copy** returned an exact copy of the clean source.

The upstream [source](https://github.com/storytold/pdfcraft/tree/v0.23.2) is available under [MIT](https://github.com/storytold/pdfcraft/blob/v0.23.2/LICENSE-MIT) or [Apache-2.0](https://github.com/storytold/pdfcraft/blob/v0.23.2/LICENSE-APACHE). The package includes upstream notices, attribution, third-party licenses and OCR model licenses in `licenses`. App and document icon credits are in `assets`.
