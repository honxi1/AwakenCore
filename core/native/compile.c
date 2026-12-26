// Host-only compiler. No bytecode or source loading API is exported in the DLL.
#include <stdio.h>
#include <stdlib.h>
#include "quickjs.h"

int main(void) {
    FILE *file = fopen("motion.js", "rb");
    if (!file || fseek(file, 0, SEEK_END)) return 1;
    long len = ftell(file);
    if (len <= 0 || len > 16000000) return 1;
    rewind(file);
    char *input = malloc(len+1);
    if (!input || fread(input, 1, len, file) != (size_t)len) return 1;
    fclose(file);
    input[len] = 0;
    JSRuntime *rt = JS_NewRuntime();
    if (!rt) return 1;
    JSContext *ctx = JS_NewContext(rt);
    if (!ctx) return 1;
    JSValue obj = JS_Eval(ctx, input, len, "motion", JS_EVAL_TYPE_GLOBAL|JS_EVAL_FLAG_COMPILE_ONLY);
    free(input);
    if (JS_IsException(obj)) {
        JSValue error = JS_GetException(ctx);
        fprintf(stderr, "Motion compile failed: %s\n", JS_ToCString(ctx,error));
        return 1;
    }
    size_t size = 0;
    uint8_t *data = JS_WriteObject(ctx, &size, obj,
        JS_WRITE_OBJ_BYTECODE|JS_WRITE_OBJ_STRIP_SOURCE|JS_WRITE_OBJ_STRIP_DEBUG);
    if (!data || !size) return 1;
    file = fopen("motion.inc", "wb");
    if (!file) return 1;
    for (size_t i=0; i<size; i++) fprintf(file, "0x%02x,%s",data[i],(i%24==23)?"\n":"");
    if (ferror(file) || fclose(file)) return 1;
    printf("Embedded motion bytecode: %zu bytes\n",size);
    js_free(ctx,data);
    JS_FreeValue(ctx,obj);
    JS_FreeContext(ctx);
    JS_FreeRuntime(rt);
    return 0;
}
