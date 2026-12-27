---
name: gridcraft
description: Inspect Excel workbooks and templates (.xlsx, .xlsm, .xltx, .xltm) and prepare spreadsheet edits. Edit CSV and TSV files using Sheet. Inspect .xls, .xlt, .xlsb, .ods and .slk files read-only. Use for spreadsheet values, formulas, formatting and sheets.
---

# Sheet

Sheet 0.5.0 creates a real .xlsx file through **Sheet workbook** in Project Files. The CLI uses GridCraft 0.20.0. Only the linked Sheet screen applies source-preserving Excel changes with a conditional write. Invoke the launcher with Node from the working folder. Replace `<skill-dir>` with the directory containing this document.

```sh
node "<skill-dir>/scripts/gridcraft-cli.mjs" info budget.xlsx
```

The launcher downloads the versioned CLI from GitHub on first use, checks its SHA-256 and caches it in the user's cache directory. It supports macOS and Linux on x86_64 and arm64. The commands below abbreviate the launcher as `gridcraft-cli`.

## Inspect a workbook

| Goal | Command |
| --- | --- |
| Sheets, used ranges, tables, charts and names | `gridcraft-cli info book.xlsx`. An asterisk marks the active sheet. |
| Displayed values | `gridcraft-cli cat book.xlsx --sheet Summary --range A1:F20` |
| Formulas or CSV output | Add `--formulas` or `--csv` to `cat`. |
| Evaluate a formula | `gridcraft-cli eval '=SUM(B4:B7)' --in book.xlsx --sheet Summary` |
| Look up functions | `gridcraft-cli functions --search lookup` |

Use English function names and commas in formulas. Inspect the used range first and read only the relevant cells. Before editing an Excel-created file for the first time, run `gridcraft-cli check book.xlsx`. A passing model check alone cannot establish preservation of opaque parts, chart caches, rich strings, macros or signatures. Keep the original intact when the package or the intended edit is unsupported.

## Make a change

`run` executes commands in sequence and writes the output only after success. For Excel use a separate, explicitly requested destination that does not already exist. Never use the CLI to overwrite an Excel original or work around Sheet’s read-only or failed-save state. Use the linked Sheet screen for source edits.

```sh
gridcraft-cli run --in budget.xlsx \
  --cmd 'cell.set={"sheet":"Summary","cell":"B4","input":"1250000"}' \
  --cmd 'cell.set={"sheet":"Summary","cell":"E4","input":"=SUM(B4:D4)"}' \
  --cmd 'home.bold={"sheet":"Summary","range":"A3:E3","on":true}' \
  --out revised.xlsx
```

- Look up commands and parameters with `gridcraft-cli commands --search <term>`. Common commands include `cell.set`, `edit.fillDown`, `home.insertRows`, `home.deleteRows`, `home.insertSheet`, `sheet.rename` and `sheet.activate`.
- Specify `sheet` per command or use `sheet.activate={"sheet":"Data"}` first. Otherwise changes apply to the active sheet. Set `on` explicitly for toggles.
- For longer edits use `--script steps.jsonl` with one `id={json}` or `{"command":"id","params":{...}}` per line. Blank lines and lines starting with `#` are skipped. Keep temporary scripts outside the project. Add `--print A1:E8` to show the range after saving.
- Keep the original Excel format. CSV and TSV store one sheet without formatting. Ask before converting if more sheets or formatting are needed. Treat legacy formats as read-only. If requested, create an adjacent workbook with `gridcraft-cli convert legacy.xls legacy.xlsx`. Explain potential losses first. XLS omits fonts, fills, borders and charts. XLSB and ODS import values only.

## Work System

Write only the requested changes to the authorized destination. Members can review them as local changes. Avoid extra backups in the project. An open editor receives an external change and asks the member how to handle any unsaved edits.

Context includes the sheets, selection, active input and formula, and up to 20 rows by 10 columns of selected values. Read other ranges using the CLI. A comment such as `'Q1 Plan'!B4:C5` identifies a sheet and range. Use those with `--sheet` and `--range`. After editing, read back both the values and formulas with `cat` and report the affected sheet and range.
