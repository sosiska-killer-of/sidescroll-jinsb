mkdir -p /tmp/mits; RT=$(xcrun simctl list runtimes -j | python3 -c "import json,sys;r=[x for x in json.load(sys.stdin)['runtimes'] if x['isAvailable'] and x['platform']=='iOS'];r.sort(key=lambda x:[int(p) for p in x['version'].split('.')]);print(r[-1]['identifier'])")
ID=$(xcrun simctl create probe "$(xcrun simctl list devicetypes | grep -oE 'com.apple.CoreSimulator.SimDeviceType.iPhone-17\b' | tail -1)" "$RT"); xcrun simctl boot "$ID"; xcrun simctl bootstatus "$ID" -b | tail -1
F="-fobjc-arc -arch arm64 -mios-simulator-version-min=18.0 -framework UIKit -framework Foundation"
xcrun -sdk iphonesimulator clang $F -Wno-everything -dynamiclib -framework JavaScriptCore probe/bridge.m -o /tmp/mits/bridge.dylib || exit 1; codesign -fs - /tmp/mits/bridge.dylib
A=/tmp/mits/Player.app; mkdir -p $A; xcrun -sdk iphonesimulator clang $F -framework AVFoundation -framework MediaPlayer probe/Player.m -o $A/Player || exit 1
cat > $A/Info.plist <<'X'
<?xml version="1.0"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>test.player</string><key>CFBundleExecutable</key><string>Player</string><key>CFBundleName</key><string>Player</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleVersion</key><string>1</string><key>CFBundleShortVersionString</key><string>1</string><key>MinimumOSVersion</key><string>18.0</string><key>UILaunchScreen</key><dict/><key>UIBackgroundModes</key><array><string>audio</string></array></dict></plist>
X
codesign -fs - $A; xcrun simctl install "$ID" $A
xcrun simctl spawn "$ID" launchctl setenv DYLD_INSERT_LIBRARIES /tmp/mits/bridge.dylib; xcrun simctl spawn "$ID" launchctl stop com.apple.SpringBoard; sleep 20
js() { rm -f /tmp/mits/out.txt; cp "$1" /tmp/mits/cmd.tmp; mv /tmp/mits/cmd.tmp /tmp/mits/cmd.js; for _ in $(seq 1 40); do [ -f /tmp/mits/out.txt ] && break; sleep 0.25; done; cp /tmp/mits/out.txt "out/$(basename "$1" .js).txt" 2>/dev/null || echo "no answer to $1"; }
shot() { xcrun simctl io "$ID" screenshot "out/$1.png" >/dev/null 2>&1; sips -Z 1100 "out/$1.png" >/dev/null; }
xcrun simctl launch "$ID" test.player; sleep 5; shot 00-app
for f in probe/steps/*.js; do case "$f" in *-open*) xcrun simctl launch "$ID" test.player; sleep 2;; esac; js "$f"; case "$f" in *-open*) sleep 7;; *) sleep 3;; esac; shot "$(basename "$f" .js)"; done
cp /tmp/mits/log.txt out/; xcrun simctl spawn "$ID" log show --last 3m --predicate 'process == "Player"' 2>/dev/null | grep -E "category|active|play " | tail -5 > out/player.log; ls out
cp /tmp/mits/crash.txt /tmp/mits/stuck.txt out/ 2>/dev/null; true
xcrun simctl spawn "$ID" log show --last 4m --style compact --predicate 'process == "launchd_sim" or (process == "SpringBoard" and (eventMessage contains[c] "fault" or eventMessage contains[c] "terminat" or eventMessage contains[c] "exit" or eventMessage contains[c] "assert")) or eventMessage contains[c] "SpringBoard" and eventMessage contains[c] "exited"' 2>/dev/null | grep -iE "springboard|backboard|render|mediaremote" | cut -c1-400 | tail -150 > out/sys.txt
ls -lt ~/Library/Logs/DiagnosticReports /Library/Logs/DiagnosticReports 2>&1 | head -20 > out/reports.txt; true
