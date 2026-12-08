# 波点与汽水共用一个 EdgeOne 项目

此分支保留 [波点](EDGEONE_BODIAN_PREVIEW.md) 的音频、封面、曲库和电台修复，以及 [汽水](EDGEONE_QISHUI_PREVIEW.md) 的搜索、歌词及扫码登录试验。登录分别使用各平台自己的授权，不共享会话。两个音源仍默认关闭。

沿用仓库根目录的 EdgeOne 构建设置、Node 24、`npm ci` 和 `dist` 输出目录。要在项目中启用，请同时设置：

- `VITE_FOLIA_BODIAN_PREVIEW=true`、`BODIAN_WEB_PREVIEW=true`
- `VITE_FOLIA_QISHUI_PREVIEW=true`、`QISHUI_WEB_PREVIEW=true`
- `BODIAN_SESSION_SECRET`、`QISHUI_SESSION_SECRET`：两份独立随机 64 字符十六进制值，仅放在服务器环境变量里，不提交到 Git。

复用 Folia 原有登录窗口。切到新域名不能迁移旧站的登录。汽水搜索、歌词和扫码流程能运行，但真实账号在 EdgeOne 的音频权限尚未验收；不把返回歌曲信息当作可播放。开关未配置时，现有其他音源不受影响。

网页保留原版「设置 → 音源」列表。开关保存在当前浏览器，不会修改站点配置或退出账号。桌面端的模组安装、数据清除等仍只在桌面端显示。
