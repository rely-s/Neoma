"""Group reviewed problem excerpts in the original multilingual embedding space."""

import json
import sys

from discover import MODEL, REVISION, embed


def group(texts: list[str], meetings: list[int]) -> dict:
    import numpy as np
    from sklearn.cluster import AgglomerativeClustering

    vectors = embed(texts)
    scores = np.clip(vectors @ vectors.T, -1, 1)
    owners = np.asarray(meetings)
    left, right = np.where(np.triu(owners[:, None] != owners[None, :], 1))
    top = np.argsort(-scores[left, right], kind="stable")[:3]
    pairs = [
        {
            "left": int(left[i]),
            "right": int(right[i]),
            "score": float(scores[left[i], right[i]]),
        }
        for i in top
    ]
    labels = AgglomerativeClustering(
        n_clusters=None, metric="cosine", linkage="complete", distance_threshold=0.25
    ).fit_predict(vectors)
    return {
        "labels": labels.tolist(),
        "pairs": pairs,
        "model": MODEL,
        "revision": REVISION,
        "threshold": 0.75,
        "linkage": "complete",
    }


if __name__ == "__main__":
    print(json.dumps(group(**json.loads(sys.stdin.buffer.read())), allow_nan=False))
