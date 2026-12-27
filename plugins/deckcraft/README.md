# Slides for Work System

Edit PowerPoint presentations, arrange slides and speaker notes, present a deck or export a PDF.

![Slides with a project file open in Work System](docs/editor.png)

**Source** · Adapted from [DeckCraft 0.20.0](https://github.com/storytold/deckcraft/tree/99f845c691382f9d6e38d224cd19b617ac49096d) ([repository](https://github.com/storytold/deckcraft)). This plugin keeps the `deckcraft` package ID for existing workspaces, links and skills. The Work System plugin icon is original artwork.

[ArtCraft](https://github.com/storytold/artcraft) is a suite of creative applications. Its presentation editor, [DeckCraft](https://github.com/storytold/deckcraft), brings slide design, speaker notes, reviews and presentation playback to project files. Work System plugin **0.5.0** adapts the [upstream 0.20.0 web engine](https://github.com/storytold/deckcraft/releases/tag/v0.20.0). The editor runs locally in the plugin sandbox with WebAssembly and WebGPU or WebGL 2.

## Install

1. Open **Custom Apps → Add plugin → Browse plugins** in Work System. Find **Slides** and check the plugin version, supported extensions and Agent skill.
2. Select **Install → Add**. For manual installation, choose **Custom Apps → Add plugin → Package** and select [deckcraft.zip](https://github.com/dalphakr/work-system-plugin/releases/latest/download/deckcraft.zip) without unpacking it.
3. Open a presentation in its project or in Slides's file list. Choose **Open with** if another app handles the extension by default.

Export, linked media and preferences use the Work System file workspace.

## Open, edit and present

Choose **Slides presentation** in Project Files to create a `.pptx` with an empty title and subtitle on a widescreen slide. The project file opens in Slides. Existing workspaces keep their explicit app choices.

| Files | Behavior |
| --- | --- |
| `.pptx` | Default for new presentations. Saves to the original PowerPoint file. |
| `.potx`, `.ppsx` | Edits the template or show itself. Save a separate PPTX to start a presentation from it. |
| `.deckcraft` | Existing Slides presentations remain editable in their original format. |
| `.slidecraft` | Read-only legacy native import |
| `.ppt`, `.pot`, `.pps` | Read-only PowerPoint 97–2003 import |
| `.txt`, `.md`, `.rtf` | Read-only slides derived from an outline |

Use **New slide**, **Insert** and **Present** in the file header. On narrow screens, look in **⋮** for actions that no longer fit. **Present** starts on the selected slide. **F5** starts the configured show. **Slide show → Record** rehearses slide timings. Camera and narration recording are unavailable in the web engine. **Open in** controls tabs and split views.

- Select a shape to edit its dimensions in points, position, fill, outline, text and stacking order. On smaller screens choose **Format** beside the selected object. When the opening slide has one visible, unlocked object outside its placeholders, Slides selects it automatically.
- Choose **⋮ → Tools → Slide → Editing tools…** for the original editing groups. Use the group name to switch to drawing, tables, charts, playback or master controls as the selection permits. Right-click a supported command to add it to **Favorites** for this session. **New from template…** creates a separate PowerPoint file.
- The slide counter opens thumbnails for navigation and reordering. Type in **Add speaker notes** or use the notes icon to expand the editor. Reading view and zoom are at the right end of the footer. An attachment preview shows the actual slide pages without notes or editing controls.
- Use **Shift+Cmd+M** or **Shift+Ctrl+M** to discuss selected objects in Work System. **Tools → Review → Presentation comments** opens comments embedded in the deck.

Work System owns the source path, automatic saving and conflict resolution. It saves to the linked file with a revision check. Only the original format can be written back. When Slides reports a recovered deck with no original path, the recovered slides stay read-only. Use a separate output to keep them.

On a PowerPoint save, Slides compares the edited deck with its opening state and applies the changes to the original package. This preserves unrelated parts, including extensions the editor cannot display. If Slides cannot match an edit to the original, it stops the save. Undo the edit or save a separate copy before closing. Copies and exports are generated from the editor model and may omit unsupported Office features.

The editor and Preview load Inter Regular and Nanum Gothic Regular offline. This lets you mix Korean and English on the same slide. PDF export embeds subsets of these fonts when used. Other typefaces may be substituted, which can change line breaks.

## Export and print

- **⋮ → Save a copy** copies the source in its original format. **⋮ → Export** creates a separate file. Choose PowerPoint, Slides, PDF, PDF handouts, a PNG of the current slide, all slides as PNG or JPEG, an animated GIF or a text or RTF outline. The image series sends each numbered file separately.
- **More options…** opens native controls for notes pages, handouts, hidden slides, PNG transparency and GIF timing. GIF export advances through slides without animating transitions or builds. **Shift+Cmd+S** or **Shift+Ctrl+S** opens Save As. The original project file remains linked after a separate output or cancellation.
- **⋮ → Print…** or **Cmd+P** / **Ctrl+P** sends a slide PDF to the host print panel. Use **Tools → Print options…** for ranges, handouts, paper settings and notes pages.

## Project media and view settings

**⋮ → Tools → Project media** lets you insert a copy of an image, audio clip or video from the current project. For a deck with a missing external reference, save first, then choose the **Reconnect** entry and use **Choose file…** to select the matching project file in Work System. Reconnecting reloads the deck and resets undo history. The host scopes the local mapping to the workspace member, installed release and linked file on this device. **Forget connection** removes the saved mapping.

On open, Slides asks Work System to reauthorize saved selections and return fresh bytes. It checks the project list for accessible relative paths. A connection can require a new selection after an upgrade. The plugin never fetches an external URL or opens an arbitrary device path. A missing or inaccessible project file leaves its reference unresolved. Rendered slides and exported copies can include the resolved content. On source saves Slides removes temporary media bytes and keeps the original links. No media bytes are stored in preferences.

Work System remembers supported view settings across editor sessions, including the notes pane, ruler, gridlines, smart guides, grayscale, presenter and cursor options, view and zoom. The host controls the light or dark theme. Preview does not persist preferences.

## Verification and limits

Use Node and pnpm as described in the [repository build guide](../../CONTRIBUTING.md#test-your-plugin). The [engine build guide](../craft-kit/engine-build.md) explains the pinned source and local patch. From this folder run `pnpm run check`, `pnpm run build` and `pnpm run pack`. The ZIP is written to `build/deckcraft.zip`. The build verifies the SHA-256 digests of the web archive, both document fonts and their license notices. Tests cover file identity, exports, comment locations, access changes, media and preference boundaries. The small synthetic fixtures are excluded from the ZIP.

- The screen saves one linked source at a time. Use **Open in** to compare files. Macro-enabled, encrypted and OpenDocument presentations are unsupported. Complex layouts, animations and linked objects can look different in Slides. Removing or changing content with unsupported Office data may prevent a source save. The embedded thumbnail and summary information can lag behind the slides.
- Project media uses the web editor's image, audio and video formats. Codec support varies. Automatic resolution considers up to 100 references, 128 MiB per file and 192 MiB total. It skips pre-embedded data, previews and historical revisions. Refreshing a link requires reopening the file or reconnecting the media.
- The optional [Agent skill](skills/deckcraft/SKILL.md) uses the matching headless CLI for scripted creation, inspection, rendering and editing. It checks the platform release digest before installation and needs GitHub access on first use.

## License and attribution

The adapter follows the [Work System repository license](../../LICENSE). The upstream DeckCraft engine and app icon retain the contributors' [MIT](https://github.com/storytold/deckcraft/blob/v0.20.0/LICENSE-MIT) or [Apache-2.0](https://github.com/storytold/deckcraft/blob/v0.20.0/LICENSE-APACHE) terms. The ZIP contains the upstream licenses, [NOTICE](https://github.com/storytold/deckcraft/blob/v0.20.0/NOTICE), [asset credits](licenses/deckcraft-ATTRIBUTION.md) and third-party notices. ArtCraft trademarks remain with their owners.

The plugin includes unmodified [Inter Regular](licenses/OFL-Inter.txt) by The Inter Project Authors and [Nanum Gothic Regular](licenses/OFL-nanum-gothic.txt) by NHN Corporation under the SIL Open Font License 1.1. The [font manifest](licenses/document-fonts.json) records their sources in VectorCraft 0.26.0 and the verified SHA-256 digests.
