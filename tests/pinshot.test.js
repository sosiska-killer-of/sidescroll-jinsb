// node --test      A small stand-in for SpringBoard and for jinsb's engine. It proves the script's logic, not iOS.
"use strict";
const test = require("node:test"), assert = require("node:assert"), fs = require("node:fs"), path = require("node:path");
const SOURCE = fs.readFileSync(path.join(__dirname, "..", "pinshot.js"), "utf8");

function world({ prefs = {}, captures = ["_UICreateScreenUIImage"], turned = 1, size = [400, 800], missing = [], tools = true, ocrText = null, ocrFails = false, visionAfterDlopen = false } = {}) {
  const w = { prefs: { buttons: true, trigger: false, ...prefs }, logs: [], timers: [], now: 1e6, windows: [], board: [], saved: [], ordinary: 0, drawn: [], locked: false, lit: true, released: 0, shared: [], turned, ocrText, ocrFails, visionAfterDlopen };
  const pointers = new Map(); let next = 0x1000n;
  // Objects answer to known selectors only, with the right number of arguments, as the engine does.
  function object(kind, methods = {}) {
    const all = { isKindOfClass_: c => kind === c.name_, respondsToSelector_: s => s.replace(/:/g, "_") in all, ...methods };
    const self = new Proxy({}, { get: (t, k) => { if (k === "kind_") return kind; if (k === "name_") return all.name_; if (typeof k !== "string") return k === Symbol.toPrimitive ? () => kind : undefined; if (!(k in all)) throw new Error(`no method ${k} on ${kind}`);
      return (...a) => { const colons = (k.replace(/^_+/, "").match(/_/g) || []).length; if (a.length !== colons) throw new Error(`${k} takes ${colons}, ${a.length} given`); for (const x of a) if (typeof x === "function" || x === undefined || Array.isArray(x) && x.some(Number.isNaN)) throw new Error(`${k}: bad argument`); return all[k](...a); }; } });
    pointers.set(next, self); self_.set(self, next); next += 16n; return self;
  }
  const self_ = new Map(), classes = {}, define = (name, methods = {}) => classes[name] = object("Class", { name_: name, ...methods }), maker = (name, inits) => define(name, { alloc: () => object("Raw", inits) });
  const prop = (o, names) => Object.fromEntries(names.flatMap(n => [[`set${n}_`, v => { o[n] = v; }]]));

  const layer = () => { const d = {}; return object("CALayer", { ...prop(d, ["CornerRadius", "BorderWidth", "BorderColor", "ShadowOpacity", "ShadowRadius", "ShadowOffset"]), addSublayer_: l => { w.layers.add(l); } }); };
  w.layers = new Set();
  function view(kind, frame, more = {}) {
    const d = { Hidden: false, kids: [], gestures: [], ...more.data }, l = layer(), size = v => [0, 0, v[2], v[3]]; let parent = null;
    const v = object(kind, { ...prop(d, ["Hidden", "UserInteractionEnabled", "BackgroundColor", "AutoresizingMask", "ClipsToBounds", "Image", "TintColor", "AccessibilityLabel", "Text", "TextAlignment", "TextColor", "Font", "AdjustsFontSizeToFitWidth"]),
      setFrame_: f => { assert.ok(f.every(Number.isFinite) && f[2] >= 0 && f[3] >= 0, `frame ${f}`); frame = f; }, frame: () => frame, bounds: () => size(frame), layer: () => l,
      addSubview_: s => { d.kids.push(s); data.get(s).leave = () => d.kids.splice(d.kids.indexOf(s), 1); }, removeFromSuperview: () => d.leave(), addGestureRecognizer_: g => { d.gestures.push(g); }, ...more.methods });
    data.set(v, d); return v;
  }
  const data = w.data = new Map();
  for (const n of ["UIView", "UILabel"]) maker(n, { initWithFrame_: f => view(n, f) });
  maker("UIImageView", { initWithFrame_: f => view("UIImageView", f), initWithImage_: i => view("UIImageView", [0, 0, 1, 1], { data: { Image: i } }) });
  maker("UIVisualEffectView", { initWithEffect_: () => { const content = view("UIView", [0, 0, 0, 0]); const v = view("UIVisualEffectView", [0, 0, 0, 0], { methods: { contentView: () => content } }); data.get(v).content = content; return v; } });
  maker("UIWindow", { initWithWindowScene_: s => { if (missing.includes("UIWindow")) throw new Error("no window"); assert.ok(s); const d = { Hidden: true }; const v = view("UIWindow", [0, 0, 0, 0], { data: d, methods: { setWindowLevel_: l => { data.get(v).level = l; }, setWindowScene_: x => { data.get(v).scene = x; }, setRootViewController_: r => { data.get(v).root = r; }, makeKeyAndVisible: () => { data.get(v).Hidden = false; } } }); w.windows.push(v); return v; } });
  define("UIButton", { buttonWithType_: () => { let tag = 0, tap; const v = view("UIButton", [0, 0, 0, 0], { methods: { setImage_forState_: () => {}, setTag_: t => { tag = t; }, tag: () => tag, addTarget_action_forControlEvents_: (t, s, e) => { assert.ok(t.respondsToSelector_(s)); assert.equal(e, 64); tap = () => t[s.replace(/:/g, "_")](v); } } }); data.get(v).tap = () => tap(); return v; } });
  for (const kind of ["UIPanGestureRecognizer", "UIPinchGestureRecognizer", "UITapGestureRecognizer"]) maker(kind, { initWithTarget_action_: (t, s) => { let name = null; assert.ok(t.respondsToSelector_(s));
    const g = object(kind, { setName_: n => { assert.equal(typeof n, "string"); name = n; }, name: () => name, state: () => w.touch.state, scale: () => w.touch.scale, locationInView_: () => w.touch.at, translationInView_: () => w.touch.by || [0, 0], setMaximumNumberOfTouches_() {} }); data.set(g, { fire: touch => { w.touch = touch; t[s.replace(/:/g, "_")](g); } }); return g; } });
  const colour = name => object("UIColor", { CGColor: () => 99, colorWithAlphaComponent_: () => colour(name), setStroke: () => { w.stroke = name; }, setFill: () => { w.fill = name; } });
  define("UIColor", Object.fromEntries(["clearColor", "whiteColor", "blackColor", "grayColor", "systemRedColor", "systemYellowColor", "systemGreenColor", "systemBlueColor"].map(n => [n, () => colour(n)])));
  define("UIFont", { boldSystemFontOfSize_: () => object("UIFont") }); define("UIBlurEffect", { effectWithStyle_: () => object("UIBlurEffect") });
  const image = (size, scale, note = {}) => { const i = object("UIImage", { size: () => size, scale: () => scale, CGImage: () => { cg = { size, scale, note }; return 7; }, drawInRect_: r => { w.drawn.push(["image", r]); } }); data.set(i, { size, scale, ...note }); return i; }; let cg;
  define("UIImage", { systemImageNamed_: () => object("UIImage"), imageWithCGImage_scale_orientation_: (p, scale, o) => { assert.equal(p, 7); return image(o === 2 || o === 3 ? [cg.size[1], cg.size[0]] : cg.size, scale, { ...cg.note, o }); } });
  define("UIGraphicsImageRendererFormat", { preferredFormat: () => { const d = {}; const f = object("F", prop(d, ["Scale", "Opaque"])); data.set(f, d); return f; } });
  maker("UIGraphicsImageRenderer", { initWithSize_format_: (size, f) => object("R", { imageWithActions_: block => { if (w.noPaint) return null; w.drawn = []; pointers.get(block.p).fn(); return image(size, data.get(f).Scale, { drawn: w.drawn }); } }) });
  const bezier = (ops = []) => object("UIBezierPath", { moveToPoint_: p => { ops.push(p); }, addLineToPoint_: p => { ops.push(p); }, setLineWidth_() {}, setLineCapStyle_() {}, setLineJoinStyle_() {}, CGPath: () => 5, stroke: () => { w.drawn.push(["stroke", w.stroke, ops]); }, fill: () => { w.drawn.push(["fill", w.fill, ops]); } });
  define("UIBezierPath", { bezierPath: () => bezier(), bezierPathWithRoundedRect_cornerRadius_: r => bezier([r]), bezierPathWithRect_: r => bezier([r]) });
  define("CAShapeLayer", { layer: () => { const d = {}; const l = object("CAShapeLayer", { ...prop(d, ["FillColor", "StrokeColor", "LineWidth", "LineCap", "LineJoin", "Path"]), removeFromSuperlayer: () => { w.layers.delete(l); } }); return l; } });
  define("UIScreen", { mainScreen: () => object("UIScreen", { fixedCoordinateSpace: () => object("Space", { bounds: () => [0, 0, 400, 800] }) }) });
  define("UIPasteboard", { generalPasteboard: () => object("UIPasteboard", { setImage_: i => { w.board.push(i); }, setString_: s => { w.boardText = s; } }) });
  w.defineVision = () => {
    define("VNImageRequestHandler", { alloc: () => object("Raw", { initWithCGImage_options_: (cg, opts) => { assert.equal(cg, 7); return object("VNImageRequestHandler", { performRequests_error_: (reqs, err) => { assert.equal(reqs.length, 1); w.ranOCR = true; return !w.ocrFails; } }); } }) });
    define("VNRecognizeTextRequest", { alloc: () => object("Raw", { init: () => object("VNRecognizeTextRequest", { setRecognitionLevel_() {}, setUsesLanguageCorrection_() {},
      results: () => (w.ocrText || []).map(line => object("VNObs", { topCandidates_: n => { assert.equal(n, 1); return object("NSArray", { count: () => 1, firstObject: () => object("VNText", { string: () => line }) }); } })) }) }) });
  };
  if (!missing.includes("vision")) w.defineVision();
  define("SBLockScreenManager", { sharedInstance: () => object("L", { isUILocked: () => w.locked }) }); define("SBBacklightController", { sharedInstanceForMainDisplay: () => object("B", { screenIsOn: () => w.lit }) });
  maker("UIViewController", { init: () => { const v = view("UIView", [0, 0, 400, 800]); return object("UIViewController", { view: () => v, presentViewController_animated_completion_: c => { w.sheet = c; }, presentedViewController: () => w.sheet }); } });
  maker("UIActivityViewController", { initWithActivityItems_applicationActivities_: items => { if (missing.includes("share")) throw new Error("no"); w.shared.push(...items); return object("UIActivityViewController", { popoverPresentationController: () => null }); } });
  const application = object("UIApplication", { windowSceneManager: () => object("M", { activeDisplayWindowScene: () => object("UIWindowScene") }), activeInterfaceOrientation: () => w.turned, takeScreenshot: () => { w.ordinary++; w.seen = w.visible().length; } });
  define("UIApplication", { sharedApplication: () => application });

  const pointer = o => self_.get(o);
  const T = { SEL: s => s, wrap: v => v, unwrap: v => v, keep: v => ({ p: pointer(v) }), nativeAt: p => pointers.get(p),
    mem: s => { const p = next; next += 16n; pointers.set(p, "cstr:" + s); return p; },
    C: (name, ...a) => { assert.ok(a.length && a[0], "a first argument of 0 is not possible"); if (name === "objc_release") { w.released++; return 0n; } if (name === "UIImageWriteToSavedPhotosAlbum") { const [i, t, s] = a; w.saved.push(pointers.get(i)); const to = pointers.get(t); assert.ok(to.respondsToSelector_(s)); to.pinShotSaved_error_info_(pointers.get(i), w.denied ? object("NSError", { localizedDescription: () => "denied" }) : null, 0); return 0n; }
      if (name === "dlopen") { w.dlopened = String(pointers.get(a[0])).replace(/^cstr:/, ""); if (w.visionAfterDlopen) w.defineVision(); return 1n; }
      if (!captures.includes(name)) throw new Error("no function " + name); return pointer(image(size, 3)); } };
  const timer = (s, fn, again) => { s = Math.max(s, 0.02); const t = { at: w.now + s * 1000, s, fn, again }; w.timers.push(t); return () => { w.timers = w.timers.filter(x => x !== t); }; };
  const api = { __jinsb: tools ? { tools: T } : undefined, cls: n => classes[n] || null, log: (...a) => w.logs.push(a.join(" ")), pref: k => k in w.prefs ? w.prefs[k] : null, after: (s, fn) => { timer(s, fn, false); }, every: (s, fn) => timer(s, fn, true),
    onPrefs: fn => { w.onPrefs = fn; }, onSwitch: fn => { w.onSwitch = fn; }, hook: (c, s, fn) => { w.hook = [c, s]; w.press = () => { let passed = 0; fn(null, () => { passed++; }); return passed; }; return true; },
    callback: fn => { const p = next; next += 16n; pointers.set(p, { fn: () => { try { fn(); } catch (e) { w.logs.push("callback: " + e); } } }); return { p }; },
    newClass: (name, above, methods) => { for (const [s, m] of Object.entries(methods)) { assert.ok(Array.isArray(m) && /^v\d+@0:8/.test(m[0]) && typeof m[1] === "function", "newClass wants [types, fn]"); assert.equal((m[0].match(/[@^]v?\d+/g) || []).length - 1, s.split(":").length - 1, `types of ${s}`); }
      return object("Class", { alloc: () => object("Raw", { init: () => { const o = object(name, Object.fromEntries(Object.entries(methods).map(([s, [, fn]]) => [s.replace(/:/g, "_"), (...a) => fn(o, () => 0, ...a)]))); return o; } }) }); }, Date: { now: () => w.now } };
  new Function(...Object.keys(api), SOURCE)(...Object.values(api));

  w.run = seconds => { const end = w.now + seconds * 1000; for (;;) { const t = w.timers.filter(x => x.at <= end).sort((a, b) => a.at - b.at)[0]; if (!t) break; w.now = Math.max(w.now, t.at); if (t.again) t.at += t.s * 1000; else w.timers.splice(w.timers.indexOf(t), 1); t.fn(); } w.now = end; };
  w.visible = (level) => w.windows.filter(x => !data.get(x).Hidden && data.get(x).level !== 1104 && (!level || data.get(x).level === level));
  w.editor = () => w.visible(1101)[0]; w.pins = () => w.visible(1099); w.menu = () => w.visible(1100)[0];
  const all = v => [v, ...data.get(v).kids.flatMap(all), ...(data.get(v).content ? all(data.get(v).content) : [])];
  w.tap = (win, label) => { const b = all(win).find(v => data.get(v).AccessibilityLabel === label); assert.ok(b, "no button " + label); data.get(b).tap(); };
  w.gesture = (win, kind) => data.get(data.get(win).gestures.find(g => g.kind_ === kind));
  w.drag = (from, ...to) => { const g = w.gesture(w.editor(), "UIPanGestureRecognizer"); g.fire({ state: 1, at: [from[0] + 6, from[1] + 8], by: [6, 8] }); for (const at of to) g.fire({ state: 2, at }); g.fire({ state: 3, at: to[to.length - 1] }); };
  w.open = () => { assert.equal(w.press(), 0); w.run(0.1); assert.ok(w.editor(), w.logs.join("\n")); };
  w.errors = () => w.logs.filter(l => !/ready$/.test(l)); w.toast = () => { const t = w.windows.filter(x => data.get(x).level === 1104 && !data.get(x).Hidden)[0]; return t && data.get(data.get(t).kids[0]).Text; };
  w.of = i => data.get(i); return w;
}

test("the buttons open the editor; once more is an ordinary screenshot without it", () => {
  const w = world(); assert.deepEqual(w.hook, ["SBCombinationHardwareButtonActions", "performTakeScreenshotAction"]); w.open(); assert.equal(w.released, 1);
  assert.equal(w.press(), 0); assert.equal(w.editor(), undefined); w.run(0.2); assert.equal(w.ordinary, 1); assert.equal(w.seen, 0); assert.deepEqual(w.errors(), []);
});
test("a crop is copied with its own size and place", () => {
  const w = world(); w.open(); w.drag([50, 100], [200, 300], [250, 340]); w.tap(w.editor(), "Copy"); assert.equal(w.editor(), undefined);
  const i = w.of(w.board[0]); assert.deepEqual(i.size, [200, 240]); assert.equal(i.scale, 3); assert.deepEqual(i.drawn, [["image", [-50, -100, 400, 800]]]); assert.equal(w.toast(), "Copied"); w.run(2); assert.equal(w.toast(), undefined); assert.deepEqual(w.errors(), []);
});
test("a crop can be moved, sized at a corner and replaced; a tiny one changes nothing", () => {
  const size = (...drags) => { const w = world(); w.open(); for (const d of drags) w.drag(...d); w.tap(w.editor(), "Copy"); return [w.of(w.board[0]).size, w.of(w.board[0]).drawn[0][1].slice(0, 2).map(v => -v)]; }, first = [[50, 100], [250, 340]];
  assert.deepEqual(size(first, [[150, 200], [160, 230]]), [[200, 240], [60, 130]]); assert.deepEqual(size(first, [[150, 200], [399, 799]]), [[200, 240], [200, 560]]);
  assert.deepEqual(size(first, [[252, 338], [300, 400]]), [[250, 300], [50, 100]]); assert.deepEqual(size(first, [[10, 500], [110, 700]]), [[100, 200], [10, 500]]);
  assert.deepEqual(size(first, [[10, 500], [14, 503]]), [[200, 240], [50, 100]]); assert.deepEqual(size(), [[400, 800], [0, 0]]);
});
test("pen, arrow, box and blur are in the picture, in order and in their colours; undo takes the last", () => {
  const w = world(); w.open(); w.drag([50, 100], [250, 340]); const e = w.editor();
  w.tap(e, "Draw"); w.drag([60, 110], [70, 120], [80, 130]); w.tap(e, "Colour"); w.tap(e, "Arrow"); w.drag([100, 200], [200, 200]); w.tap(e, "Blur"); w.drag([100, 110], [170, 138]); w.tap(e, "Box"); w.drag([100, 250], [140, 290]); w.drag([10, 10], [90, 90]); w.tap(e, "Undo"); assert.equal(w.layers.size, 3);
  w.tap(e, "Copy"); const d = w.of(w.board[0]).drawn; assert.deepEqual(d.map(x => x.slice(0, x[0] === "stroke" ? 2 : 1)), [["image"], ["stroke", "systemRedColor"], ["stroke", "systemYellowColor"], ["image"], ["stroke", "systemYellowColor"]]);
  assert.deepEqual(d[1][2][0], [10, 10]); assert.deepEqual(d[3][1], [50, 10, 70, 28]); assert.deepEqual(d[4][2], [[50, 150, 40, 40]]); assert.deepEqual(w.errors(), []);
});
test("a blurred part keeps one pixel for 14 points, and is covered if that fails", () => {
  const w = world(); w.open(); w.tap(w.editor(), "Blur"); const made = []; w.drag([100, 110], [170, 138]); assert.deepEqual(w.drawn[0][1].map(v => Math.round(v * 100) / 100), [-7.14, -7.86, 28.57, 57.14]);
  w.noPaint = true; w.drag([10, 10], [60, 60]); w.noPaint = false; w.tap(w.editor(), "Copy"); assert.deepEqual(w.of(w.board[0]).drawn.at(-1), ["fill", "grayColor", [[10, 10, 50, 50]]]);
});
test("a pin stays, moves, is sized and closed; a part of it cannot leave the screen", () => {
  const w = world(); w.open(); w.drag([50, 100], [250, 340]); w.tap(w.editor(), "Pin"); const [p] = w.pins(); assert.deepEqual(p.frame(), [50, 100, 200, 240]);
  const pan = w.gesture(p, "UIPanGestureRecognizer"); pan.fire({ state: 1, at: [20, 30] }); pan.fire({ state: 2, at: [50, 90] }); assert.deepEqual(p.frame(), [80, 160, 200, 240]); pan.fire({ state: 2, at: [20, 30] }); assert.deepEqual(p.frame(), [80, 160, 200, 240]); pan.fire({ state: 2, at: [900, 2000] }); assert.deepEqual(p.frame(), [356, 756, 200, 240]);
  const pinch = w.gesture(p, "UIPinchGestureRecognizer"); pinch.fire({ state: 1, scale: 1 }); pinch.fire({ state: 2, scale: 0.01 }); assert.equal(p.frame()[2], 50); pinch.fire({ state: 2, scale: 50 }); assert.equal(p.frame()[2], 400);
  w.gesture(p, "UITapGestureRecognizer").fire({ state: 3 }); w.tap(w.menu(), "Close"); assert.equal(w.visible().length, 0); w.run(1); assert.ok(!w.timers.some(t => t.again)); assert.deepEqual(w.errors(), []);
});
test("the whole screen is pinned small; two pins; the menu goes by itself", () => {
  const w = world(); w.open(); w.tap(w.editor(), "Pin"); assert.deepEqual(w.pins()[0].frame().map(Math.round), [110, 220, 180, 360]); w.open(); w.drag([0, 0], [100, 100]); w.tap(w.editor(), "Pin"); assert.equal(w.pins().length, 2);
  w.gesture(w.pins()[1], "UITapGestureRecognizer").fire({ state: 3 }); w.tap(w.menu(), "Copy"); assert.equal(w.board.length, 1); assert.equal(w.menu(), undefined); w.gesture(w.pins()[1], "UITapGestureRecognizer").fire({ state: 3 }); assert.ok(w.menu()); w.run(7); assert.equal(w.menu(), undefined);
});
test("Photos tells how it went", () => {
  const w = world(); w.open(); w.tap(w.editor(), "Save"); assert.equal(w.saved.length, 1); assert.equal(w.toast(), "Saved to Photos"); w.denied = true; w.open(); w.tap(w.editor(), "Save"); assert.equal(w.toast(), "Could not save"); assert.match(w.errors()[0], /denied/);
});
test("the share sheet's window goes with the sheet, and when there is none", () => {
  const w = world(); w.open(); w.tap(w.editor(), "Share"); assert.equal(w.shared.length, 1); w.run(5); assert.equal(w.visible(1103).length, 1); w.sheet = null; w.run(1); assert.equal(w.visible(1103).length, 0);
  const x = world({ missing: ["share"] }); x.open(); x.tap(x.editor(), "Share"); assert.equal(x.visible().length, 0); assert.match(x.toast(), /not work/);
});
test("locked: the buttons are iOS's, the editor ends and pins are hidden until it is unlocked", () => {
  const w = world(); w.open(); w.tap(w.editor(), "Pin"); w.open(); w.locked = true; w.run(0.6); assert.equal(w.visible().length, 0); assert.equal(w.press(), 1); w.locked = false; w.run(0.6); assert.equal(w.pins().length, 1); w.lit = false; w.run(0.6); assert.equal(w.pins().length, 0);
});
test("whatever fails ends in an ordinary screenshot and leaves no window", () => {
  for (const w of [world({ captures: [] }), world({ missing: ["UIWindow"] })]) { w.press(); w.run(0.1); assert.equal(w.ordinary, 1); assert.equal(w.visible().length, 0); assert.match(w.errors()[0], /editor/); }
  const second = world({ captures: ["_UICreateScreenUIImageWithRotation"] }); second.open();
});
test("landscape: shown as the display has it, handed over upright", () => {
  for (const [turned, size, shown, given] of [[3, [800, 400], 3, 2], [4, [800, 400], 2, 3], [3, [400, 800], undefined, 2]]) { const w = world({ turned, size }); w.open(); assert.equal(w.of(w.of(w.of(w.editor()).kids[0]).Image).o, shown); w.drag([0, 0], [100, 200]); w.tap(w.editor(), "Copy"); const i = w.of(w.board[0]); assert.equal(i.o, given); assert.deepEqual(i.size, [200, 100]); }
});
test("a shortcut that flips the setting opens it; another setting does not; an editor left alone ends", () => {
  const w = world(); w.onPrefs(); w.run(1); assert.equal(w.editor(), undefined); for (const v of [true, false]) { w.prefs.trigger = v; w.onPrefs(); w.run(1); assert.ok(w.editor()); w.tap(w.editor(), "Close"); } w.open(); w.run(302); assert.equal(w.editor(), undefined);
});
test("the setting, the switch and an old jinsb", () => {
  const w = world({ prefs: { buttons: false } }); assert.equal(w.press(), 1); const x = world(); x.open(); x.tap(x.editor(), "Pin"); x.open(); x.onSwitch(false); assert.equal(x.visible().length, 0); assert.equal(x.press(), 1); assert.match(world({ tools: false }).logs[0], /2\.4\.0/);
});
test("Text recognition copies the words out of the shot", () => {
  const w = world({ ocrText: ["Hello", "world 42"] }); w.open(); w.drag([50, 100], [250, 340]); w.tap(w.editor(), "Text");
  assert.equal(w.boardText, "Hello\nworld 42"); assert.equal(w.toast(), "Copied text"); assert.ok(w.ranOCR); assert.deepEqual(w.errors(), []);
});
test("Text: none found, failed, and Vision unavailable", () => {
  const a = world({ ocrText: [] }); a.open(); a.tap(a.editor(), "Text"); assert.equal(a.toast(), "No text found"); assert.equal(a.boardText, undefined);
  const b = world({ missing: ["vision"] }); b.open(); b.tap(b.editor(), "Text"); assert.equal(b.toast(), "Text recognition unavailable");
  const c = world({ ocrText: ["x"], ocrFails: true }); c.open(); c.tap(c.editor(), "Text"); assert.equal(c.toast(), "Text recognition unavailable"); assert.equal(c.boardText, undefined);
});
test("Text from a pinned shot's menu", () => {
  const w = world({ ocrText: ["pinned text"] }); w.open(); w.tap(w.editor(), "Pin"); const p = w.pins()[0];
  w.gesture(p, "UITapGestureRecognizer").fire({ state: 3 }); w.tap(w.menu(), "Text"); assert.equal(w.boardText, "pinned text"); assert.equal(w.menu(), undefined); assert.deepEqual(w.errors(), []);
});
test("Vision is loaded on demand: absent until dlopen, then OCR works", () => {
  const w = world({ missing: ["vision"], visionAfterDlopen: true, ocrText: ["loaded now"] });
  w.open(); w.tap(w.editor(), "Text");
  assert.equal(w.dlopened, "/System/Library/Frameworks/Vision.framework/Vision");
  assert.equal(w.boardText, "loaded now"); assert.equal(w.toast(), "Copied text"); assert.deepEqual(w.errors(), []);
});
