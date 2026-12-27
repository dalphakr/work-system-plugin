import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { zstdDecompressSync } from "node:zlib";
import { openArtwork } from "./artwork.ts";
import {
  binary,
  bytes,
  checkedOverwrite,
  container,
  generatedArtwork,
  markArtwork,
} from "./artwork-container.ts";
import {
  assess,
  comparePrograms,
  patchDrawing,
  verifyArtwork,
} from "./artwork-model.ts";
import manifest from "./plugin.json" with { type: "json" };

const seed = await readFile("templates/Blank.ai");
test("AI is the single drawing starter with independent page and editing data", async () => {
  const types = manifest.extensions["work-system"].fileTypes;
  assert.deepEqual(
    types.filter((f) => f.preferred).map((f) => f.extension),
    ["ai", "eps"],
  );
  assert.deepEqual(
    types.filter((f) => f.template).map((f) => [f.name, f.template]),
    [["Vector artwork", "templates/Blank.ai"]],
  );
  const source = binary(seed);
  assert.ok(await generatedArtwork(source));
  assert.match(source, /^%PDF-1\./);
  assert.match(source, /\/MediaBox\s*\[\s*0 0 800 600\s*\]/);
  assert.match(source, /\/PieceInfo\s*<<\s*\/Illustrator/);
  assert.doesNotMatch(
    source,
    /\/EmbeddedFile|\.vectorcraft|\/Author|\/OpenAction|\/Encrypt|\/ObjStm/,
  );
  const tag = "%AI24_ZStandard_Data";
  const native = zstdDecompressSync(
    seed.subarray(
      source.indexOf(tag) + tag.length,
      source.indexOf("\nendstream", source.indexOf(tag)),
    ),
  ).toString();
  assert.match(native, /%AI5_BeginLayer/);
  assert.match(native, /\(ArtboardArray\)/);
  assert.doesNotMatch(native, /VectorCraft|\/Users\/|\d+ [mL]$/m);
  await assert.rejects(generatedArtwork(source.replace("800", "900")));
  await assert.rejects(markArtwork(bytes("%PDF-1.5\nstartxref\n0\n%%EOF")));
});
function segment(x) {
  return {
    id: 2,
    kind: {
      type: "path",
      path: {
        subpaths: [
          { closed: false, anchors: [{ p: [x, 20] }, { p: [x + 15, 30] }] },
        ],
      },
    },
    appearance: {
      items: [
        {
          kind: "stroke",
          width: 2,
          paint: { type: "solid", color: { model: "rgb", r: 0, g: 0, b: 0 } },
        },
      ],
    },
  };
}
function drawing(x = 10) {
  return {
    color_mode: "Rgb",
    artboards: [{ rect: { x0: 0, y0: 0, x1: 100, y1: 60 } }],
    layers: [{ id: 1, kind: { type: "layer", children: [segment(x)] } }],
  };
}
function fixture(eps = false) {
  return {
    program:
      "%AI3_Cropmarks: 0 -60 100 0\n%%EndSetup\n%AI5_BeginLayer\n10 -20 m\n25 -30 L\nS\n%_/Dictionary : (Opaque) ,\nLB\n%AI5_EndLayer--\n",
    display: eps
      ? "%%EndPageSetup\n1  -1  scale 0 -60 translate\n10 20 mo\n25 30 li\n%ADOBeginClientInjection: EndPageContent"
      : "q 1 0 0 1 5 0 cm\n5 40 m\n20 30 l\nS\nQ\n",
    write: (a, b) => [a, b],
  };
}
test("an existing stroke moves on both pages and opaque source data survives", async () => {
  for (const eps of [false, true]) {
    const [pgf, print] = await patchDrawing(
      fixture(eps),
      drawing(),
      drawing(14),
      eps,
    );
    assert.match(pgf, /14 -20 m\n29 -30 L/);
    assert.match(pgf, /\(Opaque\)/);
    assert.match(print, eps ? /14 20 mo\n29 30 li/ : /9 40 m\n24 30 l/);
  }
});
test("path insertion emits real Illustrator paths with corresponding print operators", async () => {
  const d = drawing();
  d.layers[0].kind.children.push({ ...segment(45), id: 3 });
  for (const eps of [false, true]) {
    const [pgf, print] = await patchDrawing(fixture(eps), drawing(), d, eps);
    assert.match(pgf, /45 -20 m\n60 -30 L\nS/);
    assert.match(
      print,
      eps ? /45 20 moveto\n60 30 lineto/ : /45 40 m\n60 30 l/,
    );
  }
});
test("a change to only one representation, mismatched stroke or unknown mutation fails closed", async () => {
  assert.throws(() => comparePrograms(drawing(13), drawing()));
  const other = drawing();
  other.layers[0].kind.children[0].appearance.items[0].width = 4;
  assert.throws(() => comparePrograms(other, drawing()));
  assert.throws(() => verifyArtwork(other, drawing(), drawing()));
  await assert.rejects(patchDrawing(fixture(), drawing(), other, false));
  const ambiguous = fixture();
  ambiguous.display += ambiguous.display;
  await assert.rejects(
    patchDrawing(ambiguous, drawing(), drawing(12), false),
    /unique/,
  );
  const missing = drawing();
  missing.layers[0].kind.children = [];
  await assert.rejects(patchDrawing(fixture(), drawing(), missing, false));
  await assert.rejects(container({}, "ai", "%PDF-1.6\n/Type /Sig\n%%EOF"));
  await assert.rejects(
    container({}, "eps", "%!PS-Adobe-3.0 EPSF-3.0\n%%PlateFile"),
  );
});
test("an unchanged file retains exact bytes, reopened artwork must pass both reads", async () => {
  let live = drawing();
  const seen = [];
  const page = {
    async execute(cmd, args) {
      if (cmd === "document.export") throw Error("No candidate");
      const doc = cmd === "document.save" ? live : drawing();
      if (cmd === "document.illustrator") seen.push(args.page);
      return {
        format: args.format,
        warnings: [],
        dataBase64: Buffer.from(JSON.stringify({ document: doc })).toString(
          "base64",
        ),
      };
    },
  };
  const original = seed.toString("base64");
  const save = await openArtwork(page, "ai", original, [], true);
  assert.equal(await save(), original);
  live = drawing(15);
  await assert.rejects(save(), /No candidate/);
  live = drawing();
  assert.equal(await save(), original);
  assert.deepEqual(seen, [true]);
  await assert.rejects(openArtwork(page, "ai", original, [], false));
  await assert.rejects(openArtwork(page, "ai", original, ["flattened"], true));
});

test("EPS refuses a stale private outline, including a second live definition", async () => {
  const source = fixture(true);
  const records = source.program.replace("LB", "%_10 -20 m\n%_25 -30 L\nLB");
  assert.doesNotThrow(() =>
    assess({ ...source, program: records }, drawing(), true),
  );
  for (const program of [
    records.replace("25 -30 L", "25 -34 L"),
    records.replace("%_25 -30 L", "%_25 -34 L"),
  ]) {
    assert.throws(
      () => assess({ ...source, program }, drawing(), true),
      /EPS editing records/,
    );
  }
  // A change to just one copy would create the same problem on save.
  await assert.rejects(
    patchDrawing({ ...source, program: records }, drawing(), drawing(13), true),
    /EPS editing records/,
  );
});

test("only loss-check refusals offer undo on source save", async () => {
  const mismatched = async () => comparePrograms(drawing(13), drawing());
  await assert.rejects(checkedOverwrite(mismatched), {
    name: "UnsafeOverwriteError",
    message: /^Not saved\. /,
  });
  const changed = new Error("Drawing changed while saving.");
  await assert.rejects(
    checkedOverwrite(async () => {
      throw changed;
    }),
    (error) => error === changed,
  );
  await assert.rejects(mismatched(), (e) => e.name !== "UnsafeOverwriteError");
  assert.equal(await checkedOverwrite(async () => seed), seed);
});
