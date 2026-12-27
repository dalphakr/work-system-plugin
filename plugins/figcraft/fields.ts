// Direct fields of the pinned format's CompactDocument, Node, NodeKind and
// TextData. Keep extensions as raw JSON, never reserialize 64-bit IDs in JS.
const documentKeys = new Set(
  `
format version imageIndex name kind pages vectors nodes next_id styles variables
current_page document_colors comments libraries color_profile image_presets design_review
annotation_categories dev_snapshots timer vote votes vote_history timelines fonts plugin_data
`
    .trim()
    .split(/\s+/),
);
const layerKeys = new Set(
  `
id guid name type kind mirror vectorRef parent children visible locked opacity blend
transform width height fills strokes stroke effects corners constraints layout child_layout
clip is_mask mask_type show_mask repeat grids guides exports interactions motion overflow
scroll_position styles bound var_modes scale_factor bool_op constrain_proportions source
exposed dev_status dev_changed dev_note overrides prop_refs plugin_data annotations
code_links docs_url dev_resources measurements board markdown
background flows prototype opening audio contents_hidden start sweep inner count inner_ratio
network op description props prop_order component characters style runs auto_resize
align_h align_v paragraph_spacing paragraph_indent list paragraphs list_spacing
hanging_punctuation hanging_list word_break leading_trim max_lines wrap_style features
path saved_breaks saved_size
`
    .trim()
    .split(/\s+/),
);

type Extension = {
  key: string;
  id?: string;
  guid?: string;
  type?: string;
  raw: string;
};

function valid(ok: unknown): asserts ok {
  if (!ok)
    throw new Error("Design cannot safely retain this file’s extra data.");
}

// JSON.parse validates syntax. Skip nested values and quoted delimiters while
// locating the exact top-level members to copy, including unknown numeric tokens.
function members(
  text: string,
  start: number,
  visit: (key: string, at: number, end: number) => void,
) {
  valid(text[start] === "{");
  const tokens = /"(?:[^"\\]|\\.)*"|[{}[\],:]/g;
  tokens.lastIndex = start + 1;
  let depth = 0,
    key: string | undefined,
    at = 0;
  const seen = new Set<string>();
  for (let match = tokens.exec(text); match; match = tokens.exec(text)) {
    const token = match[0];
    if (!depth && (token === "," || token === "}")) {
      if (key !== undefined) visit(key, at, match.index);
      if (token === "}") return;
      key = undefined;
    } else if (!depth && key === undefined) {
      key = JSON.parse(token) as string;
      valid(!seen.has(key));
      seen.add(key);
    } else if (!depth && token === ":") {
      at = tokens.lastIndex;
      while (/\s/.test(text[at] ?? "")) at++;
    } else if (token === "{" || token === "[") depth++;
    else if (token === "}" || token === "]") depth--;
  }
  throw new Error("Incomplete Design document.");
}

type Paint = { type?: string; image?: string };
type Layer = {
  guid?: string;
  type?: string;
  fills?: Paint[];
  strokes?: Paint[];
};
type Model = {
  format: string;
  version: number;
  nodes: Record<string, Layer>;
  imageIndex?: { hash: string }[];
};
function read(text: string) {
  const doc: Model = JSON.parse(text);
  valid(
    doc.format === "figcraft" &&
      doc.version === 1 &&
      doc.nodes &&
      typeof doc.nodes === "object" &&
      !Array.isArray(doc.nodes),
  );
  return doc;
}

export function documentFields(
  text: string,
  has: (name: string) => boolean,
  library = false,
) {
  const doc = read(text);
  function verifyImage(hash: string) {
    valid(
      typeof hash === "string" &&
        /^[a-zA-Z0-9_-]{1,128}$/.test(hash) &&
        (has(`images/${hash}`) || (library && has(`library/images/${hash}`))),
    );
  }
  for (const { hash } of doc.imageIndex ?? []) verifyImage(hash);
  // A damaged or old index may omit a live paint. REST placeholders are
  // intentionally not content hashes and can have no embedded pixels.
  function verifyPaints(paints: Paint[] | undefined) {
    for (const paint of paints ?? []) {
      if (
        paint.type === "image" &&
        paint.image &&
        /^[a-f\d]{64}$/i.test(paint.image)
      )
        verifyImage(paint.image);
    }
  }
  const result: Extension[] = [];
  const root = Object.keys(doc).some((k) => !documentKeys.has(k));
  let layers = false;
  for (const node of Object.values(doc.nodes)) {
    verifyPaints(node.fills);
    verifyPaints(node.strokes);
    layers ||= Object.keys(node).some((k) => !layerKeys.has(k));
  }
  if (!root && !layers) return result;
  members(text, text.indexOf("{"), (key, at, end) => {
    if (!documentKeys.has(key))
      result.push({
        key,
        raw: `${JSON.stringify(key)}:${text.slice(at, end)}`,
      });
    if (key !== "nodes" || !layers) return;
    members(text, at, (id, offset) => {
      const node = doc.nodes[id];
      valid(node && /^\d+$/.test(id));
      members(text, offset, (field, from, to) => {
        if (layerKeys.has(field)) return;
        valid(
          typeof node.type === "string" &&
            node.guid &&
            /^[\da-f]{32}$/i.test(node.guid) &&
            !/^0+$/.test(node.guid),
        );
        result.push({
          key: field,
          id,
          guid: node.guid,
          type: node.type,
          raw: `${JSON.stringify(field)}:${text.slice(from, to)}`,
        });
      });
    });
  });
  return result;
}

export function restoreFields(text: string, fields: Extension[]) {
  const doc = read(text);
  const targets = new Map<string, number>();
  const start = text.indexOf("{");
  members(text, start, (key, at) => {
    if (key === "nodes")
      members(text, at, (id, offset) => targets.set(id, offset));
  });
  const inserts = new Map<number, string[]>();
  for (const entry of fields) {
    let at = start;
    if (entry.id !== undefined) {
      const node = doc.nodes[entry.id],
        offset = targets.get(entry.id);
      valid(
        node?.guid === entry.guid &&
          node?.type === entry.type &&
          offset !== undefined,
      );
      at = offset;
    }
    const owner = entry.id === undefined ? doc : doc.nodes[entry.id];
    valid(owner && !Object.hasOwn(owner, entry.key));
    const list = inserts.get(at) ?? [];
    list.push(entry.raw);
    inserts.set(at, list);
  }
  const pieces: string[] = [];
  let cursor = 0;
  for (const [at, list] of [...inserts].sort(([a], [b]) => a - b)) {
    pieces.push(text.slice(cursor, at + 1), list.join(","), ",");
    cursor = at + 1;
  }
  pieces.push(text.slice(cursor));
  return pieces.join("");
}
