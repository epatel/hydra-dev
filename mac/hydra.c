// Razer Hydra reader for macOS. Talks to the base station through IOKit HID.
// No kernel extension, Razer software or Sixense SDK needed.
//
// Protocol facts from VRPN's vrpn_Tracker_RazerHydra.C (Rylie Pavlik, BSL-1.0).
//
//   build/hydra             live view
//   build/hydra --json      one JSON object per controller per report, on stdout
//   build/hydra --raw       skip calibration and the mirror fix (also with --json)
#include <IOKit/hid/IOHIDManager.h>
#include <math.h>
#include <signal.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "hydra_usb.h" // report layout and calibration constants, generated from api/

enum { MAX_IFACES = 16 };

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

static Pad decode(const uint8_t *p) {
    HydraBlock b = hydra_read_block(p);
    Pad o = {.hand = "", .buttons = b.buttons, .trigger = b.trigger * HYDRA_TRIGGER_SCALE};
    // The device uses x right, y toward you, z down. Turn that into x right,
    // y away, z up, for the position here and the rotation below.
    for (int i = 0; i < 3; i++) o.pos[i] = b.pos[i] * HYDRA_POS_SCALE * (i ? -1 : 1);
    double n = 0;
    for (int i = 0; i < 4; i++) {
        o.quat[i] = b.quat[i] * HYDRA_QUAT_SCALE * (i >= 2 ? -1 : 1);
        n += o.quat[i] * o.quat[i];
    }
    n = sqrt(n);
    if (n > 0) for (int i = 0; i < 4; i++) o.quat[i] /= n;
    for (int i = 0; i < 2; i++) o.stick[i] = b.stick[i] * HYDRA_STICK_SCALE;
    return o;
}

static double dist(const double *a, const double *b) {
    return sqrt((a[0]-b[0])*(a[0]-b[0]) + (a[1]-b[1])*(a[1]-b[1]) + (a[2]-b[2])*(a[2]-b[2]));
}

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
    size_t used = 0;
    out[0] = 0;
    for (size_t i = 0; i < sizeof HYDRA_BUTTONS / sizeof *HYDRA_BUTTONS; i++)
        if (b & HYDRA_BUTTONS[i].bit)
            used += snprintf(out + used, cap - used, "%s%s%s%s", used ? sep : "", quote, HYDRA_BUTTONS[i].name, quote);
}

static void print_pad(uint32_t loc, int side, const Pad *p) {
    char b[128];
    if (json) {
        button_names(p->buttons, b, sizeof b, ",", "\"");
        printf("{\"v\":%d,\"base\":\"%08x\",\"sensor\":%d,\"pos\":[%.3f,%.3f,%.3f],\"quat\":[%.5f,%.5f,%.5f,%.5f],"
               "\"stick\":[%.3f,%.3f],\"trigger\":%.3f,\"calibrated\":%s,\"hand\":\"%s\",\"buttons\":[%s]}\n",
               CONTROLLER_VERSION, loc, side, p->pos[0], p->pos[1], p->pos[2], p->quat[0], p->quat[1], p->quat[2], p->quat[3],
               p->stick[0], p->stick[1], p->trigger, p->calibrated ? "true" : "false", p->hand ? p->hand : "", b);
    } else {
        button_names(p->buttons, b, sizeof b, " ", "");
        printf("%08x #%d pos %+.3f %+.3f %+.3f  quat %+.2f %+.2f %+.2f %+.2f  stick %+.2f %+.2f  trig %.2f  %s%s\033[K\n",
               loc, side, p->pos[0], p->pos[1], p->pos[2], p->quat[0], p->quat[1], p->quat[2], p->quat[3],
               p->stick[0], p->stick[1], p->trigger, p->calibrated ? "" : "[rest in the dents on the base] ", b);
    }
}

static IOReturn set_mode(Iface *f, uint8_t mode) {
    uint8_t r[HYDRA_COMMAND_LENGTH];
    hydra_mode_command(r, mode);
    return IOHIDDeviceSetReport(f->dev, kIOHIDReportTypeFeature, 0, r, sizeof r);
}

static void on_report(void *ctx, IOReturn res, void *sender, IOHIDReportType type,
                      uint32_t id, uint8_t *data, CFIndex len) {
    (void)sender; (void)type; (void)id;
    Iface *f = ctx;
    if (res != kIOReturnSuccess || len != HYDRA_REPORT_LENGTH) return;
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
        Pad p = decode(data + HYDRA_BLOCK_OFFSETS[s]);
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
        if (f->attempts++ == 0 && f->feature_size < HYDRA_COMMAND_LENGTH) continue;
        IOReturn r = set_mode(f, HYDRA_MODE_MOTION);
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

int main(int argc, char **argv) {
    for (int i = 1; i < argc; i++) {
        if (!strcmp(argv[i], "--json")) json = true;
        else if (!strcmp(argv[i], "--raw")) raw = true;
        else { fprintf(stderr, "usage: %s [--json] [--raw]\n", argv[0]); return 2; }
    }
    signal(SIGINT, on_signal);
    signal(SIGTERM, on_signal);

    IOHIDManagerRef m = IOHIDManagerCreate(kCFAllocatorDefault, kIOHIDOptionsTypeNone);
    int vid = HYDRA_VENDOR_ID, pid = HYDRA_PRODUCT_ID;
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
        if (ifaces[i] && ifaces[i]->switched) set_mode(ifaces[i], HYDRA_MODE_GAMEPAD);
    fprintf(stderr, "\nBye.\n");
    return 0;
}
