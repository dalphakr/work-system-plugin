import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { discover } from "./catalog.mjs";

const { entries } = await discover(
  fileURLToPath(new URL("../", import.meta.url)),
);
const groups = Map.groupBy(entries, (entry) => entry.row.category);
const escapeCell = (text) =>
  text
    .replaceAll(/[\\|[\]<>_*`]/g, (match) => "\\" + match)
    .replaceAll(/\s+/g, " ");
const lines = [
  "# Plugin directory",
  "",
  "Open a plugin’s README for features, usage, compatibility and licensing. ZIP links point to the [latest release](https://github.com/dalphakr/work-system-plugin/releases/latest). New contributions may appear here before their first release.",
  "",
  "[Install a plugin](../README.md#install-a-plugin) · [Contribute](../CONTRIBUTING.md)",
];
for (const category of [...groups.keys()].sort()) {
  lines.push(
    "",
    "## " + escapeCell(category),
    "",
    "| Plugin | Description | Download |",
    "| --- | --- | --- |",
  );
  for (const { row } of groups.get(category)) {
    const id = encodeURIComponent(row.name);
    lines.push(
      `| [${escapeCell(row.displayName)}](./${id}/README.md) | ${escapeCell(row.description)} | [ZIP](https://github.com/dalphakr/work-system-plugin/releases/latest/download/${id}.zip) |`,
    );
  }
}
const path = new URL("../plugins/README.md", import.meta.url);
const expected = lines.join("\n") + "\n";
if (process.argv[2] === "--check") {
  for (const { base, row } of entries) {
    if (!(await readFile(`${base}/README.md`, "utf8")).trim())
      throw Error(`Missing README for ${row.name}.`);
  }
  if ((await readFile(path, "utf8")) !== expected)
    throw Error(
      "Refresh plugins/README.md with node scripts/plugin-index.mjs.",
    );
} else {
  await writeFile(path, expected);
}
