import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { buildCraftPlugin } from "@work-system/craft-plugin-kit/build";

import fonts from "./licenses/document-fonts.json" with { type: "json" };

// Static Latin instances of @fontsource-variable/geist and geist-mono 5.3.0.
// These are embedded only into egui's interface font registry.
process.env.WS_DESIGN_FONT_DIR = fileURLToPath(
  new URL("./fonts/", import.meta.url),
);
for (const [path, digest] of Object.entries({
  ...fonts.sha256,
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
})) {
  const bytes = await readFile(new URL(path, import.meta.url));
  if (createHash("sha256").update(bytes).digest("hex") !== digest)
    throw Error(`Unexpected FigCraft font: ${path}`);
}

const licenses = {
  "LICENSE-MIT": "figcraft-LICENSE-MIT.txt",
  "LICENSE-APACHE": "figcraft-LICENSE-APACHE.txt",
  NOTICE: "figcraft-NOTICE.txt",
};
const { zip } = await buildCraftPlugin({
  root: new URL(".", import.meta.url),
  id: "figcraft",
  title: "Design",
  release: {
    url: "https://github.com/storytold/figcraft/releases/download/v0.21.0/figcraft-web-0.21.0.zip",
    sha256: "d67f3efca648206a0c986edb2a23f1fecb8cab4ec7539682abadf1acdad20be9",
  },
  // The release's index.html uses a gzip stream and separate content hashes.
  entry: {
    glue: "figcraft-web-46858eec654a3805.js",
    wasm: "figcraft-web-7c2672a1fabf0e32_bg.wasm.bin",
  },
  transformFiles(files) {
    // Opaque guest frames cannot access localStorage. Adapt only the
    // verified glue binding. The app's own preference codecs keep running.
    const js = "figcraft-web-46858eec654a3805.js";
    const glue = files.get(js).toString("utf8");
    const binding = "const ret = getObject(arg0).localStorage;";
    if (glue.split(binding).length !== 2)
      throw new Error("Unexpected FigCraft storage binding.");
    files.set(
      js,
      Buffer.from(
        glue.replace(
          binding,
          `const kept = new Set(["figcraft.shortcuts","figcraft.followSpotlight","figcraft.timerMusic","figcraft.stickerRecents"]);
    const ret = globalThis.workSystemCraft?.preferences && {
      getItem(key){return kept.has(key)?globalThis.workSystemCraft.preferences.getItem(key):null},
      setItem(key,value){if(kept.has(key))globalThis.workSystemCraft.preferences.setItem(key,value)},
      removeItem(key){if(kept.has(key))globalThis.workSystemCraft.preferences.removeItem(key)}
    };`,
        ),
      ),
    );
    for (const [name, digest] of Object.entries(fonts.notices)) {
      const notice = files.get(name);
      if (
        !notice ||
        createHash("sha256").update(notice).digest("hex") !== digest
      )
        throw Error(`Missing or changed font notice: ${name}`);
    }
    for (const name of files.keys())
      if (/^OFL-[\w-]+\.txt$/.test(name)) licenses[name] = name;
  },
  licenses,
  copy: [
    "plugin.json",
    "assets",
    "template",
    "licenses",
    "skills",
    "README.md",
    "docs",
  ],
  pack: process.argv.includes("--pack"),
});
if (zip) console.log(zip);
