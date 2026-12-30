const rate = 16_000;
const limitSeconds = 30;
type Failure = "denied" | "empty" | "unavailable";
type Handlers = {
  started: () => void;
  ready: (wav: Blob) => void;
  failed: (reason: Failure) => void;
};

export function canRecord(): boolean {
  return typeof window !== "undefined" && window.isSecureContext === true
    && typeof window.navigator.mediaDevices?.getUserMedia === "function"
    && typeof window.MediaRecorder === "function" && typeof window.AudioContext === "function";
}

// Rebuild from decoded samples only. Container metadata never enters the WAV.
function encode(buffer: AudioBuffer) {
  if (buffer.length > buffer.sampleRate * limitSeconds) throw new RangeError();
  const stride = buffer.sampleRate / rate;
  const frames = Math.round(buffer.length / stride);
  if (!frames || !buffer.numberOfChannels) return;
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  const bytes = new ArrayBuffer(44 + 2 * frames);
  const wav = new DataView(bytes);
  function tag(offset: number, text: string) {
    for (let i = 0; i < text.length; i++) wav.setUint8(offset + i, text.charCodeAt(i));
  }
  tag(0, "RIFF");
  wav.setUint32(4, bytes.byteLength - 8, true);
  tag(8, "WAVEfmt ");
  wav.setUint32(16, 16, true);
  wav.setUint16(20, 1, true); // Linear PCM
  wav.setUint16(22, 1, true);
  wav.setUint32(24, rate, true);
  wav.setUint32(28, 2 * rate, true);
  wav.setUint16(32, 2, true);
  wav.setUint16(34, 16, true);
  tag(36, "data");
  wav.setUint32(40, 2 * frames, true);

  let peak = 0;
  for (let i = 0; i < frames; i++) {
    // Average fractional source frames too, e.g. when decoding at 44.1 kHz.
    const start = i * stride;
    const end = i === frames - 1 ? buffer.length : (i + 1) * stride;
    let sum = 0;
    for (let j = Math.floor(start); j < end; j++) {
      const weight = Math.min(j + 1, end) - Math.max(j, start);
      for (const channel of channels) sum += channel[j] * weight;
    }
    const value = Math.max(-1, Math.min(1, sum / (channels.length * (end - start))));
    peak = Math.max(peak, Math.abs(value));
    wav.setInt16(44 + 2 * i, Math.round(value * (value < 0 ? 32768 : 32767)), true);
  }
  if (peak < 0.0005) return;
  return new Blob([bytes], { type: "audio/wav" });
}

// One consent covers one recording. Only an explicit stop can produce audio.
export function recordSpeech(handlers: Handlers) {
  let phase: "opening" | "recording" | "stopping" | "decoding" | "finished" = "opening";
  let stream: MediaStream | undefined;
  let recorder: MediaRecorder | undefined;
  let context: AudioContext | undefined;
  const chunks: Blob[] = [];
  let timer: ReturnType<typeof setTimeout>;
  let startedAt = 0;

  function releaseMic() {
    stream?.getTracks().forEach(track => track.stop());
    stream = undefined;
  }

  function cancel() {
    if (phase === "finished") return;
    phase = "finished";
    clearTimeout(timer);
    chunks.length = 0;
    if (recorder) {
      recorder.ondataavailable = recorder.onerror = recorder.onstop = null;
      try { if (recorder.state !== "inactive") recorder.stop(); } catch { /* Disconnected. */ }
      recorder = undefined;
    }
    releaseMic();
    if (context) {
      void context.close().catch(() => {});
      context = undefined;
    }
  }

  function fail(reason: Failure) {
    if (phase === "finished") return;
    cancel();
    handlers.failed(reason);
  }

  function deadline(ms: number) {
    clearTimeout(timer);
    timer = setTimeout(() => fail("unavailable"), ms);
  }

  async function decode() {
    if (phase !== "stopping") return;
    phase = "decoding";
    deadline(10_000);
    if (!chunks.length) return fail("empty");
    const data = await new Blob(chunks).arrayBuffer();
    chunks.length = 0;
    if (phase !== "decoding") return;
    // Prefer the browser's resampler, falling back to the device rate above.
    try { context = new window.AudioContext({ sampleRate: rate }); }
    catch (error) {
      if (!(error instanceof DOMException && error.name === "NotSupportedError")) throw error;
      context = new window.AudioContext();
    }
    const audio = await context.decodeAudioData(data);
    if (phase !== "decoding") return;
    const wav = encode(audio);
    if (!wav) return fail("empty");
    cancel();
    handlers.ready(wav);
  }

  function stop() {
    if (phase === "opening") return fail("empty");
    if (phase !== "recording" || !recorder) return;
    if (recorder.state !== "recording" || performance.now() - startedAt >= limitSeconds * 1000) {
      return fail("unavailable");
    }
    phase = "stopping";
    deadline(5_000);
    try { recorder.stop(); } catch { fail("unavailable"); }
    releaseMic();
  }

  async function open() {
    if (!canRecord()) throw new Error();
    deadline(30_000);
    stream = await window.navigator.mediaDevices.getUserMedia({ audio: true });
    if (phase !== "opening") return releaseMic();
    recorder = new window.MediaRecorder(stream);
    recorder.ondataavailable = ({ data }) => {
      if ((phase === "recording" || phase === "stopping") && data.size) chunks.push(data);
    };
    recorder.onerror = () => {
      if (phase === "recording" || phase === "stopping") fail("unavailable");
    };
    recorder.onstop = () => {
      if (phase === "recording") return fail("unavailable");
      void decode().catch(() => fail("unavailable"));
    };
    phase = "recording";
    startedAt = performance.now();
    deadline(limitSeconds * 1000);
    recorder.start();
    if (phase === "recording") handlers.started();
  }

  void open().catch(error => fail(
    error?.name === "NotAllowedError" || error?.name === "SecurityError" ? "denied" : "unavailable",
  ));
  return { stop, cancel };
}
