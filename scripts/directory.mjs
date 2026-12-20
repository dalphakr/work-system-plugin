import { fileURLToPath } from "node:url";
import { catalog, discover } from "./catalog.mjs";
import { checkCraft } from "./catalog-craft.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
if (args.length === 1 && args[0] === "--check") {
  const { entries } = await discover(root);
  console.log(`Checked ${entries.length} directory listings.`);
} else if (!args.length || (args[0] === "--verify" && args.length <= 2)) {
  const plugins = await catalog(root, {
    write: !args.length,
    only: args[1],
    verifyPackage: checkCraft,
  });
  for (const plugin of plugins)
    console.log(
      plugin.name,
      plugin.version,
      plugin.extensions.length,
      plugin.size,
      plugin.sha256,
    );
} else {
  throw Error("Usage: node scripts/directory.mjs [--check | --verify [name]]");
}
