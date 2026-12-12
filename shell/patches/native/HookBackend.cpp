#include <stdint.h>
#include <android/log.h>
#include "And64InlineHook.hpp"

extern "C" void MSHookFunction(void *symbol, void *replace, void **result) {
    void *original = nullptr;
    A64HookFunction(symbol, replace, &original);
    if (result) *result = original;
    if (!original) {
        __android_log_assert("ARM64 trampoline", "VA++", "Cannot hook %p", symbol);
    }
}
