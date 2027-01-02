globalThis.acts = views("CSActivityContentView").map(vc); const ivars = o => has(o, "_ivarDescription") ? String(o._ivarDescription()) : ""; acts.map(ivars).join("\n-----\n");
