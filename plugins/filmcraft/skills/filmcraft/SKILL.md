---
name: filmcraft
description: Inspect, edit and render Video projects (.video folders and legacy .fcproj files) with the FilmCraft 0.21.1 engine. Use for timeline cuts, clips, markers, titles, effects, audio, captions, project media and offline checks.
---

# Video

Run the script with Node from the authorized working folder. Set `cli` to the absolute path of `scripts/filmcraft-cli.mjs` beside this file. The first run downloads the official release for macOS (universal), Linux (x86_64, aarch64, riscv64), FreeBSD (x86_64, aarch64) or Windows (x64, arm64), verifies its SHA-256, and caches the CLI. Extraction uses unzip on macOS and tar on Linux, FreeBSD and Windows. A cached binary is checked before reuse. The screen works offline independently.

## Choose the source

Use **New file → Video project** for new work. The selected .video folder is the document. Pass its exact `timeline.fcproj` member to the CLI. Keep existing .fcproj single files at their original paths. Verify the linked project and selected branch before writing. Resolve media paths relative to that member and recheck access.

Existing .prproj, .fcpxml and .otio files use the File screen's conditional source writer. Use the existing screen for simple shared cuts and supported labels. Treat its context as an offline timeline. Never send those paths to the FilmCraft CLI as projects or use interchange export, renamed .fcproj bytes or a new copy to update an original. If the edit is outside the screen's verified range, report the limitation.

## Inspect the current cut

```sh
node "$cli" --version
node "$cli" --project "Cut.video/timeline.fcproj" inspect project
node "$cli" --project "Cut.video/timeline.fcproj" inspect sequence
node "$cli" commands markers
node "$cli" describe timeline.move
```

Use the linked workspace path. Screen context gives a bounded project summary, active sequence, playhead, selections and nearby clips. Resolve a comment from its sequence ID and clip IDs or playhead. Inspect the current file before editing. Clip IDs are timeline instances and item IDs identify sources. Times in raw fields are ticks at 254016000000 per second. Prefer named frame or seconds arguments where supported. Read the command description for exact keys. Check source availability with `exec media.findMissing` on the project. Restrict all paths, including media and outputs, to authorized files.

## Make and verify an edit

Use one invocation per transaction. Work through the editor engine so sequence rates, links and references stay consistent. Inspect the target sequence, use explicit targets, and run a proposed edit without `--save` to check the response first. This example marks a point in the active sequence.

```sh
node "$cli" --project "Cut.video/timeline.fcproj" run - --save <<'STEPS'
{"id":"playhead.set","params":{"seconds":2}}
{"id":"markers.add","params":{"target":"program","name":"Check transition"}}
STEPS
node "$cli" --project "Cut.video/timeline.fcproj" inspect sequence
```

For a different sequence put `sequence.open` with its inspected `item` first in the batch. A batch stops on an error by default. Check the exit status and re-read the file before retrying. Confirm the requested marker, clip bounds, linked sound and adjacent cuts as applicable. Work System sees an external change to the same file and offers resolution for unsaved screen edits. Avoid concurrent edits and leave conflicting work for review. For a requested copy, use a new .video project and preserve access to the same relative resources. Do not overwrite a linked original with a separate output.

## Media and output

Import in the Work System file header records selected media as project-relative paths and keeps the local grant metadata outside the document. Reopen checks the source bytes and current permissions. A dropped file, an unselected path or a grant from a different installation can be offline. Keep the project folder layout intact. Caption imports are stored in the sequence. Check `probe` before importing and inspect the result and offline list afterward. Avoid relinking unrelated or missing sources by name alone.

```sh
node "$cli" probe shots/intro.mov
node "$cli" --project Cut.video/timeline.fcproj import shots/intro.mov --save
node "$cli" --project Cut.video/timeline.fcproj exec media.findMissing
node "$cli" --project Cut.video/timeline.fcproj render --seconds 2 --out check.png --scale 0.5
node "$cli" --project Cut.video/timeline.fcproj export review.mp4 --format h264
```

Render only requested deliverables or use an authorized temporary path for checks. Export to a new destination. Check the command exit status and `offlineMedia` before reporting success. A file can exist with placeholder frames after an offline error. Report the affected item IDs and which frames or ranges were verified. Use the headless CLI directly, without a persistent server.

## Background jobs in Work System

Use **Background render** for the entire active sequence and **Create proxy** for one original project video. Pick MP4 (H.264 with AAC) or MOV (Motion JPEG with PCM), choose the frame size and an unused output name, then queue the job. If AVC is unavailable or its frame order check fails, use MOV. A render uses all authorized originals from the saved snapshot. A proxy uses the full untrimmed video and takes half or quarter dimensions. Once the host confirms acceptance, the file tab may close. Keep Work System open, monitor the job and save the finished result. Report acceptance and completion separately.

Select the original in the Media (Project) panel, then choose **Clip → Attach proxy to first Project selection**. The first Project item is the target even if the timeline selection differs. Verify timing, then use **Proxies** above the monitor for playback. **Export → MP4 video (.mp4)** in the file menu is a separate immediate operation that requires the tab to remain open. Never assume that a path known to a command is authorized for a background job.
