import assert from "node:assert/strict";
import test from "node:test";
import { hostShortcut } from "./host-keys.ts";

const key = (code, mods = {}) => ({
  code,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});
const cmd = { metaKey: true };

test("the shell's shortcuts go to the host", () => {
  for (const code of [
    "KeyT",
    "KeyW",
    "KeyK",
    "KeyN",
    "KeyS",
    "KeyY",
    "KeyR",
    "Comma",
    "BracketLeft",
    "Digit1",
    "Digit9",
  ])
    assert.equal(hostShortcut(key(code, cmd)), true, code);
  for (const code of ["KeyT", "KeyI", "KeyC", "KeyJ", "BracketRight"])
    assert.equal(
      hostShortcut(key(code, { ...cmd, shiftKey: true })),
      true,
      code,
    );
  assert.equal(hostShortcut(key("ArrowLeft", { ...cmd, altKey: true })), true);
  assert.equal(hostShortcut(key("KeyT", { ctrlKey: true })), true);
  assert.equal(hostShortcut(key("Digit6", { ctrlKey: true })), true);
});

test("the web app's Ctrl+Alt stands for Cmd", () => {
  assert.equal(
    hostShortcut(key("KeyW", { ctrlKey: true, altKey: true })),
    true,
  );
  assert.equal(
    hostShortcut(key("KeyB", { ctrlKey: true, altKey: true })),
    false,
  );
});

test("editing keys, Find and Escape stay with the app", () => {
  for (const code of [
    "KeyZ",
    "KeyB",
    "KeyC",
    "KeyV",
    "KeyX",
    "KeyF",
    "KeyI",
    "KeyA",
  ])
    assert.equal(hostShortcut(key(code, cmd)), false, code);
  assert.equal(hostShortcut(key("KeyZ", { ...cmd, shiftKey: true })), false);
  assert.equal(hostShortcut(key("ArrowLeft", cmd)), false);
  assert.equal(hostShortcut(key("Escape")), false);
  assert.equal(hostShortcut(key("KeyT")), false);
  assert.equal(hostShortcut(key("BracketLeft", { ctrlKey: true })), false);
});
