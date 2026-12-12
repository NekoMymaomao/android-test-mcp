#!/usr/bin/env python3
"""Compile the actual PermissionBridge with boundary fakes and run JVM regressions.

Run from the repository root with JDK 21:
    python3 sandbox/test_permissions.py
No Android SDK, network, or downloaded libraries are required. The real bridge
source is compiled directly, without copying or rewriting its implementation.
"""
import argparse
from pathlib import Path
import shutil
import subprocess
import tempfile
import textwrap

HERE = Path(__file__).resolve().parent
PACKAGE = "top/niunaijun/blackbox/fake/service"
STUBS = {
    "android/os/Process.java": """
        package android.os;
        public final class Process {
            public static final int FIRST_APPLICATION_UID = 10000;
            public static int uid = 210123;
            public static int myUid() { return uid; }
            public static int myPid() { return 4321; }
        }
    """,
    "android/content/pm/PackageManager.java": """
        package android.content.pm;
        public class PackageManager {
            public static final int PERMISSION_GRANTED = 0, PERMISSION_DENIED = -1;
        }
    """,
    "android/content/pm/PackageInfo.java": """
        package android.content.pm;
        public class PackageInfo {
            public static final int REQUESTED_PERMISSION_GRANTED = 2;
            public String[] requestedPermissions;
            public int[] requestedPermissionsFlags;
        }
    """,
    "android/content/Context.java": """
        package android.content;
        public class Context {
            public final java.util.Map<String,Integer> grants = new java.util.HashMap<>();
            public int checks, lastPid, lastUid, serviceCalls;
            public String lastPermission, lastService;
            public RuntimeException failure;
            public Object permissionManager;
            public int checkPermission(String permission, int pid, int uid) {
                checks++; lastPermission = permission; lastPid = pid; lastUid = uid;
                if (failure != null) throw failure;
                return grants.getOrDefault(permission, -1);
            }
            public Object getSystemService(String name) {
                serviceCalls++; lastService = name;
                return permissionManager;
            }
        }
    """,
    "android/content/Intent.java": """
        package android.content;
        public class Intent {
            private String action;
            private final java.util.Map<String,Object> extras = new java.util.HashMap<>();
            public Intent() {}
            public Intent(String action) { this.action = action; }
            public String getAction() { return action; }
            public Intent setAction(String value) { action = value; return this; }
            public Intent putExtra(String name, String[] values) { extras.put(name, values); return this; }
            public String[] getStringArrayExtra(String name) { return (String[]) extras.get(name); }
        }
    """,
    "android/permission/PermissionManager.java": """
        package android.permission;
        public class PermissionManager {
            public static int permissionDisables, packageDisables;
            public Object mPermissionManager;
            public static void disablePermissionCache() { permissionDisables++; }
            public static void disablePackageNamePermissionCache() { packageDisables++; }
        }
    """,
    "top/niunaijun/blackbox/BlackBoxCore.java": """
        package top.niunaijun.blackbox;
        public class BlackBoxCore {
            private static final BlackBoxCore INSTANCE = new BlackBoxCore();
            public static android.content.Context context;
            public static String hostPackage = "test.host";
            public static int hostUid = 10123, hostUser = 0;
            public static final java.util.Set<String> installed = new java.util.HashSet<>();
            public static int installedUser = -1;
            public static BlackBoxCore get() { return INSTANCE; }
            public static android.content.Context getContext() { return context; }
            public static String getHostPkg() { return hostPackage; }
            public static int getHostUid() { return hostUid; }
            public static int getHostUserId() { return hostUser; }
            public boolean isInstalled(String pkg, int user) {
                installedUser = user;
                return user == 2 && installed.contains(pkg);
            }
        }
    """,
    "top/niunaijun/blackbox/app/BActivityThread.java": """
        package top.niunaijun.blackbox.app;
        public final class BActivityThread {
            public static String packageName = "test.guest";
            public static int bUid = 210123, uid = 210456, userId = 2;
            public static String getAppPackageName() { return packageName; }
            public static int getBUid() { return bUid; }
            public static int getUid() { return uid; }
            public static int getUserId() { return userId; }
        }
    """,
    "top/niunaijun/blackbox/fake/hook/MethodHook.java": """
        package top.niunaijun.blackbox.fake.hook;
        public abstract class MethodHook {
            protected abstract Object hook(Object who, java.lang.reflect.Method method, Object[] args) throws Throwable;
        }
    """,
    "top/niunaijun/blackbox/utils/compat/StartActivityCompat.java": """
        package top.niunaijun.blackbox.utils.compat;
        public final class StartActivityCompat {
            public static int callingPageIndex = 1;
            public static int getCallingPageIndex() { return callingPageIndex; }
            public static int getRequestCodeIndex() { return 7; }
            public static Object getResultTo(Object[] args) { return args == null || args.length <= 5 ? null : args[5]; }
            public static String getResultWho(Object[] args) { return args == null || args.length <= 6 ? null : (String)args[6]; }
            public static int getRequestCode(Object[] args) { return args == null || args.length <= 7 ? -1 : (Integer)args[7]; }
        }
    """,
}


def write_sources(root):
    """Generate only Android/service boundary stubs and owned regression source."""
    sources = []
    for relative, text in STUBS.items():
        path = root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(textwrap.dedent(text).strip() + "\n", encoding="utf-8")
        sources.append(path)
    target = root / PACKAGE / "PermissionRegression.java"
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(HERE / "test-permissions/PermissionRegression.java", target)
    sources.append(target)
    return sources


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--javac", default="javac", help="JDK 21 compiler executable")
    parser.add_argument("--java", default="java", help="JDK 21 runtime executable")
    args = parser.parse_args()
    javac, java = shutil.which(args.javac), shutil.which(args.java)
    if not javac or not java:
        parser.exit(2, "JDK 21 required: javac and java must be on PATH (or supply --javac/--java).\n")
    bridge = HERE / "permission/PermissionBridge.java"
    if not bridge.is_file():
        parser.exit(2, "Actual source missing: sandbox/permission/PermissionBridge.java\n")
    with tempfile.TemporaryDirectory(prefix="blackbox-permissions-") as directory:
        root = Path(directory)
        sources = write_sources(root / "src")
        classes = root / "classes"
        classes.mkdir()
        subprocess.run([javac, "--release", "21", "-encoding", "UTF-8", "-d", str(classes),
                        str(bridge), *(str(source) for source in sources)], check=True, timeout=60)
        subprocess.run([java, "-ea", "-cp", str(classes),
                        "top.niunaijun.blackbox.fake.service.PermissionRegression"], check=True, timeout=60)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
