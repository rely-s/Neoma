import unittest

from eval_metrics import distance, score, summarize


class EvaluationTest(unittest.TestCase):
    def test_edits(self):
        self.assertEqual(distance("abc", "ac"), 1)
        self.assertEqual(distance("abc", "abbc"), 1)
        self.assertEqual(distance("abc", "adc"), 1)
        self.assertEqual(distance("", "abc"), 3)

    def test_negation(self):
        row = score("Tim TIDAK setuju.", "tim setuju!")
        self.assertEqual(row["word_errors"], 1)
        self.assertEqual(row["char_errors"], 5)
        self.assertEqual(score("", "..."), {"false_speech": False})
        self.assertTrue(score("", "ya")["false_speech"])

    def test_aggregate(self):
        times = {"duration_ms": 100, "elapsed_ms": 200}
        group = summarize([score("a b c", "a b c") | times, score("d", "") | times])
        self.assertEqual(group["wer"], 0.25)
        self.assertEqual(group["median_wer"], 0.5)
        self.assertEqual(group["cer"], 0.25)
        self.assertEqual(group["real_time_factor"], 2)
        with self.assertRaises(ValueError):
            summarize([])
