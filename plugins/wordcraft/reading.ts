import { z } from "zod";

// The inspector reports UTF-8 offsets. Decode each range before constructing
// text nodes, so a Korean character or emoji cannot shift the next style.
const run = z.object({
  start: z.number().int().nonnegative(),
  end: z.number().int().nonnegative(),
  props: z.object({
    bold: z.boolean().optional(),
    italic: z.boolean().optional(),
    strike: z.boolean().optional(),
    hidden: z.boolean().optional(),
    webHidden: z.boolean().optional(),
  }),
});
const paragraph = z.object({
  type: z.literal("paragraph"),
  text: z.string(),
  style: z.string(),
  objects: z.array(z.unknown()).max(0).optional(),
  list: z.object({ level: z.number() }).optional(),
  runs: z.array(run).max(49).optional(),
});
const table = z.object({
  type: z.literal("table"),
  cells: z.array(z.array(z.string()).max(32)).max(100),
});
const reading = z.object({
  trackChanges: z.literal(false),
  blocks: z
    .array(z.discriminatedUnion("type", [paragraph, table]))
    .min(1)
    .max(400),
});

export function segments(text: string, runs: z.output<typeof run>[]) {
  const bytes = new TextEncoder().encode(text);
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  let pos = 0;
  const result: {
    text: string;
    bold?: boolean;
    italic?: boolean;
    strike?: boolean;
  }[] = [];
  for (const { start, end, props } of runs) {
    if (
      props.hidden ||
      props.webHidden ||
      start < pos ||
      end < start ||
      end > bytes.length
    )
      return null;
    if (start > pos)
      result.push({ text: decoder.decode(bytes.subarray(pos, start)) });
    result.push({ text: decoder.decode(bytes.subarray(start, end)), ...props });
    pos = end;
  }
  if (pos < bytes.length)
    result.push({ text: decoder.decode(bytes.subarray(pos)) });
  return result;
}

// Reflow text for a small inline attachment. Use the original paginated PDF
// renderer for objects, missing ranges, tracked changes or large documents.
export function readingView(input: unknown) {
  const parsed = reading.safeParse(input);
  if (!parsed.success) return;
  const root = document.createElement("article");
  root.className = "wordcraft-reading";
  for (const block of parsed.data.blocks) {
    if (block.type === "table") {
      const element = document.createElement("table");
      for (const row of block.cells) {
        const tr = element.insertRow();
        for (const value of row) tr.insertCell().textContent = value;
      }
      root.append(element);
      continue;
    }
    const style = block.style.toLowerCase().replaceAll(" ", "");
    const kind =
      style === "title"
        ? "h1"
        : style === "heading1"
          ? "h2"
          : /^heading[2-9]$/.test(style)
            ? "h3"
            : style === "quote"
              ? "blockquote"
              : "p";
    const p = document.createElement(kind);
    if (style === "subtitle") p.className = "wordcraft-subtitle";
    if (block.list) p.className = "wordcraft-list";
    const spans = segments(block.text, block.runs ?? []);
    if (!spans) return;
    for (const part of spans) {
      const span = document.createElement("span");
      span.textContent = part.text;
      if (part.bold) span.style.fontWeight = "700";
      if (part.italic) span.style.fontStyle = "italic";
      if (part.strike) span.style.textDecoration = "line-through";
      p.append(span);
    }
    root.append(p);
  }
  return root.textContent?.trim() ? root : undefined;
}
