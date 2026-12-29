// Razer Hydra reader for macOS. Talks to the base station through IOKit HID.
// No kernel extension, Razer software or Sixense SDK needed.
//
// Protocol facts from VRPN's vrpn_Tracker_RazerHydra.C (Rylie Pavlik, BSL-1.0).
//
//   build/hydra             live view
//   build/hydra --json      one JSON object per controller per report, on stdout
//   build/hydra --raw       skip calibration and the mirror fix (also with --json)
//   build/hydra --selftest  check the decoder, no hardware needed
#include <IOKit/hid/IOHIDManager.h>
#include <math.h>
#include <signal.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

enum { VID = 0x1532, PID = 0x0300, REPORT_LEN = 52, FEATURE_LEN = 90, MAX_IFACES = 16 };

typedef struct {
    double pos[3];   // metres from the base; x right, y away from you, z up once calibrated
    double quat[4];  // w x y z
    uint8_t buttons;
    double stick[2]; // -1..1
    double trigger;  // 0..1
    bool calibrated;
    const char *hand; // side of the base it was docked on, "" until calibrated
} Pad;

// The field looks the same at p and -p, so the base reports a position that may
// be mirrored through its centre. Resting on the base gives a known starting
// side; after that we follow whichever of p and -p is closer to the last one.
typedef struct {
    bool calibrated;
    int still;             // consecutive reports resting near the base
    double anchor[3];      // docked-side position where the rest began
    double last[3];        // last corrected position
    double mirror;
    const char *hand;
} Track;

typedef struct {
    IOHIDDeviceRef dev;
    uint32_t location; // the same for both interfaces of one base station
    int feature_size;
    bool streaming;    // has delivered motion reports
    bool switched;     // we sent the mode change
    int attempts;
    Track track[2];
    uint8_t buf[256];
} Iface;

static Iface *ifaces[MAX_IFACES];
static bool json, raw;

static int16_t le16(const uint8_t *p) { return (int16_t)(p[0] | p[1] << 8); }

static Pad decode(const uint8_t *p) {
    Pad o = {.hand = ""};
    // The device uses x right, y toward you, z down. Turn that into x right,
    // y away, z up, for the position here and the rotation below.
    for (int i = 0; i < 3; i++) o.pos[i] = le16(p + 2 * i) * (i ? -0.001 : 0.001);
    double n = 0;
    for (int i = 0; i < 4; i++) {
        o.quat[i] = le16(p + 6 + 2 * i) / 32768.0 * (i >= 2 ? -1 : 1);
        n += o.quat[i] * o.quat[i];
    }
    n = sqrt(n);
    if (n > 0) for (int i = 0; i < 4; i++) o.quat[i] /= n;
    o.buttons = p[14];
    o.stick[0] = le16(p + 15) / 32768.0;
    o.stick[1] = le16(p + 17) / 32768.0;
    o.trigger = p[19] / 255.0;
    return o;
}

static double dist(const double *a, const double *b) {
    return sqrt((a[0]-b[0])*(a[0]-b[0]) + (a[1]-b[1])*(a[1]-b[1]) + (a[2]-b[2])*(a[2]-b[2]));
}

enum { DOCK_REPORTS = 100 }; // about half a second
// Where a controller sits in its dent on the base: 4 cm to either side, in
// front of and below the centre. Measured on a real base.
static const double DOCK[3] = {0.043, -0.060, -0.057}, DOCK_RADIUS = 0.07, DOCK_JITTER = 0.005;
// What either sensor reports when its controller is level and points away. Seated
// in the dents the two mirror each other, so the angle halfway between them has no
// roll or yaw. Its nose-up pitch, about 24.5 degrees, is estimated from aiming.
static const double LEVEL[4] = {-0.1026134, 0.9940394, -0.0250824, 0.0269618};

static void track(Track *t, int side, Pad *p) {
    p->hand = "";
    // Of p and -p, only the one in front of and below the centre can be docked.
    double m = p->pos[1] + p->pos[2] > 0 ? -1 : 1;
    double d[3] = {p->pos[0] * m, p->pos[1] * m, p->pos[2] * m};
    double folded[3] = {fabs(d[0]), d[1], d[2]};
    // Require it to rest there, so a hand passing the base does not recalibrate.
    if (dist(folded, DOCK) >= DOCK_RADIUS) t->still = 0;
    else if (t->still == 0 || dist(d, t->anchor) > DOCK_JITTER) {
        memcpy(t->anchor, d, sizeof t->anchor);
        t->still = 1;
    } else if (t->still < DOCK_REPORTS && ++t->still == DOCK_REPORTS) {
        t->mirror = m;
        t->hand = d[0] > 0 ? "right" : "left";
        memcpy(t->last, d, sizeof t->last);
        if (!t->calibrated) fprintf(stderr, "Controller %d calibrated, %s hand.\n", side, t->hand);
        t->calibrated = true;
    }
    p->calibrated = t->calibrated;
    if (!t->calibrated) return;
    p->hand = t->hand;

    double neg[3];
    for (int i = 0; i < 3; i++) { p->pos[i] *= t->mirror; neg[i] = -p->pos[i]; }
    if (dist(neg, t->last) < dist(p->pos, t->last)) {
        memcpy(p->pos, neg, sizeof neg);
        t->mirror = -t->mirror;
    }
    memcpy(t->last, p->pos, sizeof t->last);

    const double *a = p->quat, b[4] = {LEVEL[0], -LEVEL[1], -LEVEL[2], -LEVEL[3]};
    double q[4] = {a[0]*b[0] - a[1]*b[1] - a[2]*b[2] - a[3]*b[3],
                   a[0]*b[1] + a[1]*b[0] + a[2]*b[3] - a[3]*b[2],
                   a[0]*b[2] - a[1]*b[3] + a[2]*b[0] + a[3]*b[1],
                   a[0]*b[3] + a[1]*b[2] - a[2]*b[1] + a[3]*b[0]};
    memcpy(p->quat, q, sizeof q);
}

static void button_names(uint8_t b, char *out, size_t cap, const char *sep, const char *quote) {
    static const struct { uint8_t bit; const char *name; } B[] = {
        {0x01, "bumper"}, {0x04, "1"}, {0x08, "2"}, {0x02, "3"},
        {0x10, "4"}, {0x20, "middle"}, {0x40, "stick"}};
    size_t used = 0;
    out[0] = 0;
    for (size_t i = 0; i < sizeof B / sizeof *B; i++)
        if (b & B[i].bit)
            used += snprintf(out + used, cap - used, "%s%s%s%s", used ? sep : "", quote, B[i].name, quote);
}

static void print_pad(uint32_t loc, int side, const Pad *p) {
    char b[128];
    if (json) {
        button_names(p->buttons, b, sizeof b, ",", "\"");
        printf("{\"base\":\"%08x\",\"sensor\":%d,\"pos\":[%.3f,%.3f,%.3f],\"quat\":[%.5f,%.5f,%.5f,%.5f],"
               "\"stick\":[%.3f,%.3f],\"trigger\":%.3f,\"calibrated\":%s,\"hand\":\"%s\",\"buttons\":[%s]}\n",
               loc, side, p->pos[0], p->pos[1], p->pos[2], p->quat[0], p->quat[1], p->quat[2], p->quat[3],
               p->stick[0], p->stick[1], p->trigger, p->calibrated ? "true" : "false", p->hand ? p->hand : "", b);
    } else {
        button_names(p->buttons, b, sizeof b, " ", "");
        printf("%08x #%d pos %+.3f %+.3f %+.3f  quat %+.2f %+.2f %+.2f %+.2f  stick %+.2f %+.2f  trig %.2f  %s%s\033[K\n",
               loc, side, p->pos[0], p->pos[1], p->pos[2], p->quat[0], p->quat[1], p->quat[2], p->quat[3],
               p->stick[0], p->stick[1], p->trigger, p->calibrated ? "" : "[rest in the dents on the base] ", b);
    }
}

static IOReturn set_mode(Iface *f, uint8_t mode) { // 3 = motion streaming, 0 = gamepad
    uint8_t r[FEATURE_LEN] = {0};
    r[5] = 0x01;
    r[7] = 0x04;
    r[8] = mode;
    r[88] = r[5] ^ r[7] ^ r[8]; // checksum
    return IOHIDDeviceSetReport(f->dev, kIOHIDReportTypeFeature, 0, r, sizeof r);
}

static void on_report(void *ctx, IOReturn res, void *sender, IOHIDReportType type,
                      uint32_t id, uint8_t *data, CFIndex len) {
    (void)sender; (void)type; (void)id;
    Iface *f = ctx;
    if (res != kIOReturnSuccess || len != REPORT_LEN) return;
    if (!f->streaming) {
        f->streaming = true;
        fprintf(stderr, "Base %08x is streaming motion data.\n", f->location);
        if (!json) printf("\033[2J");
    }
    if (!json) { // one two-line block per base station
        int row = 0;
        for (int i = 0; i < MAX_IFACES && ifaces[i] != f; i++)
            if (ifaces[i] && ifaces[i]->streaming) row++;
        printf("\033[%d;1H", 1 + row * 3);
    }
    for (int s = 0; s < 2; s++) {
        Pad p = decode(data + 8 + 22 * s);
        if (!raw) track(&f->track[s], s, &p);
        print_pad(f->location, s, &p);
    }
    fflush(stdout);
}

static bool base_streaming(uint32_t loc) {
    for (int i = 0; i < MAX_IFACES; i++)
        if (ifaces[i] && ifaces[i]->location == loc && ifaces[i]->streaming) return true;
    return false;
}

static void wake(CFRunLoopTimerRef t, void *ctx) {
    (void)t; (void)ctx;
    for (int i = 0; i < MAX_IFACES; i++) {
        Iface *f = ifaces[i];
        if (!f || base_streaming(f->location)) continue;
        // The control interface should be the one with a 90-byte feature report.
        // Try it alone first, then try every interface.
        if (f->attempts++ == 0 && f->feature_size < FEATURE_LEN) continue;
        IOReturn r = set_mode(f, 3);
        if (r == kIOReturnSuccess) f->switched = true;
        fprintf(stderr, "Base %08x: motion mode request, attempt %d: %s (0x%08x)\n",
                f->location, f->attempts, r ? "failed" : "sent", r);
    }
}

static int int_prop(IOHIDDeviceRef d, CFStringRef key) {
    int v = 0;
    CFTypeRef n = IOHIDDeviceGetProperty(d, key);
    if (n && CFGetTypeID(n) == CFNumberGetTypeID()) CFNumberGetValue(n, kCFNumberIntType, &v);
    return v;
}

static void on_attach(void *ctx, IOReturn res, void *sender, IOHIDDeviceRef dev) {
    (void)ctx; (void)res; (void)sender;
    int slot = 0;
    while (slot < MAX_IFACES && ifaces[slot]) slot++;
    if (slot == MAX_IFACES) return;
    IOReturn r = IOHIDDeviceOpen(dev, kIOHIDOptionsTypeNone);
    uint32_t loc = (uint32_t)int_prop(dev, CFSTR(kIOHIDLocationIDKey));
    int feat = int_prop(dev, CFSTR(kIOHIDMaxFeatureReportSizeKey));
    fprintf(stderr, "Found Hydra interface: base %08x usage %x/%x input %d feature %d open 0x%08x\n", loc,
            int_prop(dev, CFSTR(kIOHIDPrimaryUsagePageKey)), int_prop(dev, CFSTR(kIOHIDPrimaryUsageKey)),
            int_prop(dev, CFSTR(kIOHIDMaxInputReportSizeKey)), feat, r);
    if (r == kIOReturnNotPermitted)
        fprintf(stderr, "  macOS blocked it. Allow your terminal in System Settings > Privacy & Security > "
                        "Input Monitoring, then restart the terminal.\n");
    if (r != kIOReturnSuccess) return;
    Iface *f = calloc(1, sizeof *f);
    if (!f) { IOHIDDeviceClose(dev, kIOHIDOptionsTypeNone); return; }
    f->dev = dev;
    f->location = loc;
    f->feature_size = feat;
    ifaces[slot] = f;
    IOHIDDeviceRegisterInputReportCallback(dev, f->buf, sizeof f->buf, on_report, f);
}

static void on_detach(void *ctx, IOReturn res, void *sender, IOHIDDeviceRef dev) {
    (void)ctx; (void)res; (void)sender;
    for (int i = 0; i < MAX_IFACES; i++)
        if (ifaces[i] && ifaces[i]->dev == dev) {
            fprintf(stderr, "Base %08x unplugged.\n", ifaces[i]->location);
            IOHIDDeviceRegisterInputReportCallback(dev, ifaces[i]->buf, sizeof ifaces[i]->buf, NULL, NULL);
            free(ifaces[i]);
            ifaces[i] = NULL;
        }
}

static volatile sig_atomic_t quit;
static void on_signal(int s) { (void)s; quit = 1; }

static int selftest(void) {
    // x=100mm y=-200mm z=300mm in device axes, quat raw (0,0,16384,0), buttons bumper+4,
    // stick (half, -full), trigger full
    const uint8_t p[20] = {0x64, 0x00, 0x38, 0xff, 0x2c, 0x01, 0, 0, 0, 0, 0x00, 0x40, 0, 0,
                           0x11, 0x00, 0x40, 0x00, 0x80, 0xff};
    Pad o = decode(p);
    char b[128];
    button_names(o.buttons, b, sizeof b, " ", "");
    bool ok = fabs(o.pos[0] - .1) < 1e-9 && fabs(o.pos[1] - .2) < 1e-9 && fabs(o.pos[2] + .3) < 1e-9 &&
              fabs(o.quat[2] + 1) < 1e-9 && fabs(o.stick[0] - .5) < 1e-9 && fabs(o.stick[1] + 1) < 1e-9 &&
              fabs(o.trigger - 1) < 1e-9 && !strcmp(b, "bumper 4");
    puts(ok ? "decoder ok" : "decoder FAILED");

    // Rest on the base, then circle it. The fake device mirrors the position
    // at random moments and may start mirrored. Either sensor may be on either side.
    bool tok = true;
    srand(1);
    for (int side = 0; side < 2; side++)
        for (int start = 0; start < 4; start++) {
            Track t = {0};
            double m = start & 1 ? -1 : 1;
            const double c = start & 2 ? .043 : -.043;
            for (int i = 0; i < 4000; i++) {
                double a = i < 200 ? 0 : (i - 200) * 0.005, k = i < 200 ? 0 : fmin(1, (i - 200) / 400.0);
                double want[3] = {c + k * .5 * sin(a), -.06 - k * .5 * cos(a), -.057 + k * .3 * sin(2 * a)};
                if (i > 200 && rand() % 50 == 0) m = -m;
                Pad d = {.pos = {want[0] * m, want[1] * m, want[2] * m}};
                memcpy(d.quat, LEVEL, sizeof d.quat);
                track(&t, side, &d);
                if (i < 50 && d.calibrated) tok = false;
                if (i >= 200 && (!d.calibrated || dist(d.pos, want) > 1e-9 || fabs(d.quat[0] - 1) > 1e-6 ||
                                 strcmp(d.hand, c > 0 ? "right" : "left"))) tok = false;
            }
        }
    puts(tok ? "mirror fix ok" : "mirror fix FAILED");
    return !(ok && tok);
}

int main(int argc, char **argv) {
    for (int i = 1; i < argc; i++) {
        if (!strcmp(argv[i], "--selftest")) return selftest();
        else if (!strcmp(argv[i], "--json")) json = true;
        else if (!strcmp(argv[i], "--raw")) raw = true;
        else { fprintf(stderr, "usage: %s [--json] [--raw] | --selftest\n", argv[0]); return 2; }
    }
    signal(SIGINT, on_signal);
    signal(SIGTERM, on_signal);

    IOHIDManagerRef m = IOHIDManagerCreate(kCFAllocatorDefault, kIOHIDOptionsTypeNone);
    int vid = VID, pid = PID;
    CFMutableDictionaryRef q = CFDictionaryCreateMutable(NULL, 0, &kCFTypeDictionaryKeyCallBacks,
                                                         &kCFTypeDictionaryValueCallBacks);
    CFNumberRef v = CFNumberCreate(NULL, kCFNumberIntType, &vid), p = CFNumberCreate(NULL, kCFNumberIntType, &pid);
    CFDictionarySetValue(q, CFSTR(kIOHIDVendorIDKey), v);
    CFDictionarySetValue(q, CFSTR(kIOHIDProductIDKey), p);
    IOHIDManagerSetDeviceMatching(m, q);
    IOHIDManagerRegisterDeviceMatchingCallback(m, on_attach, NULL);
    IOHIDManagerRegisterDeviceRemovalCallback(m, on_detach, NULL);
    IOHIDManagerScheduleWithRunLoop(m, CFRunLoopGetCurrent(), kCFRunLoopDefaultMode);

    // Listen for 1 s in case it is already streaming, then ask every 5 s.
    CFRunLoopTimerRef t = CFRunLoopTimerCreate(NULL, CFAbsoluteTimeGetCurrent() + 1, 5, 0, 0, wake, NULL);
    CFRunLoopAddTimer(CFRunLoopGetCurrent(), t, kCFRunLoopDefaultMode);

    fprintf(stderr, "Looking for a Razer Hydra (1532:0300). Ctrl-C to quit.\n");
    while (!quit) CFRunLoopRunInMode(kCFRunLoopDefaultMode, 0.2, false);

    for (int i = 0; i < MAX_IFACES; i++)
        if (ifaces[i] && ifaces[i]->switched) set_mode(ifaces[i], 0);
    fprintf(stderr, "\nBye.\n");
    return 0;
}
