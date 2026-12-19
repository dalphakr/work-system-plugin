import { buildCraftPlugin } from "@work-system/craft-plugin-kit/build";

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
const { zip } = await buildCraftPlugin({
  root: new URL(".", import.meta.url),
  id: "wordcraft",
  title: "WordCraft",
  release: {
    url:
      "https://github.com/storytold/wordcraft/releases/download/v" +
      version +
      "/wordcraft-web-" +
      version +
      ".zip",
    sha256: "56bb1f196094694004d5439115df44375d40f852d810f1506e2b443fa4451b3f",
  },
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
if (zip) console.log(zip);
