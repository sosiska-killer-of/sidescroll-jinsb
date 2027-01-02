// PinShot for jinsb, iOS 27: crop a screenshot while you take it, draw on it, and pin it above everything.
// MIT, written for this repository. The idea of cropped, pinned screenshots is that of the Snapper tweaks; no code or art is theirs.
//
// Everything is a window of SpringBoard. Windows made here do not turn with the interface: their points are those of the
// upright display, and so are all points below. The editor covers the whole screen and takes every touch, so each way out hides
// it first, and whatever fails while it opens ends in an ordinary screenshot.
const VERSION = "0.2.2", TARGET = "SideScrollPinShotTarget", LEVEL = 1101;
const LINE = 4, CORNER = 30, SMALLEST = 12, COARSE = 14;       // points; COARSE: what one pixel of a blurred part stands for
const COLOURS = ["systemRedColor", "systemYellowColor", "systemGreenColor", "systemBlueColor", "blackColor", "whiteColor"];
const IDLE = 300000;                                           // an editor nobody closes ends after this many milliseconds

function pinShot(T) {
  const app = () => cls("UIApplication").sharedApplication(), colour = name => cls("UIColor")[name]();
  const safely = (what, fn) => { try { return fn(); } catch (e) { log("PinShot:", what + ":", String(e)); return null; } };
  const clamp = (v, low, high) => Math.max(low, Math.min(high, v));
  let on = true, editor = null, menu = null, sheet = null, toast = null, toastTurn = 0, watching = null; const pins = new Set();

  // ---------------- what buttons and gestures do: each has a number, which leads to its function ----------------
  const acts = new Map(); let last = 0;
  const act = (owner, fn) => { acts.set(++last, fn); owner.acts.push(last); return last; };
  const run = (id, sender) => { const fn = acts.get(Number(id)); if (fn) safely("action", () => fn(sender)); };
  const target = newClass(TARGET, "NSObject", {
    "pinShotTap:": ["v24@0:8@16", (self, orig, button) => run(button.tag(), button)],
    "pinShotGesture:": ["v24@0:8@16", (self, orig, g) => run(g.name(), g)],
    "pinShotSaved:error:info:": ["v40@0:8@16@24^v32", (self, orig, image, error) => { if (error) log("PinShot: Photos:", String(error.localizedDescription())); say(error ? "Could not save" : "Saved to Photos"); }],
  }).alloc().init();
  function button(owner, symbol, title, frame, fn) {
    const b = cls("UIButton").buttonWithType_(1); b.setFrame_(frame); b.setImage_forState_(cls("UIImage").systemImageNamed_(symbol), 0);
    b.setTintColor_(colour("whiteColor")); b.setAccessibilityLabel_(title); b.setTag_(act(owner, fn)); b.addTarget_action_forControlEvents_(target, "pinShotTap:", 64);
    return b;
  }
  function gesture(owner, kind, view, fn) {
    const g = cls(kind).alloc().initWithTarget_action_(target, "pinShotGesture:"); g.setName_(String(act(owner, fn))); view.addGestureRecognizer_(g); return g;
  }

  // ---------------- windows ----------------
  function scene() {
    const s = safely("scene", () => app().windowSceneManager().activeDisplayWindowScene()); if (s) return s;
    return (app().connectedScenes().allObjects() || []).find(x => x.isKindOfClass_(cls("UIWindowScene"))) || null;
  }
  function makeWindow(frame, level) {
    const w = cls("UIWindow").alloc().initWithWindowScene_(scene()); w.setWindowLevel_(level); w.setBackgroundColor_(colour("clearColor")); w.setFrame_(frame); return w;
  }
  function dispose(owner) {                      // hidden first: a window that stays would take the touches
    if (!owner) return; owner.win.setHidden_(true); for (const id of owner.acts) acts.delete(id); safely("window", () => owner.win.setWindowScene_(null));
  }
  function bar(owner, frame, entries) {          // entries: [symbol, title, fn]
    const b = cls("UIVisualEffectView").alloc().initWithEffect_(cls("UIBlurEffect").effectWithStyle_(2)), w = frame[2] / entries.length;      // (2: dark)
    b.setFrame_(frame); b.setClipsToBounds_(true); b.layer().setCornerRadius_(frame[3] / 2);
    const buttons = entries.map(([symbol, title, fn], i) => button(owner, symbol, title, [i * w, 0, w, frame[3]], fn)); for (const x of buttons) b.contentView().addSubview_(x);
    return { view: b, buttons };
  }
  const screen = () => { const b = cls("UIScreen").mainScreen().fixedCoordinateSpace().bounds(); return [b[2], b[3]]; };
  function say(text) {
    const mine = ++toastTurn, [W, H] = screen(), w = Math.min(W - 40, 30 + text.length * 8.5); dispose(toast);
    const t = toast = { win: makeWindow([(W - w) / 2, H * 0.14, w, 36], LEVEL + 3), acts: [] }, l = cls("UILabel").alloc().initWithFrame_([0, 0, w, 36]);
    l.setText_(text); l.setTextAlignment_(1); l.setTextColor_(colour("whiteColor")); l.setFont_(cls("UIFont").boldSystemFontOfSize_(14)); l.setAdjustsFontSizeToFitWidth_(true);
    l.setBackgroundColor_(colour("blackColor").colorWithAlphaComponent_(0.75)); l.setClipsToBounds_(true); l.layer().setCornerRadius_(18);
    t.win.setUserInteractionEnabled_(false); t.win.addSubview_(l); t.win.setHidden_(false);
    after(1.6, () => { if (mine === toastTurn) { dispose(toast); toast = null; } });
  }

  // ---------------- pictures ----------------
  let job = null; const painter = callback(() => { if (job) job(); });       // one block for all: the engine keeps it for good
  function paint(size, scale, draw) {
    const f = cls("UIGraphicsImageRendererFormat").preferredFormat(); let done = false; f.setScale_(scale); f.setOpaque_(true);
    job = () => { draw(); done = true; };
    try { const image = cls("UIGraphicsImageRenderer").alloc().initWithSize_format_(size, f).imageWithActions_(painter); if (!done || !image) throw new Error("nothing was drawn"); return image; } finally { job = null; }
  }
  // UIKit's picture of the screen: the function of iOS's own screenshots, in one of two forms.
  function capture() {
    for (const name of ["_UICreateScreenUIImage", "_UICreateScreenUIImageWithRotation"]) {
      let p = 0n; try { p = T.C(name, 1n); } catch (e) { continue; } if (!p) continue;
      try { return T.wrap(T.nativeAt(p)); } finally { T.C("objc_release", p); }
    }
    throw new Error("the screen cannot be captured here");
  }
  const turnedTo = (image, o) => cls("UIImage").imageWithCGImage_scale_orientation_(image.CGImage(), image.scale(), o);
  // Interface orientation -> UIImageOrientation. TO_DISPLAY: a picture that is upright for the eye, as the upright display has it; UPRIGHT: the way back.
  const TO_DISPLAY = { 3: 3, 4: 2 }, UPRIGHT = { 2: 1, 3: 2, 4: 3 };
  const direction = () => { const o = Number(safely("orientation", () => app().activeInterfaceOrientation())); return o >= 1 && o <= 4 ? o : 1; };
  const forUse = pin => UPRIGHT[pin.turned] ? turnedTo(pin.image, UPRIGHT[pin.turned]) : pin.image;
  const copy = pin => { cls("UIPasteboard").generalPasteboard().setImage_(forUse(pin)); say("Copied"); };
  // Vision text recognition. performRequests: runs synchronously here; a cropped shot is small, so it is quick.
  // Returns the text, "" when it found none, or null when Vision is missing or it failed.
  // Vision is not loaded into SpringBoard by default, so its classes are absent until we pull the
  // framework in. It is an Apple-signed system framework (in the dyld shared cache), so this loads no
  // unsigned code — it just makes VNRecognizeTextRequest resolve.
  let visionReady = false;
  function ensureVision() {
    if (visionReady || cls("VNRecognizeTextRequest")) return (visionReady = !!cls("VNRecognizeTextRequest"));
    if (!T || !T.C || !T.mem) return false;
    try { T.C("dlopen", T.mem("/System/Library/Frameworks/Vision.framework/Vision"), 1n); }
    catch (e) { log("PinShot: loading Vision:", String(e)); }
    return (visionReady = !!cls("VNRecognizeTextRequest"));
  }
  function recognizeText(image) {
    if (!ensureVision()) { log("PinShot: Vision is not available here"); return null; }
    const Handler = cls("VNImageRequestHandler"), Request = cls("VNRecognizeTextRequest");
    if (!Handler || !Request) return null;
    const req = Request.alloc().init();
    if (req.respondsToSelector_("setRecognitionLevel:")) req.setRecognitionLevel_(1);              // 1: accurate
    if (req.respondsToSelector_("setUsesLanguageCorrection:")) req.setUsesLanguageCorrection_(true);
    const handler = Handler.alloc().initWithCGImage_options_(image.CGImage(), {});
    if (!handler.performRequests_error_([req], null)) return null;
    const lines = [];
    // The bridge returns ObjC arrays as JS arrays, so results() and topCandidates: are plain arrays.
    for (const obs of (req.results() || [])) {
      const top = obs.respondsToSelector_("topCandidates:") && obs.topCandidates_(1), best = top && top.length ? top[0] : null, s = best && best.string();
      if (s) lines.push(String(s));
    }
    return lines.join("\n");
  }
  function copyText(pin) {
    const text = safely("ocr", () => recognizeText(forUse(pin)));
    if (typeof text === "string" && text.trim()) { cls("UIPasteboard").generalPasteboard().setString_(text); say("Copied text"); }
    else say(text === "" ? "No text found" : "Text recognition unavailable");
  }
  function save(pin) {                           // the answer comes to pinShotSaved:error:info:
    const image = T.keep(T.unwrap(forUse(pin))), to = T.keep(T.unwrap(target)); pin.saving = [image, to];
    T.C("UIImageWriteToSavedPhotosAlbum", image.p, to.p, T.SEL("pinShotSaved:error:info:"), 0n);
  }
  function share(pin) {
    endSheet(); const [W, H] = screen(), s = sheet = { win: makeWindow([0, 0, W, H], LEVEL + 2), acts: [], since: Date.now() };
    try {
      const root = s.root = cls("UIViewController").alloc().init(), c = cls("UIActivityViewController").alloc().initWithActivityItems_applicationActivities_([forUse(pin)], null);
      s.win.setRootViewController_(root); s.win.makeKeyAndVisible();
      const pop = c.popoverPresentationController(); if (pop) { pop.setSourceView_(root.view()); pop.setSourceRect_([W / 2, H / 2, 1, 1]); }
      root.presentViewController_animated_completion_(c, true, null);
    } catch (e) { log("PinShot: share:", String(e)); endSheet(); say("Sharing does not work here"); }
    watch();
  }
  function endSheet() { const s = sheet; sheet = null; dispose(s); }

  // ---------------- pins ----------------
  function pin(made) {
    const [W, H] = screen(), whole = made.rect[2] > W * 0.9 && made.rect[3] > H * 0.9, k = whole ? 0.45 : 1, w = made.rect[2] * k, h = made.rect[3] * k;
    const p = { ...made, acts: [], frame: [clamp(made.rect[0] + (made.rect[2] - w) / 2, 0, W - w), clamp(made.rect[1] + (made.rect[3] - h) / 2, 0, H - h), w, h] };
    p.win = makeWindow(p.frame, LEVEL - 2);
    try {
      const v = cls("UIImageView").alloc().initWithImage_(p.image), edge = p.win.layer(); v.setFrame_([0, 0, w, h]); v.setAutoresizingMask_(18); v.setClipsToBounds_(true); v.layer().setCornerRadius_(8);
      edge.setShadowOpacity_(0.45); edge.setShadowRadius_(7); edge.setShadowOffset_([0, 2]); p.win.addSubview_(v);
      gesture(p, "UIPanGestureRecognizer", p.win, g => movePin(p, g)); gesture(p, "UIPinchGestureRecognizer", p.win, g => sizePin(p, g));
      gesture(p, "UITapGestureRecognizer", p.win, () => { if (menu && menu.pin === p) endMenu(); else openMenu(p); });
      p.win.setHidden_(false); pins.add(p); watch();
    } catch (e) { dispose(p); throw e; }
    return p;
  }
  function frameOf(p, [x, y, w, h]) {            // a piece of it always stays on the screen
    const [W, H] = screen(), rest = 44; p.frame = [clamp(x, rest - w, W - rest), clamp(y, rest - h, H - rest), w, h]; p.win.setFrame_(p.frame);
  }
  function movePin(p, g) {                       // the window moves under the finger: its points are taken to the screen first
    const state = Number(g.state()), q = g.locationInView_(p.win), at = [p.frame[0] + q[0], p.frame[1] + q[1]];
    if (state === 1) { endMenu(); p.held = q; } else if (state === 2 && p.held) frameOf(p, [at[0] - p.held[0], at[1] - p.held[1], p.frame[2], p.frame[3]]);
  }
  function sizePin(p, g) {
    const state = Number(g.state()); if (state === 1) { endMenu(); p.before = p.frame; } if (state > 2 || !p.before) return;
    const [x, y, w, h] = p.before, [W, H] = screen(), k = clamp(Number(g.scale()), 50 / Math.min(w, h), Math.max(1, Math.min(W / w, H / h))); frameOf(p, [x + (w - w * k) / 2, y + (h - h * k) / 2, w * k, h * k]);
  }
  function unpin(p) { if (menu && menu.pin === p) endMenu(); pins.delete(p); dispose(p); }
  function openMenu(p) {
    endMenu(); const [W, H] = screen(), w = 286, h = 46, [x, y, pw, ph] = p.frame, below = y + ph + 10 + h < H - 24;
    const m = menu = { pin: p, acts: [], win: makeWindow([clamp(x + (pw - w) / 2, 8, W - w - 8), below ? y + ph + 10 : Math.max(54, y - h - 10), w, h], LEVEL - 1) };
    const then = fn => () => { endMenu(); fn(p); };
    m.win.addSubview_(bar(m, [0, 0, w, h], [["doc.on.doc", "Copy", then(copy)], ["text.viewfinder", "Text", then(copyText)], ["square.and.arrow.down", "Save", then(save)], ["square.and.arrow.up", "Share", then(share)], ["xmark", "Close", then(unpin)]]).view);
    m.win.setHidden_(false); after(6, () => { if (menu === m) endMenu(); });
  }
  function endMenu() { const m = menu; menu = null; dispose(m); }

  // ---------------- the editor ----------------
  function openEditor() {
    const turned = direction(), [W, H] = screen(); let image = capture(); const size = image.size();
    if (size[0] > size[1] && W < H && TO_DISPLAY[turned]) image = turnedTo(image, TO_DISPLAY[turned]);
    endMenu();
    const e = editor = { win: makeWindow([0, 0, W, H], LEVEL), acts: [], W, H, image, turned, tool: "crop", ink: 0, area: null, marks: [], drag: null, since: Date.now() }, black = colour("blackColor"), white = colour("whiteColor");
    try {
      const view = (parent, frame) => { const v = cls("UIView").alloc().initWithFrame_(frame); v.setUserInteractionEnabled_(false); parent.addSubview_(v); return v; };
      const back = cls("UIImageView").alloc().initWithFrame_([0, 0, W, H]); back.setImage_(image); e.win.addSubview_(back);
      e.paper = view(e.win, [0, 0, W, H]);
      e.shade = [0, 1, 2, 3].map(() => { const v = view(e.win, [0, 0, 0, 0]); v.setBackgroundColor_(black.colorWithAlphaComponent_(0.5)); return v; });
      e.frame = view(e.win, [0, 0, 0, 0]); e.frame.layer().setBorderWidth_(1.5); e.frame.layer().setBorderColor_(white.CGColor());
      e.knobs = [0, 1, 2, 3].map(() => { const v = view(e.win, [0, 0, 12, 12]); v.setBackgroundColor_(white); v.layer().setCornerRadius_(6); return v; });
      const w = Math.min(W - 24, 380), x = (W - w) / 2, tool = name => () => { e.tool = name; arrange(e); };
      e.tools = bar(e, [x, 0, w, 48], [["crop", "Crop", tool("crop")], ["pencil.tip", "Draw", tool("pen")], ["arrow.up.right", "Arrow", tool("arrow")], ["rectangle", "Box", tool("box")], ["drop.fill", "Blur", tool("blur")],
        ["circle.fill", "Colour", () => { e.ink = (e.ink + 1) % COLOURS.length; arrange(e); }], ["arrow.uturn.backward", "Undo", () => { const m = e.marks.pop(); if (m) m.remove(); }]]);
      const done = fn => () => { const made = finish(e); closeEditor(); fn(made); };
      e.actions = bar(e, [x, 0, w, 48], [["pin.fill", "Pin", done(pin)], ["doc.on.doc", "Copy", done(copy)], ["text.viewfinder", "Text", done(copyText)], ["square.and.arrow.down", "Save", done(save)], ["square.and.arrow.up", "Share", done(share)], ["xmark", "Close", closeEditor]]);
      e.win.addSubview_(e.tools.view); e.win.addSubview_(e.actions.view);
      gesture(e, "UIPanGestureRecognizer", e.win, g => draw(e, g)).setMaximumNumberOfTouches_(1);
      arrange(e); e.win.setHidden_(false); watch();
    } catch (x) { closeEditor(); throw x; }
  }
  function closeEditor() { const e = editor; editor = null; dispose(e); }
  const NAMES = ["crop", "pen", "arrow", "box", "blur"];
  function arrange(e) {                          // everything that follows from the state
    const { W, H } = e, [x, y, w, h] = e.area || [0, 0, W, H], busy = !!e.drag;
    [[0, 0, W, y], [0, y + h, W, H - y - h], [0, y, x, h], [x + w, y, W - x - w, h]].forEach((f, i) => e.shade[i].setFrame_(f));
    e.frame.setHidden_(!e.area); e.frame.setFrame_([x, y, w, h]);
    [[x, y], [x + w, y], [x, y + h], [x + w, y + h]].forEach(([a, b], i) => { e.knobs[i].setHidden_(!e.area || e.tool !== "crop"); e.knobs[i].setFrame_([a - 6, b - 6, 12, 12]); });
    const top = !!e.area && y + h > H - 160 && y > 180, at = top ? 64 : H - 146;                                // the bars keep off the piece, if there is room
    [e.tools, e.actions].forEach((b, i) => { const f = b.view.frame(); b.view.setFrame_([f[0], at + i * 54, f[2], f[3]]); b.view.setHidden_(busy); });
    NAMES.forEach((name, i) => e.tools.buttons[i].setTintColor_(colour(name === e.tool ? "systemYellowColor" : "whiteColor"))); e.tools.buttons[5].setTintColor_(colour(COLOURS[e.ink]));
  }

  const between = ([a, b], [c, d]) => [Math.min(a, c), Math.min(b, d), Math.abs(a - c), Math.abs(b - d)];
  function draw(e, g) {
    const state = Number(g.state()), p = g.locationInView_(e.win), at = [clamp(p[0], 0, e.W), clamp(p[1], 0, e.H)]; e.since = Date.now();
    if (state === 1) { const t = g.translationInView_(e.win); e.drag = begin(e, [clamp(p[0] - t[0], 0, e.W), clamp(p[1] - t[1], 0, e.H)]); }       // (the finger has moved already)
    const d = e.drag; if (!d) return;
    d.move(at); if (state > 2) { e.drag = null; d.end(); }
    if (state !== 2 || e.tool === "crop") arrange(e);
  }
  function begin(e, from) { return e.tool === "crop" ? crop(e, from) : e.tool === "blur" ? blur(e, from) : line(e, from); }
  function crop(e, from) {
    const was = e.area, end = () => { if (e.area && (e.area[2] < SMALLEST || e.area[3] < SMALLEST)) e.area = was; };
    if (was) {
      const [x, y, w, h] = was, corners = [[x, y], [x + w, y], [x, y + h], [x + w, y + h]], i = corners.findIndex(c => Math.hypot(c[0] - from[0], c[1] - from[1]) < CORNER);
      if (i >= 0) return { move: at => { e.area = between(corners[3 - i], at); }, end };
      if (from[0] > x && from[0] < x + w && from[1] > y && from[1] < y + h) return { move: at => { e.area = [clamp(x + at[0] - from[0], 0, e.W - w), clamp(y + at[1] - from[1], 0, e.H - h), w, h]; }, end() {} };
    }
    return { move: at => { e.area = between(from, at); }, end };
  }
  function shape(m, dx, dy) {                    // the path of a mark, moved by dx, dy
    const B = cls("UIBezierPath"), q = ([x, y]) => [x + dx, y + dy], [a, b] = [m.points[0], m.points[m.points.length - 1]]; let path;
    if (m.kind === "box") { const [x, y, w, h] = between(a, b); path = B.bezierPathWithRoundedRect_cornerRadius_([x + dx, y + dy, w, h], Math.min(6, w / 2, h / 2)); }
    else {
      path = B.bezierPath(); path.moveToPoint_(q(a)); for (const p of m.points.slice(1)) path.addLineToPoint_(q(p));
      if (m.kind === "arrow") { const r = Math.atan2(b[1] - a[1], b[0] - a[0]), n = Math.min(22, Math.hypot(b[0] - a[0], b[1] - a[1]) / 2); for (const s of [-1, 1]) { path.moveToPoint_(q(b)); path.addLineToPoint_(q([b[0] - n * Math.cos(r + s * 0.55), b[1] - n * Math.sin(r + s * 0.55)])); } }
    }
    path.setLineWidth_(LINE); path.setLineCapStyle_(1); path.setLineJoinStyle_(1); return path;
  }
  function line(e, from) {                       // pen, arrow, box
    const m = { kind: e.tool, points: [from, from], ink: colour(COLOURS[e.ink]) }, l = cls("CAShapeLayer").layer(); let path = shape(m, 0, 0);
    l.setFillColor_(null); l.setStrokeColor_(m.ink.CGColor()); l.setLineWidth_(LINE); l.setLineCap_("round"); l.setLineJoin_("round"); e.paper.layer().addSublayer_(l);
    m.remove = () => l.removeFromSuperlayer(); m.paint = (dx, dy) => { m.ink.setStroke(); shape(m, dx, dy).stroke(); };
    return { move: at => { if (m.kind === "pen") { m.points.push(at); path.addLineToPoint_(at); } else { m.points[1] = at; path = shape(m, 0, 0); } l.setPath_(path.CGPath()); }, end: () => { e.marks.push(m); } };
  }
  function blur(e, from) {                       // what is under it is drawn very small and then large again: the detail is gone for good
    const v = cls("UIImageView").alloc().initWithFrame_([from[0], from[1], 0, 0]); let r = [from[0], from[1], 0, 0];
    v.setUserInteractionEnabled_(false); v.setBackgroundColor_(colour("grayColor")); e.paper.addSubview_(v);
    return { move: at => { r = between(from, at); v.setFrame_(r); }, end: () => {
      if (r[2] < SMALLEST || r[3] < SMALLEST) { v.removeFromSuperview(); return; }
      const [x, y, w, h] = r, size = [Math.max(1, Math.round(w / COARSE)), Math.max(1, Math.round(h / COARSE))], kx = size[0] / w, ky = size[1] / h;
      // If this fails the grey box stays, in the finished picture, too: it hides the part just as well.
      const small = safely("blur", () => paint(size, 1, () => e.image.drawInRect_([-x * kx, -y * ky, e.W * kx, e.H * ky]))); if (small) v.setImage_(small);
      e.marks.push({ kind: "blur", remove: () => v.removeFromSuperview(), paint: (dx, dy) => { const f = [x + dx, y + dy, w, h]; if (small) small.drawInRect_(f); else { colour("grayColor").setFill(); cls("UIBezierPath").bezierPathWithRect_(f).fill(); } } });
    } };
  }
  function finish(e) {
    const rect = (e.area || [0, 0, e.W, e.H]).map(Math.round), [x, y, w, h] = rect;
    const image = paint([w, h], Number(e.image.scale()), () => { e.image.drawInRect_([-x, -y, e.W, e.H]); for (const m of e.marks) m.paint(-x, -y); });
    return { image, rect, turned: e.turned };
  }

  // ---------------- what opens it, and what ends it ----------------
  function locked() {                            // asked all the time: whatever is missing here counts as "no", without a word
    try { if (cls("SBLockScreenManager").sharedInstance().isUILocked()) return true; } catch (e) { }
    try { return cls("SBBacklightController").sharedInstanceForMainDisplay().screenIsOn() === false; } catch (e) { return false; }
  }
  function watch() {                             // only while there is something to watch: nothing of it is shown on the Lock Screen
    if (watching) return; let shown = true;
    watching = every(0.5, () => {
      const hide = locked();
      if (editor && (hide || Date.now() - editor.since > IDLE)) closeEditor();
      if (sheet && (hide || Date.now() - sheet.since > 1500 && !safely("sheet", () => sheet.root.presentedViewController()))) endSheet();
      if (hide === shown) { shown = !hide; if (hide) endMenu(); for (const p of pins) p.win.setHidden_(hide); }
      if (!editor && !sheet && !pins.size) { const stop = watching; watching = null; stop(); }
    });
  }
  const ordinary = () => app().takeScreenshot();                   // (does not come by the hook below)
  function start() { if (!on || editor || locked()) return; try { openEditor(); } catch (e) { log("PinShot: editor:", String(e)); ordinary(); } }
  // The two buttons: the editor; once more while it is open: an ordinary screenshot of what is below it.
  if (!hook("SBCombinationHardwareButtonActions", "performTakeScreenshotAction", (self, orig) => {
    if (editor) { closeEditor(); after(0.1, ordinary); return; }
    if (!on || pref("buttons") === false || locked()) return orig();
    after(0, start);
  })) log("PinShot: the screenshot buttons cannot be used here; a shortcut can");
  let trigger = pref("trigger");                 // a switch that only has to change: the Shortcuts action "Change Tweak Setting" does that
  onPrefs(() => { const now = pref("trigger"); if (now === trigger) return; trigger = now; after(0.4, start); });       // (0.4: whatever the shortcut shows is gone)
  onSwitch(v => { on = !!v; if (on) return; closeEditor(); endMenu(); endSheet(); for (const p of [...pins]) unpin(p); });
  log("PinShot", VERSION, "ready");
}

if (typeof __jinsb === "undefined" || !__jinsb.tools || typeof newClass !== "function" || typeof callback !== "function")
  log('PinShot needs jinsb 2.4.0 or later with "Stay without jinsb" on (the gear on the Log tab)');
else pinShot(__jinsb.tools);
