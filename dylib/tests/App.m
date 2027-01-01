// An app for the simulator that loads the dylib (built with SS_TEST) and plays the strip and the button. The simulator has neither
// Camera Control nor a camera: what is tested is everything after the readings, on the real UIKit.
#import <UIKit/UIKit.h>
#include <dlfcn.h>
#include <objc/runtime.h>

static void (*strip)(const char *), (*press)(int); static BOOL (*running)(void); static NSString *(*toast)(void);
static int gBad, gDone; static NSMutableArray<NSString *> *gHeard;
#define CHECK(what, ok) do { gDone++; BOOL good = (ok); if (!good) gBad++; fprintf(stderr, "%s %s\n", good ? "ok  " : "FAIL", [(what) UTF8String]); } while (0)
#define NEAR(what, a, b) do { double got_ = (a), want_ = (b); CHECK(([NSString stringWithFormat:@"%@ (%.2f, expected %.2f)", what, got_, want_]), fabs(got_ - want_) < 0.4); } while (0)
static void pass(double s) { NSDate *end = [NSDate dateWithTimeIntervalSinceNow:s]; while (end.timeIntervalSinceNow > 0) CFRunLoopRunInMode(kCFRunLoopDefaultMode, fmin(0.005, end.timeIntervalSinceNow), false); }
static void hid(double y, const char *phase, int touch) { char t[200]; snprintf(t, sizeof t, "Phase: %s\nNormalizedPositionY: %f\nTouch: %d\nChildEvents:\n Phase: Ended", phase, y, touch); strip(t); }
static void swipe(double from, double way) { hid(from, "Began", 1); for (int i = 1; i <= 10; i++) { pass(0.012); hid(from + way * i / 10, "Changed", 1); } }
static void lift(void) { hid(0, "Changed", 0); pass(0.07); }
static void tapStrip(void) { hid(0.1, "Began", 1); pass(0.04); lift(); }
static NSString *nameOfClass(id o) { return NSStringFromClass([o class]); }
static void click(double held) { press(0); pass(held); press(1); }

@interface IGSundialViewerVideoCell : UICollectionViewCell
@property BOOL plays; @property NSMutableArray<NSString *> *told;
@end
@implementation IGSundialViewerVideoCell
- (BOOL)isPlaying { return self.plays; }
- (void)playWithReason:(NSInteger)r { [self.told addObject:[NSString stringWithFormat:@"play %ld", (long)r]]; self.plays = YES; }
- (void)pauseWithReason:(NSInteger)r { [self.told addObject:[NSString stringWithFormat:@"pause %ld", (long)r]]; self.plays = NO; }
@end
__attribute__((objc_runtime_name("_TtC23IGSundialPlaybackToggle27IGSundialPlaybackToggleView"))) @interface Popup : UIView
@property (copy) void (^tapped)(void);
@end
@implementation Popup
- (void)didTapPrimaryButton { self.tapped(); }
- (void)setShown:(BOOL)s completion:(id)c { self.hidden = !s; }
@end

@interface Root : UIViewController <UICollectionViewDataSource, UICollectionViewDelegateFlowLayout>
@property UICollectionView *list; @property double cell; @property NSInteger count; @property BOOL taps, tapWorks; @property NSInteger asked;
@end
@implementation Root
- (void)show:(double)cell count:(NSInteger)n paging:(BOOL)paging {
    [self.list removeFromSuperview]; self.cell = cell; self.count = n; UICollectionViewFlowLayout *l = [UICollectionViewFlowLayout new]; l.minimumLineSpacing = 0; self.list = [[UICollectionView alloc] initWithFrame:self.view.bounds collectionViewLayout:l];
    self.list.contentInsetAdjustmentBehavior = UIScrollViewContentInsetAdjustmentNever; self.list.pagingEnabled = paging; self.list.dataSource = self; self.list.delegate = self; [self.list registerClass:IGSundialViewerVideoCell.class forCellWithReuseIdentifier:@"c"]; [self.view addSubview:self.list]; [self.list layoutIfNeeded]; gHeard = [NSMutableArray array]; pass(0.1);
}
- (NSInteger)collectionView:(UICollectionView *)v numberOfItemsInSection:(NSInteger)s { return self.count; }
- (CGSize)collectionView:(UICollectionView *)v layout:(UICollectionViewLayout *)l sizeForItemAtIndexPath:(NSIndexPath *)p { return CGSizeMake(v.bounds.size.width, self.cell); }
- (UICollectionViewCell *)collectionView:(UICollectionView *)v cellForItemAtIndexPath:(NSIndexPath *)p {
    IGSundialViewerVideoCell *c = [v dequeueReusableCellWithReuseIdentifier:@"c" forIndexPath:p]; c.plays = YES; c.told = [NSMutableArray array]; c.backgroundColor = [UIColor colorWithHue:fmod(p.item * 0.13, 1) saturation:0.5 brightness:0.9 alpha:1];
    if (self.taps && !c.gestureRecognizers.count) for (NSUInteger n = 1; n <= 2; n++) { UITapGestureRecognizer *g = [[UITapGestureRecognizer alloc] initWithTarget:self action:@selector(tap:)]; g.numberOfTapsRequired = n; [c addGestureRecognizer:g]; } return c;
}
- (void)tap:(UITapGestureRecognizer *)g { CGPoint p = [g locationInView:self.view]; [gHeard addObject:[NSString stringWithFormat:@"tap %lu state %ld at %.0f,%.0f", (unsigned long)g.numberOfTapsRequired, (long)g.state, p.x, p.y]]; if (g.numberOfTapsRequired == 1 && self.tapWorks) { IGSundialViewerVideoCell *c = (id)g.view; c.plays = !c.plays; } }
- (void)scrollViewWillBeginDragging:(UIScrollView *)s { [gHeard addObject:@"drag"]; }
- (void)scrollViewDidEndDragging:(UIScrollView *)s willDecelerate:(BOOL)d { [gHeard addObject:d ? @"lift on" : @"lift"]; }
- (void)scrollViewWillBeginDecelerating:(UIScrollView *)s { [gHeard addObject:@"glide"]; }
- (void)scrollViewDidEndDecelerating:(UIScrollView *)s { [gHeard addObject:@"end"]; }
- (void)performTailLoadIfNecessary { self.asked++; if (self.list.contentSize.height - self.list.contentOffset.y < self.cell * 5) { self.count += 5; [self.list reloadData]; [self.list layoutIfNeeded]; } }
- (IGSundialViewerVideoCell *)reel { return (id)self.list.visibleCells.firstObject; }
@end

@interface App : UIResponder <UIApplicationDelegate>
@property UIWindow *window; @property Root *root;
@end
@implementation App
- (BOOL)application:(UIApplication *)a didFinishLaunchingWithOptions:(NSDictionary *)o {
    self.window = [[UIWindow alloc] initWithFrame:UIScreen.mainScreen.bounds]; self.root = [Root new]; self.window.rootViewController = self.root; [self.window makeKeyAndVisible];
    strip = dlsym(RTLD_DEFAULT, "SSTestStrip"); press = dlsym(RTLD_DEFAULT, "SSTestPress"); running = dlsym(RTLD_DEFAULT, "SSTestRunning"); toast = dlsym(RTLD_DEFAULT, "SSTestToast");
    [self performSelector:getenv("SS_SHOT") ? @selector(shot) : @selector(run) withObject:nil afterDelay:1]; return YES;
}
- (void)shot { [self.root show:self.root.view.bounds.size.height count:5 paging:YES]; press(0); pass(1.7); press(1); }       // the settings, for a picture
- (void)look {                                   // how this iOS keeps the targets of a gesture, and what a physical button looks like
    void (^dump)(Class) = ^(Class c) { unsigned n = 0; Method *m = class_copyMethodList(c, &n); NSMutableArray *a = [NSMutableArray array]; for (unsigned i = 0; i < n; i++) [a addObject:[NSString stringWithFormat:@"%s %s", sel_getName(method_getName(m[i])), method_getTypeEncoding(m[i])]]; free(m); Ivar *v = class_copyIvarList(c, &n); NSMutableArray *b = [NSMutableArray array]; for (unsigned i = 0; i < n; i++) [b addObject:[NSString stringWithFormat:@"%s %s", ivar_getName(v[i]), ivar_getTypeEncoding(v[i])]]; free(v); fprintf(stderr, "LOOK %s: %s | %s\n", class_getName(c), [a componentsJoinedByString:@"; "].UTF8String, [b componentsJoinedByString:@"; "].UTF8String); };
    UITapGestureRecognizer *g = [[UITapGestureRecognizer alloc] initWithTarget:self action:@selector(description)]; id t = nil; @try { t = [g valueForKey:@"_targets"]; } @catch (NSException *e) { fprintf(stderr, "LOOK no _targets: %s\n", e.reason.UTF8String); }
    fprintf(stderr, "LOOK targets: %s %s\n", class_getName([t class]), [t description].UTF8String); for (id x in t) { dump([x class]); break; }
    unsigned n = 0; Ivar *v = class_copyIvarList(UIGestureRecognizer.class, &n); for (unsigned i = 0; i < n; i++) fprintf(stderr, "LOOK ivar %s %.80s\n", ivar_getName(v[i]), ivar_getTypeEncoding(v[i])); free(v);
    Method *m = class_copyMethodList(UIGestureRecognizer.class, &n); for (unsigned i = 0; i < n; i++) { const char *s = sel_getName(method_getName(m[i])); if (strcasestr(s, "target") || strcasestr(s, "action") || strcasestr(s, "state")) fprintf(stderr, "LOOK method %s %s\n", s, method_getTypeEncoding(m[i])); } free(m);
    fprintf(stderr, "LOOK _touchesEvent %d\n", [UIApplication.sharedApplication respondsToSelector:NSSelectorFromString(@"_touchesEvent")]);
    Class capture = NSClassFromString(@"AVCaptureEventInteraction"); UIView *view = [UIView new]; id i = [[capture alloc] performSelector:NSSelectorFromString(@"initWithEventHandler:") withObject:^(id e) {}]; if (i) [view addInteraction:i]; for (id x in view.interactions) fprintf(stderr, "LOOK interaction %s %s\n", class_getName([x class]), [x respondsToSelector:NSSelectorFromString(@"_configurations")] ? [[[x valueForKey:@"_configurations"] description] stringByReplacingOccurrencesOfString:@"\n" withString:@" "].UTF8String : "-");
}
- (void)run {
    [self look];
    CHECK(@"the dylib is there", strip && press && running && toast); if (!strip) exit(1); CHECK(@"it listens", running());
    for (NSString *k in @[@"deadZone", @"speed", @"glide", @"fresh", @"pages", @"inverted"]) [NSUserDefaults.standardUserDefaults removeObjectForKey:[@"SideScrollTweak." stringByAppendingString:k]];
    Root *r = self.root; double H = r.view.bounds.size.height, W = r.view.bounds.size.width, y = 0;

    [r show:300 count:400 paging:NO]; swipe(0.3, -0.4); y = r.list.contentOffset.y; CHECK(@"a list follows the finger", y > 50); lift(); pass(0.15); CHECK(@"... and glides on", r.list.contentOffset.y > y + 20); pass(5); CHECK(([NSString stringWithFormat:@"the delegate hears it all: %@", [gHeard componentsJoinedByString:@", "]]), [gHeard isEqual:(@[@"drag", @"lift on", @"glide", @"end"])]);
    y = r.list.contentOffset.y; swipe(-0.1, 0.4); lift(); pass(5); CHECK(@"back up", r.list.contentOffset.y < y - 100);
    y = r.list.contentOffset.y; hid(0, "Began", 1); for (int i = 0; i < 60; i++) { pass(0.01); hid(0.03 * sin(i / 3.0), "Changed", 1); } lift(); pass(0.5); NEAR(@"small movements do nothing", r.list.contentOffset.y, y);
    hid(0.3, "Began", 1); pass(0.6); for (int i = 1; i <= 10; i++) { pass(0.012); hid(0.3 - 0.05 * i, "Changed", 1); } lift(); pass(0.5); NEAR(@"a resting finger does nothing", r.list.contentOffset.y, y);
    swipe(0.3, -0.3); click(0.05); pass(1); NEAR(@"a press takes back what the finger rolled", r.list.contentOffset.y, y); lift(); pass(0.5);
    [NSUserDefaults.standardUserDefaults setObject:@YES forKey:@"SideScrollTweak.pages"]; [NSNotificationCenter.defaultCenter postNotificationName:@"SideScrollSettingsChanged" object:nil]; [r.list setContentOffset:CGPointMake(0, 3000)]; pass(1); swipe(0.3, -0.2); lift(); pass(1); NEAR(@"whole pages", r.list.contentOffset.y, 3000 + H * 0.9); [NSUserDefaults.standardUserDefaults removeObjectForKey:@"SideScrollTweak.pages"]; [NSNotificationCenter.defaultCenter postNotificationName:@"SideScrollSettingsChanged" object:nil];

    for (int paging = 0; paging < 2; paging++) {
        [r show:H count:30 paging:paging]; swipe(0.3, -0.2); pass(0.8); NEAR(@"one swipe, one video, with the finger still there", r.list.contentOffset.y, H); swipe(0.3, -0.5); lift(); pass(1); lift(); pass(0.2);
        y = round(r.list.contentOffset.y / H) * H; NEAR(@"... and it sits exactly", r.list.contentOffset.y, y); swipe(0.3, -0.2); lift(); swipe(0.3, -0.2); lift(); pass(1); NEAR(@"two quick swipes, two videos", r.list.contentOffset.y, y + 2 * H); swipe(-0.1, 0.2); lift(); pass(1); NEAR(@"one back", r.list.contentOffset.y, y + H);
    }
    r.asked = 0; [r show:H count:4 paging:YES]; for (int i = 0; i < 12; i++) { swipe(0.3, -0.2); lift(); pass(0.7); } NEAR(@"more Reels are asked for, so they do not run out", r.list.contentOffset.y, 12 * H);

    NSString *at = [NSString stringWithFormat:@"state 3 at %.0f,%.0f", W / 2, H / 2]; r.taps = YES; r.tapWorks = YES; [r show:H count:5 paging:YES];
    tapStrip(); pass(0.05); tapStrip(); pass(0.5); CHECK(([NSString stringWithFormat:@"a double tap likes: %@", [gHeard componentsJoinedByString:@", "]]), [gHeard isEqual:@[[@"tap 2 " stringByAppendingString:at]]]);
    [gHeard removeAllObjects]; click(0.05); pass(0.1); click(0.05); pass(0.6); CHECK(@"a double press likes", [gHeard isEqual:@[[@"tap 2 " stringByAppendingString:at]]]);
    [gHeard removeAllObjects]; click(0.05); pass(0.9); CHECK(([NSString stringWithFormat:@"a press pauses with the app's own tap: %@", [gHeard componentsJoinedByString:@", "]]), !r.reel.isPlaying && [gHeard isEqual:@[[@"tap 1 " stringByAppendingString:at]]] && !r.reel.told.count); click(0.05); pass(1.2); CHECK(@"... and plays", r.reel.isPlaying && !r.reel.told.count);
    r.tapWorks = NO; click(0.05); pass(1); CHECK(@"if the tap does nothing the Reel is told", !r.reel.isPlaying && [r.reel.told isEqual:@[@"pause 7"]]);
    Popup *p = [[Popup alloc] initWithFrame:CGRectMake(W / 2 - 60, H / 2 - 60, 120, 120)]; p.backgroundColor = UIColor.blackColor; [r.view addSubview:p]; __weak Root *wr = r; __weak Popup *wp = p; __block int buttons = 0; p.tapped = ^{ buttons++; wr.reel.plays = YES; wp.hidden = YES; };
    click(0.05); pass(1.3); CHECK(@"the popup's own button plays and it goes", r.reel.isPlaying && p.hidden && buttons == 1); r.reel.plays = NO; p.hidden = NO; p.tapped = ^{ buttons++; }; click(0.05); pass(1.5); CHECK(@"a popup that stays is closed", r.reel.isPlaying && p.hidden); [p removeFromSuperview];

    click(0.05); pass(0.1); click(0.05); pass(0.1); click(0.05); pass(0.2); CHECK(([NSString stringWithFormat:@"triple press: %@", toast()]), [toast() isEqual:@"SideScroll off"]); y = r.list.contentOffset.y; swipe(0.3, -0.3); lift(); pass(0.6); NEAR(@"off means off", r.list.contentOffset.y, y); click(0.05); pass(0.5); CHECK(@"a press turns it on", [toast() isEqual:@"SideScroll on"]);
    pass(1); click(0.8); CHECK(([NSString stringWithFormat:@"a hold reverses: %@", toast()]), [toast() isEqual:@"Direction reversed"]); pass(0.3); click(0.8); CHECK(@"... and back", [toast() isEqual:@"Direction normal"]);
    press(0); pass(1.7); press(1); pass(1.2); UINavigationController *n = (id)r.presentedViewController; CHECK(@"a long hold opens the settings", [n isKindOfClass:UINavigationController.class] && [nameOfClass(n.topViewController) isEqual:@"SSPanel"]); CHECK(@"... and it listens there", running());
    [r dismissViewControllerAnimated:NO completion:nil]; pass(1.2); y = r.list.contentOffset.y; swipe(0.3, -0.2); lift(); pass(1); NEAR(@"back in the app it goes on", r.list.contentOffset.y, y + H);
    if (gBad) fprintf(stderr, "%d of %d FAILED\n", gBad, gDone); else fprintf(stderr, "ALL GOOD: %d checks\n", gDone); exit(gBad != 0);
}
@end
int main(int argc, char **argv) { @autoreleasepool { return UIApplicationMain(argc, argv, nil, @"App"); } }
