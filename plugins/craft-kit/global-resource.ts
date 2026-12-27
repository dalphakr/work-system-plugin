import { pluginBridge, pluginFileItem } from "@work-system/protocol/plugins";
import { z } from "zod";
import type { HostConnection } from "./host.ts";

// The Global screen's file list, as the Markdown plugin's global-resource.ts.
type Host = Pick<HostConnection, "request">;

const location = pluginFileItem.shape.location.omit({ ref: true }).strict();
const item = pluginFileItem
  .extend({
    location,
  })
  .refine(
    (row) =>
      row.projectId === row.location.projectId &&
      row.path === row.location.path &&
      row.source === row.location.source,
  );
const result = z.object({ items: z.array(item) });

const fileRow = z.strictObject({
  target: location,
  element: z.literal("fileRow"),
});
export const openFile = fileRow.extend({
  gesture: pluginBridge["work-system/open"].shape.gesture,
});
export const fileContextMenu = fileRow.extend({ x: z.number(), y: z.number() });

async function list(
  host: Host,
  extension: string,
  signal: AbortSignal,
  kind: "file" | "folder",
) {
  signal.throwIfAborted();
  const method = "work-system/command";
  const input = pluginBridge[method].parse({
    name: "customFile.list",
    input: { extension, kind },
  });
  const response = await host.request(method, input);
  signal.throwIfAborted();
  const { items } = result.parse(response);
  if (
    items.some(
      (row) =>
        row.kind !== kind || !row.path.toLowerCase().endsWith(`.${extension}`),
    )
  )
    throw new Error("Unexpected file type in the list.");
  return items;
}

/** The documents of one extension the member can see (07 CF-19). */
export async function loadFiles(
  host: Host,
  extension: string,
  signal: AbortSignal,
  folders = false,
) {
  if (!folders) return list(host, extension, signal, "file");
  const [files, roots] = await Promise.all([
    list(host, extension, signal, "file"),
    list(host, extension, signal, "folder"),
  ]);
  // The document list presents each folder as one file row. Keep its original
  // location for Open and the context menu. Never list its payload separately.
  const locations = new Set(roots.map((row) => row.resourceUri));
  return [
    ...roots.map((row) => ({ ...row, kind: "file" as const })),
    ...files.filter(({ resourceUri }) => {
      let path = resourceUri;
      while (path.includes("/")) {
        if (locations.has(path)) return false;
        path = path.slice(0, path.lastIndexOf("/"));
      }
      return true;
    }),
  ];
}
