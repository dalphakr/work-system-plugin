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
  copy: ["plugin.json", "assets", "template", "skills"],
  root: new URL(".", import.meta.url),
  id: "filmcraft",
  title: "Video",
  release: {
    url: `https://github.com/storytold/filmcraft/releases/download/v${version}/filmcraft-web-${version}.zip`,
    sha256: "76ac2218397c3a1452dd3b9c7f434be1040820e9d4eff0d6c25f272276200854",
  },
  entry,
  licenses,
  wrapGlue: fileURLToPath(new URL("./web.mjs", import.meta.url)),
  transformFiles(files) {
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
    const focus = "arg0.focus(arg1);";
    const readFiles = "const ret = arg0.files;";
    // The engine consumes export commands on its next frame. A nonvisual
    // job has no display refresh to wait for. Keep the editor on native RAF.
    const raf = "arg0.requestAnimationFrame(arg1)";
    const cancel = "arg0.cancelAnimationFrame(arg1)";
    const background = `document.querySelector('meta[name="work-system-background"]')`;
    if (
      glue.split(raf).length !== 2 ||
      glue.split(cancel).length !== 2 ||
      glue.split(click).length !== 2 ||
      glue.split(focus).length !== 2 ||
      glue.split(has).length !== 2 ||
      glue.split(readFiles).length !== 3
    )
      throw new Error("Unexpected FilmCraft file input bindings.");
    const patched = glue
      .replace(call, `arg0.addModule("${url}")`)
      .replace(
        raf,
        `(${background} ? arg0.setTimeout(() => arg1(performance.now()), 16) : ${raf})`,
      )
      .replace(cancel, `(${background} ? arg0.clearTimeout(arg1) : ${cancel})`)
      .replace(
        has,
        `arg1 !== "showOpenFilePicker" && arg1 !== "getDirectory" && ${has}`,
      )
      // A background render must never take focus from the current tab.
      .replace(focus, `if(!${background})${focus}`)
      .replace(click, "void pickMedia(arg0);")
      .replaceAll(readFiles, "const ret = mediaFiles(arg0.files);");
    // Both entry points must share the current document and picker state.
    const media = fileURLToPath(new URL("./media.ts", import.meta.url));
    files.set(
      entry.glue,
      Buffer.from(
        `import {mediaFiles,pickMedia} from ${JSON.stringify(media)};\n${patched}`,
      ),
    );
  },
  pack: process.argv.includes("--pack"),
});
if (zip) console.log(zip);
