// SideScroll for jinsb: Camera Control scrolls and turns pages in the app this script runs in.
// Port of the SideScroll tweak, https://github.com/magnickolas/SideScroll (MIT, Copyright (c) 2026 Nikolai Oplachko).
//
// Like the original it lives inside the app. The app's own camera session (image delivery disabled) gives it Camera Control,
// an AVCaptureEventInteraction reports the presses, and an IOHID monitor reports the finger on the strip.
// Differences are where a jinsb script cannot do what Swift does:
//  * the HID callback is a method of a class made with newClass(): a method's code takes (self, _cmd, a, b), which is exactly
//    (target, refcon, service, event);
//  * the session is polled instead of observed, because its notifications can come on threads a script must not run on;
//  * the camera prompt comes from creating the camera input, because requestAccess answers on such a thread, too;
//  * the scroll view is looked up once per finger contact, because walking the views costs far more from JavaScript.

// ---------------- settings (Config.swift) ----------------
const CONFIG = {
  initialMode: "scroll",                         // or "page"
  click: "resume", doubleClick: "toggleMode", longClick: "reverseDirection", tripleClick: "toggleEnabled",      // or "none"
  clickInterval: 0.3, longPress: 0.6, sensitivityHold: 0.35, sensitivityDrag: 0.035, sensitivityMin: 0.01, sensitivityMax: 2.5,
};
const SPEED = 1.6;                               // visible heights per full stroke of the strip (a full stroke is roughly 0.8)
const clamp = (v, low, high) => Math.min(high, Math.max(low, v));
function pageThreshold(sensitivity) {            // page turns stay within one swipe even at the lowest sensitivity
  if (sensitivity >= 1) return 0.2 / sensitivity;
  return 0.2 + 0.4 * (1 - sensitivity) / (1 - CONFIG.sensitivityMin);
}

// ---------------- what the finger does (Input.swift) ----------------
class StripInput {
  constructor() { this.contact = 0; this.last = null; this.pressed = false; }
  finishTouch() { this.last = null; }
  beginPress() { this.pressed = true; this.last = null; }
  endPress() { if (!this.pressed) return false; this.pressed = false; this.last = null; return true; }
  // The description of a HID event -> { contact, delta } for a movement, else null. delta: previous minus current position.
  receive(description) {
    const found = {};
    for (const line of description.split(/[\r\n]+/)) {       // exact keys of the event itself, never of a nested one
      const [key, value] = line.trim().split(/\s+/);
      if (key === "ChildEvents:") break;
      if (value !== undefined) found[key] = value;
    }
    const phase = found["Phase:"], touch = found["Touch:"], y = Number(found["NormalizedPositionY:"]);
    const time = /^\d+$/.test(found["Timestamp:"] || "") ? Number(found["Timestamp:"]) : null;
    if (time !== null && this.last && this.last.time !== null && time < this.last.time) return null;
    if ((phase !== "Began" && phase !== "Changed") || touch !== "1" || !Number.isFinite(y) || Math.abs(y) > 1) { this.last = null; return null; }
    const before = this.last;
    this.last = { y, time };
    if (phase === "Began" || !before) { this.contact++; return null; }
    return before.y === y ? null : { contact: this.contact, delta: before.y - y };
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
  function stripEvent(pointer) {
    if (state !== "running") return;
    const event = typeof pointer === "number" ? BigInt(pointer) : pointer ? pointer.p : 0n;
    if (!event || (C("IOHIDEventGetType", event) & 0xffffffffn) !== 42n) return;       // 42: TouchSensitiveButton
    const description = C("CFCopyDescription", event);
    if (!description) return;
    let text;
    try { text = engine.nativeAt(description); } finally { C("CFRelease", description); }
    const move = input.receive(String(text));
    if (!move) return;
    if (input.pressed) adjustSensitivity(move); else swipe(move);
  }

  // ---------------- the presses (SideScroll.swift) ----------------
  // One block for all interactions: the engine keeps it for good.
  const pressBlock = engine.block(event => { safely("press", () => pressEvent(engine.wrap(event).phase())); return undefined; }, "@");
  let interaction = null;
  function pressEvent(phase) {
    if (state !== "running") return;
    if (phase === 0) { input.beginPress(); press("began"); }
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
    input.endPress(); input.finishTouch(); cancelClicks(); aim = null;
    safely("strip", stopStrip);
    if (interaction) safely("interaction", () => { const v = interaction.view(); if (v) v.removeInteraction_(interaction); });
    interaction = null;
    if (session) safely("session", () => aside(session, "stopRunning"));
  }
  function followSession() {
    if (starting || (state !== "starting" && state !== "running")) return;
    const now = sessionState();
    if (now === "running" && state === "starting") { state = "running"; log("running"); }
    else if (now === "interrupted" && state === "running") { state = "starting"; input.endPress(); input.finishTouch(); cancelClicks(); log("interrupted"); }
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
  const savedMode = defaults.stringForKey_(KEY + "mode");
  let mode = savedMode === "scroll" || savedMode === "page" ? savedMode : CONFIG.initialMode;
  let paused = defaults.boolForKey_(KEY + "paused"), inverted = defaults.boolForKey_(KEY + "inverted");
  const sensitivity = { scroll: savedSensitivity("scroll"), page: savedSensitivity("page") };
  const turner = new PageTurner(pageThreshold(sensitivity.page)), clicks = new ClickSequence();
  let clickTurn = 0, aim = null;                 // aim: { contact, target, pages } of the finger that is down

  function swipe({ contact, delta }) {
    if (paused || !window) return;
    const by = inverted ? delta : -delta;
    if (mode === "page") { const turn = turner.consume(contact, by); if (turn) turnPage(turn, findTarget(window)); return; }
    if (!aim || aim.contact !== contact || (aim.target && !aim.target.view.window())) { const target = findTarget(window); aim = { contact, target }; }
    if (aim.target) scrollBy(aim.target, by * SPEED * sensitivity.scroll);
    else { const turn = turner.consume(contact, by); if (turn) turnPage(turn, null); }        // page-curl readers have no scroll view
  }
  function turnPage(direction, target) {
    if (target) return pageBy(target, direction);
    const pages = findPages(window);
    if (pages) turnPages(pages, direction);
  }
  function press(what) {
    clickTurn++;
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
  function setPaused(value) { paused = value; defaults.setBool_forKey_(value, KEY + "paused"); toast(value ? "SideScroll off" : "SideScroll on"); }
  function perform(action) {
    if (!action || action === "none") return;
    if (action.save !== undefined) {
      const v = sensitivity[mode] = adjusted(action.save);
      defaults.setDouble_forKey_(v, KEY + "sensitivity." + mode);
      if (mode === "page") turner.threshold = pageThreshold(v);
      toast(sensitivityText(v));
    }
    else if (action === "resume") { if (paused) setPaused(false); }        // presses are heard while it is off
    else if (action === "toggleEnabled") setPaused(!paused);
    else if (action === "toggleMode") { mode = mode === "scroll" ? "page" : "scroll"; aim = null; defaults.setObject_forKey_(mode, KEY + "mode"); toast(mode === "scroll" ? "Scroll mode" : "Page mode"); }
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
  function scrollBy({ view, vertical }, fraction) {          // a part of the visible length
    const m = measure(view);
    view.setContentOffset_animated_(clamped(m, vertical, [m.x, m.y], fraction * visibleLength(m, vertical)), false);
  }
  const tell = (delegate, selector, ...args) => { if (responds(delegate, selector)) delegate.call(selector, ...args); };
  function pointInMemory(point) {                // a CGPoint a delegate can change
    const memory = cls("NSMutableData").dataWithLength_(16), Value = cls("NSValue");
    Value.valueWithCGPoint_(point).call("getValue:size:", memory.mutableBytes(), 16);
    return { at: memory.mutableBytes(), read: () => Value.call("valueWithBytes:objCType:", memory.mutableBytes(), "{CGPoint=dd}").CGPointValue() };
  }
  // Like the flick of a finger, so that snapping feeds (Reels, TikTok) choose their own next item and start its video.
  function pageBy({ view, vertical }, sign) {
    const m = measure(view), delegate = view.delegate(), ENDING = "scrollViewWillEndDragging:withVelocity:targetContentOffset:", snaps = responds(delegate, ENDING);
    const paging = view.isPagingEnabled(), size = vertical ? m.h : m.w, all = visibleLength(m, vertical);
    let offset = clamped(m, vertical, [m.x, m.y], sign * (snaps ? all : paging ? size : all * 0.9));       // (a little overlap, to keep one's place)
    if (paging && size > 0) { const i = vertical ? 1 : 0; offset[i] = Math.round(offset[i] / size) * size; offset = clamped(m, vertical, offset, 0); }
    tell(delegate, "scrollViewWillBeginDragging:", view);
    if (snaps) {
      const target = pointInMemory(offset);
      delegate.call(ENDING, view, vertical ? [0, sign * 2] : [sign * 2, 0], target.at);
      const chosen = target.read();
      if (chosen.every(Number.isFinite)) offset = clamped(measure(view), vertical, chosen, 0);
    }
    tell(delegate, "scrollViewDidEndDragging:willDecelerate:", view, true);
    tell(delegate, "scrollViewWillBeginDecelerating:", view);
    view.setContentOffset_animated_(offset, true);          // about 0.3 s; the end is told once it has settled
    after(0.4, () => { if (view.window()) tell(view.delegate(), "scrollViewDidEndDecelerating:", view); });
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
  listen(true);
  every(0.5, watch);
  after(0, () => activate());                    // jinsb comes in when the app is active already
  log("ready in " + cls("NSBundle").mainBundle().bundleIdentifier());
}

if (typeof __jinsb === "undefined" || !__jinsb.tools || typeof newClass !== "function" || typeof callback !== "function")
  log('SideScroll needs jinsb 2.4.0 or later with "Stay without jinsb" on (the gear on the Log tab)');
else sideScroll(__jinsb.tools);
