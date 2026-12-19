#!/usr/bin/env node
// Runs vectorcraft-cli 0.26.0, the VectorCraft build the plugin's screens use.
// The first run downloads the release for this machine, checks its SHA-256
// and keeps the program in the user's cache folder.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const version = "0.26.0";
const base = `https://github.com/storytold/vectorcraft/releases/download/v${version}/`;

/** Release archives of vectorcraft-cli, by platform and processor. */
export const releases = {
  "darwin-arm64": {
    asset: "vectorcraft-cli-0.26.0-macos-universal.zip",
    program: "vectorcraft-cli-0.26.0-macos-universal/vectorcraft-cli",
    sha256: "10a773d0fe76f002b8636823c1a4b1018235e650273530e0c2fe3c782de72b0e",
  },
  "darwin-x64": {
    asset: "vectorcraft-cli-0.26.0-macos-universal.zip",
    program: "vectorcraft-cli-0.26.0-macos-universal/vectorcraft-cli",
    sha256: "10a773d0fe76f002b8636823c1a4b1018235e650273530e0c2fe3c782de72b0e",
  },
  "linux-x64": {
    asset: "vectorcraft-0.26.0-linux-x86_64.tar.gz",
    program: "vectorcraft-0.26.0-linux-x86_64/bin/vectorcraft-cli",
    sha256: "46af105429dbf799e1150123ed19e40c546ecfe2a77a9b790a29b7438ce48691",
  },
  "linux-arm64": {
    asset: "vectorcraft-0.26.0-linux-aarch64.tar.gz",
    program: "vectorcraft-0.26.0-linux-aarch64/bin/vectorcraft-cli",
    sha256: "1fe0ce226ff060a694762975246077a7e8f7aa31dd84241a8fd81adcc60417bc",
  },
  "linux-riscv64": {
    asset: "vectorcraft-0.26.0-linux-riscv64.tar.gz",
    program: "vectorcraft-0.26.0-linux-riscv64/bin/vectorcraft-cli",
    sha256: "84dda2b1ea502ee85826c430381ecab5ca88b009ac15eb5444dcfbba42f83fd4",
  },
  "freebsd-x64": {
    asset: "vectorcraft-0.26.0-freebsd-x86_64.tar.gz",
    program: "vectorcraft-0.26.0-freebsd-x86_64/bin/vectorcraft-cli",
    sha256: "2dacc6e1a672acc3fa52b1a2e2052d8edc0241d6a8e1227681a24f42aa77e6f6",
  },
  "freebsd-arm64": {
    asset: "vectorcraft-0.26.0-freebsd-aarch64.tar.gz",
    program: "vectorcraft-0.26.0-freebsd-aarch64/bin/vectorcraft-cli",
    sha256: "dddc1a3a6bf1155d82a0131b38ec6aa4fcf547ea1e6cd502c50178c67e9eb2f6",
  },
  "win32-x64": {
    asset: "vectorcraft-0.26.0-windows-x64-portable.zip",
    program: "vectorcraft-0.26.0-windows-x64-portable/vectorcraft-cli.exe",
    sha256: "ec1311ff6348cc181fab9789f03f8b9efcce1495ff723554d8baf63d7285d764",
  },
  "win32-arm64": {
    asset: "vectorcraft-0.26.0-windows-arm64-portable.zip",
    program: "vectorcraft-0.26.0-windows-arm64-portable/vectorcraft-cli.exe",
    sha256: "a2cbd6f18760bc447e7f05bdb9f90a28220973051c54a731999ee9c685150a01",
  },
};

export function releaseFor(platform, arch) {
  const release = releases[`${platform}-${arch}`];
  if (!release)
    throw new Error(
      `vectorcraft-cli ${version} has no build for ${platform} ${arch}.`,
    );
  return release;
}

export function cacheFolder(
  platform = process.platform,
  env = process.env,
  home = homedir(),
) {
  const root =
    env.XDG_CACHE_HOME ||
    (platform === "darwin"
      ? join(home, "Library", "Caches")
      : join(home, ".cache"));
  return join(root, "work-system-vectorcraft", version);
}

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** Checks a downloaded archive against the digest the release published. */
export function verify(bytes, release) {
  if (digest(bytes) !== release.sha256)
    throw new Error(
      `The download of ${release.asset} doesn't match its published SHA-256.`,
    );
}

function unpack(archive, folder) {
  const [command, args] =
    process.platform !== "win32" && archive.endsWith(".zip")
      ? ["unzip", ["-q", "-o", archive, "-d", folder]]
      : ["tar", ["-xf", archive, "-C", folder]];
  const result = spawnSync(command, args, {
    stdio: ["ignore", "ignore", "inherit"],
  });
  if (result.status !== 0)
    throw new Error(`Couldn't unpack ${archive} with ${command}.`);
}

/** The cached program, downloaded and checked on first use. */
export async function program() {
  const release = releaseFor(process.platform, process.arch);
  const folder = cacheFolder();
  const path = join(
    folder,
    process.platform === "win32" ? "vectorcraft-cli.exe" : "vectorcraft-cli",
  );
  const marker = `${path}.sha256`;
  const known = await readFile(marker, "utf8").catch(() => "");
  const cached = await readFile(path).catch(() => undefined);
  if (cached && known.trim() === digest(cached)) return path;

  process.stderr.write(`Downloading ${release.asset}…\n`);
  const response = await fetch(base + release.asset);
  if (!response.ok)
    throw new Error(
      `Couldn't download ${release.asset}: HTTP ${response.status}`,
    );
  const bytes = Buffer.from(await response.arrayBuffer());
  verify(bytes, release);
  await mkdir(folder, { recursive: true });
  const work = await mkdtemp(join(tmpdir(), "vectorcraft-cli-"));
  try {
    const archive = join(work, release.asset);
    await writeFile(archive, bytes);
    unpack(archive, work);
    const unpacked = join(work, release.program);
    await chmod(unpacked, 0o755);
    const binary = await readFile(unpacked);
    await rename(unpacked, path).catch(async () => {
      await writeFile(path, binary, { mode: 0o755 });
    });
    await writeFile(marker, `${digest(binary)}\n`);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
  return path;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const result = spawnSync(await program(), process.argv.slice(2), {
      stdio: "inherit",
    });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 128 + 1;
  } catch (error) {
    process.stderr.write(
      `error: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}
