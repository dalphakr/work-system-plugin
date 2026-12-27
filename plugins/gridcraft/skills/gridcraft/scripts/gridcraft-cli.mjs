#!/usr/bin/env node
// Runs gridcraft-cli 0.20.0, the GridCraft build the plugin's screens use.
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

export const version = "0.20.0";
const base = `https://github.com/storytold/gridcraft/releases/download/v${version}/`;

/** Release archives of gridcraft-cli, by platform and processor. */
export const releases = {
  "darwin-arm64": {
    asset: `gridcraft-cli-${version}-macos-universal.zip`,
    program: `gridcraft-cli-${version}-macos-universal/gridcraft-cli`,
    sha256: "bc35bdc767ee4e058688d4c96b70946163bfb2ed5aea009af6d9521d2b14f9cd",
  },
  "darwin-x64": {
    asset: `gridcraft-cli-${version}-macos-universal.zip`,
    program: `gridcraft-cli-${version}-macos-universal/gridcraft-cli`,
    sha256: "bc35bdc767ee4e058688d4c96b70946163bfb2ed5aea009af6d9521d2b14f9cd",
  },
  "linux-x64": {
    asset: `gridcraft-${version}-linux-x86_64.tar.gz`,
    program: `gridcraft-${version}-linux-x86_64/bin/gridcraft-cli`,
    sha256: "c990bb81168d50382ac5194b09cb93db4cd37a21ccd517c190f5557f57233165",
  },
  "linux-arm64": {
    asset: `gridcraft-${version}-linux-aarch64.tar.gz`,
    program: `gridcraft-${version}-linux-aarch64/bin/gridcraft-cli`,
    sha256: "34afda8d11522185d13c54e2ca9d6d7d28d54be5c1e1894ab90fd928c36bcf53",
  },
};

export function releaseFor(platform, arch) {
  const release = releases[`${platform}-${arch}`];
  if (!release)
    throw new Error(
      `gridcraft-cli ${version} has no build for ${platform} ${arch}.`,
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
  return join(root, "work-system-gridcraft", version);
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
  const path = join(folder, "gridcraft-cli");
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
  const work = await mkdtemp(join(tmpdir(), "gridcraft-cli-"));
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
