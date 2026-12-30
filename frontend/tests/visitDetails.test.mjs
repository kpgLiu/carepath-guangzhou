import assert from "node:assert/strict";
import test from "node:test";
import {
  blankDraft, cardLines, detailText, emptyDetail, hasInvalidDuration, phraseGroups, toggleSymptom,
} from "../src/visitCardData.ts";
import {
  canConfirm, checkReply, confirmedReply, emptyReply, replyOptions, reviseReply, validReplyDate,
} from "../src/visitReplyData.ts";

test("keep each symptom's own duration, location, side and course next to its label", () => {
  const original = "  Ear pain started yesterday.\nMy knee has hurt for 2 weeks.";
  const draft = blankDraft(["joint_pain", "earache", "earache", "unknown"], original);
  draft.details.earache = { duration: "1", unit: "day", area: "ear", side: "left", change: "same" };
  draft.details.joint_pain = { duration: "2", unit: "week", area: "knee", side: "right", change: "improving" };
  const lines = cardLines(draft);
  assert.deepEqual(lines[1], {
    label: ["Earache", "耳痛"],
    value: ["1 day · Ear · My left · No change", "1 天 · 耳部 · 本人左侧 · 无明显变化"],
  });
  assert.deepEqual(lines[2], {
    label: ["Joint pain", "关节痛"],
    value: ["2 weeks · Knee · My right · Getting better", "2 周 · 膝部 · 本人右侧 · 有所好转"],
  });
  assert.equal(lines[3].value, original);
  assert.equal(lines.length, 4);
});

test("empty details add no invented duration, location or change", () => {
  assert.equal(detailText(emptyDetail()), null);
  assert.deepEqual(detailText({ ...emptyDetail(), duration: "30", unit: "minute" }), ["30 minutes", "30 分钟"]);
  assert.deepEqual(detailText({ ...emptyDetail(), side: "both", change: "intermittent" }),
    ["Both sides · Comes and goes", "双侧 · 时有时无"]);
  assert.deepEqual(detailText({ ...emptyDetail(), area: "all", side: "left" }),
    ["Whole body", "全身"]);
});

test("a bad duration prevents display until corrected or the symptom is removed", () => {
  const draft = blankDraft(["earache", "cough"], "Original words");
  draft.details.earache = { ...emptyDetail(), side: "left", duration: "1.9" };
  draft.details.cough = { ...emptyDetail(), duration: "1", unit: "week" };
  assert.equal(hasInvalidDuration(draft), true);
  const removed = toggleSymptom(draft, "earache");
  assert.equal(hasInvalidDuration(removed), false);
  assert.equal(removed.details.earache, undefined);
  const added = toggleSymptom(removed, "earache");
  assert.equal(added.details.earache, undefined);
  assert.deepEqual(added.details.cough, draft.details.cough);
  assert.equal(added.description, draft.description);
  assert.deepEqual(cardLines(blankDraft()), []);
});

test("staff must choose a reply and explicitly confirm it each time", () => {
  const topic = "registration";
  const empty = emptyReply();
  assert.equal(canConfirm(empty, topic), false);
  assert.equal(confirmedReply({ ...empty, confirmed: true }, topic), null);
  const selected = reviseReply(empty, { choice: "appointment" });
  assert.equal(canConfirm(selected, topic), true);
  assert.equal(checkReply(selected, topic).patientChecked, false);
  assert.equal(confirmedReply(selected, topic), null);
  const answer = { ...selected, confirmed: true };
  const both = checkReply(answer, topic);
  assert.equal(both.patientChecked, true);
  assert.deepEqual(confirmedReply(answer, topic),
    ["Please show the appointment confirmation.", "请出示预约凭证。"]);
  for (const edit of [{ date: "2028-01-01" }, { time: "08:45" }, { choice: "passport" }, {}]) {
    const revised = reviseReply(both, edit);
    assert.equal(confirmedReply(revised, topic), null);
    assert.equal(revised.patientChecked, false);
  }
  assert.equal(confirmedReply(answer, "billing"), null);
  assert.equal(confirmedReply({ ...answer, choice: "__proto__" }, topic), null);
  assert.equal(confirmedReply(emptyReply(), topic), null);
});

test("a staff date/time is Guangzhou wall time, never an inferred date or timezone conversion", () => {
  const answer = { ...emptyReply(), choice: "followUp", confirmed: true };
  assert.equal(canConfirm(answer, "consultation"), false);
  assert.equal(validReplyDate("", "00:01"), false);
  for (const date of ["2027-02-29", "2028-13-01", "not a date"]) assert.equal(validReplyDate(date, ""), false);
  for (const time of ["24:00", "12:60", "3pm"]) assert.equal(validReplyDate("2028-02-29", time), false);
  const dated = { ...answer, date: "2028-02-29" };
  assert.deepEqual(confirmedReply(dated, "consultation"),
    ["Here is the follow-up date.\n2028-02-29 (Guangzhou)", "这是复诊日期。\n2028-02-29（广州时间）"]);
  const late = { ...dated, time: "23:58" };
  for (const line of confirmedReply(late, "consultation")) assert.match(line, /2028-02-29 23:58/);
});

test("staff replies for every group have both language versions", () => {
  for (const { topic } of phraseGroups) {
    for (const [en, zh] of Object.values(replyOptions(topic))) {
      assert.match(en, /[A-Za-z]/);
      assert.match(zh, /\p{Script=Han}/u);
    }
  }
});
