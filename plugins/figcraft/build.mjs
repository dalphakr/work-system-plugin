import { buildCraftPlugin } from "@work-system/craft-plugin-kit/build";

const licenses = {
  "LICENSE-MIT": "figcraft-LICENSE-MIT.txt",
  "LICENSE-APACHE": "figcraft-LICENSE-APACHE.txt",
  NOTICE: "figcraft-NOTICE.txt",
};
const { zip } = await buildCraftPlugin({
  root: new URL(".", import.meta.url),
  id: "figcraft",
  title: "FigCraft",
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
    for (const name of files.keys())
      if (/^OFL-[\w-]+\.txt$/.test(name)) licenses[name] = name;
  },
  licenses,
  copy: ["plugin.json", "assets", "licenses", "skills", "README.md"],
  pack: process.argv.includes("--pack"),
});
if (zip) console.log(zip);
