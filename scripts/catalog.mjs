import { createHash } from "node:crypto";
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { Resvg } from "@resvg/resvg-js";
import {
  checkEntrypoints,
  prepare,
} from "../packages/plugin-runtime/src/package.ts";
import {
  pluginFileType,
  pluginName,
} from "../packages/protocol/src/plugins.ts";
import { packageLimit, unpack } from "./catalog-zip.mjs";

const hash = (data) => createHash("sha256").update(data).digest("hex");
const utf8 = new TextDecoder("utf-8", { fatal: true });

async function regularFile(path) {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.size > packageLimit)
    throw Error(`Expected a regular file of at most 100 MiB: ${path}`);
  return readFile(path);
}

async function json(path) {
  return JSON.parse(utf8.decode(await regularFile(path)));
}

function versionNumber(value) {
  if (
    typeof value !== "string" ||
    value.length > 32 ||
    !/^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/.test(value)
  )
    throw Error("Expected a numeric major.minor.patch version.");
  return value;
}

function text(value, max, field) {
  if (
    typeof value !== "string" ||
    !value ||
    value.trim() !== value ||
    value.length > max
  )
    throw Error(
      `Expected ${field} of 1 to ${max} characters without surrounding spaces.`,
    );
  return value;
}

function listing(manifest, directory) {
  const { name, description, version } = manifest;
  pluginName.parse(name);
  const settings = manifest.extensions?.["work-system"];
  if (
    manifest.mcpServers !== undefined ||
    !Array.isArray(settings?.screens) ||
    !settings.screens.length
  )
    throw Error("Declare Work System screens without an MCP server.");
  const ui =
    manifest.extensions?.["com.openai"]?.interface ?? manifest.interface;
  const displayName = text(ui?.displayName ?? name, 80, "displayName");
  text(description, 300, "description");
  versionNumber(version);
  const types = (settings.fileTypes ?? []).map((type) =>
    pluginFileType.parse(type),
  );
  // The host distinguishes a single file from a directory with the same suffix.
  // Search and the package index show a suffix only once.
  const extensions = [...new Set(types.map((type) => type.extension))];
  const keys = new Set(types.map((type) => type.kind + ":" + type.extension));
  if (extensions.length > 160 || keys.size !== types.length)
    throw Error(
      "Expected at most 160 distinct extensions and one declaration per kind.",
    );
  const {
    category: label,
    editable = [],
    conditional = [],
    ...unknown
  } = directory;
  const category = typeof label === "string" ? label.trim() : label;
  if (Object.keys(unknown).length)
    throw Error(`Unknown directory field: ${Object.keys(unknown)[0]}`);
  if (!/^[ -~]+$/.test(text(category, 40, "category")))
    throw Error("Use printable English characters for category.");
  if (!Array.isArray(editable) || !Array.isArray(conditional))
    throw Error("Expected editable and conditional arrays.");
  const writers = [...editable, ...conditional];
  if (
    new Set(writers).size !== writers.length ||
    !writers.every((ext) => extensions.includes(ext))
  )
    throw Error("Each writer must name a declared extension exactly once.");
  return {
    editable,
    conditional,
    name,
    displayName,
    version,
    description,
    category,
    extensions,
  };
}

export async function discover(root) {
  const release = versionNumber(
    (await json(join(root, "package.json"))).version,
  );
  const plugins = join(root, "plugins");
  if (!(await lstat(plugins)).isDirectory())
    throw Error("Expected a plugins directory.");
  const folders = await readdir(plugins, { withFileTypes: true });
  const entries = [];
  const names = new Set();
  for (const folder of folders) {
    if (folder.isSymbolicLink())
      throw Error(`Linked plugin directory: ${folder.name}`);
    if (!folder.isDirectory()) continue;
    const base = join(plugins, folder.name);
    const paths = await readdir(base);
    const pkg = paths.includes("package.json")
      ? await json(join(base, "package.json"))
      : undefined;
    // Workspace libraries have no installable package.
    if (
      !["directory.json", "plugin.json", "build"].some((name) =>
        paths.includes(name),
      ) &&
      !pkg?.scripts?.pack
    )
      continue;
    try {
      const manifest = await json(join(base, "plugin.json"));
      const row = listing(manifest, await json(join(base, "directory.json")));
      if (names.has(row.name))
        throw Error(`Duplicate plugin name: ${row.name}`);
      names.add(row.name);
      if (folder.name !== row.name)
        throw Error("The directory and manifest names must match.");
      entries.push({ base, manifest, row, pkg });
    } catch (error) {
      throw Error(`plugins/${folder.name}: ${error.message}`, { cause: error });
    }
  }
  if (!entries.length || entries.length > 200)
    throw Error("Expected 1 to 200 directory plugins.");
  entries.sort((a, b) => a.row.name.localeCompare(b.row.name, "en"));
  return { release, entries };
}

function thumbnail({ metadata, content }) {
  if (metadata.icon === null) return;
  const path = metadata.icon.replace(/^\.\//, "");
  const bytes = content.get(path);
  if (!bytes?.length) throw Error("Missing composer icon.");
  // Optional thumbnails use only self-contained local graphics.
  if (bytes.length > 1024 * 1024) return;
  let graphic;
  if (/\.svg$/i.test(path)) {
    graphic = utf8.decode(bytes);
    if (/<!(?!--)|<\?|\bhref\s*=|<image\b|@import|url\(\s*[^#]/i.test(graphic))
      return;
  } else if (/\.png$/i.test(path)) {
    if (
      bytes.length < 24 ||
      bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a" ||
      bytes.readUInt32BE(16) > 4096 ||
      bytes.readUInt32BE(20) > 4096
    )
      return;
    graphic = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="80" height="80"><image xlink:href="data:image/png;base64,${bytes.toString("base64")}" width="80" height="80"/></svg>`;
  } else return;
  const image = new Resvg(graphic, {
    fitTo: { mode: "width", value: 80 },
    font: { loadSystemFonts: false },
  });
  if (image.height > image.width * 2) return;
  const png = image.render().asPng();
  if (png.length <= 24500)
    return `data:image/png;base64,${png.toString("base64")}`;
}

async function inspect({ base, manifest, row, pkg }, stage, verifyPackage) {
  const build = join(base, "build");
  if (!(await lstat(build)).isDirectory())
    throw Error("Expected a build directory.");
  const zip = `${row.name}.zip`;
  const archive = await regularFile(join(build, zip));
  const files = unpack(archive);
  const bundle = prepare(files);
  const { metadata, server, content } = bundle;
  if (server || !metadata.entrypoints.length)
    throw Error("Expected a screen-only plugin.");
  checkEntrypoints(metadata, metadata.entrypoints);
  if (
    !content.has("plugin.json") ||
    content.has(".codex-plugin/plugin.json") ||
    !isDeepStrictEqual(
      JSON.parse(utf8.decode(content.get("plugin.json"))),
      manifest,
    )
  )
    throw Error("Expected one root plugin.json matching the source manifest.");
  for (const e of metadata.entrypoints)
    if (!content.get(e.screen.path)?.length)
      throw Error(`Empty screen: ${e.screen.path}`);
  await verifyPackage?.(pkg, bundle);
  const icon = thumbnail(bundle);
  const sha256 = hash(archive);
  if (stage) await writeFile(join(stage, zip), archive, { flag: "wx" });
  return { ...row, size: archive.length, icon, sha256 };
}

export async function catalog(
  root,
  { write = false, only, verifyPackage } = {},
) {
  const { release, entries } = await discover(root);
  if (
    only !== undefined &&
    (write || !entries.some(({ row }) => row.name === only))
  )
    throw Error("Choose one registered plugin for verification.");
  const out = join(root, "artifacts");
  let stage;
  if (write) {
    await mkdir(out, { recursive: true });
    if (!(await lstat(out)).isDirectory())
      throw Error("Expected an artifacts directory.");
    stage = await mkdtemp(join(out, ".catalog-"));
  }
  try {
    const plugins = [];
    for (const entry of entries) {
      if (only !== undefined && entry.row.name !== only) continue;
      try {
        plugins.push(await inspect(entry, stage, verifyPackage));
      } catch (error) {
        throw Error(`${entry.row.name}.zip: ${error.message}`, {
          cause: error,
        });
      }
    }
    const index = `${JSON.stringify({ schemaVersion: 1, release, plugins }, null, 2)}\n`;
    if (Buffer.byteLength(index) > 512 * 1024)
      throw Error("Catalog exceeds 512 KiB.");
    if (stage) {
      const sums = plugins.map(({ name, sha256 }) => `${sha256}  ${name}.zip`);
      sums.push(`${hash(index)}  catalog.json`);
      await writeFile(join(stage, "catalog.json"), index);
      await writeFile(join(stage, "SHA256SUMS"), `${sums.join("\n")}\n`);
      // No distributable files are replaced until every ZIP passes.
      for (const file of [
        ...plugins.map(({ name }) => `${name}.zip`),
        "catalog.json",
        "SHA256SUMS",
      ])
        await rename(join(stage, file), join(out, file));
    }
    return plugins;
  } finally {
    if (stage) await rm(stage, { recursive: true, force: true });
  }
}
