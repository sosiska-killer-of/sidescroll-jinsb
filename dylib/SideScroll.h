#import <UIKit/UIKit.h>

extern NSString *const SSChanged;                                   // a setting has changed
typedef struct { double deadZone, speed, glide; BOOL fresh, pages, inverted; } SSSettings;       // the first three in percent
SSSettings SSLoad(void);
void SSStore(NSString *key, id value);
void SSLog(NSString *format, ...) NS_FORMAT_FUNCTION(1, 2);
NSString *SSLogText(void);

@interface SSPanel : UITableViewController
+ (UIViewController *)make;
@end
