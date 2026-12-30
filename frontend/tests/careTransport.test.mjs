import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { getCareCapabilities, read, transcribe } from "../src/careTransport.ts";

const originalFetch = globalThis.fetch;
const clip = new Blob([new Uint8Array(32044)], { type: "audio/wav" });
const signal = new AbortController().signal;
globalThis.window = globalThis;
afterEach(() => { globalThis.fetch = originalFetch; });

test("voice requires explicit support for the current provider", async () => {
  for (const [data, expected] of [
    [{ provider: "deepseek", asr: "deepseek" }, true],
    [{ provider: "deepseek" }, false],
    [{ provider: "openai", asr: "deepseek" }, false],
    [{ provider: "local", asr: "deepseek" }, false],
    [{ provider: "other", asr: "other" }, false],
  ]) {
    globalThis.fetch = async (url, options) => {
      assert.equal(url, "/api/v1/care/capabilities");
      assert.equal(options.method, "GET");
      assert.equal(options.headers, undefined);
      return Response.json(data);
    };
    assert.equal((await getCareCapabilities(signal)).deepseekVoice, expected);
  }
});

test("one clip produces one draft, never an automatic follow-up or a cookie", async () => {
  let calls = 0;
  globalThis.fetch = async (url, options) => {
    calls++;
    assert.equal(url, "/api/v1/care/transcribe");
    assert.equal(options.method, "POST");
    assert.deepEqual(options.headers, { "Content-Type": "audio/wav", "X-Care-Audio-Consent": "deepseek" });
    assert.equal(options.body, clip);
    assert.equal(options.credentials, "omit");
    assert.equal(options.cache, "no-store");
    assert.equal(options.redirect, "error");
    return Response.json({ kind: "draft", text: " 请帮我核对预约时间。 " });
  };
  assert.deepEqual(await transcribe(clip, signal), { kind: "draft", text: "请帮我核对预约时间。" });
  assert.equal(calls, 1);
});

test("a subsequent text request carries no audio consent", async () => {
  globalThis.fetch = async (_, options) => {
    assert.deepEqual(options.headers, { "Content-Type": "application/json" });
    assert.deepEqual(JSON.parse(options.body), { text: "Hello" });
    return Response.json({});
  };
  await read("translate", signal, { text: "Hello" });
});

test("blocked or malformed results cannot fill a draft", async () => {
  for (const kind of ["private", "review", "emergency", "blocked", "unavailable"]) {
    globalThis.fetch = async () => Response.json({ kind, text: "must not appear" });
    assert.deepEqual(await transcribe(clip, signal), { kind });
  }
  for (const result of [{ kind: "draft", text: " " }, { kind: "draft", text: "a".repeat(241) }, { kind: "other" }]) {
    globalThis.fetch = async () => Response.json(result);
    await assert.rejects(transcribe(clip, signal));
  }
});

test("invalid clips never upload and cancelled uploads are not retried", async () => {
  let calls = 0;
  globalThis.fetch = async (_, options) => {
    calls++;
    return new Promise((_, reject) => {
      options.signal.addEventListener("abort", () => reject(options.signal.reason));
    });
  };
  for (const invalid of [new Blob(["wrong"]), new Blob([new Uint8Array(960045)], { type: "audio/wav" })]) {
    await assert.rejects(transcribe(invalid, signal));
  }
  assert.equal(calls, 0);
  const controller = new AbortController();
  const request = transcribe(clip, controller.signal);
  controller.abort();
  await assert.rejects(request, { name: "AbortError" });
  assert.equal(calls, 1);
});
