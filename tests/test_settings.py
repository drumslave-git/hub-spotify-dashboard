"""The settings that the settings page changes while the service runs."""
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import settings as mod  # noqa: E402
from settings import Settings, places_found  # noqa: E402

STARTING = {
    "hour12": False,
    "timezone": "Europe/London",
    "night_on": True,
    "night_from": "23:00",
    "night_to": "07:00",
    "weather_name": "London",
    "weather_latitude": 51.5074,
    "weather_longitude": -0.1278,
    "visualizer": True,
    "motion": True,
    "player_name": "Dashboard",
    "voice_takeover": True,
    "sound_opus": True,
}


class SettingsTests(unittest.TestCase):
    def setUp(self):
        # The same on every system, with or without a list of timezones.
        zones = mock.patch.object(mod.zoneinfo, "available_timezones",
                                  return_value={"Europe/London", "Europe/Kyiv", "UTC"})
        zones.start()
        self.addCleanup(zones.stop)

    def test_every_setting_needs_a_starting_value(self):
        with self.assertRaisesRegex(ValueError, "player_name"):
            Settings({name: value for name, value in STARTING.items() if name != "player_name"})

    def test_settings_start_as_given(self):
        settings = Settings(STARTING)
        self.assertEqual(settings.values(), STARTING)
        self.assertEqual(settings.describe()["night_from"],
                         {"value": "23:00", "starting": "23:00", "changed": False})
        self.assertEqual(settings.revision, 0)

    def test_a_change_wins_over_the_starting_value(self):
        settings = Settings(STARTING)
        faults, moved = settings.change({"hour12": True, "weather_name": "  Dnipro \n", "weather_latitude": 48})
        self.assertEqual(faults, {})
        self.assertEqual(moved, {"hour12", "weather_name", "weather_latitude"})
        self.assertIs(settings.value("hour12"), True)
        self.assertEqual(settings.value("weather_name"), "Dnipro")
        self.assertEqual(settings.value("weather_latitude"), 48.0)
        self.assertEqual(settings.describe()["weather_name"],
                         {"value": "Dnipro", "starting": "London", "changed": True})
        self.assertEqual(settings.revision, 1)

    def test_null_puts_a_setting_back(self):
        settings = Settings(STARTING)
        settings.change({"timezone": "Europe/Kyiv"})
        faults, moved = settings.change({"timezone": None})
        self.assertEqual((faults, moved), ({}, {"timezone"}))
        self.assertEqual(settings.describe()["timezone"],
                         {"value": "Europe/London", "starting": "Europe/London", "changed": False})

    def test_setting_the_starting_value_is_no_change(self):
        settings = Settings(STARTING)
        settings.change({"motion": False})
        faults, moved = settings.change({"motion": True, "visualizer": True})
        self.assertEqual((faults, moved), ({}, {"motion"}))
        self.assertFalse(settings.describe()["motion"]["changed"])
        self.assertEqual(settings.revision, 2)
        settings.change({"visualizer": True})   # nothing moves: the page need not ask again
        self.assertEqual(settings.revision, 2)

    def test_a_bad_value_is_named_and_nothing_is_applied(self):
        settings = Settings(STARTING)
        for name, bad in (("hour12", "yes"), ("hour12", 1), ("timezone", "Mars/Olympus"), ("timezone", "not a zone"),
                          ("night_from", "25:00"), ("night_to", "7:00"), ("night_to", 7),
                          ("weather_name", ""), ("weather_name", "x" * 61), ("weather_name", 5),
                          ("weather_latitude", 91), ("weather_latitude", "48"), ("weather_latitude", True),
                          ("weather_latitude", float("nan")), ("weather_longitude", -181),
                          ("player_name", "   "), ("player_name", "x" * 41), ("no_such_setting", 1)):
            with self.subTest(name=name, bad=bad):
                faults, moved = settings.change({name: bad, "motion": False})
                self.assertEqual(list(faults), [name])
                self.assertEqual(moved, set())
                self.assertEqual(settings.values(), STARTING)
        self.assertEqual(settings.change(["hour12"])[0], {"": "send the settings as a JSON object"})

    def test_the_night_needs_two_different_hours(self):
        settings = Settings(STARTING)
        self.assertEqual(list(settings.change({"night_to": "23:00"})[0]), ["night_to"])
        # Switched off, the hours do not matter.
        self.assertEqual(settings.change({"night_on": False, "night_to": "23:00"})[0], {})
        self.assertEqual(list(settings.change({"night_on": True})[0]), ["night_to"])

    def test_a_timezone_is_checked_by_shape_where_the_system_knows_none(self):
        with mock.patch.object(mod.zoneinfo, "available_timezones", return_value=set()):
            settings = Settings(STARTING)
            self.assertEqual(settings.change({"timezone": "America/Argentina/Buenos_Aires"})[0], {})
            self.assertEqual(list(settings.change({"timezone": "Europe/"})[0]), ["timezone"])

    def test_changes_survive_a_restart_and_follow_new_starting_values(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "data" / "settings.json"   # the folder is made when needed
            first = Settings(STARTING, path)
            first.change({"hour12": True, "weather_name": "Dnipro"})
            first.change({"hour12": None})
            self.assertEqual(first.store_error, "")
            self.assertEqual(json.loads(path.read_text(encoding="utf-8")), {"weather_name": "Dnipro"})

            again = Settings(STARTING, path)
            self.assertEqual(again.value("weather_name"), "Dnipro")
            self.assertIs(again.value("hour12"), False)
            # .env now says the same as the kept change: nothing is changed any more.
            moved = Settings({**STARTING, "weather_name": "Dnipro"}, path)
            self.assertFalse(moved.describe()["weather_name"]["changed"])

    def test_a_kept_file_with_rubbish_in_it(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "settings.json"
            path.write_text("{not json", encoding="utf-8")
            self.assertEqual(Settings(STARTING, path).values(), STARTING)
            path.write_text('{"hour12": true, "gone_setting": 1, "night_from": "late"}', encoding="utf-8")
            self.assertEqual(Settings(STARTING, path).values(), {**STARTING, "hour12": True})
            path.write_text('["hour12"]', encoding="utf-8")
            self.assertEqual(Settings(STARTING, path).values(), STARTING)

    def test_a_folder_that_cannot_be_written_still_applies_the_change(self):
        with tempfile.TemporaryDirectory() as folder:
            blocker = Path(folder) / "data"
            blocker.write_text("a file where the folder should be", encoding="utf-8")
            settings = Settings(STARTING, blocker / "settings.json")
            self.assertEqual(settings.change({"motion": False})[0], {})
            self.assertIs(settings.value("motion"), False)
            self.assertNotEqual(settings.store_error, "")


class PlacesTests(unittest.TestCase):
    def test_towns_are_listed_with_what_tells_them_apart(self):
        reply = {"results": [
            {"name": "Berlin", "admin1": "State of Berlin", "country": "Germany",
             "latitude": 52.52437, "longitude": 13.41053, "timezone": "Europe/Berlin"},
            {"name": "Berlin", "admin1": "New Hampshire", "country": "United States",
             "latitude": 44.46867, "longitude": -71.18508, "timezone": "America/New_York"},
            {"name": "Singapore", "admin1": "Singapore", "country": "Singapore", "latitude": 1.28967, "longitude": 103.85007},
            {"name": "Nowhere"},
        ]}
        self.assertEqual(places_found(reply), [
            {"name": "Berlin", "region": "State of Berlin, Germany", "latitude": 52.5244, "longitude": 13.4105,
             "timezone": "Europe/Berlin"},
            {"name": "Berlin", "region": "New Hampshire, United States", "latitude": 44.4687, "longitude": -71.1851,
             "timezone": "America/New_York"},
            {"name": "Singapore", "region": "", "latitude": 1.2897, "longitude": 103.8501, "timezone": ""},
        ])

    def test_nothing_found(self):
        self.assertEqual(places_found({"generationtime_ms": 0.1}), [])


if __name__ == "__main__":
    unittest.main()
