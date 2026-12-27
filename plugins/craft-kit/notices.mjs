import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

// Collect the notice files from modules actually emitted in the two screens.
// Source-only build tools, the Rust engines, and first-party code have their
// own notices. Never publish the machine's paths in this file.
export async function moduleNotices(ids) {
  const roots = new Set();
  for (const raw of ids) {
    const id = raw.replace(/^\0/, "").split("?")[0];
    const split = id.lastIndexOf("/node_modules/");
    if (split < 0) continue;
    const parts = id.slice(split + 14).split("/");
    if (parts[0]?.startsWith(".")) continue;
    roots.add(
      join(
        id.slice(0, split),
        "node_modules",
        ...parts.slice(0, parts[0]?.startsWith("@") ? 2 : 1),
      ),
    );
  }
  const texts = new Map();
  const names = [];
  for (const root of roots) {
    const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
    if (pkg.name.startsWith("@work-system/")) continue;
    const files = (await readdir(root, { withFileTypes: true }))
      .filter(
        (x) =>
          x.isFile() &&
          /^(?:licen[sc]e|copying|notice|copyright)(?:[.\-_]|$)/i.test(x.name),
      )
      .map((x) => x.name)
      .sort();
    const label = pkg.name + "@" + pkg.version;
    if (!files.length) throw Error("No license file for bundled " + label);
    names.push(label);
    for (const file of files) {
      const body = (await readFile(join(root, file), "utf8")).trim();
      if (!body) throw Error("Empty license for " + label);
      if (!texts.has(body)) texts.set(body, new Set());
      texts.get(body).add(label);
    }
  }
  if (!names.some((x) => x.startsWith("react@")))
    throw Error("No React modules in screen inventory.");
  return [...texts]
    .map(([body, pkgs]) => [...pkgs].sort().join(", ") + "\n\n" + body + "\n")
    .sort()
    .join("\n----------------------------------------\n\n");
}
