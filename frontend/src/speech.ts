import type { Locale } from "./copy";

// Browsers differ on availability and the webkit prefix. Keep the adapter
// single-shot so a later speaker never inherits microphone permission in-app.
type SpeechError = "denied" | "empty" | "unavailable";
type ResultEvent = {
  results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
};
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onresult: ((event: ResultEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type Constructor = new () => Recognition;
type Platform = Window & { SpeechRecognition?: Constructor; webkitSpeechRecognition?: Constructor };

export function getRecognition(platform: Platform = window) {
  return platform.isSecureContext ? platform.SpeechRecognition ?? platform.webkitSpeechRecognition : undefined;
}

type DictationHandlers = {
  listening: () => void;
  result: (draft: string) => void;
  error: (error: SpeechError) => void;
};

// Run only after a separate, per-utterance consent action. No retries.
export function dictation(Engine: Constructor, source: Locale, handlers: DictationHandlers) {
  let mic: Recognition | undefined;
  let finished = false;
  let stopping = false;
  let timer: ReturnType<typeof setTimeout>;

  function cancel() {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    if (!mic) return;
    mic.onstart = mic.onresult = mic.onerror = mic.onend = null;
    try { mic.abort(); } catch { /* Already disconnected. */ }
  }

  function fail(error: SpeechError) {
    if (finished) return;
    cancel();
    handlers.error(error);
  }

  function start() {
    if (finished || mic) return;
    try {
      mic = new Engine();
      mic.lang = source === "en" ? "en-US" : "zh-CN";
      mic.continuous = false;
      mic.interimResults = false;
      mic.onstart = () => { if (!finished && !stopping) handlers.listening(); };
      mic.onresult = ({ results }) => {
        if (finished) return;
        const draft = Array.from(results).filter(item => item.isFinal)
          .map(item => item[0].transcript.trim()).join(source === "en" ? " " : "");
        if (!draft.trim()) return;
        cancel();
        handlers.result(draft);
      };
      mic.onend = () => fail("empty");
      mic.onerror = ({ error }) => fail(
        error === "not-allowed" || error === "service-not-allowed" ? "denied"
          : error === "no-speech" ? "empty" : "unavailable",
      );
      timer = setTimeout(() => fail("unavailable"), 30_000);
      mic.start();
    } catch (error) {
      fail(error instanceof Error && error.name === "NotAllowedError" ? "denied" : "unavailable");
    }
  }

  function stop() {
    if (finished || stopping || !mic) return;
    stopping = true;
    clearTimeout(timer);
    timer = setTimeout(() => fail("unavailable"), 5_000);
    try { mic.stop(); } catch { fail("unavailable"); }
  }
  return { start, stop, cancel };
}

// Never fall back to a default voice, which may be a remote service.
export function readOnDevice(text: string, language: Locale, done: (ok: boolean) => void, platform = window) {
  const synth = platform.speechSynthesis;
  const Utterance = platform.SpeechSynthesisUtterance;
  if (!synth || !Utterance) { done(false); return; }
  let active = true;
  let speaking = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function detach() {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
    synth.removeEventListener?.("voiceschanged", attempt);
  }
  function finish(ok: boolean) {
    if (!active) return;
    active = false;
    detach();
    done(ok);
  }
  function cancel() {
    if (!active) return;
    active = false;
    detach();
    if (speaking) {
      try { synth.cancel(); } catch { /* The speech service may have disconnected. */ }
    }
  }
  function attempt() {
    if (!active || speaking) return;
    try {
      const voices = synth.getVoices().filter(item => item.localService === true && (language === "en"
        ? /^en([-_]|$)/i.test(item.lang) : /^zh([-_]Hans)?([-_]CN)?$/i.test(item.lang)));
      // Some systems list the compact voice before its higher-quality download.
      const voice = voices.find(item => /premium|natural|neural|高品质|自然/i.test(item.name))
        ?? voices.find(item => /enhanced|增强|增強/i.test(item.name)) ?? voices[0];
      if (!voice) {
        // The first batch may only contain remote voices or other languages.
        if (timer !== undefined) return;
        timer = setTimeout(() => {
          attempt(); // Some platforms populate the list without firing an event.
          if (!speaking) finish(false);
        }, 1500);
        synth.addEventListener?.("voiceschanged", attempt);
        return;
      }
      detach();
      const speech = new Utterance(text);
      speech.lang = voice.lang;
      speech.voice = voice;
      if (speech.voice !== voice || speech.voice.localService !== true) { finish(false); return; }
      speech.rate = 0.9;
      speech.onend = () => finish(true);
      speech.onerror = () => finish(false);
      speaking = true;
      // Leave time for longer translations, but recover if neither event fires.
      timer = setTimeout(() => {
        if (!active) return;
        cancel();
        done(false);
      }, Math.max(30_000, text.length * 500));
      synth.speak(speech);
    } catch { finish(false); }
  }

  attempt();
  return cancel;
}
