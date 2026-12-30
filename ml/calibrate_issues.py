"""Small labelled synthetic smoke test, not a real meeting benchmark."""

from discover import REVISION, embed

PAIRS = [
    (
        "Kita mengalami masalah pembayaran pelanggan yang sering gagal diproses oleh sistem.",
        "Masalah pembayaran pelanggan masih terjadi karena transaksi sering gagal diproses.",
        True,
    ),
    (
        "Kendala pengiriman paket terlambat karena banjir.",
        "Paket gagal dikirim tepat waktu karena banjir.",
        True,
    ),
    (
        "Masalah masuk aplikasi karena kode OTP terlambat.",
        "Kode OTP terlambat sehingga login gagal.",
        True,
    ),
    (
        "Error saat mengunduh laporan keuangan.",
        "Mengunduh laporan keuangan masih gagal.",
        True,
    ),
    ("Server lambat saat jam sibuk.", "Masalah server lambat saat jam sibuk.", True),
    (
        "Masalah pembayaran pelanggan gagal.",
        "Masalah pengiriman barang terlambat.",
        False,
    ),
    (
        "Masalah pembayaran pelanggan gagal.",
        "Masalah pengembalian dana pelanggan terlambat.",
        False,
    ),
    ("Bug saat ekspor laporan.", "Bug saat impor laporan.", False),
    (
        "Login gagal karena kode OTP terlambat.",
        "Login gagal karena sandi salah.",
        False,
    ),
    ("Server lambat saat jam sibuk.", "Server gagal mencadangkan data.", False),
]

if __name__ == "__main__":
    vectors = embed([s for a, b, _ in PAIRS for s in (a, b)])
    scores = (vectors[::2] * vectors[1::2]).sum(axis=1)
    print(REVISION, scores.round(4).tolist())
    for threshold in (0.60, 0.65, 0.70, 0.75, 0.80, 0.85, 0.90):
        tp, fp, fn = (
            sum(
                int((s > threshold) == pred and actual == label)
                for s, (_, _, actual) in zip(scores, PAIRS, strict=True)
            )
            for pred, label in [(True, True), (True, False), (False, True)]
        )
        print(
            threshold,
            "TP",
            tp,
            "FP",
            fp,
            "FN",
            fn,
            "F1",
            round(2 * tp / (2 * tp + fp + fn), 3),
        )
