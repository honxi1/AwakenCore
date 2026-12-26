#pragma once
#include <cstddef>
#include <cstdint>
#include <cstring>

// Foreign bindings often map both opaque handle types to void*. A caller must
// still supply a live handle. Copy only its tag before accessing typed members.
enum class HandleKind : std::uint32_t { actor = 1, scene = 2 };

template<class T> bool validHandle(const T* address) {
    static_assert(offsetof(T, tag) == 0);
    if (!address) return false;
    HandleKind actual;
    std::memcpy(&actual, address, sizeof actual);
    return actual == T::kind;
}
