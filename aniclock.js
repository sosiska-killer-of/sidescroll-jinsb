// AniClock for jinsb, iOS 27: an animated Lock Screen clock.
// MIT — original work. Replaces the stock Lock Screen time with per-digit animated labels.
// Same mechanism as AniTime's jinsb port (hook SBFLockScreenDateView and let it re-lay-out),
// but draws its own animated glyphs instead of bundled character art, so no third-party assets.
//
// Supply your own licensed frame images to get a character look; the digit renderer below is
// the drop-in point (makeLabel). Ships asset-free by default.
const VERSION = "0.2.0";
const has = (o, s) => !!o && !!o.respondsToSelector_(s);
const ask = (o, s) => has(o, s) ? o[s]() : null;
const clampNum = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const numPref = (k, d, lo, hi) => { const v = Number(pref(k)); return Number.isFinite(v) ? clampNum(v, lo, hi) : d; };

let on = true, hooked = false, diagged = false;
let container = null, anchor = null, hostView = null, labels = [], hiddenViews = [], lastStr = "", phase = 0, animTimer = null, queued = false;

const STYLES = ["rainbow", "bounce", "pulse"]; // slider 0..2
function cfg() {
  return {
    style: STYLES[numPref("style", 0, 0, 2)] || "rainbow",
    scale: numPref("scale", 100, 50, 200) / 100,
    yOffset: numPref("yOffset", 0, -120, 120),
    h24: pref("h24") === true,
  };
}

// --- find the stock Lock Screen date view and its clock -------------------
function findInView(v, name, depth) {
  if (!v || depth > 8) return null;
  if (String(v.class()) === name) return v;
  for (const s of (ask(v, "subviews") || [])) { const r = findInView(s, name, depth + 1); if (r) return r; }
  return null;
}
function dateView() {
  for (const w of cls("UIApplication").sharedApplication().windows()) {
    if (ask(w, "isHidden")) continue;
    const r = findInView(w, "SBFLockScreenDateView", 0);
    if (r) return r;
  }
  return null;
}
function descendants(v, out, depth) {
  if (!v || depth > 10) return out;
  for (const s of (ask(v, "subviews") || [])) { out.push(s); descendants(s, out, depth + 1); }
  return out;
}
// Score how much a view looks like text/time. 2 = the clock, 1 = other text (date line).
function textScore(v) {
  const n = String(v.class());
  if (/Time|Numeral|Clock|Digit/i.test(n)) return 2;
  if (/Label|String|Date/i.test(n)) return 1;
  if (has(v, "text")) { const t = ask(v, "text"); if (t && String(t).length) return 1; }
  return 0;
}
function area(v) { const f = v.frame(); return Math.max(0, f[2]) * Math.max(0, f[3]); }

// Pick the clock: prefer a score-2 view, else the largest text view. Used for the anchor frame.
function findClock(dv, texts) {
  let best = null, bestScore = 0, bestArea = 0;
  for (const v of texts) {
    if (ask(v, "isHidden")) continue;
    const s = textScore(v), a = area(v);
    if (a < 100) continue;
    if (s > bestScore || (s === bestScore && a > bestArea)) { best = v; bestScore = s; bestArea = a; }
  }
  return best || dv;
}

// Log the subtree once so the real structure can be confirmed from the Log tab.
function diag(dv, texts) {
  if (diagged || !dv) return;
  diagged = true;
  try {
    log("AniClock: === date view subtree ===");
    for (const s of texts) {
      const f = s.frame(), t = has(s, "text") ? ask(s, "text") : null;
      log("AniClock:", String(s.class()), "f", Math.round(f[0]), Math.round(f[1]), Math.round(f[2]), Math.round(f[3]), "score", textScore(s), t ? ("text=" + String(t)) : "");
    }
  } catch (e) { log("AniClock: diag", String(e)); }
}

function hideStock(texts) {
  for (const s of texts) {
    if (s === container) continue;
    if (textScore(s) >= 1 && !ask(s, "isHidden")) {
      whenGone(s, "setHidden:", 0);
      hiddenViews.push(s);
      s.setHidden_(true);
    }
  }
}
function restoreStock() {
  const vs = hiddenViews; hiddenViews = [];
  for (const v of vs) { try { v.setHidden_(false); } catch (e) {} }
}

function timeString(c) {
  const fmt = cls("NSDateFormatter").alloc().init();
  fmt.setLocale_(cls("NSLocale").alloc().initWithLocaleIdentifier_("en_US_POSIX"));
  fmt.setDateFormat_(c.h24 ? "H:mm" : "h:mm");
  return String(fmt.stringFromDate_(cls("NSDate").date()));
}

function makeLabel(ch) {
  const l = cls("UILabel").alloc().initWithFrame_([0, 0, 0, 0]);
  l.setText_(ch);
  l.setTextAlignment_(1);
  l.setAdjustsFontSizeToFitWidth_(true);
  l.setUserInteractionEnabled_(false);
  l.setTextColor_(cls("UIColor").whiteColor());
  return l;
}

function rebuild(dv, str) {
  teardownViews();
  container = cls("UIView").alloc().initWithFrame_([0, 0, 0, 0]);
  container.setUserInteractionEnabled_(false);
  dv.addSubview_(container);
  whenGone(container, "setHidden:", 1);
  hostView = dv;
  labels = [];
  for (const ch of str) { const it = { ch, view: makeLabel(ch) }; labels.push(it); container.addSubview_(it.view); }
}

function layout(c) {
  if (!container || !hostView || !anchor) return;
  // Anchor the overlay exactly over the stock clock's rect, in the date view's coordinates.
  const r = (anchor === hostView) ? hostView.bounds() : anchor.convertRect_toView_(anchor.bounds(), hostView);
  container.setFrame_([r[0], r[1] + c.yOffset, r[2], r[3]]);
  const h = r[3], size = clampNum(h * 0.78, 18, 400) * c.scale;
  const font = cls("UIFont");
  const slot = size * 0.66, colon = size * 0.34;
  let total = 0;
  for (const it of labels) total += (it.ch === ":" ? colon : slot);
  let x = (r[2] - total) / 2;
  const y = (r[3] - h) / 2;
  for (const it of labels) {
    const w = (it.ch === ":" ? colon : slot);
    it.view.setFont_(has(font, "systemFontOfSize:weight:") ? font.systemFontOfSize_weight_(size, 0.62) : font.boldSystemFontOfSize_(size));
    it.view.setFrame_([x, y, w, h]);
    it.base = [x + w / 2, y + h / 2];
    x += w;
  }
}

function animate(c) {
  phase += 0.06;
  const col = cls("UIColor");
  for (let i = 0; i < labels.length; i++) {
    const it = labels[i], v = it.view;
    if (c.style === "rainbow") v.setTextColor_(col.colorWithHue_saturation_brightness_alpha_(((phase * 0.12) + i * 0.08) % 1, 0.65, 1, 1));
    else v.setTextColor_(col.whiteColor());
    if (c.style === "bounce" && it.base) v.setCenter_([it.base[0], it.base[1] + Math.sin(phase + i * 0.6) * 6 * c.scale]);
    else if (c.style === "pulse") { const s = 1 + Math.sin(phase + i * 0.5) * 0.06; v.setTransform_([s, 0, 0, s, 0, 0]); }
  }
}

function teardownViews() {
  for (const it of labels) { try { it.view.removeFromSuperview(); } catch (e) {} }
  labels = [];
  if (container) { try { container.removeFromSuperview(); } catch (e) {} container = null; }
  hostView = null; anchor = null; lastStr = "";
}

function refresh() {
  if (!on) return;
  const dv = dateView();
  if (!dv) return;
  const texts = descendants(dv, [], 0);
  diag(dv, texts);
  anchor = findClock(dv, texts);
  hideStock(texts);
  const c = cfg(), str = timeString(c);
  if (str !== lastStr || !container || hostView !== dv) { rebuild(dv, str); lastStr = str; }
  layout(c);
}

function startAnim() {
  if (animTimer) return;
  animTimer = every(0.08, () => { try { if (!on || !container) return; animate(cfg()); } catch (e) { log("AniClock: anim", String(e)); } });
}
function stopAll() { if (animTimer) { animTimer(); animTimer = null; } teardownViews(); restoreStock(); }

function queueRefresh() {
  if (queued) return;
  queued = true;
  after(0, () => { queued = false; try { if (on) refresh(); } catch (e) { log("AniClock: refresh", String(e)); } });
}

function ensureHooks() {
  if (hooked) return true;
  let ok = false;
  const H = (cn, sel) => { if (cls(cn)) { if (hook(cn, sel, queueRefresh)) ok = true; else log("AniClock: hook failed", cn, sel); } else log("AniClock: missing", cn); };
  H("SBFLockScreenDateView", "layoutSubviews");
  H("SBFLockScreenDateView", "didMoveToWindow");
  H("SBFLockScreenDateViewController", "viewDidLayoutSubviews");
  hooked = ok;
  if (!hooked) log("AniClock: no hooks installed");
  return hooked;
}

function apply() {
  try {
    if (!on) { stopAll(); return; }
    if (!ensureHooks()) return;
    startAnim();
    queueRefresh();
    log("AniClock", VERSION, "ready");
  } catch (e) { log("AniClock:", String(e)); stopAll(); }
}

onPrefs(() => { if (on) { lastStr = ""; queueRefresh(); } });
onSwitch(v => { on = !!v; apply(); });
after(1, apply);
