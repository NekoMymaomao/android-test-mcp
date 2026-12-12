package top.niunaijun.blackbox.fake.service;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.os.Process;

import java.lang.reflect.Field;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;

import top.niunaijun.blackbox.BlackBoxCore;
import top.niunaijun.blackbox.app.BActivityThread;
import top.niunaijun.blackbox.fake.hook.MethodHook;
import top.niunaijun.blackbox.utils.compat.StartActivityCompat;

/** Maps virtual identities only; the original system service decides permission results. */
public final class PermissionBridge {
    private PermissionBridge() {}

    private static boolean guestActive() {
        String pkg = BActivityThread.getAppPackageName();
        return pkg != null && !pkg.equals(BlackBoxCore.getHostPkg());
    }

    private static boolean guestUid(int uid) {
        return guestActive() && uid >= Process.FIRST_APPLICATION_UID
                && (uid == BActivityThread.getBUid() || uid == BActivityThread.getUid());
    }

    private static boolean guestPackage(Object value) {
        if (!(value instanceof String) || !guestActive()) return false;
        String pkg = (String) value;
        return pkg.equals(BActivityThread.getAppPackageName())
                || BlackBoxCore.get().isInstalled(pkg, BActivityThread.getUserId());
    }

    private static Object call(Object who, Method method, Object[] args) throws Throwable {
        try {
            return method.invoke(who, args);
        } catch (InvocationTargetException error) {
            throw error.getCause();
        }
    }

    public static Object forwardProcess(Object who, Method method, Object[] args) throws Throwable {
        Object[] mapped = args == null ? null : args.clone();
        // IActivityManager.checkPermission[ForDevice](permission, pid, uid[, deviceId]).
        if (mapped != null && mapped.length >= 3 && mapped[2] instanceof Integer
                && guestUid((Integer) mapped[2])) {
            mapped[2] = BlackBoxCore.getHostUid();
        }
        return call(who, method, mapped);
    }

    public static Object forwardPackage(Object who, Method method, Object[] args) throws Throwable {
        Object[] mapped = args == null ? null : args.clone();
        if (mapped != null) {
            // Legacy PM uses (permission, package, user); modern permissionmgr uses
            // (package, permission, persistentDeviceId, user). Identify the actual guest package.
            boolean translated = false;
            for (int i = 0; i < Math.min(2, mapped.length); i++) {
                if (guestPackage(mapped[i])) {
                    mapped[i] = BlackBoxCore.getHostPkg();
                    translated = true;
                    break;
                }
            }
            if (translated && mapped.length >= 3 && mapped[mapped.length - 1] instanceof Integer) {
                mapped[mapped.length - 1] = BlackBoxCore.getHostUserId();
            }
        }
        return call(who, method, mapped);
    }

    public static Object forwardUid(Object who, Method method, Object[] args) throws Throwable {
        Object[] mapped = args == null ? null : args.clone();
        if (mapped != null && mapped.length >= 2) {
            // Old AIDL: (permission, uid). API 35: (uid, permission, deviceId).
            int index = mapped[0] instanceof Integer ? 0 : 1;
            if (mapped[index] instanceof Integer && guestUid((Integer) mapped[index])) {
                mapped[index] = BlackBoxCore.getHostUid();
            }
        }
        return call(who, method, mapped);
    }

    public static int checkHostPermission(String permission) {
        if (permission == null || BlackBoxCore.getContext() == null || BlackBoxCore.getHostUid() <= 0) {
            return PackageManager.PERMISSION_DENIED;
        }
        try {
            int result = BlackBoxCore.getContext().checkPermission(permission, Process.myPid(), BlackBoxCore.getHostUid());
            return result == PackageManager.PERMISSION_GRANTED ? result : PackageManager.PERMISSION_DENIED;
        } catch (RuntimeException unavailable) {
            return PackageManager.PERMISSION_DENIED;
        }
    }

    public static void updatePermissionFlags(PackageInfo info) {
        if (info == null || info.requestedPermissions == null || info.requestedPermissionsFlags == null) return;
        info.requestedPermissionsFlags = info.requestedPermissionsFlags.clone();
        for (int i = 0; i < Math.min(info.requestedPermissions.length, info.requestedPermissionsFlags.length); i++) {
            if (checkHostPermission(info.requestedPermissions[i]) == PackageManager.PERMISSION_GRANTED) {
                info.requestedPermissionsFlags[i] |= PackageInfo.REQUESTED_PERMISSION_GRANTED;
            } else {
                info.requestedPermissionsFlags[i] &= ~PackageInfo.REQUESTED_PERMISSION_GRANTED;
            }
        }
    }

    public static boolean isPermissionRequest(Intent intent, Object[] args) {
        if (!guestActive() || intent == null || args == null
                || args.length <= StartActivityCompat.getRequestCodeIndex()
                || !"android.content.pm.action.REQUEST_PERMISSIONS".equals(intent.getAction())) return false;
        String resultWho = StartActivityCompat.getResultWho(args);
        return StartActivityCompat.getResultTo(args) != null && StartActivityCompat.getRequestCode(args) >= 0
                && resultWho != null && resultWho.startsWith("@android:requestPermissions:");
    }

    public static Object forwardRequest(Object who, Method method, Object[] args) throws Throwable {
        Object[] mapped = args.clone();
        mapped[StartActivityCompat.getCallingPageIndex()] = BlackBoxCore.getHostPkg();
        // Keep result token/who/code and permission array intact. The real permission controller
        // performs the request and Android delivers the ordinary onRequestPermissionsResult.
        return call(who, method, mapped);
    }

    public static void refreshPermissionCaches(Object proxy) {
        try {
            Class<?> managerClass = Class.forName("android.permission.PermissionManager");
            for (String name : new String[]{"disablePermissionCache", "disablePackageNamePermissionCache"}) {
                try {
                    Method disable = managerClass.getDeclaredMethod(name);
                    disable.setAccessible(true);
                    disable.invoke(null);
                } catch (ReflectiveOperationException | RuntimeException absentOnOlderAndroid) {
                    // Cache helpers are version-dependent; a missing helper never implies a grant.
                }
            }
            if (proxy != null) {
                Context context = BlackBoxCore.getContext();
                Object manager = context == null ? null : context.getSystemService("permission");
                if (manager != null) {
                    Field service = managerClass.getDeclaredField("mPermissionManager");
                    service.setAccessible(true);
                    service.set(manager, proxy);
                }
            }
        } catch (ReflectiveOperationException | RuntimeException absentOnOlderAndroid) {
            // The Binder/ActivityThread hooks remain the authority when no manager cache exists.
        }
    }

    public static final class PackageHook extends MethodHook {
        @Override
        protected Object hook(Object who, Method method, Object[] args) throws Throwable {
            return forwardPackage(who, method, args);
        }
    }

    public static final class UidHook extends MethodHook {
        @Override
        protected Object hook(Object who, Method method, Object[] args) throws Throwable {
            return forwardUid(who, method, args);
        }
    }
}
