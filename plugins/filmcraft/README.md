# Video for Work System

Edit video, audio and subtitles on a timeline. Render in the background and create proxies.

![Video with a project file open in Work System](docs/editor.png)

**Source** · Adapted from [FilmCraft 0.21.1](https://github.com/storytold/filmcraft/tree/b2853f13f27f3bafdaf96666f9c5f121bf98f7df) ([repository](https://github.com/storytold/filmcraft)). This plugin keeps the `filmcraft` package ID for existing workspaces, links and skills. The Work System plugin icon is original artwork.

FilmCraft is a nonlinear video editor from the [ArtCraft](https://getartcraft.com/) team. This community plugin runs the [FilmCraft 0.21.1](https://github.com/storytold/filmcraft/tree/v0.21.1) WebAssembly engine in Work System. Cut footage, mix audio, grade, edit captions and titles, and comment on a timeline in a `.fcproj` file. Version **0.4.0** puts editing commands in the Work System header. Background renders and proxy jobs can finish after you close the editor tab.

To compare two views of the sequence, use the Work System file menu (⋮) and choose **Open in → New tab** or **Open in → Split view**.

## Install and open

1. In **Custom Apps → Add plugin → Browse plugins**, search for **Video**. Review its screens and Agent skill, then choose **Install** and **Add**. To install a package manually, select the unopened Video plugin ZIP from [Work System plugin releases](https://github.com/dalphakr/work-system-plugin/releases/latest) under **Custom Apps → Add plugin → Package**.
2. Open a `.fcproj` in your project or use the Video list in Custom Apps. Use **Open with** when several editors are registered. The [Agent skill](skills/filmcraft/SKILL.md) can also create a new sequence in an unused project file.
3. Edit in the File tab. In narrow tabs, use the buttons beside **Source** and **Program** to open Media or the inspector. Scroll the timeline to see later clips. Work System manages saves, drafts, conflicts and tab shortcuts. Use **Save a copy** before editing an older project. Video saves its current schema.

Background jobs require an installed plugin and a writable project tab on a Work System build with background job support. The editor needs WebAssembly and a supported graphics backend. The package includes its engine and audio worklet.

## Editing controls

Switch sequences above the timeline. Use the selection, razor, slip, hand and text tools there. Right-click a tool for more choices. The monitor offers frame stepping and playback. Use **Proxies** to switch playback sources.

Open the file menu (⋮) for **Clip**, **Sequence**, **Markers**, **Graphics**, **Settings** and **Keyboard shortcuts**. **All commands** searches the engine’s menu labels, paths and shortcuts. For example, search for “audio track mixer” to change the mix. **Workspace → Full panel layout** restores docking, bin views, extra track controls and the complete inspector. **Toggle detailed monitor** exposes the monitor ruler, marks and transport settings. Use **Back to editing** to return from export settings or the full layout.

## Connect original footage

Choose **Import** in the file header or its overflow menu and select files from the same Work System project. Only `.fcproj` opens as a document. Media includes MP4 and MOV video, WAV audio, stills such as PNG and JPEG, and SRT and WebVTT subtitles. Open a sequence before importing subtitles. Cues become part of that sequence.

Project files keep paths relative to the document. Keep those folders together when moving a cut. Local document storage remembers selected project URIs, item identities and SHA-256 digests. Reopening reads the bytes again under current permissions. A new member, device, installation, release or document may require selection again. Dragging media into the editor alone provides no lasting read grant.

Use **Relink media → Locate** to verify missing or moved footage. The plugin rechecks linked media on focus, visibility return, matching change notifications and delivery. If a linked file changes or permission ends, playback and delivery stop. Save project edits and reopen the file to reconnect. Attachment Preview samples the Program image and shows additional frames at wide widths. It never restores private media grants. Offline sources get a sequence summary.

## Render while you work

1. Activate the sequence and choose **Background render** in the file header or its overflow menu.
2. Check the sequence, format, frame size and proposed output name. Change the output name if another job uses it. Choose **Queue render** and confirm in Work System. The plugin saves pending changes and checks the saved file and original media before submitting.
3. Once Work System accepts the job, you can close the file tab or keep editing. Keep Work System open. Use its jobs panel to follow progress, cancel a job or save its result. Later edits do not change the queued snapshot.

| Action | Result |
| --- | --- |
| **Background render** | The entire active sequence from original media. Choose full, half or quarter frame dimensions. |
| **Create proxy** | The whole selected source video at half or quarter dimensions, independent of timeline trims, effects and attached proxies. |
| **Export → MP4 video (.mp4)** | Immediate full-size export of the active sequence. Keep the tab open and the cut unchanged. **Cancel** stops the export. |

The two job types remember the last accepted format and frame size separately. **MP4** uses WebCodecs H.264 and FilmCraft AAC. It needs an available AVC encoder, square pixels, Rec. 709 and even output dimensions. **MOV** uses FilmCraft Motion JPEG and PCM and can run without an AVC encoder. When H.264 is unavailable or a short frame-order check fails, the settings offer MOV only. If encoding fails later, queue a new job in MOV. Reduced dimensions may round to even pixels. Motion JPEG files can be large. A job runs in a separate sandboxed engine with the submitted bytes. Render snapshots include all project originals, including sources for nested sequences. Make sure they are online and selected through Work System. A proxy job reads only the chosen video.

Use **Export** for MOV video, WAV audio and SRT captions. For an individual frame, open **Workspace → Toggle detailed monitor** and use the camera button. **Workspace → Export settings** opens the original export controls. Work System prompts separately for the output file. Use the plugin’s MP4 controls for H.264, since the upstream web preset attempts to start an unavailable thread pool.

## Edit with a proxy

For example, import `shots/intro.mp4` and select it in the Project panel. Choose **Create proxy**, verify the source folder and select **Half** and **MP4**. Choose **Queue proxy**, confirm and save the finished `intro proxy.mp4` into the project. Select the original in **Media** (the Project panel) and choose **Clip → Attach proxy to first Project selection**. This uses the first selected Project item even if a different timeline clip is highlighted. Pick the new file and use **Proxies** above the monitor. Video checks the timing. The original stays linked and the next render reads it at full resolution. Attach each proxy explicitly after saving it.

## Review and limits

Select clips or a transition, or place the playhead, to anchor a comment. Click the speech bubble on the timeline ruler to open the threads at that point. A clip or transition comment follows its current start time. The bubbles appear only in the editor and stay out of the project and exports. The Agent receives a bounded summary of the active timeline, nearby clips, selection, markers and captions.

The job queue runs for the current Work System session. Wait for confirmation before closing the tab. Save completed results before exiting. Video processing needs enough memory for the selected media and output. Codec availability varies by browser. Current project exports have a 100 MiB host limit. When available, use the download option for larger files. The queue covers sequence rendering and source proxies. It does not add Project Manager, threaded mask tracking or persistent preview caches.

## Build and verification

With workspace dependencies and the patched FilmCraft engine available, run `pnpm run check`, `pnpm run build` and `pnpm run pack` here. Install `build/filmcraft.zip`. The build verifies the [pinned web archive](https://github.com/storytold/filmcraft/releases/download/v0.21.1/filmcraft-web-0.21.1.zip) against SHA-256 `76ac2218397c3a1452dd3b9c7f434be1040820e9d4eff0d6c25f272276200854`.

The 0.3.0 synthetic Chrome and WebKit checks used the real engine, removed the editing frame and exercised independent MP4 and MOV jobs. Decoded outputs retained frame rate and stereo audio. The generated proxies passed attachment and playback-mode selection. The checks used the Work System job frame with local substitutes for permissions, scheduling and final storage.

[FilmCraft](https://github.com/storytold/filmcraft/tree/v0.21.1) is available under [MIT](https://github.com/storytold/filmcraft/blob/v0.21.1/LICENSE-MIT) or [Apache-2.0](https://github.com/storytold/filmcraft/blob/v0.21.1/LICENSE-APACHE). Copyright 2026 ArtCraft Team and FilmCraft contributors. The package includes both licenses, [NOTICE](https://github.com/storytold/filmcraft/blob/v0.21.1/NOTICE), icon attribution and font licenses. ArtCraft names and logos belong to their respective owners.
