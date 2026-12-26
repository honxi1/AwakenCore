// High-level JSON scene ABI. The only runtime dependency is the private VM.
// Camera capture, actor state and gesture recognition belong to runtime.cpp.
#define AWAKEN_BUILD
#include "awaken.h"
#include "handle.h"
#include "vm.h"
#include <nlohmann/json.hpp>
#include <memory>
#include <string>
#include <string_view>

using json = nlohmann::json;

struct AC_Scene {
    static constexpr auto kind = HandleKind::scene;
    const HandleKind tag = kind;
    std::unique_ptr<ac_vm, decltype(&vm_close)> vm{nullptr,vm_close};
};

AC_Scene* ac_scene_create(uint32_t abi) {
    if(abi!=AC_ABI) return nullptr;
    try {
        auto scene=std::make_unique<AC_Scene>();
        scene->vm.reset(vm_open(1.5,.125));
        return scene->vm ? scene.release() : nullptr;
    } catch(...) { return nullptr; }
}

void ac_scene_destroy(AC_Scene* scene) { if(validHandle(scene)) delete scene; }

namespace {
// Validate exactly one complete object before preserving its original JSON
// inside the studio envelope. No fields can escape into the actor protocol.
bool sceneObject(std::string_view input) {
    const auto first=input.find_first_not_of(" \t");
    if(first==input.npos || input[first]!='{' || input.find_first_of("\r\n\0",0,3)!=input.npos)
        return false;
    return json::accept(input.begin(),input.end());
}
}

int32_t ac_scene_step(AC_Scene* scene,const char* utf8,uint32_t bytes,
                      const char** response,uint32_t* response_bytes) {
    if(response) *response=nullptr;
    if(response_bytes) *response_bytes=0;
    if(!validHandle(scene) || !response || !response_bytes || !utf8 || !bytes || bytes>AC_SCENE_MAX_BYTES)
        return AC_ARGUMENT;
    if(!scene->vm) return AC_RUNTIME;
    try {
        if(!sceneObject({utf8,bytes})) return AC_ARGUMENT;
        std::string envelope;
        envelope.reserve(size_t(bytes)+11);
        envelope.append("{\"studio\":").append(utf8,bytes).push_back('}');
        const char* result=vm_tick(scene->vm.get(),envelope.c_str());
        if(result) {
            const std::string_view reply(result);
            if(reply.size()<=AC_SCENE_MAX_REPLY_BYTES && sceneObject(reply)) {
                *response=result;
                *response_bytes=static_cast<uint32_t>(reply.size());
                return AC_OK;
            }
        }
    } catch(...) {
        // Never propagate exceptions, source text or user input over the ABI.
    }
    scene->vm.reset();
    return AC_RUNTIME;
}
