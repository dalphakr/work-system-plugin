# VectorCraft for Work System

Plugin 0.1.0 runs the [VectorCraft 0.26.0 web release](https://github.com/storytold/vectorcraft/releases/tag/v0.26.0) on the File and Preview canvas. No remote editor, native build or desktop service is required. The browser must support WebAssembly SIMD and WebGPU or WebGL 2.

## Open and edit

Open an existing project drawing from its file or the VectorCraft Global list. The full editor includes the upstream selection and pen tools, shape and type tools, layers, artboards, path operations, paint, effects and history. The Properties dock starts collapsed in narrow panes. Use its icons for flyouts. Preview fits the artwork without the editor panels.

Work System owns the current resource. Use the host Save shortcut or let autosave run after input stops. File, tab and comment shortcuts have host priority. Select artwork before attaching a comment. Its anchor stores up to 128 object IDs. Selecting the comment returns to the artwork. A missing object makes the anchor outdated. Agent context includes artboards, document units and color mode, the current tool, and details of up to 12 selected objects.

## File compatibility

| Source | Saving in Work System |
| --- | --- |
| .vectorcraft, .drawcraft | Native drawing, preserving gzip when present. An older drawing may be written in the current native version. |
| .ai | Only a PDF-compatible file with a successfully restored VectorCraft document. |
| .eps, .epsf | Only a restored VectorCraft document that the encoder can write as one file without loss warnings. |
| All other registered extensions | Read-only imports, including SVG, PDF, templates, CAD, raster and layered image files. |

The adapter refuses an in-place write if import warnings, missing or updated links, an unexpected document, a changed revision, additional output files or a save warning make replacement unsafe. For instance, an EPS edit that needs transparency flattening cannot replace the file. Undo that edit before retrying.

The registered extensions come from the release's `document.formats` response. Read support varies by file content, linked assets and available fonts. Never rely on a preview as proof of conversion fidelity. The editor operates on one linked drawing at a time. Use Work System tabs to open additional files. Engine export and Save As dialogs cannot create project files through the linked-file bridge. Request separate exports through the included Agent skill.

## Build

From this directory in the Work System plugin workspace, run `pnpm run check`, `pnpm run build` and `pnpm run pack`. Install `build/vectorcraft.zip`. The shared kit verifies the archive hash, embeds the compressed engine in the screen, binds the host protocol and builds the Global list. The font loader serves both the UI and document paths using eight distinct bundled fonts. It checks each requested face against the release integrity value.

The release's external WebAssembly plug-in worker is unavailable under the host worker policy. Native file system integration, desktop automation servers, OS printing, installed desktop fonts and desktop extensions are outside the web runtime. The optional headless Agent CLI uses a separately hash-pinned archive on first use. See [the skill](skills/vectorcraft/SKILL.md) for command examples and safe editing steps.

VectorCraft is distributed under MIT or Apache-2.0. The archive includes the upstream licenses, notice, third-party notices, font licenses and asset credits. The application tile is the release artwork. The file icon is a recolored Lucide pen tool.
