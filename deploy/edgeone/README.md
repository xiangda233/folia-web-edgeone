# Folia Web：EdgeOne 一键部署

将 [xiangda233/webmusic 的 `edgeone` 分支](https://github.com/xiangda233/webmusic/tree/edgeone)部署到你自己的 EdgeOne Pages 免费套餐项目。此分支基于 [Folia](https://github.com/chthollyphile/folia-major)，包含前端播放器、音乐接口 Cloud Functions 和浏览器自带密钥的 AI 服务设置。

[![使用 EdgeOne Pages 部署](https://cdnstatic.tencentcs.com/edgeone/pages/deploy.svg)](https://console.cloud.tencent.com/edgeone/pages/new?repository-url=https%3A%2F%2Fgithub.com%2Fxiangda233%2Fwebmusic%2Ftree%2Fedgeone&env=QQ_SESSION_SECRET)

## 一键部署

### 1. 创建自己的项目

点击上方按钮，登录腾讯云，按页面提示授权 GitHub，并确认以下内容：

- 来源仓库：`xiangda233/webmusic`，来源分支：`edgeone`。
- 项目名称：填写自己的名称。
- 套餐：选择免费套餐；具体额度以控制台显示为准。

首次部署仍需登录、授权和确认配置。按钮会预先填写仓库信息，并提示填写 `QQ_SESSION_SECRET`，其参数来自 [EdgeOne 官方部署按钮说明](https://edgeone.cloud.tencent.com/pages/document/172551526060064768)。

### 2. 填写 QQ 会话密钥

在创建项目的环境变量区域填写：

| 名称 | 值 | 用途 |
|---|---|---|
| `QQ_SESSION_SECRET` | 自己生成的随机密钥，推荐使用下方命令生成的 64 位十六进制字符串 | 保护自己站点的 QQ 登录会话 |

本机已安装 Node.js 时，执行一次并复制输出：

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

该命令使用 32 个随机字节生成密钥。每个站点各自生成，保存为**服务器环境变量**，名称保持 `QQ_SESSION_SECRET`，不要加 `VITE_` 前缀。后续重新部署继续使用同一个值，避免已有 QQ 会话失效。密钥轮换见下方开发维护记录。

部署默认播放器无需配置音乐账号 Cookie，也无需提供服务器 AI Key。保留匿名播放与用户自行登录的默认行为；播放范围由音乐平台及账号状态决定。

### 3. 沿用仓库构建配置

仓库根目录的 [edgeone.json](../../edgeone.json)已经包含所需配置：

| 项目 | 配置 |
|---|---|
| 项目根目录 | 仓库根目录 |
| Node.js | `24.11.0` |
| 安装命令 | `npm ci` |
| 构建命令 | 使用 `edgeone.json` 中的完整 `buildCommand` |
| 输出目录 | `./dist` |
| 后端 | 保留仓库中的 `cloud-functions/` 及配置声明的外部依赖 |

完整构建命令包含游客歌单配置同步、网易云依赖补丁和三个同源音乐 API 地址。控制台如显示手动覆盖的构建设置，应与 `edgeone.json` 一致。保留这条完整命令，再点击创建部署。

本项目需要 Cloud Functions；通过 Git 导入完整仓库。只上传 `dist` 静态文件不会同时部署这些后端接口。

### 4. 打开网站并配置 AI

部署成功后：

1. 打开控制台提供的网站地址，确认首页正常显示。
2. 访问同一域名的 `/api/health`，确认返回 JSON 且 `status` 为 `ok`；当前部署标记为 `edgeone-baseline-v1`。
3. 根据需要自行登录音乐账号，再检查搜索、播放和歌词。
4. 如需 AI，打开「设置 → AI 服务」，选择服务商，填写自己的 API Key、模型及适用的 API 地址，测试连接后保存。

AI Key 以明文保存在当前浏览器的 localStorage，请求由浏览器直接发送给所选服务商，不经过 Folia 或 EdgeOne 服务器。公共设备不建议保存；清除站点数据会删除 Key，其他设备不会自动同步。部分服务商的 CORS 策略会限制浏览器直连，详见 [Web AI 支持与验证记录](../../docs/WEB_AI_PORT.md#provider-能力与实测边界)。

## 免费范围与使用说明

- EdgeOne Pages 提供免费套餐，函数调用、项目构建等有额度限制；具体用量和政策以 [官方说明](https://edgeone.cloud.tencent.com/pages/document/162936949996421120)及控制台为准。
- AI 功能使用用户自己的服务商账号，调用费用按服务商规则计算。
- 音乐平台仍决定账号可访问的歌曲、音质及试听范围。
- 仓库不应包含个人 `.env.local`、音乐账号 Cookie、AI Key 或固定的共享会话密钥；保留 `.gitignore` 中已有的排除项。
- 此项目沿用上游 [AGPL-3.0 许可证](../../LICENSE)。再分发时保留许可证、上游署名和源码链接，并说明自己的修改。

## 个性化与后续更新

如需自己的欢迎文字或公开歌单，编辑 [public-playlists.json](../../src/extensions/guest/public-playlists.json) 后重新部署。该文件是公开配置，只填写公开歌单与展示信息。

在自己有权限的 GitHub 仓库和分支上维护修改，通过项目的 Git 集成触发更新，或在 EdgeOne 控制台创建新部署。修改服务器环境变量后也需要新建部署。

## 常见问题

| 现象 | 检查方法 |
|---|---|
| 首页正常，`/api/health` 却是 404 或 HTML | 确认导入完整 Git 仓库、分支正确，且 Cloud Functions 已部署 |
| QQ 登录提示服务配置问题 | 检查当前部署环境的 `QQ_SESSION_SECRET`，保存后重新部署 |
| AI 提示缺少 Key | 在当前浏览器的「AI 服务」设置中填写并保存 Key |
| AI 提示网络／跨域错误 | 检查 API 地址、网络与服务商 CORS 策略，使用页面连接测试查看结果 |
| 歌曲只能试听或部分歌曲没有可播放地址 | 自行登录音乐账号，核对平台返回的账号权限、试听标记和网络状态 |
| 修改配置后网站仍是旧版本 | 确认修改已进入项目关联的 Git 分支，并查看新部署是否成功；必要时刷新页面 |

以上是部署操作说明。部署按钮的来源参数已按官方文档核对；全新 EdgeOne 账号从按钮到上线的完整流程尚待实际验收。

---

## 开发维护记录：QQ Serverless preview

The build sets VITE_QQ_API_BASE=/api/qq. Configure QQ_SESSION_SECRET as a server-side environment variable in the preview environment, using at least 32 random bytes (e.g. node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"). Never prefix it with VITE_ or commit it. Keep it stable across deployments. QQ_SESSION_SECRET_PREVIOUS is optional for rotation.

Redeploy and check /api/health, /api/dependencies/qq, /api/qq/login/channels, /api/qq/login/status, /api/qq/getSongInfo/0039MnYb0qxYhV. A request to /api/lyric-proxy without a URL should return 400 JSON. The lyric proxy is intentionally restricted to HTTPS QQ musicu for public requests; it does not forward incoming credentials or follow redirects. Other source relays are not implemented in this stage.

Disable CDN caching and sensitive request logging for these API routes. QQ and WeChat QR flows use the original sealed-session handler; QQ Music App QR relay is not implemented. Verify actual login, refresh, anonymous search, lyrics and authorized playback in a browser. See docs/qq-music-deployment.md for upstream behavior and limitations.

## NetEase preview

VITE_NETEASE_API_BASE=/api/netease. No QQ secret required for NetEase. The original browser page store retains its own credentials; same-origin requests send them in a header, and parameters in POST JSON. Do not log request headers or bodies. The adapter restricts routes and request options, initializes the upstream XEAPI public key lazily, and uses a fresh request closure for each invocation. The build patches the pinned dependency's error dumps. An optional server-only guest audio credential is described below; it is never stored in the browser. Test cloudsearch, QR login, playback and lyrics before public use; upstream module globals, temporary files and logging require further multi-user security review. No access restrictions are bypassed.

### Origin guard v2

Sensitive requests require same-origin browser Fetch Metadata, or an exact URL origin match when metadata is absent. Cross-site and same-site (different origin) sensitive requests are rejected. Public credential-free reads are exempt only on explicitly selected routes. The diagnostic /api/diagnostic/origin reports fixed enums and booleans only. From the player tab, run fetch('/api/diagnostic/origin', {method:'POST'}).then(r=>r.json()).then(console.log). Run node --test deploy/edgeone/originGuard.test.mjs for the focused guard tests. Fetch Metadata is a browser CSRF defense, not user authentication or protection from direct HTTP clients.

## KuGou preview

VITE_KUGOU_API_BASE=/api/kugou. The pinned SDK runs in lite mode without a listener. The same-origin web transport sends parameters in POST JSON and cookies in the credential header; device identity is returned to the existing browser store. Public search and raster cover relays use fixed target rules, no incoming account credentials, HTTPS and no redirects. The legacy play-info fallback is not enabled on EdgeOne; playback must use authorized SDK responses. Desktop-only VIP renewal is not added. Disable sensitive request logging; test QR sign-in, authorized playback, lyrics, covers and separate browser profiles before public release. No live account probe was available during implementation.

## Guest collection (initial UI integration)

Edit `src/extensions/guest/public-playlists.json` and redeploy. Example entry: `{"providerId":"netease","id":"123456","name":"Actual playlist title"}`. Supported provider IDs: netease, qq, kugou. Use only publicly accessible playlists and authorized playback. Credentials never belong in this public configuration. Empty configuration shows only the original login entry. EdgeOne build enables the feature; other builds retain the upstream mode.

### 可选：游客使用服务器网易云账号取流

1. 在自己的网易云网页版登录后，打开浏览器开发者工具的“应用 / 存储 → Cookie”，找到 `music.163.com` 的 `MUSIC_U`，只复制它的值。
2. 在 EdgeOne 项目的环境变量中新增 `NETEASE_SERVER_COOKIE`，值填写 `MUSIC_U=刚才复制的值`。如需要，可追加 `; __csrf=自己的对应值`。不要加 `VITE_` 前缀，不要填进网页设置、公开歌单 JSON 或 GitHub。不要把 Cookie 发给其他人。
3. 选择实际部署使用的环境，保存后创建新部署；旧部署不会自动读取新的环境变量。运行时从 `context.env` 读取，独立 Node 本地部署也支持 `process.env`。
4. 用无痕窗口进入部署后的网站，以游客身份播放公开歌单中的歌曲。分别确认是否有音频、是否标记试听、是否能播放到 30 秒之后及接近歌曲结尾。平台只返回试听或拒绝时，网站保留该结果。
5. 停用时删除变量或置空，然后重新部署；登录过期时替换 `MUSIC_U` 再部署。

此配置仅用于已通过公开歌单白名单校验的 `song/url/v1` 和 `song/url`，固定标准音质。读取歌单、歌词及副歌不带此账号；登录、退出、收藏、歌单增删等操作不会自动使用此账号。自行登录的用户继续使用自己的凭据。服务器取流使用独立请求闭包，响应仅包含播放字段及试听标记，不返回账号、Cookie、上游响应头或错误原文。

未配置时保持匿名取流。格式错误的配置会让游客取流失败，并只记录固定的 `guest-audio-config` 阶段。实际可播放范围仍由平台、账号状态和云端网络决定；本配置不保证解决海外出口的拒绝响应。当前没有新增分布式限流，上线公开访问前应在平台侧配置请求频率与资源用量控制。

参考：[EdgeOne 构建和环境变量说明](https://pages.edgeone.ai/document/build-guide)、[Node.js 云函数 context.env](https://pages.edgeone.ai/document/node-functions)。

This is an initial client-side UI and playback-entry restriction, not server-side authorization. Direct API calls remain governed by existing adapters. Provider login freshness, logout, navigation, queue handling and build require preview testing before production.

### Guest welcome text and audio diagnostics

Set `welcomeText` in `src/extensions/guest/public-playlists.json` to override the guest playlist title; the provider cover and tracks remain unchanged. Redeploy after editing. Audio request logs include `[NetEase audio diagnostic]` with numeric upstream codes, URL presence, preview status and session-presence booleans only. Do not share request headers, cookies or signed URLs. A missing URL is not proof of a specific entitlement or routing issue.

### Anonymous audio compatibility

EdgeOne visitors without a NetEase account use the requested level first. For an upstream item 404 with no URL, retry standard and then the regular `/song/url` at 128 kbps. Explicit entitlement errors and usable previews are not retried. Authenticated users retain their original requested quality. The provider's preview metadata is preserved; no unlocking or account sharing is used. Audio diagnostics include the endpoint and legacy bitrate.

### Native anonymous NetEase playback
The build synchronizes public playlist IDs from the existing guest JSON. Guest playlist/audio/lyric requests use native package calls with empty cookie and standard quality, and validate song membership against a 30-second snapshot. Audio requests use a server-owned device identity. If the native XEAPI endpoint returns HTTP 200 / body code 200 with an empty item 404, the handler tries the regular `song_url` endpoint at 128 kbps using the same server-owned identity. Usable previews and explicit denials are preserved. Account requests for these routes require upstream account verification. This does not authenticate other providers or all generic API routes. Network/production behavior still requires preview verification.

Guest failures include `stage`, a fixed `reason`, and numeric `upstreamStatus` / `upstreamCode` when available. `guest-playlist-snapshot` distinguishes an upstream request failure, an unavailable playlist, an incomplete playlist and an invalid identifier. These diagnostics never include raw upstream errors, cookies or signed audio URLs.

Guest playlist detail, track pages and song membership checks share a validated 30-second snapshot per playlist in each function instance. Track pages use the snapshot's ordered `trackIds` and reuse its song records; missing records are fetched by ID and retried once. A continuing short page fails with `guest-playlist-tracks` / `incomplete-page` instead of being marked complete. Pagination returns `total`, `hasMore` and `nextOffset`, so a short upstream response cannot silently truncate a 111-song playlist at 99 songs. This removes repeated upstream playlist reads; separate function instances maintain their own caches.
