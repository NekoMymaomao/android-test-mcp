#!/usr/bin/env bash
# shell/patch.sh —— 把测试能力插件注入 VirtualApp 源码树（在 CI clone 后调用）。
# 只做两件事：拷 Java 文件 + 在 VApp.onCreate 插一行 init。不改引擎逻辑。
set -euo pipefail

VA="${VA_ROOT:-shell/vendor/VirtualApp}"   # 上游根，可由环境变量覆盖
APP="$VA/VirtualApp/app/src/main/java/io/virtualapp"
SRC="$(cd "$(dirname "$0")" && pwd)/patches"

echo "[patch] VirtualApp root: $VA"
test -d "$APP" || { echo "[patch] 找不到 $APP"; exit 1; }

# 1) 拷插件源码
mkdir -p "$APP/testagent"
cp "$SRC/io/virtualapp/testagent/TestAgent.java" "$APP/testagent/TestAgent.java"
cp "$SRC/io/virtualapp/testagent/LogRing.java" "$APP/testagent/LogRing.java"
echo "[patch] TestAgent.java + LogRing.java 已注入"

# 2) 在 VApp.onCreate 的 gApp = this 后插入 init 调用（幂等）
VAPP="$APP/VApp.java"
if grep -q 'TestAgent.init' "$VAPP"; then
  echo "[patch] VApp 已打过补丁，跳过"
else
  python3 - "$VAPP" <<'PY'
import sys
p=sys.argv[1]
s=open(p,encoding='utf-8').read()
needle='    public void onCreate() {\n        gApp = this;\n'
assert needle in s, 'VApp.onCreate 锚点未找到'
s=s.replace(needle, needle+'        io.virtualapp.testagent.TestAgent.init(this);\n',1)
open(p,'w',encoding='utf-8').write(s)
print('[patch] VApp.onCreate 已插入 TestAgent.init')
PY
fi

echo "[patch] 注入完成"
