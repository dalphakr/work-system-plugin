import type {
  CraftPage,
  CraftWorkspace,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { type Asset, type Host, listAssets } from "./assets.ts";
import { decode, encode } from "./output.ts";

const registry = z.object({
  variableCollections: z.record(z.string(), z.unknown()),
});
const envelope = z.object({
  document: z.object({ type: z.literal("DOCUMENT") }),
});
const opened = z.object({
  index: z.number().int(),
  warnings: z.array(z.string()).optional(),
});
const pageList = z.object({ pages: z.array(z.object({ id: z.number() })) });
const paint = z.object({ image: z.string().optional() });
const layer = z.object({
  id: z.number(),
  fills: z.array(paint).optional(),
  strokes: z.array(paint).optional(),
  children: z.array(z.unknown()).optional(),
});

// Match only a named image placeholder retained by the REST loader.
// Ambiguous names share a placeholder in FigCraft. Never guess its source.
export function restSlots(root: unknown) {
  const slots = new Map<
    string,
    Array<{ id: number; index: number; target: string }>
  >();
  const stack = [root];
  while (stack.length) {
    const node = layer.parse(stack.pop());
    for (const target of ["fill", "stroke"] as const) {
      const paints = target === "fill" ? node.fills : node.strokes;
      paints?.forEach(({ image }, index) => {
        if (
          !image ||
          image === "rest-image-missing" ||
          !/^[a-zA-Z0-9_-]{1,128}$/.test(image) ||
          /^[a-f0-9]{64}$/i.test(image)
        )
          return;
        const list = slots.get(image) ?? [];
        list.push({ id: node.id, index, target });
        slots.set(image, list);
      });
    }
    for (const child of node.children ?? []) stack.push(child);
  }
  return slots;
}

function sibling(item: Asset, base: URL, path: string) {
  const url = new URL(item.resourceUri);
  return (
    item.path === path &&
    url.host === base.host &&
    !url.search &&
    !url.hash &&
    decodeURIComponent(url.pathname) === `/${path}`
  );
}

// Desktop looks next to a REST file. The web release has no paths, so
// resolve accessible siblings through the host and hydrate only a temporary
// tab. The linked JSON remains read-only. No document string becomes a URI.
export async function restCopy(
  page: CraftPage,
  host: Host,
  io: CraftWorkspace,
  name: string,
  data: string,
  current: () => boolean,
) {
  const original = JSON.parse(new TextDecoder().decode(decode(data)));
  if (!envelope.safeParse(original).success || !io.resourceUri) return data;
  const base = new URL(io.resourceUri);
  const path = decodeURIComponent(base.pathname.slice(1));
  const dir = path.slice(0, path.lastIndexOf("/") + 1);
  const rows = async (type: string) =>
    (await listAssets(host, type).catch(() => [])).filter(
      (row) => row.resourceUri !== io.resourceUri,
    );
  const json = await rows("json");
  let variables: unknown;
  for (const filename of [
    `${name.slice(0, -5)}.variables.json`,
    "variables.json",
  ]) {
    const item = json.find((row) => sibling(row, base, dir + filename));
    if (!item || !current()) continue;
    try {
      const file = await io.projectFile(item.resourceUri);
      const obj = JSON.parse(await file.text());
      if (registry.safeParse(obj?.meta ?? obj).success) {
        variables = obj;
        break;
      }
    } catch {
      /* An unavailable sidecar must not prevent reading the design. */
    }
  }
  if (!current()) return data;
  const tab = opened.parse(
    await page.execute("file.open", {
      name,
      data,
      ...(variables ? { variables } : {}),
    }),
  );
  try {
    if (!tab.warnings) return data;
    const { pages } = pageList.parse(
      await page.docInspect({ depth: 0, allPages: true, outline: true }),
    );
    const files = new Map<string, Asset[]>();
    let filled = 0,
      missing = 0;
    for (const { id } of pages) {
      const root = await page.request("node.get", {
        id,
        depth: 64,
        fields: ["id", "fills", "strokes"],
      });
      for (const [ref, slots] of restSlots(root)) {
        if (!current()) return data;
        let bytes: string | undefined;
        for (const type of ["png", "jpg", "jpeg", "gif", "webp"]) {
          if (!files.has(type)) files.set(type, await rows(type));
          const item = files
            .get(type)
            ?.find((row) => sibling(row, base, `${dir}images/${ref}.${type}`));
          if (!item || !current()) continue;
          try {
            const file = await io.projectFile(item.resourceUri);
            if (file.name === item.name && file.size) {
              bytes = encode(new Uint8Array(await file.arrayBuffer()));
              break;
            }
          } catch {
            /* Try another permitted encoding of the same image. */
          }
        }
        if (!bytes) {
          missing += slots.length;
          continue;
        }
        for (const { id, index, target } of slots) {
          if (!current()) return data;
          try {
            await page.execute("image.replace", {
              ids: [id],
              index,
              target,
              data: bytes,
            });
            filled++;
          } catch {
            missing++;
          }
        }
      }
    }
    if (!current()) return data;
    if (missing)
      io.notice(
        "Some REST images are unavailable. Check the images folder and your access.",
      );
    if (!filled && !variables) return data;
    const copy = z
      .object({ data: z.string().min(1) })
      .parse(await page.execute("file.saveAs", { data: true }));
    return copy.data;
  } finally {
    await page.execute("file.close", { index: tab.index, force: true });
  }
}
