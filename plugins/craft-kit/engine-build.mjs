import childProcess from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

// The source pin and the adapter's verified web archive move together.
// See engine-build.md for the developer toolchain and patch workflow.
const sources = {
  cadcraft: ["0.22.1", "298515c692d8e90ad93683275c3fbb76b3a4a687"],
  deckcraft: ["0.20.0", "99f845c691382f9d6e38d224cd19b617ac49096d"],
  effectcraft: ["0.26.0", "c9339144c4ed1c5fc58292273b1c2c81c6116b58"],
  figcraft: ["0.21.0", "8484515ecdaaeb1da86e4a452cad52b4d9bd5857"],
  filmcraft: ["0.21.1", "b2853f13f27f3bafdaf96666f9c5f121bf98f7df"],
  gridcraft: ["0.20.0", "fc9fd456b70041e7beced6d295085b83349c3ea3"],
  lightcraft: ["0.23.0", "4ddea79fae78d10b3d2b86ac108a26fa9ed01581"],
  pdfcraft: ["0.23.2", "1955e5635f37405e001a086eb00f06762d3296a7"],
  photocraft: ["0.24.6", "3d66f4ef4448acd3ff969884df052d4b8cacf2f7"],
  vectorcraft: ["0.26.0", "8b3e132210d20a4a8fbeb26c6a13215ad2b0c005"],
  wordcraft: ["0.21.0", "261c6192c03d90fe6de6ca2ccd4beae37f865159"],
};
const rust = "1.100.0";
const target = "wasm32-unknown-unknown";
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

function git(cwd, ...args) {
  return childProcess.execFileSync("git", ["--no-optional-locks", ...args], {
    cwd,
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
}

// Never apply, stage or reset anything in an explicitly supplied checkout.
export function enginePatch(id) {
  if (!process.env.WS_ENGINE_ROOT || !Object.hasOwn(sources, id))
    throw Error("Set WS_ENGINE_ROOT and specify a pinned Craft ID.");
  const source = resolve(process.env.WS_ENGINE_ROOT, id);
  const [, commit] = sources[id];
  if (git(source, "rev-parse", "HEAD").toString().trim() !== commit)
    throw Error(`Expected ${source} at ${commit}.`);
  if (git(source, "ls-files", "--others", "--exclude-standard").length)
    throw Error(
      `Untracked files in ${source}. Review new files before extracting the patch.`,
    );
  const diff = git(
    source,
    "diff",
    "--no-ext-diff",
    "--no-textconv",
    "--no-color",
    "--binary",
    "HEAD",
    "--",
  );
  if (!diff.length) throw Error(`No tracked changes in ${source}.`);
  return diff;
}

async function compile(id, sourceRoot, out, cache) {
  const source = join(sourceRoot, id);
  const lock = await readFile(join(source, "Cargo.lock"), "utf8");
  const version =
    /^name = "wasm-bindgen"\r?\nversion = "(\d+\.\d+\.\d+)"$/m.exec(lock)?.[1];
  if (!version) throw Error("Missing wasm-bindgen version in Cargo.lock.");
  const targetDir = resolve(
    process.env.CARGO_TARGET_DIR || join(cache, "target"),
  );
  // Use the same release profile for all 11 apps and keep developer paths
  // out of Rust's embedded panic locations, even when a path contains spaces.
  const env = {
    ...process.env,
    RUSTUP_TOOLCHAIN: rust,
    CARGO_TARGET_DIR: targetDir,
    CARGO_PROFILE_RELEASE_LTO: "off",
    CARGO_PROFILE_RELEASE_OPT_LEVEL: "s",
    CARGO_PROFILE_RELEASE_DEBUG: "0",
    CARGO_PROFILE_RELEASE_CODEGEN_UNITS: "16",
    CARGO_ENCODED_RUSTFLAGS: [
      "-Ctarget-feature=+simd128",
      `--remap-path-prefix=${sourceRoot}=/src`,
      `--remap-path-prefix=${process.env.CARGO_HOME || join(homedir(), ".cargo")}=/cargo`,
      `--remap-path-prefix=${targetDir}=/target`,
    ].join("\x1f"),
  };
  const options = { cwd: source, env };
  const compiler = childProcess
    .execFileSync("rustc", ["-vV"], options)
    .toString();
  const host = /^host: (\S+)$/m.exec(compiler)?.[1];
  if (!host || !compiler.startsWith(`rustc ${rust} `))
    throw Error(`Install Rust ${rust} with the ${target} target.`);
  const bindgen = process.env.WS_BINDGEN_ROOT
    ? join(
        resolve(process.env.WS_BINDGEN_ROOT),
        `wasm-bindgen-${version}-${host}`,
        "wasm-bindgen",
      )
    : "wasm-bindgen";
  if (
    childProcess
      .execFileSync(bindgen, ["--version"], options)
      .toString()
      .trim() !== `wasm-bindgen ${version}`
  )
    throw Error(`Expected wasm-bindgen ${version} for ${id}.`);
  const pkg = `${id}-web`;
  const name = ["effectcraft", "filmcraft", "lightcraft"].includes(id)
    ? `${id}_web`
    : pkg;
  const run = (tool, args) =>
    childProcess.execFileSync(tool, args, { ...options, stdio: "inherit" });
  run("cargo", [
    "build",
    "--locked",
    "--target",
    target,
    "--release",
    "-p",
    pkg,
    ...(id === "photocraft" ? ["--features", "heif"] : []),
  ]);
  run(bindgen, [
    "--target",
    "web",
    "--no-typescript",
    "--out-name",
    name,
    "--out-dir",
    out,
    join(targetDir, target, "release", `${name}.wasm`),
  ]);
  const glue = await readFile(join(out, `${name}.js`));
  const wasm = await readFile(join(out, `${name}_bg.wasm`));
  if (wasm.readUInt32LE(0) !== 0x6d736100)
    throw Error("Invalid rebuilt WebAssembly engine.");
  return { glue, wasm, version };
}

// Keep the archive's names, snippets, audio, fonts, models and notices.
// Adapters patch the regenerated glue through their existing transformFiles.
export function replaceEngine(files, entry, id, { glue, wasm }) {
  if (id === "photocraft") {
    // The root module is only a bootstrapper. The adapter concatenates
    // app/ parts before the kit detects compression by magic bytes.
    const parts = files
      .get("app/parts.txt")
      .toString()
      .trim()
      .split(/\r?\n/)
      .slice(1);
    if (
      !files.has(`app/${entry.glue}`) ||
      !parts.length ||
      parts.some((part) => !files.has(`app/${part}`))
    )
      throw Error("Incomplete PhotoCraft web release.");
    files.set(`app/${entry.glue}`, glue);
    let offset = 0;
    for (const part of parts) {
      const key = `app/${part}`;
      const end =
        part === parts.at(-1) ? wasm.length : offset + files.get(key).length;
      files.set(key, wasm.subarray(offset, end));
      offset = end;
    }
    return;
  }
  if (!files.has(entry.glue) || !files.has(entry.wasm))
    throw Error(`Missing ${id} engine in the web release.`);
  if (id === "figcraft") {
    // The adapter replaces this entire statement. Its release uses heap
    // handles, whereas rustc with reference types passes the object directly.
    glue = Buffer.from(
      glue
        .toString()
        .replace(
          "const ret = arg0.localStorage;",
          "const ret = getObject(arg0).localStorage;",
        ),
    );
  }
  files.set(entry.glue, glue);
  files.set(entry.wasm, wasm);
}

export async function rebuildEngine({ root, id, release }) {
  const patchFile = resolve(root, "engine.patch");
  let patch;
  try {
    patch = await readFile(patchFile);
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  const [version, commit] = sources[id] ?? [];
  const repo = `https://github.com/storytold/${id}`;
  if (
    !commit ||
    release.url !==
      `${repo}/releases/download/v${version}/${id}-web-${version}.zip`
  )
    throw Error(`No matching source pin for ${release.url}.`);
  if (!patch.length) throw Error(`Empty ${patchFile}.`);

  const cache = resolve(root, "../../node_modules/.cache/craft");
  await mkdir(cache, { recursive: true });
  const local = process.env.WS_ENGINE_ROOT;
  const sourceRoot = resolve(local || cache);
  const source = join(sourceRoot, id);
  const work = await mkdtemp(join(cache, "bindgen-"));
  let created = false;
  try {
    if (!local) {
      // Only remove a directory we successfully created. Never clean an
      // existing checkout, including one used by a concurrent build.
      await mkdir(source);
      created = true;
      git(source, "init", "-q");
      git(
        source,
        "fetch",
        "-q",
        "--depth=1",
        "--no-tags",
        `${repo}.git`,
        commit,
      );
      git(source, "checkout", "-q", "--detach", commit);
      // Apply the same bytes that the notice identifies. Re-serializing a
      // diff in a shallow clone can change abbreviated object IDs.
      childProcess.execFileSync(
        "git",
        ["apply", "--index", "--binary", "--whitespace=nowarn", "-"],
        { cwd: source, input: patch },
      );
    } else if (!enginePatch(id).equals(patch))
      throw Error(`Changes in ${source} do not match engine.patch.`);
    const built = await compile(id, sourceRoot, work, cache);
    if (local && !enginePatch(id).equals(patch))
      throw Error(`${source} changed during the build.`);
    const notice = [
      `Modified ${id} engine built for Work System from ${repo}/tree/${commit}`,
      `Rust ${rust}, wasm-bindgen ${built.version}`,
      `Web release SHA-256 ${release.sha256}`,
      `engine.patch SHA-256 ${sha256(patch)}`,
      `Generated JavaScript before host integration SHA-256 ${sha256(built.glue)}`,
      `WebAssembly SHA-256 ${sha256(built.wasm)}`,
      "",
    ].join("\n");
    return { ...built, notice };
  } finally {
    if (created) await rm(source, { recursive: true, force: true });
    await rm(work, { recursive: true, force: true });
  }
}
