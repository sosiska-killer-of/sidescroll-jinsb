// The settings and the log, opened by holding Camera Control for 1.5 seconds. There is no other place for them: the tweak is
// part of somebody else's app.
#import "SideScroll.h"

NSString *const SSChanged = @"SideScrollSettingsChanged";
static NSString *const kPrefix = @"SideScrollTweak.";
static id stored(NSString *key) { return [NSUserDefaults.standardUserDefaults objectForKey:[kPrefix stringByAppendingString:key]]; }
static double number(NSString *key, double usual, double low, double high) { id v = stored(key); return [v isKindOfClass:NSNumber.class] ? fmin(high, fmax(low, [v doubleValue])) : usual; }
SSSettings SSLoad(void) { return (SSSettings){ number(@"deadZone", 10, 0, 25), number(@"speed", 100, 25, 250), number(@"glide", 100, 0, 250), number(@"fresh", 1, 0, 1) != 0, number(@"pages", 0, 0, 1) != 0, number(@"inverted", 0, 0, 1) != 0 }; }
void SSStore(NSString *key, id value) { [NSUserDefaults.standardUserDefaults setObject:value forKey:[kPrefix stringByAppendingString:key]]; [NSNotificationCenter.defaultCenter postNotificationName:SSChanged object:nil]; }

static NSMutableArray<NSString *> *lines(void) { static NSMutableArray *a; static dispatch_once_t once; dispatch_once(&once, ^{ a = [NSMutableArray array]; }); return a; }
void SSLog(NSString *format, ...) {
    va_list list; va_start(list, format); NSString *s = [[NSString alloc] initWithFormat:format arguments:list]; va_end(list);
    NSLog(@"[SideScroll] %@", s);
    static NSDateFormatter *clock; static dispatch_once_t once; dispatch_once(&once, ^{ clock = [NSDateFormatter new]; clock.dateFormat = @"HH:mm:ss.SSS"; });
    NSMutableArray *a = lines(); @synchronized (a) { [a addObject:[NSString stringWithFormat:@"%@ %@", [clock stringFromDate:NSDate.date], s]]; if (a.count > 400) [a removeObjectAtIndex:0]; }
}
NSString *SSLogText(void) { NSMutableArray *a = lines(); @synchronized (a) { return [a componentsJoinedByString:@"\n"]; } }

typedef struct { __unsafe_unretained NSString *key, *title, *detail; double low, high, step; } row;       // high 0: a switch
static const row kRows[] = {
    { @"deadZone", @"Dead zone", @"Higher needs a longer swipe", 0, 25, 1 },
    { @"speed", @"Speed", @"How far the page moves", 25, 250, 5 },
    { @"glide", @"Glide", @"How far it goes on after a flick", 0, 250, 5 },
    { @"fresh", @"Ignore a resting finger", nil, 0, 0, 0 },
    { @"pages", @"Turn whole pages", @"In a feed, the next post goes to the middle", 0, 0, 0 },
    { @"inverted", @"Reverse direction", nil, 0, 0, 0 },
};
static double current(NSInteger i) { SSSettings s = SSLoad(); const double v[] = { s.deadZone, s.speed, s.glide, s.fresh, s.pages, s.inverted }; return v[i]; }

@implementation SSPanel
+ (UIViewController *)make {
    UINavigationController *n = [[UINavigationController alloc] initWithRootViewController:[[SSPanel alloc] initWithStyle:UITableViewStyleInsetGrouped]];
    n.sheetPresentationController.detents = @[UISheetPresentationControllerDetent.mediumDetent, UISheetPresentationControllerDetent.largeDetent]; n.sheetPresentationController.prefersGrabberVisible = YES; return n;
}
- (void)viewDidLoad {
    [super viewDidLoad]; self.title = @"SideScroll"; self.tableView.allowsSelection = YES;
    __weak typeof(self) weak = self; self.navigationItem.rightBarButtonItem = [[UIBarButtonItem alloc] initWithBarButtonSystemItem:UIBarButtonSystemItemDone primaryAction:[UIAction actionWithHandler:^(UIAction *a) { [weak dismissViewControllerAnimated:YES completion:nil]; }]];
}
- (NSInteger)numberOfSectionsInTableView:(UITableView *)t { return 2; }
- (NSInteger)tableView:(UITableView *)t numberOfRowsInSection:(NSInteger)s { return s ? 2 : (NSInteger)(sizeof kRows / sizeof *kRows); }
- (NSString *)tableView:(UITableView *)t titleForFooterInSection:(NSInteger)s { return s ? @"The log says what the button reported and what SideScroll did with it." : @"Press: pause or play. Double press or double tap: like. Triple press: off and on. Hold 0.6 s: reverse. Hold 1.5 s: this panel."; }
- (UITableViewCell *)tableView:(UITableView *)t cellForRowAtIndexPath:(NSIndexPath *)p {
    UITableViewCell *c = [[UITableViewCell alloc] initWithStyle:UITableViewCellStyleSubtitle reuseIdentifier:nil]; c.selectionStyle = UITableViewCellSelectionStyleNone;
    if (p.section) { c.textLabel.text = p.row ? @"Back to the usual settings" : @"Copy log"; c.textLabel.textColor = self.view.tintColor; c.selectionStyle = UITableViewCellSelectionStyleDefault; return c; }
    const row r = kRows[p.row]; NSString *key = r.key;
    if (!r.high) {
        c.textLabel.text = r.title; c.detailTextLabel.text = r.detail; c.detailTextLabel.numberOfLines = 0; c.detailTextLabel.textColor = UIColor.secondaryLabelColor; UISwitch *w = [UISwitch new]; w.on = current(p.row) != 0; w.accessibilityLabel = r.title; c.accessoryView = w;
        [w addAction:[UIAction actionWithHandler:^(UIAction *a) { SSStore(key, @(((UISwitch *)a.sender).on)); }] forControlEvents:UIControlEventValueChanged]; return c;
    }
    UILabel *title = [UILabel new], *value = [UILabel new]; UISlider *slider = [UISlider new]; double step = r.step; NSString *name = r.title;
    title.text = [NSString stringWithFormat:@"%@: %@", r.title, r.detail.lowercaseString]; title.font = [UIFont preferredFontForTextStyle:UIFontTextStyleSubheadline]; title.numberOfLines = 0; value.font = [UIFont monospacedDigitSystemFontOfSize:15 weight:UIFontWeightRegular]; value.textColor = UIColor.secondaryLabelColor; [value setContentHuggingPriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal]; [value setContentCompressionResistancePriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
    slider.minimumValue = (float)r.low; slider.maximumValue = (float)r.high; slider.value = (float)current(p.row); slider.accessibilityLabel = name; void (^show)(double) = ^(double v) { value.text = [NSString stringWithFormat:@"%.0f%%", v]; }; show(current(p.row));
    [slider addAction:[UIAction actionWithHandler:^(UIAction *a) { double v = round(((UISlider *)a.sender).value / step) * step; show(v); SSStore(key, @(v)); }] forControlEvents:UIControlEventValueChanged];
    UIStackView *top = [[UIStackView alloc] initWithArrangedSubviews:@[title, value]]; top.spacing = 8; UIStackView *all = [[UIStackView alloc] initWithArrangedSubviews:@[top, slider]]; all.axis = UILayoutConstraintAxisVertical; all.spacing = 6; all.translatesAutoresizingMaskIntoConstraints = NO; [c.contentView addSubview:all];
    UILayoutGuide *g = c.contentView.layoutMarginsGuide; [NSLayoutConstraint activateConstraints:@[[all.leadingAnchor constraintEqualToAnchor:g.leadingAnchor], [all.trailingAnchor constraintEqualToAnchor:g.trailingAnchor], [all.topAnchor constraintEqualToAnchor:g.topAnchor], [all.bottomAnchor constraintEqualToAnchor:g.bottomAnchor]]]; return c;
}
- (void)tableView:(UITableView *)t didSelectRowAtIndexPath:(NSIndexPath *)p {
    [t deselectRowAtIndexPath:p animated:YES]; if (!p.section) return;
    if (p.row) { for (size_t i = 0; i < sizeof kRows / sizeof *kRows; i++) SSStore(kRows[i].key, nil); [t reloadData]; return; }
    UIPasteboard.generalPasteboard.string = SSLogText(); [t cellForRowAtIndexPath:p].textLabel.text = @"Copied";
}
@end
