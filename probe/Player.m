// Plays a little song with an orange and purple cover, in the background, too.
#import <UIKit/UIKit.h>
#import <AVFoundation/AVFoundation.h>
#import <MediaPlayer/MediaPlayer.h>
@interface App : UIResponder <UIApplicationDelegate> @property UIWindow *window; @property AVAudioPlayer *player; @end
@implementation App
- (NSData *)song { int rate = 44100, n = rate * 8; NSMutableData *d = [NSMutableData dataWithLength:44 + n * 4]; char *h = d.mutableBytes; memcpy(h, "RIFF", 4); *(int *)(h + 4) = 36 + n * 4; memcpy(h + 8, "WAVEfmt ", 8); *(int *)(h + 16) = 16; *(short *)(h + 20) = 1; *(short *)(h + 22) = 2; *(int *)(h + 24) = rate; *(int *)(h + 28) = rate * 4; *(short *)(h + 32) = 4; *(short *)(h + 34) = 16; memcpy(h + 36, "data", 4); *(int *)(h + 40) = n * 4; short *s = (short *)(h + 44);
    const double notes[] = { 220, 277, 330, 440, 330, 277, 247, 330 }; for (int i = 0; i < n; i++) { double t = (double)i / rate, b = fmod(t, 0.5), f = notes[(int)(t * 2) % 8]; double v = 0.5 * exp(-b * 9) * sin(2 * M_PI * 55 * t) + 0.2 * exp(-b * 3) * (sin(2 * M_PI * f * t) + 0.5 * sin(2 * M_PI * f * 4 * t)) + 0.12 * exp(-fmod(t, 0.25) * 30) * ((double)arc4random() / UINT32_MAX * 2 - 1); s[2 * i] = s[2 * i + 1] = v * 26000; } return d; }
- (BOOL)application:(UIApplication *)a didFinishLaunchingWithOptions:(NSDictionary *)o {
    self.window = [[UIWindow alloc] initWithFrame:UIScreen.mainScreen.bounds]; self.window.rootViewController = [UIViewController new]; self.window.rootViewController.view.backgroundColor = UIColor.darkGrayColor; [self.window makeKeyAndVisible]; NSError *e = nil;
    [AVAudioSession.sharedInstance setCategory:AVAudioSessionCategoryPlayback error:&e]; NSLog(@"category %@", e); [AVAudioSession.sharedInstance setActive:YES error:&e]; NSLog(@"active %@", e);
    self.player = [[AVAudioPlayer alloc] initWithData:[self song] error:&e]; self.player.numberOfLoops = -1; BOOL ok = [self.player play]; NSLog(@"play %d %@", ok, e);
    UIImage *art = [[[UIGraphicsImageRenderer alloc] initWithSize:CGSizeMake(600, 600)] imageWithActions:^(UIGraphicsImageRendererContext *c) { [UIColor.systemOrangeColor setFill]; [c fillRect:CGRectMake(0, 0, 600, 600)]; [UIColor.systemPurpleColor setFill]; [[UIBezierPath bezierPathWithOvalInRect:CGRectMake(150, 150, 300, 300)] fill]; }];
    MPRemoteCommandCenter *r = MPRemoteCommandCenter.sharedCommandCenter; for (MPRemoteCommand *c in @[r.playCommand, r.pauseCommand, r.togglePlayPauseCommand, r.nextTrackCommand]) [c addTargetWithHandler:^MPRemoteCommandHandlerStatus(MPRemoteCommandEvent *ev) { return MPRemoteCommandHandlerStatusSuccess; }];
    MPNowPlayingInfoCenter.defaultCenter.nowPlayingInfo = @{ MPMediaItemPropertyTitle: @"Jelly Song", MPMediaItemPropertyArtist: @"Mitsuha Test", MPMediaItemPropertyPlaybackDuration: @200, MPNowPlayingInfoPropertyElapsedPlaybackTime: @20, MPNowPlayingInfoPropertyPlaybackRate: @1, MPMediaItemPropertyArtwork: [[MPMediaItemArtwork alloc] initWithBoundsSize:art.size requestHandler:^(CGSize s) { return art; }] }; MPNowPlayingInfoCenter.defaultCenter.playbackState = MPNowPlayingPlaybackStatePlaying; return YES; }
- (void)applicationDidBecomeActive:(UIApplication *)a { dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 4 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{ [a performSelector:NSSelectorFromString(@"suspend")]; }); }
@end
int main(int c, char **v) { @autoreleasepool { return UIApplicationMain(c, v, nil, @"App"); } }
