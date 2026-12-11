package io.virtualapp.testagent;

import android.os.Process;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.LinkedList;
import java.util.Locale;

/**
 * 进程内日志采集：环形缓冲（内存恒定，不会 OOM）+ 崩溃钩子 + logcat 补读。
 * 被测 app 与壳同进程，因此这里的 pid 就是被测 app 的 pid，无需宿主 shell 权限。
 */
public final class LogRing {
    private static final int MAX = 2000;              // 环形上限，恒定内存
    private static final int MAX_CRASH = 50;
    private static final LinkedList<JSONObject> RING = new LinkedList<JSONObject>();
    private static final LinkedList<JSONObject> CRASHES = new LinkedList<JSONObject>();
    private static final SimpleDateFormat TS = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
    private static long seq = 0;
    private static Thread.UncaughtExceptionHandler PREVIOUS;

    private LogRing() {}

    /** 在 VApp.onCreate 调用：装崩溃钩子，把被测 app 的未捕获异常写进 crash 列表。 */
    public static synchronized void init() {
        if (PREVIOUS != null) return; // 幂等
        PREVIOUS = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler(new Thread.UncaughtExceptionHandler() {
            @Override
            public void uncaughtException(Thread t, Throwable e) {
                JSONObject c = new JSONObject();
                try {
                    c.put("seq", nextSeq());
                    c.put("ts", now());
                    c.put("thread", t.getName());
                    c.put("type", e.getClass().getName());
                    c.put("message", String.valueOf(e.getMessage()));
                    c.put("stack", stack(e));
                    c.put("pid", Process.myPid());
                    synchronized (CRASHES) {
                        CRASHES.addFirst(c);
                        while (CRASHES.size() > MAX_CRASH) CRASHES.removeLast();
                    }
                    push("E", "FATAL", String.valueOf(e));
                } catch (Throwable ignored) {}
                if (PREVIOUS != null) PREVIOUS.uncaughtException(t, e);
            }
        });
    }

    /** 写一条日志到环形缓冲（供壳与被测 app 通过反射/SDK 调用）。 */
    public static void push(String level, String tag, String msg) {
        try {
            JSONObject e = new JSONObject();
            e.put("seq", nextSeq());
            e.put("ts", now());
            e.put("level", level == null ? "I" : level);
            e.put("tag", tag == null ? "" : tag);
            e.put("msg", msg == null ? "" : msg);
            e.put("pid", Process.myPid());
            e.put("tid", Thread.currentThread().getId());
            synchronized (RING) {
                RING.addLast(e);
                while (RING.size() > MAX) RING.removeFirst();
            }
        } catch (Throwable ignored) {}
    }

    /**
     * 增量读日志。cursor 是上一次返回的 nextCursor（seq 数字）。
     * 先从内存环形缓冲取，再用 logcat --pid 补读系统日志（应用域可读自己 pid）。
     */
    public static JSONObject read(String cursor, int limit) {
        JSONObject out = new JSONObject();
        JSONArray arr = new JSONArray();
        long from = parseLong(cursor, 0);
        int taken = 0;
        try {
            synchronized (RING) {
                for (JSONObject e : RING) {
                    long s = e.optLong("seq", 0);
                    if (s > from && taken < limit) { arr.put(e); taken++; }
                }
            }
            if (taken < limit) {
                JSONArray sys = logcatPid(limit - taken, from);
                for (int i = 0; i < sys.length(); i++) arr.put(sys.get(i));
            }
        } catch (Throwable ignored) {}
        try {
            out.put("entries", arr);
            out.put("nextCursor", String.valueOf(maxSeq(from)));
            out.put("total", seq);
            out.put("scope", "in-process");
            out.put("pid", Process.myPid());
        } catch (Throwable ignored) {}
        return out;
    }

    /** 崩溃列表（最新在前）。 */
    public static JSONArray crashes() {
        JSONArray arr = new JSONArray();
        synchronized (CRASHES) { for (JSONObject c : CRASHES) arr.put(c); }
        return arr;
    }

    private static JSONArray logcatPid(int limit, long after) {
        JSONArray arr = new JSONArray();
        java.lang.Process p = null;
        try {
            // 只读本进程 pid 的日志，应用域允许；失败则静默返回空（内存缓冲仍可用）
            p = Runtime.getRuntime().exec(new String[]{
                    "logcat", "-d", "-t", String.valueOf(Math.max(limit, 50)),
                    "--pid=" + Process.myPid()});
            BufferedReader br = new BufferedReader(new InputStreamReader(p.getInputStream(), "UTF-8"));
            String line;
            while ((line = br.readLine()) != null) {
                try {
                    JSONObject e = new JSONObject();
                    e.put("ts", now());
                    e.put("level", levelOf(line));
                    e.put("tag", "logcat");
                    e.put("msg", line);
                    e.put("pid", Process.myPid());
                    e.put("source", "logcat");
                    arr.put(e);
                } catch (Throwable ignored) {}
            }
            br.close();
        } catch (Throwable ignored) {
        } finally {
            if (p != null) try { p.destroy(); } catch (Throwable ignored) {}
        }
        return arr;
    }

    private static String levelOf(String line) {
        if (line == null || line.length() == 0) return "I";
        char c = line.charAt(0);
        if (c == 'E' || c == 'W' || c == 'I' || c == 'D' || c == 'V' || c == 'F') return String.valueOf(c);
        return "I";
    }

    private static String stack(Throwable e) {
        StringBuilder sb = new StringBuilder();
        StackTraceElement[] es = e.getStackTrace();
        int n = Math.min(es == null ? 0 : es.length, 20); // 截断 20 帧，避免超长
        for (int i = 0; i < n; i++) sb.append(es[i].toString()).append('\n');
        return sb.toString();
    }

    private static synchronized long nextSeq() { return ++seq; }
    private static synchronized long maxSeq(long a) { return Math.max(a, seq); }
    private static long parseLong(String s, long d) {
        try { return s == null ? d : Long.parseLong(s); } catch (Throwable t) { return d; }
    }
    private static String now() {
        try { synchronized (TS) { return TS.format(new Date()); } } catch (Throwable t) { return ""; }
    }
}
