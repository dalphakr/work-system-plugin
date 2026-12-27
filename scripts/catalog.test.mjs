import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  truncate,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { catalog, discover } from "./catalog.mjs";
import { checkCraft } from "./catalog-craft.mjs";
import { packageLimit, unpack } from "./catalog-zip.mjs";

const digest = (data) => createHash("sha256").update(data).digest("hex");
const verify = (root, options) =>
  catalog(root, { verifyPackage: checkCraft, ...options });
const basic = (name) => ({
  name,
  version: "1.0.0",
  description: "Look up the team schedule.",
  extensions: {
    "work-system": { screens: [{ type: "global", resource: "index.html" }] },
  },
});
const source = { category: "Team tools & scheduling" };
const html = "<main>Schedule</main>";

async function put(path, data) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(
    path,
    typeof data === "string" || Buffer.isBuffer(data)
      ? data
      : JSON.stringify(data),
  );
}

async function workspace(t) {
  const root = await mkdtemp(join(tmpdir(), "catalog tests-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await put(join(root, "package.json"), { version: "0.2.0" });
  await put(join(root, "plugins", "library", "package.json"), {
    name: "shared-library",
  });
  return root;
}

async function listing(root, manifest, directory = source) {
  const base = join(root, "plugins", manifest.name);
  await put(join(base, "plugin.json"), manifest);
  await put(join(base, "directory.json"), directory);
  return base;
}

async function archive(base, manifest, files = {}) {
  const dist = await mkdtemp(join(base, "dist-"));
  await put(join(dist, "plugin.json"), JSON.stringify(manifest, null, 2));
  await put(join(dist, "index.html"), html);
  for (const [name, data] of Object.entries(files))
    await put(join(dist, name), data);
  const bytes = execFileSync("zip", ["-qrX", "-", "."], { cwd: dist });
  await put(join(base, "build", `${manifest.name}.zip`), bytes);
  return bytes;
}

test("one Global and one Thread screen, no kit, icon, extensions or package scripts", async (t) => {
  const root = await workspace(t);
  for (const name of ["team-calendar", "agenda"]) {
    const manifest = basic(name);
    if (name === "agenda")
      manifest.extensions["work-system"].screens[0].type = "thread";
    const base = await listing(root, manifest);
    await archive(base, manifest);
  }
  assert.equal((await discover(root)).entries.length, 2);
  assert.equal((await verify(root, { only: "agenda" })).length, 1);
  await assert.rejects(verify(root, { only: "unknown" }), /registered/);
  const out = join(root, "artifacts");
  await assert.rejects(readdir(out), { code: "ENOENT" });
  await verify(root, { write: true });
  const index = await readFile(join(out, "catalog.json"));
  const rows = JSON.parse(index).plugins;
  assert.deepEqual(
    rows.map((row) => row.name),
    ["agenda", "team-calendar"],
  );
  const sums = [];
  for (const row of rows) {
    const zip = `${row.name}.zip`;
    const bytes = await readFile(join(out, zip));
    assert.deepEqual(
      bytes,
      await readFile(join(root, "plugins", row.name, "build", zip)),
    );
    assert.deepEqual(row, {
      ...source,
      name: row.name,
      displayName: row.name,
      version: "1.0.0",
      description: basic(row.name).description,
      extensions: [],
      editable: [],
      conditional: [],
      size: bytes.length,
      sha256: digest(bytes),
    });
    sums.push(`${digest(bytes)}  ${zip}`);
  }
  assert.deepEqual(JSON.parse(index), {
    schemaVersion: 1,
    release: "0.2.0",
    plugins: rows,
  });
  sums.push(`${digest(index)}  catalog.json`);
  assert.equal(
    await readFile(join(out, "SHA256SUMS"), "utf8"),
    `${sums.join("\n")}\n`,
  );
});

function filePlugin() {
  const manifest = basic("notes");
  manifest.interface = {
    displayName: "Notes",
    composerIcon: "./assets/check.svg",
  };
  manifest.extensions["work-system"] = {
    fileTypes: ["abc", "def"].map((extension) => ({
      extension,
      name: "Note",
      kind: "file",
    })),
    screens: [
      { type: "file", extensions: ["abc", "def"], resource: "index.html" },
    ],
  };
  return manifest;
}

const icon = {
  "assets/check.svg":
    '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20"/></svg>',
};

test("one suffix can open legacy documents and new folder documents", async (t) => {
  const root = await workspace(t);
  const manifest = filePlugin();
  manifest.extensions["work-system"].fileTypes.push({
    name: "Folder",
    extension: "abc",
    kind: "folder",
    template: "blank",
    required: ["page.txt"],
  });
  const base = await listing(root, manifest, {
    category: "Tools",
    editable: ["abc"],
  });
  await archive(base, manifest, { ...icon, "blank/page.txt": "hello" });
  const [entry] = await verify(root);
  assert.deepEqual(entry.extensions, ["abc", "def"]);
  assert.deepEqual(entry.editable, ["abc"]);
});

test("File-only screens support both writer lists and a PNG thumbnail", async (t) => {
  const root = await workspace(t);
  const manifest = filePlugin();
  const directory = {
    category: "X".repeat(40),
    editable: ["abc"],
    conditional: ["def"],
  };
  const base = await listing(root, manifest, directory);
  await archive(base, manifest, icon);
  const [row] = await verify(root);
  assert.deepEqual(row.extensions, ["abc", "def"]);
  assert.deepEqual(row.editable, ["abc"]);
  assert.deepEqual(row.conditional, ["def"]);
  assert.equal(row.displayName, "Notes");
  assert.match(row.icon, /^data:image\/png;base64,iVBOR/);
});

test("missing source files, mismatched names, missing archives and linked inputs fail closed", async (t) => {
  const root = await workspace(t);
  await assert.rejects(discover(root), /1 to 200/);
  const manifest = basic("calendar");
  const base = await listing(root, manifest);
  await rm(join(base, "directory.json"));
  await assert.rejects(discover(root), /directory.json/);
  await put(join(base, "directory.json"), source);
  await rm(join(base, "plugin.json"));
  await assert.rejects(discover(root), /plugin.json/);
  await put(join(base, "plugin.json"), basic("different"));
  await assert.rejects(discover(root), /names must match/);
  await put(join(base, "plugin.json"), manifest);
  await mkdir(join(base, "build"));
  await assert.rejects(verify(root), /calendar.zip/);
  const zip = join(base, "build", "calendar.zip");
  await symlink(join(base, "plugin.json"), zip);
  await assert.rejects(verify(root), /regular file/);
  await rm(zip);
  await put(zip, "");
  await truncate(zip, packageLimit + 1);
  await assert.rejects(verify(root), /100 MiB/);
  await symlink(base, join(root, "plugins", "linked"));
  await assert.rejects(discover(root), /Linked/);
});

test("two packages cannot share a plugin identity or point at a second manifest", async (t) => {
  const root = await workspace(t);
  const manifest = basic("agenda");
  await listing(root, manifest);
  const other = await listing(root, basic("calendar"));
  await put(join(other, "plugin.json"), manifest);
  await assert.rejects(
    discover(root),
    /Duplicate plugin name|names must match/,
  );
});

test("reject invalid categories, duplicate or undeclared writers, unexpected fields and stale versions", async (t) => {
  const root = await workspace(t);
  const manifest = filePlugin();
  const base = await listing(root, manifest);
  for (const directory of [
    {},
    ...["", " ", "도구", "A\nB", "X".repeat(41)].map((category) => ({
      category,
    })),
    { ...source, editable: "abc" },
    { ...source, conditional: [".def"] },
    { ...source, editable: ["abc", "abc"] },
    { ...source, editable: ["abc"], conditional: ["abc"] },
    { ...source, url: "https://example.org" },
  ]) {
    await put(join(base, "directory.json"), directory);
    await assert.rejects(discover(root));
  }
  await put(join(base, "directory.json"), { category: "  A  " });
  assert.equal((await discover(root)).entries[0].row.category, "A");
  for (const changes of [
    { version: "1.2" },
    { description: "" },
    { mcpServers: {} },
  ]) {
    await put(join(base, "plugin.json"), { ...manifest, ...changes });
    await assert.rejects(discover(root));
  }
  const types = manifest.extensions["work-system"].fileTypes;
  types.push(types[0]);
  await put(join(base, "plugin.json"), manifest);
  await assert.rejects(discover(root), /distinct extensions/);
});

test("runtime rejects missing or ambiguous resources, MCP and stale archives before replacing outputs", async (t) => {
  const root = await workspace(t);
  const first = basic("calendar");
  const base = await listing(root, first);
  await archive(base, first);
  await verify(root, { write: true });
  const out = join(root, "artifacts");
  const before = await readFile(join(out, "calendar.zip"));
  await archive(base, first, { "new.txt": "new version" });
  const manifest = filePlugin();
  const second = await listing(root, manifest);
  for (const files of [
    {},
    { ...icon, "index.html": "" },
    { ...icon, "mcp.json": "{}" },
    { ...icon, ".codex-plugin/plugin.json": "{}" },
    { ...icon, "index.html": Buffer.from([0xff]) },
  ]) {
    await archive(second, manifest, files);
    await assert.rejects(verify(root, { write: true }), /notes.zip/);
  }
  await archive(second, { ...manifest, version: "1.1.0" }, icon);
  await assert.rejects(verify(root, { write: true }), /matching/);
  assert.deepEqual(await readFile(join(out, "calendar.zip")), before);
  assert.deepEqual((await readdir(out)).sort(), [
    "SHA256SUMS",
    "calendar.zip",
    "catalog.json",
  ]);
  const settings = manifest.extensions["work-system"];
  settings.screens.push(settings.screens[0]);
  await listing(root, manifest);
  await archive(second, manifest, icon);
  await assert.rejects(verify(root), /Ambiguous/);
  settings.screens = [
    { type: "file", extensions: ["abc"], resource: "missing.html" },
  ];
  await listing(root, manifest);
  await archive(second, manifest, icon);
  await assert.rejects(verify(root), /HTML/);
  settings.screens = [{ type: "thread", resource: "index.html" }];
  settings.fileTypes = [];
  settings.menu = [{ title: "Calendar", path: "/", icon: null }];
  await listing(root, manifest);
  await archive(second, manifest, icon);
  await assert.rejects(verify(root), /Global/);
});

test("Craft adds preview, Global, notices and skills checks only to kit users", async (t) => {
  const root = await workspace(t);
  const manifest = filePlugin();
  const base = await listing(root, manifest);
  await archive(base, manifest, icon);
  await verify(root);
  await put(join(base, "package.json"), {
    dependencies: { "@work-system/craft-plugin-kit": "workspace:*" },
  });
  await assert.rejects(verify(root), /Global/);
  const { screens } = manifest.extensions["work-system"];
  screens.push({ type: "global", resource: "index.html" });
  await listing(root, manifest);
  await archive(base, manifest, icon);
  await assert.rejects(verify(root), /preview/);
  screens.push({ ...screens[0], type: "preview" });
  await listing(root, manifest);
  await archive(base, manifest, icon);
  await assert.rejects(verify(root), /licenses\/LICENSE/);
  const assets = { ...icon };
  for (const path of [
    "LICENSE",
    "NOTICE",
    "web-dependencies.txt",
    "notes-LICENSE-MIT.txt",
    "notes-LICENSE-APACHE.txt",
  ])
    assets[`licenses/${path}`] = "notice";
  await archive(base, manifest, assets);
  await assert.rejects(verify(root), /SKILL/);
  assets["skills/notes/SKILL.md"] = "help";
  assets["skills/notes/scripts/notes-cli.mjs"] = "export {}";
  await archive(base, manifest, assets);
  await verify(root);
});

test("unsafe, overlapping, corrupt, encrypted and over-limit ZIP entries are rejected", async (t) => {
  const root = await workspace(t);
  const manifest = basic("calendar");
  const base = await listing(root, manifest);
  const zip = await archive(base, manifest, {
    "abc.txt": "data",
    "def.txt": "second",
    "src/abc": "nested",
  });
  const files = unpack(zip);
  assert.equal(files.length, 5);
  const pos = zip.lastIndexOf("abc.txt") - 46;
  assert.equal(zip.readUInt32LE(pos), 0x02014b50);
  const local = zip.readUInt32LE(pos + 42);
  for (const name of [
    "../file",
    "a\\b.txt",
    "a:b.txt",
    "DEF.txt",
    "def.txt",
    ".git/ab",
    "/ab.txt",
    "src/ABC",
  ]) {
    const bytes = Buffer.from(zip);
    bytes.write(name, local + 30);
    bytes.write(name, pos + 46);
    assert.throws(() => unpack(bytes), /ZIP path/);
  }
  for (const mutate of [
    (b) => b.writeUInt16LE(0o120777, pos + 40),
    (b) => b.writeUInt16LE(1, pos + 8),
    (b) => b.writeUInt32LE(packageLimit + 1, pos + 24),
    (b) =>
      b.writeUInt32LE(b.readUInt32LE(b.lastIndexOf("def.txt") - 4), pos + 42),
    (b) => b.writeUInt32LE(123, pos + 16),
    (b) => b.write("xyz.txt", local + 30),
    (b) => {
      b[local + 37 + b.readUInt16LE(local + 28)] ^= 1;
    },
  ]) {
    const bytes = Buffer.from(zip);
    mutate(bytes);
    assert.throws(() => unpack(bytes));
  }
  assert.throws(() => unpack(zip.subarray(0, -1)));
});
