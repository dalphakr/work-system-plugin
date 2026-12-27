import { fileURLToPath } from "node:url";
import { buildCraftPlugin, entryOf } from "@work-system/craft-plugin-kit/build";

// Static Latin instances of @fontsource-variable/geist 5.3.0, UI only.
// Do not register them as PDF document fonts.
process.env.WS_PDF_FONT_DIR = fileURLToPath(
  new URL("./fonts/", import.meta.url),
);

const version = "0.23.2";
const id = "pdfcraft";
const licenses = {
  "LICENSE-MIT": "pdfcraft-LICENSE-MIT.txt",
  "LICENSE-APACHE": "pdfcraft-LICENSE-APACHE.txt",
  NOTICE: "pdfcraft-NOTICE.txt",
  "ATTRIBUTION.md": "pdfcraft-ATTRIBUTION.md",
};

// Keep the loader changes local to this release. The canvas name is also a
// property of window in HTML. Keep the kit canvas and command API distinct.
function replaceOnce(text, from, to) {
  if (text.split(from).length !== 2)
    throw new Error(`Unexpected PdfCraft web binding: ${from}`);
  return text.replace(from, () => to);
}

let prepared = false;
function prepare(files) {
  const { glue } = entryOf(files.get("index.html").toString());
  const models = {};
  for (const [name, data] of files) {
    if (
      name.startsWith("licenses/") ||
      (name.startsWith("models/") && name.endsWith(".txt"))
    )
      licenses[name] = name.replaceAll("/", "-");
    if (
      name === "models/text-detection.onnx" ||
      name === "models/text-recognition.onnx"
    )
      models[name] = data.toString("base64");
  }
  if (Object.keys(models).length !== 2)
    throw new Error("Missing PdfCraft OCR models.");
  let source = replaceOnce(
    files.get(glue).toString(),
    "arg0.getElementById(getStringFromWasm0(arg1, arg2))",
    "arg0.getElementById(pdfCanvasId(getStringFromWasm0(arg1, arg2)))",
  );
  // Supply a restricted settings store in the opaque guest. Do not patch
  // window.storage or the browser's Storage prototype.
  source = replaceOnce(
    source,
    "const ret = arg0.localStorage;",
    "const ret = globalThis.__pdfcraftSettings;",
  );
  // ocr_web.rs uses fetch_with_str_and_init. Supply only the two assets from
  // the verified archive. No worker meta tag selects its in-thread fallback.
  source = replaceOnce(
    source,
    "arg0.fetch(getStringFromWasm0(arg1, arg2), arg3)",
    "pdfAsset(getStringFromWasm0(arg1, arg2))",
  );
  files.set(
    glue,
    Buffer.from(
      source +
        `
function pdfCanvasId(id) { return id === "pdfcraft" ? "pdfcraft_canvas" : id; }
const pdfModels = ${JSON.stringify(models)};
async function pdfAsset(name) {
  if (!Object.hasOwn(pdfModels, name)) throw new Error("Unknown PdfCraft asset");
  const binary = atob(pdfModels[name]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Response(bytes);
}
`,
    ),
  );
  prepared = true;
}

const { zip } = await buildCraftPlugin({
  root: new URL(".", import.meta.url),
  id,
  title: "PDF Editor",
  release: {
    url: `https://github.com/storytold/pdfcraft/releases/download/v${version}/pdfcraft-web-${version}.zip`,
    sha256: "b5e754838b000e4ad1633cfe9f73b268a3a1dc905ffcfbfdbadd530c9358dedb",
  },
  copy: [
    "plugin.json",
    "assets",
    "licenses",
    "skills",
    "templates",
    "README.md",
    "docs",
  ],
  transformFiles: prepare,
  licenses,
  pack: process.argv.includes("--pack"),
});
if (!prepared)
  throw new Error("PdfCraft requires the kit's transformFiles hook.");
if (zip) console.log(zip);
