# Design for Work System

Design interfaces, draw on boards and present prototypes. Link images and fonts from the project.

![Design with a project file open in Work System](docs/editor.png)

**Source** · Adapted from [FigCraft 0.21.0](https://github.com/storytold/figcraft/tree/8484515ecdaaeb1da86e4a452cad52b4d9bd5857) ([repository](https://github.com/storytold/figcraft)). This plugin keeps the `figcraft` package ID for existing workspaces, links and skills. The Work System plugin icon is original artwork.

This community plugin **0.5.0** adapts the Rust/WebAssembly engine of [FigCraft](https://getartcraft.com/apps/figcraft), part of [ArtCraft](https://getartcraft.com/). It uses [Storytold’s v0.21.0 source](https://github.com/storytold/figcraft/tree/v0.21.0) and [web release](https://github.com/storytold/figcraft/releases/tag/v0.21.0). The editor, renderer and bundled fonts run locally in the plugin screen.

## Install and start

1. In Work System, open **Custom Apps → Add plugin → Browse plugins**, find **Design**, choose **Install**, review its file types and skill, then select **Add**. For manual installation, get the individual [Design ZIP](https://github.com/dalphakr/work-system-plugin/releases/latest/download/figcraft.zip), check the version and [published checksum](https://github.com/dalphakr/work-system-plugin/releases/latest/download/SHA256SUMS), then use **Custom Apps → Add plugin → Package** with the unopened ZIP.
2. In a linked, writable project, right-click an empty area in Project Files and choose **New from template → Design or Board**. Enter a name and choose **Create**. Installing Design registers the `.figcraft` folder type. Open an existing design from Project Files or the Design file list. If several editors are available, use **Open with**.
3. Draw a frame, add text, then try auto layout, vector networks, components, variants, reusable styles, variables and prototype flows. Work System saves changes to the linked design. Use Design’s version history and branches to explore alternatives within that archive.

The screen requires WebAssembly SIMD and WebGPU or WebGL 2. Use a Work System build that supports packaged WebAssembly screens, file exports and plugin storage. The editor runs inside Work System.

## Files and folders

Work System shows a folder such as `Campaign.figcraft` as one design. Its `document.figcraft` member is the complete native archive, including embedded assets. Move or rename the outer folder as a unit. Missing or damaged members are never replaced with a blank design.

A save updates only the listed document member. Sibling files remain untouched. The editor checks archive integrity, indexed images, image fills and strokes with SHA-256 keys, and the corresponding embedded bytes. It carries forward extra archive members and additional fields directly on the document and identifiable layers. An extra field on a layer requires the same ID, GUID and type at save time. If that layer cannot be matched, the original stays untouched. Undo the incompatible edit before retrying.

A recoverable archive can open read-only when it needs repairs or its contents cannot be verified. This includes detached recovery assets, unsupported ZIP layouts and archives over the shared validation limits (100 MiB archive, 64 MiB per entry, 128 MiB expanded, 4,096 entries). Keep the original if you make a separate copy. Engine-generated exports can omit extensions and data from other editors.

Existing standalone `.figcraft` files stay editable in place. **Save a copy** creates a standalone archive. For the [Agent skill](skills/figcraft/SKILL.md), use the member path inside a folder or the path of the standalone file.

## Design tools

Choose Move, Frame, Rectangle, Pen or Text in the file header. The first four menus include related tools. In compact tabs these controls live above the canvas. Select a tool again or right-click it to see its variants. Open Layers or Design to switch panels. The zoom menu sits at the bottom right.

Find **Editor commands**, **Quick actions**, the mode switcher, **Version history** and **Preferences** under **⋮ → Tools**. The editor uses a single linked file. The branch selector in Layers switches between internal branches of that archive. **Rename design** changes the embedded title. Use Work System to rename the project file.

## What opens

| Files | Behavior |
| --- | --- |
| `.figcraft` | Edit a design or board with current write permission. Archives that require repairs open read-only when recoverable. |
| `.fig`, `.jam`, `.xd`, `.svg` | Inspect a best-effort import. Choose **Export → Design copy** to make an editable design. Check conversion warnings and the rendered result. |
| `.json` | Design documents and Figma REST file responses. Other JSON files can appear in extension-based lists. |
| `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.bmp` | Inspect a raster image or place it in an editable design. |
| `.ttf`, `.otf`, `.ttc`, `.otc` | See a read-only specimen of up to 12 recognized families, or load the font from a design. |

Work System checks the linked resource, revision, ETag and permission before writing. Only a managed save of the bound native document can supply those bytes. Keep unrelated designs in separate Work System tabs. Return to the linked main document for the plugin toolbar, comments and Agent context. Preview, attachments and historical versions are read-only.

## Design assets and preferences

- In an editable design, choose **Add asset**, select a file type and a file from the same project. Raster images retain an embedded copy. Clear **Keep linked to the project image** for a one-time placement. For a selected layer with an image in its first fill, **Replace the selected image** keeps its crop and adjustments. SVG and supported design imports are one-time copies.
- Linked images refresh on reopen, when the screen regains focus or visibility, and on **Refresh images**. The plugin rechecks project access, layer identity and the previous image before replacing a fill. Links to another project, a historical revision or the design’s own document member are excluded. A missing file, local replacement or deleted layer leaves the current design intact. An accepted update is a normal design edit. **Remove links** forgets the design’s image and font links on this device and keeps embedded pixels.
- Pick a project font with **Add asset** to load it into FigCraft. Reopening checks access again. Fonts stay loaded until the editor closes. Text may reflow when fonts change. Share the appropriate licensed fonts with collaborators who need them.
- Opening a project Figma REST file such as `Home.json` checks for `Home.variables.json`, then `variables.json`, and named image fills and strokes under `images/<imageRef>.<extension>` in that folder. Supported sibling encodings are PNG, JPG, JPEG, GIF and WebP. Only accessible files listed by Work System are used. Ambiguous references and missing files can leave placeholders. Open the JSON directly and export a native copy to retain resolved assets.
- The device stores up to 64 image links and 16 font links per design, scoped to the member, workspace, project file and installed release. It stores references and layer identifiers separately from the archive. After moving a design or updating the plugin, you may need to relink. Interface scale, accent color, nudge distances and custom shortcuts follow the member’s workspace preferences on this device. The release also uses its own preference keys for recent stickers, timer music and spotlight following.

## Save and export

Use **Save a copy** for the source file in its existing format. Use **Export** for an engine-generated result. **Cmd/Ctrl+Shift+S** sends a **FigCraft copy** to the destination picker. Work System handles the destination. Canceling the separate output leaves the original binding in place.

| Goal | Export |
| --- | --- |
| Deliver an image or printable design | PNG, JPEG or WebP at 1× to 4×, SVG, PDF, or Android Vector Drawable XML from the selection or current page. **PDF · all frames** puts each top-level frame on its own page. |
| Hand off layers | ZIP of design assets or layer export settings. Select layers for iOS image sets, Android drawables or Flutter resolution folders. Select one image layer for its original bytes. |
| Share a prototype or document | Offline prototype HTML, or Markdown from one selected document. Check the prototype’s interactions after export. |
| Move between editors | Native Design archive, experimental Figma design or experimental FigJam board. Select a board table or sticky notes for CSV. |

Select layers to anchor a Work System comment to a page and up to 32 layers. Reopening it selects and zooms to the layers if they still match. Imported IDs can change. FigCraft canvas comments stay separate. The Agent receives a bounded snapshot of the active page, counts, up to 20 page names and up to 10 selected layers, or a short outline on small pages. Its optional headless CLI uses release hashes pinned to 0.21.0. The first CLI download needs GitHub access.

## Printing and format support

Choose **Print…** or press **⌘P** to print the active design page. To compare views, open the Work System file menu (⋮) and choose **Open in → New tab** or **Open in → Split view**. The web engine does not support Sketch or Penpot conversion. PDF is an output format here.

The sandbox has no general file-system access, external plugin service, publishing, live collaboration or network library fetching. Project links refresh at the events above. There is no background file watcher. Use the Work System controls for copies and exports. To edit a version separately, export a copy from Version history and open it in Work System.

## Build and verification

After the [repository setup](../../CONTRIBUTING.md), run these commands in this directory.

```sh
pnpm run check
pnpm run build
pnpm run pack
```

The last command produces `build/figcraft.zip`. [The build](build.mjs) verifies the official web ZIP against SHA-256 `d67f3efca648206a0c986edb2a23f1fecb8cab4ec7539682abadf1acdad20be9`. It rebuilds the engine with [the Work System patch](engine.patch) and the [shared toolchain](../craft-kit/engine-build.md), adapts the web loader and routes a limited set of browser preferences to Work System storage. Tests cover save isolation, stale edits and links, read-only behavior, comments, context and CLI release pins. Use a synthetic project for checks against the packaged engine.

## Licenses

FigCraft and its [icon](licenses/figcraft-icon.txt) are available under [MIT](https://github.com/storytold/figcraft/blob/v0.21.0/LICENSE-MIT) or [Apache-2.0](https://github.com/storytold/figcraft/blob/v0.21.0/LICENSE-APACHE). The package includes both licenses, upstream NOTICE, [asset attribution](licenses/figcraft-ATTRIBUTION.md) and the upstream font license files. [Inter Regular and Nanum Gothic Regular](licenses/document-fonts.json) are bundled under the SIL Open Font License and loaded before File and Preview open a document. See the [repository license](../../LICENSE) and [notice](../../NOTICE) for Work System code.
