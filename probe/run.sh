xcrun simctl list runtimes -j > out/runtimes.json
RT=$(python3 -c "import json;r=[x for x in json.load(open('out/runtimes.json'))['runtimes'] if x['isAvailable'] and x['platform']=='iOS'];r.sort(key=lambda x:[int(p) for p in x['version'].split('.')]);print(r[-1]['identifier'])")
ID=$(xcrun simctl create probe "$(xcrun simctl list devicetypes | grep -oE 'com.apple.CoreSimulator.SimDeviceType.iPhone-1[78]-Pro' | tail -1)" "$RT"); xcrun simctl boot "$ID"; xcrun simctl bootstatus "$ID" -b | tail -1
xcrun -sdk iphonesimulator clang -fobjc-arc -g -arch arm64 -mios-simulator-version-min=18.0 -framework UIKit -framework Foundation probe/asm.m -o asm || exit 1
xcrun simctl spawn $ID $PWD/asm > out/values.txt 2>&1
cat > cmds <<'X'
breakpoint set -n "-[NSObject valueForKey:]"
breakpoint set -n "-[NSObject(NSKeyValueCoding) valueForKey:]"
X
PID=$(xcrun simctl spawn $ID launchctl list | awk '/com.apple.SpringBoard$/{print $1}'); echo "SpringBoard $PID"
( for m in "-[MRUAudioAnalyzer start]" "-[MRUAudioAnalyzer stop]" "-[MRUAudioAnalyzer addObserver:]" "-[MRUAudioAnalyzer removeObserver:]" "-[MRUAudioAnalyzer processAudioTapDidReceiveAudioSamples:numberOfSamples:]" "-[MRUAudioAnalyzer waveformData]" "-[MRUWaveformController init]" "-[MRUWaveformController updateAnalyzer]" "-[MRUWaveformController setVisible:]" "-[MRUWaveformController audioAnalyzer:didUpdateWaveform:]" "-[MRUWaveformController setWaveform:]" "-[MRUWaveformController updateRoute:]" "-[MRUWaveformController setDelegate:]" "+[MRUAudioAnalyzer audioAnalyzerForPID:]" "__75-[MRUAudioAnalyzer processAudioTapDidReceiveAudioSamples:numberOfSamples:]_block_invoke" "-[CSMediaControlsViewController viewDidLoad]" "-[MRUNowPlayingViewController viewDidLoad]" "-[CSMediaControlsViewController _layoutMediaControls]"; do echo "disassemble -n \"$m\""; done ) > cmds2
timeout 300 xcrun lldb -p "$PID" -b -s cmds2 -o "detach" > out/asm.txt 2>&1
