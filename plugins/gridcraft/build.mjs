import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { buildCraftPlugin } from "@work-system/craft-plugin-kit/build";

// Google Fonts ofl/gothica1 at 3ab2d94b73baca0964033f6bcb0346fdba01a374.
// Only the plugin guest includes these font bytes. The engine is built from the pinned source and engine.patch.
for (const [path, sha256] of Object.entries({
  "fonts/GothicA1-Regular.ttf":
    "211151bea98098c579610ab1114bb1bfe909057207db561f357b896d076c21ac",
  "licenses/GothicA1-OFL.txt":
    "ed95c33f80ccca002e3a360b683c43368f9c5eb024e5b992abb51af3c10b59bc",
})) {
  const bytes = await readFile(new URL(path, import.meta.url));
  if (createHash("sha256").update(bytes).digest("hex") !== sha256)
    throw Error(`Unexpected GridCraft PDF font asset: ${path}`);
}

// GridCraft's web release (storytold/gridcraft, MIT OR Apache-2.0). Change the
// version and the digest from the release's SHA256SUMS.txt together.
const version = "0.20.0";
const { zip } = await buildCraftPlugin({
  root: new URL(".", import.meta.url),
  id: "gridcraft",
  title: "Sheet",
  release: {
    url:
      "https://github.com/storytold/gridcraft/releases/download/v" +
      version +
      "/gridcraft-web-" +
      version +
      ".zip",
    sha256: "0ae1cc078775c692fcdb1f034367024d56f41cd143d9e47086f1b63796f07e4e",
  },
  copy: [
    "plugin.json",
    "templates",
    "assets",
    "skills",
    "README.md",
    "licenses",
    "docs",
  ],
  // Only redirect the pinned engine's storage import. The opaque guest has
  // no localStorage. Its settings are supplied before WebAssembly starts.
  transformFiles(files) {
    const glue = [...files.keys()].find((name) =>
      /^gridcraft-web-[a-f0-9]+\.js$/.test(name),
    );
    const code = files.get(glue)?.toString("utf8");
    const binding = "const ret = arg0.localStorage;";
    if (code?.split(binding).length !== 2)
      throw new Error("Unexpected GridCraft preference binding.");
    files.set(
      glue,
      Buffer.from(
        code.replace(binding, "const ret = arg0.gridcraftPreferences;"),
      ),
    );
  },
  licenses: {
    "LICENSE-MIT": "gridcraft-LICENSE-MIT.txt",
    "LICENSE-APACHE": "gridcraft-LICENSE-APACHE.txt",
    NOTICE: "gridcraft-NOTICE.txt",
    "ATTRIBUTION.md": "gridcraft-ATTRIBUTION.md",
  },
  pack: process.argv.includes("--pack"),
});
if (zip) console.log(zip);
