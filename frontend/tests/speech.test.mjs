import assert from "node:assert/strict";
import { test } from "node:test";
import { dictation, getRecognition, readOnDevice } from "../src/speech.ts";

class Engine {
  static latest;
  constructor() { Engine.latest = this; }
  start() { this.onstart(); }
  stop() { this.stopped = true; }
  abort() { this.aborted = true; }
}
const result = (transcript, isFinal = true) => ({ results: [{ isFinal, 0: { transcript } }] });
function session(language = "en", Constructor = Engine) {
  const log = [];
  const request = dictation(Constructor, language, {
    listening: () => log.push("opened"),
    result: transcript => log.push({ draft: transcript }),
    error: code => log.push({ error: code }),
  });
  return { request, log };
}

test("voice input requires a secure context and a supported browser", () => {
  assert.equal(getRecognition({ SpeechRecognition: Engine, isSecureContext: false }), undefined);
  assert.equal(getRecognition({ isSecureContext: true }), undefined);
  assert.equal(getRecognition({ webkitSpeechRecognition: Engine, isSecureContext: true }), Engine);
  assert.equal(getRecognition({ SpeechRecognition: Engine, isSecureContext: true }), Engine);
});

test("one consent produces only one editable final result in the chosen language", () => {
  for (const [language, bcp, message] of [["en","en-US","I need help."], ["zh-CN","zh-CN","哪里疼？"]]) {
    const { request, log } = session(language);
    assert.deepEqual(log, []);
    request.start();
    const engine = Engine.latest;
    assert.equal(engine.lang, bcp);
    assert.equal(engine.continuous, false);
    assert.equal(engine.interimResults, false);
    const callback = engine.onresult;
    callback(result("interim", false));
    assert.deepEqual(log, ["opened"]);
    request.stop();
    assert.equal(engine.stopped, true);
    callback(result(message));
    assert.ok(engine.aborted);
    callback(result("late message"));
    request.start();
    assert.deepEqual(log, ["opened", { draft: message }]);
  }
});

test("cancel and page exit prevent stale callbacks from restoring cleared text", () => {
  const { request, log } = session();
  request.start();
  const { onstart, onresult, onend, onerror } = Engine.latest;
  request.cancel();
  assert.ok(Engine.latest.aborted);
  assert.equal(Engine.latest.onresult, null);
  onstart();
  onresult(result("stale"));
  onend();
  onerror({ error: "network" });
  assert.deepEqual(log, ["opened"]);
});

test("denial, network failure, silent capture and unsupported constructors fail without retry", () => {
  for (const [reason, code] of [["not-allowed", "denied"], ["service-not-allowed", "denied"],
    ["no-speech", "empty"], ["network", "unavailable"], ["", "empty"]]) {
    const { request, log } = session();
    request.start();
    const { onend, onerror } = Engine.latest;
    if (reason) onerror({ error: reason });
    onend();
    request.start();
    assert.equal(Engine.latest.aborted, true);
    assert.deepEqual(log, ["opened", { error: code }]);
  }
  const error = session("en", class { constructor() { throw new Error("unsupported"); } });
  error.request.start();
  assert.deepEqual(error.log, [{ error: "unavailable" }]);
});

test("a microphone that never responds is cancelled automatically", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const stop of [false, true]) {
    const { request, log } = session();
    request.start();
    if (stop) request.stop();
    t.mock.timers.tick(stop ? 5000 : 30000);
    assert.equal(Engine.latest.aborted, true);
    assert.deepEqual(log, ["opened", { error: "unavailable" }]);
  }
});

test("playback only uses a local target-language voice and ignores events after cancellation", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const voices = [{ lang: "zh-CN", localService: false }, { lang: "zh-HK", localService: true },
    { lang: "en-GB", localService: true }];
  const results = [];
  const done = ok => results.push(ok);
  const platform = {
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
    speechSynthesis: {
      getVoices: () => voices,
      speak(speech) { this.spoken = speech; },
      cancel() { this.cancelled = true; },
    },
  };
  readOnDevice("不外发", "zh-CN", done, platform);
  assert.deepEqual(results, []);
  t.mock.timers.tick(1500);
  assert.deepEqual(results, [false]);
  assert.equal(platform.speechSynthesis.spoken, undefined);
  voices.push({ lang: "zh-Hans-CN", localService: true });
  readOnDevice("您好", "zh-CN", done, platform);
  const speak = platform.speechSynthesis.spoken;
  assert.equal(speak.lang, "zh-Hans-CN");
  assert.equal(speak.text, "您好");
  speak.onend();
  const cancel = readOnDevice("Hello", "en", done, platform);
  assert.equal(platform.speechSynthesis.spoken.voice, voices[2]);
  cancel();
  assert.equal(platform.speechSynthesis.cancelled, true);
  platform.speechSynthesis.spoken.onerror();
  t.mock.timers.tick(30_000);
  assert.deepEqual(results, [false, true]);
});

function coldDevice() {
  const speechSynthesis = {
    voices: [], listeners: new Set(), spoken: [],
    getVoices() { return this.voices; },
    addEventListener(event, fn) { assert.equal(event, "voiceschanged"); this.listeners.add(fn); },
    removeEventListener(event, fn) { assert.equal(event, "voiceschanged"); this.listeners.delete(fn); },
    speak(speech) { this.spoken.push(speech); },
    cancel() { assert.fail("No speech to cancel while waiting for voices"); },
  };
  return { SpeechSynthesisUtterance: class {}, speechSynthesis };
}

test("higher quality voices are preferred only among local matches", () => {
  const device = coldDevice();
  const synth = device.speechSynthesis;
  synth.voices = [
    { lang: "zh-CN", localService: false, name: "Online Natural" },
    { lang: "zh-HK", localService: true, name: "Cantonese Premium" },
    { lang: "zh-CN", localService: true, name: "Mandarin" },
    { lang: "en-US", localService: true, name: "English" },
    { lang: "zh-CN", localService: true, name: "Mandarin (增强)" },
    { lang: "en-US", localService: true, name: "English (Enhanced)" },
    { lang: "en-US", localService: true, name: "English (Premium)" },
  ];
  for (const [text, language, index] of [["你好", "zh-CN", 4], ["Hello", "en", 6]]) {
    readOnDevice(text, language, ok => assert.equal(ok, true), device);
    const speech = synth.spoken.at(-1);
    speech.onend();
    assert.equal(speech.voice, synth.voices[index]);
  }
});

test("a nonempty initial list still allows a local target voice to arrive later", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const device = coldDevice();
  const synth = device.speechSynthesis;
  const outcomes = [];
  synth.voices.push({ lang: "zh-CN", localService: false }, { lang: "en-US", localService: true });
  readOnDevice("你好", "zh-CN", ok => outcomes.push(ok), device);
  t.mock.timers.tick(1000);
  assert.deepEqual(outcomes, []);
  assert.equal(synth.spoken.length, 0);
  const local = { lang: "zh-CN", localService: true };
  synth.voices.push(local);
  const [changed] = synth.listeners;
  changed();
  assert.equal(synth.listeners.size, 0);
  assert.equal(synth.spoken.length, 1);
  assert.equal(synth.spoken[0].voice, local);
  synth.spoken[0].onend();
  t.mock.timers.tick(30_000);
  assert.deepEqual(outcomes, [true]);
});

test("playback fails closed if the browser ignores the local voice assignment", () => {
  const device = coldDevice();
  device.speechSynthesis.voices.push({ lang: "en-US", localService: true });
  device.SpeechSynthesisUtterance = class {
    set voice(_) {}
    get voice() { return null; }
  };
  const outcomes = [];
  readOnDevice("Hello", "en", ok => outcomes.push(ok), device);
  assert.equal(device.speechSynthesis.spoken.length, 0);
  assert.deepEqual(outcomes, [false]);
});

test("stalled playback is cancelled once even if cancellation fires a synchronous event", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const device = coldDevice();
  const synth = device.speechSynthesis;
  synth.voices.push({ lang: "en-US", localService: true });
  let cancellations = 0;
  synth.cancel = () => { cancellations++; synth.spoken[0].onend(); };
  const outcomes = [];
  const cancel = readOnDevice("Hello", "en", ok => outcomes.push(ok), device);
  t.mock.timers.tick(29_999);
  assert.deepEqual(outcomes, []);
  t.mock.timers.tick(1);
  assert.equal(cancellations, 1);
  assert.deepEqual(outcomes, [false]);
  synth.spoken[0].onerror();
  cancel();
  assert.equal(cancellations, 1);
  assert.deepEqual(outcomes, [false]);
});

test("first playback waits for voiceschanged and tolerates a remote-only first batch", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const device = coldDevice();
  const synth = device.speechSynthesis;
  const outcomes = [];
  readOnDevice("你好", "zh-CN", ok => outcomes.push(ok), device);
  const [changed] = synth.listeners;
  synth.voices.push({ lang: "zh-CN", localService: false });
  changed();
  assert.equal(synth.spoken.length, 0);
  synth.voices.push({ lang: "zh-CN", localService: true });
  changed();
  changed();
  assert.equal(synth.listeners.size, 0);
  assert.equal(synth.spoken.length, 1);
  assert.equal(synth.spoken[0].voice, synth.voices[1]);
  t.mock.timers.tick(2000);
  assert.deepEqual(outcomes, []);
  synth.spoken[0].onend();
  assert.deepEqual(outcomes, [true]);
});

test("cancelling or timing out before voices load prevents late speech and releases the listener", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const cancelEarly of [true, false]) {
    const device = coldDevice();
    const synth = device.speechSynthesis;
    const outcomes = [];
    const cancel = readOnDevice("Hello", "en", ok => outcomes.push(ok), device);
    const [changed] = synth.listeners;
    if (cancelEarly) cancel();
    t.mock.timers.tick(1500);
    assert.equal(synth.listeners.size, 0);
    synth.voices.push({ lang: "en-US", localService: true });
    changed();
    assert.equal(synth.spoken.length, 0);
    assert.deepEqual(outcomes, cancelEarly ? [] : [false]);
  }
});

test("one final voice check handles a missing voiceschanged event", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const device = coldDevice();
  const synth = device.speechSynthesis;
  const outcomes = [];
  readOnDevice("Hello", "en", ok => outcomes.push(ok), device);
  synth.voices.push({ lang: "en-US", localService: true });
  t.mock.timers.tick(1500);
  assert.equal(synth.listeners.size, 0);
  assert.equal(synth.spoken.length, 1);
  synth.spoken[0].onend();
  assert.deepEqual(outcomes, [true]);
});
