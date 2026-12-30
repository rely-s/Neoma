"""Phase 7. Only built-in synthetic fixtures, no pilot profile or remote services."""

import hashlib
import json
import subprocess
import sys
import tempfile
import wave
from importlib.metadata import version
from pathlib import Path
from time import perf_counter

from eval_metrics import score, summarize

SCRIPTS = {
    "id-logistik": "Dua paket belum tiba di gudang Surabaya. Dita akan memeriksa alamat penerima sebelum hari Rabu.",
    "id-anggaran": "Anggaran pelatihan tidak berubah. Tim menyetujui pembelian tiga komputer untuk ruang belajar baru.",
    "mixed-release": "Tim belum menyetujui release terbaru. Perbaiki bug di halaman checkout sebelum rapat hari Jumat.",
    "mixed-review": "Rani akan mengirim feedback pelanggan lewat email. Jadwal meeting berikutnya belum ditentukan.",
}
ROOT = Path(__file__).resolve().parents[2]


def make_variant(src: Path, out: Path, seed: int) -> None:
    import numpy as np

    with wave.open(str(src), "rb") as inp, wave.open(str(out), "wb") as dest:
        dest.setparams(inp.getparams())
        x = np.frombuffer(inp.readframes(inp.getnframes()), dtype="<i2").astype(float)
        noise = np.random.default_rng(seed).normal(size=x.shape)
        mix = x + noise * np.linalg.norm(x) / np.linalg.norm(noise) / (10 ** (15 / 20))
        dest.writeframes(np.clip(np.rint(mix), -32768, 32767).astype("<i2").tobytes())


def evaluate(tmp: Path) -> dict:
    import small_model
    from asr import transcribe
    from probe import decode

    small_model.verify()
    rows = []
    for i, (key, reference) in enumerate(SCRIPTS.items()):
        clean = tmp / (key + ".wav")
        noisy = tmp / (key + "-noise.wav")
        subprocess.run(
            [sys.executable, __file__, "--voice", key, str(clean)], check=True
        )
        make_variant(clean, noisy, 42 + i)
        for condition, path in (("clean", clean), ("noise", noisy)):
            duration = decode(str(path))
            for language in ("auto", "id"):
                start = perf_counter()
                result = transcribe(path, duration, language)
                elapsed = round((perf_counter() - start) * 1000)
                if result["model_revision"] != small_model.REVISION:
                    raise RuntimeError("Unexpected ASR model")
                metrics = score(
                    reference, " ".join(s["text"] for s in result["segments"])
                )
                rows.append(
                    metrics
                    | {
                        "script": key,
                        "condition": condition,
                        "requested": language,
                        "detected_or_forced": result["language"],
                        "elapsed_ms": elapsed,
                        "duration_ms": duration,
                        "audio_sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
                    }
                )
                print(
                    key,
                    condition,
                    language,
                    metrics["word_errors"],
                    "/",
                    metrics["words"],
                    flush=True,
                )
    groups = {}
    for subset in ("id", "mixed", "all"):
        for condition in ("clean", "noise", "all"):
            for language in ("auto", "id"):
                selected = [
                    r
                    for r in rows
                    if r["requested"] == language
                    and condition in ("all", r["condition"])
                    and subset in ("all", r["script"].split("-")[0])
                ]
                groups[f"{subset}/{condition}/{language}"] = summarize(selected)
    return {
        "dataset": "synthetic-id-v1",
        "model": small_model.MODEL,
        "revision": small_model.REVISION,
        "versions": {
            p: version(p)
            for p in ("faster-whisper", "ctranslate2", "espeakng-loader", "numpy")
        },
        "voice": "espeak id, speed 145",
        "noise": "white, target 15 dB SNR over entire waveform, seeds 42-45",
        "settings": "CPU int8, 1 thread, beam 5, VAD on",
        "groups": groups,
        "rows": rows,
    }


if __name__ == "__main__":
    if len(sys.argv) == 4 and sys.argv[1] == "--voice":
        from benchmark_id import synthesize

        synthesize(Path(sys.argv[3]), SCRIPTS[sys.argv[2]])
    else:
        with tempfile.TemporaryDirectory(dir=ROOT / "services/pilot/.venv") as folder:
            report = evaluate(Path(folder))
        (ROOT / "ml/pilot_asr_metrics.json").write_text(
            json.dumps(report, indent=2) + "\n", encoding="utf8"
        )
        print(report["groups"]["all/all/auto"], report["groups"]["all/all/id"])
