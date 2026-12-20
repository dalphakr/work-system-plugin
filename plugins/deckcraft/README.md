# DeckCraft for Work System

[ArtCraft](https://github.com/storytold/artcraft) is a suite of creative applications. Its presentation editor, [DeckCraft](https://github.com/storytold/deckcraft), brings slide design, speaker notes, reviews and presentation playback to project files. Work System plugin **0.2.0** bundles the [upstream 0.20.0 web engine](https://github.com/storytold/deckcraft/releases/tag/v0.20.0). The editor runs locally in the plugin sandbox with WebAssembly and WebGPU or WebGL 2.

## Install

1. Open **Custom Apps → Browse plugins** in Work System. Find **DeckCraft** and check the plugin version, supported extensions and Agent skill.
2. Select **Install → Add**. For manual installation, choose **Custom Apps → + → Add plugin… → Package** and select [deckcraft.zip](https://github.com/dalphakr/work-system-plugin/releases/latest/download/deckcraft.zip) without unpacking it.
3. Open a presentation in its project or in DeckCraft's file list. Choose **Open with** if another app handles the extension by default.

The export, media, settings and desktop features require the corresponding Work System host capabilities. Opening and editing a local file requires no separate DeckCraft installation.

## Open, edit and present

| Files | Behavior |
| --- | --- |
| `.deckcraft` | Native DeckCraft presentation with in-place editing |
| `.pptx`, `.potx`, `.ppsx` | PowerPoint presentation, template or show with a matching writer for each |
| `.slidecraft` | Read-only legacy native import |
| `.ppt`, `.pot`, `.pps` | Read-only PowerPoint 97–2003 import |
| `.txt`, `.md`, `.rtf` | Read-only slides derived from an outline |

Edit slide masters, layouts, text, shapes, tables and charts in the ribbon. Add notes, transitions and animations, then press **F5** to present. Preview opens in Reading View. Select slides or objects and use **Shift+Cmd+M** or **Shift+Ctrl+M** to discuss them in Work System. The Review tab manages comments embedded in the presentation.

Work System owns the source path, automatic saving and conflict resolution. It saves to the linked file with a revision check. Only the original format can be written back. When DeckCraft reports a recovered deck with no original path, the recovered slides stay read-only. Use a separate output to keep them.

The editor and Preview load Inter Regular and Nanum Gothic Regular offline. This lets you mix Korean and English on the same slide. PDF export embeds subsets of these fonts when used. Other typefaces may be substituted, which can change line breaks.

## Export and desktop tools

- Select an **Export format** above the canvas and choose **Export**. Options include PowerPoint, DeckCraft, PDF, a PNG of the current slide, animated GIF and text or RTF outlines. **More options…** opens DeckCraft's own export dialog for all-slide PNG or JPEG output, transparency, GIF timing and PDF options. All-slide image export hands off each numbered image separately.
- **File → Save As** also hands the copy to Work System. The original stays linked even when the output uses another format or you cancel the destination dialog. The destination dialog controls whether a copy is created. The engine's internal file label may follow the chosen copy format.
- **File → Print** produces a PDF for printing. **File → Export** offers PDF handouts. GIF output advances through slides without animating transitions or builds.
- For a writable local project on a supported Mac, **Open in DeckCraft desktop** asks Work System to save pending edits and open its trusted installed editor. Use the desktop application for native windows, system services, printers or hardware-specific features. Work System controls eligibility, installation and launch.

## Project media and view settings

**Project media** lets you insert a copy of an image, audio clip or video from the current project. For a deck with a missing external reference, save first, then choose the **Reconnect** entry and use **Choose file…** to select the matching project file in Work System. Reconnecting reloads the deck and resets undo history. The host scopes the local mapping to the workspace member, installed release and linked file on this device. **Forget connection** removes the saved mapping.

On open, DeckCraft asks Work System to reauthorize saved selections and return fresh bytes. It checks the project list for accessible relative paths. A connection can require a new selection after an upgrade. The plugin never fetches an external URL or opens an arbitrary device path. A missing or inaccessible project file leaves its reference unresolved. Rendered slides and exported copies can include the resolved content. On source saves DeckCraft removes temporary media bytes and keeps the original links. No media bytes are stored in preferences.

Work System remembers supported view settings across editor sessions, including the ribbon, notes pane, ruler, gridlines, smart guides, grayscale, presenter and cursor options, view and zoom. The host controls the light or dark theme. Preview does not persist preferences.

## Verification and limits

Use Node and pnpm as described in the [repository build guide](../../CONTRIBUTING.md#test-your-plugin). From this folder run `pnpm run check`, `pnpm run build` and `pnpm run pack`. The ZIP is written to `build/deckcraft.zip`. The build verifies the SHA-256 digests of the web archive, both document fonts and their license notices. Tests cover file identity, exports, comment locations, access changes, media and preference boundaries. The small synthetic fixtures are excluded from the ZIP.

- The screen saves one linked source at a time. Close additional engine documents before saving. Macro-enabled, encrypted and OpenDocument presentations are unsupported. Legacy and complex Office content can differ from the original.
- Project media uses the web editor's image, audio and video formats. Codec support varies. Automatic resolution considers up to 100 references, 128 MiB per file and 192 MiB total. It skips pre-embedded data, previews and historical revisions. Refreshing a link requires reopening the file or reconnecting the media.
- The optional [Agent skill](skills/deckcraft/SKILL.md) uses the matching headless CLI for scripted creation, inspection, rendering and editing. It checks the platform release digest before installation and needs GitHub access on first use.

## License and attribution

The adapter follows the [Work System repository license](../../LICENSE). The upstream DeckCraft engine and app icon retain the contributors' [MIT](https://github.com/storytold/deckcraft/blob/v0.20.0/LICENSE-MIT) or [Apache-2.0](https://github.com/storytold/deckcraft/blob/v0.20.0/LICENSE-APACHE) terms. The ZIP contains the upstream licenses, [NOTICE](https://github.com/storytold/deckcraft/blob/v0.20.0/NOTICE), [asset credits](licenses/deckcraft-ATTRIBUTION.md) and third-party notices. ArtCraft trademarks remain with their owners.

The plugin includes unmodified [Inter Regular](licenses/OFL-Inter.txt) by The Inter Project Authors and [Nanum Gothic Regular](licenses/OFL-nanum-gothic.txt) by NHN Corporation under the SIL Open Font License 1.1. The [font manifest](licenses/document-fonts.json) records their sources in VectorCraft 0.26.0 and the verified SHA-256 digests.
