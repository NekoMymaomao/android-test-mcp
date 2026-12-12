package io.virtualapp.splash;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import io.virtualapp.R;
import io.virtualapp.home.HomeActivity;
import io.virtualapp.testagent.StartupDiagnostics;

/** A bounded, lifecycle-aware startup screen. */
public class SplashActivity extends Activity {
    private static final long TIMEOUT_MS = 15000L;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private long deadline;
    private boolean stopped;
    private String diagnostic;
    private final Runnable poll = new Runnable() {
        @Override public void run() {
            if (stopped || isFinishing()) return;
            int state = StartupDiagnostics.state();
            if (state == StartupDiagnostics.READY) {
                try {
                    HomeActivity.goHome(SplashActivity.this);
                    finish();
                } catch (Throwable error) {
                    StartupDiagnostics.recordFailure("Opening home", error);
                    showFailure("无法打开首页");
                }
            } else if (state == StartupDiagnostics.FAILED) {
                showFailure("虚拟引擎启动失败");
            } else if (SystemClock.elapsedRealtime() >= deadline) {
                showFailure("虚拟引擎启动超过 15 秒。若重试仍失败，请关闭并重新打开应用。");
            } else {
                handler.postDelayed(this, 100L);
            }
        }
    };

    @Override protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN,
                WindowManager.LayoutParams.FLAG_FULLSCREEN);
        start();
    }

    private void start() {
        handler.removeCallbacks(poll);
        stopped = false;
        setContentView(R.layout.activity_splash);
        deadline = SystemClock.elapsedRealtime() + TIMEOUT_MS;
        StartupDiagnostics.begin();
        handler.post(poll);
    }

    private void showFailure(String reason) {
        stopped = true;
        handler.removeCallbacks(poll);
        diagnostic = StartupDiagnostics.report(reason);
        Log.e("VAStartup", diagnostic);
        int padding = (int) (20 * getResources().getDisplayMetrics().density);
        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setPadding(padding, padding, padding, padding);
        TextView heading = new TextView(this);
        heading.setText("启动失败");
        heading.setTextSize(24);
        content.addView(heading);
        TextView details = new TextView(this);
        details.setText(diagnostic);
        details.setTextIsSelectable(true);
        ScrollView scroll = new ScrollView(this);
        scroll.addView(details);
        content.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
        Button retry = new Button(this);
        retry.setText("重试");
        retry.setOnClickListener(view -> start());
        content.addView(retry);
        Button copy = new Button(this);
        copy.setText("复制诊断");
        copy.setOnClickListener(view -> {
            ClipboardManager clipboard = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            if (clipboard != null) {
                clipboard.setPrimaryClip(ClipData.newPlainText("VirtualApp startup", diagnostic));
                Toast.makeText(this, "诊断已复制", Toast.LENGTH_SHORT).show();
            }
        });
        content.addView(copy);
        setContentView(content);
    }

    @Override protected void onDestroy() {
        stopped = true;
        handler.removeCallbacksAndMessages(null);
        super.onDestroy();
    }
}
