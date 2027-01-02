cls("SBLockScreenManager").sharedInstance().lockUIFromSource_withOptions_(1, null); after(1.5, () => { cls("SBBacklightController").sharedInstance().turnOnScreenFullyWithBacklightSource_(0); }); "x";
