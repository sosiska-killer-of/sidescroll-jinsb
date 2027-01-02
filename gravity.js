// Gravity for jinsb — GPL-3.0; see LICENSE-GPL-3.0.txt. The rest of this repository remains MIT.
// Derived from Jamie's "Gravity" tweak (https://github.com/jamie950315/jinsb-tweaks), GPL-3.0.
// How the finger works follows "Finger Gravity" of Kritanta's Gravitation (the idea; the code is new).
//
// The physics moves SpringBoard's own icon views, not pictures of them: they can still be tapped, and badges, the clock,
// the calendar and widgets stay live. Nothing is added to the page; the end puts every icon back and lets the page lay out.
const VERSION = "0.5.0";
const TARGET_CLS = "SBReachabilityTestRecipe", TARGET_SEL = "handleVolumeIncrease";
const FINGER_CLS = "SideScrollGravityFinger", FINGER_SEL = "gravityFinger:";
const HOLD = 0.12;                               // seconds: a shorter touch is a tap, and opens the app
const PULL = 100, PULL_RADIUS = 100;             // the field at the finger, as strong as the original's
const has = (o, s) => !!o && !!o.respondsToSelector_(s);
const ask = (o, s) => has(o, s) ? o[s]() : null;
const shared = n => { const c = cls(n); return c ? c.sharedInstance() : null; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const sameObj = (a, b) => !!a && !!b && (a === b || (has(a, "isEqual:") && !!a.isEqual_(b)));
const numPref = (k, d, lo, hi) => { const v = Number(pref(k)); return Number.isFinite(v) ? clamp(v, lo, hi) : d; };
const safely = (what, fn) => { try { return fn(); } catch (e) { log("Gravity:", what, String(e)); return null; } };
const cfg = () => ({
  tilt: pref("tilt") !== false,
  finger: pref("finger") !== false,
  widgets: pref("widgets") !== false,
  bounce: numPref("bounce", 45, 0, 80) / 100,
  strength: numPref("strength", 100, 30, 200) / 100,
  limit: numPref("limit", 20, 5, 60),
});

let on = true, ready = false, hooked = false, active = false, ending = false, triggerQueued = false;
let runId = 0, ticks = 0, startedAt = 0, stopTimer = null, motion = null, lastG = null;
let target = null, recognizer = null, hostView = null, session = null, layoutHooked = false;
let finger = null, fingerTarget = null, fingerHost = null;
// Shake trigger: a dedicated accelerometer manager that runs whenever the tweak is applied.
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

// ---------------- the finger ----------------
// A finger that stays on the screen pulls all icons towards it. A long press that begins after HOLD seconds, however far the
// finger has moved by then, leaves a quick tap to the icon below and takes everything else.
function fingerMoved(g) {
  const s = session; if (!active || !s) return;
  const state = Number(g.state());               // 1 began, 2 changed, 3 and above: over
  if (state > 2) return dropField(s);
  const p = g.locationInView_(s.list);
  if (s.field) { s.field.setPosition_(p); return; }
  const f = cls("UIFieldBehavior").radialGravityFieldWithPosition_(p);
  f.setRegion_(cls("UIRegion").infiniteRegion()); f.setStrength_(PULL); f.setMinimumRadius_(PULL_RADIUS);
  for (const it of s.items) f.addItem_(it.view);
  s.field = f; s.animator.addBehavior_(f);
}
function dropField(s) { const f = s.field; s.field = null; if (f) safely("field", () => s.animator.removeBehavior_(f)); }
function listenToFinger(win) {
  if (typeof newClass !== "function") { log('Gravity: the finger needs jinsb 2.4.0 or later with "Stay without jinsb" on'); return; }
  if (!fingerTarget) fingerTarget = newClass(FINGER_CLS, "NSObject", { [FINGER_SEL]: ["v24@0:8@16", (self, orig, g) => { safely("finger", () => fingerMoved(g)); }] }).alloc().init();
  if (!finger) {
    finger = cls("UILongPressGestureRecognizer").alloc().initWithTarget_action_(fingerTarget, FINGER_SEL);
    finger.setMinimumPressDuration_(HOLD); finger.setAllowableMovement_(10000);
  }
  if (!sameObj(fingerHost, win)) { if (fingerHost) fingerHost.removeGestureRecognizer_(finger); win.addGestureRecognizer_(finger); fingerHost = win; }
  finger.setEnabled_(true);
}

// Pages, and the swipe down to Search, would take the finger first. What is switched off here is noted in s.locked.
function lockScrolling(s) {
  for (let v = s.list; v; v = ask(v, "superview")) {
    if (v.isKindOfClass_(cls("UIScrollView")) && v.isScrollEnabled()) { v.setScrollEnabled_(false); s.locked.push(() => v.setScrollEnabled_(true)); }
    for (const g of v.gestureRecognizers() || [])
      if (g.isKindOfClass_(cls("UIPanGestureRecognizer")) && g.isEnabled()) { g.setEnabled_(false); s.locked.push(() => g.setEnabled_(true)); }
  }
}

// ---------------- start ----------------
// Where the icons may go, as insets of the list: on the screen, below the status bar, above the dock - and inside the list,
// because an icon outside of it could not be tapped.
function edges(win, list) {
  const [, , W, H] = win.bounds(), [x, y, w, h] = list.convertRect_toView_(list.bounds(), win);
  const top = has(win, "safeAreaInsets") ? Math.max(0, win.safeAreaInsets()[0] - 8) : 0;
  return [top - y, -x, y + h - (H - bottomInset(win)), x + w - W].map(v => Math.max(0, v));
}
function keepLayoutAway() {                      // SpringBoard would put the icons back into the grid in the middle of it
  if (layoutHooked) return;
  layoutHooked = hook("SBIconListView", "layoutIconsNow", (self, orig) => active && session && sameObj(self, session.list) ? undefined : orig());
}
function startGravity() {
  if (!on || active || ending) return;
  const win = homeWindow(), rf = rootFolder();
  if (!isHomeClear(win, rf)) return;
  const list = ask(rf, "currentIconListView"), c = cfg(), items = [];
  if (!list || ask(list, "isHidden")) return;
  for (const v of list.subviews()) {
    if (!v.isKindOfClass_(cls("SBIconView")) || ask(v, "isHidden") || v.alpha() < 0.05) continue;
    const b = v.bounds(), icon = ask(v, "icon");
    if (b[2] < 10 || b[3] < 10 || (!c.widgets && icon && ask(icon, "isWidgetIcon"))) continue;
    items.push({ view: v, center: v.center(), transform: v.transform() });
  }
  if (!items.length) return;

  const s = session = { id: ++runId, win, rf, list, items, locked: [], field: null, animator: null, gravity: null, page: ask(rf, "currentPageIndex"), limit: c.limit, strength: c.strength, tilt: c.tilt };
  try {
    keepLayoutAway();
    active = true; ticks = 0; startedAt = Date.now(); lastG = [0, c.strength];
    const all = items.map(it => it.view);
    s.animator = cls("UIDynamicAnimator").alloc().initWithReferenceView_(list);
    s.gravity = cls("UIGravityBehavior").alloc().initWithItems_(all);
    const col = cls("UICollisionBehavior").alloc().initWithItems_(all), body = cls("UIDynamicItemBehavior").alloc().initWithItems_(all);
    s.gravity.setGravityDirection_([0, c.strength]);
    col.setTranslatesReferenceBoundsIntoBoundaryWithInsets_(edges(win, list));
    body.setElasticity_(c.bounce); body.setFriction_(0.35); body.setResistance_(0.08);
    body.setAngularResistance_(0.12); body.setAllowsRotation_(true);
    s.animator.addBehavior_(s.gravity); s.animator.addBehavior_(col); s.animator.addBehavior_(body);
    // Small random push and spin so the icons peel loose rather than dropping flat.
    for (const v of all) {
      body.addLinearVelocity_forItem_([(Math.random() - 0.5) * 180, -Math.random() * 140], v);
      body.addAngularVelocity_forItem_((Math.random() - 0.5) * 4.5, v);
    }
    if (c.finger) { lockScrolling(s); safely("finger", () => listenToFinger(win)); }
    startMotion(c.tilt);
    startLoop(s.id);
  } catch (e) { log("Gravity: start", String(e)); stopGravity(true); }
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
  const nx = g[0] * s.strength, ny = -g[1] * s.strength; // CoreMotion +y is up, UIKit +y is down
  if (!lastG || Math.hypot(nx - lastG[0], ny - lastG[1]) > 0.04) { lastG = [nx, ny]; s.gravity.setGravityDirection_([nx, ny]); }
}
function startLoop(id) {
  stopLoop();
  stopTimer = every(0.125, () => {
    try {
      const s = session;
      if (!active || !s || s.id !== id) return stopLoop();
      if (!on) return stopGravity(true);
      if (!s.field && (Date.now() - startedAt) / 1000 >= s.limit) return stopGravity(false);      // (not out of the user's hand)
      pollTilt(s);
      if (++ticks % 4 === 0 && (!isHomeClear(s.win, s.rf) || ask(s.rf, "currentPageIndex") !== s.page)) stopGravity(true);
    } catch (e) { log("Gravity: loop", String(e)); stopGravity(true); }
  });
}

// ---------------- and back ----------------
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
function goHome(it, animated) {                  // returns how long it takes
  const v = it.view, from = v.center(), tr = v.transform(), layer = v.layer();
  v.setTransform_(it.transform); v.setCenter_(it.center);
  if (!animated) { layer.removeAnimationForKey_("gravityPos"); layer.removeAnimationForKey_("gravityRot"); return 0; }
  const point = p => cls("NSValue").valueWithCGPoint_(p), pa = springAnim("position", point(from), point(it.center));
  let seconds = Number(pa.duration()); layer.addAnimation_forKey_(pa, "gravityPos");
  const angle = wrapAngle(Math.atan2(tr[1], tr[0]));
  if (Math.abs(angle) > 0.005) { const ra = springAnim("transform.rotation.z", angle, 0); layer.addAnimation_forKey_(ra, "gravityRot"); seconds = Math.max(seconds, Number(ra.duration())); }
  return seconds;
}
function layOut(list) { if (has(list, "setIconsNeedLayout")) list.setIconsNeedLayout(); if (has(list, "layoutIconsNow")) list.layoutIconsNow(); }
// Each step on its own: whatever fails, the pages scroll again and every icon goes home.
function stopGravity(instant) {
  const s = session;
  stopLoop(); safely("motion", stopMotion);
  active = false; session = null; lastG = null;
  if (finger) safely("finger", () => finger.setEnabled_(false));
  if (!s) return;
  if (s.animator) safely("animator", () => s.animator.removeAllBehaviors());
  for (const unlock of s.locked) safely("unlock", unlock);
  let seconds = 0;
  for (const it of s.items) seconds = Math.max(seconds, safely("home", () => goHome(it, !instant)) || 0);
  if (instant) { safely("layout", () => layOut(s.list)); return; }
  ending = true;
  after(Math.min(seconds, 1.2) + 0.05, () => { ending = false; safely("layout", () => layOut(s.list)); });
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
    if (!ready) { ready = true; log("Gravity", VERSION, "ready"); }
  } catch (e) { log("Gravity:", String(e)); stopGravity(true); }
}

onPrefs(() => { if (on) apply(); });
onSwitch(v => { on = !!v; apply(); });
after(1, apply);
