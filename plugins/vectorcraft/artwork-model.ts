import { z } from "zod";
import { fromBase64 } from "../craft-kit/bytes.ts";
import { type Paired, requireArt } from "./artwork-container.ts";

type Point = [number, number];
type Anchor = { p: Point; in?: Point; out?: Point; kind?: string };
type Node = {
  id: number;
  name?: string;
  locked?: boolean;
  visible?: boolean;
  appearance?: { items: unknown[] };
  kind: {
    type: string;
    children?: Node[];
    path?: { subpaths: { anchors: Anchor[]; closed: boolean }[] };
    live?: unknown;
    clip?: boolean;
  };
};
export type Drawing = {
  layers: Node[];
  artboards: { rect: { x0: number; y0: number; x1: number; y1: number } }[];
  color_mode: string;
};
export function model(dataBase64: string): Drawing {
  // In-memory snapshot of the live vector model. Never written to an AI/EPS.
  requireArt(dataBase64.length <= 32 << 20);
  const obj = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(fromBase64(dataBase64)),
  );
  requireArt(
    Array.isArray(obj?.document?.layers) &&
      Array.isArray(obj?.document?.artboards),
  );
  return obj.document;
}
function equal(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b);
}
function except(data: object, ...keys: string[]) {
  return Object.fromEntries(
    Object.entries(data).filter(([k]) => !keys.includes(k)),
  );
}
function fixed(d: Drawing) {
  return except(
    d,
    "layers",
    "last_view",
    "layers_open",
    "next_id",
    "opened_artboard",
  );
}
function shape(n: Node) {
  return { ...n, kind: except(n.kind, "children", "path") };
}
function close(a: number, b: number, e = 0.025) {
  return Math.abs(a - b) <= e;
}
function same(a: Point, b: Point, e = 0.025) {
  return close(a[0], b[0], e) && close(a[1], b[1], e);
}
function flatten(ns: Node[]): Node[] {
  return ns.flatMap((n) => [n, ...flatten(n.kind.children ?? [])]);
}
const number = (n: number) => {
  requireArt(Number.isFinite(n) && Math.abs(n) < 1e6);
  return String(+n.toFixed(6));
};
const point = (p: Point) => p.map(number).join(" ");
const item = z.strictObject({
  kind: z.enum(["fill", "stroke"]),
  paint: z.strictObject({
    type: z.literal("solid"),
    color: z.strictObject({
      model: z.literal("rgb"),
      r: z.number().min(0).max(1),
      g: z.number().min(0).max(1),
      b: z.number().min(0).max(1),
    }),
  }),
  width: z.number().positive().optional(),
  cap: z.enum(["Butt", "Round", "Square"]).optional(),
  join: z.enum(["Miter", "Round", "Bevel"]).optional(),
});
type Space = {
  left: number;
  top: number;
  width: number;
  height: number;
  eps: boolean;
};
function art(p: Point, b: Space): Point {
  return [p[0] + b.left, b.top - p[1]];
}
function pagePoint(p: Point, b: Space): Point {
  return [p[0], b.eps ? p[1] : b.height - p[1]];
}
function inside(p: Point, b: Space) {
  return p[0] >= 0 && p[1] >= 0 && p[0] <= b.width && p[1] <= b.height;
}
function pathCommands(
  anchors: Anchor[],
  closed: boolean,
  project: (p: Point) => Point,
  privateSide: boolean,
) {
  let out = "";
  const first = anchors[0];
  requireArt(first && anchors.length >= 2);
  out += point(project(first.p)) + " m\n";
  for (let i = 1; i <= anchors.length; i++) {
    const prev = anchors[i - 1],
      next = anchors[i] ?? first;
    requireArt(prev);
    const curve = prev.out || next.in;
    if (i === anchors.length && (!closed || !curve)) break;
    if (curve)
      out +=
        point(project(prev.out ?? prev.p)) +
        " " +
        point(project(next.in ?? next.p)) +
        " ";
    const op = curve ? "c" : "l";
    out +=
      point(project(next.p)) +
      " " +
      (privateSide && next.kind !== "Smooth" ? op.toUpperCase() : op) +
      "\n";
  }
  return out;
}
function addition(n: Node, box: Space) {
  requireArt(n.kind.type === "path" && n.kind.path?.subpaths.length === 1);
  requireArt(
    !Object.keys(except(n, "id", "kind", "appearance", "name")).length &&
      !Object.keys(except(n.kind, "type", "path", "live")).length,
  );
  const path = n.kind.path.subpaths[0];
  requireArt(path);
  requireArt(path.anchors.every((a) => inside(a.p, box)));
  requireArt(
    n.appearance && !Object.keys(except(n.appearance, "items")).length,
  );
  const items = z.array(item).min(1).max(2).parse(n.appearance.items);
  const fill = items.find((i) => i.kind === "fill"),
    stroke = items.find((i) => i.kind === "stroke");
  requireArt(items.length === Number(!!fill) + Number(!!stroke));
  let data = "0 A\n0 Xw\n0 Ae\n0 1 0 0 0 Xy\n0 XR\n",
    print = box.eps ? "gsave\nnewpath\n" : "q\n";
  for (const style of items) {
    const { r, g, b } = style.paint.color;
    const rgb = [r, g, b].map(number).join(" ");
    const isStroke = style.kind === "stroke";
    const max = Math.max(r, g, b);
    const cmyk = [r, g, b]
      .map((c) => (max ? 1 - c / max : 0))
      .concat(1 - max)
      .map(number)
      .join(" ");
    data += cmyk + " " + rgb + (isStroke ? " XA\n0 R\n" : " Xa\n0 O\n");
    if (!box.eps) print += rgb + (isStroke ? " RG\n" : " rg\n");
    if (isStroke) {
      const cap = ["Butt", "Round", "Square"].indexOf(style.cap ?? "Butt"),
        join = ["Miter", "Round", "Bevel"].indexOf(style.join ?? "Miter");
      const width = number(style.width ?? 1);
      const line = cap + " J " + join + " j " + width + " w 10 M [] 0 d\n";
      data += line;
      print += box.eps
        ? width +
          " setlinewidth " +
          cap +
          " setlinecap " +
          join +
          " setlinejoin 10 setmiterlimit [] 0 setdash\n"
        : line;
    }
  }
  const op = fill ? (stroke ? "B" : "F") : "S";
  data +=
    pathCommands(path.anchors, path.closed, (p) => art(p, box), true) +
    (path.closed ? op.toLowerCase() : op) +
    "\n";
  if (n.name) {
    requireArt(/^[A-Za-z0-9 _-]{1,120}$/.test(n.name));
    data +=
      "%_/ArtDictionary :\n%_(" +
      n.name +
      ") /UnicodeString (AIArtName) ,\n%_;\n%_\n";
  }
  const ps = pathCommands(
    path.anchors,
    path.closed,
    (p) => pagePoint(p, box),
    false,
  );
  if (box.eps) {
    print +=
      ps
        .replaceAll(" m\n", " moveto\n")
        .replaceAll(" l\n", " lineto\n")
        .replaceAll(" c\n", " curveto\n") + (path.closed ? "closepath\n" : "");
    for (const i of [fill, stroke]) {
      if (!i) continue;
      const { r, g, b } = i.paint.color;
      print +=
        "gsave " +
        [r, g, b].map(number).join(" ") +
        " setrgbcolor " +
        (i === fill ? "fill" : "stroke") +
        " grestore\n";
    }
    print += "newpath\ngrestore\n";
  } else
    print +=
      ps + (path.closed ? "h\n" : "") + (op === "F" ? "f" : op) + "\nQ\n";
  return { data, print };
}

type Line = {
  at: number;
  end: number;
  op: string;
  nums: number[];
  offset: Point;
};
type Path = Line[];
// Only non-nested source paths with an unambiguous geometric counterpart
// are touched. Preserve operator spelling, handles and all other bytes.
function paths(text: string, privateSide: boolean, eps: boolean) {
  const results: Path[] = [];
  let path: Path = [];
  let offset: Point = [0, 0];
  for (const m of text.matchAll(/^([^\r\n]+)/gm)) {
    const body = m[0].trim();
    if (!privateSide && !eps) {
      const cm = /^q 1 0 0 1 ([-.\d]+) ([-.\d]+) cm$/.exec(body);
      if (cm) offset = [Number(cm[1]), Number(cm[2])];
      if (body === "Q") offset = [0, 0];
    }
    const w = body.split(/\s+/);
    const op = w.pop() ?? "";
    if (!/^(?:[mLlCcVvYy]|mo|li|cv|moveto|lineto|curveto)$/.test(op)) continue;
    if (
      ![2, 4, 6].includes(w.length) ||
      !w.every((s) => /^-?[.\d]+$/.test(s))
    ) {
      path = [];
      continue;
    }
    if (op === "m" || op === "mo" || op === "moveto") {
      path = [];
      results.push(path);
    }
    path.push({
      at: m.index,
      end: m.index + m[0].length,
      nums: w.map(Number),
      op,
      offset,
    });
  }
  return results;
}
function last(l: Line): Point {
  return [
    Number(l.nums.at(-2)) + l.offset[0],
    Number(l.nums.at(-1)) + l.offset[1],
  ];
}
type Change = { a: Anchor[]; b: Anchor[] };
function modify(
  s: string,
  changes: Change[],
  box: Space,
  privateSide: boolean,
) {
  if (!changes.length) return s;
  const all = paths(s, privateSide, box.eps);
  const edits = new Map<number, { end: number; raw: string }>();
  const project = (p: Point) => (privateSide ? art(p, box) : pagePoint(p, box));
  requireArt(changes.length * all.length <= 2000000);
  for (const change of changes) {
    let { a, b } = change;
    if (!privateSide) {
      // PDF writers may elide duplicated anchors between adjacent curves.
      const prune = (path: Anchor[]) => {
        const out: Anchor[] = [];
        for (const item of path) {
          const last = out.at(-1);
          if (last && !last.out && !item.in && same(last.p, item.p, 0.00001)) {
            out[out.length - 1] = { ...last, out: item.out };
          } else out.push(item);
        }
        return out;
      };
      if (
        !all.some(
          (path) =>
            path.length === a.length &&
            path.every((l, i) => a[i] && same(last(l), project(a[i].p))),
        )
      ) {
        a = prune(a);
        b = prune(b);
        requireArt(a.length === b.length);
      }
    }
    const match = all.filter(
      (path) =>
        path.length === a.length &&
        path.every((l, i) => a[i] && same(last(l), project(a[i].p))),
    );
    requireArt(
      match.length === 1 && match[0],
      "The edited path has no unique match in both versions of the artwork.",
    );
    for (const [i, line] of match[0].entries()) {
      const src = a[i],
        dst = b[i];
      requireArt(src && dst && !edits.has(line.at));
      const points = (n: Anchor, prev: Anchor | undefined) => {
        if (line.nums.length === 2) return [n.p];
        requireArt(prev);
        const c1 = prev.out ?? prev.p,
          c2 = n.in ?? n.p;
        return line.nums.length === 6
          ? [c1, c2, n.p]
          : [line.op.toLowerCase() === "v" ? c2 : c1, n.p];
      };
      const orig = points(src, a[i - 1]),
        target = points(dst, b[i - 1]);
      const nums = line.nums.map((v, k) => {
        const j = Math.floor(k / 2),
          p = orig[j],
          q = target[j],
          axis = k % 2 === 0 ? 0 : 1;
        requireArt(p && q && close(v + line.offset[axis], project(p)[axis]));
        return number(v + project(q)[axis] - project(p)[axis]);
      });
      edits.set(line.at, {
        end: line.end,
        raw: nums.join(" ") + " " + line.op,
      });
    }
  }
  let start = 0,
    out = "";
  for (const [i, edit] of [...edits].sort(([a], [b]) => a - b)) {
    out += s.slice(start, i) + edit.raw;
    start = edit.end;
  }
  return out + s.slice(start);
}

// Illustrator can store the editable path again on %_ lines. The importer
// may select that definition over the drawn path, hiding a stale private
// record from a comparison of the two imported models. Check the recorded
// anchors and Bézier controls directly, including every alternate record.
function checkEpsPoints(program: string, display: string, box: Space) {
  const start = program.lastIndexOf("%%EndSetup");
  const printed = display.slice(
    display.indexOf("%%EndPageSetup"),
    display.indexOf("%ADOBeginClientInjection: EndPageContent"),
  );
  requireArt(start >= 0 && printed.length > 0);
  const key = (x: number, y: number) =>
    Math.floor(x * 20) + ":" + Math.floor(y * 20);
  const page = new Map<string, Point[]>();
  let points = 0,
    work = 4000000;
  for (const editing of [false, true]) {
    const section = editing ? program.slice(start) : printed;
    for (const line of section.split(/[\r\n]/)) {
      const m = /^([-.\d ]+) ([A-Za-z]+)$/.exec(line.replace(/^%_/, "").trim());
      if (!m?.[1] || !m[2]) continue;
      const op = m[2];
      if (
        !(
          editing ? /^[mLlCcVvYy]$/ : /^(?:mo|li|cv|moveto|lineto|curveto)$/
        ).test(op)
      )
        continue;
      const nums = m[1].trim().split(/ +/).map(Number);
      requireArt(
        [2, 4, 6].includes(nums.length) && nums.every(Number.isFinite),
      );
      for (let i = 0; i < nums.length; i += 2) {
        requireArt(++points <= 200000);
        const x = Number(nums[i]),
          y = Number(nums[i + 1]);
        if (!editing) {
          const cell = key(x, y);
          const list = page.get(cell) ?? [];
          list.push([x, y]);
          page.set(cell, list);
          continue;
        }
        const target: Point = [x - box.left, box.top - y];
        let found = false;
        search: for (const dx of [-0.05, 0, 0.05])
          for (const dy of [-0.05, 0, 0.05]) {
            for (const candidate of page.get(
              key(target[0] + dx, target[1] + dy),
            ) ?? []) {
              requireArt(--work >= 0);
              if (same(target, candidate)) {
                found = true;
                break search;
              }
            }
          }
        requireArt(
          found,
          "The EPS editing records and printed artwork disagree.",
        );
      }
    }
  }
  requireArt(page.size > 0);
}

export function assess(source: Paired, doc: Drawing, eps: boolean) {
  const pgf = source.program;
  const bounds =
    /^%AI3_Cropmarks:\s*([-.\d]+) ([-.\d]+) ([-.\d]+) ([-.\d]+)/m.exec(pgf);
  const board = doc.artboards[0]?.rect;
  requireArt(
    bounds &&
      board &&
      doc.artboards.length === 1 &&
      board.x0 === 0 &&
      board.y0 === 0,
  );
  const box: Space = {
    left: Number(bounds[1]),
    top: Number(bounds[4]),
    width: board.x1,
    height: board.y1,
    eps,
  };
  requireArt(
    close(Number(bounds[3]) - box.left, box.width) &&
      close(box.top - Number(bounds[2]), box.height),
  );
  requireArt(
    doc.layers.length > 0 &&
      doc.layers.length === pgf.match(/^%AI5_BeginLayer/gm)?.length,
  );
  requireArt(
    !/\/(?:AI11Text\s*:|SymbolInstance\s*:)|%AI5_Begin(?:Raster|Place)|%AI24_LargeCanvasScale:\s*10/.test(
      pgf.slice(pgf.lastIndexOf("%%EndSetup")),
    ),
  );
  const begin = pgf.lastIndexOf("%AI5_BeginLayer"),
    end = pgf.lastIndexOf("LB");
  requireArt(
    begin > 0 && end > begin && /^LB\s*%AI5_EndLayer/.test(pgf.slice(end)),
  );
  const layer = doc.layers.at(-1);
  requireArt(layer && !layer.locked && layer.visible !== false);
  if (eps) {
    requireArt(
      source.display.includes(
        "1  -1  scale 0 -" + number(box.height) + " translate",
      ) && source.display.includes("%ADOBeginClientInjection: EndPageContent"),
    );
    checkEpsPoints(pgf, source.display, box);
  } else {
    requireArt(!/\b(?:Do|BT|BI)\b/.test(source.display));
  }
  return { box, begin, end };
}

export async function patchDrawing(
  source: Paired,
  base: Drawing,
  next: Drawing,
  eps: boolean,
) {
  const { box, begin, end } = assess(source, base, eps);
  requireArt(
    equal(fixed(base), fixed(next)) &&
      base.layers.length === next.layers.length &&
      equal(base.layers.slice(0, -1), next.layers.slice(0, -1)),
  );
  const original = base.layers.at(-1),
    layer = next.layers.at(-1);
  requireArt(original && layer && equal(shape(original), shape(layer)));
  const old = original.kind.children,
    now = layer.kind.children;
  requireArt(old && now && now.length >= old.length);
  const extra = now.slice(old.length);
  const before = flatten(old),
    after = flatten(now.slice(0, old.length));
  const changes: Change[] = [];
  requireArt(before.length === after.length);
  for (const [i, a] of before.entries()) {
    const b = after[i];
    requireArt(b && equal(shape(a), shape(b)));
    requireArt(
      equal(
        a.kind.children?.map((n) => n.id),
        b.kind.children?.map((n) => n.id),
      ),
    );
    if (equal(a.kind.path, b.kind.path)) continue;
    requireArt(
      !a.kind.live &&
        !a.locked &&
        a.visible !== false &&
        a.kind.path?.subpaths.length === 1 &&
        b.kind.path?.subpaths.length === 1,
    );
    const prev = a.kind.path.subpaths[0],
      cur = b.kind.path.subpaths[0];
    requireArt(
      prev &&
        cur &&
        prev.closed === cur.closed &&
        prev.anchors.length === cur.anchors.length,
    );
    for (const [j, x] of prev.anchors.entries()) {
      const y = cur.anchors[j];
      requireArt(
        y &&
          inside(y.p, box) &&
          equal(except(x, "p", "in", "out"), except(y, "p", "in", "out")) &&
          !!x.in === !!y.in &&
          !!x.out === !!y.out,
      );
    }
    changes.push({ a: prev.anchors, b: cur.anchors });
  }
  requireArt(extra.length + changes.length > 0);
  const added = extra.map((n) => addition(n, box));
  const body = modify(source.program.slice(begin, end), changes, box, true);
  const newline = body.includes("\r\n")
    ? "\r\n"
    : body.includes("\r")
      ? "\r"
      : "\n";
  const program =
    source.program.slice(0, begin) +
    body +
    added
      .map((c) => c.data)
      .join("")
      .replaceAll("\n", newline) +
    source.program.slice(end);
  let display = modify(source.display, changes, box, false);
  if (added.length) {
    const operations = added.map((c) => c.print).join("");
    if (eps) {
      const at = display.indexOf("%ADOBeginClientInjection: EndPageContent");
      display = display.slice(0, at) + operations + display.slice(at);
    } else {
      const optional = /\/OC (\/\w+) BDC/.exec(display);
      const over = optional
        ? "/OC " + optional[1] + " BDC\n" + operations + "EMC\n"
        : operations;
      display = "q\n" + display + "\nQ\n" + over;
    }
  }
  requireArt(display !== source.display && program !== source.program);
  if (eps) checkEpsPoints(program, display, box);
  return source.write(program, display);
}

export function unchanged(a: Drawing, b: Drawing) {
  return equal(fixed(a), fixed(b)) && equal(a.layers, b.layers);
}
function signature(d: Drawing) {
  return flatten(d.layers).map((n) => ({
    type: n.kind.type,
    children: n.kind.children?.length ?? 0,
    name: n.name ?? "",
    paths: n.kind.path?.subpaths.map((s) => s.closed),
    text: (n.kind as { runs?: { text: string }[] }).runs
      ?.map((r) => r.text)
      .join(""),
  }));
}
function geometry(d: Drawing) {
  return flatten(d.layers).flatMap(
    (n) =>
      n.kind.path?.subpaths.map((s) => ({
        node: n,
        anchors: s.anchors,
        closed: s.closed,
      })) ?? [],
  );
}
function matches(a: Anchor[], b: Anchor[]) {
  return (
    a.length === b.length &&
    a.every((x, i) => {
      const y = b[i];
      return (
        y &&
        same(x.p, y.p) &&
        same(x.in ?? x.p, y.in ?? y.p) &&
        same(x.out ?? x.p, y.out ?? y.p)
      );
    })
  );
}
function paints(n: Node) {
  return (n.appearance?.items ?? []).map((i) => item.safeParse(i));
}
function samePaint(a: Node, b: Node) {
  const left = paints(a),
    right = paints(b);
  return (
    left.length === right.length &&
    left.every((v, i) => {
      if (!v.success) return true;
      const t = right[i]?.data;
      if (
        !t ||
        v.data.kind !== t.kind ||
        !close(v.data.width ?? 1, t.width ?? 1, 0.005)
      )
        return false;
      const c = v.data.paint.color,
        d = t.paint.color;
      return (
        close(c.r, d.r, 0.002) &&
        close(c.g, d.g, 0.002) &&
        close(c.b, d.b, 0.002)
      );
    })
  );
}
export function verifyArtwork(
  expected: Drawing,
  decoded: Drawing,
  display: Drawing,
  base?: Drawing,
) {
  const message =
    "The saved paths or appearance did not reopen correctly. Undo the incompatible edit before saving.";
  requireArt(
    expected.artboards.length === decoded.artboards.length &&
      expected.artboards.length === display.artboards.length,
    message,
  );
  for (const [i, a] of expected.artboards.entries()) {
    const board = decoded.artboards[i]?.rect;
    requireArt(
      board &&
        close(a.rect.x1 - a.rect.x0, board.x1 - board.x0) &&
        close(a.rect.y1 - a.rect.y0, board.y1 - board.y0),
      message,
    );
  }
  requireArt(equal(signature(expected), signature(decoded)), message);
  const paths = geometry(expected),
    reopen = geometry(decoded),
    printed = geometry(display);
  const initial = base && new Map(geometry(base).map((p) => [p.node.id, p]));
  const relevant = paths.filter((p, i) => {
    const q = reopen[i];
    requireArt(
      q && matches(p.anchors, q.anchors) && samePaint(p.node, q.node),
      message,
    );
    const prev = initial?.get(p.node.id);
    return !prev || !matches(p.anchors, prev.anchors);
  });
  if (paths.length && !printed.length) requireArt(false, message);
  // Check each changed source path against the flattened drawing as well.
  // Open strokes may lose redundant coincident anchors on the page.
  if (base) {
    const simple = (points: Anchor[]) =>
      points
        .map((a) => a.p)
        .filter((p, i, s) => !i || !same(p, s[i - 1] ?? p, 0.00001));
    const seen = printed.map((p) => simple(p.anchors));
    for (const changed of relevant) {
      const target = simple(changed.anchors);
      requireArt(
        seen.some((s, index) => {
          if (s.length !== target.length) return false;
          const paint = printed[index];
          if (!paint || !samePaint(changed.node, paint.node)) return false;
          // Flattened paths may have reversed winding. Check the same
          // anchors in either order, allowing only source rounding.
          return (
            target.every((pt, i) => s[i] && same(pt, s[i], 0.025)) ||
            target.every((pt, i) => {
              const q = s[s.length - i - 1];
              return q && same(pt, q, 0.025);
            })
          );
        }),
        message,
      );
    }
  }
}

// Illustrator can rotate the first anchor or reverse winding in the printed
// version. Match anchor sets in artwork space rather than comparing counts or
// trusting dates. A one-point unpainted path may have no printed counterpart.
export function comparePrograms(art: Drawing, print: Drawing) {
  const key = (x: number, y: number) =>
    Math.floor(x * 20) + ":" + Math.floor(y * 20);
  const buckets = new Map<string, Set<number>>();
  const pages = geometry(print);
  for (const [i, p] of pages.entries()) {
    for (const {
      p: [x, y],
    } of p.anchors) {
      const id = key(x, y);
      let list = buckets.get(id);
      if (!list) {
        list = new Set();
        buckets.set(id, list);
      }
      list.add(i);
    }
  }
  const used = new Set<number>();
  let budget = 4000000;
  for (const path of geometry(art)) {
    const first = path.anchors[0];
    if (!first || path.anchors.length < 2) continue;
    const candidates = new Set<number>();
    for (const dx of [-0.05, 0, 0.05])
      for (const dy of [-0.05, 0, 0.05]) {
        const ids = buckets.get(key(first.p[0] + dx, first.p[1] + dy));
        if (ids) for (const i of ids) candidates.add(i);
      }
    let matched = false;
    for (const i of candidates) {
      const q = pages[i];
      if (!q || used.has(i)) continue;
      budget -= path.anchors.length * q.anchors.length;
      requireArt(budget >= 0);
      if (
        !path.anchors.every((a) => q.anchors.some((b) => same(a.p, b.p))) ||
        !q.anchors.every((a) => path.anchors.some((b) => same(a.p, b.p)))
      )
        continue;
      if (
        path.node.appearance?.items.some(
          (v) => item.safeParse(v).data?.kind === "stroke",
        ) &&
        !samePaint(path.node, q.node)
      )
        continue;
      used.add(i);
      matched = true;
      break;
    }
    requireArt(matched, "The editable paths and printed artwork disagree.");
  }
  requireArt(
    pages.every((p, i) => used.has(i) || p.anchors.length < 2),
    "The printed artwork has unmatched paths.",
  );
}
