#pragma once
#include <stdarg.h>
#define ANDROID_LOG_ERROR 6
#define ANDROID_LOG_INFO 4
extern "C" int __android_log_print(int, const char *, const char *, ...);
extern "C" void __android_log_assert(const char *, const char *, const char *, ...);
