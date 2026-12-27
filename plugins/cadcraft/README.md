# CAD for Work System

Create metric DXF drawings, edit 2D geometry, view DWG drawings and inspect SHX fonts.

![CAD with a project file open in Work System](docs/editor.png)

**Source** · Adapted from [CADCraft 0.22.1](https://github.com/storytold/cadcraft/tree/298515c692d8e90ad93683275c3fbb76b3a4a687) ([repository](https://github.com/storytold/cadcraft)). This plugin keeps the `cadcraft` package ID for existing workspaces, links and skills. The Work System plugin icon is original artwork.

[CADCraft](https://getartcraft.com/apps/cadcraft) is [ArtCraft](https://getartcraft.com/)'s open-source CAD application, written in Rust by the ArtCraft team. It has the command line, object snaps, layers, dimensions, hatches, blocks, layouts and DXF drawings drafters already know. Plugin **0.5.0** runs a WebAssembly build of [CADCraft v0.22.1](https://github.com/storytold/cadcraft/releases/tag/v0.22.1) with Work System controls and a bounded, read-only DWG decoder. Members open DXF drawings from a project, edit them with CADCraft's drafting tools, export copies, PDFs and images, and comment on objects. The Agent can inspect drawings with the matching CADCraft CLI.

## Install and open a drawing

1. In **Custom Apps → Add plugin → Browse plugins**, find **CAD**, choose **Install**, review the screens and Agent skill, then select **Add**.
2. For manual installation, download [cadcraft.zip](https://github.com/dalphakr/work-system-plugin/releases/latest/download/cadcraft.zip) and select the unopened package in **Custom Apps → Add plugin → Package**. Check the version before adding or updating the plugin.
3. In **Project Files**, choose **CAD drawing** and enter the name to make a blank DXF 2018 drawing in millimeters. The new file already contains a complete drawing before the first edit.
4. Open a `.dxf` or `.dwg` drawing from its project or the **CAD** file list. Preview fits the drawing without toolbars or palettes. Below 960 pixels of width, such as in a Drawer, the screen hides the Tool Sets, Layers and Properties palettes and shows them again when the view is wide.

## Drafting controls

Use the file header for **Undo**, **Redo**, **Layers**, **Properties** and **Measure**. The left rail has Select, Pan, Draw, Modify, Hatch, Block, Text and Dimension. In a narrow tab, open **Tools** over the drawing. **⋮ → Tools → All commands** opens the original command groups. **Command reference** searches the engine catalog. Open **Window → Tool Sets** there for the full customizable palette.

The command line sits above the space tabs. Use F2 for history, right-click a layout for layout commands, or use the arrow next to Object snap for drafting switches. The drawing shows the active layer, coordinate system and zoom controls. CAD 0.22.1 draws plan views. Modeling offers supported operations such as 3D polylines and region Boolean commands.

Preview renders the actual model or SHX specimen. Where the sheet has two distinct groups of small text on the right, wide and tall previews can show enlarged details. Preview requests no linked files and flags missing references and font substitutions.

## Supported files

| File | In the CAD screen |
| --- | --- |
| DXF 2000, 2004, 2007, 2010, 2013 and 2018 (text or binary) | Conditional editing. Linked saves retain the original DXF version and encoding. See the preservation checks below. |
| DXF older than 2000, DXF without a header, DXF from which CAD's reader left records out | Read-only, with the reason shown above the drawing. Use Export to create a separate DXF 2000 or later. Check omissions before relying on a converted drawing. |
| SHX font or shape file (`.shx`) | Read-only. CAD draws sample letters, digits and the degree, plus-minus and diameter signs as text in the font. |
| DWG | Read-only 2D view. The packaged engine decodes the drawing in memory. Custom objects, proxies, external resources and 3D geometry can be incomplete. The 16 MiB input limit and expanded data limits can prevent opening large files. |
| DWT | Available to the Agent CLI for inspection only. |

### How linked saves work

For new drawings and drawings that match CAD’s own writer, the normal drafting tools can save the whole DXF. For other drawings, CAD compares the engine’s initial, unedited representation with each proposed save. It applies supported edits to the original bytes by object handle. For example, moving an independent line changes its coordinates and drawing bounds while preserving other records, user headers, application data and group references. Adding a basic model-space line or circle requires an existing layer and an unambiguous owner and handle. Undo and repeated saves use the same source snapshot until the file is reopened.

CAD refuses an overwrite when it cannot safely map an edit, for example when a constraint depends on the edited object, a block or layer definition changes in a foreign drawing, or an object loses its identity. Undo that change to keep working on the original. Separate exports can omit data the engine does not understand. The File screen leaves drawings with missing handles, conflicting versions, detected signatures or more than one million DXF groups read-only. It does not update embedded thumbnails when patching geometry. The Agent CLI uses its own writer and lacks the screen’s preservation checks.

## Edit the drawing or make other files

| Action | Result |
| --- | --- |
| Editing, Work System Save or autosave | Writes the drawing back to its Work System file at the file's own DXF version, whatever CAD's Default Save Format says. |
| **⋮ → Save a copy…** | Saves pending source edits before offering a copy of the stored bytes. |
| **⋮ → Export** | Choose **Drawing version (.dxf)** for text or binary DXF 2000 to 2018. PDF, PNG and SVG are separate outputs. |
| **⋮ → Tools → Plot and publish** | Plot a sheet to PDF, PNG or SVG. Batch publish and Sheet books to PDF offer separate PDF files. Page setup controls paper and scale. |
| **Write Block** (WBLOCK) | Not available. The web engine builds the block file and discards it. The screen says so when the dialog opens. Ask the Agent to write it with the CADCraft skill. |

**Export keeps the original drawing connected.** The DXF version dialog uses CAD’s EXPORT writer. Choosing a different version or canceling the export leaves source autosave in place. Open the copy from the project to edit it independently.

Use **⋮ → Print…** or press **⌘P** to send the drawing to the system print panel. The in-canvas PLOT command produces files. To compare drawings, use **⋮ → Open in → New tab** or **Split view** in Work System.

## Fonts, external references and images

When a drawing opens, the screen reads the SHX fonts and big fonts its text styles name from the drawing's project. It looks in the drawing's folder first, else uses the only file of that name in the project. Text then draws in those fonts. The drawing itself is unchanged and stays saved. A font with no file, or with several files elsewhere in the project, is listed above the drawing, and CAD draws that text in its own font. Fonts are read with the member's current access each time the drawing opens, and never from another project. The screen remembers where it found the drawing and its fonts with this file.

CADCraft's web engine can't read external references (xrefs) or raster images from any file. The screen lists the ones a drawing names above it and in the Agent context, and CADCraft shows them as not found. The Agent skill's CLI loads them from the drawing's folder.

## Settings

CAD settings the member changes stay with the member, workspace and plugin across sessions. They cover palette, command line, status bar and ViewCube visibility, the panel layout, Tool Sets, command-line history lines, keyboard shortcuts, the Default Save Format, animations, OPTIONS profile settings such as object snaps, pick box, grips and selection, and the drawing area and selection colors. Work System sets the theme and the editor starts in English. Settings kept in the drawing (`SNAPUNIT`, `GRIDUNIT`), device paths, recent files and automatic save settings are left out. Preview neither restores nor saves settings.

## Comments and Agent

Select objects before adding a Work System comment. The anchor stores the space or layout and up to 200 object handles, labelled like `Line 1A3` or `Layout1 · 3 objects: Line, Circle`. Opening the comment selects and zooms to the objects. A comment whose objects are all erased becomes outdated.

The Agent context has the file, the space or layout shown, object counts, extents, layers, the command in progress, up to 20 selected objects, the fonts read from the project and the references the screen couldn't load. The [Agent skill](skills/cadcraft/SKILL.md) runs `cadcraft-cli` 0.22.1, downloaded once from the official release and checked against its published SHA-256, on macOS (universal) and Linux (x86_64, arm64). It reads and renders DXF and DWG, can produce separate drawings and WBLOCK files and loads xrefs and images. Use the CAD screen for linked edits that require data preservation.

## Build and verification

From this folder in the plugin workspace, run `pnpm run check`, `pnpm run build` and `pnpm run pack`. The installable archive is `build/cadcraft.zip`. The build checks the web release against SHA-256 `822b417c3f4b176cdff55dbd35748d801ac70863cdfaf99ae61c6c3df490267c` and uses the pinned source revision and engine patch for the WebAssembly module.

The bundled `templates/Blank.dxf` is a native text DXF made from a new metric drawing with the pinned CADCraft CLI, saved once more in the same version and stored with LF line endings. It contains no project content or author information. The web-only DWG view links the existing [acadrust 0.6.9 dependency](https://github.com/storytold/acadrust/tree/468b9d8e317755209020d5d3f2f1c8a76210c47f) directly with parallelism disabled. The package includes its MPL-2.0 license and third-party notices in CADCraft’s NOTICE.

Unit tests cover the metric starter, handle mapping, repeated edits, original data, blocked changes, DXF version and refusal rules, anchors, read-only keys, output names, SHX name lookup, font choice by folder and project, settings filtering, the font sample and CLI pins. Earlier releases used headless Chrome and a synthetic Work System host to run the packaged engine on synthetic drawings and a synthetic SHX font. Those checks covered editing and autosave at the file's version, Save As copies at DXF 2004 and from a read-only R12 drawing, unsaved edits kept after a copy, EXPORT PDF and SVG, PLOT PNG, Batch Publish and Sheet Books PDFs, the WBLOCK notice, a refused export, project SHX fonts changing measured text width without changing the drawing, xref and image reporting, settings restored in a new session and kept in a narrow view, Preview and SHX font views. The host's real Save dialog and commercial AutoCAD fonts need separate checks in Work System.

## Upstream and licenses

[storytold/cadcraft](https://github.com/storytold/cadcraft/tree/v0.22.1) is licensed under [MIT](https://github.com/storytold/cadcraft/blob/v0.22.1/LICENSE-MIT) or [Apache-2.0](https://github.com/storytold/cadcraft/blob/v0.22.1/LICENSE-APACHE). The package includes both licenses, the upstream NOTICE and ATTRIBUTION, and third-party notices. The drawing and font file icons are drawn for this plugin.
