#!/usr/bin/env python3
"""Compile the real overlay TestRuntime and run dependency-free JVM regressions.

From the repository root with JDK 21 on PATH:
    python3 sandbox/test_runtime.py

No Android SDK, upstream checkout, network, or third-party JSON jar is required.
Only framework/dependency boundaries are stubbed; TestRuntime.java is compiled
unchanged from its current path. Java tooling can be overridden with --javac and
--java. This checks host routing/IPC semantics, not Android UI or Binder internals.
"""
import argparse
from pathlib import Path
import shutil
import subprocess
import tempfile
import textwrap

HERE = Path(__file__).resolve().parent
PACKAGE = "com/onebitmonochrome/blacksbbox/testagent"

# Each source implements only signatures used by the actual runtime or harness.
STUBS = {
    "android/os/RemoteException.java": """
        package android.os;
        public class RemoteException extends Exception {
            public RemoteException(String message) { super(message); }
        }
    """,
    "android/os/IBinder.java": """
        package android.os;
        public interface IBinder {
            int FIRST_CALL_TRANSACTION = 1;
            interface DeathRecipient { void binderDied(); }
            boolean isBinderAlive();
            boolean transact(int code, Parcel in, Parcel out, int flags) throws RemoteException;
            void linkToDeath(DeathRecipient recipient, int flags) throws RemoteException;
        }
    """,
    "android/os/Binder.java": """
        package android.os;
        public class Binder implements IBinder {
            public boolean isBinderAlive() { return true; }
            public boolean transact(int code, Parcel in, Parcel out, int flags) throws RemoteException {
                in.setDataPosition(0);
                boolean handled = onTransact(code, in, out, flags);
                out.setDataPosition(0);
                return handled;
            }
            protected boolean onTransact(int code, Parcel in, Parcel out, int flags) throws RemoteException { return false; }
            public void linkToDeath(DeathRecipient recipient, int flags) throws RemoteException {}
            public static int getCallingUid() { return Process.myUid(); }
            public static int getCallingPid() { return Process.myPid(); }
        }
    """,
    "android/os/Parcel.java": """
        package android.os;
        public final class Parcel {
            private final java.util.List<Object> values = new java.util.ArrayList<>();
            private int position;
            public static Parcel obtain() { return new Parcel(); }
            public void setDataPosition(int value) { position = value; }
            public void writeString(String value) { values.add(value); }
            public String readString() { return (String) values.get(position++); }
            public void writeLong(long value) { values.add(value); }
            public long readLong() { return (Long) values.get(position++); }
            public void writeInt(int value) { values.add(value); }
            public int readInt() { return (Integer) values.get(position++); }
            public void writeInterfaceToken(String value) { writeString(value); }
            public void enforceInterface(String value) {
                if (!value.equals(readString())) throw new SecurityException("Wrong descriptor");
            }
            public void writeNoException() { writeInt(0); }
            public void readException() {
                if (readInt() != 0) throw new IllegalStateException("Remote exception marker");
            }
            public void recycle() { values.clear(); }
        }
    """,
    "android/os/Bundle.java": """
        package android.os;
        public class Bundle {
            private final java.util.Map<String, Object> values = new java.util.HashMap<>();
            public void putString(String key, String value) { values.put(key, value); }
            public String getString(String key) { return (String) values.get(key); }
            public void putInt(String key, int value) { values.put(key, value); }
            public int getInt(String key) { return getInt(key, 0); }
            public int getInt(String key, int fallback) { return ((Number) values.getOrDefault(key, fallback)).intValue(); }
            public void putLong(String key, long value) { values.put(key, value); }
            public long getLong(String key) { return ((Number) values.getOrDefault(key, 0L)).longValue(); }
            public void putBoolean(String key, boolean value) { values.put(key, value); }
            public boolean getBoolean(String key) { return Boolean.TRUE.equals(values.get(key)); }
            public void putBinder(String key, IBinder value) { values.put(key, value); }
            public IBinder getBinder(String key) { return (IBinder) values.get(key); }
        }
    """,
    "android/os/Process.java": """
        package android.os;
        public final class Process {
            public static int myUid() { return 10000; }
            public static int myPid() { return 1234; }
            public static boolean is64Bit() { return true; }
        }
    """,
    "android/os/SystemClock.java": """
        package android.os;
        public final class SystemClock {
            public static long elapsedRealtime() { return System.nanoTime() / 1000000L; }
        }
    """,
    "android/os/Build.java": """
        package android.os;
        public final class Build {
            public static final String MODEL = "JVM";
            public static final String[] SUPPORTED_ABIS = {"jvm"};
            public static final class VERSION { public static final int SDK_INT = 35; }
        }
    """,
    "android/os/Looper.java": """
        package android.os;
        public class Looper { public static Looper getMainLooper() { return new Looper(); } }
    """,
    "android/os/Handler.java": """
        package android.os;
        public class Handler {
            public Handler(Looper looper) {}
            public boolean postDelayed(Runnable callback, long delay) { return true; }
        }
    """,
    "android/util/Base64.java": """
        package android.util;
        public final class Base64 {
            public static final int NO_WRAP = 2, URL_SAFE = 8;
            public static String encodeToString(byte[] bytes, int flags) {
                return java.util.Base64.getUrlEncoder().encodeToString(bytes);
            }
        }
    """,
    "android/net/Uri.java": """
        package android.net;
        public class Uri { public static Uri parse(String value) { return new Uri(); } }
    """,
    "android/content/ContentResolver.java": """
        package android.content;
        public class ContentResolver {
            public android.os.Bundle call(android.net.Uri uri, String method, String arg, android.os.Bundle extras) { return null; }
        }
    """,
    "android/content/Context.java": """
        package android.content;
        public class Context {
            public ContentResolver getContentResolver() { return new ContentResolver(); }
        }
    """,
    "android/app/Activity.java": """
        package android.app;
        public class Activity extends android.content.Context {}
    """,
    "android/app/Application.java": """
        package android.app;
        import android.os.Bundle;
        public class Application extends android.content.Context {
            public void registerActivityLifecycleCallbacks(ActivityLifecycleCallbacks callbacks) {}
            public interface ActivityLifecycleCallbacks {
                void onActivityCreated(Activity activity, Bundle state);
                void onActivityStarted(Activity activity);
                void onActivityResumed(Activity activity);
                void onActivityPaused(Activity activity);
                void onActivityStopped(Activity activity);
                void onActivitySaveInstanceState(Activity activity, Bundle state);
                void onActivityDestroyed(Activity activity);
            }
        }
    """,
    "android/content/pm/PackageInfo.java": """
        package android.content.pm;
        public class PackageInfo { public String packageName; }
    """,
    "top/niunaijun/blackbox/core/system/pm/IBPackageManagerService.java": """
        package top.niunaijun.blackbox.core.system.pm;
        import android.os.IBinder;
        import android.os.RemoteException;
        public interface IBPackageManagerService {
            IBinder asBinder();
            java.util.List<android.content.pm.PackageInfo> getInstalledPackages(int flags, int user) throws RemoteException;
            boolean isInstalled(String pkg, int user) throws RemoteException;
            void stopPackage(String pkg, int user) throws RemoteException;
        }
    """,
    "top/niunaijun/blackbox/entity/pm/InstallResult.java": """
        package top.niunaijun.blackbox.entity.pm;
        public class InstallResult { public boolean success; public String msg, packageName; }
    """,
    "top/niunaijun/blackbox/BlackBoxCore.java": """
        package top.niunaijun.blackbox;
        import top.niunaijun.blackbox.core.system.pm.IBPackageManagerService;
        public class BlackBoxCore {
            private static final BlackBoxCore INSTANCE = new BlackBoxCore();
            public static final PackageManager PACKAGES = new PackageManager();
            public static BlackBoxCore get() { return INSTANCE; }
            public static PackageManager getBPackageManager() { return PACKAGES; }
            public static android.content.Context getContext() { return new android.content.Context(); }
            public static String getHostPkg() { return "test.host"; }
            public top.niunaijun.blackbox.entity.pm.InstallResult installPackageAsUser(java.io.File apk, int user) {
                throw new UnsupportedOperationException("Install not under test");
            }
            public boolean launchApk(String pkg, int user) { return true; }
            public static class PackageManager {
                public IBPackageManagerService service;
                public IBPackageManagerService getService() { return service; }
            }
        }
    """,
    f"{PACKAGE}/GuestControl.java": """
        package com.onebitmonochrome.blacksbbox.testagent;
        final class GuestControl extends android.os.Binder {
            GuestControl(android.app.Application app, String token, long expires, android.os.IBinder gate, int hostPid) {}
            void resume(android.app.Activity activity) {}
            void pause(android.app.Activity activity) {}
        }
    """,
    f"{PACKAGE}/TestServer.java": """
        package com.onebitmonochrome.blacksbbox.testagent;
        final class TestServer {
            void start(int timeout, boolean daemon) {}
            void stop() {}
        }
    """,
}


def write_sources(root):
    """Generate dependency stubs and copy owned JSON/test support into temp sources."""
    sources = []
    for relative, text in STUBS.items():
        path = root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(textwrap.dedent(text).strip() + "\n", encoding="utf-8")
        sources.append(path)
    support = HERE / "test-runtime"
    for relative, filename in (
        ("org/json/JSONObject.java", "JSONObject.java"),
        ("org/json/JSONArray.java", "JSONArray.java"),
        (f"{PACKAGE}/RuntimeRegression.java", "RuntimeRegression.java"),
    ):
        path = root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(support / filename, path)
        sources.append(path)
    return sources


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--javac", default="javac", help="JDK 21 compiler executable")
    parser.add_argument("--java", default="java", help="JDK 21 runtime executable")
    args = parser.parse_args()
    javac, java = shutil.which(args.javac), shutil.which(args.java)
    if not javac or not java:
        parser.exit(2, "JDK 21 required: javac and java must be on PATH (or supply --javac/--java).\n")
    runtime = HERE / "overlay" / "TestRuntime.java"
    with tempfile.TemporaryDirectory(prefix="blackbox-runtime-") as directory:
        root = Path(directory)
        sources = write_sources(root / "src")
        classes = root / "classes"
        classes.mkdir()
        # Compile the actual source path, never a copied or rewritten implementation.
        subprocess.run([javac, "--release", "21", "-encoding", "UTF-8", "-d", str(classes),
                        str(runtime), *(str(source) for source in sources)], check=True, timeout=60)
        subprocess.run([java, "-ea", "-cp", str(classes),
                        "com.onebitmonochrome.blacksbbox.testagent.RuntimeRegression"],
                       check=True, timeout=60)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
