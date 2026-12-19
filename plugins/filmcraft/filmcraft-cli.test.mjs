import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  cacheFolder,
  releaseFor,
  verify,
} from "./skills/filmcraft/scripts/filmcraft-cli.mjs";

test("the skill runs the CLI release built for the machine", () => {
  assert.equal(
    releaseFor("darwin", "arm64").asset,
    "filmcraft-cli-0.21.1-macos-universal.zip",
  );
  assert.equal(
    releaseFor("darwin", "x64").asset,
    "filmcraft-cli-0.21.1-macos-universal.zip",
  );
  assert.equal(
    releaseFor("linux", "x64").program,
    "filmcraft-0.21.1-linux-x86_64/bin/filmcraft-cli",
  );
  assert.equal(
    releaseFor("linux", "arm64").program,
    "filmcraft-0.21.1-linux-aarch64/bin/filmcraft-cli",
  );
  assert.equal(
    releaseFor("win32", "x64").program,
    "filmcraft-0.21.1-windows-x64-portable/filmcraft-cli.exe",
  );
  assert.equal(
    releaseFor("freebsd", "arm64").program,
    "filmcraft-0.21.1-freebsd-aarch64/bin/filmcraft-cli",
  );
  assert.equal(
    releaseFor("linux", "riscv64").program,
    "filmcraft-0.21.1-linux-riscv64/bin/filmcraft-cli",
  );
  assert.throws(() => releaseFor("win32", "ia32"), /no build for win32 ia32/);
});

test("the CLI is kept in the user's cache folder", () => {
  assert.equal(
    cacheFolder("darwin", {}, "/Users/m"),
    "/Users/m/Library/Caches/work-system-filmcraft/0.21.1",
  );
  assert.equal(
    cacheFolder("linux", {}, "/home/m"),
    "/home/m/.cache/work-system-filmcraft/0.21.1",
  );
  assert.equal(
    cacheFolder("linux", { XDG_CACHE_HOME: "/cache" }, "/home/m"),
    "/cache/work-system-filmcraft/0.21.1",
  );
});

test("a download that doesn't match the published digest is refused", () => {
  const bytes = Buffer.from("filmcraft");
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
