# Docs for Work System

Write and review Word, OpenDocument and RTF documents. Track changes, add images and export PDFs.

![Docs with a project file open in Work System](docs/editor.png)

**Source** · Adapted from [WordCraft 0.21.0](https://github.com/storytold/wordcraft/tree/261c6192c03d90fe6de6ca2ccd4beae37f865159) ([repository](https://github.com/storytold/wordcraft)). This plugin keeps the `wordcraft` package ID for existing workspaces, links and skills. The Work System plugin icon is original artwork.

Write a proposal, review a teammate’s edits and export a PDF from the same project tab. Docs 0.5.0 uses an embedded version of the [WordCraft 0.21.0 web engine](https://github.com/storytold/wordcraft/releases/tag/v0.21.0) from [ArtCraft](https://getartcraft.com/). The editor and its fonts run locally in the plugin screen.

## Install and open

1. Go to **Custom Apps → Add plugin → Browse plugins** and search for **Docs** or `.docx`. Choose **Install**, review the package and select **Add**. For manual installation, select the unopened [wordcraft.zip](https://github.com/dalphakr/work-system-plugin/releases/latest/download/wordcraft.zip) under **Custom Apps → Add plugin → Package**.
2. Open Docs to browse documents or use **Open with → Docs** on a project file. Working with project assets and separate outputs requires [file workspace support](https://github.com/dalphakr/work-system/pull/14) in the client and server.
3. Edit text, apply styles, insert tables and images or review tracked changes. Work System saves edits to the linked file when you have write access. If another copy changes, resolve the conflict before continuing.

## New project documents

Choose **Docs document** in Project Files, choose the folder and enter a name. Work System creates a blank Word document with the fixed `.docx` suffix and opens that project file. The template contains one empty paragraph, page settings and styles. It has no author, external links or macros. Docs requests preference only for DOCX. An explicit handler choice takes precedence.

## Editing and review

Use **Undo**, **Redo**, **Insert**, **Format** and **Review** in the Work System header. Narrow panes move actions into **⋮ → Tools**. Select text to see formatting controls. Select a picture, a chart or a table to open tools for that object.

Choose **⋮ → Tools → All editing tools** for the complete ribbon, including drawing, layout, references, mail merge and developer controls. While the ribbon is open it replaces the three editing menus. **Close tools** restores those menus. **Search commands…** looks up editing commands. **Find and replace** searches the document.

**Review → Document comments** shows comments stored in the document. The file header’s comment button opens Work System discussions. Tracked changes stay in the document.

## Files and output

| Task | Formats |
| --- | --- |
| Edit an eligible Word document or template in place | `.docx`, `.docm`, `.dotx`, `.dotm` |
| Edit OpenDocument or RTF in place | `.odt`, `.ott`, `.fodt`, `.rtf` |
| Read a legacy Word file | `.doc`, `.dot`. Export a modern copy to keep editing. |
| Share a rendered document | PDF or a PNG of the current page |
| Export a separate editable copy | Word, Word XML, OpenDocument, RTF, HTML, Markdown, LaTeX or plain text |

For a linked Word file, Docs compares your edits with the engine’s initial view and applies the changes to the original package. A text edit can keep the original styles, paragraph IDs, pictures and unrecognized parts even if the editor cannot display them. Unchanged parts retain their original bytes. Work System still checks the file version and your write access.

Signed files, files with editing restrictions and damaged or unsupported packages may open read-only or fail to open. Some edits to fields, mixed formatting, tracked ranges, linked objects or relationships cannot be mapped safely. If a save fails, the original stays intact. Undo the affected change and retry. An export is a separate conversion and can lose those features. Editing a linked Word template changes the template itself.

Use **⋮ → Export** to choose a format. Work System asks where the result should go. **Save to project** creates a new file in a writable local checkout. Choose **Download** for a different location, an unsupported project format or a large output. A canceled export leaves the original in place. Open the resulting copy separately to work on it.

**⋮ → Save a copy** copies the saved project file. Choose **Export** for a different format, including a Word template or the current page as a PNG. New documents and separate outputs do not replace the file linked to the tab. Edits made to the linked original still follow normal autosave. Attachment previews and past revisions are read-only.

A conversion can change pagination, fonts, macros and format-specific features. Keep the original when fidelity matters. A macro-enabled extension describes the file format and does not imply VBA execution.

## Pictures, fonts and settings

When inserting a picture, adding a font, attaching a template or choosing a recipient list, click **Choose from project…** and select the file in Work System. To import from the device choose **Browse this computer…**. Inserted pictures travel with a document that embeds them. When you reopen the same project document on this device, Docs requests the selected fonts again under your current permissions. Updates and other documents can require a new selection. Keep referenced resources available to other readers.

The plugin remembers preferences and a small Normal template on this device for the current member and workspace. The embedded editor uses an isolated store. Device fonts and browser data are separate. [Nanum Gothic Regular](licenses/document-fonts.json) is included for Korean text in the editor and PDF exports.

Choose **Print…** or press **⌘P** to print the linked document with its page layout. To compare views, open the Work System file menu (⋮) and choose **Open in → New tab** or **Open in → Split view**.

## Collaboration and development

Work System comments can point to selected text. A changed or removed passage can make the original quote outdated. The Agent can use the current selection and its surrounding text as context. The optional [Docs skill](skills/wordcraft/SKILL.md) uses a separate CLI. On first use its Node launcher downloads the pinned release for macOS or Linux on x86-64 or arm64 and verifies the archive digest.

Follow the [repository setup](../../CONTRIBUTING.md#test-your-plugin) and the [engine build instructions](../craft-kit/engine-build.md) for the included engine.patch, then run `pnpm run check` and `pnpm run pack` in this folder. The output is `build/wordcraft.zip`. For a round trip, edit a paragraph, save, reopen the linked DOCX in an independent Word reader and check the text. Compare the original and saved ZIP entries, relationship targets, paragraph IDs, styles and unchanged objects. Test a second edit after reopening.

The integration follows the [repository license](../../LICENSE). The [upstream engine](https://github.com/storytold/wordcraft/tree/v0.21.0) retains its MIT or Apache-2.0 terms. The package includes upstream notices, font licenses and source information in `licenses/`. Report issues with the plugin and host versions in the [issue tracker](https://github.com/dalphakr/work-system-plugin/issues).
