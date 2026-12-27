import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { buildCraftPlugin } from "@work-system/craft-plugin-kit/build";

// Static Latin instances from @fontsource-variable/{geist,geist-mono} 5.3.0.
// Only Photo's interface uses these faces. Document fonts are independent.
for (const [path, sha256] of Object.entries({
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
  "fonts/lucide.alpha":
    "493ff9d923361e533ee2bbd934007584e2e97538b1899c3dee12bcaa2be240b0",
})) {
  const bytes = await readFile(new URL(path, import.meta.url));
  if (createHash("sha256").update(bytes).digest("hex") !== sha256)
    throw Error(`Unexpected Photo asset: ${path}`);
}

process.env.WS_PHOTO_FONT_DIR = fileURLToPath(
  new URL("./fonts/", import.meta.url),
);
const version = "0.24.6";
const { zip } = await buildCraftPlugin({
  root: new URL(".", import.meta.url),
  id: "photocraft",
  title: "Photo",
  copy: ["plugin.json", "assets", "skills", "templates", "licenses"],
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
    // Interface faces are compiled into the engine. Keep the optional manifest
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
