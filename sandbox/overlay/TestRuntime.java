package com.onebitmonochrome.blacksbbox.testagent;

import android.app.Activity;
import android.app.Application;
import android.content.Context;
import android.net.Uri;
import android.os.Binder;
import android.os.Bundle;
import android.os.IBinder;
import android.os.Parcel;
import android.os.Process;
import android.os.SystemClock;
import android.util.Base64;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.Future;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;
import top.niunaijun.blackbox.BlackBoxCore;
import top.niunaijun.blackbox.core.system.pm.IBPackageManagerService;
import top.niunaijun.blackbox.entity.pm.InstallResult;

/** App-side adapter only; all package operations use the original BlackBox core. */
public final class TestRuntime {
    static final String DESCRIPTOR = "blackbox.local.test.v1";
    private static final Map<IBinder, Guest> guests = new LinkedHashMap<>();
    private static final ArrayDeque<JSONObject> logs = new ArrayDeque<>();
    private static final ThreadPoolExecutor ipc = new ThreadPoolExecutor(0, 2, 30, TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(2), r -> { Thread t = new Thread(r, "blackbox-test-ipc"); t.setDaemon(true); return t; });
    private static volatile String secret;
    private static volatile long expires;
    private static long sequence;
    private static TestServer server;
    private static Guest foreground;
    private static Guest treeGuest;
    private static long publicVersion;
    private static long guestVersion;
    private static boolean guestAttached;
    private static final IBinder sessionGate = new Binder() {
        @Override protected boolean onTransact(int code, Parcel input, Parcel output, int flags) {
            if (code != IBinder.FIRST_CALL_TRANSACTION) return false;
            input.enforceInterface(DESCRIPTOR);
            boolean accepted = authorized(input.readString());
            output.writeNoException();
            output.writeInt(accepted ? 1 : 0);
            return true;
        }
    };
    private TestRuntime() {}

    public static void init(Application app) { /* Off by default, including after process restart. */ }

    public static void enable(Context context) throws Exception {
        disable();
        byte[] random = new byte[32];
        new SecureRandom().nextBytes(random);
        secret = Base64.encodeToString(random, Base64.NO_WRAP | Base64.URL_SAFE);
        expires = SystemClock.elapsedRealtime() + TimeUnit.HOURS.toMillis(1);
        try {
            server = new TestServer();
            server.start(5000, true);
            android.os.Handler timer = new android.os.Handler(android.os.Looper.getMainLooper());
            String current = secret;
            timer.postDelayed(() -> {
                boolean same;
                synchronized (TestRuntime.class) { same = current.equals(secret); }
                if (same) disable();
            }, TimeUnit.HOURS.toMillis(1));
        } catch (Exception error) { disable(); throw error; }
    }
    public static void disable() {
        TestServer previous;
        synchronized (TestRuntime.class) {
            secret = null;
            expires = 0;
            guests.clear();
            foreground = null;
            treeGuest = null;
            publicVersion++;
            previous = server;
            server = null;
        }
        if (previous != null) previous.stop();
    }
    public static synchronized String token() {
        return secret != null && SystemClock.elapsedRealtime() < expires ? secret : null;
    }
    static synchronized boolean authorized(String value) {
        String current = token();
        return current != null && value != null && MessageDigest.isEqual(
                current.getBytes(java.nio.charset.StandardCharsets.UTF_8), value.getBytes(java.nio.charset.StandardCharsets.UTF_8));
    }
    static synchronized Bundle providerCall(String method, Bundle args) throws Exception {
        if (Binder.getCallingUid() != Process.myUid()) throw new SecurityException("Same UID required");
        Bundle out = new Bundle();
        String current = token();
        if (current == null) return out;
        if ("configuration".equals(method)) {
            out.putString("token", current);
            out.putLong("expires", expires);
            out.putInt("hostPid", Process.myPid());
            out.putBinder("gate", sessionGate);
            return out;
        }
        if (args == null || !authorized(args.getString("token"))) throw new SecurityException("Test session is not authorized");
        IBinder binder = args.getBinder("control");
        if (binder == null || !binder.isBinderAlive()) throw new IllegalArgumentException("Missing guest control");
        if ("register".equals(method)) {
            String pkg = args.getString("pkg");
            int user = args.getInt("user", -1);
            if (pkg == null || user < 0) throw new IllegalArgumentException("Missing guest identity");
            Guest guest = new Guest(binder, pkg, user, Binder.getCallingPid());
            binder.linkToDeath(() -> { synchronized (TestRuntime.class) {
                guests.remove(binder);
                if (foreground != null && foreground.binder == binder) foreground = null;
            } }, 0);
            guests.put(binder, guest);
        } else if ("foreground".equals(method)) {
            Guest guest = guests.get(binder);
            if (guest != null) foreground = guest;
        } else if ("background".equals(method)) {
            if (foreground != null && foreground.binder == binder) foreground = null;
        } else throw new IllegalArgumentException("Unknown provider method");
        out.putBoolean("accepted", true);
        return out;
    }

    public static synchronized void attachGuest(Application app, String pkg, int user) {
        if (app == null || pkg == null || guestAttached) return;
        guestAttached = true;
        Context host = BlackBoxCore.getContext();
        Uri authority = Uri.parse("content://" + BlackBoxCore.getHostPkg() + ".proxy_content_provider_testcontrol");
        app.registerActivityLifecycleCallbacks(new Application.ActivityLifecycleCallbacks() {
            private GuestControl control;
            private Bundle registration;
            private String connected;
            private boolean connect() {
                try {
                    Bundle config = host.getContentResolver().call(authority, "configuration", null, null);
                    String next = config == null ? null : config.getString("token");
                    if (next == null) { control = null; registration = null; connected = null; return false; }
                    if (next.equals(connected) && control != null) return true;
                    control = new GuestControl(app, next, config.getLong("expires"), config.getBinder("gate"), config.getInt("hostPid"));
                    Bundle args = new Bundle();
                    args.putString("token", next); args.putString("pkg", pkg); args.putInt("user", user); args.putBinder("control", control);
                    Bundle result = host.getContentResolver().call(authority, "register", null, args);
                    if (result == null || !result.getBoolean("accepted")) { control = null; connected = null; return false; }
                    registration = args; connected = next; return true;
                } catch (Exception ignored) { control = null; connected = null; return false; }
            }
            private void notifyState(String method) {
                if (registration == null) return;
                try { host.getContentResolver().call(authority, method, null, registration); }
                catch (Exception ignored) { control = null; connected = null; }
            }
            public void onActivityCreated(Activity a, Bundle b) {}
            public void onActivityStarted(Activity a) {}
            public void onActivityResumed(Activity a) { if (connect()) { control.resume(a); notifyState("foreground"); } }
            public void onActivityPaused(Activity a) { if (control != null) control.pause(a); notifyState("background"); }
            public void onActivityStopped(Activity a) {}
            public void onActivitySaveInstanceState(Activity a, Bundle b) {}
            public void onActivityDestroyed(Activity a) { if (control != null) control.pause(a); }
        });
    }

    static JSONObject route(String method, String path, JSONObject args, String requestToken) {
        try {
            if (!authorized(requestToken)) return failure("E_AUTH", "Local test token is absent, expired or revoked");
            BlackBoxCore core = BlackBoxCore.get();
            JSONObject data = new JSONObject();
            int user = args.optInt("userId", 0);
            if (user < 0) throw new IllegalArgumentException("userId must be nonnegative");
            if ("GET".equals(method) && "/v1/health".equals(path)) {
                data.put("adapter", "blackbox").put("port", 7801);
            } else if ("GET".equals(method) && "/v1/env/status".equals(path)) {
                data.put("state", "test_endpoint_ready").put("engine", "BlackBox").put("form", "in-process-vm");
                data.put("capabilitySet", new JSONArray(new String[]{"app:list", "app:state", "app:launch", "app:stop", "ui:tree", "ui:tap", "ui:input"}));
                data.put("note", "Endpoint state does not certify guest compatibility or engine readiness");
            } else if ("GET".equals(method) && "/v1/device".equals(path)) {
                data.put("sdk", android.os.Build.VERSION.SDK_INT).put("abi", android.os.Build.SUPPORTED_ABIS[0]);
                data.put("model", android.os.Build.MODEL).put("processBits", android.os.Build.VERSION.SDK_INT >= 23 ? (Process.is64Bit() ? 64 : 32) : JSONObject.NULL);
            } else if ("GET".equals(method) && "/v1/app/list".equals(path)) {
                List<android.content.pm.PackageInfo> installed = packageService().getInstalledPackages(0, user);
                if (installed == null) return failure("E_ENGINE_UNAVAILABLE", "Package service returned no result");
                JSONArray apps = new JSONArray();
                for (android.content.pm.PackageInfo info : installed) apps.put(info.packageName);
                data.put("packages", apps).put("userId", user);
            } else if ("GET".equals(method) && "/v1/app/state".equals(path)) {
                String pkg = required(args, "pkg");
                data.put("pkg", pkg).put("installed", packageService().isInstalled(pkg, user));
                synchronized (TestRuntime.class) {
                    data.put("foreground", foreground != null && foreground.user == user && pkg.equals(foreground.pkg));
                    data.put("state", data.getBoolean("foreground") ? "foreground" : "unknown");
                }
            } else if ("POST".equals(method) && "/v1/app/install".equals(path)) {
                java.io.File apk = new java.io.File(required(args, "path")).getCanonicalFile();
                if (!apk.isFile() || !apk.canRead()) throw new IllegalArgumentException("Readable APK file required");
                InstallResult result = core.installPackageAsUser(apk, user);
                if (!result.success) return failure("E_INSTALL", result.msg == null ? "Installation failed" : result.msg);
                data.put("pkg", result.packageName).put("installed", true);
            } else if ("POST".equals(method) && "/v1/app/launch".equals(path)) {
                String pkg = required(args, "pkg");
                if (!packageService().isInstalled(pkg, user)) return failure("E_NOT_INSTALLED", "Package is not installed in the sandbox");
                if (!core.launchApk(pkg, user)) return failure("E_LAUNCH", "BlackBox rejected launch");
                data.put("pkg", pkg).put("state", "launch_requested").put("verified", false);
            } else if ("POST".equals(method) && "/v1/app/stop".equals(path)) {
                String pkg = required(args, "pkg"); packageService().stopPackage(pkg, user);
                data.put("pkg", pkg).put("state", "stop_requested").put("verified", false);
            } else if (path.startsWith("/v1/ui/")) {
                if (!("GET".equals(method) && (path.endsWith("/tree") || path.endsWith("/find")))
                        && !("POST".equals(method) && (path.endsWith("/tap") || path.endsWith("/input")))) {
                    return failure("E_UNAVAILABLE", "This UI action is not implemented");
                }
                Guest target;
                boolean reading = "GET".equals(method);
                JSONObject guestArgs = new JSONObject(args.toString());
                synchronized (TestRuntime.class) {
                    target = foreground;
                    if (!reading) {
                        if (treeGuest == null || treeGuest != target || !args.has("transformVersion")
                                || args.getLong("transformVersion") != publicVersion) {
                            return failure("E_UI_TRANSFORM_STALE", "Read the current guest tree before input");
                        }
                        guestArgs.put("transformVersion", guestVersion);
                        treeGuest = null;
                        publicVersion++;
                    }
                }
                if (target == null || !target.binder.isBinderAlive()) return failure("E_GUEST_UNAVAILABLE", "Open a sandbox application after enabling the test session");
                JSONObject result = callGuest(target, path, guestArgs, requestToken);
                synchronized (TestRuntime.class) {
                    boolean contextCurrent = authorized(requestToken) && foreground == target;
                    if (reading && !contextCurrent) return failure("E_UI_TRANSFORM_STALE", "Guest or test session changed during read");
                    if (result.optBoolean("ok")) {
                        JSONObject body = result.getJSONObject("data");
                        if (reading) {
                            treeGuest = target;
                            guestVersion = body.getLong("transformVersion");
                            publicVersion++;
                        } else if (!contextCurrent) {
                            // The action already returned: a lifecycle change cannot undo it.
                            body.put("verified", false).put("contextChanged", true);
                        }
                        body.put("transformVersion", publicVersion);
                        body.put("pkg", target.pkg).put("userId", target.user);
                    }
                }
                return result;
            } else if ("GET".equals(method) && "/v1/log/read".equals(path)) {
                return logRead(args);
            } else return failure("E_UNAVAILABLE", "Interface is not implemented by this adapter");
            record(method + " " + path);
            return success(data);
        } catch (android.os.RemoteException error) { return failure("E_ENGINE_UNAVAILABLE", "BlackBox package service IPC failed"); }
        catch (Exception error) { return failure("E_TEST_AGENT", error.getMessage()); }
    }
    private static IBPackageManagerService packageService() throws android.os.RemoteException {
        IBPackageManagerService service = BlackBoxCore.getBPackageManager().getService();
        IBinder binder = service == null ? null : service.asBinder();
        if (binder == null || !binder.isBinderAlive()) throw new android.os.RemoteException("BlackBox package service is unavailable");
        return service;
    }
    private static JSONObject callGuest(Guest guest, String path, JSONObject args, String requestToken) throws Exception {
        Future<JSONObject> future = ipc.submit(() -> {
            if (!authorized(requestToken)) return failure("E_AUTH", "Test session was revoked before execution");
            synchronized (TestRuntime.class) {
                if (foreground != guest) return failure("E_UI_TRANSFORM_STALE", "Foreground guest changed before execution");
            }
            Parcel input = Parcel.obtain(), output = Parcel.obtain();
            try {
                input.writeInterfaceToken(DESCRIPTOR);
                input.writeString(requestToken);
                input.writeLong(SystemClock.elapsedRealtime() + 5000);
                input.writeString(path);
                input.writeString(args.toString());
                try {
                    if (!guest.binder.transact(IBinder.FIRST_CALL_TRANSACTION, input, output, 0)) throw new IllegalStateException("Guest control unavailable");
                    output.readException();
                    return new JSONObject(output.readString());
                } catch (Exception error) {
                    return failure("E_RESULT_UNKNOWN", "Guest IPC failed after dispatch; do not automatically replay this action");
                }
            } finally { input.recycle(); output.recycle(); }
        });
        try { return future.get(6, TimeUnit.SECONDS); }
        catch (java.util.concurrent.TimeoutException error) {
            future.cancel(false);
            return failure("E_RESULT_UNKNOWN", "Guest did not return a result; do not automatically replay this action");
        }
    }
    static String required(JSONObject args, String name) throws Exception {
        String value = args.getString(name);
        if (value.isEmpty()) throw new IllegalArgumentException(name + " is required");
        return value;
    }
    static JSONObject success(JSONObject data) {
        try { return new JSONObject().put("ok", true).put("data", data).put("error", JSONObject.NULL); }
        catch (Exception impossible) { throw new IllegalStateException(impossible); }
    }
    static JSONObject failure(String code, String message) {
        try {
            JSONObject error = new JSONObject().put("code", code).put("message", message == null ? code : message);
            if ("E_RESULT_UNKNOWN".equals(code)) error.put("details", new JSONObject().put("automaticReplay", false));
            return new JSONObject().put("ok", false).put("data", JSONObject.NULL).put("error", error);
        }
        catch (Exception impossible) { throw new IllegalStateException(impossible); }
    }
    private static synchronized void record(String route) throws Exception {
        logs.add(new JSONObject().put("seq", ++sequence).put("ts", System.currentTimeMillis())
                .put("level", "I").put("tag", "BlackBoxTest").put("msg", route));
        while (logs.size() > 200) logs.removeFirst();
    }
    private static synchronized JSONObject logRead(JSONObject args) throws Exception {
        long cursor = Long.parseLong(args.optString("cursor", "0"));
        int limit = Math.max(1, Math.min(200, args.optInt("limit", 50)));
        JSONArray entries = new JSONArray(); long next = cursor;
        for (JSONObject entry : logs) if (entry.getLong("seq") > cursor && entries.length() < limit) {
            entries.put(entry); next = entry.getLong("seq");
        }
        return success(new JSONObject().put("entries", entries).put("nextCursor", String.valueOf(next))
                .put("scope", "test-adapter-events").put("total", logs.size()));
    }
    private static final class Guest {
        final IBinder binder; final String pkg; final int user, pid;
        Guest(IBinder binder, String pkg, int user, int pid) { this.binder = binder; this.pkg = pkg; this.user = user; this.pid = pid; }
    }
}
