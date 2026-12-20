# CADCraft for Work System

[CADCraft](https://getartcraft.com/apps/cadcraft) is [ArtCraft](https://getartcraft.com/)'s open-source CAD application, written in Rust by the ArtCraft team. It has the command line, object snaps, layers, dimensions, hatches, blocks, layouts and DXF drawings drafters already know. Plugin **0.3.0** runs the [upstream v0.22.1 web engine](https://github.com/storytold/cadcraft/releases/tag/v0.22.1) (`cadcraft-web-0.22.1.zip`) in Work System. Members open DXF drawings from a project, edit them with CADCraft's full interface, export copies, PDFs and images, and comment on objects. The Agent works on the same drawings with the matching CADCraft CLI.

## Install and open a drawing

1. In **Custom Apps → Browse plugins**, find **CADCraft**, choose **Install**, review the screens and Agent skill, then select **Add**.
2. For manual installation, download [cadcraft.zip](https://github.com/dalphakr/work-system-plugin/releases/latest/download/cadcraft.zip) and select the unopened package in **Custom Apps → + → Add plugin… → Package**. Check the version before adding or updating the plugin.
3. Open a `.dxf` drawing from its project or the **CADCraft** file list. Preview fits the drawing without toolbars or palettes. Below 960 pixels of width, such as in a Drawer, the screen hides the Tool Sets, Layers and Properties palettes and shows them again when the view is wide.

The web engine needs WebAssembly and WebGL in the Work System web view.

## Supported files

| File | In the CADCraft screen |
| --- | --- |
| DXF 2000, 2004, 2007, 2010, 2013 and 2018 (ASCII or binary) | Edit. Saving writes the drawing back at its own version and encoding. |
| DXF R12 and older, DXF without a header, DXF from which CADCraft's reader left records out | Read-only, with the reason shown above the drawing. Save As makes an editable copy at DXF 2000 or later. |
| SHX font or shape file (`.shx`) | Read-only. CADCraft draws sample letters, digits and the degree, plus-minus and diameter signs as text in the font. |
| DWG and DWT | Not opened by the web engine. The Agent skill reads them and converts them to DXF. |

## Edit the drawing or make other files

| Action | Result |
| --- | --- |
| Editing, Work System Save or autosave | Writes the drawing back to its Work System file at the file's own DXF version, whatever CADCraft's Default Save Format says. |
| CADCraft's **Save As…** under another name | Saves a copy at the version chosen in the dialog (DXF 2000 to 2018) through Work System's Save dialog. |
| **Export…** | DXF at a chosen version, SVG, PNG or PDF, through the Save dialog. |
| **Print…** (PLOT), **Export to PDF…**, **Batch Publish…**, **Sheet Books to PDF…** | PDF, PNG or SVG files, one Save dialog after another. |
| **Write Block** (WBLOCK) | Not available. The web engine builds the block file and discards it. The screen says so when the dialog opens. Ask the Agent to write it with the CADCraft skill. |

**The Work System file stays connected after a Save As.** CADCraft then shows the copy's name and counts the drawing as saved, but the screen keeps the edits made before the copy as unsaved until it has written them to the original file. Until the screen next saves the original, CADCraft's own **Save** button writes to the copy's name and opens the Save dialog again. Work System Save and autosave always write the original. To edit the copy, open it from Work System. A file saved under the drawing's own name counts as a save of the drawing, so use another name for a copy. The Work System toolbar can also save a byte copy of the stored file where the host offers it.

Use **Print…** in the Work System toolbar or press **⌘P** to send the drawing to the system print panel. The in-canvas PLOT command produces files. To compare drawings, use **⋮ → Open in → New tab** or **Split view** in Work System.

## Fonts, external references and images

When a drawing opens, the screen reads the SHX fonts and big fonts its text styles name from the drawing's project. It looks in the drawing's folder first, else uses the only file of that name in the project. Text then draws in those fonts. The drawing itself is unchanged and stays saved. A font with no file, or with several files elsewhere in the project, is listed above the drawing, and CADCraft draws that text in its own font. Fonts are read with the member's current access each time the drawing opens, and never from another project. The screen remembers where it found the drawing and its fonts with this file.

CADCraft's web engine can't read external references (xrefs) or raster images from any file. The screen lists the ones a drawing names above it and in the Agent context, and CADCraft shows them as not found. The Agent skill's CLI loads them from the drawing's folder.

## Settings

CADCraft settings the member changes stay with the member, workspace and plugin across sessions. They cover toolbar, palette, command line, status bar and ViewCube visibility, the panel layout, Tool Sets, command-line history lines, keyboard shortcuts, the Default Save Format, animations, OPTIONS profile settings such as object snaps, pick box, grips and selection, and the drawing area and selection colors. The theme and language follow Work System. Settings kept in the drawing (`SNAPUNIT`, `GRIDUNIT`), device paths, recent files and automatic save settings are left out. Preview neither restores nor saves settings.

## Comments and Agent

Select objects before adding a Work System comment. The anchor stores the space or layout and up to 200 object handles, labelled like `Line 1A3` or `Layout1 · 3 objects: Line, Circle`. Opening the comment selects and zooms to the objects. A comment whose objects are all erased becomes outdated.

The Agent context has the file, the space or layout shown, object counts, extents, layers, the command in progress, up to 20 selected objects, the fonts read from the project and the references the screen couldn't load. The [Agent skill](skills/cadcraft/SKILL.md) runs `cadcraft-cli` 0.22.1, downloaded once from the official release and checked against its published SHA-256, on macOS (universal) and Linux (x86_64, arm64). It reads, renders and edits DXF, reads DWG, writes WBLOCK files and copies at other DXF versions, and loads xrefs and images.

## Build and verification

From this folder in the plugin workspace, run `pnpm run check`, `pnpm run build` and `pnpm run pack`. The installable archive is `build/cadcraft.zip`. The build checks the web release against SHA-256 `822b417c3f4b176cdff55dbd35748d801ac70863cdfaf99ae61c6c3df490267c` and embeds its compressed engine.

Unit tests cover DXF version and refusal rules, anchors, read-only keys, output names, SHX name lookup, font choice by folder and project, settings filtering, the font sample and CLI pins. Headless Chrome with a synthetic Work System host ran the packaged engine on synthetic drawings and a synthetic SHX font. It checked editing and autosave at the file's version, Save As copies at DXF 2004 and from a read-only R12 drawing, unsaved edits kept after a copy, EXPORT PDF and SVG, PLOT PNG, Batch Publish and Sheet Books PDFs, the WBLOCK notice, a refused export, project SHX fonts changing measured text width without changing the drawing, xref and image reporting, settings restored in a new session and kept in a narrow view, Preview and SHX font views. The host's real Save dialog and commercial AutoCAD fonts need separate checks in Work System.

## Upstream and licenses

[storytold/cadcraft](https://github.com/storytold/cadcraft/tree/v0.22.1) is licensed under [MIT](https://github.com/storytold/cadcraft/blob/v0.22.1/LICENSE-MIT) or [Apache-2.0](https://github.com/storytold/cadcraft/blob/v0.22.1/LICENSE-APACHE). The package includes both licenses, the upstream NOTICE and ATTRIBUTION, and third-party notices. The app tile is the upstream CADCraft icon. The drawing and font file icons are drawn for this plugin.
