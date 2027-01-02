# deb2jinsb

Reads a MobileSubstrate tweak `.deb` and reports what it would take to run it as a **jinsb script** —
without ever executing the tweak. It only *reads* the dylib (imports, ObjC class/selector strings, hook
sites) and the tweak's plists, then writes a structured `manifest.json` and a stubbed jinsb `scaffold.js`.

This is the engine under a "LarpAmine"-style installer: a `.deb` is never loaded. Its behaviour is
re-expressed as a script that runs on the JS engine iOS already trusts, so **no unsigned code runs**.

## Use
```
python3 deb2jinsb.py TWEAK.deb -o out/
```
Needs `llvm-nm`, `llvm-objdump`, `strings`, `ar`, `tar`.

## The verdict
- **green** — simple hooks + prefs: largely mechanical to port.
- **yellow** — hooks + custom logic (own classes, physics, drawing): the skeleton (which classes/selectors,
  inject target, prefs) is recovered automatically; the hook *bodies* must be written by hand or by a model.
- **red** — needs something a script can't do (loads other code via `dlopen`, C++ runtime, talks to a
  separate daemon over XPC/rocketbootstrap). Not portable as a pure jinsb script.

## Limits (honest)
- It recovers the hook *surface* (classes, selectors, inject target, prefs, capabilities), not the hook
  *bodies*. Pairing each `MSHookMessageEx` site to its exact (class, selector) needs a dataflow pass over
  the disassembly — a future refinement; today it lists the recovered classes and candidate selectors.
- Closed-source tweaks only ever yield the static map. Port open-source tweaks, whose licences allow it.
