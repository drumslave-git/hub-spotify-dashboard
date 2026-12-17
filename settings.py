"""The dashboard's settings that can be changed while it runs.

Each starts as the value from the environment (.env, see docker-compose.yml)
or its built-in default. The settings page (/settings in a browser) changes
them: a changed setting is kept in the data folder and wins from then on.
Setting it back to its starting value drops the kept one, so it follows .env
again.

What the service needs before it can start at all (the Hub's address, the
dashboard's own address, the Spotify and Cast app IDs) stays in .env.
"""
from __future__ import annotations

import json
import os
import re
import threading
import zoneinfo
from pathlib import Path

CLOCK_TIME = re.compile(r"([01]\d|2[0-3]):[0-5]\d")
ZONE_SHAPE = re.compile(r"[A-Za-z_]+(/[A-Za-z0-9_+\-]+){0,2}")


def flag(value) -> bool:
    if not isinstance(value, bool):
        raise ValueError("must be on or off")
    return value


def clock_time(value) -> str:
    if not isinstance(value, str) or not CLOCK_TIME.fullmatch(value.strip()):
        raise ValueError("must be a time like 23:00")
    return value.strip()


def text(longest: int):
    def check(value) -> str:
        if not isinstance(value, str):
            raise ValueError("must be text")
        value = " ".join(value.split())   # no line breaks, no doubled spaces
        if not value:
            raise ValueError("must not be empty")
        if len(value) > longest:
            raise ValueError(f"must be at most {longest} characters")
        return value
    return check


def number(lowest: float, highest: float):
    def check(value) -> float:
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise ValueError("must be a number")
        if not lowest <= value <= highest:   # also turns away NaN
            raise ValueError(f"must be between {lowest:g} and {highest:g}")
        return float(value)
    return check


def timezone(value) -> str:
    if not isinstance(value, str) or not ZONE_SHAPE.fullmatch(value.strip()):
        raise ValueError("must be a timezone like Europe/London")
    value = value.strip()
    # Where the system has no list of timezones (Windows without tzdata),
    # the shape is all that can be checked.
    known = zoneinfo.available_timezones()
    if known and value not in known:
        raise ValueError("is not a timezone this server knows (try one like Europe/London)")
    return value


# Every setting and what its value must be.
CHECKS = {
    "hour12": flag,                       # the clock in 12-hour form
    "timezone": timezone,
    "night_on": flag,                     # a dim clock only, between the hours below
    "night_from": clock_time,
    "night_to": clock_time,
    "weather_name": text(60),             # the place as shown on screen
    "weather_latitude": number(-90, 90),
    "weather_longitude": number(-180, 180),
    "visualizer": flag,                   # the music made visible while it plays
    "motion": flag,                       # the sky and the weather icon move
    "player_name": text(40),              # the dashboard's player as Spotify lists it
    "voice_takeover": flag,               # music started on the Hub by voice moves into the dashboard
    "sound_opus": flag,                   # the music goes to the Hub as Opus, not as plain samples
}


class Settings:
    def __init__(self, starting: dict, path: Path | None = None) -> None:
        missing = CHECKS.keys() - starting.keys()
        if missing:
            raise ValueError(f"no starting value for {sorted(missing)}")
        self.starting = {name: starting[name] for name in CHECKS}
        self.path = path
        self.store_error = ""
        # Counts the changes since the service started: the page on the Hub
        # asks for the settings again when it sees this move.
        self.revision = 0
        self._lock = threading.Lock()
        self._changed: dict = {}
        if path:
            try:
                kept = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                kept = {}   # none kept yet, or unreadable: the starting values apply
            for name, value in (kept.items() if isinstance(kept, dict) else ()):
                try:
                    self._changed[name] = CHECKS[name](value)
                except (KeyError, ValueError):
                    pass    # a setting that no longer exists, or a value no longer allowed
            self._drop_unchanged(self._changed)

    def _drop_unchanged(self, changed: dict) -> None:
        for name in [n for n, value in changed.items() if value == self.starting[n]]:
            del changed[name]

    def value(self, name: str):
        with self._lock:
            return self._changed.get(name, self.starting[name])

    def values(self) -> dict:
        with self._lock:
            return {**self.starting, **self._changed}

    def describe(self) -> dict:
        """Every setting with its value now, the value it started with, and
        whether it was changed from that."""
        with self._lock:
            return {
                name: {
                    "value": self._changed.get(name, start),
                    "starting": start,
                    "changed": name in self._changed,
                }
                for name, start in self.starting.items()
            }

    def change(self, changes) -> tuple[dict[str, str], set[str]]:
        """Set the given settings; null puts one back to its starting value.

        Either all of it is applied or none. Returns what is wrong, by
        setting ("" for the request as a whole), and the names of the
        settings whose value is now another."""
        if not isinstance(changes, dict):
            return {"": "send the settings as a JSON object"}, set()
        faults: dict[str, str] = {}
        with self._lock:
            changed = dict(self._changed)
            for name, value in changes.items():
                if name not in CHECKS:
                    faults[str(name)] = "is not a setting"
                elif value is None:
                    changed.pop(name, None)
                else:
                    try:
                        changed[name] = CHECKS[name](value)
                    except ValueError as err:
                        faults[name] = str(err)
            after = {**self.starting, **changed}
            if not faults and after["night_on"] and after["night_from"] == after["night_to"]:
                faults["night_to"] = "must differ from the hour the night starts"
            if faults:
                return faults, set()
            before = {**self.starting, **self._changed}
            moved = {name for name in CHECKS if before[name] != after[name]}
            self._drop_unchanged(changed)
            self._changed = changed
            if moved:
                self.revision += 1
            self._save(changed)
        return {}, moved

    def _save(self, changed: dict) -> None:
        if not self.path:
            return
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            fresh = self.path.with_suffix(".new")
            fresh.write_text(json.dumps(changed, sort_keys=True, indent=1), encoding="utf-8")
            os.replace(fresh, self.path)
            self.store_error = ""
        except OSError as err:
            # Still applied; only lost at the next restart.
            self.store_error = str(err)


def places_found(reply: dict) -> list[dict]:
    """Open-Meteo's answer to a search for a town, as the settings page lists it."""
    found = []
    for result in reply.get("results") or []:
        try:
            found.append({
                "name": str(result["name"]),
                # "Bavaria, Germany": tells one Berlin from another.
                "region": ", ".join(
                    str(result[part]) for part in ("admin1", "country")
                    if result.get(part) and result[part] != result["name"]
                ),
                "latitude": round(float(result["latitude"]), 4),
                "longitude": round(float(result["longitude"]), 4),
                "timezone": str(result.get("timezone") or ""),
            })
        except (KeyError, TypeError, ValueError):
            continue    # a result without a name or a position is no use
    return found
