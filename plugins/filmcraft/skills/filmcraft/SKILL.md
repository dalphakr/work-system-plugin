---
name: filmcraft
description: Inspect, edit, create and render FilmCraft video projects (.fcproj) with the FilmCraft 0.21.1 engine. Use for timeline cuts, clips, markers, titles, effects, audio, captions, project media and offline checks.
---

# FilmCraft

Run the script with Node from the authorized working folder. Set `cli` to the absolute path of `scripts/filmcraft-cli.mjs` beside this file. The first run downloads the official release for macOS (universal), Linux (x86_64, aarch64, riscv64), FreeBSD (x86_64, aarch64) or Windows (x64, arm64), verifies its SHA-256, and caches the CLI. Extraction uses unzip on macOS and tar on Linux, FreeBSD and Windows. A cached binary is checked before reuse. The screen works offline independently.

## Inspect the current cut

```sh
node "$cli" --version
node "$cli" --project "Cut.fcproj" inspect project
node "$cli" --project "Cut.fcproj" inspect sequence
node "$cli" commands markers
node "$cli" describe timeline.move
```

Use the linked workspace path. Screen context gives a bounded project summary, active sequence, playhead, selections and nearby clips. Resolve a comment from its sequence ID and clip IDs or playhead. Inspect the current file before editing. Clip IDs are timeline instances and item IDs identify sources. Times in raw fields are ticks at 254016000000 per second. Prefer named frame or seconds arguments where supported. Read the command description for exact keys. Check source availability with `exec media.findMissing` on the project. Restrict all paths, including media and outputs, to authorized files.

## Make and verify an edit

Use one invocation per transaction. Work through the editor engine so sequence rates, links and references stay consistent. Inspect the target sequence, use explicit targets, and run a proposed edit without `--save` to check the response first. This example marks a point in the active sequence.

```sh
node "$cli" --project "Cut.fcproj" run - --save <<'STEPS'
{"id":"playhead.set","params":{"seconds":2}}
{"id":"markers.add","params":{"target":"program","name":"Check transition"}}
STEPS
node "$cli" --project "Cut.fcproj" inspect sequence
```

For a different sequence put `sequence.open` with its inspected `item` first in the batch. A batch stops on an error by default. Check the exit status and re-read the file before retrying. Confirm the requested marker, clip bounds, linked sound and adjacent cuts as applicable. Work System sees an external change to the same file and offers resolution for unsaved screen edits. Avoid concurrent edits and leave conflicting work for review. Use `--save-as` only for a new project or a requested copy. To create an empty sequence in a new file, first confirm the path is unused.

```sh
node "$cli" exec file.newSequence name=Opening width=1920 height=1080 fps=24 --save-as Opening.fcproj
```

## Media and output

The project references media. Browser imports live in the current virtual file table, and desktop paths can show offline in the screen. For durable media, use authorized workspace files with the CLI. Check `probe` before importing and inspect the result and offline list afterward. Avoid relinking unrelated or missing sources by name alone.

```sh
node "$cli" probe shots/intro.mov
node "$cli" --project Cut.fcproj import shots/intro.mov --save
node "$cli" --project Cut.fcproj exec media.findMissing
node "$cli" --project Cut.fcproj render --seconds 2 --out check.png --scale 0.5
node "$cli" --project Cut.fcproj export review.mp4 --format h264
```

Render only requested deliverables or use an authorized temporary path for checks. Export to a new destination. Check the command exit status and `offlineMedia` before reporting success. A file can exist with placeholder frames after an offline error. Report the affected item IDs and which frames or ranges were verified. Use the headless CLI directly, without a persistent server.
