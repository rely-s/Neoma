"""Deterministic boundaries shared by the queue and experiments."""

import re

MINIMUM = 15
VERSION = "id-en-1"


def windows(segments: list[dict]) -> list[dict]:
    rows = []
    pending = []
    words = duration = 0

    def emit():
        rows.append(
            {
                "text": " ".join(" ".join(s["text"].split()) for s in pending),
                "segment_ids": [str(s["segment_id"]) for s in pending],
                "start_ms": pending[0]["start_ms"],
                "end_ms": max(s["end_ms"] for s in pending),
            }
        )

    for s in segments:
        count = len(re.findall(r"[^\W\d_]+", s["text"]))
        if not count or s["end_ms"] <= s["start_ms"]:
            continue
        pending.append(s)
        words += count
        duration += s["end_ms"] - s["start_ms"]
        if words >= 40 or (duration >= 30000 and words >= 8):
            emit()
            pending = []
            words = duration = 0
    if pending and words >= 8:
        emit()
    elif pending and rows:
        rows[-1]["text"] += " " + " ".join(s["text"] for s in pending)
        rows[-1]["segment_ids"].extend(str(s["segment_id"]) for s in pending)
        rows[-1]["end_ms"] = max(rows[-1]["end_ms"], max(s["end_ms"] for s in pending))
    return rows
