"""Isolated ASR subprocess. Results go only through the parent's private pipe."""

import json
import os
import sys
from pathlib import Path

os.environ["OMP_WAIT_POLICY"] = "PASSIVE"
os.environ["OPENBLAS_NUM_THREADS"] = "1"

import numpy as np
from faster_whisper import WhisperModel

import small_model
from model import MODEL, REVISION, locate
from probe import decode


def transcribe(
    path: Path, duration: int, language: str = "auto", prefer_small: bool = True
) -> dict:
    if language not in ("auto", "id", "en"):
        raise ValueError("Unsupported language")
    pcm = bytearray()
    if decode(str(path), pcm) != duration:
        raise ValueError("Duration mismatch")
    if prefer_small and small_model.DIRECTORY.is_dir():
        small_model.verify()
        directory, name, revision = (
            small_model.DIRECTORY,
            small_model.MODEL,
            small_model.REVISION,
        )
    else:
        directory, name, revision = locate(), MODEL, REVISION
    model = WhisperModel(
        str(directory),
        device="cpu",
        compute_type="int8",
        cpu_threads=1,
        local_files_only=True,
    )
    segments, info = model.transcribe(
        np.frombuffer(pcm, dtype=np.float32),
        language=None if language == "auto" else language,
        beam_size=5 if prefer_small else 3,
        vad_filter=True,
        condition_on_previous_text=False,
    )
    rows = []
    for segment in segments:
        start = max(0, round(segment.start * 1000))
        end = min(duration, round(segment.end * 1000))
        value = segment.text.strip()
        if end > start and value:
            rows.append({"start_ms": start, "end_ms": end, "text": value})
    return {
        "model": name,
        "model_revision": revision,
        "language": info.language if rows else None,
        "segments": rows,
    }


if __name__ == "__main__":
    sys.stdout.buffer.write(
        json.dumps(
            transcribe(
                Path(sys.argv[1]),
                int(sys.argv[2]),
                sys.argv[3] if len(sys.argv) > 3 else "auto",
            )
        ).encode()
    )
