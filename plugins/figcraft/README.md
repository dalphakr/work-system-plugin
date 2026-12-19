# FigCraft for Work System

This screen-only plugin (0.1.0) runs the official [FigCraft 0.21.0 web engine](https://github.com/storytold/figcraft/releases/tag/v0.21.0) directly on the File and Preview canvas. The engine, fonts, scripts and styles ship in the package. It needs WebAssembly SIMD, WebGPU or WebGL 2, and a Work System host with WebAssembly enabled for packaged screens.

## Use

Install `build/figcraft.zip`. Open a design from a project, or find one in FigCraft's Global list. To start from an empty design, copy `assets/Blank.figcraft` into a writable project under a new name. This small, empty document was created by the released engine. The Agent skill can also create designs and boards.

| File | Behavior |
| --- | --- |
| Native .figcraft design or board | Edit the linked file with a current revision and write permission. FigCraft branches and saved versions live in this archive. |
| .fig, .jam, .xd, .svg | Best-effort imports for inspection. Keep the original. Convert to a separate .figcraft with the Agent skill before editing. |
| .json | FigCraft document JSON or Figma REST file JSON only. Other JSON files can appear in extension-based lists. External image sidecars are unavailable to the viewer. |
| .png, .jpg, .jpeg, .gif, .webp, .bmp | Inspect as an image layer. No conversion is written to the original. |
| Preview, attachments, historical versions and files without permission | Read-only. A native archive requiring repairs also opens read-only when the engine can read it. |

Use the project file tab for opening and closing files. Work System handles writes, keyboard priority, drafts and conflicts. Each save checks the bound tab, managed save ID, name and native payload before the kit sends the original resource URI, revision and ETag. Keep unrelated designs in separate Work System tabs. FigCraft's internal Home and new-document controls remain visible in File mode. Unrelated tabs cannot be saved to the linked file. Standalone Save As and export downloads cannot create files from this sandbox. Use the Agent skill for separate outputs.

Select layers in the linked main document to anchor a Work System comment. The first 32 selected layers are tracked by page and ID, plus generation tokens when present in the native archive. Reopening an anchor selects and zooms to its layers. Imports can regenerate IDs when the original changes. FigCraft canvas comments and Work System discussions are separate.

The Agent gets the active page, up to 20 page names, counts, and details for up to 10 selected layers. With no selection, small pages can provide up to 12 top-level names. The skill uses a separate, pinned headless CLI on files in the working folder. The first CLI invocation needs GitHub access. Viewing and editing in the browser require no CLI or remote service.

## Web limits

The screen has no desktop file system, TCP control server, native automation, server workspace, public sharing or external plugin service. Network destinations and workers are disabled by the Work System sandbox. Desktop-only importers include Sketch, Penpot, camera raw and less common bitmap codecs such as TIFF, HEIF and AVIF. Embedded media in omitted codecs may not display. The web release can export PDF but its file loader does not import PDF as a design. The browser uses its embedded fonts. Desktop rendering can differ if system fonts are used.

## Build and check

Run the repository setup first. From this directory run each command separately.

```sh
pnpm run check
pnpm run build
pnpm run pack
```

The build verifies the upstream archive against its SHA-256. The two content-hashed asset paths in `build.mjs` come from its index. Only the kit's location query and embedded WebAssembly loading adaptations are used. Keep the version, paths, release hashes, CLI layouts and notices together when upgrading. The package includes the tagged icon and attribution notices, both upstream licenses, NOTICE and all 40 bundled font license files.
