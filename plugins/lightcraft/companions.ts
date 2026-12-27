import { z } from "zod";
import { fromBase64, toBase64 } from "../craft-kit/bytes.ts";
import type { PhotoHost } from "./project-photos.ts";
import { newPacket, requireXmp, XmpPacket, xmlText } from "./xmp.ts";

export const rawTypes = [
  "dng",
  "cr2",
  "cr3",
  "crw",
  "nef",
  "nrw",
  "arw",
  "sr2",
  "srf",
  "raf",
  "orf",
  "rw2",
  "rwl",
  "raw",
  "pef",
  "srw",
  "iiq",
  "mrw",
  "x3f",
  "kdc",
  "mos",
  "erf",
  "3fr",
  "fff",
  "mef",
] as const;
const hash = z.hash("sha256");
const member = z.object({ uri: z.string(), etag: hash });
const observation = z.object({
  primary: member.nullable(),
  sidecar: member.extend({ etag: hash.nullable() }),
  token: hash,
  guarded: z.boolean(),
  writable: z.boolean(),
});
type Observation = z.infer<typeof observation>;
const contents = z.object({
  contents: z
    .array(
      z.object({
        uri: z.string(),
        blob: z.string().optional(),
        text: z.string().optional(),
        _meta: z.object({ etag: hash }),
      }),
    )
    .length(1),
});
const observe = "work-system/files/companions";
const write = "work-system/files/writeCompanion";
const conflict =
  "The photo, sidecar or access changed. Reopen the file before saving.";
export function leaf(uri: string) {
  const file = decodeURIComponent(uri.slice(uri.lastIndexOf("/") + 1));
  requireXmp(file && !/[\\/\p{Cc}]/u.test(file));
  return file;
}
function same(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
async function resource(
  host: PhotoHost,
  ref: { uri: string; etag: string | null },
) {
  const [item] = contents.parse(
    await host.request("resources/read", { uri: ref.uri }),
  ).contents;
  requireXmp(
    item &&
      item.uri === ref.uri &&
      item._meta.etag === ref.etag &&
      (item.blob !== undefined) !== (item.text !== undefined),
    conflict,
  );
  return item.blob !== undefined
    ? fromBase64(item.blob)
    : new TextEncoder().encode(item.text);
}

export async function observePair(host: PhotoHost, uri: string) {
  requireXmp(/^ws-file:\/\/[\w-]+\/[^?#]+$/.test(uri));
  const current = observation.parse(await host.request(observe, { uri }));
  const stem = uri.slice(0, uri.lastIndexOf(".") + 1);
  const ext = (s: string) =>
    s.startsWith(stem) ? s.slice(stem.length).toLowerCase() : "";
  requireXmp(
    ext(current.sidecar.uri) === "xmp" &&
      (current.primary?.uri === uri ||
        (current.sidecar.uri === uri && current.sidecar.etag)) &&
      (!current.primary ||
        rawTypes.some((t) => t === ext(current.primary?.uri ?? ""))),
    conflict,
  );
  return current;
}

// No path resolution here. Only the host may identify the same-stem pair.
// Each successful commit replaces the CAS observation, never the edit baseline.
export class Companion {
  private latest: Observation;
  private readonly host: PhotoHost;
  readonly uri: string;
  private valid = true;
  constructor(host: PhotoHost, uri: string, initial: Observation) {
    this.latest = initial;
    this.host = host;
    this.uri = uri;
  }
  get name() {
    return leaf(this.latest.sidecar.uri);
  }
  get existing() {
    return this.latest.sidecar.etag !== null;
  }
  get guarded() {
    return this.latest.guarded;
  }
  get writable() {
    return this.valid && this.latest.writable && !!this.latest.primary;
  }
  invalidate() {
    this.valid = false;
  }
  async refresh() {
    const before = this.latest;
    try {
      const after = await observePair(this.host, this.uri);
      if (before !== this.latest) return;
      requireXmp(
        this.valid && JSON.stringify(before) === JSON.stringify(after),
        conflict,
      );
    } catch {
      if (before !== this.latest) return;
      this.invalidate();
      throw new Error(conflict);
    }
  }
  async commit(text: string, active: () => boolean) {
    const before = this.latest;
    const bytes = new TextEncoder().encode(text);
    requireXmp(
      bytes.length > 0 && bytes.length <= 1024 ** 2 && !text.includes("\0"),
    );
    await this.refresh();
    requireXmp(this.writable && active() && before === this.latest, conflict);
    try {
      const ack = member.parse(
        await this.host.request(write, {
          uri: this.uri,
          token: before.token,
          ifMatch: before.sidecar.etag,
          blob: toBase64(bytes),
        }),
      );
      requireXmp(ack.uri === before.sidecar.uri && active(), conflict);
      const after = await observePair(this.host, this.uri);
      requireXmp(
        after.token !== before.token &&
          after.writable &&
          after.guarded === before.guarded &&
          after.primary?.uri === before.primary?.uri &&
          after.primary?.etag === before.primary?.etag &&
          after.sidecar.uri === ack.uri &&
          after.sidecar.etag === ack.etag,
        conflict,
      );
      // The next conditional write requires a normal read at the new etag.
      requireXmp(
        same(bytes, await resource(this.host, ack)) && active() && this.valid,
        conflict,
      );
      this.latest = after;
    } catch {
      this.invalidate();
      throw new Error(
        "Could not verify the sidecar save. Reopen the file to check for changes.",
      );
    }
  }
}

export async function openPair(host: PhotoHost, uri: string, root: Uint8Array) {
  const state = await observePair(host, uri);
  const { primary, sidecar } = state;
  if (!primary) return;
  const raw = leaf(primary.uri);
  // DNG normally embeds XMP. Never invent an external authority for it.
  if (!sidecar.etag && (/\.dng$/i.test(raw) || state.guarded)) return;
  const image = await resource(host, primary);
  requireXmp(
    image.length > 0 && (uri !== primary.uri || same(root, image)),
    conflict,
  );
  const bytes = sidecar.etag ? await resource(host, sidecar) : undefined;
  requireXmp(uri !== sidecar.uri || (bytes && same(root, bytes)), conflict);
  const packet = new XmpPacket(bytes ? xmlText(bytes) : newPacket(raw));
  requireXmp(packet.matches(raw), "This sidecar identifies a different photo.");
  const link = new Companion(host, uri, state);
  await link.refresh();
  if (
    packet.blocked ||
    (!link.guarded &&
      /(?:pm_patch|MaskDigest|InputDigest|DenoiseInfo|SuperResolution)/.test(
        packet.text,
      ))
  )
    link.invalidate();
  return { link, packet, raw, image };
}
