#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <stdarg.h>
#include "And64InlineHook.hpp"

extern "C" int __android_log_print(int, const char *, const char *format, ...) {
    va_list args; va_start(args, format); int result = vfprintf(stderr, format, args);
    va_end(args); fputc('\n', stderr); return result;
}
extern "C" void __android_log_assert(const char *, const char *, const char *, ...) { abort(); }
extern "C" int branch_zero(int), branch_bit(int), relative_address(int), relative_page(int), literal_load(int);

asm(".text\n.p2align 4\n.global branch_zero\nbranch_zero:\n"
    "cbz w0, 1f\nadd w0,w0,#3\nnop\nnop\nret\n1: mov w0,#9\nret\n"
    ".p2align 4\n.global branch_bit\nbranch_bit:\n"
    "tbz w0,#0,1f\nadd w0,w0,#4\nnop\nnop\nret\n1: mov w0,#12\nret\n"
    ".p2align 4\n.global relative_address\nrelative_address:\n"
    "adr x1,1f\nldr w0,[x1]\nnop\nnop\nret\n1: .word 17\n"
    ".p2align 4\n.global relative_page\nrelative_page:\n"
    "adrp x1,1f\nadd x1,x1,:lo12:1f\nldr w0,[x1]\nnop\nret\n1: .word 23\n"
    ".p2align 4\n.global literal_load\nliteral_load:\n"
    "ldr w0,1f\nnop\nnop\nnop\nret\n1: .word 31\n");

int main() {
    void *replacement = mmap(NULL, 4096, PROT_READ|PROT_WRITE|PROT_EXEC,
                             MAP_PRIVATE|MAP_ANONYMOUS, -1, 0);
    if (replacement == MAP_FAILED) return 2;
    uint32_t code[] = {0x52800c60, 0xd65f03c0}; // mov w0,#99; ret
    memcpy(replacement, code, sizeof(code));
    __builtin___clear_cache((char *) replacement, (char *) replacement + sizeof(code));
    struct Test { const char *name; int (*function)(int); int expected0, expected1; } tests[] = {
        {"CBZ", branch_zero, 9, 4}, {"TBZ", branch_bit, 12, 5},
        {"ADR", relative_address, 17, 17}, {"ADRP", relative_page, 23, 23},
        {"LDR literal", literal_load, 31, 31}
    };
    for (auto &test : tests) {
        if (test.function(0) != test.expected0 || test.function(1) != test.expected1) return 3;
        if (llabs((intptr_t) replacement - (intptr_t) test.function) < (1LL << 27)) {
            fprintf(stderr, "Test requires a distant replacement to exercise full prologue relocation\n");
            return 4;
        }
        int (*original)(int) = NULL;
        A64HookFunction((void *) test.function, replacement, (void **) &original);
        if (!original || test.function(0) != 99 || test.function(1) != 99) return 5;
        if (original(0) != test.expected0 || original(1) != test.expected1) return 6;
        printf("PASS ARM64 %s replacement and original trampoline\n", test.name);
    }
    return 0;
}
