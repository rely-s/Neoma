"""Synthetic single-meeting smoke run. No reference classes used for fitting."""

import json
import platform
import sys
from datetime import UTC, datetime
from pathlib import Path
from time import perf_counter

from discover import STOP, digest, discover, embed, scores

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "services" / "pilot"))
from windows_text import VERSION, windows


def fixture():
    import random

    topics = [
        (
            "Dalam pembahasan anggaran proyek, bagian keuangan memeriksa {}. Rincian pengeluaran akan dicocokkan dengan laporan arus kas agar alokasi dana tidak melampaui batas belanja yang disetujui.",
            [
                "kwitansi vendor",
                "rekening operasional",
                "sisa dana perjalanan",
                "pajak jasa",
                "uang muka kontrak",
                "biaya langganan",
                "reimburse transportasi",
                "proyeksi biaya bulanan",
                "pembelian aset",
                "biaya lembur",
            ],
        ),
        (
            "Untuk menu makan siang, koki dapur mengusulkan {}. Para peserta bisa memilih hidangan sesuai pantangan makanan. Catering perlu menandai bahan yang memicu alergi sebelum menyajikan makanan.",
            [
                "ayam bakar",
                "tahu kukus",
                "paket vegetarian",
                "salad buah",
                "sayur asem",
                "ikan panggang",
                "sate jamur",
                "soto ayam",
                "nasi goreng",
                "roti gandum",
            ],
        ),
        (
            "Ketika memperbaiki jaringan internet, teknisi menguji {}. Koneksi WiFi di ruang kelas sering terputus dan perangkat tidak mendapat alamat IP. Periksa router dan sinyal jaringan nirkabel.",
            [
                "antena cadangan",
                "kabel server",
                "modem",
                "akses gedung barat",
                "bandwidth",
                "access point",
                "koneksi laptop",
                "switch laboratorium",
                "latensi",
                "kanal frekuensi",
            ],
        ),
    ]
    texts = [template.format(x) for template, examples in topics for x in examples]
    random.Random(42).shuffle(texts)
    return [
        {
            "segment_id": f"00000000-0000-4000-8000-{i:012d}",
            "text": value,
            "start_ms": i * 32000,
            "end_ms": i * 32000 + 31000,
        }
        for i, value in enumerate(texts)
    ]


def main():
    from hdbscan import HDBSCAN
    from sklearn.cluster import KMeans
    from sklearn.feature_extraction.text import TfidfVectorizer
    from sklearn.metrics import adjusted_rand_score

    texts = [w["text"] for w in windows(fixture())]
    started = perf_counter()
    matrix = embed(texts)
    assert matrix.shape == (30, 384)
    report = {
        "dataset": "scripted-id-30, templates, no holdout",
        "hash": digest(json.dumps(texts).encode()),
        "windows": len(texts),
        "segmenter": VERSION,
        "utc": datetime.now(UTC).isoformat(),
        "platform": platform.platform(),
        "processor": platform.processor(),
        "embedding_seconds": perf_counter() - started,
        "runs": [],
    }

    def record(name, seed, k, labels, elapsed):
        result = scores(labels, matrix)
        report["runs"].append(
            {"name": name, "seed": seed, "k": k, **result, "seconds": elapsed}
        )

    sparse = TfidfVectorizer(ngram_range=(1, 2), stop_words=STOP).fit_transform(texts)
    for name, features in [("E00", sparse), ("E01", matrix)]:
        for k in (2, 3, 5, 8):
            for seed in (42, 17, 73):
                start = perf_counter()
                labels = KMeans(n_clusters=k, random_state=seed, n_init=10).fit_predict(
                    features
                )
                record(name, seed, k, labels, perf_counter() - start)
    start = perf_counter()
    direct = HDBSCAN(min_cluster_size=5, min_samples=2).fit_predict(matrix)
    record("E02", None, None, direct, perf_counter() - start)
    runs = []
    for seed in (42, 17, 73):
        start = perf_counter()
        result = discover(texts, matrix, seed)
        labels = [a["label"] for a in result["assignments"]]
        record("E03", seed, None, labels, perf_counter() - start)
        runs.append(labels)
        if seed == 42:
            report["manifest"] = result["manifest"]
            report["groups"] = result["groups"]
            report["assignments"] = result["assignments"]
            report["state"] = result["state"]
    report["ari_42_vs_17_73"] = [
        adjusted_rand_score(runs[0], other) for other in runs[1:]
    ]
    Path(__file__).with_name("synthetic_metrics.json").write_text(
        json.dumps(report, indent=2, allow_nan=False), encoding="utf-8"
    )
    print(report["state"], report["runs"][-3:], report["ari_42_vs_17_73"])


if __name__ == "__main__":
    main()
