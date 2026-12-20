# PhotoCraft for Work System

PhotoCraft 0.2.0 brings ArtCraft’s layer-based photo editor to a Work System project tab. Paint, retouch, adjust color, work with masks, and place project images as embedded Smart Objects. The plugin bundles the official PhotoCraft **0.24.6** WebAssembly application. Editing and rendering run locally in the isolated guest. [ArtCraft](https://github.com/storytold/artcraft) · [PhotoCraft source](https://github.com/storytold/photocraft/tree/v0.24.6) · [Upstream release](https://github.com/storytold/photocraft/releases/tag/v0.24.6)

## Install

1. In **Custom Apps → Browse plugins**, find **PhotoCraft**. Select **Install**, review the file types and skill, then choose **Add**.
2. For manual installation, download the plugin ZIP. In **Custom Apps → + → Add plugin… → Package**, select the unopened ZIP and check the version. [PhotoCraft plugin ZIP](https://github.com/dalphakr/work-system-plugin/releases/latest/download/photocraft.zip)
3. Open the editor from Custom Apps to browse project images, or choose **Open with → PhotoCraft** on a file. Use a Work System release with the file workspace bridge and a browser supporting WebGL 2 or WebGPU.

## Save a project or export an image

Work System saves edits to a writable, single-file `.pcraft` after a pause. The adapter checks the document identity and compares the native manifest before enabling in-place editing. A change on disk can require a conflict decision. Use **Reload** to switch to the external version.

Use **Export copy…** in the file view to create a separate file. Confirm the format, then choose the destination in the host. Work System handles the save dialog or browser download. Canceling leaves the source in place.

| Choice | What the copy contains |
| --- | --- |
| PhotoCraft | An editable native bundle including layers and embedded objects, available for compatible native documents |
| PNG | PhotoCraft’s full-size Quick Export render with transparency |
| JPEG | The PNG render flattened on white, encoded by the browser at 92% quality |

For additional output settings, use PhotoCraft’s **File → Export** menu in an editable document. The bridge passes through image downloads produced by the web engine. The host’s **Save a copy** takes the current file in its original format. Background snapshots and autosaves stay in the source workflow.

## Use project images

1. Open a writable PhotoCraft document and select **Place image…**. Choose a format and an accessible file in the same project.
2. Select **Place as a new Smart Object**, then **Place image**. Click on the image canvas, adjust the transform and press **Enter** to commit. **Esc** cancels placement.
3. To update an existing layer, select its Smart Object in Layers. Open the project image chooser, choose the current project file and use **Replace selected Smart Object**. The original project asset stays intact.

PhotoCraft remembers up to five recent project references per document. On reopening, returning to the editor or opening the chooser, it checks current access and compares the latest bytes with the recorded digest. **Updated** identifies a changed source. You decide when to replace the selected layer. An inaccessible source drops out of the chooser. The embedded copy remains part of the document.

The host stores reference URIs and fingerprints locally. Interface, cursor, ruler, grid and transparency preferences and the last accepted export format are scoped to the workspace member. The project image itself is stored in the native document after placement. Preview keeps editing and project actions disabled.

## Formats

| Workflow | Extensions |
| --- | --- |
| Edit in place | `.pcraft` (single-file ZIP) |
| Review layered documents | `.psd`, `.psb`, `.psdt`, `.ora`, `.pdn`, `.kra`, `.krz`, `.xcf`, `.xcfgz`, `.af`, `.afdesign`, `.afphoto`, `.afpub` |
| Review photos and graphics | `.png`, `.jpg`, `.jpeg`, `.tif`, `.tiff`, `.tx`, `.webp`, `.gif`, `.bmp`, `.tga`, `.ico`, `.qoi`, `.heic`, `.heif`, `.hif`, `.svg`, `.svgz` |
| Review camera RAW | `.dng`, `.cr2`, `.cr3`, `.nef`, `.nrw`, `.arw`, `.pef`, `.orf`, `.rw2`, `.raf` |
| Review other image formats | `.exr`, `.hdr`, `.pbm`, `.pgm`, `.ppm`, `.pam`, `.pfm`, `.dds`, `.fits`, `.fit`, `.fts`, `.dpx`, `.cin`, `.dcm`, `.dicom`, `.dc3`, `.iff`, `.lbm`, `.ilbm` |

Import fidelity depends on the upstream decoder, available fonts, document features and memory. Review engine warnings before using a render. For an editable conversion, use the bundled Agent skill to create a separate `.pcraft` file. The skill checks official CLI archive hashes for macOS and Linux on x64 or arm64. Its first run requires network access. [PhotoCraft skill](skills/photocraft/SKILL.md)

## Host integration and limits

- **Open in PhotoCraft desktop** is available when Work System offers the native handoff and a trusted installation is present. Use it for operating-system dialogs, native devices, folder-based work and external desktop tools.
- The web editor embeds project images. A project reference tracks the source for refresh. Native filesystem links, browser preset databases and desktop automation depend on their own runtime.
- Comments refer to the image or canvas dimensions. The web build exposes no exact selection-mask or active-layer API. Native Agent context includes canvas size, color mode, depth and up to 24 top-level layers.
- The web engine treats browser downloads as unconfirmed, so its internal tab may retain an asterisk after Work System has acknowledged a write. Use the host’s save status.

## Build and verify

From this folder in a bootstrapped checkout, run `pnpm run check`, `pnpm run build` and `pnpm run pack`. The output is `build/photocraft.zip`. The builder verifies the pinned web archive, rejoins its two gzip pieces and includes the engine and notices. [Build script](build.mjs)

Unit coverage includes native bundle identity and CRCs, changed document trees, reference permissions, changed images and preference filtering. Headless Chromium tests with a synthetic Work System host exercise real application rendering, placement, Smart Object replacement, layered copies, PNG and JPEG creation, cancellation and reference restoration. Other browser engines and native installations require separate testing.

## Credits and licenses

Copyright © 2026 ArtCraft Team and the PhotoCraft contributors. The bundled app and upstream icon are available under MIT or Apache-2.0. The ZIP includes both licenses, NOTICE, ATTRIBUTION.md and the icon license. [MIT](https://github.com/storytold/photocraft/blob/v0.24.6/LICENSE-MIT) · [Apache-2.0](https://github.com/storytold/photocraft/blob/v0.24.6/LICENSE-APACHE) · [Notice](https://github.com/storytold/photocraft/blob/v0.24.6/NOTICE) · [Attribution](https://github.com/storytold/photocraft/blob/v0.24.6/ATTRIBUTION.md) · [Icon license](assets/photocraft-LICENSE.txt)
