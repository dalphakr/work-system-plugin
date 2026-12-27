// Only packages built with this workspace kit ship the engine, CLI and notices.
export function checkCraft(pkg, { metadata, content }) {
  const kit = "@work-system/craft-plugin-kit";
  if (!pkg?.dependencies?.[kit] && !pkg?.devDependencies?.[kit]) return;
  const { name, entrypoints, fileTypes, icon } = metadata;
  if (
    !icon ||
    !fileTypes.length ||
    !entrypoints.some((e) => e.type === "global")
  )
    throw Error(
      "Craft packages require an icon, file types and a Global screen.",
    );
  for (const { extension } of fileTypes) {
    if (
      !entrypoints.some(
        (e) => e.type === "preview" && e.extensions.includes(extension),
      )
    )
      throw Error(`Missing Craft preview for .${extension}.`);
  }
  for (const path of [
    "licenses/LICENSE",
    "licenses/NOTICE",
    "licenses/web-dependencies.txt",
    `licenses/${name}-LICENSE-MIT.txt`,
    `licenses/${name}-LICENSE-APACHE.txt`,
    `skills/${name}/SKILL.md`,
    `skills/${name}/scripts/${name}-cli.mjs`,
  ]) {
    if (!content.get(path)?.length)
      throw Error(`Missing Craft package file: ${path}`);
  }
}
