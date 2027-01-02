#!/usr/bin/env python3
"""deb2jinsb — read a MobileSubstrate tweak .deb and report what it would take to run it as a jinsb script.

It never runs the tweak. It unpacks the .deb, reads the dylib as DATA (imports, ObjC class/selector
strings, hook-site count) and the tweak's plists, and writes:
  - manifest.json : the structured facts (inject target, hooks, capabilities, prefs, a portability verdict)
  - <id>.scaffold.js : a jinsb script skeleton with the hooks stubbed, for a human/model to fill in.

This is the engine under a "LarpAmine"-style installer: the scaffold, once its bodies are written, is a
normal jinsb script that runs on the trusted JS engine — so no unsigned code is ever executed.

Usage: python3 deb2jinsb.py TWEAK.deb [-o OUTDIR]
Needs: llvm-nm and llvm-objdump on PATH (read-only binary inspection).
"""
import argparse, json, plistlib, re, shutil, subprocess, sys, tempfile
from pathlib import Path

# Jailbreak/runtime symbols -> (capability, can a jinsb script do it?). Used for the verdict.
CAPABILITIES = {
    r"MSHookMessageEx|MSHookFunction|_logos_|PSHook": ("method hooks", True),
    r"CFPreferences|NSUserDefaults": ("reads preferences", True),
    r"objc_msgSend|objc_getClass|sel_registerName": ("Objective-C calls", True),
    r"UIGraphics|CGContext|UIBezier|CAShapeLayer|CASpring": ("drawing", True),
    r"class_addMethod|objc_allocateClassPair|class_addIvar": ("adds its own classes/methods", True),
    r"CMMotionManager|UIDynamic|UIGravityBehavior": ("motion / physics", True),
    r"dispatch_|pthread_create|NSThread": ("threads (map to jinsb timers)", True),
    r"dlopen|dlsym|NSBundle.*load": ("loads other code at runtime", False),
    r"rocketbootstrap|CPDistributedMessagingCenter|NSXPC|xpc_": ("talks to another daemon", False),
    r"^__Z|_ZN|_Zdl|__cxa": ("C++ runtime", False),
}
# Real framework classes worth surfacing; ignore the tweak's private ivar-ish tokens.
CLASS_RX = re.compile(r"^(SB|UI|CA|CM|NS|PS|CC|SpringBoard)[A-Za-z0-9]{2,}$")
SEL_RX = re.compile(r"^[a-z][A-Za-z0-9]*(:[A-Za-z0-9]*)*:?$")


def run(cmd):
    try:
        return subprocess.run(cmd, capture_output=True, text=True, timeout=120).stdout
    except Exception as e:
        return ""


def unpack(deb, into):
    subprocess.run(["ar", "x", str(Path(deb).resolve())], cwd=into, check=True, capture_output=True)
    root = Path(into)
    for tar in root.glob("data.tar*"):
        dd = root / "data"; dd.mkdir(exist_ok=True)
        subprocess.run(["tar", "-xf", tar.name, "-C", "data"], cwd=into, check=True, capture_output=True)
    for tar in root.glob("control.tar*"):
        cd = root / "control"; cd.mkdir(exist_ok=True)
        subprocess.run(["tar", "-xf", tar.name, "-C", "control"], cwd=into, check=True, capture_output=True)
    return root


def read_control(root):
    text = (root / "control" / "control").read_text(errors="replace")
    return dict(re.findall(r"^([A-Za-z]+):\s*(.*)$", text, re.M))


def load_plist(path):
    try:
        with open(path, "rb") as f:
            return plistlib.load(f)
    except Exception:
        return None


def find(root, pattern):
    return sorted(root.glob("data/**/" + pattern))


def inject_targets(root):
    targets = []
    for plist in find(root, "DynamicLibraries/*.plist"):
        data = load_plist(plist) or {}
        targets += (data.get("Filter", {}) or {}).get("Bundles", [])
    return sorted(set(targets))


def prefs(root):
    out = []
    for plist in find(root, "*.bundle/Root.plist"):
        data = load_plist(plist) or {}
        for item in data.get("items", []):
            key = item.get("key")
            if key:
                out.append({"key": key, "default": item.get("default"), "title": item.get("label"), "cell": item.get("cell")})
    return out


def inspect_dylib(dylib):
    imports = run(["llvm-nm", "-u", str(dylib)])
    syms = set(re.findall(r"[ _]([A-Za-z_][A-Za-z0-9_]+)", imports))
    caps, blockers = [], []
    for rx, (name, ok) in CAPABILITIES.items():
        if re.search(rx, imports):
            caps.append({"capability": name, "supported": ok})
            if not ok:
                blockers.append(name)
    disasm = run(["llvm-objdump", "-d", "--macho", "--arch=arm64e", str(dylib)])
    hook_sites = len(re.findall(r"bl\s+\S+\s+; symbol stub for: _MSHookMessageEx", disasm))
    # Class names come through as objc_getClass string literals and as CLASS_RX tokens in the binary.
    tokens = set(re.findall(r'literal pool for: "([^"]+)"', disasm))
    strings = run(["strings", "-n", "3", str(dylib)]).splitlines()
    classes = sorted({t for t in (tokens | set(strings)) if CLASS_RX.match(t)})
    selectors = sorted({s for s in strings if ":" in s and SEL_RX.match(s)} |
                       {s for s in strings if SEL_RX.match(s) and s[0].islower() and len(s) > 4 and not s.startswith("gravitation")})
    return {"imports": sorted(syms), "capabilities": caps, "blockers": blockers,
            "hook_sites": hook_sites, "classes": classes, "selectors": selectors[:60]}


def verdict(info):
    if info["blockers"]:
        return "red", "needs " + ", ".join(info["blockers"]) + " — not expressible as a jinsb script"
    if any(c["capability"].startswith("adds") for c in info["capabilities"]) or len(info["selectors"]) > 20:
        return "yellow", "hooks + custom logic: skeleton is automatic, bodies need to be written"
    return "green", "simple hooks and prefs: largely mechanical to port"


def scaffold(pkg, targets, info, pref_list):
    sels = [s for s in info["selectors"] if ":" in s] or info["selectors"]
    hooks = "\n".join(
        f'  // TODO hook {cls} — which selector(s)? candidates: {", ".join(sels[:6]) or "see manifest"}\n'
        f'  // hook("{cls}", "<selector>", (self, orig, ...args) => {{ /* ported body */ return orig(); }});'
        for cls in info["classes"][:12]) or "  // no framework classes recovered — see manifest.json"
    note = "\\n".join(p.get("title") or p["key"] for p in pref_list[:6])
    return f'''// {pkg.get("Name", pkg.get("Package"))} — jinsb scaffold generated by deb2jinsb from {pkg.get("Package")} {pkg.get("Version")}.
// Original tweak by {pkg.get("Author", "?")}. Verdict: {verdict(info)[0]} — {verdict(info)[1]}.
// This is a SKELETON: the hook targets are recovered from the binary; the BODIES must be written by hand.
// Inject target(s): {", ".join(targets) or "unknown"}. Recovered {info["hook_sites"]} MSHookMessageEx site(s).
const VERSION = "0.0.1";
function start() {{
{hooks}
}}
onSwitch(v => {{ /* enable/disable */ }});
after(1, start);
log("{pkg.get("Name", "tweak")} scaffold loaded — bodies are still TODO");
'''


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("deb"); ap.add_argument("-o", "--out", default="out")
    args = ap.parse_args()
    outdir = Path(args.out); outdir.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        root = unpack(args.deb, tmp)
        control = read_control(root)
        dylibs = find(root, "DynamicLibraries/*.dylib")
        if not dylibs:
            print("no MobileSubstrate dylib in this .deb — nothing to port", file=sys.stderr); return 2
        info = inspect_dylib(dylibs[0])
        targets, pref_list = inject_targets(root), prefs(root)
        v, why = verdict(info)
        pkg_id = control.get("Package", "tweak")
        manifest = {"package": control.get("Package"), "name": control.get("Name"), "version": control.get("Version"),
                    "author": control.get("Author"), "depends": control.get("Depends"), "inject_into": targets,
                    "verdict": v, "reason": why, "prefs": pref_list, **info}
        (outdir / f"{pkg_id}.manifest.json").write_text(json.dumps(manifest, indent=2))
        (outdir / f"{pkg_id}.scaffold.js").write_text(scaffold(control, targets, info, pref_list))
    print(f"{pkg_id}: {v.upper()} — {why}")
    print(f"  inject into : {', '.join(targets) or '?'}")
    print(f"  hook sites  : {info['hook_sites']}   classes: {len(info['classes'])}   selectors: {len(info['selectors'])}")
    print(f"  capabilities: {', '.join(c['capability'] for c in info['capabilities'])}")
    print(f"  wrote       : {pkg_id}.manifest.json, {pkg_id}.scaffold.js")
    return 0


if __name__ == "__main__":
    sys.exit(main())
