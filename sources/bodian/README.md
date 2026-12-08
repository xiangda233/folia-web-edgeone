# 波点（`bodian`）

Folia 内置的波点音乐音源模组（Folium 2.0）。原来是 `src/services/onlineMusic/UPSTREAMS.md` 里的一节，随平台搬到这里。
构建、布局和依赖的规矩见 `dev/sources/README.md`。

- **上游**：库 `bodian-music-api`（仓库 Mintcolour/bodian-music-api），请求签名、扫码、目录、播放、曲库、写入和歌词解码都在包里。
- **版本**：0.1.2，钉死在本目录的 `package.json`（构建核对装着的版本）和根目录 `package.json`（包从仓库根的 `node_modules` 找）。升级时两处一起改。常规 Web 和 Docker 不启用波点；EdgeOne 的可选实验接入见下方。
- **怎么用**：main 入口（`main/index.ts`）在主进程里直接调包，不起服务也不开端口，包打进 `index.cjs`；client 经 `folium.rpc` 的 `request` 发操作，main 入口只放行包导出的 `BODIAN_OPERATIONS` 里的操作（`main/bodianApiBridge.cjs`）。桌面接口签名的是「GET 带 JSON 正文」，所以请求走 `api.net.request`（Electron 的 ClientRequest，web fetch 不许 GET 带正文）。会话存在 `main/session.cjs`，经 `api.legacy.store` 沿用迁移前的键（`BODIAN_SESSION_V2`、`BODIAN_DEVICE_ID`），用 `api.seal` 加密；音频和封面的跨域在 `main/mediaCors.cjs`，经 `api.media.allow` 的 `test` 登记。
- **我们改了什么**：不改包。协议上的问题在包的仓库里修好、发新版本，Folia 再升级依赖。
- **上游变了怎么跟**：规则和验收步骤见 [`docs/bodian.md`](../../docs/bodian.md) 的“会话”“验证”两节（版本必须钉死，锁文件只用 npm 上的版本）。测试里 `test/unit/onlineMusic/bodianAlbumPaging.test.ts`、`test/unit/gridView/bodianCollectionPaging.test.ts`、`test/unit/onlineMusic/loginFailurePlatforms.test.ts` 用真的 `createBodianApi`，只把发请求的那一层换成测试里写好的答复：包的接口或翻页规则变了，这几条会失败。`test/unit/electron/bodianApiBridge.test.ts` 管会话、操作白名单和 main 入口的接线。

## 目录

| 位置 | 是什么 |
| --- | --- |
| `mod.json` | 清单：`folium: 2`，音源 `bodian`，四种语言的名字 |
| `client/index.ts` | client 入口：接上请求通道，在第一个 `await` 前 `folium.sources.register` |
| `client/bodianProvider.ts` | 音源定义：每个能力族一组成员（`search@1`、`songs@1`、`playback.audio@1`、`lyrics@1`、`auth@1`、`library@1`、`catalog@1`、`mutations@1`、`recommendations@1`、`covers@1`） |
| `client/bodianTransport.ts` | 经 `folium.rpc` 调 main 入口，包的错误码与原话原样交给宿主 |
| `client/bodianNormalize.ts` | 原始记录 → 公开契约的 DTO |
| `client/bodianCatalog.ts`、`bodianLibrary.ts`、`bodianMutations.ts` | 目录、曲库、红心与歌单增删 |
| `client/bodianLyrics.ts` | 歌词交原始文本轨（LRC、逐字的 awlrc），纯音乐按宿主的规则判 |
| `client/bodianCovers.ts` | 酷我图床的尺寸规则（原宿主 `coverUrl.ts` 的 `kuwo` 一行） |
| `client/bodianFailure.ts` | 包的错误码与原话的意思 |
| `main/index.ts` | main 入口：会话、请求、媒体跨域接到 `api.*` |
| `main/bodianApiBridge.cjs`、`session.cjs`、`mediaCors.cjs` | 原 `electron/bodian/` 的三个文件，原样搬来 |
| `locales/` | 短名和登录窗口的文字；`zh-TW.json` 由构建生成 |

## EdgeOne 实验接入

服务器设置 `BODIAN_WEB_PREVIEW=true` 和稳定的 `BODIAN_SESSION_SECRET`（64 位十六进制密钥）后，可启用同源 `/api/bodian/` 接口。会话与媒体地址由服务器密封，账号权限和上游试听标记保持不变。

音频经 `/api/bodian-media` Edge Function 流式中转；`core/bodianMediaRelay.mjs` 用 Web Crypto 校验服务器签发的短期媒体凭据，支持完整读取和 Range/HEAD，不再等整个分段缓存完才返回，也不把 1 MiB 片段当完整文件。保留 TLS 校验、不跟随重定向、不转发浏览器凭据，并校验长度、音频类型和响应范围。`edge-functions/` 须与 Cloud Functions 一起部署；旧 `/api/bodian/media` 保留以接住尚未过期的旧地址。

封面继续经 Cloud Functions 中转；`core/bodianWebMediaFetch.mjs` 使用 Node 原生 IPv4 请求，避开已在线复现的全局 fetch 连接超时。封面仅接受签名的酷我图片路径，包括歌单 `userpl2015` 路径，统一到证书匹配的 `imgN.kuwo.cn` 镜像。取流授权仍由波点 SDK 在云函数中完成，流式中转不改变账号或地区权限。

失败响应的 `X-Folia-Bodian-Error` 标明中转阶段，`X-Folia-Bodian-Error-Code` 可附带机器错误码；两者均不包含签名地址、账号数据或异常原文。
