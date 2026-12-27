import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  cacheFolder,
  releaseFor,
  verify,
} from "./skills/photocraft/scripts/photocraft-cli.mjs";

test("the skill runs the CLI release built for the machine", () => {
  assert.equal(
    releaseFor("darwin", "arm64").asset,
    "photocraft-cli-0.24.6-macos-universal.zip",
  );
  assert.equal(
    releaseFor("darwin", "x64").asset,
    "photocraft-cli-0.24.6-macos-universal.zip",
  );
  assert.equal(
    releaseFor("linux", "x64").program,
    "photocraft-0.24.6-linux-x86_64/bin/photocraft-cli",
  );
  assert.equal(
    releaseFor("linux", "arm64").program,
    "photocraft-0.24.6-linux-aarch64/bin/photocraft-cli",
  );
  assert.throws(() => releaseFor("win32", "x64"), /no build for win32 x64/);
});

test("the CLI is kept in the user's cache folder", () => {
  assert.equal(
    cacheFolder("darwin", {}, "/Users/m"),
    "/Users/m/Library/Caches/work-system-photocraft/0.24.6",
  );
  assert.equal(
    cacheFolder("linux", {}, "/home/m"),
    "/home/m/.cache/work-system-photocraft/0.24.6",
  );
  assert.equal(
    cacheFolder("linux", { XDG_CACHE_HOME: "/cache" }, "/home/m"),
    "/cache/work-system-photocraft/0.24.6",
  );
});

test("a download that doesn't match the published digest is refused", () => {
  const bytes = Buffer.from("photocraft");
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
