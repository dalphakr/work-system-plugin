import { pluginBridge, pluginFileItem } from "@work-system/protocol/plugins";
import { z } from "zod";
import type { HostConnection } from "./host.ts";

// The Global screen's file list, as the Markdown plugin's global-resource.ts.
type Host = Pick<HostConnection, "request">;

const location = pluginFileItem.shape.location.omit({ ref: true }).strict();
const item = pluginFileItem
  .extend({
    kind: z.literal("file"),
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

/** The files of one extension the member can see, from customFile.list (07 CF-19). */
export async function loadFiles(
  host: Host,
  extension: string,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const method = "work-system/command";
  const input = pluginBridge[method].parse({
    name: "customFile.list",
    input: { extension, kind: "file" },
  });
  const response = await host.request(method, input);
  signal.throwIfAborted();
  const { items } = result.parse(response);
  if (items.some(({ path }) => !path.toLowerCase().endsWith(`.${extension}`)))
    throw new Error("Unexpected file type in the list.");
  return items;
}
