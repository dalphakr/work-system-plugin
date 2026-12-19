---
name: cadcraft
description: Read, check and edit 2D CAD drawings (.dxf, and .dwg/.dwt through conversion) in the workspace with CADCraft, the engine the CADCraft screen uses. Use it to list layers, objects and text, render a drawing to PNG, draw or change objects, or answer comments on a drawing.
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
- Don't let a `--cmd` or script run `saveas`, `qsave`, `wblock` or `export`: those write files of their own that nothing checks. Write with `--save` or `--export` only.
- After an edit, read the changed objects back (`entities`, `properties` or a PNG) and tell the member what changed by layer and handle.

## Files and what saving keeps

- A DXF is saved as DXF at its own version when that is 2000 to 2018. An R12 or older DXF, or one with no header, comes back as DXF 2000 or 2018. The CADCraft screen doesn't save such files, so ask the member before writing one, and write the result next to it (`plan-2018.dxf`) unless they want the original replaced.
- Before the first edit of a drawing made in another program, run `cadcraft-cli roundtrip plan.dxf --same-format --out /tmp/plan-report` and read `report.md`. If `info` shows `skipped` records or `readNotes`, or the report shows anything lost or changed, tell the member what would be lost before saving over the file. The screen doesn't save such a file either.
- DWG and DWT: the CADCraft screen can't open them (the web build reads and writes DXF only), but this CLI can. `info`, `entities` and `convert plan.dwg /tmp/plan.png` read them. Saving DWG is far less complete than DXF in CADCraft 0.22.1, so don't save over a DWG. When the member wants to work on it in Work System, `convert plan.dwg plan.dxf` makes a DXF beside it, after the round-trip check above.
- PDF, SVG and PNG outputs (`convert`, `--export`) are pictures of the drawing. Make them only when asked, next to the drawing.

## In Work System

- Write the result to the drawing itself. Work System records the change for the member's review, so don't make copies or backups.
- When a member has the drawing open in the CADCraft screen, your save reaches the screen as an outside change. Without unsaved edits there it shows the new drawing; with them the member picks which to keep.
- With the drawing open, the Agent context has the file, the space or layout shown, object counts, extents, layers, the current layer, a command in progress and up to 20 selected objects with handles, layers and geometry. Read anything else with the CLI.
- Comments on a drawing point at objects by handle, labelled like `Line 1A3` or `Layout1 · 3 objects: Line, Circle`. To answer one, read those handles with `properties`, in the layout the label names.
