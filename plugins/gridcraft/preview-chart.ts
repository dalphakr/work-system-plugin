import type { Worksheet } from "./preview-excel.ts";
import {
  children,
  first,
  position,
  type spreadsheetParts,
} from "./preview-package.ts";
import { type Cell, unavailable } from "./preview-table.ts";

// Referenced values must come from the visible, current workbook. Chart caches
// can contain old values even after a row, column or sheet has been hidden.
function points(
  node: Element | undefined,
  sheets: Worksheet[],
): (Cell | undefined)[] {
  const ref = first(node, "f")?.textContent;
  if (!ref) return [];
  const match = /^(?:'((?:[^']|'')+)'|([^!']+))!([^:]+)(?::([^:]+))?$/.exec(
    ref,
  );
  if (!match?.[3]) unavailable();
  const name = match[1]?.replaceAll("''", "'") ?? match[2];
  const sheet = sheets.find((s) => s.name === name);
  if (!sheet) unavailable();
  const start = position(match[3]),
    end = position(match[4] ?? match[3]);
  const rows = end.row - start.row,
    cols = end.col - start.col;
  if (rows < 0 || cols < 0 || (rows && cols) || rows + cols >= 512)
    unavailable();
  return Array.from({ length: 1 + rows + cols }, (_, i) => {
    const r = start.row + (rows ? i : 0),
      c = start.col + (cols ? i : 0);
    if (sheet.hiddenRows.has(r) || sheet.hiddenCols.has(c)) return undefined;
    return sheet.cells.get(r)?.get(c) ?? { text: "" };
  });
}

function label(node: Element | undefined, sheets: Worksheet[]) {
  if (!node) return "";
  if (first(node, "f")) return points(node, sheets)[0]?.text ?? "";
  return (
    children(node, "v")[0]?.textContent ??
    Array.from(node.getElementsByTagNameNS("*", "t"))
      .map((t) => t.textContent)
      .join("")
  );
}

function draw(root: Element, sheets: Worksheet[]) {
  const plot = first(root, "plotArea");
  const kinds = Array.from(plot?.children ?? []).filter((item) =>
    item.localName.endsWith("Chart"),
  );
  const kind = kinds[0];
  if (
    !kind ||
    kinds.length !== 1 ||
    !["lineChart", "barChart", "pieChart", "doughnutChart"].includes(
      kind.localName,
    )
  )
    unavailable();
  const series = children(kind, "ser");
  if (!series.length || series.length > 16) unavailable();
  const names = series.map((item) => label(first(item, "tx"), sheets));
  const data = series.map((item) => points(first(item, "val"), sheets));
  const categories = points(first(series[0], "cat"), sheets);
  const count = data[0]?.length ?? 0;
  if (
    !count ||
    data.some((values) => values.length !== count) ||
    (categories.length && categories.length !== count)
  )
    unavailable();
  const rows = Array.from({ length: count }, (_, i) => ({
    category: categories.length ? categories[i]?.text : String(i + 1),
    cells: data.map((values) => values[i]),
  })).filter(
    (row) =>
      row.category !== undefined &&
      row.cells.some((c) => c?.number !== undefined),
  );
  if (!rows.length) unavailable();

  const figure = document.createElement("figure");
  const title = label(first(first(root, "chart"), "title"), sheets);
  if (title) {
    const caption = document.createElement("figcaption");
    caption.textContent = title;
    figure.append(caption);
  }
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  figure.append(svg);
  function add(
    tag: string,
    attrs: Record<string, string | number>,
    text?: string,
  ) {
    const el = document.createElementNS(ns, tag);
    for (const [key, value] of Object.entries(attrs))
      el.setAttribute(key, String(value));
    if (text) el.textContent = text;
    svg.append(el);
    return el;
  }
  const color = (i: number) => `var(--chart-${1 + (i % 5)})`;
  function mark(el: Element, description: string) {
    const tooltip = document.createElementNS(ns, "title");
    tooltip.textContent = description;
    el.append(tooltip);
    el.setAttribute("aria-label", description);
  }

  if (kind.localName === "pieChart" || kind.localName === "doughnutChart") {
    const sum = rows.reduce((n, row) => n + (row.cells[0]?.number ?? 0), 0);
    if (data.length !== 1 || !(sum > 0) || !Number.isFinite(sum)) unavailable();
    const donut = kind.localName === "doughnutChart";
    const radius = donut ? 75 : 50;
    const length = 2 * Math.PI * radius;
    let offset = 0;
    svg.setAttribute(
      "viewBox",
      `0 0 620 ${Math.max(240, rows.length * 24 + 24)}`,
    );
    rows.forEach(({ category, cells }, i) => {
      const cell = cells[0];
      if (!cell || cell.number === undefined || cell.number < 0) unavailable();
      const arc = (length * cell.number) / sum;
      const name = `${category} · ${cell.text}`;
      mark(
        add("circle", {
          cx: 120,
          cy: 120,
          r: radius,
          fill: "none",
          stroke: color(i),
          "stroke-width": donut ? 50 : 100,
          "stroke-dasharray": `${arc} ${length}`,
          "stroke-dashoffset": -offset,
          transform: "rotate(-90 120 120)",
        }),
        name,
      );
      offset += arc;
      add("rect", {
        x: 244,
        y: 18 + i * 24,
        width: 12,
        height: 12,
        fill: color(i),
      });
      add("text", { x: 264, y: 29 + i * 24, fill: "currentColor" }, name);
    });
    return figure;
  }
  const grouping = first(kind, "grouping")?.getAttribute("val");
  if (grouping && !["clustered", "standard"].includes(grouping)) unavailable();
  const values = data.flatMap((values) => values.map((c) => c?.number ?? 0));
  const min = Math.min(0, ...values),
    max = Math.max(0, ...values);
  if (!Number.isFinite(max - min)) unavailable();
  const y = (n: number) => 36 + (180 * (max - n)) / (max - min || 1);
  const step = Math.max(140, series.length * 22, 520 / rows.length);
  const width = 88 + step * rows.length;
  svg.setAttribute("viewBox", `0 0 ${width} 256`);
  svg.style.minWidth = `${width}px`;
  svg.setAttribute("height", "256");
  for (const n of new Set([max, 0, min])) {
    add("line", {
      x1: 80,
      x2: width,
      y1: y(n),
      y2: y(n),
      stroke: "var(--input)",
    });
    add(
      "text",
      { x: 72, y: y(n) + 4, fill: "currentColor", "text-anchor": "end" },
      n.toLocaleString("en-US"),
    );
  }
  const center = (i: number) => 80 + step * (i + 0.5);
  rows.forEach((row, i) => {
    const text = row.category ?? "";
    const el = add(
      "text",
      { x: center(i), y: 242, fill: "currentColor", "text-anchor": "middle" },
      text.length > 17 ? `${text.slice(0, 16)}…` : text,
    );
    mark(el, text);
  });
  names.forEach((name, k) => {
    const dx = Math.min(40, (step * 0.72) / data.length);
    if (name) {
      add("rect", {
        x: 80 + 140 * k,
        y: 6,
        width: 12,
        height: 12,
        fill: color(k),
      });
      add("text", { x: 100 + 140 * k, y: 17, fill: "currentColor" }, name);
    }
    rows.forEach(({ category, cells }, i) => {
      const cell = cells[k];
      if (!cell || cell.number === undefined) return;
      const top = y(cell.number);
      let el: Element;
      if (kind.localName === "lineChart") {
        const last = rows[i - 1]?.cells[k]?.number;
        if (last !== undefined)
          add("line", {
            x1: center(i - 1),
            x2: center(i),
            y1: y(last),
            y2: top,
            stroke: color(k),
            "stroke-width": 2,
          });
        el = add("circle", { cx: center(i), cy: top, r: 4, fill: color(k) });
      } else {
        el = add("rect", {
          x: center(i) + dx * (k - data.length / 2),
          y: Math.min(y(0), top),
          width: dx - 2,
          height: Math.abs(top - y(0)),
          fill: color(k),
        });
      }
      mark(el, `${category} ${name} ${cell.text}`);
    });
  });
  return figure;
}

export async function chartsFor(
  source: ReturnType<typeof spreadsheetParts>,
  path: string,
  sheets: Worksheet[],
  sheet: Worksheet,
) {
  const drawing = await source.xml(path);
  const figures: HTMLElement[] = [];
  const charts = Array.from(drawing.getElementsByTagNameNS("*", "chart"));
  if (!charts.length) return figures;
  if (charts.length > 32) unavailable();
  const resolve = await source.links(path);
  for (const chart of charts) {
    const anchor = chart.closest("twoCellAnchor,oneCellAnchor,absoluteAnchor");
    const from = first(anchor ?? undefined, "from");
    if (
      sheet.hiddenRows.has(Number(first(from, "row")?.textContent) + 1) ||
      sheet.hiddenCols.has(Number(first(from, "col")?.textContent) + 1) ||
      /^(1|true)$/.test(
        first(anchor ?? undefined, "cNvPr")?.getAttribute("hidden") ?? "",
      )
    )
      continue;
    try {
      const graph = await source.xml(resolve(chart));
      figures.push(draw(graph, sheets));
    } catch {
      const note = document.createElement("p");
      note.textContent = "Chart preview unavailable.";
      figures.push(note);
    }
  }
  return figures;
}
