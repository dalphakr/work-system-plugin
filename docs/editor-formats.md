# Editing an existing document

The file you opened remains the save target. A new document, a format conversion and an exported copy have different destinations. If an editor cannot represent an operation in the original format without losing data, undo that operation or keep a separate copy. A successful preview does not establish editability.

These notes cover the 0.5.0 sources. The [published packages](https://github.com/dalphakr/work-system-plugin/releases/latest) and the Work System version on your device can be older. Project Files creation and linked metadata require [host support](https://github.com/dalphakr/work-system/pull/23).

## Which editor opens a file?

The host keeps an explicit default ahead of a suggested handler. Use **Open with** for a different editor. **New from template** in Project Files creates a complete file or a folder document, and typing a recognized suffix in **New file** can use the same template. Darkroom starts with a photo or its existing metadata.

| Editor | New work | Existing work |
| --- | --- | --- |
| [Docs](../plugins/wordcraft/README.md) | DOCX | Edit Word text with the original document package as the baseline. Unmapped structural changes can block saving. |
| [Sheet](../plugins/gridcraft/README.md) | XLSX | Update cells and formulas without regenerating unrelated sheets. Unsupported chart references, complex styles and ambiguous shared formula changes need care. |
| [Slides](../plugins/deckcraft/README.md) | PPTX | Edit presentations, templates and shows in their own format. Legacy binary PPT, POT and PPS open for reading. Their association with Slides does not imply a legacy binary writer. |
| [Vector](../plugins/vectorcraft/README.md) | AI | Selected Illustrator originals support matched edits to the editable program and PDF or EPS representation. Complex masks, live effects, ambiguous paths and multiple artboards can prevent source edits. |
| [Darkroom](../plugins/lightcraft/README.md) | Original photo and XMP | Adjust supported Camera Raw values in a matching sidecar. Keep the RAW untouched. ACR data is guarded and is not regenerated. |
| [Photo](../plugins/photocraft/README.md) | PSD | Edit eligible layered RGB 8-bit PSD and PSB documents. Changing unsupported layer records or converting a color model can prevent saving. |
| [Video](../plugins/filmcraft/README.md) | .video folder | Edit selected Premiere timelines in place. FCPXML and OTIO are interchange files. Neither represents a complete Final Cut library or Resolve project. |
| [Motion](../plugins/effectcraft/README.md) | .motion folder | Modify supported properties and keyframes directly in AEP or AEPX. Arbitrary effects and structural changes cannot be regenerated reliably. |
| [PDF Editor](../plugins/pdfcraft/README.md) | PDF | Edit eligible PDFs. Signed or structurally repaired originals are protected. The built-in viewer remains available. |
| [CAD](../plugins/cadcraft/README.md) | DXF | Edit supported drawing records by handle. DWG supports inspection. The editor does not write replacement DXF bytes into DWG files. |
| [Design](../plugins/figcraft/README.md) | .figcraft folder | Keep the existing folder format and older single files. External FIG and JAM files remain protected during import. |

## Why some new projects use folders

A new project must retain the full editor state across sessions. Original-backed edits can preserve opaque data by changing known records in an existing file. A blank project has no original records to preserve.

- **Video** keeps a timeline and its media references in a .video project. During testing, regenerating one multitrack OTIO timeline shortened it from 3,282 to 2,677 frames. A Final Cut XML round trip dropped two markers, two transitions and eight metadata blocks. An interchange file would lose work as a default project.
- **Motion** keeps the composition model in a .motion project. Full AEP regeneration discarded records even when the engine reported no warnings. Targeted updates preserve existing records but do not supply a complete After Effects writer for new compositions.
- **Design** keeps its existing folder storage for the design document and assets. Converting an imported design can lose unrecognized plugin data and images.

Keep linked media with the project and retain access to the original resources. A folder document does not automatically copy every referenced file. Older editor-specific files still open through their original handlers.

## How to verify a handoff

Use a file created by the receiving application. Keep a clean copy. Save a meaningful edit to the same project path, reopen it, then make a second edit in the original application. Check formulas, relationships, layer identities, masks, references and unrecognized records as appropriate. Compare both edits, not just the rendered image.

The Office checks used a document created in Word, a workbook created in Excel and a presentation created in PowerPoint on macOS. We edited them in the installed Work System plugins and then edited and saved each in its original application. Other format checks use public samples, independent readers and structural or rendering comparisons. They do not establish full compatibility with proprietary desktop applications. Each editor README lists its boundaries.

For plugin authors, see [Working with project files](file-workspace.md).
