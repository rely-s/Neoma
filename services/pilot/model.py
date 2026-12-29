from pathlib import Path

from huggingface_hub import snapshot_download

MODEL = "Systran/faster-whisper-base"
REVISION = "ebe41f70d5b6dfa9166e2c581c45c9c0cfc57b66"


def locate(offline: bool = True) -> Path:
    return Path(
        snapshot_download(
            MODEL,
            revision=REVISION,
            local_files_only=offline,
            allow_patterns=[
                "config.json",
                "tokenizer.json",
                "model.bin",
                "vocabulary.txt",
                "preprocessor_config.json",
            ],
        )
    )


if __name__ == "__main__":
    from faster_whisper import WhisperModel

    WhisperModel(
        str(locate(False)), device="cpu", compute_type="int8", local_files_only=True
    )
    print("Model siap", REVISION)
