import unittest

from evolution import aggregate, build_windows


class EvolutionTest(unittest.TestCase):
    def test_excludes_gaps_and_overlaps(self):
        rows = build_windows(
            [
                {
                    "meeting_id": "a",
                    "meeting_at": "2026-02-01T01:00:00+07:00",
                    "revision_id": "r",
                    "segment_id": str(i),
                    "text": "kata " * 40,
                    "start_ms": start,
                    "end_ms": start + 3000,
                }
                for i, start in enumerate([0, 2000, 10000])
            ]
        )
        self.assertEqual([r["duration_ms"] for r in rows], [3000, 2000, 3000])
        self.assertEqual(rows[0]["month"], "2026-01")

    def test_noise_in_denominator_and_null_gap(self):
        rows = [
            {"month": "2025-12", "duration_ms": 3000},
            {"month": "2025-12", "duration_ms": 2000},
            {"month": "2026-02", "duration_ms": 1000},
        ]
        output = aggregate(
            rows,
            {
                "manifest": {"dimensions": 384},
                "metrics": {"noise": 2},
                "state": "unreliable",
                "groups": [
                    {"count": 1, "terms": ["test"], "representatives": [0], "label": 0}
                ],
                "assignments": [{"label": 0}, {"label": -1}, {"label": -1}],
            },
        )
        a, b, c = output["buckets"]
        self.assertFalse(output["reliable"])
        self.assertEqual(a["total"], 5000)
        self.assertEqual(a["ms"][-1], 2000)
        self.assertIsNone(b["total"])
        self.assertEqual(b["month"], "2026-01")
        self.assertEqual(c["ms"], {-1: 1000})
