# LightCraft for Work System

![LightCraft](assets/lightcraft.png)

Develop a raw photo, review a look with a teammate and export a finished image while keeping the camera original intact. [LightCraft](https://getartcraft.com/apps/lightcraft) is the photo library and raw developer in the [ArtCraft](https://getartcraft.com/) suite. This Work System plugin **0.2.0** runs the Rust application from [storytold/lightcraft v0.23.0](https://github.com/storytold/lightcraft/releases/tag/v0.23.0) locally as WebAssembly.

## Install and open

Install the Work System package `lightcraft.zip` in **Custom Apps**. Open an existing project image, preset or sidecar with LightCraft. The Global screen lists supported project files. Preview shows the file without editing it. Use the File screen of a writable project file for local development, reference selection and export.

To build the package from this repository, install the workspace dependencies with pnpm, then run the following from the repository root.

```sh
pnpm --filter @work-system/lightcraft-screen run check
pnpm --filter @work-system/lightcraft-screen run pack
```

The result is `plugins/lightcraft/build/lightcraft.zip`. The first build needs the official web archive in the build cache or access to the GitHub release. The build checks the archive's SHA-256 against the pin in [build.mjs](build.mjs).

## Work with photos

1. Open a photo. Use **Add photo** to select more pictures by format from the same project. Review them in the library, flag picks, assign stars and color labels, or organize them into albums.
2. Develop a selection with exposure, white balance, tone curves, color grading, crop, detail, masks and healing. Use the engine's comparison view and undo history to check the result.
3. Choose JPEG, PNG, TIFF or WebP and click **Export image**. Pick a new destination when Work System prompts you. The quick export renders the active photo with its adjustments, suggests a name such as `lake-developed.png` and omits source metadata. **Save a copy** copies the linked source file. Canceling the export leaves the source untouched.

**Photo adjustments save separately on this device.** Save records the current local settings. It never replaces original image pixels. Reopening the same project file restores that library, including selected project references, develop adjustments, ratings, flags, labels, ordinary album membership and edits to title, caption and keywords. LightCraft rechecks access and skips old adjustments when the source content has changed. A missing or inaccessible reference triggers a notice.

## Share a look

Open a LightCraft preset or sidecar. For a bundle, select the preset in the header. **Choose photo** applies the look to a virtual copy of a project image. An unlinked recipe starts on a generated sample. The reference choice stays local and is checked again on reopen. Saving updates the selected recipe's develop settings in the linked file through Work System's revision checks. Share the recipe file or a rendered export with teammates.

Comments can point to a preset or the linked photo, a mask or spot, zoom and pan. The Agent receives a summary of the linked selection and its light controls. The [Agent skill](skills/lightcraft/SKILL.md) includes a version-pinned CLI wrapper for macOS and Linux. Its first use needs GitHub access. The CLI reads the working copy and cannot access the screen's local library.

## Supported files

| Kind | Extensions and behavior |
| --- | --- |
| Images | `jpg jpeg png tif tiff webp gif bmp jxl`, plus `psd psb` composites |
| Raw photos | `dng cr2 cr3 crw nef nrw arw sr2 srf raf orf rw2 rwl raw pef srw iiq mrw x3f kdc mos erf 3fr fff mef` |
| Presets | `.lcpreset` as a single native preset, array or version 1 bundle |
| Sidecars | UTF-8 `.xmp` with one unambiguous LightCraft `lc:settings` element or attribute |

Check the **Embedded preview** indicator for camera files. Decoder support varies by camera. HEIC, HEIF, AVIF and foreign XMP recipes are outside this web integration.

## Storage and desktop features

- Work System scopes each local library to the device, workspace, member, installed release and linked project file. Sort order, built-in favorites, selected import and cache preferences, XMP naming preferences and export format follow the member across files. Keep a shared recipe or export for changes you need on other devices or after a plugin upgrade.
- Only project references chosen through the picker can reconnect. The host stores metadata and adjustments, without image bytes. Files dropped from outside the project, extra virtual copies, smart albums, empty albums, undo stacks and transient panel state stay in the session. The host allows 512 KiB per storage scope. Export before closing if a storage warning appears, including for masks with embedded segmentation data.
- The web engine uses CPU photo rendering, WebGL2 and offline maps. For native model runtimes, external editors or desktop catalog management, use **Open in LightCraft desktop** when available on a supported Work System host with LightCraft installed. It opens the linked file. Export first to carry device-local adjustments into another editor. The guest cannot install models or launch arbitrary programs.

## Verification and credits

The checks cover format registration, partial recipe edits, source and export separation, scoped photo lookup, bounded storage and CLI checksums. A loopback test with the release engine and a simulated host exercised synthetic PNG development, multi-photo reopen, preset relinking, denied access, separate PNG, JPEG, WebP and TIFF file output and a canceled TIFF export. Native app launch, device persistence across an actual Work System restart and camera-specific decoding require host testing.

[Upstream source](https://github.com/storytold/lightcraft/tree/v0.23.0) is dual-licensed under MIT or Apache-2.0. The package includes the release licenses, NOTICE, font licenses and icon attribution. See `licenses/` inside the ZIP.
