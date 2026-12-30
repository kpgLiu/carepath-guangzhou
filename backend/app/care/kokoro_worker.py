"""Isolated offline CPU synthesizer. Only framed WAV bytes leave this process."""
import io
import json
import struct
import sys
import wave
from pathlib import Path

import numpy as np
import sherpa_onnx as so


def load(root: Path):
    voice = so.OfflineTtsKokoroModelConfig(
        model=str(root / "model.onnx"), voices=str(root / "voices.bin"), tokens=str(root / "tokens.txt"),
        data_dir=str(root / "espeak-ng-data"),
        lexicon=f"{root / 'lexicon-us-en.txt'},{root / 'lexicon-zh.txt'}",
    )
    config = so.OfflineTtsConfig(
        model=so.OfflineTtsModelConfig(kokoro=voice, provider="cpu", num_threads=2, debug=False),
        silence_scale=0.35,
    )
    return so.OfflineTts(config)


def render(model, text: str, speaker: int, speed: float) -> bytes:
    audio = model.generate(text=text, sid=speaker, speed=speed)
    samples = np.asarray(audio.samples, dtype=np.float32)
    if (audio.sample_rate != 24_000 or not 2400 <= samples.size <= 30 * 24_000
            or not np.isfinite(samples).all() or np.max(np.abs(samples)) < 0.001):
        return b""
    output = io.BytesIO()
    with wave.open(output, "wb") as wav:
        wav.setparams((1, 2, 24000, 0, "NONE", "NONE"))
        wav.writeframes((np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes())
    return output.getvalue()


def serve():
    engine = load(Path(sys.argv[1]))
    for line in sys.stdin.buffer:
        text = ""
        try:
            text, speaker, speed = json.loads(line)
            result = render(engine, text, speaker, speed)
        except Exception:
            result = b""
        sys.stdout.buffer.write(struct.pack(">I", len(result)) + result)
        sys.stdout.buffer.flush()
        del line, result, text


if __name__ == "__main__":
    serve()
