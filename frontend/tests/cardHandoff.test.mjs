import assert from "node:assert/strict";
import test from "node:test";
import { makePhrasebook } from "../src/conversationPhrases.ts";
import {
  blankDraft, cardLines, departmentQuestion, emptyDetail, hasInvalidDuration, phraseGroups, toggleSymptom,
} from "../src/visitCardData.ts";

test("a confirmed symptom opens with independent editable bilingual details and optional original text", () => {
  const detail = { ...emptyDetail(), duration: "2", area: "upperTeeth", side: "left" };
  const draft = blankDraft(["toothache"], "", detail);
  detail.side = "right";
  assert.deepEqual(cardLines(draft).map(line => line.value), [
    ["Toothache", "牙痛"],
    ["2 days · Upper teeth · My left", "2 天 · 上排牙齿 · 本人左侧"],
  ]);
  draft.details.toothache.duration = "4";
  assert.equal(detail.duration, "2");
  const withOriginal = blankDraft(["toothache"], "The tooth on my right hurts.", detail);
  assert.equal(cardLines(withOriginal).at(-1).value, withOriginal.description);
  assert.deepEqual(cardLines(blankDraft()), []);
});

test("details cannot migrate between symptoms, reappear after removal or carry other fields", () => {
  const detail = { ...emptyDetail(), duration: "3", unit: "hour", notes: "Old note" };
  for (const ids of [[], ["unknown"], ["rash", "toothache"], ["rash", "unknown"]]) {
    assert.deepEqual(blankDraft(ids, "", detail).details, {});
  }
  const draft = blankDraft(["rash"], "", detail);
  assert.equal(draft.notes, "");
  assert.equal(Object.hasOwn(draft.details.rash, "notes"), false);
  const edited = toggleSymptom(draft, "itching");
  assert.equal(edited.details.itching, undefined);
  const readded = toggleSymptom(toggleSymptom(edited, "rash"), "rash");
  assert.deepEqual(readded.details, {});
});

test("handoff respects duration validation and drops an incompatible side for whole body", () => {
  const draft = blankDraft(["itching"], "", { ...emptyDetail(), duration: "1.5", area: "all", side: "left" });
  assert.equal(hasInvalidDuration(draft), true);
  assert.equal(draft.details.itching.side, "");
  assert.deepEqual(cardLines(draft)[1].value, ["Whole body", "全身"]);
});

test("the department question is a fixed two-way offline phrase independent of the card", () => {
  const lookup = makePhrasebook(phraseGroups.flatMap(group => group.phrases));
  assert.deepEqual(departmentQuestion, ["Could you help me confirm the department?", "您能帮我确认一下该挂哪个科吗？"]);
  assert.equal(lookup(departmentQuestion[0], "en"), departmentQuestion[1]);
  assert.equal(lookup(departmentQuestion[1], "zh-CN"), departmentQuestion[0]);
});
