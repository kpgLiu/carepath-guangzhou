import assert from "node:assert/strict";
import { test } from "node:test";
import { playLine } from "../src/chatPlayback.ts";
import { readOnDevice } from "../src/speech.ts";

const settle = () => new Promise(resolve => setImmediate(resolve));
const wav = Buffer.from(
  "524946462800000057415645666d74201000000001000100c05d000080bb0000020010006461746104000000ff7f0080", "hex",
);
const response = (bytes = wav, headers = {}) => new Response(bytes, {
  headers: { "Content-Type": "audio/wav", ...headers },
});

function browser(t) {
  const original = globalThis.window;
  t.after(() => {
    if (original === undefined) delete globalThis.window;
    else globalThis.window = original;
  });
  const device = {
    requests: [], events: [], decoded: [], sources: [], spoken: [], results: [], cancelled: 0, closed: 0,
    get: () => response(),
    decode: () => ({ duration: 2 }),
    play(text = "Hello", language = "en", consent = true) {
      const cancel = playLine(text, language, consent, ok => device.results.push(ok), readOnDevice);
      t.after(cancel);
      return cancel;
    },
  };
  t.mock.method(globalThis, "fetch", async (url, options) => {
    device.events.push("fetch");
    device.requests.push({ url, ...options });
    return device.get();
  });
  globalThis.window = {
    navigator: { onLine: true },
    AudioContext: class {
      state = "running";
      destination = {};
      async resume() { device.events.push("resume"); return device.resuming; }
      async close() { device.closed++; this.state = "closed"; }
      async decodeAudioData(bytes) {
        device.decoded.push(Buffer.from(bytes));
        return device.decode();
      }
      createBufferSource() {
        const source = {
          connect(output) { this.output = output; },
          start() { this.started = true; },
          stop() { this.stopped = true; },
          disconnect() { this.output = undefined; },
        };
        device.sources.push(source);
        return source;
      }
    },
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
    speechSynthesis: {
      getVoices: () => ["en-US", "zh-CN"].map(lang => ({ lang, localService: true })),
      speak(speech) { device.spoken.push(speech); },
      cancel() { device.cancelled++; },
    },
  };
  return device;
}

test("one tap resumes audio immediately and sends just that line to the same origin", async t => {
  const d = browser(t);
  for (const [text, language] of [["Hello", "en"], ["您好。", "zh-CN"]]) {
    const cancel = d.play(text, language);
    assert.deepEqual(d.events.splice(0), ["resume"]);
    await settle();
    assert.deepEqual(d.events.splice(0), ["fetch"]);
    const { signal, body, ...request } = d.requests.pop();
    assert.deepEqual(request, {
      url: "/api/v1/care/speak", method: "POST", mode: "same-origin", credentials: "omit",
      cache: "no-store", redirect: "error", headers: { "Content-Type": "application/json" },
    });
    assert.deepEqual(JSON.parse(body), { text, language, consent: true });
    assert.equal(signal.aborted, false);
    assert.deepEqual(d.decoded.pop(), wav);
    const source = d.sources.pop();
    assert.ok(source.started && source.output);
    assert.deepEqual(d.results, []);
    const ended = source.onended;
    ended();
    ended();
    cancel();
    assert.equal(source.onended, null);
    assert.equal(source.output, undefined);
    assert.deepEqual(d.results.splice(0), [true]);
  }
  assert.deepEqual(d.spoken, []);
  assert.equal(d.closed, 2);
});

test("device-only, offline, unsupported and overlong lines never open a context or send text", async t => {
  const d = browser(t);
  d.play("Hello", "en", false)();
  window.navigator.onLine = false;
  d.play("您好", "zh-CN")();
  window.navigator.onLine = true;
  d.play("a".repeat(241))();
  delete window.AudioContext;
  d.play()();
  delete window.speechSynthesis;
  d.play()();
  await settle();
  assert.deepEqual(d.events, []);
  assert.deepEqual(d.spoken.map(item => item.lang), ["en-US", "zh-CN", "en-US", "en-US"]);
  assert.equal(d.cancelled, 4);
  assert.deepEqual(d.results, [false]);
});

test("numbers, mixed scripts and lines beyond the model limits stay on the device", async t => {
  const d = browser(t);
  const cases = [
    ["After 3 PM.", "en"], ["检查CT。", "zh-CN"], ["明天3点", "zh-CN"], ["中文", "en"],
    ["...", "en"], ["a".repeat(201), "en"], ["好".repeat(66), "zh-CN"],
  ];
  for (const [text, language] of cases) d.play(text, language)();
  await settle();
  assert.deepEqual(d.events, []);
  assert.deepEqual(d.spoken.map(item => item.text), cases.map(([text]) => text));
});

test("a locked audio context uses only device speech without sending the text", async t => {
  const d = browser(t);
  window.AudioContext = class extends window.AudioContext { state = "suspended"; };
  d.play();
  await settle();
  assert.deepEqual(d.events, ["resume"]);
  assert.equal(d.closed, 1);
  assert.equal(d.spoken.length, 1);
  d.spoken[0].onend();
  assert.deepEqual(d.results, [true]);
});

test("a failed request, invalid WAV or decoder failure falls back once to the local target voice", async t => {
  const d = browser(t);
  for (const get of [
    () => { throw new Error("unavailable"); },
    () => new Response(null, { status: 422 }),
    () => response(wav, { "Content-Type": "application/json" }),
    () => response(wav, { "Content-Length": "1440045" }),
    () => response(wav.subarray(0, 46)),
    () => response(Buffer.alloc(48)),
    () => response(Buffer.alloc(1_440_046)),
    () => { d.decode = () => { throw new Error("decoder error"); }; return response(); },
    () => { d.decode = () => ({ duration: 31 }); return response(); },
  ]) {
    d.get = get;
    d.play("您好。", "zh-CN");
    await settle();
    assert.equal(d.requests.splice(0).length, 1);
    assert.equal(d.spoken.length, 1);
    const speech = d.spoken.pop();
    assert.equal(speech.lang, "zh-CN");
    assert.equal(speech.text, "您好。");
    speech.onend();
    assert.deepEqual(d.results.splice(0), [true]);
  }
  assert.equal(d.decoded.length, 2);
  assert.equal(d.closed, 9);
  assert.deepEqual(d.sources, []);
});

test("cancel or timeout while unlocking, fetching or decoding suppresses all late playback", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const d = browser(t);
  for (const stage of ["resume", "fetch", "decode"]) {
    for (const expire of [false, true]) {
      const pending = Promise.withResolvers();
      d.resuming = stage === "resume" ? pending.promise : undefined;
      d.get = () => stage === "fetch" ? pending.promise : response();
      d.decode = () => pending.promise;
      const cancel = d.play();
      await settle();
      if (expire) t.mock.timers.tick(10_000);
      else cancel();
      if (stage === "resume") assert.deepEqual(d.requests, []);
      else assert.equal(d.requests.pop().signal.aborted, true);
      pending.resolve(stage === "fetch" ? response() : { duration: 2 });
      await settle();
      assert.equal(d.spoken.length, expire ? 1 : 0);
      cancel();
      d.spoken.pop()?.onend();
      assert.deepEqual(d.results, []);
      assert.deepEqual(d.sources, []);
    }
  }
  assert.equal(d.closed, 6);
  assert.equal(d.cancelled, 3);
});

test("switching lines stops the source and a missing end event cannot hold playback open", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const d = browser(t);
  const stop = d.play();
  await settle();
  const first = d.sources[0];
  const late = first.onended;
  stop();
  assert.ok(first.stopped);
  assert.equal(first.output, undefined);
  d.play("您好。", "zh-CN");
  await settle();
  late();
  assert.deepEqual(d.results, []);
  t.mock.timers.tick(5000);
  assert.ok(d.sources[1].stopped);
  assert.equal(d.closed, 2);
  assert.equal(d.spoken.length, 1);
  assert.equal(d.spoken[0].text, "您好。");
  d.spoken[0].onerror();
  assert.deepEqual(d.results, [false]);
});
