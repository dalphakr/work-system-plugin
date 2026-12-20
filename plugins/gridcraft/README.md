# GridCraft for Work System

GridCraft 0.2.0 brings [ArtCraft](https://getartcraft.com/) spreadsheets to a Work System file tab. It runs the [GridCraft 0.20.0 web engine](https://github.com/storytold/gridcraft/releases/tag/v0.20.0) locally inside the sandboxed screen. The package includes WebAssembly and needs a web view with WebGL 2 or WebGPU. Editing in the tab does not require a desktop editor, a separate server or a network download of the engine.

## Install

In **Custom Apps → Browse plugins**, search for **GridCraft**, choose **Install**, review the screens and skill, then choose **Add**.

For manual installation, get [gridcraft.zip](https://github.com/dalphakr/work-system-plugin/releases/latest/download/gridcraft.zip) and select the unopened ZIP under **Custom Apps → + → Add plugin… → Package**.

Open GridCraft from Custom Apps to browse spreadsheets, or use **Open with → GridCraft** on a project file.

Use a Work System build with the plugin file workspace for export, project file selection and device preferences. A writable file in a linked local checkout and an installed GridCraft desktop app are required for **Open in GridCraft desktop**. Work System offers that action where supported, saves pending changes first and asks for confirmation. Use it for native workflows such as system printing. **Save a copy** uses the saved project file in its current format.

![GridCraft editing a project workbook in Work System](docs/gridcraft.png)

## Work with a workbook

Edit cells and formulas, format ranges, switch sheets, create charts and undo edits in the GridCraft ribbon. Work System saves edits to writable project files and handles conflicts. Comments point to a sheet and a range. The Agent can see sheet names and used ranges, the active cell and formula, and up to 20 rows by 10 columns of the selected area. Attachment previews and historical versions stay read-only.

| Action | Formats and scope |
| --- | --- |
| Open and save in place | Excel workbooks and templates (.xlsx, .xlsm, .xltx, .xltm), .csv and .tsv |
| Open for reading | .xls, .xlt, .xlsb, .ods and .slk |
| Export the workbook | .xlsx, .xlsm, .xltx, .xltm or GridCraft workbook JSON |
| Export the active sheet | CSV, TSV or HTML |
| Export PDF | Active sheet, selected cells or entire workbook, using the workbook's page settings |

**Export a separate file**

Finish the cell edit, choose an **Export format**, then click **Export**. For example, select B2:D8 and choose **PDF · selection**. Choose a new project path or **Download** in Work System. Cancelling discards the export. The original tab stays linked to the same file. Normal edits continue to autosave independently. The last export format and display and editing preferences, such as the collapsed ribbon and formula bar, are stored for this member and workspace on this device.

PDF export embeds a subset of Gothic A1 Regular for Korean text. You can read, select and copy Hangul without installing a Korean font on the viewing device. GridCraft keeps the original cell positions, Latin fonts and images. This applies to the file tab's PDF exports. The separate desktop application and CLI use their own exporters.

**Insert a project picture**

In a writable Excel workbook or template, select the anchor cell and click **Insert project picture**. Choose one PNG or JPEG up to 64 MiB in the same project. GridCraft embeds the image over the cells. The original image stays unchanged and the workbook can be reopened without that image file. A later change to the source picture does not update the embedded copy. The engine's own picture picker can also import a picture from the device.

## Review an attachment

Open an attached workbook in the thread to check the sheet without changing the posted file. To edit, work on a copy in a project.

![Spreadsheet attachment in a Work System thread](docs/thread.png)

## Format limits

- CSV and TSV store a single sheet of displayed values. They cannot preserve formulas, formatting, additional sheets or pictures. Export to Excel before relying on those features.
- Legacy XLS imports can lose formatting and charts. XLSB and ODS imports are data only. An exported workbook contains what the engine could import.
- Only the macro-enabled Excel formats can carry a VBA project. Exporting to .xlsx or .xltx drops VBA. GridCraft JSON stores the workbook model, including sheets and formulas.
- The host controls project access, file sizes and output destinations. Workbook links cannot grant access to other project files. The embedded editor does not run desktop services.

## Agent skill and build

The optional [GridCraft skill](skills/gridcraft/SKILL.md) uses a Node launcher on macOS or Linux (x86-64 or arm64). Its first run downloads the pinned upstream CLI from GitHub, verifies its SHA-256 and caches it. For example, run `node skills/gridcraft/scripts/gridcraft-cli.mjs info Budget.xlsx` from this directory with a workbook you can read.

With the [repository setup](../../docs/catalog.md) complete, run `pnpm run check` and `pnpm run pack` here. The build checks the pinned web archive, redirects the engine's storage binding to Work System preferences and packages the original WebAssembly in `build/gridcraft.zip`.

## Licenses

The Work System integration is covered by the [repository license](../../LICENSE) (Elastic License 2.0) and [notice](../../NOTICE). [GridCraft](https://github.com/storytold/gridcraft) is dual-licensed under MIT or Apache-2.0. The ZIP includes the upstream licenses, NOTICE and attribution, Work System notices and bundled dependency licenses in `licenses/`.

### Korean PDF font

[Gothic A1 Regular](https://github.com/google/fonts/tree/3ab2d94b73baca0964033f6bcb0346fdba01a374/ofl/gothica1) © HanYang I&C Co., Ltd. is distributed under the [SIL Open Font License 1.1](licenses/GothicA1-OFL.txt). The build verifies the unmodified TrueType file (SHA-256 `211151bea98098c579610ab1114bb1bfe909057207db561f357b896d076c21ac`) and license against the pinned Google Fonts revision. The file screen includes the font offline. Each PDF uses only the Korean glyphs it needs and their component outlines, with a Unicode map for text extraction.
