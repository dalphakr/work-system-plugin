#!/usr/bin/env node
// Runs filmcraft-cli 0.21.1, the FilmCraft build the plugin's screens use.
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

export const version = "0.21.1";
const base = `https://github.com/storytold/filmcraft/releases/download/v${version}/`;

/** Release archives of filmcraft-cli, by platform and processor. */
export const releases = {
  "darwin-arm64": {
    asset: `filmcraft-cli-${version}-macos-universal.zip`,
    program: `filmcraft-cli-${version}-macos-universal/filmcraft-cli`,
    sha256: "97580c16a9ec5f45ca2748fd5d59d689317f947a4776b17a7e236401db877b75",
  },
  "darwin-x64": {
    asset: `filmcraft-cli-${version}-macos-universal.zip`,
    program: `filmcraft-cli-${version}-macos-universal/filmcraft-cli`,
    sha256: "97580c16a9ec5f45ca2748fd5d59d689317f947a4776b17a7e236401db877b75",
  },
  "linux-x64": {
    asset: `filmcraft-${version}-linux-x86_64.tar.gz`,
    program: `filmcraft-${version}-linux-x86_64/bin/filmcraft-cli`,
    sha256: "899e882e0b09ecbb7f3903b3babc61e774fb9c517074e3f0c47afb1b91b9a172",
  },
  "linux-arm64": {
    asset: `filmcraft-${version}-linux-aarch64.tar.gz`,
    program: `filmcraft-${version}-linux-aarch64/bin/filmcraft-cli`,
    sha256: "1d4904136260dc566dc7335a7d7f2c101ba52f455aca1e43f45c2651dc296432",
  },
  "linux-riscv64": {
    asset: `filmcraft-${version}-linux-riscv64.tar.gz`,
    program: `filmcraft-${version}-linux-riscv64/bin/filmcraft-cli`,
    sha256: "274b41206110d7a689b3090a9d12cc8aca603398a42bd0682577fdfae29ae4b8",
  },
  "freebsd-x64": {
    asset: `filmcraft-${version}-freebsd-x86_64.tar.gz`,
    program: `filmcraft-${version}-freebsd-x86_64/bin/filmcraft-cli`,
    sha256: "6ac4fa483ecac3f59e13db4a0ff07b0b1b9c7f9fe87299b54ee8d4d5c46ff81f",
  },
  "freebsd-arm64": {
    asset: `filmcraft-${version}-freebsd-aarch64.tar.gz`,
    program: `filmcraft-${version}-freebsd-aarch64/bin/filmcraft-cli`,
    sha256: "c3d8954dd41357feab5ec0c2762364dcafdf6f8c45bbab72e25c40f0e1b4862b",
  },
  "win32-x64": {
    asset: `filmcraft-${version}-windows-x64-portable.zip`,
    program: `filmcraft-${version}-windows-x64-portable/filmcraft-cli.exe`,
    sha256: "f30e9b77f48a443ad7a226b2a61e7eae12cb72a7cfa242213a768f46f6a14890",
  },
  "win32-arm64": {
    asset: `filmcraft-${version}-windows-arm64-portable.zip`,
    program: `filmcraft-${version}-windows-arm64-portable/filmcraft-cli.exe`,
    sha256: "2b9a8466bf4b1710b3a3729a2426036050f550fac41f2a0481790a37a314484d",
  },
};

export function releaseFor(platform, arch) {
  const release = releases[`${platform}-${arch}`];
  if (!release)
    throw new Error(
      `filmcraft-cli ${version} has no build for ${platform} ${arch}.`,
    );
  return release;
}

export function cacheFolder(
  platform = process.platform,
  env = process.env,
  home = homedir(),
) {
  const root =
    (platform === "win32" && env.LOCALAPPDATA) ||
    env.XDG_CACHE_HOME ||
    (platform === "darwin"
      ? join(home, "Library", "Caches")
      : join(home, ".cache"));
  return join(root, "work-system-filmcraft", version);
}

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** Checks a downloaded archive against the digest the release published. */
export function verify(bytes, release) {
  if (digest(bytes) !== release.sha256)
    throw new Error(
      `The download of ${release.asset} doesn't match its published SHA-256.`,
    );
}

function unpack(archive, folder, program) {
  const [command, args] =
    process.platform === "darwin"
      ? ["unzip", ["-q", archive, program, "-d", folder]]
      : ["tar", ["-xf", archive, "-C", folder, program]];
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
    process.platform === "win32" ? "filmcraft-cli.exe" : "filmcraft-cli",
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
  const work = await mkdtemp(join(folder, "extract-"));
  try {
    const archive = join(work, release.asset);
    await writeFile(archive, bytes);
    unpack(archive, work, release.program);
    const unpacked = join(work, release.program);
    await chmod(unpacked, 0o755);
    const binary = await readFile(unpacked);
    // Extract beside the final path so concurrent launches never see a
    // partially copied program, including on an external cache volume.
    await writeFile(
      join(work, "checksum"),
      `${release.sha256} ${digest(binary)}\n`,
    );
    await rename(unpacked, path);
    await rename(join(work, "checksum"), marker);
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
