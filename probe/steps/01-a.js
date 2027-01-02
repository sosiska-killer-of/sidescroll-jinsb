globalThis.app = cls("UIApplication").sharedApplication(); globalThis.has = (o, s) => !!o && o.respondsToSelector_(s);
globalThis.backlight = () => { const b = cls("SBBacklightController"); return b.respondsToSelector_("sharedInstanceForMainDisplay") ? b.sharedInstanceForMainDisplay() : b.sharedInstance(); };
cls("SBLockScreenManager").sharedInstance().lockUIFromSource_withOptions_(1, null); after(1.5, () => { backlight().turnOnScreenFullyWithBacklightSource_(0); }); "locked";
