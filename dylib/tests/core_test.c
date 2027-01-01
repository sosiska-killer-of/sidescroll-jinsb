// cc -Wall -Wextra -Werror -lm dylib/tests/core_test.c && ./a.out
#include "../Core.h"
#include <assert.h>
#include <stdio.h>
static int feed(ss_strip *s, const char *phase, const char *y, int touch, ss_event out[2]) { char t[400]; snprintf(t, sizeof t, "EventType: TouchSensitiveButton\n  Phase:      %s\n NormalizedPositionX: nan\n NormalizedPositionY: %s\n OtherTouch: 0\n Touch: %d\n ChildEvents:\n   Phase: Ended\n   Touch: 0", phase, y, touch); return ss_receive(s, t, out); }
static int near(double a, double b) { return fabs(a - b) < 1e-9; }
int main(void) {
    ss_strip s = { 0 }; ss_event e[2];
    assert(feed(&s, "Began", "0.4", 0, e) == 0);                                         // it comes near, no touch yet
    assert(feed(&s, "Changed", "0.3", 1, e) == 1 && e[0].phase == SSBegan && e[0].fresh && e[0].landed && !e[0].second);
    assert(feed(&s, "Changed", "0.1", 1, e) == 1 && e[0].phase == SSMoved && near(e[0].delta, 0.2));
    assert(feed(&s, "Changed", "0.1", 1, e) == 0 && feed(&s, "Changed", "nan", 0, e) == 1 && e[0].phase == SSEnded && feed(&s, "Ended", "0", 0, e) == 0);
    for (int i = 0; i < 4; i++) { const char *bad[] = { "nan", "inf", "20", "abc" }; feed(&s, "Changed", "0.4", 1, e); assert(feed(&s, "Changed", bad[i], 1, e) == 1 && e[0].phase == SSCancelled); }
    feed(&s, "Changed", "0.4", 1, e); assert(feed(&s, "Began", "-0.2", 1, e) == 2 && e[0].phase == SSCancelled && e[1].second);
    ss_press_begin(&s); assert(ss_press_end(&s) && !ss_press_end(&s)); assert(feed(&s, "Changed", "0", 1, e) == 1 && !e[0].fresh);      // what is left of a press
    feed(&s, "Changed", "nan", 0, e); assert(feed(&s, "Changed", "0", 1, e) == 1 && e[0].fresh);
    assert(ss_receive(&s, "", e) == 1 && ss_receive(&s, "ChildEvents:\n Phase: Changed\n Touch: 1\n NormalizedPositionY: 0", e) == 0);
    ss_strip t = { 0 }; ss_receive(&t, "Timestamp: 20\nPhase: Changed\nTouch: 1\nNormalizedPositionY: 0.1", e); assert(ss_receive(&t, "Timestamp: 10\nPhase: Changed\nTouch: 1\nNormalizedPositionY: 0.5", e) == 0);

    ss_gate g = ss_gate_make(0.08); double now = 0, sum = 0, last = 0;
    for (int i = 0; i < 2000; i++) { now += 0.008; double at = 0.035 * sin(i / 8.0); sum += fabs(ss_gate_pass(&g, at - last, now)); last = at; } assert(sum == 0);      // the phone is carried
    g = ss_gate_make(0.08); for (int i = 0; i < 100; i++) sum += fabs(ss_gate_pass(&g, 0.008, now += 0.05)); assert(sum == 0);                                       // it slides slowly
    g = ss_gate_make(0.08); for (int i = 0; i < 10; i++) sum += ss_gate_pass(&g, 0.03, now += 0.016); assert(near(sum, 0.22));                                          // a swipe
    now += 0.4; double was = sum; sum += ss_gate_pass(&g, 0.01, now); sum += ss_gate_pass(&g, 0.01, now += 0.016); assert(sum == was); for (int i = 0; i < 4; i++) sum += ss_gate_pass(&g, 0.03, now += 0.016); assert(sum > was);
    g = ss_gate_make(0.5); for (int i = 0; i < 1000; i++) ss_gate_pass(&g, 1e-5, now += 0.0005); assert(g.n <= SS_PATH);

    ss_clicks c = { 0 }; double d = 0;
    assert(!ss_clicks_begin(&c, 1) && !ss_clicks_end(&c, 1.05, &d) && ss_clicks_commit(&c) == SSPause && ss_clicks_commit(&c) == SSNone);
    for (int i = 0; i < 2; i++) { ss_clicks_begin(&c, 2 + i * 0.1); ss_clicks_end(&c, 2.05 + i * 0.1, &d); } assert(ss_clicks_commit(&c) == SSLike);
    for (int i = 0; i < 3; i++) { ss_clicks_begin(&c, 3 + i * 0.1); ss_action a = ss_clicks_end(&c, 3.05 + i * 0.1, &d); assert(a == (i == 2 ? SSToggle : SSNone)); }
    ss_clicks_begin(&c, 4); assert(ss_clicks_end(&c, 4.7, &d) == SSReverse);
    ss_clicks_begin(&c, 5); ss_clicks_end(&c, 5.05, &d); ss_clicks_begin(&c, 5.2); assert(!ss_clicks_drag(&c, 0.2, 5.3) && !ss_clicks_drag(&c, 0.2, 5.6) && ss_clicks_drag(&c, 0.2, 5.61)); assert(ss_clicks_end(&c, 5.7, &d) == SSSave && near(d, 0.2));

    for (int k = 0; k < 2; k++) for (double speed = -4; speed <= 4; speed += 0.5) { double from = k ? 800 : 0, to = k ? 0 : 800, at = from, before = from; bool over = false; ss_motion m = ss_spring(from, to, speed); double ms = 0; while (!over) { ms += 8.3; at += ss_step(&m, ms, &over); assert(k ? at <= before + 1e-9 && at >= to - 1e-9 : at >= before - 1e-9 && at <= to + 1e-9); before = at; assert(ms < 2000); } assert(near(at, to)); }
    { bool over = false; double at = 0, ms = 0; ss_motion m = ss_decay(1000, 0.998); while (!over) at += ss_step(&m, ms += 16, &over); assert(near(at, 1000) && ms > 2000 && ms < 6000); }
    ss_track tr = { 0 }; for (int i = 0; i < 100; i++) ss_track_add(&tr, i * 0.01, i * 20); assert(near(ss_track_speed(&tr, 0.99, 1), 2) && near(ss_track_speed(&tr, 0.99, 0.5), 1) && ss_track_speed(&tr, 1.1, 1) == 0);
    puts("core: all good"); return 0;
}
