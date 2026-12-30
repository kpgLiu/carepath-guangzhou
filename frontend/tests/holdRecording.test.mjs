import assert from "node:assert/strict";
import { test } from "node:test";
import { holdRecording } from "../src/holdRecording.ts";

const clip = new Blob(["mock"], { type: "audio/wav" });

function press(t) {
  const events = [];
  const uploads = [];
  const result = Promise.withResolvers();
  const mic = {
    stop() { events.push("stop"); },
    cancel() { mic.closed = true; },
  };
  const hold = holdRecording(100, {
    record(handlers) { mic.handlers = handlers; return mic; },
    upload(body, signal) { uploads.push({ body, signal }); return result.promise; },
    show: view => events.push(view),
    tap: () => events.push("tap"),
    cancel: () => events.push("cancel"),
    fail: reason => events.push(reason),
    draft: text => events.push(text),
  });
  t.after(hold.dispose);
  return { hold, mic, events, uploads, result };
}

function preview(t) {
  const state = press(t);
  t.mock.timers.tick(300);
  state.mic.handlers.started();
  state.hold.release(100);
  state.mic.handlers.ready(clip);
  return state;
}

test("tap and interrupted press never ask for the microphone", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const tap = press(t);
  t.mock.timers.tick(299);
  tap.hold.release(100);
  const interrupted = press(t);
  interrupted.hold.dispose();
  const swipe = press(t);
  swipe.hold.move(50);
  t.mock.timers.tick(500);
  swipe.hold.release(50);
  assert.deepEqual(tap.events, ["tap"]);
  assert.deepEqual(interrupted.events, []);
  assert.deepEqual(swipe.events, ["cancel"]);
  for (const state of [tap, interrupted, swipe]) assert.equal(state.mic.handlers, undefined);
});

test("release during permission prompt cancels pending capture and offers explicit start", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { hold, mic, events } = press(t);
  t.mock.timers.tick(300);
  hold.release(100);
  assert.equal(mic.closed, true);
  mic.handlers.started();
  mic.handlers.failed("empty");
  assert.deepEqual(events, ["opening", "tap"]);
});

test("slide up to discard, including a release without an intermediate move event", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const move of [true, false]) {
    const { hold, mic, events, uploads } = press(t);
    t.mock.timers.tick(300);
    mic.handlers.started();
    if (move) hold.move(52);
    hold.release(52);
    mic.handlers.ready(clip);
    await hold.consent();
    assert.deepEqual(events, ["opening", "listening", ...(move ? ["discard"] : []), "cancel"]);
    assert.equal(mic.closed, true);
    assert.deepEqual(uploads, []);
  }
});

test("returning to the button and releasing only previews, consent sends the clip once", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { hold, mic, events, uploads, result } = press(t);
  t.mock.timers.tick(300);
  mic.handlers.started();
  hold.move(1);
  hold.move(80);
  hold.release(80);
  hold.release(80);
  await hold.consent();
  mic.handlers.ready(clip);
  assert.deepEqual(events, ["opening", "listening", "discard", "listening", "stopping", "stop", { clip }]);
  assert.deepEqual(uploads, []);
  const pending = hold.consent();
  await hold.consent();
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].body, clip);
  assert.equal(events.at(-1), "sending");
  result.resolve({ kind: "draft", text: "Example" });
  await pending;
  assert.equal(events.at(-1), "Example");
});

test("backgrounding, clearing and unmounting discard local work and ignore late responses", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const stage of ["listening", "stopping", "preview", "sending"]) {
    const { hold, mic, events, uploads, result } = press(t);
    t.mock.timers.tick(300);
    mic.handlers.started();
    if (stage !== "listening") hold.release(100);
    if (stage === "preview" || stage === "sending") mic.handlers.ready(clip);
    const pending = stage === "sending" && hold.consent();
    const before = [...events];
    hold.dispose();
    mic.handlers.ready(clip);
    hold.release(100);
    await hold.consent();
    result.resolve({ kind: "draft", text: "stale" });
    await pending;
    assert.equal(mic.closed, true);
    assert.deepEqual(events, before);
    if (stage === "sending") assert.equal(uploads[0].signal.aborted, true);
    else assert.deepEqual(uploads, []);
  }
});

test("capture and transcription failures never yield drafts or automatic retries", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const denied = press(t);
  t.mock.timers.tick(300);
  denied.mic.handlers.failed("denied");
  denied.hold.release(100);
  assert.deepEqual(denied.events, ["opening", "denied"]);
  for (const kind of ["blocked", "review", "emergency", "private", "unavailable", "network"]) {
    const { hold, events, result, uploads } = preview(t);
    const pending = hold.consent();
    if (kind === "network") result.reject(new Error("offline"));
    else result.resolve({ kind, text: "unsafe" });
    await pending;
    await hold.consent();
    assert.equal(events.at(-1), ["unavailable", "network"].includes(kind) ? "micError" : kind);
    assert.equal(uploads.length, 1);
  }
});
