// Runs raw 52-byte reports from stdin through hydra.c's decoder and tracker.
//   --raw      decode only, no tracking
//   --command  print the command that starts motion data, in hex
#define main hydra_main
#include "../mac/hydra.c"
#undef main

int main(int argc, char **argv) {
    raw = argc > 1 && !strcmp(argv[1], "--raw");
    if (argc > 1 && !strcmp(argv[1], "--command")) {
        uint8_t c[HYDRA_COMMAND_LENGTH];
        hydra_mode_command(c, HYDRA_MODE_MOTION);
        for (size_t i = 0; i < sizeof c; i++) printf("%02x", c[i]);
        return 0;
    }
    Track t[2] = {0};
    uint8_t r[HYDRA_REPORT_LENGTH];
    json = true;
    while (fread(r, 1, sizeof r, stdin) == sizeof r)
        for (int s = 0; s < 2; s++) {
            Pad p = decode(r + HYDRA_BLOCK_OFFSETS[s]);
            if (!raw) track(&t[s], s, &p);
            print_pad(0, s, &p);
        }
    return 0;
}
