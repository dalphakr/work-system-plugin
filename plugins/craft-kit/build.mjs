import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cp,
  lstat,
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { constants, gunzipSync, gzipSync, zstdCompressSync } from "node:zlib";
import tailwind from "@tailwindcss/vite";
import { build } from "vite";
import { fromBufferPromise } from "yauzl";
import { rebuildEngine, replaceEngine } from "./engine-build.mjs";
import { moduleNotices } from "./notices.mjs";

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** Downloads the web release once and checks it against its published digest. */
async function download(release, cache) {
  const name = release.url.split("/").pop();
  const path = join(cache, name);
  const cached = await readFile(path).catch(() => undefined);
  if (cached && digest(cached) === release.sha256) return cached;
  const response = await fetch(release.url);
  if (!response.ok)
    throw new Error(`Couldn't download ${release.url}: ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (digest(bytes) !== release.sha256)
    throw new Error(`Unexpected digest for ${name}`);
  await mkdir(cache, { recursive: true });
  await writeFile(path, bytes);
  return bytes;
}

/** The release's files by path, without the archive's top folder. */
export async function unpack(bytes) {
  const zip = await fromBufferPromise(bytes, {
    strictFileNames: true,
    validateEntrySizes: true,
  });
  const entries = new Map();
  try {
    for await (const entry of zip.eachEntry()) {
      if (entry.fileName.endsWith("/")) continue;
      const chunks = [];
      for await (const chunk of await zip.openReadStreamPromise(entry))
        chunks.push(chunk);
      entries.set(entry.fileName, Buffer.concat(chunks));
    }
  } finally {
    zip.close();
  }
  const tops = new Set([...entries.keys()].map((name) => name.split("/")[0]));
  const [top] = tops;
  const nested = tops.size === 1 && !entries.has(top);
  return new Map(
    [...entries].map(([name, file]) => [
      nested ? name.slice(top.length + 1) : name,
      file,
    ]),
  );
}

function required(files, name) {
  const bytes = files.get(name);
  if (!bytes) throw new Error(`The web release has no ${name}.`);
  return bytes;
}

function once(text, pattern, what) {
  const count = text.match(pattern)?.length ?? 0;
  if (count !== 1)
    throw new Error(`Expected one ${what} in the app's glue, found ${count}.`);
}

/**
 * The glue and engine a trunk page loads, as in a Craft app's index.html:
 * import init from './<app>-web-<hash>.js' and module_or_path: './<...>_bg.wasm'.
 */
export function entryOf(page) {
  const glue = /from\s+'\.\/([\w.-]+\.js)'/.exec(page)?.[1];
  const wasm = /module_or_path:\s*'\.\/([\w.-]+_bg\.wasm)'/.exec(page)?.[1];
  if (!glue || !wasm)
    throw new Error("Unexpected index.html in the web release.");
  return { glue, wasm };
}

/**
 * Fits wasm-bindgen glue to a screen document: the page's query comes from
 * the screen (an about:srcdoc address has none), and the engine's bytes come
 * from the page, so the glue never resolves its own wasm address.
 */
export function patchGlue(glue) {
  const search =
    /(__wbg_search_[0-9a-f]+: function\(\) \{ return handleError\(function \(arg0, arg1\) \{\s+const ret = )(?:arg1|getObject\(arg1\))\.search;/g;
  const address = /new URL\('[\w.-]+_bg\.wasm', import\.meta\.url\)/g;
  once(glue, search, "location.search binding");
  once(glue, address, "default wasm address");
  return glue
    .replace(search, '$1(globalThis.__workSystemCraftSearch ?? "");')
    .replace(address, "undefined");
}

async function bundle(root, entry, alias) {
  const result = await build({
    root,
    configFile: false,
    logLevel: "warn",
    plugins: [tailwind()],
    resolve: {
      // UI source can come from a separate checkout. The renderer and every
      // component, including imports of react/jsx-runtime, need the same React.
      alias: {
        ...alias,
        react: dirname(fileURLToPath(import.meta.resolve("react"))),
        "react-dom": dirname(fileURLToPath(import.meta.resolve("react-dom"))),
      },
      dedupe: ["react", "react-dom", "zod"],
    },
    define: {
      "process.env.NODE_ENV": JSON.stringify("production"),
      "import.meta.env.WS_PLUGIN_VERSION": JSON.stringify(
        JSON.parse(await readFile(join(root, "plugin.json"), "utf8")).version,
      ),
    },
    build: {
      write: false,
      lib: { entry: join(root, entry), name: "CraftScreen", formats: ["iife"] },
      rolldownOptions: {
        onwarn(warning, warn) {
          if (warning.code !== "MODULE_LEVEL_DIRECTIVE") warn(warning);
        },
      },
    },
  });
  const parts = (Array.isArray(result) ? result : [result]).flatMap(
    (output) => output.output,
  );
  const script = parts.find((part) => part.type === "chunk" && part.isEntry);
  const style = parts.find(
    (part) => part.type === "asset" && part.fileName.endsWith(".css"),
  );
  if (!script || typeof style?.source !== "string")
    throw new Error(`Expected one script and one stylesheet for ${entry}.`);
  return {
    moduleIds: script.moduleIds,
    script: Buffer.from(script.code).toString("base64"),
    style: Buffer.from(style.source).toString("base64"),
  };
}

const escapeHtml = (text) =>
  text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

// A multi-megabyte script URL can be copied into every diagnostic produced
// while a document renders. Keep the bundle in an inert text block and run
// it once with a normal inline script. No eval, worker or network is needed.
function startBundle() {
  const block = document.currentScript.previousElementSibling;
  const data = block.textContent;
  block.remove();
  let bytes;
  if (Uint8Array.fromBase64) bytes = Uint8Array.fromBase64(data);
  else {
    const raw = atob(data);
    bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  }
  const script = document.createElement("script");
  script.textContent = new TextDecoder().decode(bytes);
  document.body.append(script);
  script.remove();
}

/** A screen document with its script and stylesheet inline, as the Markdown plugin's. */
export function page({ title, body, script, style }) {
  return (
    '<!doctype html><html lang="en"><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    "<title>" +
    escapeHtml(title) +
    "</title>" +
    '<link rel="stylesheet" href="data:text/css;base64,' +
    style +
    '">' +
    "<body>" +
    body +
    '<script type="application/octet-stream">' +
    script +
    `</script><script>(${startBundle.toString()})()</script>` +
    "</body></html>"
  );
}

/**
 * Builds a Craft app's Work System package into dist/ (and build/<name>.zip
 * with pack). The File screen carries the app's engine as gzip or zstd compressed base64 text,
 * which the page decodes. Script policies don't apply to text.
 *
 * @param {object} options
 * @param {string | URL} options.root The plugin folder.
 * @param {string} options.id The app id of its messages and canvas, such as "gridcraft".
 * @param {string} options.title The app's name.
 * @param {{ url: string, sha256: string }} options.release The web release zip and its SHA-256.
 * @param {Record<string, string>} options.licenses Release files to ship, by their name in licenses/.
 * @param {string[]} [options.copy] Package files and folders, such as plugin.json, assets and skills.
 * @param {{glue:string,wasm:string}} [options.entry] Explicit paths for non-Trunk releases.
 * @param {string} [options.wrapGlue] Local module importing the upstream glue as craft-native.
 * @param {(files: Map<string, Buffer>)=>unknown} [options.transformFiles] Normalize a pinned split release.
 * @param {boolean} [options.pack]
 */
export async function buildCraftPlugin(options) {
  const root =
    options.root instanceof URL ? fileURLToPath(options.root) : options.root;
  const { id, title, release, licenses } = options;
  const copy = options.copy ?? ["plugin.json", "assets", "skills"];
  const dist = join(root, "dist");
  const cache = join(root, "node_modules", ".cache", "craft");
  const archive = await download(release, cache);
  const built = await rebuildEngine({ root, id, release });
  const files = await unpack(archive);
  const getEntry = () =>
    options.entry ?? entryOf(required(files, "index.html").toString("utf8"));
  if (built) replaceEngine(files, getEntry(), id, built);
  await options.transformFiles?.(files);
  const entry = getEntry();

  // The glue imports its snippets by relative path, so they stay beside it.
  const web = join(cache, `web-${release.sha256.slice(0, 16)}`);
  await rm(web, { recursive: true, force: true });
  for (const [name, bytes] of files) {
    if (name !== entry.glue && !name.startsWith("snippets/")) continue;
    const path = join(web, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(
      path,
      name === entry.glue ? patchGlue(bytes.toString("utf8")) : bytes,
    );
  }
  const native = join(web, entry.glue);
  const alias = {
    "craft-web": options.wrapGlue ?? native,
    "craft-native": native,
  };
  const payload = required(files, entry.wasm);
  const compressed = payload[0] === 0x1f && payload[1] === 0x8b;
  const wasm = compressed ? gunzipSync(payload) : payload;
  if (built && !wasm.equals(built.wasm))
    throw Error(`${id} transform replaced the rebuilt engine.`);
  if (wasm.readUInt32LE(0) !== 0x6d736100)
    throw Error("Invalid WebAssembly engine.");
  const large = wasm.length > 180 * 1024 * 1024;
  const zipped = large
    ? zstdCompressSync(wasm, {
        params: { [constants.ZSTD_c_compressionLevel]: 9 },
      })
    : compressed
      ? payload
      : gzipSync(wasm, { level: constants.Z_BEST_COMPRESSION });
  const engine = zipped.toString("base64");
  const encoding = large ? ' data-codec="zstd"' : "";
  await rm(dist, { recursive: true, force: true });
  await mkdir(join(dist, "licenses"), { recursive: true });
  for (const path of copy) {
    const source = join(root, path);
    if (await stat(source).catch(() => undefined))
      await cp(source, join(dist, path), { recursive: true });
  }
  for (const [name, target] of Object.entries(licenses))
    await writeFile(join(dist, "licenses", target), required(files, name));
  if (built)
    await writeFile(join(dist, "licenses", "engine-build.txt"), built.notice);

  await cp(
    new URL("./node_modules/fzstd/LICENSE", import.meta.url),
    join(dist, "licenses", "fzstd-LICENSE.txt"),
  );
  for (const file of [
    "LICENSE",
    "NOTICE",
    "THIRD_PARTY_NOTICES.md",
    "WORK_SYSTEM_NOTICES.md",
    "TRADEMARK.md",
  ]) {
    const path = new URL("../../" + file, import.meta.url);
    if (await stat(path).catch(() => undefined))
      await cp(path, join(dist, "licenses", file));
  }
  const file = await bundle(root, "file.tsx", alias);
  await writeFile(
    join(dist, "file.html"),
    page({
      title,
      ...file,
      body:
        '<main id="craft-root"><div id="craft-banners"></div>' +
        '<div id="craft-stage"><canvas id="' +
        id +
        '_canvas" data-host="page"></canvas>' +
        '<div id="craft-overlay"></div></div></main>' +
        '<script type="application/octet-stream" id="craft-engine"' +
        encoding +
        ' data-work-system-defer="engine">' +
        engine +
        "</script>",
    }),
  );
  const global = await bundle(root, "global.tsx", alias);
  await writeFile(
    join(dist, "global.html"),
    page({ title, ...global, body: '<main id="craft-root"></main>' }),
  );

  await writeFile(
    join(dist, "licenses", "web-dependencies.txt"),
    await moduleNotices([...file.moduleIds, ...global.moduleIds]),
  );
  if (options.pack) {
    const name = JSON.parse(
      await readFile(join(root, "plugin.json"), "utf8"),
    ).name;
    const zip = join(root, "build", `${name}.zip`);
    await mkdir(dirname(zip), { recursive: true });
    await rm(zip, { force: true });
    // Make the package digest independent of the checkout time, timezone and
    // filesystem enumeration order. Only touch files in the generated copy.
    const names = [];
    const epoch = new Date("2000-01-01T00:00:00Z");
    for (const path of (await readdir(dist, { recursive: true })).sort()) {
      const full = join(dist, path);
      const info = await lstat(full);
      if (info.isDirectory()) continue;
      if (!info.isFile()) throw new Error(`Unexpected package entry: ${path}`);
      await utimes(full, epoch, epoch);
      names.push(`./${path}`);
    }
    await promisify(execFile)("zip", ["-qX", zip, ...names], {
      cwd: dist,
      env: { ...process.env, TZ: "UTC" },
    });
    return { dist, zip };
  }
  return { dist };
}
