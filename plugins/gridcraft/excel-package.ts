import { openOpc } from "../craft-kit/opc.ts";

export type Package = Awaited<ReturnType<typeof openOpc>>;
export type Changes = Map<string, string | Uint8Array | null>;
export const sheetNS =
  "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
export const relNS =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const packageNS = "http://schemas.openxmlformats.org/package/2006/";
const spreadsheet =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.";
const families = new Map([
  ["xlsx", `${spreadsheet}sheet.main+xml`],
  ["xltx", `${spreadsheet}template.main+xml`],
  ["xlsm", "application/vnd.ms-excel.sheet.macroEnabled.main+xml"],
  ["xltm", "application/vnd.ms-excel.template.macroEnabled.main+xml"],
]);
export function excelType(name: string) {
  return families.get(name.slice(name.lastIndexOf(".") + 1).toLowerCase());
}
export function requireSafe(ok: unknown): asserts ok {
  if (!ok) throw new Error("Sheet cannot preserve this workbook change.");
}
export function parse(xml: string, root: string, namespace = sheetNS) {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const el = doc.documentElement;
  requireSafe(
    !doc.doctype &&
      el?.namespaceURI === namespace &&
      el.localName === root &&
      !doc.getElementsByTagNameNS("*", "parsererror").length,
  );
  return el;
}
export function serialize(el: Element) {
  return new XMLSerializer().serializeToString(el);
}
export function children(el: Element, name: string) {
  return Array.from(el.children).filter(
    (e) => e.namespaceURI === el.namespaceURI && e.localName === name,
  );
}
export function child(el: Element, name: string) {
  const list = children(el, name);
  requireSafe(list.length <= 1);
  return list[0];
}
export function required(el: Element, name: string) {
  const node = child(el, name);
  requireSafe(node);
  return node;
}
export function targets(owner: string, target: string) {
  requireSafe(target && !/[\\%?#:]/.test(target));
  const stack = target.startsWith("/") ? [] : owner.split("/").slice(0, -1);
  for (const part of target.replace(/^\//, "").split("/")) {
    if (part === "..") requireSafe(stack.pop());
    else if (part !== ".") {
      requireSafe(part);
      stack.push(part);
    }
  }
  return stack.join("/");
}
export function relPath(owner: string) {
  const slash = owner.lastIndexOf("/") + 1;
  return `${owner.slice(0, slash)}_rels/${owner.slice(slash)}.rels`;
}
export function relations(text: string) {
  const root = parse(text, "Relationships", `${packageNS}relationships`);
  const ids = new Set<string>();
  for (const link of children(root, "Relationship")) {
    const id = link.getAttribute("Id");
    requireSafe(id && !ids.has(id));
    ids.add(id);
  }
  return root;
}
export function types(text: string) {
  return parse(text, "Types", `${packageNS}content-types`);
}
export const typePath = "[Content_Types].xml";
function internal(link: Element, owner: string, pkg: Package) {
  requireSafe((link.getAttribute("TargetMode") ?? "Internal") === "Internal");
  const part = targets(owner, link.getAttribute("Target") ?? "");
  requireSafe(pkg.has(part));
  return part;
}
export type Book = Awaited<ReturnType<typeof readBook>>;

// An extension and a PK header alone don't identify a workbook. Follow only
// internal package relationships, never an external link or a disk path.
export async function readBook(name: string, bytes: Uint8Array) {
  const family = excelType(name);
  requireSafe(family);
  const pkg = await openOpc(bytes);
  const declarations = types(await pkg.text(typePath));
  const overrides = new Map<string, string>();
  for (const item of children(declarations, "Override")) {
    const path = item.getAttribute("PartName"),
      mime = item.getAttribute("ContentType");
    requireSafe(path && mime);
    requireSafe(path.startsWith("/") && !overrides.has(path.slice(1)));
    overrides.set(path.slice(1), mime);
  }
  const root = relations(await pkg.text("_rels/.rels"));
  const docs = children(root, "Relationship").filter(
    (n) => n.getAttribute("Type") === `${relNS}/officeDocument`,
  );
  requireSafe(docs.length === 1 && docs[0]);
  const main = internal(docs[0], "", pkg);
  requireSafe(overrides.get(main) === family);
  const workbook = parse(await pkg.text(main), "workbook");
  const links = children(
    relations(await pkg.text(relPath(main))),
    "Relationship",
  );
  const named = (kind: string) => {
    const matches = links.filter(
      (n) => n.getAttribute("Type") === `${relNS}/${kind}`,
    );
    requireSafe(matches.length <= 1);
    return matches[0] ? internal(matches[0], main, pkg) : undefined;
  };
  const hasVba =
    pkg.names.some((n) => /\/vbaProject\.bin$/i.test(n)) ||
    links.some((n) => /\/vbaProject$/i.test(n.getAttribute("Type") ?? "")) ||
    Array.from(declarations.children).some((e) =>
      /vbaProject/i.test(e.getAttribute("ContentType") ?? ""),
    );
  requireSafe(!hasVba || /\.xl[st]m$/i.test(name));
  const sheets = new Map<string, string>();
  const used = new Set<string>();
  for (const sheet of children(required(workbook, "sheets"), "sheet")) {
    const id = sheet.getAttributeNS(relNS, "id"),
      title = sheet.getAttribute("name");
    const link = links.find((n) => n.getAttribute("Id") === id);
    requireSafe(id && link && title);
    const path = internal(link, main, pkg);
    const kind = link.getAttribute("Type");
    if (kind === `${relNS}/chartsheet`) continue;
    requireSafe(
      kind === `${relNS}/worksheet` &&
        overrides.get(path) === `${spreadsheet}worksheet+xml` &&
        !used.has(path) &&
        !sheets.has(title),
    );
    used.add(path);
    sheets.set(title, path);
  }
  requireSafe(sheets.size);
  const charts = Array.from(overrides)
    .filter(
      ([, type]) =>
        type ===
        "application/vnd.openxmlformats-officedocument.drawingml.chart+xml",
    )
    .map(([part]) => part);
  return {
    pkg,
    main,
    sheets,
    charts,
    hasVba,
    strings: named("sharedStrings"),
    styles: named("styles"),
    chain: named("calcChain"),
  };
}
export async function removeChain(book: Book, changes: Changes) {
  if (!book.chain) return;
  const path = relPath(book.main);
  const xml = async (part: string) => {
    const text = changes.get(part) ?? (await book.pkg.text(part));
    requireSafe(typeof text === "string");
    return text;
  };
  const rels = relations(await xml(path)),
    declarations = types(await xml(typePath));
  for (const link of children(rels, "Relationship"))
    if (link.getAttribute("Type") === `${relNS}/calcChain`) link.remove();
  for (const override of children(declarations, "Override"))
    if (override.getAttribute("PartName") === `/${book.chain}`)
      override.remove();
  changes.set(path, serialize(rels));
  changes.set(typePath, serialize(declarations));
  changes.set(book.chain, null);
}
