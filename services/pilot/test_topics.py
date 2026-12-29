import unittest

from topics import validate
from windows_text import MINIMUM, windows


class TopicTests(unittest.TestCase):
    def test_short(self):
        self.assertLess(
            len(
                windows(
                    [
                        {
                            "text": "1 2 3 4 5 6 7",
                            "start_ms": 0,
                            "end_ms": 4000,
                            "segment_id": "a",
                        }
                    ]
                )
            ),
            MINIMUM,
        )

    def test_boundaries(self):
        source = [
            {
                "segment_id": str(i),
                "start_ms": i * 3000,
                "end_ms": (i + 1) * 3000,
                "text": "tidak setuju rencana ini",
            }
            for i in range(151)
        ]
        chunks = windows(source)
        self.assertEqual(len(chunks), 15)
        self.assertEqual(
            [sid for w in chunks for sid in w["segment_ids"]],
            [s["segment_id"] for s in source],
        )
        self.assertEqual(chunks[-1]["end_ms"], 453000)

    def test_noise_has_no_display_map(self):
        result = {
            "groups": [],
            "metrics": {"noise": 15},
            "state": "unreliable",
            "manifest": {"dimensions": 384},
            "assignments": [{"label": -1, "xy": None} for _ in range(15)],
        }
        validate(result, 15)
        result["state"] = "ok"
        with self.assertRaises(ValueError):
            validate(result, 15)

    def test_reject_unrelated_source(self):
        result = {
            "groups": [
                {"label": 0, "count": 1, "representatives": [1], "terms": ["contoh"]}
            ],
            "metrics": {"noise": 1},
            "state": "unreliable",
            "manifest": {"dimensions": 384},
            "assignments": [{"label": 0}, {"label": -1}],
        }
        with self.assertRaises(ValueError):
            validate(result, 2)
