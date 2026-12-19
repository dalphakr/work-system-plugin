#!/usr/bin/env node
// Runs lightcraft-cli 0.23.0, the LightCraft build the plugin's screens use.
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
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const version = "0.23.0";
const base = `https://github.com/storytold/lightcraft/releases/download/v${version}/`;

/** Release archives of lightcraft-cli, by platform and processor. */
export const releases = {
  "darwin-arm64": {
    asset: `lightcraft-cli-${version}-macos-universal.zip`,
    program: `lightcraft-cli-${version}-macos-universal/lightcraft-cli`,
    sha256: "bfbc70891314a1f6486d23c1e2f0264d3b6b294cd0531041be4097fadc76b0ba",
  },
  "darwin-x64": {
    asset: `lightcraft-cli-${version}-macos-universal.zip`,
    program: `lightcraft-cli-${version}-macos-universal/lightcraft-cli`,
    sha256: "bfbc70891314a1f6486d23c1e2f0264d3b6b294cd0531041be4097fadc76b0ba",
  },
  "linux-x64": {
    asset: `lightcraft-${version}-linux-x86_64.tar.gz`,
    program: `lightcraft-${version}-linux-x86_64/bin/lightcraft-cli`,
    sha256: "228e148d98f8efc39ff762b5266d44aea65a302778018f871b617c5ce017f16b",
  },
  "linux-arm64": {
    asset: `lightcraft-${version}-linux-aarch64.tar.gz`,
    program: `lightcraft-${version}-linux-aarch64/bin/lightcraft-cli`,
    sha256: "16a5f003f32078f1d626a979689ddf0346c09ea2f4ee377228dac57d1f6f65d5",
  },
};

export function releaseFor(platform, arch) {
  const release = releases[`${platform}-${arch}`];
  if (!release)
    throw new Error(
      `lightcraft-cli ${version} has no build for ${platform} ${arch}.`,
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
  return join(root, "work-system-lightcraft", version);
}

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** Checks a downloaded archive against the digest the release published. */
export function verify(bytes, release) {
  if (digest(bytes) !== release.sha256)
    throw new Error(
      `The download of ${release.asset} doesn't match its published SHA-256.`,
    );
}

function unpack(archive, folder, member) {
  const [command, args] = archive.endsWith(".zip")
    ? ["unzip", ["-q", archive, member, "-d", folder]]
    : ["tar", ["-xzf", archive, "-C", folder, member]];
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
  const path = join(folder, "lightcraft-cli");
  const marker = `${path}.sha256`;
  const known = await readFile(marker, "utf8").catch(() => "");
  const cached = await readFile(path).catch(() => undefined);
  if (cached && known.trim() === digest(cached)) return path;

  process.stderr.write(`Downloading ${release.asset}…\n`);
  const response = await fetch(base + release.asset, {
    signal: AbortSignal.timeout(120000),
  });
  if (!response.ok)
    throw new Error(
      `Couldn't download ${release.asset}: HTTP ${response.status}`,
    );
  const bytes = Buffer.from(await response.arrayBuffer());
  verify(bytes, release);
  await mkdir(folder, { recursive: true });
  const work = await mkdtemp(join(folder, "install-"));
  try {
    const archive = join(work, release.asset);
    await writeFile(archive, bytes);
    unpack(archive, work, release.program);
    const unpacked = join(work, release.program);
    await chmod(unpacked, 0o755);
    const binary = await readFile(unpacked);
    const newMarker = join(work, "digest");
    await writeFile(newMarker, `${digest(binary)}\n`);
    await rename(unpacked, path);
    await rename(newMarker, marker);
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
