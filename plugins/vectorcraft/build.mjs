import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { buildCraftPlugin, entryOf } from "@work-system/craft-plugin-kit/build";

const version = "0.26.0";
const licenses = {
  "LICENSE-MIT": "vectorcraft-LICENSE-MIT.txt",
  "LICENSE-APACHE": "vectorcraft-LICENSE-APACHE.txt",
  NOTICE: "vectorcraft-NOTICE.txt",
  "ASSETS.md": "vectorcraft-ASSETS.md",
};

const { zip } = await buildCraftPlugin({
  root: new URL(".", import.meta.url),
  id: "vectorcraft",
  title: "Vector",
  release: {
    url: `https://github.com/storytold/vectorcraft/releases/download/v${version}/vectorcraft-web-${version}.zip`,
    sha256: "e02b4f871be322cf8b634d0313b03250b70da66842007a679680e0968c0fbadd",
  },
  licenses,
  copy: ["plugin.json", "skills", "templates", "assets", "README.md", "docs"],
  async transformFiles(files) {
    // The web release has two names for each font, for UI and document text.
    // Keep both paths and the original integrity check, storing each face once.
    const fonts = {};
    const paths = {};
    for (const [path, bytes] of files) {
      if (/^OFL-|^licenses\/|^fonts\/.*\/OFL\.txt$/.test(path))
        licenses[path] = path.replaceAll("/", "-");
      if (!/^fonts\/.*\.ttf$/.test(path)) continue;
      const hash = createHash("sha256").update(bytes).digest("base64");
      paths[path] = hash;
      fonts[hash] ??= gzipSync(bytes, { level: 9 }).toString("base64");
    }
    if (Object.keys(fonts).length !== 8 || Object.keys(paths).length !== 16)
      throw Error("Unexpected VectorCraft font inventory.");
    const { glue } = entryOf(files.get("index.html").toString());
    const source = files.get(glue).toString();
    const call = "arg0.fetch(getStringFromWasm0(arg1, arg2), arg3)";
    if (source.split(call).length !== 2)
      throw Error("Unexpected web font loader.");
    files.set(
      glue,
      Buffer.from(
        'import { font } from "./snippets/local-fonts.js";\n' +
          source.replace(call, "font(getStringFromWasm0(arg1, arg2), arg3)"),
      ),
    );
    const loader = await readFile(
      new URL("./fonts.mjs", import.meta.url),
      "utf8",
    );
    files.set(
      "snippets/local-fonts.js",
      Buffer.from(
        `const paths=${JSON.stringify(paths)}, fonts=${JSON.stringify(fonts)};\n${loader}`,
      ),
    );
  },
  pack: process.argv.includes("--pack"),
});
if (zip) console.log(zip);
