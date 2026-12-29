// Runs raw 52-byte reports from stdin through hydra.c's decoder and tracker.
#define main hydra_main
#include "../mac/hydra.c"
#undef main

int main(void) {
    Track t[2] = {0};
    uint8_t r[REPORT_LEN];
    json = true;
    while (fread(r, 1, sizeof r, stdin) == sizeof r)
        for (int s = 0; s < 2; s++) {
            Pad p = decode(r + 8 + 22 * s);
            track(&t[s], s, &p);
            print_pad(0, s, &p);
        }
    return 0;
}
