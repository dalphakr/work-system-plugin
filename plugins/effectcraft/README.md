# Motion for Work System

Animate layers, composite scenes and render motion graphics with keyframes and effects.

![Motion with a project file open in Work System](docs/editor.png)

**Source** · Adapted from [EffectCraft 0.26.0](https://github.com/storytold/effectcraft/tree/c9339144c4ed1c5fc58292273b1c2c81c6116b58) ([repository](https://github.com/storytold/effectcraft)). This plugin keeps the `effectcraft` package ID for existing workspaces, links and skills. The Work System plugin icon is original artwork.

[EffectCraft](https://getartcraft.com/apps/effectcraft) is the open-source motion graphics and visual effects editor in the [ArtCraft](https://getartcraft.com/) family. Composite footage, animate text and shapes, edit keyframes and expressions, set up 3D cameras and lights, and render a frame or a movie. Plugin **0.5.0** runs a Work System build of the [EffectCraft 0.26.0 web engine](https://github.com/storytold/effectcraft/releases/tag/v0.26.0) inside the Work System file screen. The editor and its fonts are bundled in the package.

## Install

Open **Custom Apps → Add plugin → Browse plugins** in Work System. Find **Motion**, choose **Install**, review its file types and skill, then select **Add**.

For a manual installation, download `effectcraft.zip` from the [community plugin releases](https://github.com/dalphakr/work-system-plugin/releases). Choose **Custom Apps → Add plugin → Package** and select the unopened ZIP.

In Project Files choose **New from template → Motion project** to create a `.motion` folder. Open a project file or use **Open with → Motion** for a shared extension. The Motion entry in Custom Apps lists compositions and interchange documents. Opening a media file directly creates a read-only composition for inspection.

Use a Work System version with packaged WebAssembly, project file access and export support. The screen requires WebGPU or WebGL 2.

## Files

| Use | Extensions |
| --- | --- |
| Create and edit a Motion project | `.motion` folder containing `project.ecproj` |
| Continue editing a single project | `.ecproj` (JSON), `.ecprojx` (XML) |
| Save supported changes directly to an After Effects project | `.aep` (RIFX), `.aepx` (XML) |
| Inspect imported projects and templates | `.ectemplate`, `.lottie` |
| Inspect imported timelines | `.fcpxml`, `.otio`, `.edl`, `.aaf`, `.omf` |
| Link or inspect images and graphics | `.png`, `.jpg`, `.jpeg`, `.tif`, `.tiff`, `.gif`, `.webp`, `.bmp`, `.tga`, `.exr`, `.hdr`, `.dpx`, `.cin`, `.svg`, `.psd`, `.psb`, `.pcraft`, `.pdf`, `.ai`, `.eps`, `.vectorcraft` |
| Link or inspect video | `.mp4`, `.mov`, `.webm`, `.m4v`, `.mkv`, `.avi`, `.mxf` |
| Link or inspect audio and models | `.wav`, `.aif`, `.aiff`, `.mp3`, `.flac`, `.glb`, `.gltf`, `.obj`, `.stl`, `.fbx` |

A new Motion project opens a five-second, 1920 × 1080 composition at 30 fps. The folder is one document in Work System. Its editable member is `project.ecproj`. Keep the folder and its relative media paths together. Empty legacy single-file projects start blank. Work System saves the first edit and subsequent changes using the original format, file revision and conflict checks. A trial serialization guards against data loss. Projects that need repair, identify a newer writer, or contain fields that would be dropped open read-only when the engine can read them. The After Effects importer may reject unsupported content. Container, codec, font and embedded-resource support depends on the engine.

## Edit an After Effects original

Motion reads the original project into the editor and keeps the original bytes for saving. Changes go to the same file and revision. For verified layouts, Motion can update the following existing records.

- Composition background colors on the 8-bit grid, motion blur and work area boundaries on the source time base.
- Layer visibility, audio, solo, lock, shy, effects and motion blur switches.
- Existing 2D opacity, rotation, scale and position values. Key times and easing must stay unchanged. Keyed position requires translating the entire path by the same amount.

Only the affected bytes or XML hex digits change. Unknown records, metadata, padding, footage paths, effects and expressions remain in place. Existing After Effects links are preserved without fetching external files. Missing media, unavailable fonts, color settings and unsupported effects can affect what you see.

The writer recognizes specific 25.x and 26.x binary layouts and a 26.x XML layout. Other layouts can open read-only. Damaged or unmappable content may prevent opening. Default properties with no stored value, expression-driven transforms, key insertion, renaming and structural changes are outside the supported write set. If any change is unsupported, the whole save stops. Undo that change to continue saving the original, or use **Export → Motion project** to keep an independent editor copy. For new layers, complex effects and render queue settings, start with a Motion project. Independent file readers and the bundled engine were used for verification. Reopening these changes in Adobe After Effects remains unverified.

## Edit a composition

Use **Import**, **New layer** and **Render queue** in the file header. When space is limited, open **⋮** for the remaining actions. Use **⋮ → Tools** for composition settings, layer operations, animation, effects and keyboard shortcuts. **All commands…** opens the engine's original command groups with the current selection, keyboard bindings and effect catalog.

Switch compositions above the viewer. Use the tool strip beside it for selection, drawing and transforms. Hold a grouped tool for its variants. **More tools** lists all tools. The composition selector also opens **Tool options…** and **Viewer controls…**. On narrow screens, use the project and properties buttons in the viewer row.

Scrub the timeline or use the transport under the viewer. Search layers, toggle the graph editor, and use the keyframe controls above the layer list. **⋮ → Tools → Timeline options → Edit work area and time navigator** exposes the work-area handles, per-property animation switches and editable timecode. Choose the gear in that view to return. Right-click the column headings to configure switches and modes. Project search also opens the detailed project columns and footer actions.

Select an animated property and toggle **Graph editor** or press **Shift+F3** to inspect its current values. Drag an editable key to change its time or value. Select a Bézier key to edit its supported handles. For a combined spatial property, edit its timing in the speed graph or separate its dimensions for independent value editing. The detailed timeline under **Timeline options** includes Auto, Value, Speed, Fit, Snap, Reference and the interpolation commands.

Click the current time to go to a specific frame. Drag the link beside **Parent** onto a layer or choose a parent from the list. Use **Solo** to isolate a layer. For an animated property, the arrows in **Transform** step between its keys. Click the diamond to add or remove a key at the current time.

On a text layer, use **Character** and **Paragraph** to edit the selected text. Click a section title to open its full panel, including stroke width and justification. Click a color label to toggle it or type a hex value in the field. Use the plus button beside **Effects** to search the engine catalog, then choose an effect from its category. Click an applied effect's name for all its controls.

## Link footage

In an editable native project, choose **Import** to open **Project media**, select the file type and a file from the same Work System project, then choose **Add to composition** or an existing footage item to replace. With no active composition, adding footage creates one. The native Import menu and disk drops supply session-only bytes. To keep that footage, put it in the project and use **⋮ → Tools → Relink footage…** to replace the temporary item.

Motion projects and legacy files keep references relative to the project file. In a `.motion` folder, a sibling media file outside the folder uses a path such as `../Plate.png`. When a file reopens, the plugin checks the current project listing and reads permitted files again. The plugin remembers link records and format choices on the device. The project can also resolve its relative paths without those records. The media stays in the project. If a file moves or access changes, use **⋮ → Tools → Relink footage…** to replace the affected footage. The plugin does not follow arbitrary disk paths, network URLs or dependencies inside a linked file, such as external textures. Keep relative folder layouts intact when moving a composition.

## Render and export

- Choose **⋮ → Export → Current frame (.png)** to save the image at the playhead. **Motion project** exports a separate single-file editor project (`.ecproj` or `.ecprojx`). The host’s **Save a copy** copies the linked source. When converting a directly opened image or clip into a native project, save the copy beside that media file.
- Choose a PNG sequence, GIF, MP4, MOV or WebM preset in **⋮ → Export** to queue a job. Review the checked jobs in **Render Queue**, set the output range and resolution, then choose **Render**. Each completed download goes to Work System. Multiple outputs from a single render, including image sequences, arrive in one ZIP. The presets choose distinct filenames. If you edit the queue manually, give each output a unique filename because the web engine drops duplicate names.
- After a cancelled or unsuccessful output save, use **⋮ → Tools → Retry save** before closing the tab. Pending output bytes are held in memory for that file. A render does not replace the linked project. Queue settings are part of the project.

The MP4 presets use HEVC or AV1. The MOV presets use ProRes or uncompressed video. In the pinned web release, the native H.264 queue option failed to create its encoder thread pool during testing. Long renders share the editor thread. Some effects fall back to the CPU.

## Work System integration

Set the playhead and select layers to anchor a comment to a composition, time and layer IDs. Click the speech bubble at that point on the timeline ruler to open the matching Work System threads. Bubbles follow the visible time range and stay out of the source file, previews, prints and exports. The Agent receives a bounded summary of the active composition, selected layers, work area and missing footage. [The included skill](skills/effectcraft/SKILL.md) describes the pinned CLI. Its first use requires a verified release download. Attachment previews show the rendered frame and duration. Wide previews can also show six frame samples. Missing media is identified without requesting additional access.

Choose **Print…** or press **⌘P** to print the current composition frame. To compare views, open the Work System file menu (⋮) and choose **Open in → New tab** or **Open in → Split view**. Inline previews, attachments and historical revisions do not grant additional media access.

## Build and verification

Run `pnpm run check`, `pnpm run build` and `pnpm run pack` in this package from a configured [plugin workspace](../../README.md). Follow the [patched engine build instructions](../craft-kit/engine-build.md) for the pinned Rust and wasm-bindgen versions. The kit applies the plugin’s engine patch to [commit c933914](https://github.com/storytold/effectcraft/commit/c9339144c4ed1c5fc58292273b1c2c81c6116b58). The build verifies the upstream web archive against SHA-256 `90a61a506926a33ea283c4949bbb3eb0856373e91dae989dd5ce2b213e663c9a` and combines the rebuilt WebAssembly and bindings with the release assets in `build/effectcraft.zip`. Adapter tests cover command routing, stale file and permission checks, preview sampling, print, link scope, preservation of integer timestamps, retry behavior, comment anchors and timeline click handling. Earlier synthetic Chrome checks with the release engine and a local host fixture covered PNG, MP4, WAV and OBJ restoration, footage replacement, cancelled output retries, animated GIF, MP4 and a batch ZIP with a PNG sequence.

## Licensing

EffectCraft and its app icon are available under MIT or Apache-2.0. See the [upstream source](https://github.com/storytold/effectcraft/tree/v0.26.0), [icon license](licenses/effectcraft-icon-LICENSE.txt) and [attributions](licenses/effectcraft-ATTRIBUTION.md). The package includes the original license texts, NOTICE and third-party terms. Work System code is covered by the [repository license](../../LICENSE).
