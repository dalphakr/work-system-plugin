import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { buildCraftPlugin } from "@work-system/craft-plugin-kit/build";
import fonts from "./licenses/document-fonts.json" with { type: "json" };
import { version } from "./skills/deckcraft/scripts/deckcraft-cli.mjs";

for (const [path, digest] of Object.entries(fonts.sha256)) {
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
