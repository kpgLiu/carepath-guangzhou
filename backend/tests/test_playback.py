"""Exercise care playback without a database, speech packages or a native process."""
import asyncio
import io
import json
import struct
import wave
from unittest.mock import ANY, AsyncMock, Mock

import httpx
import pytest
from fastapi.testclient import TestClient

from app.care import playback, routes
from app.care.models import CarePreference
from app.config import Settings
from app.db import get_db
from app.errors import AppError
from app.main import create_app

PUBLIC = {"Origin": "http://localhost:5173"}
SPEAK = "/api/v1/care/speak"
CAPABILITIES = "/api/v1/care/capabilities"
LINE = {"text": "Where’s the check-in desk?", "language": "en", "consent": True}


def test_availability_requires_model_data_and_both_optional_packages(tmp_path, monkeypatch):
    settings = Settings(_env_file=None, environment="test", care_kokoro_dir=tmp_path)
    installed = {"sherpa_onnx", "numpy"}
    monkeypatch.setattr(playback.importlib.util, "find_spec", installed.__contains__)
    assert not playback.available(settings)
    for name in playback.FILES:
        (tmp_path / name).touch()
    assert not playback.available(settings)
    (tmp_path / "espeak-ng-data").mkdir()
    assert playback.available(settings)
    for package in ("sherpa_onnx", "numpy"):
        installed.remove(package)
        assert not playback.available(settings)
        installed.add(package)
    (tmp_path / "voices.bin").unlink()
    assert not playback.available(settings)


@pytest.fixture
def api(monkeypatch, tmp_path):
    settings = Settings(
        _env_file=None, environment="test", public_origin=PUBLIC["Origin"],
        care_provider="deepseek", care_model="", DEEPSEEK_API_KEY="synthetic-key",
        care_deepseek_asr_enabled=True, care_kokoro_dir=tmp_path, care_kokoro_en=2, care_kokoro_zh=21,
    )
    app = create_app(settings)
    db = Mock()
    db.get.return_value = CarePreference(id=1, revision=0)
    app.dependency_overrides[get_db] = lambda: db
    monkeypatch.setattr(routes, "spend_limit", Mock())
    monkeypatch.setattr(playback, "available", lambda config: config.care_kokoro_dir is not None)
    outbound = Mock(side_effect=AssertionError("Unexpected outbound request"))
    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", outbound)
    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", outbound)
    process = Mock(returncode=None, wait=AsyncMock())
    process.stdin.drain = AsyncMock()
    process.stdout.readexactly = AsyncMock()
    spawn = AsyncMock(return_value=process)
    monkeypatch.setattr(asyncio, "create_subprocess_exec", spawn)
    with TestClient(app) as client:
        yield settings, client, spawn
    outbound.assert_not_called()
    db.add.assert_not_called()
    db.commit.assert_not_called()


def test_tts_capability_is_independent_of_translation_and_rechecked_on_playback(api):
    settings, client, spawn = api
    assert client.get(CAPABILITIES).json() == {"provider": "deepseek", "asr": "deepseek", "tts": "kokoro"}
    settings.care_provider = "local"
    assert client.get(CAPABILITIES).json() == {"provider": "local", "tts": "kokoro"}
    settings.care_kokoro_dir = None
    assert client.get(CAPABILITIES).json() == {"provider": "local"}
    result = client.post(SPEAK, headers=PUBLIC, json=LINE)
    assert result.status_code == 503 and result.json()["error"]["code"] == "voice_disabled"
    routes.spend_limit.assert_not_called()
    spawn.assert_not_called()


def test_bilingual_lines_use_one_isolated_worker_and_return_only_uncached_wav(api, caplog):
    settings, client, spawn = api
    process = spawn.return_value
    clip = io.BytesIO()
    with wave.open(clip, "wb") as wav:
        wav.setparams((1, 2, 24000, 0, "NONE", "NONE"))
        wav.writeframes(b"\x01\x02" * 2400)
    audio = clip.getvalue()
    for line, expected in [
        (LINE, ["Where's the check-in desk?", 2, 0.97]),
        ({"text": "请帮我核对预约时间。", "language": "zh-CN", "consent": True}, ["请帮我核对预约时间。", 21, 1.02]),
    ]:
        process.stdout.readexactly.side_effect = [struct.pack(">I", len(audio)), audio]
        result = client.post(SPEAK, headers={**PUBLIC, "Cookie": "patient=synthetic-user"}, json=line)
        assert result.status_code == 200 and result.content == audio
        assert result.headers["content-type"] == "audio/wav"
        assert result.headers["cache-control"] == "private, no-store"
        routes.spend_limit.assert_called_once_with(ANY, settings, ANY, "care_voice", "all", limits=(60, 450))
        routes.spend_limit.reset_mock()
        process.stdin.write.assert_called_once()
        packet, = process.stdin.write.call_args.args
        assert packet.endswith(b"\n") and json.loads(packet) == expected
        process.stdin.write.reset_mock()
        assert line["text"] not in caplog.text
    spawn.assert_awaited_once()
    command, options = spawn.await_args
    assert command[1] == "-I" and command[2].endswith("kokoro_worker.py")
    assert command[3:] == (str(settings.care_kokoro_dir),)
    assert options["env"] == {"OPENBLAS_NUM_THREADS": "1"}
    assert options["stderr"] == asyncio.subprocess.DEVNULL
    assert "synthetic-" not in caplog.text


def test_speak_requires_origin_and_explicit_single_line_consent(api):
    _, client, spawn = api
    for headers in ({}, {"Origin": "https://unrelated.example"}):
        assert client.post(SPEAK, headers=headers, json=LINE).status_code == 403
    denied = client.post(SPEAK, headers=PUBLIC, json={**LINE, "consent": False})
    assert denied.status_code == 400 and denied.json()["error"]["code"] == "consent_required"
    for change in ({"consent": 1}, {"consent": "true"}, {"language": "fr"}, {"text": " "},
                   {"text": "a" * 241}, {"provider": "deepseek"}, {"history": ["private-line"]}):
        response = client.post(SPEAK, headers=PUBLIC, json={**LINE, **change})
        assert response.status_code == 422
        assert LINE["text"] not in response.text and "private-line" not in response.text
    for key in LINE:
        body = {k: v for k, v in LINE.items() if key != k}
        assert client.post(SPEAK, headers=PUBLIC, json=body).status_code == 422
    routes.spend_limit.assert_not_called()
    spawn.assert_not_called()


def test_private_unsafe_ambiguous_or_mismatched_lines_never_reach_worker(api, caplog):
    _, client, spawn = api
    for language, texts in [
        ("en", ["My name is Sample.", "My chest hurts.", "Take aspirin.", "In 3 days.", "你好", "A" * 201]),
        ("zh-CN", ["我叫测试用户。", "呼吸困难。", "推荐医院。", "请问在哪里check-in？", "Hello", "好" * 66]),
    ]:
        for text in texts:
            response = client.post(SPEAK, headers=PUBLIC, json={**LINE, "text": text, "language": language})
            assert response.status_code == 422 and response.json()["error"]["code"] == "unsupported_line"
            assert text not in response.text and text not in caplog.text
    routes.spend_limit.assert_not_called()
    spawn.assert_not_called()


def test_rate_limit_or_busy_worker_never_queues_a_line(api):
    _, client, spawn = api
    routes.spend_limit.side_effect = AppError(429, "rate_limited", "Too many attempts.")
    assert client.post(SPEAK, headers=PUBLIC, json=LINE).status_code == 429
    routes.spend_limit.side_effect = None
    client.app.state.voice.busy = True
    result = client.post(SPEAK, headers=PUBLIC, json=LINE)
    assert result.status_code == 503 and result.json()["error"]["code"] == "voice_unavailable"
    spawn.assert_not_called()


@pytest.mark.parametrize("reply", [
    TimeoutError("synthetic-private"), EOFError(), struct.pack(">I", 0), struct.pack(">I", playback.MAX_WAV + 1),
])
def test_failed_or_invalid_frame_discards_worker_without_retry(api, reply, caplog):
    _, client, spawn = api
    process = spawn.return_value
    process.stdout.readexactly.side_effect = [reply]
    result = client.post(SPEAK, headers=PUBLIC, json=LINE)
    assert result.status_code == 503 and result.json()["error"]["code"] == "voice_unavailable"
    assert result.headers["cache-control"] == "private, no-store"
    assert LINE["text"] not in result.text and "synthetic-private" not in caplog.text
    assert client.app.state.voice.process is None and not client.app.state.voice.busy
    spawn.assert_awaited_once()
    process.stdin.write.assert_called_once()
    process.kill.assert_called_once()
    process.wait.assert_awaited_once()


def test_cancelling_during_audio_read_closes_process_and_propagates_cancellation(api):
    settings, _, spawn = api
    worker = playback.VoiceWorker()
    process = spawn.return_value
    process.stdout.readexactly.side_effect = [struct.pack(">I", 128), asyncio.CancelledError()]
    with pytest.raises(asyncio.CancelledError):
        asyncio.run(worker.synthesize(LINE["text"], LINE["language"], settings))
    assert worker.process is None and not worker.busy
    process.kill.assert_called_once()
    process.wait.assert_awaited_once()
