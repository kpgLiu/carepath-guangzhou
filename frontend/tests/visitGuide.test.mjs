import assert from "node:assert/strict";
import test from "node:test";

import {
  campuses, guideSections, loadProgress, registrationHelp, saveChecks, visibleChecks,
} from "../src/visitGuideData.ts";
import { replyOptions } from "../src/visitReplyData.ts";

const steps = (booked) => guideSections(booked).flatMap((section) => section.steps);

function bilingual(pair) {
  assert.equal(pair.length, 2);
  assert.match(pair[0], /[A-Za-z]/);
  assert.match(pair[1], /[\p{Script=Han}]/u);
}

test("both starting points cover the full visit with bilingual staff questions", () => {
  for (const booked of [true, false]) {
    const list = steps(booked);
    assert.equal(guideSections(booked).length, 3);
    assert.equal(new Set(list.map(({ id }) => id)).size, list.length);
    for (const step of list) {
      assert.ok(Number.isSafeInteger(step.id));
      for (const pair of [step.title, step.hint, step.question]) bilingual(pair);
      assert.ok(Object.keys(replyOptions(step.topic)).length > 4);
    }
    const titles = list.map((step) => step.title[1]).join(" ");
    for (const term of ["报到", "缴费", "问诊", "检查", "取药", "报告", "发票", "保险", "复诊"]) {
      assert.ok(titles.includes(term), term);
    }
    assert.match(titles, booked ? /核对预约.*核对证件/ : /护照建档.*预约挂号/);
    assert.doesNotMatch(titles, booked ? /预约挂号/ : /核对预约/);
  }
});

test("first visits, mismatches, missing mobile service and check-in failures have distinct questions", () => {
  const pairs = registrationHelp.map(({ title, question }) => {
    bilingual(title);
    bilingual(question);
    return question;
  });
  assert.equal(new Set(pairs.map(([en]) => en)).size, pairs.length);
  for (const [english, chinese] of [
    [/first visit.*passport/, /护照建档/], [/spelling and spaces/, /姓名.*拼写/],
    [/recognize my passport/, /识别我的护照/], [/mobile number/, /内地手机号/],
    [/verification code/, /短信验证码/], [/check in manually/, /人工报到/],
  ]) {
    assert.ok(pairs.some(([en, zh]) => english.test(en) && chinese.test(zh)), String(english));
  }
});

test("switching booking paths preserves shared steps and never checks another path’s tasks", () => {
  const before = steps(false).map((s) => s.id);
  const after = steps(true).map((s) => s.id);
  const common = before.filter((id) => after.includes(id));
  assert.ok(common.length && common.length < before.length);
  assert.deepEqual(visibleChecks(before, true), common);
  assert.deepEqual(visibleChecks(after, false), common);
});

test("only the selected checklist and whitelisted numeric checkmarks survive refresh, and clear removes just the checklist", () => {
  const data = new Map([["unrelated", "keep"]]);
  const tab = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: (key) => data.delete(key),
  };
  const ids = steps(true).map(({ id }) => id);
  assert.equal(saveChecks(tab, [...ids, ids[0], 999, "nansha", { private: "test" }], true), true);
  assert.equal(data.size, 2);
  assert.deepEqual([...data.values()], ["keep", JSON.stringify({ booked: true, checked: ids })]);
  assert.deepEqual(loadProgress(tab).checked, ids);
  for (const checked of [[], [5]]) {
    assert.equal(saveChecks(tab, checked, true), true);
    assert.deepEqual(loadProgress(tab), { booked: true, checked });
  }
  assert.equal(saveChecks(tab, [], false), true);
  assert.deepEqual([...data.entries()], [["unrelated", "keep"]]);
  assert.deepEqual(loadProgress(tab).checked, []);
});

test("bad or unavailable tab storage cannot inject data or prevent using the checklist", () => {
  const blocked = {
    getItem() { throw new Error("blocked"); },
    setItem() { throw new Error("blocked"); },
    removeItem() { throw new Error("blocked"); },
  };
  for (const storage of [null, blocked]) {
    assert.deepEqual(loadProgress(storage).checked, []);
    assert.equal(saveChecks(storage, [1], false), false);
    assert.equal(saveChecks(storage, [], false), false);
  }
  for (const raw of ["not json", '{"id":1}', '["1"]', "[1,999]", "[1,null]", "[1,".repeat(130)]) {
    assert.deepEqual(loadProgress({ getItem: () => raw }).checked, []);
  }
});

test("the two existing campus entries keep bilingual official information and source dates", () => {
  assert.deepEqual(campuses.map((campus) => campus.id), ["nansha", "dongchuan"]);
  for (const campus of campuses) {
    for (const pair of [campus.name, campus.identity, campus.booking]) bilingual(pair);
    assert.match(campus.checked, /^\d{4}-\d\d-\d\d$/);
    assert.ok(campus.sources.length >= 2);
    for (const { label, url } of campus.sources) {
      bilingual(label);
      assert.match(url, /^https:\/\/(?:nansha\.fahsysu\.org\.cn|www\.gdghospital\.org\.cn)\//);
    }
  }
});
