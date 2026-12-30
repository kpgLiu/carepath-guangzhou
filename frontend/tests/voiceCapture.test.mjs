import assert from "node:assert/strict";
import { test } from "node:test";
import { canRecord, recordSpeech } from "../src/voiceCapture.ts";

const settle = () => new Promise(resolve => setImmediate(resolve));
const audio = (sampleRate, ...channels) => ({
  sampleRate, length: channels[0].length, numberOfChannels: channels.length,
  getChannelData: i => channels[i],
});

function browser(t) {
  const events = [];
  const track = { stops: 0, stop() { this.stops++; } };
  const stream = { getTracks: () => [track] };
  const original = globalThis.window;
  t.after(() => {
    if (original === undefined) delete globalThis.window;
    else globalThis.window = original;
  });
  const device = {
    requests: [], track, stream, events, decoded: [], closed: 0,
    samples: audio(16_000, [0.5, -0.5]),
    begin() {
      const task = recordSpeech({
        started: () => events.push("started"),
        ready: blob => events.push(blob),
        failed: reason => events.push(reason),
      });
      t.after(task.cancel);
      return task;
    },
  };
  globalThis.window = {
    isSecureContext: true,
    navigator: { mediaDevices: { async getUserMedia(options) {
      device.requests.push(options);
      return device.permission ?? stream;
    } } },
    MediaRecorder: class {
      state = "inactive";
      constructor(input) { assert.equal(input, stream); device.recorder = this; }
      start() { this.state = "recording"; }
      stop() { this.state = "inactive"; }
      flush(...chunks) {
        for (const chunk of chunks) this.ondataavailable({ data: new Blob([chunk]) });
        this.onstop();
      }
    },
    AudioContext: class {
      async decodeAudioData(bytes) {
        device.decoded.push(new TextDecoder().decode(bytes));
        return device.samples;
      }
      async close() { device.closed++; }
    },
  };
  return device;
}

test("only secure browsers with the required APIs can request audio", async t => {
  const device = browser(t);
  assert.equal(canRecord(), true);
  for (const key of ["isSecureContext", "MediaRecorder", "AudioContext"]) {
    const previous = window[key];
    window[key] = undefined;
    assert.equal(canRecord(), false);
    window[key] = previous;
  }
  delete window.navigator.mediaDevices;
  assert.equal(canRecord(), false);
  device.begin();
  await settle();
  assert.deepEqual(device.requests, []);
  assert.deepEqual(device.events, ["unavailable"]);
});

test("permission denial or a missing microphone ends the request once without retry", async t => {
  const d = browser(t);
  for (const name of ["NotAllowedError", "SecurityError", "NotFoundError"]) {
    d.permission = Promise.reject(new DOMException("", name));
    d.begin();
    await settle();
  }
  assert.deepEqual(d.events, ["denied", "denied", "unavailable"]);
  assert.equal(d.requests.length, 3);
  assert.equal(d.recorder, undefined);
});

test("a cancelled or expired permission request releases late streams without recording", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const d = browser(t);
  for (const timeout of [false, true]) {
    const permission = Promise.withResolvers();
    d.permission = permission.promise;
    const task = d.begin();
    if (timeout) t.mock.timers.tick(30_000);
    else task.cancel();
    permission.resolve(d.stream);
    await settle();
    assert.equal(d.recorder, undefined);
  }
  assert.equal(d.track.stops, 2);
  assert.deepEqual(d.events, ["unavailable"]);
});

test("stop releases the microphone before decoding all chunks into a canonical PCM WAV", async t => {
  const d = browser(t);
  d.samples = audio(48_000, [1, 0.5, 0, -2, -2, -2, 2, 2, 2], [0, 0, 0, -1, -1, -1, 1, 1, 1]);
  const task = d.begin();
  await settle();
  assert.deepEqual(d.requests, [{ audio: true }]);
  assert.deepEqual(d.events, ["started"]);
  const { ondataavailable, onstop, onerror } = d.recorder;
  ondataavailable({ data: new Blob(["metadata"]) });
  task.stop();
  task.stop();
  assert.equal(d.track.stops, 1);
  assert.deepEqual(d.decoded, []);
  d.recorder.flush("", "encoded", "audio");
  await settle();
  assert.deepEqual(d.decoded, ["metadataencodedaudio"]);
  const blob = d.events[1];
  assert.equal(blob.type, "audio/wav");
  const wav = Buffer.from(await blob.arrayBuffer());
  assert.equal(wav.length, 50);
  assert.equal(wav.subarray(0, 44).toString("hex"),
    "524946462a00000057415645666d74201000000001000100803e0000007d0000020010006461746106000000");
  assert.deepEqual([44, 46, 48].map(offset => wav.readInt16LE(offset)), [8192, -32768, 32767]);
  assert.equal(d.closed, 1);
  onstop();
  onerror();
  task.cancel();
  assert.equal(d.events.length, 2);
  assert.equal(d.track.stops, 1);
});

test("fractional resampling preserves duration and includes both edges of 44.1 kHz audio", async t => {
  const d = browser(t);
  const options = [];
  window.AudioContext = class extends window.AudioContext {
    constructor(config) {
      options.push(config);
      if (config) throw new DOMException("", "NotSupportedError");
      super();
    }
  };
  const samples = new Float32Array(44_100);
  samples[0] = 1;
  samples[samples.length - 1] = -1;
  d.samples = audio(44_100, samples);
  const task = d.begin();
  await settle();
  task.stop();
  d.recorder.flush("audio");
  await settle();
  assert.deepEqual(options, [{ sampleRate: 16_000 }, undefined]);
  const wav = Buffer.from(await d.events[1].arrayBuffer());
  assert.equal(wav.length, 44 + 32_000);
  assert.equal(wav.readInt16LE(44), Math.round(32767 * 16_000 / 44_100));
  assert.equal(wav.readInt16LE(wav.length - 2), Math.round(-32768 * 16_000 / 44_100));
});

test("empty chunks, digital silence and near-silence produce no audio", async t => {
  const d = browser(t);
  for (const level of [undefined, 0, 0.00001]) {
    d.samples = audio(16_000, [level, level]);
    const task = d.begin();
    await settle();
    task.stop();
    d.recorder.flush(level === undefined ? "" : "audio");
    await settle();
    assert.deepEqual(d.events.splice(0), ["started", "empty"]);
  }
  assert.equal(d.closed, 2);
  assert.equal(d.track.stops, 3);
});

test("cancel detaches recording callbacks and discards a late decoder result", async t => {
  const d = browser(t);
  const recording = d.begin();
  await settle();
  const { ondataavailable, onstop, onerror } = d.recorder;
  recording.cancel();
  assert.equal(d.recorder.state, "inactive");
  assert.equal(d.recorder.ondataavailable, null);
  ondataavailable({ data: new Blob(["late"]) });
  onstop();
  onerror();
  assert.deepEqual(d.decoded, []);
  const decoding = Promise.withResolvers();
  d.samples = decoding.promise;
  const next = d.begin();
  await settle();
  next.stop();
  d.recorder.flush("current");
  await settle();
  next.cancel();
  assert.equal(d.closed, 1);
  decoding.resolve(audio(16_000, [0.5]));
  await settle();
  assert.deepEqual(d.events, ["started", "started"]);
  assert.deepEqual(d.decoded, ["current"]);
  assert.equal(d.track.stops, 2);
});

test("timeout, device interruption and an oversized decode never return a partial recording", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const d = browser(t);
  for (const mode of ["timeout", "interrupted", "oversized", "stalled", "error"]) {
    const task = d.begin();
    await settle();
    d.recorder.ondataavailable({ data: new Blob(["partial"]) });
    if (mode === "timeout") t.mock.timers.tick(30_000);
    if (mode === "interrupted") d.recorder.onstop();
    if (mode === "error") d.recorder.onerror();
    if (mode === "oversized") {
      d.samples = audio(16_000, new Float32Array(480_001).fill(1));
      task.stop();
      d.recorder.flush("tail");
    }
    if (mode === "stalled") {
      task.stop();
      t.mock.timers.tick(5_000);
    }
    await settle();
    assert.deepEqual(d.events.splice(0), ["started", "unavailable"]);
  }
  assert.equal(d.track.stops, 5);
  assert.deepEqual(d.decoded, ["partialtail"]);
  assert.equal(d.closed, 1);
});

test("recorder setup and start errors release the granted microphone", async t => {
  const d = browser(t);
  window.MediaRecorder = class { constructor() { throw new Error("unsupported"); } };
  d.begin();
  await settle();
  window.MediaRecorder = class { start() { throw new Error("disconnected"); } };
  d.begin();
  await settle();
  assert.equal(d.track.stops, 2);
  assert.deepEqual(d.events, ["unavailable", "unavailable"]);
});

test("decoder errors and timeouts close the audio context once and discard late audio", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const d = browser(t);
  for (const timeout of [false, true]) {
    const decoding = Promise.withResolvers();
    d.samples = decoding.promise;
    const task = d.begin();
    await settle();
    task.stop();
    d.recorder.flush("audio");
    await settle();
    if (timeout) {
      t.mock.timers.tick(10_000);
      decoding.resolve(audio(16_000, [1]));
    } else decoding.reject(new Error("invalid audio"));
    await settle();
    assert.deepEqual(d.events.splice(0), ["started", "unavailable"]);
  }
  assert.equal(d.track.stops, 2);
  assert.equal(d.closed, 2);
});
