import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Use a separate pinned checkout, never modify the developer's application.
const root = fileURLToPath(new URL("../", import.meta.url));
const checkout = resolve(root, ".work-system");
const revision = "afc9b416d74ead52df4f8e80c2d86d0e42d2e4c9";
const patch = resolve(root, "scripts/file-list.patch");
const stamp = resolve(checkout, ".plugins-version");
const version =
  revision +
  " " +
  createHash("sha256").update(readFileSync(patch)).digest("hex");
function run(tool, args, cwd = checkout) {
  execFileSync(tool, args, { cwd, stdio: "inherit" });
}
if (!existsSync(checkout)) {
  run("git", ["init", "--quiet", checkout], root);
  run("git", [
    "fetch",
    "--depth=1",
    "https://github.com/dalphakr/work-system.git",
    revision,
  ]);
  run("git", [
    "checkout",
    "FETCH_HEAD",
    "--",
    "packages",
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "patches",
    "tsconfig.base.json",
  ]);
  run("git", ["apply", patch]);
  writeFileSync(stamp, version);
}
if (!existsSync(stamp) || readFileSync(stamp, "utf8") !== version)
  throw new Error(
    "Unexpected .work-system checkout. Move it aside before running setup again.",
  );
run("pnpm", ["install", "--frozen-lockfile", "--ignore-scripts"]);
const packages = resolve(root, "packages");
if (!lstatSync(packages, { throwIfNoEntry: false }))
  symlinkSync(".work-system/packages", packages, "dir");
if (realpathSync(packages) !== realpathSync(resolve(checkout, "packages")))
  throw Error("Unexpected packages directory.");
run("pnpm", ["install", "--frozen-lockfile"], root);
