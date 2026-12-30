import assert from "node:assert/strict";
import test from "node:test";
import { guideRequest, parseGuidance, staffQuestion, suggestedDetail } from "../src/visitNeeds.ts";
import { makePhrasebook, patientPhrases } from "../src/conversationPhrases.ts";
import { blankDraft, cardLines, emptyDetail, symptomIDs } from "../src/visitCardData.ts";

test("the initial request is usable as an offline staff message in both languages", () => {
  const lookup = makePhrasebook(patientPhrases);
  const en = "I don’t feel well. Where should I go? Can someone help me see a doctor?";
  const zh = "我身体不舒服，该去哪里？有没有人能帮我看医生？";
  assert.equal(lookup(en.replace("’", "'"), "en"), zh);
  assert.equal(lookup(zh, "zh-CN"), en);
});

test("only a supported combination can produce a staff question", () => {
  const name = ["Dentistry", "口腔科"];
  assert.equal(staffQuestion("toothache", null, name), null);
  assert.equal(staffQuestion("rash", "dental", name), null);
  assert.equal(staffQuestion("fever", "dental", name), null);
  assert.deepEqual(staffQuestion("toothache", "dental", name),
    ["I have a toothache. Is Dentistry the right department?", "我牙痛，请问适合挂口腔科吗？"]);
});

test("each turn sends only the current answer, current step and provider selected for this turn", () => {
  const first = guideRequest(" I don't feel well. Where should I go? Can someone help me see a doctor? ", "start", "deepseek");
  const reply = guideRequest("第一种", "need", "local");
  assert.equal(first.text[0], "I");
  assert.deepEqual(reply, { text: "第一种", provider: "local", step: "need", consent: true });
  for (const text of ["", "   ", "A".repeat(241)]) assert.throws(() => guideRequest(text, "need", "local"));
});

test("only known single labels can reach the confirmation view, no model text is rendered", () => {
  const plain = { kind: "clarify", department: null, phrases: [], source: "local" };
  assert.deepEqual(parseGuidance({ ...plain, message: "Untrusted free text" }, symptomIDs), plain);
  const symptom = { kind: "symptom", department: "dental", phrases: ["toothache"], source: "ai" };
  assert.deepEqual(parseGuidance(symptom, symptomIDs), symptom);
  for (const malformed of [
    { ...plain, department: "dental" }, { ...symptom, kind: "companion" }, { ...symptom, phrases: [] },
    { ...plain, kind: "hospital" }, { ...symptom, phrases: ["rash", "toothache"] },
    { ...symptom, phrases: ["unknown"] }, { ...plain, source: "guessed" },
  ]) assert.throws(() => parseGuidance(malformed, symptomIDs));
  assert.deepEqual(parseGuidance({ ...symptom, kind: "emergency" }, symptomIDs), { ...plain, kind: "emergency" });
});

test("explicit durations in English and Chinese survive confirmation and bilingual card handoff", () => {
  for (const words of ["My tooth has been hurting for two days. It hurts when I eat.", "我牙疼两天了。", "我牙痛持续了２天"]) {
    const detail = { ...emptyDetail(), ...suggestedDetail(words) };
    const draft = blankDraft(["toothache"], "", detail);
    assert.deepEqual(cardLines(draft).map(item => item.value), [["Toothache", "牙痛"], ["2 days", "2 天"]]);
  }
  assert.deepEqual(suggestedDetail("My left ear hurts for 3 hours."), { side: "left", duration: "3", unit: "hour" });
  assert.deepEqual(suggestedDetail("我的右侧手臂有皮疹，持续两周。"), { side: "right", duration: "2", unit: "week" });
});

test("ambiguous timing, numbers, negations and conversational uses of right and left do not invent details", () => {
  for (const words of ["since last night", "for 1.5 hours", "for 4-5 days", "for 2 days, then for 3 hours",
    "for 2 weeks, 3 days", "两天前开始", "我牙痛两天左右", "for 0 days", "for 2026 days", "我牙痛大约两天",
    "my left arm and right leg", "不是左侧", "I left home", "right now", "Can you check if I am right?"]) {
    assert.deepEqual(suggestedDetail(words), {}, words);
  }
});
