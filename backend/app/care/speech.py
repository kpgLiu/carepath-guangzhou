"""Single-utterance DeepSeek ASR. Only the capture module's plain WAV layout is accepted."""
import asyncio
import struct

import httpx
from fastapi import Request
from pydantic import SecretStr

from app.errors import AppError

MAX_AUDIO_BYTES = 44 + 30 * 16_000 * 2


async def read_clip(request: Request) -> bytes:
    if request.headers.get("content-type") != "audio/wav" or "content-encoding" in request.headers:
        raise AppError(415, "invalid_audio_type", "Expected an uncompressed WAV recording.")
    audio = bytearray()
    async for chunk in request.stream():
        if len(audio) + len(chunk) > MAX_AUDIO_BYTES:
            raise AppError(413, "audio_limit", "Record one sentence under 30 seconds.")
        audio.extend(chunk)
    size = len(audio) - 44
    if size < 2 or size % 2 or audio[:44] != struct.pack(
        "<4sI8sIHHIIHH4sI", b"RIFF", len(audio) - 8, b"WAVEfmt ", 16,
        1, 1, 16_000, 32_000, 2, 16, b"data", size,
    ):
        raise AppError(422, "invalid_audio", "Invalid recording. Please use text instead.")
    return bytes(audio)


async def transcribe_clip(clip: bytes, key: SecretStr, timeout: int) -> str | None:
    try:
        async with asyncio.timeout(timeout):
            async with httpx.AsyncClient(timeout=timeout, trust_env=False, follow_redirects=False) as client:
                response = await client.post(
                    "https://api.deepseek.com/v1/tools/asr",
                    headers={"Authorization": "Bearer " + key.get_secret_value()},
                    files={"file": ("speech.wav", clip, "audio/wav")},
                )
                response.raise_for_status()
                text = response.json()["text"]
                if isinstance(text, str) and 0 < len(text.strip()) <= 240:
                    return text.strip()
    except (TimeoutError, httpx.HTTPError, ValueError, KeyError, TypeError, RecursionError):
        # No request logs, retries, forwarding to another platform or partial transcripts.
        pass
    return None
