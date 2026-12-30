import assert from "node:assert/strict";
import { test } from "node:test";
import { phraseGroups, symptomLabels } from "../src/visitCardData.ts";
import { makePhrasebook, patientPhrases, splitNumbers, staffPhrases } from "../src/conversationPhrases.ts";
import { urgentCue } from "../src/urgent.ts";

const saved = [...patientPhrases, ...staffPhrases,
  ...phraseGroups.flatMap(group => group.phrases), ...Object.values(symptomLabels)];
const lookup = makePhrasebook(saved);

test("every saved question, staff reply and symptom works offline in both directions", () => {
  for (const [english, chinese] of saved) {
    assert.equal(lookup(english, "en"), chinese);
    assert.equal(lookup(chinese, "zh-CN"), english);
    assert.equal(urgentCue(english) || urgentCue(chinese), false, english);
  }
});

test("speech punctuation, typographic apostrophes and capitalization preserve the meaning", () => {
  assert.equal(lookup("  I DON'T  understand ", "en"), "我没听懂。");
  assert.equal(lookup("哪里疼?", "zh-CN"), "Where does it hurt?");
  assert.equal(lookup("明天下午三点以后", "zh-CN"), "After 3 PM tomorrow.");
  assert.equal(lookup("When can I get my results?", "en"), "我什么时候可以拿到报告？");
});

test("an everyday language barrier can be communicated without sending text", () => {
  for (const [english, chinese] of [
    ["I can't speak Chinese.", "我不会说中文。"],
    ["I cannot speak Mandarin.", "我不会说普通话。"],
    ["I can’t speak Mandarin", "我不会说普通话。"],
    ["I cannot speak English.", "我不会说英语。"],
  ]) {
    assert.equal(lookup(english, "en"), chinese);
    assert.equal(urgentCue(english), false);
  }
  assert.equal(lookup("I can't speak", "en"), undefined);
});

test("never silently drop extra detail or negation or reverse the selected direction", () => {
  for (const text of ["", "I don’t have a toothache.", "I have a toothache and a rash.",
    "I have a toothache. I can't breathe", "I have a toothache. 2 mg", "我牙疼。"]) {
    assert.equal(lookup(text, "en"), undefined);
  }
  for (const text of ["不是明天下午三点以后。", "明天下午四点以后。", "我牙疼。胸口疼", "I have a toothache."]) {
    assert.equal(lookup(text, "zh-CN"), undefined);
  }
});

test("time and count highlights preserve both original strings", () => {
  assert.deepEqual(splitNumbers("After 3 PM tomorrow."), ["After ", "3 PM", " tomorrow."]);
  assert.deepEqual(splitNumbers("明天下午三点以后。"), ["明天下午", "三", "点以后。"]);
  assert.deepEqual(splitNumbers("I have had a cough for two days."), ["I have had a cough for ", "two", " days."]);
  for (const text of [...saved.flat(), "15:30 on 2027-01-02", "1.2", "已经三天了。"]) {
    assert.equal(splitNumbers(text).join(""), text);
  }
});
