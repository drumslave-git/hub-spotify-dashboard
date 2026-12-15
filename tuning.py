"""Settings for trying things out on the Hub itself.

Some faults show only on the device (sound that stutters there and nowhere
else), and no debugger reaches the page on it. So the page takes a few of its
settings from here. They are set with one request, reach the running page
within seconds (it loads afresh to apply them), and are kept across restarts,
so a setting that turns out right stays until it is made the default.

    curl -X POST https://<server>/api/tuning -d '{"lead": 800}'
    curl -X POST https://<server>/api/tuning -d '{"lead": null}'    back to the default
    curl https://<server>/api/tuning                                what is set now

What each setting does is with the page code that reads it
(web/src/lib/tuning.ts). A name the page does not know changes nothing.
These are for finding a fault; what the household sets for good is on the
settings page (settings.py).
"""
from __future__ import annotations

import json
import os
import re
import threading
from pathlib import Path


class Tuning:
    MOST = 16                                   # settings at once
    NAME = re.compile(r"[a-z][a-z0-9_]{0,31}")
    LONGEST_TEXT = 64

    def __init__(self, path: Path | None = None) -> None:
        self.path = path
        self.store_error = ""
        self._lock = threading.Lock()
        self._values: dict[str, str | int | float] = {}
        if path:
            try:
                kept = json.loads(path.read_text(encoding="utf-8"))
                if isinstance(kept, dict):
                    self._values = {
                        name: value for name, value in kept.items() if self._fault(name, value) is None
                    }
            except (OSError, ValueError):
                pass   # none kept yet, or unreadable: the defaults apply

    def values(self) -> dict:
        """What is set, names in order, so the same settings always read the same."""
        with self._lock:
            return dict(sorted(self._values.items()))

    def _fault(self, name, value) -> str | None:
        if not isinstance(name, str) or not self.NAME.fullmatch(name):
            return f"{name!r} is not a setting's name (lower-case letters, digits and _)"
        if isinstance(value, bool) or not isinstance(value, (str, int, float)):
            return f"{name} must be a text or a number (or null to clear it)"
        if isinstance(value, str) and len(value) > self.LONGEST_TEXT:
            return f"{name} is too long"
        return None

    def change(self, changes) -> str | None:
        """Set the given settings; a null value clears one. Either all of it
        is applied or none: returns what is wrong, or None when done."""
        if not isinstance(changes, dict):
            return "send the settings as a JSON object"
        with self._lock:
            values = dict(self._values)
            for name, value in changes.items():
                if value is None:
                    values.pop(name, None)
                    continue
                fault = self._fault(name, value)
                if fault:
                    return fault
                values[name] = value
            if len(values) > self.MOST:
                return f"at most {self.MOST} settings at once"
            self._values = values
            self._save(values)
        return None

    def _save(self, values: dict) -> None:
        if not self.path:
            return
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            fresh = self.path.with_suffix(".new")
            fresh.write_text(json.dumps(values, sort_keys=True), encoding="utf-8")
            os.replace(fresh, self.path)
            self.store_error = ""
        except OSError as err:
            # Still applied; only lost at the next restart.
            self.store_error = str(err)
