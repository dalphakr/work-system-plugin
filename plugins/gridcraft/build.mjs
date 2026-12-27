import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { buildCraftPlugin } from "@work-system/craft-plugin-kit/build";

// Google Fonts ofl/gothica1 at 3ab2d94b73baca0964033f6bcb0346fdba01a374.
// Static Latin instances from @fontsource-variable/{geist,geist-mono} 5.3.0.
// Only Sheet's interface uses these faces. Document fonts are independent.
for (const [path, sha256] of Object.entries({
  "fonts/Geist-Regular.ttf":
    "54a0bb58f34f8c1a423ea2079816ac9bcc145ab1a5721a39c59c0cd4d9448a0d",
  "fonts/Geist-Medium.ttf":
    "3aebc245ea49bd6dd1ab5487e47c4dc90d5c54a143cbbbd11aaae741e274af4b",
  "fonts/GeistMono-Regular.ttf":
    "b9b2e2ec9cd7d141bbb05ff2925259f9bf6527e637e84d0985096b66e5d670dc",
  "licenses/Geist-OFL.txt":
    "71609cbb5c78b5870d712eab73a31d76622635c6ed034ab5cee3b9ecbda8685f",
  "licenses/GeistMono-OFL.txt":
    "cc815ed4fc045f0e991abb10395b7932bd028c6a067deb13316d6002105074e6",
  "licenses/Lucide.txt":
    "b495047bd93a9b06913511076f504daba17d5bbeb3e0650f3bb53a4220329c57",
  "fonts/GothicA1-Regular.ttf":
    "211151bea98098c579610ab1114bb1bfe909057207db561f357b896d076c21ac",
  "licenses/GothicA1-OFL.txt":
    "ed95c33f80ccca002e3a360b683c43368f9c5eb024e5b992abb51af3c10b59bc",
})) {
  const bytes = await readFile(new URL(path, import.meta.url));
  if (createHash("sha256").update(bytes).digest("hex") !== sha256)
    throw Error(`Unexpected Sheet asset: ${path}`);
}

// GridCraft's web release (storytold/gridcraft, MIT OR Apache-2.0). Change the
// version and the digest from the release's SHA256SUMS.txt together.
const version = "0.20.0";
process.env.WS_SHEET_FONT_DIR = fileURLToPath(
  new URL("./fonts/", import.meta.url),
);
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
