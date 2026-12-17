"""The keeper's note when the page stops reporting."""
import importlib.util
import os
import sys
import time
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))


@unittest.skipUnless(importlib.util.find_spec("pychromecast"), "pychromecast is not installed")
class BeatSummaryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with mock.patch.dict(os.environ, {"HUB_HOST": "192.0.2.10", "PUBLIC_URL": "https://hub.example.com/"}):
            import server
        cls.server = server

    def test_version_comes_from_the_version_file(self):
        expected = (Path(__file__).resolve().parent.parent / "VERSION").read_text(encoding="utf-8").strip()
        self.assertEqual(self.server.VERSION, expected)

    def test_no_beat_yet(self):
        self.assertEqual(self.server.Keeper().beat_summary(), "none")

    def test_summary_carries_the_page_side_report(self):
        keeper = self.server.Keeper()
        keeper.last_beat = time.time() - 80
        keeper.beat = {
            "up": 1405,
            "sent": {"ok": 93, "failed": 2, "error": "Failed to fetch"},
            "timers": {"maxGap": 0, "gaps": 0},
            "mem": "12/1024 MB",
        }
        text = keeper.beat_summary()
        self.assertIn("80s ago", text)
        self.assertIn("page up 1405s", text)
        self.assertIn('"failed":2', text)
        self.assertIn('timers {"maxGap":0,"gaps":0}', text)
        self.assertIn('mem "12/1024 MB"', text)

    def test_older_page_without_the_new_fields(self):
        keeper = self.server.Keeper()
        keeper.last_beat = time.time()
        keeper.beat = {"up": 30}
        self.assertEqual(keeper.beat_summary(), "0s ago, page up 30s")

    def test_unreachable_cast_controls_are_named(self):
        keeper = self.server.Keeper()
        keeper._failed(TimeoutError("timed out"))
        self.assertEqual(keeper.state, "error")
        self.assertIn("cannot reach the Hub's Cast controls at 192.0.2.10:8009", keeper.events[-1])
        first = keeper.error_since
        keeper._connected = True
        keeper._failed(OSError("reset"))
        self.assertIn("lost the Hub's Cast controls", keeper.events[-1])
        self.assertEqual(keeper.error_since, first)   # since the first failure, not the latest

    def test_page_alive_while_it_reports(self):
        keeper = self.server.Keeper()
        now = time.time()
        self.assertFalse(keeper.page_alive(now))
        keeper.page_beat({"up": 10})
        self.assertTrue(keeper.page_alive(now))
        self.assertFalse(keeper.page_alive(now + keeper.BEAT_TIMEOUT + 1))

    def test_cast_again_says_what_is_missing(self):
        keeper = self.server.Keeper()
        keeper.state = "error"
        done, message = keeper.cast_again()
        self.assertFalse(done)
        self.assertIn("Cast controls", message)

    def test_covered_page_is_recast_after_the_grace(self):
        keeper = self.server.Keeper()
        keeper.page_beat({"visible": "hidden"})
        now = time.time()
        self.assertFalse(keeper.covered_too_long(now + 5))
        keeper.last_beat = now + keeper.HIDDEN_GRACE   # still beating while covered
        self.assertTrue(keeper.covered_too_long(now + keeper.HIDDEN_GRACE + 1))

    def test_visible_beat_clears_the_cover(self):
        keeper = self.server.Keeper()
        keeper.page_beat({"visible": "hidden"})
        keeper.page_beat({"visible": "visible"})
        self.assertIsNone(keeper.hidden_since)
        self.assertFalse(keeper.covered_too_long(time.time() + 600))

    def test_reports_on_the_sound_are_kept_beat_by_beat(self):
        keeper = self.server.Keeper()
        keeper.page_beat({"up": 10, "audio": {"mode": "off"}})        # no sound on this page
        keeper.page_beat({"up": 20})                                   # an older page
        keeper.page_beat({"up": 30, "player": "playing:Dashboard", "event": "audio:running",
                          "audio": {"mode": "webaudio", "underruns": 2}, "load": {"long": {"tasks": 1}}})
        self.assertEqual(len(keeper.sound_log), 1)
        entry = keeper.sound_log[0]
        self.assertEqual((entry["up"], entry["event"], entry["player"]), (30, "audio:running", "playing:Dashboard"))
        self.assertEqual(entry["audio"]["underruns"], 2)
        self.assertEqual(entry["load"], {"long": {"tasks": 1}})
        self.assertRegex(entry["time"], r"^\d\d:\d\d:\d\d$")

    def test_only_the_latest_reports_on_the_sound_are_kept(self):
        keeper = self.server.Keeper()
        for up in range(keeper.SOUND_LOG + 5):
            keeper.page_beat({"up": up, "audio": {"mode": "webaudio"}})
        self.assertEqual(len(keeper.sound_log), keeper.SOUND_LOG)
        self.assertEqual(keeper.sound_log[-1]["up"], keeper.SOUND_LOG + 4)

    def test_connection_that_never_got_through_is_ended(self):
        # Left alone, its thread tries to reach the Hub for ever and keeps
        # its sockets: one more at every attempt while the Hub is away.
        cast = mock.Mock()
        cast.wait.side_effect = RuntimeError("no answer from the Hub")
        with mock.patch.object(self.server.pychromecast, "get_chromecast_from_host", return_value=cast):
            with self.assertRaisesRegex(RuntimeError, "no answer"):
                self.server.Keeper()._session()
        cast.disconnect.assert_called_once()

    def test_slow_end_of_a_connection_does_not_hide_why_it_failed(self):
        cast = mock.Mock()
        cast.wait.side_effect = RuntimeError("no answer from the Hub")
        cast.disconnect.side_effect = TimeoutError("join", 5)
        with mock.patch.object(self.server.pychromecast, "get_chromecast_from_host", return_value=cast):
            with self.assertRaisesRegex(RuntimeError, "no answer"):
                self.server.Keeper()._session()

    def test_hidden_page_that_stopped_beating_is_left_to_the_stale_check(self):
        keeper = self.server.Keeper()
        keeper.page_beat({"visible": "hidden"})
        self.assertFalse(keeper.covered_too_long(time.time() + keeper.BEAT_TIMEOUT + 1))


if __name__ == "__main__":
    unittest.main()
