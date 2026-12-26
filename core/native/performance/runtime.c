#define AP_BUILD
#include "awaken_performance.h"
#include <stdlib.h>
#include <string.h>
#include <windows.h>
#include "quickjs.h"

static const uint8_t program[] = {
#include "motion.inc"
};

struct AP_Handle {
    JSRuntime *rt;
    JSContext *ctx;
    JSValue advance;
    const char *reply;
    int failed;
};

void ap_destroy(AP_Handle *h) {
    if (!h) return;
    if (h->ctx) {
        JS_UpdateStackTop(h->rt);
        JS_FreeCString(h->ctx, h->reply);
        JS_FreeValue(h->ctx, h->advance);
        JS_FreeContext(h->ctx);
    }
    if (h->rt) JS_FreeRuntime(h->rt);
    free(h);
}

AP_Handle *ap_create(uint32_t abi) {
    if (abi != AP_ABI) return NULL;
    AP_Handle *h = calloc(1, sizeof(*h));
    if (!h) return NULL;
    h->advance = JS_UNDEFINED;
    h->rt = JS_NewRuntime();
    if (!h->rt) goto fail;
    JS_SetMemoryLimit(h->rt, 64 * 1024 * 1024);
    JS_SetMaxStackSize(h->rt, 512 * 1024);
    JSContext *ctx = h->ctx = JS_NewContext(h->rt);
    if (!ctx) goto fail;
    // Never read bytecode from the caller or the filesystem.
    JSValue code = JS_ReadObject(ctx, program, sizeof(program), JS_READ_OBJ_BYTECODE);
    if (JS_IsException(code)) goto fail;
    JSValue result = JS_EvalFunction(ctx, code);
    if (JS_IsException(result)) goto fail;
    JS_FreeValue(ctx, result);
    JSValue global = JS_GetGlobalObject(ctx);
    h->advance = JS_GetPropertyStr(ctx, global, "advance");
    JS_FreeValue(ctx, global);
    if (!JS_IsFunction(ctx, h->advance)) goto fail;
    return h;
fail:
    ap_destroy(h);
    return NULL;
}

int32_t ap_step(AP_Handle *h, const char *utf8, uint32_t bytes,
                const char **out, uint32_t *out_bytes) {
    if (out) *out = NULL;
    if (out_bytes) *out_bytes = 0;
    if (!h || !out || !out_bytes || !utf8 || !bytes || bytes > AP_MAX_BYTES)
        return AP_ARGUMENT;
    if (h->failed) return AP_RUNTIME;
    if (memchr(utf8, 0, bytes) ||
        !MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, utf8, (int)bytes, NULL, 0))
        return AP_ARGUMENT;

    JSContext *ctx = h->ctx;
    JS_UpdateStackTop(h->rt);
    // JS_ParseJSON needs a sentinel even with an explicit byte length.
    char *copy = malloc((size_t)bytes + 1);
    if (!copy) goto fail;
    memcpy(copy, utf8, bytes);
    copy[bytes] = 0;
    JSValue input = JS_ParseJSON(ctx, copy, bytes, "frame");
    free(copy);
    if (JS_IsException(input)) {
        JS_FreeValue(ctx, JS_GetException(ctx));
        return AP_ARGUMENT;
    }
    if (!JS_IsObject(input) || JS_IsArray(input)) {
        JS_FreeValue(ctx, input);
        return AP_ARGUMENT;
    }
    JS_FreeCString(ctx, h->reply);
    h->reply = NULL;
    JSValue result = JS_Call(ctx, h->advance, JS_UNDEFINED, 1, &input);
    JS_FreeValue(ctx, input);
    if (JS_IsException(result)) goto fail;
    size_t len = 0;
    h->reply = JS_ToCStringLen(ctx, &len, result);
    JS_FreeValue(ctx, result);
    if (!h->reply || len < 2 || len > AP_MAX_REPLY_BYTES || h->reply[0] != '{')
        goto fail;
    *out = h->reply;
    *out_bytes = (uint32_t)len;
    return AP_OK;
fail:
    // A runtime exception may have changed private state. Fail closed.
    h->failed = 1;
    return AP_RUNTIME;
}
