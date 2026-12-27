import { openOpc } from "../craft-kit/opc.ts";
import { documentFields, restoreFields } from "./fields.ts";

type Package = Awaited<ReturnType<typeof openOpc>>;
const main = "document.json";

function requireValid(ok: boolean): asserts ok {
  if (!ok) throw new Error("Design could not verify the original archive.");
}

// FigCraft streams even tiny members with ZIP64 *sizes*. Convert that one
// layout to a classic view for the kit's full directory, name and CRC checks.
// Never accept a wide offset, a second size field or disagreeing records.
function classic(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const u16 = (p: number) => view.getUint16(p, true);
  const u32 = (p: number) => view.getUint32(p, true);
  const end = bytes.length - 22;
  if (end < 0 || u32(end) !== 0x06054b50 || u16(end + 20)) return bytes;
  let pos = u32(end + 16);
  const count = u16(end + 10);
  requireValid(pos + u32(end + 12) === end && count <= 4096);
  let copy: Uint8Array<ArrayBuffer> | undefined;
  for (let i = 0; i < count; i++) {
    requireValid(pos + 46 <= end && u32(pos) === 0x02014b50);
    const name = u16(pos + 28);
    const extra = pos + 46 + name;
    if (u32(pos + 20) === 0xffffffff || u32(pos + 24) === 0xffffffff) {
      const local = u32(pos + 42);
      requireValid(
        u16(pos + 30) === 20 &&
          u16(local + 28) === 20 &&
          u16(local + 26) === name &&
          !(u16(pos + 8) & 8) &&
          u32(extra) === 0x00100001 &&
          !u32(extra + 8) &&
          !u32(extra + 16),
      );
      const plain = u32(extra + 4),
        packed = u32(extra + 12);
      copy ??= new Uint8Array(bytes);
      const output = new DataView(copy.buffer);
      for (const [at, data] of [
        [local + 18, local + 30 + name],
        [pos + 20, extra],
      ] as const) {
        requireValid(
          u32(at) === 0xffffffff &&
            u32(at + 4) === 0xffffffff &&
            u32(data) === 0x00100001 &&
            u32(data + 4) === plain &&
            !u32(data + 8) &&
            u32(data + 12) === packed &&
            !u32(data + 16),
        );
        output.setUint32(at, packed, true);
        output.setUint32(at + 4, plain, true);
        // Preserve all offsets. The unneeded size pair becomes inert padding.
        output.setUint16(data, 0xffff, true);
      }
    }
    pos = extra + u16(pos + 30) + u16(pos + 32);
  }
  requireValid(pos === end);
  return copy ?? bytes;
}

const image = /^(?:library\/)?images\/([a-zA-Z0-9_-]{1,128})$/;
const snapshot = /^(?:branches\/[\w-]+\/)?versions\/[\w-]+\.json$/;
const branch = /^branches\/[\w-]+\/(?:base|head)\.json$/;
function managed(path: string) {
  return (
    path === main ||
    path === "thumbnail.png" ||
    image.test(path) ||
    path === "library/manifest.json" ||
    path === "library/document.json" ||
    path === "branches/index.json" ||
    branch.test(path) ||
    snapshot.test(path)
  );
}

async function verifyAssets(pkg: Package) {
  for (const path of pkg.names) {
    const key = image.exec(path)?.[1];
    if (!key || !/^[a-f\d]{64}$/i.test(key)) continue;
    const digest = await crypto.subtle.digest("SHA-256", await pkg.read(path));
    const hex = Array.from(new Uint8Array(digest), (v) =>
      v.toString(16).padStart(2, "0"),
    ).join("");
    requireValid(hex === key.toLowerCase());
  }
}

// The screen keeps one immutable plan per successful open. A capture is not
// an acknowledgement. Retries and Undo always use the original extensions.
export async function designArchive(input: Uint8Array) {
  const pkg = await openOpc(classic(input));
  await verifyAssets(pkg);
  const extras = new Map<string, Uint8Array>();
  const documents = new Map<string, ReturnType<typeof documentFields>>();
  for (const path of pkg.names) {
    if (
      path === main ||
      branch.test(path) ||
      path === "library/document.json"
    ) {
      const fields = documentFields(
        await pkg.text(path),
        pkg.has,
        path.startsWith("library/"),
      );
      if (fields.length) documents.set(path, fields);
    } else if (!managed(path)) {
      requireValid(
        !/^(?:recovery\/)|(?:^|\/)(?:signature|.*\.(?:sig|p7s))$/i.test(path),
      );
      extras.set(path, await pkg.read(path));
    }
  }
  requireValid(pkg.has(main));
  return async (encoded: Uint8Array) => {
    const output = await openOpc(classic(encoded));
    await verifyAssets(output);
    requireValid(output.has(main));
    const changes = new Map<string, Uint8Array | string>();
    for (const [path, bytes] of extras) {
      requireValid(!output.has(path));
      changes.set(path, bytes);
    }
    for (const path of output.names) {
      if (
        path === main ||
        branch.test(path) ||
        path === "library/document.json"
      ) {
        const text = await output.text(path);
        documentFields(text, output.has, path.startsWith("library/"));
        const keep = documents.get(path);
        if (keep) changes.set(path, restoreFields(text, keep));
      }
    }
    for (const path of documents.keys()) requireValid(output.has(path));
    // Normal saves keep the engine's original bytes, including ZIP64 headers.
    if (!changes.size) return encoded;
    return output.rewrite(changes);
  };
}
