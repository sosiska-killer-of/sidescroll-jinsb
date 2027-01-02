// node --test      A small stand-in for SpringBoard and for jinsb's engine. It proves the script's logic, not iOS.
"use strict";
const test = require("node:test"), assert = require("node:assert"), fs = require("node:fs"), path = require("node:path");
const SOURCE = fs.readFileSync(path.join(__dirname, "..", "gravity.js"), "utf8");

function world({ prefs = {}, engine = true } = {}) {
  const w = { prefs, logs: [], timers: [], hooks: {}, made: {}, behaviors: new Set(), mode: 1, page: 1, layouts: 0, accel: [0, -1, 0], now: 1e6 };
  // Objects answer to known selectors only, as the engine does.
  function object(kinds, methods = {}) {
    const all = { class: () => ({ toString: () => kinds[0] }), isKindOfClass_: c => kinds.includes(c.name_), isEqual_: o => o === self, respondsToSelector_: s => s.replace(/:/g, "_") in all, ...methods };
    const self = new Proxy({}, { get: (t, k) => { if (k === "name_") return all.name_; if (typeof k !== "string") return undefined; if (!(k in all)) throw new Error(`no method ${k} on ${kinds[0]}`); return all[k]; } });
    return self;
  }
  const classes = {}, define = (name, methods = {}) => classes[name] = object(["Class"], { name_: name, ...methods });
  const maker = (name, inits) => define(name, { alloc: () => object(["Raw"], inits) });
  const switchable = (kinds, more) => { let yes = true; return object(kinds, { isEnabled: () => yes, setEnabled_: v => { yes = v; }, ...more }); };

  function view(kinds, frame, more = {}) {
    let center = [frame[0] + frame[2] / 2, frame[1] + frame[3] / 2], transform = [1, 0, 0, 1, 0, 0], scrolls = true;
    const gestures = more.gestures || [], animations = new Set();
    return object([...kinds, "UIView"], { bounds: () => [0, 0, frame[2], frame[3]], center: () => center, setCenter_: p => { center = p; }, transform: () => transform, setTransform_: t => { transform = t; },
      isHidden: () => false, alpha: () => 1, superview: () => more.parent || null, gestureRecognizers: () => gestures.length ? gestures : null,
      addGestureRecognizer_: g => { gestures.push(g); }, removeGestureRecognizer_: g => { gestures.splice(gestures.indexOf(g), 1); }, convertRect_toView_: () => frame,
      layer: () => object(["CALayer"], { addAnimation_forKey_: (a, k) => { animations.add(k); }, removeAnimationForKey_: k => { animations.delete(k); } }),
      ...(kinds.includes("UIScrollView") ? { isScrollEnabled: () => scrolls, setScrollEnabled_: v => { scrolls = v; } } : {}), ...more.methods });
  }
  w.searchPan = switchable(["UIPanGestureRecognizer"]); w.otherTap = switchable(["UITapGestureRecognizer"]);
  w.window = view(["SBHomeScreenWindow"], [0, 0, 400, 800], { gestures: [w.otherTap], methods: { safeAreaInsets: () => [58, 0, 34, 0], windowScene: () => null } });
  w.scroll = view(["SBIconScrollView", "UIScrollView"], [0, 0, 400, 800], { parent: w.window, gestures: [w.searchPan] });
  const icon = (x, y, widget) => view(["SBIconView"], [x, y, widget ? 160 : 60, widget ? 160 : 60], { methods: { icon: () => object(["SBIcon"], { isWidgetIcon: () => !!widget }) } });
  w.icons = [icon(20, 100), icon(120, 100), icon(20, 200, true)]; w.home = w.icons.map(v => v.center());
  const layoutNow = self => { w.layouts++; w.icons.forEach((v, i) => v.setCenter_(w.home[i])); };
  w.layout = () => { const h = w.hooks["SBIconListView layoutIconsNow"]; return h ? h(w.list, layoutNow) : layoutNow(); };
  w.list = view(["SBIconListView"], [0, 60, 400, 600], { parent: w.scroll, methods: { subviews: () => [...w.icons, view(["Other"], [0, 0, 90, 90])], setIconsNeedLayout() {}, layoutIconsNow: () => w.layout() } });
  const rf = object(["SBRootFolderController"], { currentIconListView: () => w.list, currentPageIndex: () => w.page });
  define("SBIconController", { sharedInstance: () => object(["SBIconController"], { iconManager: () => object(["M"], { rootFolderController: () => rf, isEditing: () => false }) }) });
  define("SBLockScreenManager", { sharedInstance: () => object(["L"], { isUILocked: () => w.mode !== 1 }) });
  define("UIApplication", { sharedApplication: () => object(["UIApplication"], { windows: () => [w.window] }) });
  for (const n of ["UIScrollView", "UIPanGestureRecognizer", "SBIconView"]) define(n);

  const settable = (names, more = {}) => Object.fromEntries([...names.map(n => [`set${n}_`, () => {}]), ...Object.entries(more)]);
  const items = (name, more) => maker(name, { initWithItems_: list => w[name] = object([name], more(list)) });
  maker("UIDynamicAnimator", { initWithReferenceView_: v => { assert.equal(v, w.list); return object(["UIDynamicAnimator"], { addBehavior_: b => { if (w.fail === b.class().toString()) throw new Error("no"); w.behaviors.add(b); }, removeBehavior_: b => { w.behaviors.delete(b); }, removeAllBehaviors: () => w.behaviors.clear() }); } });
  items("UIGravityBehavior", list => ({ items: () => list, setGravityDirection_: d => { w.direction = d; } }));
  items("UICollisionBehavior", () => ({ setTranslatesReferenceBoundsIntoBoundaryWithInsets_: e => { w.edges = e; } }));
  items("UIDynamicItemBehavior", () => settable(["Elasticity", "Friction", "Resistance", "AngularResistance", "AllowsRotation"], { addLinearVelocity_forItem_() {}, addAngularVelocity_forItem_() {} }));
  define("UIRegion", { infiniteRegion: () => object(["UIRegion"]) });
  define("UIFieldBehavior", { radialGravityFieldWithPosition_: p => { const f = { at: p, items: [] }; w.field = f; return object(["UIFieldBehavior"], settable(["Region", "Strength", "MinimumRadius"], { setPosition_: q => { f.at = q; }, addItem_: v => { f.items.push(v); } })); } });
  maker("UILongPressGestureRecognizer", { initWithTarget_action_: (t, sel) => { assert.ok(t.respondsToSelector_(sel)); return w.finger = switchable(["UILongPressGestureRecognizer"], { setMinimumPressDuration_: s => { w.hold = s; }, setAllowableMovement_() {}, state: () => w.touch.state, locationInView_: v => { assert.equal(v, w.list); return w.touch.at; },
    fire: () => t[sel.replace(/:/g, "_")](w.finger) }); } });
  maker("CMMotionManager", { init: () => { let d = false, a = false; return object(["CMMotionManager"], { isDeviceMotionAvailable: () => true, setDeviceMotionUpdateInterval_() {}, startDeviceMotionUpdates: () => { d = true; }, isDeviceMotionActive: () => d, stopDeviceMotionUpdates: () => { d = false; }, deviceMotion: () => d ? object(["D"], { gravity: () => w.tilt || [0, -1, 0] }) : null,
    isAccelerometerAvailable: () => true, setAccelerometerUpdateInterval_() {}, startAccelerometerUpdates: () => { a = true; }, isAccelerometerActive: () => a, stopAccelerometerUpdates: () => { a = false; }, accelerometerData: () => a ? object(["A"], { acceleration: () => w.accel }) : null }); } });
  define("NSValue", { valueWithCGPoint_: p => p });
  define("CASpringAnimation", { animationWithKeyPath_: () => object(["CASpringAnimation"], settable(["FromValue", "ToValue", "Mass", "Stiffness", "Damping", "RemovedOnCompletion", "Duration"], { settlingDuration: () => 0.7, duration: () => 0.7 })) });

  const timer = (s, fn, again) => { const t = { at: w.now + s * 1000, s, fn, again }; w.timers.push(t); return () => { w.timers = w.timers.filter(x => x !== t); }; };
  const api = { cls: n => classes[n] || null, log: (...a) => w.logs.push(a.join(" ")), pref: k => k in w.prefs ? w.prefs[k] : null, after: (s, fn) => { timer(s, fn, false); }, every: (s, fn) => timer(s, fn, true),
    onPrefs: fn => { w.onPrefs = fn; }, onSwitch: fn => { w.onSwitch = fn; }, whenGone() {}, hook: (c, s, fn) => { w.hooks[`${c} ${s}`] = fn; return true; },
    // As ownClass() in jinsb/resident.js: each method is [type encoding, (self, orig, ...args) => ...].
    newClass: engine ? (name, above, methods) => { for (const m of Object.values(methods)) { assert.ok(Array.isArray(m) && /^v\d+@0:8/.test(m[0]) && typeof m[1] === "function", "newClass wants [types, fn]"); }
      return object(["Class"], { alloc: () => object(["Raw"], { init: () => { const o = object([name], Object.fromEntries(Object.entries(methods).map(([s, [, fn]]) => [s.replace(/:/g, "_"), (...a) => fn(o, () => 0, ...a)]))); return o; } }) }); } : undefined,
    Date: { now: () => w.now } };
  new Function(...Object.keys(api), SOURCE)(...Object.values(api));
  w.run = seconds => { const end = w.now + seconds * 1000; for (;;) { const t = w.timers.filter(x => x.at <= end).sort((a, b) => a.at - b.at)[0]; if (!t) break; w.now = Math.max(w.now, t.at); if (t.again) t.at += t.s * 1000; else w.timers.splice(w.timers.indexOf(t), 1); t.fn(); } w.now = end; };
  w.shake = () => { w.accel = [3, 0, 0]; w.run(0.06); w.accel = [0, -1, 0]; w.run(0.06); };
  w.hand = (state, at) => { w.touch = { state, at }; w.finger.fire(); };
  w.fall = () => w.icons.forEach((v, i) => { v.setCenter_([50 * i, 550]); v.setTransform_([0, 1, -1, 0, 0, 0]); });
  w.atHome = () => w.icons.every((v, i) => String(v.center()) === String(w.home[i]) && String(v.transform()) === "1,0,0,1,0,0");
  w.free = () => w.scroll.isScrollEnabled() && w.searchPan.isEnabled() && w.otherTap.isEnabled();
  w.errors = () => w.logs.filter(l => !/ready$/.test(l));
  w.run(2); return w;
}

test("a shake drops the real icons, another one sends them home", () => {
  const w = world(); w.shake();
  assert.deepEqual(w.UIGravityBehavior.items(), w.icons); assert.equal(w.behaviors.size, 3);
  assert.deepEqual(w.edges.map(Number), [0, 0, 0, 0]);
  w.fall(); w.run(1.5); w.shake(); w.run(1.5);
  assert.ok(w.atHome()); assert.equal(w.behaviors.size, 0); assert.ok(w.layouts > 0); assert.deepEqual(w.errors(), []);
  w.shake(); assert.equal(w.behaviors.size, 3);      // and it starts again
});
test("pages and Search do not take the finger while it runs, taps still work, and all is given back", () => {
  const w = world(); w.shake();
  assert.equal(w.scroll.isScrollEnabled(), false); assert.equal(w.searchPan.isEnabled(), false); assert.ok(w.otherTap.isEnabled()); assert.ok(w.hold > 0);
  w.run(1.5); w.shake(); assert.ok(w.free()); assert.equal(w.finger.isEnabled(), false);
});
test("a finger pulls every icon to where it is, until it is lifted", () => {
  const w = world(); w.shake(); w.hand(1, [10, 20]);
  assert.equal(w.behaviors.size, 4); assert.deepEqual(w.field.items, w.icons); assert.deepEqual(w.field.at, [10, 20]);
  w.hand(2, [90, 300]); assert.deepEqual(w.field.at, [90, 300]); assert.equal(w.behaviors.size, 4);
  w.hand(3, [90, 300]); assert.equal(w.behaviors.size, 3); w.hand(1, [5, 5]); assert.equal(w.behaviors.size, 4); assert.deepEqual(w.errors(), []);
});
test("the time limit ends it, but not out of the hand", () => {
  const w = world({ prefs: { limit: 5 } }); w.shake(); w.hand(1, [10, 20]); w.fall(); w.run(7); assert.equal(w.behaviors.size, 4);
  w.hand(3, [10, 20]); w.run(2); assert.equal(w.behaviors.size, 0); assert.ok(w.atHome() && w.free());
});
test("an app that opens, another page and the switch end it at once", () => {
  for (const end of [w => { w.mode = 2; w.run(0.6); }, w => { w.page = 2; w.run(0.6); }, w => w.onSwitch(false)]) { const w = world(); w.shake(); w.fall(); end(w); assert.ok(w.atHome() && w.free()); assert.equal(w.behaviors.size, 0); }
});
test("SpringBoard cannot lay the icons out in the middle of it", () => {
  const w = world(); w.shake(); w.fall(); w.list.layoutIconsNow(); assert.equal(w.layouts, 0); assert.ok(!w.atHome());
});
test("a failure in the middle of the start leaves nothing behind", () => {
  const w = world(); w.fail = "UIDynamicItemBehavior"; w.shake(); assert.ok(w.atHome() && w.free()); assert.equal(w.behaviors.size, 0); assert.match(w.errors()[0], /start/);
});
test("settings: no finger, no widgets; and without newClass the icons still fall", () => {
  const w = world({ prefs: { finger: false, widgets: false } }); w.shake(); assert.ok(w.free()); assert.equal(w.finger, undefined); assert.equal(w.UIGravityBehavior.items().length, 2);
  const old = world({ engine: false }); old.shake(); assert.equal(old.behaviors.size, 3); assert.match(old.errors()[0], /Stay without jinsb/); old.run(1.5); old.shake(); assert.ok(old.free());
});
