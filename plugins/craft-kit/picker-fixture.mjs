import assert from "node:assert/strict";
import { fileActions } from "./menu.ts";

// Only the controls used by the two native project file dialogs.
export function pickerFixture(t) {
  const buttons = [];
  const selects = [];
  class Control extends EventTarget {
    dataset = {};
    options = [];
    selectedIndex = 0;
    get selectedOptions() {
      return this.options.slice(this.selectedIndex, this.selectedIndex + 1);
    }
    add(option) {
      if (!this.options.length) this.value = option.value;
      this.options.push(option);
    }
    replaceChildren() {
      this.options = [];
    }
    append() {}
    focus() {}
    toggleAttribute() {}
    insertBefore() {}
    showModal() {
      this.open = true;
    }
    close() {
      this.open = false;
    }
  }
  const globals = {
    window: Object.assign(new EventTarget(), { innerWidth: 1118 }),
    document: Object.assign(new EventTarget(), {
      body: new Control(),
      getElementById: () => null,
      createElement(tag) {
        const el = new Control();
        if (tag === "button") buttons.push(el);
        if (tag === "select") selects.push(el);
        return el;
      },
    }),
    Option: class {
      dataset = {};
      constructor(text, value) {
        this.text = text;
        this.value = value;
      }
    },
  };
  for (const [key, value] of Object.entries(globals)) {
    const old = globalThis[key];
    globalThis[key] = value;
    t.after(() => {
      if (old === undefined) delete globalThis[key];
      else globalThis[key] = old;
    });
  }
  const host = {
    async request(_, { input: { extension } }) {
      const name = `A B.${extension}`;
      return {
        items: ["other", "demo", "demo"].map((project, i) => ({
          projectName: project,
          kind: "file",
          name,
          source: "local",
          path: `${i}/${name}`,
          resourceUri: `ws-file://${project}/${i}/A%20B.${extension}`,
        })),
      };
    },
  };
  async function open(id, label) {
    buttons.length = selects.length = 0;
    await fileActions()
      .find((item) => item.id === id)
      .run();
    await new Promise((resolve) => setImmediate(resolve));
    const [cancel, confirm] = buttons;
    const [type, file, target] = selects;
    assert.equal(cancel.textContent, "Cancel");
    assert.deepEqual(cancel.dataset, {});
    assert.equal(confirm.textContent, label);
    assert.equal(confirm.disabled, false);
    assert.deepEqual(confirm.dataset, { workSystemConfirmFile: "" });
    assert.deepEqual(type.dataset, {});
    assert.deepEqual(file.dataset, { workSystemFile: "" });
    assert.equal(file.disabled, false);
    assert.deepEqual(
      file.options.map((option) => option.dataset.workSystemUri),
      [
        `ws-file://demo/1/A%20B.${type.value}`,
        `ws-file://demo/2/A%20B.${type.value}`,
      ],
    );
    return { type, file, target, confirm };
  }
  return { host, open };
}
