package top.niunaijun.blackbox.fake.service;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.permission.PermissionManager;
import java.lang.reflect.Method;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Map;
import java.util.Objects;
import top.niunaijun.blackbox.BlackBoxCore;
import top.niunaijun.blackbox.app.BActivityThread;
import top.niunaijun.blackbox.utils.compat.StartActivityCompat;

/** Exercises the actual bridge; fakes only record calls at framework boundaries. */
public final class PermissionRegression {
    private static final String AUDIO = "android.permission.READ_MEDIA_AUDIO";
    private static final String NOTIFY = "android.permission.POST_NOTIFICATIONS";
    private static final String ACTION = "android.content.pm.action.REQUEST_PERMISSIONS";
    private static final String WHO = "@android:requestPermissions:guest";
    private static final String EXTRA = "android.content.pm.extra.REQUEST_PERMISSIONS_NAMES";
    private static final int HOST = 10123, GUEST = 210123, GUEST_UID = 210456;
    private static int cases;

    @FunctionalInterface interface Case { void run() throws Throwable; }
    @FunctionalInterface interface Forward { Object run(FakeService service, Method method, Object[] args) throws Throwable; }

    private static void check(boolean condition, String message) {
        if (!condition) throw new AssertionError(message);
    }
    private static void equal(Object expected, Object actual, String message) {
        if (!Objects.deepEquals(expected, actual)) {
            throw new AssertionError(message + ": expected=" + String.valueOf(expected) + " actual=" + String.valueOf(actual));
        }
    }
    private static void same(Object expected, Object actual, String message) {
        check(expected == actual, message);
    }
    private static void reset() {
        BlackBoxCore.hostUid = HOST;
        BlackBoxCore.hostUser = 0;
        BlackBoxCore.hostPackage = "test.host";
        BlackBoxCore.context = new Context();
        BlackBoxCore.installed.clear();
        BlackBoxCore.installed.add("test.other.guest");
        BlackBoxCore.installedUser = -1;
        BActivityThread.packageName = "test.guest";
        BActivityThread.bUid = GUEST;
        BActivityThread.uid = GUEST_UID;
        BActivityThread.userId = 2;
        android.os.Process.uid = GUEST;
        PermissionManager.permissionDisables = PermissionManager.packageDisables = 0;
        StartActivityCompat.callingPageIndex = 1;
    }
    private static void test(String name, Case body) throws Throwable {
        reset();
        try { body.run(); cases++; }
        catch (Throwable error) { throw new AssertionError("FAILED " + name, error); }
    }
    private static Method method(String name, Class<?>... types) throws Exception {
        return FakeService.class.getMethod(name, types);
    }
    private static void forwarded(FakeService service, Object[] original, Object[] expected, int outcome,
                                  Method method, Forward route) throws Throwable {
        Object[] snapshot = original == null ? null : original.clone();
        equal(outcome, route.run(service, method, original), "original service outcome");
        equal(1, service.calls, "one raw service call");
        equal(expected, service.last, "service arguments");
        equal(snapshot, original, "caller argument array unchanged");
    }

    public static final class ServiceFailure extends Exception {
        ServiceFailure(String message) { super(message); }
    }
    public static final class FakeService {
        public int calls, outcome = -73;
        public Object[] last;
        public Throwable failure;
        public boolean rationale;
        public final Map<String,Integer> results = new HashMap<>();
        private int record(String permission, Object... args) throws Throwable {
            calls++; last = args;
            if (failure != null) throw failure;
            return results.getOrDefault(permission, outcome);
        }
        public int checkPermission(String permission, int pid, int uid) throws Throwable {
            return record(permission, permission, pid, uid);
        }
        public int checkPermissionForDevice(String permission, int pid, int uid, int deviceId) throws Throwable {
            return record(permission, permission, pid, uid, deviceId);
        }
        public int checkUidPermission(String permission, int uid) throws Throwable {
            return record(permission, permission, uid);
        }
        public int checkUidPermission35(int uid, String permission, int deviceId) throws Throwable {
            return record(permission, uid, permission, deviceId);
        }
        public int checkPackageLegacy(String permission, String pkg, int user) throws Throwable {
            return record(permission, permission, pkg, user);
        }
        public int checkPackageModern(String pkg, String permission, String persistentDeviceId, int user) throws Throwable {
            return record(permission, pkg, permission, persistentDeviceId, user);
        }
        public boolean shouldShowRequestPermissionRationale(String pkg, String permission, int device, int user) throws Throwable {
            record(permission, pkg, permission, device, user);
            return rationale;
        }
        public int startActivity(Object thread, String pkg, String feature, Intent intent, String resolved,
                                 Object token, String who, int code, int flags, Object profiler, Object options) throws Throwable {
            return record("request", thread, pkg, feature, intent, resolved, token, who, code, flags, profiler, options);
        }
        public int noArgs() throws Throwable { return record("none"); }
    }

    private static void processChecks() throws Throwable {
        for (boolean modern : new boolean[]{false, true}) {
            for (int uid : new int[]{GUEST, GUEST_UID, HOST, 299999, 1000, -1}) {
                for (String permission : new String[]{AUDIO, NOTIFY}) {
                    for (int result : new int[]{0, -1, -17}) {
                        test("process " + modern + " " + uid + " " + permission + " " + result, () -> {
                            FakeService s = new FakeService(); s.outcome = result;
                            Object[] args = modern ? new Object[]{permission, GUEST, uid, GUEST}
                                                   : new Object[]{permission, GUEST, uid};
                            Object[] expected = args.clone();
                            if (uid == GUEST || uid == GUEST_UID) expected[2] = HOST;
                            Method m = modern ? method("checkPermissionForDevice", String.class, int.class, int.class, int.class)
                                              : method("checkPermission", String.class, int.class, int.class);
                            forwarded(s, args, expected, result, m, PermissionBridge::forwardProcess);
                        });
                    }
                }
            }
            for (String active : new String[]{null, "test.host"}) {
                test("inactive process " + modern + " " + active, () -> {
                    BActivityThread.packageName = active;
                    FakeService s = new FakeService();
                    Object[] args = modern ? new Object[]{AUDIO, GUEST, GUEST, GUEST}
                                           : new Object[]{AUDIO, GUEST, GUEST};
                    Method m = modern ? method("checkPermissionForDevice", String.class, int.class, int.class, int.class)
                                      : method("checkPermission", String.class, int.class, int.class);
                    forwarded(s, args, args.clone(), -73, m, PermissionBridge::forwardProcess);
                });
            }
            test("process live revocation and mixed grants " + modern, () -> {
                FakeService s = new FakeService();
                Method m = modern ? method("checkPermissionForDevice", String.class, int.class, int.class, int.class)
                                  : method("checkPermission", String.class, int.class, int.class);
                for (int i = 0; i < 3; i++) {
                    s.results.put(AUDIO, i == 0 ? 0 : -1); s.results.put(NOTIFY, -1);
                    for (String permission : new String[]{AUDIO, NOTIFY}) {
                        Object[] args = modern ? new Object[]{permission, 777, GUEST, 88}
                                               : new Object[]{permission, 777, GUEST};
                        equal(s.results.get(permission), PermissionBridge.forwardProcess(s, m, args), "live system grant");
                    }
                }
                equal(6, s.calls, "no cache or replay");
            });
        }
        test("null args preserve zero-argument raw call", () -> {
            FakeService s = new FakeService();
            equal(-73, PermissionBridge.forwardProcess(s, method("noArgs"), null), "raw noargs outcome");
            equal(1, s.calls, "raw noargs once");
        });
        test("system identity not remapped even when guest fields collide", () -> {
            BActivityThread.bUid = 1000; BActivityThread.uid = 1000;
            FakeService s = new FakeService(); Object[] args = {AUDIO, 1000, 1000, 1000};
            forwarded(s, args, args.clone(), -73, method("checkPermissionForDevice", String.class, int.class, int.class, int.class), PermissionBridge::forwardProcess);
        });
    }

    private static void uidChecks() throws Throwable {
        for (boolean modern : new boolean[]{false, true}) {
            for (int uid : new int[]{GUEST, GUEST_UID, HOST, 299999, 1000}) {
                for (int outcome : new int[]{0, -1}) {
                    test("uid shape " + modern + " " + uid + " " + outcome, () -> {
                        FakeService s = new FakeService(); s.outcome = outcome;
                        Object[] args = modern ? new Object[]{uid, AUDIO, GUEST} : new Object[]{AUDIO, uid};
                        Object[] expected = args.clone();
                        if (uid == GUEST || uid == GUEST_UID) expected[modern ? 0 : 1] = HOST;
                        Method m = modern ? method("checkUidPermission35", int.class, String.class, int.class)
                                          : method("checkUidPermission", String.class, int.class);
                        forwarded(s, args, expected, outcome, m, PermissionBridge::forwardUid);
                    });
                }
            }
            test("inactive uid " + modern, () -> {
                BActivityThread.packageName = "test.host";
                FakeService s = new FakeService();
                Object[] args = modern ? new Object[]{GUEST, AUDIO, GUEST} : new Object[]{AUDIO, GUEST};
                Method m = modern ? method("checkUidPermission35", int.class, String.class, int.class)
                                  : method("checkUidPermission", String.class, int.class);
                forwarded(s, args, args.clone(), -73, m, PermissionBridge::forwardUid);
            });
        }
        test("UidHook uses actual bridge route", () -> {
            FakeService s = new FakeService(); Object[] args = {AUDIO, GUEST};
            equal(-73, new PermissionBridge.UidHook().hook(s, method("checkUidPermission", String.class, int.class), args), "hook outcome");
            equal(new Object[]{AUDIO, HOST}, s.last, "hook identity"); equal(1, s.calls, "hook one call");
        });
    }

    private static void packageChecks() throws Throwable {
        for (int shape : new int[]{0, 1, 2}) {
            for (String pkg : new String[]{"test.guest", "test.other.guest", "real.package", "test.host", null}) {
                final int kind = shape;
                test("package shape " + shape + " " + pkg, () -> {
                    FakeService s = new FakeService(); s.rationale = true;
                    boolean guest = "test.guest".equals(pkg) || "test.other.guest".equals(pkg);
                    Object[] args = kind == 0 ? new Object[]{AUDIO, pkg, 2}
                                  : kind == 1 ? new Object[]{pkg, AUDIO, "device:" + GUEST, 2}
                                              : new Object[]{pkg, AUDIO, GUEST, 2};
                    Object[] snapshot = args.clone(), expected = args.clone();
                    if (guest) { expected[kind == 0 ? 1 : 0] = "test.host"; expected[expected.length - 1] = 0; }
                    Method m = kind == 0 ? method("checkPackageLegacy", String.class, String.class, int.class)
                             : kind == 1 ? method("checkPackageModern", String.class, String.class, String.class, int.class)
                                         : method("shouldShowRequestPermissionRationale", String.class, String.class, int.class, int.class);
                    equal(kind == 2 ? Boolean.TRUE : Integer.valueOf(-73), PermissionBridge.forwardPackage(s, m, args), "package system result");
                    equal(expected, s.last, "package exact positions"); equal(snapshot, args, "package caller immutable");
                    equal(1, s.calls, "package called once");
                    if ("test.other.guest".equals(pkg)) equal(2, BlackBoxCore.installedUser, "virtual install lookup user");
                });
            }
        }
        for (String active : new String[]{null, "test.host"}) {
            test("inactive package " + active, () -> {
                BActivityThread.packageName = active;
                FakeService s = new FakeService(); Object[] args = {"test.guest", AUDIO, "device", 2};
                forwarded(s, args, args.clone(), -73, method("checkPackageModern", String.class, String.class, String.class, int.class), PermissionBridge::forwardPackage);
            });
        }
        test("package denial passes through", () -> {
            FakeService s = new FakeService(); s.outcome = -1;
            forwarded(s, new Object[]{AUDIO, "test.guest", 2}, new Object[]{AUDIO, "test.host", 0}, -1,
                      method("checkPackageLegacy", String.class, String.class, int.class), PermissionBridge::forwardPackage);
        });
        test("false rationale not fabricated", () -> {
            FakeService s = new FakeService(); s.rationale = false;
            equal(false, PermissionBridge.forwardPackage(s, method("shouldShowRequestPermissionRationale", String.class, String.class, int.class, int.class), new Object[]{"test.guest", AUDIO, GUEST, 2}), "rationale denied");
            equal(new Object[]{"test.host", AUDIO, GUEST, 0}, s.last, "rationale identity");
        });
        test("PackageHook uses actual bridge route", () -> {
            FakeService s = new FakeService(); Object[] args = {AUDIO, "test.guest", 2};
            equal(-73, new PermissionBridge.PackageHook().hook(s, method("checkPackageLegacy", String.class, String.class, int.class), args), "package hook outcome");
            equal(new Object[]{AUDIO, "test.host", 0}, s.last, "package hook mapping"); equal(1, s.calls, "hook once");
        });
    }

    private static void hostChecks() throws Throwable {
        for (int outcome : new int[]{0, -1, 3}) {
            test("host real cached identity " + outcome, () -> {
                Context context = BlackBoxCore.context; context.grants.put(AUDIO, outcome);
                equal(outcome == 0 ? 0 : -1, PermissionBridge.checkHostPermission(AUDIO), "host result");
                equal(HOST, context.lastUid, "cached host UID instead of virtual Process UID");
                check(context.lastUid != android.os.Process.myUid(), "host and virtual UID differ");
                equal(4321, context.lastPid, "real process pid"); equal(AUDIO, context.lastPermission, "permission name");
                equal(1, context.checks, "context check once");
            });
        }
        test("host permission revocation reflected", () -> {
            Context c = BlackBoxCore.context; c.grants.put(AUDIO, 0); c.grants.put(NOTIFY, -1);
            equal(0, PermissionBridge.checkHostPermission(AUDIO), "audio granted");
            equal(-1, PermissionBridge.checkHostPermission(NOTIFY), "notification denied");
            c.grants.put(AUDIO, -1); equal(-1, PermissionBridge.checkHostPermission(AUDIO), "revoked immediately");
            equal(3, c.checks, "no fabricated cached grant");
        });
        test("absent context denied", () -> { BlackBoxCore.context = null; equal(-1, PermissionBridge.checkHostPermission(AUDIO), "no context"); });
        test("null permission denied without query", () -> { equal(-1, PermissionBridge.checkHostPermission(null), "null permission"); equal(0, BlackBoxCore.context.checks, "null not queried"); });
        for (int uid : new int[]{0, -1}) {
            test("absent host UID denied " + uid, () -> { BlackBoxCore.hostUid = uid; equal(-1, PermissionBridge.checkHostPermission(AUDIO), "invalid host uid"); equal(0, BlackBoxCore.context.checks, "invalid uid not queried"); });
        }
        for (RuntimeException failure : new RuntimeException[]{new SecurityException("blocked"), new IllegalStateException("service died")}) {
            test("host service failure denied " + failure.getClass(), () -> { BlackBoxCore.context.failure = failure; equal(-1, PermissionBridge.checkHostPermission(AUDIO), "service failure"); equal(1, BlackBoxCore.context.checks, "no retry"); });
        }
    }

    private static PackageInfo info(String[] permissions, int[] flags) {
        PackageInfo info = new PackageInfo(); info.requestedPermissions = permissions; info.requestedPermissionsFlags = flags; return info;
    }
    private static void flagsChecks() throws Throwable {
        test("flags clone and unrelated bits", () -> {
            int[] flags = {0x41, 0x82, 0x106, 0x23}; int[] before = flags.clone();
            String[] permissions = {AUDIO, NOTIFY, null, AUDIO};
            PackageInfo p = info(permissions, flags); BlackBoxCore.context.grants.put(AUDIO, 0);
            PermissionBridge.updatePermissionFlags(p);
            check(flags != p.requestedPermissionsFlags, "flags cloned"); same(permissions, p.requestedPermissions, "names array preserved");
            equal(before, flags, "shared input not mutated"); equal(new int[]{0x43, 0x80, 0x104, 0x23}, p.requestedPermissionsFlags, "only granted bit changes");
            BlackBoxCore.context.grants.put(AUDIO, -1); PermissionBridge.updatePermissionFlags(p);
            equal(new int[]{0x41, 0x80, 0x104, 0x21}, p.requestedPermissionsFlags, "revoked flags cleared");
        });
        test("flags shorter than names", () -> {
            PackageInfo p = info(new String[]{AUDIO, NOTIFY, AUDIO}, new int[]{0x40});
            BlackBoxCore.context.grants.put(AUDIO, 0); PermissionBridge.updatePermissionFlags(p);
            equal(new int[]{0x42}, p.requestedPermissionsFlags, "short flags bounded"); equal(1, BlackBoxCore.context.checks, "only paired entry queried");
        });
        test("names shorter than flags", () -> {
            PackageInfo p = info(new String[]{NOTIFY}, new int[]{0x42, 0x73}); PermissionBridge.updatePermissionFlags(p);
            equal(new int[]{0x40, 0x73}, p.requestedPermissionsFlags, "unmatched trailing flags untouched");
        });
        test("null metadata harmless", () -> { PermissionBridge.updatePermissionFlags(null); equal(0, BlackBoxCore.context.checks, "no query"); });
        test("null permission array harmless", () -> { int[] f = {0x42}; PackageInfo p = info(null, f); PermissionBridge.updatePermissionFlags(p); same(f, p.requestedPermissionsFlags, "no unnecessary clone"); });
        test("null flags harmless", () -> { PackageInfo p = info(new String[]{AUDIO}, null); PermissionBridge.updatePermissionFlags(p); equal(null, p.requestedPermissionsFlags, "null flags"); equal(0, BlackBoxCore.context.checks, "no flags queries"); });
        test("empty flags cloned safely", () -> { int[] f = {}; PackageInfo p = info(new String[]{AUDIO}, f); PermissionBridge.updatePermissionFlags(p); check(f != p.requestedPermissionsFlags, "empty clone"); equal(0, p.requestedPermissionsFlags.length, "empty bounded"); });
        test("absent host clears grant flags", () -> { BlackBoxCore.context = null; PackageInfo p = info(new String[]{AUDIO, null}, new int[]{0x42, 0x23}); PermissionBridge.updatePermissionFlags(p); equal(new int[]{0x40, 0x21}, p.requestedPermissionsFlags, "no host grant fabricated"); });
    }

    private static void cacheChecks() throws Throwable {
        test("both caches disabled and instance reference refreshed", () -> {
            PermissionManager manager = new PermissionManager(); Object old = new Object(), proxy = new Object();
            manager.mPermissionManager = old; BlackBoxCore.context.permissionManager = manager;
            BlackBoxCore.context.grants.put(AUDIO, -1); PermissionBridge.refreshPermissionCaches(proxy);
            equal(1, PermissionManager.permissionDisables, "permission cache helper"); equal(1, PermissionManager.packageDisables, "package cache helper");
            same(proxy, manager.mPermissionManager, "instance binder ref refreshed"); equal("permission", BlackBoxCore.context.lastService, "correct service");
            equal(0, BlackBoxCore.context.checks, "refresh not grant"); equal(-1, PermissionBridge.checkHostPermission(AUDIO), "denial survives refresh");
        });
        test("null proxy still disables both caches", () -> {
            PermissionManager manager = new PermissionManager(); Object old = new Object(); manager.mPermissionManager = old;
            BlackBoxCore.context.permissionManager = manager; PermissionBridge.refreshPermissionCaches(null);
            equal(1, PermissionManager.permissionDisables, "permission helper"); equal(1, PermissionManager.packageDisables, "package helper");
            same(old, manager.mPermissionManager, "no null binder replacement"); equal(0, BlackBoxCore.context.checks, "no fabricated grant");
        });
        test("absent context still disables static caches", () -> {
            BlackBoxCore.context = null; PermissionBridge.refreshPermissionCaches(new Object());
            equal(1, PermissionManager.permissionDisables, "permission helper"); equal(1, PermissionManager.packageDisables, "package helper"); equal(-1, PermissionBridge.checkHostPermission(AUDIO), "absent denied");
        });
        test("absent manager harmless", () -> { PermissionBridge.refreshPermissionCaches(new Object()); equal(1, PermissionManager.permissionDisables, "helper available"); equal(0, BlackBoxCore.context.checks, "no grant fabricated"); });
    }

    private static Object[] request(Intent intent) {
        return new Object[]{new Object(), "test.guest", "feature", intent, "resolved/type", new Object(), WHO, 7, 0x1234, new Object(), new Object()};
    }
    private static Method start() throws Exception {
        return method("startActivity", Object.class, String.class, String.class, Intent.class, String.class,
                      Object.class, String.class, int.class, int.class, Object.class, Object.class);
    }
    private static void requestChecks() throws Throwable {
        test("exact permission request recognized", () -> { Intent i = new Intent(ACTION); check(PermissionBridge.isPermissionRequest(i, request(i)), "exact request"); });
        for (String action : new String[]{null, "android.intent.action.VIEW", ACTION + ".OTHER", " " + ACTION, "android.content.pm.action.request_permissions"}) {
            test("unrelated action rejected " + action, () -> { Intent i = new Intent(action); check(!PermissionBridge.isPermissionRequest(i, request(i)), "exact action only"); });
        }
        test("null intent rejected", () -> check(!PermissionBridge.isPermissionRequest(null, request(null)), "null intent"));
        test("null request arguments rejected", () -> check(!PermissionBridge.isPermissionRequest(new Intent(ACTION), null), "null request args"));
        for (int length : new int[]{0, 5, 7}) {
            test("truncated request arguments rejected " + length, () -> check(!PermissionBridge.isPermissionRequest(new Intent(ACTION), new Object[length]), "short request args"));
        }
        for (String who : new String[]{null, "", "@android:requestPermissions", "prefix" + WHO, "@android:requestpermissions:guest"}) {
            test("unrelated resultWho rejected " + who, () -> { Intent i = new Intent(ACTION); Object[] a = request(i); a[6] = who; check(!PermissionBridge.isPermissionRequest(i, a), "strict prefix"); });
        }
        test("permission prefix with empty suffix accepted", () -> { Intent i = new Intent(ACTION); Object[] a = request(i); a[6] = "@android:requestPermissions:"; check(PermissionBridge.isPermissionRequest(i, a), "prefix contract"); });
        for (int code : new int[]{-1, -123}) {
            test("negative request code rejected " + code, () -> { Intent i = new Intent(ACTION); Object[] a = request(i); a[7] = code; check(!PermissionBridge.isPermissionRequest(i, a), "negative code"); });
        }
        test("zero request code accepted", () -> { Intent i = new Intent(ACTION); Object[] a = request(i); a[7] = 0; check(PermissionBridge.isPermissionRequest(i, a), "zero code"); });
        test("absent result token rejected", () -> { Intent i = new Intent(ACTION); Object[] a = request(i); a[5] = null; check(!PermissionBridge.isPermissionRequest(i, a), "token required"); });
        for (String active : new String[]{null, "test.host"}) {
            test("inactive request rejected " + active, () -> { BActivityThread.packageName = active; Intent i = new Intent(ACTION); check(!PermissionBridge.isPermissionRequest(i, request(i)), "guest required"); });
        }
        for (int outcome : new int[]{0, -1, -96, 42}) {
            test("request preserves envelope and result " + outcome, () -> {
                String[] permissions = {AUDIO, NOTIFY, AUDIO};
                Intent i = new Intent(ACTION).putExtra(EXTRA, permissions); Object[] args = request(i), before = args.clone();
                FakeService s = new FakeService(); s.outcome = outcome; Object[] expected = args.clone(); expected[1] = "test.host";
                forwarded(s, args, expected, outcome, start(), PermissionBridge::forwardRequest);
                for (int n = 0; n < args.length; n++) if (n != 1) same(before[n], s.last[n], "request value identity index " + n);
                same(i, s.last[3], "intent identity"); same(permissions, ((Intent)s.last[3]).getStringArrayExtra(EXTRA), "permission array identity");
                equal(new String[]{AUDIO, NOTIFY, AUDIO}, permissions, "names order and duplicates");
            });
        }
    }

    private static void failureChecks() throws Throwable {
        for (int route : new int[]{0, 1, 2, 3}) {
            for (boolean checked : new boolean[]{false, true}) {
                test("raw exception unwrapped route " + route + " checked=" + checked, () -> {
                    FakeService s = new FakeService(); Throwable failure = checked ? new ServiceFailure("binder dead") : new SecurityException("denied"); s.failure = failure;
                    Object[] args; Method m; Forward forward;
                    if (route == 0) { args = new Object[]{AUDIO, 456, GUEST, GUEST}; m = method("checkPermissionForDevice", String.class, int.class, int.class, int.class); forward = PermissionBridge::forwardProcess; }
                    else if (route == 1) { args = new Object[]{GUEST, AUDIO, GUEST}; m = method("checkUidPermission35", int.class, String.class, int.class); forward = PermissionBridge::forwardUid; }
                    else if (route == 2) { args = new Object[]{"test.guest", AUDIO, "device", 2}; m = method("checkPackageModern", String.class, String.class, String.class, int.class); forward = PermissionBridge::forwardPackage; }
                    else { Intent i = new Intent(ACTION); args = request(i); m = start(); forward = PermissionBridge::forwardRequest; }
                    Object[] original = args.clone();
                    try { forward.run(s, m, args); throw new AssertionError("exception swallowed"); }
                    catch (Throwable actual) { same(failure, actual, "original exception identity, not InvocationTargetException"); }
                    equal(1, s.calls, "never replay failed raw invocation"); equal(original, args, "failed route caller arguments untouched");
                });
            }
        }
    }

    public static void main(String[] args) throws Throwable {
        processChecks(); uidChecks(); packageChecks(); hostChecks(); flagsChecks(); cacheChecks(); requestChecks(); failureChecks();
        System.out.println("PermissionRegression: " + cases + " cases passed");
    }
}
