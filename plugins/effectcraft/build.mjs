import { fileURLToPath } from "node:url";
import { buildCraftPlugin } from "@work-system/craft-plugin-kit/build";

// The standalone EffectCraft release loads the glue and calls start explicitly.
const version = "0.26.0";
const { zip } = await buildCraftPlugin({
  root: new URL(".", import.meta.url),
  id: "effectcraft",
  title: "Motion",
  release: {
    url: `https://github.com/storytold/effectcraft/releases/download/v${version}/effectcraft-web-${version}.zip`,
    sha256: "90a61a506926a33ea283c4949bbb3eb0856373e91dae989dd5ce2b213e663c9a",
  },
  entry: { glue: "effectcraft_web.js", wasm: "effectcraft_web_bg.wasm" },
  wrapGlue: fileURLToPath(new URL("./bridge.mjs", import.meta.url)),
  // The host screen has no base URL for EffectCraft's AudioWorklet. Keep
  // the official processor in the bundle and retain the engine's fallback.
  transformFiles(files) {
    // The Rust picker uses a detached input. A window-level change listener
    // cannot see it. Filter both FileList bindings before an implicit open
    // can replace a linked project, even if it has the same basename.
    const glueName = "effectcraft_web.js";
    const glue = files.get(glueName)?.toString();
    const binding = "const ret = arg0.files;";
    if (glue?.split(binding).length !== 3)
      throw Error("Unexpected file picker bindings in the release.");
    // The standalone web host clicks a temporary anchor for *every*
    // download, even internal saveCopy checks. Hand the exact Blob to the
    // adapter before the host removes the element or revokes the URL.
    const create = "const ret = URL.createObjectURL(arg1);";
    const revoke = "URL.revokeObjectURL(getStringFromWasm0(arg0, arg1));";
    const click = "arg0.click();";
    if ([create, revoke, click].some((expr) => glue.split(expr).length !== 2))
      throw Error("Unexpected EffectCraft download bindings.");
    const routed =
      `
      const outputBlobs=new Map();
      let routeDownload;
      export function installDownloadRoute(route){ routeDownload=route; }
    ` +
      glue
        .replace(create, `${create} outputBlobs.set(ret,arg1);`)
        .replace(
          revoke,
          "const url=getStringFromWasm0(arg0,arg1); outputBlobs.delete(url); URL.revokeObjectURL(url);",
        )
        .replace(
          click,
          "if(!(arg0 instanceof HTMLAnchorElement && arg0.download && routeDownload?.(arg0.download,outputBlobs.get(arg0.href))))arg0.click();",
        );
    files.set(
      glueName,
      Buffer.from(
        routed.replaceAll(
          binding,
          `
      const selected=arg0.files;
      const ret=selected && Array.from(selected).some(f=>/\\.ecprojx?$/i.test(f.name)) ? undefined : selected;
    `,
        ),
      ),
    );
    const name = Array.from(files.keys()).find((key) =>
      key.endsWith("/js/host.js"),
    );
    const host = files.get(name)?.toString();
    const worklet = files.get("audio-worklet.js");
    const call = "await c.audioWorklet.addModule(workletUrl);";
    if (!host || !worklet || host.split(call).length !== 2)
      throw Error("Unexpected audio glue in the release.");
    files.set(
      name,
      Buffer.from(
        host.replace(
          call,
          `const url=URL.createObjectURL(new Blob([${JSON.stringify(worklet.toString())}],{type:"text/javascript"}));
      try { await c.audioWorklet.addModule(url); } finally { URL.revokeObjectURL(url); }`,
        ),
      ),
    );
  },
  copy: [
    "plugin.json",
    "template",
    "assets",
    "skills",
    "licenses",
    "README.md",
    "docs",
  ],
  licenses: {
    "LICENSE-MIT": "effectcraft-LICENSE-MIT.txt",
    "LICENSE-APACHE": "effectcraft-LICENSE-APACHE.txt",
    NOTICE: "effectcraft-NOTICE.txt",
  },
  pack: process.argv.includes("--pack"),
});
if (zip) console.log(zip);
