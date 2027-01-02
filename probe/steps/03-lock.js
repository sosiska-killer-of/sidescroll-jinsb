globalThis.man = cls("MRUNowPlayingControllerManager").alloc().init(); globalThis.wc = cls("MRUWaveformController").alloc().init(); wc.setVisible_(true);
cls("SBLockScreenManager").sharedInstance().lockUIFromSource_withOptions_(1, null); after(1.5, () => { backlight().turnOnScreenFullyWithBacklightSource_(0); }); "locked";
