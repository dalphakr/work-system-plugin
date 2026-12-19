#!/usr/bin/env node
// Runs effectcraft-cli 0.26.0, the EffectCraft build the plugin's screens use.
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
const base = `https://github.com/storytold/effectcraft/releases/download/v${version}/`;

/** Release archives of effectcraft-cli, by platform and processor. */
export const releases = {
  "darwin-arm64": {
    asset: `effectcraft-cli-${version}-macos-universal.zip`,
    program: `effectcraft-cli-${version}-macos-universal/effectcraft-cli`,
    sha256: "07bab56824ada3801cefee396beb901b275196fcbe9da80dc967744dc1703a90",
  },
  "darwin-x64": {
    asset: `effectcraft-cli-${version}-macos-universal.zip`,
    program: `effectcraft-cli-${version}-macos-universal/effectcraft-cli`,
    sha256: "07bab56824ada3801cefee396beb901b275196fcbe9da80dc967744dc1703a90",
  },
  "linux-x64": {
    asset: `effectcraft-${version}-linux-x86_64.tar.gz`,
    program: `effectcraft-${version}-linux-x86_64/bin/effectcraft-cli`,
    sha256: "d176035efd5abb0a8b55e387504aa9cf71d00b4fbd562d20f68fadf6fec73757",
  },
  "linux-arm64": {
    asset: `effectcraft-${version}-linux-aarch64.tar.gz`,
    program: `effectcraft-${version}-linux-aarch64/bin/effectcraft-cli`,
    sha256: "4a91cf28ab393173e5fee65db7d83b35ca0bf7ac2fa9d1294217603d12973fce",
  },
  "win32-x64": {
    asset: `effectcraft-${version}-windows-x64-portable.zip`,
    program: `effectcraft-${version}-windows-x64-portable/effectcraft-cli.exe`,
    sha256: "f644a1b66f91051e338f01370fb05932f6115dbfefb197f82d8fa6afa5bea20d",
  },
  "win32-arm64": {
    asset: `effectcraft-${version}-windows-arm64-portable.zip`,
    program: `effectcraft-${version}-windows-arm64-portable/effectcraft-cli.exe`,
    sha256: "16518d05ecd741c55ff09460e1837c660609457135b989b7a4abf98db1e7498c",
  },
  "linux-riscv64": {
    asset: `effectcraft-${version}-linux-riscv64.tar.gz`,
    program: `effectcraft-${version}-linux-riscv64/bin/effectcraft-cli`,
    sha256: "95816a73901e664ce99f5eef8944c1bf89c0587ed38413e9eccd34406adf0e5b",
  },
  "freebsd-x64": {
    asset: `effectcraft-${version}-freebsd-x86_64.tar.gz`,
    program: `effectcraft-${version}-freebsd-x86_64/bin/effectcraft-cli`,
    sha256: "512e22c8d443b82499a720f2f6cff80d151a8c60ce70a6344227fea8a9c5a02c",
  },
  "freebsd-arm64": {
    asset: `effectcraft-${version}-freebsd-aarch64.tar.gz`,
    program: `effectcraft-${version}-freebsd-aarch64/bin/effectcraft-cli`,
    sha256: "81e6aa48fa604fcc3295f40f1e6a239ff9720fd38505dccfb0da46878b355f15",
  },
};

export function releaseFor(platform, arch) {
  const release = releases[`${platform}-${arch}`];
  if (!release)
    throw new Error(
      `effectcraft-cli ${version} has no build for ${platform} ${arch}.`,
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
  return join(root, "work-system-effectcraft", version);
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
    process.platform === "win32" ? "effectcraft-cli.exe" : "effectcraft-cli",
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
  const work = await mkdtemp(join(tmpdir(), "effectcraft-cli-"));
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
