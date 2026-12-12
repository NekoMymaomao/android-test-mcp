#!/usr/bin/env python3
"""Apply the ARM64 port to the pinned VirtualApp checkout during CI."""
from pathlib import Path
import hashlib
import json
import shutil
import sys


def apply(root):
    root = Path(root)
    jni = root / 'lib/src/main/jni'
    manifest = root / '.test-shell-arm64.json'
    if manifest.exists():
        for relative, digest in json.loads(manifest.read_text()).items():
            path = root / relative
            if not path.resolve().is_relative_to(root.resolve()):
                raise ValueError('Invalid ARM64 manifest path')
            if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
                raise ValueError('Changed ARM64 overlay: ' + relative)
        print('[patch] ARM64 overlay already installed and verified')
        return
    changes = {}

    def change(relative, old, new, count=1):
        path = root / relative
        text = changes.get(path, path.read_text())
        if text.count(old) != count:
            raise ValueError('Unexpected upstream anchor: ' + relative + ': ' + old)
        changes[path] = text.replace(old, new)

    change('lib/src/main/jni/Application.mk', 'APP_ABI := armeabi-v7a x86',
           'APP_ABI := armeabi-v7a x86 arm64-v8a')
    change('lib/src/main/jni/Application.mk', 'APP_PLATFORM := android-14',
           'APP_PLATFORM := android-21')
    change('lib/build.gradle', 'abiFilters "armeabi-v7a", "x86"',
           'abiFilters "armeabi-v7a", "x86", "arm64-v8a"')
    change('app/build.gradle', 'abiFilters "armeabi", "armeabi-v7a", "x86"',
           'abiFilters "armeabi-v7a", "x86", "arm64-v8a"')
    change('lib/src/main/jni/Android.mk', 'LOCAL_LDLIBS := -llog -latomic',
           'ifeq ($(TARGET_ARCH_ABI),arm64-v8a)\n'
           'LOCAL_SRC_FILES := $(filter-out Substrate/%, $(LOCAL_SRC_FILES))\n'
           'LOCAL_SRC_FILES += Arm64/And64InlineHook.cpp Arm64/HookBackend.cpp\n'
           'LOCAL_CPPFLAGS += -std=gnu++11\n'
           'endif\n'
           'LOCAL_LDFLAGS += -Wl,--no-undefined\n'
           'LOCAL_LDLIBS := -llog -latomic -ldl')

    io = 'lib/src/main/jni/Foundation/IOUniformer.cpp'
    # AArch64 only has the *at ABI for these path operations. Preserve arguments.
    calls = {
        'syscall(__NR_chmod, redirect_path, mode)': 'syscall(__NR_fchmodat, AT_FDCWD, redirect_path, mode, 0)',
        'syscall(__NR_fstatat64, dirfd, redirect_path, buf, flags)': 'syscall(__NR_newfstatat, dirfd, redirect_path, buf, flags)',
        'syscall(__NR_fstat64, redirect_path, buf)': 'syscall(__NR_newfstatat, AT_FDCWD, redirect_path, buf, 0)',
        'syscall(__NR_mknod, redirect_path, mode, dev)': 'syscall(__NR_mknodat, AT_FDCWD, redirect_path, mode, dev)',
        'syscall(__NR_rename, redirect_path_old, redirect_path_new)': 'syscall(__NR_renameat, AT_FDCWD, redirect_path_old, AT_FDCWD, redirect_path_new)',
        'syscall(__NR_unlink, redirect_path)': 'syscall(__NR_unlinkat, AT_FDCWD, redirect_path, 0)',
        'syscall(__NR_symlink, redirect_path_old, redirect_path_new)': 'syscall(__NR_symlinkat, redirect_path_old, AT_FDCWD, redirect_path_new)',
        'syscall(__NR_link, redirect_path_old, redirect_path_new)': 'syscall(__NR_linkat, AT_FDCWD, redirect_path_old, AT_FDCWD, redirect_path_new, 0)',
        'syscall(__NR_utimes, redirect_path, tvp)': 'arm64_utimes(redirect_path, tvp)',
        'syscall(__NR_access, redirect_path, mode)': 'syscall(__NR_faccessat, AT_FDCWD, redirect_path, mode)',
        'syscall(__NR_chown, redirect_path, owner, group)': 'syscall(__NR_fchownat, AT_FDCWD, redirect_path, owner, group, 0)',
        'syscall(__NR_lstat64, redirect_path, buf)': 'syscall(__NR_newfstatat, AT_FDCWD, redirect_path, buf, AT_SYMLINK_NOFOLLOW)',
        'syscall(__NR_stat64, redirect_path, buf)': 'syscall(__NR_newfstatat, AT_FDCWD, redirect_path, buf, 0)',
        'syscall(__NR_mkdir, redirect_path, mode)': 'syscall(__NR_mkdirat, AT_FDCWD, redirect_path, mode)',
        'syscall(__NR_rmdir, redirect_path)': 'syscall(__NR_unlinkat, AT_FDCWD, redirect_path, AT_REMOVEDIR)',
        'syscall(__NR_readlink, redirect_path, buf, bufsiz)': 'syscall(__NR_readlinkat, AT_FDCWD, redirect_path, buf, bufsiz)',
        'syscall(__NR_statfs64, redirect_path, size, stat)': 'syscall(__NR_statfs, redirect_path, stat)',
        'syscall(__NR_truncate64, redirect_path, length)': 'syscall(__NR_truncate, redirect_path, length)',
        'syscall(__NR_open, redirect_path, flags, mode)': 'syscall(__NR_openat, AT_FDCWD, redirect_path, flags, mode)',
        'syscall(__NR_lchown, redirect_path, owner, group)': 'syscall(__NR_fchownat, AT_FDCWD, redirect_path, owner, group, AT_SYMLINK_NOFOLLOW)',
    }
    for old, new in calls.items():
        occurrences = 2 if '__NR_chmod,' in old or '__NR_fstatat64,' in old else 1
        path = root / io
        text = changes.get(path, path.read_text())
        if text.count(old) != occurrences:
            raise ValueError('Unexpected IO syscall anchor: ' + old)
        # Keep declarations shared and select the expression with preprocessor guards.
        needle = ('ssize_t' if '__NR_readlink,' in old else 'int') + ' ret = ' + old + ';'
        replacement = '#if defined(__aarch64__)\n    ' + ('ssize_t' if '__NR_readlink,' in old else 'int') + ' ret = ' + new + ';\n#else\n    ' + needle + '\n#endif'
        changes[path] = text.replace(needle, replacement)
    change(io, '#include "SymbolFinder.h"', '#include "SymbolFinder.h"\n#include <fcntl.h>\n#include <sys/time.h>\n'
           '#if defined(__aarch64__)\n'
           'static int arm64_utimes(const char *path, const struct timeval *times) {\n'
           '    if (!times) return syscall(__NR_utimensat, AT_FDCWD, path, NULL, 0);\n'
           '    struct timespec converted[2];\n'
           '    for (int i = 0; i < 2; ++i) {\n'
           '        converted[i].tv_sec = times[i].tv_sec;\n'
           '        converted[i].tv_nsec = times[i].tv_usec * 1000;\n'
           '    }\n'
           '    return syscall(__NR_utimensat, AT_FDCWD, path, converted, 0);\n'
           '}\n#endif')
    change(io, '        HOOK_SYMBOL(handle, __statfs64);',
           '#if !defined(__aarch64__)\n        HOOK_SYMBOL(handle, __statfs64);\n#endif')
    change(io, '        HOOK_SYMBOL(handle, fstatat64);',
           '#if defined(__aarch64__)\n        HOOK_SYMBOL(handle, fstatat);\n#else\n        HOOK_SYMBOL(handle, fstatat64);\n#endif')
    change(io, '"linker",', 'VA_LINKER,', count=3)
    change(io, 'void hook_dlopen(int api_level) {',
           '#if defined(__aarch64__)\n#define VA_LINKER "linker64"\n#else\n#define VA_LINKER "linker"\n#endif\n\nvoid hook_dlopen(int api_level) {')

    symbol = root / 'lib/src/main/jni/Foundation/SymbolFinder.cpp'
    text = symbol.read_text()
    aliases = ('#if defined(__LP64__)\ntypedef Elf64_Sym NativeSym;\ntypedef Elf64_Shdr NativeShdr;\ntypedef Elf64_Ehdr NativeEhdr;\n'
               '#define VA_ELF_CLASS ELFCLASS64\n#else\ntypedef Elf32_Sym NativeSym;\ntypedef Elf32_Shdr NativeShdr;\ntypedef Elf32_Ehdr NativeEhdr;\n'
               '#define VA_ELF_CLASS ELFCLASS32\n#endif\n')
    for old, new in [('Elf32_Sym', 'NativeSym'), ('Elf32_Shdr', 'NativeShdr'), ('Elf32_Ehdr', 'NativeEhdr')]:
        text = text.replace(old, new)
    text = text.replace('/* memory map for libraries */', aliases + '\n/* memory map for libraries */')
    text = text.replace('%08lx-%08lx %*s %*s %*s %*s %s', '%lx-%lx %*s %*s %*s %*s %255s')
    text = text.replace('if (sizeof(NativeShdr) != ehdr.e_shentsize)',
                        'if (ehdr.e_ident[EI_CLASS] != VA_ELF_CLASS || sizeof(NativeShdr) != ehdr.e_shentsize)')
    changes[symbol] = text

    change('lib/src/main/jni/fb/jni/Countable.cpp', 'int oldValue = env->GetLongField', 'jlong oldValue = env->GetLongField')
    change('lib/src/main/jni/fb/jni/Countable.cpp', 'got %x", oldValue', 'got %lld", (long long) oldValue')
    vm = 'lib/src/main/jni/Foundation/VMPatch.cpp'
    change(vm, 'void measureNativeOffset(bool isArt)', 'bool measureNativeOffset(bool isArt)')
    change(vm, '        if (*((size_t *) (startAddress + offset)) == targetAddress) {',
           '        size_t candidate;\n        memcpy(&candidate, (void *) (startAddress + offset), sizeof(candidate));\n        if (candidate == targetAddress) {')
    change(vm, '    }\n}\n\n\ninline void replaceGetCallingUid', '    }\n    return found;\n}\n\n\ninline void replaceGetCallingUid')
    change(vm, '    measureNativeOffset(isArt);',
           '    if (!measureNativeOffset(isArt)) {\n'
           '        env->ThrowNew(env->FindClass("java/lang/UnsupportedOperationException"), "ART native method layout is unsupported");\n'
           '        return;\n    }')
    change(vm, '    JNIEnv *env = Environment::current();\n\n    JNINativeMethod methods[]',
           '    JNIEnv *env = Environment::current();\n'
           '#if defined(__aarch64__)\n'
           '    if (!isArt) {\n'
           '        env->ThrowNew(env->FindClass("java/lang/UnsupportedOperationException"), "ARM64 requires ART");\n'
           '        return;\n    }\n#endif\n\n    JNINativeMethod methods[]')
    # All substitutions are checked before writing anything.
    for path, text in changes.items():
        path.write_text(text)
    arm64 = jni / 'Arm64'
    arm64.mkdir(exist_ok=True)
    source = Path(__file__).resolve().parent
    for name in ['And64InlineHook.cpp', 'And64InlineHook.hpp', 'LICENSE']:
        shutil.copyfile(source / 'third_party/And64InlineHook' / name, arm64 / name)
    shutil.copyfile(source / 'patches/native/HookBackend.cpp', arm64 / 'HookBackend.cpp')
    files = list(changes) + list(arm64.iterdir())
    manifest.write_text(json.dumps({str(path.relative_to(root)): hashlib.sha256(path.read_bytes()).hexdigest()
                                    for path in files}, indent=2) + '\n')
    print('[patch] ARM64 native port installed')


if __name__ == '__main__':
    apply(sys.argv[1])
