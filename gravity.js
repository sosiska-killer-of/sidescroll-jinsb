// Gravity for jinsb — GPL-3.0.
// Derived from Jamie's "Gravity" tweak (https://github.com/jamie950315/jinsb-tweaks), GPL-3.0.
// Additions (MIT-compatible originals): shake-to-activate, and an interactive mode where, while
// active, page scrolling is blocked and you can drag/fling the icons with your finger.
// This file is GPL-3.0; see LICENSE-GPL-3.0.txt. The rest of this repository remains MIT.
const VERSION = "0.4.0";
const TARGET_CLS = "SBReachabilityTestRecipe", TARGET_SEL = "handleVolumeIncrease";
const OVERLAY_CLS = "JSBGravityTouchOverlay";
const has = (o, s) => !!o && !!o.respondsToSelector_(s);
const ask = (o, s) => has(o, s) ? o[s]() : null;
const shared = n => { const c = cls(n); return c ? c.sharedInstance() : null; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const sameObj = (a, b) => !!a && !!b && (a === b || (has(a, "isEqual:") && !!a.isEqual_(b)));
const numPref = (k, d, lo, hi) => { const v = Number(pref(k)); return Number.isFinite(v) ? clamp(v, lo, hi) : d; };
const safely = (tag, fn) => { try { return fn(); } catch (e) { log("Gravity:", tag, String(e)); } };
const canInteract = () => typeof newClass === "function";
const cfg = () => ({
  tilt: pref("tilt") !== false,
  drag: pref("drag") !== false,
  bounce: numPref("bounce", 45, 0, 80) / 100,
  strength: numPref("strength", 100, 30, 200) / 100,
  limit: numPref("limit", 20, 5, 60),
});

let on = true, ready = false, hooked = false, active = false, ending = false, triggerQueued = false;
let runId = 0, ticks = 0, startedAt = 0, stopTimer = null, motion = null, lastG = null;
let target = null, recognizer = null, hostView = null, overlay = null, overlayWin = null, overlayClass = null;
let session = null, hiddenViews = [];
let shakeMotion = null, shakeTimer = null, lastShakeAt = 0;

function homeWindow() {
  for (const w of cls("UIApplication").sharedApplication().windows())
    if (String(w.class()) === "SBHomeScreenWindow") return w;
  return null;
}
function contextOf(win) {
  const scene = win && ask(win, "windowScene");
  return scene ? ask(ask(scene, "delegate"), "_sbWindowSceneContext") : null;
}
function rootFolder() {
  const mgr = ask(shared("SBIconController"), "iconManager");
  return mgr ? ask(mgr, "rootFolderController") : null;
}
function currentList() { const rf = rootFolder(); return rf ? ask(rf, "currentIconListView") : null; }
function isHomeClear(win, rf) {
  if (!win || !rf || ask(win, "isHidden")) return false;
  const lock = shared("SBLockScreenManager");
  if (lock && ask(lock, "isUILocked")) return false;
  const ctx = contextOf(win);
  const swc = ctx && ask(ctx, "switcherController");
  if (swc && has(swc, "unlockedEnvironmentMode") && Number(swc.unlockedEnvironmentMode()) !== 1) return false;
  const sw = shared("SBMainSwitcherControllerCoordinator");
  if (sw && ask(sw, "isAnySwitcherVisible")) return false;
  const hc = ctx && ask(ctx, "homeScreenController");
  if (hc && (ask(hc, "_openFolderController") || ask(hc, "isShowingHomeScreenOverlay"))) return false;
  const mgr = ask(shared("SBIconController"), "iconManager");
  if (mgr && ask(mgr, "isEditing")) return false;
  if (ask(rf, "innerFolderController") || ask(rf, "isPageManagementUIVisible")) return false;
  const page = ask(rf, "currentPageIndex"), lead = ask(rf, "leadingCustomViewPageIndex"), trail = ask(rf, "trailingCustomViewPageIndex");
  if (page != null && ((lead != null && page <= lead) || (trail != null && page >= trail))) return false;
  return true;
}

function bottomInset(win) {
  const h = win.bounds()[3], ctx = contextOf(win);
  const fw = ctx && ask(ask(ctx, "floatingDockController"), "floatingDockWindow");
  if (fw && !fw.isHidden() && fw.alpha() > 0.01) return 0;
  const dock = ask(rootFolder(), "dockListView"), sup = dock && ask(dock, "superview");
  if (!sup || sup.isHidden()) return 0;
  const top = sup.convertRect_toView_(sup.bounds(), win)[1];
  return top > h * 0.5 && top < h ? h - top : 0;
}

// --- Finger dragging -----------------------------------------------------
// The overlay is a UIView subclass (via newClass) that reports touches here. A touch near an icon
// attaches it to the finger with a UIAttachmentBehavior; releasing keeps whatever velocity the
// physics gave it. A tap on empty space ends the effect.
function touchPoint(touches) {
  const t = touches && has(touches, "anyObject") && touches.anyObject();
  return t && has(t, "locationInView:") ? t.locationInView_(overlay) : null;
}
function grabAt(p) {
  const s = session; if (!s || !p) return;
  s.touchStart = p; s.touchMoved = 0; s.wasGrab = false;
  if (s.dragAttach) { try { s.animator.removeBehavior_(s.dragAttach); } catch (e) {} s.dragAttach = null; }
  let best = null, bestd = 1e9;
  for (const it of s.items) { const c = it.view.center(); const d = Math.hypot(c[0] - p[0], c[1] - p[1]); if (d < bestd) { bestd = d; best = it; } }
  if (best && bestd <= 78) {
    const at = cls("UIAttachmentBehavior").alloc().initWithItem_attachedToAnchor_(best.view, p);
    if (has(at, "setDamping:")) at.setDamping_(0.55);
    if (has(at, "setFrequency:")) at.setFrequency_(2.8);
    if (has(at, "setLength:")) at.setLength_(0);
    s.animator.addBehavior_(at); s.dragAttach = at; s.wasGrab = true;
  }
}
function dragTo(p) {
  const s = session; if (!s || !p) return;
  if (s.touchStart) s.touchMoved = Math.max(s.touchMoved || 0, Math.hypot(p[0] - s.touchStart[0], p[1] - s.touchStart[1]));
  if (s.dragAttach && has(s.dragAttach, "setAnchorPoint:")) s.dragAttach.setAnchorPoint_(p);
}
function releaseTouch() {
  const s = session; if (!s) return;
  if (s.dragAttach) { try { s.animator.removeBehavior_(s.dragAttach); } catch (e) {} s.dragAttach = null; }
  const moved = s.touchMoved || 0, wasGrab = s.wasGrab;
  s.touchStart = null; s.touchMoved = 0; s.wasGrab = false;
  // Tap on empty space (nothing grabbed, barely moved) = send the icons home.
  if (!wasGrab && moved < 12) after(0, () => { if (active) stopGravity(false); });
}
function ensureOverlayClass() {
  if (overlayClass || !canInteract()) return overlayClass;
  const route = (kind, touches) => { if (active && session && overlay) safely("touch", () => {
    const p = touchPoint(touches);
    if (kind === "began") grabAt(p); else if (kind === "moved") dragTo(p); else releaseTouch();
  }); };
  overlayClass = newClass(OVERLAY_CLS, "UIView", {
    "touchesBegan:withEvent:": (self, _cmd, touches) => route("began", touches),
    "touchesMoved:withEvent:": (self, _cmd, touches) => route("moved", touches),
    "touchesEnded:withEvent:": (self, _cmd, touches) => route("ended", touches),
    "touchesCancelled:withEvent:": (self, _cmd, touches) => route("ended", touches),
  });
  return overlayClass;
}

function clearOverlay() {
  if (!overlay) return;
  for (const v of overlay.subviews()) v.removeFromSuperview();
  overlay.setUserInteractionEnabled_(false);
  overlay.setHidden_(true);
}
function getOverlay(win) {
  if (!overlay || !sameObj(overlayWin, win)) {
    if (overlay) { try { overlay.removeFromSuperview(); } catch (e) {} }
    const C = ensureOverlayClass();
    overlay = (C ? cls(OVERLAY_CLS) : cls("UIView")).alloc().initWithFrame_(win.bounds());
    overlay.setUserInteractionEnabled_(false); overlay.setClipsToBounds_(false); overlay.setOpaque_(false); overlay.setHidden_(true);
    win.addSubview_(overlay); whenGone(overlay, "setHidden:", 1); overlayWin = win;
  } else { overlay.setFrame_(win.bounds()); clearOverlay(); win.bringSubviewToFront_(overlay); }
  return overlay;
}

// Restore the real icons and nudge SpringBoard to re-lay-them-out, so they are not left blank/stale.
function restoreHidden() {
  const views = hiddenViews; hiddenViews = [];
  for (const v of views) { try { v.setHidden_(false); } catch (e) {} }
  const list = currentList();
  if (list) { if (has(list, "setNeedsLayout")) list.setNeedsLayout(); if (has(list, "layoutIfNeeded")) list.layoutIfNeeded(); }
}

function startGravity() {
  if (!on || active || ending) return;
  const win = homeWindow(), rf = rootFolder();
  if (!isHomeClear(win, rf)) return;
  const list = ask(rf, "currentIconListView");
  if (!list || ask(list, "isHidden")) return;
  const wantWidgets = pref("widgets") !== false;
  const entries = [];
  for (const v of list.subviews()) {
    if (ask(v, "isHidden") || v.alpha() < 0.05) continue;
    const f = v.frame();
    if (f[2] < 10 || f[3] < 10) continue;
    const ic = ask(v, "icon");
    const isWidget = !!(ic && ask(ic, "isWidgetIcon"));
    if (isWidget && !wantWidgets) continue;
    entries.push({ v, f, isWidget });
  }
  if (!entries.length) return;

  const c = cfg(), ov = getOverlay(win), snaps = [], srcIcons = [];
  for (const e of entries) {
    const img = e.isWidget ? null : (ask(e.v, "_iconImageView") || ask(e.v, "iconImageView"));
    const snapSrc = img || e.v;
    const snap = has(snapSrc, "snapshotViewAfterScreenUpdates:") ? snapSrc.snapshotViewAfterScreenUpdates_(!!e.isWidget) : null;
    if (!snap) continue;
    const rect = img ? img.convertRect_toView_(img.bounds(), win) : list.convertRect_toView_(e.f, win);
    snap.setFrame_(rect);
    snap.setUserInteractionEnabled_(false);
    ov.addSubview_(snap);
    snaps.push({ view: snap, center: [rect[0] + rect[2] / 2, rect[1] + rect[3] / 2] });
    srcIcons.push(e.v);
  }
  if (!snaps.length) return;

  try {
    ov.setHidden_(false);
    // Interactive: capture touches (blocks page scrolling) and enable finger dragging.
    ov.setUserInteractionEnabled_(!!(c.drag && canInteract()));
    const views = snaps.map(it => it.view), anim = cls("UIDynamicAnimator").alloc().initWithReferenceView_(ov);
    const grav = cls("UIGravityBehavior").alloc().initWithItems_(views), col = cls("UICollisionBehavior").alloc().initWithItems_(views);
    const body = cls("UIDynamicItemBehavior").alloc().initWithItems_(views);
    const tInset = has(win, "safeAreaInsets") ? Math.max(0, win.safeAreaInsets()[0] - 8) : 0;
    grav.setGravityDirection_([0, c.strength]);
    col.setTranslatesReferenceBoundsIntoBoundaryWithInsets_([tInset, 0, bottomInset(win), 0]);
    body.setElasticity_(c.bounce); body.setFriction_(0.35); body.setResistance_(0.08);
    body.setAngularResistance_(0.12); body.setAllowsRotation_(true);
    anim.addBehavior_(grav); anim.addBehavior_(col); anim.addBehavior_(body);

    for (const it of snaps) {
      body.addLinearVelocity_forItem_([(Math.random() - 0.5) * 180, -Math.random() * 140], it.view);
      body.addAngularVelocity_forItem_((Math.random() - 0.5) * 4.5, it.view);
    }

    for (const v of srcIcons) { whenGone(v, "setHidden:", 0); hiddenViews.push(v); v.setHidden_(true); }
    runId += 1; active = true; ticks = 0; startedAt = Date.now(); lastG = [0, c.strength];
    session = { id: runId, win, rf, animator: anim, gravity: grav, body: body, items: snaps,
      page: ask(rf, "currentPageIndex"), limit: c.limit, strength: c.strength, tilt: c.tilt,
      dragAttach: null, touchStart: null, touchMoved: 0, wasGrab: false };
    startMotion(c.tilt);
    startLoop(runId);
  } catch (e) {
    stopGravity(true);
    throw e;
  }
}

function startMotion(wantTilt) {
  if (!wantTilt) return;
  const cm = cls("CMMotionManager");
  if (!cm) return;
  if (!motion) motion = cm.alloc().init();
  if (!has(motion, "isDeviceMotionAvailable") || !motion.isDeviceMotionAvailable()) return;
  motion.setDeviceMotionUpdateInterval_(0.125);
  motion.startDeviceMotionUpdates();
}
function stopMotion() { if (motion && has(motion, "isDeviceMotionActive") && motion.isDeviceMotionActive()) motion.stopDeviceMotionUpdates(); }

function shakeThreshold() { return 3.0 - numPref("shakeSens", 6, 1, 10) * 0.15; }
function startShakeMonitor() {
  if (shakeTimer) return;
  const cm = cls("CMMotionManager");
  if (!cm) return;
  if (!shakeMotion) shakeMotion = cm.alloc().init();
  if (!has(shakeMotion, "isAccelerometerAvailable") || !shakeMotion.isAccelerometerAvailable()) { log("Gravity: no accelerometer"); return; }
  shakeMotion.setAccelerometerUpdateInterval_(0.05);
  shakeMotion.startAccelerometerUpdates();
  lastShakeAt = 0;
  shakeTimer = every(0.05, () => {
    try {
      const d = ask(shakeMotion, "accelerometerData"), a = d && ask(d, "acceleration");
      if (!a || a.length < 3) return;
      const mag = Math.hypot(a[0], a[1], a[2]), now = Date.now();
      if (mag >= shakeThreshold() && now - lastShakeAt > 1200) { lastShakeAt = now; toggle(); }
    } catch (e) { log("Gravity: shake", String(e)); }
  });
}
function stopShakeMonitor() {
  if (shakeTimer) { shakeTimer(); shakeTimer = null; }
  if (shakeMotion && has(shakeMotion, "isAccelerometerActive") && shakeMotion.isAccelerometerActive()) shakeMotion.stopAccelerometerUpdates();
}

function stopLoop() { if (stopTimer) { stopTimer(); stopTimer = null; } }
function pollTilt(s) {
  if (!s.tilt || !motion) return;
  const dm = ask(motion, "deviceMotion"), g = dm && ask(dm, "gravity");
  if (!g || g.length < 2) return;
  const nx = g[0] * s.strength, ny = -g[1] * s.strength;
  if (!lastG || Math.hypot(nx - lastG[0], ny - lastG[1]) > 0.04) { lastG = [nx, ny]; s.gravity.setGravityDirection_([nx, ny]); }
}
function startLoop(id) {
  stopLoop();
  stopTimer = every(0.125, () => {
    try {
      if (!active || !session || session.id !== id) return stopLoop();
      if (!on) return stopGravity(true);
      if ((Date.now() - startedAt) / 1000 >= session.limit) return stopGravity(false);
      pollTilt(session);
      // Don't bail just because the page index "changed" while we hold touches still; only bail if
      // the home environment is genuinely gone (an app opened, folder, switcher, lock).
      if (++ticks % 4 === 0 && !isHomeClear(session.win, session.rf)) stopGravity(true);
    } catch (e) { log("Gravity: loop", String(e)); stopGravity(true); }
  });
}

function wrapAngle(a) { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; }
function springAnim(key, from, to) {
  const anim = cls("CASpringAnimation").animationWithKeyPath_(key);
  anim.setFromValue_(from); anim.setToValue_(to);
  anim.setMass_(1); anim.setStiffness_(240); anim.setDamping_(22);
  anim.setRemovedOnCompletion_(true);
  const d = Number(anim.settlingDuration());
  anim.setDuration_(Number.isFinite(d) && d > 0 ? d : 0.6);
  return anim;
}
function springBack(s, done) {
  const springCls = cls("CASpringAnimation"), nsVal = cls("NSValue");
  let maxDur = 0.55;
  for (const it of s.items) {
    const v = it.view, fromPos = v.center(), tr = v.transform(), layer = v.layer();
    const fromAng = wrapAngle(Math.atan2(tr[1], tr[0]));
    v.setCenter_(it.center);
    v.setTransform_([1, 0, 0, 1, 0, 0]);
    if (springCls && nsVal && layer) {
      const pa = springAnim("position", nsVal.valueWithCGPoint_(fromPos), nsVal.valueWithCGPoint_(it.center));
      layer.addAnimation_forKey_(pa, "gravityPos");
      if (pa.duration() > maxDur) maxDur = pa.duration();
      if (Math.abs(fromAng) > 0.005) {
        const ra = springAnim("transform.rotation.z", fromAng, 0);
        layer.addAnimation_forKey_(ra, "gravityRot");
        if (ra.duration() > maxDur) maxDur = ra.duration();
      }
    }
  }
  after(Math.min(maxDur, 1.2) + 0.04, done);
}

function stopGravity(instant) {
  const s = session;
  stopLoop(); stopMotion();
  active = false; session = null; lastG = null;
  // Stop eating touches immediately so apps are tappable again even if cleanup lags.
  if (overlay) { try { overlay.setUserInteractionEnabled_(false); } catch (e) {} }
  if (s) {
    if (s.dragAttach) { try { s.animator.removeBehavior_(s.dragAttach); } catch (e) {} }
    try { s.animator.removeAllBehaviors(); } catch (e) {}
  }
  if (instant || !s) {
    if (instant) { runId += 1; restoreHidden(); try { clearOverlay(); } catch (e) {} ending = false; }
    return;
  }
  const id = s.id;
  ending = true;
  // Guaranteed cleanup even if the spring callback never runs.
  after(1.8, () => { if (ending) safely("safety", () => { restoreHidden(); clearOverlay(); ending = false; }); });
  springBack(s, () => {
    try {
      restoreHidden();
      after(0.05, () => { try { clearOverlay(); } catch (e) {} ending = false; });
    } catch (e) {
      log("Gravity: cleanup", String(e));
      restoreHidden(); try { clearOverlay(); } catch (_) {} ending = false;
    }
  });
}

function toggle() { if (on) { if (active) stopGravity(false); else startGravity(); } }
function ensureHook() {
  if (hooked) return true;
  if (!cls(TARGET_CLS)) { log("Gravity: missing", TARGET_CLS); return false; }
  hooked = hook(TARGET_CLS, TARGET_SEL, () => {
    if (!on || triggerQueued) return;
    triggerQueued = true;
    after(0.02, () => { triggerQueued = false; try { if (on) toggle(); } catch (e) { log("Gravity: trigger", String(e)); } });
  });
  if (!hooked) log("Gravity: could not hook", TARGET_CLS, TARGET_SEL);
  return hooked;
}
function detachRecognizer() {
  if (recognizer && hostView) { try { hostView.removeGestureRecognizer_(recognizer); } catch (e) {} }
  recognizer = null; hostView = null;
}
function attachRecognizer() {
  const win = homeWindow();
  if (!win) return false;
  if (recognizer && sameObj(hostView, win)) return true;
  detachRecognizer();
  if (!target) target = cls(TARGET_CLS).alloc().init();
  const tap = cls("UITapGestureRecognizer").alloc().initWithTarget_action_(target, TARGET_SEL);
  tap.setNumberOfTouchesRequired_(2); tap.setNumberOfTapsRequired_(2);
  tap.setCancelsTouchesInView_(false); tap.setDelaysTouchesBegan_(false); tap.setDelaysTouchesEnded_(false);
  win.addGestureRecognizer_(tap);
  recognizer = tap; hostView = win;
  return true;
}
function apply() {
  try {
    if (!on) { triggerQueued = false; stopGravity(true); detachRecognizer(); stopShakeMonitor(); return; }
    const wantTap = pref("tapTrigger") === true;
    const wantShake = pref("shakeTrigger") !== false;
    if (active) stopGravity(true);
    if (wantTap) {
      if (!ensureHook()) return;
      if (!attachRecognizer()) return after(1, () => { if (on) apply(); });
    } else { detachRecognizer(); }
    if (wantShake) startShakeMonitor(); else stopShakeMonitor();
    if (!ready) { ready = true; log("Gravity", VERSION, canInteract() ? "ready (interactive)" : "ready", "drag=" + (pref("drag") !== false)); }
  } catch (e) { log("Gravity:", String(e)); stopGravity(true); }
}

onPrefs(() => { if (on) apply(); });
onSwitch(v => { on = !!v; apply(); });
after(1, apply);
