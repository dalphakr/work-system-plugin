#!/usr/bin/env node
// Runs wordcraft-cli 0.21.0, the WordCraft build the plugin's screens use.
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

export const version = "0.21.0";
const base = `https://github.com/storytold/wordcraft/releases/download/v${version}/`;

/** Release archives of wordcraft-cli, by platform and processor. */
export const releases = {
  "darwin-arm64": {
    asset: `wordcraft-cli-${version}-macos-universal.zip`,
    program: `wordcraft-cli-${version}-macos-universal/wordcraft-cli`,
    sha256: "10affbdc798ba17bd5d136422ac94d460fe006fa738412f2d0fcc76b387dcfd0",
  },
  "darwin-x64": {
    asset: `wordcraft-cli-${version}-macos-universal.zip`,
    program: `wordcraft-cli-${version}-macos-universal/wordcraft-cli`,
    sha256: "10affbdc798ba17bd5d136422ac94d460fe006fa738412f2d0fcc76b387dcfd0",
  },
  "linux-x64": {
    asset: `wordcraft-${version}-linux-x86_64.tar.gz`,
    program: `wordcraft-${version}-linux-x86_64/bin/wordcraft-cli`,
    sha256: "c2528a92a18eed37bd19439323cf86fb67d05088b5c9ef925a5105c2e9b5dde7",
  },
  "linux-arm64": {
    asset: `wordcraft-${version}-linux-aarch64.tar.gz`,
    program: `wordcraft-${version}-linux-aarch64/bin/wordcraft-cli`,
    sha256: "ccc5fe7b0b705c13dd7ab136f16a62689f58a7abbd85f3f98da9735488b3b0be",
  },
};

export function releaseFor(platform, arch) {
  const release = releases[`${platform}-${arch}`];
  if (!release)
    throw new Error(
      `wordcraft-cli ${version} has no build for ${platform} ${arch}.`,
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
  return join(root, "work-system-wordcraft", version);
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
  const path = join(folder, "wordcraft-cli");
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
  const work = await mkdtemp(join(tmpdir(), "wordcraft-cli-"));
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
