// AniClock for jinsb, iOS 27: an animated Lock Screen clock.
// MIT — original work. Replaces the stock Lock Screen time with per-digit animated labels.
// Same mechanism as AniTime's jinsb port (hook SBFLockScreenDateView and let it re-lay-out),
// but draws its own animated glyphs instead of bundled character art, so no third-party assets.
//
// Supply your own licensed frame images to get a character look; the digit renderer below is
// the drop-in point (renderGlyph). Ships asset-free by default.
const VERSION = "0.1.0";
const has = (o, s) => !!o && !!o.respondsToSelector_(s);
const ask = (o, s) => has(o, s) ? o[s]() : null;
const clampNum = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const numPref = (k, d, lo, hi) => { const v = Number(pref(k)); return Number.isFinite(v) ? clampNum(v, lo, hi) : d; };

let on = true, hooked = false, diagged = false;
let container = null, hostView = null, labels = [], hiddenViews = [], lastStr = "", phase = 0, animTimer = null, queued = false;

const STYLES = ["rainbow", "bounce", "pulse"]; // slider 0..2 maps to these
function cfg() {
  return {
    style: STYLES[numPref("style", 0, 0, 2)] || "rainbow",
    scale: numPref("scale", 100, 50, 200) / 100,
    yOffset: numPref("yOffset", 0, -120, 120),
    h24: pref("h24") === true,
  };
}

// --- find the stock Lock Screen date view -------------------------------
function findInView(v, name, depth) {
  if (!v || depth > 8) return null;
  if (String(v.class()) === name) return v;
  const subs = ask(v, "subviews") || [];
  for (const s of subs) { const r = findInView(s, name, depth + 1); if (r) return r; }
  return null;
}
function dateView() {
  const app = cls("UIApplication").sharedApplication();
  for (const w of app.windows()) {
    if (ask(w, "isHidden")) continue;
    const r = findInView(w, "SBFLockScreenDateView", 0);
    if (r) return r;
  }
  return null;
}

// Log the stock view's subtree once, so the real structure can be confirmed from the Log tab
// before trusting what gets hidden. Costs nothing after the first run.
function diag(dv) {
  if (diagged || !dv) return;
  diagged = true;
  try {
    for (const s of (ask(dv, "subviews") || [])) {
      const f = s.frame();
      log("AniClock: subview", String(s.class()), "frame", Math.round(f[0]), Math.round(f[1]), Math.round(f[2]), Math.round(f[3]));
    }
  } catch (e) { log("AniClock: diag", String(e)); }
}

function hideStock(dv) {
  for (const s of (ask(dv, "subviews") || [])) {
    if (s === container) continue;
    const name = String(s.class());
    // Hide the text/time/date carriers; leave layout containers alone.
    if (/Label|Time|Date|String|ImageView/i.test(name) && !ask(s, "isHidden")) {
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

function makeLabel(ch, c) {
  const l = cls("UILabel").alloc().initWithFrame_([0, 0, 0, 0]);
  l.setText_(ch);
  l.setTextAlignment_(1); // center
  const size = 76 * c.scale;
  const font = cls("UIFont");
  l.setFont_(has(font, "systemFontOfSize:weight:") ? font.systemFontOfSize_weight_(size, 0.62) : font.boldSystemFontOfSize_(size));
  l.setTextColor_(cls("UIColor").whiteColor());
  l.setUserInteractionEnabled_(false);
  return l;
}

function rebuild(dv, c, str) {
  teardownViews();
  container = cls("UIView").alloc().initWithFrame_(dv.bounds());
  container.setUserInteractionEnabled_(false);
  dv.addSubview_(container);
  whenGone(container, "setHidden:", 1);
  hostView = dv;
  labels = [];
  for (const ch of str) labels.push({ ch, view: makeLabel(ch, c) });
  for (const it of labels) container.addSubview_(it.view);
  layout(c);
}

function layout(c) {
  if (!container || !hostView) return;
  const b = hostView.bounds();
  container.setFrame_(b);
  const slot = 52 * c.scale, colon = 30 * c.scale, h = 110 * c.scale;
  let total = 0;
  for (const it of labels) total += (it.ch === ":" ? colon : slot);
  let x = (b[2] - total) / 2;
  const y = (b[3] - h) / 2 + c.yOffset;
  for (const it of labels) {
    const w = (it.ch === ":" ? colon : slot);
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
    if (c.style === "rainbow") {
      const hue = ((phase * 0.12) + i * 0.08) % 1;
      v.setTextColor_(col.colorWithHue_saturation_brightness_alpha_(hue, 0.65, 1, 1));
    } else {
      v.setTextColor_(col.whiteColor());
    }
    if (c.style === "bounce" && it.base) {
      const dy = Math.sin(phase + i * 0.6) * 6 * c.scale;
      v.setCenter_([it.base[0], it.base[1] + dy]);
    } else if (c.style === "pulse") {
      const s = 1 + Math.sin(phase + i * 0.5) * 0.06;
      v.setTransform_([s, 0, 0, s, 0, 0]);
    }
  }
}

function teardownViews() {
  if (animTimer) { /* keep timer; it checks state */ }
  for (const it of labels) { try { it.view.removeFromSuperview(); } catch (e) {} }
  labels = [];
  if (container) { try { container.removeFromSuperview(); } catch (e) {} container = null; }
  hostView = null; lastStr = "";
}

function refresh() {
  if (!on) return;
  const dv = dateView();
  if (!dv) { return; }
  diag(dv);
  const c = cfg();
  hideStock(dv);
  const str = timeString(c);
  if (str !== lastStr || !container || hostView !== dv) { rebuild(dv, c, str); lastStr = str; }
  else { layout(c); }
}

function startAnim() {
  if (animTimer) return;
  animTimer = every(0.08, () => {
    try { if (!on || !container) return; animate(cfg()); } catch (e) { log("AniClock: anim", String(e)); }
  });
}
function stopAll() {
  if (animTimer) { animTimer(); animTimer = null; }
  teardownViews();
  restoreStock();
}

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
