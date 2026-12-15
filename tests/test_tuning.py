"""The settings the page takes from the server for trying things out."""
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from tuning import Tuning  # noqa: E402


class TuningTests(unittest.TestCase):
    def test_nothing_is_set_at_first(self):
        self.assertEqual(Tuning().values(), {})

    def test_settings_are_set_changed_and_cleared(self):
        tuning = Tuning()
        self.assertIsNone(tuning.change({"visualizer": "off", "lead": 400}))
        self.assertIsNone(tuning.change({"lead": 800, "piece": 0.5}))
        self.assertEqual(tuning.values(), {"lead": 800, "piece": 0.5, "visualizer": "off"})
        self.assertIsNone(tuning.change({"visualizer": None, "never_set": None}))
        self.assertEqual(tuning.values(), {"lead": 800, "piece": 0.5})

    def test_names_come_in_the_same_order_however_they_were_set(self):
        one, two = Tuning(), Tuning()
        one.change({"b": 1, "a": 2})
        two.change({"a": 2})
        two.change({"b": 1})
        self.assertEqual(json.dumps(one.values()), json.dumps(two.values()))

    def test_a_bad_request_changes_nothing(self):
        tuning = Tuning()
        tuning.change({"lead": 400})
        for bad in (["lead"], "lead", {"Lead": 1}, {"lead ms": 1}, {"": 1}, {"lead": True},
                    {"lead": [1]}, {"lead": {"ms": 1}}, {"lead": "x" * 65},
                    {"piece": 100, "9lives": 1}):
            with self.subTest(bad=bad):
                self.assertIsInstance(tuning.change(bad), str)
                self.assertEqual(tuning.values(), {"lead": 400})

    def test_only_so_many_settings_at_once(self):
        tuning = Tuning()
        self.assertIsNone(tuning.change({f"s{i}": i for i in range(Tuning.MOST)}))
        self.assertIsInstance(tuning.change({"one_more": 1}), str)
        self.assertIsNone(tuning.change({"s0": None, "one_more": 1}))

    def test_settings_survive_a_restart(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "data" / "tuning.json"   # the folder is made when needed
            first = Tuning(path)
            first.change({"sound": "element", "lead": 400})
            first.change({"lead": None})
            self.assertEqual(first.store_error, "")
            self.assertEqual(Tuning(path).values(), {"sound": "element"})

    def test_an_unreadable_file_means_the_defaults(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "tuning.json"
            path.write_text("{not json", encoding="utf-8")
            self.assertEqual(Tuning(path).values(), {})
            path.write_text('{"lead": 400, "Bad Name": 1, "flag": true}', encoding="utf-8")
            self.assertEqual(Tuning(path).values(), {"lead": 400})

    def test_a_folder_that_cannot_be_written_still_applies_the_setting(self):
        with tempfile.TemporaryDirectory() as folder:
            blocker = Path(folder) / "data"
            blocker.write_text("a file where the folder should be", encoding="utf-8")
            tuning = Tuning(blocker / "tuning.json")
            self.assertIsNone(tuning.change({"lead": 400}))
            self.assertEqual(tuning.values(), {"lead": 400})
            self.assertNotEqual(tuning.store_error, "")


if __name__ == "__main__":
    unittest.main()
