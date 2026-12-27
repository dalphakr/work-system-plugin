#!/usr/bin/env node
// Runs pdfcraft-cli 0.23.2, the PdfCraft build the plugin's screens use.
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

export const version = "0.23.2";
const base = `https://github.com/storytold/pdfcraft/releases/download/v${version}/`;

/** Release archives of pdfcraft-cli, by platform and processor. */
export const releases = {
  "darwin-arm64": {
    asset: `pdfcraft-cli-${version}-macos-universal.zip`,
    program: `pdfcraft-cli-${version}-macos-universal/pdfcraft-cli`,
    sha256: "f071830bfe1db6511787296131abba08a6ba450a1871da2c10fe7b6377141bf4",
  },
  "darwin-x64": {
    asset: `pdfcraft-cli-${version}-macos-universal.zip`,
    program: `pdfcraft-cli-${version}-macos-universal/pdfcraft-cli`,
    sha256: "f071830bfe1db6511787296131abba08a6ba450a1871da2c10fe7b6377141bf4",
  },
  "linux-x64": {
    asset: `pdfcraft-cli-${version}-linux-x86_64.tar.gz`,
    program: `pdfcraft-cli-${version}-linux-x86_64/pdfcraft-cli`,
    sha256: "39a39bffa0509b3579639c6588024a7bc3b5e749d7701a41ec41ddcc95b7e4d1",
  },
  "linux-arm64": {
    asset: `pdfcraft-cli-${version}-linux-aarch64.tar.gz`,
    program: `pdfcraft-cli-${version}-linux-aarch64/pdfcraft-cli`,
    sha256: "ded1d375cf279804524f76d2f1b5f5efd9303d5829231a01e54e5e57517d6ed6",
  },
};

export function releaseFor(platform, arch) {
  const release = releases[`${platform}-${arch}`];
  if (!release)
    throw new Error(
      `pdfcraft-cli ${version} has no build for ${platform} ${arch}.`,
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
  return join(root, "work-system-pdfcraft", version);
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
  const [command, args] = archive.endsWith(".zip")
    ? ["unzip", ["-q", "-o", archive, "-d", folder]]
    : ["tar", ["-xzf", archive, "-C", folder]];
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
  const path = join(folder, "pdfcraft-cli");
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
  const work = await mkdtemp(join(tmpdir(), "pdfcraft-cli-"));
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
