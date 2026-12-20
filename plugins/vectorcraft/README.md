# VectorCraft for Work System

[VectorCraft](https://getartcraft.com/apps/vectorcraft) is [ArtCraft](https://getartcraft.com/)'s open-source vector illustration app. Plugin **0.2.0** runs the [upstream v0.26.0 web engine](https://github.com/storytold/vectorcraft/releases/tag/v0.26.0) on the Work System canvas. Draw with the pen and shape tools, combine paths, edit type, organize layers, and work across artboards with paint, effects and undo history. The editor and eight bundled fonts load from the installed package.

## Install and open a drawing

1. In **Custom Apps → Browse plugins**, find **VectorCraft**, choose **Install**, review the screens and Agent skill, then select **Add**.
2. For manual installation, download [vectorcraft.zip](https://github.com/dalphakr/work-system-plugin/releases/latest/download/vectorcraft.zip) and select the unopened package in **Custom Apps → + → Add plugin… → Package**. Check the version before adding or updating the plugin.
3. Open a drawing from its project or the **VectorCraft** file list. Use **Open with** if several apps handle that format. Preview fits the art without editor panels. In a narrow File view, open panel flyouts from the collapsed dock.

Use a host with the file workspace bridge for separate outputs, local preferences, linked images and desktop handoff. The web editor requires WebAssembly SIMD and WebGPU or WebGL 2. Large drawings can use considerably more memory than their size on disk.

## Edit the source or create another file

| Action | Result |
| --- | --- |
| Work System Save or autosave | Writes the current drawing back to its original resource and format, subject to the checks below. |
| **Save a copy** in the host toolbar | Saves pending source edits first, then offers a byte copy of the stored file. |
| **Save As…** or the editor's **File** menu | Opens VectorCraft's format options, including native, AI and EPS. Confirm the options, then choose the separate destination in Work System. |
| **Export…** or the editor's export commands | Uses the engine's encoders for outputs such as PNG, SVG and PDF. The host handles each output separately. |

On a writable local project, the host can offer a new project path. Use Download when offered for a separate file on your device. Check warnings and reopen converted artwork before relying on it. Rasterization, font substitution and transparency flattening can change the result.

**Save As keeps the original Work System file connected.** The internal editor tab may show the output name. Source autosave still targets the original drawing, including after you cancel the output dialog. To edit the copy independently, open that copy from Work System. Use separate Work System tabs for separate project files. The host Save shortcut belongs to the source. A download produced by the web editor's own File menu goes through the output dialog.

### Source compatibility

| Original | In-place editing |
| --- | --- |
| `.vectorcraft`, `.drawcraft` | Native drawing. Gzip compression is preserved. Older documents may be upgraded to the current native version. |
| `.ai` | Requires a PDF-compatible container and an intact VectorCraft document restored by the engine. |
| `.eps`, `.epsf` | Requires a restored VectorCraft document and a single output without loss warnings. |
| All other registered formats | Read-only import. Use a separate native copy for edits. |

The [manifest](plugin.json) lists all 62 extensions reported by this release. They include SVG and SVGZ, PDF, templates, DXF, EPS and PostScript, EMF and WMF, Affinity and Corel formats, PSD and PSB, JPEG, PNG, TIFF, WebP and other raster formats. Support depends on file content, fonts and available artwork. A recognized extension alone does not establish fidelity.

The adapter checks the actual decoded format, warnings, changed or missing links, document identity, revision, companion files and write access. It rejects an unsafe source replacement, including an EPS edit that requires flattening. Undo the incompatible change or export separately. Preview, attachments and historical views cannot write the source.

## Link project images

Open **Project images…** in an editable drawing. Select the format and a visible file from the same project. **Place and link** creates an embedded image. **Replace selected** connects an existing selected embedded image. The picker accepts PNG, JPG, JPEG, WebP, GIF, TIF, TIFF and BMP when the engine recognizes an image without import warnings.

The drawing stores an embedded snapshot. On open or when the window regains focus, the plugin checks linked images in a clean drawing. **Refresh** checks them on demand. A changed image becomes an undoable edit and follows the drawing’s normal save rules. **Unlink** keeps the image on the canvas. If you have independently replaced or deleted it, the plugin leaves that object alone. To reconnect after an independent change, select the intended image again.

Up to 64 references are remembered locally for this member, workspace, plugin release and source. The plugin checks the current project listing and read permission again. A missing, moved or inaccessible source cannot overwrite the snapshot. Other members and copies receive the embedded artwork. They can set up their own links. Native disk paths and web URLs are never guessed or automatically fetched.

## Editor settings, comments and Agent

The plugin remembers selected editing preferences such as zoom behavior, anchor size and snapping tolerances, plus grid, rulers, smart guides, bounding box and control bar visibility. Preferences stay on this device for the member, workspace and plugin. The host supplies the theme. Recovery data, scripts, device paths and credentials are excluded.

Select artwork before adding a Work System comment. An anchor stores up to 128 object IDs. Returning to it selects and centers the artwork. Missing objects make the anchor outdated. Agent context includes the tool, units, color mode, artboards and details of up to 12 selected objects. The [Agent skill](skills/vectorcraft/SKILL.md) describes checked edits and exports using a separately pinned VectorCraft CLI. Its first use requires an official release download and a supported archive extractor.

## Desktop workflow

For native fonts, printing, desktop extensions, file-system links or desktop automation, use **Open in VectorCraft desktop** when offered for a writable local project. Work System flushes the current changes and asks before handing the source to the installed editor. Review the file there and save it back to the same project. Resolve any concurrent edit in Work System before continuing. The desktop application is installed separately. Native capabilities depend on that installation. The sandboxed web engine cannot run the external plug-in worker or access arbitrary local files.

## Build and verification

From this folder in the plugin workspace, run `pnpm run check`, `pnpm run build` and `pnpm run pack`. The installable archive is `build/vectorcraft.zip`. The build verifies the upstream web archive's SHA-256 and embeds its compressed engine and fonts.

Tests cover source eligibility, loss and revision checks, separate output routing, project image permissions, settings filtering, comments and CLI pins. Headless Chrome with a synthetic Work System host exercised the real engine's native, AI, EPS, PNG, SVG and PDF outputs and reopened each file. These samples do not establish full compatibility with every producer. Native launch, operating-system dialogs and third-party extensions require separate desktop verification.

## Upstream and licenses

[storytold/vectorcraft](https://github.com/storytold/vectorcraft/tree/v0.26.0) is licensed under [MIT](https://github.com/storytold/vectorcraft/blob/v0.26.0/LICENSE-MIT) or [Apache-2.0](https://github.com/storytold/vectorcraft/blob/v0.26.0/LICENSE-APACHE). The package includes both licenses, upstream NOTICE, third-party notices, font licenses and asset credits. The app tile uses the upstream artwork. The file icon is a recolored Lucide pen tool.
