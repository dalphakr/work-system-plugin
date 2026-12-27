import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  cacheFolder,
  releaseFor,
  verify,
} from "./skills/effectcraft/scripts/effectcraft-cli.mjs";

test("the skill runs the CLI release built for the machine", () => {
  assert.equal(
    releaseFor("darwin", "arm64").asset,
    "effectcraft-cli-0.26.0-macos-universal.zip",
  );
  assert.equal(
    releaseFor("darwin", "x64").asset,
    "effectcraft-cli-0.26.0-macos-universal.zip",
  );
  assert.equal(
    releaseFor("linux", "x64").program,
    "effectcraft-0.26.0-linux-x86_64/bin/effectcraft-cli",
  );
  assert.equal(
    releaseFor("linux", "arm64").program,
    "effectcraft-0.26.0-linux-aarch64/bin/effectcraft-cli",
  );
  assert.equal(
    releaseFor("win32", "x64").program,
    "effectcraft-0.26.0-windows-x64-portable/effectcraft-cli.exe",
  );
  assert.equal(
    releaseFor("win32", "arm64").asset,
    "effectcraft-0.26.0-windows-arm64-portable.zip",
  );
  assert.equal(
    releaseFor("linux", "riscv64").asset,
    "effectcraft-0.26.0-linux-riscv64.tar.gz",
  );
  assert.match(
    releaseFor("freebsd", "arm64").program,
    /freebsd-aarch64\/bin\/effectcraft-cli$/,
  );
  assert.match(
    releaseFor("freebsd", "x64").program,
    /freebsd-x86_64\/bin\/effectcraft-cli$/,
  );
  assert.throws(() => releaseFor("win32", "ia32"), /no build for win32 ia32/);
});

test("the CLI is kept in the user's cache folder", () => {
  assert.equal(
    cacheFolder("darwin", {}, "/Users/m"),
    "/Users/m/Library/Caches/work-system-effectcraft/0.26.0",
  );
  assert.equal(
    cacheFolder("linux", {}, "/home/m"),
    "/home/m/.cache/work-system-effectcraft/0.26.0",
  );
  assert.equal(
    cacheFolder("linux", { XDG_CACHE_HOME: "/cache" }, "/home/m"),
    "/cache/work-system-effectcraft/0.26.0",
  );
});

test("a download that doesn't match the published digest is refused", () => {
  const bytes = Buffer.from("effectcraft");
  const release = {
    asset: "a.zip",
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
  assert.doesNotThrow(() => verify(bytes, release));
  assert.throws(
    () => verify(Buffer.from("tampered"), release),
    /doesn't match its published SHA-256/,
  );
});
