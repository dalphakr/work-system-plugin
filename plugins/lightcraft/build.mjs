import { fileURLToPath } from "node:url";
import { buildCraftPlugin } from "@work-system/craft-plugin-kit/build";

// LightCraft's web release (storytold/lightcraft, MIT OR Apache-2.0). Change the
// version and the digest from the release's SHA256SUMS.txt together.
const version = "0.23.0";
// Static Geist Latin faces and Lucide coverage masks for editor chrome only.
process.env.WS_DARKROOM_FONT_DIR = fileURLToPath(
  new URL("./fonts/", import.meta.url),
);
const { zip } = await buildCraftPlugin({
  copy: ["plugin.json", "assets", "skills", "licenses"],
  root: new URL(".", import.meta.url),
  id: "lightcraft",
  title: "Darkroom",
  release: {
    url:
      "https://github.com/storytold/lightcraft/releases/download/v" +
      version +
      "/lightcraft-web-" +
      version +
      ".zip",
    sha256: "faacfa9880e271130ddb2fa7f732a0fa5c9a10ce9cabe1b9aa8b193b4e60ed27",
  },
  // The release's index.html compiles lightcraft_web_bg.wasm and calls start()
  // itself. The screen takes the release's own gzip copy of the same module.
  entry: { glue: "lightcraft_web.js", wasm: "lightcraft_web_bg.wasm.gz" },
  wrapGlue: fileURLToPath(new URL("lightcraft-engine.ts", import.meta.url)),
  // The release loads this font alongside the module. Keep it local in srcdoc.
  transformFiles(files) {
    const font = files.get("lightcraft_zh_hans.otf.gz");
    if (!font) throw new Error("Missing LightCraft font");
    const name = "lightcraft_web.js";
    files.set(
      name,
      Buffer.concat([
        files.get(name),
        Buffer.from(
          `\nexport const fontGzip = "${font.toString("base64")}";\n`,
        ),
      ]),
    );
  },
  // The release's notices. The OFL files cover the fonts built into the module.
  licenses: {
    "LICENSE-MIT": "lightcraft-LICENSE-MIT.txt",
    "LICENSE-APACHE": "lightcraft-LICENSE-APACHE.txt",
    NOTICE: "lightcraft-NOTICE.txt",
    "OFL-Inter.txt": "OFL-Inter.txt",
    "OFL-biz-ud-mincho.txt": "OFL-biz-ud-mincho.txt",
    "OFL-biz-ud-pgothic.txt": "OFL-biz-ud-pgothic.txt",
    "OFL-lxgw-wenkai-lite.txt": "OFL-lxgw-wenkai-lite.txt",
    "OFL-nanum-gothic.txt": "OFL-nanum-gothic.txt",
    "OFL-noto-sans-arabic.txt": "OFL-noto-sans-arabic.txt",
    "OFL-noto-sans-cjk-sc.txt": "OFL-noto-sans-cjk-sc.txt",
    "OFL-noto-sans-devanagari.txt": "OFL-noto-sans-devanagari.txt",
    "OFL-noto-sans-georgian.txt": "OFL-noto-sans-georgian.txt",
    "OFL-noto-sans-hebrew.txt": "OFL-noto-sans-hebrew.txt",
    "OFL-noto-sans-symbols.txt": "OFL-noto-sans-symbols.txt",
    "OFL-noto-sans-symbols-2.txt": "OFL-noto-sans-symbols-2.txt",
    "OFL-noto-sans-thai.txt": "OFL-noto-sans-thai.txt",
    "OFL-shippori-mincho.txt": "OFL-shippori-mincho.txt",
  },
  pack: process.argv.includes("--pack"),
});
if (zip) console.log(zip);
