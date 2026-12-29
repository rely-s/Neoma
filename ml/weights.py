"""Explicit, one-time download. No transcript used."""

import os
from pathlib import Path

MODEL = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"
REVISION = "e8f8c211226b894fcb81acc59f3b34ba3efd5f42"
DIRECTORY = Path(__file__).resolve().parent / "weights" / REVISION

if __name__ == "__main__":
    os.environ["HF_HUB_DISABLE_XET"] = "1"
    os.environ["HF_HUB_DOWNLOAD_TIMEOUT"] = "180"
    from huggingface_hub import snapshot_download

    snapshot_download(
        MODEL,
        revision=REVISION,
        local_dir=DIRECTORY,
        allow_patterns=["*.json", "model.safetensors", "sentencepiece.bpe.model"],
        max_workers=3,
    )
    print("Ready", REVISION)
