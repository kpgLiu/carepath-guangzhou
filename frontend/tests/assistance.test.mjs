import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

// Load the same TS and TSX modules the app uses without listening on a port.
const vite = await createServer({
  configFile: false, envFile: false, logLevel: "silent",
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
after(() => vite.close());
const display = await vite.ssrLoadModule("/src/assistanceDisplay.ts");
const api = await vite.ssrLoadModule("/src/assistanceApi.ts");
const { stateLabel, noticeLabel, waitLabel } = await vite.ssrLoadModule("/src/assistanceCopy.ts");
const { RequestSummary } = await vite.ssrLoadModule("/src/AssistanceForm.tsx");

const hospital = "44e4ea4d-b211-4969-bbfe-50fb0e51dc6b";
const campus = "92819f98-7aba-4c90-a0b3-6e1649122921";
const day = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
const draft = {
  campus, language: "en", start: day + "T14:00", end: day + "T15:00", tasks: ["reports", "check_in"],
};

test("registration survives sign-in with only safe filters and fixed task codes", () => {
  const query = "?help=1&language=en&date=" + day + "&period=afternoon&hospital=" + hospital + "&campus=" + campus;
  const link = display.loginLink(query + "&offset=42&profile=" + campus + "&type=paid&description=sensitive",
    "#tasks=reports,navigation,check_in,other&phone=sensitive");
  assert.equal(link, "/account?assist=1&" + query.slice(1) + "#tasks=check_in,reports");
  const url = new URL(link, "https://example.invalid");
  assert.deepEqual(display.assistanceReturn(url.searchParams, url.hash), {
    href: "/assistance" + query + url.hash, accountQuery: url.search + url.hash,
  });
  assert.equal(display.assistanceReturn(new URLSearchParams("help=1")), null);
  assert.equal(display.loginLink("?next=//example.invalid", "#matches"), "/account?assist=1#matches");
  assert.equal(display.loginLink("", "#alerts"), "/account?assist=1#alerts");
  assert.equal(display.loginLink("", "#other"), "/account?assist=1");
});

test("Guangzhou time, explicit service tasks and 90-day horizon are enforced", () => {
  assert.deepEqual(display.initialTimes({ date: day, period: "afternoon" }),
    { start: day + "T14:00", end: day + "T15:00" });
  assert.deepEqual(display.requestDetails({ ...draft, symptoms: "sensitive",
    tasks: ["navigation", "reports", "check_in", "check_in", "sensitive"] }), {
    campus_id: campus, language: "en", starts_at: day + "T06:00:00.000Z", ends_at: day + "T07:00:00.000Z",
    support: ["check_in", "reports"],
  });
  for (const bad of [{ tasks: [] }, { tasks: ["navigation"] }, { campus: "" }, { language: "__proto__" }]) {
    assert.equal(display.requestDetails({ ...draft, ...bad }), "missing");
  }
  const tooFar = new Date(Date.now() + 94 * 86400000).toISOString().slice(0, 10);
  for (const bad of [{ end: draft.start }, { end: day + "T22:01" }, { start: "" },
    { start: tooFar + "T14:00", end: tooFar + "T15:00" }]) {
    assert.equal(display.requestDetails({ ...draft, ...bad }), "invalid_time");
  }
});

test("both review screens display only the campus, language, time and task labels", () => {
  const details = { ...display.requestDetails(draft), patient_id: "sensitive", symptoms: "sensitive" };
  for (const locale of ["en", "zh-CN"]) {
    const html = renderToStaticMarkup(createElement(RequestSummary, { details, locale, site: "Example campus" }));
    assert.match(html, /Example campus/);
    assert.match(html, /English/);
    assert.match(html, /14:00.+15:00/);
    assert.match(html, locale === "en" ? /Check-in/ : /就诊报到/);
    assert.doesNotMatch(html, /sensitive/);
  }
});

test("the wait clock stops at the actual response, including a later cancellation", () => {
  const created_at = day + "T06:00:00+08:00";
  const responded_at = day + "T07:15:23+08:00";
  assert.equal(waitLabel({ created_at }, "en", Date.parse(created_at) + 32_000), "Waiting under 1 min");
  assert.equal(waitLabel({ created_at, responded_at }, "en"), "Accepted after 1 h 15 min");
  assert.equal(waitLabel({ created_at, responded_at }, "zh-CN"), "接单耗时 1 小时 15 分钟");
});

test("a late cancellation supersedes an earlier match and alerts link only to in-app pages", () => {
  assert.equal(stateLabel({ status: "open" }, "en"), "Waiting for a volunteer");
  assert.match(noticeLabel("available", "zh-CN"), /仍待接单/);
  assert.equal(stateLabel({ status: "matched", booking_status: "confirmed" }, "zh-CN"), "陪诊已确认");
  assert.equal(stateLabel({ status: "matched", booking_status: "cancelled" }, "zh-CN"), "已取消");
  assert.equal(stateLabel({ status: "matched", booking_status: "completed" }, "en"), "Completed");
  assert.equal(display.alertLink({ kind: "match", request_id: campus }), "#matches");
  assert.equal(display.alertLink({ kind: "expired", request_id: campus }), "#requests");
  assert.equal(display.alertLink({ kind: "confirmed", booking_id: campus }), "/bookings/" + campus);
  assert.equal(display.alertLink({ kind: "changes_requested" }), "/account/companion-profile");
  assert.match(noticeLabel("declined", "zh-CN"), /未被接受/);
});

test("board, registration, withdrawal, acceptance and read receipts use private same-origin requests", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (path, options) => {
    assert.equal(options.credentials, "same-origin");
    assert.equal(options.cache, "no-store");
    assert.equal(options.redirect, "error");
    calls.push([path, options.method || "GET", options.body && JSON.parse(options.body)]);
    return path.endsWith("/read") ? new Response(null, { status: 204 }) : Response.json({});
  });
  const payload = { ...display.requestDetails(draft), request_key: hospital, consent: true };
  await api.getAssistance(new AbortController().signal);
  await api.registerNeed(payload);
  await api.withdrawNeed(campus);
  await api.claimNeed(campus);
  await api.readAlerts(["a"]);
  const base = "/api/v1/assistance";
  assert.deepEqual(calls, [
    [base, "GET", undefined], [base, "POST", payload],
    [base + "/" + campus + "/withdraw", "POST", undefined],
    [base + "/" + campus + "/claim", "POST", undefined],
    [base + "/read", "POST", { ids: ["a"] }],
  ]);
});
