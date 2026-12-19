#!/usr/bin/env node
// Runs figcraft-cli 0.21.0, the FigCraft build the plugin's screens use.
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

export const version = "0.21.0";
const base = `https://github.com/storytold/figcraft/releases/download/v${version}/`;

/** Release archives of figcraft-cli, by platform and processor. */
export const releases = {
  "darwin-arm64": {
    asset: `figcraft-cli-${version}-macos-universal.zip`,
    program: `figcraft-cli-${version}-macos-universal/figcraft-cli`,
    sha256: "e07575ec28a6d822f2233983c6024c3457c151a453e27b486255443e1289a21f",
  },
  "darwin-x64": {
    asset: `figcraft-cli-${version}-macos-universal.zip`,
    program: `figcraft-cli-${version}-macos-universal/figcraft-cli`,
    sha256: "e07575ec28a6d822f2233983c6024c3457c151a453e27b486255443e1289a21f",
  },
  "linux-x64": {
    asset: `figcraft-${version}-linux-x86_64.tar.gz`,
    program: `figcraft-${version}-linux-x86_64/bin/figcraft-cli`,
    sha256: "89efe1ee3cfdd1db99afe319428045041509a1dec1e64addcdd3e06662e567b7",
  },
  "linux-arm64": {
    asset: `figcraft-${version}-linux-aarch64.tar.gz`,
    program: `figcraft-${version}-linux-aarch64/bin/figcraft-cli`,
    sha256: "f289aa79c0720b2979a54aa8b8886fe1a7b86017c3d3ad086c16c6a6ca5fcd75",
  },
  "freebsd-arm64": {
    asset: `figcraft-${version}-freebsd-aarch64.tar.gz`,
    program: `figcraft-${version}-freebsd-aarch64/bin/figcraft-cli`,
    sha256: "e7068c2cda897cb98413fb624c65d3c1dabaa6acadc7e93b7a2219c12f8aa02b",
  },
  "freebsd-x64": {
    asset: `figcraft-${version}-freebsd-x86_64.tar.gz`,
    program: `figcraft-${version}-freebsd-x86_64/bin/figcraft-cli`,
    sha256: "41e382aa643dab96899cca68bb4aef6ed8f50d1e117fbbbab03445e6a55c7fea",
  },
  "linux-riscv64": {
    asset: `figcraft-${version}-linux-riscv64.tar.gz`,
    program: `figcraft-${version}-linux-riscv64/bin/figcraft-cli`,
    sha256: "65365f19c9bba08de2ea27f471a9c2bd11a9965c587927433ba76497e834b091",
  },
  "win32-x64": {
    asset: `figcraft-${version}-windows-x64-portable.zip`,
    program: `figcraft-${version}-windows-x64-portable/figcraft-cli.exe`,
    sha256: "a0ba90562c0c6da8fed9af85f46ecf089701b22d29655f084de6756af457b109",
  },
  "win32-arm64": {
    asset: `figcraft-${version}-windows-arm64-portable.zip`,
    program: `figcraft-${version}-windows-arm64-portable/figcraft-cli.exe`,
    sha256: "a8750976bcbec70f668fe59d2e666ce3a68b09e589c1ee3d655f72ce1f3afcd9",
  },
};

export function releaseFor(platform, arch) {
  const release = releases[`${platform}-${arch}`];
  if (!release)
    throw new Error(
      `figcraft-cli ${version} has no build for ${platform} ${arch}.`,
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
  return join(root, "work-system-figcraft", version);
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
    process.platform === "win32"
      ? ["tar.exe", ["-xf", archive, "-C", folder]]
      : archive.endsWith(".zip")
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
  const path = join(
    folder,
    process.platform === "win32" ? "figcraft-cli.exe" : "figcraft-cli",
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
  const work = await mkdtemp(join(folder, "figcraft-cli-"));
  try {
    const archive = join(work, release.asset);
    await writeFile(archive, bytes);
    unpack(archive, work);
    const unpacked = join(work, release.program);
    await chmod(unpacked, 0o755);
    const binary = await readFile(unpacked);
    await rename(unpacked, path);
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
