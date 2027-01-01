// node --test      A small stand-in for an app and for jinsb's engine. It proves the script's logic, not iOS.
"use strict";
const test = require("node:test"), assert = require("node:assert"), fs = require("node:fs"), path = require("node:path");
const SOURCE = fs.readFileSync(path.join(__dirname, "..", "tweak.js"), "utf8");

function world({ access = 3, plist = "text", engine = true, saved = {}, scroll = {}, pages = false, delegate = null, bundle = "test.app", prefs = {}, cell = null, gestures = [], config = ["button: cameraCapture; x", "button: volumeUp;"] } = {}) {
  const w = { hooks: {}, logs: [], timers: [], now: 1000, calls: [], defaults: { ...saved }, notes: {}, hidOn: false, blocks: [], running: false, interrupted: false, asked: 0, toasts: [], offsets: [] };
  const objects = new Map(), classes = new Map(); let next = 0x1000n;
  // Objects answer to known selectors only, with the right number of arguments, as the engine does.
  function object(kind, methods = {}) {
    const all = { class: () => ({ toString: () => kind[0] }), isEqual_: o => o === self, isKindOfClass_: c => !!c && kind.includes(c.name_), respondsToSelector_: s => s.replace(/:/g, "_") in all, ...methods }, p = next; next += 16n;
    const send = (name, args) => { const key = name.replace(/:/g, "_"), f = all[key]; if (!f) throw new Error("no method " + name + " on " + kind[0]); const colons = (key.replace(/^_+/, "").match(/_/g) || []).length; if (colons !== args.length) throw new Error(name + " takes " + colons); return f(...args) ?? null; };
    const self = new Proxy({}, { set() { throw new Error("no properties"); }, get: (t, k) => k === "call" ? (s, ...a) => send(s, a) : k === "p_" ? p : k === "name_" ? kind.className : k === "toString" || k === Symbol.toPrimitive ? () => all.description ? all.description() : "<" + kind[0] + ">" : typeof k === "string" && k !== "then" ? (...a) => send(k, a) : undefined });
    objects.set(p, self); return self;
  }
  const cls = name => classes.get(name) || null;
  const define = (name, methods) => { const kind = ["Class"]; kind.className = name; const c = object(kind, methods); classes.set(name, c); return c; };
  const maker = (name, make) => define(name, { alloc: () => object(["Raw"], make) });

  function view(kind, frame, methods = {}) {
    const v = object(kind, { frame: () => frame, bounds: () => [0, 0, frame[2], frame[3]], setFrame_: f => { frame = f; }, window: () => w.window, superview: () => v_.parent, nextResponder: () => v_.parent, gestureRecognizers: () => v_.gestures || null, isHidden: () => false, alpha: () => 1, interactions: () => v_.interactions.slice(), convertRect_toView_: r => [frame[0], frame[1], r[2], r[3]],
      addInteraction_: i => { v_.interactions.push(i); if (i === w.capture) { w.owner = v; v_.interactions.push(w.buttons = buttons()); } }, removeInteraction_: i => { v_.interactions = v_.interactions.filter(x => x !== i && x !== w.buttons); w.owner = null; },
      insertSubview_atIndex_: s => { parts.get(s).parent = v; }, addSubview_: s => { w.toasts.push(parts.get(s).text); }, removeFromSuperview: () => { v_.parent = null; }, setAutoresizingMask_() {}, ...methods }), v_ = { parent: null, interactions: [] };
    parts.set(v, v_); return v;
  }
  const parts = new Map();
  const set = list => object(["NSSet"], { allObjects: () => list, isEqual_: o => JSON.stringify(o.allObjects().map(String)) === JSON.stringify(list.map(String)) });
  const buttons = () => { let now = set(config.map(text => object(["Config"], { description: () => text }))); return object(["_UIPhysicalButtonInteraction"], { _configurations: () => now, _setConfigurations_: s => { now = s; w.configured = s.allObjects().map(String); } }); };

  // the app
  const S = { offset: [0, 0], size: [400, 5000], paging: false, ...scroll };
  const controller = (kind, v, more = {}) => object(kind, { view: () => v, presentedViewController: () => null, childViewControllers: () => [], isViewLoaded: () => true, ...more });
  const root = view(["UIView"], [0, 0, 400, 800]), second = view(["UIView"], [0, 0, 400, 800]);
  w.window = view(["UIWindow", "UIView"], [0, 0, 400, 800], { rootViewController: () => w.top, hitTest_withEvent_: () => w.hit, convertPoint_toView_: p => p, safeAreaInsets: () => [60, 0, 34, 0], windowLevel: () => 0 });
  const feed = object(["IGSundialFeedViewController"], { nextResponder: () => null, performTailLoadIfNecessary: () => w.tail?.() });
  w.list = view(["UICollectionView", "UIScrollView", "UIView"], [0, 0, 400, 800], { contentOffset: () => S.offset, contentSize: () => S.size, adjustedContentInset: () => [0, 0, 0, 0], isScrollEnabled: () => true, isUserInteractionEnabled: () => true, isPagingEnabled: () => S.paging, decelerationRate: () => 0.998, isTracking: () => !!w.touching, visibleCells: () => cell ? [w.cell] : [], nextResponder: () => feed, delegate: () => w.delegate, setContentOffset_animated_: (o, a) => { S.offset = o; w.offsets.push([...o, a]); } });
  w.cell = view(["UICollectionViewCell", "UIView"], [0, 0, 400, cell || 100]); parts.get(w.cell).parent = w.list;
  parts.get(w.cell).gestures = gestures.map(({ name = "UITapGestureRecognizer", taps, allow = true, enabled = true }) => { let state = 0; const g = object([name, ...(name === "UILongPressGestureRecognizer" ? [] : ["UITapGestureRecognizer"])], { isEnabled: () => enabled, numberOfTapsRequired: () => taps, numberOfTouchesRequired: () => 1, view: () => w.cell, state: () => state, delegate: () => object(["GD"], { gestureRecognizerShouldBegin_: () => allow }), setValue_forKey_: (v, k) => { assert.equal(k, "_state"); state = v; }, locationInView_: v => w.hooks["UITapGestureRecognizer locationInView:"]?.(g, () => [0, 0], v) ?? [0, 0],
    valueForKey_: k => { assert.equal(k, "_targets"); return [object(["UIGestureRecognizerTarget"], { _sendActionWithGestureRecognizer_: x => { w.onTap?.(); w.calls.push(`tap ${taps} state ${x.state()} at ${x.locationInView_(w.cell)}`); } })]; } }); return g; });
  w.delegate = delegate && object(["Delegate"], delegate(w)); w.hit = pages ? null : cell || gestures.length ? w.cell : w.list;
  w.top = controller(["UIViewController"], root); w.second = controller(["UIViewController"], second);
  if (pages) { const page = n => controller(["UIViewController"], root, { n: () => n }); let at = page(0);
    w.source = object(["Source"], { pageViewController_viewControllerAfterViewController_: (p, c) => page(c.n() + 1), pageViewController_viewControllerBeforeViewController_: () => null });
    w.top = controller(["UIPageViewController", "UIViewController"], root, { dataSource: () => w.source, delegate: () => object(["D"], { pageViewController_didFinishAnimating_previousViewControllers_transitionCompleted_: () => w.calls.push("turned") }), viewControllers: () => [at], childViewControllers: () => [at], setViewControllers_direction_animated_completion_: (l, d, a, done) => { at = l[0]; w.calls.push("page " + at.n() + " " + d); done.fn(); } }); }
  const application = object(["UIApplication"], { applicationState: () => w.appState ?? 0, _touchesEvent: () => object(["UITouchesEvent"], { allTouches: () => w.onScreen ? set([object(["UITouch"], { phase: () => w.onScreen - 1 })]) : set([]) }), connectedScenes: () => set([object(["UIWindowScene"], { activationState: () => 0, keyWindow: () => w.window, windows: () => [w.window] })]) });

  // iOS
  define("UIApplication", { sharedApplication: () => application });
  define("NSBundle", { bundleWithPath_: () => object(["NSBundle"], { load: () => true }), mainBundle: () => object(["NSBundle"], { bundleIdentifier: () => bundle, objectForInfoDictionaryKey_: () => plist }) });
  for (const n of ["UIWindowScene", "UINavigationController", "UITabBarController", "UIPageViewController", "UIScrollView", "_UIPhysicalButtonInteraction", "UICollectionViewCell", "UITableViewCell", "UITapGestureRecognizer", "UIControl", ...(bundle === "com.burbn.instagram" ? ["IGSundialViewerVideoCell", "IGSundialPlaybackToggle.IGSundialPlaybackToggleView"] : [])]) define(n);
  define("NSRunLoop", { mainRunLoop: () => object(["NSRunLoop"]) });
  define("CADisplayLink", { displayLinkWithTarget_selector_: (o, sel) => { let stop = null; return object(["CADisplayLink"], { addToRunLoop_forMode_: () => { stop = timer(1 / 60, () => made.SideScrollListener[sel][1](null, null, null), true); }, invalidate: () => stop(), setPreferredFrameRateRange_() {} }); } });
  define("NSUserDefaults", { standardUserDefaults: () => object(["NSUserDefaults"], { doubleForKey_: k => w.defaults[k] || 0, boolForKey_: k => !!w.defaults[k], stringForKey_: k => w.defaults[k] || null, setBool_forKey_: (v, k) => { w.defaults[k] = v; }, setDouble_forKey_: (v, k) => { w.defaults[k] = v; }, setObject_forKey_: (v, k) => { w.defaults[k] = v; } }) });
  define("NSNotificationCenter", { defaultCenter: () => object(["NSNotificationCenter"], { removeObserver_: () => { w.notes = {}; }, addObserver_selector_name_object_: (o, s, n) => { w.notes[n] = s; } }) });
  define("NSSet", { setWithObject_: o => set([o]) });
  define("AVCaptureDevice", { authorizationStatusForMediaType_: () => access, defaultDeviceWithDeviceType_mediaType_position_: () => object(["AVCaptureDevice"]) });
  define("AVCaptureDeviceInput", { deviceInputWithDevice_error_: () => { w.asked++; return object(["AVCaptureDeviceInput"]); } });
  maker("AVCapturePhotoOutput", { init: () => object(["AVCapturePhotoOutput"]) });
  let enabled = true; const link = object(["AVCaptureConnection"], { setEnabled_: v => { enabled = v; }, isEnabled: () => enabled });
  maker("AVCaptureSession", { init: () => object(["AVCaptureSession"], { canAddInput_: () => true, addInput_() {}, canAddOutput_: () => true, addOutput_() {}, connections: () => [link], isRunning: () => w.running, isInterrupted: () => w.interrupted, startRunning: () => { w.running = true; }, stopRunning: () => { w.running = false; } }) });
  maker("NSOperationQueue", { init: () => object(["NSOperationQueue"], { setMaxConcurrentOperationCount_() {}, addOperation_: o => o.call("run") }) });
  maker("NSInvocationOperation", { initWithTarget_selector_object_: (t, s) => { let done = false; return object(["NSInvocationOperation"], { run: () => { t.call(s); done = true; }, isFinished: () => done }); } });
  maker("AVCaptureEventInteraction", {});
  maker("UILabel", { init: () => { const l = view(["UILabel", "UIView"], [0, 0, 0, 0], { setText_: t => { parts.get(l).text = t; }, setFont_() {}, setTextAlignment_() {}, setTextColor_() {}, setBackgroundColor_() {}, setAlpha_() {}, sizeThatFits_: () => [100, 20], layer: () => object(["CALayer"], { setCornerRadius_() {}, setMasksToBounds_() {} }) }); return l; } });
  define("UIColor", { whiteColor: () => object(["UIColor"]), colorWithWhite_alpha_: () => object(["UIColor"]) }); define("UIFont", { preferredFontForTextStyle_: () => object(["UIFont"]) });
  define("UIView", { beginAnimations_context_() {}, setAnimationDuration_() {}, commitAnimations() {} });
  const memory = {}; let spot = 1;
  define("NSMutableData", { dataWithLength_: () => { const at = spot++; return object(["NSMutableData"], { mutableBytes: () => at }); } });
  define("NSValue", { valueWithCGPoint_: p => object(["NSValue"], { getValue_size_: at => { memory[at] = p; } }), valueWithBytes_objCType_: at => object(["NSValue"], { CGPointValue: () => memory[at] }) });
  w.memory = memory;

  // jinsb
  prefs = { deadZone: 0, ...prefs };          // (most tests are about what comes after the dead zone)
  const made = {}, known = new Map(), raw = o => o.p_;
  const C = (name, ...args) => {
    for (const a of args) if (typeof a !== "bigint") throw new Error(name + ": not a BigInt");
    switch (name) {
      case "CFAllocatorGetDefault": case "CFRunLoopGetMain": return 1n; case "IOHIDEventSystemClientCreateWithType": return 2n; case "class_getMethodImplementation": return 3n;
      case "IOHIDEventSystemClientRegisterEventCallback": w.calls.push("registered"); return 0n; case "IOHIDEventSystemClientScheduleWithRunLoop": w.hidOn = true; return 0n; case "IOHIDEventSystemClientUnscheduleWithRunLoop": w.hidOn = false; return 0n;
      case "IOHIDEventGetType": return w.eventType ?? 0xabc0000002an; case "CFCopyDescription": return 77n; case "CFRelease": case "objc_release": return 0n; default: throw new Error("C " + name);
    }
  };
  const tools = { C, SEL: () => 5n, CLASS: n => raw(cls(n) || cls("UIView")), keep: v => ({ p: typeof v === "string" ? 6n : raw(v) }), unwrap: v => v, wrap: v => v, nativeAt: p => p === 77n ? w.description : objects.get(p), block: (fn, t) => { assert.equal(t, "@"); const p = next; next += 16n; w.pressBlock = fn; return { p }; },
    m: (p, sel) => sel === "alloc" ? p : (w.capture = object(["AVCaptureEventInteraction"], { view: () => w.owner }), raw(w.capture)) };
  const tweak = { active: true, onSwitch: [] };
  const timer = (s, fn, repeat) => { const t = { at: w.now + s, s, fn, repeat }; w.timers.push(t); return () => { w.timers = w.timers.filter(x => x !== t); }; };
  const api = { cls, pref: k => prefs[k] ?? null, onPrefs() {}, hook: (c, sel, fn) => { w.hooks[c + " " + sel] = fn; return true; }, log: (...a) => w.logs.push(a.join(" ")), after: (s, fn) => { timer(s, fn, false); }, every: (s, fn) => timer(s, fn, true), onSwitch: fn => tweak.onSwitch.push(fn), always: (...a) => { w.calls.push("always " + a.join(" ")); return () => {}; }, views: n => n === "UIScrollView" && !pages ? [w.list] : w.reel && n === "IGSundialViewerVideoCell" ? [w.reel] : w.popup && /PlaybackToggleView$/.test(n) ? [w.popup] : [], callback: fn => ({ fn }), device: {},
    newClass: (name, above, methods) => { made[name] = methods; return define(name, { alloc: () => object(["Raw"], { init: () => object([name, above]), initWithFrame_: f => view([name, above], f) }) }); } };
  if (!engine) { delete api.newClass; delete api.callback; } else known.set("__jinsb", { tools });
  const date = { now: () => w.now * 1000 };
  const G = new Set([...Object.getOwnPropertyNames(globalThis), ...known.keys()].filter(k => !["window", "navigator"].includes(k)));
  const scope = new Proxy(Object.create(null), { has: (t, k) => typeof k === "string" && (k in t || k in api || !G.has(k)), get: (t, k) => typeof k !== "string" ? undefined : k in t ? t[k] : api[k], set: (t, k, v) => { t[k] = v; return true; } });      // as scopeFor() in resident.js
  new Function("__scope", "Date", ...known.keys(), "with (__scope) {" + SOURCE + "\n}")(scope, date, ...known.values());

  w.pass = s => { const end = w.now + s; for (let n = 0; n < 1000; n++) { const t = tweak.active && w.timers.filter(t => t.at <= end + 1e-9).sort((a, b) => a.at - b.at)[0]; if (!t) break; w.now = Math.max(w.now, t.at); if (t.repeat) t.at += t.s; else w.timers = w.timers.filter(x => x !== t); t.fn(); } w.now = end; };
  w.hid = (y, phase = "Changed", touch = 1) => { w.description = `EventType: TouchSensitiveButton\nPhase:   ${phase}\nNormalizedPositionX: nan\nNormalizedPositionY: ${y}\nTouch: ${touch}\nChildEvents:\n  Phase: Ended\n  Touch: 0`; made.SideScrollListener["sideScrollService:event:"][1](null, null, 0, 1234); };
  w.stroke = (from, to, rest = 0.2) => { w.hid(from, "Began"); for (let i = 1; i <= 8; i++) { w.pass(0.004); w.hid(from + (to - from) * i / 8); } w.pass(rest); w.hid("nan", "Changed", 0); w.pass(0.06); };      // the finger rests before it is lifted
  w.flick = (from, to) => { w.hid(from, "Began"); for (let i = 1; i <= 5; i++) { w.pass(0.016); w.hid(from + (to - from) * i / 5); } w.hid("nan", "Changed", 0); w.pass(0.06); };
  w.tap = () => { w.hid("0.1", "Began", 0); w.hid(0.1); w.pass(0.05); w.hid("nan", "Changed", 0); w.pass(0.06); };
  w.down = () => w.pressBlock(object(["AVCaptureEvent"], { phase: () => 0 })); w.up = () => w.pressBlock(object(["AVCaptureEvent"], { phase: () => 1 }));
  w.click = (held = 0.05) => { w.down(); w.pass(held); w.up(); };
  w.note = n => made.SideScrollListener[w.notes[n]]?.[1](null, null, null);
  w.turn = on => { tweak.active = on; tweak.onSwitch.forEach(f => f(on)); };
  w.cover = (kind, frame, more) => view(kind, frame, { ...more, isEnabled: () => true, allTargets: () => set([1]), sendActionsForControlEvents_: n => w.calls.push("button " + n) });
  w.S = S; return w;
}
const ready = o => { const w = world(o); w.pass(0.3); return w; };
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, a + " is not " + b);

test("starts, keeps Camera Control alone and registers once", () => {
  const w = ready(); assert.ok(w.running && w.hidOn); assert.deepEqual(w.configured, ["button: cameraCapture; x"]);
  assert.ok(w.logs.includes("running"), w.logs.join("\n")); assert.ok(w.calls.includes("always SideScrollAnchor hitTest:withEvent: 0"));
  w.note("UIApplicationWillResignActiveNotification"); assert.ok(!w.running && !w.hidOn && !w.owner);
  w.note("UIApplicationDidBecomeActiveNotification"); w.pass(0.2); assert.ok(w.running && w.hidOn); assert.equal(w.calls.filter(c => c === "registered").length, 1);
});
test("a swipe scrolls against the original's direction, and nothing jumps between two contacts", () => {
  const w = ready({ scroll: { offset: [0, 1000] } }); w.stroke(0.3, 0.1); near(w.S.offset[1], 1000 + 0.2 * 1.6 * 800);
  w.pass(1); w.hid(-0.5); w.pass(0.2); near(w.S.offset[1], 1256); w.hid(-0.4); w.pass(0.2); near(w.S.offset[1], 1256 - 0.1 * 1.6 * 800);
  w.hid("inf"); w.hid(0.4); w.pass(0.2); near(w.S.offset[1], 1128);
});
test("scrolling stops at both ends; other HID events are ignored", () => {
  const w = ready(); w.stroke(-0.4, 0.4); assert.equal(w.S.offset[1], 0); w.S.offset = [0, 4190]; w.stroke(0.4, -0.4); assert.equal(w.S.offset[1], 4200);
  w.eventType = 3n; const n = w.offsets.length; w.stroke(-0.4, 0.4); assert.equal(w.offsets.length, n);
});
test("horizontal content", () => { const w = ready({ scroll: { size: [4000, 800] } }); w.stroke(0.1, 0); near(w.S.offset[0], 0.1 * 1.6 * 400); });
test("a flick glides on, slows down and ends; the delegate hears all of it", () => {
  const heard = [], say = n => () => { heard.push(n); }, w = ready({ scroll: { size: [400, 50000] }, delegate: () => ({ scrollViewWillBeginDragging_: say("drag"), scrollViewDidEndDragging_willDecelerate_: (v, d) => { heard.push("lift " + d); }, scrollViewWillBeginDecelerating_: say("glide"), scrollViewDidEndDecelerating_: say("end") }) });
  w.flick(0.1, -0.1); const at = w.S.offset[1]; assert.ok(at >= 256 && at < 700, String(at)); w.pass(0.2); const a = w.S.offset[1] - at; w.pass(0.2); const b = w.S.offset[1] - at - a; assert.ok(a > 100 && b > 0 && b < a, a + " " + b);
  w.pass(6); const end = w.S.offset[1]; w.pass(1); assert.equal(w.S.offset[1], end); assert.deepEqual(heard, ["drag", "lift true", "glide", "end"]);
});
test("the next touch catches the page, and is no tap; so does a finger on the screen", () => {
  const w = ready({ scroll: { size: [400, 50000] }, gestures: [{ taps: 2 }] }); w.flick(0.1, -0.1); w.pass(0.1); w.tap(); const at = w.S.offset[1]; w.pass(0.1); assert.equal(w.S.offset[1], at); w.tap(); assert.deepEqual(w.calls.filter(c => /^tap/.test(c)), []);
  w.pass(1); w.flick(0.1, -0.1); w.touching = true; w.pass(0.1); const b = w.S.offset[1]; w.pass(1); assert.equal(w.S.offset[1], b);
});
test("a video feed goes one on for a swipe, at once; back for a small move; never two", () => {
  for (const o of [{ scroll: { paging: true, offset: [0, 800] } }, { scroll: { offset: [0, 800] }, cell: 800 }]) {
    const w = ready(o), at = () => Math.round(w.S.offset[1]);
    w.hid(0.05, "Began"); w.pass(0.016); w.hid(0.02); w.pass(0.016); w.hid(-0.02); w.pass(0.7); assert.equal(at(), 1600);      // the finger is still on the strip
    w.hid(-0.4); w.pass(1); assert.equal(at(), 1600); w.hid("nan", "Changed", 0); w.pass(1); assert.equal(at(), 1600);
    w.flick(-0.05, 0.05); w.pass(1); assert.equal(at(), 800); w.stroke(0.03, 0); w.pass(1); assert.equal(at(), 800);
    w.flick(0.5, -0.5); w.pass(1); assert.equal(at(), 1600); assert.ok(w.offsets.every(([, y]) => y < 1600.5));
  }
});
test("two quick swipes go two videos on", () => { const w = ready({ scroll: { paging: true, offset: [0, 800] } }); w.flick(0.05, -0.1); w.pass(0.08); assert.ok(w.S.offset[1] < 1590); w.flick(0.05, -0.1); w.pass(1); near(w.S.offset[1], 2400); });
test("the way to a video has no jolt: it starts with the speed of the finger and ends softly", () => {
  const w = ready({ scroll: { paging: true, offset: [0, 800] } }); w.flick(0.05, -0.1); w.pass(1); const y = w.offsets.map(o => o[1]), step = y.slice(1).map((v, i) => v - y[i]), top = Math.max(...step);
  assert.ok(step.every(d => d > -1e-9), "it goes back"); assert.ok(top < 170, "a jump of " + top); assert.ok(step.at(-2) < 6); assert.ok(step.slice(1).every((d, i) => Math.abs(d - step[i]) < 90), step.map(Math.round).join(" "));
});
test("a flick keeps its speed when the finger leaves", () => {
  const w = ready({ scroll: { size: [400, 50000] } }); w.flick(0.1, -0.2); w.pass(0.2); const y = w.offsets.map(o => o[1]), step = y.slice(4).map((v, i) => v - y[i + 3]); assert.ok(step.every(d => d > 5), step.map(Math.round).join(" "));
});
test("a feed that chooses its own target", () => {
  const w = ready({ delegate: w => ({ scrollViewWillEndDragging_withVelocity_targetContentOffset_: (v, speed, at) => { w.speed = speed; w.memory[at] = [0, 777]; }, scrollViewDidEndDecelerating_: () => w.calls.push("settled") }) });
  w.flick(0.1, -0.1); w.pass(1); near(w.S.offset[1], 777); assert.ok(w.speed[1] > 0.5 && w.speed[1] <= 4); assert.ok(w.calls.includes("settled"));
});
test("whole pages, by the setting", () => { const w = ready({ prefs: { pages: true } }); w.hid(0, "Began"); w.hid(-0.25); w.hid("nan"); w.pass(0.01); w.hid(-0.5); w.hid(-0.3); w.pass(1); near(w.S.offset[1], 720); });
test("double tap and double press like once, where the finger would be", () => {
  const w = ready({ cell: 800, gestures: [{ taps: 1 }, { name: "UITextTapRecognizer", taps: 2 }, { taps: 2, allow: false }, { name: "AppTap", taps: 2 }] }), taps = () => w.calls.filter(c => /^tap/.test(c));
  w.tap(); w.pass(0.1); w.tap(); assert.deepEqual(taps(), ["tap 2 state 3 at 200,400"]); w.pass(1); assert.equal(taps().length, 1); assert.equal(w.offsets.length, 0); assert.ok(w.logs.includes("like: AppTap on UICollectionViewCell"), w.logs.join("\n"));
  w.click(); w.pass(0.1); w.click(); w.pass(0.5); assert.deepEqual(taps().slice(1), ["tap 2 state 3 at 200,400"]);
  w.tap(); w.pass(0.6); w.tap(); w.pass(1); assert.equal(taps().length, 2);
});
test("a finger that stays after a press is no tap", () => {
  const w = ready({ cell: 800, gestures: [{ taps: 2 }] });
  for (let i = 0; i < 2; i++) { w.hid(0.1, "Began"); w.click(0.02); w.hid(0.1); w.pass(0.02); w.hid("nan", "Changed", 0); w.pass(0.1); }
  w.pass(0.5); assert.deepEqual(w.calls.filter(c => /^tap/.test(c)), ["tap 2 state 3 at 200,400"]);
});
test("a press pauses a video, and opens nothing in an ordinary feed", () => {
  const press = o => { const w = ready(o); w.click(); w.pass(0.4); return w; }, gestures = [{ taps: 2 }, { taps: 1 }];
  assert.ok(press({ cell: 800, gestures }).calls.includes("tap 1 state 3 at 200,400"));
  const w = press({ cell: 200, gestures }); assert.ok(!w.calls.some(c => /^tap/.test(c)) && w.toasts.includes("Nothing to pause here") && w.logs.some(l => /Gestures: UITap/.test(l)));
  assert.ok(press({ cell: 200, gestures, bundle: "com.zhiliaoapp.musically" }).calls.some(c => /^tap 1/.test(c)));
});
test("an ordinary YouTube video is not skipped by a like", () => { const w = ready({ bundle: "com.google.ios.youtube", cell: 200, gestures: [{ taps: 2 }] }); w.tap(); w.pass(0.1); w.tap(); assert.ok(!w.calls.some(c => /^tap/.test(c))); });
test("triple press off and on, a press turns it on, a hold reverses", () => {
  const w = ready({ scroll: { offset: [0, 1000] } }), three = () => { w.click(); w.pass(0.1); w.click(); w.pass(0.1); w.click(); };
  three(); assert.ok(w.toasts.includes("SideScroll off")); w.stroke(0, 0.2); w.tap(); w.pass(0.1); w.tap(); assert.equal(w.offsets.length, 0);
  w.pass(1); w.click(); w.pass(0.4); assert.ok(w.toasts.includes("SideScroll on"));
  w.click(0.7); assert.equal(w.defaults["SideScrollTweak.inverted"], true); w.stroke(0.1, 0); near(w.S.offset[1], 1000 - 128);
});
test("press, hold, drag: sensitivity of the mode", () => {
  const w = ready(); w.click(); w.pass(0.1); w.down(); w.pass(0.4); w.hid(0); w.hid(-0.05); w.hid(-0.25); w.pass(0.1); w.up();
  near(w.defaults["SideScrollTweak.sensitivity.scroll"], 1.4); assert.ok(w.toasts.includes("Scroll sensitivity 140%")); assert.equal(w.offsets.length, 0);
  w.hid("nan", "Changed", 0); w.stroke(0.1, 0); near(w.S.offset[1], 128 * 1.4);
});
test("the strip loses the finger now and then: the swipe goes on", () => {
  for (const bad of [["nan", "Changed", 1], ["nan", "Changed", 0], [0, "Ended", 0]]) for (const paging of [false, true]) {
    const w = ready({ scroll: { offset: [0, 800], paging } }); w.hid(0.3, "Began");
    for (let i = 1; i <= 20; i++) { w.pass(0.016); w.hid(0.3 - 0.03 * i); if (i % 3 === 0) w.hid(...bad); }
    const moved = w.S.offset[1] - 800; assert.ok(moved > 450 && moved < 801, bad + " " + paging + " " + moved);
    w.hid("nan", "Changed", 0); w.pass(4); if (paging) near(w.S.offset[1], 1600); else assert.ok(w.S.offset[1] > 1400 && w.logs.some(l => /gaps 6/.test(l)), w.S.offset[1] + w.logs.join("\n"));
  }
});
const still = w => assert.deepEqual(w.offsets, []), real = o => ready({ scroll: { offset: [0, 1000] }, ...o, prefs: { deadZone: null, ...(o && o.prefs) } });
test("small and slow movements of a resting finger do nothing", () => {
  let w = real(); w.hid(0.1, "Began"); for (let i = 0; i < 200; i++) { w.pass(0.02); w.hid(0.1 + 0.035 * Math.sin(i / 3)); } still(w);          // the phone is carried
  w = real(); w.hid(0.4, "Began"); for (let i = 1; i <= 100; i++) { w.pass(0.05); w.hid(0.4 - 0.008 * i); } still(w);                           // the finger slides slowly
  w.hid("nan", "Changed", 0); w.pass(1); still(w);
});
test("a swipe gets through and starts without a jump", () => {
  const w = real(); w.hid(0.3, "Began"); for (let i = 1; i <= 10; i++) { w.pass(0.016); w.hid(0.3 - 0.03 * i); }
  w.pass(0.2); near(w.S.offset[1], 1000 + 0.22 * 1.6 * 800); assert.ok(w.offsets[0][1] - 1000 < 40, String(w.offsets[0][1]));
});
test("a finger that rests in the middle of a swipe does not wobble, and goes on with a shorter one", () => {
  const w = real({ prefs: { fresh: false } }); w.hid(0.4, "Began"); for (let i = 1; i <= 6; i++) { w.pass(0.016); w.hid(0.4 - 0.03 * i); }
  w.pass(0.4); const n = w.offsets.length; for (let i = 0; i < 50; i++) { w.pass(0.02); w.hid(0.22 + 0.01 * Math.sin(i / 2)); } assert.equal(w.offsets.length, n);
  for (let i = 1; i <= 4; i++) { w.pass(0.016); w.hid(0.22 - 0.03 * i); } assert.ok(w.offsets.length > n);
});
const swipe = (w, from = 0.3, len = 0.4) => { w.hid(from, "Began"); for (let i = 1; i <= 10; i++) { w.pass(0.012); w.hid(from - len * i / 10); } };
test("a finger that rests on the strip is ignored until it is lifted", () => {
  const w = real(); w.hid(0.3, "Began"); w.pass(0.6); for (let i = 1; i <= 10; i++) { w.pass(0.012); w.hid(0.3 - 0.05 * i); } w.pass(1); still(w); assert.ok(w.logs.some(l => /resting finger/.test(l)));
  w.hid("nan", "Changed", 0); w.pass(0.1); swipe(w); assert.ok(w.offsets.length > 0);
  w.pass(0.6); const at = w.S.offset[1]; assert.ok(at > 1300); w.hid(-0.12); w.hid(0.1); w.pass(1); near(w.S.offset[1], at);                       // what was scrolled stays
});
test("nothing happens with a finger on the screen", () => {
  for (const scroll of [{ offset: [0, 800] }, { offset: [0, 800], paging: true }]) for (const phase of [1, 2, 3]) {
    const w = real({ scroll, cell: 800, gestures: [{ taps: 1 }, { taps: 2 }] }); w.onScreen = phase; swipe(w); w.hid("nan", "Changed", 0); w.pass(1); still(w); w.click(); w.pass(0.5); w.tap(); w.tap(); w.pass(0.5); assert.ok(!w.calls.some(c => /^tap/.test(c)));
    w.onScreen = 4; swipe(w); w.hid("nan", "Changed", 0); w.pass(1); assert.ok(w.S.offset[1] > 1000); w.click(); w.pass(0.5); assert.ok(w.calls.some(c => /^tap 1/.test(c)));      // 4: that finger has ended
  }
  const w = real({ scroll: { offset: [0, 800], paging: true } }); swipe(w); w.onScreen = 3; w.pass(0.06); w.hid(-0.12); w.pass(1); near(w.S.offset[1], 800);          // it came right after the swipe began
});
test("a second finger on the strip: the place jumps, or another touch begins", () => {
  let w = real(); w.hid(0.3, "Began"); w.pass(0.012); w.hid(-0.3); for (let i = 1; i <= 8; i++) { w.pass(0.012); w.hid(-0.3 + 0.05 * i); } w.pass(1); still(w);
  w = real(); w.hid(0.3, "Began"); w.pass(0.012); w.hid(0.29); w.hid(-0.2, "Began"); for (let i = 1; i <= 8; i++) { w.pass(0.012); w.hid(-0.2 + 0.05 * i); } w.pass(1); still(w);
  w.hid("nan", "Changed", 0); w.pass(0.1); swipe(w); assert.ok(w.offsets.length > 0);
});
test("whole pages: a swipe just past the dead zone turns one page, in lists and video feeds", () => {
  for (const zone of [8, 18, 25]) { const w = real({ prefs: { pages: true, deadZone: zone } }); swipe(w, 0.3, zone / 100 + 0.07); w.hid("nan", "Changed", 0); w.pass(1); near(w.S.offset[1], 1720); swipe(w, -0.2, -(zone / 100 + 0.07)); w.hid("nan", "Changed", 0); w.pass(1); near(w.S.offset[1], 1000); }
  let w = real({ prefs: { pages: true }, scroll: { offset: [0, 800], paging: true } }); swipe(w); w.pass(1); near(w.S.offset[1], 1600);
  for (const act of [() => { throw new Error("app"); }, (w, at) => { w.memory[at] = [0, 1000]; }]) { w = real({ prefs: { pages: true }, delegate: w => ({ scrollViewWillEndDragging_withVelocity_targetContentOffset_: (v, s, at) => act(w, at) }) }); swipe(w); w.pass(1); near(w.S.offset[1], 1720); }       // an app that fails, or wants to stay
  w = real({ prefs: { pages: true } }); swipe(w); w.hid("nan", "Changed", 0); w.pass(0.07); swipe(w); w.pass(1); near(w.S.offset[1], 2440);      // two quick ones
});
test("pressing does not scroll: not before, not while, not after", () => {
  let w = real(); w.hid(0.1, "Began"); w.pass(0.02); w.hid(0.05); w.click(0.05); w.hid(0.05); for (let i = 1; i <= 8; i++) { w.pass(0.016); w.hid(0.05 - 0.04 * i); } w.hid("nan", "Changed", 0); w.pass(1); still(w);
  w.hid(0.3, "Began"); for (let i = 1; i <= 8; i++) { w.pass(0.016); w.hid(0.3 - 0.03 * i); } assert.ok(w.offsets.length > 0);                    // lifted, it scrolls again
  for (const paging of [false, true]) { w = real({ scroll: { offset: [0, 800], paging } }); w.hid(0.3, "Began"); for (let i = 1; i <= 12; i++) { w.pass(0.016); w.hid(0.3 - 0.04 * i); } assert.ok(w.S.offset[1] > 1000); w.click(); w.pass(1); near(w.S.offset[1], 800); }      // the finger rolled: taken back
});
test("the swipe after a press counts, however the finger was lifted", () => {
  const swipe = w => { for (let i = 0; i <= 8; i++) { w.hid(0.3 - 0.03 * i); w.pass(0.016); } return w.offsets.length; };
  let w = real(); w.hid(0.1, "Began"); w.down(); w.pass(0.05); w.hid("nan", "Changed", 0); w.up(); w.pass(0.1); assert.ok(swipe(w) > 0);      // during the press
  w = real(); w.hid(0.1, "Began"); w.click(); w.pass(1.1); assert.ok(swipe(w) > 0);                                                         // without a word
});
test("speed and glide are settings", () => {
  const go = prefs => { const w = ready({ scroll: { size: [400, 50000] }, prefs }); w.stroke(0.1, 0); const direct = w.S.offset[1]; w.flick(0.1, -0.1); w.pass(6); return [direct, w.S.offset[1] - direct]; };
  const [a, b] = go({}), [c] = go({ speed: 50 }), [, d] = go({ glide: 0 }); near(c, a / 2); near(a, 128); assert.ok(b > 600 && d < 300 && d > 200, b + " " + d);
});
test("the dead zone is a setting", () => { const far = n => { const w = real({ prefs: { deadZone: n } }); w.hid(0.2, "Began"); w.pass(0.016); w.hid(0.05); w.pass(0.1); return Math.min(1, w.offsets.length); }; assert.equal(far(20), 0); assert.equal(far(10), 1); });
test("a tap with a gap is one tap", () => { const w = ready({ cell: 800, gestures: [{ taps: 2 }] }); w.hid(0.1, "Began"); w.pass(0.03); w.hid("nan"); w.pass(0.016); w.hid(0.1); w.pass(0.03); w.hid("nan", "Changed", 0); w.pass(1); assert.ok(!w.calls.some(c => /^tap/.test(c))); });
test("an app that fails in its delegate does not stop the page", () => {
  const bad = () => { throw new Error("no"); }, w = ready({ delegate: () => ({ scrollViewWillBeginDragging_: bad, scrollViewDidEndDragging_willDecelerate_: bad, scrollViewWillEndDragging_withVelocity_targetContentOffset_: bad }) });
  w.flick(0.1, -0.1); const at = w.S.offset[1]; assert.ok(at >= 256); w.pass(0.5); assert.ok(w.S.offset[1] > at);
});
test("a second press plays it again: the same gesture, the layer over it, or a play button", () => {
  const gestures = [{ taps: 1 }], press = w => { w.pass(1); w.click(); w.pass(0.4); }, taps = w => w.calls.filter(c => /^tap 1/.test(c)).length;
  let w = ready({ cell: 800, gestures }); press(w); press(w); press(w); assert.equal(taps(w), 3);
  w = ready({ cell: 800, gestures }); press(w); w.hit = w.cover(["UIView"], [0, 0, 400, 800]); press(w); assert.equal(taps(w), 2); assert.ok(!w.toasts.some(t => /Nothing/.test(t)));
  w = ready({ cell: 800, gestures }); press(w); w.hit = w.cover(["UIButton", "UIControl", "UIView"], [150, 350, 100, 100]); press(w); assert.equal(taps(w), 1); assert.ok(w.calls.includes("button 64"));
});
test("Instagram: a Reel is asked whether it plays, and told if the tap did nothing", () => {
  const go = (gestures, tapWorks) => {
    const w = ready({ bundle: "com.burbn.instagram", cell: 800, gestures }); w.playing = true; w.reel = w.cover(["IGSundialViewerVideoCell", "UICollectionViewCell", "UIView"], [0, 0, 400, 800], { isPlaying: () => w.playing, playWithReason_: n => { w.calls.push("play " + n); w.playing = true; }, pauseWithReason_: n => { w.calls.push("pause " + n); w.playing = false; } });
    w.onTap = () => { if (tapWorks) w.playing = !w.playing; }; const states = []; for (let i = 0; i < 3; i++) { w.click(); w.pass(1); states.push(w.playing); } return [states, w.calls.filter(c => /^(play|pause) \d/.test(c))];
  };
  assert.deepEqual(go([{ taps: 1 }], true), [[false, true, false], []]);
  assert.deepEqual(go([{ taps: 1 }], false), [[false, true, false], ["pause 7", "play 1", "pause 7"]]);
  assert.deepEqual(go([], false), [[false, true, false], ["pause 7", "play 1", "pause 7"]]);
});
test("Instagram: playing again takes the popup away", () => {
  const go = kind => {
    const w = ready({ bundle: "com.burbn.instagram", cell: 800, gestures: [] }); w.playing = false;
    w.reel = w.cover(["IGSundialViewerVideoCell", "UICollectionViewCell", "UIView"], [0, 0, 400, 800], { isPlaying: () => w.playing, playWithReason_: n => { w.calls.push("play " + n); w.playing = true; }, pauseWithReason_: () => { w.playing = false; } });
    const gone = () => { w.popup = null; };
    w.popup = w.cover(["IGSundialPlaybackToggleView", "UIView"], [100, 300, 200, 200], { ...(kind !== "no button" && { didTapPrimaryButton: () => { w.calls.push("button"); if (kind === "works") { w.playing = true; gone(); } if (kind === "only plays") w.playing = true; } }), delegate: () => null, setShown_completion_: on => { w.calls.push("shown " + on); if (!on) gone(); } });
    w.click(); w.pass(1.5); return [w.playing, w.popup === null, w.calls.filter(c => /^(button|play |shown)/.test(c))];
  };
  assert.deepEqual(go("works"), [true, true, ["button"]]); assert.deepEqual(go("only plays"), [true, true, ["button", "shown false"]]);
  assert.deepEqual(go("does nothing"), [true, true, ["button", "play 1", "shown false"]]); assert.deepEqual(go("no button"), [true, true, ["play 1", "shown false"]]);
});
test("Instagram: more is asked for near the end, so the swipes do not run out", () => {
  const go = bundle => { const w = ready({ bundle, scroll: { paging: true, size: [400, 800 * 5] } }); w.more = 0; w.tail = () => { w.more++; if (w.S.size[1] - w.S.offset[1] < 800 * 5) w.S.size = [400, w.S.size[1] + 800 * 5]; }; for (let i = 0; i < 20; i++) { w.flick(0.05, -0.1); w.pass(0.8); } return [Math.round(w.S.offset[1] / 800), w.more]; };
  assert.deepEqual(go("test.app"), [4, 0]); const [videos, asked] = go("com.burbn.instagram"); assert.equal(videos, 20); assert.ok(asked > 2 && asked < 21, String(asked));
});
test("a page-curl reader turns without a scroll view", () => { const w = ready({ pages: true }); w.stroke(0.3, 0); w.stroke(0.3, 0); assert.deepEqual(w.calls.filter(c => /page |turned/.test(c)), ["page 1 0", "turned", "page 2 0", "turned"]); });
test("follows the top view controller", () => { const w = ready(), was = w.owner; w.top = w.second; w.pass(1); assert.ok(w.running && w.hidOn && w.owner === was); assert.equal(w.logs.filter(l => l === "running").length, 2); });
test("an interrupted session pauses, a dead one ends", () => {
  const w = ready(); w.interrupted = true; w.pass(0.6); w.stroke(0.2, 0); assert.equal(w.offsets.length, 0); w.interrupted = false; w.pass(0.6); w.stroke(0.2, 0); assert.ok(w.offsets.length > 0);
  w.running = false; w.pass(0.6); assert.ok(!w.hidOn && w.toasts.some(t => /unavailable/.test(t)));
});
test("switched off it is gone, switched on it is back", () => { const w = ready(); w.turn(false); assert.ok(!w.running && !w.hidOn && !w.owner); assert.deepEqual(w.notes, {}); w.turn(true); w.pass(0.3); assert.ok(w.running && w.hidOn); });
test("no camera text, no access, not asked yet, no Camera Control, old jinsb", () => {
  let w = ready({ plist: null }); assert.ok(!w.running && w.asked === 0 && w.toasts.length === 1);
  w = ready({ access: 2 }); assert.ok(!w.running && /Settings/.test(w.toasts[0]));
  w = ready({ access: 0 }); assert.ok(!w.running && w.asked === 1);
  w = ready({ config: ["button: volumeUp;"] }); assert.ok(!w.running && !w.hidOn && /no Camera Control/.test(w.toasts[0]));
  w = ready({ engine: false }); assert.match(w.logs[0], /needs jinsb 2\.4\.0/);
});
