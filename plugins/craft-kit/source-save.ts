import { fromBase64, toBase64 } from "./bytes.ts";
import type { CraftAdapter, CraftFormat, CraftPage } from "./types.ts";

/** Map only a linked save. The returned candidate still needs a host ACK. */
export async function sourceSave(
  adapter: Pick<CraftAdapter, "encode" | "transformSave">,
  page: CraftPage,
  name: string,
  format: NonNullable<CraftFormat["save"]>,
  appBytes: Uint8Array,
) {
  const encoded =
    format === "app" ? appBytes : await adapter.encode(page, format.encode);
  if (!adapter.transformSave)
    return typeof encoded === "string" ? encoded : toBase64(encoded);
  const bytes = await adapter.transformSave(
    page,
    name,
    typeof encoded === "string" ? fromBase64(encoded) : encoded,
  );
  if (!(bytes instanceof Uint8Array) || !bytes.length)
    throw new Error("The adapter did not return a document.");
  return toBase64(bytes);
}
