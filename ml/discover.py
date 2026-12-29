"""Single-meeting fit. Read only JSON on stdin, never load serialized user models."""

import os

os.environ.update(
    HF_HUB_OFFLINE="1",
    TRANSFORMERS_OFFLINE="1",
    HF_HUB_DISABLE_TELEMETRY="1",
    TOKENIZERS_PARALLELISM="false",
    NUMBA_NUM_THREADS="1",
    OMP_NUM_THREADS="2",
    MKL_NUM_THREADS="2",
    OPENBLAS_NUM_THREADS="1",
)
import hashlib
import json
import sys
from importlib.metadata import version
from pathlib import Path

from weights import DIRECTORY, MODEL, REVISION

STOP = sorted(
    {
        "yang",
        "dan",
        "di",
        "ke",
        "pada",
        "ini",
        "itu",
        "ya",
        "dari",
        "kita",
        "saya",
        "kami",
        "dengan",
        "untuk",
        "jadi",
        "ada",
        "sudah",
        "akan",
        "supaya",
        "dalam",
        "karena",
        "lalu",
        "atau",
        "bisa",
        "agar",
        "juga",
        "sebagai",
        "tentang",
        "sebelum",
        "setelah",
        "masih",
        "harus",
        "hari",
        "tim",
        "rapat",
        "soal",
        "semua",
        "berikut",
        "sekarang",
        "bersama",
        "saat",
        "secara",
        "perlu",
        "dibahas",
        "tersebut",
        "serta",
        "the",
        "a",
        "an",
        "is",
        "of",
        "in",
        "for",
        "we",
        "are",
        "to",
        "on",
        "and",
        "or",
        "it",
        "that",
        "this",
        "with",
        "our",
    }
)


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def embed(texts: list[str]):
    import numpy as np
    from sentence_transformers import SentenceTransformer
    from sklearn.preprocessing import normalize

    model = SentenceTransformer(
        str(DIRECTORY), device="cpu", local_files_only=True, trust_remote_code=False
    )
    # Divide at word boundaries before the encoder's token limit; pool by token count.
    parts = []
    owners = []
    sizes = []

    def split(i, phrase):
        length = len(
            model.tokenizer.encode(phrase, add_special_tokens=True, truncation=False)
        )
        if length <= model.max_seq_length:
            parts.append(phrase)
            owners.append(i)
            sizes.append(length - 2)
            return
        cut = phrase.rfind(" ", 0, len(phrase) // 2 + 1)
        if cut <= 0:
            cut = len(phrase) // 2
        split(i, phrase[:cut].strip())
        split(i, phrase[cut:].strip())

    for i, doc in enumerate(texts):
        split(i, doc)
    encoded = model.encode(
        parts, batch_size=16, normalize_embeddings=True, show_progress_bar=False
    )
    matrix = np.zeros((len(texts), 384), dtype=np.float32)
    np.add.at(matrix, owners, encoded * np.asarray(sizes)[:, None])
    if not np.isfinite(matrix).all() or (np.linalg.norm(matrix, axis=1) == 0).any():
        raise ValueError("invalid vectors")
    return normalize(matrix)


def scores(labels, emb):
    import numpy as np
    from sklearn.metrics import silhouette_score

    labels = np.asarray(labels)
    mask = labels != -1
    k = len(set(labels[mask]))
    sil = (
        float(silhouette_score(emb[mask], labels[mask], metric="cosine"))
        if 1 < k < int(mask.sum())
        else None
    )
    return {
        "clusters": k,
        "noise": int((~mask).sum()),
        "coverage": float(mask.mean()),
        "silhouette": sil,
    }


def discover(texts: list[str], emb, seed: int = 42):
    import numpy as np
    from bertopic import BERTopic
    from hdbscan import HDBSCAN
    from sklearn.feature_extraction.text import CountVectorizer
    from umap import UMAP

    n = len(texts)
    opts = {
        "n_neighbors": min(15, n - 1),
        "metric": "cosine",
        "random_state": seed,
        "n_jobs": 1,
    }
    cluster = {
        "min_cluster_size": 5,
        "min_samples": 2,
        "prediction_data": True,
        "metric": "euclidean",
        "cluster_selection_method": "eom",
    }
    vectorizer = CountVectorizer(ngram_range=(1, 2), stop_words=STOP, min_df=1)
    if not any(vectorizer.build_analyzer()(t) for t in texts):
        raise ValueError("empty vocabulary")
    topic = BERTopic(
        umap_model=UMAP(**opts, n_components=5, min_dist=0.0),
        hdbscan_model=HDBSCAN(**cluster),
        vectorizer_model=vectorizer,
        verbose=False,
        calculate_probabilities=False,
    )
    labels, probs = topic.fit_transform(texts, embeddings=emb)
    labels = np.asarray(labels)
    metrics = scores(labels, emb)
    groups = []
    for label in sorted(set(labels) - {-1}):
        members = np.where(labels == label)[0]
        centroid = emb[members].mean(axis=0)
        reps = members[np.argsort(-(emb[members] @ centroid), kind="stable")[:3]]
        terms = [
            term for term, weight in topic.get_topic(int(label)) if term and weight > 0
        ]
        groups.append(
            {
                "label": int(label),
                "terms": terms[:8],
                "representatives": reps.tolist(),
                "count": len(members),
            }
        )
    state = "ok" if groups and metrics["coverage"] >= 0.6 else "unreliable"
    points = (
        UMAP(**opts, n_components=2, min_dist=0.15).fit_transform(emb).tolist()
        if state == "ok"
        else [None] * n
    )
    return {
        "state": state,
        "metrics": metrics,
        "groups": groups,
        "assignments": [
            {
                "label": int(label),
                "strength": float(probs[i])
                if probs is not None and label != -1
                else None,
                "xy": points[i],
            }
            for i, label in enumerate(labels)
        ],
        "manifest": {
            "model": MODEL,
            "revision": REVISION,
            "dimensions": 384,
            "pooling": "normalized-token-weighted",
            "reduction": opts
            | {
                "components": 5,
                "min_dist": 0.0,
                "display_components": 2,
                "display_min_dist": 0.15,
            },
            "hdbscan": cluster,
            "ngram": [1, 2],
            "stop_hash": digest(" ".join(STOP).encode()),
            "lock_hash": digest(Path(__file__).with_name("uv.lock").read_bytes()),
            "versions": {
                name: version(name)
                for name in [
                    "sentence-transformers",
                    "torch",
                    "bertopic",
                    "hdbscan",
                    "umap-learn",
                    "scikit-learn",
                ]
            },
        },
    }


if __name__ == "__main__":
    documents = json.loads(sys.stdin.buffer.read())
    if len(documents) < 15:
        raise ValueError("insufficient_data")
    output = discover(documents, embed(documents))
    sys.stdout.buffer.write(json.dumps(output, allow_nan=False).encode())
