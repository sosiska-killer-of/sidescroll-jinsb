#!/usr/bin/env python3
"""Build repo.json, a jinsb source in one file: tweak.js once for each app in apps.json.

jinsb ties an app tweak to one bundle identifier, so every app needs a package of its own.
"""
import json
from pathlib import Path

VERSION = "1.4.1"
HERE = Path(__file__).resolve().parent
NOTES = [
    "Swipe: scroll, like a finger on the screen. Press: pause. Double tap or double press: like. Triple press: off and on. Press and hold 0.6 s: reverse the direction.",
    "Press, then hold the second press and drag: sensitivity.",
    'Needs Camera Control, jinsb 2.4.0 or later with "Stay without jinsb" on, and camera access for the app. Inject again after the app was closed.',
]
DEAD_ZONE = {"key": "deadZone", "title": "Dead zone: higher needs a longer swipe", "kind": "slider", "default": 8, "min": 0, "max": 25, "step": 1}
FRESH = {"key": "fresh", "title": "Ignore a finger that rests on the button", "kind": "switch", "default": True}
SPEED = {"key": "speed", "title": "Speed, in percent", "kind": "slider", "default": 100, "min": 25, "max": 250, "step": 5}
GLIDE = {"key": "glide", "title": "Glide after a flick, in percent", "kind": "slider", "default": 100, "min": 0, "max": 250, "step": 5}
PAGES = {"key": "pages", "title": "Turn whole pages instead of scrolling", "kind": "switch", "default": False}


def build() -> dict:
    script = (HERE / "tweak.js").read_text(encoding="utf-8")
    apps = json.loads((HERE / "apps.json").read_text(encoding="utf-8"))
    return {
        "name": "SideScroll",
        "description": "Scroll and turn pages in apps with Camera Control.",
        "packages": [
            {
                "id": f"com.sidescroll.{key}",
                "name": f"SideScroll for {name}",
                "version": VERSION,
                "author": "magnickolas (MIT), ported to jinsb",
                "section": "Apps",
                "app": bundle,
                "description": f"Scroll and turn pages in {name} with Camera Control.",
                "prefs": [DEAD_ZONE, FRESH, SPEED, GLIDE, PAGES] + [{"kind": "note", "title": text} for text in NOTES],
                "script": script,
            }
            for key, (name, bundle) in apps.items()
        ],
    }


if __name__ == "__main__":
    (HERE / "repo.json").write_text(json.dumps(build(), ensure_ascii=False, indent=1), encoding="utf-8")
    print("repo.json written")
