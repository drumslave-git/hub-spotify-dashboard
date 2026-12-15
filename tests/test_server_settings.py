"""How the server takes up the settings page's changes, and what it reports there."""
import importlib.util
import os
import sys
import tempfile
import threading
import unittest
import urllib.request
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))


@unittest.skipUnless(importlib.util.find_spec("pychromecast"), "pychromecast is not installed")
class ServerSettingsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with mock.patch.dict(os.environ, {"HUB_HOST": "192.0.2.10", "PUBLIC_URL": "https://hub.example.com/"}):
            import server
        cls.server = server

    def setUp(self):
        server = self.server
        self.config = {
            "hub_host": "192.0.2.10", "public_url": "https://hub.example.com/", "cast_app_id": "",
            "timezone": "Europe/London", "hour12": False, "night": {"from": "23:00", "to": "07:00"},
            "weather": {"name": "London", "latitude": 51.5, "longitude": -0.13},
            "spotify": {"player_name": "Dashboard"}, "voice_takeover": True,
        }
        # Nothing is kept on disk, and the real settings stay as they are.
        self.settings = server.Settings(server.starting_settings(self.config))
        self.weather, self.local, self.keeper = mock.Mock(), mock.Mock(), server.Keeper()
        for name, stand_in in (("CONFIG", self.config), ("settings", self.settings), ("weather", self.weather),
                               ("local", self.local), ("keeper", self.keeper)):
            patch = mock.patch.object(server, name, stand_in)
            patch.start()
            self.addCleanup(patch.stop)
        server.settings_into(self.config, self.settings.values())

    def test_settings_start_as_the_environment_says(self):
        start = self.server.starting_settings(self.config)
        self.assertEqual((start["timezone"], start["weather_name"], start["player_name"]),
                         ("Europe/London", "London", "Dashboard"))
        self.assertEqual((start["night_on"], start["night_from"], start["night_to"]), (True, "23:00", "07:00"))
        self.assertTrue(start["visualizer"] and start["motion"])

    def test_night_switched_off_in_the_environment(self):
        start = self.server.starting_settings({**self.config, "night": {"from": "", "to": ""}})
        self.assertEqual((start["night_on"], start["night_from"], start["night_to"]), (False, "23:00", "07:00"))

    def test_a_change_reaches_what_the_service_reads(self):
        self.assertEqual(self.server.change_settings({"hour12": True, "night_on": False, "motion": False,
                                                      "voice_takeover": False}), {})
        self.assertIs(self.config["hour12"], True)
        self.assertEqual(self.config["night"], {"from": "", "to": ""})
        self.assertEqual(self.config["look"], {"visualizer": True, "motion": False})
        self.assertIs(self.config["voice_takeover"], False)
        self.weather.forget.assert_not_called()
        self.local.rename.assert_not_called()
        self.assertIn("settings changed: hour12, motion, night_on, voice_takeover", self.keeper.events[-1])

    def test_a_new_place_fetches_the_weather_afresh(self):
        self.server.change_settings({"weather_name": "Dnipro", "weather_latitude": 48.46, "weather_longitude": 35.05})
        self.assertEqual(self.config["weather"], {"name": "Dnipro", "latitude": 48.46, "longitude": 35.05})
        self.weather.forget.assert_called_once()

    def test_a_new_name_goes_to_the_player(self):
        self.server.change_settings({"player_name": "Kitchen"})
        self.local.rename.assert_called_once_with("Kitchen")

    def test_a_fault_changes_nothing(self):
        faults = self.server.change_settings({"night_from": "late", "hour12": True})
        self.assertEqual(list(faults), ["night_from"])
        self.assertIs(self.config["hour12"], False)
        self.assertEqual(self.keeper.events, [])

    def test_the_same_values_again_are_no_change(self):
        self.assertEqual(self.server.change_settings({"hour12": False}), {})
        self.assertEqual(self.keeper.events, [])
        self.assertEqual(self.settings.revision, 0)

    def test_the_page_opens_with_and_without_a_slash_at_the_end(self):
        # Its files are named relative to /settings: served under /settings/
        # as well, it would find none of them and stay blank.
        with tempfile.TemporaryDirectory() as folder:
            (Path(folder) / "settings.html").write_text("the settings page", encoding="utf-8")
            httpd = self.server.Server(("127.0.0.1", 0), self.server.Handler)
            threading.Thread(target=httpd.serve_forever, daemon=True).start()
            try:
                with mock.patch.object(self.server, "WEB", Path(folder)):
                    for path in ("/settings", "/settings/"):
                        address = f"http://127.0.0.1:{httpd.server_port}"
                        with urllib.request.urlopen(address + path, timeout=5) as reply:
                            self.assertEqual(reply.url, address + "/settings")
                            self.assertEqual(reply.read(), b"the settings page")
            finally:
                httpd.shutdown()
                httpd.server_close()

    def test_casting_again_depends_on_what_the_hub_is_doing(self):
        keeper = self.keeper
        for state, will in (("disabled", False), ("starting", False), ("error", False), ("other-app", False),
                            ("showing", True), ("idle", True), ("stale", True)):
            with self.subTest(state=state):
                keeper.state, keeper._cast_asked, keeper.app_name = state, False, "YouTube"
                ok, message = keeper.cast_again()
                self.assertEqual((ok, keeper._cast_asked), (will, will))
                self.assertTrue(message)
        keeper.state = "other-app"
        self.assertIn("YouTube", keeper.cast_again()[1])

    def test_status_before_the_hub_has_reported(self):
        self.local.debug.return_value = {"state": "off", "listeners": 0}
        with mock.patch.object(self.server.spotify, "state", return_value={"configured": True, "connected": False}):
            status = self.server.status()
        self.assertEqual(status["version"], self.server.VERSION)
        self.assertEqual(status["hub"]["beat_age"], None)
        self.assertIsNone(status["sound"])
        self.assertEqual(status["spotify"]["connected"], False)
        self.assertEqual(status["fixed"]["hub_host"], "192.0.2.10")

    def test_status_carries_the_pages_report(self):
        self.local.debug.return_value = {"state": "ready", "listeners": 1}
        self.keeper.state = "showing"
        self.keeper.page_beat({"up": 600, "visible": "visible",
                               "audio": {"mode": "webaudio", "state": "running", "underruns": 3, "kb": 12345}})
        self.keeper.note("x" * 500)
        with mock.patch.object(self.server.spotify, "state", return_value={"connected": True, "title": "Song"}):
            status = self.server.status()
        self.assertEqual((status["hub"]["state"], status["hub"]["page_up"], status["hub"]["beat_age"]), ("showing", 600, 0))
        self.assertEqual((status["sound"]["state"], status["sound"]["underruns"]), ("running", 3))
        self.assertNotIn("kb", status["sound"])
        self.assertEqual(status["spotify"]["title"], "Song")
        self.assertEqual(len(status["events"][-1]), 200)


if __name__ == "__main__":
    unittest.main()
