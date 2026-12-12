package com.onebitmonochrome.blacksbbox.testagent;

import android.app.Activity;
import android.app.Application;
import android.graphics.Rect;
import android.os.Binder;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.Parcel;
import android.os.Process;
import android.os.SystemClock;
import android.text.InputType;
import android.text.method.PasswordTransformationMethod;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.EditText;
import android.widget.TextView;
import java.lang.ref.WeakReference;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;

/** Executes UI work on the real guest's main looper using its Application callbacks. */
final class GuestControl extends Binder {
    private final Handler main = new Handler(Looper.getMainLooper());
    private final String token;
    private final long expires;
    private final IBinder gate;
    private final int hostPid;
    private WeakReference<Activity> current = new WeakReference<>(null);
    private long version;
    private String snapshot;
    GuestControl(Application app, String token, long expires, IBinder gate, int hostPid) {
        this.token = token;
        this.expires = expires;
        this.gate = gate;
        this.hostPid = hostPid;
        attachInterface(null, TestRuntime.DESCRIPTOR);
    }
    void resume(Activity activity) { current = new WeakReference<>(activity); invalidate(); }
    void pause(Activity activity) {
        if (current.get() == activity) { current.clear(); invalidate(); }
    }
    private void invalidate() { version++; snapshot = null; }
    @Override protected boolean onTransact(int code, Parcel input, Parcel output, int flags) {
        if (code == INTERFACE_TRANSACTION) { output.writeString(TestRuntime.DESCRIPTOR); return true; }
        if (code != IBinder.FIRST_CALL_TRANSACTION) return false;
        JSONObject result;
        try {
            if (hostPid <= 0 || Binder.getCallingPid() != hostPid) throw new SecurityException("Host process required");
            input.enforceInterface(TestRuntime.DESCRIPTOR);
            String supplied = input.readString();
            long deadline = input.readLong();
            String path = input.readString(), json = input.readString();
            if (supplied == null || !MessageDigest.isEqual(token.getBytes(StandardCharsets.UTF_8), supplied.getBytes(StandardCharsets.UTF_8))
                    || SystemClock.elapsedRealtime() >= expires) throw new SecurityException("Guest test session expired");
            if (json == null || json.length() > 65536) throw new IllegalArgumentException("Invalid guest request size");
            JSONObject args = new JSONObject(json);
            FutureTask<JSONObject> work = new FutureTask<>(() -> {
                if (SystemClock.elapsedRealtime() >= Math.min(deadline, expires)) return TestRuntime.failure("E_EXPIRED", "Request expired before execution");
                if (!sessionAllowed()) return TestRuntime.failure("E_AUTH", "Test session was revoked before guest execution");
                try { return handle(path, args); }
                catch (UiFailure error) { return TestRuntime.failure(error.code, error.getMessage()); }
                catch (Exception error) { return TestRuntime.failure("E_GUEST_UI", error.getMessage()); }
            });
            long remaining = Math.min(4000, deadline - SystemClock.elapsedRealtime());
            if (remaining <= 0) throw new IllegalStateException("Request deadline elapsed");
            main.post(work);
            try { result = work.get(remaining, TimeUnit.MILLISECONDS); }
            catch (java.util.concurrent.TimeoutException error) {
                work.cancel(false);
                main.removeCallbacks(work);
                result = TestRuntime.failure("E_RESULT_UNKNOWN", "Guest UI did not complete; do not automatically replay this action");
            }
            if (result.toString().getBytes(StandardCharsets.UTF_8).length > 192 * 1024) {
                result = TestRuntime.failure("E_TREE_TOO_LARGE", "Guest response exceeds bounded IPC size");
            }
        } catch (Exception error) { result = TestRuntime.failure("E_GUEST_CONTROL", error.getMessage()); }
        output.writeNoException();
        output.writeString(result.toString());
        return true;
    }
    private boolean sessionAllowed() {
        if (gate == null || !gate.isBinderAlive()) return false;
        Parcel input = Parcel.obtain(), output = Parcel.obtain();
        try {
            input.writeInterfaceToken(TestRuntime.DESCRIPTOR); input.writeString(token);
            if (!gate.transact(IBinder.FIRST_CALL_TRANSACTION, input, output, 0)) return false;
            output.readException(); return output.readInt() == 1;
        } catch (Exception denied) { return false; }
        finally { input.recycle(); output.recycle(); }
    }
    private JSONObject handle(String path, JSONObject args) throws Exception {
        Activity activity = current.get();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) throw new UiFailure("E_GUEST_UNAVAILABLE", "No resumed guest Activity");
        if ((activity.getWindow().getAttributes().flags & WindowManager.LayoutParams.FLAG_SECURE) != 0) {
            throw new UiFailure("E_SECURE_WINDOW", "Secure windows are not exposed to the test adapter");
        }
        View root = activity.getWindow().getDecorView();
        if (!root.hasWindowFocus()) throw new UiFailure("E_GUEST_WINDOW_UNAVAILABLE", "Guest Activity is covered by another window; handle the visible dialog first");
        JSONArray nodes = new JSONArray();
        walk(root, nodes, 0, 0);
        String signature = activity.getClass().getName() + ":" + activity.getResources().getConfiguration().orientation + ":" + nodes;
        if ("/v1/ui/tree".equals(path) || "/v1/ui/find".equals(path)) {
            if (!signature.equals(snapshot)) { version++; snapshot = signature; }
            JSONArray resultNodes = nodes;
            if (path.endsWith("/find")) {
                resultNodes = new JSONArray();
                for (int i = 0; i < nodes.length(); i++) {
                    JSONObject node = nodes.getJSONObject(i);
                    if ((!args.has("rid") || args.getString("rid").equals(node.optString("rid")))
                            && (!args.has("text") || args.getString("text").equals(node.optString("text")))
                            && (!args.has("class") || args.getString("class").equals(node.optString("class")))) resultNodes.put(node);
                }
            }
            int[] location = new int[2]; root.getLocationOnScreen(location);
            JSONObject data = new JSONObject().put("transformVersion", version).put("page", activity.getClass().getName())
                    .put("nodes", resultNodes).put("pid", Process.myPid()).put("scope", "sandbox-guest")
                    .put("displayId", activity.getWindowManager().getDefaultDisplay().getDisplayId())
                    .put("screen", new JSONArray(new int[]{root.getWidth(), root.getHeight()}))
                    .put("origin", new JSONArray(location));
            if (path.endsWith("/find")) data.put("matches", resultNodes);
            return TestRuntime.success(data);
        }
        if (!args.has("transformVersion") || args.getLong("transformVersion") != version || !signature.equals(snapshot)) {
            invalidate();
            throw new UiFailure("E_UI_TRANSFORM_STALE", "Read the guest view tree again before injecting input");
        }
        JSONObject data = new JSONObject().put("pid", Process.myPid()).put("scope", "sandbox-guest");
        if (path.endsWith("/tap")) {
            double sx = args.getDouble("x"), sy = args.getDouble("y");
            int[] origin = new int[2]; root.getLocationOnScreen(origin);
            float x = (float) (sx - origin[0]), y = (float) (sy - origin[1]);
            if (Double.isNaN(sx) || Double.isInfinite(sx) || Double.isNaN(sy) || Double.isInfinite(sy) || x < 0 || y < 0 || x >= root.getWidth() || y >= root.getHeight()) {
                throw new IllegalArgumentException("Tap is outside guest window bounds");
            }
            long now = SystemClock.uptimeMillis();
            MotionEvent down = MotionEvent.obtain(now, now, MotionEvent.ACTION_DOWN, x, y, 0);
            MotionEvent up = MotionEvent.obtain(now, now + 1, MotionEvent.ACTION_UP, x, y, 0);
            boolean delivered;
            try { delivered = root.dispatchTouchEvent(down); delivered = root.dispatchTouchEvent(up) || delivered; }
            catch (Exception error) { throw new UiFailure("E_RESULT_UNKNOWN", "Guest touch failed after dispatch; do not automatically replay this action"); }
            finally { down.recycle(); up.recycle(); }
            data.put("delivered", delivered).put("verified", false);
        } else if (path.endsWith("/input")) {
            View target = activity.getCurrentFocus();
            if (args.has("rid")) {
                java.util.ArrayList<View> matches = new java.util.ArrayList<>();
                findById(root, args.getString("rid"), matches);
                if (matches.size() != 1) throw new IllegalArgumentException("rid must resolve to one guest view");
                target = matches.get(0);
            }
            if (!(target instanceof EditText) || !target.isEnabled() || !target.isShown()) throw new IllegalArgumentException("An enabled guest EditText is required");
            EditText edit = (EditText) target;
            if (sensitive(edit)) throw new UiFailure("E_SENSITIVE_INPUT", "Password fields require user interaction");
            String text = args.getString("text");
            String mode = args.optString("mode", "replace");
            if (!"replace".equals(mode) && !"append".equals(mode)) throw new IllegalArgumentException("Unknown input mode");
            if (text.length() > 8192) throw new IllegalArgumentException("Input too long");
            if ("append".equals(mode)) text = edit.getText().toString() + text;
            try {
                edit.requestFocus();
                edit.setText(text);
                data.put("delivered", true).put("verified", text.contentEquals(edit.getText()));
            } catch (Exception error) {
                throw new UiFailure("E_RESULT_UNKNOWN", "Guest input failed after dispatch; do not automatically replay this action");
            }
        } else throw new UiFailure("E_UNAVAILABLE", "This guest action is unavailable");
        invalidate();
        data.put("transformVersion", version);
        return TestRuntime.success(data);
    }
    private static boolean sensitive(TextView view) {
        int type = view.getInputType();
        int kind = type & InputType.TYPE_MASK_CLASS, variation = type & InputType.TYPE_MASK_VARIATION;
        return view.getTransformationMethod() instanceof PasswordTransformationMethod
                || (kind == InputType.TYPE_CLASS_TEXT && (variation == InputType.TYPE_TEXT_VARIATION_PASSWORD
                || variation == InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD || variation == InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD))
                || (kind == InputType.TYPE_CLASS_NUMBER && variation == InputType.TYPE_NUMBER_VARIATION_PASSWORD);
    }
    private static void walk(View view, JSONArray nodes, int depth, int parent) throws Exception {
        if (depth > 48 || nodes.length() >= 512) throw new UiFailure("E_TREE_TOO_LARGE", "Guest hierarchy exceeds bounded tree size");
        if (!view.isShown()) return;
        int index = nodes.length();
        Rect rect = new Rect(); view.getGlobalVisibleRect(rect);
        boolean password = view instanceof TextView && sensitive((TextView) view);
        String text = !password && view instanceof TextView ? ((TextView) view).getText().toString() : "";
        CharSequence description = password ? null : view.getContentDescription();
        JSONObject node = new JSONObject().put("id", "n" + index).put("parent", parent).put("rid", resourceId(view))
                .put("class", view.getClass().getName()).put("text", bounded(text)).put("desc", bounded(description == null ? "" : description.toString()))
                .put("bounds", new JSONArray(new int[]{rect.left, rect.top, rect.right, rect.bottom}))
                .put("clickable", view.isClickable()).put("enabled", view.isEnabled()).put("selected", view.isSelected())
                .put("focused", view.isFocused()).put("password", password);
        nodes.put(node);
        if (view instanceof ViewGroup) {
            ViewGroup group = (ViewGroup) view;
            for (int i = 0; i < group.getChildCount(); i++) walk(group.getChildAt(i), nodes, depth + 1, index);
        }
    }
    private static String resourceId(View view) {
        try { return view.getId() == View.NO_ID ? "" : view.getResources().getResourceName(view.getId()); }
        catch (Exception ignored) { return ""; }
    }
    private static void findById(View view, String rid, java.util.List<View> matches) {
        if (rid.equals(resourceId(view))) matches.add(view);
        if (view instanceof ViewGroup) {
            ViewGroup group = (ViewGroup) view;
            for (int i = 0; i < group.getChildCount(); i++) findById(group.getChildAt(i), rid, matches);
        }
    }
    private static String bounded(String text) { return text.length() > 256 ? text.substring(0, 256) : text; }
    private static final class UiFailure extends Exception {
        final String code;
        UiFailure(String code, String message) { super(message); this.code = code; }
    }
}
