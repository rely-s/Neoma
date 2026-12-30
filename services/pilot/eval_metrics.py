"""Deterministic ASR scoring for synthetic regression fixtures."""

import re
from statistics import median


def distance(reference, observed) -> int:
    row = list(range(len(reference) + 1))
    for token in observed:
        next_row = [row[0] + 1]
        for j, target in enumerate(reference):
            next_row.append(
                min(row[j] + (target != token), row[j + 1] + 1, next_row[-1] + 1)
            )
        row = next_row
    return row[-1]


def score(reference: str, observed: str) -> dict:
    ref, hyp = (re.findall(r"\w+", s.casefold()) for s in (reference, observed))
    if not ref:
        return {"false_speech": bool(hyp)}
    return {
        "words": len(ref),
        "word_errors": distance(ref, hyp),
        "chars": len("".join(ref)),
        "char_errors": distance("".join(ref), "".join(hyp)),
    }


def summarize(rows: list[dict]) -> dict:
    if not rows:
        raise ValueError("Empty evaluation group")

    def total(key):
        return sum(r[key] for r in rows)

    return {
        "n": len(rows),
        "words": total("words"),
        "word_errors": total("word_errors"),
        "wer": round(total("word_errors") / total("words"), 4),
        "median_wer": round(median(r["word_errors"] / r["words"] for r in rows), 4),
        "cer": round(total("char_errors") / total("chars"), 4),
        "audio_ms": total("duration_ms"),
        "elapsed_ms": total("elapsed_ms"),
        "real_time_factor": round(total("elapsed_ms") / total("duration_ms"), 3),
    }
