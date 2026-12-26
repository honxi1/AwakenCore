// SPDX-FileCopyrightText: 2026 honxi1
// SPDX-License-Identifier: MIT

// Compile against the public header and import library in the unpacked SDK.
#include "awaken_performance.h"
#include <stdio.h>
int main(int argc, char **argv) {
    if (argc != 2) return 1;
    FILE *file = fopen(argv[1], "rb");
    if (!file) return 1;
    static char frame[AP_MAX_BYTES + 1];
    size_t size = fread(frame, 1, sizeof(frame), file);
    int bad = ferror(file);
    fclose(file);
    if (bad || !size || size > AP_MAX_BYTES) return 1;
    AP_Handle *actor = ap_create(AP_ABI);
    if (!actor) return 1;
    const char *out = NULL;
    uint32_t n = 0;
    int rc = ap_step(actor, frame, (uint32_t)size, &out, &n);
    if (rc == AP_OK) {
        fwrite(out, 1, n, stdout);
        putchar('\n');
    }
    ap_destroy(actor);
    return rc == AP_OK ? 0 : 1;
}
