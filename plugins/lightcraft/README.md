# Darkroom for Work System

Develop camera raw files and photos, compare adjustments and save reusable presets.

![Darkroom with a project file open in Work System](docs/editor.png)

**Source** · Adapted from [LightCraft 0.23.0](https://github.com/storytold/lightcraft/tree/4ddea79fae78d10b3d2b86ac108a26fa9ed01581) ([repository](https://github.com/storytold/lightcraft)). This plugin keeps the `lightcraft` package ID for existing workspaces, links and skills. The Work System plugin icon is original artwork.

Develop a raw photo, review a look with a teammate and export a finished image while keeping the camera original intact. [LightCraft](https://getartcraft.com/apps/lightcraft) is the photo library and raw developer in the [ArtCraft](https://getartcraft.com/) suite. This Work System plugin **0.4.0** runs the Rust application from [storytold/lightcraft v0.23.0](https://github.com/storytold/lightcraft/releases/tag/v0.23.0) locally as WebAssembly.

## Install and open

In **Custom Apps → Add plugin → Browse plugins**, find **Darkroom**, choose **Install**, review its file types and select **Add**. For a manual installation, use **Package** and select `lightcraft.zip`. Open an existing project image, preset or sidecar with Darkroom. The Global screen lists supported project files. Preview shows the file without editing it. Use the File screen of a writable project file for local development, reference selection and export.

To build the package from this repository, install the workspace dependencies with pnpm and follow the [engine build guide](../craft-kit/engine-build.md) for Rust 1.100.0 and wasm-bindgen 0.2.129. Then run the following from the repository root.

```sh
pnpm --filter @work-system/lightcraft-screen run check
pnpm --filter @work-system/lightcraft-screen run pack
```

The result is `plugins/lightcraft/build/lightcraft.zip`. The first build needs the official web archive in the build cache or access to the GitHub release. The build checks the archive's SHA-256 against the pin in [build.mjs](build.mjs). The packaged editor uses the matching source revision rebuilt with the Work System engine patch. The release supplies the font and notices.

## Work with photos

1. Open a photo. Use **Add photo** to select more pictures by format from the same project. Review them in the library, flag picks, assign stars and color labels, or organize them into albums.
2. Choose **Edit**, **Crop**, **Healing**, **Masking** or **Red eye** on the left. Adjust light and color alongside the photo. On a narrow screen, select a mode to open its controls. **Undo**, **Redo** and **Before and after** are in the Work System file header. On smaller screens, check **⋮ → Tools** for actions that move out of the header.
3. Open **⋮ → Photos** for Grid, Compare, Survey, search, sorting, albums and virtual copies. **Photo tools…** opens the native command groups. Use **Edit → Settings…** for preferences and **File → Advanced export…** for the original export options.
4. Open the export submenu in **⋮** and choose JPEG, PNG, TIFF or WebP. Pick a new destination when Work System prompts you. The quick export renders the active photo with its adjustments, suggests a name such as `lake-developed.png` and omits source metadata. **Save a copy** copies the linked source file. Canceling the export leaves the source untouched.

**Photo adjustments save separately on this device.** Save records the current local settings. It never replaces original image pixels. Reopening the same project file restores that library, including selected project references, develop adjustments, ratings, flags, labels, ordinary album membership and edits to title, caption and keywords. Darkroom rechecks access and skips old adjustments when the source content has changed. A missing or inaccessible reference triggers a notice.

## Share a look

Open a Darkroom preset or sidecar. For a bundle, select the preset above the adjustments, or below the photo in a narrow tab. Check the destination shown beneath its name. **Choose photo** applies the look to a virtual copy of a project image. An unlinked recipe starts on a generated sample. The reference choice stays local and is checked again on reopen. Saving updates the selected recipe's develop settings in the linked file through Work System's revision checks. Share the recipe file or a rendered export with teammates.

Comments can point to a preset or the linked photo, a mask or spot, zoom and pan. The Agent receives a summary of the linked selection and its light controls. The [Agent skill](skills/lightcraft/SKILL.md) includes a version-pinned CLI wrapper for macOS and Linux. Its first use needs GitHub access. The CLI reads the working copy and cannot access the screen's local library.

## Supported files

| Kind | Extensions and behavior |
| --- | --- |
| Images | `jpg jpeg png tif tiff webp gif bmp jxl`, plus `psd psb` composites |
| Raw photos | `dng cr2 cr3 crw nef nrw arw sr2 srf raf orf rw2 rwl raw pef srw iiq mrw x3f kdc mos erf 3fr fff mef` |
| Presets | `.lcpreset` as a single native preset, array or version 1 bundle |
| Sidecars | UTF-8 `.xmp` with one unambiguous Darkroom `lc:settings` element or attribute |

Check the **Embedded preview** indicator for camera files. Decoder support varies by camera. HEIC, HEIF, AVIF and foreign XMP recipes are outside this web integration.

## Storage and printing

- Work System scopes each local library to the device, workspace, member, installed release and linked project file. Sort order, built-in favorites, selected import and cache preferences, and XMP naming preferences follow the member across files. Keep a shared recipe or export for changes you need on other devices or after a plugin upgrade.
- Only project references chosen through the picker can reconnect. The host stores metadata and adjustments, without image bytes. Files dropped from outside the project, extra virtual copies, smart albums, empty albums, undo stacks and transient panel state stay in the session. The host allows 512 KiB per storage scope. Export before closing if a storage warning appears, including for masks with embedded segmentation data.
- Choose **Print…** or press **⌘P** to print the selected photo with its adjustments. To compare views, open the Work System file menu (⋮) and choose **Open in → New tab** or **Open in → Split view**. Select a full-resolution photo before printing. Printing uses the active rendered image. Check the reference first if you have opened a preset.

## Verification and credits

The checks cover format registration, partial recipe edits, source and export separation, scoped photo lookup, bounded storage and CLI checksums. An earlier loopback test with the upstream release engine and a simulated host exercised synthetic PNG development, multi-photo reopen, preset relinking, denied access, separate PNG, JPEG, WebP and TIFF file output and a canceled TIFF export. The revised native layout, persistence after a Work System restart and individual camera models require installed-host testing.

[Upstream source](https://github.com/storytold/lightcraft/tree/v0.23.0) is dual-licensed under MIT or Apache-2.0. The package includes the release licenses, NOTICE, font licenses and icon attribution. See `licenses/` inside the ZIP.
