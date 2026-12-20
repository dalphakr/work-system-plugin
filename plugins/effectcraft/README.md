# EffectCraft for Work System

[EffectCraft](https://getartcraft.com/apps/effectcraft) is the open-source motion graphics and visual effects editor in the [ArtCraft](https://getartcraft.com/) family. Composite footage, animate text and shapes, edit keyframes and expressions, set up 3D cameras and lights, and render a frame or a movie. Plugin **0.2.0** runs the [official EffectCraft 0.26.0 web engine](https://github.com/storytold/effectcraft/releases/tag/v0.26.0) inside the Work System file screen. The editor and its fonts are bundled in the package.

## Install

Open **Custom Apps → Browse plugins** in Work System. Find **EffectCraft**, choose **Install**, review its file types and skill, then select **Add**.

For a manual installation, download `effectcraft.zip` from the [community plugin releases](https://github.com/dalphakr/work-system-plugin/releases). Choose **Custom Apps → + → Add plugin… → Package** and select the unopened ZIP.

Open a project file or use **Open with → EffectCraft** for a shared extension. The EffectCraft entry in Custom Apps lists compositions and interchange documents. Opening a media file directly creates a read-only composition for inspection.

Use a Work System version with packaged WebAssembly, project file access and export support. The screen requires WebGPU or WebGL 2.

## Files

| Use | Extensions |
| --- | --- |
| Save edits to the linked project | `.ecproj` (JSON), `.ecprojx` (XML) |
| Inspect imported projects and templates | `.aep`, `.aepx`, `.ectemplate`, `.lottie` |
| Inspect imported timelines | `.fcpxml`, `.otio`, `.edl`, `.aaf`, `.omf` |
| Link or inspect images and graphics | `.png`, `.jpg`, `.jpeg`, `.tif`, `.tiff`, `.gif`, `.webp`, `.bmp`, `.tga`, `.exr`, `.hdr`, `.dpx`, `.cin`, `.svg`, `.psd`, `.psb`, `.pcraft`, `.pdf`, `.ai`, `.eps`, `.vectorcraft` |
| Link or inspect video | `.mp4`, `.mov`, `.webm`, `.m4v`, `.mkv`, `.avi`, `.mxf` |
| Link or inspect audio and models | `.wav`, `.aif`, `.aiff`, `.mp3`, `.flac`, `.glb`, `.gltf`, `.obj`, `.stl`, `.fbx` |

An empty native file starts a blank project. Work System saves the first edit and subsequent changes using the original format, file revision and conflict checks. A trial serialization guards against data loss. Projects that need repair, identify a newer writer, or contain fields that would be dropped open read-only when the engine can read them. The After Effects importer may reject unsupported content. Container, codec, font and embedded-resource support depends on the engine.

## Link footage

In an editable native project, choose **Project media…**, select the file type and a file from the same Work System project, then choose **Add to composition** or an existing footage item to replace. With no active composition, adding footage creates one. The native Import menu and disk drops supply session-only bytes. To keep that footage, put it in the project and use **Project media…** to replace the temporary item.

Native project saves keep project-relative references. When a file reopens, the plugin checks the current project listing and reads permitted files again. The plugin remembers link records and format choices on the device. The project can also resolve its relative paths without those records. The media stays in the project. If a file moves or access changes, use **Project media…** to replace the affected footage. The plugin does not follow arbitrary disk paths, network URLs or dependencies inside a linked file, such as external textures. Keep relative folder layouts intact when moving a composition.

## Render and export

- Choose **Export… → Current frame · PNG** to save the image at the playhead. **Project copy** exports the current engine project separately. The host’s **Save a copy** copies the linked source. When converting a directly opened image or clip into a native project, save the copy beside that media file.
- Choose a PNG sequence, GIF, MP4, MOV or WebM preset and **Add to queue**. Review the checked jobs in **Render Queue**, set the output range and resolution, then choose **Render**. Each completed download goes to Work System. Multiple outputs from a single render, including image sequences, arrive in one ZIP. The presets choose distinct filenames. If you edit the queue manually, give each output a unique filename because the web engine drops duplicate names.
- After a cancelled or unsuccessful output save, use **Retry save** before closing the tab. Pending output bytes are held in memory for that file. A render does not replace the linked project. Queue settings are part of the project.

The MP4 presets use HEVC or AV1. The MOV presets use ProRes or uncompressed video. In the pinned web release, the native H.264 queue option failed to create its encoder thread pool during testing. Use a tested preset or the installed desktop editor for that workflow. Long renders share the editor thread. Some effects fall back to the CPU.

## Work System integration

Set the playhead and select layers to anchor a comment to a composition, time and layer IDs. The Agent receives a bounded summary of the active composition, selected layers, work area and missing footage. [The included skill](skills/effectcraft/SKILL.md) describes the pinned CLI. Its first use requires a verified release download. Narrow screens use a compact workspace and Preview maximizes the composition viewer.

When available, **Open in EffectCraft desktop** asks Work System to save pending edits and hand the file to the trusted installed editor. The host controls availability and activation. System fonts, external helpers, optional model downloads and desktop extensions depend on the desktop installation. Inline previews, attachments and historical revisions do not grant additional media access.

## Build and verification

Run `pnpm run check`, `pnpm run build` and `pnpm run pack` in this package from a configured [plugin workspace](../../README.md). The build verifies the upstream web archive against SHA-256 `90a61a506926a33ea283c4949bbb3eb0856373e91dae989dd5ce2b213e663c9a` and produces `build/effectcraft.zip`. The adapter tests cover source identity, link scope, preservation of integer timestamps, retry behavior and comment anchors. Synthetic Chrome checks with the real engine and a local host fixture covered PNG, MP4, WAV and OBJ restoration, footage replacement, cancelled output retries, animated GIF, MP4 and a batch ZIP with a PNG sequence. Live workspace permissions and desktop activation require integration testing.

## Licensing

EffectCraft and its app icon are available under MIT or Apache-2.0. See the [upstream source](https://github.com/storytold/effectcraft/tree/v0.26.0), [icon license](licenses/effectcraft-icon-LICENSE.txt) and [attributions](licenses/effectcraft-ATTRIBUTION.md). The package includes the original license texts, NOTICE and third-party terms. Work System code is covered by the [repository license](../../LICENSE).
