import type {
  CraftPage,
  CraftWorkspace,
} from "@work-system/craft-plugin-kit/types";
import { z } from "zod";
import { binary, markArtwork } from "./artwork-container.ts";

const output = z.object({
  name: z.string().min(1).max(512),
  bytes: z.union([
    z.instanceof(ArrayBuffer),
    z.instanceof(Uint8Array),
    z.instanceof(Blob),
  ]),
});

export function outputName(name: string, source: string) {
  const leaf = name.trim();
  if (
    !leaf ||
    leaf === "." ||
    leaf === ".." ||
    /[\\/:]/.test(leaf) ||
    Array.from(leaf).some((c) => c.charCodeAt(0) < 32)
  )
    throw Error("Invalid output name.");
  if (
    leaf.normalize().toLowerCase() !== source.trim().normalize().toLowerCase()
  )
    return leaf;
  const dot = leaf.lastIndexOf(".");
  return dot > 0
    ? `${leaf.slice(0, dot)} copy${leaf.slice(dot)}`
    : `${leaf} copy`;
}

// VectorCraft's page host emits every download with saveAs:false, even
// companions and copies. None of them is an acknowledgement of source Save.
export async function exportedArtwork(bytes: Uint8Array) {
  const raw = binary(bytes);
  if (
    raw.startsWith("%PDF-") &&
    raw.includes("/AIPrivateData1") &&
    !raw.includes("/EmbeddedFile") &&
    !raw.includes("/Encrypt") &&
    !raw.includes("/Linearized")
  ) {
    return markArtwork(bytes);
  }
  return bytes;
}

export function sendOutput(
  workspace: CraftWorkspace,
  source: string,
  detail: unknown,
) {
  const { name, bytes } = output.parse(detail);
  if (!(bytes instanceof Blob ? bytes.size : bytes.byteLength))
    throw Error("The output is empty.");
  const target = outputName(name, source);
  if (/\.ai$/i.test(name)) {
    return (async () => {
      const raw =
        bytes instanceof Blob
          ? new Uint8Array(await bytes.arrayBuffer())
          : bytes instanceof Uint8Array
            ? bytes
            : new Uint8Array(bytes);
      return workspace.exportFile(target, await exportedArtwork(raw));
    })();
  }
  return workspace.exportFile(target, bytes);
}

export function outputQueue(page: CraftPage, workspace: CraftWorkspace) {
  let queue = Promise.resolve();
  return (name: string, detail: unknown, current: () => boolean) => {
    queue = queue.then(async () => {
      if (!current()) return;
      try {
        const sent = await sendOutput(workspace, name, detail);
        if (current() && !sent)
          await page.request("ui.set", { status: "Export canceled." });
      } catch {
        if (current())
          workspace.notice("Vector couldn't export the file. Try again.");
      }
    });
    return queue;
  };
}
