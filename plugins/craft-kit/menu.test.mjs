import assert from "node:assert/strict";
import test from "node:test";
import {
  acceptsFileAction,
  describeFileAction,
  fileActions,
  needsMenuFallback,
  setFileActions,
} from "./menu.ts";

const run = () => {};
const item = {
  id: "step",
  label: "Back",
  menu: "Part 3/4",
  placement: "toolbar",
  icon: "file",
  run,
};
const wire = (action, legacy) =>
  JSON.parse(JSON.stringify(describeFileAction(action, legacy)));

test("a menu caption adds no command or placeholder icon", () => {
  const row = { ...item, icon: undefined, menuCaption: "Saved here" };
  assert.equal(wire(row).menuCaption, "Saved here");
  assert.equal(wire(row).icon, undefined);
  assert.equal(needsMenuFallback(row), true);
  assert.equal("menuCaption" in describeFileAction(row, true), false);
  for (const [icon, old] of [
    ["square", "rectangle"],
    ["penLine", "pen"],
    ["rotateCwSquare", "rotate"],
  ]) {
    assert.equal(wire({ ...row, icon }).icon, icon);
    assert.equal(wire({ ...row, icon }, true).icon, old);
  }
});

test("a live picker and its neighbors share the old dropdown on legacy hosts", () => {
  for (const navigation of ["previous", "next"]) {
    const action = { ...item, navigation };
    assert.deepEqual(wire(action), {
      id: "step",
      label: "Back",
      placement: "center",
      presentation: "icon",
      icon: navigation,
    });
    assert.deepEqual(wire(action, true), wire(item));
    assert.equal(needsMenuFallback(action), true);
  }
  const navigation = { menu: "Parts", name: "Part", current: 3, total: 4 };
  const choice = { ...item, navigation, label: "Two", id: "two" };
  const modern = wire(choice);
  assert.deepEqual(modern.counter, { current: 3, total: 4 });
  assert.equal(modern.menuValue, "Part");
  assert.equal(modern.menu, "Parts");
  assert.equal(modern.placement, "center");
  assert.equal(wire(choice, true).menu, "Part 3/4");
  assert.equal(acceptsFileAction(choice, undefined), true);
  assert.equal(acceptsFileAction(choice, 3), false);
});

test("only an enabled numeric input takes a bounded one-based value", () => {
  const page = {
    id: "unit",
    label: "Unit",
    placement: "center",
    counter: { current: 2, total: 8 },
    run,
  };
  for (const value of [0, 9, 2.5, "1", undefined, Number.NaN])
    assert.equal(acceptsFileAction(page, value), false);
  for (const value of [1, 8])
    assert.equal(acceptsFileAction(page, value), true);
  assert.equal(acceptsFileAction({ ...page, disabled: true }, 1), false);
  assert.equal(acceptsFileAction(page, undefined, true), true);
  assert.equal(acceptsFileAction(page, 1, true), false);
  assert.equal(wire(page, true).placement, "toolbar");
  assert.equal(wire(page, true).counter, undefined);
  assert.deepEqual(wire(page).counter, page.counter);
});

test("menu hints, row icons, state and zoom survive without leaking callbacks", () => {
  const command = {
    ...item,
    menuIcon: "plus",
    icon: "betweenHorizontalStart",
    separator: true,
    checked: true,
    shortcut: "⌘K",
    extra: 123,
  };
  const { run: _run, extra: _extra, ...description } = command;
  assert.deepEqual(wire(command), description);
  assert.deepEqual(wire(command, true), { ...wire(item), icon: "plus" });
  assert.equal(
    wire({ ...item, placement: "center", menuValue: "88%" }).menuValue,
    "88%",
  );
  assert.equal(needsMenuFallback(item), false);
  assert.deepEqual(
    structuredClone(describeFileAction(item)),
    describeFileAction(item, true),
  );
});

test("menu paths, strips and swatches describe fixed choices without callback or parameter data", () => {
  const parent = { label: "Tint", icon: "palette", separator: true };
  const chip = {
    ...item,
    icon: undefined,
    menuPath: [{ ...parent, run, params: { id: "private" } }],
    swatch: "#ff00FF",
    swatchGroup: "Theme",
    checked: true,
  };
  const button = { ...item, icon: "bold", shortcut: "⌘B", menuRow: "icons" };
  const cell = {
    ...item,
    icon: undefined,
    menuCell: { column: 3, row: 2, value: 123, run },
  };
  assert.deepEqual(structuredClone(describeFileAction(cell)).menuCell, {
    column: 3,
    row: 2,
  });
  assert.deepEqual(wire(chip).menuPath, [parent]);
  assert.equal(wire(chip).swatch, "#ff00FF");
  assert.equal(wire(chip).swatchGroup, "Theme");
  assert.equal(wire(button).menuRow, "icons");
  for (const row of [button, chip, cell]) {
    assert.equal(needsMenuFallback(row), true);
    assert.equal(acceptsFileAction(row, 1), false);
    assert.equal(acceptsFileAction(row, undefined), true);
    for (const key of [
      "menuPath",
      "menuRow",
      "menuCell",
      "swatch",
      "swatchGroup",
    ])
      assert.equal(key in describeFileAction(row, true), false);
  }
  for (const icon of [
    "command",
    "folderOpen",
    "archiveRestore",
    "panelBottom",
    "workflow",
    "layoutPanelTop",
    "unlinkChain",
  ]) {
    assert.equal(wire({ ...item, icon }).icon, icon);
    assert.notEqual(wire({ ...item, icon }, true).icon, icon);
  }
});

test("replacing an owner keeps both callback lists live and disposal is scoped", () => {
  const first = setFileActions("first", [item]);
  const old = setFileActions("second", [item], []);
  const chip = {
    ...item,
    id: "tint",
    swatch: "#abcdef",
    swatchGroup: "Colors",
  };
  const picker = { ...item, id: "chooser" };
  const flat = [picker];
  const clear = setFileActions("second", [chip], flat);
  flat.length = 0;
  old();
  assert.deepEqual(fileActions(), [item, chip]);
  assert.deepEqual(fileActions(true), [item, picker]);
  first();
  assert.deepEqual(fileActions(true), [picker]);
  clear();
  assert.deepEqual(fileActions(), []);
  assert.deepEqual(fileActions(true), []);
  const reset = setFileActions("picker", [
    chip,
    { ...item, id: "size", menuCell: { column: 1, row: 1 } },
    picker,
  ]);
  assert.deepEqual(fileActions(true), [picker]);
  reset();
});
