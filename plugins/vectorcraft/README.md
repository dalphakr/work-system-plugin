# Vector for Work System

Create a **Vector artwork** (.ai) file from Project Files. Draw paths, arrange groups and edit artboards. Open compatible Illustrator AI and EPS originals in place.

![Vector with a project file open in Work System](docs/editor.png)

**Source** · Adapted from [VectorCraft 0.26.0](https://github.com/storytold/vectorcraft/tree/8b3e132210d20a4a8fbeb26c6a13215ad2b0c005) ([repository](https://github.com/storytold/vectorcraft)). This plugin keeps the `vectorcraft` package ID for existing workspaces, links and skills. The Work System plugin icon is original artwork.

[VectorCraft](https://getartcraft.com/apps/vectorcraft) is [ArtCraft](https://getartcraft.com/)'s open-source vector illustration app. Plugin **0.5.0** adapts the [upstream v0.26.0 web engine](https://github.com/storytold/vectorcraft/releases/tag/v0.26.0) on the Work System canvas. Draw with the pen and shape tools, combine paths, edit type, organize layers, and work across artboards with paint, effects and undo history. The editor and eight bundled fonts load from the installed package.

## Install and open a drawing

1. In **Custom Apps → Add plugin → Browse plugins**, find **Vector**, choose **Install**, review the screens and Agent skill, then select **Add**.
2. For manual installation, download [vectorcraft.zip](https://github.com/dalphakr/work-system-plugin/releases/latest/download/vectorcraft.zip) and select the unopened package in **Custom Apps → Add plugin → Package**. Check the version before adding or updating the plugin.
3. Open a drawing from its project or the **Vector** file list. Use **Open with** if several apps handle that format. Preview fits the art without editor panels. On narrow canvases, use **Properties** or **Layers** to open one inspector at a time.

Use a host with the file workspace bridge for separate outputs, local preferences and linked images. The web editor requires WebAssembly SIMD and WebGPU or WebGL 2. Large drawings can use considerably more memory than their size on disk.

## Work on the canvas

The Work System header identifies the project file. Use the artboard menu to move between boards. In narrow views the picker moves onto the canvas. The zoom control at the bottom right fits one artboard or the entire drawing. The tool rail includes Selection, Direct Selection, Pen, shapes, Type, Artboard and navigation tools. Open a tool group for related tools or double-click a tool for its options.

Open **⋮ → Tools** for Object, Type, Select, Effect, View and Panels. Each group has an **All commands** list with the native shortcuts and current availability. Use **Edit** for clipboard, colors and keyboard shortcuts, **Document** for placement, file information and additional output commands, and **Panels** for workspaces, toolbars and libraries. **Preferences** opens the editor settings. **View → Toggle status bar** restores the detailed native readouts.

## Edit the source or create another file

| Action | Result |
| --- | --- |
| Work System Save or autosave | Writes the current drawing back to its original resource and format, subject to the checks below. |
| **Save a copy** in the file menu | Saves pending source edits first, then offers a byte copy of the stored file. |
| **⋮ → Export → Save as…** | Opens Vector's format options, including native, AI and EPS. Confirm the options, then choose the separate destination in Work System. |
| **⋮ → Export** | Uses the engine's encoders for outputs such as PNG, SVG and PDF. The host handles each output separately. |

On a writable local project, the host can offer a new project path. Use Download when offered for a separate file on your device. Check warnings and reopen converted artwork before relying on it. Rasterization, font substitution and transparency flattening can change the result.

**Save As keeps the original Work System file connected.** Source autosave still targets the original drawing, including after you cancel the output dialog. To edit the copy independently, open that copy from Work System. Use separate Work System tabs for separate project files. The host Save shortcut belongs to the source. A formatted copy from the Document tools goes through the same output dialog.

### Source compatibility

| Original | In-place editing |
| --- | --- |
| New `.ai` artwork | PDF pages and Illustrator editing streams. The blank contains one 800 × 600 pt artboard. Paths, groups, fills, strokes and supported live text are checked on reopen before saving. |
| Illustrator `.ai` | Selected single-artboard PDF-compatible files with a classic cross-reference table, simple page stream and matching native paths. |
| Illustrator `.eps`, `.epsf` | Selected single-artboard Illustrator EPS with a matching print program and Zstandard editing stream. Binary EPS retains its container and gets a fresh TIFF preview. |
| Existing embedded drawings | Older AI and EPS files with an intact embedded Vector drawing keep the existing writer and safety checks. |
| `.vectorcraft`, `.drawcraft` | Older drawing formats. Gzip compression is preserved. |
| Other registered formats | Read-only import. |

For eligible Illustrator originals, move unambiguous paths and groups or add simple solid RGB paths on the top layer. Keep the original layer order, effects, links and type. The editor updates the private path records and printed art together, keeping the rest of the source program. It can refuse edits such as deleting existing artwork, changing a linked asset, renaming a layer or modifying an appearance it cannot match. Undo the incompatible change before saving. Derived thumbnail caches can be invalidated.

New artwork uses the engine's Illustrator writer without a VectorCraft attachment. A checksum comment detects later changes outside Vector. Changing either representation elsewhere can make the file read-only. Live shape handles may become editable path anchors. Missing fonts, unsupported styles, ambiguous paths, imprecise round trips and transparency flattening can prevent a source update. Treat separate exports as conversions. Check the result before relying on it for print.

The [manifest](plugin.json) lists all 62 extensions reported by this release. They include SVG and SVGZ, PDF, templates, DXF, EPS and PostScript, EMF and WMF, Affinity and Corel formats, PSD and PSB, JPEG, PNG, TIFF, WebP and other raster formats. Support depends on file content, fonts and available artwork. A recognized extension alone does not establish fidelity.

The adapter checks the actual decoded format, warnings, changed or missing links, document identity, revision, companion files and write access. It rejects an unsafe source replacement, including an EPS edit that requires flattening. Undo the incompatible change or export separately. Preview, attachments and historical views cannot write the source.

## Link project images

Open **Project images** in the header or under **⋮ → Tools** for an editable drawing. Select the format and a visible file from the same project. **Place and link** creates an embedded image. **Replace selected** connects an existing selected embedded image. The picker accepts PNG, JPG, JPEG, WebP, GIF, TIF, TIFF and BMP when the engine recognizes an image without import warnings.

The drawing stores an embedded snapshot. On open or when the window regains focus, the plugin checks linked images in a clean drawing. **Refresh** checks them on demand. A changed image becomes an undoable edit and follows the drawing’s normal save rules. **Unlink** keeps the image on the canvas. If you have independently replaced or deleted it, the plugin leaves that object alone. To reconnect after an independent change, select the intended image again.

Up to 64 references are remembered locally for this member, workspace, plugin release and source. The plugin checks the current project listing and read permission again. A missing, moved or inaccessible source cannot overwrite the snapshot. Other members and copies receive the embedded artwork. They can set up their own links. Native disk paths and web URLs are never guessed or automatically fetched.

## Editor settings, comments and Agent

The plugin remembers selected editing preferences such as zoom behavior, anchor size and snapping tolerances, plus grid, rulers, smart guides, bounding box and control bar visibility. Preferences stay on this device for the member, workspace and plugin. The host supplies the theme. Recovery data, scripts, device paths and credentials are excluded.

Select artwork before adding a Work System comment. An anchor stores up to 128 object IDs. Returning to it selects and centers the artwork. Missing objects make the anchor outdated. Agent context includes the tool, units, color mode, artboards and details of up to 12 selected objects. The [Agent skill](skills/vectorcraft/SKILL.md) describes checked edits and exports using a separately pinned Vector CLI. Its first use requires an official release download and a supported archive extractor.

## Compare and print

Choose **Print…** or press **⌘P** to print the drawing. To compare views, open the Work System file menu (⋮) and choose **Open in → New tab** or **Open in → Split view**. The sandboxed drawing engine cannot access arbitrary local files.

## Build and verification

From this folder in the plugin workspace, run `pnpm run check`, `pnpm run build` and `pnpm run pack`. The installable archive is `build/vectorcraft.zip`. The release build verifies the upstream web archive, applies the Work System patch to the pinned VectorCraft source and packages the rebuilt WebAssembly engine with the bundled fonts. The shared kit’s build instructions list the required Rust and wasm-bindgen toolchains.

Tests cover source eligibility, loss and revision checks, separate output routing, project image permissions, settings filtering, comments and CLI pins. Validation uses separate reads of the editing program and the PDF or PostScript page. A successful verification covers the tested artwork and operations. Adobe Illustrator itself and production printing have not been certified.

## Upstream and licenses

[storytold/vectorcraft](https://github.com/storytold/vectorcraft/tree/v0.26.0) is licensed under [MIT](https://github.com/storytold/vectorcraft/blob/v0.26.0/LICENSE-MIT) or [Apache-2.0](https://github.com/storytold/vectorcraft/blob/v0.26.0/LICENSE-APACHE). The package includes both licenses, upstream NOTICE, third-party notices, font licenses and asset credits.
