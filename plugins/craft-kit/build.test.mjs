import assert from "node:assert/strict";
import test from "node:test";
import { entryOf, page, patchGlue } from "./build.mjs";

// The shape wasm-bindgen writes for location.search and the default engine address.
const search = (name) =>
  "    " +
  name +
  ": function() { return handleError(function (arg0, arg1) {\n" +
  "        const ret = arg1.search;\n" +
  "        const ptr1 = passStringToWasm0(ret);\n";
const address =
  "module_or_path = new URL('gridcraft-web-1a2b_bg.wasm', import.meta.url);\n";
const glue = search("__wbg_search_0f1e2d3c") + address;

test("the glue reads the screen's query and never resolves its own engine address", () => {
  const patched = patchGlue(glue);
  assert.match(
    patched,
    /const ret = \(globalThis\.__workSystemCraftSearch \?\? ""\);/,
  );
  assert.doesNotMatch(patched, /arg1\.search/);
  assert.match(patched, /module_or_path = undefined;/);
});

test("a glue the kit doesn't recognize stops the build", () => {
  assert.throws(() => patchGlue(address), /location\.search binding.*found 0/);
  assert.throws(
    () =>
      patchGlue(
        search("__wbg_search_aa") + search("__wbg_search_bb") + address,
      ),
    /found 2/,
  );
  assert.throws(
    () => patchGlue(search("__wbg_search_aa")),
    /default wasm address.*found 0/,
  );
});

test("the release page names its glue and engine", () => {
  const html =
    "<script type=\"module\">import init from './gridcraft-web-1a2b.js';\n" +
    "init({ module_or_path: './gridcraft-web-1a2b_bg.wasm' });</script>";
  assert.deepEqual(entryOf(html), {
    glue: "gridcraft-web-1a2b.js",
    wasm: "gridcraft-web-1a2b_bg.wasm",
  });
  assert.throws(() => entryOf("<html></html>"), /Unexpected index\.html/);
});

test("a screen page escapes its title and keeps script and style inline", () => {
  const html = page({
    title: 'A <b>&"',
    body: "<main></main>",
    script: "c2NyaXB0",
    style: "c3R5bGU=",
  });
  assert.match(html, /<title>A &#60;b&#62;&#38;&#34;<\/title>/);
  assert.match(
    html,
    /<link rel="stylesheet" href="data:text\/css;base64,c3R5bGU=">/,
  );
  assert.match(
    html,
    /<script type="application\/octet-stream">c2NyaXB0<\/script><script>/,
  );
  assert.doesNotMatch(html, /src="data:text\/javascript/);
  assert.match(html, /new TextDecoder/);
});

test("alternate wasm-bindgen glue uses the same query contract", () => {
  const patched = patchGlue(
    glue.replace("arg1.search", "getObject(arg1).search"),
  );
  assert.match(patched, /__workSystemCraftSearch/);
  assert.doesNotMatch(patched, /getObject/);
});
