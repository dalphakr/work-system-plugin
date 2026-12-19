# EffectCraft for Work System

Open an EffectCraft project from the project tree or the plugin’s file list. The same editor handles JSON projects (`.ecproj`) and XML project copies (`.ecprojx`). Select a composition, set the playhead, and select layers to attach a Work System comment to that point in time. Preview shows the Composition panel. The full editor follows the host theme.

An empty native file starts a blank project. Its first edit triggers the first Work System write. Narrow editors open in the Minimal workspace with a Composition viewer and Timeline. The Window menu can reopen individual panels.

## Read-only imports

After Effects projects (`.aep`, `.aepx`), Essential Graphics templates (`.ectemplate`), dotLottie animations (`.lottie`) and timelines (`.fcpxml`, `.otio`, `.edl`, `.aaf`, `.omf`) open through the engine’s importers. They have no safe in-place export. The After Effects importer can refuse a project with unsupported features. Import warnings and offline media can affect the viewer.

## Editing and saving

The packaged EffectCraft 0.26.0 engine runs locally. Its composition, timeline, layer, keyframe, mask, shape, text, effects, expression, animation, tracking and rendering tools use the upstream engine. Use the menus when Work System reserves a keyboard shortcut. Work System owns file selection, save, revision checks, conflict resolution and draft recovery.

Edits are captured in the original project format. Work System writes only to the linked file. To work on another project, open it from Work System. The editor opens a project read-only if it reports repairs, identifies a newer writer or would lose fields or change media paths in a trial save. A mismatched encoding or invalid project fails to open.

Media is referenced by path. An imported clip is available in the current editor’s memory and is not embedded by saving a project. Keep source media and fonts available separately. Reopening a project does not grant access to neighboring files. Check for missing footage before rendering.

## Runtime and distribution

The plugin includes the official [EffectCraft web release](https://github.com/storytold/effectcraft/releases/tag/v0.26.0), the app icon, license texts and notices. The kit patches the glue’s startup query and module location. The plugin inlines the release’s audio worklet and prevents native file pickers from replacing the host project. No desktop process, remote viewer, service worker or network access is needed to open a project. The optional Agent CLI needs a verified download on first use.

WebGPU or WebGL 2 is required. The host blocks workers, so viewing and jobs share the main thread. Long renders can block interaction. The sandbox has no persistent browser workspace, native filesystem access, system font scan or desktop extensions. Use the Agent skill with authorized paths for file-based renders and interchange exports when browser downloads are unavailable.

## Build

In this workspace package run `pnpm run check`, `pnpm run build` or `pnpm run pack`. Packaging verifies the pinned archive and creates `build/effectcraft.zip`. The two screens are self-contained. File and Preview share the embedded engine.
