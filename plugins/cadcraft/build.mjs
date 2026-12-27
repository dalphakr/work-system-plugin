import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { buildCraftPlugin } from "@work-system/craft-plugin-kit/build";

// Static Latin faces from @fontsource-variable/geist and geist-mono 5.3.0.
// These are editor assets only. The drawing continues to use its own fonts.
for (const [path, sha256] of Object.entries({
  "fonts/Geist-Medium.ttf":
    "3aebc245ea49bd6dd1ab5487e47c4dc90d5c54a143cbbbd11aaae741e274af4b",
  "fonts/Geist-Regular.ttf":
    "54a0bb58f34f8c1a423ea2079816ac9bcc145ab1a5721a39c59c0cd4d9448a0d",
  "fonts/GeistMono-Regular.ttf":
    "b9b2e2ec9cd7d141bbb05ff2925259f9bf6527e637e84d0985096b66e5d670dc",
  "fonts/lucide.alpha":
    "9d6bfa68e4c682d45e597c8e793183abb238a3e744d7d71ac98b3b6557f69712",
  "licenses/Geist-OFL.txt":
    "71609cbb5c78b5870d712eab73a31d76622635c6ed034ab5cee3b9ecbda8685f",
  "licenses/GeistMono-OFL.txt":
    "cc815ed4fc045f0e991abb10395b7932bd028c6a067deb13316d6002105074e6",
  "licenses/Lucide.txt":
    "b495047bd93a9b06913511076f504daba17d5bbeb3e0650f3bb53a4220329c57",
})) {
  const data = await readFile(new URL(path, import.meta.url));
  if (createHash("sha256").update(data).digest("hex") !== sha256)
    throw Error(`Unexpected CAD interface asset: ${path}`);
}
process.env.WS_CAD_ASSET_DIR = fileURLToPath(
  new URL("./fonts/", import.meta.url),
);

// CADCraft's web release (storytold/cadcraft, MIT OR Apache-2.0). Change the
// version and the digest from the release's SHA256SUMS.txt together.
const version = "0.22.1";
const { zip } = await buildCraftPlugin({
  root: new URL(".", import.meta.url),
  id: "cadcraft",
  copy: ["plugin.json", "assets", "skills", "templates", "licenses"],
  title: "CAD",
  release: {
    url:
      "https://github.com/storytold/cadcraft/releases/download/v" +
      version +
      "/cadcraft-web-" +
      version +
      ".zip",
    sha256: "822b417c3f4b176cdff55dbd35748d801ac70863cdfaf99ae61c6c3df490267c",
  },
  licenses: {
    "LICENSE-MIT": "cadcraft-LICENSE-MIT.txt",
    "LICENSE-APACHE": "cadcraft-LICENSE-APACHE.txt",
    NOTICE: "cadcraft-NOTICE.txt",
    "ATTRIBUTION.md": "cadcraft-ATTRIBUTION.md",
  },
  pack: process.argv.includes("--pack"),
});
if (zip) console.log(zip);
