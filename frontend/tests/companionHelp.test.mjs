import assert from "node:assert/strict";
import test from "node:test";
import {
  directorySearch, emptyDirectoryFilters, helpTasks, profileReturn, readFilters, readTasks,
  staffRequest, volunteerFilters,
} from "../src/companionDisplay.ts";
import { urgentCue } from "../src/urgent.ts";

const profile = "13932d1c-2be8-4c77-9eee-e28a4526b831";
const hospital = "44e4ea4d-b211-4969-bbfe-50fb0e51dc6b";
const campus = "92819f98-7aba-4c90-a0b3-6e1649122921";

test("the volunteer entry needs no campus and cannot select a paid service", () => {
  for (const query of ["help=1", "help=1&type=paid", "help=1&campus=" + campus]) {
    const filters = readFilters(new URLSearchParams(query));
    assert.deepEqual(filters, volunteerFilters);
    assert.equal(filters.type, "volunteer");
    assert.equal(filters.campusId, "");
    assert.equal(directorySearch(filters), "?help=1");
  }
  assert.equal(readFilters(new URLSearchParams("type=paid")).type, "paid");
  assert.equal(directorySearch(emptyDirectoryFilters, undefined, ["reports"]), "");
});

test("login and registration preserve dates, language, campus and only allowed tasks", () => {
  const filters = {
    ...volunteerFilters, hospitalId: hospital, campusId: campus,
    date: "2028-07-26", language: "en", period: "morning", offset: 12,
  };
  const tasks = ["check_in", "reports"];
  const url = new URL("/account" + directorySearch(filters, profile, tasks), "https://example.invalid");
  assert.doesNotMatch(url.search, /tasks|check_in|reports/);
  assert.equal(url.hash, "#tasks=check_in,reports");
  url.searchParams.set("description", "synthetic");
  url.searchParams.set("phone", "synthetic");
  url.searchParams.set("tasks", "pharmacy");
  const back = profileReturn(url.searchParams, "#tasks=reports,check_in,reports,navigation,synthetic&name=synthetic");
  assert.equal(back.href, "/companions/" + profile + directorySearch(filters, undefined, tasks));
  assert.equal(back.accountQuery, directorySearch(filters, profile, tasks));
  const registered = new URL("/account/register" + back.accountQuery, url);
  assert.deepEqual(profileReturn(registered.searchParams, registered.hash), back);
  assert.deepEqual(readFilters(registered.searchParams), filters);
  assert.deepEqual(readTasks(registered.hash), tasks);
  assert.deepEqual(readTasks("#tasks=__proto__,phone,diagnosis,navigation"), []);
  assert.equal(profileReturn(new URLSearchParams({ profile }), "#tasks=reports").href, "/companions/" + profile);
});

test("the on-screen staff request can only contain fixed bilingual phrases", () => {
  assert.deepEqual(staffRequest(["unknown", "navigation"]), staffRequest([]));
  assert.deepEqual(staffRequest(["reports", "check_in", "reports"]), [
    "Could someone help me check in and collect my reports?",
    "您好，我需要就诊报到、领取报告，请问有工作人员能帮我吗？",
  ]);
  const unique = new Set();
  for (let mask = 0; mask < 2 ** helpTasks.length; mask++) {
    const tasks = helpTasks.filter((_, i) => (mask & (1 << i)));
    const [en, zh] = staffRequest(tasks);
    assert.match(en, /^Could someone help me .+\?$/);
    assert.match(zh, /^您好，.+？$/);
    assert.ok(en.length <= 200 && zh.length <= 65);
    assert.ok(!urgentCue(en) && !urgentCue(zh));
    unique.add(en);
    unique.add(zh);
  }
  assert.equal(unique.size, 2 * 2 ** helpTasks.length);
});
