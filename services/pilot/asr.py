"""Isolated ASR subprocess. Results go only through the parent's private pipe."""

import json
import sys
from pathlib import Path

import numpy as np
from faster_whisper import WhisperModel

from model import locate
from probe import decode


def transcribe(path: Path, duration: int) -> dict:
    pcm = bytearray()
    if decode(str(path), pcm) != duration:
        raise ValueError("Duration mismatch")
    model = WhisperModel(
        str(locate()),
        device="cpu",
        compute_type="int8",
        cpu_threads=4,
        local_files_only=True,
    )
    segments, info = model.transcribe(
        np.frombuffer(pcm, dtype=np.float32),
        beam_size=3,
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
    return {"language": info.language if rows else None, "segments": rows}


if __name__ == "__main__":
    sys.stdout.buffer.write(
        json.dumps(transcribe(Path(sys.argv[1]), int(sys.argv[2]))).encode()
    )
