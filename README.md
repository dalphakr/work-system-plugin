# Work System plugins

Edit documents, design files, photos, video projects and drawings in [Work System](https://github.com/dalphakr/work-system). Each plugin packages a versioned [ArtCraft](https://github.com/storytold/artcraft) application engine with a Work System file adapter. Install only the editors you need.

[Browse releases](https://github.com/dalphakr/work-system-plugin/releases/latest) · [Plugin directory](https://github.com/dalphakr/work-system-plugin/releases/latest/download/catalog.json) · [Verify downloads](https://github.com/dalphakr/work-system-plugin/releases/latest/download/SHA256SUMS)

![GridCraft editing a budget workbook in a Work System project](docs/gridcraft.png)

## Install

1. In a Work System version with the plugin directory, open **Custom Apps → Browse plugins**. Search for a name or a file type such as `.xlsx`.
2. Select **Install**. Review the version, file types, entry points and skills. **Add** installs it for the workspace.
3. Open a file from its project or select the plugin in Custom Apps. Use **Open with** to try another editor for a shared extension, such as PDF. Installing a plugin keeps existing file associations.

For a manual install, download the ZIP for one editor below. Choose **Custom Apps → + → Add plugin… → Package**. Select the ZIP without unpacking it, then review and add it. GitHub's source code archive is for developers. For offline workspaces, transfer the ZIP to the client and use the same Package flow.

The host must support WebAssembly in plugin screens. If your host predates this support, update Work System before installing. These plugins run in the application's isolated screen environment. Browser features, available GPU backends and fonts can affect individual formats.

<img src="docs/directory.png" alt="Browse downloadable editors by name, category or file type" width="560">

## Editors

| Plugin and download | What you can edit in place | Import and review notes |
| --- | --- | --- |
| [GridCraft](https://github.com/dalphakr/work-system-plugin/releases/latest/download/gridcraft.zip) | Excel workbooks and templates, including `.xlsx`, `.xlsm`, `.xltx`, `.xltm`, CSV and TSV | Formulas, sheets and cell comments. Older Excel, XLSB, ODS and SYLK open for inspection. Delimited files retain a single sheet. |
| [WordCraft](https://github.com/dalphakr/work-system-plugin/releases/latest/download/wordcraft.zip) | DOCX, DOCM, DOTX, DOTM, ODT, OTT, FODT and RTF | Review legacy DOC and DOT files read-only. |
| [DeckCraft](https://github.com/dalphakr/work-system-plugin/releases/latest/download/deckcraft.zip) | `.deckcraft`, PPTX, POTX and PPSX | Edit and present slides. Repaired imports stay read-only. |
| [PdfCraft](https://github.com/dalphakr/work-system-plugin/releases/latest/download/pdfcraft.zip) | PDF | Search, annotate, rearrange pages and run local OCR. Choose PdfCraft in Open with if the built-in PDF viewer is the default. |
| [FigCraft](https://github.com/dalphakr/work-system-plugin/releases/latest/download/figcraft.zip) | Native `.figcraft` designs and boards | Review designs and prototypes. Imported FIG, JAM, XD and SVG files are read-only. |
| [VectorCraft](https://github.com/dalphakr/work-system-plugin/releases/latest/download/vectorcraft.zip) | `.vectorcraft`, `.drawcraft` | AI and EPS editing requires a restored VectorCraft payload and a safe single-file save. Other imports are read-only. |
| [PhotoCraft](https://github.com/dalphakr/work-system-plugin/releases/latest/download/photocraft.zip) | Layered `.pcraft` documents | Inspect photos, graphics and supported camera files. Keep original imports intact. |
| [LightCraft](https://github.com/dalphakr/work-system-plugin/releases/latest/download/lightcraft.zip) | `.lcpreset` presets and compatible XMP development settings | View photos and camera RAW files. Development changes belong in the settings file. |
| [FilmCraft](https://github.com/dalphakr/work-system-plugin/releases/latest/download/filmcraft.zip) | `.fcproj` video projects | Work with timelines, titles, effects and sound. Source media remains separate from the project. |
| [EffectCraft](https://github.com/dalphakr/work-system-plugin/releases/latest/download/effectcraft.zip) | `.ecproj` and `.ecprojx` compositions | Animate layers and composite effects. Imported exchange files stay read-only. |
| [CADCraft](https://github.com/dalphakr/work-system-plugin/releases/latest/download/cadcraft.zip) | Supported DXF drawings from AutoCAD 2000 through 2018 | View and edit 2D geometry. Unsupported or lossy round trips stay read-only. |

All entries use the host's project list, document tabs and read-only previews. The active file, revision and current access rights determine where changes can be written. A plugin can limit editing further if a particular import would lose data. Opening an attachment or a historical revision never grants project write access.

## Working with files

In a writable project, edits are saved to the linked file after a short pause. If another editor changes it first, review the conflict before replacing either copy. A comment points to a location understood by that editor, such as a sheet and range, a slide or a page. Anchor precision varies between engines. Agent context and each plugin's skill are scoped to the selected document and the host's existing permissions.

The application engines are bundled locally. Agent CLI launchers may need network access on first use to fetch their pinned, digest-checked binaries. The host owns file management, shortcuts and permissions. Native desktop services, operating-system dialogs, external workers, linked assets and exports to separate files depend on each adapter. An extension in the directory indicates a handler, not a guarantee of lossless editing of every document. Keep backups of high-value originals.

![A spreadsheet attached to a thread, with a read-only inline preview](docs/thread.png)

## Build and extend

Use Node.js 22.24 or a compatible newer version, pnpm 12.23.0, Git and `zip`. From the repository root run

```sh
node scripts/bootstrap.mjs
pnpm run check
pnpm run build
```

Setup checks out only the required Work System packages at a pinned revision into `.work-system` and applies the project file list patch there. It leaves existing app checkouts untouched. Each engine download is pinned to a release and verified before packaging. Build a single plugin with `pnpm --filter @work-system/gridcraft-screen run pack`. The complete build writes eleven ZIPs, `catalog.json` and `SHA256SUMS` under `artifacts/`.

Read [the adapter guide](docs/adapter-guide.md) and the [shared kit](plugins/craft-kit) to port another application. The [release process](docs/release.md) explains how the in-app list is published.

## Licensing

Work System code is available under [ELv2](LICENSE). Each upstream engine, asset and dependency retains its own license. See [NOTICE](NOTICE), [third-party notices](THIRD_PARTY_NOTICES.md) and the license files inside each plugin package.
