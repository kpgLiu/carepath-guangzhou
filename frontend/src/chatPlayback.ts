import type { Locale } from "./copy";
import type { readOnDevice } from "./speech";

const maxSeconds = 30;
const maxBytes = 44 + 24_000 * 2 * maxSeconds;

// Skip a round trip for text the bilingual model cannot safely pronounce.
// Keep in sync with the server's stricter playable() check.
export function supportsSiteVoice(text: string, language: Locale) {
  if (language === "en") {
    return text.length <= 200 && /[a-zA-Z]/.test(text) && !/[^a-zA-Z ,.'’?!-]/.test(text);
  }
  return text.length <= 65 && /[一-龥]/.test(text) && !/[^一-龥 ，。？！、,.?!]/.test(text);
}

async function requestLine(text: string, language: Locale, signal: AbortSignal) {
  const response = await fetch("/api/v1/care/speak", {
    method: "POST", mode: "same-origin", credentials: "omit", cache: "no-store", redirect: "error", signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, language, consent: true }),
  });
  if (signal.aborted || !response.ok || response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "audio/wav"
    || Number(response.headers.get("content-length")) > maxBytes) throw new Error("Speech unavailable");

  const bytes = await response.arrayBuffer();
  const wav = new DataView(bytes);
  const tag = (offset: number) => String.fromCharCode(...new Uint8Array(bytes, offset, 4));
  // The endpoint returns one canonical 24 kHz, mono PCM16 WAV.
  if (bytes.byteLength < 46 || bytes.byteLength > maxBytes || bytes.byteLength % 2
    || tag(0) !== "RIFF" || tag(8) !== "WAVE" || tag(12) !== "fmt " || tag(36) !== "data"
    || wav.getUint32(4, true) !== bytes.byteLength - 8 || wav.getUint32(40, true) !== bytes.byteLength - 44
    || wav.getUint16(20, true) !== 1 || wav.getUint16(22, true) !== 1
    || wav.getUint32(24, true) !== 24_000 || wav.getUint16(34, true) !== 16) throw new Error("Invalid WAV");
  return bytes;
}

// One tap covers only this line. The caller cancels it before switching lines or leaving.
export function playLine(
  text: string, language: Locale, useKokoro: boolean, done: (ok: boolean) => void, readLocal: typeof readOnDevice,
): () => void {
  if (!useKokoro || window.navigator.onLine === false || !window.AudioContext || !supportsSiteVoice(text, language)) {
    return readLocal(text, language, done) ?? (() => {});
  }

  const request = new AbortController();
  let context: AudioContext | undefined;
  let source: AudioBufferSourceNode | undefined;
  let stopLocal: (() => void) | undefined;
  let timer = setTimeout(fallback, 10_000);

  function release() {
    clearTimeout(timer);
    request.abort();
    if (source) {
      source.onended = null;
      try { source.stop(); } catch { /* Playback never started. */ }
      source.disconnect();
      source = undefined;
    }
    if (context) {
      void context.close().catch(() => {});
      context = undefined;
    }
  }

  function fallback() {
    if (request.signal.aborted) return;
    release();
    stopLocal = readLocal(text, language, done);
  }

  async function play() {
    // Resume inside the tap handler, before waiting for synthesis on mobile.
    context = new window.AudioContext();
    await context.resume();
    if (request.signal.aborted) return;
    if (context.state !== "running") return fallback();
    const bytes = await requestLine(text, language, request.signal);
    if (request.signal.aborted) return;
    const audio = await context.decodeAudioData(bytes);
    if (request.signal.aborted) return;
    if (context.state !== "running" || !(audio.duration > 0 && audio.duration <= maxSeconds)) return fallback();
    source = context.createBufferSource();
    source.buffer = audio;
    source.connect(context.destination);
    source.onended = () => {
      if (request.signal.aborted) return;
      release();
      done(true);
    };
    clearTimeout(timer);
    timer = setTimeout(fallback, Math.ceil(audio.duration * 1000) + 3000);
    source.start();
  }

  void play().catch(fallback);
  return () => {
    if (!request.signal.aborted) release();
    stopLocal?.();
  };
}
