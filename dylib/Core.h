// What the finger on Camera Control means. Plain C without iOS, so tests/core_test.c can run it anywhere.
// The same rules as in ../tweak.js, which explains where they come from.
#pragma once
#include <math.h>
#include <stdbool.h>
#include <stdlib.h>
#include <string.h>

#define SS_CLICK_GAP 0.3
#define SS_TAP_TIME 0.3
#define SS_TAP_GAP 0.35
#define SS_TAP_TRAVEL 0.03
#define SS_REVERSE_HOLD 0.6
#define SS_PANEL_HOLD 1.5       // longer than that: the settings
#define SS_ADJUST_HOLD 0.35
#define SS_ADJUST_DRAG 0.035
#define SS_SWIPE_TIME 0.3       // a swipe has to get through the dead zone within this time
#define SS_REST 0.25            // ... and again, half as far, after it moved less than SS_STILL for so long
#define SS_STILL 0.012
#define SS_UNDO 0.35            // a press or a second finger this soon after the page began to move takes that back
#define SS_COMMIT 0.05          // a video feed goes on this far after the dead zone, without waiting for the finger
#define SS_GAP 0.05             // the strip loses the finger for a moment now and then: shorter than this it was not lifted
#define SS_JUMP 0.3             // the strip knows one place only: one that jumps this far ...
#define SS_SECOND 0.12          // ... or a touch that begins this far away during another is a second finger
#define SS_IDLE 0.4             // a finger that lies there this long without a swipe belongs to the hand that holds the phone
#define SS_SPEED 1.6            // visible heights for each unit of the strip (a full stroke is some 0.8)
#define SS_FLING 0.5            // the strip is some 2 cm long: a flick on it is much faster, for the page, than one on the screen
#define SS_SMOOTH 0.022         // seconds the page lags behind the finger, which takes the grain out of the sensor
#define SS_SPRING 0.36          // seconds to the next video, about (UIKit's "response", critically damped)

static inline double ss_clamp(double v, double low, double high) { return fmin(high, fmax(low, v)); }
static inline double ss_sign(double v) { return (v > 0) - (v < 0); }

// ---------------- the strip ----------------
typedef enum { SSBegan, SSMoved, SSEnded, SSCancelled } ss_phase;
typedef struct { ss_phase phase; unsigned long contact; double delta; bool fresh, landed, second; } ss_event;      // delta: previous minus current position. fresh: no rest of a press. landed: iOS said that a touch began
typedef struct { unsigned long contact; bool touching, pressed, stale, landed, timed; double y; unsigned long long time; } ss_strip;

static inline int ss_lift(ss_strip *s, ss_phase phase, ss_event *out) {
    if (!s->touching) return 0;
    s->touching = false; *out = (ss_event){ .phase = phase, .contact = s->contact }; return 1;
}
static inline void ss_press_begin(ss_strip *s) { s->pressed = true; s->stale = true; s->touching = false; }
static inline bool ss_press_end(ss_strip *s) { bool was = s->pressed; if (was) { s->pressed = false; s->touching = false; } return was; }

// The value behind `key` in the event itself, never in a nested one. false = it is not there
static inline bool ss_field(const char *text, const char *key, char *value, size_t size) {
    size_t n = strlen(key);
    for (const char *line = text; line && *line; line = strchr(line, '\n'), line += line != NULL) {
        while (*line == ' ' || *line == '\t' || *line == '\r') line++;
        if (!strncmp(line, "ChildEvents:", 12)) return false;
        if (strncmp(line, key, n) || (line[n] != ' ' && line[n] != '\t')) continue;
        line += n; while (*line == ' ' || *line == '\t') line++;
        size_t i = 0; while (line[i] && !strchr(" \t\r\n", line[i]) && i + 1 < size) { value[i] = line[i]; i++; }
        value[i] = 0; return i > 0;
    }
    return false;
}
static inline int ss_receive(ss_strip *s, const char *text, ss_event out[2]) {       // the description of a HID event -> up to two events
    char phase[24] = "", touch[24] = "", place[48] = "", time[32] = "", *end = NULL;
    ss_field(text, "Phase:", phase, sizeof phase); ss_field(text, "Touch:", touch, sizeof touch);
    bool placed = ss_field(text, "NormalizedPositionY:", place, sizeof place), timed = ss_field(text, "Timestamp:", time, sizeof time);
    unsigned long long ticks = timed ? strtoull(time, &end, 10) : 0; if (timed && *end) timed = false;
    if (timed && s->touching && s->timed && ticks < s->time) return 0;
    bool began = !strcmp(phase, "Began"), changed = !strcmp(phase, "Changed");
    if (began) { s->landed = true; s->stale = false; }
    if (!strcmp(phase, "Ended") || (changed && !strcmp(touch, "0"))) { s->stale = false; return ss_lift(s, SSEnded, out); }
    double y = placed ? strtod(place, &end) : NAN; if (placed && *end) y = NAN;
    if ((!began && !changed) || strcmp(touch, "1") || !isfinite(y) || fabs(y) > 1) return ss_lift(s, SSCancelled, out);
    bool had = s->touching, landed = s->landed; double before = s->y; int n = 0;
    s->landed = false;
    if (began || !had) {
        n = ss_lift(s, SSCancelled, out);
        out[n++] = (ss_event){ .phase = SSBegan, .contact = ++s->contact, .fresh = !s->stale, .landed = landed, .second = had && fabs(y - before) > SS_SECOND };
    } else if (before != y) out[n++] = (ss_event){ .phase = SSMoved, .contact = s->contact, .delta = before - y };
    s->touching = true; s->y = y; s->timed = timed; s->time = ticks; return n;
}

// ---------------- only a swipe that is meant gets through ----------------
#define SS_PATH 96
typedef struct { double need, zone, at, anchorAt, anchorTime; bool open, anchored; int n; struct { double time, at; } path[SS_PATH]; } ss_gate;
static inline ss_gate ss_gate_make(double zone) { ss_gate g; memset(&g, 0, sizeof g); g.need = g.zone = zone; return g; }
static inline void ss_gate_drop(ss_gate *g) { memmove(g->path, g->path + 1, sizeof g->path[0] * (size_t)--g->n); }
static inline double ss_gate_pass(ss_gate *g, double by, double now) {       // the movement -> what of it counts
    double before = g->at; bool rested = g->anchored && now - g->anchorTime > SS_REST;
    g->at += by;
    if (!g->anchored || fabs(g->at - g->anchorAt) >= SS_STILL) { g->anchored = true; g->anchorAt = g->at; g->anchorTime = now; }
    if (g->open && rested) { g->open = false; g->need = g->zone / 2; g->n = 0; }
    if (g->open) return by;
    if (!g->n) { g->path[0].time = now; g->path[0].at = before; g->n = 1; }
    while (g->n > 1 && (now - g->path[0].time > SS_SWIPE_TIME || g->n == SS_PATH)) ss_gate_drop(g);
    if (now - g->path[0].time > SS_SWIPE_TIME) { g->path[0].time = now; g->path[0].at = before; }
    double net = g->at - g->path[0].at;
    g->path[g->n].time = now; g->path[g->n++].at = g->at;
    if (fabs(net) < g->need) return 0;
    g->open = true; g->anchorAt = g->at; g->anchorTime = now;
    return net - ss_sign(net) * g->need;     // it starts from where it got through, without a jump
}

// ---------------- presses ----------------
typedef enum { SSNone, SSPause, SSLike, SSReverse, SSToggle, SSSave } ss_action;
typedef struct { int count; double deadline, pressedAt, distance; bool down, armed, adjusting; } ss_clicks;
static inline ss_action ss_clicks_commit(ss_clicks *c) { int n = c->count; c->count = 0; return n == 1 ? SSPause : n == 2 ? SSLike : SSNone; }
static inline ss_action ss_clicks_begin(ss_clicks *c, double now) {
    if (c->down) return SSNone;
    ss_action due = now >= c->deadline ? ss_clicks_commit(c) : SSNone; c->down = true; c->pressedAt = now; return due;
}
static inline bool ss_clicks_drag(ss_clicks *c, double by, double now) {       // true: the sensitivity is being changed, by c->distance
    if (!c->down || c->count != 1 || now - c->pressedAt < SS_ADJUST_HOLD) return false;
    if (!c->armed) { c->armed = true; return false; }      // the first one may hold motion from before
    c->distance += by; if (fabs(c->distance) >= SS_ADJUST_DRAG) c->adjusting = true; return c->adjusting;
}
static inline ss_action ss_clicks_end(ss_clicks *c, double now, double *distance) {
    if (!c->down) return SSNone;
    double held = now - c->pressedAt; c->down = false;
    if (c->adjusting) { *distance = c->distance; memset(c, 0, sizeof *c); return SSSave; }
    c->armed = false; c->distance = 0;
    if (!c->count && held >= SS_REVERSE_HOLD) return SSReverse;
    if (++c->count == 3) { c->count = 0; return SSToggle; }
    c->deadline = now + SS_CLICK_GAP; return SSNone;
}

// ---------------- motion ----------------
#define SS_TRACK 48
typedef struct { int n; struct { double time, at; } p[SS_TRACK]; } ss_track;
static inline void ss_track_add(ss_track *t, double time, double at) {
    if (t->n == SS_TRACK) memmove(t->p, t->p + 1, sizeof t->p[0] * (size_t)--t->n);
    t->p[t->n].time = time; t->p[t->n++].at = at;
}
static inline double ss_track_speed(const ss_track *t, double now, double fling) {       // points per millisecond, as iOS counts it; 0 if the finger rested before it was lifted
    int first = 0; while (first < t->n && now - t->p[first].time > 0.1) first++;
    if (t->n - first < 2 || now - t->p[t->n - 1].time > 0.08) return 0;
    return ss_clamp((t->p[t->n - 1].at - t->p[first].at) / fmax(16, (t->p[t->n - 1].time - t->p[first].time) * 1000) * fling, -4, 4);
}
// The page goes on by itself. Decay: what is left gets smaller by the same factor each millisecond, which is how iOS slows a page
// down. Spring: critically damped, it starts with the speed of the finger and does not go past the video.
typedef struct { bool spring; double total, done, rate, x, c, w; } ss_motion;
static inline ss_motion ss_decay(double total, double rate) { return (ss_motion){ .total = total, .rate = rate }; }
static inline ss_motion ss_spring(double from, double to, double speed) {
    double x = from - to, w = 2 * M_PI / (SS_SPRING * 1000), v = ss_sign(speed) == -ss_sign(x) ? ss_clamp(speed, -fabs(x) * w, fabs(x) * w) : 0;
    return (ss_motion){ .spring = true, .total = -x, .x = x, .w = w, .c = v + w * x };
}
static inline double ss_step(ss_motion *m, double ms, bool *over) {       // how far the page goes now
    double done = m->spring ? (m->x + m->c * ms) * exp(-m->w * ms) - m->x : m->total * (1 - pow(m->rate, ms));
    *over = fabs(m->total - done) < 0.5 || (m->spring && ms > 1500); if (*over) done = m->total;
    double by = done - m->done; m->done = done; return by;
}
static inline double ss_speed(const ss_motion *m, double ms) { return m->spring ? (m->c - m->w * (m->x + m->c * ms)) * exp(-m->w * ms) : 0; }

// ---------------- posts ----------------
// Whole pages in a feed: the next post goes to the middle of what the bars leave free. A post is a block of parts (its header, photo,
// buttons, text), in order, all parts of a block together.
#define SS_PARTS 256
#define SS_POST 0.4             // a block of at least this many visible heights is a post, a smaller one is something between posts
#define SS_HERE 0.08            // a post this close to its place is the one that is there now
typedef struct { double from, to; long block; } ss_part;
// at: where the page is. top: where its visible part begins, from there. all: how high that is. false: there is no post to go to without
// missing something on the way, so it takes an ordinary page.
static inline bool ss_post(const ss_part *p, int n, double at, double top, double all, double way, double *to) {
    bool found = false; if (!(all > 0) || !way) return false;
    for (int first = 0, next; first < n; first = next) {
        int low = first, high, big = first; double end = p[first].to; for (next = first + 1; next < n && p[next].block == p[first].block; next++) { end = fmax(end, p[next].to); if (p[next].to - p[next].from > p[big].to - p[big].from) big = next; }
        if (end - p[first].from < all * SS_POST) continue;
        for (int i = first; i < next; i++) if (p[i].to - p[i].from >= all * 0.25) { big = i; break; }       // the photo: comments below it can be longer
        high = next - 1; while (p[high].to - p[low].from > all && (high > big || low < big)) { if (high > big) high--; else low++; }       // too high: without the comments and the text, then without the header
        double from = p[low].from, size = p[high].to - from, rest = size - all; int steps = rest > 0 ? (int)ceil(rest / (all * 0.9)) : 0;
        for (int i = 0; i <= steps; i++) {      // still too high: its beginning, then on to its end
            double stop = steps ? from + rest * i / steps - top : from + size / 2 - top - all / 2;
            if ((stop - at) * way > all * SS_HERE && (!found || (stop - *to) * way < 0)) { found = true; *to = stop; }
        }
    }
    if (!found) return false;
    double low = way > 0 ? at + top + all : *to + top + all, high = way > 0 ? *to + top : at + top, between = 0; if (high - low > all * 0.5) return false;
    for (int first = 0, next; first < n; first = next) {
        double end = p[first].to; for (next = first + 1; next < n && p[next].block == p[first].block; next++) end = fmax(end, p[next].to);
        if (end - p[first].from < all * SS_POST) between += fmax(0, fmin(high, end) - fmax(low, p[first].from));
    }
    return between <= all * 0.15;
}
