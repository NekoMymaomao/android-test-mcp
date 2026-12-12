package com.onebitmonochrome.blacksbbox.testagent;

import android.os.Binder;
import android.os.Bundle;
import android.os.IBinder;
import android.os.Parcel;
import android.os.RemoteException;
import java.lang.reflect.Field;
import java.util.Collections;
import java.util.List;
import org.json.JSONObject;
import top.niunaijun.blackbox.BlackBoxCore;
import top.niunaijun.blackbox.core.system.pm.IBPackageManagerService;

/** Executable regression checks against the unchanged TestRuntime source. */
public final class RuntimeRegression {
    private static final String TOKEN = "runtime-regression-token";
    private static final String PKG = "com.example.guest";
    private static final int USER = 0;
    private static int cases;

    private RuntimeRegression() {}

    public static void main(String[] args) throws Exception {
        testAuthorization();
        testMutationResults();
        testReadResults();
        testPackageIpcBoundaries();
        TestRuntime.disable();
        System.out.println("RuntimeRegression: " + cases + " cases passed");
    }

    private static void authorize(String token, long expiry) throws Exception {
        Field secret = TestRuntime.class.getDeclaredField("secret");
        Field expires = TestRuntime.class.getDeclaredField("expires");
        secret.setAccessible(true);
        expires.setAccessible(true);
        secret.set(null, token);
        expires.setLong(null, expiry);
    }

    private static GuestBinder session() throws Exception {
        TestRuntime.disable();
        authorize(TOKEN, android.os.SystemClock.elapsedRealtime() + 60_000);
        GuestBinder guest = new GuestBinder();
        provider("register", guest);
        provider("foreground", guest);
        return guest;
    }

    private static void testAuthorization() throws Exception {
        TestRuntime.disable();
        assertError(route("GET", "/v1/health", new JSONObject()), "E_AUTH", "disabled session");
        session();
        assertError(TestRuntime.route("GET", "/v1/health", new JSONObject(), "wrong-token"),
                "E_AUTH", "incorrect token");
        assertError(TestRuntime.route("GET", "/v1/health", new JSONObject(), null),
                "E_AUTH", "missing token");
        assertOk(route("GET", "/v1/health", new JSONObject()), "authorized route");
        authorize(TOKEN, android.os.SystemClock.elapsedRealtime() - 1);
        assertError(route("GET", "/v1/health", new JSONObject()), "E_AUTH", "expired session");
        cases += 5;
    }

    private static void testMutationResults() throws Exception {
        for (String path : new String[]{"/v1/ui/tap", "/v1/ui/input"}) {
            for (Change change : Change.values()) {
                for (Outcome outcome : Outcome.values()) {
                    GuestBinder guest = session();
                    JSONObject tree = route("GET", "/v1/ui/tree", new JSONObject());
                    assertOk(tree, "initial tree read");
                    long transform = tree.getJSONObject("data").getLong("transformVersion");
                    guest.change = change;
                    guest.outcome = outcome;
                    String label = path + " " + change + " " + outcome;
                    JSONObject mutation = route("POST", path, new JSONObject()
                            .put("transformVersion", transform).put("x", 1).put("y", 1).put("text", "hello"));
                    assertTrue(guest.transactions == 2, label + " dispatched exactly once after tree");
                    if (outcome == Outcome.SUCCESS) {
                        assertOk(mutation, label + " preserves completed mutation");
                        JSONObject data = mutation.getJSONObject("data");
                        assertTrue("returned".equals(data.getString("sentinel")), label + " preserves guest data");
                        assertTrue(PKG.equals(data.getString("pkg")), label + " retains original guest identity");
                        assertTrue(data.getLong("userId") == USER, label + " retains original guest user");
                        if (change != Change.NONE) {
                            assertTrue(data.getBoolean("contextChanged"), label + " marks changed context");
                            assertTrue(!data.getBoolean("verified"), label + " cannot remain verified");
                        } else {
                            assertTrue(!data.has("contextChanged"), label + " stable context stays unmarked");
                        }
                    } else {
                        String expected = outcome == Outcome.GUEST_ERROR ? "E_GUEST_UI" : "E_RESULT_UNKNOWN";
                        assertError(mutation, expected, label + " preserves error instead of stale transform");
                        if (outcome == Outcome.GUEST_ERROR || outcome == Outcome.GUEST_UNKNOWN)
                            assertTrue("guest result".equals(mutation.getJSONObject("error").getString("message")),
                                    label + " preserves guest error message");
                    }
                    cases++;
                }
            }
        }
    }

    private static void testReadResults() throws Exception {
        for (String path : new String[]{"/v1/ui/tree", "/v1/ui/find"}) {
            for (Change change : Change.values()) {
                for (Outcome outcome : new Outcome[]{Outcome.SUCCESS, Outcome.GUEST_UNKNOWN}) {
                    GuestBinder guest = session();
                    guest.change = change;
                    guest.outcome = outcome;
                    String label = path + " " + change + " " + outcome;
                    JSONObject result = route("GET", path, new JSONObject());
                    assertTrue(guest.transactions == 1, label + " dispatched exactly once");
                    if (change != Change.NONE)
                        assertError(result, "E_UI_TRANSFORM_STALE", label + " rejects changed read context");
                    else if (outcome == Outcome.SUCCESS) {
                        assertOk(result, label + " stable read succeeds");
                        assertTrue(result.getJSONObject("data").getLong("transformVersion") > 0,
                                label + " has public transform version");
                    } else assertError(result, "E_RESULT_UNKNOWN", label + " preserves stable read error");
                    cases++;
                }
            }
        }
    }

    private static void testPackageIpcBoundaries() throws Exception {
        session();
        BlackBoxCore.PACKAGES.service = null;
        packageError("GET", "/v1/app/list", "null package service");
        FakePackageService service = new FakePackageService();
        BlackBoxCore.PACKAGES.service = service;
        service.nullBinder = true;
        packageError("GET", "/v1/app/list", "null package binder");
        service.nullBinder = false;
        service.binderAlive = false;
        packageError("GET", "/v1/app/list", "dead package binder");
        assertTrue(service.listCalls == 0, "unavailable binder cannot reach package list method");
        service.binderAlive = true;
        service.throwOnList = true;
        packageError("GET", "/v1/app/list", "getInstalledPackages RemoteException");
        service.throwOnList = false;
        service.list = null;
        packageError("GET", "/v1/app/list", "null package list");
        service.list = Collections.emptyList();
        JSONObject empty = route("GET", "/v1/app/list", packageArgs());
        assertOk(empty, "valid empty package list succeeds");
        assertTrue(empty.getJSONObject("data").getJSONArray("packages").length() == 0,
                "valid empty package list remains empty");
        cases++;
        android.content.pm.PackageInfo info = new android.content.pm.PackageInfo();
        info.packageName = PKG;
        service.list = Collections.singletonList(info);
        JSONObject populated = route("GET", "/v1/app/list", packageArgs());
        assertOk(populated, "valid populated package list succeeds");
        assertTrue(PKG.equals(populated.getJSONObject("data").getJSONArray("packages").get(0)),
                "package list preserves returned package name");
        cases++;
        service.throwOnState = true;
        packageError("GET", "/v1/app/state", "isInstalled RemoteException");
        packageError("POST", "/v1/app/launch", "launch installed check RemoteException");
        service.throwOnState = false;
        service.throwOnStop = true;
        packageError("POST", "/v1/app/stop", "stopPackage RemoteException");
        service.throwOnStop = false;
        JSONObject state = route("GET", "/v1/app/state", packageArgs());
        assertOk(state, "valid absent package state succeeds");
        assertTrue(!state.getJSONObject("data").getBoolean("installed"), "valid installed=false retained");
        assertOk(route("POST", "/v1/app/stop", packageArgs()), "valid stop succeeds");
        assertTrue(service.listCalls == 4 && service.stateCalls == 3 && service.stopCalls == 2,
                "package routes reached direct service methods");
        cases += 2;
    }

    private static JSONObject packageArgs() {
        return new JSONObject().put("userId", USER).put("pkg", PKG);
    }
    private static void packageError(String method, String path, String label) {
        assertError(route(method, path, packageArgs()), "E_ENGINE_UNAVAILABLE", label);
        cases++;
    }
    private static void provider(String method, GuestBinder guest) throws Exception {
        Bundle args = new Bundle();
        args.putString("token", TOKEN);
        args.putString("pkg", PKG);
        args.putInt("user", USER);
        args.putBinder("control", guest);
        assertTrue(TestRuntime.providerCall(method, args).getBoolean("accepted"), method + " accepted");
    }
    private static JSONObject route(String method, String path, JSONObject args) {
        return TestRuntime.route(method, path, args, TOKEN);
    }
    private static void assertOk(JSONObject result, String message) {
        assertTrue(result.getBoolean("ok"), message + ": " + result);
    }
    private static void assertError(JSONObject result, String code, String message) {
        assertTrue(!result.getBoolean("ok"), message + ": " + result);
        assertTrue(result.get("data") == JSONObject.NULL, message + " must not return successful data");
        assertTrue(code.equals(result.getJSONObject("error").getString("code")),
                message + " expected " + code + ": " + result);
    }
    private static void assertTrue(boolean condition, String message) {
        if (!condition) throw new AssertionError(message);
    }

    private enum Change { NONE, BACKGROUND, REPLACEMENT, REVOKED, TOKEN_ROTATED }
    private enum Outcome { SUCCESS, GUEST_UNKNOWN, GUEST_ERROR, IPC_FALSE, IPC_EXCEPTION, MALFORMED }

    private static final class GuestBinder extends Binder {
        Change change = Change.NONE;
        Outcome outcome = Outcome.SUCCESS;
        int transactions;

        @Override protected boolean onTransact(int code, Parcel input, Parcel output, int flags) throws RemoteException {
            assertTrue(code == IBinder.FIRST_CALL_TRANSACTION, "guest transaction code");
            input.enforceInterface(TestRuntime.DESCRIPTOR);
            assertTrue(TOKEN.equals(input.readString()), "guest receives authorization token");
            assertTrue(input.readLong() > android.os.SystemClock.elapsedRealtime(), "guest deadline is in future");
            String path = input.readString();
            JSONObject args = new JSONObject(input.readString());
            if (path.endsWith("/tap") || path.endsWith("/input"))
                assertTrue(args.getLong("transformVersion") == 7, "guest receives its own transform version");
            transactions++;
            try {
                switch (change) {
                    case BACKGROUND: provider("background", this); break;
                    case REPLACEMENT:
                        GuestBinder next = new GuestBinder();
                        provider("register", next);
                        provider("foreground", next);
                        break;
                    case REVOKED: TestRuntime.disable(); break;
                    case TOKEN_ROTATED:
                        authorize("replacement-token", android.os.SystemClock.elapsedRealtime() + 60_000);
                        break;
                    default: break;
                }
            } catch (Exception error) { throw new AssertionError(error); }
            if (outcome == Outcome.IPC_FALSE) return false;
            if (outcome == Outcome.IPC_EXCEPTION) throw new RemoteException("guest reply lost");
            output.writeNoException();
            if (outcome == Outcome.MALFORMED) output.writeString("not-json");
            else if (outcome == Outcome.GUEST_UNKNOWN || outcome == Outcome.GUEST_ERROR)
                output.writeString(TestRuntime.failure(outcome == Outcome.GUEST_UNKNOWN ? "E_RESULT_UNKNOWN" : "E_GUEST_UI",
                        "guest result").toString());
            else output.writeString(TestRuntime.success(new JSONObject().put("transformVersion", 7)
                    .put("sentinel", "returned").put("delivered", true).put("verified", true)).toString());
            return true;
        }
    }

    private static final class FakePackageService implements IBPackageManagerService {
        boolean nullBinder;
        boolean binderAlive = true;
        boolean throwOnList, throwOnState, throwOnStop;
        int listCalls, stateCalls, stopCalls;
        List<android.content.pm.PackageInfo> list = Collections.emptyList();
        final IBinder binder = new Binder() {
            @Override public boolean isBinderAlive() { return binderAlive; }
        };
        @Override public IBinder asBinder() { return nullBinder ? null : binder; }
        @Override public List<android.content.pm.PackageInfo> getInstalledPackages(int flags, int user) throws RemoteException {
            assertTrue(flags == 0 && user == USER, "package list arguments");
            listCalls++;
            if (throwOnList) throw new RemoteException("package list IPC failed");
            return list;
        }
        @Override public boolean isInstalled(String pkg, int user) throws RemoteException {
            assertTrue(PKG.equals(pkg) && user == USER, "package state arguments");
            stateCalls++;
            if (throwOnState) throw new RemoteException("package state IPC failed");
            return false;
        }
        @Override public void stopPackage(String pkg, int user) throws RemoteException {
            assertTrue(PKG.equals(pkg) && user == USER, "package stop arguments");
            stopCalls++;
            if (throwOnStop) throw new RemoteException("package stop IPC failed");
        }
    }
}
