(function () {let __n = 0; hook("MRUWaveformData", "amplitudes", () => { const t = ++__n / 20, k = Math.exp(-(t % 0.5) * 6); return [0.25 + 0.6 * k, 0.2 + 0.35 * k + 0.15 * Math.sin(t * 7), 0.35 + 0.25 * Math.sin(t * 5), 0.3 + 0.2 * Math.sin(t * 9 + 1), 0.25 + 0.3 * Math.exp(-(t % 0.25) * 9), 0.15 + 0.15 * Math.sin(t * 11)].map(v => Math.max(0, v)); });
globalThis.nm = o => String(o.call("class").description()); globalThis.has = (o, s) => !!o && o.respondsToSelector_(s);
globalThis.order = when => { for (const h of views("SBHomeScreenView")) log(when + ": " + h.subviews().map(s => nm(s) + (s.isHidden() ? " hidden" : "") + " z" + s.layer().zPosition()).join(" | ")); };
order("before"); (function () {// Mitsuha for jinsb, iOS 27: the jelly wave that dances to the music, on the Lock Screen and the Home Screen.
// Port of Mitsuha Forever, https://github.com/ryannair05/MitsuhaForever and its libmitsuhaforever (MIT, Copyright (c) 2019 Andy Shin,
// Copyright (c) 2019 Nepeta). Shapes, colours and delays are theirs.
//
// The original takes the sound from a helper in iOS's audio server, where no script can go. iOS has a listener of its own, for the small
// waveform of the player: MRUAudioAnalyzer. It hears one process, needs no more than what SpringBoard is allowed to do, and tells its
// observers on the main thread, 20 times a second, how loud six bands are (0 to 1). Core Animation draws what is between two of those.
// Since iOS 16 the player on the Lock Screen is a Live Activity, drawn by another process: the wave goes into its card, below that picture.
const VERSION = "0.1.1", LISTENER = "SideScrollMitsuhaListener";
const LAG = 5;                                   // the second wave repeats the first this many beats (of 1/20 s) later, a third one twice as many
const QUIET = 0.004, PATIENCE = 20;              // below this it is silence; after so many silent beats the wave goes away

const has = (o, s) => !!o && !!o.respondsToSelector_(s), ask = (o, s) => has(o, s) ? o[s.replace(/:/g, "_")]() : null;
const clamp = (v, low, high) => Math.max(low, Math.min(high, v)), kind = o => String(o.class());
const number = (k, d, low, high) => { const v = Number(pref(k)); return pref(k) !== null && Number.isFinite(v) ? clamp(v, low, high) : d; };
const settings = () => ({
  card: pref("card") !== false, lock: pref("lock") === true, home: pref("home") !== false,
  style: pref("style") || "Wave", colours: pref("colours") || "Album", hex: String(pref("hex") || ""), alpha: number("alpha", 60, 10, 100) / 100,
  points: Math.round(number("points", 8, 4, 24)), strength: number("strength", 100, 25, 400) / 100, offset: number("offset", 0, -150, 150),
});

// ---------------- shapes: numbers only ----------------
// n heights out of the bands. A wave is tied down at both ends, so eight points are the six bands.
function spread(bands, n, tied) {
  const inner = tied ? n - 2 : n, out = [];
  for (let i = 0; i < inner; i++) { const at = inner > 1 ? i * (bands.length - 1) / (inner - 1) : 0, low = Math.floor(at), high = Math.min(low + 1, bands.length - 1); out.push(bands[low] + (bands[high] - bands[low]) * (at - low)); }
  return tied ? [0, ...out, 0] : out;
}
// The jelly: two curves from point to point, flat where they meet a point. [x, y, control x, control y]; up is less.
function jelly(heights, width, height, base) {
  const at = i => [i * width / (heights.length - 1), base - heights[i] * height], out = [];
  for (let i = 1; i < heights.length; i++) { const [x1, y1] = at(i - 1), [x2, y2] = at(i), x = (x1 + x2) / 2, y = (y1 + y2) / 2; out.push([x, y, (x1 + x) / 2, y1], [x2, y2, (x + x2) / 2, y2]); }
  return out;
}
function rgb(hex) { const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim()); return m ? [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16) / 255) : null; }
function lively([r, g, b]) {                     // the average of a cover tends to be grey and dark, and then cannot be seen
  const high = Math.max(r, g, b), low = Math.min(r, g, b); if (high < 0.02) return [0.55, 0.55, 0.6];
  const more = high - low < 0.04 ? 1 : 1.35, lift = Math.max(1, 0.6 / high); return [r, g, b].map(v => clamp((high - (high - v) * more) * lift, 0, 1));
}

function mitsuha(T) {
  const safely = (what, fn) => { try { return fn(); } catch (e) { const s = "Mitsuha: " + what + ": " + e; if (s !== safely.last) log(s); safely.last = s; return null; } };
  const pointer = p => typeof p === "object" && p ? p.p : BigInt(p || 0), media = () => cls("SBMediaController").sharedInstance();
  const light = () => { const c = cls("SBBacklightController"); return has(c, "sharedInstanceForMainDisplay") ? c.sharedInstanceForMainDisplay() : c.sharedInstance(); };
  let on = true, set = settings(), colour = null, beats = 0, silent = PATIENCE, heard = false, past = [], analyzer = null, pid = 0, looked = 0, round = 0; const notes = new Set();
  const note = text => { if (!notes.has(text)) { notes.add(text); log("Mitsuha: " + text); } };

  // ---------------- the sound ----------------
  const listener = newClass(LISTENER, "NSObject", { "audioAnalyzer:didUpdateWaveform:": ["v32@0:8@16@24", (self, orig, from, data) => { safely("beat", () => beat(data.amplitudes())); }] }).alloc().init();
  function listen(to) {
    if (to === pid) return; if (analyzer) { const old = analyzer; analyzer = null; safely("stop", () => old.removeObserver_(listener)); } pid = to; heard = false; if (!to) return;
    analyzer = cls("MRUAudioAnalyzer").audioAnalyzerForPID_(to); analyzer.addObserver_(listener); if (!analyzer.isRunning()) analyzer.start();
  }
  function beat(bands) {
    if (!on || !bands || !bands.length) return; beats++; const loud = Math.max(...bands); silent = loud > QUIET ? 0 : silent + 1; if (loud > QUIET && !heard) { heard = true; note("hears the music"); }
    if (beats === 200 && !heard) note("200 beats, all of them silent");
    const now = { bands: bands.map(v => clamp(v * set.strength, 0, 1.25)), made: new Map() }; past.unshift(now); past.length = Math.min(past.length, LAG * 2 + 1);
    const hidden = silent >= PATIENCE; for (const p of places) if (p.view && p.shown) { fade(p, hidden ? 0 : 1); if (!hidden || silent < PATIENCE + LAG * 2 + 2) draw(p); }
  }

  // ---------------- the drawing ----------------
  const MODES = { Album: 2, Siri: 3, Custom: 2 }, SIRI = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const actions = names => { const d = {}; for (const n of names) { const a = cls("CABasicAnimation").animationWithKeyPath_(n); a.setDuration_(0.15); d[n] = a; } return d; };
  // One path for all layers of a place that show the same beat.
  function shape(now, p, way, how) {             // how: "wave" goes down to the lower edge, "ring" back along the resting line, "line" is open
    const [W, H] = p.size, key = p.name + way; let path = now.made.get(key); if (path) return path; path = cls("UIBezierPath").bezierPath(); const low = how === "wave" ? H + 2 : p.base;
    path.moveToPoint_([0, how === "line" ? p.base : low]); if (how !== "line") path.addLineToPoint_([0, p.base]);
    for (const [x, y, cx, cy] of jelly(spread(now.bands, set.points, true), W, p.tall * way, p.base)) path.addQuadCurveToPoint_controlPoint_([x, y], [cx, cy]);
    if (how !== "line") { path.addLineToPoint_([W, low]); path.closePath(); } now.made.set(key, path); return path;
  }
  function build(p) {
    const old = p.root; p.layers = []; p.root = cls("CALayer").layer(); p.root.setFrame_([0, 0, p.size[0], p.size[1]]); p.root.setOpacity_(0); p.opacity = 0; p.view.layer().addSublayer_(p.root); if (old) old.removeFromSuperlayer();
    const [W, H] = p.size, middle = set.style === "Siri", base = p.base = (p.name === "card" ? H * (middle ? 0.5 : 0.72) : H - (middle ? 190 : 120)) - set.offset, tall = p.tall = p.name === "card" ? H * (middle ? 0.42 : 0.55) : 170, n = MODES[set.colours] || 2;
    for (let i = 0; i < (set.style === "Bars" || set.style === "Dots" || set.style === "Line" ? (n === 3 ? 3 : 1) : n); i++) {
      const common = l => { if (n === 3) l.setCompositingFilter_("screenBlendMode"); p.root.addSublayer_(l); return l; };
      if (set.style === "Bars" || set.style === "Dots") {
        const gap = 5, w = Math.max(1, (W - gap) / set.points - gap), group = common(cls("CALayer").layer()), moves = actions(["position", "bounds"]), bars = []; group.setFrame_([0, 0, W, H]);
        for (let k = 0; k < set.points; k++) { const l = cls("CALayer").layer(), dot = set.style === "Dots"; l.setActions_(moves); l.setCornerRadius_(dot ? w / 2 : Math.min(w / 2, 6)); group.addSublayer_(l); bars.push(l); }
        const put = heights => heights.forEach((v, k) => { const top = base - v * tall, x = gap + k * (w + gap); bars[k].setFrame_(set.style === "Dots" ? [x, top, w, w] : [x, top, w, Math.max(1, H - top)]); });
        p.layers.push({ lag: i * LAG, paint: c => bars.forEach(l => l.setBackgroundColor_(c)), put: now => put(spread(now.bands, set.points, false)) }); continue;
      }
      for (const way of middle ? [1, -1] : [1]) {
        const l = common(cls("CAShapeLayer").layer()), line = set.style === "Line", how = line ? "line" : middle ? "ring" : "wave"; l.setActions_(actions(["path"])); l.setFrame_([0, 0, W, H]);
        if (line) { l.setFillColor_(null); l.setLineWidth_(5); l.setLineJoin_("round"); }
        p.layers.push({ lag: i * LAG, paint: c => line ? l.setStrokeColor_(c) : l.setFillColor_(c), put: now => l.setPath_(shape(now, p, way, how).CGPath()) });
      }
    }
    paint(p); const rest = { bands: [0, 0, 0, 0, 0, 0], made: new Map() }; for (const l of p.layers) l.put(rest);
  }
  const draw = p => { for (const l of p.layers) { const then = past[l.lag]; if (then) l.put(then); } };
  const fade = (p, to) => { if (to) to = set.colours === "Siri" ? set.alpha : 1; if (p.opacity !== to) { p.opacity = to; p.root.setOpacity_(to); } };       // Siri's colours are mixed first: where all three meet it is white
  function paint(p) {
    const own = set.colours === "Custom" ? rgb(set.hex) || [1, 1, 1] : colour || [0.75, 0.75, 0.8];
    p.layers.forEach((l, i) => { const c = set.colours === "Siri" ? SIRI[(l.lag / LAG) % 3] : own; l.paint(cls("UIColor").colorWithRed_green_blue_alpha_(c[0], c[1], c[2], set.colours === "Siri" ? 1 : set.alpha).CGColor()); });
  }

  // ---------------- the cover ----------------
  let art = null, artOf = null;
  function askForCover() {                       // MediaRemote keeps its answer up to date: what plays now, with a small picture
    if (art || art === false) return; art = false;
    safely("cover", () => {
      const q = cls("MRPlaybackQueueRequest").defaultPlaybackQueueRequestWithRange_([0, 1]), c = cls("MRNowPlayingControllerConfiguration").alloc().initWithDestination_(cls("MRDestination").localDestination());
      q.setIncludeMetadata_(true); q.setArtworkWidth_(60); q.setArtworkHeight_(60); c.setRequestPlaybackQueue_(true); c.setPlaybackQueueRequest_(q);
      const made = cls("MRNowPlayingController").alloc().initWithConfiguration_(c); made.beginLoadingUpdates(); art = made; });
  }
  function average(image) {                      // the picture drawn into one pixel
    const data = cls("NSMutableData").dataWithLength_(4), space = pointer(T.C("CGColorSpaceCreateDeviceRGB", 1n)), ctx = T.C("CGBitmapContextCreate", pointer(data.mutableBytes()), 1n, 1n, 8n, 4n, space, 1n); if (!ctx) throw new Error("no bitmap");       // (the last 1: RGBA)
    T.C("UIGraphicsPushContext", ctx); try { image.drawInRect_([0, 0, 1, 1]); } finally { T.C("UIGraphicsPopContext", 1n); T.C("CGContextRelease", ctx); T.C("CGColorSpaceRelease", space); }
    const s = String(data.base64EncodedStringWithOptions_(0)), code = c => "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".indexOf(c), all = code(s[0]) * 262144 + code(s[1]) * 4096 + code(s[2]) * 64 + code(s[3]);
    return [all >> 16 & 255, all >> 8 & 255, all & 255].map(v => v / 255);
  }
  function cover() {
    if (set.colours !== "Album") return; askForCover(); if (!art) return;
    const answer = art.response(), queue = answer && answer.playbackQueue(), item = queue && (queue.contentItems() || [])[0], a = item && item.artwork(), data = a && a.imageData(); if (!data) return;
    const which = String(item.identifier()) + data.length(); if (which === artOf) return; artOf = which;
    const image = cls("UIImage").imageWithData_(data); if (!image) return; colour = lively(average(image)); note("has a cover"); for (const p of places) if (p.view) paint(p);
  }

  // ---------------- the places ----------------
  const seen = v => { const w = v && v.window(); return !!w && !w.isHidden(); };
  const controllerOf = v => { let r = v.nextResponder(); for (let i = 0; r && i < 6; i++, r = r.nextResponder()) if (r.isKindOfClass_(cls("UIViewController"))) return r; return null; };
  function isPlayer(v) {                         // the Live Activity of iOS's own player, whatever app plays
    const d = ask(ask(ask(controllerOf(v), "hostViewController"), "activitySceneDescriptor"), "activityDescriptor"), owner = String(ask(d, "platterTargetBundleIdentifier"));
    if (/mediaremote|nowplaying/i.test(owner)) return true; note("another activity: " + owner); return false;
  }
  const places = [
    { name: "card", find: () => { for (const v of views("CSActivityContentView")) if (seen(v) && isPlayer(v)) { let h = v; for (let i = 0; i < 4 && h && kind(h) !== "PLPlatterCustomContentView"; i++) h = h.superview(); h = h && kind(h) === "PLPlatterCustomContentView" ? h : v.superview(); return { host: h, mark: v }; } return null; },
      good: p => seen(p.mark) && isPlayer(p.mark), },
    { name: "lock", find: () => { const v = views("CSMainPageView")[0]; return v ? { host: v } : null; }, good: p => seen(p.host) },
    { name: "home", find: () => { const v = views("SBHomeScreenView")[0]; if (!v) return null; const mark = v.subviews().find(s => kind(s) === "SBIconContentView"); return mark ? { host: v, mark } : null; },       // (hidden while an app is open)
      good: p => seen(p.host) && !p.mark.isHidden() && !covered() },
  ];
  const covered = () => { const s = places[1].host || places[0].host; return s ? seen(s) : !!ask(cls("SBLockScreenManager").sharedInstance(), "isUILocked"); };
  function leave(p) { const v = p.view; p.view = p.host = p.mark = p.root = null; p.layers = []; p.shown = false; if (v) safely("leave", () => v.removeFromSuperview()); }
  function enter(p, found) {
    leave(p); Object.assign(p, found); const b = p.host.bounds(); p.size = [b[2], b[3]]; p.view = cls("UIView").alloc().initWithFrame_([0, 0, b[2], b[3]]); p.view.setUserInteractionEnabled_(false); p.view.setClipsToBounds_(true);
    if (p.name === "card") { const r = Number(p.host.layer().cornerRadius()) || 24; p.view.layer().setCornerRadius_(r); p.view.layer().setCornerCurve_("continuous"); } put(p); build(p); note("is on the " + p.name + " (" + kind(p.host) + ")");
  }
  function visit(p, search) {
    if (!set[p.name]) { if (p.view) leave(p); return false; }
    let good = !!p.view && p.good(p); if (!good && p.name === "card" && p.view) leave(p);
    if (!p.view && search) { const found = p.find(); if (found) { enter(p, found); good = p.good(p); } }
    if (good) { const b = p.host.bounds(); if (Math.abs(b[2] - p.size[0]) + Math.abs(b[3] - p.size[1]) > 0.5) { p.size = [b[2], b[3]]; p.view.setFrame_([0, 0, b[2], b[3]]); build(p); } if (!sameView(p.view.superview(), p.host)) put(p); }
    if (!good && p.view && p.shown) fade(p, 0); p.shown = good; return good;
  }
  // Below everything else in there, by depth, too: iOS puts the icons back at a place of their own whenever an app closes, and that was below the wave.
  const put = p => { p.view.layer().setZPosition_(-1); p.host.insertSubview_atIndex_(p.view, 0); };
  const sameView = (a, b) => !!a && !!b && !!a.isEqual_(b);
  function look() {
    if (!on) return; const music = media(), plays = light().screenIsOn() && music.isPlaying(); let any = false;
    if (plays) { const search = ++looked % 2 === 1; for (const p of places) if (safely(p.name, () => visit(p, search))) any = true; } else for (const p of places) if (p.shown) { fade(p, 0); p.shown = false; }
    safely("sound", () => listen(any ? Number(music.nowPlayingProcessPID()) : 0)); if (any) { if (round++ % 2 === 0) safely("cover", cover); } else { past = []; silent = PATIENCE; }
  }
  function end() { safely("end", () => listen(0)); places.forEach(leave); past = []; silent = PATIENCE; }

  every(0.5, () => safely("look", look));
  onPrefs(() => { set = settings(); end(); artOf = null; if (on) safely("look", look); });
  onSwitch(now => { on = now; if (now) safely("look", look); else end(); });
  log("Mitsuha " + VERSION + " is ready");
}

if (typeof __jinsb === "undefined" || !__jinsb.tools || typeof newClass !== "function") log('Mitsuha: needs jinsb 2.4.0 or later with "Stay without jinsb" on');
else if (!cls("MRUAudioAnalyzer")) log("Mitsuha: this version of iOS has no MRUAudioAnalyzer");
else mitsuha(__jinsb.tools);
})(); })(); "started";
