import assert from "node:assert/strict";
import test from "node:test";
import { Busy, DocumentSync } from "./document-sync.ts";
import { OpenFailure } from "./errors.ts";
import { HostError } from "./host.ts";
import { saveLinked } from "./unsafe-overwrite.ts";

const hostError = (code) =>
  new HostError({ code: -32000, message: code, data: { code } });

// A host and an app that hold the workbook as a string.
function fixture(t, options = {}) {
  let disk = options.disk ?? { blob: "v1", etag: "e1", revision: 4 };
  let draft = options.draft ?? null;
  let busy = false;
  let inputs = [];
  let shown = null;
  const writes = [];
  const kept = [];
  const states = [];
  const editing = [];
  const write =
    options.write ??
    ((input) => ({ etag: `e${writes.length + 1}w`, revision: input.revision }));
  const sync = new DocumentSync(
    {
      read: async () => {
        if (disk instanceof Error) throw disk;
        return disk;
      },
      write: async (input) => {
        writes.push(input);
        return write(input);
      },
      readDraft: async () => draft,
      keepDraft: async (input) => {
        kept.push(input);
        return { revision: input.revision };
      },
      discardDraft: async () => {
        draft = null;
      },
      editing: (dirty, revision) => {
        editing.push({ dirty, revision });
      },
    },
    {
      canSaveOpened: options.canSaveOpened,
      canOverwrite: options.canOverwrite,
      canFlushSeparate: options.canFlushSeparate,
      recovery: options.recovery,
      flushSeparate: options.flushSeparate,
      show: async (blob) => {
        if (blob === "broken") throw new OpenFailure("Not a workbook");
        shown = blob;
      },
      capture: async (force) => {
        if (busy && !force) throw new Busy();
        if (options.capture) return options.capture(sync, shown);
        // The app posts its save before the bytes come back.
        sync.appSaved();
        return shown;
      },
      busy: async () => {
        const next = inputs.shift();
        next?.();
        return inputs.length > 0;
      },
    },
    options.writable ?? true,
    (state) => states.push(state),
  );
  t.after(() => sync.dispose());
  return {
    sync,
    writes,
    kept,
    states,
    editing,
    state: () => states.at(-1),
    shown: () => shown,
    /** The member edits: the app shows new content and reports unsaved changes. */
    edit(blob) {
      shown = blob;
      sync.appDirty(true);
    },
    /** The app saved on its own and reports no unsaved changes. */
    appClean() {
      sync.appDirty(false);
    },
    /** The member undoes back to the content the app saved. */
    undoTo(blob) {
      shown = blob;
      sync.appDirty(false);
    },
    setDisk(value) {
      disk = value;
    },
    setBusy(value) {
      busy = value;
    },
    /** Steps of an input in progress, one for each time the sync looks at the app. */
    inputInProgress(steps) {
      inputs = steps;
    },
  };
}

const unsafe = () =>
  Object.assign(new Error("Not saved. The edit would flatten a layer."), {
    name: "UnsafeOverwriteError",
  });

async function refused(t, { inspect, undo, current } = {}) {
  const page = { token: "drawing-1", busy: false, undo: 2 };
  let reject = true;
  const adapter = {
    save: t.mock.fn(async () => {
      if (reject) throw unsafe();
    }),
  };
  const recovery = {
    current: current ?? (() => true),
    inspect: inspect ?? (async () => page),
    undo: t.mock.fn(undo ?? (async () => {})),
  };
  const f = fixture(t, {
    recovery,
    capture: async (sync, blob) => {
      await saveLinked(adapter, page, page.token);
      sync.appSaved();
      return blob;
    },
  });
  await f.sync.load();
  f.edit("changed");
  assert.equal(await f.sync.flush(true), false);
  const { refusal, dirty, problem } = f.state();
  assert.equal(dirty, true);
  assert.equal(problem, null);
  assert.equal(refusal.message, unsafe().message);
  assert.equal(refusal.token, page.token);
  assert.equal(f.shown(), "changed");
  assert.deepEqual(f.writes, []);
  return {
    ...f,
    refusal,
    page,
    recovery,
    adapter,
    allow: () => {
      reject = false;
    },
  };
}

test("an unsafe save keeps the edit and never acknowledges the original on blur or dismissal", async (t) => {
  const f = await refused(t);
  f.sync.appDirty(false);
  assert.equal(await f.sync.flush(), false);
  f.sync.dismissRefusal(f.refusal);
  assert.equal(f.state().refusal, undefined);
  assert.equal(await f.sync.undoRefusal(f.refusal), false);
  assert.equal(await f.sync.flush(), false);
  assert.equal(f.adapter.save.mock.callCount(), 1);
  assert.equal(f.recovery.undo.mock.callCount(), 0);
  assert.deepEqual(f.writes, []);
  assert.deepEqual(f.kept, []);
  assert.equal(f.state().dirty, true);
  f.allow();
  assert.equal(await f.sync.flush(true), true);
  assert.deepEqual(f.writes, [{ blob: "changed", revision: 5, ifMatch: "e1" }]);
  assert.equal(f.state().dirty, false);
});

test("Undo accepts only the exact refusal and refreshes clean or still-edited state", async (t) => {
  const f = await refused(t, { undo: async () => f.undoTo("v1") });
  assert.equal(await f.sync.undoRefusal(f.refusal), true);
  assert.deepEqual(f.recovery.undo.mock.calls[0].arguments, [f.refusal.token]);
  assert.equal(f.shown(), "v1");
  assert.equal(f.state().refusal, undefined);
  assert.equal(f.state().dirty, false);
  assert.equal(await f.sync.flush(), true);
  assert.equal(await f.sync.undoRefusal(f.refusal), false);
  assert.deepEqual(f.writes, []);
  const g = await refused(t);
  assert.equal(await g.sync.undoRefusal(g.refusal), true);
  assert.equal(g.state().refusal, undefined);
  assert.equal(g.state().dirty, true);
  assert.deepEqual(g.editing.at(-1), { dirty: true, revision: 6 });
  assert.deepEqual(g.writes, []);
});

test("busy, empty history, changed token and a later edit cannot undo an earlier refusal", async (t) => {
  const f = await refused(t);
  for (const change of [
    { busy: true },
    { busy: false, undo: 0 },
    { undo: 2, token: "drawing-2" },
  ]) {
    Object.assign(f.page, change);
    assert.equal(await f.sync.undoRefusal(f.refusal), false);
  }
  assert.equal(f.state().refusal, undefined);
  assert.equal(f.recovery.undo.mock.callCount(), 0);
  assert.deepEqual(f.writes, []);
  const g = await refused(t);
  g.edit("newer");
  assert.equal(g.state().refusal, undefined);
  assert.equal(await g.sync.undoRefusal(g.refusal), false);
  assert.deepEqual(g.writes, []);
  g.allow();
  assert.equal(await g.sync.flush(true), true);
  assert.equal(g.writes[0].blob, "newer");
});

test("only one Undo can run, and async inspection cannot outlive the file or its permissions", async (t) => {
  for (const reason of [
    "replace",
    "revoke",
    "edit",
    "dismiss",
    "conflict",
    "dispose",
    "undo",
  ]) {
    let current = true;
    const { promise, resolve } = Promise.withResolvers();
    const f = await refused(t, {
      current: () => current,
      inspect: () => promise,
    });
    const action = f.sync.undoRefusal(f.refusal);
    assert.equal(await f.sync.undoRefusal(f.refusal), false);
    assert.equal(await f.sync.flush(true), false);
    if (reason === "replace") current = false;
    if (reason === "revoke") f.sync.setWritable(false);
    if (reason === "edit") f.edit("later");
    if (reason === "dismiss") f.sync.dismissRefusal(f.refusal);
    if (reason === "conflict") await f.sync.changed("changed", "different");
    if (reason === "dispose") f.sync.dispose();
    resolve(f.page);
    assert.equal(await action, reason === "undo", reason);
    assert.equal(f.recovery.undo.mock.callCount(), reason === "undo" ? 1 : 0);
    assert.deepEqual(f.writes, []);
    if (reason === "revoke") {
      assert.equal(f.state().editable, false);
      assert.equal(f.state().refusal, undefined);
    }
    if (reason === "conflict") assert.equal(f.state().problem, "conflict");
  }
});

test("a replaced file cannot retry a refusal even on a forced flush", async (t) => {
  let current = true;
  const f = await refused(t, { current: () => current });
  current = false;
  f.allow();
  assert.equal(await f.sync.flush(true), false);
  assert.equal(f.adapter.save.mock.callCount(), 1);
  assert.deepEqual(f.writes, []);
});

test("a refused replacement leaves the conflict unresolved and does not reuse consent", async (t) => {
  for (const reason of ["changed", "deleted"]) {
    const f = await refused(t);
    await f.sync.changed(reason, "newer");
    const expected = reason === "changed" ? "conflict" : "deleted";
    assert.equal(f.state().problem, expected);
    assert.equal(f.state().refusal, undefined);
    assert.equal(
      await f.sync.resolve(
        reason === "changed" ? "overwrite" : "recreate",
        "e1",
      ),
      false,
    );
    assert.equal(f.state().problem, expected);
    assert.equal(await f.sync.undoRefusal(f.refusal), false);
    f.allow();
    assert.equal(await f.sync.flush(true), false);
    assert.deepEqual(f.writes, []);
    assert.equal(f.state().dirty, true);
  }
});

test("an ordinary error or a transport error with the same name still uses the save failure banner", async (t) => {
  for (const reason of [
    new Error("Save failed"),
    Object.assign(unsafe(), { message: "  " }),
    { name: "UnsafeOverwriteError", message: "plain object" },
  ]) {
    const f = fixture(t, {
      capture: async () =>
        saveLinked(
          {
            save: async () => {
              throw reason;
            },
          },
          {},
          "t",
        ),
    });
    await f.sync.load();
    f.edit("edit");
    assert.equal(await f.sync.flush(true), false);
    assert.equal(f.state().problem, "save-failed");
    assert.equal(f.state().refusal, undefined);
  }
  const f = fixture(t, {
    write: async () => {
      throw unsafe();
    },
  });
  await f.sync.load();
  f.edit("edit");
  assert.equal(await f.sync.flush(true), false);
  assert.equal(f.state().problem, "save-failed");
  assert.equal(f.state().dirty, true);
});

test("loads the file into the app and allows editing", async (t) => {
  const f = fixture(t);
  assert.equal(await f.sync.load(), true);
  assert.equal(f.shown(), "v1");
  assert.deepEqual(
    { ...f.state(), openError: undefined, loadError: undefined },
    {
      shown: true,
      dirty: false,
      editable: true,
      reopening: false,
      problem: null,
      openError: undefined,
      loadError: undefined,
    },
  );
  assert.deepEqual(f.writes, []);
});

test("an edit is saved a second after the last input with the next revision", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fixture(t);
  await f.sync.load();
  f.edit("v2");
  assert.deepEqual(f.editing, [{ dirty: true, revision: 5 }]);
  t.mock.timers.tick(900);
  f.sync.activity();
  t.mock.timers.tick(900);
  assert.equal(f.writes.length, 0);
  t.mock.timers.tick(100);
  await f.sync.flush();
  assert.deepEqual(f.writes, [{ blob: "v2", ifMatch: "e1", revision: 5 }]);
  assert.deepEqual(f.editing.at(-1), { dirty: false, revision: 5 });
  assert.equal(f.state().dirty, false);
});

test("an edit made while the app saves stays unsaved until the next save", async (t) => {
  let finish;
  const f = fixture(t, {
    write: (input) =>
      input.revision === 5
        ? new Promise((resolve) => {
            finish = resolve;
          })
        : { etag: "e3", revision: input.revision },
  });
  await f.sync.load();
  f.edit("v2");
  const first = f.sync.flush();
  await new Promise((resolve) => setImmediate(resolve));
  f.appClean();
  f.edit("v3");
  assert.equal(f.state().dirty, true);
  finish({ etag: "e2", revision: 5 });
  assert.equal(await first, true);
  assert.deepEqual(
    f.writes.map(({ blob, ifMatch, revision }) => [blob, ifMatch, revision]),
    [
      ["v2", "e1", 5],
      ["v3", "e2", 6],
    ],
  );
  assert.equal(f.state().dirty, false);
});

test("a save asked right after an input includes it", async (t) => {
  const f = fixture(t);
  await f.sync.load();
  // Enter is still on its way to the app when Save arrives.
  f.inputInProgress([() => f.edit("mine")]);
  assert.equal(await f.sync.flush(true), true);
  assert.deepEqual(f.writes, [{ blob: "mine", ifMatch: "e1", revision: 5 }]);
});

test("undoing back to the saved version leaves nothing to save", async (t) => {
  const f = fixture(t);
  await f.sync.load();
  f.edit("v2");
  f.undoTo("v1");
  assert.equal(f.state().dirty, false);
  assert.equal(await f.sync.flush(), true);
  assert.deepEqual(f.writes, []);
});

test("a save waits while the member is in the middle of an input unless forced", async (t) => {
  const f = fixture(t);
  await f.sync.load();
  f.edit("v2");
  f.setBusy(true);
  assert.equal(await f.sync.flush(), false);
  assert.deepEqual(f.writes, []);
  assert.equal(f.state().problem, null);
  assert.equal(await f.sync.flush(true), true);
  assert.deepEqual(
    f.writes.map((w) => w.blob),
    ["v2"],
  );
});

test("a clean file follows an outside change", async (t) => {
  const f = fixture(t);
  await f.sync.load();
  f.setDisk({ blob: "outside", etag: "e9", revision: 7 });
  await f.sync.changed("changed", "e9");
  assert.equal(f.shown(), "outside");
  assert.equal(f.state().problem, null);
  f.edit("v2");
  assert.deepEqual(f.editing.at(-1), { dirty: true, revision: 8 });
});

test("an outside change waits for an input in progress that becomes an edit", async (t) => {
  const f = fixture(t);
  await f.sync.load();
  f.setDisk({ blob: "outside", etag: "e9", revision: 7 });
  // The member is typing in a cell, then presses Enter.
  f.inputInProgress([() => {}, () => {}, () => f.edit("mine")]);
  await f.sync.changed("changed", "e9");
  assert.equal(f.shown(), "mine");
  assert.equal(f.state().problem, "conflict");
  assert.deepEqual(f.writes, []);
});

test("an outside change follows once a cancelled input closes", async (t) => {
  const f = fixture(t);
  await f.sync.load();
  f.setDisk({ blob: "outside", etag: "e9", revision: 7 });
  f.inputInProgress([() => {}, () => {}]);
  await f.sync.changed("changed", "e9");
  assert.equal(f.shown(), "outside");
  assert.equal(f.state().problem, null);
});

test("only the latest of several outside changes is read", async (t) => {
  const f = fixture(t);
  await f.sync.load();
  f.inputInProgress([() => {}, () => {}, () => {}]);
  f.setDisk({ blob: "first", etag: "e8", revision: 6 });
  const first = f.sync.changed("changed", "e8");
  f.setDisk({ blob: "second", etag: "e9", revision: 7 });
  const second = f.sync.changed("changed", "e9");
  await Promise.all([first, second]);
  assert.equal(f.shown(), "second");
});

test("an outside change to an edited file waits for Overwrite with the banner's ETag", async (t) => {
  const f = fixture(t, {
    canOverwrite: async (target) => target === "outside",
    write: (input) => {
      if (input.ifMatch !== "e9") throw hostError("conflict");
      return { etag: "e10", revision: input.revision };
    },
  });
  await f.sync.load();
  f.edit("mine");
  f.setDisk({ blob: "outside", etag: "e9", revision: 7 });
  await f.sync.changed("changed", "e9");
  assert.equal(f.state().problem, "conflict");
  assert.equal(f.shown(), "mine");
  assert.equal(await f.sync.flush(), false);
  assert.deepEqual(f.writes, []);
  assert.equal(await f.sync.resolve("overwrite", "e9"), true);
  assert.deepEqual(f.writes, [{ blob: "mine", ifMatch: "e9", revision: 8 }]);
  assert.equal(f.state().problem, null);
  assert.equal(f.state().dirty, false);
});

test("Reload drops the edit and shows the outside change", async (t) => {
  const f = fixture(t);
  await f.sync.load();
  f.edit("mine");
  f.setDisk({ blob: "outside", etag: "e9", revision: 7 });
  await f.sync.changed("changed", "e9");
  assert.equal(await f.sync.resolve("reload"), true);
  assert.equal(f.shown(), "outside");
  assert.equal(f.state().dirty, false);
  assert.equal(f.state().problem, null);
});

test("a save that meets a newer file becomes a conflict", async (t) => {
  const f = fixture(t, {
    write: () => {
      throw hostError("conflict");
    },
  });
  await f.sync.load();
  f.edit("mine");
  assert.equal(await f.sync.flush(), false);
  assert.equal(f.state().problem, "conflict");
  assert.equal(f.state().dirty, true);
});

test("an edited file deleted outside is recreated on request", async (t) => {
  const f = fixture(t);
  await f.sync.load();
  f.edit("mine");
  await f.sync.changed("deleted");
  assert.equal(f.state().problem, "deleted");
  assert.deepEqual(f.writes, []);
  assert.equal(await f.sync.resolve("recreate"), true);
  assert.deepEqual(f.writes, [{ blob: "mine", ifMatch: null, revision: 5 }]);
});

test("a kept draft is shown and saved over the file it was based on", async (t) => {
  const f = fixture(t, {
    canOverwrite: async (target) => target === "v1",
    draft: { blob: "draft", ifMatch: "e1", revision: 6 },
  });
  await f.sync.load();
  assert.equal(f.shown(), "draft");
  assert.equal(f.state().dirty, true);
  assert.equal(await f.sync.flush(), true);
  assert.deepEqual(f.writes, [{ blob: "draft", ifMatch: "e1", revision: 6 }]);
});

test("a draft based on an older file is a conflict", async (t) => {
  const f = fixture(t, {
    draft: { blob: "draft", ifMatch: "e0", revision: 6 },
  });
  await f.sync.load();
  assert.equal(f.shown(), "draft");
  assert.equal(f.state().problem, "conflict");
  assert.equal(await f.sync.flush(), false);
});

test("Keep Editing after the source changed keeps the edit as a draft", async (t) => {
  const f = fixture(t);
  await f.sync.load();
  f.edit("mine");
  await f.sync.changed("sourceChanged");
  assert.equal(f.state().problem, "source-changed");
  assert.equal(await f.sync.resolve("keepEditing"), true);
  assert.deepEqual(f.kept, [{ blob: "mine", ifMatch: "e1", revision: 5 }]);
  assert.deepEqual(f.writes, []);
});

test("a read-only file ignores edits and puts the saved file back", async (t) => {
  const f = fixture(t, { writable: false });
  await f.sync.load();
  assert.equal(f.state().editable, false);
  f.edit("mine");
  assert.equal(f.state().dirty, false);
  assert.equal(await f.sync.flush(), true);
  assert.deepEqual(f.writes, []);
});

test("losing write access drops an unsaved edit and shows the saved file", async (t) => {
  const f = fixture(t);
  await f.sync.load();
  f.edit("mine");
  f.sync.setWritable(false);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.shown(), "v1");
  assert.equal(f.state().editable, false);
  assert.equal(f.state().dirty, false);
});

test("a file the app can't read reports the app's reason", async (t) => {
  const f = fixture(t, { disk: { blob: "broken", etag: "e1", revision: 1 } });
  assert.equal(await f.sync.load(), false);
  assert.equal(f.state().problem, "load-failed");
  assert.equal(f.state().openError, "Not a workbook");
  assert.equal(f.state().editable, false);
});

test("a failed read can be retried", async (t) => {
  const f = fixture(t, { disk: hostError("internal") });
  assert.equal(await f.sync.load(), false);
  assert.equal(f.state().problem, "load-failed");
  f.setDisk({ blob: "v1", etag: "e1", revision: 4 });
  assert.equal(await f.sync.load(), true);
  assert.equal(f.state().problem, null);
  assert.equal(f.shown(), "v1");
});

test("a decoder can restrict one imported file without granting host writes", async (t) => {
  for (const writable of [true, false]) {
    let supported = false;
    const f = fixture(t, { writable, canSaveOpened: () => supported });
    await f.sync.load();
    assert.equal(f.state().editable, false);
    f.edit("ignored");
    await f.sync.flush(true);
    assert.equal(f.writes.length, 0);
    supported = true;
    assert.equal(f.sync.editable, writable);
  }
});

test("a separate engine output keeps the linked document pending until its own capture", async (t) => {
  const f = fixture(t);
  await f.sync.load();
  f.edit("changed");
  f.sync.appSaved();
  f.appClean();
  assert.equal(f.sync.dirty, true);
  assert.equal(f.writes.length, 0);
  assert.equal(await f.sync.flush(true), true);
  assert.equal(f.writes.length, 1);
  assert.equal(f.writes[0].blob, "changed");
});

test("a failed mapping stays dirty when the engine clears its flag first", async (t) => {
  let fail = true;
  const f = fixture(t, {
    capture: async (sync, blob) => {
      sync.appDirty(false);
      sync.appSaved();
      if (fail) throw new Error("Unmapped edit");
      return blob;
    },
  });
  await f.sync.load();
  f.edit("mapped");
  assert.equal(await f.sync.flush(true), false);
  assert.equal(f.state().problem, "save-failed");
  assert.equal(f.state().dirty, true);
  assert.equal(f.writes.length, 0);
  assert.ok(f.editing.every((e) => e.dirty));
  fail = false;
  assert.equal(await f.sync.flush(true), true);
  assert.deepEqual(f.writes, [{ blob: "mapped", ifMatch: "e1", revision: 5 }]);
  assert.equal(f.state().dirty, false);
});

test("an engine save during mapping cannot acknowledge the newer revision", async (t) => {
  const f = fixture(t, {
    capture: async (sync, blob) => {
      sync.appSaved();
      if (blob === "first") {
        f.edit("next");
        sync.appSaved();
        f.appClean();
      }
      return blob;
    },
  });
  await f.sync.load();
  f.edit("first");
  assert.equal(await f.sync.flush(), true);
  assert.deepEqual(f.writes, [
    { blob: "first", revision: 5, ifMatch: "e1" },
    { blob: "next", revision: 6, ifMatch: "e2w" },
  ]);
});

test("a revoked grant or a separate output cannot commit a mapped save", async (t) => {
  for (const separate of [false, true]) {
    const f = fixture(t, {
      capture: async (sync, blob) => {
        sync.appSaved(!separate);
        if (!separate) sync.setWritable(false);
        return blob;
      },
    });
    await f.sync.load();
    f.edit("pending");
    assert.equal(await f.sync.flush(), false);
    assert.equal(f.writes.length, 0);
  }
});

test("an engine that fails before the event cannot clear a pending edit afterward", async (t) => {
  let fail = true;
  const f = fixture(t, {
    capture: async (sync, blob) => {
      if (fail) throw new Error("No save message");
      sync.appSaved();
      return blob;
    },
  });
  await f.sync.load();
  f.edit("recoverable");
  assert.equal(await f.sync.flush(), false);
  f.appClean();
  assert.equal(f.sync.dirty, true);
  fail = false;
  assert.equal(await f.sync.flush(), true);
  assert.deepEqual(f.writes, [
    { blob: "recoverable", revision: 5, ifMatch: "e1" },
  ]);
});

test("overwrite rejects protected, unverified or stale targets before capture", async (t) => {
  for (const [disk, canOverwrite] of [
    [{ etag: "e2", revision: 4, blob: "protected" }, async () => false],
    [{ etag: "e2", revision: 4, blob: "unknown" }, undefined],
    [
      { etag: "e2", revision: 4, blob: "corrupt" },
      async () => {
        throw Error("invalid");
      },
    ],
    [{ etag: "e3", revision: 4, blob: "changed" }, async () => true],
    [{ etag: "e2", blob: "unversioned" }, async () => true],
    [hostError("forbidden"), async () => true],
  ]) {
    let captured = false;
    const f = fixture(t, {
      canOverwrite,
      capture: () => {
        captured = true;
      },
    });
    await f.sync.load();
    f.edit("mine");
    f.setDisk(disk);
    await f.sync.changed("changed", "e2");
    assert.equal(await f.sync.resolve("overwrite", "e2"), false);
    assert.equal(await f.sync.flush(true), false);
    assert.equal(f.state().problem, "conflict");
    assert.equal(f.state().dirty, true);
    assert.equal(captured, false);
    assert.equal(f.shown(), "mine");
    assert.deepEqual(f.writes, []);
  }
});

test("a target validation cannot outlive a new disk change or grant loss", async (t) => {
  for (const revoked of [false, true]) {
    const f = fixture(t, {
      canOverwrite: async () => {
        if (revoked) f.sync.setWritable(false);
        else await f.sync.changed("changed", "e3");
        return true;
      },
    });
    await f.sync.load();
    f.edit("mine");
    f.setDisk({ etag: "e2", revision: 4, blob: "outside" });
    await f.sync.changed("changed", "e2");
    assert.equal(await f.sync.resolve("overwrite", "e2"), false);
    assert.deepEqual(f.writes, []);
  }
});

test("retry rechecks the overwrite ETag after a transport failure", async (t) => {
  const f = fixture(t, {
    canOverwrite: async () => true,
    write: () => {
      throw hostError("offline");
    },
  });
  await f.sync.load();
  f.edit("mine");
  f.setDisk({ etag: "e2", revision: 4, blob: "outside" });
  await f.sync.changed("changed", "e2");
  assert.equal(await f.sync.resolve("overwrite", "e2"), false);
  assert.equal(f.state().problem, "save-failed");
  f.setDisk({ etag: "e3", revision: 5, blob: "newer" });
  assert.equal(await f.sync.flush(true), false);
  assert.equal(f.state().problem, "conflict");
  assert.deepEqual(f.writes, [{ blob: "mine", revision: 5, ifMatch: "e2" }]);
});

test("a restored draft cannot replace protected disk bytes even at its original ETag", async (t) => {
  const f = fixture(t, {
    disk: { blob: "protected", etag: "e1", revision: 4 },
    draft: { blob: "draft", ifMatch: "e1", revision: 5 },
    canOverwrite: async (target) => target !== "protected",
  });
  await f.sync.load();
  assert.equal(await f.sync.flush(true), false);
  assert.equal(f.shown(), "draft");
  assert.equal(f.state().problem, "conflict");
  assert.deepEqual(f.writes, []);
});

test("host close joins a pending companion commit, including edits during the write", async (t) => {
  for (const writable of [false, true]) {
    const commits = [];
    const f = fixture(t, {
      writable,
      canSaveOpened: () => false,
      canFlushSeparate: () => true,
      flushSeparate: () => new Promise((resolve) => commits.push(resolve)),
    });
    await f.sync.load();
    assert.equal(f.sync.editable, false);
    assert.equal(f.sync.markSeparateDirty(), true);
    assert.equal(f.editing.at(-1).dirty, true);
    f.sync.appDirty(false);
    let closed = false;
    const blur = f.sync.flush();
    const close = f.sync.flush(true).then((saved) => {
      closed = saved;
    });
    assert.equal(commits.length, 1);
    assert.equal(f.sync.markSeparateDirty(), true);
    commits[0](true);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(closed, false);
    assert.equal(f.sync.dirty, true);
    assert.equal(commits.length, 2);
    commits[1](true);
    await Promise.all([blur, close]);
    assert.equal(closed, true);
    assert.equal(f.sync.dirty, false);
    assert.deepEqual(
      f.editing.map((e) => e.dirty),
      [true, false],
    );
    assert.deepEqual(f.writes, []);
    assert.deepEqual(f.kept, []);
  }
});

test("failed or interrupted sidecar writes stay pending without a normal write fallback", async (t) => {
  let allowed = false;
  let attempts = 0;
  const f = fixture(t, {
    writable: false,
    canFlushSeparate: () => allowed,
    flushSeparate: async () => {
      attempts++;
      if (attempts === 1) return false;
      if (attempts === 2) throw Error("no ACK");
      if (attempts === 3) allowed = false;
      return true;
    },
  });
  await f.sync.load();
  assert.equal(f.sync.markSeparateDirty(), false);
  allowed = true;
  assert.equal(f.sync.markSeparateDirty(), true);
  for (let i = 0; i < 4; i++) {
    assert.equal(await f.sync.flush(true), false);
    assert.equal(f.sync.dirty, true);
    assert.equal(f.state().editable, false);
    assert.equal(f.editing.at(-1).dirty, true);
  }
  assert.equal(attempts, 3);
  allowed = true;
  assert.equal(await f.sync.flush(true), true);
  assert.equal(f.sync.dirty, false);
  assert.deepEqual(f.writes, []);
});

test("an external change while a sidecar is pending cannot trigger a root overwrite", async (t) => {
  const f = fixture(t, {
    canSaveOpened: () => false,
    canFlushSeparate: () => true,
    flushSeparate: async () => true,
  });
  await f.sync.load();
  f.sync.markSeparateDirty();
  f.setDisk({ etag: "e2", revision: 4, blob: "outside" });
  await f.sync.changed("changed", "e2");
  assert.equal(await f.sync.resolve("overwrite", "e2"), false);
  assert.equal(await f.sync.flush(), false);
  assert.equal(f.sync.separateDirty, true);
  assert.equal(await f.sync.resolve("reload"), true);
  assert.equal(f.shown(), "outside");
  assert.equal(f.sync.dirty, false);
  assert.deepEqual(f.writes, []);
});

test("restoring write access cannot clear an uncommitted companion change", async (t) => {
  let allowed = true;
  const f = fixture(t, {
    canSaveOpened: () => false,
    canFlushSeparate: () => allowed,
    flushSeparate: async () => true,
  });
  await f.sync.load();
  assert.equal(f.sync.markSeparateDirty(), true);
  allowed = false;
  f.sync.setWritable(false);
  assert.equal(await f.sync.flush(true), false);
  f.sync.setWritable(true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.sync.dirty, true);
  assert.equal(f.editing.at(-1).dirty, true);
  allowed = true;
  assert.equal(await f.sync.flush(true), true);
  assert.equal(f.sync.dirty, false);
  assert.deepEqual(f.writes, []);
});
