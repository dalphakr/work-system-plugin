# Darkroom for Work System

Develop RAW photos and save compatible adjustments in Lightroom and Camera Raw XMP sidecars.

![Darkroom with a project file open in Work System](docs/editor.png)

**Source** · Adapted from [LightCraft 0.23.0](https://github.com/storytold/lightcraft/tree/4ddea79fae78d10b3d2b86ac108a26fa9ed01581) ([repository](https://github.com/storytold/lightcraft)). This plugin keeps the `lightcraft` package ID for existing workspaces, links and skills. The Work System plugin icon is original artwork.

Develop a raw photo, review a look with a teammate and export a finished image while keeping the camera original intact. [LightCraft](https://getartcraft.com/apps/lightcraft) is the photo library and raw developer in the [ArtCraft](https://getartcraft.com/) suite. This Work System plugin **0.5.0** runs the Rust application from [storytold/lightcraft v0.23.0](https://github.com/storytold/lightcraft/releases/tag/v0.23.0) locally as WebAssembly.

## Install and open

In **Custom Apps → Add plugin → Browse plugins**, find **Darkroom**, choose **Install**, review its file types and select **Add**. For a manual installation, use **Package** and select `lightcraft.zip`. Open an existing project image, preset or sidecar with Darkroom. The Global screen lists supported project files. Preview shows the file without editing it. Use the File screen of a writable project file for local development, reference selection and export.

To build the package from this repository, install the workspace dependencies with pnpm and follow the [engine build guide](../craft-kit/engine-build.md) for Rust 1.100.0 and wasm-bindgen 0.2.129. Then run the following from the repository root.

```sh
pnpm --filter @work-system/lightcraft-screen run check
pnpm --filter @work-system/lightcraft-screen run pack
```

The result is `plugins/lightcraft/build/lightcraft.zip`. The first build needs the official web archive in the build cache or access to the GitHub release. The build checks the archive's SHA-256 against the pin in [build.mjs](build.mjs). The packaged editor uses the matching source revision rebuilt with the Work System engine patch. The release supplies the font and notices.

## Edit Lightroom and Camera Raw sidecars

Open a local project RAW or its matching XMP. Darkroom asks Work System to identify a single same-stem photo and sidecar in that directory. Check the destination below **Adjustments**. When it shows the XMP filename, edits to that photo save to the sidecar after input settles or when you press Save. The first supported adjustment can create a missing sidecar for an eligible proprietary RAW. DNG needs an existing sidecar. Darkroom leaves embedded metadata, original pixels and adjacent ACR files untouched. No other application is required.

- Supported changes include exposure, contrast, highlights, shadows, whites, blacks, vibrance, saturation, texture, clarity, dehaze, HSL, color grading and parametric and point curves. Camera Raw stores point coordinates on a 0–255 grid. White balance supports As Shot and Custom when the camera has an absolute scale or the sidecar supplies the as-shot temperature and tint. On a relative scale, the editor preserves the shift from that reference.
- Darkroom uses its own rendering pipeline. Profiles, local adjustments and some camera effects can look different. Existing simple linear and radial gradients can retain and update supported local slider values. New masks, geometry changes, healing and AI selections cannot be written. Undo any unsupported change before saving. Other XML fields, opaque corrections, history and packet formatting stay in place.
- The sidecar must be a supported UTF-8 Camera Raw packet up to 1 MiB. Duplicate fields, conflicting photo names, older process settings and mixed Darkroom and Adobe settings can prevent editing. Preview and unpaired XMP use a sample photo without opening a neighboring RAW. No sample writes back to a project sidecar.
- Work System checks access and both files again before publishing. If a file or grant changes, reopen the pair to inspect the current version. Darkroom never retries a stale write against a new version. Keep all accompanying files together when moving the photo. Lightroom catalogs can require **Read Metadata from File** to pick up external edits.

## Work with photos

1. Open a photo. Use **Add photo** to select more pictures by format from the same project. Review them in the library, flag picks, assign stars and color labels, or organize them into albums.
2. Choose **Edit**, **Crop**, **Healing**, **Masking** or **Red eye** on the left. Adjust light and color alongside the photo. On a narrow screen, select a mode to open its controls. **Undo**, **Redo** and **Before and after** are in the Work System file header. On smaller screens, check **⋮ → Tools** for actions that move out of the header.
3. Open **⋮ → Photos** for Grid, Compare, Survey, search, sorting, albums and virtual copies. **Photo tools…** opens the native command groups. Use **Edit → Settings…** for preferences and **File → Advanced export…** for the original export options.
4. Open the export submenu in **⋮** and choose JPEG, PNG, TIFF or WebP. Pick a new destination when Work System prompts you. The quick export renders the active photo with its adjustments, suggests a name such as `lake-developed.png` and omits source metadata. **Save a copy** copies the linked source file. Canceling the export leaves the source untouched.

When the destination says **on this device**, development stays in the local library. This includes rendered photos and earlier local adjustments without a shared sidecar. Ratings, flags, labels, ordinary albums, titles, captions, keywords and explicitly selected reference photos also stay local. Reopening checks permissions and skips previous device adjustments if the original changed.

## Share a look

Open a legacy Darkroom preset or a Darkroom settings sidecar. For a bundle, select the preset above the adjustments, or below the photo in a narrow tab. Check the destination shown beneath its name. **Choose photo** applies the look to a virtual copy of a project image. An unlinked recipe starts on a generated sample. The reference choice stays local and is checked again on reopen. Saving updates the selected recipe's develop settings in the linked file through Work System's revision checks. Share the recipe file or a rendered export with teammates.

Comments can point to a preset or the linked photo, a mask or spot, zoom and pan. The Agent receives a summary of the linked selection and its light controls. The [Agent skill](skills/lightcraft/SKILL.md) includes a version-pinned CLI wrapper for macOS and Linux. Its first use needs GitHub access. The CLI reads the working copy and cannot access the screen's local library.

## Supported files

| Kind | Extensions and behavior |
| --- | --- |
| Images | `jpg jpeg png tif tiff webp gif bmp jxl`, plus `psd psb` composites |
| Raw photos | `dng cr2 cr3 crw nef nrw arw sr2 srf raf orf rw2 rwl raw pef srw iiq mrw x3f kdc mos erf 3fr fff mef` |
| Presets | `.lcpreset` as a single native preset, array or version 1 bundle |
| Sidecars | Adobe Camera Raw `.xmp` paired with RAW, or a legacy sidecar with one unambiguous `lc:settings` property |

Check the **Embedded preview** indicator for camera files. Decoder support varies by camera. HEIC, HEIF, AVIF and unrelated XMP recipes are outside this web integration.

## Storage and printing

- Work System scopes each local library to the device, workspace, member, installed release and linked project file. Sort order, built-in favorites, selected import and cache preferences, and XMP naming preferences follow the member across files. Keep a shared recipe or export for changes you need on other devices or after a plugin upgrade.
- Additional library references reconnect through the picker. The linked RAW and XMP pair is resolved by the host. The host stores metadata and adjustments, without image bytes. Files dropped from outside the project, extra virtual copies, smart albums, empty albums, undo stacks and transient panel state stay in the session. The host allows 512 KiB per storage scope. Export before closing if a storage warning appears, including for masks with embedded segmentation data.
- Choose **Print…** or press **⌘P** to print the selected photo with its adjustments. To compare views, open the Work System file menu (⋮) and choose **Open in → New tab** or **Open in → Split view**. Select a full-resolution photo before printing. Printing uses the active rendered image. Check the reference first if you have opened a preset.

## Verification and credits

The checks cover conditional sidecar writes and stale versions, curve and slider limits, legacy preset edits, local storage, exports and CLI checksums. Camera coverage depends on the decoder. No guarantee of identical Adobe rendering.

[Upstream source](https://github.com/storytold/lightcraft/tree/v0.23.0) is dual-licensed under MIT or Apache-2.0. The package includes the release licenses, NOTICE, font licenses and icon attribution. See `licenses/` inside the ZIP.
