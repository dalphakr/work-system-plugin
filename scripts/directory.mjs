import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";
import { unpack } from "../plugins/craft-kit/build.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const out = resolve(root, "artifacts");
// File types with a same-format writer. The adapter may still refuse a
// specific document that was repaired or would lose unsupported structures.
const writers = {
  gridcraft: "xlsx xlsm xltx xltm csv tsv",
  wordcraft: "docx docm dotx dotm odt ott fodt rtf",
  deckcraft: "deckcraft pptx potx ppsx",
  pdfcraft: "pdf",
  figcraft: "figcraft",
  vectorcraft: "vectorcraft drawcraft",
  photocraft: "pcraft",
  lightcraft: "lcpreset xmp",
  filmcraft: "fcproj",
  effectcraft: "ecproj ecprojx",
  cadcraft: "dxf",
};
const categories = {
  gridcraft: "Documents",
  wordcraft: "Documents",
  deckcraft: "Documents",
  pdfcraft: "Documents",
  figcraft: "Design",
  vectorcraft: "Design",
  photocraft: "Photography",
  lightcraft: "Photography",
  filmcraft: "Video",
  effectcraft: "Video",
  cadcraft: "Engineering",
};
const { version: release } = JSON.parse(
  await readFile(join(root, "package.json")),
);
const plugins = [];
const sums = [];
const hash = (data) => createHash("sha256").update(data).digest("hex");
await mkdir(out, { recursive: true });
for (const name of Object.keys(categories)) {
  if (!Object.hasOwn(categories, name) || plugins.some((p) => p.name === name))
    throw Error("Unknown or duplicate plugin: " + name);
  const base = join(root, "plugins", name);
  const zip = name + ".zip";
  const archive = await readFile(join(base, "build", zip));
  const files = await unpack(archive);
  const size = archive.length,
    expanded = Array.from(files.values()).reduce((a, b) => a + b.length, 0);
  if (Math.max(size, expanded) > 100 * 1024 * 1024)
    throw Error(name + " exceeds the Work System package limit.");
  for (const entry of [
    "licenses/LICENSE",
    "licenses/NOTICE",
    "licenses/web-dependencies.txt",
    `licenses/${name}-LICENSE-MIT.txt`,
    `licenses/${name}-LICENSE-APACHE.txt`,
    `skills/${name}/SKILL.md`,
    `skills/${name}/scripts/${name}-cli.mjs`,
  ]) {
    if (!files.get(entry)?.length) throw Error(`${name} is missing ${entry}`);
  }
  const manifest = JSON.parse(files.get("plugin.json").toString());
  const { description, version, interface: ui, extensions } = manifest;
  const { screens, fileTypes } = extensions["work-system"];
  const types = fileTypes.map((t) => t.extension);
  if (
    name !== manifest.name ||
    !types.length ||
    !screens.some((s) => s.type === "global") ||
    screens.some((s) => !files.has(s.resource)) ||
    types.some((ext) =>
      ["file", "preview"].some(
        (type) =>
          !screens.some((s) => s.type === type && s.extensions.includes(ext)),
      ),
    )
  )
    throw Error("Missing package entry: " + name);
  const logo = ui.composerIcon.replace(/^\.\//, "");
  const data = files.get(logo);
  if (!data) throw Error("Missing icon for " + name);
  const graphic = logo.endsWith(".svg")
    ? data
    : Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="80" height="80"><image xlink:href="data:image/png;base64,${data.toString("base64")}" width="80" height="80"/></svg>`,
      );
  const png = new Resvg(graphic, {
    fitTo: { mode: "width", value: 80 },
    font: { loadSystemFonts: false },
  })
    .render()
    .asPng();
  const small =
    png.subarray(0, 8).toString("hex") === "89504e470d0a1a0a" &&
    png.length <= 24500;
  const icon = small
    ? "data:image/png;base64," + png.toString("base64")
    : undefined;
  const sha256 = hash(archive);
  const editable = writers[name].split(" ");
  const conditional = name === "vectorcraft" ? ["ai", "eps", "epsf"] : [];
  if (![...editable, ...conditional].every((ext) => types.includes(ext)))
    throw Error("Missing writer entry for " + name);
  plugins.push({
    editable,
    conditional,
    name,
    displayName: ui.displayName,
    version,
    description,
    category: categories[name],
    extensions: types,
    size,
    icon,
    sha256,
  });
  console.log(
    name,
    version,
    types.length,
    size,
    expanded,
    icon ? "icon" : "no thumbnail",
  );
  await writeFile(join(out, zip), archive);
  sums.push(sha256 + "  " + zip);
}
const catalog =
  JSON.stringify({ schemaVersion: 1, release, plugins }, null, 2) + "\n";
if (Buffer.byteLength(catalog) > 512 * 1024)
  throw Error("Catalog exceeds 512 KiB");
await writeFile(join(out, "catalog.json"), catalog);
await writeFile(
  join(out, "SHA256SUMS"),
  sums.join("\n") + "\n" + hash(catalog) + "  catalog.json\n",
);
