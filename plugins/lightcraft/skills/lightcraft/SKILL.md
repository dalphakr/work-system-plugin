---
name: lightcraft
description: Inspect photographs and camera raw files, edit LightCraft .lcpreset files, review LightCraft XMP develop settings, and render separate images from the project working copy.
---

# LightCraft 0.23.0

Use the linked project file from the current working copy. The File screen reports the selected photo or preset, its exposure and other light controls, a bounded mask list and the viewport. The host stores local photo adjustments and project links on this device for this member and document. Virtual copies and undo history live in the tab. The native CLI works on the project files in a separate in-memory session. It cannot see these local adjustments. For an exact rendering of the screen edits, use Export image in the File screen. For a reproducible look, edit the shared preset or LightCraft sidecar.

## Run the CLI

Run `node "<skill folder>/scripts/lightcraft-cli.mjs"` from the working copy. The wrapper verifies the official release archive against a pinned SHA-256 before extracting it to a versioned user cache on macOS and Linux (arm64 and x64). The first run requires GitHub access, Node.js and unzip or tar. Report an unavailable download or unsupported platform explicitly.

The examples use `lc` for the wrapper. Replace the folder with the directory containing this skill.

```sh
lc() { node "<skill folder>/scripts/lightcraft-cli.mjs" "$@"; }
lc commands --json
lc run --import "photos/lake.dng" library.state catalog.query limit=1
lc run --import "photos/lake.dng" develop.get history.list
```

Check that the imported name matches the request. For camera files check `previewOnly` in `catalog.query`. If present, the source is an embedded preview. Use `develop.controls` to find valid slider IDs and ranges. Read only the fields needed for the task. Camera metadata may contain private location and author information.

## Edit a preset in place

1. Read the current .lcpreset JSON. The v1 envelope has `format: "lightcraft.preset"`, `version: 1` and `presets`. A bare preset or array is also valid. Each entry has id, name, group and a partial settings object. Match the selected entry by ID and index. Keep the other entries and unknown fields.
2. Confirm the intended effect with a real project reference photo. For example, an exposure of +0.35 EV and contrast of 12 use `{"light":{"exposure":0.35,"contrast":12}}` in settings. Apply changes only to requested keys. Missing fields leave a photo's other settings intact. For white balance on raw files check the scale in develop.get before changing temperature.
3. Compare the file with the revision you read before replacing it. Preserve the original envelope and update that file through the working copy. Re-read the edited entry and render it to a fresh temporary destination if the task needs a visual check.

```sh
lc run --import "photos/lake.dng" develop.set control=light.exposure value=0.35 develop.get
lc render "photos/lake.dng" -o "$previewDir/lake.png" --settings "looks/amber.lcpreset" --size 1600
```

Set previewDir to a new scratch directory outside the project. The render command accepts a single-preset file. For a bundle, extract just the selected settings object into a temporary JSON file and pass that file to --settings. The screen writes develop adjustments from its bound virtual copy to the linked recipe. Ratings, flags, labels and ordinary album membership for linked originals stay in the member's local library. Keep those details out of shared files unless specifically requested.

## Start a look for a photo

For a requested reusable look, create a .lcpreset in the working copy. A minimal native v1 file is

```json
{"format":"lightcraft.preset","version":1,"presets":[{"id":"sunrise","name":"Sunrise","group":"Morning","settings":{"light":{"exposure":0.35}}}]}
```

Open that file and use Choose photo to apply the look on a virtual copy. The source image is protected. The shared file stores the changes to the selected preset. Use the CLI to render a separate image when requested.

## Develop a photo or work on a sidecar

Preserve all original image bytes. To render a requested derivative, choose an unused output path and report its name and dimensions. Check the result by importing it again.

```sh
lc render "photos/lake.dng" -o "exports/lake-review.png" --set light.exposure=0.35 --size 1600 --opt metadata=none
lc run --import "exports/lake-review.png" catalog.query limit=1
```

LightCraft checks adjacent XMP on import. To edit an existing LightCraft sidecar, verify that it belongs to the requested photo and contains the LightCraft settings property in namespace `http://ns.lightcraft.app/lc/1.0/`. Preserve unrelated metadata and the packet wrapper. Open the .xmp file itself for the screen's non-destructive develop workflow. In an editable project file, Choose photo lists accessible photos in the same project by format. A new recipe uses a generated sample until a reference is selected. Reopening rechecks access to the saved project reference. If access fails, confirm that the screen shows the intended photo before assessing the look. A sample cannot verify camera-specific results. The CLI can evaluate against the actual original. Only when a sidecar write was requested, use the engine's metadata writer on a clean, unambiguous original/sidecar pair, check its written, merged, backups and failed reports, then re-import. Shared stems and existing foreign edits require checking which sidecar the engine resolves first. Leave foreign presets and unsupported packets intact.

A host comment can identify a preset or photo, mask or spot, zoom and normalized pan. Check its target before acting. A changed photo or missing mask may make the comment outdated. If the linked file changes while the screen has pending edits, leave the host's conflict choice to the member.
