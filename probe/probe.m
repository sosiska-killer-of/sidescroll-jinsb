#import <UIKit/UIKit.h>
#import <objc/runtime.h>
#import <dlfcn.h>
static void dump(Class c) {
    printf("\n@ %s : %s  [%s]\n", class_getName(c), class_getSuperclass(c) ? class_getName(class_getSuperclass(c)) : "-", class_getImageName(c) ? strrchr(class_getImageName(c), '/') + 1 : "?");
    unsigned n; Ivar *iv = class_copyIvarList(c, &n); for (unsigned i = 0; i < n; i++) printf("  i %s %s\n", ivar_getName(iv[i]), ivar_getTypeEncoding(iv[i]) ?: "?");
    for (int meta = 1; meta >= 0; meta--) { Method *m = class_copyMethodList(meta ? object_getClass(c) : c, &n); for (unsigned i = 0; i < n; i++) printf("  %c %s  %s\n", meta ? '+' : '-', sel_getName(method_getName(m[i])), method_getTypeEncoding(m[i])); }
    Protocol * __unsafe_unretained *p = class_copyProtocolList(c, &n); for (unsigned i = 0; i < n; i++) printf("  p %s\n", protocol_getName(p[i]));
}
int main(int argc, char **argv) { @autoreleasepool {
    for (int i = 2; i < argc; i++) { NSString *r = NSProcessInfo.processInfo.environment[@"SIMULATOR_ROOT"] ?: NSProcessInfo.processInfo.environment[@"DYLD_ROOT_PATH"] ?: @""; NSString *name = @(argv[i]);
        void *h = NULL; for (NSString *d in @[@"/System/Library/PrivateFrameworks", @"/System/Library/Frameworks"]) { NSString *p = [NSString stringWithFormat:@"%@/%@.framework/%@", d, name, name]; h = dlopen(p.UTF8String, RTLD_LAZY); if (!h) h = dlopen([r stringByAppendingString:p].UTF8String, RTLD_LAZY); if (h) break; }
        printf("# %s %s\n", argv[i], h ? "loaded" : dlerror()); }
    NSRegularExpression *re = [NSRegularExpression regularExpressionWithPattern:@(argv[1]) options:NSRegularExpressionCaseInsensitive error:nil];
    unsigned n; Class *all = objc_copyClassList(&n); printf("# %u classes\n", n);
    for (unsigned i = 0; i < n; i++) { NSString *s = @(class_getName(all[i])); if ([re numberOfMatchesInString:s options:0 range:NSMakeRange(0, s.length)]) dump(all[i]); }
} return 0; }
