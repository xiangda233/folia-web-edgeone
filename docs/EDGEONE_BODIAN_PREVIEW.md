# 波点音乐：EdgeOne 云函数试验版
使用网页前端及 EdgeOne Pages 的 `cloud-functions/` 和 `edge-functions/`。默认关闭，不影响原有三家平台和访客歌单。

## 单独预览
1. 用此分支创建独立的 EdgeOne 预览项目，保留仓库根目录的完整构建设置和 Node 24。
2. 在**测试环境**添加 `VITE_FOLIA_BODIAN_PREVIEW=true`（构建时纳入网页音源）和 `BODIAN_WEB_PREVIEW=true`（运行时打开函数）。
3. 添加独立服务器变量 `BODIAN_SESSION_SECRET`，用 `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` 生成，不加 `VITE_` 前缀。必须通过 HTTPS 使用二维码登录和音频；会话密钥也用于短效音频地址，不应写入日志、仓库或前端。
4. 部署后从原版「连接在线平台」选择波点，从手机波点 App 扫码并自行确认。测试刷新后的登录恢复、播放与退出；不要把二维码或账号凭据交给他人。

已接入搜索、详情、歌词、试听／可用音频及扫码、会话恢复和退出。账号凭据使用本站的 Secure、HttpOnly、SameSite Cookie 中的加密数据；不需要 KV、VPS 或常驻服务。波点的上游鉴权仍然决定可播范围。个人歌单、收藏专辑和喜欢的歌曲在登录后只读，不支持写入。歌单曲目由上游按当前账号权限返回。

已确认的音频 CDN 没有浏览器 CORS，故本次试验只中转已验证的 CDN 主机。音频优先经 `edge-functions/api/bodian-media.js` 流式返回，Node 云函数保留有界分段后备；两者只接受本站签发的短效地址，并校验大小和单段 Range，非法、未验证的地址不会转发。已实测的主机包括试听 CDN ga-sycdn.kuwo.cn 与普通音频 CDN bd-lv.kuwo.cn、bd-er.kuwo.cn。经 URL 签名和路径校验的酷我封面也通过同域函数读取，不代理任意图片地址。**波点音频经过 EdgeOne，会消耗函数和流量额度**，公开前请实测费用、额度和并发，并为 API 配置限流。

默认配置不包含波点；关闭任一开关并重新部署即可回退相应的前端/后端。此预览不表示已经通过真实账号扫码确认、EdgeOne 线上出网和长期播放的完整验收。

登录后原版「电台／推荐」使用波点原有的推荐歌单、发现歌单和私人 FM 接口；私人 FM 只有上游返回曲目时才显示。不新增独立的「每日推荐」或「探索」入口。
