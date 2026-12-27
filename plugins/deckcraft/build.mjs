import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { buildCraftPlugin } from "@work-system/craft-plugin-kit/build";
import fonts from "./licenses/document-fonts.json" with { type: "json" };
import { version } from "./skills/deckcraft/scripts/deckcraft-cli.mjs";

// Static Latin instances from @fontsource-variable/geist 5.3.0 for the
// editor chrome only. Neither is registered with the slide renderer.
process.env.WS_SLIDES_FONT_DIR = fileURLToPath(
  new URL("./fonts/", import.meta.url),
);
for (const [path, digest] of Object.entries({
  ...fonts.sha256,
  "fonts/Geist-Regular.ttf":
    "54a0bb58f34f8c1a423ea2079816ac9bcc145ab1a5721a39c59c0cd4d9448a0d",
  "fonts/Geist-Medium.ttf":
    "3aebc245ea49bd6dd1ab5487e47c4dc90d5c54a143cbbbd11aaae741e274af4b",
  "licenses/Geist-OFL.txt":
    "71609cbb5c78b5870d712eab73a31d76622635c6ed034ab5cee3b9ecbda8685f",
  "licenses/Lucide.txt":
    "b495047bd93a9b06913511076f504daba17d5bbeb3e0650f3bb53a4220329c57",
})) {
  const bytes = await readFile(new URL(path, import.meta.url));
  if (createHash("sha256").update(bytes).digest("hex") !== digest)
    throw new Error(`Unexpected digest for ${path}`);
}

// Tagged source supplies ATTRIBUTION.md and the ICC notice absent from the web zip.
const { zip } = await buildCraftPlugin({
  root: new URL(".", import.meta.url),
  id: "deckcraft",
  title: "Slides",
  release: {
    url: `https://github.com/storytold/deckcraft/releases/download/v${version}/deckcraft-web-${version}.zip`,
    sha256: "43df09982a8472b7abf3519b9018c049f3b5024e77f7983ed7fd9644860e0551",
  },
  copy: ["plugin.json", "assets", "skills", "licenses", "templates"],
  licenses: {
    "LICENSE-MIT": "deckcraft-LICENSE-MIT.txt",
    "LICENSE-APACHE": "deckcraft-LICENSE-APACHE.txt",
    NOTICE: "deckcraft-NOTICE.txt",
  },
  pack: process.argv.includes("--pack"),
});
if (zip) console.log(zip);
