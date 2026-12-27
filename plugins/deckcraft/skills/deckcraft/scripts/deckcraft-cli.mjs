#!/usr/bin/env node
// Runs deckcraft-cli 0.20.0, the DeckCraft build the plugin's screens use.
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

export const version = "0.20.0";
const base = `https://github.com/storytold/deckcraft/releases/download/v${version}/`;

/** Release archives of deckcraft-cli, by platform and processor. */
export const releases = {
  "darwin-arm64": {
    asset: "deckcraft-cli-0.20.0-macos-universal.zip",
    program: "deckcraft-cli-0.20.0-macos-universal/deckcraft-cli",
    sha256: "bf4bbf5e44cc6f764c6ef8b6c1aad1479e7ea10871177b0aee752aeeec567dc0",
  },
  "darwin-x64": {
    asset: "deckcraft-cli-0.20.0-macos-universal.zip",
    program: "deckcraft-cli-0.20.0-macos-universal/deckcraft-cli",
    sha256: "bf4bbf5e44cc6f764c6ef8b6c1aad1479e7ea10871177b0aee752aeeec567dc0",
  },
  "linux-arm64": {
    asset: "deckcraft-0.20.0-linux-aarch64.tar.gz",
    program: "deckcraft-0.20.0-linux-aarch64/bin/deckcraft-cli",
    sha256: "f0a66c96490484d99cdcd1c2079ee378551e45171f12e1e54beb3b8387b8fea4",
  },
  "linux-x64": {
    asset: "deckcraft-0.20.0-linux-x86_64.tar.gz",
    program: "deckcraft-0.20.0-linux-x86_64/bin/deckcraft-cli",
    sha256: "3ba276cb994b598aa20dfc3d32aaa39a025deeac59aeaba2c55c120b07d920c8",
  },
  "linux-riscv64": {
    asset: "deckcraft-0.20.0-linux-riscv64.tar.gz",
    program: "deckcraft-0.20.0-linux-riscv64/bin/deckcraft-cli",
    sha256: "4aacb7b0c2fb03f51a861dc67a9a770c0a4634679136c2e8a07b461f58cde288",
  },
  "freebsd-arm64": {
    asset: "deckcraft-0.20.0-freebsd-aarch64.tar.gz",
    program: "deckcraft-0.20.0-freebsd-aarch64/bin/deckcraft-cli",
    sha256: "5ad6d0a5b222decb9ffb770ae4b53564490325eed8c8dc7807536765aad15b60",
  },
  "freebsd-x64": {
    asset: "deckcraft-0.20.0-freebsd-x86_64.tar.gz",
    program: "deckcraft-0.20.0-freebsd-x86_64/bin/deckcraft-cli",
    sha256: "1e5bc7dd973f71e6637748aab24b1ec02ec6c411c8a3bb0d31e3b3dd069ad929",
  },
  "win32-arm64": {
    asset: "deckcraft-0.20.0-windows-arm64-portable.zip",
    program: "deckcraft-0.20.0-windows-arm64-portable/deckcraft-cli.exe",
    sha256: "a4f4c7eeb41f7ea4262458579832d9f480efdaf8f53e1b30f8f2f3fd73411479",
  },
  "win32-x64": {
    asset: "deckcraft-0.20.0-windows-x64-portable.zip",
    program: "deckcraft-0.20.0-windows-x64-portable/deckcraft-cli.exe",
    sha256: "742230a2cc80460cac8346d91454e80bdde6b3d722055a517cf61ab8aa9e14b5",
  },
};

export function releaseFor(platform, arch) {
  const release = releases[`${platform}-${arch}`];
  if (!release)
    throw new Error(
      `deckcraft-cli ${version} has no build for ${platform} ${arch}.`,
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
  return join(root, "work-system-deckcraft", version);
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
    archive.endsWith(".zip") && process.platform !== "win32"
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
    process.platform === "win32" ? "deckcraft-cli.exe" : "deckcraft-cli",
  );
  const marker = `${path}.sha256`;
  const known = await readFile(marker, "utf8").catch(() => "");
  const cached = await readFile(path).catch(() => undefined);
  if (cached && known.trim() === `${release.sha256} ${digest(cached)}`)
    return path;

  process.stderr.write(`Downloading ${release.asset}…\n`);
  const response = await fetch(base + release.asset);
  if (!response.ok)
    throw new Error(
      `Couldn't download ${release.asset}: HTTP ${response.status}`,
    );
  const bytes = Buffer.from(await response.arrayBuffer());
  verify(bytes, release);
  await mkdir(folder, { recursive: true });
  const work = await mkdtemp(join(folder, "unpack-"));
  try {
    const archive = join(work, release.asset);
    await writeFile(archive, bytes);
    unpack(archive, work);
    const unpacked = join(work, release.program);
    await chmod(unpacked, 0o755);
    const binary = await readFile(unpacked);
    await rename(unpacked, path);
    await writeFile(marker, `${release.sha256} ${digest(binary)}\n`);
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
