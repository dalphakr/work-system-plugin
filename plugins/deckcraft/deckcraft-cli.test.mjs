import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  cacheFolder,
  releaseFor,
  releases,
  verify,
  version,
} from "./skills/deckcraft/scripts/deckcraft-cli.mjs";

test("the skill runs the CLI release built for the machine", () => {
  assert.equal(
    releaseFor("darwin", "arm64").asset,
    "deckcraft-cli-0.20.0-macos-universal.zip",
  );
  assert.equal(
    releaseFor("darwin", "x64").asset,
    "deckcraft-cli-0.20.0-macos-universal.zip",
  );
  assert.equal(
    releaseFor("linux", "x64").program,
    "deckcraft-0.20.0-linux-x86_64/bin/deckcraft-cli",
  );
  assert.equal(
    releaseFor("linux", "arm64").program,
    "deckcraft-0.20.0-linux-aarch64/bin/deckcraft-cli",
  );
  assert.throws(() => releaseFor("linux", "ia32"), /no build for linux ia32/);
});

test("the CLI is kept in the user's cache folder", () => {
  assert.equal(
    cacheFolder("darwin", {}, "/Users/m"),
    "/Users/m/Library/Caches/work-system-deckcraft/0.20.0",
  );
  assert.equal(
    cacheFolder("linux", {}, "/home/m"),
    "/home/m/.cache/work-system-deckcraft/0.20.0",
  );
  assert.equal(
    cacheFolder("linux", { XDG_CACHE_HOME: "/cache" }, "/home/m"),
    "/cache/work-system-deckcraft/0.20.0",
  );
});

test("a download that doesn't match the published digest is refused", () => {
  const bytes = Buffer.from("deckcraft");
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

test("all release targets have an archive digest and use the screen version", () => {
  assert.equal(version, "0.20.0");
  assert.equal(Object.keys(releases).length, 9);
  for (const { asset, program, sha256 } of Object.values(releases)) {
    assert.ok(asset.includes(`-${version}-`));
    assert.match(sha256, /^[a-f0-9]{64}$/);
    assert.ok(program.startsWith(asset.replace(/(\.zip|\.tar\.gz)$/, "/")));
    assert.match(program, /\/deckcraft-cli(\.exe)?$/);
  }
  assert.equal(
    releaseFor("win32", "arm64").program,
    "deckcraft-0.20.0-windows-arm64-portable/deckcraft-cli.exe",
  );
  assert.equal(
    releaseFor("freebsd", "x64").program,
    "deckcraft-0.20.0-freebsd-x86_64/bin/deckcraft-cli",
  );
});
