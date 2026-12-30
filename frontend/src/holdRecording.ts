import type { transcribe } from "./careTransport";
import type { recordSpeech } from "./voiceCapture";

export type RecordingView = "opening" | "listening" | "discard" | "stopping" | "sending" | { clip: Blob };
export type VoiceFailure = "denied" | "empty" | "micError" | "emergency" | "blocked" | "private" | "review";
type Options = {
  record: typeof recordSpeech;
  upload: typeof transcribe;
  show: (view: RecordingView) => void;
  tap: () => void;
  cancel: () => void;
  fail: (reason: VoiceFailure) => void;
  draft: (value: string) => void;
};

// A single pointer owns one recording and at most one upload. A tap never
// opens the microphone. Browser dictation has its own, separate consent UI.
export function holdRecording(startY: number, options: Options) {
  let phase: "waiting" | "opening" | "listening" | "stopping" | "preview" | "sending" | "closed" = "waiting";
  let discard = false;
  let capture: ReturnType<typeof recordSpeech> | undefined;
  let clip: Blob | undefined;
  let request: AbortController | undefined;
  const delay = setTimeout(() => {
    if (phase !== "waiting" || discard) return;
    phase = "opening";
    options.show("opening");
    capture = options.record({
      started() {
        if (phase !== "opening") return;
        phase = "listening";
        options.show(discard ? "discard" : "listening");
      },
      failed(reason) {
        if (phase === "closed") return;
        dispose();
        options.fail(reason === "unavailable" ? "micError" : reason);
      },
      ready(wav) {
        if (phase !== "stopping") return;
        phase = "preview";
        clip = wav;
        options.show({ clip });
      },
    });
  }, 300);

  function dispose() {
    phase = "closed";
    clearTimeout(delay);
    capture?.cancel();
    request?.abort();
    clip = undefined;
  }

  function move(y: number) {
    const next = startY - y >= 48;
    if (next === discard) return;
    discard = next;
    if (phase === "opening" || phase === "listening") options.show(discard ? "discard" : phase);
  }

  function release(y: number) {
    if (phase !== "waiting" && phase !== "opening" && phase !== "listening") return;
    if (startY - y >= 48) {
      dispose();
      options.cancel();
    } else if (phase === "listening") {
      phase = "stopping";
      options.show("stopping");
      capture?.stop();
    } else {
      // Releasing during a permission prompt must never start a late recording.
      dispose();
      options.tap();
    }
  }

  async function consent() {
    if (phase !== "preview" || !clip) return;
    phase = "sending";
    const controller = new AbortController();
    request = controller;
    options.show("sending");
    const wav = clip;
    clip = undefined;
    try {
      const result = await options.upload(wav, controller.signal);
      if (controller.signal.aborted) return;
      phase = "closed";
      if (result.kind === "draft") options.draft(result.text);
      else options.fail(result.kind === "unavailable" ? "micError" : result.kind);
    } catch {
      if (!controller.signal.aborted) options.fail("micError");
    }
  }

  return { move, release, consent, dispose };
}
