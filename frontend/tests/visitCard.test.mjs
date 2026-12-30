import assert from "node:assert/strict";
import { test } from "node:test";
import {
  blankDraft, cardLines, knownSymptoms, phraseGroups, symptomLabels, validDuration,
} from "../src/visitCardData.ts";

test("empty histories never imply no allergies or no medications", () => {
  const draft = blankDraft();
  assert.deepEqual(cardLines(draft), []);
  draft.allergies.choice = "unsure";
  draft.medicines.choice = "none";
  const lines = cardLines(draft);
  assert.deepEqual(lines[0].value, ["I’m not sure", "不确定"]);
  assert.deepEqual(lines[1].value, ["I don’t take any medicines", "目前未用药"]);
  assert.deepEqual(cardLines(blankDraft()), []);
});

test("suggestions are unique and restricted to known identifiers, never auto-selected", () => {
  const draft = blankDraft();
  draft.description = "I have had a sore throat for three days.";
  const ids = knownSymptoms(["sore_throat", "sore_throat", "<b>free text</b>", "__proto__", "constructor"]);
  assert.deepEqual(ids, ["sore_throat"]);
  assert.deepEqual(cardLines(draft).map((line) => line.value), [draft.description]);
  draft.symptoms.push(ids[0], "cough");
  draft.duration = "3";
  assert.deepEqual(cardLines(draft).map((line) => line.value),
    [["Sore throat, Cough", "喉咙痛、咳嗽"], ["3 days", "3 天"], draft.description]);
});

test("original text remains intact and omitted details leave no stale values", () => {
  const draft = blankDraft();
  draft.allergies = { choice: "list", text: "Synthetic A" };
  draft.medicines = { choice: "list", text: "Synthetic B\nSynthetic C" };
  draft.notes = "Please write this down.";
  assert.deepEqual(cardLines(draft).map((line) => line.value),
    ["Synthetic A", "Synthetic B\nSynthetic C", draft.notes]);
  draft.allergies.choice = "";
  draft.medicines = { choice: "list", text: " " };
  assert.deepEqual(cardLines(draft).map((line) => line.value), [draft.notes]);
});

test("duration has explicit units and cannot silently change its value", () => {
  for (const value of ["0", "-2", "1.2", "01", "1234", "1e3", "three"]) {
    assert.equal(validDuration(value), false);
    assert.deepEqual(cardLines({ ...blankDraft(), duration: value }), []);
  }
  assert.equal(validDuration(""), true);
  const lines = cardLines({ ...blankDraft(), duration: "1", unit: "hour" });
  assert.deepEqual(lines[0].value, ["1 hour", "1 小时"]);
});

test("every local phrase and symptom has both an English and Chinese display", () => {
  const entries = [...Object.values(symptomLabels), ...phraseGroups.flatMap((group) => group.phrases)];
  assert.equal(new Set(entries.map(([en]) => en)).size, entries.length);
  for (const [en, zh] of entries) {
    assert.match(en, /[A-Za-z]/);
    assert.match(zh, /\p{Script=Han}/u);
  }
});

test("similar complaints retain distinct translations on the displayed card", () => {
  const cases = {
    blocked_nose: ["Blocked nose", "鼻塞"], runny_nose: ["Runny nose", "流鼻涕"],
    lower_back_pain: ["Lower back pain", "腰痛"], back_pain: ["Back pain", "背痛"],
  };
  for (const [id, value] of Object.entries(cases)) {
    const lines = cardLines({ ...blankDraft(), symptoms: knownSymptoms([id]) });
    assert.deepEqual(lines[0].value, value);
  }
});
