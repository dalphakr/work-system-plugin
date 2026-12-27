import { buildCraftPlugin } from "@work-system/craft-plugin-kit/build";

// CADCraft's web release (storytold/cadcraft, MIT OR Apache-2.0). Change the
// version and the digest from the release's SHA256SUMS.txt together.
const version = "0.22.1";
const { zip } = await buildCraftPlugin({
  root: new URL(".", import.meta.url),
  id: "cadcraft",
  copy: ["plugin.json", "assets", "skills", "templates"],
  title: "CAD",
  release: {
    url:
      "https://github.com/storytold/cadcraft/releases/download/v" +
      version +
      "/cadcraft-web-" +
      version +
      ".zip",
    sha256: "822b417c3f4b176cdff55dbd35748d801ac70863cdfaf99ae61c6c3df490267c",
  },
  licenses: {
    "LICENSE-MIT": "cadcraft-LICENSE-MIT.txt",
    "LICENSE-APACHE": "cadcraft-LICENSE-APACHE.txt",
    NOTICE: "cadcraft-NOTICE.txt",
    "ATTRIBUTION.md": "cadcraft-ATTRIBUTION.md",
  },
  pack: process.argv.includes("--pack"),
});
if (zip) console.log(zip);
