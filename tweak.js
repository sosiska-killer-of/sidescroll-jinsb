// SideScroll for jinsb: Camera Control scrolls and turns pages in the app this script runs in.
// Port of the SideScroll tweak, https://github.com/magnickolas/SideScroll (MIT, Copyright (c) 2026 Nikolai Oplachko).
//
// Like the original it lives inside the app. The app's own camera session (image delivery disabled) gives it Camera Control,
// an AVCaptureEventInteraction reports the presses, and an IOHID monitor reports the finger on the strip.
// It feels like a finger on the screen: the page follows, glides on after a flick, and videos snap to the next one. A double tap
// likes, a press pauses. Both use the app's own tap gestures, so they do what the app does for a tap in the middle of the screen.
// Other differences are where a jinsb script cannot do what Swift does:
//  * the HID callback is a method of a class made with newClass(): a method's code takes (self, _cmd, a, b), which is exactly
//    (target, refcon, service, event);
//  * the session is polled instead of observed, because its notifications can come on threads a script must not run on;
//  * the camera prompt comes from creating the camera input, because requestAccess answers on such a thread, too;
//  * the scroll view is looked up once per finger contact, because walking the views costs far more from JavaScript.

// ---------------- settings (Config.swift) ----------------
const CONFIG = {
  click: "pause", doubleClick: "like", doubleTap: "like", longClick: "reverseDirection", tripleClick: "toggleEnabled",      // or "none"
  tapTime: 0.3, tapGap: 0.35, tapTravel: 0.03,   // a tap on the strip: how long, how far apart, how much movement
  deadZone: 8,                                   // how far a swipe has to go before anything moves, in percent of the strip (a setting, too)
  swipeTime: 0.3, rest: 0.25, still: 0.012,      // ... within this time; a finger that moves less than `still` for `rest` seconds has to start again, half as far
  undo: 0.35,                                    // a press this soon after the page began to move takes that back: the finger only rolled
  commit: 0.05,                                  // a video feed goes to the next one this far (of the strip's length) after the dead zone, without waiting for the finger
  fling: 0.5,                                    // the strip is some 2 cm long: a flick on it is much faster, for the page, than one on the screen
  smooth: 0.022,                                 // seconds the page lags behind the finger, which takes the grain out of the sensor
  spring: 0.36,                                  // seconds: how long the way to the next video takes, about (UIKit's "response", critically damped)
  jump: 0.3, second: 0.12,                       // the strip knows one place only: one that jumps this far, or a touch that begins elsewhere during another, is a second finger
  idle: 0.4,                                     // a finger that lies on the strip this long without a swipe belongs to the hand that holds the phone
  gap: 0.05,                                     // the strip loses the finger for a moment now and then: shorter than this it was not lifted
  clickInterval: 0.3, longPress: 0.6, sensitivityHold: 0.35, sensitivityDrag: 0.035, sensitivityMin: 0.01, sensitivityMax: 2.5,
};
const SPEED = 1.6;                               // visible heights per full stroke of the strip (a full stroke is roughly 0.8)
const clamp = (v, low, high) => Math.min(high, Math.max(low, v));
function pageDistance(sensitivity) { return clamp(CONFIG.commit / sensitivity, 0.02, 0.3); }      // how far after the dead zone a page turns

// ---------------- what the finger does (Input.swift) ----------------
class StripInput {
  constructor() { this.contact = 0; this.last = null; this.pressed = false; this.stale = false; this.landed = false; }
  lift(phase) { const was = this.last; this.last = null; return was ? [{ phase, contact: this.contact }] : []; }
  beginPress() { this.pressed = true; this.stale = true; return this.lift("cancelled"); }
  endPress() { if (!this.pressed) return false; this.pressed = false; this.last = null; return true; }       // (stale: unless it was lifted during the press)
  // The description of a HID event -> [{ phase, contact, delta, fresh }]. delta: previous minus current position.
  // fresh: the finger came down for this; what is left of it after a press is no tap. landed: iOS said that a touch began.
  receive(description) {
    const found = {};
    for (const line of description.split(/[\r\n]+/)) {       // exact keys of the event itself, never of a nested one
      const [key, value] = line.trim().split(/\s+/);
      if (key === "ChildEvents:") break;
      if (value !== undefined) found[key] = value;
    }
    const phase = found["Phase:"], touch = found["Touch:"], y = Number(found["NormalizedPositionY:"]);
    const time = /^\d+$/.test(found["Timestamp:"] || "") ? Number(found["Timestamp:"]) : null;
    if (time !== null && this.last && this.last.time !== null && time < this.last.time) return [];
    if (phase === "Began") { this.landed = true; this.stale = false; }
    if (phase === "Ended" || (phase === "Changed" && touch === "0")) { this.stale = false; return this.lift("ended"); }
    if ((phase !== "Began" && phase !== "Changed") || touch !== "1" || !Number.isFinite(y) || Math.abs(y) > 1) return this.lift("cancelled");
    const before = this.last, landed = this.landed;
    this.landed = false;
    if (phase === "Began" || !before) {
      const events = this.lift("cancelled");
      this.last = { y, time };
      events.push({ phase: "began", second: !!before && Math.abs(y - before.y) > CONFIG.second, contact: ++this.contact, fresh: !this.stale, landed });
      return events;
    }
    this.last = { y, time };
    return before.y === y ? [] : [{ phase: "moved", contact: this.contact, delta: before.y - y }];
  }
}
// Only a swipe that is meant gets through: far enough, and in a short time. A finger that rests on the strip moves a little when
// it presses or when the phone is carried, but slowly or not far.
class SwipeGate {
  constructor(zone) { this.need = zone; this.zone = zone; this.at = 0; this.path = []; this.open = false; this.anchor = null; }
  pass(by, now) {                                // the movement -> what of it counts
    const before = this.at, rested = this.anchor && now - this.anchor.time > CONFIG.rest;
    this.at += by;
    if (!this.anchor || Math.abs(this.at - this.anchor.at) >= CONFIG.still) this.anchor = { at: this.at, time: now };
    if (this.open && rested) { this.open = false; this.need = this.zone / 2; this.path = []; }
    if (this.open) return by;
    if (!this.path.length) this.path.push([now, before]);
    while (this.path.length > 1 && now - this.path[0][0] > CONFIG.swipeTime) this.path.shift();
    if (now - this.path[0][0] > CONFIG.swipeTime) this.path[0] = [now, before];
    const net = this.at - this.path[0][1];
    this.path.push([now, this.at]);
    if (Math.abs(net) < this.need) return 0;
    this.open = true; this.anchor = { at: this.at, time: now };
    return net - Math.sign(net) * this.need;     // it starts from where it got through, without a jump
  }
}
class PageTurner {                               // at most one turn for each contact
  constructor(threshold) { this.threshold = threshold; this.contact = null; this.distance = 0; this.turned = false; }
  consume(contact, delta) {                      // 1 forward, -1 backward, 0 nothing
    if (contact !== this.contact) { this.contact = contact; this.distance = 0; this.turned = false; }
    if (this.turned) return 0;
    this.distance += delta;
    if (Math.abs(this.distance) < this.threshold) return 0;
    this.turned = true;
    return this.distance > 0 ? 1 : -1;
  }
}
class ClickSequence {                            // (ClickSequence.swift)
  constructor() { this.count = 0; this.deadline = 0; this.pressedAt = null; this.armed = false; this.distance = 0; this.adjusting = false; }
  begin(now) { if (this.pressedAt !== null) return null; const due = now >= this.deadline ? this.commit() : null; this.pressedAt = now; return due; }
  drag(by, now) {
    if (this.pressedAt === null || this.count !== 1 || now - this.pressedAt < CONFIG.sensitivityHold) return null;
    if (!this.armed) { this.armed = true; return null; }     // the first one may hold motion from before
    this.distance += by;
    if (Math.abs(this.distance) >= CONFIG.sensitivityDrag) this.adjusting = true;
    return this.adjusting ? this.distance : null;
  }
  end(now) {
    if (this.pressedAt === null) return null;
    const held = now - this.pressedAt;
    this.pressedAt = null;
    if (this.adjusting) { const distance = this.distance; this.reset(); return { save: distance }; }
    this.armed = false; this.distance = 0;
    if (this.count === 0 && held >= CONFIG.longPress) return CONFIG.longClick;
    if (++this.count === 3) { this.count = 0; return CONFIG.tripleClick; }
    this.deadline = now + CONFIG.clickInterval;
    return null;
  }
  commit() { const n = this.count; this.count = 0; return n === 1 ? CONFIG.click : n === 2 ? CONFIG.doubleClick : null; }
  reset() { Object.assign(this, new ClickSequence()); }
}

function sideScroll(engine) {
  const C = engine.C, LISTENER = "SideScrollListener", ANCHOR = "SideScrollAnchor", HID_EVENT = "sideScrollService:event:";
  const safely = (what, fn) => { try { return fn(); } catch (e) { log(what + ": " + (e && e.message || e)); return null; } };
  const same = (a, b) => a === b || (!!a && !!b && !!a.isEqual_(b));
  const responds = (o, sel) => !!o && !!o.respondsToSelector_(sel);
  const seconds = () => Date.now() / 1000;
  const application = () => cls("UIApplication").sharedApplication();
  for (const name of ["AVFoundation", "AVKit"]) { const b = cls("NSBundle").bundleWithPath_("/System/Library/Frameworks/" + name + ".framework"); if (b) b.load(); }

  // ---------------- the strip (ButtonMonitor.swift) ----------------
  // Made once and never given back: a client that is let go takes its events along, and a stop can come from its own callback.
  let hid = null;
  function startStrip() {
    if (!hid) {
      const client = C("IOHIDEventSystemClientCreateWithType", C("CFAllocatorGetDefault"), 1n, 0n);      // 1: a monitor
      if (!client) throw new Error("no HID monitor");
      const target = engine.keep(engine.unwrap(listener)), selector = engine.SEL(HID_EVENT);
      C("IOHIDEventSystemClientRegisterEventCallback", client, C("class_getMethodImplementation", engine.CLASS(LISTENER), selector), target.p, selector);
      hid = { client, target, mode: engine.keep("kCFRunLoopDefaultMode"), loop: C("CFRunLoopGetMain"), on: false };
    }
    if (!hid.on) { C("IOHIDEventSystemClientScheduleWithRunLoop", hid.client, hid.loop, hid.mode.p); hid.on = true; }
  }
  function stopStrip() { if (hid && hid.on) { hid.on = false; C("IOHIDEventSystemClientUnscheduleWithRunLoop", hid.client, hid.loop, hid.mode.p); } }
  let seen = 0, strip = 0, trace = [], full = 0;            // for the log: HID events, those of the strip, and the first of them
  function stripEvent(pointer) {
    seen++;
    if (state !== "running") return;
    const event = typeof pointer === "number" ? BigInt(pointer) : pointer ? pointer.p : 0n;
    if (!event || (C("IOHIDEventGetType", event) & 0xffffffffn) !== 42n) return;       // 42: TouchSensitiveButton
    const description = C("CFCopyDescription", event);
    if (!description) return;
    let text;
    try { text = engine.nativeAt(description); } finally { C("CFRelease", description); }
    if (full < 3 && (strip === 5 || input.pressed)) { full++; log("strip in full" + (input.pressed ? ", pressed" : "") + ": " + String(text).replace(/\s+/g, " ").slice(0, 900)); }
    if (++strip <= 40) { const f = k => (new RegExp("^\\s*" + k + ":\\s*(\\S+)", "m").exec(String(text)) || [])[1]; trace.push([f("Phase"), f("Touch"), f("NormalizedPositionY")].join("/")); if (strip % 20 === 0) log("strip: " + trace.splice(0).join(" ")); }
    for (const e of input.receive(String(text))) {
      if (!input.pressed) finger(e);
      else if (e.phase === "moved") adjustSensitivity(e);
    }
  }

  // ---------------- the presses (SideScroll.swift) ----------------
  // One block for all interactions: the engine keeps it for good.
  const pressBlock = engine.block(event => { safely("press", () => pressEvent(engine.wrap(event).phase())); return undefined; }, "@");
  let interaction = null;
  function pressEvent(phase) {
    if (state !== "running") return;
    if (phase === 0) { input.beginPress(); breakOff(true); lastTap = 0; if (!strip) log("press, but nothing from the strip yet; HID events: " + seen); press("began"); }
    else if (phase === 1) { if (input.endPress()) press("ended"); }
    else if (input.endPress()) press("cancelled");
  }
  function addInteraction(view) {
    const before = view.interactions();
    const raw = engine.m(engine.m(engine.CLASS("AVCaptureEventInteraction"), "alloc"), "initWithEventHandler:", pressBlock.p);
    if (!raw) return null;
    const capture = engine.wrap(engine.nativeAt(raw));
    C("objc_release", raw);
    view.addInteraction_(capture);
    // AVKit listens to the volume buttons, too. Leave it Camera Control alone, or nothing if that cannot be checked.
    for (const item of view.interactions()) {
      if (before.some(b => same(b, item)) || !item.isKindOfClass_(cls("_UIPhysicalButtonInteraction"))) continue;
      if (!responds(item, "_configurations") || !responds(item, "_setConfigurations:")) continue;
      const set = item.call("_configurations"), camera = set ? set.allObjects().filter(c => String(c).includes("button: cameraCapture;")) : [];
      if (camera.length !== 1) continue;
      const only = cls("NSSet").setWithObject_(camera[0]);
      item.call("_setConfigurations:", only);
      if (same(item.call("_configurations"), only)) return capture;
    }
    view.removeInteraction_(capture);
    return null;
  }

  // ---------------- the camera session (Session.swift) ----------------
  let session = null, line = null;
  function camera() {                            // the input; creating it shows iOS's camera prompt if the app has not asked yet
    const device = cls("AVCaptureDevice").call("defaultDeviceWithDeviceType:mediaType:position:", "AVCaptureDeviceTypeBuiltInWideAngleCamera", "vide", 1);
    return device ? cls("AVCaptureDeviceInput").call("deviceInputWithDevice:error:", device, null) : null;
  }
  function configure() {
    const made = cls("AVCaptureSession").alloc().init(), from = camera(), to = cls("AVCapturePhotoOutput").alloc().init();
    if (!from || !made.canAddInput_(from)) return null;
    made.addInput_(from);
    if (!made.canAddOutput_(to)) return null;
    made.addOutput_(to);
    const links = made.connections();
    if (links.length !== 1) return null;
    links[0].setEnabled_(false);
    return links[0].isEnabled() ? null : made;
  }
  function aside(target, selector) {             // both calls take long: one after the other on a thread of their own
    if (!line) { line = cls("NSOperationQueue").alloc().init(); line.setMaxConcurrentOperationCount_(1); }
    const job = cls("NSInvocationOperation").alloc().call("initWithTarget:selector:object:", target, selector, null);
    line.addOperation_(job);
    return job;
  }
  function sessionState() {
    const links = session.connections();
    if (links.length !== 1 || links[0].isEnabled()) return "failed";
    return session.isInterrupted() ? "interrupted" : session.isRunning() ? "running" : "failed";
  }

  // ---------------- start and stop ----------------
  let state = "stopped", starting = null, generation = 0;       // starting: the startRunning that is not through yet
  const input = new StripInput();
  function start(view) {
    interaction = addInteraction(view);
    if (!interaction) throw new Error("no Camera Control");
    try {
      startStrip();
      session = session || configure();
      if (!session) throw new Error("no camera session");
    } catch (e) { stopStrip(); view.removeInteraction_(interaction); interaction = null; throw e; }
    const mine = ++generation;
    state = "starting";
    starting = aside(session, "startRunning");
    const wait = () => { if (mine !== generation) return; if (starting && !starting.isFinished()) return after(0.1, wait); starting = null; safely("session", followSession); };
    after(0.1, wait);
  }
  function halt(next) {
    if (state === "stopped") return;
    generation++; starting = null; state = next;
    cancelInput();
    safely("strip", stopStrip);
    if (interaction) safely("interaction", () => { const v = interaction.view(); if (v) v.removeInteraction_(interaction); });
    interaction = null;
    if (session) safely("session", () => aside(session, "stopRunning"));
  }
  function followSession() {
    if (starting || (state !== "starting" && state !== "running")) return;
    const now = sessionState();
    if (now === "running" && state === "starting") { state = "running"; log("running"); }
    else if (now === "interrupted" && state === "running") { state = "starting"; cancelInput(); log("interrupted"); }
    else if (now === "failed") { halt("failed"); session = null; toast("SideScroll unavailable (camera session)"); }
  }

  // ---------------- where it listens (Tweak.swift, Lifecycle) ----------------
  let window = null, anchor = null, host = null, retries = 0, asked = false, warned = false;
  function warn(text) { if (!warned) { warned = true; log(text); toast(text); } }
  function keyWindow() {
    const scenes = application().connectedScenes().allObjects().filter(s => s.isKindOfClass_(cls("UIWindowScene")) && s.activationState() === 0);
    for (const s of scenes) { const key = s.keyWindow(); if (key) return key; }
    for (const s of scenes) for (const w of s.windows()) if (!w.isHidden() && w.windowLevel() === 0) return w;
    return null;
  }
  // The visible leaf: presses reach an interaction inside it only, not one in a container around it.
  function topController(w) {
    let at = w.rootViewController();
    for (let depth = 0; at && depth < 64; depth++) {
      const over = at.presentedViewController();
      if (over && !over.isBeingDismissed()) { at = over; continue; }
      const inner = at.isKindOfClass_(cls("UINavigationController")) ? at.topViewController() : at.isKindOfClass_(cls("UITabBarController")) ? at.selectedViewController() : null;
      if (inner) { at = inner; continue; }
      const child = at.childViewControllers().reverse().find(c => c.isViewLoaded() && c.view().window() && !c.view().isHidden());
      if (!child) return at;
      at = child;
    }
    return at;
  }
  function retryLater() { if (retries < 10) { retries++; after(0.3, () => activate(true)); } }
  function activate(again) {
    if (!again) retries = 0;
    if (application().applicationState() !== 0) return;
    const w = keyWindow(), top = w ? topController(w) : null, view = top ? top.view() : null;
    if (!view || !same(view.window(), w)) return retryLater();
    if (state === "running" || state === "starting") { if (same(host, view) && same(anchor.superview(), view)) return; halt("stopped"); }
    // Without this text iOS ends the app when the camera is asked for.
    if (typeof cls("NSBundle").mainBundle().objectForInfoDictionaryKey_("NSCameraUsageDescription") !== "string") return warn("SideScroll: this app cannot use the camera");
    const access = cls("AVCaptureDevice").authorizationStatusForMediaType_("vide");
    if (access === 0) { if (!asked) { asked = true; log("asking for the camera"); camera(); } return; }        // (the app becomes active again after the prompt)
    if (access !== 3) return warn("SideScroll needs camera access in Settings");
    anchor = anchor || Anchor.alloc().initWithFrame_(view.bounds());
    anchor.setFrame_(view.bounds());
    anchor.setAutoresizingMask_(18);             // width and height
    view.insertSubview_atIndex_(anchor, 0);
    window = w; host = view;
    try { start(anchor); log("started in " + view.class()); } catch (e) { state = "failed"; log("start: " + e.message); toast("SideScroll unavailable (" + e.message + ")"); }
  }
  function watch() {                             // the session, and the top view controller after pushes, pops and presentations
    if ((state !== "running" && state !== "starting") || application().applicationState() !== 0) return;
    followSession();
    if (state !== "running" && state !== "starting") return;
    const top = topController(window), view = top ? top.view() : null;
    if (view && !same(anchor.superview(), view)) { halt("stopped"); activate(); }
  }

  // ---------------- swipes and clicks (Tweak.swift, Input) ----------------
  const defaults = cls("NSUserDefaults").standardUserDefaults(), KEY = "SideScrollTweak.";       // the original's keys
  const inRange = v => v >= CONFIG.sensitivityMin && v <= CONFIG.sensitivityMax;
  function savedSensitivity(m) { const own = defaults.doubleForKey_(KEY + "sensitivity." + m), old = defaults.doubleForKey_(KEY + "sensitivity"); return inRange(own) ? own : inRange(old) ? old : 1; }
  const modeNow = () => pref("pages") ? "page" : "scroll";
  let mode = modeNow();
  const percent = (key, usual, low, high) => { const v = pref(key), n = v === null || v === "" ? NaN : Number(v); return clamp(Number.isFinite(n) ? n : usual, low, high) / 100; };
  let zone, speed, fling, guard;
  function settings() { mode = modeNow(); guard = pref("fresh") !== false && pref("fresh") !== 0; zone = percent("deadZone", CONFIG.deadZone, 0, 25); speed = percent("speed", 100, 25, 250); fling = percent("glide", 100, 0, 250) * CONFIG.fling; }
  settings();
  let paused = false, inverted = defaults.boolForKey_(KEY + "inverted");
  const sensitivity = { scroll: savedSensitivity("scroll"), page: savedSensitivity("page") };
  const turner = new PageTurner(pageDistance(sensitivity.page)), clicks = new ClickSequence();
  let clickTurn = 0, lastTap = 0, pressedAt = 0, drag = null;   // drag: the finger that is on the strip

  // Only one finger counts: none on the screen, and no second one on the strip.
  let touchesKnown = true;
  function screenTouched() {
    if (!touchesKnown) return false;
    const on = safely("touches", () => {
      const app = application();
      if (!responds(app, "_touchesEvent")) { touchesKnown = false; log("touches on the screen cannot be seen here"); return false; }
      const event = app.call("_touchesEvent"), all = event ? event.allTouches() : null;
      return !!all && all.allObjects().some(t => t.phase() < 3);         // began, moved, stationary
    });
    return !!on;
  }
  let ignored = 0;
  const justBegun = held => seconds() - held.since <= CONFIG.undo;
  function ignore(d, why) {                      // the rest of this touch does nothing; a scroll that has only just begun is taken back
    if (ignored++ < 20) log("ignored: " + why);
    d.dead = true; d.spoiled = true; d.tap = false;
    const h = d.held, sent = d.sent; d.held = null; d.target = null; d.sent = null;
    if (h) release(h, 0, seconds(), d.gaps, justBegun(h)); else if (sent && justBegun(sent)) springTo(sent.view, sent.vertical, sent.from, 0);
  }
  function finger(e) {
    const d = drag;
    if (e.phase === "began" && e.second && d) { d.contact = e.contact; d.lifted = null; if (!d.spoiled) ignore(d, "a second finger on the strip"); return; }
    if (e.phase === "began") {
      if (d && d.lifted) {                       // back after a moment: the same swipe goes on. Else the last one is over now
        if (!e.landed || seconds() - d.lifted.at < CONFIG.gap / 2) { d.contact = e.contact; d.lifted = null; d.gaps++; if (d.held) d.held.coast = 0; return; }
        finish(d);
      }
      const caught = !!glide;                    // it stops a page that glides, as on the screen; the way to a video goes on
      if (glide && !glide.spring) stopGlide();
      drag = { id: e.contact, contact: e.contact, since: seconds(), tap: e.fresh && !caught, dead: !e.fresh && seconds() - pressedAt < 1, alive: seconds(), looked: 0, gate: new SwipeGate(zone), way: 0, gaps: 0, target: undefined, held: null, lifted: null };
      return;
    }
    if (!d || d.contact !== e.contact) return;
    if (e.phase === "moved" && !d.spoiled && (!d.dead || d.sent)) {
      const now = seconds();
      if (Math.abs(e.delta) > CONFIG.jump) ignore(d, "a second finger on the strip");
      else if (now - d.looked > 0.05) { d.looked = now; if (screenTouched()) ignore(d, "a finger on the screen"); }
    }
    if (e.phase === "moved") { d.way += Math.abs(e.delta); if (!paused && window) swipe(d, inverted ? -e.delta : e.delta); return; }
    const lifted = d.lifted = { at: seconds(), speed: d.held ? speedOf(d.held.track) : 0 };
    if (d.held && !d.held.page) d.held.coast = lifted.speed;       // until it is sure that the finger is off, the page goes on as it did
    after(CONFIG.gap, () => { if (drag === d && d.lifted === lifted) finish(d); });
  }
  function finish(d) {                           // the finger is off the strip
    if (drag === d) drag = null;
    const { at, speed } = d.lifted;
    if (d.held) release(d.held, speed, seconds(), d.gaps);
    else if (d.tap && d.way <= CONFIG.tapTravel && at - d.since <= CONFIG.tapTime) tapped(d.since);
  }
  function breakOff(pressed) {                   // a press, or the end of listening
    const d = drag; drag = null;
    if (d && d.held) release(d.held, 0, seconds(), d.gaps, pressed && justBegun(d.held));
    else if (pressed && d && d.sent && justBegun(d.sent)) { log("swipe taken back by a press"); springTo(d.sent.view, d.sent.vertical, d.sent.from, 0); }
  }
  function tapped(at) {                          // at: when it came down
    if (screenTouched()) { lastTap = 0; return; }
    const second = at - lastTap <= CONFIG.tapGap;
    lastTap = second ? 0 : at;
    if (second && !paused) perform(CONFIG.doubleTap);
  }
  function swipe(d, by) {
    if (d.dead) return;                          // what is left of a press: the finger has to be lifted first
    if (guard && seconds() - d.alive > CONFIG.idle) return ignore(d, "a resting finger");
    by = d.gate.pass(by, seconds());
    if (!by) return;
    d.alive = seconds();
    if (d.target === undefined || (d.target && !d.target.view.window())) { d.target = findTarget(window) || lately(); d.held = d.target ? grab(d.target, mode === "page") : null; if (!d.target) log("nothing to scroll: " + underMiddle().slice(0, 12).map(nameOf).join(" < ")); }
    if (d.held) { if (follow(d.held, by, by * SPEED * speed * sensitivity.scroll)) { d.sent = d.held; d.held = null; d.target = null; d.dead = true; } }
    else { const turn = turner.consume(d.id, by); if (turn) turnPage(turn); }        // page-curl readers have no scroll view
  }
  function cancelInput() {
    input.endPress(); input.lift(); input.stale = false; cancelClicks(); lastTap = 0;
    safely("glide", () => { breakOff(); stopGlide(); });
  }
  function turnPage(direction) {                 // page-curl readers
    const pages = findPages(window);
    if (pages) turnPages(pages, direction);
  }
  let pressIgnored = false;
  function press(what) {
    if (what === "began") pressIgnored = screenTouched();
    if (pressIgnored) { if (what === "began") log("ignored: a press with a finger on the screen"); clickTurn++; pressedAt = seconds(); clicks.reset(); return; }
    clickTurn++; pressedAt = seconds();
    if (what === "cancelled") return clicks.reset();
    const action = what === "began" ? clicks.begin(seconds()) : clicks.end(seconds());
    if (action) return perform(action);
    if (what === "ended") { const mine = clickTurn; after(CONFIG.clickInterval, () => { if (mine === clickTurn) perform(clicks.commit()); }); }
  }
  function cancelClicks() { clickTurn++; clicks.reset(); }
  const adjusted = distance => clamp(sensitivity[mode] + distance * 2, CONFIG.sensitivityMin, CONFIG.sensitivityMax);
  const sensitivityText = v => (mode === "scroll" ? "Scroll" : "Paging") + " sensitivity " + Math.round(v * 100) + "%";
  function adjustSensitivity({ delta }) {
    const distance = clicks.drag(delta, seconds());
    if (distance === null) return;
    const text = sensitivityText(adjusted(distance));
    if (text !== shown) toast(text);
  }
  function setPaused(value) { paused = value; toast(value ? "SideScroll off" : "SideScroll on"); }
  function perform(action) {
    if (!action || action === "none") return;
    if (action.save !== undefined) {
      const v = sensitivity[mode] = adjusted(action.save);
      defaults.setDouble_forKey_(v, KEY + "sensitivity." + mode);
      if (mode === "page") turner.threshold = pageDistance(v);
      toast(sensitivityText(v));
    }
    else if (action === "toggleEnabled") setPaused(!paused);
    else if (action === "pause" && paused) setPaused(false);               // presses are heard while it is off
    else if (action === "pause") pauseVideo();
    else if (action === "like") { if (!paused) likeThis(); }
    else if (action === "reverseDirection") { inverted = !inverted; defaults.setBool_forKey_(inverted, KEY + "inverted"); toast(inverted ? "Direction reversed" : "Direction normal"); }
  }

  // ---------------- what is scrolled (Tweak.swift, Target) ----------------
  function visibleArea(view, w) {
    const [x, y, width, height] = view.convertRect_toView_(view.bounds(), w), [, , W, H] = w.bounds();
    return Math.max(0, Math.min(x + width, W) - Math.max(x, 0)) * Math.max(0, Math.min(y + height, H) - Math.max(y, 0));
  }
  function isVisible(view) { for (let v = view; v; v = v.superview()) if (v.isHidden() || v.alpha() <= 0.01) return false; return true; }
  function measure(view) {
    const [x, y] = view.contentOffset(), [width, height] = view.contentSize(), [, , w, h] = view.bounds(), [top, left, bottom, right] = view.adjustedContentInset();
    return { x, y, width, height, w, h, top, left, bottom, right };
  }
  function asTarget(view) {                      // { view, vertical }, or null if there is nothing to scroll
    if (!view.isScrollEnabled() || !view.isUserInteractionEnabled()) return null;
    const m = measure(view);
    if (m.height + m.top + m.bottom > m.h + 1) return { view, vertical: true };
    return m.width + m.left + m.right > m.w + 1 ? { view, vertical: false } : null;
  }
  // Vertical content under the middle of the screen, then the largest vertical one, so a carousel inside a feed does not win.
  function findTarget(w) {
    const [, , W, H] = w.bounds(), Scroll = cls("UIScrollView"), best = { true: null, false: null }, area = { true: 0, false: 0 };
    let under = null;
    for (let v = w.hitTest_withEvent_([W / 2, H / 2], null); v; v = v.superview()) {
      const t = v.isKindOfClass_(Scroll) ? asTarget(v) : null;
      if (t && visibleArea(v, w) > 0) { if (t.vertical) return t; under = under || t; }
    }
    for (const v of views("UIScrollView")) {
      if (!same(v.window(), w)) continue;
      const t = asTarget(v), size = t ? visibleArea(v, w) : 0;
      if (t && size > area[t.vertical] && isVisible(v)) { best[t.vertical] = t; area[t.vertical] = size; }
    }
    return best.true || under || best.false;
  }
  function clamped(m, vertical, [x, y], by) {
    if (vertical) { const low = -m.top; return [x, clamp(y + by, low, Math.max(low, m.height + m.bottom - m.h))]; }
    const low = -m.left; return [clamp(x + by, low, Math.max(low, m.width + m.right - m.w)), y];
  }
  const visibleLength = (m, vertical) => vertical ? m.h - m.top - m.bottom : m.w - m.left - m.right;
  const along = (m, vertical) => vertical ? m.y : m.x;

  // ---------------- the page under the finger ----------------
  // A scroll view tells its delegate what a finger does; snapping feeds (Reels, TikTok) choose their next video and start it from that.
  let glide = null;                              // the page goes on by itself: { view, vertical, done, total, at(ms) -> how far, over(ms), spring }
  let latest = null;                             // some feeds do not want to be scrolled while they go to the next video: that does not end a second swipe
  function lately() { const l = latest; return l && seconds() - l.at < 1.5 && same(l.target.view.window(), window) ? l.target : null; }
  let link = null;                               // the display's clock: the page moves once for each picture, however the sensor reports
  function tick(on) {
    if (!!link === on) return;
    if (!on) { const l = link; link = null; l.invalidate(); return; }
    link = cls("CADisplayLink").displayLinkWithTarget_selector_(listener, "sideScrollFrame:");
    safely("frame rate", () => link.setPreferredFrameRateRange_([60, 120, 120]));
    link.addToRunLoop_forMode_(cls("NSRunLoop").mainRunLoop(), "kCFRunLoopCommonModes");
  }
  function moveBy(view, vertical, distance) {    // steps, not places: the app may add content above meanwhile. -> what was possible
    const m = measure(view), to = clamped(m, vertical, [m.x, m.y], distance), i = vertical ? 1 : 0;
    view.setContentOffset_animated_(to, false);
    return to[i] - along(m, vertical);
  }

  function grab({ view, vertical }, whole) {     // whole: also an ordinary page moves by whole screens
    latest = { target: { view, vertical }, at: seconds() }; pausedBy = null;
    const m = measure(view), all = visibleLength(m, vertical), full = vertical ? m.h : m.w, going = glide && glide.spring && same(glide.view, view) ? glide : null;
    let page = view.isPagingEnabled() ? full : 0;
    if (!page) safely("cells", () => {           // a feed with one video for each screen snaps, too
      if (!responds(view, "visibleCells")) return;
      const cell = view.visibleCells()[0], [, , w, h] = cell ? cell.bounds() : [0, 0, 0, 0], size = vertical ? h : w;
      if (size >= all * 0.9 && size <= full * 1.05) page = size;
    });
    const plain = whole && !page;
    if (plain) page = all * 0.9;                 // (a little overlap, to keep one's place)
    const edge = vertical ? -m.top : -m.left, at = along(m, vertical), from = !page || (plain && !going) ? at : going ? going.to : Math.round((at - edge) / page) * page + edge;       // a second swipe counts from where the first one goes
    if (glide) stopGlide(true);
    tell(view.delegate(), "scrollViewWillBeginDragging:", view);
    tick(true);
    return { view, vertical, page, plain, from, commit: whole ? pageDistance(sensitivity.page) : CONFIG.commit, since: seconds(), start: at, pull: 0, finger: at, pending: 0, drawn: seconds(), track: [[seconds(), at]] };
  }
  let dragging = null;                           // what the frames move: the page that is held
  function follow(held, strip, fraction) {       // strip: the finger's way; fraction: a part of the visible length. -> true: a video feed is on its way, the finger has done its part
    const { view, vertical, page, from } = held, m = measure(view), by = fraction * visibleLength(m, vertical);
    held.pull += strip; held.finger += by; held.pending += by;
    held.track.push([seconds(), held.finger]);
    if (held.track.length > 40) held.track.splice(1, 1);       // (the first one is where it began)
    if (page && Math.abs(held.pull) >= held.commit) { const speed = speedOf(held.track); release(held, Math.sign(held.pull) * Math.max(Math.abs(speed), 1), seconds(), 0); return true; }
    if (page) held.pending = clamp(held.pending, from - page - along(m, vertical), from + page - along(m, vertical));
    dragging = held;
    return false;
  }
  function dragFrame(now) {
    const h = dragging;
    if (drag && drag.held === h && now - drag.looked > 0.05) { drag.looked = now; if (screenTouched()) return ignore(drag, "a finger on the screen"); }
    if (h.coast) h.pending += h.coast * (now - h.drawn) * 1000;
    const part = Math.abs(h.pending) < 0.4 ? 1 : 1 - Math.exp(-Math.max(0.004, now - h.drawn) / CONFIG.smooth), by = h.pending * part;
    h.drawn = now;
    if (!by) return;
    h.pending -= by;
    if (Math.abs(moveBy(h.view, h.vertical, by) - by) > 0.5) h.pending = 0;        // the end of the page
  }
  function speedOf(track) {                      // points per millisecond, as iOS counts it; 0 if the finger rested before it was lifted
    const now = seconds(), recent = track.filter(([t]) => now - t <= 0.1), first = recent[0], last = recent[recent.length - 1];
    if (recent.length < 2 || now - last[0] > 0.08) return 0;
    return clamp((last[1] - first[1]) / Math.max(16, (last[0] - first[0]) * 1000) * fling, -4, 4);
  }
  let told = 0;
  function release(held, speed, since, gaps, undo) {
    const { view, vertical, page, from, start } = held, pending = held.pending;
    dragging = null; held.pending = 0;
    latest = { target: { view, vertical }, at: seconds() };
    if (!view.window()) return tick(false);
    const m = measure(view), delegate = view.delegate(), at = along(m, vertical), rate = clamp(safely("rate", () => view.decelerationRate()) || 0.998, 0.9, 0.9995);
    const moved = at + pending - from, way = Math.abs(speed) > 0.15 ? Math.sign(speed) : Math.abs(moved) > page * 0.3 ? Math.sign(moved) : 0;
    const to = page ? from + way * page : at + pending + speed * rate / (1 - rate), wish = clamped(m, vertical, [m.x, m.y], to - at);
    let offset = wish, snaps = page > 0;
    if (undo) { offset = clamped(m, vertical, [m.x, m.y], (page ? from : start) - at); snaps = true; }
    else safely("delegate", () => {
      if (!responds(delegate, ENDING)) return;
      const target = pointInMemory(wish);
      delegate.call(ENDING, view, vertical ? [0, speed] : [speed, 0], target.at);
      const chosen = target.read();
      if (!held.plain && chosen.every(Number.isFinite) && Math.abs(chosen[0] - wish[0]) + Math.abs(chosen[1] - wish[1]) > 1) { offset = clamped(measure(view), vertical, chosen, 0); snaps = true; }
    });
    if (vertical && way > 0 && Math.abs(wish[1] - at) < 1) { log("at the end of what is loaded"); safely("more", () => loadMore(view)); }
    const end = offset[vertical ? 1 : 0], left = end - at, goes = snaps || Math.abs(left) > 0.5;       // (a video that is there already is told, too: that starts it)
    if (told++ < 30) log("swipe: " + nameOf(view) + (page ? " page " + Math.round(page) : "") + ", " + Math.round(start) + " -> " + Math.round(at) + " -> " + Math.round(end) + ", speed " + speed.toFixed(2) + ", gaps " + gaps + (undo ? ", taken back by a press" : ""));
    tell(delegate, "scrollViewDidEndDragging:willDecelerate:", view, goes);
    if (!goes) return tick(false);
    tell(delegate, "scrollViewWillBeginDecelerating:", view);
    if (snaps) return springTo(view, vertical, end, speed);
    // What is left gets smaller by the same factor each millisecond: that is how iOS slows a page down.
    glide = { view, vertical, to: end, total: left, done: 0, since, at: ms => left * (1 - Math.pow(rate, ms)), over: done => Math.abs(left - done) < 0.5 };
    tick(true);
  }
  // A critically damped spring that starts with the speed of the finger: no jolt when the page leaves the finger, and none at the end.
  function springTo(view, vertical, to, speed) {
    const from = along(measure(view), vertical), x = from - to, w = 2 * Math.PI / (CONFIG.spring * 1000), v = Math.sign(speed) === -Math.sign(x) ? clamp(speed, -Math.abs(x) * w, Math.abs(x) * w) : 0, c = v + w * x;       // (faster than that it would go past the video)
    glide = { view, vertical, to, total: -x, done: 0, since: seconds(), spring: true, at: ms => (x + c * ms) * Math.exp(-w * ms) - x, over: (done, ms) => Math.abs(-x - done) < 0.5 || ms > 1500 };
    tick(true);
  }
  const endDeceleration = view => { if (!view.window()) return; tell(view.delegate(), "scrollViewDidEndDecelerating:", view); safely("more", () => loadMore(view)); };
  // Instagram fetches the next posts when it is told how a finger leaves the page, and that does not always reach it from here:
  // after a few Reels there was no next one until a real swipe. So its own check is run near the end of what is loaded.
  let moreTold = 0, moreAt = 0, moreSize = 0;
  function loadMore(view) {
    if (!INSTAGRAM) return;
    const m = measure(view), left = m.height + m.bottom - m.h - m.y;
    if (m.height < m.h * 0.5 || left > m.h * 4 || (m.height === moreSize && seconds() - moreAt < 0.5)) return;
    moreAt = seconds(); moreSize = m.height;
    const done = [];
    for (let r = view, n = 0; r && n < 40; r = r.nextResponder(), n++) {
      const announcer = responds(r, "scrollViewAnnouncer") ? r.scrollViewAnnouncer() : null;
      if (responds(announcer, "checkLoadDistancesOfScrollView:") && safely("more", () => { announcer.checkLoadDistancesOfScrollView_(view); return true; })) done.push("announcer");
      for (const name of ["performTailLoadIfNecessary", "_fetchNextPageIfNearBottom"]) if (responds(r, name) && safely("more", () => { r.call(name); return true; })) done.push(name);
      if (done.length) break;
    }
    if (moreTold++ < 20) log("more: " + (left / m.h).toFixed(1) + " screens left, asked " + (done.join(", ") || "nobody"));
  }
  function frame() {
    const now = seconds();
    if (dragging) return dragFrame(now);
    const g = glide;
    if (!g) { if (!drag || !drag.held) tick(false); return; }
    if (!g.view.window() || g.view.isTracking()) { glide = null; tick(false); return endDeceleration(g.view); }         // (a finger on the screen takes over)
    const ms = (now - g.since) * 1000, over = g.over(g.at(ms), ms), done = over ? g.total : g.at(ms), by = done - g.done, could = moveBy(g.view, g.vertical, by);
    g.done = done;
    if (over || Math.abs(could - by) > 0.5) stopGlide();
  }
  function stopGlide(goesOn) {                   // on the way to a video it is put there, if no swipe follows at once
    const g = glide;
    if (!g) return;
    glide = null;
    if (!goesOn) tick(false);
    if (!g.view.window()) return;
    if (g.spring && !goesOn && g.done !== g.total) moveBy(g.view, g.vertical, g.total - g.done);
    endDeceleration(g.view);
  }

  const ENDING = "scrollViewWillEndDragging:withVelocity:targetContentOffset:";
  const tell = (delegate, selector, ...args) => safely(selector, () => { if (responds(delegate, selector)) delegate.call(selector, ...args); });      // (what the app makes of it must not stop the page)
  function pointInMemory(point) {                // a CGPoint a delegate can change
    const memory = cls("NSMutableData").dataWithLength_(16), Value = cls("NSValue");
    Value.valueWithCGPoint_(point).call("getValue:size:", memory.mutableBytes(), 16);
    return { at: memory.mutableBytes(), read: () => Value.call("valueWithBytes:objCType:", memory.mutableBytes(), "{CGPoint=dd}").CGPointValue() };
  }
  // ---------------- like and pause ----------------
  const BUNDLE = String(cls("NSBundle").mainBundle().bundleIdentifier()), starts = (...ids) => ids.some(id => BUNDLE.startsWith(id));
  const VIDEO_APP = starts("com.zhiliaoapp.musically", "com.ss.iphone.ugc"), YOUTUBE = starts("com.google.ios.youtube"), INSTAGRAM = starts("com.burbn.instagram");
  // If no gesture is found: what the apps call themselves for a double tap, from the nearest responder outwards.
  const LIKES = [["gestureController:didObserveDoubleTap:", null, null], ["_handleDoubleTapGesture:", null], ["_onDoubleTap:", null], ["onVideoPlayerViewDoubleClicked:", null]];
  const nameOf = o => String(o.class());
  const middle = () => { const [, , W, H] = window.bounds(); return [W / 2, H / 2]; };
  function underMiddle() { const list = []; for (let v = window.hitTest_withEvent_(middle(), null); v && list.length < 80; v = v.superview()) list.push(v); return list; }
  // One video fills the screen. Anywhere else a tap in the middle could open a post or a link.
  function fillsScreen(chain) {
    const H = window.bounds()[3];
    return VIDEO_APP || chain.some(v => (v.isKindOfClass_(cls("UICollectionViewCell")) || v.isKindOfClass_(cls("UITableViewCell"))) && v.bounds()[3] >= H * 0.6);
  }
  function tapGestures(chain, taps) {            // the app's own ones a finger there would reach, the nearest first
    const list = [];
    for (const v of chain) for (const g of v.gestureRecognizers() || []) {
      if (!g.isKindOfClass_(cls("UITapGestureRecognizer")) || !g.isEnabled() || g.numberOfTapsRequired() !== taps || g.numberOfTouchesRequired() !== 1) continue;
      const name = nameOf(g), delegate = g.delegate();
      if (name !== "UITapGestureRecognizer" && /^(_?UI|WK|_WK)/.test(name)) continue;           // those of iOS: text, web pages
      if (responds(delegate, "gestureRecognizerShouldBegin:") && !safely("gesture", () => delegate.gestureRecognizerShouldBegin_(g))) continue;
      list.push(g);
    }
    return list;
  }
  let firing = null, placed = false;
  function fire(gesture) {                       // sends what the gesture sends when a finger has done it
    const targets = gesture.call("valueForKey:", "_targets") || [];
    if (!targets.length) return false;
    if (!placed) {                               // it was not touched, so it does not know where: in the middle
      placed = true;
      hook("UITapGestureRecognizer", "locationInView:", (self, orig, view) => firing && same(self, firing) ? (view ? window.convertPoint_toView_(middle(), view) : middle()) : orig());
    }
    const was = gesture.state(), state_ = v => { try { gesture.call("setValue:forKey:", v, "_state"); } catch (e) { log("gesture state: " + e.message); } };
    let sent = false;
    firing = gesture; state_(3);                 // 3: ended, which handlers ask for
    try {
      for (const t of targets) {
        if (responds(t, "_sendActionWithGestureRecognizer:")) { t.call("_sendActionWithGestureRecognizer:", gesture); sent = true; continue; }
        const action = /action=([^,)\s]+)/.exec(String(t)), target = t.call("valueForKey:", "_target");
        if (action && target) { if (action[1].endsWith(":")) target.call(action[1], gesture); else target.call(action[1]); sent = true; }
      }
    } finally { state_(was); firing = null; }
    return sent;
  }
  function tapMiddle(taps, chain) {
    for (const g of tapGestures(chain, taps)) if (safely("tap", () => fire(g))) { log((taps === 2 ? "like: " : "pause: ") + nameOf(g) + " on " + nameOf(g.view())); return g; }
    return null;
  }
  function report(what, chain) {                 // for the log: what is there instead
    const all = []; for (const v of chain) for (const g of v.gestureRecognizers() || []) all.push(nameOf(g) + "@" + nameOf(v));
    log(what + ": nothing to use. Views: " + chain.slice(0, 12).map(nameOf).join(" < ") + ". Gestures: " + all.slice(0, 24).join(", "));
  }
  function likeThis() {
    const chain = underMiddle();
    if (!(YOUTUBE && !fillsScreen(chain))) {     // (a double tap on an ordinary YouTube video skips)
      if (tapMiddle(2, chain)) return;
      for (let r = chain[0], n = 0; r && n < 100; r = r.nextResponder(), n++) for (const [selector, ...args] of LIKES)
        if (responds(r, selector) && safely("like", () => { r.call(selector, ...args); return true; })) return log("like: " + nameOf(r) + " " + selector);
    }
    report("like", chain); toast("Nothing to like here");
  }
  // While a video is paused, apps show something else in its middle: a play button, or a layer of their own. A finger would
  // press that, so this does, too. If there is nothing to press, the gesture that has paused it gets another tap.
  let pausedBy = null;
  // Instagram's Reels can be asked whether they play. So the tap is tried first, because it brings Instagram's own play button,
  // and if that has not changed anything the Reel is told directly. (Names and reasons as observed by ScrollParty:
  // https://github.com/surajladdagiri/ScrollParty; 7 is a tap of the user, 1 is ordinary playing.)
  const REELS = ["IGSundialViewerVideoCell", "IGSundialViewerCarouselCell", "IGSundialViewerPhotoCell"];
  function reel() {
    if (!INSTAGRAM) return null;
    let best = null, most = window.bounds()[2] * window.bounds()[3] * 0.4;
    for (const name of REELS) for (const v of cls(name) ? views(name) : []) { const size = same(v.window(), window) ? visibleArea(v, window) : 0; if (size > most && isVisible(v)) { best = v; most = size; } }
    return best && ["isPlaying", "playWithReason:", "pauseWithReason:"].every(sel => responds(best, sel)) ? best : null;
  }
  // What Instagram shows over a paused Reel: a play button and a mute button. Its own play button plays and takes it away.
  const TOGGLES = ["IGSundialPlaybackToggle.IGSundialPlaybackToggleView", "_TtC23IGSundialPlaybackToggle27IGSundialPlaybackToggleView"];
  function popup() {
    for (const name of TOGGLES) { if (!cls(name)) continue; for (const v of views(name)) if (same(v.window(), window) && visibleArea(v, window) > 0 && isVisible(v)) return v; return null; }
    return null;
  }
  function closePopup(cell, mine) {              // it is still there although the Reel plays
    if (mine !== reelTurn || !cell.window() || !cell.isPlaying()) return;
    const over = popup(), owner = over && responds(over, "delegate") ? over.delegate() : null;
    if (!over) return;
    if (responds(owner, "setToggleViewVisible:shouldAnimate:")) owner.setToggleViewVisible_shouldAnimate_(false, true);
    else if (responds(over, "setShown:completion:")) over.call("setShown:completion:", false, null);
    log("reel: the play button was still there");
  }
  let reelTurn = 0;
  function pauseReel(cell) {
    const was = !!cell.isPlaying(), mine = ++reelTurn, over = was ? null : safely("popup", popup);
    const pressed = !!over && responds(over, "didTapPrimaryButton") && safely("popup", () => { over.didTapPrimaryButton(); log("reel: play button"); return true; }), tapped = pressed || tapMiddle(1, underMiddle());
    if (!was) after(0.7, () => safely("popup", () => closePopup(cell, mine)));
    const check = () => {
      if (mine !== reelTurn || !cell.window() || !!cell.isPlaying() !== was) return;
      if (was) cell.pauseWithReason_(7); else cell.playWithReason_(1);
      log("reel: " + (was ? "paused" : "played") + " directly" + (tapped ? ", the tap did nothing" : ""));
    };
    if (tapped) after(0.3, check); else check();
  }
  function pauseVideo() {
    const cell = safely("reel", reel);
    if (cell) return pauseReel(cell);
    const chain = underMiddle(), H = window.bounds()[3], before = pausedBy && same(safely("paused", () => pausedBy.view().window()), window) ? pausedBy : null;
    pausedBy = null;
    if (before || fillsScreen(chain)) {
      const button = chain.find(v => v.isKindOfClass_(cls("UIControl")) && v.isEnabled() && v.bounds()[3] < H * 0.5 && v.allTargets().allObjects().length);
      const gesture = tapGestures(chain, 1)[0];
      if (button && !(gesture && chain.indexOf(button) > chain.findIndex(v => same(v, gesture.view()))) && safely("button", () => { button.sendActionsForControlEvents_(64); return true; })) return log("pause: " + nameOf(button));
      const fired = tapMiddle(1, chain);
      if (fired) { if (!before) pausedBy = fired; return; }
      if (before && safely("tap", () => fire(before))) return log("pause: again " + nameOf(before) + " on " + nameOf(before.view()));
    }
    report("pause", chain); toast("Nothing to pause here");
  }

  function findPages(w) {                        // a visible UIPageViewController with a data source
    const open = [w.rootViewController()];
    for (let n = 0; open.length && n < 200; n++) {
      const c = open.shift();
      if (!c) continue;
      if (c.isKindOfClass_(cls("UIPageViewController")) && c.dataSource() && c.isViewLoaded() && same(c.view().window(), w) && visibleArea(c.view(), w) > 0 && isVisible(c.view())) return c;
      open.push(...c.childViewControllers());
      const over = c.presentedViewController();
      if (over && same(over.presentingViewController(), c)) open.push(over);
    }
    return null;
  }
  const turning = [], turned = callback(() => {  // one block for all turns, in their order
    const t = turning.shift();
    if (t) tell(t.pages.delegate(), "pageViewController:didFinishAnimating:previousViewControllers:transitionCompleted:", t.pages, true, [t.from], true);
  });
  function turnPages(pages, direction) {
    const from = pages.viewControllers()[0], source = pages.dataSource();
    if (!from || !source) return;
    const next = source.call(direction > 0 ? "pageViewController:viewControllerAfterViewController:" : "pageViewController:viewControllerBeforeViewController:", pages, from);
    if (!next) return;
    tell(pages.delegate(), "pageViewController:willTransitionToViewControllers:", pages, [next]);
    turning.push({ pages, from });
    pages.call("setViewControllers:direction:animated:completion:", [next], direction > 0 ? 0 : 1, true, turned);
  }

  // ---------------- a line of text at the bottom ----------------
  let label = null, shown = "", toastTurn = 0;
  function dropToast() { toastTurn++; shown = ""; if (label) { const l = label; label = null; safely("toast", () => l.removeFromSuperview()); } }
  function toast(text) {
    dropToast();
    safely("toast", () => {
      const w = window || keyWindow();
      if (!w) return;
      const mine = toastTurn, l = cls("UILabel").alloc().init(), Color = cls("UIColor"), [, , W, H] = w.bounds();
      l.setText_(text); l.setFont_(cls("UIFont").preferredFontForTextStyle_("UICTFontTextStyleSubhead")); l.setTextAlignment_(1);
      l.setTextColor_(Color.whiteColor()); l.setBackgroundColor_(Color.call("colorWithWhite:alpha:", 0, 0.75));
      l.layer().setCornerRadius_(14); l.layer().setMasksToBounds_(true);
      const fit = l.sizeThatFits_([W - 60, 60]), width = Math.min(W - 24, Math.ceil(fit[0]) + 28), height = Math.ceil(fit[1]) + 14;
      l.setFrame_([(W - width) / 2, H - w.safeAreaInsets()[2] - 24 - height, width, height]);
      w.addSubview_(l);
      label = l; shown = text;
      after(1.2, () => { if (mine !== toastTurn) return; const V = cls("UIView"); V.beginAnimations_context_(null, null); V.setAnimationDuration_(0.3); l.setAlpha_(0); V.commitAnimations(); });
      after(1.6, () => { if (mine === toastTurn) dropToast(); });
    });
  }

  // ---------------- go ----------------
  const Anchor = newClass(ANCHOR, "UIView", {});
  always(ANCHOR, "hitTest:withEvent:", 0);       // touches go through it
  const listener = newClass(LISTENER, "NSObject", {
    "sideScrollWake:": ["v24@0:8@16", () => activate()],
    "sideScrollSleep:": ["v24@0:8@16", () => halt("stopped")],
    "sideScrollFrame:": ["v24@0:8@16", () => frame()],
    [HID_EVENT]: ["v32@0:8^v16^v24", (self, orig, service, event) => stripEvent(event)],
  }).alloc().init();
  const NOTES = { UIApplicationDidBecomeActiveNotification: "sideScrollWake:", UISceneDidActivateNotification: "sideScrollWake:", UIWindowDidBecomeKeyNotification: "sideScrollWake:", UIApplicationWillResignActiveNotification: "sideScrollSleep:" };
  function listen(on) {
    const center = cls("NSNotificationCenter").defaultCenter();
    center.removeObserver_(listener);
    if (on) for (const name of Object.keys(NOTES)) center.addObserver_selector_name_object_(listener, NOTES[name], name, null);
  }
  onSwitch(on => {
    safely("switch", () => listen(on));
    if (on) { warned = false; activate(); return; }
    halt("stopped"); dropToast();
    if (anchor) safely("anchor", () => anchor.removeFromSuperview());
  });
  onPrefs(settings);
  listen(true);
  every(0.5, watch);
  after(0, () => activate());                    // jinsb comes in when the app is active already
  log("ready in " + BUNDLE);
}

if (typeof __jinsb === "undefined" || !__jinsb.tools || typeof newClass !== "function" || typeof callback !== "function")
  log('SideScroll needs jinsb 2.4.0 or later with "Stay without jinsb" on (the gear on the Log tab)');
else sideScroll(__jinsb.tools);
