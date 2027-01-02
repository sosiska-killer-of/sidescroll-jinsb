xcrun simctl list runtimes -j > out/runtimes.json
RT=$(python3 -c "import json;r=[x for x in json.load(open('out/runtimes.json'))['runtimes'] if x['isAvailable'] and x['platform']=='iOS'];r.sort(key=lambda x:[int(p) for p in x['version'].split('.')]);print(r[-1]['identifier'],r[-1]['runtimeRoot'])")
set -- $RT; echo "runtime $1 $2"
ID=$(xcrun simctl create probe "$(xcrun simctl list devicetypes | grep -oE 'com.apple.CoreSimulator.SimDeviceType.iPhone-1[78]-Pro' | tail -1)" "$1"); xcrun simctl boot "$ID"; xcrun simctl bootstatus "$ID" -b | tail -1
xcrun -sdk iphonesimulator clang -fobjc-arc -arch arm64 -mios-simulator-version-min=18.0 -framework UIKit -framework Foundation probe/probe.m -o out/probe || exit 1
ls "$2/System/Library/PrivateFrameworks" > out/private.txt; ls "$2/System/Library/CoreServices" > out/coreservices.txt
P="xcrun simctl spawn $ID $PWD/out/probe"
$P 'wave(form)?|spectrum|audiotap|visuali[sz]er|AudioAnaly|nowplayingbars|PlaybackBars|Equali' MediaControls MediaRemote MediaPlaybackCore MediaPlaybackUI MediaRemoteUI MediaPlayer AVFAudio AVFoundation AudioToolboxCore MediaToolbox MediaCoreUI SystemApertureUI NowPlayingUI MusicUI ActivityKit > out/wave.txt 2>&1
$P '^(CS|MRU|SBMedia|SBNowPlaying|SBF|SBIconController|SBHome).*(Media|NowPlaying|CoverSheetView|FixedFooter|Platter|IconController|HomeScreenView|Wallpaper|MainPage)' MediaControls CoverSheet CoverSheetKit SpringBoard SpringBoardHome SpringBoardFoundation SpringBoardUIServices MediaRemoteUI > out/ui.txt 2>&1
$P '^(MPMusicPlayer|MRNowPlaying|MPCPlayer|MPNowPlayingInfo|MRMediaRemote|MRPlaybackState|MRArtwork|SBMediaController)' MediaRemote MediaPlayer MediaPlaybackCore SpringBoard > out/np.txt 2>&1
rm out/probe
