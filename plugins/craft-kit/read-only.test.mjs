import assert from "node:assert/strict";
import test from "node:test";
import { editsOnKey, shortcutMatcher } from "./read-only.ts";

const key = (key, mods = {}) => ({
  key,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  isComposing: false,
  ...mods,
});

test("typing and deleting edit a read-only file", () => {
  for (const pressed of ["a", "1", "=", "Backspace", "Delete", "F2", "Process"])
    assert.equal(editsOnKey(key(pressed)), true, pressed);
  assert.equal(editsOnKey(key("a", { isComposing: true })), true);
  assert.equal(editsOnKey(key(" ")), true);
});

test("moving, selecting and copying don't edit", () => {
  for (const pressed of [
    "ArrowDown",
    "Tab",
    "Enter",
    "Escape",
    "PageUp",
    "Shift",
    "Meta",
  ])
    assert.equal(editsOnKey(key(pressed)), false, pressed);
  assert.equal(editsOnKey(key(" ", { shiftKey: true })), false);
  for (const pressed of ["c", "a", "f", "g", "ArrowRight"])
    assert.equal(editsOnKey(key(pressed, { metaKey: true })), false, pressed);
  assert.equal(editsOnKey(key("C", { ctrlKey: true, shiftKey: true })), false);
});

test("app shortcuts that change the file edit", () => {
  for (const pressed of ["b", "v", "x", "z", "d"])
    assert.equal(editsOnKey(key(pressed, { metaKey: true })), true, pressed);
});

test("a shortcut matches only its own modifiers", () => {
  const matches = shortcutMatcher(["Cmd+S", "Ctrl+Shift+S", "Alt+F4", ""]);
  assert.equal(matches(key("s", { metaKey: true })), true);
  assert.equal(matches(key("s", { ctrlKey: true })), true);
  assert.equal(matches(key("S", { metaKey: true, shiftKey: true })), true);
  assert.equal(matches(key("s")), false);
  assert.equal(matches(key("s", { metaKey: true, altKey: true })), false);
  assert.equal(matches(key("F4", { altKey: true })), true);
  assert.equal(matches(key("F4")), false);
});

test("alternative Mod shortcuts never reserve the letters a member types", () => {
  const match = shortcutMatcher(["Mod+O / Mod+F12", "Super+V", "Mod+/"]);
  assert.equal(match(key("o")), false);
  assert.equal(match(key("v")), false);
  assert.equal(match(key("o", { metaKey: true })), true);
  assert.equal(match(key("F12", { ctrlKey: true })), true);
  assert.equal(match(key("/", { metaKey: true })), true);
});
