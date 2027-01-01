# SideScroll as a dylib

The same tweak as the jinsb script, as a library that is part of the app. It starts with the app and needs neither jinsb nor a
jailbreak. For Feather and other signers.

Download `SideScroll.dylib` from [Releases](https://github.com/sosiska-killer-of/sidescroll-jinsb/releases).

## Use it in Feather

1. Import a decrypted IPA of the app and your certificate (`.p12` and `.mobileprovision`).
2. Start signing the app, open Tweaks and add `SideScroll.dylib`.
3. Sign and install. Allow the camera when the app asks.

Needs an iPhone with Camera Control and iOS 18 or later. The app has to declare camera use (`NSCameraUsageDescription`), as
Instagram, TikTok, YouTube, X, Reddit and Facebook do. Do not inject the jinsb version into the same app.

## Controls

| Camera Control | |
| --- | --- |
| Swipe | Scroll. In a video feed one swipe goes one video on |
| Press | Pause or play |
| Double press or double tap | Like |
| Triple press | Off and on |
| Hold 0.6 seconds | Reverse the direction |
| Hold 1.5 seconds | Settings and the log |

With "Turn whole pages" on, a swipe in a feed goes to the next post and puts it in the middle. One that is higher than the screen
goes there without its comments and text, or in steps. Lists without posts turn by almost a screen.

## Build and test

`dylib/build.sh` on a Mac with Xcode. `dylib/test.sh` runs the logic tests (`Core.h`), then a test app on a simulator with the
dylib in it. The simulator has no Camera Control and no camera: reading the button is tested on a device only.

Reading the button and the first gestures are from [SideScroll](https://github.com/magnickolas/SideScroll) by magnickolas (MIT).
The names of Instagram's methods are from [ScrollParty](https://github.com/surajladdagiri/ScrollParty).
