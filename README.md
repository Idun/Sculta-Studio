# Sculta Studio

基于 **Sculta**（纯 Rust WASM 三维 CAD 引擎 `sculta-3d`）、**Three.js** 与 **Gemini**（`@google/genai`）构建的交互式 3D 参数化建模工作台。支持通过自然语言或参考图片生成可验证的 Sculta-Pipe 实体模型，兼容多提供商 OpenAI 兼容网关，同时提供代码直编、三维视口交互变换、撤销/重做、几何体检、多格式导出、Sculta 引擎热更新以及项目配置 JSON 备份与恢复。

## 技术栈

- **前端框架**：React 19 + TypeScript + Vite 8 + Tailwind CSS v4
- **三维渲染**：Three.js（`OrbitControls`、`TransformControls`、`EdgesGeometry`）
- **Markdown 渲染**：`react-markdown` + `remark-gfm`（安全链接过滤、表格、代码块复制）
- **图标与界面**：`qingicon-react`、`lucide-react`
- **后端服务**：Express + `tsx`（开发环境通过 `vite.middlewares` 挂载前端）
- **几何内核**：`sculta-3d`（纯 Rust WASM 实体建模、拓扑不变量检查、接触/间隙 `lint`、B-Rep STEP/GLB/3MF/STL/OBJ/SVG/PNG 导出，支持服务端热更新）
- **AI 能力**：`@google/genai`（服务端调用，支持 SSE 流式输出、多模态参考图识别、Function Calling 与模型限流自动回退）以及第三方 / 本地 OpenAI 兼容网关服务端转发

## 核心功能

### 1. AI 对话建模、Markdown 呈现与双 Skill 协同
- **面板折叠与展开**：`Sculta AI 建模` 面板头部支持一键折叠为贴边窄栏（桌面端竖栏 / 移动端横栏），避免遮挡 3D 视口工具栏，为建模视图留出完整空间；折叠状态持久化于 `localStorage`，收起期间保留对话内容、草稿与滚动位置，后台生成时会显示旋转进度提示。
- **完整 Markdown 呈现**：AI 回复支持标题、有序/无序及任务列表、粗斜体、删除线、引用块、GFM 表格、安全过滤超链接以及带语言标签和复制按钮的代码块。
- **对话与引用工具**：支持多轮对话、参考图片粘贴/拖拽/上传、中断生成、消息撤回并回填输入框与附图、多会话历史管理、实时工具调用轨迹展示以及 `@part` 零件自动补全定向修改。
- **内置 Gemini 免费可用模型（3 个模型共 6 档预设）**：
  - `gemini-helium`（中思考·精准 **默认** / 低思考·均衡 / 极低思考·极速）
  - `gemini-4-hydrogen`（中思考·精准 / 低思考·均衡）
  - `gemini-3.5-flash-lite`（无思考·轻量高速，省额度首选）
  - 当所选模型触发限流或上游繁忙时，自动回退至 `gemini-helium` 低思考模式继续执行。
- **第三方与本地网关 API 卡片**：
  - 支持将不同服务商或本地网关保存为独立 API 卡片（内置 OpenAI、DeepSeek、通义千问 DashScope、智谱 GLM、Moonshot / Kimi、硅基流动 SiliconFlow、OpenRouter、Ollama、LM Studio、vLLM / SGLang 与自定义兼容网关 preset）。
  - 单张卡片支持拉取模型列表、测试连接、保存多个模型并设置视觉输入与本地/内网访问权限；对话框底部模型选择器可直接跨卡片与多模型快速切换。
  - 卡片元数据保存在浏览器 `localStorage`（兼容旧版单配置自动迁移），第三方 API Key 仅保留在当前页面内存中，通过服务端转发请求，不写入本地存储或 JSON 备份。
- **双 Skill 分工与按需路由**：
  - `.agents/skills/sculta/SKILL.md`：负责 Sculta-Pipe 语法、实体建模、布尔操作、参数化约束及拓扑验收。
  - `.agents/skills/sculta-scene-modeler/SKILL.md`：针对建筑群/室外场景、室内房间/家具布局与参考图分析，负责总图规划、可视墙策略、尺度拆解与空间关系校验。

### 2. Sculta 版本检测与自动更新
- 顶部导航栏「导出模型」按钮左侧提供 **更新Sculta** 控件，实时显示当前安装的 `sculta-3d` 版本号（如 `v0.4.7`）。
- 页面加载时自动静默查询 npm 仓库最新版本，有新版时高亮提示；点击按钮会检查并在发现更新时自动执行 `sculta-3d` 升级、同步新版 `SKILL.md` 并热重载 WASM 引擎，同时尽力恢复现有会话中的模型代码、单位与外部资产。
- 后端通过固定 npm 官方地址与固定包名执行更新，并配有并发锁防止重复触发。

### 3. 参数化代码编辑与预设模板
- 内置 Sculta-Pipe 脚本编辑器，支持手动修改、运行、清空以及一键加载内置示例预设（啮合直齿轮、五孔安装法兰、圆角镂空外壳、六角螺纹螺栓、陶瓷马克杯）。
- 视口中的手动拖拽变换会实时预览并同步写入编辑器代码，无需再次调用 AI。

### 4. 3D 视口交互与坐标变换
- 支持三种预览模式：**3D 预览**、**四视图 PNG**（含等轴测、正/右/俯/后/左视图）与 **蓝图 SVG**。
- 右下角内置交互式 **View Cube / Orientation Gizmo**（经典红 X / 黄 Y / 蓝 Z 三维坐标轴箭头），支持拖拽旋转视角及一键切换正视、侧视与等轴测视角。
- 左侧竖向工具栏集成：重置视角、线框、轮廓（棱边描边）、分色（工业色板区分零件）、测量网格、对齐/吸附、步进、零件清单及隐藏管理。
- 底部中心水平操作栏集成：零件引用（`@part`）、**移动 / 旋转 / 缩放** 三维坐标轴（`TransformControls`）、数值精调与重命名弹窗、聚焦、复制、隐藏/显示、删除以及 **撤销 / 重做**。
- 旋转与缩放自动基于选中零件的包围盒中心进行原位变换，生成带 `move(-c) | rot/scale(...) | move(c)` 包裹的 Sculta-Pipe 代码。
- 完整的 **撤销 / 重做** 历史栈，覆盖 AI 建模、代码运行以及手动变换，在底部工具栏和代码编辑区均可操作。

### 5. 几何体检、导入导出与项目备份
- **检查报告**：展示每个零件的拓扑不变量（顶点/边/面/三角面、水密性、非流形边、欧拉示性数、亏格、体积、表面积、包围盒）、零件接触/间隙检查及平面/圆柱特征识别。
- **外部资产导入**：支持导入 `.glb`、`.obj`、`.stl` 模型文件（单会话最多 6 个，单文件上限 14 MB）。
- **多格式导出**：支持导出 `GLB`、`STEP`（AP214）、`3MF`、`STL`、`OBJ`、`SVG`（1200×900 蓝图）、`PNG` 渲染图及 `.sculta` 源码。
- **项目配置备份/恢复**：支持将对话历史、Sculta 脚本、单位设置与严格模式打包导出为 JSON（`sculta-studio-backup` v1），并在设置菜单中上传恢复（最大 25 MB，最多保留 30 条对话线程）。

## 目录结构

```text
.
├── .agents/
│   └── skills/
│       ├── sculta/SKILL.md                  # Sculta 内核建模规范（随更新自动同步）
│       └── sculta-scene-modeler/SKILL.md    # 场景规划与空间精修规范
├── .env.example                             # 环境变量模板（不含真实密钥）
├── .gitignore                               # Git 忽略规则（含 public/ 与 .aistudio/）
├── bun.lock                                 # 依赖锁定文件
├── index.html                               # 前端 HTML 入口
├── metadata.json                            # 应用元信息与能力声明
├── package.json                             # 依赖与 npm 脚本
├── README.md                                # 项目说明文档
├── server.ts                                # Express 后端、Sculta 会话/热更新与多模型代理服务
├── tsconfig.json                            # TypeScript 编译配置
├── vite.config.ts                           # Vite 构建与开发配置
└── src/
    ├── main.tsx                             # React 挂载入口
    ├── index.css                            # Tailwind CSS v4 全局样式
    ├── types.ts                             # 前后端共享 TypeScript 类型定义（含 CustomApiCard）
    ├── App.tsx                              # 主状态管理、布局编排、面板折叠、撤销/重做与代码同步
    ├── lib/
    │   ├── api.ts                           # 后端 REST、SSE 流式接口、网关测通与 Sculta 更新封装
    │   ├── backup.ts                        # 项目配置 JSON 备份导出、解析与安全校验
    │   └── providers.ts                     # 第三方与本地网关 preset、卡片创建/校验与多模型工具
    └── components/
        ├── AgentPanel.tsx                   # AI 对话面板、折叠按钮、多来源模型选择器与配额状态
        ├── CodePanel.tsx                    # Sculta-Pipe 脚本编辑器、资产导入、运行与撤销/重做
        ├── ExportMenu.tsx                   # 多格式模型导出与 JSON 备份入口菜单
        ├── InspectPanel.tsx                 # 拓扑不变量、接触/间隙与几何特征体检面板
        ├── MarkdownMessage.tsx              # AI 回复安全 Markdown 渲染器（GFM 表格与代码复制）
        ├── OrientationGizmo.tsx             # 交互式 View Cube 与红黄蓝坐标轴指示器
        ├── ScultaUpdateButton.tsx           # 顶栏 Sculta 当前版本展示、自动检测与一键热更新按钮
        ├── SettingsMenu.tsx                 # 内置 Gemini 选择、API 卡片管理、单位/严格模式与备份
        ├── SkillDocsView.tsx                # 双 Skill 文档及协作分工规则查看器
        └── Viewport3D.tsx                   # Three.js 视口、左侧工具栏、底部变换栏与快捷键
```

## 功能组件说明

| 组件 / 模块 | 职责说明 |
| --- | --- |
| `src/App.tsx` | 应用总控容器，维护当前会话快照 `StudioSnapshot`、多会话聊天历史、多 API 卡片与内存密钥映射（`apiCards` / `apiCardKeys`）、`scultaVersion`、AI 面板折叠状态（`chatPanelCollapsed`）、选中零件、撤销/重做双栈（`sceneHistory` / `sceneRedoHistory`）及代码预览提交逻辑。 |
| `src/components/AgentPanel.tsx` | 提供 AI 建模对话界面、顶部折叠按钮、SSE 流式进度与工具轨迹展示、内置免费 Gemini 六档预设与第三方 API 卡片多模型混合选择器、配额/待填密钥状态提示、图片粘贴/拖拽/上传、撤回消息以及 `@part` 自动补全。 |
| `src/components/MarkdownMessage.tsx` | 基于 `react-markdown` 与 `remark-gfm` 渲染 AI 回复，支持标题、列表、任务项、表格、引用、删除线、安全协议链接过滤以及带语言标识和一键复制的代码块。 |
| `src/components/ScultaUpdateButton.tsx` | 位于顶栏「导出模型」左侧，常驻显示当前 `sculta-3d` 版本号；挂载时静默检测更新，有新版时高亮提示，点击后检测并在有更新时自动触发升级、同步 `SKILL.md` 与引擎热重载。 |
| `src/components/CodePanel.tsx` | 提供参数化脚本编辑、运行、错误提示、清空、宽松模式运行、网格修复、外部资产导入以及撤销/重做按钮。 |
| `src/components/InspectPanel.tsx` | 展示当前模型与各零件的几何不变量、水密性检查、接触关系报告和特征提取结果。 |
| `src/components/SkillDocsView.tsx` | 展示已挂载的 `sculta` 与 `sculta-scene-modeler` 技能文档、触发词、外部 MCP 配置示例及协作分工规则。 |
| `src/components/Viewport3D.tsx` | 管理 Three.js 场景生命周期、GLB 模型加载、工业色板分色与棱边轮廓渲染、`TransformControls` 交互变换、多选/隐藏逻辑、快捷键以及 PNG/SVG 视图切换。 |
| `src/components/OrientationGizmo.tsx` | 通过实时同步相机四元数绘制 SVG View Cube 与红（X）/ 黄（Y）/ 蓝（Z）坐标轴，支持拖拽旋转与一键切换正视、侧视、等轴测视角。 |
| `src/components/ExportMenu.tsx` | 提供 GLB、STEP、3MF、STL、OBJ、SVG、PNG、`.sculta` 源码导出以及一键导出 JSON 项目备份。 |
| `src/components/SettingsMenu.tsx` | 提供内置 Gemini 免费模型切换、第三方与本地网关多 API 卡片管理（新建、编辑、删除、拉取模型、测试连接、启用切换）、支持从对话框直达编辑、单位与严格模式设置以及 JSON 配置备份导出/导入恢复。 |
| `src/lib/api.ts` | 管理浏览器端会话 ID（`x-sculta-session`），封装全部 `/api/*` 请求、SSE 流解析、第三方网关模型拉取/测通、Sculta 版本检测/更新以及导出链接构造。 |
| `src/lib/backup.ts` | 负责项目备份 JSON 的生成、下载、格式与大小校验、图片 MIME/Data URL 过滤及对话/脚本清洗。 |
| `src/lib/providers.ts` | 维护云端与本地网关服务商 preset（`PROVIDER_PRESETS`），提供 `CustomApiCard` 创建、模型列表去重、配置校验及域名展示工具。 |
| `src/types.ts` | 集中定义快照、拓扑不变量、特征、对话、配额、双 Skill 与多卡片 API（`CustomApiCard`）等共享类型。 |
| `server.ts` | 提供会话隔离的 `sculta-3d` WASM 引擎实例、资产导入导出、npm 版本检测与自动更新热重载、双 Skill 意图路由、Gemini Function Calling（`eval`、`inspect`、`tx`、`export_scene`）、模型配额/回退以及 OpenAI 兼容网关代理转发与 SSRF 防护。 |

## 浏览器本地存储键（`localStorage`）

| 存储键 | 用途说明 |
| --- | --- |
| `sculta_studio_session_id` | 当前浏览器的 Sculta 后端会话标识（`x-sculta-session`） |
| `sculta_studio_chat_threads` | 多会话对话历史（自动剥离大型图片 Base64） |
| `sculta_studio_api_cards` | 已创建的第三方/本地网关 API 卡片元数据与当前选中项（不含 API Key） |
| `sculta_studio_provider_prefs` | 旧版单配置存储键（首次启动时自动迁移至 `sculta_studio_api_cards`） |
| `sculta_studio_chat_collapsed` | `Sculta AI 建模` 面板折叠/展开状态偏好 |

## 文件关联与数据流

```text
index.html
  └── src/main.tsx
        └── src/App.tsx
              ├── src/types.ts                          （全局类型共享）
              ├── src/lib/providers.ts                  （服务商 preset 与 API 卡片工具）
              ├── src/lib/api.ts ──────────────────────▶ server.ts（REST / SSE / 导出 / 代理 / 更新）
              │                                            ├── sculta-3d（WASM 引擎 + 热重载）
              │                                            ├── @google/genai（Gemini API 与工具调用）
              │                                            ├── OpenAI 兼容网关转发（/api/providers/*）
              │                                            └── .agents/skills/
              │                                                  ├── sculta/SKILL.md
              │                                                  └── sculta-scene-modeler/SKILL.md
              ├── src/lib/backup.ts                     （JSON 备份打包、下载与校验）
              ├── src/components/ScultaUpdateButton.tsx （顶栏版本展示、检查与自动更新）
              ├── src/components/AgentPanel.tsx         （对话、折叠、多来源模型选择与引用）
              │     └── src/components/MarkdownMessage.tsx
              ├── src/components/CodePanel.tsx          （脚本编辑、实时预览同步与撤销/重做）
              ├── src/components/InspectPanel.tsx
              ├── src/components/SkillDocsView.tsx
              ├── src/components/ExportMenu.tsx         （调用 api.buildExportUrl + backup.ts）
              ├── src/components/SettingsMenu.tsx       （Gemini、API 卡片管理、单位与备份）
              └── src/components/Viewport3D.tsx
                    └── src/components/OrientationGizmo.tsx
```

**关键联动说明：**
- **AI 建模链路**：`AgentPanel` → `App.handleSendMessage`（解析当前选中的 Gemini 档位或 `CustomApiCard` + 内存密钥）→ `api.streamAgentMessage` → `server.ts`（`/api/agent/chat/stream`）→ 按意图挂载 `.agents/skills/*` → 调用 Gemini 或第三方 OpenAI 兼容接口执行 `eval` / `inspect` / `tx` / `export_scene` 工具 → 实时推送 SSE 快照 → `App` 更新 `snapshot` 并由 `MarkdownMessage` 渲染回复。
- **API 卡片直达管理链路**：`AgentPanel` 模型选择器中的「管理卡片」或「待填密钥」提示 → `App.handleOpenApiCardManager` → 通过 `openSignal` 打开 `SettingsMenu` 并切换至「第三方与本地网关」卡片列表或指定卡片编辑表单。
- **Sculta 自动更新链路**：`ScultaUpdateButton` → `api.checkScultaUpdate`（`GET /api/sculta/update/check`）→ 检测到新版后自动调用 `api.runScultaUpdate`（`POST /api/sculta/update`）→ 服务端执行 `npm install sculta-3d@latest` → 同步 `SKILL.md` → 动态导入新版 JS/WASM 热重载引擎并恢复活跃会话 → 前端刷新状态与 Skill 文档缓存。
- **视口直接变换链路**：用户在 `Viewport3D` 中拖拽 `TransformControls` → 实时换算 Sculta Z-up 坐标增量（`(sx, sy, sz) = (tx, -tz, ty)`）→ 调用 `App.handlePreviewTransformCode` 实时预览代码 → 松手后经 `App.handleTransformParts` 写入撤销栈并提交 `/api/sculta/eval` 重建几何。
- **导出与备份链路**：`ExportMenu` 使用 `api.buildExportUrl` 请求 `/api/sculta/export/:format`（`.sculta` 源码直接从当前脚本下载）；`ExportMenu` 与 `SettingsMenu` 共同复用 `src/lib/backup.ts` 处理 JSON 配置备份与恢复。

## 后端 API 概览

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/health` | 服务健康状态、API Key 检测、默认/可用模型、`scultaVersion`、双 Skill 挂载状态与配额 |
| `GET` | `/api/sculta/update/check` | 检测 npm 仓库中 `sculta-3d` 最新版本与更新可用状态（支持 `?force=1` 强制刷新） |
| `POST` | `/api/sculta/update` | 执行 `sculta-3d@latest` 自动更新、同步 `SKILL.md` 并热重载 WASM 引擎与会话 |
| `POST` | `/api/providers/models` | 通过服务端代理拉取第三方或本地 OpenAI 兼容网关的模型列表 |
| `POST` | `/api/providers/test` | 测试第三方或本地 OpenAI 兼容网关地址、密钥与模型连通性 |
| `GET` | `/api/models/quota` | 查询内置 Gemini 模型请求计数与限流冷却状态 |
| `GET` | `/api/skill` | 获取已加载的双 Skill 文档、协作分工规则、预设列表与 MCP 配置 |
| `GET` | `/api/state` | 获取当前会话的 `StudioSnapshot` 与当前 `scultaVersion` |
| `POST` | `/api/sculta/eval` | 执行 Sculta-Pipe 脚本并返回更新后的快照 |
| `POST` | `/api/sculta/tx` | 执行会话事务操作（`checkpoint` / `rollback` / `undo` / `reset`） |
| `POST` | `/api/sculta/reset` | 重置会话或加载指定示例预设 |
| `POST` | `/api/sculta/unit` | 切换模型长度单位 |
| `POST` | `/api/sculta/import-asset` | 导入 `.glb` / `.obj` / `.stl` 外部三维资产 |
| `GET` | `/api/sculta/export/:format` | 导出模型、渲染图、蓝图或源码 |
| `POST` | `/api/agent/chat` | 非流式 AI 建模对话接口 |
| `POST` | `/api/agent/chat/stream` | SSE 流式 AI 建模对话接口（支持进度、工具轨迹与快照实时回传） |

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
| `Esc` | 依次关闭弹窗、退出变换轴、取消选中 |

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
