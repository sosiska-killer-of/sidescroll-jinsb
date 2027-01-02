// What iOS's analyzer does with known sound, and its code.
#import <UIKit/UIKit.h>
#import <objc/message.h>
#import <dlfcn.h>
@interface Obs : NSObject @end
@implementation Obs
- (void)audioAnalyzer:(id)a didUpdateWaveform:(id)d { printf("observer main=%d %s\n", NSThread.isMainThread, [[[d valueForKey:@"amplitudes"] componentsJoinedByString:@" "] UTF8String]); }
- (void)waveformController:(id)c waveformDidChange:(id)d { printf("delegate waveform main=%d %s\n", NSThread.isMainThread, [[[d valueForKey:@"amplitudes"] componentsJoinedByString:@" "] UTF8String]); }
- (void)waveformController:(id)c artworkImageDidChange:(id)d { printf("delegate artwork main=%d %s\n", NSThread.isMainThread, [[d description] UTF8String]); }
- (void)waveformControllerTrackDidChange:(id)c { printf("delegate track main=%d\n", NSThread.isMainThread); }
@end
int main(void) { @autoreleasepool {
    setbuf(stdout, NULL); dlopen("/System/Library/PrivateFrameworks/MediaControls.framework/MediaControls", RTLD_NOW);
    id s = ((id (*)(id, SEL))objc_msgSend)(NSClassFromString(@"MRUWaveformSettings"), NSSelectorFromString(@"currentSettings"));
    for (NSString *k in @[@"amplitudeGain", @"exponentialGain", @"frequencyExponent", @"samplingRefreshRate", @"animationDuration", @"springDamping", @"maximumFramerate", @"minimumFramerate", @"xScaleMultiplier", @"stops", @"adjustmentCoefficients", @"opacity", @"artworkSaturation"]) printf("%s = %s\n", k.UTF8String, [[[s valueForKey:k] description] stringByReplacingOccurrencesOfString:@"\n" withString:@""].UTF8String);
    int count = ((int (*)(id, SEL))objc_msgSend)(NSClassFromString(@"MRUWaveformData"), NSSelectorFromString(@"amplitudeCount")); printf("count %d\n", count);
    id z = ((id (*)(id, SEL))objc_msgSend)(NSClassFromString(@"MRUWaveformData"), NSSelectorFromString(@"zero")); printf("zero %s\n", [[[z valueForKey:@"amplitudes"] componentsJoinedByString:@" "] UTF8String]);
    id a = ((id (*)(id, SEL, int))objc_msgSend)(NSClassFromString(@"MRUAudioAnalyzer"), NSSelectorFromString(@"audioAnalyzerForPID:"), getpid()), b = ((id (*)(id, SEL, int))objc_msgSend)(NSClassFromString(@"MRUAudioAnalyzer"), NSSelectorFromString(@"audioAnalyzerForPID:"), getpid());
    printf("analyzer %s shared=%d running=%d refresh=%s rate=%s\n", [[a description] UTF8String], a == b, [[a valueForKey:@"isRunning"] boolValue], [[[a valueForKey:@"refreshRate"] description] UTF8String], [[[a valueForKey:@"sampleRate"] description] UTF8String]);
    Obs *o = [Obs new]; ((void (*)(id, SEL, id))objc_msgSend)(a, NSSelectorFromString(@"addObserver:"), o); printf("after addObserver running=%d\n", [[a valueForKey:@"isRunning"] boolValue]);
    ((void (*)(id, SEL))objc_msgSend)(a, NSSelectorFromString(@"start")); printf("after start running=%d tap=%s\n", [[a valueForKey:@"isRunning"] boolValue], [[[a valueForKey:@"tap"] description] UTF8String]);
    int n = [[a valueForKey:@"_frameCount"] intValue]; float rate = [[a valueForKey:@"sampleRate"] floatValue] ?: 48000; printf("frames %d rate %.0f channels %s\n", n, rate, [[[[a valueForKey:@"tap"] valueForKey:@"numberOfChannels"] description] UTF8String]);
    if (n > 0 && n < 100000) { float *x = calloc(n * 2, 4); double phase = 0;
        for (double amp = 1; amp > 0.005; amp /= 5) for (NSNumber *f in @[@60, @200, @700, @2000, @5000, @10000]) { for (int i = 0; i < n; i++, phase += 2 * M_PI * f.doubleValue / rate) x[2 * i] = x[2 * i + 1] = amp * sin(phase); printf("%5.3f %5d: ", amp, f.intValue); ((void (*)(id, SEL, void *, unsigned))objc_msgSend)(a, NSSelectorFromString(@"processAudioTapDidReceiveAudioSamples:numberOfSamples:"), x, n); [NSRunLoop.mainRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.05]]; printf("  now %s\n", [[[[a valueForKey:@"waveformData"] valueForKey:@"amplitudes"] componentsJoinedByString:@" "] UTF8String]); } }
    id c = [NSClassFromString(@"MRUWaveformController") new]; printf("%s\n", [[c description] UTF8String]); [c setValue:o forKey:@"delegate"]; ((void (*)(id, SEL, BOOL))objc_msgSend)(c, NSSelectorFromString(@"setVisible:"), YES); [NSRunLoop.mainRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:2]]; printf("%s\n", [[c description] UTF8String]);
} return 0; }
