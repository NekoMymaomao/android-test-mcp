# 壳 App（进程内虚拟机）

编译产物不在本仓库内，全部由 GitHub Actions 产出（本机零编译）。

引擎参照 [asLody/VirtualApp](https://github.com/asLody/VirtualApp)（Process-in-App 用户态虚拟化，与双开/Parallel Space 同源），
CI 直接 clone 上游、在其 `VirtualApp/` Gradle 工程上加我们的测试能力插件，产出签名的壳 APK。

- CI 入口：`.github/workflows/wf-shell.yml`
- 产物：GitHub Release 的 `shell-<ver>-arm64.apk`（含 SHA256）
- 首次安装：用户点一次「安装」；此后被测 app 的装/跑/点全在壳进程内，不需宿主无障碍/Shizuku

当前状态：CI 骨架已就位；具体插件代码（同进程 DecorView 树 / dispatchTouchEvent / 自解析 APK）随引擎定制推进。
