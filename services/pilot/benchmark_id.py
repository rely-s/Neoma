"""Offline synthetic regression only. Run via uv with espeakng-loader==0.2.4."""

import ctypes as c
import re
import tempfile
import wave
from pathlib import Path

import espeakng_loader as speech

from asr import transcribe
from probe import decode

TEXT = (
    "Selamat pagi. Hari ini kita membahas masalah pembayaran pelanggan. "
    "Beberapa transaksi kartu kredit gagal diproses. "
    "Tim keuangan akan memeriksa laporan. "
    "Pengiriman barang terlambat karena hujan deras. "
    "Jadwal rapat berikutnya hari Senin pagi."
)


def synthesize(path: Path, reference: str = TEXT) -> None:
    lib = c.CDLL(str(speech.get_library_path()))
    hz = lib.espeak_Initialize(
        2, 0, str(Path(speech.get_data_path()).parent).encode(), 0
    )
    if hz <= 0 or lib.espeak_SetVoiceByName(b"id"):
        raise RuntimeError("Indonesian synthetic voice unavailable")
    with path.open("xb") as stream, wave.open(stream, "wb") as out:
        out.setparams((1, 2, hz, 0, "NONE", "not compressed"))

        @c.CFUNCTYPE(c.c_int, c.c_void_p, c.c_int, c.c_void_p)
        def receive(samples, count, _events):
            if samples and count > 0:
                out.writeframesraw(c.string_at(samples, 2 * count))
            return 0

        lib.espeak_SetSynthCallback(receive)
        text = reference.encode()
        lib.espeak_SetParameter(1, 145, 0)
        if lib.espeak_Synth(text, len(text) + 1, 0, 1, 0, 1, None, None):
            raise RuntimeError("Synthesis failed")
        lib.espeak_Synchronize()
        lib.espeak_Terminate()


def wer(hypothesis: str) -> float:
    ref = re.findall(r"\w+", TEXT.lower())
    dp = list(range(len(ref) + 1))
    for value in re.findall(r"\w+", hypothesis.lower()):
        row = [dp[0] + 1]
        for j, word in enumerate(ref):
            row.append(min(dp[j] + (value != word), dp[j + 1] + 1, row[-1] + 1))
        dp = row
    return dp[-1] / len(ref)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(dir=Path(__file__).parent / ".venv") as tmp:
        audio = Path(tmp) / "sample.wav"
        synthesize(audio)
        duration = decode(str(audio))
        for small, language in [(False, "auto"), (True, "auto"), (True, "id")]:
            print("Testing", small, language, flush=True)
            result = transcribe(audio, duration, language, small)
            heard = " ".join(s["text"] for s in result["segments"])
            print(
                result["model"],
                language,
                result["language"],
                "WER",
                round(wer(heard), 4),
                heard,
                flush=True,
            )
