// Windowless UTF-8 NDJSON transport. All simulation code lives in the SDK DLL.
#include "awaken.h"
#include <windows.h>
#include <cstring>
#include <iterator>

namespace {
constexpr char ready[] =
    "{\"type\":\"ready\",\"v\":1,\"engine\":\"AwakenCore\",\"version\":\"" AC_SDK_VERSION "\"}\n";

// Use the executable directory even when the parent sets a different cwd.
// Load explicitly so a missing or incompatible DLL cannot trigger a UI prompt.
HMODULE loadEngine() {
    static wchar_t path[32768];
    constexpr wchar_t name[]=L"AwakenCore.dll";
    DWORD n=GetModuleFileNameW(nullptr,path,static_cast<DWORD>(std::size(path)));
    if(!n || n>=std::size(path)) return nullptr;
    while(n && path[n-1]!=L'\\' && path[n-1]!=L'/') --n;
    if(!n || n+std::size(name)>std::size(path)) return nullptr;
    std::memcpy(path+n,name,sizeof name);
    return LoadLibraryExW(path,nullptr,LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR|LOAD_LIBRARY_SEARCH_SYSTEM32);
}

// WriteFile is unbuffered at the application boundary. In particular there is
// no stdio buffer waiting for another request or for EOF to flush a reply.
bool writeAll(HANDLE out,const char* data,DWORD bytes) {
    while(bytes) {
        DWORD n=0;
        if(!WriteFile(out,data,bytes,&n,nullptr) || !n) return false;
        data+=n;
        bytes-=n;
    }
    return true;
}

int serve(HANDLE in,HANDLE out,AC_Scene* scene,decltype(&ac_scene_step) step) {
    if(!writeAll(out,ready,sizeof ready-1)) return 3;
    char block[4096];
    char line[AC_SCENE_MAX_BYTES+1];
    uint32_t len=0;
    for(;;) {
        DWORD count=0;
        if(!ReadFile(in,block,sizeof block,&count,nullptr)) {
            if(GetLastError()!=ERROR_BROKEN_PIPE) return 3;
            count=0;
        }
        if(!count) return len?4:0; // Reject a truncated final frame.
        for(DWORD i=0;i<count;++i) {
            const char c=block[i];
            if(c!='\n') {
                // Reserve one extra byte solely for CR in CRLF.
                if(len>=sizeof line || (len==AC_SCENE_MAX_BYTES && c!='\r')) return 4;
                line[len++]=c;
                continue;
            }
            if(len && line[len-1]=='\r') --len;
            const char* reply=nullptr;
            uint32_t bytes=0;
            const auto rc=step(scene,line,len,&reply,&bytes);
            if(rc==AC_ARGUMENT) return 4;
            if(rc!=AC_OK || !reply || !bytes || bytes>AC_SCENE_MAX_REPLY_BYTES) return 5;
            // A capture contains multiple poses. Stream its bytes directly
            // from DLL storage rather than reusing the smaller request buffer.
            if(!writeAll(out,reply,bytes) || !writeAll(out,"\n",1)) return 3;
            len=0;
        }
    }
}
} // namespace

int WINAPI wWinMain(HINSTANCE,HINSTANCE,PWSTR,int) {
    SetErrorMode(SEM_FAILCRITICALERRORS|SEM_NOGPFAULTERRORBOX|SEM_NOOPENFILEERRORBOX);
    HANDLE in=GetStdHandle(STD_INPUT_HANDLE), out=GetStdHandle(STD_OUTPUT_HANDLE);
    if(!in || !out || in==INVALID_HANDLE_VALUE || out==INVALID_HANDLE_VALUE) return 3;
    HMODULE dll=loadEngine();
    if(!dll) return 2;
    auto create=reinterpret_cast<decltype(&ac_scene_create)>(GetProcAddress(dll,"ac_scene_create"));
    auto step=reinterpret_cast<decltype(&ac_scene_step)>(GetProcAddress(dll,"ac_scene_step"));
    auto destroy=reinterpret_cast<decltype(&ac_scene_destroy)>(GetProcAddress(dll,"ac_scene_destroy"));
    int result=2;
    if(create && step && destroy) {
        if(auto* scene=create(AC_ABI)) {
            result=serve(in,out,scene,step);
            destroy(scene);
        }
    }
    FreeLibrary(dll);
    return result;
}
