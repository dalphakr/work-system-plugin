---
name: cadcraft
description: Read, check and edit 2D CAD drawings (.dxf, and .dwg/.dwt through conversion) in the workspace with CADCraft, the engine the CADCraft screen uses. Use it to list layers, objects, text, external references and fonts, render a drawing to PNG, draw or change objects, write a block or a copy as a new file, or answer comments on a drawing.
---

# CADCraft drawings

This skill runs cadcraft-cli 0.22.1, the headless build of the CADCraft release whose web engine the plugin's screens run. What it reads, draws and saves is what members see in the CADCraft screen.

## Running it

Run `scripts/cadcraft-cli.mjs` in this skill's folder with `node`. The skill cache doesn't keep execute permissions, so don't run the file directly.

```sh
node "<this folder>/scripts/cadcraft-cli.mjs" info plan.dxf
```

The first run downloads cadcraft-cli 0.22.1 from the storytold/cadcraft GitHub release, checks it against the SHA-256 the release published and keeps it in the user's cache folder (`~/Library/Caches/work-system-cadcraft` on macOS, `~/.cache/work-system-cadcraft` on Linux). It runs on macOS and on Linux (x86_64, arm64). Below, `cadcraft-cli` stands for that command. Set `CADCRAFT_CONFIG_DIR=""` so runs don't read or write the member's CADCraft settings.

`cadcraft-cli --help` and `cadcraft-cli help <subcommand>` describe every flag. Exit code 0 is success, 1 a failed command, 2 a usage error.

## Reading

| Task | Command |
|---|---|
| Summary: layers, blocks, layouts, object counts, extents, styles, what reading left out | `cadcraft-cli info plan.dxf` |
| Objects with handles, layers and geometry | `cadcraft-cli run plan.dxf --cmd 'entities {"type":"Line","layer":"A-WALL","limit":50}'` |
| Objects in an area | `--cmd 'entities {"window":[[0,0],[5000,4000]],"limit":100}'` |
| Properties of given objects | `--cmd 'properties {"handles":["12F","131"]}'` |
| Find text | `--cmd 'find {"find":"BATH"}'` |
| A layout's objects | `--cmd 'layout.set {"name":"Layout1"}' --cmd 'entities {"limit":100}'` |
| Look at it | `cadcraft-cli convert plan.dxf /tmp/plan.png` (2400×1600, model space fitted to the extents; `--window x0,y0,x1,y1` for a part) |

`run` prints one JSON line per `--cmd`. Page through large drawings with `limit` and `offset` instead of printing every object. Write images and other scratch files outside the workspace.

## Editing

`run` opens the drawing, runs the steps in order and writes `--save`. Saving over the file it opened needs `--in-place`. When a step fails the run stops with exit 1 and writes nothing.

```sh
cadcraft-cli run plan.dxf \
  --cmd 'layer.new {"name":"NOTES","color":"red","current":true}' \
  --cmd 'line {"points":[[0,0],[1000,0],[1000,500]]}' \
  --cmd 'properties.set {"handles":["{last}"],"lineweight":0.35}' \
  --save plan.dxf --in-place
```

- Commands are the ones behind CADCraft's menus and command line. Find them and their JSON parameters with `cadcraft-cli commands <word>` (for example `commands circle`). Check a command's `params` before using it rather than guessing names.
- `"{last}"` in a parameter is the last handle an earlier `--cmd` of the same run returned.
- `--script 'CIRCLE 0,0 50\n'` types command-line input exactly as a member would (a space or `\n` is Enter).
- Write the drawing with `--save` only. Don't let a `--cmd` or script run `saveas` or `qsave`, which write the drawing somewhere else.
- After an edit, read the changed objects back (`entities`, `properties` or a PNG) and tell the member what changed by layer and handle.

## New files the member asks for

Write each one next to the drawing under a name no file has yet, then check it with `info` and tell the member its name.

| Output | Command |
|---|---|
| Objects as a drawing of their own (WBLOCK) | `cadcraft-cli run plan.dxf --cmd 'wblock {"path":"title-block.dxf","handles":["12F","131"]}'` (`"name":"DOOR"` writes a block, `"name":"*"` the whole drawing; `base` sets the new origin) |
| A copy at another DXF version (2000, 2004, 2007, 2010, 2013 or 2018) | `cadcraft-cli run plan.dxf --cmd 'export {"path":"plan-2004.dxf","version":"2004"}'` |
| PDF, SVG or PNG of model space | `cadcraft-cli convert plan.dxf plan.pdf` |
| A layout plotted to PDF or PNG | `cadcraft-cli run plan.dxf --cmd 'plot {"layout":"Layout1","device":"CADCraft PDF","path":"plan-Layout1.pdf"}'` |

The CADCraft screen can't write WBLOCK files (its web engine builds them and discards them), so do it here when a member asks. CADCraft writes no DXF older than 2000.

## Files and what saving keeps

- A DXF is saved as DXF at its own version when that is 2000 to 2018. An R12 or older DXF, or one with no header, comes back as DXF 2000 or 2018. The CADCraft screen doesn't save such files, so ask the member before writing one, and write the result next to it (`plan-2018.dxf`) unless they want the original replaced.
- Before the first edit of a drawing made in another program, run `cadcraft-cli roundtrip plan.dxf --same-format --out /tmp/plan-report` and read `report.md`. If `info` shows `skipped` records or `readNotes`, or the report shows anything lost or changed, tell the member what would be lost before saving over the file. The screen doesn't save such a file either.
- DWG and DWT: the CADCraft screen can't open them (the web build reads and writes DXF only), but this CLI can. `info`, `entities` and `convert plan.dwg /tmp/plan.png` read them. Saving DWG is far less complete than DXF in CADCraft 0.22.1, so don't save over a DWG. When the member wants to work on it in Work System, `convert plan.dwg plan.dxf` makes a DXF beside it, after the round-trip check above.
- PDF, SVG and PNG outputs (`convert`, `--export`) are pictures of the drawing. Make them only when asked, next to the drawing.

## External references, images and fonts

- The CLI finds external references (xrefs), raster images and SHX fonts the way desktop CADCraft does: by the path the drawing stores, then by file name in the drawing's folder. `--cmd 'xref {}'` and `--cmd 'image {}'` list them with `status` (Loaded, Not Found…) and `foundAt`. `--fontalt romans.shx` names the font that replaces a missing one.
- The CADCraft screen reads the SHX fonts a drawing names from the drawing's project (its folder first, else the only file of that name in the project). Its web engine can't load xrefs or raster images, so the screen lists them as not shown, and the Agent context has them under `references`. Read or render a drawing with its xrefs and images here.
- An `.shx` file opens in the CADCraft screen read-only, as sample text in that font.

## In Work System

- Write the result to the drawing itself. Work System records the change for the member's review, so don't make copies or backups.
- When a member has the drawing open in the CADCraft screen, your save reaches the screen as an outside change. Without unsaved edits there it shows the new drawing; with them the member picks which to keep.
- With the drawing open, the Agent context has the file, the space or layout shown, object counts, extents, layers, the current layer, a command in progress, up to 20 selected objects with handles, layers and geometry, and the fonts, xrefs and images the screen did or didn't load. Read anything else with the CLI.
- Use **⋮ → Export → Drawing version (.dxf)** for a converted drawing, **⋮ → Save a copy** for the stored bytes and **Tools → Plot and publish** for plotted files. **Print** sends a PDF to system printing. The original stays linked at its own DXF version. Find the remaining CADCraft commands under **Tools → All commands**.
- Comments on a drawing point at objects by handle, labelled like `Line 1A3` or `Layout1 · 3 objects: Line, Circle`. To answer one, read those handles with `properties`, in the layout the label names.
