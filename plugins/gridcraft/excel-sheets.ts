import { appendedSheet } from "./excel-cells.ts";
import {
  type Book,
  type Changes,
  children,
  parse,
  relations,
  relNS,
  relPath,
  required,
  requireSafe,
  serialize,
} from "./excel-package.ts";
import type { styleMap } from "./excel-styles.ts";

// Adding a sheet makes the engine renumber unrelated relationships. Allocate
// IDs in the source graph instead. Existing tab positions and names must match.
export async function appendSheets(
  source: Book,
  before: Book,
  after: Book,
  table: string[],
  styles: Awaited<ReturnType<typeof styleMap>>,
  changes: Changes,
) {
  const names = Array.from(after.sheets.keys());
  requireSafe(
    Array.from(before.sheets.keys()).every((name, i) => name === names[i]),
  );
  const added = names.slice(before.sheets.size);
  if (!added.length) return;
  requireSafe(
    !source.hasVba && source.main === before.main && after.main === before.main,
  );
  const main = parse(await source.pkg.text(source.main), "workbook");
  const sheets = required(main, "sheets");
  const all = children(sheets, "sheet");
  requireSafe(all.length === before.sheets.size);
  const path = relPath(source.main);
  const rels = relations(await source.pkg.text(path));
  const ids = new Set(
    children(rels, "Relationship").map((r) => r.getAttribute("Id")),
  );
  let number = Math.max(...all.map((s) => Number(s.getAttribute("sheetId"))));
  const next = parse(await after.pkg.text(after.main), "workbook");
  const modelSheets = children(required(next, "sheets"), "sheet");
  let id = 0;
  for (const name of added) {
    const part = after.sheets.get(name);
    const entry = modelSheets.find((e) => e.getAttribute("name") === name);
    requireSafe(
      entry &&
        part &&
        !source.pkg.has(part) &&
        !after.pkg.has(relPath(part)) &&
        !source.pkg.has(relPath(part)) &&
        ++number <= 65534,
    );
    while (ids.has(`rId${++id}`)) {}
    const relation = rels.ownerDocument.createElementNS(
      rels.namespaceURI,
      "Relationship",
    );
    relation.setAttribute("Id", `rId${id}`);
    relation.setAttribute("Type", `${relNS}/worksheet`);
    relation.setAttribute("Target", `/${part}`);
    rels.append(relation);
    const newSheet = entry.cloneNode(true) as Element;
    newSheet.setAttribute("sheetId", String(number));
    newSheet.setAttributeNS(relNS, "r:id", `rId${id}`);
    sheets.append(newSheet);
    changes.set(part, appendedSheet(await after.pkg.text(part), table, styles));
  }
  changes.set(path, serialize(rels));
  changes.set(source.main, serialize(main));
}
