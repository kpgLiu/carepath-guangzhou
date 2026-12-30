import { test } from "node:test";
import assert from "node:assert/strict";
import { chatLimit, lineLimit, detectLanguage, emptyDesk, other, updateDesk } from "../src/visitChat.ts";

const append = (state, id, original) => updateDesk(state, {
  type: "append", id, line: { original, translated: "我牙疼。", language: "en", time: 0, source: "phrasebook" },
});

test("English and Chinese automatically select opposite translation directions", () => {
  assert.equal(other(detectLanguage("My tooth hurts.", "zh-CN")), "zh-CN");
  assert.equal(other(detectLanguage("已经疼了 2 天。", "en")), "en");
  for (const lang of ["en", "zh-CN"]) {
    for (const mixed of ["请查看 ID", "", "3:00", "…"]) assert.equal(detectLanguage(mixed, lang), lang);
  }
});

test("switch, delete and clear never deliver an old reply into another conversation", () => {
  const initial = append(emptyDesk(), 1, "First");
  const second = updateDesk(initial, { type: "new" });
  assert.equal(append(second, 1, "late"), second);
  const both = append(second, 2, "Second");
  assert.deepEqual(both.chats.map(c => c.lines[0].original), ["First", "Second"]);
  const back = updateDesk(both, { type: "select", id: 1 });
  assert.equal(back.selected, 1);
  const remaining = updateDesk(back, { type: "remove", id: 1 });
  assert.equal(remaining.selected, 2);
  assert.equal(remaining.chats.length, 1);
  const fresh = updateDesk(remaining, { type: "clearAll" });
  assert.equal(append(fresh, 2, "late"), fresh);
  assert.deepEqual(fresh.chats, [{ id: 3, lines: [] }]);
  assert.equal(updateDesk(fresh, { type: "remove", id: 3 }).selected, 4);
});

test("memory limits never silently evict a prior conversation or its first line", () => {
  let state = emptyDesk();
  for (let i = 0; i <= lineLimit; i++) state = append(state, 1, String(i));
  for (let i = 0; i <= chatLimit; i++) state = updateDesk(state, { type: "new" });
  assert.equal(state.chats.length, chatLimit);
  assert.equal(state.chats[0].lines.length, lineLimit);
  assert.equal(state.chats[0].lines[0].original, "0");
});
