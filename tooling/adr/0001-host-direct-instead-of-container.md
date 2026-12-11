# 0001 容器内 Android 运行时不可行，改宿主直连

状态：accepted

## 背景
v1.0 规划 §2/§3 设想在壳 App 内用 proot 跑一套最小 Android 13 用户态，被测 app 跑在容器里。本机取证：

- `/system/bin/pm` 两行：`#!/system/bin/sh` + `cmd package "$@"`，是宿主唯一 `package` 服务的客户端。
- 本进程 `u:r:untrusted_app:s0:c84,c256,c512,c768`；`cmd package install` 只到「打开文件」就断。
- `/system/etc/init/servicemanager.rc`：`service servicemanager`、`user system`、`group system`、`critical`；`/dev/binder` → `/dev/binderfs/binder`（0666，可开但注册权在域策略）。

## 决策
被测 app 常驻宿主；工具链容器（若有）只放离线工具，不进 app、不起 Android 运行时。形态 A/B 合并为「形态 C：宿主直连 + 虚拟屏」。

## 后果
- 收益：不再需要 binder 上下文、zygote、system_server；解包与校验从分钟级降到无。
- 代价：容器级隔离没有了；隔离改由「会话快照 + 虚拟屏」提供（粒度是 app data，不是整机）。
- 直接后果：`pm install`、截图、注入全部依赖宿主特权通道或无障碍。

## 备选与否决
- 形态 B（chroot/root）：root 给的是宿主特权，不是第二个 Android，故不构成独立形态。
- 起第二个 servicemanager：binder 域单例，应用域无法注册服务。