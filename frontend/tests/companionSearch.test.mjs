import assert from "node:assert/strict";
import test from "node:test";
import {
  campusLabel, directorySearch, emptyDirectoryFilters, inShanghaiField, profileReturn, readFilters,
} from "../src/companionDisplay.ts";

const id = "d37e35ba-4c04-4ba0-a312-53b78b3a55fe";
const otherId = "3961981e-41bf-46fc-8e55-7bb51f1a60b0";

test("login and registration retain only known filters and a local profile ID", () => {
  const filters = {
    language: "en", date: "2028-02-29", period: "morning", offset: 12,
    hospitalId: id, campusId: otherId, type: "volunteer",
  };
  const query = new URLSearchParams(directorySearch(filters, id));
  query.set("next", "//example.invalid/");
  query.set("phone", "fake");
  const back = profileReturn(query);
  assert.equal(back.href, `/companions/${id}${directorySearch(filters)}`);
  assert.equal(back.accountQuery, directorySearch(filters, id));
  assert.deepEqual(readFilters(new URLSearchParams(back.accountQuery)), filters);
  assert.deepEqual(profileReturn(new URLSearchParams(back.accountQuery)), back);
  for (const invalid of ["", "/account", "//example.invalid/", "javascript:alert(1)", id + "/../../admin"]) {
    assert.equal(profileReturn(new URLSearchParams({ profile: invalid })), null);
  }
});

test("reject incompatible, malformed and absent filters", () => {
  const query = new URLSearchParams({
    language: "__proto__", date: "2027-02-29", period: "morning", type: "bad", offset: "-1",
    campus: id, hospital: "abc",
  });
  assert.deepEqual(readFilters(query), emptyDirectoryFilters);
  assert.equal(directorySearch(emptyDirectoryFilters), "");
  assert.equal(readFilters(new URLSearchParams("period=evening")).period, "");
  assert.equal(inShanghaiField("2028-02-28T16:00:00Z"), "2028-02-29T00:00:00");
});

test("distinguish similarly named campuses by hospital in both languages", () => {
  const campus = { name_zh: "测试院区", name_en: "Test campus", hospital_id: id };
  const hospitals = [{ id, name_zh: "测试医院", name_en: "Test hospital" }];
  assert.equal(campusLabel(campus, hospitals, "en"), "Test hospital · 测试医院 / Test campus · 测试院区");
  assert.equal(campusLabel(campus, hospitals, "zh-CN"), "测试医院 / 测试院区");
});
