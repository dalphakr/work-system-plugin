import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import test from "node:test";
import { rebuildEngine, replaceEngine } from "./engine-build.mjs";

const wasm = Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]);
const glue = Buffer.from("new glue");
const patch = Buffer.from("git binary patch\n");
const commit = "c9339144c4ed1c5fc58292273b1c2c81c6116b58";
const release = {
  url: "https://github.com/storytold/effectcraft/releases/download/v0.26.0/effectcraft-web-0.26.0.zip",
  sha256: "a".repeat(64),
};

test("a missing patch requires no tools and a bad patch or release pin fails closed", async (t) => {
  const { root, build } = await fixture(t);
  t.mock.method(childProcess, "execFileSync", () =>
    assert.fail("unexpected command"),
  );
  assert.equal(await build(), undefined);
  await writeFile(join(root, "engine.patch"), "");
  await assert.rejects(build, /Empty/);
  await writeFile(join(root, "engine.patch"), patch);
  await assert.rejects(
    () => build({ ...release, url: "other.zip" }),
    /source pin/,
  );
});

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "craft engine "));
  const root = join(dir, "plugins", "effectcraft");
  await mkdir(root, { recursive: true });
  const original = process.env;
  process.env = {
    ...original,
    WS_BINDGEN_ROOT: dir,
    CARGO_TARGET_DIR: join(dir, "target"),
  };
  delete process.env.WS_ENGINE_ROOT;
  t.after(async () => {
    process.env = original;
    await rm(dir, { recursive: true, force: true });
  });
  return {
    root,
    dir,
    build: (pin = release) =>
      rebuildEngine({ root, id: "effectcraft", release: pin }),
  };
}

test("clone fetches the exact commit, applies the patch and binds the cdylib in a fresh directory", async (t) => {
  const { root, dir, build } = await fixture(t);
  await writeFile(join(root, "engine.patch"), patch);
  const calls = [];
  const bin = join(dir, "wasm-bindgen-0.2.129-test-host", "wasm-bindgen");
  t.mock.method(
    childProcess,
    "execFileSync",
    (tool, args, { cwd, input, env }) => {
      calls.push([tool, ...args]);
      if (tool === "git") {
        if (args.includes("apply")) {
          assert.deepEqual(input, patch);
          writeFileSync(
            join(cwd, "Cargo.lock"),
            'name = "wasm-bindgen"\nversion = "0.2.129"\n',
          );
        }
      } else if (tool === "rustc")
        return Buffer.from("rustc 1.100.0 (test)\nhost: test-host\n");
      else if (tool === "cargo") {
        assert.deepEqual(args, [
          "build",
          "--locked",
          "--target",
          "wasm32-unknown-unknown",
          "--release",
          "-p",
          "effectcraft-web",
        ]);
        assert.ok(
          env.CARGO_ENCODED_RUSTFLAGS.split("\x1f").includes(
            `--remap-path-prefix=${dir}/target=/target`,
          ),
        );
      } else {
        assert.equal(tool, bin);
        if (args[0] === "--version")
          return Buffer.from("wasm-bindgen 0.2.129\n");
        assert.equal(basename(args.at(-1)), "effectcraft_web.wasm");
        const out = args[args.indexOf("--out-dir") + 1];
        writeFileSync(join(out, "effectcraft_web.js"), glue);
        writeFileSync(join(out, "effectcraft_web_bg.wasm"), wasm);
      }
    },
  );
  const result = await build();
  assert.deepEqual(result.wasm, wasm);
  assert.deepEqual(result.glue, glue);
  assert.ok(result.notice.includes(commit));
  assert.ok(!result.notice.includes(dir));
  assert.ok(
    calls.some((args) => args.includes("fetch") && args.at(-1) === commit),
  );
  assert.ok(
    calls.some((args) => args.includes("checkout") && args.at(-1) === commit),
  );
  assert.deepEqual(await readdir(join(dir, "node_modules/.cache/craft")), []);
});

test("explicit checkouts reject a different HEAD, extra edits and untracked files without modifying them", async (t) => {
  const { root, dir, build } = await fixture(t);
  process.env.WS_ENGINE_ROOT = dir;
  const source = join(dir, "effectcraft");
  await mkdir(source);
  await writeFile(join(root, "engine.patch"), patch);
  const replies = { "rev-parse": "other", diff: "extra", "ls-files": "new.rs" };
  t.mock.method(childProcess, "execFileSync", (tool, args, { cwd }) => {
    assert.equal(tool, "git");
    assert.equal(cwd, source);
    assert.equal(args[0], "--no-optional-locks");
    return Buffer.from(replies[args[1]]);
  });
  await assert.rejects(build, /Expected .* at/);
  replies["rev-parse"] = commit;
  await assert.rejects(build, /Untracked/);
  replies["ls-files"] = "";
  await assert.rejects(build, /do not match/);
  replies.diff = "";
  await assert.rejects(build, /No tracked changes/);
  replies.diff = patch;
  await assert.rejects(build, /Cargo.lock/);
  assert.ok(existsSync(source));
});

test("the original assets survive and both FigCraft storage bindings reach its transform", () => {
  const entry = { glue: "hashed.js", wasm: "hashed.wasm.bin" };
  const files = new Map([
    ["NOTICE", glue],
    ["snippets/eframe.js", glue],
    [entry.glue, glue],
    [entry.wasm, glue],
  ]);
  for (const receiver of ["arg0", "getObject(arg0)"]) {
    replaceEngine(files, entry, "figcraft", {
      glue: Buffer.from(`const ret = ${receiver}.localStorage;`),
      wasm,
    });
    assert.equal(
      files.get(entry.glue).toString(),
      "const ret = getObject(arg0).localStorage;",
    );
    assert.equal(files.get(entry.wasm), wasm);
    assert.equal(files.get("NOTICE"), glue);
    assert.equal(files.get("snippets/eframe.js"), glue);
  }
});

test("PhotoCraft's split stream reconstructs only the rebuilt engine", () => {
  const entry = { glue: "photocraft-web.js", wasm: "photocraft-web.wasm.gz" };
  const parts = ["photocraft-web-123.part-aa", "photocraft-web-123.part-ab"];
  const files = new Map([
    ["app/parts.txt", Buffer.from(["photocraft-parts 1", ...parts].join("\n"))],
    ["app/photocraft-web.js", Buffer.from("old")],
    ...parts.map((part) => [`app/${part}`, Buffer.from("old")]),
  ]);
  replaceEngine(files, entry, "photocraft", { glue, wasm });
  assert.equal(files.get("app/photocraft-web.js"), glue);
  assert.deepEqual(
    Buffer.concat(parts.map((part) => files.get(`app/${part}`))),
    wasm,
  );
});
