"""Bounded, opt-in playback. No conversation state, file output or network TTS."""
import asyncio
import importlib.util
import json
import re
import struct
import sys
from pathlib import Path

from app.config import Settings

from .communication import Language, protect

FILES = ("model.onnx", "voices.bin", "tokens.txt", "lexicon-us-en.txt", "lexicon-zh.txt")
MAX_WAV = 44 + 30 * 24_000 * 2


def available(settings: Settings) -> bool:
    root = settings.care_kokoro_dir
    return bool(root and (root / "espeak-ng-data").is_dir() and all((root / f).is_file() for f in FILES)
                and importlib.util.find_spec("sherpa_onnx") and importlib.util.find_spec("numpy"))


def playable(text: str, language: Language) -> bool:
    # Keep ambiguous numbers, mixed languages and unsupported symbols on the device.
    if protect(text):
        return False
    if language == "en":
        return (len(text) <= 200 and bool(re.search("[a-zA-Z]", text))
                and bool(re.fullmatch(r"[a-zA-Z ,.'’?!-]+", text)))
    return (len(text) <= 65 and bool(re.search("[一-龥]", text))
            and bool(re.fullmatch(r"[一-龥 ，。？！、,.?!]+", text)))


class VoiceWorker:
    """One warm CPU model per app. A busy service falls back to device playback."""

    def __init__(self):
        self.process: asyncio.subprocess.Process | None = None
        self.busy = False

    async def close(self):
        proc, self.process = self.process, None
        if proc is not None and proc.returncode is None:
            try:
                proc.kill()
            except ProcessLookupError:
                pass
            await proc.wait()

    async def synthesize(self, text: str, language: Language, settings: Settings) -> bytes | None:
        if self.busy:
            return None
        self.busy = True
        try:
            async with asyncio.timeout(8):
                if self.process is None or self.process.returncode is not None:
                    # Never pass API keys to native code. Discard its diagnostics, which may contain input.
                    self.process = await asyncio.create_subprocess_exec(
                        sys.executable, "-I", str(Path(__file__).with_name("kokoro_worker.py")),
                        str(settings.care_kokoro_dir), env={"OPENBLAS_NUM_THREADS": "1"},
                        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
                        stderr=asyncio.subprocess.DEVNULL,
                    )
                reader, writer = self.process.stdout, self.process.stdin
                speaker = settings.care_kokoro_en if language == "en" else settings.care_kokoro_zh
                payload = (text.replace("’", "'"), speaker, 0.97 if language == "en" else 1.02)
                writer.write(json.dumps(payload).encode("ascii") + b"\n")
                await writer.drain()
                length, = struct.unpack(">I", await reader.readexactly(4))
                if not 44 < length <= MAX_WAV:
                    raise ValueError("Invalid speech result")
                return await reader.readexactly(length)
        except (TimeoutError, OSError, EOFError, ValueError, asyncio.CancelledError) as error:
            await self.close()
            if isinstance(error, asyncio.CancelledError):
                raise
            return None
        finally:
            self.busy = False
