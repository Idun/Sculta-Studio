# Sculta Studio

> **核心上游引擎**
> - **Sculta**：[https://github.com/wrong-nebula/sculta](https://github.com/wrong-nebula/sculta) — 纯 Rust WASM 三维 CAD 参数化建模内核（`sculta-3d`）
> - **Bob**：[https://github.com/Bndrwe/bob](https://github.com/Bndrwe/bob) — 原生 Bob-Pipe 参数化建模与路径追踪渲染引擎（`vendor/bob/bob-linux-x86_64`，v1.3）

基于 **Sculta**、**Bob**、**Three.js** 与 **Gemini**（`@google/genai`）构建的双引擎交互式 3D 参数化建模工作台。支持通过自然语言对话或参考图片（白模 / 完整模式与多选主体类型）生成可验证的三维实体与场景，兼容多提供商 OpenAI 兼容网关，同时提供实时建模进度条、材质与风格化着色器预设面板（含灰度图 / 深度图 / NPR / 2D 动画 / 手绘感）、装配层级树、本地模型库、一键全屏审阅、代码直编、视口交互变换、动画预览、中英文切换、双引擎持久化热更新以及按引擎区分前缀的项目配置 JSON 备份与恢复。

## 技术栈

- **前端框架**：React 19 + TypeScript + Vite 8 + Tailwind CSS v4
- **三维渲染**：Three.js（`OrbitControls`、`TransformControls`、`EdgesGeometry`、自定义 `stylizedMaterials.ts` 着色器注入）
- **Markdown 渲染**：`react-markdown` + `remark-gfm`（安全链接过滤、表格、代码块复制）
- **图标与国际化**：`qingicon-react`、内置中英文双语 Context（`src/lib/i18n.tsx`）
- **后端服务**：Express + `tsx`（开发环境通过 `vite.middlewares` 挂载前端）
- **双几何内核**：
  - **`sculta-3d`（0.5.0）**：纯 Rust WASM 实体建模、拓扑不变量检查、接触/间隙 `lint`、B-Rep STEP/GLB/3MF/STL/OBJ/SVG/PNG 导出，支持服务端 npm 热更新与 `package.json` / `bun.lock` 精确锁定。
  - **Bob（v1.3）**：Linux x86_64 原生二进制执行、SHA256 校验、可执行权限自修复、缺失时单飞自动下载安装、4 套官方 `.pipe` 示例预设、光追渲染与 GIF/Y4M 动画导出，并配套零依赖纯 Node.js 四视图 PNG / 工程蓝图 SVG 渲染器（`bobViewRenderer.ts`）。
- **AI 能力**：`@google/genai`（^2.4.0，服务端调用，支持 SSE 流式输出、多模态参考图识别、Function Calling 与限流自动回退）、统一工具编排器（`agentHarness.ts`）以及第三方 / 本地 OpenAI 兼容网关服务端转发。

## 核心功能

### 1. 双引擎独立切换与持久化版本更新
- 顶部导航栏集成 `EngineSwitcher`，可在 **Sculta** 与 **Bob** 两个建模引擎之间自由切换（状态持久化于 `localStorage`），并实时展示各引擎运行时状态。
- **Sculta 更新（`ScultaUpdateButton`）**：常驻显示当前 `sculta-3d` 版本，自动静默检查 npm 最新版，一键升级并同步 `package.json`、`bun.lock` 与 `SKILL.md`，热重载 WASM 引擎与活跃会话；服务端启动时自动对账 `node_modules`、`package.json` 与锁文件版本，前端在远端检查失败时也会回退本地 `/api/health` 执行版本恢复。
- **Bob 运行与更新（`BobUpdateButton`）**：内置 `vendor/bob/bob-linux-x86_64`（v1.3），启动与探测前自动修复可执行权限，支持缺失时单飞自动拉取与两段式/三段式版本号比较（如 `v1.3`）；`vendor/bob/version.json` 不会因磁盘旧二进制被向下覆盖，配合前端 `localStorage` 目标版本与 `/api/bob/update/ensure` 实现重启后版本自动保持与恢复。

### 2. AI 对话建模、图片建模、实时进度条与 Skill 协同
- **双引擎共享建模进度条（`ModelingProgressBar`）**：Sculta 与 Bob 统一基于真实后端 SSE 阶段与轮次事件驱动（单调递增，无假定时器）。
  - 对话流卡片与图片建模面板均展示引擎标签、当前阶段、轮次（`turn/maxTurns`）、实时耗时、百分比与「规划 / 检查 / 构建 / 收尾」四步节点。
  - 3D 视口右上角同步展示紧凑版悬浮进度条；完成后停留于 `100%` 短暂提示再自动收起，中断或出错时立即清除。
- **文本对话面板（`AgentPanel`）**：支持一键折叠为贴边窄栏；AI 回复支持完整 Markdown（GFM 表格、任务列表、代码块复制）；工具调用轨迹自动按实际引擎显示为 Sculta 或 Bob；支持多轮对话、参考图粘贴/拖拽/上传、中断生成、多会话历史、`@part` 零件自动补全；用户消息的「撤回此条及后续回复，并回填到输入框」图标始终垂直居中紧贴对应消息气泡左侧（兼容纯文字、纯图片与图文混合消息）。
- **独立图片建模面板（`ImageModelingPanel`）**：支持拖拽、粘贴与批量上传参考图（复用 `AgentPanel` 的图片提取/标准化工具与模型选择器），支持切换 **白模 / 完整** 两种建模精度，并提供可多选的 **参考图主体类型**（人物/角色、场景/空间、物体/产品、建筑/室外、室内/家具、载具/机械）；支持基于既有场景的增量优化（`replace: false`）或整体重构（`replace: true`），滚动条交互与文本建模面板保持一致（移出自动隐藏、滚动时显现）。
- **多来源模型选择**：
  - 内置 Gemini 预设：`gemini-helium`（中/低/极低思考）、`gemini-4-hydrogen`（中/低思考）、`gemini-3.5-flash-lite`（轻量高速），限流时自动回退至 `gemini-helium` 低思考模式。
  - 第三方与本地网关 API 卡片：内置 OpenAI、DeepSeek、通义千问 DashScope、智谱 GLM、Moonshot / Kimi、硅基流动 SiliconFlow、OpenRouter、Ollama、LM Studio、vLLM / SGLang 与自定义兼容网关，支持多模型拉取、连通性测试与视觉开关；API Key 仅保留在内存中。
- **双引擎 Skill 路由**：
  - `.agents/skills/sculta/SKILL.md`：Sculta-Pipe 语法、实体建模、布尔操作与拓扑验收。
  - `.agents/skills/sculta-scene-modeler/SKILL.md`：建筑群/室外与室内场景总图规划、尺度拆解与空间校验。
  - `.agents/skills/bob/SKILL.md`、`scenes.md`、`spec.txt`：Bob-Pipe 语言规范、场景构建指导与完整语法参考（支持在 `BobSkillPanel` 中切换查看与复制）。

### 3. 3D 视口、风格化材质预设、装配层级与变换
- **三种视图与一键全屏**：支持 **3D 预览**、**四视图 PNG**（含等轴测、正/右/俯/后/左视图；Bob 模式下还支持在视图与路径追踪光追渲染间切换）以及 **蓝图 SVG**。左上角模式切换栏旁提供一键 **全屏 / 退出全屏** 按钮，三种视图均可全屏沉浸式审阅，支持 `Esc` 退出并自动适配画布尺寸。
- **Bob 视图与蓝图渲染（`bobViewRenderer.ts`）**：直接解析 Bob 导出的 `scene.glb`，完成 glTF Y-up 到 Bob Z-up 坐标转换，输出 768×768 Z-buffer 多视角 PNG 与 1200×900 工程蓝图 SVG（低面数纯矢量描边、高面数零破洞正交 PNG 底图叠加矢量标注与图框）。
- **共享材质与风格化着色器预设面板（`MaterialPresetPanel` + `stylizedMaterials.ts`）**：同时服务 Sculta 与 Bob，可从左侧工具栏「材质」或选中零件后的底部快捷按钮打开。提供 12 种预设（原色、灰度图、深度图、哑光 ABS、烤漆白、橡胶、陶瓷、原木、透明玻璃、非真实性材质 NPR、2D 动画、手绘感）、12 色工业色板、自定义取色器以及金属度 / 粗糙度 / 不透明度滑块，并带斜向扫描过渡动效、深度反色与自适应轮廓描边；支持作用于选中零件或全部零件，并可单独恢复默认或全部重置。
- **装配层级树（`AssemblyTreeView` + `assemblyHierarchy.ts`）**：在 `AgentPanel` 与 `InspectPanel` 中复用，支持搜索过滤、全部展开/折叠、拖拽调整父子装配关系（自动防止环路并支持放回根层级）、自动分组、拍平层级、选中同步与一键 `@part` 引用，并按引擎独立持久化至 `localStorage`。
- **坐标变换与动画预览**：
  - 左侧工具栏集成重置视角、线框、轮廓描边、工业分色、材质、测量网格、坐标轴、透视/正交投影切换、动画时间轴入口、步进与零件清单。
  - 底部中心操作栏集成 `@part` 引用、**移动 / 旋转 / 缩放** 三维坐标轴（`TransformControls`）、数值精调与重命名弹窗、材质快捷入口、聚焦、复制、隐藏/显示、删除与撤销/重做。
  - 右下角内置交互式 **View Cube / Orientation Gizmo**；底部提供 `AnimationPreviewBar` 动画时间轴预览控制。
  - `src/lib/transformSync.ts` 负责 Three.js Y-up 与建模引擎 Z-up 间的仿射变换换算与 Sculta-Pipe 变换代码同步。

### 4. 模型库、代码直编、体检报告、导入导出与项目备份
- **本地模型库（`ModelLibraryPanel` + `modelLibrary.ts`）**：右侧可折叠抽屉面板，支持将当前 Sculta 或 Bob 模型连同代码、单位、缩略图、关联对话线程与装配层级一起保存至浏览器 `localStorage`（最多 30 个项目，配额紧张时自动精简缩略图）。支持网格 / 列表视图切换、按引擎筛选、关键词搜索、重命名、刷新缩略图、建模耗时展示、拖拽排序及一键恢复打开。
- **代码编辑器**：Sculta 使用 `CodePanel`（含啮合直齿轮、五孔安装法兰等内置预设）；Bob 使用 `BobCodePanel`（可一键加载 `vendor/bob/examples/` 下的 `teapot.pipe`、`table_lamp.pipe`、`gear_train.pipe`、`animation.pipe`）。
- **检查报告**：Sculta `InspectPanel` 展示拓扑不变量、水密性、欧拉示性数、亏格、接触/间隙、特征识别及 `AssemblyTreeView` 装配树；Bob `BobInspectPanel` 展示 Bob 场景几何与部件统计信息。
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
│       ├── bob-linux-x86_64                 # Bob v1.3 Linux x86_64 原生二进制
│       ├── SHA256SUMS                       # 二进制校验和
│       ├── version.json                     # 当前安装版本元数据（启动不向下覆盖）
│       └── examples/
│           ├── animation.pipe               # 官方动画示例
│           ├── gear_train.pipe              # 官方齿轮系示例
│           ├── table_lamp.pipe              # 官方台灯示例
│           └── teapot.pipe                  # 官方茶壶示例
├── .env.example                             # 环境变量模板（不含真实密钥）
├── .gitignore                               # Git 忽略规则
├── agentHarness.ts                          # 统一 AI 工具调用轮次、阶段元数据与纠错提示编排
├── bobEngine.ts                             # Bob 会话管理、权限自修复/更新/启动对账与 REST 路由
├── bobViewRenderer.ts                       # 零依赖 GLB → 四视图 PNG / 工程蓝图 SVG 渲染器
├── bun.lock                                 # 依赖锁定文件（与 package.json 同步锁定 sculta-3d）
├── index.html                               # 前端 HTML 入口
├── metadata.json                            # 应用元信息与能力声明
├── package.json                             # 依赖与 npm 脚本
├── README.md                                # 项目说明文档
├── server.ts                                # Express 后端、Sculta 会话/热更新/启动对账与双引擎 AI 流式服务
├── tsconfig.json                            # TypeScript 编译配置
├── vite.config.ts                           # Vite 构建与开发配置
└── src/
    ├── main.tsx                             # React 挂载入口
    ├── index.css                            # Tailwind CSS v4 全局样式与进度条/滚动条样式
    ├── types.ts                             # 前后端共享类型（快照、Skill、进度条、API 卡片、Bob 等）
    ├── App.tsx                              # 主状态总控、双引擎切换、模型库、装配树、流式进度与撤销/重做
    ├── lib/
    │   ├── api.ts                           # Sculta / Agent / 网关测通 / 更新 REST 与兼容两段式 semver 比较
    │   ├── assemblyHierarchy.ts             # 装配层级树结构构建、拖拽改父子防环、自动清理与本地持久化
    │   ├── backup.ts                        # 项目配置 JSON 备份导出（按引擎区分前缀）、解析与校验
    │   ├── bobApi.ts                        # 引擎切换、Bob REST / 版本查询 / SSE 流式与视图/蓝图 URL 构造
    │   ├── i18n.tsx                         # 中英文国际化 Provider 与 Hook
    │   ├── modelLibrary.ts                  # 本地模型库存储、布局/激活项管理与建模耗时格式化
    │   ├── providers.ts                     # 第三方与本地网关 preset、卡片创建与校验工具
    │   ├── stylizedMaterials.ts             # NPR / 2D 动画 / 手绘感 / 灰度图 / 深度图着色器权重与边缘配置
    │   └── transformSync.ts                 # 仿射变换逆运算与 Sculta-Pipe 坐标变换代码同步
    └── components/
        ├── AgentPanel.tsx                   # AI 对话面板、折叠栏、模型选择器、装配树挂载、撤回对齐与进度条
        ├── AnimationPreviewBar.tsx          # 3D 视口底部动画时间轴与播放控制
        ├── AssemblyTreeView.tsx             # 装配层级树 UI（搜索、折叠、拖拽重挂父子与 @ 引用）
        ├── BobCodePanel.tsx                 # Bob-Pipe 脚本编辑器、官方示例加载与导入
        ├── BobExportMenu.tsx                # Bob 多格式导出与 Bob 前缀 JSON 备份菜单
        ├── BobInspectPanel.tsx              # Bob 场景几何与部件体检面板
        ├── BobSkillPanel.tsx                # Bob 专属 Skill / Scenes / Spec 切换查看器
        ├── BobUpdateButton.tsx              # 顶栏 Bob 版本展示、更新检测与重启后自动恢复
        ├── CodePanel.tsx                    # Sculta-Pipe 脚本编辑器、资产导入与撤销/重做
        ├── EngineSwitcher.tsx               # 顶栏 Sculta / Bob 双引擎切换控件
        ├── ExportMenu.tsx                   # Sculta 多格式导出与 sculta 前缀 JSON 备份菜单
        ├── ImageModelingPanel.tsx           # 独立图片建模面板（白模/完整、多选主体、增量/重构与统一滚动条）
        ├── InspectPanel.tsx                 # Sculta 拓扑不变量、接触/间隙、特征识别与装配层级树
        ├── LanguageToggle.tsx               # 中英文语言切换控件
        ├── MarkdownMessage.tsx              # AI 回复安全 Markdown 渲染器
        ├── MaterialPresetPanel.tsx          # 双引擎共享 PBR 与风格化材质预设、色板及参数微调面板
        ├── ModelingProgressBar.tsx          # 双引擎共享进度条（对话流卡片 / 视口紧凑胶囊双形态）
        ├── ModelLibraryPanel.tsx            # 右侧可折叠模型库抽屉（网格/列表、筛选、排序、重命名与打开）
        ├── OrientationGizmo.tsx             # 交互式 View Cube 与红黄蓝坐标轴指示器
        ├── ScultaUpdateButton.tsx           # 顶栏 Sculta 版本展示、一键热更新与重启后自动恢复
        ├── SettingsMenu.tsx                 # Gemini 模型、API 卡片管理、单位/严格模式与备份恢复
        ├── ShortcutsModal.tsx               # 快捷键速查弹窗
        ├── SkillDocsView.tsx                # Sculta 双 Skill 文档与协作规则查看器
        └── Viewport3D.tsx                   # Three.js 视口、一键全屏、风格化着色器、材质覆盖与 PNG/SVG 切换
```

## 核心模块与文件职责

| 模块 / 文件 | 职责说明 |
| --- | --- |
| `server.ts` | 主服务端入口：提供 Sculta `sculta-3d` 会话、热更新、`package.json`/`bun.lock` 同步与启动对账；挂载 `bobEngine.ts` 路由并调用 `reconcileOnStartup()`；负责双引擎 `/api/agent/chat` 与 `/api/agent/chat/stream` SSE 编排、Gemini Function Calling、模型限流回退及 OpenAI 兼容网关代理转发。 |
| `agentHarness.ts` | 统一定义 Sculta 与 Bob 的最大轮次（`maxTurns`）、工具到进度阶段（`thinking` / `inspecting` / `evaluating` / `exporting`）的映射及重试纠错提示。 |
| `bobEngine.ts` | 管理 Bob 会话、二进制可执行权限修复、缺失自动安装、SHA256 校验更新、无降级版本清单写入与启动对账、工具执行、`bob_eval` / `bob_render` / 资产导入导出以及 `/api/engines/*`、`/api/bob/*` 路由注册。 |
| `bobViewRenderer.ts` | 零外部依赖（仅用 `node:zlib`）解析 Bob 导出的 `scene.glb`，生成 `quad / iso / front / back / left / right / top` Z-buffer PNG 与 1200×900 工程蓝图 SVG。 |
| `src/App.tsx` | 前端总控容器，协调 Sculta 与 Bob 双引擎快照、撤销/重做栈、`modelingProgress` 单调进度状态、本地模型库、装配层级树、多 API 卡片与内存密钥映射、多会话聊天历史、面板折叠状态及代码预览提交。 |
| `src/components/Viewport3D.tsx` | 双引擎共享 3D 视口：加载 GLB、维护 `meshMaterialEntriesRef`（`origMats` / `cadMats` / `customMats`）、接入 `stylizedMaterials.ts` 风格化着色器与斜向扫描过渡、一键全屏展开（覆盖 3D/PNG/SVG）、`TransformControls` 交互变换、多选/隐藏与快捷键。 |
| `src/components/MaterialPresetPanel.tsx` | 双引擎共享材质与颜色预设面板（含原色、灰度图、深度图、NPR、2D 动画、手绘感及常规材质共 12 种预设、12 色板、自定义颜色与金属度/粗糙度/不透明度滑块）。 |
| `src/components/ModelingProgressBar.tsx` | 共享 AI 建模进度条，包含 `normalizeProgressStage`、`computeModelingProgressPercent` 以及 `panel`（对话区 / 图片建模卡片）与 `compact`（视口右上角悬浮）两种渲染形态。 |
| `src/components/AgentPanel.tsx` | AI 对话流容器、折叠/展开按钮、导出的公共组件/工具（`ModelSelector`、`MAX_IMAGES`、图片提取与标准化、`formatThreadTime`）、装配树切换、进度卡片挂载与紧贴用户消息气泡左侧的撤回图标布局。 |
| `src/components/ImageModelingPanel.tsx` | 独立参考图建模面板，复用 `AgentPanel` 的图片处理与 `ModelSelector` 及 `ModelingProgressBar`，支持白模/完整精度切换、多选主体类型、增量优化/重构与自动隐藏滚动条。 |
| `src/components/AssemblyTreeView.tsx` | 装配层级树视图，复用 `src/lib/assemblyHierarchy.ts`，同时嵌入 `AgentPanel` 与 `InspectPanel`，支持搜索、折叠、拖拽重排父子关系与 `@part` 引用。 |
| `src/components/ModelLibraryPanel.tsx` | 右侧可折叠模型库抽屉，依赖 `src/lib/modelLibrary.ts` 与 `AgentPanel.formatThreadTime`，支持网格/列表布局、引擎筛选、搜索、拖拽排序、重命名、缩略图刷新与恢复打开。 |
| `src/components/BobSkillPanel.tsx` | 展示 Bob `SKILL.md` / `scenes.md` / `spec.txt` 文档状态、来源与一键复制。 |
| `src/components/EngineSwitcher.tsx` | 顶部 Sculta / Bob 引擎切换器，展示各引擎可用状态。 |
| `src/components/ExportMenu.tsx` / `BobExportMenu.tsx` | 分别提供 Sculta 与 Bob 的格式导出以及各自引擎前缀的 JSON 备份导出。 |
| `src/components/ScultaUpdateButton.tsx` / `BobUpdateButton.tsx` | 分别显示并检查/更新 Sculta 与 Bob 引擎版本，记录目标版本并在沙箱重启回退时自动恢复（远端检查失败可回退本地版本接口）。 |
| `src/components/SettingsMenu.tsx` | 集中管理 Gemini 模型、第三方/本地网关 API 卡片、单位与严格模式、备份导入恢复。 |
| `src/components/AnimationPreviewBar.tsx` | 提供内嵌/声明式动画的播放、暂停、进度条与循环控制。 |
| `src/lib/api.ts` / `src/lib/bobApi.ts` | 分别封装 Sculta 与 Bob 的 REST、版本查询、SSE 流式回调、兼容两段式版本的 `compareSemver` 与导出/视图/蓝图 URL 构造。 |
| `src/lib/assemblyHierarchy.ts` | 装配树父子映射校验、防环重挂、缺失零件自动清理与按引擎 `localStorage` 持久化。 |
| `src/lib/modelLibrary.ts` | 本地模型库 CRUD、配额降级保存、布局/打开状态/激活项目持久化与建模耗时格式化。 |
| `src/lib/stylizedMaterials.ts` | 定义 `MaterialStyleMode`（`pbr` / `npr` / `anime` / `sketch` / `grayscale` / `depth`）、GLSL 注入片段、混合权重、轮廓描边色与扫描波色值。 |
| `src/lib/backup.ts` | 项目 JSON 备份打包与校验；依据 `payload.engine` 自动生成 `sculta-project-backup-*` 或 `Bob-project-backup-*` 文件名。 |
| `src/lib/transformSync.ts` | 处理 3D 视口仿射变换与建模脚本代码之间的坐标转换和同步。 |
| `src/lib/providers.ts` / `src/lib/i18n.tsx` | 服务商预设与 API 卡片校验工具；中英文双语状态管理。 |

## 浏览器本地存储键（`localStorage`）

| 存储键 | 用途说明 |
| --- | --- |
| `sculta_studio_session_id` | 当前浏览器会话标识（`x-sculta-session`） |
| `sculta_studio_active_engine` | 当前选中的建模引擎（`sculta` 或 `bob`） |
| `sculta_studio_sculta_target_version` | Sculta 已更新的目标版本号（用于重启回退时自动恢复） |
| `sculta_studio_bob_target_version` | Bob 已更新的目标版本号（支持两段式如 `1.3`，用于重启回退时自动恢复） |
| `sculta_studio_chat_threads` | 多会话对话历史（自动剥离大型图片 Base64） |
| `sculta_studio_api_cards` | 第三方/本地网关 API 卡片元数据与选中项（不含 API Key） |
| `sculta_studio_provider_prefs` | 旧版单配置存储键（启动时自动迁移至 `sculta_studio_api_cards`） |
| `sculta_studio_chat_collapsed` | AI 建模对话面板折叠/展开状态 |
| `sculta_studio_locale` | 当前界面语言偏好（`zh` / `en`） |
| `sculta_studio_model_library` | 本地保存的模型库项目列表（最多 30 条，含代码、缩略图与装配树） |
| `sculta_studio_library_open` | 右侧模型库抽屉展开/收起状态 |
| `sculta_studio_library_active_id` | 当前打开的模型库项目 ID |
| `sculta_studio_library_layout` | 模型库视图布局（`grid` / `list`） |
| `sculta_studio_assembly_tree_sculta` | Sculta 模式下的装配层级父子映射 |
| `sculta_studio_assembly_tree_bob` | Bob 模式下的装配层级父子映射 |

## 文件关联与数据流

```text
index.html
  └── src/main.tsx
        └── src/App.tsx
              ├── src/types.ts                            （全局类型共享）
              ├── src/lib/i18n.tsx                        （双语上下文，配合 LanguageToggle.tsx）
              ├── src/lib/providers.ts                    （服务商 preset 与 API 卡片工具）
              ├── src/lib/transformSync.ts                （Y-up ↔ Z-up 变换与代码同步）
              ├── src/lib/assemblyHierarchy.ts            （装配树数据结构与防环持久化）
              ├── src/lib/modelLibrary.ts                 （本地模型库持久化，复用 assemblyHierarchy.ts）
              ├── src/lib/stylizedMaterials.ts            （风格化着色器权重、GLSL 与描边配置）
              ├── src/lib/backup.ts                       （JSON 备份，前缀随引擎切换 sculta / Bob）
              ├── src/lib/api.ts ────────────────────────▶ server.ts（Sculta / Agent / 网关代理 / 更新 / 启动对账）
              │                                              ├── agentHarness.ts（轮次与阶段元数据）
              │                                              ├── sculta-3d（WASM 引擎 + package.json/bun.lock 同步热重载）
              │                                              ├── @google/genai（Gemini 与工具调用）
              │                                              ├── OpenAI 兼容网关转发（/api/providers/*）
              │                                              └── .agents/skills/{sculta,sculta-scene-modeler}/SKILL.md
              ├── src/lib/bobApi.ts ─────────────────────▶ bobEngine.ts（挂载于 server.ts）
              │                                              ├── vendor/bob/bob-linux-x86_64（+ version.json / SHA256SUMS / examples/）
              │                                              ├── bobViewRenderer.ts（GLB → 四视图 PNG / 蓝图 SVG）
              │                                              └── .agents/skills/bob/{SKILL.md,scenes.md,spec.txt}
              ├── 顶栏与设置：EngineSwitcher / ScultaUpdateButton / BobUpdateButton / ExportMenu / BobExportMenu / SettingsMenu / ShortcutsModal
              ├── 左侧面板：
              │     ├── AgentPanel ───────────┬── MarkdownMessage
              │     │                         ├── ModelingProgressBar（variant="panel"）
              │     │                         └── AssemblyTreeView（复用 assemblyHierarchy.ts）
              │     ├── ImageModelingPanel ───┬── 复用 AgentPanel（ModelSelector / 图片处理 / formatThreadTime）
              │     │                         └── ModelingProgressBar（variant="panel"）
              │     ├── CodePanel / BobCodePanel
              │     ├── InspectPanel（含 AssemblyTreeView）/ BobInspectPanel
              │     └── SkillDocsView / BobSkillPanel
              ├── 右侧抽屉：ModelLibraryPanel（依赖 modelLibrary.ts、复用 AgentPanel.formatThreadTime）
              └── 中央/右侧视口：Viewport3D（含一键全屏与 stylizedMaterials.ts 着色器注入）
                    ├── ModelingProgressBar（variant="compact"）
                    ├── MaterialPresetPanel（共享 PBR 与风格化模式预设，引用 MaterialStyleMode）
                    ├── AnimationPreviewBar
                    └── OrientationGizmo
```

**关键联动说明：**
- **双引擎 AI 流式与进度条链路**：`AgentPanel` / `ImageModelingPanel` → `App.handleSendMessage` → `api.streamAgentMessage` 或 `bobApi.streamBobAgentMessage` → `server.ts`（`/api/agent/chat/stream`）→ `agentHarness.ts` 统一输出含 `stage / text / turn / maxTurns` 的 SSE `status` 事件 → `App` 经 `computeModelingProgressPercent` 单调计算百分比 → 同时驱动左侧卡片版与 `Viewport3D` 右上角紧凑版 `ModelingProgressBar`。
- **图片建模复用链路**：`ImageModelingPanel` 直接复用 `AgentPanel` 导出的 `ModelSelector`、`extractImageFiles` / `normalizeImageFile`、`MAX_IMAGES` 与 `formatThreadTime`，并将白模/完整精度及多选主体类型拼接为提示词，经 `App` 统一交由当前引擎（Sculta 或 Bob）的流式接口执行。
- **Bob 视图与蓝图链路**：`bobEngine.ts` 执行 `bob_eval` 产出 `scene.glb` → `Viewport3D` 通过 `bobApi.buildBobViewPngUrl` / `buildBobBlueprintSvgUrl` 请求 `/api/bob/export/png?view=...` 或 `/api/bob/export/svg` → `bobViewRenderer.ts` 即时渲染返回；用户触发光追渲染时可在 `Viewport3D` 底部切至 `/api/bob/render-image`。
- **材质预设与风格化着色链路**：`MaterialPresetPanel` 与 `Viewport3D` 共同依赖 `src/lib/stylizedMaterials.ts` 的 `MaterialStyleMode`；`Viewport3D` 通过 `meshMaterialEntriesRef` 保留原始/分色/自定义三组材质并动态更新着色器权重、扫描波进度与边缘样式（切换引擎时自动清空覆盖，销毁时释放旧材质）；点击左上角全屏按钮切换 `fixed inset-0 z-50`，`ResizeObserver` 自动适配画布尺寸。
- **装配层级与模型库联动**：`AssemblyTreeView`（嵌入 `AgentPanel` 与 `InspectPanel`）通过 `assemblyHierarchy.ts` 按引擎持久化父子关系；`ModelLibraryPanel` 通过 `modelLibrary.ts` 保存/恢复完整项目状态（含 `code`、`unit`、`thumbnail`、`threadId` 与 `assemblyParents`）。
- **版本更新与防回退链路**：`ScultaUpdateButton` 与 `BobUpdateButton` 维护 `localStorage` 目标版本（`compareSemver` 支持两位/三位版本号），启动时若远端检查失败会回退 `/api/health` 或 `/api/bob/version`，发现回退即调用 `/api/sculta/update/ensure` 或 `/api/bob/update/ensure`；服务端启动时同步对账 `package.json` / `bun.lock` / `node_modules` 及 `vendor/bob/version.json` / 二进制权限。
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
| Sculta | `POST` | `/api/sculta/update` | 升级 `sculta-3d@latest`、同步 `package.json` / `bun.lock` / `SKILL.md` 并热重载 WASM 引擎 |
| Sculta | `POST` | `/api/sculta/update/ensure` | 确保 Sculta 不低于指定 `minVersion` 并同步锁文件（用于重启回退自动恢复） |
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
| Bob | `GET` | `/api/bob/update/check` | 检测 Bob 上游新版本（支持 `?force=1`） |
| Bob | `POST` | `/api/bob/update` | 执行 Bob 二进制 SHA256 校验更新并更新 `version.json` |
| Bob | `POST` | `/api/bob/update/ensure` | 确保本地 Bob 二进制不低于指定 `minVersion`（用于重启回退自动恢复） |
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
