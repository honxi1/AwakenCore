#include <string.h>
#include <stdlib.h>
#include "quickjs.h"
#include "vm.h"

static const uint8_t motion[] = {
#include "motion.inc"
};

struct ac_vm {
    JSRuntime *rt;
    JSContext *ctx;
    JSValue advance;
    const char *layout, *frame;
};

void vm_close(struct ac_vm *vm) {
    if (!vm) return;
    if (vm->ctx) {
        JS_FreeCString(vm->ctx, vm->layout);
        JS_FreeCString(vm->ctx, vm->frame);
        JS_FreeValue(vm->ctx, vm->advance);
        JS_FreeContext(vm->ctx);
    }
    if (vm->rt) JS_FreeRuntime(vm->rt);
    free(vm);
}

struct ac_vm *vm_open(double radius, double slope) {
    struct ac_vm *vm = calloc(1, sizeof *vm);
    if (!vm) return NULL;
    vm->advance = JS_UNDEFINED;
    vm->rt = JS_NewRuntime();
    if (!vm->rt) goto fail;
    JS_SetMemoryLimit(vm->rt, 64*1024*1024);
    JS_SetMaxStackSize(vm->rt, 512*1024);
    JSContext *ctx = vm->ctx = JS_NewContext(vm->rt);
    if (!ctx) goto fail;
    // Only read bytecode compiled into this image by the exact same engine.
    JSValue program = JS_ReadObject(ctx, motion, sizeof motion, JS_READ_OBJ_BYTECODE);
    if (JS_IsException(program)) goto fail;
    JSValue evaluated = JS_EvalFunction(ctx, program);
    if (JS_IsException(evaluated)) goto fail;
    JS_FreeValue(ctx, evaluated);
    JSValue global = JS_GetGlobalObject(ctx);
    JSValue boot = JS_GetPropertyStr(ctx, global, "boot");
    vm->advance = JS_GetPropertyStr(ctx, global, "advance");
    JS_FreeValue(ctx,global);
    JSValue options[2] = {JS_NewFloat64(ctx, radius), JS_NewFloat64(ctx, slope)};
    JSValue layout = JS_Call(ctx, boot, JS_UNDEFINED, 2, options);
    JS_FreeValue(ctx,boot);
    if (JS_IsException(layout)) goto fail;
    vm->layout = JS_ToCString(ctx, layout);
    JS_FreeValue(ctx,layout);
    if (!vm->layout || !JS_IsFunction(ctx,vm->advance)) goto fail;
    return vm;
fail:
    vm_close(vm);
    return NULL;
}

const char *vm_layout(struct ac_vm *vm) { return vm->layout; }

const char *vm_tick(struct ac_vm *vm, const char *json) {
    JSContext *ctx = vm->ctx;
    JS_UpdateStackTop(vm->rt);
    JS_FreeCString(ctx,vm->frame);
    vm->frame = NULL;
    JSValue input = JS_ParseJSON(ctx,json,strlen(json),"frame");
    if (JS_IsException(input)) return NULL;
    JSValue result = JS_Call(ctx,vm->advance,JS_UNDEFINED,1,&input);
    JS_FreeValue(ctx,input);
    if (JS_IsException(result)) return NULL;
    vm->frame = JS_ToCString(ctx,result);
    JS_FreeValue(ctx,result);
    return vm->frame;
}
