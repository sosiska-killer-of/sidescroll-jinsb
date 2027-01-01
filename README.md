# SideScroll for jinsb

Scroll and turn pages in apps with the iPhone's Camera Control. A jinsb port of the
[SideScroll](https://github.com/magnickolas/SideScroll) tweak by magnickolas (MIT).

**Not yet tested on a device.** The tests run the script against a stand-in for iOS.

Needs an iPhone with Camera Control, iOS 27.0 to 27.2.1, and jinsb 2.4.0 or later with "Stay without jinsb" on.

## Install

1. Open jinsb 2.4.0 or later.
2. In jinsb, open Sources and add `https://raw.githubusercontent.com/sosiska-killer-of/sidescroll-jinsb/main/repo.json`.
3. Install SideScroll for your app, tap Inject on the Log tab, then choose the app in the Apps tab and tap Inject.

Injection lasts until the app is closed.

## Controls

| Gesture | Action |
| --- | --- |
| Swipe | Scroll or turn a page |
| Click | Resume if off |
| Double click | Switch between scrolling and paging |
| Hold 0.6 s, release | Reverse direction |
| Triple click | Off / on |
| Click, hold the second click, drag | Sensitivity of the current mode |

## Change it

- Another app: add its name and bundle identifier to `apps.json`. The app must declare camera use (`NSCameraUsageDescription`).
- Other click actions: `CONFIG` at the top of `tweak.js`.
- Build: `python3 build.py`. Test: `node --test`.

The script uses `__jinsb.tools`, `newClass` and `callback`. jinsb's own tweaks use them too, but they are not part of its
documented script API, so a jinsb update can break this.
