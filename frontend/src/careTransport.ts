export type CareMode = "local" | "deepseek" | "openai";

export async function read(path: string, signal: AbortSignal, body?: object) {
  const timer = new AbortController();
  const cancel = () => timer.abort();
  if (signal.aborted) cancel();
  signal.addEventListener("abort", cancel);
  const timeout = window.setTimeout(cancel, body ? 17_000 : 3500);
  try {
    const response = await fetch("/api/v1/care/" + path, {
      method: body ? "POST" : "GET", ...(body instanceof Blob ? {
        body, headers: { "Content-Type": "audio/wav", "X-Care-Audio-Consent": "deepseek" },
      } : body && {
        body: JSON.stringify(body), headers: { "Content-Type": "application/json" },
      }),
      credentials: "omit", cache: "no-store", redirect: "error", signal: timer.signal,
    });
    if (!response.ok) throw new Error("Unavailable");
    return await response.json();
  } finally {
    signal.removeEventListener("abort", cancel);
    window.clearTimeout(timeout);
  }
}

export async function getCareCapabilities(signal: AbortSignal) {
  const { provider, asr, tts } = await read("capabilities", signal);
  const mode: CareMode = provider === "deepseek" || provider === "openai" ? provider : "local";
  return { provider: mode, kokoro: tts === "kokoro", deepseekVoice: mode === "deepseek" && asr === "deepseek" };
}

type Transcript =
  | { kind: "draft"; text: string }
  | { kind: "emergency" | "blocked" | "private" | "review" | "unavailable" };

// Only invoked by the separate, single-recording consent button.
export async function transcribe(wav: Blob, signal: AbortSignal): Promise<Transcript> {
  if (wav.type !== "audio/wav" || wav.size < 46 || wav.size > 960_044) throw new Error("Invalid recording");
  const { kind, text } = await read("transcribe", signal, wav);
  if (kind === "draft" && typeof text === "string" && text.trim() && text.length <= 240) {
    return { kind, text: text.trim() };
  }
  if (["emergency", "blocked", "private", "review", "unavailable"].includes(kind)) return { kind };
  throw new Error("Invalid transcript");
}
