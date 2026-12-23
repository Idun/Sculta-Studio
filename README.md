# Sculta Studio

> **核心上游引擎**
> - **Sculta**：[https://github.com/wrong-nebula/sculta](https://github.com/wrong-nebula/sculta) — 纯 Rust WASM 三维 CAD 参数化建模内核（`sculta-3d`）
> - **Bob**：[https://github.com/Bndrwe/bob](https://github.com/Bndrwe/bob) — 原生 Bob-Pipe 参数化建模与路径追踪渲染引擎（`vendor/bob/bob-linux-x86_64`，v1.1.1）

基于 **Sculta**、**Bob**、**Three.js** 与 **Gemini**（`@google/genai`）构建的双引擎交互式 3D 参数化建模工作台。支持通过自然语言或参考图片生成可验证的三维实体与场景，兼容多提供商 OpenAI 兼容网关，同时提供实时建模进度条、材质与颜色预设面板、一键全屏审阅、代码直编、视口交互变换、动画预览、中英文切换、引擎热更新以及按引擎区分前缀的项目配置 JSON 备份与恢复。

## 技术栈

- **前端框架**：React 19 + TypeScript + Vite 8 + Tailwind CSS v4
- **三维渲染**：Three.js（`OrbitControls`、`TransformControls`、`EdgesGeometry`）
- **Markdown 渲染**：`react-markdown` + `remark-gfm`（安全链接过滤、表格、代码块复制）
- **图标与国际化**：`qingicon-react`、内置中英文双语 Context（`src/lib/i18n.tsx`）
- **后端服务**：Express + `tsx`（开发环境通过 `vite.middlewares` 挂载前端）
- **双几何内核**：
  - **`sculta-3d`（^0.4.7）**：纯 Rust WASM 实体建模、拓扑不变量检查、接触/间隙 `lint`、B-Rep STEP/GLB/3MF/STL/OBJ/SVG/PNG 导出，支持服务端 npm 热更新。
  - **Bob（v1.1.1）**：Linux x86_64 原生二进制执行、SHA256 校验、缺失时单飞自动下载安装、4 套官方 `.pipe` 示例预设、光追渲染与 GIF/Y4M 动画导出，并配套零依赖纯 Node.js 四视图 PNG / 工程蓝图 SVG 渲染器（`bobViewRenderer.ts`）。
- **AI 能力**：`@google/genai`（^2.4.0，服务端调用，支持 SSE 流式输出、多模态参考图识别、Function Calling 与限流自动回退）、统一工具编排器（`agentHarness.ts`）以及第三方 / 本地 OpenAI 兼容网关服务端转发。

## 核心功能

### 1. 双引擎独立切换与版本更新
- 顶部导航栏集成 `EngineSwitcher`，可在 **Sculta** 与 **Bob** 两个建模引擎之间自由切换（状态持久化于 `localStorage`），并实时展示各引擎运行时状态。
- **Sculta 更新（`ScultaUpdateButton`）**：常驻显示当前 `sculta-3d` 版本，自动静默检查 npm 最新版，一键升级、同步 `SKILL.md` 并热重载 WASM 引擎与活跃会话。
- **Bob 运行与更新（`BobUpdateButton`）**：内置 `vendor/bob/bob-linux-x86_64`（v1.1.1），支持可执行权限自检与缺失时单飞自动拉取；顶栏提供版本查看、更新检测与一键更新能力。

### 2. AI 对话建模、实时进度条与 Skill 协同
- **双引擎共享建模进度条（`ModelingProgressBar`）**：Sculta 与 Bob 统一基于真实后端 SSE 阶段与轮次事件驱动（单调递增，无假定时器）。
  - 对话流卡片展示引擎标签、当前阶段、轮次（`turn/maxTurns`）、实时耗时、百分比与「规划 / 检查 / 构建 / 收尾」四步节点。
  - 3D 视口右上角同步展示紧凑版悬浮进度条；完成后停留于 `100%` 短暂提示再自动收起，中断或出错时立即清除。
- **面板折叠与消息交互**：AI 面板支持一键折叠为贴边窄栏；AI 回复支持完整 Markdown（GFM 表格、任务列表、代码块复制）；支持多轮对话、参考图粘贴/拖拽/上传、中断生成、多会话历史、`@part` 零件自动补全；用户消息的「撤回此条及后续回复，并回填到输入框」图标始终垂直居中紧贴对应消息气泡左侧（兼容纯文字、纯图片与图文混合消息）。
- **多来源模型选择**：
  - 内置 Gemini 预设：`gemini-helium`（中/低/极低思考）、`gemini-4-hydrogen`（中/低思考）、`gemini-3.5-flash-lite`（轻量高速），限流时自动回退至 `gemini-helium` 低思考模式。
  - 第三方与本地网关 API 卡片：内置 OpenAI、DeepSeek、通义千问 DashScope、智谱 GLM、Moonshot / Kimi、硅基流动 SiliconFlow、OpenRouter、Ollama、LM Studio、vLLM / SGLang 与自定义兼容网关，支持多模型拉取、连通性测试与视觉开关；API Key 仅保留在内存中。
- **双引擎 Skill 路由**：
  - `.agents/skills/sculta/SKILL.md`：Sculta-Pipe 语法、实体建模、布尔操作与拓扑验收。
  - `.agents/skills/sculta-scene-modeler/SKILL.md`：建筑群/室外与室内场景总图规划、尺度拆解与空间校验。
  - `.agents/skills/bob/SKILL.md`、`scenes.md`、`spec.txt`：Bob-Pipe 语言规范、场景构建指导与完整语法参考（支持在 `BobSkillPanel` 中切换查看与复制）。

### 3. 3D 视口、材质预设、一键全屏与变换
- **三种视图与一键全屏**：支持 **3D 预览**、**四视图 PNG**（含等轴测、正/右/俯/后/左视图；Bob 模式下还支持在视图与路径追踪光追渲染间切换）以及 **蓝图 SVG**。左上角模式切换栏旁提供一键 **全屏 / 退出全屏** 按钮，三种视图均可全屏沉浸式审阅，支持 `Esc` 退出并自动适配画布尺寸。
- **Bob 视图与蓝图渲染（`bobViewRenderer.ts`）**：直接解析 Bob 导出的 `scene.glb`，完成 glTF Y-up 到 Bob Z-up 坐标转换，输出 768×768 Z-buffer 多视角 PNG 与 1200×900 工程蓝图 SVG（低面数纯矢量描边、高面数零破洞正交 PNG 底图叠加矢量标注与图框）。
- **共享材质与颜色预设面板（`MaterialPresetPanel`）**：同时服务 Sculta 与 Bob，可从左侧工具栏「材质」或选中零件后的底部快捷按钮打开。提供 12 种常用材质预设（拉丝铝、阳极黑、抛光钢、黄铜、红铜、钛灰、哑光 ABS、烤漆白、橡胶、陶瓷、原木、透明玻璃）、12 色工业色板、自定义取色器、金属度 / 粗糙度 / 不透明度滑块，支持作用于选中零件或全部零件，并可单独恢复默认或全部重置。
- **坐标变换与动画预览**：
  - 左侧工具栏集成重置视角、线框、轮廓描边、工业分色、材质、测量网格、坐标轴、透视/正交投影切换、动画时间轴入口、步进与零件清单。
  - 底部中心操作栏集成 `@part` 引用、**移动 / 旋转 / 缩放** 三维坐标轴（`TransformControls`）、数值精调与重命名弹窗、材质快捷入口、聚焦、复制、隐藏/显示、删除与撤销/重做。
  - 右下角内置交互式 **View Cube / Orientation Gizmo**；底部提供 `AnimationPreviewBar` 动画时间轴预览控制。
  - `src/lib/transformSync.ts` 负责 Three.js Y-up 与建模引擎 Z-up 间的仿射变换换算与 Sculta-Pipe 变换代码同步。

### 4. 代码直编、体检报告、导入导出与项目备份
- **代码编辑器**：Sculta 使用 `CodePanel`（含啮合直齿轮、五孔安装法兰等内置预设）；Bob 使用 `BobCodePanel`（可一键加载 `vendor/bob/examples/` 下的 `teapot.pipe`、`table_lamp.pipe`、`gear_train.pipe`、`animation.pipe`）。
- **检查报告**：Sculta `InspectPanel` 展示拓扑不变量、水密性、欧拉示性数、亏格、接触/间隙与特征识别；Bob `BobInspectPanel` 展示 Bob 场景几何与部件统计信息。
- **导入与导出**：
  - Sculta 支持导入 `.glb` / `.obj` / `.stl`，导出 `GLB`、`STEP`、`3MF`、`STL`、`OBJ`、`SVG`、`PNG` 与 `.sculta` 源码。
  - Bob 支持导入 `.pipe` / `.obj` / `.stl`，导出 `Bob-Pipe (.pipe)`、`GLB`（完整场景 / 末尾零件）、`3MF`、`STL`、`OBJ`、`SVG` 工程蓝图、四视图 `PNG`、光追渲染 `PNG`、`GIF` 动画与 `Y4M` 视频。
- **项目配置备份与恢复（`src/lib/backup.ts`）**：支持导出与导入 JSON 备份（最大 25 MB，最多保留 30 条对话线程），**按当前引擎自动区分文件名前缀**：Sculta 模式下为 `sculta-project-backup-YYYY-MM-DD.json`，Bob 模式下为 `Bob-project-backup-YYYY-MM-DD.json`。

### 5. 双语界面与快捷键弹窗
- 内置 `LanguageToggle` 与 `i18n.tsx`，支持简体中文 / English 实时切换并持久化。
- 顶栏提供 `ShortcutsModal` 快捷键速查弹窗。

## 目录结构

```text
.
├── .agents/
│   └── skills/
│       ├── bob/
│       │   ├── SKILL.md                     # Bob-Pipe 语言规范与 AI 建模技能说明
│       │   ├── scenes.md                    # Bob 场景构建与空间组织参考
│       │   └── spec.txt                     # Bob-Pipe 完整语法规范
│       ├── sculta/
│       │   └── SKILL.md                     # Sculta 内核建模规范（随更新自动同步）
│       └── sculta-scene-modeler/
│           └── SKILL.md                     # Sculta 场景规划与空间精修规范
├── vendor/
│   └── bob/
│       ├── bob-linux-x86_64                 # Bob v1.1.1 Linux x86_64 原生二进制
│       ├── SHA256SUMS                       # 二进制校验和
│       ├── version.json                     # 当前安装版本元数据
│       └── examples/
│           ├── animation.pipe               # 官方动画示例
│           ├── gear_train.pipe              # 官方齿轮系示例
│           ├── table_lamp.pipe              # 官方台灯示例
│           └── teapot.pipe                  # 官方茶壶示例
├── .env.example                             # 环境变量模板（不含真实密钥）
├── .gitignore                               # Git 忽略规则
├── agentHarness.ts                          # 统一 AI 工具调用轮次、阶段元数据与纠错提示编排
├── bobEngine.ts                             # Bob 会话管理、二进制自检/自动安装/更新与 REST 路由
├── bobViewRenderer.ts                       # 零依赖 GLB → 四视图 PNG / 工程蓝图 SVG 渲染器
├── bun.lock                                 # 依赖锁定文件
├── index.html                               # 前端 HTML 入口
├── metadata.json                            # 应用元信息与能力声明
├── package.json                             # 依赖与 npm 脚本
├── README.md                                # 项目说明文档
├── server.ts                                # Express 后端、Sculta 会话/热更新与双引擎 AI 流式服务
├── tsconfig.json                            # TypeScript 编译配置
├── vite.config.ts                           # Vite 构建与开发配置
└── src/
    ├── main.tsx                             # React 挂载入口
    ├── index.css                            # Tailwind CSS v4 全局样式与进度条流光动画
    ├── types.ts                             # 前后端共享类型（快照、Skill、进度条、API 卡片、Bob 等）
    ├── App.tsx                              # 主状态总控、双引擎切换、流式进度状态、撤销/重做与布局编排
    ├── lib/
    │   ├── api.ts                           # Sculta / Agent / 网关测通 / 更新 REST 与 SSE 封装
    │   ├── bobApi.ts                        # 引擎切换、Bob REST / SSE 流式与视图/蓝图 URL 构造
    │   ├── backup.ts                        # 项目配置 JSON 备份导出（按引擎区分前缀）、解析与校验
    │   ├── i18n.tsx                         # 中英文国际化 Provider 与 Hook
    │   ├── providers.ts                     # 第三方与本地网关 preset、卡片创建与校验工具
    │   └── transformSync.ts                 # 仿射变换逆运算与 Sculta-Pipe 坐标变换代码同步
    └── components/
        ├── AgentPanel.tsx                   # AI 对话面板、折叠栏、多来源模型选择器、撤回对齐与实时进度
        ├── AnimationPreviewBar.tsx          # 3D 视口底部动画时间轴与播放控制
        ├── BobCodePanel.tsx                 # Bob-Pipe 脚本编辑器、官方示例加载与导入
        ├── BobExportMenu.tsx                # Bob 多格式导出与 Bob 前缀 JSON 备份菜单
        ├── BobInspectPanel.tsx              # Bob 场景几何与部件体检面板
        ├── BobSkillPanel.tsx                # Bob 专属 Skill / Scenes / Spec 切换查看器
        ├── BobUpdateButton.tsx              # 顶栏 Bob 版本展示、检测与更新按钮
        ├── CodePanel.tsx                    # Sculta-Pipe 脚本编辑器、资产导入与撤销/重做
        ├── EngineSwitcher.tsx               # 顶栏 Sculta / Bob 双引擎切换控件
        ├── ExportMenu.tsx                   # Sculta 多格式导出与 sculta 前缀 JSON 备份菜单
        ├── InspectPanel.tsx                 # Sculta 拓扑不变量、接触/间隙与特征体检面板
        ├── LanguageToggle.tsx               # 中英文语言切换控件
        ├── MarkdownMessage.tsx              # AI 回复安全 Markdown 渲染器
        ├── MaterialPresetPanel.tsx          # 双引擎共享 PBR 材质预设、色板与参数微调面板
        ├── ModelingProgressBar.tsx          # 双引擎共享进度条（对话流卡片 / 视口紧凑胶囊双形态）
        ├── OrientationGizmo.tsx             # 交互式 View Cube 与红黄蓝坐标轴指示器
        ├── ScultaUpdateButton.tsx           # 顶栏 Sculta 版本展示与一键热更新按钮
        ├── SettingsMenu.tsx                 # Gemini 模型、API 卡片管理、单位/严格模式与备份恢复
        ├── ShortcutsModal.tsx               # 快捷键速查弹窗
        ├── SkillDocsView.tsx                # Sculta 双 Skill 文档与协作规则查看器
        └── Viewport3D.tsx                   # Three.js 视口、一键全屏、材质覆盖、工具栏与 PNG/SVG 切换
```

## 核心模块与文件职责

| 模块 / 文件 | 职责说明 |
| --- | --- |
| `server.ts` | 主服务端入口：提供 Sculta `sculta-3d` 会话与热更新、挂载 `bobEngine.ts` 路由、双引擎 `/api/agent/chat` 与 `/api/agent/chat/stream` SSE 编排、Gemini Function Calling、模型限流回退及 OpenAI 兼容网关代理转发。 |
| `agentHarness.ts` | 统一定义 Sculta 与 Bob 的最大轮次（`maxTurns`）、工具到进度阶段（`thinking` / `inspecting` / `evaluating` / `exporting`）的映射及重试纠错提示。 |
| `bobEngine.ts` | 管理 Bob 会话、二进制权限修复与缺失自动安装、版本检查/更新、工具执行、`bob_eval` / `bob_render` / 资产导入导出以及 `/api/engines/*`、`/api/bob/*` 路由注册。 |
| `bobViewRenderer.ts` | 零外部依赖（仅用 `node:zlib`）解析 Bob 导出的 `scene.glb`，生成 `quad / iso / front / back / left / right / top` Z-buffer PNG 与 1200×900 工程蓝图 SVG。 |
| `src/App.tsx` | 前端总控容器，协调 Sculta 与 Bob 双引擎快照、撤销/重做栈、`modelingProgress` 单调进度状态、多 API 卡片与内存密钥映射、多会话聊天历史、面板折叠状态及代码预览提交。 |
| `src/components/Viewport3D.tsx` | 双引擎共享 3D 视口：加载 GLB、维护 `meshMaterialEntriesRef`（`origMats` / `cadMats` / `customMats`）、一键全屏展开（覆盖 3D/PNG/SVG）、`TransformControls` 交互变换、多选/隐藏与快捷键。 |
| `src/components/MaterialPresetPanel.tsx` | 双引擎共享材质与颜色预设面板（12 种 PBR 预设、12 色板、自定义颜色与金属度/粗糙度/不透明度滑块）。 |
| `src/components/ModelingProgressBar.tsx` | 共享 AI 建模进度条，包含 `normalizeProgressStage`、`computeModelingProgressPercent` 以及 `panel`（对话区卡片）与 `compact`（视口右上角悬浮）两种渲染形态。 |
| `src/components/AgentPanel.tsx` | AI 对话流容器、折叠/展开按钮、模型来源切换、引用补全、进度卡片挂载与紧贴用户消息气泡左侧的撤回图标布局。 |
| `src/components/BobSkillPanel.tsx` | 展示 Bob `SKILL.md` / `scenes.md` / `spec.txt` 文档状态、来源与一键复制。 |
| `src/components/EngineSwitcher.tsx` | 顶部 Sculta / Bob 引擎切换器，展示各引擎可用状态。 |
| `src/components/ExportMenu.tsx` / `BobExportMenu.tsx` | 分别提供 Sculta 与 Bob 的格式导出以及各自引擎前缀的 JSON 备份导出。 |
| `src/components/ScultaUpdateButton.tsx` / `BobUpdateButton.tsx` | 分别显示并检查/更新 Sculta 与 Bob 引擎版本。 |
| `src/components/SettingsMenu.tsx` | 集中管理 Gemini 档位、第三方/本地网关 API 卡片、单位与严格模式、备份导入恢复。 |
| `src/components/AnimationPreviewBar.tsx` | 提供内嵌/声明式动画的播放、暂停、进度条与循环控制。 |
| `src/lib/api.ts` / `src/lib/bobApi.ts` | 分别封装 Sculta 与 Bob 的 REST、SSE 流式回调与导出/视图/蓝图 URL 构造。 |
| `src/lib/backup.ts` | 项目 JSON 备份打包与校验；依据 `payload.engine` 自动生成 `sculta-project-backup-*` 或 `Bob-project-backup-*` 文件名。 |
| `src/lib/transformSync.ts` | 处理 3D 视口仿射变换与建模脚本代码之间的坐标转换和同步。 |
| `src/lib/providers.ts` / `src/lib/i18n.tsx` | 服务商预设与 API 卡片校验工具；中英文双语状态管理。 |

## 浏览器本地存储键（`localStorage`）

| 存储键 | 用途说明 |
| --- | --- |
| `sculta_studio_session_id` | 当前浏览器会话标识（`x-sculta-session`） |
| `sculta_studio_active_engine` | 当前选中的建模引擎（`sculta` 或 `bob`） |
| `sculta_studio_chat_threads` | 多会话对话历史（自动剥离大型图片 Base64） |
| `sculta_studio_api_cards` | 第三方/本地网关 API 卡片元数据与选中项（不含 API Key） |
| `sculta_studio_provider_prefs` | 旧版单配置存储键（启动时自动迁移至 `sculta_studio_api_cards`） |
| `sculta_studio_chat_collapsed` | AI 建模对话面板折叠/展开状态 |
| `sculta_studio_locale` | 当前界面语言偏好（`zh` / `en`） |

## 文件关联与数据流

```text
index.html
  └── src/main.tsx
        └── src/App.tsx
              ├── src/types.ts                            （全局类型共享）
              ├── src/lib/i18n.tsx                        （双语上下文，配合 LanguageToggle.tsx）
              ├── src/lib/providers.ts                    （服务商 preset 与 API 卡片工具）
              ├── src/lib/transformSync.ts                （Y-up ↔ Z-up 变换与代码同步）
              ├── src/lib/backup.ts                       （JSON 备份，前缀随引擎切换 sculta / Bob）
              ├── src/lib/api.ts ────────────────────────▶ server.ts（Sculta / Agent / 网关代理 / 更新）
              │                                              ├── agentHarness.ts（轮次与阶段元数据）
              │                                              ├── sculta-3d（WASM 引擎 + 热重载）
              │                                              ├── @google/genai（Gemini 与工具调用）
              │                                              ├── OpenAI 兼容网关转发（/api/providers/*）
              │                                              └── .agents/skills/{sculta,sculta-scene-modeler}/SKILL.md
              ├── src/lib/bobApi.ts ─────────────────────▶ bobEngine.ts（挂载于 server.ts）
              │                                              ├── vendor/bob/bob-linux-x86_64（+ examples/）
              │                                              ├── bobViewRenderer.ts（GLB → 四视图 PNG / 蓝图 SVG）
              │                                              └── .agents/skills/bob/{SKILL.md,scenes.md,spec.txt}
              ├── 顶栏与设置：EngineSwitcher / ScultaUpdateButton / BobUpdateButton / ExportMenu / BobExportMenu / SettingsMenu / ShortcutsModal
              ├── 左侧面板：
              │     ├── AgentPanel ──┬── MarkdownMessage
              │     │                └── ModelingProgressBar（variant="panel"）
              │     ├── CodePanel / BobCodePanel
              │     ├── InspectPanel / BobInspectPanel
              │     └── SkillDocsView / BobSkillPanel
              └── 右侧视口：Viewport3D（含一键全屏）
                    ├── ModelingProgressBar（variant="compact"）
                    ├── MaterialPresetPanel（Sculta / Bob 共享实时材质预览）
                    ├── AnimationPreviewBar
                    └── OrientationGizmo
```

**关键联动说明：**
- **双引擎 AI 流式与进度条链路**：`AgentPanel` → `App.handleSendMessage` → `api.streamAgentMessage` 或 `bobApi.streamBobAgentMessage` → `server.ts`（`/api/agent/chat/stream`）→ `agentHarness.ts` 统一输出含 `stage / text / turn / maxTurns` 的 SSE `status` 事件 → `App` 经 `computeModelingProgressPercent` 单调计算百分比 → 同时驱动 `AgentPanel` 卡片版与 `Viewport3D` 右上角紧凑版 `ModelingProgressBar`。
- **Bob 视图与蓝图链路**：`bobEngine.ts` 执行 `bob_eval` 产出 `scene.glb` → `Viewport3D` 通过 `bobApi.buildBobViewPngUrl` / `buildBobBlueprintSvgUrl` 请求 `/api/bob/export/png?view=...` 或 `/api/bob/export/svg` → `bobViewRenderer.ts` 即时渲染返回；用户触发光追渲染时可在 `Viewport3D` 底部切至 `/api/bob/render-image`。
- **材质预览与全屏链路**：`Viewport3D` 通过 `meshMaterialEntriesRef` 为每个零件保留原始/分色/自定义三组材质（切换引擎时自动清空覆盖，销毁时释放旧材质），由 `MaterialPresetPanel` 实时写入；点击左上角全屏按钮切换 `fixed inset-0 z-50`，`ResizeObserver` 与 resize 事件自动适配 WebGL 画布及四视图/蓝图尺寸。
- **视口变换链路**：拖拽 `TransformControls` → `transformSync.ts` 换算 Z-up 坐标增量 → 实时预览并经 `App` 提交对应引擎脚本重算与写入撤销栈。
- **导出与备份链路**：`ExportMenu` 与 `BobExportMenu` 分别调用 `/api/sculta/export/:format` 与 `/api/bob/export/:format`，两者及 `SettingsMenu` 共同复用 `src/lib/backup.ts` 处理按引擎命名的 JSON 备份与恢复。

## 后端 API 概览

| 分类 | 方法 | 路径 | 说明 |
| --- | --- | --- | --- |
| 基础与代理 | `GET` | `/api/health` | 服务健康状态、API Key 检测、模型列表、`scultaVersion`、Skill 状态与配额 |
| 基础与代理 | `POST` | `/api/providers/models` | 通过服务端代理拉取第三方或本地 OpenAI 兼容网关模型列表 |
| 基础与代理 | `POST` | `/api/providers/test` | 测试第三方或本地 OpenAI 兼容网关连通性 |
| 基础与代理 | `GET` | `/api/models/quota` | 查询内置 Gemini 模型请求计数与限流冷却状态 |
| 引擎切换 | `GET` | `/api/engines/status` | 获取 Sculta 与 Bob 双引擎运行状态、版本与活跃会话数 |
| 引擎切换 | `POST` | `/api/engines/switch` | 切换当前活动建模引擎（切至 Bob 时自动检查并安装二进制） |
| AI 对话 | `POST` | `/api/agent/chat` | 非流式 AI 建模对话（支持 `engine: "sculta" \| "bob"`） |
| AI 对话 | `POST` | `/api/agent/chat/stream` | SSE 流式 AI 建模对话（推送阶段、轮次、工具轨迹与快照） |
| AI 对话 | `POST` | `/api/agent/rollback` | 回滚 Sculta AI 建模检查点 |
| Sculta | `GET` | `/api/sculta/update/check` | 检测 npm 仓库 `sculta-3d` 最新版本（支持 `?force=1`） |
| Sculta | `POST` | `/api/sculta/update` | 升级 `sculta-3d@latest`、同步 `SKILL.md` 并热重载 WASM 引擎 |
| Sculta | `GET` | `/api/skill` | 获取 Sculta 双 Skill 文档、分工规则与预设列表 |
| Sculta | `GET` | `/api/state` | 获取 Sculta 当前会话快照与版本号 |
| Sculta | `POST` | `/api/sculta/eval` | 执行 Sculta-Pipe 脚本并返回更新快照 |
| Sculta | `POST` | `/api/sculta/tx` | 执行会话事务（`checkpoint` / `rollback` / `undo` / `reset`） |
| Sculta | `POST` | `/api/sculta/reset` | 重置会话或加载指定示例预设 |
| Sculta | `POST` | `/api/sculta/unit` | 切换模型长度单位 |
| Sculta | `POST` | `/api/sculta/import-asset` | 导入 `.glb` / `.obj` / `.stl` 外部资产 |
| Sculta | `GET` | `/api/sculta/export/:format` | 导出模型、渲染图、蓝图或源码 |
| Bob | `GET` | `/api/bob/state` | 获取 Bob 当前会话快照 |
| Bob | `GET` | `/api/bob/skill` | 获取 Bob `SKILL.md`、`scenes.md`、`spec.txt` 与加载状态 |
| Bob | `GET` | `/api/bob/version` | 获取本地 Bob 二进制版本信息 |
| Bob | `GET` | `/api/bob/update/check` | 检测 Bob 上游新版本 |
| Bob | `POST` | `/api/bob/update` | 执行 Bob 二进制更新 |
| Bob | `POST` | `/api/bob/eval` | 执行 Bob-Pipe 脚本并导出 `scene.glb` |
| Bob | `POST` | `/api/bob/render` | 触发 Bob 路径追踪光追渲染 |
| Bob | `GET` | `/api/bob/render-image` | 读取最新光追渲染 PNG |
| Bob | `POST` | `/api/bob/reset` | 重置 Bob 会话或加载官方 `.pipe` 示例 |
| Bob | `POST` | `/api/bob/import` | 导入 `.pipe` / `.obj` / `.stl` 文件 |
| Bob | `GET` | `/api/bob/export/:format` | 导出 `pipe` / `glb` / `stl` / `obj` / `3mf` / `png`（支持 `view`、`size`）/ `svg` / `gif` / `y4m` |
| Bob | `POST` | `/api/bob/rollback` | 回滚 Bob AI 建模检查点 |

## 3D 视口快捷键

| 快捷键 | 功能 |
| --- | --- |
| `Ctrl / Cmd + 点击` | 多选或取消选中多个零件 |
| `Ctrl / Cmd + A` | 全选所有可见零件 |
| `W` / `G` | 切换移动（平移）坐标轴 |
| `E` / `R` | 切换旋转坐标轴 |
| `S` | 切换缩放坐标轴 |
| `F` | 聚焦当前选中零件 |
| `H` | 临时隐藏 / 显示选中零件 |
| `Shift + H` / `Alt + H` | 显示全部已隐藏零件 |
| `Delete` / `Backspace` | 删除选中零件 |
| `Ctrl / Cmd + Z` | 撤销上一步 |
| `Ctrl / Cmd + Y` / `Ctrl / Cmd + Shift + Z` | 重做 |
| `Esc` | 依次关闭弹窗（含材质/零件/对齐/步进/数值）、退出全屏（3D/四视图/蓝图）、退出变换轴、取消选中 |

## 环境变量与本地运行

参考 `.env.example` 配置环境变量（切勿将真实密钥提交到代码仓库）：

```bash
GEMINI_API_KEY="MY_GEMINI_API_KEY"
APP_URL="MY_APP_URL"
```

常用命令：

```bash
# 安装依赖
npm install

# 启动开发服务（端口 3000，Express + Vite 中间件）
npm run dev

# 类型检查
npm run lint

# 构建前端产物
npm run build

# 生产环境启动
npm run start
```
