---
name: wordcraft
description: Inspect Word documents and templates (.docx, .docm, .dotx, .dotm), including text, tables, formatting, comments and revisions. Use linked Docs for source-preserving Word edits. Read and edit OpenDocument text (.odt, .ott, .fodt) and RTF. Word 97-2003 files (.doc, .dot) are read-only.
---

# Working with documents in Docs

Docs 0.5.0 creates ordinary `.docx` project files. For a new project document use **Docs document** in Project Files. Keep the existing file type and resource identity when editing.

The standalone WordCraft 0.21.0 CLI reads Word packages but does not run the linked editor’s source-preserving writer or Work System’s conditional save. Use the linked Docs editor for Word edits. If only the CLI is available, inspect existing Word files without overwriting them. Never use conversion or a renamed file to bypass a protected or failed save.

## Running it

Run `scripts/wordcraft-cli.mjs` from this skill's folder with `node`. The skill cache keeps no execute permission, so don't run the file directly.

```sh
node "<this folder>/scripts/wordcraft-cli.mjs" info report.docx
```

The first run downloads wordcraft-cli 0.21.0 from the GitHub release, compares it with the published SHA-256 and keeps it in the user's cache folder (`~/Library/Caches/work-system-wordcraft` on macOS, `~/.cache/work-system-wordcraft` on Linux). It works on macOS and on Linux (x86_64, arm64). The download is about 120 MB on macOS and 170 MB on Linux. Below, `wordcraft-cli` is short for that command.

## Reading

| To | Run |
|---|---|
| Pages, words, paragraphs, properties (JSON) | `wordcraft-cli info report.docx` |
| The plain text | `wordcraft-cli text report.docx` |
| The structure: paragraphs with their style and runs, lists, tables, headers and footers, sections, comments, tracked changes (JSON) | `wordcraft-cli inspect report.docx` |
| A picture of a page | `wordcraft-cli render report.docx /tmp/page2.png --page 2` |
| A structural check | `wordcraft-cli validate report.docx` (exit 0 pass, 1 fail, 2 incomplete) |

Read `info` first and then only what the task needs. `inspect` numbers the body's blocks from 0 and gives each paragraph's `style` (such as `Heading1`) and `text`, and each table's `cells`. Write page pictures to a temporary folder outside the workspace.

## Editing

For editable OpenDocument or RTF files, `run` opens the file, runs commands in order and saves with `--save`. Saving to the file it opened changes that file. If a command fails, `run` stops and writes nothing.

```sh
wordcraft-cli run --file report.odt --author "Agent"   --cmd 'select.text={"text":"Draft"}'   --cmd 'text.insert={"text":"Final"}'   --cmd 'caret.docEnd'   --cmd 'text.newParagraph'   --cmd 'text.insert={"text":"Approved on 19 December."}'   --save report.odt
```

- The commands are the Docs ribbon's, with the same ids the app uses. `wordcraft-cli commands` lists each one with its label, location and shortcut, and `wordcraft-cli commands --json` adds its parameters. Search that list for the command you need and use its parameters exactly as given.
- Commands work where the caret or selection is, as they do for a person in the app. Place it first: `select.text` (`{"text": …, "occurrence"?: n}`), `caret.docStart`, `caret.docEnd`, `select.paragraph`, `select.all`.
- Text: `text.insert` (`"paragraphs": true` makes each line a paragraph), `text.newParagraph`, `text.delete`, `edit.replaceAll` (`{"text": …, "with": …}`).
- Formatting: `format.bold`, `format.italic`, `format.underline` (`{"value": true}`), `format.set` and `para.set` with character and paragraph properties, `styles.apply` (`{"style": "Heading 1"}`), `para.bullets`, `para.numbering`.
- Structure: `insert.table` (`{"rows": n, "cols": n}`), `insert.pageBreak`, `references.toc`, `references.footnote`, `layout.orientation`, `layout.margins`.
- Review: `review.newComment` (`{"text": …}` on the selection), `review.trackChanges` (`{"value": true}`), `review.acceptAll`, `review.rejectAll`. `--author` names who made the comments and tracked changes.
- For many steps, put them in a JSON file outside the workspace and pass `--script steps.json`: `{"commands": [{"command": "select.text", "params": {"text": "Draft"}}, "caret.docEnd"]}`.
- After editing, read the changed part again with `text` or `inspect` and tell the member what changed, by heading or quoted text.

## File types

- Linked .docx, .docm, .dotx and .dotm allow edits that the editor can map back to the source package. Signed, restricted and damaged documents can be read-only. If an edit cannot be verified, leave the original in place and report the failed operation.
- .odt, .ott, .fodt and .rtf are saved back in their own format.
- .doc and .dot are read-only, here and in the Docs screen. If the member wants to edit one, make a .docx beside it with `wordcraft-cli convert old.doc old.docx` and say so.
- `convert` also makes PDF, Markdown, HTML or plain text copies (`wordcraft-cli convert report.docx /tmp/report.pdf`). Those formats don't keep everything, so never save them over the document. Make a copy only when the member asks for one.
- A password-protected file needs `--password-file PATH` or the `WORDCRAFT_PASSWORD` environment variable. The Docs screen can't open such a file.

## In Work System

- Use the linked save for Word files. Preserve the project path and honor conflicts. Work System records the change for the member to review.
- If the member has the file open in the Docs screen, your save reaches it as an outside change. Without unsaved edits the screen shows the new version. With unsaved edits the member chooses to overwrite or reload.
- While the file is open, the context tells you its name, pages, words, the caret's page, the selected text or the caret's paragraph with its style, the headings, and whether Track Changes is on. Read anything else with the CLI.
- Work System comments in a Docs file point at the text that was selected, shown in quotes, such as “shared studio”. To find that text, use `select.text` with the quoted words, or search the output of `text`. A comment whose text is gone is shown as Outdated.
- If `inspect` says `"trackChanges": true`, the member is tracking changes: keep it on, pass `--author`, and don't accept or reject changes unless asked.
