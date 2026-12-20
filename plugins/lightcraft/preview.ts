import type { Recipe } from "./recipes.ts";

// Describe the first look only. Unknown or absent settings never turn into
// invented defaults. All visible pixels come from the engine's own render.
export function previewRows(item: Recipe) {
  const groups = [
    [
      "Light",
      "light",
      ["exposure", "contrast", "highlights", "shadows", "whites", "blacks"],
    ],
    ["Color", "color", ["vibrance", "saturation"]],
  ] as const;
  return groups.flatMap(([title, field, controls]) => {
    const source = item.settings[field];
    if (!source || typeof source !== "object" || Array.isArray(source))
      return [];
    const rows = controls.flatMap((key) => {
      const value = source[key];
      if (typeof value !== "number" || !Number.isFinite(value) || value === 0)
        return [];
      const magnitude =
        key === "exposure"
          ? Math.abs(value).toFixed(2)
          : String(Math.abs(value));
      return [
        {
          name: key.charAt(0).toUpperCase() + key.slice(1),
          value: (value > 0 ? "+" : "−") + magnitude,
        },
      ];
    });
    return rows.length ? [{ title, rows }] : [];
  });
}

function line(tag: string, text: string, className = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

export async function previewPhoto(
  bytes: Uint8Array,
  items: Recipe[] | undefined,
  signal: AbortSignal,
) {
  const root = document.createElement("div");
  root.className = "lc-preview";
  const first = items?.[0];
  const image = new Image();
  image.draggable = false;
  image.alt = first ? `Sample photo with ${first.name}` : "Embedded preview";
  const url = URL.createObjectURL(
    new Blob([bytes.slice().buffer], { type: "image/jpeg" }),
  );
  const clear = () => {
    image.removeAttribute("src");
    URL.revokeObjectURL(url);
  };
  signal.addEventListener("abort", clear, { once: true });
  try {
    image.src = url;
    await image.decode();
    signal.throwIfAborted();
  } catch (error) {
    signal.removeEventListener("abort", clear);
    clear();
    throw error;
  }
  root.append(image);
  if (!first) {
    root.classList.add("lc-preview-original");
    root.append(line("span", "Embedded preview", "lc-caption"));
    return root;
  }
  const side = document.createElement("div");
  const name = line("p", first.name || first.id, "lc-look");
  name.append(line("span", "Sample photo", "lc-caption"));
  side.append(name);
  for (const { title, rows } of previewRows(first)) {
    const list = document.createElement("dl");
    for (const row of rows)
      list.append(line("dt", row.name), line("dd", row.value));
    const section = line("div", "", "lc-values");
    section.append(line("p", title, "lc-caption"), list);
    side.append(section);
  }
  if (items && items.length > 1)
    side.append(
      line(
        "p",
        "Also included · " +
          items
            .slice(1)
            .map((item) => item.name || item.id)
            .join(", "),
        "lc-caption lc-additional",
      ),
    );
  root.append(side);
  return root;
}
