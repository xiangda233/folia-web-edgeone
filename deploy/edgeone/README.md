# Folia Web：EdgeOne 部署教程

**演示站点：[music.yuixd.top](https://music.yuixd.top)**

将本仓库的默认分支 `main` 部署到自己的 EdgeOne Pages 项目。前端、网易云 / QQ / 酷狗音乐接口一起部署，**无需另行搭建音乐 API 服务器，也无需在播放器中手动填写音乐 API 地址**。

[![使用 EdgeOne Pages 部署](https://cdnstatic.tencentcs.com/edgeone/pages/deploy.svg)](https://console.cloud.tencent.com/edgeone/pages/new?repository-url=https%3A%2F%2Fgithub.com%2Fxiangda233%2Ffolia-web-edgeone%2Ftree%2Fmain)

> 本仓库公开，建议 Fork 到自己的 GitHub 账号后部署，方便修改歌单和同步更新。部署按钮按[官方参数说明](https://edgeone.cloud.tencent.com/pages/document/172551526060064768)配置，指向本仓库的默认分支 `main`。

## 部署前准备

准备 GitHub 账号、可使用 EdgeOne Pages 的腾讯云账号，并了解以下配置：

| 配置 | 何时需要 | 填在哪里 |
| --- | --- | --- |
| `QQ_SESSION_SECRET` | 可选，仅使用 QQ 音乐登录时填写，保护 QQ 登录会话 | EdgeOne 服务器环境变量 |
| `NETEASE_SERVER_COOKIE` | 希望访客使用站长网易云账号权限取流时配置 | EdgeOne 服务器环境变量 |
| 独立音乐 API 地址 | 无需配置，已内置三平台接口 | 沿用仓库构建设置 |
| AI API Key | 使用 AI 的人按需填写 | 网页「设置 → AI 服务」 |
| 访客歌单 ID | 已有配置，建议换成自己的 | `src/extensions/guest/public-playlists.json` |

免费套餐资源额度以[官方说明](https://edgeone.cloud.tencent.com/pages/document/162936949996421120)及控制台为准；音乐会员、AI 请求分别使用各平台和服务商的账号权益与额度。

## 创建部署

### 1. 导入仓库

点击部署按钮，或进入 [EdgeOne Pages 控制台](https://console.cloud.tencent.com/edgeone/pages)，新建项目并选择导入 Git 仓库。

1. 登录腾讯云，按提示绑定 GitHub。
2. 允许 EdgeOne GitHub App 访问 `folia-web-edgeone`，只授权了部分仓库时，将新仓库加入允许列表。
3. 选择 `xiangda233/folia-web-edgeone`，分支选择 **`main`**，根目录使用仓库根目录。
4. 填写自己的项目名，选择免费套餐。

使用自己的 Fork 或复制仓库时，选择自己账号下的对应仓库。私有仓库未显示时，先核对登录账号、仓库访问权限与 App 授权范围。GitHub 接入步骤见[官方快速开始](https://edgeone.cloud.tencent.com/pages/document/162936669376004096)。

### 2. 按需添加 QQ 会话密钥（可选）

**不使用 QQ 音乐登录时，直接跳过本步即可部署。** 需要 QQ 登录时，在 EdgeOne 项目的环境变量区域新增 `QQ_SESSION_SECRET`。本机安装了 Node.js 时，执行以下命令，将输出的 64 位十六进制字符串作为变量值：

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

每个站点独立生成，在控制台将变量名和值分开填写。使用服务器环境变量，名称不加 `VITE_` 前缀，也不要写进 GitHub 文件。变量应应用到实际部署环境，后续更新保留同一个值，避免已有 QQ 会话失效。

### 3. 确认构建设置

根目录 [edgeone.json](../../edgeone.json) 已包含完整配置：

| 项目 | 值 |
| --- | --- |
| Node.js | `24.11.0` |
| 安装命令 | `npm ci` |
| 构建命令 | 使用 `edgeone.json` 中完整的 `buildCommand` |
| 输出目录 | `./dist` |
| 函数目录 | 保留仓库的 `cloud-functions/` 和 `edge-functions/` |

完整构建命令会同步访客歌单配置、应用网易云依赖补丁，并设置同源接口 `/api/netease`、`/api/qq`、`/api/kugou` 和酷狗媒体中转 `/api/kugou-media`。

波点与汽水的网页接入默认关闭。试用时按[双音源预览指南](../../docs/EDGEONE_DUAL_SOURCE_PREVIEW.md)设置构建开关、运行时开关和各自的服务器会话密钥；这些变量不属于默认部署的必填项。汽水登录后的播放仍待各自项目验收。

如需手动填写构建命令，从 `edgeone.json` 原样复制完整 `buildCommand`；只填写 `npm run build` 会遗漏本版本的部署步骤。使用 Git 导入完整仓库，保留函数和声明的外部依赖；只上传 `dist` 静态文件会遗漏音乐后端。

### 4. 发布并检查

点击创建，等待安装、构建和发布完成，然后：

1. 打开分配的网站地址，确认首页与访客歌单显示。
2. 访问 `https://你的网站域名/api/health`，应返回 JSON，包含 `"status":"ok"` 和 `"service":"Folia API"`。
3. 用未登录窗口浏览访客歌单，检查列表加载、可播放歌曲与歌词。
4. 按需登录自己的音乐账号，检查搜索、歌单和播放。

健康检查通过只表示函数入口已运行，音乐登录、取流和 AI 连通性仍需分别验证。

## 修改访客歌单和欢迎语

编辑 [src/extensions/guest/public-playlists.json](../../src/extensions/guest/public-playlists.json)：

```json
{
  "playlists": [
    {
      "providerId": "netease",
      "id": "你的公开歌单ID",
      "name": "我的精选歌单"
    }
  ],
  "welcomeText": "欢迎来到我的音乐世界"
}
```

- `providerId`：网易云为 `netease`，QQ 为 `qq`，酷狗为 `kugou`。
- `id`：真实公开歌单 ID，以字符串填写，替换示例占位内容。
- `name`：歌单名称，可留空。
- `welcomeText`：访客入口欢迎语。

可以在 `playlists` 数组中添加多张歌单。这里只放公开信息；修改后推送到部署分支，等待新部署完成。构建会同时更新函数侧的访客歌单配置。

## 访客播放：配置网易云 Cookie

**这是让访客无需登录、由服务器使用站长网易云账号取流的配置。** 平台返回完整音频时可完整播放，实际取决于账号权益、歌曲版权、Cookie 是否有效及部署网络，配置后也可能返回试听或无音源。

### 获取和填写

1. 在你自己的网易云音乐网页版登录账号。
2. 打开浏览器开发者工具，在「应用 / 存储 → Cookie」中找到 `music.163.com` 的 `MUSIC_U`，复制它的值。
3. 在 EdgeOne 项目新增服务器环境变量 `NETEASE_SERVER_COOKIE`，按以下格式填写值：

```text
MUSIC_U=你自己的MUSIC_U值
```

需要时可以追加对应账号的 `__csrf`：

```text
MUSIC_U=你自己的MUSIC_U值; __csrf=你自己的__csrf值
```

4. 选择实际部署使用的环境，保存后创建新部署。旧部署不会自动读取新变量。
5. 用未登录的无痕窗口打开站点，播放预设的网易云访客歌单；检查试听标记、能否超过 30 秒以及接近曲目结尾。

### 生效范围与维护

- 仅用于已经过访客公开歌单白名单和歌曲归属校验的网易云取流；支持尝试标准、极高、无损和 Hi-Res，默认优先 Hi-Res。单曲、账号或上游不支持所选档位时，实际音质可能降级；该配置不适用于 QQ / 酷狗。
- Cookie 留在服务器环境变量中，取流响应仅返回播放相关字段，不将 Cookie 本身下发浏览器。
- 歌单读取、歌词、副歌、登录、退出和账号写操作不使用这个服务器 Cookie；已登录用户继续使用自己的凭据。
- 不配置时使用匿名取流。Cookie 过期时替换并重新部署；停用时删除或清空变量，再重新部署。
- Cookie 属于登录凭据，只放服务器环境变量，不加 `VITE_` 前缀，不放 GitHub、公开歌单文件或网页 AI 设置，也不要发给访客。

更多接口细节和故障阶段见 [开发维护记录](MAINTENANCE.md)。

## AI 服务

1. 打开网页 **设置 → AI 服务**，选择服务商。
2. 填写自己的 API Key、可用模型及适用的 API 地址。
3. 测试连接，保存后使用 AI 主题生成、歌词分词等功能。

复用上游 10 个服务商入口：OpenAI、Anthropic、Google Gemini、DeepSeek、Kimi、GLM、Qwen、腾讯 TokenHub、MiMo、Custom。模型列表、手动模型、温度和流式能力随服务商而异。

浏览器直接请求服务商，无需站长在 EdgeOne 放置服务器 AI Key。服务商需要允许浏览器跨域访问；部分 GLM、TokenHub、Qwen 区域入口已有 CORS 限制记录，详见 [支持与验证边界](../../docs/WEB_AI_PORT.md#provider-能力与实测边界)。

Key 以明文保存在当前浏览器 localStorage，同源脚本可能读取，公共设备请谨慎保存。清除站点数据会删除配置，不同设备不会自动同步；OBS 浏览器源需在其自身环境配置。

## 网页模组与视频导出

- 保留 `/api/mod-market` 云函数用于读取官方模组的公开 ZIP 和 README。浏览器安装前仍会校验文件和签名；模组总开关和社区模组默认关闭，文件与启用状态保存在当前浏览器。
- 试验性视频导出在桌面 Chrome 或 Edge 的「设置 → 播放控制 → 视频导出」。请选择当前播放器标签页并共享标签页音频；不需要额外的服务器或 FFmpeg。

## 更新已部署的网站

| 部署方式 | 更新方式 |
| --- | --- |
| 直接关联本仓库 `main` | 分支收到推送后，由关联的 EdgeOne Git 集成触发构建，在控制台确认结果。 |
| 关联自己的 Fork | 先同步上游到自己的部署分支，再由自己的 EdgeOne 项目构建。 |
| 使用独立复制仓库 | 自己合并需要的更新，再推送到关联分支。 |

本仓库的更新不会自动进入用户的 Fork 或独立副本。同步代码时检查自己的歌单配置是否有冲突，保留服务器环境变量，并确认关联的是预期生产分支。

本仓库的默认分支已从 `edgeone` 更名为 `main`。已有 EdgeOne 项目请在构建部署设置中将生产分支改为 `main`，保存后重新部署。

已有站点如果关联旧仓库，新建 GitHub 仓库不会自动迁移该站点。需要在 EdgeOne 项目设置中重新关联仓库，或用新仓库创建新项目。

## 常见问题

| 现象 | 检查方式 |
| --- | --- |
| 找不到私有仓库 | 核对 GitHub 账号访问权限和 EdgeOne GitHub App 授权范围。 |
| 构建失败 | 核对 Node 版本、完整构建命令、根目录和 `npm ci` 安装日志。 |
| 页面打开但接口 404 | 确认导入完整仓库并保留 `cloud-functions/`，先检查 `/api/health`。 |
| QQ 登录缺少配置 | 检查 `QQ_SESSION_SECRET` 名称、部署环境和最近部署。 |
| 访客歌单为空 | 检查平台标识、歌单 ID、公开状态，修改后重新部署。 |
| 访客只能试听或取流失败 | 检查 `NETEASE_SERVER_COOKIE` 格式、有效期、账号权益、歌曲是否在预设歌单，以及云端网络。 |
| 模组列表可见但无法安装 | 核对是否部署了 `/api/mod-market`，并确认模组支持浏览器、签名有效且社区模组已按需开启。 |
| AI 连接失败 | 检查 Key、模型、地址、服务商额度及 CORS / 区域限制。 |
| 推送后网站未变化 | 核对关联仓库、生产分支与最近部署结果，再刷新浏览器。 |

本文已按当前实现核对配置与路径。此次迁移未创建 EdgeOne 线上项目，也未用全新账号实际验收部署按钮到上线的完整流程。代码已有验证范围见 [Web AI 交付记录](../../docs/WEB_AI_PORT.md)；接口进阶说明见 [维护记录](MAINTENANCE.md)。

返回 [项目首页](../../README.md)。
