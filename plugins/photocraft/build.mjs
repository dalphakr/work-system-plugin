import { fileURLToPath } from "node:url";
import { buildCraftPlugin } from "@work-system/craft-plugin-kit/build";

const version = "0.24.6";
const { zip } = await buildCraftPlugin({
  root: new URL(".", import.meta.url),
  id: "photocraft",
  title: "Photo",
  copy: ["plugin.json", "assets", "skills", "templates"],
  release: {
    url: `https://github.com/storytold/photocraft/releases/download/v${version}/photocraft-web-${version}.zip`,
    sha256: "70021a1f6c209a2aed6f408faa65baafe6c84981c2ad9200513ebeefaa9348d8",
  },
  entry: { glue: "photocraft-web.js", wasm: "photocraft-web.wasm.gz" },
  wrapGlue: fileURLToPath(new URL("./browser.ts", import.meta.url)),
  transformFiles(files) {
    // packaging/web/package.sh splits one gzip stream. The root WASM is
    // only the network bootstrapper. Resolve the app's ./snippets at root.
    const list = files.get("app/parts.txt").toString().trim().split(/\r?\n/);
    if (list.shift() !== "photocraft-parts 1" || !list.length)
      throw new Error("Unexpected PhotoCraft engine manifest.");
    const chunks = list.map((name) => {
      if (!/^photocraft-web-[a-f0-9]+\.part-[a-z]+$/.test(name))
        throw new Error("Unexpected PhotoCraft engine part.");
      return files.get(`app/${name}`);
    });
    files.set("photocraft-web.wasm.gz", Buffer.concat(chunks));
    const glue = files.get("app/photocraft-web.js").toString();
    // No extra fonts ship with this release. Keep the optional manifest
    // lookup local to the guest and start in English on every host.
    const replacements = [
      // The runner removes its loader before its first presentation.
      // Observe the real WebGL2 draw or WebGPU queue submission.
      ...[
        "arg0.drawElementsInstanced(arg1 >>> 0, arg2, arg3 >>> 0, arg4, arg5);",
        "arg0.submit(getArrayJsValueViewFromWasm0(arg1, arg2));",
      ].map((draw) => [
        draw,
        `${draw} globalThis.__photoIO.painted = true;`,
        1,
      ]),
      ["const ret = arg0.languages;", 'const ret = ["en"];', 2],
      [
        "arg0.fetch(getStringFromWasm0(arg1, arg2), arg3)",
        "Promise.resolve(new Response(null, {status: 404}))",
        1,
      ],
      // Always choose rfd's in-page branch. No OS picker is involved,
      // even when a host action arrives with transient user activation.
      ["arg0.userActivation;", "({ isActive: false });", 1],
      ["arg0.click();", "globalThis.__photoIO.click(arg0);", 1],
      ["URL.createObjectURL(arg1)", "globalThis.__photoIO.url(arg1)", 1],
      [
        "arg0.activeElement;",
        "globalThis.__photoIO.focusTarget(arg0.activeElement);",
        2,
      ],
      ["arg0.localStorage;", "globalThis.__photoIO.preferences;", 1],
      [
        "arg0.addEventListener(getStringFromWasm0(arg1, arg2), arg3",
        "globalThis.__photoIO.listen(arg0,getStringFromWasm0(arg1, arg2), arg3",
        3,
      ],
    ];
    let adapted = glue;
    for (const [match, replacement, count] of replacements) {
      if (adapted.split(match).length !== count + 1)
        throw new Error(`Unexpected binding in PhotoCraft: ${match}`);
      adapted = adapted.replaceAll(match, replacement);
    }
    files.set("photocraft-web.js", Buffer.from(adapted));
  },
  licenses: {
    "LICENSE-MIT": "photocraft-LICENSE-MIT.txt",
    "LICENSE-APACHE": "photocraft-LICENSE-APACHE.txt",
    NOTICE: "photocraft-NOTICE.txt",
    "ATTRIBUTION.md": "photocraft-ATTRIBUTION.md",
  },
  pack: process.argv.includes("--pack"),
});
if (zip) console.log(zip);
