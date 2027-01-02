# python3 -I test_deb2jinsb.py   — tests the decision logic without shipping any copyrighted .deb.
import deb2jinsb as d

def info(imports, classes=("SBIconListView",), selectors=("tap:",)):
    # Re-run the capability classifier over a fake import blob, the way inspect_dylib does.
    import re
    caps, blockers = [], []
    for rx, (name, ok) in d.CAPABILITIES.items():
        if re.search(rx, imports):
            caps.append({"capability": name, "supported": ok})
            if not ok: blockers.append(name)
    return {"imports": [], "capabilities": caps, "blockers": blockers, "hook_sites": 1,
            "classes": list(classes), "selectors": list(selectors)}

def test_green_is_simple_hooks_and_prefs():
    v, why = d.verdict(info("_MSHookMessageEx _CFPreferencesCopyAppValue _objc_msgSend"))
    assert v == "green", why

def test_yellow_when_it_builds_its_own_classes():
    v, _ = d.verdict(info("_MSHookMessageEx _class_addMethod _objc_allocateClassPair"))
    assert v == "yellow"

def test_red_on_dlopen_and_cxx_and_xpc():
    for blocker in ["_dlopen", "_ZN3fooEv", "_rocketbootstrap_distantObjectForIdentifier"]:
        v, why = d.verdict(info("_MSHookMessageEx " + blocker))
        assert v == "red", (blocker, why)

def test_scaffold_wires_recovered_classes_and_is_valid_js():
    info_d = info("_MSHookMessageEx", classes=("SBIconListView", "SBIcon"), selectors=("didMoveToWindow", "layoutSubviews:"))
    js = d.scaffold({"Name": "Demo", "Package": "x.y", "Version": "1", "Author": "a"}, ["com.apple.springboard"], info_d, [{"key": "on", "title": "On"}])
    assert "SBIconListView" in js and "SBIcon" in js and "com.apple.springboard" in js and "TODO hook" in js
    import subprocess, tempfile, os
    with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False) as f:
        f.write(js); path = f.name
    try:
        r = subprocess.run(["node", "--check", path], capture_output=True, text=True)
        assert r.returncode == 0, r.stderr
    finally:
        os.unlink(path)

def test_class_and_selector_filters():
    assert d.CLASS_RX.match("SBIconListView") and not d.CLASS_RX.match("gravitation_motionManager")
    assert d.SEL_RX.match("motionEnded:withEvent:") and not d.SEL_RX.match("Gravitation.dylib")

if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for t in tests:
        t(); print("ok", t.__name__)
    print(f"# {len(tests)} passed")
