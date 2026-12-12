package com.onebitmonochrome.blacksbbox.testagent;

import android.app.Activity;
import android.os.Bundle;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

/** Explicit local opt-in; no exported component and no automatic activation. */
public final class TestControlActivity extends Activity {
    private TextView status;
    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        int pad = (int) (20 * getResources().getDisplayMetrics().density);
        content.setPadding(pad, pad, pad, pad);
        TextView title = new TextView(this);
        title.setText("本机测试接口");
        title.setTextSize(22);
        content.addView(title);
        status = new TextView(this);
        status.setTextIsSelectable(true);
        content.addView(status);
        Button enable = new Button(this);
        enable.setText("开启本次测试");
        enable.setOnClickListener(v -> {
            try { TestRuntime.enable(this); update(); }
            catch (Exception error) { status.setText("开启失败：" + error.getMessage()); }
        });
        content.addView(enable);
        Button copy = new Button(this);
        copy.setText("复制本机连接配置");
        copy.setOnClickListener(v -> {
            String token = TestRuntime.token();
            if (token == null) { status.setText("请先开启测试接口。"); return; }
            ClipboardManager clipboard = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            if (clipboard != null) clipboard.setPrimaryClip(ClipData.newPlainText("BlackBox local test", 
                    "AGENT_URL=http://127.0.0.1:7801\nAGENT_TOKEN=" + token));
        });
        content.addView(copy);
        Button disable = new Button(this);
        disable.setText("关闭测试接口并撤销令牌");
        disable.setOnClickListener(v -> { TestRuntime.disable(); update(); });
        content.addView(disable);
        setContentView(content);
        update();
    }
    private void update() {
        status.setText(TestRuntime.token() == null
                ? "已关闭。沙盒原有功能正常使用。\n开启后仅本机持有令牌的请求可操作测试应用。"
                : "已开启：http://127.0.0.1:7801\n请复制连接配置，并重新打开要测试的沙盒应用。\n令牌一小时后失效；关闭后拒绝新操作及尚未执行的输入。\n已经开始的操作需读取结果后判断。\n视图与输入作用于当前沙盒应用，密码框内容不会返回。" );
    }
}
