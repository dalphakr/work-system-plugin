import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  cacheFolder,
  releaseFor,
  verify,
} from "./skills/wordcraft/scripts/wordcraft-cli.mjs";

test("the skill runs the CLI release built for the machine", () => {
  assert.equal(
    releaseFor("darwin", "arm64").asset,
    "wordcraft-cli-0.21.0-macos-universal.zip",
  );
  assert.equal(
    releaseFor("darwin", "x64").program,
    "wordcraft-cli-0.21.0-macos-universal/wordcraft-cli",
  );
  assert.equal(
    releaseFor("linux", "x64").program,
    "wordcraft-0.21.0-linux-x86_64/bin/wordcraft-cli",
  );
  assert.equal(
    releaseFor("linux", "arm64").asset,
    "wordcraft-0.21.0-linux-aarch64.tar.gz",
  );
  assert.throws(() => releaseFor("win32", "x64"), /no build for win32 x64/);
});

test("each download is pinned to the release's published SHA-256", () => {
  assert.equal(
    releaseFor("darwin", "arm64").sha256,
    "10affbdc798ba17bd5d136422ac94d460fe006fa738412f2d0fcc76b387dcfd0",
  );
  assert.equal(
    releaseFor("linux", "x64").sha256,
    "c2528a92a18eed37bd19439323cf86fb67d05088b5c9ef925a5105c2e9b5dde7",
  );
  assert.equal(
    releaseFor("linux", "arm64").sha256,
    "ccc5fe7b0b705c13dd7ab136f16a62689f58a7abbd85f3f98da9735488b3b0be",
  );
});

test("the CLI is kept in the user's cache folder", () => {
  assert.equal(
    cacheFolder("darwin", {}, "/Users/m"),
    "/Users/m/Library/Caches/work-system-wordcraft/0.21.0",
  );
  assert.equal(
    cacheFolder("linux", {}, "/home/m"),
    "/home/m/.cache/work-system-wordcraft/0.21.0",
  );
  assert.equal(
    cacheFolder("linux", { XDG_CACHE_HOME: "/cache" }, "/home/m"),
    "/cache/work-system-wordcraft/0.21.0",
  );
});

test("a download that doesn't match the published digest is refused", () => {
  const bytes = Buffer.from("wordcraft");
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
