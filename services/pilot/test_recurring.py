import unittest
from uuid import uuid4

from recurring import CUE, candidates, combine


class TestRecurring(unittest.TestCase):
    def setUp(self):
        self.workspace = str(uuid4())
        self.rows = [
            {"meeting_id": name, "segment_id": uuid4()} for name in ("a", "a", "b", "c")
        ]

    def test_single_meeting_repetition(self):
        self.assertEqual(candidates(self.workspace, self.rows, [0, 0, 1, 2]), [])

    def test_unique_count_manual_status_and_identity(self):
        (group,) = candidates(self.workspace, self.rows, [0, 0, 0, 1])
        self.assertEqual(group["meeting_ids"], ["a", "b"])
        self.assertEqual(len(group["evidence"]), 3)
        self.assertEqual(group["status"], "unknown")
        (again,) = candidates(self.workspace, list(reversed(self.rows)), [2, 1, 1, 1])
        self.assertEqual(again["id"], group["id"])
        (other,) = candidates(str(uuid4()), self.rows, [0, 0, 0, 1])
        self.assertNotEqual(other["id"], group["id"])

    def test_merge_preserves_sources_and_unique_meetings(self):
        rows = [
            r | {"meeting_at": "2026-01-01", "start_ms": i}
            for i, r in enumerate(self.rows)
        ]
        groups = candidates(self.workspace, rows, [0, 1, 0, 1])
        ids = [g["id"] for g in groups]
        groups[0]["status"] = "resolved"
        merged = combine(self.workspace, groups, ids)
        self.assertEqual(len(merged["evidence"]), 4)
        self.assertEqual(len(merged["meeting_ids"]), 3)
        self.assertEqual(merged["status"], "unknown")
        self.assertEqual(merged["id"], combine(self.workspace, groups, ids[::-1])["id"])
        self.assertEqual(groups[0]["status"], "resolved")
        for invalid in ([ids[0], ids[0]], [ids[0], uuid4()], []):
            with self.assertRaises(ValueError):
                combine(self.workspace, groups, invalid)

    def test_neutral_topic_and_cues(self):
        self.assertIsNone(CUE.search("Jadwal pembayaran bulan depan"))
        self.assertTrue(CUE.search("Pembayaran GAGAL"))
        self.assertTrue(CUE.search("Payment failed"))

    def test_bad_model_output(self):
        for labels in ([1], [-1, 0, 0, 0], [False, 0, 0, 0]):
            with self.assertRaises(ValueError):
                candidates(self.workspace, self.rows, labels)
