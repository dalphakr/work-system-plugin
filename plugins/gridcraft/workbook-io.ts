import type {
  CraftPage,
  CraftWorkspace,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { fromBase64, toBase64 } from "../craft-kit/bytes.ts";
import { checkDocument, workbookView } from "./gridcraft.ts";

export const outputs = {
  pdf: "PDF · active sheet (.pdf)",
  selection: "PDF · selection (.pdf)",
  all: "PDF · entire workbook (.pdf)",
  xlsx: "Excel workbook (.xlsx)",
  xlsm: "Macro-enabled workbook (.xlsm)",
  xltx: "Excel template (.xltx)",
  xltm: "Macro-enabled template (.xltm)",
  json: "GridCraft workbook (.json)",
  csv: "CSV · active sheet (.csv)",
  tsv: "TSV · active sheet (.tsv)",
  html: "HTML · active sheet (.html)",
};
type Output = keyof typeof outputs;
export function outputType(value: string | null): Output {
  return (
    Object.keys(outputs).find((key): key is Output => key === value) ?? "xlsx"
  );
}

const result = z.object({
  base64: z.string(),
  bytes: z.number().int().nonnegative(),
});

async function ready(page: CraftPage) {
  const [{ doc, busy }] = await Promise.all([
    workbookView(page),
    checkDocument(page),
  ]);
  if (busy)
    throw new Error("Finish editing the cell or close the dialog first.");
  return doc;
}

export async function exportWorkbook(
  page: CraftPage,
  workspace: CraftWorkspace,
  name: string,
  type: Output,
  current: () => boolean,
) {
  const { selection } = await ready(page);
  const pdf = type === "pdf" || type === "selection" || type === "all";
  const params: Record<string, string> = pdf
    ? { sheets: type === "all" ? "all" : "active" }
    : { format: type };
  if (type === "selection") {
    if (!selection) throw new Error("Select cells to export first.");
    params.range = selection;
  }
  if (!current()) return false;
  // file.exportPdf would also post a gridcraft:save event. file.print returns
  // the same rendered PDF without starting a second export or a print dialog.
  const data = result.parse(
    await page.execute(pdf ? "file.print" : "file.saveBytes", params),
  );
  const bytes = fromBase64(data.base64);
  if (
    bytes.length !== data.bytes ||
    (!bytes.length && type !== "csv" && type !== "tsv")
  )
    throw new Error("GridCraft could not produce the complete file.");
  if (!current()) return false;
  const stem = name.replace(/\.[^.]+$/, "") || "Workbook";
  const suffix =
    type === "selection" ? " selection" : type === "all" ? " workbook" : "";
  const output = `${stem}${suffix}.${pdf ? "pdf" : type}`;
  return workspace.exportFile(
    output.toLowerCase() === name.toLowerCase()
      ? `${stem} export.${type}`
      : output,
    bytes,
  );
}

const pictures = z.array(
  z.object({ fileId: z.string(), fileName: z.string() }),
);
export type Picker = { selectFiles(): Promise<unknown> };

export async function insertPicture(
  page: CraftPage,
  workspace: CraftWorkspace,
  picker: Picker,
  writable: () => boolean,
) {
  const root = workspace.resourceUri;
  if (!root || !writable()) return;
  const before = await ready(page);
  if (!before.activeCell)
    throw new Error("Select a cell for the picture first.");
  if (!writable()) return;
  const selected = pictures.parse(await picker.selectFiles());
  if (!selected.length || !writable()) return;
  const [item] = selected;
  if (!item || selected.length !== 1 || !/\.(png|jpe?g)$/i.test(item.fileName))
    throw new Error("Choose one PNG or JPEG picture.");
  const uri = new URL(item.fileId);
  if (
    root !== workspace.resourceUri ||
    uri.protocol !== "ws-file:" ||
    uri.host !== new URL(root).host ||
    uri.search ||
    uri.hash ||
    uri.username ||
    uri.password ||
    item.fileId === root
  )
    throw new Error("Choose a picture from this project.");
  const file = await workspace.projectFile(item.fileId);
  if (!file.size || file.size > 64 * 1024 * 1024 || file.name !== item.fileName)
    throw new Error("Choose a PNG or JPEG picture up to 64 MiB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const png = [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => bytes[i] === v);
  const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (!(png || jpeg)) throw new Error("Choose a valid PNG or JPEG picture.");
  // GridCraft's over-cells command accepts arbitrary bytes. Decode first so
  // a broken image cannot silently become part of the source workbook.
  const mime = png ? "image/png" : "image/jpeg";
  try {
    const image = await createImageBitmap(new Blob([bytes], { type: mime }));
    image.close();
  } catch {
    throw new Error(
      "GridCraft couldn't read the picture. Choose a valid PNG or JPEG.",
    );
  }
  if (!writable()) return;
  const after = await ready(page);
  if (
    after.activeSheet !== before.activeSheet ||
    after.sheets[after.activeSheet]?.name !==
      before.sheets[before.activeSheet]?.name ||
    after.activeCell !== before.activeCell
  )
    throw new Error("The active cell changed. Select the picture again.");
  if (root !== workspace.resourceUri || !writable()) return;
  await page.execute("insert.picture", {
    placement: "overCells",
    at: before.activeCell,
    mime,
    base64: toBase64(bytes),
  });
}
