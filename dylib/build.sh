#!/bin/bash
# Builds SideScroll.dylib on a Mac with Xcode.   dylib/build.sh         the dylib, in dylib/out
#                                                dylib/build.sh test    the same code for the simulator, and the test app around it
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p out
flags=("-DSS_VERSION=\"$(cat VERSION)\"" -fobjc-arc -fmodules -O2 -Wall -Wextra -Wno-unused-parameter -Wno-undeclared-selector -Werror=implicit-function-declaration -Werror=objc-method-access)
frameworks=(-framework UIKit -framework Foundation -framework AVFoundation -framework AVKit -framework QuartzCore -framework CoreGraphics)
if [ "${1:-}" = test ]; then
  sdk=(xcrun --sdk iphonesimulator clang -target "$(uname -m)-apple-ios18.0-simulator")
  "${sdk[@]}" "${flags[@]}" -DSS_TEST -dynamiclib -install_name @rpath/SideScroll.dylib "${frameworks[@]}" SideScroll.m Panel.m -o out/SideScrollTest.dylib
  rm -rf out/Test.app && mkdir -p out/Test.app
  "${sdk[@]}" "${flags[@]}" -Wno-incomplete-implementation -framework UIKit -framework Foundation tests/App.m -o out/Test.app/Test
  cat > out/Test.app/Info.plist <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>CFBundleExecutable</key><string>Test</string><key>CFBundleIdentifier</key><string>sidescroll.test</string><key>CFBundleName</key><string>Test</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleVersion</key><string>1</string><key>CFBundleShortVersionString</key><string>1</string><key>MinimumOSVersion</key><string>18.0</string><key>UILaunchScreen</key><dict/><key>UIDeviceFamily</key><array><integer>1</integer></array></dict></plist>
PLIST
  codesign --force --sign - out/SideScrollTest.dylib out/Test.app
else
  xcrun --sdk iphoneos clang -target arm64-apple-ios18.0 "${flags[@]}" -dynamiclib -install_name @rpath/SideScroll.dylib "${frameworks[@]}" SideScroll.m Panel.m -o out/SideScroll.dylib
  xcrun strip -x out/SideScroll.dylib && codesign --force --sign - out/SideScroll.dylib
  file out/SideScroll.dylib && otool -L out/SideScroll.dylib
fi
