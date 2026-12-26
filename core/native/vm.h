#pragma once
#ifdef __cplusplus
extern "C" {
#endif
struct ac_vm;
struct ac_vm *vm_open(double radius, double slope);
const char *vm_layout(struct ac_vm *vm);
const char *vm_tick(struct ac_vm *vm, const char *json);
void vm_close(struct ac_vm *vm);
#ifdef __cplusplus
}
#endif
