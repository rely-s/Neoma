"""Unseen scripted issue families. Evaluate automatic suggestions before manual review."""

import json
import os
import subprocess
from itertools import combinations
from time import perf_counter

from recurring import CUE, ROOT, candidates

# Meeting, reference family, synthetic approved excerpt. None means no issue.
FIXTURES = [
    (1, "scan", "Pemindai kode batang di gudang gagal membaca label basah."),
    (1, "scan", "Kendala pemindai kode batang gagal membaca label yang basah."),
    (1, "calendar", "Undangan kalender gagal terkirim ke peserta eksternal."),
    (1, "printer", "Printer kasir rusak dan tidak bisa mencetak struk."),
    (1, None, "Rapat besok membahas jadwal penggantian printer kasir."),
    (2, "scan", "Pemindai kode batang di gudang gagal membaca label yang basah."),
    (2, "calendar", "Undangan kalender untuk peserta eksternal selalu gagal dikirim."),
    (2, "printer", "Mesin cetak struk di kasir tidak berfungsi."),
    (2, "calendar-time", "Undangan kalender mencantumkan zona waktu yang salah."),
    (2, "room", "Kendala reservasi ruangan karena jadwal bentrok."),
    (3, "scan-light", "Pemindai kode batang gagal karena cahaya kurang terang."),
    (3, "room", "Reservasi ruang rapat gagal karena bentrok jadwal."),
    (3, "calendar", "Invitations to external guests failed to send from the calendar."),
    (3, "backup", "Nightly database backup failed because storage was full."),
    (3, None, "Jadwal pemeliharaan gudang sudah diumumkan."),
    (4, "backup", "Pencadangan database malam hari gagal karena penyimpanan penuh."),
    (4, "printer", "Printer kasir rusak sehingga struk tidak tercetak."),
    (4, "calendar-time", "Masalah zona waktu salah pada undangan kalender."),
    (4, None, "Tim telah membahas anggaran perjalanan."),
    (4, "light", "Lampu ruang rapat rusak."),
]


def evaluate() -> dict:
    selected = [i for i, (_, _, s) in enumerate(FIXTURES) if CUE.search(s)]
    payload = {
        "texts": [FIXTURES[i][2] for i in selected],
        "meetings": [FIXTURES[i][0] for i in selected],
    }
    python = (
        ROOT / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    )
    start = perf_counter()
    process = subprocess.run(
        [str(python), str(ROOT / "recurring.py")],
        input=json.dumps(payload).encode(),
        stdout=subprocess.PIPE,
        check=True,
        timeout=600,
    )
    elapsed = round((perf_counter() - start) * 1000)
    result = json.loads(process.stdout)
    groups = candidates(
        "00000000-0000-4000-8000-000000000001",
        [{"meeting_id": FIXTURES[i][0], "segment_id": i} for i in selected],
        result["labels"],
    )
    pairs = {
        (i, j)
        for i, j in combinations(range(len(FIXTURES)), 2)
        if FIXTURES[i][0] != FIXTURES[j][0]
    }
    expected = {
        (i, j)
        for i, j in pairs
        if FIXTURES[i][1] is not None and FIXTURES[i][1] == FIXTURES[j][1]
    }
    predicted = {
        pair
        for g in groups
        for pair in combinations(sorted(e["segment_id"] for e in g["evidence"]), 2)
    } & pairs
    tp = len(predicted & expected)
    return {
        "dataset": "issues-v1",
        "meetings": 4,
        "excerpts": len(FIXTURES),
        "eligible_pairs": len(pairs),
        "passed_cue": len(selected),
        "model": result["model"],
        "revision": result["revision"],
        "threshold": result["threshold"],
        "linkage": result["linkage"],
        "elapsed_ms": elapsed,
        "tp": tp,
        "fp": len(predicted - expected),
        "fn": len(expected - predicted),
        "precision": tp / len(predicted) if predicted else None,
        "recall": tp / len(expected),
        "f1": 2 * tp / (len(predicted) + len(expected)),
        "missed": sorted(expected - predicted),
        "false_matches": sorted(predicted - expected),
        "excluded_indices": sorted(set(range(len(FIXTURES))) - set(selected)),
    }


if __name__ == "__main__":
    report = evaluate()
    print(report)
    (ROOT / "pilot_issue_metrics.json").write_text(
        json.dumps(report, indent=2) + "\n", encoding="utf8"
    )
