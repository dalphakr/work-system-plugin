import { writeFile } from "node:fs/promises";
import { enginePatch } from "../plugins/craft-kit/engine-build.mjs";

if (process.argv.length !== 3)
  throw Error("Usage: node scripts/engine-patch.mjs <id>");
const id = process.argv[2];
const bytes = enginePatch(id);
const file = new URL(`../plugins/${id}/engine.patch`, import.meta.url);
await writeFile(file, bytes, { flag: "wx" });
console.log(`Wrote plugins/${id}/engine.patch (${bytes.length} bytes).`);
