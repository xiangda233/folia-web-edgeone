# Folia Web · EdgeOne

**部署自己的 Folia 音乐网站：EdgeOne 一键部署，内置音乐 API，访客歌单，恢复 AI 服务。**

基于 [Folia](https://github.com/chthollyphile/folia-major) 的社区 Web 适配版本，由 [xiangda233](https://github.com/xiangda233) 维护。保留上游播放器、歌词动效与主题体系，重点完善 EdgeOne 部署、访客体验和 AI 服务恢复。修改说明更新于 2026-12-05。

[![使用 EdgeOne Pages 部署](https://cdnstatic.tencentcs.com/edgeone/pages/deploy.svg)](https://console.cloud.tencent.com/edgeone/pages/new?repository-url=https%3A%2F%2Fgithub.com%2Fxiangda233%2Ffolia-web-edgeone%2Ftree%2Fedgeone&env=QQ_SESSION_SECRET)

**演示站点：[music.yuixd.top](https://music.yuixd.top)**

[部署教程](deploy/edgeone/README.md) · [访客歌单](deploy/edgeone/README.md#修改访客歌单和欢迎语) · [访客播放 Cookie](deploy/edgeone/README.md#访客播放配置网易云-cookie) · [AI 服务](deploy/edgeone/README.md#ai-服务)

> 当前仓库为私有准备版本。部署账号需要仓库访问权限，并授权 EdgeOne 访问本仓库，私有阶段建议通过控制台直接导入 Git 仓库。面向所有用户开放一键部署前，需要公开仓库或提供可公开访问的部署模板。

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
| **访客工具与音质** | 恢复右下角原版工具和设置入口；可在原音质菜单自由选择，默认优先 Hi-Res，实际音质以平台返回为准。 |
| **网页版模组市场** | 可在浏览器安装和启用兼容的已签名模组；模组总开关与社区模组均默认关闭。 |
| **视频导出（试验）** | 电脑 Chrome 或 Edge 实时录制当前播放器标签页的画面与音频，可录整首或从当前进度开始，不支持透明视频。 |

音乐搜索、登录、音质和播放范围取决于平台接口、版权、账号权益及部署网络。

## 几步部署

1. 点击上方按钮，或在 EdgeOne Pages 导入 `xiangda233/folia-web-edgeone` 的 **`edgeone` 分支**。
2. 选择免费套餐，并授权 GitHub 仓库访问权限。
3. 添加服务器环境变量 **`QQ_SESSION_SECRET`**，填入自己生成的随机密钥。
4. 使用根目录 [edgeone.json](edgeone.json) 的完整构建配置，创建部署。
5. 按需配置访客歌单、网易云访客播放 Cookie；使用 AI 时在网页「设置 → AI 服务」中填写自己的 Key。

本机装有 Node.js 时，可用以下命令生成 QQ 会话密钥：

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

**无需手动音乐 API，不等于所有功能都无需配置。** `QQ_SESSION_SECRET` 用于 QQ 会话；`NETEASE_SERVER_COOKIE` 用于可选的访客服务器取流；AI Key 由使用者按需填写。

首次部署仍需登录、授权和确认配置。EdgeOne 免费套餐有函数调用、构建等额度，具体以[官方说明](https://edgeone.cloud.tencent.com/pages/document/162936949996421120)和控制台为准；音乐会员及 AI 服务按各自规则计费。

## 访客歌单与完整播放

修改 [src/extensions/guest/public-playlists.json](src/extensions/guest/public-playlists.json)，设置自己的公开歌单和欢迎语后重新部署：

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

平台标识支持 `netease`、`qq`、`kugou`。配置中仅填写公开信息；仓库已有当前站点的歌单，可替换成自己的。

**网易云访客服务器取流**：在 EdgeOne 服务器环境变量中配置 `NETEASE_SERVER_COOKIE`，值为 `MUSIC_U=你自己的Cookie值`，然后重新部署。Cookie 由服务器用于已配置公开歌单内歌曲的取流，访客无需登录，Cookie 本身不下发到浏览器。该配置只用于网易云，不会让访客获得账号管理权限。

未配置时使用匿名取流；配置后，完整播放仍以账号权益、Cookie 有效性及平台返回结果为准。详细获取、配置、验证和失效处理见 [访客播放教程](deploy/edgeone/README.md#访客播放配置网易云-cookie)。

## AI 服务

本版本恢复 Web 版 AI 服务，支持 AI 主题生成与歌词分词。

打开 **设置 → AI 服务**，选择服务商，填写 Key、模型及适用的 API 地址，测试连接后保存。

- 复用上游 10 个服务商入口：OpenAI、Anthropic、Google Gemini、DeepSeek、Kimi、GLM、Qwen、腾讯 TokenHub、MiMo、Custom。
- 各服务商分别保存配置，支持连接测试、模型列表和手动填写模型；温度、流式等能力随服务商而异。
- 浏览器直连所选服务商，实际可用性取决于 CORS、区域、模型与账号设置，详见 [支持与验证记录](docs/WEB_AI_PORT.md#provider-能力与实测边界)。
- Key 以明文保存在当前浏览器 localStorage，清除站点数据会删除，不同设备不会自动同步；公共设备请谨慎保存。
- OBS 浏览器源是独立存储环境，使用 AI 动态主题时需在对应环境配置 Key。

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
