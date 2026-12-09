import assert from "node:assert/strict";
import plugin from "../../plugins/hebrew-history-compat.ts";
import tui from "../../plugins/hebrew-rtl/tui.ts";
import { TextRenderable } from "@opentui/core";
import { createTestRenderer } from "@opentui/core/testing";

const hooks = new Map();
const history = [];
await plugin.setup({
  session: {
    hook: async (name, callback) => { hooks.set(name, callback); },
    context: async () => history,
  },
});

const original = "שלום @קובץ\nEnglish @file";
const display = "ץבוק@ םולש\nEnglish @file";
const admission = { sessionID: "ses_test", messageID: "msg_test", metadata: { hebrewRtlHistory: { original, display } } };
assert.equal(hooks.has("prompt"), false, "new messages stay in logical order for all clients");
history.push({
  type: "user",
  id: admission.messageID,
  text: display,
  metadata: admission.metadata,
  skills: [{ id: "test", text: display }],
});
for (const kind of ["context", "compaction", "generate"]) {
  // V2 resolves skill text before user prose and attachment contents after it.
  // Identical content guards against restoring the wrong text part.
  const event = {
    sessionID: admission.sessionID,
    system: [],
    messages: [
      {
        id: admission.messageID,
        role: "user",
        metadata: admission.metadata,
        content: [
          { type: "text", text: display },
          { type: "text", text: display },
          { type: "text", text: display },
        ],
      },
      { role: "assistant", content: [{ type: "text", text: display }] },
      { role: "user", content: [{ type: "text", text: display }] },
    ],
  };
  await hooks.get(kind)(event);
  assert.deepEqual(event.messages[0].content.map((part) => part.text), [display, original, display],
    `${kind}: restore only user prose, not skill or attachment text`);
  assert.equal(event.messages[1].content[0].text, display);
  assert.equal(event.messages[2].content[0].text, display);
  await hooks.get(kind)(event);
  assert.equal(event.messages[0].content[1].text, original, "request restoration is idempotent");
  assert.deepEqual(event.system, [], "legacy messages must not enable reversed replies");
}
assert.equal(history[0].text, display, "request edits leave history unchanged");

const terminal = await createTestRenderer({ width: 32, height: 2 });
try {
  const content = "🌴 מה שָׁלוֹמך? EN";
  terminal.renderer.root.add(new TextRenderable(terminal.renderer, { content }));
  const disable = tui.setup({ renderer: terminal.renderer });
  for (let frame = 0; frame < 2; frame++) {
    await terminal.renderOnce();
    assert.equal(terminal.captureCharFrame().trim(), "🌴 ?ךמוֹלשָׁ המ EN");
  }
  disable();
  await terminal.renderOnce();
  assert.equal(terminal.captureCharFrame().trim(), content);
} finally {
  await terminal.dispose();
}
