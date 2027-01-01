// SideScroll as a dylib: Camera Control scrolls, pauses and likes in the app that loads it. The same tweak as ../tweak.js, which
// runs in jinsb; here it is part of the app and starts with it.
//
// From the SideScroll tweak by magnickolas, https://github.com/magnickolas/SideScroll (MIT, Copyright (c) 2026 Nikolai Oplachko):
// how the strip is read (an IOHID monitor), how Camera Control is claimed (a camera session with its image delivery disabled and
// an AVCaptureEventInteraction) and the first version of the gestures. The names of Instagram's methods are from ScrollParty,
// https://github.com/surajladdagiri/ScrollParty.
//
// It is Objective-C because it asks a lot of the app's own objects: what they raise can be caught here, in Swift it could not.
// What the finger means is in Core.h. Everything happens on the main thread, but for the two calls that start and stop the camera.
#import "SideScroll.h"
#import <AVFoundation/AVFoundation.h>
#import <AVKit/AVKit.h>
#import <QuartzCore/QuartzCore.h>
#include <dlfcn.h>
#include <objc/message.h>
#include <objc/runtime.h>
#include "Core.h"

@interface NSObject (SSPrivate)
- (NSSet *)_configurations; - (void)_setConfigurations:(NSSet *)s;                               // _UIPhysicalButtonInteraction
- (BOOL)isPlaying; - (void)playWithReason:(NSInteger)r; - (void)pauseWithReason:(NSInteger)r;    // Instagram from here on
- (void)didTapPrimaryButton; - (void)setToggleViewVisible:(BOOL)v shouldAnimate:(BOOL)a; - (void)setShown:(BOOL)s completion:(id)c;
- (id)scrollViewAnnouncer; - (void)checkLoadDistancesOfScrollView:(UIScrollView *)v; - (void)performTailLoadIfNecessary; - (void)_fetchNextPageIfNearBottom;
- (void)gestureController:(id)c didObserveDoubleTap:(id)g;
@end

static double now(void) { return CACurrentMediaTime(); }
static void try_(NSString *what, void (NS_NOESCAPE ^block)(void)) { @try { block(); } @catch (NSException *e) { SSLog(@"%@: %@: %@", what, e.name, e.reason); } }
static void after(double seconds, dispatch_block_t block) { dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(seconds * NSEC_PER_SEC)), dispatch_get_main_queue(), block); }
static NSString *nameOf(id o) { return o ? NSStringFromClass([o class]) : @"nil"; }
static BOOL isVisible(UIView *view) { for (UIView *v = view; v; v = v.superview) if (v.hidden || v.alpha <= 0.01) return NO; return view.window != nil; }
static double areaIn(UIView *view, UIWindow *w) { CGRect r = CGRectIntersection([view convertRect:view.bounds toView:w], w.bounds); return CGRectIsNull(r) ? 0 : r.size.width * r.size.height; }
static void visit(UIView *view, void (NS_NOESCAPE ^block)(UIView *)) { if (view.hidden || view.alpha <= 0.01) return; block(view); for (UIView *v in view.subviews.copy) visit(v, block); }

// ---------------- two looks at UIKit ----------------
static UIEvent *gTouches;                         // the touches on the screen: only one finger counts, and it is the one on Camera Control
static void (*orig_sendEvent)(UIWindow *, SEL, UIEvent *);
static void ss_sendEvent(UIWindow *self, SEL _cmd, UIEvent *event) { if (event.type == UIEventTypeTouches) gTouches = event; orig_sendEvent(self, _cmd, event); }
static BOOL screenTouched(void) { for (UITouch *t in gTouches.allTouches) if (t.phase <= UITouchPhaseStationary) return YES; return NO; }

static UIGestureRecognizer *gFiring; static UIWindow *gWindow;       // a tap gesture that is sent without a finger does not know where: in the middle
static CGPoint (*orig_location)(UIGestureRecognizer *, SEL, UIView *);
static CGPoint ss_location(UIGestureRecognizer *self, SEL _cmd, UIView *view) { if (self != gFiring) return orig_location(self, _cmd, view); CGPoint p = { CGRectGetMidX(gWindow.bounds), CGRectGetMidY(gWindow.bounds) }; return view ? [gWindow convertPoint:p toView:view] : p; }
static NSInteger (*orig_state)(UIGestureRecognizer *, SEL);
static NSInteger ss_state(UIGestureRecognizer *self, SEL _cmd) { return self == gFiring ? UIGestureRecognizerStateEnded : orig_state(self, _cmd); }       // what handlers ask for
static void replace(Class c, SEL sel, void *imp, void *orig) { Method m = class_getInstanceMethod(c, sel); if (!m) { SSLog(@"no %@", NSStringFromSelector(sel)); return; } *(IMP *)orig = method_getImplementation(m); if (!class_addMethod(c, sel, imp, method_getTypeEncoding(m))) method_setImplementation(m, imp); }

@interface SSAnchor : UIView
@end
@implementation SSAnchor
- (UIView *)hitTest:(CGPoint)p withEvent:(UIEvent *)e { return nil; }
@end

// ---------------- a page and its place ----------------
static UIEdgeInsets insets(UIScrollView *v) { return v.adjustedContentInset; }
static double along(UIScrollView *v, BOOL vertical) { return vertical ? v.contentOffset.y : v.contentOffset.x; }
static double visibleLength(UIScrollView *v, BOOL vertical) { UIEdgeInsets i = insets(v); return vertical ? v.bounds.size.height - i.top - i.bottom : v.bounds.size.width - i.left - i.right; }
static double limit(UIScrollView *v, BOOL vertical, double to) { UIEdgeInsets i = insets(v); double low = vertical ? -i.top : -i.left, high = vertical ? v.contentSize.height + i.bottom - v.bounds.size.height : v.contentSize.width + i.right - v.bounds.size.width; return ss_clamp(to, low, fmax(low, high)); }
static CGPoint place(UIScrollView *v, BOOL vertical, double at) { CGPoint p = v.contentOffset; if (vertical) p.y = at; else p.x = at; return p; }
// A scroll view rounds to pixels: the exact place is kept here, or a page would drift by one now and then. If the app has moved the page
// meanwhile (content came in above), that is taken over.
typedef struct { double exact, seen; } spot;
static double moveBy(UIScrollView *v, BOOL vertical, double by, spot *s) { double at = along(v, vertical), from = fabs(at - s->seen) > 1 ? s->exact + at - s->seen : s->exact, to = limit(v, vertical, from + by); [v setContentOffset:place(v, vertical, to) animated:NO]; s->exact = to; s->seen = along(v, vertical); return to - from; }       // -> what was possible

// What the bars leave free of it, from contentOffset: they come and go, and insets do not tell.
static void freePart(UIScrollView *v, UIWindow *w, double *top, double *bottom) {
    CGRect f = CGRectIntersection([v convertRect:v.bounds toView:w], w.bounds); double H = w.bounds.size.height, low = fmax(CGRectGetMinY(f), w.safeAreaInsets.top), high = fmin(CGRectGetMaxY(f), H - w.safeAreaInsets.bottom), a = low, b = high;
    BOOL (^covered)(double, double) = ^BOOL(double x, double y) { UIView *hit = [w hitTest:CGPointMake(CGRectGetMinX(f) + f.size.width * x, y) withEvent:nil]; return hit && ![hit isDescendantOfView:v] && ![v isDescendantOfView:hit]; };
    for (int i = 0; i < 2; i++) {
        double x = i ? 0.15 : 0.5;
        for (double y = low + H * 0.2; y > a; y -= 8) if (covered(x, y)) { while (covered(x, y + 1)) y++; a = y + 1; break; }
        for (double y = high - H * 0.2; y < b; y += 8) if (covered(x, y)) { while (covered(x, y - 1)) y--; b = y; break; }
    }
    if (b - a < H * 0.4) { a = low; b = high; } double zero = [v convertPoint:CGPointZero toView:w].y + v.contentOffset.y; *top = a - zero; *bottom = b - zero;
}
// The cells from low to high. In most feeds a post is a section with a cell for each of its parts, in others it is one cell.
static int partsOf(UIScrollView *v, double low, double high, double all, ss_part *out) {
    UICollectionView *c = [v isKindOfClass:UICollectionView.class] ? (id)v : nil; UITableView *t = [v isKindOfClass:UITableView.class] ? (id)v : nil; if (!c && !t) return 0;
    CGRect area = CGRectMake(0, low, v.bounds.size.width, high - low); NSMutableArray<NSIndexPath *> *paths = [NSMutableArray array]; NSMutableIndexSet *sections = [NSMutableIndexSet indexSet]; __block int n = 0;
    if (t) [paths addObjectsFromArray:[t indexPathsForRowsInRect:area] ?: @[]]; else for (UICollectionViewLayoutAttributes *a in [c.collectionViewLayout layoutAttributesForElementsInRect:area]) if (a.representedElementCategory == UICollectionElementCategoryCell) [paths addObject:a.indexPath];
    CGRect (^frame)(NSIndexPath *) = ^CGRect(NSIndexPath *p) { return t ? [t rectForRowAtIndexPath:p] : [c.collectionViewLayout layoutAttributesForItemAtIndexPath:p].frame; };
    [paths sortUsingSelector:@selector(compare:)]; for (NSIndexPath *p in paths) [sections addIndex:(NSUInteger)p.section]; BOOL many = (t ? t.numberOfSections : c.numberOfSections) > 1; __block long block = 0;
    [sections enumerateIndexesUsingBlock:^(NSUInteger s, BOOL *stop) {
        NSInteger count = t ? [t numberOfRowsInSection:(NSInteger)s] : [c numberOfItemsInSection:(NSInteger)s]; BOOL whole = many && count <= 40; int first = n; CGRect sum = CGRectNull; block++;
        if (whole) for (NSInteger i = 0; i < count && n < SS_PARTS; i++) { CGRect r = frame([NSIndexPath indexPathForItem:i inSection:(NSInteger)s]); if (r.size.height < 1) continue; sum = CGRectUnion(sum, r); out[n++] = (ss_part){ CGRectGetMinY(r), CGRectGetMaxY(r), block }; }
        if (whole && sum.size.height <= all * 4 && sum.size.width >= area.size.width * 0.6) return;
        n = first; for (NSIndexPath *p in paths) if (p.section == (NSInteger)s && n < SS_PARTS) { CGRect r = frame(p); if (r.size.height >= 1 && r.size.width >= area.size.width * 0.6) out[n++] = (ss_part){ CGRectGetMinY(r), CGRectGetMaxY(r), ++block }; }       // a list, or a grid, which has no posts
    }];
    return n;
}

@interface SSHeld : NSObject { @public __weak UIScrollView *view; BOOL vertical, plain; double page, from, start, since, pull, commit, finger, pending, drawn, coast; spot spot_; ss_track track; }       // the page under the finger. plain: an ordinary page that is turned by screens
@end
@implementation SSHeld
@end
@interface SSDrag : NSObject { @public unsigned long contact, first; double since, alive, looked, way, liftedAt, liftSpeed, turned; int gaps; BOOL tap, dead, spoiled, lifted, sought; ss_gate gate; SSHeld *held, *sent; }       // the finger on the strip
@end
@implementation SSDrag
@end

typedef enum { Stopped, Starting, Running, Failed } State;
typedef void (*hid_callback)(void *, void *, void *, void *);
#ifndef SS_TEST
static void hidEvent(void *target, void *refcon, void *service, void *event);
#endif

@interface SideScroll : NSObject
@end
static SideScroll *gSelf;

@implementation SideScroll {
    State _state; SSSettings _set; BOOL _off;
    // hardware
    void *_client; BOOL _listening, _opening; uint32_t (*_eventType)(void *); dispatch_queue_t _queue; AVCaptureSession *_session; AVCaptureEventInteraction *_press; NSUInteger _generation;
    // where
    __weak UIWindow *_window; __weak UIView *_host; SSAnchor *_anchor; int _retries, _fails; double _failedAt; BOOL _asked, _warned;
    // the finger
    ss_strip _strip; ss_clicks _clicks; SSDrag *_drag; double _lastTap, _pressedAt, _sensitivity; NSUInteger _clickTurn; BOOL _pressIgnored, _panelShown; long _seen, _reports;
    // the page
    CADisplayLink *_link; SSHeld *_dragging; __weak UIScrollView *_glider; BOOL _gliding, _glideVertical; double _glideTo, _glideSince, _postFrom, _postWay; spot _glideSpot; ss_motion _motion;
    // the rest
    __weak UIGestureRecognizer *_pausedBy; NSUInteger _reelTurn, _toastTurn; UILabel *_toast; double _moreAt, _moreSize;
}
+ (void)begin {
    gSelf = [SideScroll new]; SSLog(@"%s, loaded into %@, iOS %@", SS_VERSION, NSBundle.mainBundle.bundleIdentifier, UIDevice.currentDevice.systemVersion);
    replace(UIWindow.class, @selector(sendEvent:), ss_sendEvent, &orig_sendEvent); replace(UITapGestureRecognizer.class, @selector(locationInView:), ss_location, &orig_location); replace(UITapGestureRecognizer.class, @selector(state), ss_state, &orig_state);
    NSNotificationCenter *c = NSNotificationCenter.defaultCenter; for (NSNotificationName n in @[UIApplicationDidBecomeActiveNotification, UISceneDidActivateNotification, UIWindowDidBecomeKeyNotification]) [c addObserver:gSelf selector:@selector(wake) name:n object:nil];
    [c addObserver:gSelf selector:@selector(sleep) name:UIApplicationWillResignActiveNotification object:nil]; [c addObserver:gSelf selector:@selector(settings) name:SSChanged object:nil];
    [NSTimer scheduledTimerWithTimeInterval:0.5 target:gSelf selector:@selector(watch) userInfo:nil repeats:YES].tolerance = 0.05;
}
- (instancetype)init { if ((self = [super init])) { _queue = dispatch_queue_create("SideScroll.session", DISPATCH_QUEUE_SERIAL); double s = [NSUserDefaults.standardUserDefaults doubleForKey:@"SideScrollTweak.sensitivity.scroll"]; _sensitivity = s >= 0.01 && s <= 2.5 ? s : 1; [self settings]; } return self; }
- (void)settings { _set = SSLoad(); }
- (void)wake { _retries = _fails = 0; [self activate]; }
- (void)sleep { [self halt:Stopped]; }

// ================ hardware ================
- (void)startStrip {
#ifndef SS_TEST
    if (!_client) {
        void *kit = dlopen("/System/Library/Frameworks/IOKit.framework/IOKit", RTLD_NOW); void *(*create)(CFAllocatorRef, int, CFDictionaryRef) = dlsym(kit, "IOHIDEventSystemClientCreateWithType"); void (*subscribe)(void *, hid_callback, void *, void *) = dlsym(kit, "IOHIDEventSystemClientRegisterEventCallback"); _eventType = dlsym(kit, "IOHIDEventGetType");
        if (!create || !subscribe || !_eventType || !(_client = create(NULL, 1 /* a monitor */, NULL))) @throw [NSException exceptionWithName:@"SideScroll" reason:@"no HID monitor" userInfo:nil];
        subscribe(_client, hidEvent, NULL, NULL);
    }
    void (*on)(void *, CFRunLoopRef, CFStringRef) = dlsym(RTLD_DEFAULT, "IOHIDEventSystemClientScheduleWithRunLoop"); if (on && !_listening) { on(_client, CFRunLoopGetMain(), kCFRunLoopDefaultMode); _listening = YES; }
#endif
}
- (void)stopStrip {                               // the client is kept: one that is let go takes its events along, and a stop can come from its own callback
    void (*off)(void *, CFRunLoopRef, CFStringRef) = dlsym(RTLD_DEFAULT, "IOHIDEventSystemClientUnscheduleWithRunLoop"); if (off && _listening) { off(_client, CFRunLoopGetMain(), kCFRunLoopDefaultMode); _listening = NO; }
}
- (void)hid:(void *)event {
    _seen++; if (_state != Running || _eventType(event) != 42 /* TouchSensitiveButton */) return;
    NSString *text = CFBridgingRelease(CFCopyDescription(event)); if (text) [self report:text];
}
- (AVCaptureEventInteraction *)claim:(UIView *)view {
    NSArray *before = view.interactions.copy; __weak typeof(self) weak = self;
    AVCaptureEventInteraction *capture = [[AVCaptureEventInteraction alloc] initWithEventHandler:^(AVCaptureEvent *e) { [weak pressEvent:e.phase]; }]; [view addInteraction:capture];
    // AVKit listens to the volume buttons, too. Leave it Camera Control alone, or nothing if that cannot be checked.
    for (id<UIInteraction> i in view.interactions.copy) {
        id item = i; if ([before containsObject:i] || ![item isKindOfClass:NSClassFromString(@"_UIPhysicalButtonInteraction")] || ![item respondsToSelector:@selector(_configurations)] || ![item respondsToSelector:@selector(_setConfigurations:)]) continue;
        NSMutableSet *camera = [NSMutableSet set]; for (id c in [item _configurations]) if ([[c description] containsString:@"button: cameraCapture;"]) [camera addObject:c];
        if (camera.count != 1) continue; [item _setConfigurations:camera]; if ([[item _configurations] isEqual:camera]) return capture;
    }
    [view removeInteraction:capture]; return nil;
}
- (AVCaptureSession *)makeSession {
    AVCaptureDevice *d = [AVCaptureDevice defaultDeviceWithDeviceType:AVCaptureDeviceTypeBuiltInWideAngleCamera mediaType:AVMediaTypeVideo position:AVCaptureDevicePositionBack]; AVCaptureDeviceInput *in = d ? [AVCaptureDeviceInput deviceInputWithDevice:d error:nil] : nil;
    AVCaptureSession *s = [AVCaptureSession new]; AVCapturePhotoOutput *out = [AVCapturePhotoOutput new]; if (!in || ![s canAddInput:in]) return nil; [s addInput:in]; if (![s canAddOutput:out]) return nil; [s addOutput:out];
    if (s.connections.count != 1) return nil; s.connections[0].enabled = NO; return s.connections[0].enabled ? nil : s;      // no picture is ever delivered
}
- (void)startIn:(UIView *)view {
    _generation++; _state = Starting;
#ifdef SS_TEST
    _state = Running; (void)view; return;
#endif
    if (!(_press = [self claim:view])) @throw [NSException exceptionWithName:@"SideScroll" reason:@"no Camera Control" userInfo:nil];
    [self startStrip]; _opening = YES; NSUInteger mine = _generation; __weak typeof(self) weak = self;
    dispatch_async(_queue, ^{ typeof(self) me = weak; if (!me) return; if (!me->_session) me->_session = [me makeSession]; [me->_session startRunning]; dispatch_async(dispatch_get_main_queue(), ^{ if (me->_generation != mine) return; me->_opening = NO; [me followSession]; }); });
}
- (void)halt:(State)next {
    if (_state == Stopped) return; _generation++; _opening = NO; _state = next; [self cancelInput]; [self stopStrip];
    if (_press) [_press.view removeInteraction:_press]; _press = nil; __weak typeof(self) weak = self; dispatch_async(_queue, ^{ typeof(self) me = weak; if (me) [me->_session stopRunning]; });
}
- (void)followSession {
#ifndef SS_TEST
    if (_opening || (_state != Starting && _state != Running)) return; AVCaptureSession *s = _session; BOOL whole = s.connections.count == 1 && !s.connections[0].enabled;
    if (whole && s.interrupted) { if (_state == Running) { _state = Starting; [self cancelInput]; SSLog(@"interrupted"); } }
    else if (whole && s.running) { if (_state == Starting) { _state = Running; SSLog(@"running"); } }
    else { [self halt:Failed]; __weak typeof(self) weak = self; dispatch_async(_queue, ^{ typeof(self) me = weak; if (me) me->_session = nil; }); [self failed:@"camera session"]; }
#endif
}

// ================ where it listens ================
- (UIWindow *)keyWindow {
    NSMutableArray<UIWindowScene *> *scenes = [NSMutableArray array]; for (UIScene *s in UIApplication.sharedApplication.connectedScenes) if ([s isKindOfClass:UIWindowScene.class] && s.activationState == UISceneActivationStateForegroundActive) [scenes addObject:(UIWindowScene *)s];
    for (UIWindowScene *s in scenes) if (s.keyWindow) return s.keyWindow; for (UIWindowScene *s in scenes) for (UIWindow *w in s.windows) if (!w.hidden && w.windowLevel == UIWindowLevelNormal) return w; return nil;
}
// The visible leaf: presses reach an interaction inside it only, not one in a container around it. But it has to be the screen: a feed has
// view controllers in its cells, too (Instagram's Stories), and what is in there leaves with the first swipe. Or it is a page beside this one.
- (UIViewController *)top:(UIWindow *)w {
    UIViewController *at = w.rootViewController;
    for (int depth = 0; at && depth < 64; depth++) {
        UIViewController *over = at.presentedViewController, *inner = nil; if (over && !over.beingDismissed) { at = over; continue; }
        if ([at isKindOfClass:UINavigationController.class]) inner = ((UINavigationController *)at).topViewController; else if ([at isKindOfClass:UITabBarController.class]) inner = ((UITabBarController *)at).selectedViewController;
        if (!inner) for (UIViewController *c in at.childViewControllers.reverseObjectEnumerator) if (c.viewLoaded && c.view.window == w && !c.view.hidden && areaIn(c.view, w) >= w.bounds.size.width * w.bounds.size.height * 0.5) { inner = c; break; }
        if (!inner) return at; at = inner;
    }
    return at;
}
- (void)failed:(NSString *)why { _failedAt = now(); SSLog(@"failed: %@", why); if (!_fails++) [self toast:[NSString stringWithFormat:@"SideScroll unavailable (%@)", why]]; }       // (watch tries again)
- (void)warn:(NSString *)text { if (_warned) return; _warned = YES; SSLog(@"%@", text); [self toast:text]; }
- (void)activate {
    if (UIApplication.sharedApplication.applicationState != UIApplicationStateActive) return;
    UIWindow *w = [self keyWindow]; UIView *view = [self top:w].view; __weak typeof(self) weak = self;
    if (!view || view.window != w) { if (_retries++ < 10) after(0.3, ^{ [weak activate]; }); return; }
    if (_state == Running || _state == Starting) { if (_host == view && _anchor.superview == view) return; [self halt:Stopped]; }
#ifndef SS_TEST
    if (![[NSBundle.mainBundle objectForInfoDictionaryKey:@"NSCameraUsageDescription"] isKindOfClass:NSString.class]) { [self warn:@"SideScroll: this app cannot use the camera"]; return; }       // without this text iOS ends the app when the camera is asked for
    AVAuthorizationStatus access = [AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeVideo];
    if (access == AVAuthorizationStatusNotDetermined) { if (_asked) return; _asked = YES; [AVCaptureDevice requestAccessForMediaType:AVMediaTypeVideo completionHandler:^(BOOL ok) { dispatch_async(dispatch_get_main_queue(), ^{ SSLog(@"camera allowed: %d", ok); [weak wake]; }); }]; return; }
    if (access != AVAuthorizationStatusAuthorized) { [self warn:@"SideScroll needs camera access in Settings"]; return; }
#endif
    if (!_anchor) { _anchor = [SSAnchor new]; _anchor.backgroundColor = UIColor.clearColor; } _anchor.frame = view.bounds; _anchor.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight; [view insertSubview:_anchor atIndex:0]; _window = gWindow = w; _host = view;
    @try { [self startIn:_anchor]; SSLog(@"started in %@", nameOf(view)); } @catch (NSException *e) { [self halt:Failed]; [self failed:e.reason]; }
}
- (void)watch {                                   // the session, and the top view controller after pushes, pops and presentations
    if (UIApplication.sharedApplication.applicationState != UIApplicationStateActive) return;
    if (_state == Running) _fails = 0; else if (_state == Failed && _fails < 8 && now() - _failedAt > 2) { SSLog(@"trying again"); [self activate]; return; }
    if (_state != Running && _state != Starting) return;
    [self followSession]; if (_state != Running && _state != Starting) return;
    UIView *view = [self top:_window].viewIfLoaded; if (view && _anchor.superview != view) { SSLog(@"another screen: %@", nameOf(view)); [self halt:Stopped]; [self wake]; }
}

// ================ the finger ================
- (void)report:(NSString *)text {
    if (++_reports == 5 || (_strip.pressed && _reports < 2000 && _reports % 50 == 0)) SSLog(@"strip%@: %@", _strip.pressed ? @", pressed" : @"", [[text componentsSeparatedByCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet] componentsJoinedByString:@" "]);
    ss_event e[2]; int n = ss_receive(&_strip, text.UTF8String, e);
    for (int i = 0; i < n; i++) { if (!_strip.pressed) { [self finger:e[i]]; continue; }
        if (e[i].phase == SSMoved && ss_clicks_drag(&_clicks, e[i].delta, now())) [self toast:[NSString stringWithFormat:@"Sensitivity %.0f%%", [self adjusted:_clicks.distance] * 100]]; }
}
- (void)finger:(ss_event)e {
    SSDrag *d = _drag; double t = now();
    if (e.phase == SSBegan && e.second && d) { d->contact = e.contact; d->lifted = NO; if (!d->spoiled) [self ignore:d why:@"a second finger on the strip"]; return; }
    if (e.phase == SSBegan) {
        if (d && d->lifted) {                     // back after a moment: the same swipe goes on. Else the last one is over now
            if (!e.landed || t - d->liftedAt < SS_GAP / 2) { d->contact = e.contact; d->lifted = NO; d->gaps++; if (d->held) d->held->coast = 0; return; }
            [self finish:d];
        }
        BOOL caught = _gliding; if (_gliding && !_motion.spring) [self stopGlide:NO];      // it stops a page that glides, as on the screen; the way to a video goes on
        d = _drag = [SSDrag new]; d->contact = d->first = e.contact; d->since = d->alive = t; d->tap = e.fresh && !caught; d->dead = !e.fresh && t - _pressedAt < 1; d->gate = ss_gate_make(_set.deadZone / 100); return;
    }
    if (!d || d->contact != e.contact) return;
    if (e.phase == SSMoved) {
        if (!d->spoiled && (!d->dead || d->sent)) { if (fabs(e.delta) > SS_JUMP) [self ignore:d why:@"a second finger on the strip"]; else if (t - d->looked > 0.05) { d->looked = t; if (screenTouched()) [self ignore:d why:@"a finger on the screen"]; } }
        d->way += fabs(e.delta); if (!_off && !d->dead) [self swipe:d by:_set.inverted ? -e.delta : e.delta]; return;
    }
    d->lifted = YES; d->liftedAt = t; d->liftSpeed = d->held ? ss_track_speed(&d->held->track, t, SS_FLING * _set.glide / 100) : 0; if (d->held && !d->held->page) d->held->coast = d->liftSpeed;       // until it is sure that the finger is off, the page goes on as it did
    after(SS_GAP, ^{ if (self->_drag == d && d->lifted && d->liftedAt == t) [self finish:d]; });
}
- (void)finish:(SSDrag *)d {
    if (_drag == d) _drag = nil;
    if (d->held) { [self release:d->held speed:d->liftSpeed gaps:d->gaps undo:NO]; d->held = nil; }
    else if (d->tap && d->way <= SS_TAP_TRAVEL && d->liftedAt - d->since <= SS_TAP_TIME) {
        if (screenTouched()) { _lastTap = 0; return; } BOOL second = d->since - _lastTap <= SS_TAP_GAP; _lastTap = second ? 0 : d->since; if (second && !_off) [self like];
    }
}
static BOOL justBegun(SSHeld *h) { return now() - h->since <= SS_UNDO; }
- (void)takeBack:(SSDrag *)d {                    // a scroll that has only just begun was none
    SSHeld *h = d->held, *sent = d->sent; d->held = d->sent = nil;
    if (h) [self release:h speed:0 gaps:d->gaps undo:justBegun(h)]; else if (sent && justBegun(sent) && sent->view) [self spring:sent->view vertical:sent->vertical to:sent->from speed:0];
}
- (void)ignore:(SSDrag *)d why:(NSString *)why { SSLog(@"ignored: %@", why); d->dead = d->spoiled = YES; d->tap = NO; [self takeBack:d]; }
- (void)swipe:(SSDrag *)d by:(double)by {
    double t = now(); if (_set.fresh && t - d->alive > SS_IDLE) { [self ignore:d why:@"a resting finger"]; return; }
    by = ss_gate_pass(&d->gate, by, t); if (!by) return; d->alive = t;
    if (!d->sought || (d->held && !d->held->view.window)) { d->sought = YES; BOOL vertical = YES; UIScrollView *v = [self target:&vertical]; d->held = v ? [self grab:v vertical:vertical] : nil; if (!v) SSLog(@"nothing to scroll here"); }
    if (d->held) { if ([self follow:d->held strip:by fraction:by * SS_SPEED * _set.speed / 100 * _sensitivity]) { d->sent = d->held; d->held = nil; d->dead = YES; } return; }
    d->turned += by; if (fabs(d->turned) >= SS_COMMIT) { d->dead = YES; [self turnPages:d->turned > 0]; }       // page-curl readers have no scroll view
}
- (void)cancelInput { _strip.pressed = _strip.touching = _strip.stale = false; _clickTurn++; memset(&_clicks, 0, sizeof _clicks); _lastTap = 0; SSDrag *d = _drag; _drag = nil; if (d && d->held) [self release:d->held speed:0 gaps:d->gaps undo:NO]; [self stopGlide:NO]; }

// ================ presses ================
- (void)pressEvent:(AVCaptureEventPhase)phase {
    if (_state != Running) return; double t = now();
    if (phase == AVCaptureEventPhaseBegan) {
        ss_press_begin(&_strip); SSDrag *d = _drag; _drag = nil; if (d) [self takeBack:d]; _lastTap = 0; _pressedAt = t; if (!_reports) SSLog(@"press, but nothing from the strip yet; HID events: %ld", _seen);
        NSUInteger mine = ++_clickTurn; if ((_pressIgnored = screenTouched())) { SSLog(@"ignored: a press with a finger on the screen"); memset(&_clicks, 0, sizeof _clicks); return; }
        [self perform:ss_clicks_begin(&_clicks, t) distance:0];
        after(SS_PANEL_HOLD, ^{ if (self->_clickTurn != mine || !self->_strip.pressed || self->_clicks.count || self->_clicks.adjusting) return; memset(&self->_clicks, 0, sizeof self->_clicks); self->_pressIgnored = YES; [self showPanel]; });
        return;
    }
    if (!ss_press_end(&_strip)) return; _pressedAt = t; NSUInteger mine = ++_clickTurn;
    if (_pressIgnored || phase != AVCaptureEventPhaseEnded) { memset(&_clicks, 0, sizeof _clicks); return; }
    double distance = 0; ss_action a = ss_clicks_end(&_clicks, t, &distance); if (a) { [self perform:a distance:distance]; return; }
    after(SS_CLICK_GAP, ^{ if (self->_clickTurn == mine) [self perform:ss_clicks_commit(&self->_clicks) distance:0]; });
}
- (double)adjusted:(double)distance { return ss_clamp(_sensitivity + distance * 2, 0.01, 2.5); }
- (void)perform:(ss_action)a distance:(double)distance {
    switch (a) {
        case SSNone: break;
        case SSSave: _sensitivity = [self adjusted:distance]; [NSUserDefaults.standardUserDefaults setDouble:_sensitivity forKey:@"SideScrollTweak.sensitivity.scroll"]; [self toast:[NSString stringWithFormat:@"Sensitivity %.0f%%", _sensitivity * 100]]; break;
        case SSToggle: _off = !_off; [self toast:_off ? @"SideScroll off" : @"SideScroll on"]; break;
        case SSReverse: SSStore(@"inverted", @(!_set.inverted)); [self toast:_set.inverted ? @"Direction reversed" : @"Direction normal"]; break;
        case SSPause: if (_off) { _off = NO; [self toast:@"SideScroll on"]; } else [self pause]; break;       // presses are heard while it is off
        case SSLike: if (!_off) [self like]; break;
    }
}
- (void)showPanel { UIViewController *top = [self top:_window]; if (!top || [top isKindOfClass:SSPanel.class]) return; [[[UIImpactFeedbackGenerator alloc] initWithStyle:UIImpactFeedbackStyleMedium] impactOccurred]; SSLog(@"settings"); [top presentViewController:[SSPanel make] animated:YES completion:nil]; }

// ================ the page under the finger ================
static BOOL scrolls(UIScrollView *v, BOOL *vertical) {
    if (!v.scrollEnabled || !v.userInteractionEnabled) return NO; UIEdgeInsets i = insets(v);
    if (v.contentSize.height + i.top + i.bottom > v.bounds.size.height + 1) { *vertical = YES; return YES; } if (v.contentSize.width + i.left + i.right > v.bounds.size.width + 1) { *vertical = NO; return YES; } return NO;
}
- (UIScrollView *)target:(BOOL *)vertical {        // vertical content under the middle of the screen, then the largest vertical one, so a carousel inside a feed does not win
    UIWindow *w = _window; UIScrollView *under = nil; BOOL way = YES; NSMutableArray<UIScrollView *> *chain = [NSMutableArray array]; double largest = 0;
    for (UIView *v = [self underMiddle].firstObject; v; v = v.superview) if ([v isKindOfClass:UIScrollView.class] && scrolls((id)v, &way) && areaIn(v, w) > 0) { if (way) { [chain addObject:(id)v]; largest = fmax(largest, areaIn(v, w)); } else under = under ?: (id)v; }
    if (largest >= w.bounds.size.width * w.bounds.size.height * 0.25) for (UIScrollView *v in chain) if (areaIn(v, w) >= largest * 0.6) { *vertical = YES; return v; }       // not a box inside a post that scrolls a little
    __block UIScrollView *tall = nil, *wide = nil; __block double most = 0, widest = 0;
    visit(w, ^(UIView *v) { BOOL up = YES; if (![v isKindOfClass:UIScrollView.class] || !scrolls((id)v, &up)) return; double a = areaIn(v, w); if (up && a > most) { most = a; tall = (id)v; } else if (!up && a > widest) { widest = a; wide = (id)v; } });
    *vertical = tall != nil; return tall ?: under ?: wide;
}
- (SSHeld *)grab:(UIScrollView *)v vertical:(BOOL)vertical {
    SSHeld *h = [SSHeld new]; h->view = v; h->vertical = vertical; _pausedBy = nil; double all = visibleLength(v, vertical), full = vertical ? v.bounds.size.height : v.bounds.size.width, at = along(v, vertical), edge = vertical ? -insets(v).top : -insets(v).left;
    __block double page = v.pagingEnabled ? full : 0;
    if (!page) try_(@"cells", ^{ if (![v respondsToSelector:@selector(visibleCells)]) return; UIView *cell = ((UITableView *)v).visibleCells.firstObject; double size = vertical ? cell.bounds.size.height : cell.bounds.size.width, nth = (vertical ? cell.frame.origin.y : cell.frame.origin.x) / size; if (!(size >= all * 0.9 && size <= full * 1.05)) return;
        BOOL same = YES; for (UIView *other in ((UITableView *)v).visibleCells) if (fabs((vertical ? other.bounds.size.height : other.bounds.size.width) - size) > 2) same = NO; if (same || fabs(nth - round(nth)) * size < 2) page = size; });       // a feed with one video for each screen snaps, too
    h->plain = _set.pages && !page; if (h->plain) page = all * 0.9;       // (a little overlap, to keep one's place)
    BOOL going = _gliding && _motion.spring && _glider == v; h->page = page; h->from = page && going ? _glideTo : !page || h->plain ? at : round((at - edge) / page) * page + edge;       // a second swipe counts from where the first one goes
    h->commit = SS_COMMIT; h->since = h->drawn = now(); h->start = h->finger = at; h->spot_ = (spot){ at, at }; ss_track_add(&h->track, h->since, at);
    if (_gliding) [self stopGlide:YES]; [self tell:v.delegate with:@selector(scrollViewWillBeginDragging:) view:v]; [self tick:YES]; return h;
}
- (BOOL)post:(UIScrollView *)v from:(double)from way:(double)way to:(double *)to {       // the next post in the middle
    __block BOOL found = NO; try_(@"posts", ^{
        ss_part parts[SS_PARTS]; double top = 0, bottom = 0; freePart(v, self->_window, &top, &bottom); double all = bottom - top; int n = partsOf(v, from + top - all * 2, from + top + all * 3, all, parts);
        found = ss_post(parts, n, from, top, all, way, to); SSLog(@"post: %@, free %.0f to %.0f, %d parts", found ? [NSString stringWithFormat:@"at %.0f", *to] : @"none", top, bottom, n); }); return found;
}
- (void)tell:(id)delegate with:(SEL)sel view:(UIScrollView *)v { if ([delegate respondsToSelector:sel]) try_(NSStringFromSelector(sel), ^{ ((void (*)(id, SEL, id))objc_msgSend)(delegate, sel, v); }); }
- (BOOL)follow:(SSHeld *)h strip:(double)strip fraction:(double)fraction {       // YES: a video feed is on its way, the finger has done its part
    UIScrollView *v = h->view; double by = fraction * visibleLength(v, h->vertical), t = now(); h->pull += strip; h->finger += by; h->pending += by; ss_track_add(&h->track, t, h->finger);
    if (h->page && fabs(h->pull) >= h->commit) { [self release:h speed:ss_sign(h->pull) * fmax(fabs(ss_track_speed(&h->track, t, SS_FLING)), 1) gaps:0 undo:NO]; return YES; }
    if (h->page) { double at = along(v, h->vertical); h->pending = ss_clamp(h->pending, h->from - h->page - at, h->from + h->page - at); }
    _dragging = h; return NO;
}
- (void)release:(SSHeld *)h speed:(double)speed gaps:(int)gaps undo:(BOOL)undo {
    _dragging = nil; double pending = h->pending; h->pending = 0; UIScrollView *v = h->view; if (!v.window) { [self tick:NO]; return; }
    BOOL vertical = h->vertical; id<UIScrollViewDelegate> delegate = v.delegate; double at = along(v, vertical), rate = ss_clamp(v.decelerationRate, 0.9, 0.9995), moved = at + pending - h->from, way = fabs(speed) > 0.15 ? ss_sign(speed) : fabs(moved) > h->page * 0.3 ? ss_sign(moved) : 0;
    double post = 0; BOOL toPost = h->plain && vertical && way && !undo && [self post:v from:h->from way:way to:&post];
    double wish = limit(v, vertical, toPost ? post : h->page ? h->from + way * h->page : at + pending + speed * rate / (1 - rate)); __block double end = wish; __block BOOL snaps = h->page > 0;
    if (undo) { end = limit(v, vertical, h->page ? h->from : h->start); snaps = YES; }
    else if ([delegate respondsToSelector:@selector(scrollViewWillEndDragging:withVelocity:targetContentOffset:)]) try_(@"delegate", ^{
        CGPoint target = place(v, vertical, wish); [delegate scrollViewWillEndDragging:v withVelocity:vertical ? CGPointMake(0, speed) : CGPointMake(speed, 0) targetContentOffset:&target];
        double chosen = vertical ? target.y : target.x; if (!h->plain && isfinite(chosen) && fabs(chosen - wish) > 1) { end = limit(v, vertical, chosen); snaps = YES; } });
    if (vertical && way > 0 && fabs(wish - at) < 1) { SSLog(@"at the end of what is loaded"); [self loadMore:v]; }
    BOOL goes = snaps || fabs(end - at) > 0.5; SSLog(@"swipe: %@%@, %.0f -> %.0f -> %.0f, speed %.2f, gaps %d%@", nameOf(v), h->page ? [NSString stringWithFormat:@" page %.0f", h->page] : @"", h->start, at, end, speed, gaps, undo ? @", taken back" : @"");
    if ([delegate respondsToSelector:@selector(scrollViewDidEndDragging:willDecelerate:)]) try_(@"delegate", ^{ [delegate scrollViewDidEndDragging:v willDecelerate:goes]; });
    if (!goes) { [self tick:NO]; return; } [self tell:delegate with:@selector(scrollViewWillBeginDecelerating:) view:v];
    if (snaps) { [self spring:v vertical:vertical to:end speed:speed]; if (toPost) { _postFrom = h->from; _postWay = way; } } else [self glide:v vertical:vertical to:end motion:ss_decay(end - at, rate)];
}
- (void)spring:(UIScrollView *)v vertical:(BOOL)vertical to:(double)to speed:(double)speed { [self glide:v vertical:vertical to:to motion:ss_spring(along(v, vertical), to, speed)]; }
- (void)glide:(UIScrollView *)v vertical:(BOOL)vertical to:(double)to motion:(ss_motion)m { _postWay = 0; _glider = v; _glideVertical = vertical; _glideTo = to; _glideSpot = (spot){ along(v, vertical), along(v, vertical) }; _motion = m; _glideSince = now(); _gliding = YES; [self tick:YES]; }
- (void)stopGlide:(BOOL)goesOn {                  // on the way to a video it is put there, if no swipe follows at once
    if (!_gliding) return; _gliding = NO; UIScrollView *v = _glider; if (!goesOn) [self tick:NO]; if (!v.window) return;
    if (_motion.spring && !goesOn && _motion.done != _motion.total) moveBy(v, _glideVertical, _motion.total - _motion.done, &_glideSpot); [self settled:v];
}
- (void)settled:(UIScrollView *)v { if (!v.window) return; [self tell:v.delegate with:@selector(scrollViewDidEndDecelerating:) view:v]; [self loadMore:v]; }
- (void)tick:(BOOL)on {
    if (!on) { [_link invalidate]; _link = nil; return; } if (_link) return;
    _link = [CADisplayLink displayLinkWithTarget:self selector:@selector(frame:)]; _link.preferredFrameRateRange = CAFrameRateRangeMake(60, 120, 120); [_link addToRunLoop:NSRunLoop.mainRunLoop forMode:NSRunLoopCommonModes];
}
- (void)frame:(CADisplayLink *)link {
    double t = now();
    if (_dragging) {
        SSHeld *h = _dragging; if (!h->view) { _dragging = nil; return; } if (_drag && _drag->held == h && t - _drag->looked > 0.05) { _drag->looked = t; if (screenTouched()) { [self ignore:_drag why:@"a finger on the screen"]; return; } }
        if (h->coast) h->pending += h->coast * (t - h->drawn) * 1000;
        double by = fabs(h->pending) < 0.4 ? h->pending : h->pending * (1 - exp(-fmax(0.004, t - h->drawn) / SS_SMOOTH)); h->drawn = t; if (!by) return; h->pending -= by; if (fabs(moveBy(h->view, h->vertical, by, &h->spot_) - by) > 0.5) h->pending = 0; return;       // (the end of the page)
    }
    if (!_gliding) { if (!_drag || !_drag->held) [self tick:NO]; return; }
    UIScrollView *v = _glider; if (!v.window || v.tracking) { _gliding = NO; [self tick:NO]; if (v) [self settled:v]; return; }       // (a finger on the screen takes over)
    if (_postWay && fabs(_motion.done) > fabs(_motion.total) * 0.7) {      // by now the bars have gone, or come back: the middle is somewhere else
        double way = _postWay, to = 0; _postWay = 0; if ([self post:v from:_postFrom way:way to:&to] && fabs((to = limit(v, YES, to)) - _glideTo) > 1 && fabs(to - _glideTo) < visibleLength(v, YES) * 0.3) { [self spring:v vertical:YES to:to speed:ss_speed(&_motion, (t - _glideSince) * 1000)]; return; }
    }
    bool over = false; double by = ss_step(&_motion, (t - _glideSince) * 1000, &over); if (fabs(moveBy(v, _glideVertical, by, &_glideSpot) - by) > 0.5 || over) [self stopGlide:NO];
}

// ---------------- page-curl readers ----------------
- (void)turnPages:(BOOL)forward {
    UIPageViewController *pages = nil; NSMutableArray<UIViewController *> *open = [NSMutableArray array]; if (_window.rootViewController) [open addObject:_window.rootViewController];
    for (int n = 0; open.count && n < 200 && !pages; n++) { UIViewController *c = open[0]; [open removeObjectAtIndex:0]; if ([c isKindOfClass:UIPageViewController.class] && ((UIPageViewController *)c).dataSource && c.viewLoaded && c.view.window == _window && isVisible(c.view)) pages = (id)c; [open addObjectsFromArray:c.childViewControllers]; if (c.presentedViewController && c.presentedViewController.presentingViewController == c) [open addObject:c.presentedViewController]; }
    UIViewController *from = pages.viewControllers.firstObject; if (!from) return; UIViewController *next = forward ? [pages.dataSource pageViewController:pages viewControllerAfterViewController:from] : [pages.dataSource pageViewController:pages viewControllerBeforeViewController:from]; if (!next) return;
    id<UIPageViewControllerDelegate> d = pages.delegate; if ([d respondsToSelector:@selector(pageViewController:willTransitionToViewControllers:)]) [d pageViewController:pages willTransitionToViewControllers:@[next]];
    __weak UIPageViewController *weak = pages; [pages setViewControllers:@[next] direction:forward ? UIPageViewControllerNavigationDirectionForward : UIPageViewControllerNavigationDirectionReverse animated:YES completion:^(BOOL done) { UIPageViewController *pages = weak; if (pages && [d respondsToSelector:@selector(pageViewController:didFinishAnimating:previousViewControllers:transitionCompleted:)]) [d pageViewController:pages didFinishAnimating:done previousViewControllers:@[from] transitionCompleted:done]; }];
}

// ================ like and pause ================
// The app's own tap gestures are used: those a finger in the middle of the screen would reach. A copy that was signed again can have
// another bundle identifier, so an app is known by its classes.
static BOOL instagram(void) { return NSClassFromString(@"IGSundialViewerVideoCell") != nil; }
static BOOL youtube(void) { return NSClassFromString(@"YTPlayerViewController") != nil; }
static BOOL tiktok(void) { return NSClassFromString(@"AWEPlayInteractionViewController") != nil; }
- (NSArray<UIView *> *)underMiddle { UIWindow *w = _window; NSMutableArray *a = [NSMutableArray array]; for (UIView *v = [w hitTest:CGPointMake(CGRectGetMidX(w.bounds), CGRectGetMidY(w.bounds)) withEvent:nil]; v && a.count < 80; v = v.superview) [a addObject:v]; return a; }
- (BOOL)fills:(NSArray<UIView *> *)chain {         // one video fills the screen. Anywhere else a tap in the middle could open a post or a link
    if (tiktok()) return YES; for (UIView *v in chain) if (([v isKindOfClass:UICollectionViewCell.class] || [v isKindOfClass:UITableViewCell.class]) && v.bounds.size.height >= _window.bounds.size.height * 0.6) return YES; return NO;
}
- (NSArray<UITapGestureRecognizer *> *)taps:(NSUInteger)n in:(NSArray<UIView *> *)chain {       // the nearest first
    NSMutableArray *a = [NSMutableArray array];
    for (UIView *v in chain) for (UITapGestureRecognizer *g in v.gestureRecognizers) {
        if (![g isKindOfClass:UITapGestureRecognizer.class] || !g.enabled || g.numberOfTapsRequired != n || g.numberOfTouchesRequired != 1) continue;
        NSString *name = nameOf(g); if (g.class != UITapGestureRecognizer.class && ([name hasPrefix:@"UI"] || [name hasPrefix:@"_UI"] || [name hasPrefix:@"WK"])) continue;       // those of iOS: text, web pages
        __block BOOL begins = YES; if ([g.delegate respondsToSelector:@selector(gestureRecognizerShouldBegin:)]) try_(@"gesture", ^{ begins = [g.delegate gestureRecognizerShouldBegin:g]; }); if (begins) [a addObject:g];
    }
    return a;
}
- (BOOL)fire:(UIGestureRecognizer *)g {            // sends what the gesture sends when a finger has done it
    __block BOOL sent = NO; gFiring = g; gWindow = _window;
    try_(@"gesture", ^{ for (id t in [[g valueForKey:@"_targets"] copy]) {       // UIGestureRecognizerTarget: an object and a message
        if (![t respondsToSelector:@selector(target)] || ![t respondsToSelector:@selector(action)]) continue; id object = ((id (*)(id, SEL))objc_msgSend)(t, @selector(target)); SEL action = ((SEL (*)(id, SEL))objc_msgSend)(t, @selector(action));
        if (action && [object respondsToSelector:action]) { sent = YES; ((void (*)(id, SEL, id, id))objc_msgSend)(object, action, g, nil); } } });
    gFiring = nil; return sent;
}
- (UIGestureRecognizer *)tap:(NSUInteger)n in:(NSArray<UIView *> *)chain { for (UIGestureRecognizer *g in [self taps:n in:chain]) if ([self fire:g]) { SSLog(@"%@: %@ on %@", n == 2 ? @"like" : @"pause", nameOf(g), nameOf(g.view)); return g; } return nil; }
- (void)nothing:(NSString *)what in:(NSArray<UIView *> *)chain {
    NSMutableArray *v = [NSMutableArray array], *g = [NSMutableArray array]; for (UIView *x in chain) { if (v.count < 12) [v addObject:nameOf(x)]; for (id r in x.gestureRecognizers) if (g.count < 24) [g addObject:[NSString stringWithFormat:@"%@@%@", nameOf(r), nameOf(x)]]; }
    SSLog(@"%@: nothing to use. Views: %@. Gestures: %@", what, [v componentsJoinedByString:@" < "], [g componentsJoinedByString:@", "]); [self toast:[NSString stringWithFormat:@"Nothing to %@ here", what]];
}
- (void)like {
    NSArray *chain = [self underMiddle]; if (youtube() && ![self fills:chain]) { [self nothing:@"like" in:chain]; return; }       // (a double tap on an ordinary YouTube video skips)
    if ([self tap:2 in:chain]) return;
    // what the apps call themselves for a double tap, from the nearest responder outwards
    for (UIResponder *r = chain.firstObject; r; r = r.nextResponder) { __block BOOL done = NO;
        if ([r respondsToSelector:@selector(gestureController:didObserveDoubleTap:)]) try_(@"like", ^{ [r gestureController:nil didObserveDoubleTap:nil]; done = YES; });
        else for (NSString *name in @[@"_handleDoubleTapGesture:", @"_onDoubleTap:", @"onVideoPlayerViewDoubleClicked:"]) { SEL sel = NSSelectorFromString(name); if (!done && [r respondsToSelector:sel]) try_(@"like", ^{ ((void (*)(id, SEL, id))objc_msgSend)(r, sel, nil); done = YES; }); }
        if (done) { SSLog(@"like: %@", nameOf(r)); return; } }
    [self nothing:@"like" in:chain];
}
- (UIView *)largest:(NSArray<NSString *> *)names over:(double)part { UIWindow *w = _window; __block UIView *best = nil; __block double most = w.bounds.size.width * w.bounds.size.height * part; NSMutableArray<Class> *classes = [NSMutableArray array]; for (NSString *n in names) if (NSClassFromString(n)) [classes addObject:NSClassFromString(n)]; if (classes.count) visit(w, ^(UIView *v) { for (Class c in classes) if ([v isKindOfClass:c]) { double a = areaIn(v, w); if (a > most) { most = a; best = v; } } }); return best; }
// Over a paused Reel Instagram shows a play button and a mute button. Its own play button plays and takes them away.
- (UIView *)popup { return [self largest:@[@"IGSundialPlaybackToggle.IGSundialPlaybackToggleView"] over:0]; }
- (void)pauseReel:(UIView *)reel {
    BOOL was = [reel isPlaying]; NSUInteger mine = ++_reelTurn; UIView *popup = was ? nil : [self popup]; __block BOOL tapped = NO; __weak UIView *weak = reel;
    if ([popup respondsToSelector:@selector(didTapPrimaryButton)]) try_(@"popup", ^{ [popup didTapPrimaryButton]; tapped = YES; SSLog(@"reel: play button"); }); if (!tapped) tapped = [self tap:1 in:[self underMiddle]] != nil;
    after(tapped ? 0.3 : 0, ^{ UIView *r = weak; if (self->_reelTurn != mine || !r.window || [r isPlaying] != was) return; if (was) [r pauseWithReason:7]; else [r playWithReason:1]; SSLog(@"reel: %@ directly", was ? @"paused" : @"played"); });       // (7: a tap of the user, 1: ordinary playing)
    if (!was) after(0.7, ^{ UIView *r = weak, *over = [self popup]; if (self->_reelTurn != mine || !r.window || ![r isPlaying] || !over) return; SSLog(@"reel: the play button was still there");
        try_(@"popup", ^{ id owner = [over respondsToSelector:@selector(delegate)] ? [(id)over performSelector:@selector(delegate)] : nil; if ([owner respondsToSelector:@selector(setToggleViewVisible:shouldAnimate:)]) [owner setToggleViewVisible:NO shouldAnimate:YES]; else if ([over respondsToSelector:@selector(setShown:completion:)]) [over setShown:NO completion:nil]; }); });
}
- (void)pause {
    UIView *reel = instagram() ? [self largest:@[@"IGSundialViewerVideoCell", @"IGSundialViewerCarouselCell", @"IGSundialViewerPhotoCell"] over:0.4] : nil;
    if ([reel respondsToSelector:@selector(isPlaying)] && [reel respondsToSelector:@selector(playWithReason:)] && [reel respondsToSelector:@selector(pauseWithReason:)]) { [self pauseReel:reel]; return; }
    NSArray<UIView *> *chain = [self underMiddle]; UIGestureRecognizer *before = _pausedBy.view.window == _window ? _pausedBy : nil; _pausedBy = nil;
    if (before || [self fills:chain]) {           // while it is paused an app may show a play button, or a layer of its own. A finger would press that, so this does, too
        UIControl *button = nil; for (UIView *v in chain) { if ([self taps:1 in:@[v]].count) break; if ([v isKindOfClass:UIControl.class] && ((UIControl *)v).enabled && ((UIControl *)v).allTargets.count && v.bounds.size.height < _window.bounds.size.height * 0.5) { button = (id)v; break; } }
        if (button) { SSLog(@"pause: %@", nameOf(button)); try_(@"button", ^{ [button sendActionsForControlEvents:UIControlEventTouchUpInside]; }); return; }
        UIGestureRecognizer *fired = [self tap:1 in:chain]; if (fired) { if (!before) _pausedBy = fired; return; } if (before && [self fire:before]) { SSLog(@"pause: again %@", nameOf(before)); return; }
    }
    [self nothing:@"pause" in:chain];
}
// Instagram fetches the next posts when it is told how a finger leaves the page, and that does not always reach it from here: after a
// few Reels there was no next one until a real swipe. So its own check is run near the end of what is loaded.
- (void)loadMore:(UIScrollView *)v {
    if (!instagram()) return; double height = v.bounds.size.height, size = v.contentSize.height, left = size + insets(v).bottom - height - v.contentOffset.y; if (size < height * 0.5 || left > height * 4 || (size == _moreSize && now() - _moreAt < 0.5)) return;
    _moreAt = now(); _moreSize = size; NSMutableArray *asked = [NSMutableArray array];
    for (UIResponder *r = v; r && !asked.count; r = r.nextResponder) try_(@"more", ^{
        id announcer = [r respondsToSelector:@selector(scrollViewAnnouncer)] ? [r scrollViewAnnouncer] : nil; if ([announcer respondsToSelector:@selector(checkLoadDistancesOfScrollView:)]) { [announcer checkLoadDistancesOfScrollView:v]; [asked addObject:@"announcer"]; }
        if ([r respondsToSelector:@selector(performTailLoadIfNecessary)]) { [r performTailLoadIfNecessary]; [asked addObject:@"tail load"]; } if ([r respondsToSelector:@selector(_fetchNextPageIfNearBottom)]) { [r _fetchNextPageIfNearBottom]; [asked addObject:@"next page"]; } });
    SSLog(@"more: %.1f screens left, asked %@", left / height, asked.count ? [asked componentsJoinedByString:@", "] : @"nobody");
}

// ================ a line of text at the bottom ================
- (void)toast:(NSString *)text {
    UIWindow *w = _window ?: [self keyWindow]; if (!w) return; NSUInteger mine = ++_toastTurn; [_toast removeFromSuperview]; UILabel *l = _toast = [UILabel new];
    l.text = text; l.font = [UIFont preferredFontForTextStyle:UIFontTextStyleSubheadline]; l.textAlignment = NSTextAlignmentCenter; l.textColor = UIColor.whiteColor; l.backgroundColor = [UIColor colorWithWhite:0 alpha:0.75]; l.layer.cornerRadius = 14; l.layer.masksToBounds = YES;
    CGSize fit = [l sizeThatFits:CGSizeMake(w.bounds.size.width - 60, 60)]; double width = fmin(w.bounds.size.width - 24, ceil(fit.width) + 28), height = ceil(fit.height) + 14; l.frame = CGRectMake((w.bounds.size.width - width) / 2, w.bounds.size.height - w.safeAreaInsets.bottom - 24 - height, width, height); [w addSubview:l];
    after(1.2, ^{ if (self->_toastTurn != mine) return; [UIView animateWithDuration:0.3 animations:^{ l.alpha = 0; } completion:^(BOOL done) { [l removeFromSuperview]; }]; });
}
#ifdef SS_TEST
- (NSString *)toastText { return _toast.window ? _toast.text : nil; }
- (BOOL)isRunning { return _state == Running; }
- (UIView *)place { return _anchor.superview; }
- (void)fail { [self halt:Failed]; }
#endif
@end

#ifndef SS_TEST
static void hidEvent(void *target, void *refcon, void *service, void *event) { if (event && NSThread.isMainThread) [gSelf hid:event]; }
#endif
__attribute__((constructor)) static void start(void) { dispatch_async(dispatch_get_main_queue(), ^{ [SideScroll begin]; [gSelf wake]; }); }

#ifdef SS_TEST                                    // what tests/App.m does instead of the hardware
void SSTestStrip(const char *text) { [gSelf report:@(text)]; }
void SSTestPress(int phase) { [gSelf pressEvent:(AVCaptureEventPhase)phase]; }
BOOL SSTestRunning(void) { return [gSelf isRunning]; }
UIView *SSTestPlace(void) { return [gSelf place]; }
void SSTestFail(void) { [gSelf fail]; }
NSString *SSTestToast(void) { return [gSelf toastText]; }
#endif
