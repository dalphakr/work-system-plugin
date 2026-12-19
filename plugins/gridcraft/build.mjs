import { buildCraftPlugin } from "@work-system/craft-plugin-kit/build";

// GridCraft's web release (storytold/gridcraft, MIT OR Apache-2.0). Change the
// version and the digest from the release's SHA256SUMS.txt together.
const version = "0.20.0";
const { zip } = await buildCraftPlugin({
  root: new URL(".", import.meta.url),
  id: "gridcraft",
  title: "GridCraft",
  release: {
    url:
      "https://github.com/storytold/gridcraft/releases/download/v" +
      version +
      "/gridcraft-web-" +
      version +
      ".zip",
    sha256: "0ae1cc078775c692fcdb1f034367024d56f41cd143d9e47086f1b63796f07e4e",
  },
  licenses: {
    "LICENSE-MIT": "gridcraft-LICENSE-MIT.txt",
    "LICENSE-APACHE": "gridcraft-LICENSE-APACHE.txt",
    NOTICE: "gridcraft-NOTICE.txt",
    "ATTRIBUTION.md": "gridcraft-ATTRIBUTION.md",
  },
  pack: process.argv.includes("--pack"),
});
if (zip) console.log(zip);
