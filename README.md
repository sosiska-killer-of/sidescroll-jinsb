# SideScroll for jinsb

Scroll and turn pages in apps with the iPhone's Camera Control. A jinsb port of the
[SideScroll](https://github.com/magnickolas/SideScroll) tweak by magnickolas (MIT).

The tests run the script against a stand-in for iOS.

Needs an iPhone with Camera Control, iOS 27.0 to 27.2.1, and jinsb 2.4.0 or later with "Stay without jinsb" on.

## Install

1. Open jinsb 2.4.0 or later.
2. In jinsb, open Sources and add `https://raw.githubusercontent.com/sosiska-killer-of/sidescroll-jinsb/main/repo.json`.
3. Install SideScroll for your app, tap Inject on the Log tab, then choose the app in the Apps tab and tap Inject.

Injection lasts until the app is closed.

For Feather and other signers there is a [dylib](dylib/README.md) with the same behaviour, which needs no jinsb.

## Gravity

This source also ships a **Gravity** SpringBoard tweak (section "Fun"). Shake the phone on the Home
Screen (or, optionally, two-finger double-tap) and the icons drop, collide and roll with the phone's
tilt; shake again or wait out the time limit to send them home. The real icons move, so a tap still
opens an app, and badges and widgets stay live.

Hold a finger on the screen and it pulls all icons towards it, like "Finger Gravity" in Kritanta's
Gravitation; pages do not scroll meanwhile. This needs "Stay without jinsb" and is a setting.

`gravity.js` is **GPL-3.0**, derived from Jamie's [Gravity tweak](https://github.com/jamie950315/jinsb-tweaks);
see `LICENSE-GPL-3.0.txt`. The rest of this repository stays MIT.

## PinShot

Cropped screenshots that can be pinned above everything (section "Screenshots"). Press the screenshot
buttons and drag to crop, draw (pen, arrow, box, blur), recognise the text in the shot, then pin, copy, save or share. The buttons once
more, and it is an ordinary screenshot. A pin can be dragged, pinched and tapped for its menu; it stays
until you close it or respring, and is hidden while the phone is locked.

To open it with Back Tap or the Action button, make a shortcut with jinsb's "Change Tweak Setting",
PinShot's "Open PinShot", Toggle. Needs jinsb 2.4.0 or later with "Stay without jinsb" on. The tools
do not turn in landscape; the pictures are upright. `pinshot.js` is original code under MIT.

## Mitsuha

The jelly wave of [Mitsuha Forever](https://github.com/ryannair05/MitsuhaForever): it dances to what you play, in the
Lock Screen's player, behind the Home Screen's icons, or behind the whole Lock Screen, in the colour of the album cover.
Styles: wave, bars, line, dots, Siri. Not ported: the wave inside Music and Spotify themselves, and in Control Center.

The sound comes from iOS's own analyzer (`MRUAudioAnalyzer`, the small waveform of the player): six bands, 20 times a
second, only while the wave can be seen. Sound sent to another device over AirPlay cannot be heard. Needs jinsb 2.4.0 or
later with "Stay without jinsb" on. `mitsuha.js` is MIT; see `LICENSE-Mitsuha.txt` for the original authors.

## AniClock

An animated **Lock Screen** clock (section "Lock Screen"). It hooks `SBFLockScreenDateView`, hides the
stock time, and draws each digit as an animated glyph — rainbow, bounce or pulse — with size, vertical
offset and 12/24-hour settings. The switch restores the stock clock.

`aniclock.js` is MIT and ships **no character art**: the digits are drawn, not images. For an
AniTime-style character look, supply your own licensed frame images and wire them into `renderGlyph`
in `aniclock.js`. This tweak hooks the Lock Screen, so a bad hook can restart SpringBoard — if the
clock breaks, toggle the tweak off or respring.

## Controls

| Gesture | Action |
| --- | --- |
| Swipe | Scroll like a finger: the page follows and glides on. In a video feed one swipe goes one video on, at once |
| Press | Pause or play a full-screen video. If SideScroll is off: turn it on |
| Double tap (light) or double press | Like |
| Press and hold 0.6 s, release | Reverse direction |
| Triple press | Off / on. Each Inject starts it on |
| Press, hold the second press, drag | Sensitivity |

Like and pause send the app's own tap gesture for the middle of the screen, so they do what a tap there does in that app.
Press only works when one video fills the screen, because elsewhere a tap could open a post.
Only one finger counts: with a finger on the screen, or a second one on the button, nothing happens. A finger that rests on
the button for 0.4 seconds belongs to the hand that holds the phone: it is ignored until it is lifted (a setting).
Small or slow movements do nothing, and a press never scrolls: after one, lift the finger before the next swipe. How far a swipe
has to go is the "Dead zone" setting (0 to 25 percent of the strip, 8 at first).
"Speed" and "Glide after a flick" are settings as well.
On Instagram a press asks the Reel whether it plays, tries Instagram's own tap or play button, and tells the Reel directly if that
changed nothing. After a swipe near the end of what is loaded, Instagram's own check for more posts is run.
The names of Instagram's methods come from [ScrollParty](https://github.com/surajladdagiri/ScrollParty).
"Turn whole pages instead of scrolling" is in the tweak's settings in jinsb.

## Change it

- Another app: add its name and bundle identifier to `apps.json`. The app must declare camera use (`NSCameraUsageDescription`).
- Other press and tap actions: `CONFIG` at the top of `tweak.js`.
- Build: `python3 build.py`. Test: `node --test`.

The script uses `__jinsb.tools`, `newClass` and `callback`. jinsb's own tweaks use them too, but they are not part of its
documented script API, so a jinsb update can break this.
