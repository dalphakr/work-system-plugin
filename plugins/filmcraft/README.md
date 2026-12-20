# FilmCraft for Work System

FilmCraft is a nonlinear video editor from the [ArtCraft](https://getartcraft.com/) team. This community plugin runs the [FilmCraft 0.21.1](https://github.com/storytold/filmcraft/releases/tag/v0.21.1) WebAssembly editor inside Work System. You can cut footage, mix audio, edit captions, add titles and effects, and review a sequence in the same `.fcproj` project that the desktop editor and CLI use.

## Install and open

1. In **Custom Apps → Browse plugins**, search for **FilmCraft**, review its screens and Agent skill, then select **Install** and **Add**. For manual installation, choose **Custom Apps → + → Add plugin… → Package** and select the unopened FilmCraft ZIP from [Releases](https://github.com/dalphakr/work-system-plugin/releases/latest).
2. Open a `.fcproj` from your project or the FilmCraft list in Custom Apps. Use **Open with** if several editors are installed. For a new cut, create a project in FilmCraft desktop or use the [Agent skill](skills/filmcraft/SKILL.md) to create a sequence in a new file.
3. Edit in the File tab. In a narrow tab, scroll horizontally or use Shift+wheel to reach the side panels. Work System manages saves, drafts, keyboard shortcuts and conflicts. FilmCraft saves in its current project schema. Keep a copy before editing an older project.

Plugin 0.2.0 requires a Work System host with project file selection, document storage and separate file export. The editor needs WebAssembly and a supported graphics backend. Browser audio, video decoding and H.264 encoding depend on the WebView. The engine and audio worklet ship in the package.

## Bring media into a project

Use **File → Import** to select media from the same Work System project. The editor accepts video such as MP4 and MOV, audio such as WAV, stills such as PNG and JPEG, and captions such as SRT and WebVTT. Codec support varies by file. Only `.fcproj` opens as an editable document. Open a sequence before importing captions. They become editable cues inside the project.

- A saved project references selected media by relative path. Keep those folders together when copying a project. The plugin remembers each chosen project URI, item and media identity, and a SHA-256 digest in local document storage. It stores no footage there.
- Reopening requests fresh bytes under current host permissions. The host scopes grants to the member, device, resource, installation and release. Changes to those bindings may require a new selection. Missing, replaced and denied files stay offline. Use **File → Link Media → Locate** to verify a source. Local drag-and-drop alone gives the tab no persistent project grant.
- On a linked-file notification, return to the tab or export, the plugin rechecks linked media. If a source becomes unavailable or changes, playback and output stop. Save project edits and reopen to reconnect. Preview shows the Program monitor without restoring private media grants.
- To use an existing proxy, select the original in the Project panel and choose **Clip → Proxy → Attach Proxies**. Choose the matching proxy, then use **View → Toggle Proxies**. FilmCraft checks duration and frame rate. Export uses originals.

## Review and deliver

Select clips or a transition, or place the playhead, to anchor a Work System comment. The Agent receives a bounded summary of the active sequence, nearby clips, selection, markers and captions. Its optional headless CLI uses pinned release hashes and needs an authorized working folder.

**Export MP4** renders the whole active sequence in SDR at its frame size and rate. FilmCraft supplies Program frames with captions and the AAC mix. WebCodecs encodes H.264. Keep the tab open, avoid changing the cut and use **Cancel** to stop. A new file goes to the Work System save dialog. The upstream web build's own H.264 preset attempts to start a native thread pool, so use the separate MP4 action in the tab.

Use the editor's export commands for other outputs such as WAV, Motion JPEG video, stills and subtitle files. The host prompts for each file. Current Work System builds limit project exports to 100 MiB. Use the download option for larger outputs when available. **Save a copy** creates a separate project document. No export replaces the linked source.

**Open in FilmCraft desktop** requires a writable local project and a host that supports the installed editor on that Mac. Use it for native background workers, proxy generation, Project Manager, threaded mask tracking, hardware-specific codecs and larger deliveries. Finish saving in one editor before switching to the other. Browser jobs run while the tab is open and share its memory. The MP4 action needs an available AVC encoder, even dimensions and online originals. The browser action is for square-pixel Rec. 709 sequences. Use the desktop editor for long, HDR or non-square-pixel exports.

## Build and verification

With the workspace dependencies installed, run `pnpm run check`, `pnpm run build` and `pnpm run pack` in this directory. The package is `build/filmcraft.zip`. The build verifies the [official web archive](https://github.com/storytold/filmcraft/releases/download/v0.21.1/filmcraft-web-0.21.1.zip) against SHA-256 `76ac2218397c3a1452dd3b9c7f434be1040820e9d4eff0d6c25f272276200854`. Tests cover project writes, path safety, anchors, context and release selection. Synthetic browser checks exercised the real engine with a local host substitute. They covered saved links, proxy attachment, caption import, a replacement audio file, an offline original, revoked access and a canceled render. Both a generated sequence and a reopened linked clip produced decodable H.264 video with stereo AAC. Device permissions and native editor handoff require host integration checks.

[FilmCraft source](https://github.com/storytold/filmcraft/tree/v0.21.1) is licensed under [MIT](https://github.com/storytold/filmcraft/blob/v0.21.1/LICENSE-MIT) or [Apache-2.0](https://github.com/storytold/filmcraft/blob/v0.21.1/LICENSE-APACHE). Copyright 2026 ArtCraft Team and FilmCraft contributors. The package includes both licenses, [NOTICE](https://github.com/storytold/filmcraft/blob/v0.21.1/NOTICE), the icon attribution and font licenses. ArtCraft names and logos belong to their respective owners.
