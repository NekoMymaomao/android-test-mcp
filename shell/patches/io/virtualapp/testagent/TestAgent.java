package io.virtualapp.testagent;

import android.app.Activity;
import android.app.Application;
import android.content.Context;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;

import com.lody.virtual.client.core.VirtualCore;
import com.lody.virtual.remote.InstalledAppInfo;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.util.List;
import java.util.Map;

/**
 * 测试能力插件：注入 VirtualApp 壳进程，提供与 Node Agent 同形的文本接口。
 * 被测 app 跑在同进程，树/点击/安装全部进程内完成，不依赖宿主无障碍/Shizuku/pm。
 *
 * 调用方式（壳进程内）：TestAgent.handle("ui_dump", jsonArgs) -> jsonResult
 */
public final class TestAgent {
    public static final String TAG = "VATestAgent";
    private static volatile Activity sTop;

    private TestAgent() {}

    /** 在 VApp.onCreate 里调用：用标准生命周期回调追踪被测 app 的顶层 Activity。 */
    public static void init(Application app) {
        LogRing.init();
        app.registerActivityLifecycleCallbacks(new Application.ActivityLifecycleCallbacks() {
            @Override public void onActivityCreated(Activity a, Bundle b) { sTop = a; }
            @Override public void onActivityStarted(Activity a) { sTop = a; }
            @Override public void onActivityResumed(Activity a) { sTop = a; }
            @Override public void onActivityPaused(Activity a) {}
            @Override public void onActivityStopped(Activity a) { if (sTop == a) sTop = null; }
            @Override public void onActivitySaveInstanceState(Activity a, Bundle b) {}
            @Override public void onActivityDestroyed(Activity a) { if (sTop == a) sTop = null; }
        });
    }

    /** 统一入口：action -> JSON 结果字符串。 */
    public static String handle(String action, String argsJson) {
        try {
            JSONObject a = argsJson == null || argsJson.isEmpty() ? new JSONObject() : new JSONObject(argsJson);
            JSONObject r = new JSONObject();
            switch (action) {
                case "env_status": {
                    r.put("state", "running");
                    r.put("form", "in-process-vm");
                    r.put("engine", "VirtualApp");
                    r.put("sdk", Build.VERSION.SDK_INT);
                    r.put("installedCount", VirtualCore.get().getInstalledAppCount());
                    break;
                }
                case "app_install": {
                    String path = a.optString("path", "");
                    if (path.isEmpty()) throw new IllegalArgumentException("path 必填");
                    if (!new File(path).exists()) throw new IllegalArgumentException("APK 不存在: " + path);
                    Object res = VirtualCore.get().installPackage(path, 0);
                    r.put("path", path);
                    r.put("result", String.valueOf(res));
                    break;
                }
                case "app_state": {
                    String pkg = a.optString("pkg", "");
                    InstalledAppInfo info = VirtualCore.get().getInstalledAppInfo(pkg, 0);
                    r.put("pkg", pkg);
                    r.put("installed", info != null);
                    break;
                }
                case "app_list": {
                    List<InstalledAppInfo> apps = VirtualCore.get().getInstalledApps(0);
                    JSONArray arr = new JSONArray();
                    if (apps != null) for (InstalledAppInfo i : apps) arr.put(i.packageName);
                    r.put("packages", arr);
                    break;
                }
                case "ui_dump": {
                    Activity top = topActivity();
                    if (top == null) throw new IllegalStateException("没有前台 Activity");
                    JSONArray nodes = new JSONArray();
                    View root = top.getWindow().getDecorView().getRootView();
                    walk(root, nodes, 0);
                    r.put("transformVersion", 1);
                    r.put("page", top.getClass().getName());
                    r.put("nodes", nodes);
                    break;
                }
                case "ui_tap": {
                    Activity top = topActivity();
                    if (top == null) throw new IllegalStateException("没有前台 Activity");
                    float x = (float) a.optDouble("x", 0);
                    float y = (float) a.optDouble("y", 0);
                    long down = android.os.SystemClock.uptimeMillis();
                    android.view.MotionEvent ev = android.view.MotionEvent.obtain(
                            down, down, android.view.MotionEvent.ACTION_DOWN, x, y, 0);
                    top.getWindow().getDecorView().dispatchTouchEvent(ev);
                    ev.recycle();
                    ev = android.view.MotionEvent.obtain(
                            down, down + 10, android.view.MotionEvent.ACTION_UP, x, y, 0);
                    top.getWindow().getDecorView().dispatchTouchEvent(ev);
                    ev.recycle();
                    r.put("delivered", true).put("x", x).put("y", y);
                    break;
                }
                case "ui_input": {
                    String text = a.optString("text", "");
                    // 同进程：给焦点 View 直接 setText（TextView/EditText 都是 TextView 子类）
                    View focused = null;
                    Activity top = topActivity();
                    if (top != null) focused = top.getCurrentFocus();
                    if (focused instanceof TextView) {
                        ((TextView) focused).setText(text);
                        r.put("ok", true).put("verified", true);
                    } else {
                        r.put("ok", false).put("verified", false).put("note", "无焦点 TextView");
                    }
                    break;
                }
                case "log_read": {
                    return LogRing.read(a.optString("cursor", "0"), a.optInt("limit", 50)).toString();
                }
                case "log_push": {
                    LogRing.push(a.optString("level", "I"), a.optString("tag", "VA"), a.optString("msg", ""));
                    r.put("pushed", true);
                    break;
                }
                case "crash_list": {
                    r.put("crashes", LogRing.crashes());
                    break;
                }
                default:
                    throw new IllegalArgumentException("未知 action: " + action);
            }
            r.put("ok", true);
            return r.toString();
        } catch (Throwable e) {
            Log.e(TAG, "handle " + action + " failed", e);
            try {
                JSONObject err = new JSONObject();
                err.put("ok", false);
                JSONObject eo = new JSONObject();
                eo.put("code", "E_TEST_AGENT");
                eo.put("message", String.valueOf(e.getMessage()));
                err.put("error", eo);
                return err.toString();
            } catch (Throwable ignored) { return "{\"ok\":false}"; }
        }
    }

    /** 顶层 Activity（由 init() 注册的生命周期回调维护）。 */
    private static Activity topActivity() {
        return sTop;
    }

    /** 递归视图树：只保留可交互/有 id/有文本的节点，输出与 uiautomator 同形。 */
    private static void walk(View v, JSONArray out, int depth) {
        if (depth > 40) return;
        try {
            JSONObject n = new JSONObject();
            int[] loc = new int[2];
            v.getLocationOnScreen(loc);
            String id = "";
            if (v.getId() != android.view.View.NO_ID) {
                try { id = v.getResources().getResourceEntryName(v.getId()); } catch (Throwable ignored) {}
            }
            String text = v instanceof TextView ? String.valueOf(((TextView) v).getText()) : "";
            n.put("rid", id);
            n.put("class", v.getClass().getSimpleName());
            n.put("text", text);
            n.put("bounds", new int[]{loc[0], loc[1], loc[0] + v.getWidth(), loc[1] + v.getHeight()});
            n.put("clickable", v.isClickable());
            n.put("enabled", v.isEnabled());
            if (v.isClickable() || !id.isEmpty() || !text.isEmpty()) out.put(n);
            if (v instanceof ViewGroup) {
                ViewGroup g = (ViewGroup) v;
                for (int i = 0; i < g.getChildCount(); i++) walk(g.getChildAt(i), out, depth + 1);
            }
        } catch (Throwable ignored) {}
    }
}
