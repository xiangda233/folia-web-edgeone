# Folia Web · EdgeOne

**部署自己的 Folia 音乐网站：EdgeOne 一键部署，内置音乐 API，访客歌单，恢复 AI 服务。**

基于 [Folia](https://github.com/chthollyphile/folia-major) 的社区 Web 适配版本，由 [xiangda233](https://github.com/xiangda233) 维护。保留上游播放器、歌词动效与主题体系，重点完善 EdgeOne 部署、访客体验和 AI 服务恢复。修改说明更新于 2026-12-08。

[![使用 EdgeOne Pages 部署](https://cdnstatic.tencentcs.com/edgeone/pages/deploy.svg)](https://console.cloud.tencent.com/edgeone/pages/new?repository-url=https%3A%2F%2Fgithub.com%2Fxiangda233%2Ffolia-web-edgeone%2Ftree%2Fmain)

**演示站点：[music.yuixd.top](https://music.yuixd.top)**

[完整部署教程](#完整部署教程) · [服务器环境变量](#3-配置服务器环境变量) · [访客歌单](#4-配置访客歌单和欢迎语) · [AI 服务](#ai-服务)

> 这是面向使用者的公开仓库，可 Fork 后部署到自己的 EdgeOne 项目。部署按钮指向本仓库的默认分支 `main`；请使用自己的环境变量和账号配置。

## 这个版本加了什么

| 功能 | 使用体验 |
| --- | --- |
| **EdgeOne 一键部署** | 已提供部署按钮和完整构建配置，前端与音乐接口一起部署，适合搭建自己的音乐网站。 |
| **内置三平台音乐 API** | 网易云、QQ 音乐、酷狗接口接入同一站点，无需另行搭建音乐 API 服务器或手动填写音乐 API 地址。 |
| **访客歌单** | 站长预设公开歌单与欢迎语，访客免登录即可浏览，并播放平台允许的内容。 |
| **访客服务器 Cookie 取流** | 可配置站长自己的网易云 Cookie，由服务器为访客歌单取流；平台返回完整音频时可完整播放，实际范围取决于账号权益与平台响应。 |
| **歌单加载改进** | 完整分页加载歌单，补充重试、超时与短时缓存，减少重复请求和歌单只加载一部分的情况。 |
| **恢复 AI 服务** | 恢复 Web 版的 AI 服务设置与相关功能，复用上游界面和服务商适配；使用者在网页中填写自己的 Key，无需站长提供服务器 AI Key。 |
| **AI 主题与歌词分词** | 在浏览器中使用 AI 主题生成、歌词分词，沿用上游主题与歌词处理流程。 |
| **歌曲下载与超清母带** | 在原有音质面板下载当前在线歌曲，歌词和封面内嵌在同一个音频文件里。网易云支持选择「超清母带」播放和下载，实际能否获取取决于歌曲和账号权益；下载不会把较低档位当成母带保存；支持 MP3、FLAC 流式保存，并按音频内容识别真实文件后缀。 |
| **访客工具与音质** | 恢复右下角原版工具和设置入口；可在原音质菜单自由选择，默认优先 Hi-Res，实际音质以平台返回为准。 |
| **网页版模组市场** | 可在浏览器安装和启用兼容的已签名模组；模组总开关与社区模组均默认关闭。 |
| **视频导出（试验）** | 电脑 Chrome 或 Edge 实时录制当前播放器标签页的画面与音频，可录整首或从当前进度开始，不支持透明视频。 |
| **音源开关与播放修复** | 网页音源开关保存在当前浏览器；改进酷狗媒体兼容、播放缓冲提示和切歌时的过期请求处理。 |
| **波点与汽水（试验）** | 已同步网页接入代码，默认关闭，按[预览指南](docs/EDGEONE_DUAL_SOURCE_PREVIEW.md)单独开启。汽水登录后的音频播放仍需在自己的 EdgeOne 项目验收。 |

音乐搜索、登录、音质和播放范围取决于平台接口、版权、账号权益及部署网络。

## 下载歌曲

已加入网易云“超清母带”音质（jymaster），并保留真实音频格式识别。播放网易云歌曲时可在原音质菜单选择；平台未返回母带音源时会提示，下载不会把较低音质标为母带。

播放在线歌曲后，在音质面板选择音质并点击「下载」。下载结果只有一个音频文件，内嵌歌词（含已有翻译、罗马音）和专辑封面，也写入歌名、歌手与专辑信息；保留音源返回的音频编码，不额外生成歌词或图片文件。

歌词优先采用当前歌曲已选择的导入、匹配或缓存版本。没有歌词或没有封面的歌曲照常下载，成品只是不含对应标签——平台标为纯音乐、歌词文件只有间奏行或占位符、歌曲本身没有封面图，都按“没有”处理而不是失败。取歌词或封面的请求出错，或者要求写入的标签在该容器里放不下时，仍会提示原因并停止下载；只提供试听的歌曲按原有规则处理。内嵌歌词的显示及滚动效果取决于播放软件。

已验证 MP3、FLAC、M4A、Ogg Vorbis 和 AAC 的歌词与封面写入。Opus、WAV、WebM 的封面写入未经过验证：这类歌曲需要写入封面时会提示失败并停止下载，若歌曲本身没有封面则照常保存，只是不含图片标签。

下载后缀优先按文件内容识别，避免 CDN 将 FLAC 标为 `audio/mpeg` 时误存为 MP3；保存时的类型也按识别出的容器给出，FLAC 不会存成 MP3 后缀或 `audio/mpeg`。下载全程在浏览器内完成：页面用与播放相同的音源地址自行收完整首，写入歌词与封面后再交给浏览器保存，不经过任何中转接口，也不会把未加标签的原始音源交给下载工具——装了 IDM 等下载管理器时，这条下载不会被截成一个没有歌名、封面和歌词的原始文件。整首接收完毕才会弹出保存，超清母带等较大的文件需要多等一会儿，期间请保持页面打开；中断或失败后重新点击即可。音源链接由音乐平台签名，过期后重新获取一次即可。

## 完整部署教程

### 1. 准备仓库与 EdgeOne Pages

1. 准备 GitHub 账号和腾讯云账号，打开 [EdgeOne Pages 控制台](https://console.cloud.tencent.com/edgeone/pages)。
2. Fork 或复制本公开仓库到自己的 GitHub 账号，再导入自己的仓库，便于修改歌单和同步后续更新。
3. 授权 EdgeOne 的 GitHub App 访问自己的部署仓库。顶部的「使用 EdgeOne Pages 部署」按钮是快捷入口，不会替你授权，也不会代填密钥。

### 2. 导入 Git 仓库并核对构建设置

在 Pages 新建项目，选择「导入 Git 仓库」，选择 `xiangda233/folia-web-edgeone`（或自己的副本），**生产分支选 `main`**。在创建页面或「项目设置 → 构建部署配置」核对：

| 设置 | 填写值 |
| --- | --- |
| 框架预设 | 可选 Vite，再按下面的仓库配置核对 |
| 根目录 | 仓库根目录 `.`，不要选 `deploy/edgeone` |
| Node.js | `24.11.0`，以 [edgeone.json](edgeone.json) 为准 |
| 安装命令 | `npm ci` |
| 构建命令 | 使用 [edgeone.json](edgeone.json) 的完整 `buildCommand`，见下方 |
| 输出目录 | `./dist` |
| 服务端函数 | 保留仓库根目录下的 `cloud-functions/`、`edge-functions/`，以及 `edgeone.json` 的外部依赖配置 |

如果控制台需要手动填写构建命令，整行复制：

```bash
node deploy/edgeone/syncGuestConfig.mjs && node deploy/edgeone/patchNetease.mjs && VITE_FOLIA_GUEST_MODE=true VITE_QQ_API_BASE=/api/qq VITE_NETEASE_API_BASE=/api/netease VITE_KUGOU_API_BASE=/api/kugou VITE_KUGOU_AUDIO_RELAY=/api/kugou-media npm run build
```

这条命令会同步访客歌单配置、应用网易云依赖的日志脱敏补丁，并让前端使用本站的 `/api/netease`、`/api/qq`、`/api/kugou`，以及酷狗媒体中转 `/api/kugou-media`。**不要只填 `npm run build`，也不要只把 `dist` 当成静态网站上传**，后者不会带上这个项目的音乐后端。项目不需要另外租服务器或填写独立的音乐 API 地址。

### 3. 配置服务器环境变量

在 EdgeOne 项目里打开环境变量设置，按需填写。变量名和值分开填，并选中实际使用的环境（正式站选生产，预览单独配置）。

**默认部署可不填写环境变量。** 仅在需要 QQ 音乐登录或网易云访客账号取流时，配置下面对应的可选变量。

| 变量名 | 值的格式 | 是否必须 |
| --- | --- | --- |
| `QQ_SESSION_SECRET` | 自己生成的随机密钥；推荐 64 位十六进制字符串 | 可选。仅使用 QQ 音乐登录时需要；不同站点分别生成，同一站点升级时不要随意更换 |
| `NETEASE_SERVER_COOKIE` | `MUSIC_U=你自己的Cookie值` | 可选。只想让访客看歌单、匿名播放，可以留空 |

需要 QQ 音乐登录时，用本机 Node.js 生成 QQ 会话密钥；不使用 QQ 登录可跳过：

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

**如果要配置网易云 Cookie：** 在自己的网易云网页版登录，在浏览器开发者工具的「应用／存储 → Cookie」找到 `music.163.com` 下的 `MUSIC_U`，复制其值。在 EdgeOne 的 `NETEASE_SERVER_COOKIE` 中填 `MUSIC_U=刚才复制的值`；如需附加 `__csrf`，在后面加 `; __csrf=自己的对应值`。只在你有权使用该账号和内容的范围内配置。

Cookie 仅用于配置中允许的网易云访客歌单取流，不会作为访客的登录凭据发到浏览器，也不适用于 QQ 或酷狗。**不要给密钥加 `VITE_` 前缀，不要写进 GitHub、歌单 JSON 或网页设置。** 保存或更换环境变量后重新部署；停用可删除该变量后重新部署。

### 4. 配置访客歌单和欢迎语

编辑 [src/extensions/guest/public-playlists.json](src/extensions/guest/public-playlists.json)。仓库当前自带一张网易云歌单（`18563412205`），换成自己的公开歌单即可。比如：

```json
{
  "playlists": [
    {
      "providerId": "netease",
      "id": "替换成你的公开歌单数字ID",
      "name": "我的歌单"
    }
  ],
  "welcomeText": "欢迎来到我的音乐世界"
}
```

- `providerId`：网易云填 `netease`，QQ 音乐填 `qq`，酷狗填 `kugou`。`id` 填对应平台的歌单 ID，不要填整条分享链接；可在 `playlists` 数组中放多张歌单。
- `name` 可留空，`welcomeText` 是访客页面显示的欢迎语。只填公开信息。
- 只改这一个文件就够了，完整构建命令会生成云函数用的访客歌单配置。提交后重新部署。
- **不填网易云 Cookie 也可以显示歌单和匿名播放。** 本地实测默认歌单 111 首全部加载，《一縷》播放超过 30 秒，《群青》只返回 30 秒试听。能否听完整首和获得无损，取决于单曲版权、账号权益（如有）及平台实际响应。

### 5. 发布后验收

1. 在 Pages 点击部署，等待构建和发布成功，先用平台分配的项目地址测试。
2. 访问 `https://你的域名/api/health`。应收到 JSON，包含 `"status":"ok"` 和 `"service":"Folia API"`。如果返回 404 或 HTML，先检查是否部署了云函数。
3. 用无痕窗口确认能看到访客歌单。点播至少一首歌，看播放计时、拖动进度条、看歌词；另测一首只提供试听的歌，避免把正常试听当成故障。
4. 如果启用了 QQ 或网易云登录，另外测试扫码、歌单和播放。健康接口通过不等于所有音乐平台可用。
5. 需要自己的域名时，先确保项目域名可用，再到 Pages「域名管理」添加自定义域名，按控制台提供的 DNS 记录验证并确认 HTTPS。使用中国大陆可用区时按 [Pages 域名说明](https://edgeone.cloud.tencent.com/pages/document/175191784523485184)核对备案要求。

### 6. 本地构建、更新与回滚

本地只检查前端时，装好 Node.js（版本见 `edgeone.json`），在 **macOS／Linux 终端或 Windows Git Bash** 执行：

```bash
git clone https://github.com/xiangda233/folia-web-edgeone.git
cd folia-web-edgeone
npm ci
node deploy/edgeone/syncGuestConfig.mjs && node deploy/edgeone/patchNetease.mjs && VITE_FOLIA_GUEST_MODE=true VITE_QQ_API_BASE=/api/qq VITE_NETEASE_API_BASE=/api/netease VITE_KUGOU_API_BASE=/api/kugou VITE_KUGOU_AUDIO_RELAY=/api/kugou-media npm run build
npm exec -- vite preview --host 127.0.0.1
```

用终端显示的地址打开页面。如果你用的是 Fork，把克隆地址换成自己的。**这组命令只在本地构建和预览前端，不会启动 EdgeOne 云函数和边缘函数。** 要验收 `/api/health`、登录和实际播放，建议使用 Pages 的 Git 预览部署（或独立测试项目），不要把本地静态预览的 `/api` 失败误判为线上故障。

- **更新：** 向项目关联的仓库和生产分支推送之后，到 Pages 检查新部署。如果用自己的 Fork 或副本，先把上游改动合入自己的部署分支，再推送；发布前核对自己的歌单配置。
- **分支迁移：** 本仓库默认分支已由 `edgeone` 更名为 `main`。已有 EdgeOne 项目请将生产分支改为 `main`，保存后重新部署。
- **换仓库：** 把代码复制到新仓库，不会自动改变旧站点的关联。检查实际关联的仓库和分支；如需改用新仓库，按控制台支持的方式重新关联或新建项目，并在新项目单独配置环境变量。
- **回滚：** 优先在部署记录中切回最近一次健康版本（如果控制台提供回滚），或使用 Git 撤销出问题的提交后重新部署。先确认构建版本，再刷新浏览器；不要一上来清除网站数据，以免丢失登录、模组和本地设置。

### 常见故障

| 现象 | 先检查什么 |
| --- | --- |
| 导入时找不到仓库 | GitHub 登录账号、仓库可见性，以及 EdgeOne GitHub App 是否获准访问该仓库 |
| 构建失败 | 分支、根目录、Node.js 版本和完整构建命令；先看安装或构建日志中最早出现的错误 |
| 页面能打开，`/api/health` 却 404 | 是否只上传了 `dist`；是否保留 `cloud-functions/` 和 `edgeone.json` |
| 访客歌单为空 | 歌单是否公开、平台和 ID 是否正确、修改后是否重新部署 |
| 能看到歌单，但只能试听或取流失败 | 先试听其他曲目；分别检查匿名限制、Cookie 有效性、上游网络和部署日志中的失败阶段 |
| QQ 登录失败 | 检查 `QQ_SESSION_SECRET` 是否填在当前部署使用的环境，然后重新部署 |
| 能看到模组，但不能安装 | 检查模组是否兼容网页版、是否满足签名和开关要求，以及 `/api/mod-market` 是否随站部署 |
| 已推送但站点内容没变化 | 核对实际关联的仓库、生产分支和当前发布的那次部署，必要时用无痕窗口排除缓存 |

相关官方文档：[Git 接入](https://edgeone.cloud.tencent.com/pages/document/162936669376004096) · [构建指南](https://edgeone.cloud.tencent.com/pages/document/162936788693114880) · [套餐与额度](https://edgeone.cloud.tencent.com/pages/document/162936949996421120)。

## AI 服务

本版本恢复 Web 版 AI 服务，支持 AI 主题生成与歌词分词。

打开 **设置 → AI 服务**，选择服务商，填写 Key、模型及适用的 API 地址，测试连接后保存。

- 复用上游 10 个服务商入口：OpenAI、Anthropic、Google Gemini、DeepSeek、Kimi、GLM、Qwen、腾讯 TokenHub、MiMo、Custom。
- 各服务商分别保存配置，支持连接测试、模型列表和手动填写模型；温度、流式等能力随服务商而异。
- 浏览器直连所选服务商，实际可用性取决于 CORS、区域、模型与账号设置，详见 [支持与验证记录](docs/WEB_AI_PORT.md#provider-能力与实测边界)。
- Key 以明文保存在当前浏览器 localStorage，清除站点数据会删除，不同设备不会自动同步；公共设备请谨慎保存。
- OBS 浏览器源是独立存储环境，使用 AI 动态主题时需在对应环境配置 Key。

## 下载当前歌曲

1. 播放一首在线歌曲，在播放器中打开 **音质** 面板。
2. 选择音质，再点击 **下载**。文件由浏览器保存，网站服务器不保存音频文件。
3. 是否可下载、实际音质和格式取决于音源、单曲版权与账号权益。若音源只提供试听或没有返回可用音频，则无法下载完整歌曲。

网易云歌曲可在同一音质面板选择 **超清母带**（`jymaster`）；该档能否返回取决于歌曲和网易云账号权益。播放可使用平台实际返回的可用档位；下载不会把平台返回的低档音频当作母带保存，可手动改选 Hi-Res 或无损。

每次只下载当前歌曲，不批量下载歌单。音频不重新编码，歌词（含已有翻译、罗马音）、专辑封面、歌名、歌手和专辑信息都写进同一个文件，不另存歌词或图片。歌词优先使用当前歌曲已选择的导入、匹配或缓存版本；能否显示或滚动由播放软件决定。

如果没有可用歌词、封面取不到，或标签写入验证失败，下载会提示原因并停止。已验证 MP3、FLAC、M4A、Ogg Vorbis 和 AAC；Opus、WAV、WebM 的封面写入未通过验证，下载会停止。

## 网页模组与视频导出

- 模组：打开 **设置 → 模组**；按需开启模组系统及社区模组。通过官方目录安装兼容的已签名网页模组，安装后仍需单独启用。文件保存在当前浏览器，部分依赖桌面接口的模组不能在网页运行。
- 视频：打开 **设置 → 播放控制 → 视频导出**；选当前 Folia 标签页并勾选共享标签页音频。录制在本机浏览器进行，结束后触发下载，不上传视频。此功能是浏览器试验版，非离线渲染或桌面透明导出。

## 更新与来源

向 EdgeOne 关联的仓库和生产分支推送更新后，查看新的部署结果。用户 Fork 部署后，我的更新不会自动同步到他们的 Fork，需要先同步代码，再由自己的项目构建，见 [更新教程](deploy/edgeone/README.md#更新已部署的网站)。

- 官方上游：[chthollyphile/folia-major](https://github.com/chthollyphile/folia-major)，桌面版及其使用说明请查看上游。
- 本版本来源：[xiangda233/webmusic 的 edgeone 分支](https://github.com/xiangda233/webmusic/tree/edgeone)，保留已有提交历史。
- [部署教程](deploy/edgeone/README.md)、[接口维护记录](deploy/edgeone/MAINTENANCE.md)、[Web AI 移植与验证记录](docs/WEB_AI_PORT.md)。
- 感谢 [原项目贡献者](CONTRIBUTORS.md)、[NeteaseCloudMusicApiEnhanced](https://github.com/NeteaseCloudMusicApiEnhanced/api-enhanced)、[KuGouMusicApi](https://github.com/MakcRe/KuGouMusicApi)、[qq-music-api](https://github.com/yakult-green-tea/qq-music-api)、[LDDC](https://github.com/chenmozhijin/LDDC)、[pretext](https://github.com/chenglou/pretext)、[shaders](https://github.com/paper-design/shaders)、[md3Music](https://github.com/zzyoxml/md3Music) 及 [AMLL TTML 逐词歌词库](https://github.com/amll-dev/amll-ttml-db)。

本仓库及修改沿用 **[AGPL-3.0](LICENSE)**，保留上游作者、贡献者及第三方许可说明。音乐、歌词、封面等内容的权利归对应权利人所有，使用时请遵守相关平台规则。
