"""Explicit, pinned installation of the optional local multilingual ASR model."""

import hashlib
import shutil
import tempfile
from pathlib import Path
from urllib.request import urlopen

MODEL = "Systran/faster-whisper-small"
REVISION = "536b0662742c02347bc0e980a01041f333bce120"
DIRECTORY = Path(__file__).resolve().parents[2] / "ml" / ".cache" / MODEL / REVISION
FILES = {
    "config.json": "e5047537059bd8f182d9ca64c470201585015187",
    "tokenizer.json": "7818adb6de9fa3064d3ff81226fdd675be1f6344",
    "vocabulary.txt": "c9074644d9d1205686f16d411564729461324b75",
    "model.bin": "3e305921506d8872816023e4c273e75d2419fb89b24da97b4fe7bce14170d671",
}


def verify(path: Path = DIRECTORY) -> None:
    for name, expected in FILES.items():
        file = path / name
        if name == "model.bin":
            with file.open("rb") as stream:
                actual = hashlib.file_digest(stream, "sha256").hexdigest()
        else:
            data = file.read_bytes()
            actual = hashlib.sha1(
                f"blob {len(data)}\0".encode() + data, usedforsecurity=False
            ).hexdigest()
        if actual != expected:
            raise ValueError(f"Checksum mismatch: {name}")


def install() -> None:
    if not DIRECTORY.exists():
        DIRECTORY.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=DIRECTORY.parent) as folder:
            stage = Path(folder) / "weights"
            stage.mkdir()
            for name in FILES:
                print("Downloading", name, flush=True)
                with (
                    urlopen(
                        f"https://huggingface.co/{MODEL}/resolve/{REVISION}/{name}",
                        timeout=120,
                    ) as src,
                    (stage / name).open("xb") as out,
                ):
                    shutil.copyfileobj(src, out)
            verify(stage)
            stage.rename(DIRECTORY)
    verify()
    from faster_whisper import WhisperModel

    WhisperModel(
        str(DIRECTORY), device="cpu", compute_type="int8", local_files_only=True
    )
    print("Verified", MODEL, REVISION)


if __name__ == "__main__":
    install()
