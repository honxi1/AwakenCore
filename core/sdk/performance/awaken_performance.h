// SPDX-FileCopyrightText: 2026 honxi1
// SPDX-License-Identifier: MIT

#ifndef AWAKEN_PERFORMANCE_H
#define AWAKEN_PERFORMANCE_H
#include <stdint.h>

#ifdef AP_BUILD
# define AP_API __declspec(dllexport)
#else
# define AP_API __declspec(dllimport)
#endif

#ifdef __cplusplus
extern "C" {
#endif

#define AP_ABI 1u
#define AP_SDK_VERSION "0.3.0-dev.15"
#define AP_MAX_BYTES 65536u
#define AP_MAX_REPLY_BYTES 1048576u

typedef struct AP_Handle AP_Handle;
enum AP_Result { AP_OK = 0, AP_ARGUMENT = -1, AP_RUNTIME = -2 };

/* Create a separate, serialized performance instance for each actor. */
AP_API AP_Handle *ap_create(uint32_t abi);
/* Input is one UTF-8 JSON object. No terminating NUL required.
 * Copy *out before another call on this handle. Never free the reply.
 * AP_OK reports transport success. Check the reply for protocol errors.
 * On AP_RUNTIME destroy the handle and create a new instance. */
AP_API int32_t ap_step(AP_Handle *handle, const char *utf8, uint32_t bytes,
                       const char **out, uint32_t *out_bytes);
AP_API void ap_destroy(AP_Handle *handle);

#ifdef __cplusplus
}
#endif
#endif
