// node --test      A small stand-in for SpringBoard and for jinsb's engine. It proves the script's logic, not iOS.
"use strict";
const test = require("node:test"), assert = require("node:assert"), fs = require("node:fs"), path = require("node:path");
const SOURCE = fs.readFileSync(path.join(__dirname, "..", "mitsuha.js"), "utf8");

function world({ prefs = {}, owner = "com.apple.MediaRemoteUI", pixel = [200, 100, 50], engine = true, missing = [] } = {}) {
  const w = { prefs: { lock: true, ...prefs }, logs: [], timers: [], lit: true, playing: true, pid: 77, locked: true, app: false, heard: [], now: 0, item: "song 1", covers: 0, freed: [] }, classes = {}, define = (name, methods) => { if (!missing.includes(name)) classes[name] = object("Class", { name_: name, ...methods }); };
  // Objects answer to known selectors only, with the right number of arguments, as the engine does.
  function object(name, methods = {}) {
    const all = { class: () => ({ toString: () => name }), isKindOfClass_: c => c.name_ === name || c.name_ === methods.above_, isEqual_: o => o === self, respondsToSelector_: s => s.replace(/:/g, "_") in all, ...methods };
    const self = new Proxy({}, { get: (t, k) => { if (k === "name_" || k === "d") return all[k]; if (typeof k !== "string") return k === Symbol.toPrimitive ? () => name : undefined; if (!(k in all)) throw new Error(`no method ${k} on ${name}`);
      return (...a) => { const n = (k.replace(/^_+/, "").match(/_/g) || []).length; if (a.length !== n) throw new Error(`${k} takes ${n}, ${a.length} given`); for (const x of a.flat(3)) if (x === undefined || typeof x === "function" || Number.isNaN(x)) throw new Error(`${k}: ${x}`); return all[k](...a); }; } });
    return self;
  }
  const setters = (d, names) => Object.fromEntries(names.map(n => [`set${n}_`, v => { d[n] = v; }]));
  const layer = (name = "CALayer") => { const d = { kids: [], sets: 0 }; const l = object(name, { d, ...setters(d, ["Frame", "Opacity", "CompositingFilter", "Actions", "CornerRadius", "CornerCurve", "ZPosition", "FillColor", "StrokeColor", "LineWidth", "LineJoin", "BackgroundColor"]), setPath_: v => { d.Path = v; d.sets++; }, cornerRadius: () => d.CornerRadius || 0, addSublayer_: x => { d.kids.push(x); x.d.up = d; }, removeFromSuperlayer: () => { d.up.kids.splice(d.up.kids.findIndex(x => x.d === d), 1); } }); return l; };
  function view(name, frame, kids = [], more = {}) {
    const d = { frame, kids: [], up: null, hidden: false, layer: layer() }, v = object(name, { d, frame: () => d.frame, setFrame_: f => { d.frame = f; }, bounds: () => [0, 0, d.frame[2], d.frame[3]], layer: () => d.layer, subviews: () => [...d.kids], superview: () => d.up, isHidden: () => d.hidden, setUserInteractionEnabled_() {}, setClipsToBounds_() {},
      window: () => { let x = v; while (x.d.up) x = x.d.up; return x.class().toString().endsWith("Window") ? x : null; }, nextResponder: () => d.controller || d.up, removeFromSuperview: () => { if (d.up) d.up.d.kids.splice(d.up.d.kids.indexOf(v), 1); d.up = null; },
      insertSubview_atIndex_: (s, i) => { s.removeFromSuperview(); d.kids.splice(i, 0, s); s.d.up = v; }, insertSubview_belowSubview_: (s, o) => { s.removeFromSuperview(); d.kids.splice(d.kids.indexOf(o), 0, s); s.d.up = v; }, ...more });
    for (const k of kids) { d.kids.push(k); k.d.up = v; } return v;
  }
  const content = w.content = view("CSActivityContentView", [0, 0, 374, 144]), descriptor = object("D", { platterTargetBundleIdentifier: () => owner });
  content.d.controller = object("VC", { above_: "UIViewController", hostViewController: () => object("H", { activitySceneDescriptor: () => object("S", { activityDescriptor: () => descriptor }) }) });
  w.platter = view("PLPlatterCustomContentView", [0, 0, 374, 144], [content]); w.main = view("CSMainPageView", [0, 0, 400, 800], [view("List", [0, 0, 400, 800], [w.platter])]); w.sheet = view("SBCoverSheetWindow", [0, 0, 400, 800], [w.main]);
  w.icons = view("SBIconContentView", [0, 0, 400, 800]); w.homeView = view("SBHomeScreenView", [0, 0, 400, 800], [view("Legibility", [0, 0, 1, 1]), w.icons]); w.homeWindow = view("SBHomeScreenWindow", [0, 0, 400, 800], [w.homeView]); w.home = () => { w.locked = false; w.sheet.d.hidden = true; };
  const all = v => [v, ...v.d.kids.flatMap(all)], find = name => [w.sheet, w.homeWindow].flatMap(all).filter(v => v.class().toString() === name);
  const observers = w.observers = new Map();
  define("UIView", { alloc: () => object("Raw", { initWithFrame_: f => view("UIView", f) }) }); define("UIViewController", {}); define("CALayer", { layer: () => layer() }); define("CAShapeLayer", { layer: () => layer("CAShapeLayer") });
  define("CABasicAnimation", { animationWithKeyPath_: () => object("A", { setDuration_() {} }) }); define("UIColor", { colorWithRed_green_blue_alpha_: (...c) => object("UIColor", { CGColor: () => c }) });
  define("UIBezierPath", { bezierPath: () => { const ops = []; return object("P", { moveToPoint_: p => ops.push(p), addLineToPoint_: p => ops.push(p), addQuadCurveToPoint_controlPoint_: (p, c) => ops.push([...p, ...c]), closePath: () => ops.push("close"), CGPath: () => ops }); } });
  define("SBMediaController", { sharedInstance: () => object("M", { isPlaying: () => w.playing, nowPlayingProcessPID: () => w.pid }) }); define("SBBacklightController", { sharedInstanceForMainDisplay: () => object("B", { screenIsOn: () => w.lit }) }); define("SBLockScreenManager", { sharedInstance: () => object("L", { isUILocked: () => w.locked }) });
  define("MRUAudioAnalyzer", { audioAnalyzerForPID_: pid => object("MRUAudioAnalyzer", { addObserver_: o => observers.set(pid, o), removeObserver_: o => { assert.equal(observers.get(pid), o); observers.delete(pid); }, isRunning: () => observers.has(pid), start: () => {} }) });
  define("MRDestination", { localDestination: () => object("MRDestination") }); define("MRPlaybackQueueRequest", { defaultPlaybackQueueRequestWithRange_: r => { assert.deepEqual(r, [0, 1]); return object("Q", { setIncludeMetadata_() {}, setArtworkWidth_() {}, setArtworkHeight_() {} }); } });
  define("MRNowPlayingControllerConfiguration", { alloc: () => object("Raw", { initWithDestination_: () => object("C", { setRequestPlaybackQueue_() {}, setPlaybackQueueRequest_() {} }) }) });
  const item = () => object("I", { identifier: () => w.item, artwork: () => w.item ? object("Art", { imageData: () => object("NSData", { length: () => 9 }) }) : null });
  define("MRNowPlayingController", { alloc: () => object("Raw", { initWithConfiguration_: () => object("MRNowPlayingController", { beginLoadingUpdates() {}, response: () => object("R", { playbackQueue: () => w.item ? object("PQ", { contentItems: () => [item()] }) : null }) }) }) });
  define("UIImage", { imageWithData_: () => { w.covers++; return object("UIImage", { drawInRect_: r => assert.deepEqual(r, [0, 0, 1, 1]) }); } }); define("NSMutableData", { dataWithLength_: () => object("NSMutableData", { mutableBytes: () => ({ p: 4096n }), base64EncodedStringWithOptions_: () => Buffer.from([...pixel, 255]).toString("base64") }) });
  const T = { C: (name, ...a) => { assert.ok(a.length && a.every(x => typeof x === "bigint") && a[0], name); if (/Release$/.test(name)) w.freed.push(name); return 5n; } };
  const timer = (s, fn, again) => { const t = { at: w.now + s, s, fn, again }; w.timers.push(t); return () => { w.timers = w.timers.filter(x => x !== t); }; };
  const api = { __jinsb: engine ? { tools: T } : undefined, cls: n => classes[n] || null, views: find, log: (...a) => w.logs.push(a.join(" ")), pref: k => k in w.prefs ? w.prefs[k] : null, after: (s, fn) => timer(s, fn, false), every: (s, fn) => timer(s, fn, true), onPrefs: fn => { w.changed = p => { w.prefs = { lock: true, ...p }; fn(); }; }, onSwitch: fn => { w.turn = fn; }, hook: () => { throw new Error("no hooks"); },
    newClass: (name, above, methods) => { const m = methods["audioAnalyzer:didUpdateWaveform:"]; assert.equal(m[0], "v32@0:8@16@24"); w.tell = m[1]; return object("Class", { alloc: () => object("Raw", { init: () => object(name) }) }); } };
  w.beat = (bands, n = 1) => { for (let i = 0; i < n * observers.size; i++) w.tell(null, null, null, object("MRUWaveformData", { amplitudes: () => bands })); };
  new Function(...Object.keys(api), SOURCE)(...Object.values(api));
  w.run = s => { const end = w.now + s; for (;;) { const t = w.timers.filter(x => x.at <= end + 1e-9).sort((a, b) => a.at - b.at)[0]; if (!t) break; w.now = t.at; if (t.again) t.at += t.s; else w.timers = w.timers.filter(x => x !== t); t.fn(); } w.now = end; };
  w.wave = host => host.d.kids.find(v => v.class().toString() === "UIView" && v.d.layer.d.kids.length); w.root = host => w.wave(host).d.layer.d.kids[0].d; w.errors = () => w.logs.filter(l => /error|no method|takes/i.test(l)); return w;
}
const LOUD = [0.9, 0.5, 0.3, 0.6, 0.2, 0.1];

test("the wave is below the player in its card and behind the notifications, and not on the Home Screen meanwhile", () => {
  const w = world(); w.run(1); assert.equal(w.platter.d.kids.indexOf(w.wave(w.platter)), 0); assert.equal(w.platter.d.kids[1], w.content); assert.equal(w.main.d.kids.indexOf(w.wave(w.main)), 0); assert.deepEqual([...w.observers.keys()], [77]);
  w.beat(LOUD); assert.equal(w.root(w.platter).Opacity, 1); assert.equal(w.root(w.main).Opacity, 1); assert.equal((w.wave(w.homeView) ? w.root(w.homeView).Opacity : 0), 0); assert.deepEqual(w.errors(), []);
});
test("eight points are the six bands between two fixed ends, and the second wave comes a quarter of a second later", () => {
  const w = world(); w.run(1); w.beat(LOUD); const [first, second] = w.root(w.main).kids, peaks = p => p.slice(2, -2).filter((x, i) => i % 2).map(([, y]) => Math.round((680 - y) / 1.7) / 100);
  assert.deepEqual(peaks(first.d.Path), [...LOUD, 0]); assert.deepEqual(peaks(second.d.Path), [0, 0, 0, 0, 0, 0, 0]); w.beat([0.1, 0.1, 0.1, 0.1, 0.1, 0.1], 5); assert.deepEqual(peaks(second.d.Path), [...LOUD, 0]);
  assert.deepEqual(first.d.Path[0], [0, 802]); assert.equal(first.d.Path.at(-1), "close"); assert.deepEqual(w.errors(), []);
});
test("the colour is that of the cover, livelier; another song changes it", () => {
  const w = world(); w.run(1.1); w.beat(LOUD); const c = w.root(w.main).kids[0].d.FillColor; assert.ok(c[0] > c[1] && c[1] > c[2] && c[3] === 0.6, c.join()); assert.equal(w.covers, 1); w.run(5); assert.equal(w.covers, 1); w.item = "song 2"; w.run(2); assert.equal(w.covers, 2); assert.deepEqual(w.freed.slice(0, 2), ["CGContextRelease", "CGColorSpaceRelease"]); assert.deepEqual(w.errors(), []);
});
test("silence hides the wave; a pause, a dark screen and an app stop the listening", () => {
  const w = world(); w.run(1); w.beat(LOUD); w.beat([0, 0, 0, 0, 0, 0], 20); assert.equal(w.root(w.main).Opacity, 0); w.beat(LOUD); assert.equal(w.root(w.main).Opacity, 1);
  for (const [stop, go] of [[() => { w.playing = false; }, () => { w.playing = true; }], [() => { w.lit = false; }, () => { w.lit = true; }]]) { stop(); w.run(0.5); assert.equal(w.observers.size, 0); assert.equal(w.root(w.main).Opacity, 0); go(); w.run(0.5); assert.equal(w.observers.size, 1); w.beat(LOUD); assert.equal(w.root(w.main).Opacity, 1); }
  w.home(); w.run(1); assert.ok(w.wave(w.homeView)); w.beat(LOUD); assert.equal(w.root(w.homeView).Opacity, 1); assert.equal(w.homeView.d.kids.indexOf(w.wave(w.homeView)), 0); w.icons.d.hidden = true; w.run(0.5); assert.equal(w.observers.size, 0); assert.equal(w.root(w.homeView).Opacity, 0); assert.deepEqual(w.errors(), []);
});
test("the icons stay above the wave when iOS puts them somewhere else", () => {
  const w = world(); w.home(); w.run(1); const drawn = () => w.homeView.d.kids.map((v, i) => [v.d.layer.d.ZPosition || 0, i, v]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(x => x[2]);
  for (const at of [0, 1, 2]) { w.homeView.insertSubview_atIndex_(w.icons, at); w.run(1); w.beat(LOUD); assert.equal(drawn()[0], w.wave(w.homeView)); } for (const host of [w.main, w.platter]) if (w.wave(host)) assert.equal(w.wave(host).d.layer.d.ZPosition, -1); assert.deepEqual(w.errors(), []);
});
test("another app's Live Activity gets no wave; another player is heard", () => {
  const w = world({ owner: "com.pizza.delivery" }); w.run(1); assert.equal(w.wave(w.platter), undefined); assert.ok(w.logs.some(l => l.includes("com.pizza.delivery"))); w.pid = 88; w.run(0.5); assert.deepEqual([...w.observers.keys()], [88]);
});
test("a card that is used again for something else loses the wave, and its next place gets it", () => {
  const w = world(); w.run(1); w.content.removeFromSuperview(); w.run(0.5); assert.equal(w.wave(w.platter), undefined); w.platter.insertSubview_atIndex_(w.content, 0); w.run(1); assert.ok(w.wave(w.platter));
});
test("every style and colour draws; settings count at once", () => {
  const w = world(); w.run(1);
  for (const style of ["Wave", "Bars", "Line", "Dots", "Siri"]) for (const colours of ["Album", "Siri", "Custom"]) { w.changed({ style, colours, hex: "#00e5ff", points: 12 }); w.run(0.5); w.beat(LOUD, 12); const r = w.root(w.main), own = r.kids[0].d, c = own.FillColor || own.StrokeColor || own.kids[0].d.BackgroundColor;
    assert.equal(r.Opacity, colours === "Siri" ? 0.6 : 1); if (colours === "Custom") assert.deepEqual(c, [0, 229 / 255, 1, 0.6]); if (colours === "Siri") assert.deepEqual(c, [1, 0, 0, 1]); if (own.kids.length) assert.equal(own.kids.length, 12); assert.equal(w.main.d.kids.filter(v => v.class().toString() === "UIView").length, 1); }
  w.changed({ lock: false, card: false }); w.run(1); assert.equal(w.wave(w.main), undefined); assert.equal(w.wave(w.platter), undefined); assert.equal(w.observers.size, 0); assert.deepEqual(w.errors(), []);
});
test("the switch takes everything away and brings it back", () => {
  const w = world(); w.run(1); w.turn(false); w.run(2); assert.equal(w.observers.size, 0); for (const h of [w.main, w.platter, w.homeView]) assert.equal(w.wave(h), undefined); w.turn(true); w.run(1); w.beat(LOUD); assert.equal(w.root(w.main).Opacity, 1); assert.deepEqual(w.errors(), []);
});
test("without the cover's classes it is grey, and without jinsb's tools or the analyzer it says so", () => {
  const w = world({ missing: ["MRPlaybackQueueRequest"] }); w.run(3); w.beat(LOUD); assert.deepEqual(w.root(w.main).kids[0].d.FillColor, [0.75, 0.75, 0.8, 0.6]); assert.equal(w.logs.filter(l => /cover/.test(l)).length, 1);
  assert.match(world({ engine: false }).logs[0], /2\.4\.0/); assert.match(world({ missing: ["MRUAudioAnalyzer"] }).logs[0], /no MRUAudioAnalyzer/);
});
test("by default the Lock Screen has one wave, in the card", () => { const w = world({ prefs: { lock: null } }); w.run(1); assert.ok(w.wave(w.platter)); assert.equal(w.wave(w.main), undefined); });
