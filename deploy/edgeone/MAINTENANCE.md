# EdgeOne 开发维护记录

以下记录来自现有 EdgeOne 分支，供维护者排查接口与访客播放问题。面向部署者的完整步骤见 [部署教程](README.md)。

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

此配置仅用于已通过公开歌单白名单校验的 `song/url/v1` 和 `song/url`：前者优先请求所选音质并按上游结果降级，旧版 `song/url` 仍为标准音质兜底。读取歌单、歌词及副歌不带此账号；登录、退出、收藏、歌单增删等操作不会自动使用此账号。自行登录的用户继续使用自己的凭据。服务器取流使用独立请求闭包，响应仅包含播放字段及试听标记，不返回账号、Cookie、上游响应头或错误原文。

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
