import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  cacheFolder,
  releaseFor,
  releases,
  verify,
  version,
} from "./skills/vectorcraft/scripts/vectorcraft-cli.mjs";

test("CLI packages pin the matching universal Mac and Linux release", () => {
  assert.equal(version, "0.26.0");
  assert.deepEqual(releaseFor("darwin", "x64"), releaseFor("darwin", "arm64"));
  assert.equal(
    releaseFor("darwin", "x64").sha256,
    "10a773d0fe76f002b8636823c1a4b1018235e650273530e0c2fe3c782de72b0e",
  );
  assert.equal(
    releaseFor("linux", "arm64").program,
    "vectorcraft-0.26.0-linux-aarch64/bin/vectorcraft-cli",
  );
  assert.equal(
    releaseFor("win32", "x64").program,
    "vectorcraft-0.26.0-windows-x64-portable/vectorcraft-cli.exe",
  );
  for (const entry of Object.values(releases)) {
    assert.match(entry.sha256, /^[0-9a-f]{64}$/);
    assert.ok(entry.asset.includes(version));
    assert.ok(
      entry.program.startsWith(
        `${entry.asset.replace(/(\.zip|\.tar\.gz)$/, "")}/`,
      ),
    );
  }
  assert.throws(() => releaseFor("darwin", "arm"), /no build/);
});
test("a corrupt download cannot enter the CLI cache", () => {
  const bytes = Buffer.from("archive");
  const entry = {
    asset: "test",
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
  verify(bytes, entry);
  bytes[1] ^= 1;
  assert.throws(() => verify(bytes, entry), /SHA-256/);
  assert.match(
    cacheFolder("linux", { XDG_CACHE_HOME: "/tmp/m" }),
    /work-system-vectorcraft[/\\]0\.26\.0$/,
  );
});
