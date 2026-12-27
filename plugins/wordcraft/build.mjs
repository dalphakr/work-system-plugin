import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { buildCraftPlugin, entryOf } from "@work-system/craft-plugin-kit/build";
import documentFonts from "./licenses/document-fonts.json" with {
  type: "json",
};

// The bundled document fonts are the files the manifest names, unchanged.
for (const [path, digest] of Object.entries(documentFonts.sha256)) {
  const bytes = await readFile(new URL(path, import.meta.url));
  if (createHash("sha256").update(bytes).digest("hex") !== digest)
    throw new Error(`Unexpected digest for ${path}`);
}

// WordCraft's web release (storytold/wordcraft, MIT OR Apache-2.0). Change the
// version and the digest from the release's SHA256SUMS.txt together. The
// engine bundles fonts under the SIL Open Font License, whose texts the
// release ships beside its own licences.
const version = "0.21.0";
const fonts = [
  "biz-ud-mincho",
  "biz-ud-pgothic",
  "lxgw-wenkai-lite",
  "nanum-gothic",
  "noto-sans-arabic",
  "noto-sans-cjk-sc",
  "noto-sans-devanagari",
  "noto-sans-georgian",
  "noto-sans-hebrew",
  "noto-sans-symbols",
  "noto-sans-symbols-2",
  "noto-sans-thai",
  "shippori-mincho",
];

function replaceOnce(text, from, to) {
  if (text.split(from).length !== 2)
    throw new Error(`Unexpected WordCraft web binding: ${from}`);
  return text.replace(from, () => to);
}

// Two bindings of the release's glue change, nothing else. Its localStorage
// becomes the screen's store (preferences.ts): the host keeps preferences and
// the Normal template, which the sandbox's own storage can't. A click on a
// file input first offers project files (project-files.ts).
let patched = false;
function patchGlue(files) {
  const { glue } = entryOf(files.get("index.html").toString("utf8"));
  let source = files.get(glue).toString("utf8");
  source = replaceOnce(
    source,
    "const ret = arg0.localStorage;",
    "const ret = globalThis.__wordcraftStorage;",
  );
  source = replaceOnce(
    source,
    "arg0.click();",
    "(globalThis.__wordcraftClick ?? ((element) => element.click()))(arg0);",
  );
  files.set(glue, Buffer.from(source));
  patched = true;
}

const { zip } = await buildCraftPlugin({
  root: new URL(".", import.meta.url),
  id: "wordcraft",
  title: "Docs",
  release: {
    url:
      "https://github.com/storytold/wordcraft/releases/download/v" +
      version +
      "/wordcraft-web-" +
      version +
      ".zip",
    sha256: "56bb1f196094694004d5439115df44375d40f852d810f1506e2b443fa4451b3f",
  },
  copy: [
    "plugin.json",
    "assets",
    "templates",
    "skills",
    "licenses",
    "README.md",
    "docs",
  ],
  transformFiles: patchGlue,
  licenses: {
    "LICENSE-MIT": "wordcraft-LICENSE-MIT.txt",
    "LICENSE-APACHE": "wordcraft-LICENSE-APACHE.txt",
    NOTICE: "wordcraft-NOTICE.txt",
    "ATTRIBUTION.md": "wordcraft-ATTRIBUTION.md",
    ...Object.fromEntries(
      fonts.map((font) => [`OFL-${font}.txt`, `wordcraft-OFL-${font}.txt`]),
    ),
  },
  pack: process.argv.includes("--pack"),
});
if (!patched) throw new Error("WordCraft needs the kit's transformFiles hook.");
if (zip) console.log(zip);
