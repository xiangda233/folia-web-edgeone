# Folia Web AI 移植交付记录

核对日期：2026-12-04（Asia/Shanghai）。工作分支：`edgeone`，修改基点：`b8f9b8a`；官方上游核对版本：`a82d000`。已实际修改代码并执行测试；最终提交链接和推送状态见交付消息。

## 架构与官方源码复用

官方已有 10 个 Provider：OpenAI、Anthropic、Google Gemini、DeepSeek、Kimi、GLM、Qwen、腾讯 TokenHub、MiMo、Custom。`shared/ai/providerRegistry.mjs` 是唯一的 Provider 注册表。各 Adapter 都是无存储、无网络的纯 JavaScript，负责请求体、模型能力、输出格式、温度、推理参数和模型目录规则；`attemptRunner.mjs` 负责请求形状协商与成功形状记忆。

官方桌面请求由 `electron/aiTextClient.cjs` 和 `electron/ai/` 执行。密钥仍通过 `electron/aiCredentialStore.cjs` 留在主进程，使用原有 safeStorage 与站点绑定；系统代理和 IPC 保持原实现。设置页只拿密钥状态和用户新输入的替换值。

Web 复用相同的 `AiServicePage`、`AiProviderSettings`、`AiModelPicker`、`AiConnectionTest`、`useAiModels` 和整个 settings kit。没有第二套 Web AI 页面。`useAiSettingsController` 将同一份官方 JSX 接到桌面设置模型或浏览器配置；Web 的系统代理开关保留官方控件外观、禁用并解释浏览器网络限制，其他真正依赖 Electron 的分类仍隐藏。

```mermaid
flowchart TD
    UI[官方 AI 设置 UI / settings kit] --> Controller[useAiSettingsController]
    Controller --> Desktop[原桌面设置模型与凭据 IPC]
    Controller --> Store[useWebAiSettingsStore]
    Features[主题 / 歌词分词 / OBS] --> Facade[services/aiText]
    Facade --> Electron[Electron 原请求执行层]
    Facade --> Browser[services/ai 浏览器执行层]
    Browser --> Registry[官方 Registry / Adapter / attemptRunner]
    Browser --> Store
    Browser --> Direct[浏览器 fetch 直连所选服务商]
```

浏览器执行层只增加运行环境适配：Fetch、响应读取、SSE、AbortController、超时、模型目录分页、错误归类与密钥脱敏。OpenAI 兼容请求继续使用官方 `buildCompatibleBody`、`sendOpenAICompatibleRequest`、推理预算和 Adapter 协商；Anthropic 使用官方原生 Messages body；Gemini 使用官方原生 body 与 Schema。不会把所有服务商转换成 DeepSeek 或统一成 OpenAI 协议。

## 密钥与配置

`folia_web_ai_v1` 存储活动 Provider 和独立 profiles。每个 Provider 分别保留 Key、API URL、模型、温度和流式开关；未保存表单切换时也保留各自草稿。兼容接口的已存 Key 绑定到 API origin，地址换站点后要求重新输入 Key。连接测试与模型获取可使用尚未保存的输入值。

旧 `folia_web_deepseek_ai_v1` 继续可读，在成功持久化新文档后删除。旧自定义 API URL 按官方 Registry 推导实际 Provider，避免密钥迁移到错误 profile；清除后不会因旧键残留而恢复。存储写入失败会显示错误，并保留原持久化数据。

Key 只用于发往配置的服务商认证头；不放入 URL、日志、主题、歌单、普通配置导出、同步或 EdgeOne 请求。请求不跟随重定向，不携带 Folia 站点 Cookie，错误和返回文本会脱敏。拒绝 URL 中的账号密码、查询参数和片段；远程 API 使用 HTTPS，本机 localhost 可用 HTTP。

页面明确说明：localStorage 不加密，同源恶意脚本可能读取；公共设备不建议保存；清除站点数据会删除密钥，不同设备不自动同步。没有新增账号系统。

## 主题、分词和 OBS

官方 `electron/main.cjs` 的完整主题 Prompt、源文本构造、JSON Schema、Gemini Schema 和输出预算提取至 `shared/ai/themeDefinition.mjs`，桌面与 Web 共用。与基点逐项执行比较，四项内容均一致：system prompt、source prompt、JSON Schema、Gemini Schema。双主题、名称描述、配色、关键词颜色、Lucide 图标、清洗与原主题保存／切换链路继续保留。

歌词分词复用官方 shared Prompt、Schema、预算和无损解析器，保留原批次、缓存、进度和渲染链路，没有修改歌词时间轴、播放器或 Visualizer 核心。

OBS 动态主题也使用当前浏览器保存的同一份配置，无 Key 时报告配置缺失，由原 OBS 调用方保留既有主题回退行为；不会使用部署者服务器 Key。OBS 浏览器源与普通浏览器是不同存储环境，需在相应环境配置 Key；未加入跨环境密钥传输。已有 Worker/API 服务器路由保留以免影响其他独立消费者，但 Web AI 功能不再调用这些路由。

## Provider 能力与实测边界

下表的“预检通过”仅表示无 Key OPTIONS 请求获得相应跨域许可，不代表有效账号的真实生成或模型列表调用成功。认证后的响应仍可能受账户、组织、地区和服务商政策影响。Custom 取决于用户自己的端点。

| Provider | 官方协议 | 浏览器 CORS 预检 | 官方模型获取 | 官方流式开关 | 有效 Key 真实 API |
|---|---|---|---|---|---|
| OpenAI | Chat Completions | POST／模型 GET 通过 | 支持 | 支持 | 未验证 |
| Anthropic | Messages 原生 | POST／模型 GET 通过，带浏览器专用头 | 支持 | 隐藏（官方禁用） | 未验证 |
| Google Gemini | generateContent 原生 | POST／模型 GET 通过 | 支持 | 隐藏（官方禁用） | 未验证 |
| DeepSeek | 官方适配的 OpenAI 兼容 | POST／模型 GET 通过 | 支持 | 支持 | 未验证 |
| Kimi | 官方适配的 OpenAI 兼容 | 中国／国际 POST 和模型 GET 通过 | 支持 | 支持 | 未验证 |
| GLM | 官方适配的 OpenAI 兼容 | 中国／国际 POST 未返回跨域许可 | 官方不发请求，建议模型＋手动输入 | 支持，直连受 CORS 限制 | 未验证 |
| Qwen | 官方适配的 OpenAI 兼容 | 中国／新加坡全通过；香港 POST 通过、模型 GET 未通过；美国模型 GET 通过、POST 未通过 | 支持，分站点受限 | 支持 | 未验证 |
| 腾讯 TokenHub | 官方适配的 OpenAI 兼容 | 中国／国际 POST 和模型 GET 均未通过 | 支持，直连受 CORS 限制 | 支持 | 未验证 |
| MiMo | 官方适配的 OpenAI 兼容 | POST／模型 GET 通过 | 支持 | 支持 | 未验证 |
| Custom | 官方 Custom OpenAI 兼容 | 依端点策略 | 支持，依端点目录 | 支持，依端点实现 | 未验证 |

原始结果：[生成接口预检](web-ai/cors-completions.json)、[模型接口预检](web-ai/cors-models.json)。页面对 GLM、TokenHub、Qwen 美国／香港站点显示限制提示，保留用户重新测试的能力。网络／CORS 与 HTTP 认证错误分别处理，不使用公共代理或部署者备用密钥。

Anthropic 的浏览器请求头和组织级限制已对照[官方认证文档](https://platform.claude.com/docs/en/manage-claude/authentication)核验。Gemini 浏览器运行环境参考[官方 JavaScript SDK 文档](https://googleapis.github.io/js-genai/index.html)。各协议与模型参数继续以仓库官方 Adapter 为准，没有擅自升级模型或重写服务商策略。

## 验证记录

### TypeScript

执行 `npm run typecheck`。本次新增／修改代码没有新增类型错误；全仓仍有修改前同样的 5 处错误：`sources/netease/core/netease.ts:338` 的 nullable 类型和 `test/unit/onlineMusic/guestAudioFallback.test.ts` 的 4 处 mock 返回类型冲突。未关闭检查，也未把这些原有问题混入此次 AI 改动。

### ESLint 与架构检查

执行 `npm run lint -- --base b8f9b8a` 和 `npm run dedicatus -- --base b8f9b8a`；修复新增问题，删除已失效的旧抑制条目，没有扩大基线。存储契约快照只追加新 Web AI 键和保留的旧 DeepSeek 键，旧键未改名。

### Vitest

执行全量与针对性测试。全量基线在修改前已有 144 项失败，涉及 Windows／原生功能、模组与旧快照等；最终一次全量运行记录为 17062 项通过、143 项失败、11 项跳过（21 个失败文件）；这次运行随后发现的越南语新词条缺失已补齐，并单独复测语言契约（7 项通过）。全量检查不记为全绿，未用跳过或删除失败测试掩盖这些原有问题。针对 AI、设置、官方适配器、主题、OBS、存储及桌面 AI 的回归集合最终为 58 个文件、1421 项测试通过（包含第二轮修复的温度空值和收尾自检的 Gemini 模型前缀回归）。

覆盖协议 body、认证头、官方主题 Prompt／Schema、DeepSeek 分词、OpenAI／Anthropic／Gemini／Custom、温度、流式 SSE 分片与中途错误、拒答事件、取消、超时、分 Provider 持久化、地址绑定、旧 Key 迁移、配额失败、模型分页与脱敏、过期模型响应、配置导出无 Key、设置导航与命令入口。测试中的 HTTP 响应均为 Mock，不冒充真实服务商成功。

### Chrome UI

`test/ui/webAiSettings.spec.ts` 两项端到端测试通过：使用实际应用和官方控件，验证 Provider、未保存 Key 的连接测试、模型获取、保存刷新、温度／stream、切换 Provider、清除、手动模型、设置搜索，以及 390px 手机布局与菜单边界。HTTP 由 Playwright Mock；浏览器中没有伪造 Electron 对象。

### 生产构建

执行 `npm run build`（包含 `build:vercel-api` 与 Vite），生产构建成功。未执行生产发布操作。

### Electron 与播放器回归边界

使用 `run-desktop` 技能启动官方与当前分支的隔离 Electron profile，实际打开原 AI 设置页。当前分支真实 IPC 连接测试无 Key 时返回 `errorKind=config`，主题 IPC 成功加载提取后的共享模块并报告缺 Key。原 safeStorage、主进程协议和代理执行层未替换。

主题／歌词／OBS 相关单测通过。真实网易云扫码／账号登录、联网搜索／播放、逐词同步的人工试听、全部 Visualizer 的视觉效果、带真实 Key 的桌面／OBS 生成、系统代理联网效果：均标记未验证，没有把 Mock 或静态核对当作实测。

## UI 对比

当前附件仅含任务文本，没有用户原提及的截图，因此另从官方仓库实际运行截图作为对照。以下均已打开检查：

- [官方上游 Electron 原版页面](web-ai/upstream-desktop.png)
- [当前分支 Electron 页面](web-ai/edgeone-desktop.png)
- [Web 桌面页面](web-ai/web-desktop.png)
- [Web 手机页面](web-ai/web-mobile.png)

官方同一份 JSX、Group／Row／Button／Select／TextField／Toggle／NumberField／Reveal／Value 以及 kit CSS、动画保持复用。截图 Provider 和窗口缩放不同，因此不是像素差异基线。Web 增加本地存储／CORS 提示、禁用系统代理，手机继续使用原紧凑导航与纵向滚动；真正的桌面、妙控窗、模组等桌面分类没有暴露给 Web。

## 独立审查

第一轮核实 3 项中等问题并修复：自定义旧 API 地址迁移 profile 不一致；SSE 拒答事件丢失；浏览器自有错误未翻译。补充迁移存储与 UI、流式拒答、中／印尼语缺 Key 识别回归。第二轮核实温度输入清空后错误发送 0 的中等问题，已恢复官方默认 0.7 并保留显式 0，新增请求回归。收尾自检另对齐了桌面端去除 Gemini `models/` 模型前缀后再选择 Adapter 请求形状的行为，并补回归。第二轮修复和这项收尾修复未再经独立审查；按项目流程不开展第三轮。最终结果同时记录在交付消息。

## 文件清单

### 新增

- `shared/ai/themeDefinition.mjs`：官方完整主题定义，共享给两端。
- `src/services/ai/aiSettings.ts`：平台共用设置契约。
- `src/services/ai/browserConnection.ts`：地址／密钥绑定、认证头、取消与超时。
- `src/services/ai/browserClient.ts`：官方 Adapter 的浏览器执行层。
- `src/services/ai/browserModels.ts`：官方模型目录的浏览器 IO。
- `src/services/ai/browserResponse.ts`：有界响应与 Chat Completions SSE。
- `src/services/ai/browserErrors.ts`：浏览器错误翻译。
- `src/stores/useWebAiSettingsStore.ts`：独立 Provider 配置与旧存储迁移。
- `src/components/modal/settings/pages/ai/useAiSettingsController.ts`：同一官方 UI 的平台 Controller。
- `test/unit/services/browserAi.test.ts`、`test/ui/webAiSettings.spec.ts`：新增回归。
- 本报告和 `docs/web-ai/`：截图、无 Key CORS 原始记录。

### 修改

- `electron/main.cjs`：主题定义提取后的组装调用。
- `src/services/aiText.ts`：统一桌面／浏览器入口和 OBS BYOK。
- `src/components/modal/SettingsModal.tsx`：读取统一的 Web Key 状态。
- `src/components/modal/settings/pages/ai/AiProviderSettings.tsx`：官方 JSX 接 Controller，按环境显示代理与提示。
- `src/components/modal/settings/pages/AiConnectionTest.tsx`、`ai/useAiModels.ts`：取消和过期结果处理。
- `src/vite-env.d.ts`：浏览器表单温度与凭据版本。
- `src/i18n/locales/{en,zh-CN,in,vi}.ts`：Web 说明、限制和错误文案。
- `dev/dedicatus/storageKeys.mjs`、`eslint-suppressions.json`：键登记和减少旧抑制。
- `vitest.config.ts`：纳入原先遗漏的 `.test.tsx`。
- `test/unit/services/{aiTextArchitecture,aiTextRequests,webDeepSeek}.test.ts`：统一架构与迁移回归。
- `test/unit/settings/{aiProviderSettings,aiConnectionTestBridge,visualConfigTransfer}.test.ts`、`webDeepSeekSettings.test.tsx`：官方 UI、平台入口和导出保护。
- `test/unit/stores/__snapshots__/storeContract.test.ts.snap`：追加已登记的存储键。

### 删除与保持复用

迁移功能和测试后删除 `src/services/webDeepSeek.ts`、`src/components/modal/settings/pages/ai/WebDeepSeekSettings.tsx`。`webDeepSeek` 测试文件名保留，专门守住已发布旧配置的兼容性。

官方 `AiServicePage.tsx`、`AiModelPicker.tsx`、settings kit、Provider Registry、所有 10 个 Adapter、`aiTasks`、`attemptRunner`、`compatibleBody` 原文件直接复用，没有复制第二份或改变服务商能力表。
