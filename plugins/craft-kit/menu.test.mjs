import assert from "node:assert/strict";
import test from "node:test";
import {
  acceptsFileAction,
  describeFileAction,
  needsMenuFallback,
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
