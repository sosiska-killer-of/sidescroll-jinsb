// An app for the simulator that loads the dylib (built with SS_TEST) and plays the strip and the button. The simulator has neither
// Camera Control nor a camera: what is tested is everything after the readings, on the real UIKit.
#import <UIKit/UIKit.h>
#include <dlfcn.h>
#include <objc/runtime.h>

static void (*strip)(const char *), (*press)(int); static BOOL (*running)(void); static UIView *(*place)(void); static void (*fail)(void); static NSString *(*toast)(void);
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

// Like Instagram's Home: Stories with a view controller of their own in the first cell, then posts of different heights, some with a box that
// scrolls a little by itself, and another page beside it.
@interface Home : UITableViewController
@property UIViewController *stories;
@end
@implementation Home
- (void)viewDidLoad { [super viewDidLoad]; self.tableView.separatorStyle = UITableViewCellSeparatorStyleNone; self.stories = [UIViewController new]; [self addChildViewController:self.stories]; }
- (NSInteger)tableView:(UITableView *)t numberOfRowsInSection:(NSInteger)s { return 200; }
- (CGFloat)tableView:(UITableView *)t heightForRowAtIndexPath:(NSIndexPath *)p { return p.row ? 500 + p.row % 3 * 60 : 120; }
- (UITableViewCell *)tableView:(UITableView *)t cellForRowAtIndexPath:(NSIndexPath *)p {
    UITableViewCell *c = [[UITableViewCell alloc] initWithStyle:UITableViewCellStyleDefault reuseIdentifier:nil]; double W = t.bounds.size.width;
    if (!p.row) { self.stories.view.frame = CGRectMake(0, 0, W, 120); [c.contentView addSubview:self.stories.view]; return c; }
    UIScrollView *box = [[UIScrollView alloc] initWithFrame:CGRectMake(0, 20, W, 440)]; box.contentSize = CGSizeMake(W, 460); box.backgroundColor = UIColor.grayColor; [c.contentView addSubview:box]; return c;
}
@end

// Home again, as Instagram builds it: a post is a section with a header, a photo, buttons and text. The bar at the top leaves when one goes down.
@interface Feed : UICollectionViewController <UICollectionViewDelegateFlowLayout>
@property UIView *bar, *tabs; @property double last, hidden;
@end
@implementation Feed
static NSArray<NSNumber *> *heights(NSInteger s) { if (!s) return @[@110]; if (s == 4) return @[@70]; if (s == 6) return @[@56, @420, @44, @500]; if (s == 8) return @[@1300]; return @[@56, @[@393, @260, @480][s % 3], @44, @0, @(30 + s % 2 * 20)]; }
- (void)viewDidLoad {
    [super viewDidLoad]; [self.collectionView registerClass:UICollectionViewCell.class forCellWithReuseIdentifier:@"c"]; UICollectionViewFlowLayout *l = (id)self.collectionViewLayout; l.minimumLineSpacing = 0;
    double W = self.view.bounds.size.width, H = self.view.bounds.size.height; self.bar = [[UIView alloc] initWithFrame:CGRectMake(0, 0, W, 106)]; self.tabs = [[UIView alloc] initWithFrame:CGRectMake(0, H - 83, W, 83)]; for (UIView *v in @[self.bar, self.tabs]) v.backgroundColor = UIColor.redColor;
    self.collectionView.contentInsetAdjustmentBehavior = UIScrollViewContentInsetAdjustmentNever; self.collectionView.contentInset = UIEdgeInsetsMake(106, 0, 83, 0); self.last = -106;
}
- (NSInteger)numberOfSectionsInCollectionView:(UICollectionView *)c { return 30; }
- (NSInteger)collectionView:(UICollectionView *)c numberOfItemsInSection:(NSInteger)s { return (NSInteger)heights(s).count; }
- (CGSize)collectionView:(UICollectionView *)c layout:(UICollectionViewLayout *)l sizeForItemAtIndexPath:(NSIndexPath *)p { return CGSizeMake(c.bounds.size.width, heights(p.section)[(NSUInteger)p.item].doubleValue); }
- (UICollectionViewCell *)collectionView:(UICollectionView *)c cellForItemAtIndexPath:(NSIndexPath *)p { UICollectionViewCell *x = [c dequeueReusableCellWithReuseIdentifier:@"c" forIndexPath:p]; x.backgroundColor = UIColor.grayColor; return x; }
- (void)scrollViewDidScroll:(UIScrollView *)v { double y = v.contentOffset.y; self.hidden = y <= -106 ? 0 : fmin(106, fmax(0, self.hidden + y - self.last)); self.last = y; self.bar.transform = CGAffineTransformMakeTranslation(0, -self.hidden); }
- (NSString *)off:(NSInteger)s from:(NSInteger)a to:(NSInteger)b {      // nil: these parts of the post are in the middle of what is free, and all of them can be seen
    CGRect r = CGRectNull; for (NSInteger i = a; i <= b; i++) r = CGRectUnion(r, [self.collectionView layoutAttributesForItemAtIndexPath:[NSIndexPath indexPathForItem:i inSection:s]].frame);
    r = [self.collectionView convertRect:r toView:nil]; double top = fmax(self.view.window.safeAreaInsets.top, CGRectGetMaxY(self.bar.frame)), bottom = CGRectGetMinY(self.tabs.frame);
    return fabs(CGRectGetMidY(r) - (top + bottom) / 2) <= 3 && CGRectGetMinY(r) >= top - 3 && CGRectGetMaxY(r) <= bottom + 3 ? nil : [NSString stringWithFormat:@"%.0f to %.0f in %.0f to %.0f", CGRectGetMinY(r), CGRectGetMaxY(r), top, bottom];
}
@end

@interface App : UIResponder <UIApplicationDelegate>
@property (nonatomic) UIWindow *window; @property Root *root;
@end
@implementation App
- (BOOL)application:(UIApplication *)a didFinishLaunchingWithOptions:(NSDictionary *)o {
    self.window = [[UIWindow alloc] initWithFrame:UIScreen.mainScreen.bounds]; self.root = [Root new]; self.window.rootViewController = self.root; [self.window makeKeyAndVisible];
    strip = dlsym(RTLD_DEFAULT, "SSTestStrip"); press = dlsym(RTLD_DEFAULT, "SSTestPress"); running = dlsym(RTLD_DEFAULT, "SSTestRunning"); toast = dlsym(RTLD_DEFAULT, "SSTestToast"); place = dlsym(RTLD_DEFAULT, "SSTestPlace"); fail = dlsym(RTLD_DEFAULT, "SSTestFail");
    [self performSelector:getenv("SS_SHOT") ? @selector(shot) : @selector(run) withObject:nil afterDelay:1]; return YES;
}
- (void)shot { [self.root show:self.root.view.bounds.size.height count:5 paging:YES]; press(0); pass(1.7); press(1); }       // the settings, for a picture
- (void)run {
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
    UIViewController *pages = [UIViewController new], *beside = [UIViewController new]; Home *home = [Home new]; self.window.rootViewController = pages;
    for (UIViewController *c in @[home, beside]) { [pages addChildViewController:c]; c.view.frame = CGRectMake(c == home ? 0 : W, 0, W, H); [pages.view addSubview:c.view]; [c didMoveToParentViewController:pages]; } pass(1.5);
    CHECK(([NSString stringWithFormat:@"Home: it sits in the feed, not in the Stories or the page beside it: %@", nameOfClass(place())]), place() == home.view && running());
    for (int i = 1; i <= 6; i++) { y = home.tableView.contentOffset.y; swipe(0.3, -0.45); lift(); pass(1.6); CHECK(([NSString stringWithFormat:@"Home: swipe %d scrolls the feed (%.0f -> %.0f)", i, y, home.tableView.contentOffset.y]), home.tableView.contentOffset.y > y + 200 && running() && place().window); }
    fail(); CHECK(@"a start that failed", !running()); pass(3.2); y = home.tableView.contentOffset.y; swipe(0.3, -0.45); lift(); pass(1); CHECK(@"... is tried again by itself", running() && home.tableView.contentOffset.y > y + 200);
    Feed *feed = [[Feed alloc] initWithCollectionViewLayout:[UICollectionViewFlowLayout new]]; UIViewController *shell = [UIViewController new]; self.window.rootViewController = shell; [shell addChildViewController:feed]; feed.view.frame = CGRectMake(0, 0, W, H); [shell.view addSubview:feed.view]; [feed didMoveToParentViewController:shell]; [shell.view addSubview:feed.bar]; [shell.view addSubview:feed.tabs];
    [NSUserDefaults.standardUserDefaults setObject:@YES forKey:@"SideScrollTweak.pages"]; [NSNotificationCenter.defaultCenter postNotificationName:@"SideScrollSettingsChanged" object:nil]; pass(1.5);
    const int posts[] = { 2, 3, 5, 6, 7 };       // (the first one is in full view from the start)
    NSString *wrong;
    for (int i = 0; i < 5; i++) { swipe(0.3, -0.3); lift(); pass(1.2); wrong = [feed off:posts[i] from:0 to:posts[i] == 6 ? 2 : 4]; CHECK(([NSString stringWithFormat:@"post %d is in the middle%@", posts[i], wrong ? [@": " stringByAppendingString:wrong] : @""]), !wrong); }
    for (int i = 3; i >= 0; i--) { swipe(0.3, 0.3); lift(); pass(1.2); wrong = [feed off:posts[i] from:0 to:posts[i] == 6 ? 2 : 4]; CHECK(([NSString stringWithFormat:@"... and post %d on the way back%@", posts[i], wrong ? [@": " stringByAppendingString:wrong] : @""]), !wrong); }
    swipe(0.3, 0.3); lift(); pass(1.2); NEAR(@"... and the top", feed.collectionView.contentOffset.y, -106);
    if (gBad) fprintf(stderr, "%d of %d FAILED\n", gBad, gDone); else fprintf(stderr, "ALL GOOD: %d checks\n", gDone); exit(gBad != 0);
}
@end
int main(int argc, char **argv) { @autoreleasepool { return UIApplicationMain(argc, argv, nil, @"App"); } }
