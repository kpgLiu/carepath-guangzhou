import assert from 'node:assert/strict';
import { test } from 'node:test';
import { urgentCue } from '../src/urgent.ts';

test("offline alerts match English and Chinese warnings, including mixed descriptions", () => {
  for (const input of ["牙痛、胸部不适", "I can’t breathe", "My chest feels tight", "呼 吸 困 难", "喉咙很紧",
    "I am bleeding a lot", "I can’t swallow", "口唇发紫", "说话不清", "my speech is slurred"]) {
    assert.equal(urgentCue(input), true, input);
  }
  for (const input of ["toothache", "鼻塞", "a sore throat", "cough"]) assert.equal(urgentCue(input), false);
});

test("a language barrier is distinct from an inability to speak", () => {
  for (const text of ["I can't speak English.", "I can’t speak Chinese.", "I cannot speak Mandarin."]) {
    assert.equal(urgentCue(text), false);
  }
  assert.equal(urgentCue("I cannot speak."), true);
  assert.equal(urgentCue("I can't speak Chinese and have chest pain."), true);
});
