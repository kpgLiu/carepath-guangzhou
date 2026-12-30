"""Provision the optional bilingual speech model. Never download during a visit."""
import hashlib
import shutil
import tarfile
import tempfile
from pathlib import Path
from urllib.request import urlopen

MODEL = "kokoro-multi-lang-v1_1"
ROOT = Path(__file__).resolve().parents[1] / ".local" / "tts"
URL = f"https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/{MODEL}.tar.bz2"
# Digest published by k2-fsa in the tts-models release.
DIGEST = "6875844c082121da6e448dcb1e7f22f579042589e48611907a7d4913e88bed62"


def main():
    ROOT.mkdir(mode=0o700, exist_ok=True, parents=True)
    if (ROOT / MODEL).exists():
        raise SystemExit("Model directory already exists. No files changed.")
    with tempfile.TemporaryDirectory(dir=ROOT) as tmp:
        archive = ROOT / (MODEL + ".tar.bz2")
        if not archive.exists():
            archive = Path(tmp) / "model.tar.bz2"
            with urlopen(URL, timeout=120) as response, archive.open("wb") as target:
                shutil.copyfileobj(response, target)
        with archive.open("rb") as source:
            if hashlib.file_digest(source, "sha256").hexdigest() != DIGEST:
                raise SystemExit("Unexpected archive digest. Model not installed.")
        with tarfile.open(archive, "r:bz2") as model:
            model.extractall(tmp, filter="data")
        (Path(tmp) / MODEL).rename(ROOT / MODEL)
    print("Model verified. Configure APP_CARE_KOKORO_DIR with", ROOT / MODEL)


if __name__ == "__main__":
    main()
