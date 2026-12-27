# Sheet for Work System

Create .xlsx workbooks and edit spreadsheet cells, formulas, tables and charts. Open Excel templates, CSV and TSV files.

![Sheet with a project file open in Work System](docs/editor.png)

**Source** · Adapted from [GridCraft 0.20.0](https://github.com/storytold/gridcraft/tree/fc9fd456b70041e7beced6d295085b83349c3ea3) ([repository](https://github.com/storytold/gridcraft)). This plugin keeps the `gridcraft` package ID for existing workspaces, links and skills. The Work System plugin icon is original artwork.

Sheet 0.5.0 brings [ArtCraft](https://getartcraft.com/) spreadsheets to a Work System file tab. It runs the [GridCraft 0.20.0 web engine](https://github.com/storytold/gridcraft/releases/tag/v0.20.0) locally inside the sandboxed screen. The package includes WebAssembly and needs a web view with WebGL 2 or WebGPU. Editing in the tab does not require a network download of the engine.

## Install

In **Custom Apps → Add plugin → Browse plugins**, search for **Sheet**, choose **Install**, review the screens and skill, then choose **Add**.

For manual installation, get [gridcraft.zip](https://github.com/dalphakr/work-system-plugin/releases/latest/download/gridcraft.zip) and select the unopened ZIP under **Custom Apps → Add plugin → Package**.

In Project Files, create a **Sheet workbook** to start with a blank .xlsx file. It contains one visible worksheet from the moment it is created. Sheet is a preferred handler for .xlsx. Existing explicit choices still apply.

Open Sheet from Custom Apps to browse spreadsheets, or use **Open with → Sheet** on a project file.

Choose **Print…** or press **⌘P** to print all visible sheets with their page settings. To compare views, open the Work System file menu (⋮) and choose **Open in → New tab** or **Open in → Split view**. **Save a copy** uses the saved project file in its current format.

## Work with a workbook

Use **Undo**, **Redo**, **Insert**, **Format** and **Data** in the Work System file header. In narrow tabs, open **⋮** for commands that do not fit. Choose **Tools → Spreadsheet tools** to open the full tool groups, including Draw, Page Layout, Formulas, Review, View and Automate. Select a table or chart to reveal its design group. Close the tools with **×**.

Use the name box to go to a range, enter formulas beside **fx** and use **Σ** for AutoSum. Switch worksheets at the bottom. Right-click a sheet for sheet operations. The underlined sheet is active.

Work System saves edits to writable project files and handles conflicts. Comments point to a sheet and a range. The Agent can see sheet names and used ranges, the active cell and formula, and up to 20 rows by 10 columns of the selected area. Attachment previews and historical versions stay read-only.

| Action | Formats and scope |
| --- | --- |
| Open and save in place | CSV and TSV |
| Save in place after file and change checks | Excel workbooks and templates (.xlsx, .xlsm, .xltx, .xltm) |
| Open for reading | .xls, .xlt, .xlsb, .ods and .slk |
| Export the workbook | .xlsx, .xlsm, .xltx, .xltm or Sheet workbook JSON |
| Export the active sheet | CSV, TSV or HTML |
| Export PDF | Active sheet, selected cells or entire workbook, using the workbook's page settings |

**Export a separate file**

Finish the cell edit. For example, select B2:D8 and choose **⋮ → Export → PDF · selection**. Choose a new project path or **Download** in Work System. Cancelling discards the export. The original tab stays linked to the same file. Normal edits continue to autosave independently. Work System keeps display and editing preferences on this device for the current member and workspace. The spreadsheet tools start closed.

PDF export embeds a subset of Gothic A1 Regular for Korean text. You can read, select and copy Hangul without installing a Korean font on the viewing device. GridCraft keeps the original cell positions, Latin fonts and images. This applies to the file tab's PDF exports. The CLI uses its own exporter.

**Insert a project picture**

In a writable Excel workbook or template, select the anchor cell and choose **Insert → Project picture…**. Choose one PNG or JPEG up to 64 MiB in the same project. GridCraft embeds the image over the cells. The original image stays unchanged and the workbook can be reopened without that image file. A later change to the source picture does not update the embedded copy. The engine's own picture picker can also import a picture from the device.

## Review an attachment

In the thread preview, read the sheet and switch between visible worksheets with the bottom tabs or the arrow keys. The preview has no editing or file commands. To edit, work on a copy in a project.

## Excel source saves

Sheet keeps the original workbook package in memory while editing. Each save compares the current cells with the engine’s first reading of that file. It writes changes back to the same project resource with a revision check. This keeps unrelated document properties, styles, rich text, images, unknown parts and relationships in the original. Plain number edits update formula results and direct chart range caches. Editing a string replaces that cell’s text with plain text. Editing a formula can invalidate the optional calculation chain.

The blank starter and workbooks the engine can reproduce exactly allow broader edits. For externally authored workbooks, changing sheet structure, complex styles, shared or array formulas, or indirect chart references may prevent a save. Check the save status. If a change cannot be preserved, undo it or use a separate export for the current view. An export can omit features the engine does not represent.

Signed packages, mismatched file types and unsupported package layouts cannot be overwritten. Password-protected files may fail to open. On eligible .xlsm and .xltm files, source edits retain the original VBA project as opaque data. Sheet does not validate VBA behavior or run VBA to refresh formulas. The CLI and separate exports use the engine’s own writer and do not have these source-save checks.

## Format limits

- CSV and TSV store a single sheet of displayed values. They cannot preserve formulas, formatting, additional sheets or pictures. Export to Excel before relying on those features.
- Legacy XLS imports can lose formatting and charts. XLSB and ODS imports are data only. An exported workbook contains what the engine could import.
- Only the macro-enabled Excel formats can carry a VBA project. Exporting to .xlsx or .xltx drops VBA. Sheet JSON stores the workbook model, including sheets and formulas.
- The host controls project access, file sizes and output destinations. Workbook links cannot grant access to other project files.

## Agent skill and build

The optional [Sheet skill](skills/gridcraft/SKILL.md) uses a Node launcher on macOS or Linux (x86-64 or arm64). Its first run downloads the pinned upstream CLI from GitHub, verifies its SHA-256 and caches it. For example, run `node skills/gridcraft/scripts/gridcraft-cli.mjs info Budget.xlsx` from this directory with a workbook you can read.

With the [repository setup](../../docs/catalog.md) complete, run `pnpm run check` and `pnpm run pack` here. Follow the [engine build instructions](../craft-kit/engine-build.md) for Rust and wasm-bindgen. The build verifies the pinned web archive, applies `engine.patch` to the matching GridCraft source and packages the rebuilt WebAssembly with the Work System preference binding in `build/gridcraft.zip`.

## Licenses

The Work System integration is covered by the [repository license](../../LICENSE) (Elastic License 2.0) and [notice](../../NOTICE). [GridCraft](https://github.com/storytold/gridcraft) is dual-licensed under MIT or Apache-2.0. The ZIP includes the upstream licenses, NOTICE and attribution, Work System notices and bundled dependency licenses in `licenses/`.

### Korean PDF font

[Gothic A1 Regular](https://github.com/google/fonts/tree/3ab2d94b73baca0964033f6bcb0346fdba01a374/ofl/gothica1) © HanYang I&C Co., Ltd. is distributed under the [SIL Open Font License 1.1](licenses/GothicA1-OFL.txt). The build verifies the unmodified TrueType file (SHA-256 `211151bea98098c579610ab1114bb1bfe909057207db561f357b896d076c21ac`) and license against the pinned Google Fonts revision. The file screen includes the font offline. Each PDF uses only the Korean glyphs it needs and their component outlines, with a Unicode map for text extraction.
