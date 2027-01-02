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

# Gravity is a SpringBoard tweak (no app bundle), unlike the SideScroll app tweaks above.
# Its script (gravity.js) is GPL-3.0, derived from Jamie's Gravity tweak; see LICENSE-GPL-3.0.txt.
GRAVITY_VERSION = "0.5.0"
GRAVITY_PREFS = [
    {"key": "shakeTrigger", "title": "Activate by shaking", "kind": "switch", "default": True},
    {"key": "shakeSens", "title": "Shake sensitivity", "kind": "slider", "default": 6, "min": 1, "max": 10, "step": 1},
    {"key": "tapTrigger", "title": "Also activate by two-finger double-tap", "kind": "switch", "default": False},
    {"key": "finger", "title": "Finger gravity: hold to pull the icons (pages do not scroll meanwhile)", "kind": "switch", "default": True},
    {"key": "tilt", "title": "Follow device tilt", "kind": "switch", "default": True},
    {"key": "widgets", "title": "Include widgets in the fall", "kind": "switch", "default": True},
    {"key": "bounce", "title": "Bounciness (%)", "kind": "slider", "default": 45, "min": 0, "max": 80, "step": 5},
    {"key": "strength", "title": "Gravity strength (%)", "kind": "slider", "default": 100, "min": 30, "max": 200, "step": 10},
    {"key": "limit", "title": "Time limit (seconds)", "kind": "slider", "default": 20, "min": 5, "max": 60, "step": 5},
    {"kind": "note", "title": "Shake the phone on the Home Screen to start, and again to send everything back (or wait for the time limit). Meanwhile tap an icon to open it, or hold a finger on the screen and move it to pull the icons along."},
]


ANICLOCK_VERSION = "0.2.0"
ANICLOCK_PREFS = [
    {"key": "style", "title": "Animation: rainbow, bounce or pulse", "kind": "slider", "default": 0, "min": 0, "max": 2, "step": 1},
    {"key": "scale", "title": "Size (%)", "kind": "slider", "default": 100, "min": 50, "max": 200, "step": 5},
    {"key": "yOffset", "title": "Vertical offset", "kind": "slider", "default": 0, "min": -120, "max": 120, "step": 5},
    {"key": "h24", "title": "24-hour time", "kind": "switch", "default": False},
    {"kind": "note", "title": "Replaces the Lock Screen clock with animated digits. No character art is bundled; supply your own licensed frames to change the look. The switch restores the stock clock. Hooks the Lock Screen — a bad hook can restart SpringBoard; if the clock breaks, toggle it off or respring."},
]


PINSHOT_VERSION = "0.2.2"
PINSHOT_PREFS = [
    {"key": "buttons", "title": "Screenshot buttons open PinShot", "kind": "switch", "default": True},
    {"key": "trigger", "title": "Open PinShot (flip it, or let a shortcut do that)", "kind": "switch", "default": False},
    {"kind": "note", "title": "Press the screenshot buttons and drag to crop; without a crop it is the whole screen. Draw, arrow, box and blur, then pin, copy, save, share, or Text to copy the words in the shot. Press the buttons again for an ordinary screenshot."},
    {"kind": "note", "title": "A pin stays above all apps until you close it or respring: drag it, pinch it, tap it for its menu. Pins are hidden while the phone is locked."},
    {"kind": "note", "title": 'For Back Tap or the Action button: a shortcut with "Change Tweak Setting" of jinsb, this tweak\'s "Open PinShot", Toggle. Needs jinsb 2.4.0 or later with "Stay without jinsb" on.'},
]


# The jelly wave of Mitsuha Forever; its authors' MIT notice is in LICENSE-Mitsuha.txt.
MITSUHA_VERSION = "0.1.1"
MITSUHA_PREFS = [
    {"key": "card", "title": "In the player on the Lock Screen", "kind": "switch", "default": True},
    {"key": "home", "title": "Behind the icons on the Home Screen", "kind": "switch", "default": True},
    {"key": "lock", "title": "Behind the whole Lock Screen", "kind": "switch", "default": False},
    {"key": "style", "title": "Style", "kind": "choice", "default": "Wave", "options": ["Wave", "Bars", "Line", "Dots", "Siri"]},
    {"key": "colours", "title": "Colours", "kind": "choice", "default": "Album", "options": ["Album", "Siri", "Custom"]},
    {"key": "hex", "title": "Custom colour, such as #00e5ff", "kind": "text", "default": "#00e5ff"},
    {"key": "alpha", "title": "Opacity (%)", "kind": "slider", "default": 60, "min": 10, "max": 100, "step": 5},
    {"key": "strength", "title": "Sensitivity (%)", "kind": "slider", "default": 100, "min": 25, "max": 400, "step": 5},
    {"key": "points", "title": "Number of points", "kind": "slider", "default": 8, "min": 4, "max": 24, "step": 1},
    {"key": "offset", "title": "Move the wave up or down", "kind": "slider", "default": 0, "min": -150, "max": 150, "step": 5},
    {"kind": "note", "title": "Works with whatever plays on the phone itself, such as Music and Spotify. Sound that is sent to another device over AirPlay cannot be heard."},
    {"kind": "note", "title": 'Needs jinsb 2.4.0 or later with "Stay without jinsb" on.'},
]


def mitsuha_package() -> dict:
    return {
        "id": "com.sidescroll.mitsuha",
        "name": "Mitsuha",
        "version": MITSUHA_VERSION,
        "author": "c0ldra1n, Nepeta, Ryan Nair (MIT), ported to jinsb",
        "section": "Lock Screen",
        "description": "The jelly wave that dances to your music, in the Lock Screen player and behind the Home Screen's icons, in the colour of the album cover.",
        "prefs": MITSUHA_PREFS,
        "script": (HERE / "mitsuha.js").read_text(encoding="utf-8"),
    }


def pinshot_package() -> dict:
    return {
        "id": "com.sidescroll.pinshot",
        "name": "PinShot",
        "version": PINSHOT_VERSION,
        "author": "original (MIT)",
        "section": "Screenshots",
        "description": "Crop a screenshot while you take it, draw on it, blur parts of it, copy the text out of it, and pin it above all apps. Copy, save or share it from there.",
        "prefs": PINSHOT_PREFS,
        "script": (HERE / "pinshot.js").read_text(encoding="utf-8"),
    }


def aniclock_package() -> dict:
    return {
        "id": "com.sidescroll.aniclock",
        "name": "AniClock",
        "version": ANICLOCK_VERSION,
        "author": "original (MIT)",
        "section": "Lock Screen",
        "description": "An animated Lock Screen clock: the stock time becomes per-digit animated glyphs (rainbow, bounce or pulse). Asset-free; drop in your own frames for a character look.",
        "prefs": ANICLOCK_PREFS,
        "script": (HERE / "aniclock.js").read_text(encoding="utf-8"),
    }


def gravity_package() -> dict:
    return {
        "id": "com.sidescroll.gravity",
        "name": "Gravity",
        "version": GRAVITY_VERSION,
        "author": "Jamie (GPL-3.0), shake trigger added",
        "section": "Fun",
        "description": "Gravitation-style falling Home Screen icons: shake the phone (or two-finger double-tap) to drop, collide and roll them with your tilt.",
        "prefs": GRAVITY_PREFS,
        "script": (HERE / "gravity.js").read_text(encoding="utf-8"),
    }


def build() -> dict:
    script = (HERE / "tweak.js").read_text(encoding="utf-8")
    apps = json.loads((HERE / "apps.json").read_text(encoding="utf-8"))
    return {
        "name": "SideScroll",
        "description": "Scroll and turn pages in apps with Camera Control, plus Gravity, AniClock, PinShot and Mitsuha.",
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
        ] + [gravity_package(), aniclock_package(), pinshot_package(), mitsuha_package()],
    }


if __name__ == "__main__":
    (HERE / "repo.json").write_text(json.dumps(build(), ensure_ascii=False, indent=1), encoding="utf-8")
    print("repo.json written")
