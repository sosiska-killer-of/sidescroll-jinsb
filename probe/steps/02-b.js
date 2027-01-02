const up = v => { let s = "", r = v; while (r) { s += " < " + String(r.call("class").description()); r = r.nextResponder(); } return s; };
globalThis.vc = v => { let r = v.nextResponder(); while (r && !r.isKindOfClass_(cls("UIViewController"))) r = r.nextResponder(); return r; };
views("CSActivityContentView").map(v => { const c = vc(v), k = String(c.call("class").description()); return v.frame().join(",") + up(v) + "\n" + methods(k) + "\n" + String(c) ; }).join("\n----\n");
