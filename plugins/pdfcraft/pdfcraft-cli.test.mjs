import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  cacheFolder,
  releaseFor,
  verify,
} from "./skills/pdfcraft/scripts/pdfcraft-cli.mjs";

test("the skill runs the CLI release built for the machine", () => {
  assert.equal(
    releaseFor("darwin", "arm64").asset,
    "pdfcraft-cli-0.23.2-macos-universal.zip",
  );
  assert.equal(
    releaseFor("darwin", "x64").asset,
    "pdfcraft-cli-0.23.2-macos-universal.zip",
  );
  assert.equal(
    releaseFor("linux", "x64").program,
    "pdfcraft-cli-0.23.2-linux-x86_64/pdfcraft-cli",
  );
  assert.equal(
    releaseFor("linux", "arm64").program,
    "pdfcraft-cli-0.23.2-linux-aarch64/pdfcraft-cli",
  );
  assert.throws(() => releaseFor("win32", "x64"), /no build for win32 x64/);
});

test("the CLI is kept in the user's cache folder", () => {
  assert.equal(
    cacheFolder("darwin", {}, "/Users/m"),
    "/Users/m/Library/Caches/work-system-pdfcraft/0.23.2",
  );
  assert.equal(
    cacheFolder("linux", {}, "/home/m"),
    "/home/m/.cache/work-system-pdfcraft/0.23.2",
  );
  assert.equal(
    cacheFolder("linux", { XDG_CACHE_HOME: "/cache" }, "/home/m"),
    "/cache/work-system-pdfcraft/0.23.2",
  );
});

test("a download that doesn't match the published digest is refused", () => {
  const bytes = Buffer.from("pdfcraft");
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
