import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { buildCraftPlugin } from "@work-system/craft-plugin-kit/build";
import { version } from "./skills/filmcraft/scripts/filmcraft-cli.mjs";

const entry = { glue: "filmcraft_web.js", wasm: "filmcraft_web_bg.wasm" };
const licenses = {
  "LICENSE-MIT": "filmcraft-LICENSE-MIT.txt",
  "LICENSE-APACHE": "filmcraft-LICENSE-APACHE.txt",
  NOTICE: "filmcraft-NOTICE.txt",
};

const { zip } = await buildCraftPlugin({
  root: new URL(".", import.meta.url),
  id: "filmcraft",
  title: "FilmCraft",
  release: {
    url: `https://github.com/storytold/filmcraft/releases/download/v${version}/filmcraft-web-${version}.zip`,
    sha256: "76ac2218397c3a1452dd3b9c7f434be1040820e9d4eff0d6c25f272276200854",
  },
  entry,
  licenses,
  wrapGlue: fileURLToPath(new URL("./web.mjs", import.meta.url)),
  async transformFiles(files) {
    for (const name of files.keys()) {
      if (/^OFL-.*\.txt$/.test(name)) licenses[name] = name;
    }
    // The worklet normally loads relative to the web page. Embed that exact
    // release asset at its one call site so a srcdoc never requests a URL.
    const worklet = files.get("audio-worklet.js");
    const glue = files.get(entry.glue)?.toString("utf8");
    const call = "arg0.addModule(getStringFromWasm0(arg1, arg2))";
    if (!worklet || !glue || glue.split(call).length !== 2)
      throw new Error("Unexpected FilmCraft audio loader.");
    const url = `data:text/javascript;base64,${worklet.toString("base64")}`;
    // A sandboxed frame can expose showOpenFilePicker while rejecting the
    // request. Use the file input fallback. Work System handles recovery,
    // so keep the OPFS snapshot and media writer off in page mode.
    const has = "Reflect.has(arg0, arg1)";
    const click = "arg0.click();";
    const readFiles = "const ret = arg0.files;";
    if (
      glue.split(click).length !== 2 ||
      glue.split(has).length !== 2 ||
      glue.split(readFiles).length !== 3
    )
      throw new Error("Unexpected FilmCraft file input bindings.");
    const patched = glue
      .replace(call, `arg0.addModule("${url}")`)
      .replace(
        has,
        `arg1 !== "showOpenFilePicker" && arg1 !== "getDirectory" && ${has}`,
      )
      .replace(click, "void pickMedia(arg0);")
      .replaceAll(readFiles, "const ret = mediaFiles(arg0.files);");
    files.set(
      "snippets/media.js",
      await readFile(new URL("./media.mjs", import.meta.url)),
    );
    files.set(
      entry.glue,
      Buffer.from(
        `import {mediaFiles,pickMedia} from "./snippets/media.js";\n${patched}`,
      ),
    );
  },
  pack: process.argv.includes("--pack"),
});
if (zip) console.log(zip);
