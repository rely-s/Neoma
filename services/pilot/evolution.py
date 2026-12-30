"""One pooled topic fit per run. Never compare numeric labels across runs."""

from datetime import UTC, datetime
from itertools import groupby

from topics import validate
from windows_text import windows


def build_windows(sources: list[dict]) -> list[dict]:
    result = []
    for mid, group in groupby(
        sorted(sources, key=lambda r: (r["meeting_id"], r["start_ms"])),
        lambda r: r["meeting_id"],
    ):
        segments = list(group)
        first = segments[0]
        when = datetime.fromisoformat(first["meeting_at"])
        month = (
            when.astimezone(UTC).strftime("%Y-%m")
            if when.tzinfo
            else when.strftime("%Y-%m")
        )
        end = 0
        durations = {}
        for s in segments:
            durations[str(s["segment_id"])] = max(
                0, s["end_ms"] - max(end, s["start_ms"])
            )
            end = max(end, s["end_ms"])
        for row in windows(segments):
            duration = sum(durations[key] for key in row["segment_ids"])
            if duration:
                result.append(
                    row
                    | {
                        "meeting_id": mid,
                        "revision_id": first["revision_id"],
                        "month": month,
                        "duration_ms": duration,
                    }
                )
    return result


def aggregate(rows: list[dict], model: dict) -> dict:
    validate(model, len(rows))
    totals = {}
    evidence = []
    for row, assignment in zip(rows, model["assignments"], strict=True):
        label = assignment["label"]
        month = row["month"]
        bucket = totals.setdefault(month, {"total": 0, "ms": {}})
        bucket["total"] += row["duration_ms"]
        bucket["ms"][label] = bucket["ms"].get(label, 0) + row["duration_ms"]
        evidence.append(row | {"label": label})
    buckets = []
    for key in sorted(totals):
        if buckets:
            year, month = map(int, buckets[-1]["month"].split("-"))
            following = f"{year + (month == 12):04}-{month % 12 + 1:02}"
            if following < key:
                buckets.append(
                    {"month": following, "total": None, "ms": None, "until": key}
                )
        buckets.append({"month": key} | totals[key])
    return {
        "state": "ready",
        "reliable": model["state"] == "ok",
        "manifest": model["manifest"],
        "groups": model["groups"],
        "buckets": buckets,
        "evidence": evidence,
    }
