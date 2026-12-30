import assert from "node:assert/strict";
import test from "node:test";
import { bilingual, languageName, standardLanguages, volunteerLanguages } from "../src/volunteerApplication.ts";
import { spokenLanguages } from "../src/companionDisplay.ts";

test("volunteer spoken language choices match patient search, preserving custom labels", () => {
  assert.deepEqual(volunteerLanguages.toSorted(), Object.keys(spokenLanguages).toSorted());
  for (const key of volunteerLanguages) {
    assert.deepEqual(standardLanguages([key, key.toUpperCase(), languageName(key)]), [languageName(key)]);
  }
  assert.deepEqual(standardLanguages(["zh", " 普通话 ", "英语", "ENGLISH", "Example", ""]), ["Mandarin", "English", "Example"]);
});

test("require Mandarin or Cantonese and a supported foreign language, independent of AI assistance", () => {
  for (const languages of [[], ["粤语", "普通话"], ["English", "French"], ["zh", "Not English"], ["zh", "AI"]]) {
    assert.equal(bilingual(languages), false);
  }
  for (const languages of [["粤语", "英语"], ["ZH-cn", "日本語"], ["YUE", "FR"], ["en", "zh"]]) {
    assert.equal(bilingual(languages), true);
  }
});
