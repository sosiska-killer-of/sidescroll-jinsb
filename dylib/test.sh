#!/bin/bash
# Runs the logic tests, then the test app with the dylib in it on a simulator. Needs a Mac with Xcode.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p out && xcrun clang -std=gnu11 -Wall -Wextra -Werror -fsanitize=address,undefined tests/core_test.c -o out/core_test && out/core_test
./build.sh test
id=$(xcrun simctl list devices available -j | python3 -I -c 'import json,sys; d=json.load(sys.stdin)["devices"]; c=[(k,x) for k,v in d.items() if "iOS" in k for x in v if x["name"].startswith("iPhone")]; k,x=sorted(c,key=lambda t:[int(n) for n in t[0].split("iOS-")[1].split("-")])[-1]; print(x["udid"]); print(x["name"],k.split(".")[-1],file=sys.stderr)')
xcrun simctl boot "$id" 2>/dev/null || true; xcrun simctl bootstatus "$id" -b >/dev/null
xcrun simctl install "$id" out/Test.app
export SIMCTL_CHILD_DYLD_INSERT_LIBRARIES="$PWD/out/SideScrollTest.dylib"
xcrun simctl launch --console-pty --terminate-running-process "$id" sidescroll.test 2>&1 | tee out/test.log & run=$!
for _ in $(seq 1 150); do sleep 1; kill -0 $run 2>/dev/null || break; grep -qE "ALL GOOD|FAILED" out/test.log 2>/dev/null && break; done; kill $run 2>/dev/null || true
SIMCTL_CHILD_SS_SHOT=1 xcrun simctl launch --terminate-running-process "$id" sidescroll.test >/dev/null && sleep 6 && xcrun simctl io "$id" screenshot out/panel.png >/dev/null 2>&1 || true
grep -q "ALL GOOD" out/test.log
