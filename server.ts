import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import dotenv from "dotenv";
import express from "express";
import type { Request, Response } from "express";
import { GoogleGenAI } from "@google/genai";
import { loadSculta } from "sculta-3d";
import type {
  ScultaEngine,
  ScultaSession,
  ScultaObservation,
  ScultaLintReport,
  ScultaFeaturesResult,
  ScultaExportFormat,
  ScultaUnit,
} from "sculta-3d";
import {
  AgentTurnHarness,
  HarnessCheckpointStore,
  getHarnessToolMeta,
} from "./agentHarness.ts";
import {
  bobEngine,
  registerBobRoutes,
  GEMINI_BOB_TOOLS,
  OPENAI_BOB_TOOLS,
} from "./bobEngine.ts";
import type { ModelingEngine } from "./src/types.ts";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const DEFAULT_MODEL = "gemini-helium";
const DEFAULT_THINKING_LEVEL: "low" | "medium" | "minimal" = "medium";
const FALLBACK_MODEL = "gemini-helium";
const FALLBACK_THINKING_LEVEL: "low" | "medium" | "minimal" = "low";
const ALLOWED_MODELS = new Set([
  "gemini-helium",
  "gemini-4-hydrogen",
  "gemini-3.5-flash-lite",
]);
const ALLOWED_THINKING_LEVELS = new Set(["minimal", "low", "medium"]);
const ALLOWED_UNITS = new Set(["m", "cm", "mm", "um", "in", "ft"]);
const ALLOWED_VIEWS = new Set(["quad", "front", "back", "right", "left", "top", "iso"]);
const ALLOWED_RENDER_MODES = new Set(["shaded", "section", "wire", "scale"]);
const ALLOWED_LINT_PROFILES = new Set(["general", "mechanical", "print"]);
const ALLOWED_TOPICS = new Set(["deform", "curves", "uv", "remesh", "scene"]);
const ALLOWED_ASSET_EXTS = new Set([".glb", ".obj", ".stl"]);
const MAX_ASSETS_PER_SESSION = 6;
const MAX_ASSET_BYTES = 14 * 1024 * 1024;
const SESSION_TTL_MS = 1000 * 60 * 60 * 2; // 2 hours
const MAX_SESSIONS = 40;

let cachedApiKey = "";
let cachedAiClient: GoogleGenAI | null = null;

function getApiKey(): string {
  const raw = process.env.GEMINI_API_KEY || process.env.API_KEY || "";
  return raw.trim().replace(/^["']|["']$/g, "");
}

function getAiClient(): GoogleGenAI {
  const key = getApiKey();
  if (!key) {
    throw new Error("API_KEY_MISSING: 未检测到有效的 GEMINI_API_KEY，请在 Google AI Studio 的 Settings > Secrets 面板检查配置。");
  }
  if (!cachedAiClient || cachedApiKey !== key) {
    cachedApiKey = key;
    cachedAiClient = new GoogleGenAI({
      apiKey: key,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } },
    });
  }
  return cachedAiClient;
}

interface InternalModelQuota {
  model: string;
  minuteTimestamps: number[];
  dayKey: string;
  requestsToday: number;
  lastSuccessAt: number | null;
  lastErrorAt: number | null;
  lastErrorCode: number | null;
  lastErrorMessage: string | null;
  cooldownUntil: number | null;
  lastTokens: { input?: number; output?: number; total?: number } | null;
}

const modelQuotaMap = new Map<string, InternalModelQuota>();

function getLocalDayKey(ts = Date.now()): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function getOrCreateModelQuota(model: string): InternalModelQuota {
  const now = Date.now();
  const today = getLocalDayKey(now);
  let entry = modelQuotaMap.get(model);
  if (!entry) {
    entry = {
      model,
      minuteTimestamps: [],
      dayKey: today,
      requestsToday: 0,
      lastSuccessAt: null,
      lastErrorAt: null,
      lastErrorCode: null,
      lastErrorMessage: null,
      cooldownUntil: null,
      lastTokens: null,
    };
    modelQuotaMap.set(model, entry);
  }
  if (entry.dayKey !== today) {
    entry.dayKey = today;
    entry.requestsToday = 0;
  }
  entry.minuteTimestamps = entry.minuteTimestamps.filter((t) => now - t < 60_000);
  if (entry.cooldownUntil && entry.cooldownUntil <= now) {
    entry.cooldownUntil = null;
  }
  return entry;
}

function extractUsageTokens(interaction: unknown): { input?: number; output?: number; total?: number } | null {
  if (!interaction || typeof interaction !== "object") return null;
  const usage = (interaction as { usage?: Record<string, unknown> }).usage;
  if (!usage || typeof usage !== "object") return null;
  const input =
    typeof usage.total_input_tokens === "number"
      ? usage.total_input_tokens
      : typeof usage.input_tokens === "number"
        ? usage.input_tokens
        : undefined;
  const output =
    typeof usage.total_output_tokens === "number"
      ? usage.total_output_tokens
      : typeof usage.output_tokens === "number"
        ? usage.output_tokens
        : undefined;
  const total =
    typeof usage.total_tokens === "number"
      ? usage.total_tokens
      : typeof input === "number" && typeof output === "number"
        ? input + output
        : undefined;
  if (input === undefined && output === undefined && total === undefined) return null;
  return { input, output, total };
}

function parseCooldownMs(err: unknown): number {
  const raw = getErrorMessage(err);
  const retrySecMatch = raw.match(/retry(?:\s+in|\s+after)?\s+([\d.]+)\s*s/i);
  if (retrySecMatch && retrySecMatch[1]) {
    const secs = Number(retrySecMatch[1]);
    if (Number.isFinite(secs) && secs > 0) {
      return Math.min(Math.max(Math.ceil(secs * 1000), 5_000), 10 * 60_000);
    }
  }
  return 60_000;
}

function recordModelSuccess(model: string, interaction?: unknown) {
  const now = Date.now();
  const entry = getOrCreateModelQuota(model);
  entry.minuteTimestamps.push(now);
  entry.requestsToday += 1;
  entry.lastSuccessAt = now;
  entry.cooldownUntil = null;
  entry.lastErrorCode = null;
  entry.lastErrorMessage = null;
  const tokens = extractUsageTokens(interaction);
  if (tokens) entry.lastTokens = tokens;
}

function recordModelError(model: string, err: unknown) {
  const now = Date.now();
  const entry = getOrCreateModelQuota(model);
  entry.minuteTimestamps.push(now);
  entry.requestsToday += 1;
  entry.lastErrorAt = now;
  const raw = getErrorMessage(err);
  if (isQuotaOrRateError(err)) {
    entry.lastErrorCode = 429;
    entry.cooldownUntil = now + parseCooldownMs(err);
    entry.lastErrorMessage = "触发速率/配额限制 (429)";
  } else if (/API_KEY_MISSING|PERMISSION_DENIED|API_KEY_INVALID|403/i.test(raw)) {
    entry.lastErrorCode = 403;
    entry.lastErrorMessage = "API 密钥受限或无权访问 (403)";
  } else if (isTransientError(err)) {
    entry.lastErrorCode = 503;
    entry.cooldownUntil = now + 30_000;
    entry.lastErrorMessage = "服务暂时繁忙 (503)";
  } else {
    entry.lastErrorCode = 500;
    entry.lastErrorMessage = raw.slice(0, 120);
  }
}

function getModelQuotaSnapshot() {
  const hasApiKey = Boolean(getApiKey());
  const now = Date.now();
  const models: Record<
    string,
    {
      model: string;
      status: "available" | "cooldown" | "unavailable" | "no_key";
      requestsLastMinute: number;
      requestsToday: number;
      lastSuccessAt: number | null;
      lastErrorAt: number | null;
      lastErrorCode: number | null;
      lastErrorMessage: string | null;
      cooldownUntil: number | null;
      lastTokens: { input?: number; output?: number; total?: number } | null;
    }
  > = {};

  for (const model of ALLOWED_MODELS) {
    const entry = getOrCreateModelQuota(model);
    let status: "available" | "cooldown" | "unavailable" | "no_key" = "available";
    if (!hasApiKey) {
      status = "no_key";
    } else if (entry.cooldownUntil && entry.cooldownUntil > now) {
      status = "cooldown";
    } else if (entry.lastErrorCode === 403 && (!entry.lastSuccessAt || (entry.lastErrorAt ?? 0) > entry.lastSuccessAt)) {
      status = "unavailable";
    }
    models[model] = {
      model,
      status,
      requestsLastMinute: entry.minuteTimestamps.length,
      requestsToday: entry.requestsToday,
      lastSuccessAt: entry.lastSuccessAt,
      lastErrorAt: entry.lastErrorAt,
      lastErrorCode: entry.lastErrorCode,
      lastErrorMessage: entry.lastErrorMessage,
      cooldownUntil: entry.cooldownUntil,
      lastTokens: entry.lastTokens,
    };
  }

  return {
    hasApiKey,
    updatedAt: now,
    models,
  };
}

interface PresetItem {
  id: string;
  name: string;
  summary: string;
  unit: ScultaUnit;
  code: string;
}

const PRESETS: PresetItem[] = [
  {
    id: "gears",
    name: "啮合直齿轮",
    summary: "12 齿钢制小齿轮与 24 齿黄铜大齿轮双件装配",
    unit: "mm",
    code: `units("mm")
m = 2.0
z1 = 12
z2 = 24
h = 8.0
cd = m * (z1 + z2) / 2
def ring(n, r, z=0) = [(r * cos(2 * pi * i / n), r * sin(2 * pi * i / n), z) for i in range(n)]
_hole = cyl(2.5, h + 4)

pinion = gear(z1, module=m, h=h, bore=3, z0=0)
  | mat("steel", color=(0.56, 0.63, 0.72), metallic=0.9, roughness=0.26)

wheel = gear(z2, module=m, h=h, bore=4, z0=0)
  | cut(_hole, at=ring(6, 13, h / 2))
  | rot(0, 0, 180 / z2)
  | move(cd, 0, 0)
  | mat("brass", color=(0.82, 0.66, 0.28), metallic=0.88, roughness=0.28)
`,
  },
  {
    id: "flange",
    name: "五孔安装法兰",
    summary: "拉丝钢机械安装板，中心通孔与四角螺栓孔",
    unit: "m",
    code: `flange = box(4, 2, 0.4)
  | mat("brushed_steel", color=(0.55, 0.68, 0.85), metallic=0.9, roughness=0.25)
  | cut(cyl(0.5, 1.0))
  | cut(cyl(0.25, 1.0), at=[(-1.4, -0.5, 0), (-1.4, 0.5, 0), (1.4, -0.5, 0), (1.4, 0.5, 0)])
section(flange, 0.0)
`,
  },
  {
    id: "enclosure",
    name: "圆角镂空外壳",
    summary: "阳极氧化青灰外壳，垂直倒角与等壁厚抽壳",
    unit: "m",
    code: `enclosure = box(3.0, 2.0, 1.0, z0=0)
  | bevel(vertical, 0.2, segs=3)
  | shell(0.15, open_top=true)
  | mat("anodized_teal", color=(0.14, 0.49, 0.50), metallic=0.68, roughness=0.34)
`,
  },
  {
    id: "bolt",
    name: "六角螺纹螺栓",
    summary: "钛合金六角螺帽与精密螺旋外螺纹一体成型",
    unit: "m",
    code: `_head = cyl(0.7, 0.4, segs=6, z0=0)
_shank = thread(0.32, 0.42, 0.16, 6) | align_z0(0.38)
bolt = _head
  | add(_shank)
  | mat("titanium", color=(0.74, 0.78, 0.84), metallic=0.92, roughness=0.22)
`,
  },
  {
    id: "mug",
    name: "陶瓷马克杯",
    summary: "陶土哑光杯身与圆弧手柄布尔融合",
    unit: "m",
    code: `_body = cyl(0.5, 1.0, segs=40, z0=0) | shell(0.08, open_top=true)
_handle = arc_tube(center=(0.48, 0, 0.5), rx=0.26, rz=0.28, start=-85, end=85, r=0.065)
mug = _body
  | add(_handle)
  | mat("terracotta", color=(0.72, 0.36, 0.24), metallic=0.0, roughness=0.72)
`,
  },
];

type SceneAnimationMode = "turntable" | "explode" | "assemble" | "float" | "custom";
type SceneAnimationEasing = "linear" | "easeInOut" | "easeOut" | "easeIn";

interface SceneAnimationKeyframe {
  time: number;
  part?: string;
  position?: [number, number, number];
  rotation?: [number, number, number];
  scale?: number | [number, number, number];
  easing?: SceneAnimationEasing;
}

interface SceneAnimationSpec {
  enabled: boolean;
  title: string;
  description?: string;
  duration: number;
  loop: boolean;
  mode: SceneAnimationMode;
  intensity?: number;
  tracks?: SceneAnimationKeyframe[];
  createdAt: number;
}

interface SessionHistoryEntry {
  code: string;
  unit: string;
  canWasmUndo: boolean;
  redoDeltaCode?: string;
}

interface SessionRecord {
  id: string;
  session: ScultaSession;
  code: string;
  unit: string;
  revision: number;
  assets: Map<string, Uint8Array>;
  animation: SceneAnimationSpec | null;
  undoHistory: SessionHistoryEntry[];
  redoHistory: SessionHistoryEntry[];
  updatedAt: number;
}

interface ToolTraceEntry {
  tool: string;
  summary: string;
  ok: boolean;
  elapsedMs: number;
  detail?: string;
}

interface SnapshotPayload {
  code: string;
  unit: string;
  revision: number;
  observation: ScultaObservation;
  lint: ScultaLintReport | null;
  lintProfile?: "general" | "mechanical" | "print";
  consumedHelpers?: string[];
  featuresByPart: Record<string, ScultaFeaturesResult>;
  glbAvailable: boolean;
  assets: string[];
  animation: SceneAnimationSpec | null;
}

const sessions = new Map<string, SessionRecord>();
interface SleepingScultaSnapshot {
  id: string;
  code: string;
  unit: string;
  revision: number;
  assets: Map<string, Uint8Array>;
  animation: SceneAnimationSpec | null;
  updatedAt: number;
}
const sleepingScultaSnapshots = new Map<string, SleepingScultaSnapshot>();
let activeModelingEngine: ModelingEngine = "sculta";
let scultaSleeping = false;
const harnessCheckpoints = new HarnessCheckpointStore<SceneAnimationSpec>(64);
let enginePromise: Promise<ScultaEngine> | null = null;
let installedSkillContent = "";
let installedSkillPath = ".agents/skills/sculta/SKILL.md";
let sceneSkillContent = "";
let sceneSkillPath = ".agents/skills/sculta-scene-modeler/SKILL.md";
let sceneSkillSections = new Map<string, string>();
let scultaPackageVersion = "0.4.7";

type SkillMode = "part" | "scene_exterior" | "scene_interior";

const SKILL_COLLABORATION_RULES: Array<{
  mode: SkillMode;
  label: string;
  activeSkills: string[];
  summary: string;
}> = [
  {
    mode: "part",
    label: "机械零件 / 单件 CAD",
    activeSkills: ["sculta"],
    summary: "优先使用 sculta 的工程语法、公差、倒角抽壳、螺纹齿轮配方与严格流形校验。",
  },
  {
    mode: "scene_exterior",
    label: "建筑群 / 室外场地场景",
    activeSkills: ["sculta", "sculta-scene-modeler"],
    summary: "先由 sculta-scene-modeler 规划总图、体量、屋顶、道路与环境层次，再由 sculta 落地参数化几何与 WT/NM 验证。",
  },
  {
    mode: "scene_interior",
    label: "室内空间 / 家具布局",
    activeSkills: ["sculta", "sculta-scene-modeler"],
    summary: "先由 sculta-scene-modeler 拆解房间骨架、可视墙策略、门窗开口与家具分件尺度，再由 sculta 执行建模与 lint 接触检查。",
  },
];

function parseMarkdownSections(md: string): Map<string, string> {
  const map = new Map<string, string>();
  const chunks = md.split(/\n(?=## )/);
  for (const chunk of chunks) {
    const firstLine = chunk.split("\n", 1)[0]?.trim() || "";
    const numMatch = firstLine.match(/^##\s+(\d+(?:\.\d+)?)\./);
    if (numMatch && numMatch[1]) {
      map.set(numMatch[1], chunk.trim());
    }
  }
  return map;
}

function getSceneSkillExtract(kind: "scene_exterior" | "scene_interior" | "image_guide"): string {
  const pick = (ids: string[], maxLen: number) =>
    ids
      .map((id) => sceneSkillSections.get(id))
      .filter((s): s is string => Boolean(s))
      .join("\n\n")
      .slice(0, maxLen);

  if (kind === "scene_interior") {
    return pick(["7.6", "8"], 2600);
  }
  if (kind === "scene_exterior") {
    return pick(["3", "4", "8"], 3000);
  }
  return pick(["2"], 1000);
}

function countKeywordHits(text: string, patterns: RegExp[]): number {
  let score = 0;
  for (const re of patterns) {
    if (re.test(text)) score += 1;
  }
  return score;
}

const INTERIOR_KEYWORDS: RegExp[] = [
  /室内|房间|客厅|卧室|儿童房|厨房|书房|办公室|教室|商店|餐厅|卫生间|浴室|阳台|玄关|公寓/,
  /家具|沙发|电视柜|茶几|餐桌|书桌|床架|床垫|衣柜|矮柜|储物柜|抽屉|地毯|窗帘|窗户|窗台|踢脚线|吊灯|盆栽/,
  /\b(interior|room|living\s*room|bedroom|kitchen|office|classroom|furniture|sofa|couch|table|chair|desk|cabinet|wardrobe|bed|carpet|rug|curtain|window|ceiling|indoor)\b/i,
];

const EXTERIOR_KEYWORDS: RegExp[] = [
  /建筑群|村落|村庄|园区|街区|城市|小镇|社区|校园|工厂|别墅|房子|房屋|屋顶|坡屋顶|双坡|檐口|屋脊|门房|仓房|庭院|广场|花园|公园/,
  /总图|地块|场地|道路|街道|围墙|山体|远景|地形|景观|树木|树冠|森林|亭子|塔楼|桥|街景|场景/,
  /\b(exterior|building|buildings|architecture|village|campus|park|street|road|house|roof|courtyard|plaza|garden|terrain|landscape|mountain|mountains|tree|trees|forest|fence|wall|site|diorama|scene)\b/i,
];

const MECHANICAL_KEYWORDS: RegExp[] = [
  /齿轮|法兰|螺栓|螺母|螺纹|垫圈|轴承|支架|联轴器|外壳|壳体|卡扣|散热片|导轨|阀门|喷嘴|马克杯|水杯/,
  /\b(gear|pinion|flange|bolt|nut|thread|bearing|bracket|enclosure|housing|spacer|washer|shaft|coupler|nozzle|mug|cup)\b/i,
];

const IMAGE_SUBJECT_LABELS: Record<string, string> = {
  character: "人物/角色",
  scene: "场景/空间",
  object: "物体/产品",
  architecture: "建筑/室外",
  interior: "室内/家具",
  vehicle_mech: "载具/机械",
};

const IMAGE_SUBJECT_SCULTA_RULES: Record<string, string> = {
  character:
    "- **人物/角色**：注重头身比、自然姿态与朝向；拆分为独立命名部件（如 `char_head`、`char_hair`、`char_torso`、`char_arm_l/r`、`char_leg_l/r` 及服饰配饰）；善用圆角/倒角、放样/车削或柔和布尔体量表现有机轮廓，确保双脚稳定落地且不穿模。",
  scene:
    "- **场景/空间**：先确立统一地平面与前/中/后景布局关系，所有景物与道具独立命名并赋予合适材质，**严禁**将整场合并为单一网格。",
  object:
    "- **物体/产品**：聚焦单个主体比例，准确还原外轮廓、对称性、壁厚/倒角/圆角、镂空及功能接口结构，保持清晰干净的零件层级。",
  architecture:
    "- **建筑/室外**：优先使用 `units(\"m\")`，遵循「先总图体量 → 屋顶/檐口/立柱 → 门窗细部与材质」，重复构件用 `def` 宏与列表推导式参数化生成。",
  interior:
    "- **室内/家具**：优先使用 `units(\"m\")`，采用可见墙/剖切墙策略避免遮挡内部视角；家具按人体工学尺度与合理间距独立分件命名。",
  vehicle_mech:
    "- **载具/机械**：拆解车体/机架、轮轴、传动、支架与外壳组件，保证装配间隙合理并严格保持流形水密（`WT=ok, NM=0`）。",
};

function parseImageSubjectTypes(message: string): string[] {
  const headerMatch = message.match(
    /(?:【参考图主体类型】|\[Reference subject focus\])\s*[:：]\s*([^\n]+)/i
  );
  if (!headerMatch || !headerMatch[1]) return [];
  const raw = headerMatch[1].toLowerCase();
  const result: string[] = [];
  if (/人物|角色|character|figure/.test(raw)) result.push("character");
  if (/室内|家具|interior|furniture/.test(raw)) result.push("interior");
  if (/建筑|室外|architecture|exterior/.test(raw)) result.push("architecture");
  if (/场景|空间|scene|space/.test(raw)) result.push("scene");
  if (/载具|机械|vehicle|mech/.test(raw)) result.push("vehicle_mech");
  if (/物体|产品|object|product/.test(raw)) result.push("object");
  return Array.from(new Set(result));
}

function buildSubjectGuidanceBlock(subjectTypes: string[]): string {
  if (!subjectTypes || subjectTypes.length === 0) return "";
  const rules = subjectTypes
    .map((id) => IMAGE_SUBJECT_SCULTA_RULES[id])
    .filter((s): s is string => Boolean(s));
  if (rules.length === 0) return "";
  const labelText = subjectTypes.map((id) => IMAGE_SUBJECT_LABELS[id] || id).join("、");
  return `\n\n## 本次参考图主体建模重点（用户勾选：${labelText}）\n> 请在首轮直接调用 \`eval\` 完成建模，禁止只输出文字规划方案。\n${rules.join("\n")}`;
}

function detectSkillRouting(
  message: string,
  hasImages: boolean,
  existingPartNames: string[],
  subjectTypes: string[] = []
): { mode: SkillMode; activeSkills: string[]; label: string } {
  // Explicit user-selected subject checkboxes take highest priority over keyword heuristics
  if (subjectTypes.length > 0) {
    const labelText = subjectTypes.map((id) => IMAGE_SUBJECT_LABELS[id] || id).join("、");
    if (subjectTypes.includes("interior")) {
      return {
        mode: "scene_interior",
        activeSkills: sceneSkillContent ? ["sculta", "sculta-scene-modeler"] : ["sculta"],
        label: `室内空间场景（${labelText}）`,
      };
    }
    if (subjectTypes.includes("architecture") || subjectTypes.includes("scene")) {
      return {
        mode: "scene_exterior",
        activeSkills: sceneSkillContent ? ["sculta", "sculta-scene-modeler"] : ["sculta"],
        label: `场景与建筑建模（${labelText}）`,
      };
    }
    return {
      mode: "part",
      activeSkills: ["sculta"],
      label: `${labelText}参考图建模`,
    };
  }

  const interiorScore = countKeywordHits(message, INTERIOR_KEYWORDS);
  const exteriorScore = countKeywordHits(message, EXTERIOR_KEYWORDS);
  const mechScore = countKeywordHits(message, MECHANICAL_KEYWORDS);

  // Explicit message intent wins first
  if (interiorScore > 0 || exteriorScore > 0) {
    if (interiorScore >= exteriorScore && interiorScore > 0) {
      return {
        mode: "scene_interior",
        activeSkills: sceneSkillContent ? ["sculta", "sculta-scene-modeler"] : ["sculta"],
        label: "室内空间场景",
      };
    }
    return {
      mode: "scene_exterior",
      activeSkills: sceneSkillContent ? ["sculta", "sculta-scene-modeler"] : ["sculta"],
      label: "建筑与室外场景",
    };
  }

  // If user explicitly asks for a mechanical part, stick to the lean sculta kernel skill
  if (mechScore > 0) {
    return {
      mode: "part",
      activeSkills: ["sculta"],
      label: "机械零件与 CAD",
    };
  }

  // For short follow-up edits inside an existing scene, inherit the scene context
  const joinedParts = existingPartNames.join(" ");
  if (/(^|\s)(room_|wall_|window_|door_|floor|sofa|cabinet_|chair_|table_|bed_|desk_|rug|carpet)/i.test(joinedParts)) {
    return {
      mode: "scene_interior",
      activeSkills: sceneSkillContent ? ["sculta", "sculta-scene-modeler"] : ["sculta"],
      label: "室内空间场景（延续当前场景）",
    };
  }
  if (/(^|\s)(site_|road_|house_|roof_|building_|tree_|mountain_|terrain_|courtyard_|fence_)/i.test(joinedParts)) {
    return {
      mode: "scene_exterior",
      activeSkills: sceneSkillContent ? ["sculta", "sculta-scene-modeler"] : ["sculta"],
      label: "建筑与室外场景（延续当前场景）",
    };
  }

  // Default to core sculta skill (with image breakdown hints when images are attached)
  return {
    mode: "part",
    activeSkills: hasImages && sceneSkillContent ? ["sculta", "sculta-scene-modeler"] : ["sculta"],
    label: hasImages ? "参考图建模" : "通用 Sculta 建模",
  };
}

function loadSkillFile() {
  const candidates = [
    path.join(__dirname, ".agents", "skills", "sculta", "SKILL.md"),
    path.join(__dirname, "node_modules", "sculta-3d", "SKILL.md"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      installedSkillContent = fs.readFileSync(candidate, "utf8");
      installedSkillPath = path.relative(__dirname, candidate);
      break;
    }
  }
  const sceneCandidates = [
    path.join(__dirname, ".agents", "skills", "sculta-scene-modeler", "SKILL.md"),
    path.join(__dirname, "public", "assets", "aistudio", "SKILL_70cee41a.md"),
  ];
  for (const candidate of sceneCandidates) {
    if (fs.existsSync(candidate)) {
      sceneSkillContent = fs.readFileSync(candidate, "utf8");
      sceneSkillPath = path.relative(__dirname, candidate);
      sceneSkillSections = parseMarkdownSections(sceneSkillContent);
      break;
    }
  }
  const pkgPath = path.join(__dirname, "node_modules", "sculta-3d", "package.json");
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as { version?: string };
      if (pkg.version) scultaPackageVersion = pkg.version;
    } catch {
      // Keep fallback version
    }
  }
}

loadSkillFile();

function getEngine(): Promise<ScultaEngine> {
  scultaSleeping = false;
  if (!enginePromise) {
    enginePromise = loadSculta();
  }
  return enginePromise;
}

function hibernateSculta() {
  if (scultaSleeping && !enginePromise && sessions.size === 0) return;
  for (const [id, rec] of sessions.entries()) {
    sleepingScultaSnapshots.set(id, {
      id: rec.id,
      code: rec.code,
      unit: rec.unit,
      revision: rec.revision,
      assets: new Map(rec.assets),
      animation: rec.animation,
      updatedAt: rec.updatedAt,
    });
    try {
      rec.session.free();
    } catch {
      // Ignore WASM free errors
    }
  }
  sessions.clear();
  enginePromise = null;
  scultaSleeping = true;
}

async function wakeSculta(): Promise<void> {
  bobEngine.hibernate();
  scultaSleeping = false;
  activeModelingEngine = "sculta";
  await getEngine();
}

function pruneSessions() {
  const now = Date.now();
  for (const [id, rec] of sessions.entries()) {
    if (now - rec.updatedAt > SESSION_TTL_MS) {
      try {
        rec.session.free();
      } catch {
        // Ignore WASM free errors
      }
      sessions.delete(id);
    }
  }
  if (sessions.size > MAX_SESSIONS) {
    const oldest = Array.from(sessions.values()).sort((a, b) => a.updatedAt - b.updatedAt);
    while (sessions.size > MAX_SESSIONS && oldest.length > 0) {
      const victim = oldest.shift();
      if (!victim) break;
      try {
        victim.session.free();
      } catch {
        // Ignore
      }
      sessions.delete(victim.id);
    }
  }
}

function extractSessionId(req: Request): string {
  const raw = req.header("x-sculta-session") || (typeof req.query.session === "string" ? req.query.session : "");
  const trimmed = raw.trim();
  if (/^[a-zA-Z0-9_-]{8,64}$/.test(trimmed)) {
    return trimmed;
  }
  return "default-studio-session";
}

function applyPresetToSession(rec: SessionRecord, preset: PresetItem) {
  rec.session.tx("reset");
  rec.session.setUnit(preset.unit);
  const obs = rec.session.eval(preset.code, { strict: true, unit: preset.unit });
  rec.code = preset.code.trim();
  rec.unit = preset.unit;
  rec.animation = null;
  rec.undoHistory = [];
  rec.redoHistory = [];
  rec.revision += 1;
  rec.updatedAt = Date.now();
  return obs;
}

function syncAssetsToSession(rec: SessionRecord) {
  for (const [assetName, bytes] of rec.assets.entries()) {
    try {
      rec.session.insertAsset(assetName, bytes);
    } catch {
      // Skip invalid asset silently; eval will surface exact error if referenced
    }
  }
}

function sanitizeAssetFilename(rawName: string): string {
  const base = path.basename(rawName || "model.glb").trim();
  const ext = path.extname(base).toLowerCase();
  const safeExt = ALLOWED_ASSET_EXTS.has(ext) ? ext : ".glb";
  const stem = base
    .slice(0, base.length - ext.length)
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40) || "imported_model";
  return `${stem}${safeExt}`;
}

function derivePartName(assetName: string): string {
  const stem = assetName.replace(/\.[^.]+$/, "").replace(/[^a-zA-Z0-9_]/g, "_").toLowerCase();
  if (!stem || /^[0-9]/.test(stem)) {
    return `part_${stem || "imported"}`;
  }
  return stem.slice(0, 28);
}

function summarizeTopologyWarning(text: string): string {
  const issues: string[] = [];
  const nmMatch = text.match(/NM=(\d+)/);
  if (nmMatch && Number(nmMatch[1]) > 0) {
    issues.push(`${nmMatch[1]} 条非流形边`);
  }
  const bMatch = text.match(/\bB=(\d+)/);
  if (bMatch && Number(bMatch[1]) > 0) {
    issues.push(`${bMatch[1]} 条开放边界`);
  }
  const compMatch = text.match(/\((\d+)\s+components?\)/i);
  if (compMatch && Number(compMatch[1]) > 1) {
    issues.push(`${compMatch[1]} 个重叠/分离壳体`);
  }
  if (/CW=BAD|CW=false/i.test(text) && issues.length === 0) {
    issues.push("法线朝向异常");
  }
  if (issues.length === 0 && /WT=BAD|WT=false/i.test(text)) {
    issues.push("网格非密封");
  }
  return issues.length > 0 ? issues.join("、") : "网格存在非流形或开放边";
}

function restoreSessionState(rec: SessionRecord, prevCode: string, prevUnit: string) {
  try {
    rec.session.tx("reset");
    rec.session.setUnit(prevUnit);
    syncAssetsToSession(rec);
    if (prevCode.trim()) {
      rec.session.eval(prevCode, { strict: false, unit: prevUnit });
    }
  } catch {
    // Ignore restore failure to avoid masking original error
  }
}

async function getOrCreateSession(req: Request): Promise<SessionRecord> {
  if (!bobEngine.isSleeping()) {
    bobEngine.hibernate();
  }
  scultaSleeping = false;
  activeModelingEngine = "sculta";
  pruneSessions();
  const id = extractSessionId(req);
  const existing = sessions.get(id);
  if (existing) {
    existing.updatedAt = Date.now();
    return existing;
  }
  const engine = await getEngine();
  const session = engine.createSession();
  const sleepingSnap = sleepingScultaSnapshots.get(id);
  if (sleepingSnap) {
    sleepingScultaSnapshots.delete(id);
    const rec: SessionRecord = {
      id,
      session,
      code: sleepingSnap.code,
      unit: sleepingSnap.unit,
      revision: sleepingSnap.revision,
      assets: sleepingSnap.assets,
      animation: sleepingSnap.animation,
      undoHistory: [],
      redoHistory: [],
      updatedAt: Date.now(),
    };
    try {
      syncAssetsToSession(rec);
      rec.session.setUnit(sleepingSnap.unit);
      if (sleepingSnap.code.trim()) {
        rec.session.eval(sleepingSnap.code, { strict: false, unit: sleepingSnap.unit });
      }
    } catch {
      // Safe fallback to fresh session state if replay fails
    }
    sessions.set(id, rec);
    return rec;
  }
  const rec: SessionRecord = {
    id,
    session,
    code: "",
    unit: "mm",
    revision: 0,
    assets: new Map<string, Uint8Array>(),
    animation: null,
    undoHistory: [],
    redoHistory: [],
    updatedAt: Date.now(),
  };
  sessions.set(id, rec);
  return rec;
}

function buildSnapshot(
  rec: SessionRecord,
  options?: { compact?: boolean; lintProfile?: "general" | "mechanical" | "print" }
): SnapshotPayload {
  const observation = rec.session.inspect();
  const compact = options?.compact === true;
  const lintProfile = options?.lintProfile || "general";
  let lint: ScultaLintReport | null = null;
  let consumedHelpers: string[] = [];
  const partNames = Object.keys(observation.parts || {});
  if (!compact && partNames.length > 0) {
    try {
      lint = rec.session.lint({ profile: lintProfile });
    } catch {
      lint = null;
    }
    try {
      consumedHelpers = rec.session.syncStatus().consumed_helpers || [];
    } catch {
      consumedHelpers = [];
    }
  }
  const featuresByPart: Record<string, ScultaFeaturesResult> = {};
  if (!compact) {
    for (const name of partNames.slice(0, 8)) {
      try {
        featuresByPart[name] = rec.session.features(name);
      } catch {
        // Skip parts where feature extraction is not applicable
      }
    }
  }
  return {
    code: rec.code,
    unit: rec.unit,
    revision: rec.revision,
    observation,
    lint,
    lintProfile,
    consumedHelpers,
    featuresByPart,
    glbAvailable: partNames.length > 0,
    assets: Array.from(rec.assets.keys()),
    animation: rec.animation,
  };
}

const ALLOWED_ANIM_MODES = new Set<SceneAnimationMode>([
  "turntable",
  "explode",
  "assemble",
  "float",
  "custom",
]);
const ALLOWED_ANIM_EASINGS = new Set<SceneAnimationEasing>([
  "linear",
  "easeInOut",
  "easeOut",
  "easeIn",
]);

function toVec3Tuple(val: unknown): [number, number, number] | undefined {
  if (!Array.isArray(val) || val.length < 3) return undefined;
  const x = Number(val[0]);
  const y = Number(val[1]);
  const z = Number(val[2]);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return undefined;
  return [x, y, z];
}

function normalizeAnimationSpec(
  rawArgs: Record<string, unknown>,
  validParts: Set<string>
): { spec: SceneAnimationSpec | null; error?: string } {
  const enabled = rawArgs.enabled !== false;
  if (!enabled) {
    return { spec: null };
  }
  const modeRaw = typeof rawArgs.mode === "string" ? rawArgs.mode.trim() : "turntable";
  const mode: SceneAnimationMode = ALLOWED_ANIM_MODES.has(modeRaw as SceneAnimationMode)
    ? (modeRaw as SceneAnimationMode)
    : "turntable";
  const durationRaw = Number(rawArgs.duration);
  const duration = Number.isFinite(durationRaw)
    ? Math.min(Math.max(durationRaw, 0.5), 60)
    : mode === "turntable"
      ? 8
      : mode === "explode"
        ? 3.2
        : mode === "assemble"
          ? 3.6
          : mode === "float"
            ? 5.5
            : 4;
  const loop = typeof rawArgs.loop === "boolean" ? rawArgs.loop : true;
  const intensityRaw = Number(rawArgs.intensity);
  const intensity = Number.isFinite(intensityRaw)
    ? Math.min(Math.max(intensityRaw, 0.4), 2)
    : 1;
  const defaultTitleMap: Record<SceneAnimationMode, string> = {
    turntable: "360° 转台展示",
    explode: "爆炸拆解动画",
    assemble: "逐件装配动画",
    float: "悬浮展示动画",
    custom: "关键帧动画",
  };
  const title =
    typeof rawArgs.title === "string" && rawArgs.title.trim()
      ? rawArgs.title.trim().slice(0, 40)
      : defaultTitleMap[mode];
  const description =
    typeof rawArgs.description === "string" && rawArgs.description.trim()
      ? rawArgs.description.trim().slice(0, 140)
      : undefined;

  let tracks: SceneAnimationKeyframe[] | undefined;
  if (mode === "custom") {
    const rawTracks = Array.isArray(rawArgs.tracks) ? rawArgs.tracks : [];
    const normalized: SceneAnimationKeyframe[] = [];
    for (const item of rawTracks) {
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      const tRaw = Number(obj.time);
      if (!Number.isFinite(tRaw)) continue;
      const time = Math.min(Math.max(tRaw, 0), duration);
      const partRaw = typeof obj.part === "string" ? obj.part.trim() : "";
      const part =
        partRaw && partRaw !== "__all__" && (validParts.size === 0 || validParts.has(partRaw))
          ? partRaw
          : partRaw === "__all__" || !partRaw
            ? undefined
            : partRaw;
      const position = toVec3Tuple(obj.position);
      const rotation = toVec3Tuple(obj.rotation);
      let scale: number | [number, number, number] | undefined;
      if (typeof obj.scale === "number" && Number.isFinite(obj.scale) && obj.scale > 0.01) {
        scale = Math.min(obj.scale, 10);
      } else {
        const sVec = toVec3Tuple(obj.scale);
        if (sVec && sVec[0] > 0.01 && sVec[1] > 0.01 && sVec[2] > 0.01) {
          scale = [Math.min(sVec[0], 10), Math.min(sVec[1], 10), Math.min(sVec[2], 10)];
        }
      }
      const easingRaw = typeof obj.easing === "string" ? obj.easing.trim() : "";
      const easing: SceneAnimationEasing | undefined = ALLOWED_ANIM_EASINGS.has(
        easingRaw as SceneAnimationEasing
      )
        ? (easingRaw as SceneAnimationEasing)
        : undefined;
      normalized.push({
        time,
        ...(part ? { part } : {}),
        ...(position ? { position } : {}),
        ...(rotation ? { rotation } : {}),
        ...(scale !== undefined ? { scale } : {}),
        ...(easing ? { easing } : {}),
      });
    }
    if (normalized.length < 2) {
      return {
        spec: null,
        error: "custom 模式至少需要 2 个有效的 tracks 关键帧（包含 time 以及 position/rotation/scale 中的至少一项）。",
      };
    }
    normalized.sort((a, b) => a.time - b.time);
    tracks = normalized;
  }

  return {
    spec: {
      enabled: true,
      title,
      ...(description ? { description } : {}),
      duration,
      loop,
      mode,
      ...(mode === "explode" || mode === "assemble" ? { intensity } : {}),
      ...(tracks ? { tracks } : {}),
      createdAt: Date.now(),
    },
  };
}

function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

function buildSystemInstruction(
  rec: SessionRecord,
  specText: string,
  targetParts: string[] = [],
  options?: {
    skillMode: SkillMode;
    hasImages: boolean;
    assemblyParents?: Record<string, string>;
    subjectTypes?: string[];
  }
): string {
  const skillMode: SkillMode = options?.skillMode || "part";
  const hasImages = Boolean(options?.hasImages);
  const subjectGuidance = buildSubjectGuidanceBlock(options?.subjectTypes || []);
  const obs = rec.session.inspect();
  const partNames = Object.keys(obs.parts || {});
  const summaryLines = partNames.map((name) => {
    const p = obs.parts[name];
    const size = p.size.map((n) => Number(n.toFixed(3))).join(" × ");
    return `- ${name}: V=${p.verts}, F=${p.faces}, WT=${p.watertight ? "ok" : "bad"}, NM=${p.non_manifold_edges}, vol=${p.volume.toFixed(4)}, size=[${size}]`;
  });

  const validTargets = targetParts.filter((name) => Boolean(obs.parts?.[name]));
  const targetSection =
    validTargets.length > 0
      ? `\n\n## 本次 @ 指定的目标零件（请重点只修改这些对象）
${validTargets
  .map((name) => {
    const p = obs.parts[name];
    const bmin = p.bbox_min.map((n) => Number(n.toFixed(3))).join(", ");
    const bmax = p.bbox_max.map((n) => Number(n.toFixed(3))).join(", ");
    const size = p.size.map((n) => Number(n.toFixed(3))).join(" × ");
    return `- @${name}: size=[${size}] ${rec.unit}, bbox=[${bmin}]..[${bmax}], vol=${p.volume.toFixed(4)}, WT=${p.watertight ? "ok" : "bad"}, NM=${p.non_manifold_edges}`;
  })
  .join("\n")}
> **重要约束**：仅对上述 \`@\` 指定的零件执行修改（例如 \`${validTargets[0]} = ${validTargets[0]} | ...\` 或局部重写该零件变量）；**严禁使用 \`replace: true\` 清空整场**，并保持其他未提及零件的名称、位置、材质和几何不变。若需了解目标零件孔径/壁厚/平面信息，可先调用 \`inspect({ part: "${validTargets[0]}" })\`。`
      : "";

  const validHierarchyEntries = Object.entries(options?.assemblyParents || {}).filter(
    ([child, parent]) =>
      typeof child === "string" &&
      typeof parent === "string" &&
      child !== parent &&
      Boolean(obs.parts?.[child]) &&
      Boolean(obs.parts?.[parent])
  );
  const hierarchySection =
    validHierarchyEntries.length > 0
      ? `\n- 用户编排的装配体父子层级（子零件 -> 父装配体，修改父零件时请留意关联子零件）:\n${validHierarchyEntries
          .slice(0, 60)
          .map(([child, parent]) => `  - ${parent} ↳ ${child}`)
          .join("\n")}`
      : "";

  const assetNames = Array.from(rec.assets.keys());
  const MAX_CODE_PREVIEW = 16000;
  const codePreview = rec.code
    ? rec.code.length > MAX_CODE_PREVIEW
      ? `${rec.code.slice(0, MAX_CODE_PREVIEW)}\n# ... (脚本共 ${rec.code.length} 字符，已截断；请勿使用 replace: true 覆盖整场，增量修改请用 replace: false 或先调用 inspect({ code: true }))`
      : rec.code
    : "# 空";

  let sceneSkillSection = "";
  if (sceneSkillContent) {
    if (skillMode === "scene_interior") {
      sceneSkillSection = `\n\n## 已激活：sculta-scene-modeler（室内空间建模专用规范）
> **执行环境适配**：当前工作台已内置纯 Rust WASM 工具（\`eval\` / \`inspect\` / \`tx\` / \`export_scene\`），**不要假装运行本地 shell CLI 或输出不存在的文件路径**；语法以 \`sculta\` 核心参考为准。室内场景请优先使用 \`units("m")\`，保持房间/墙体/门窗/家具独立命名（禁止全部 boolean union 成单网格），采用可见墙/剖切墙策略避免遮挡室内观察，完成主要建模后调用 \`inspect({ lint: true })\` 验收接触与穿插。

${getSceneSkillExtract("scene_interior")}`;
    } else if (skillMode === "scene_exterior") {
      sceneSkillSection = `\n\n## 已激活：sculta-scene-modeler（建筑群与室外场景规划规范）
> **执行环境适配**：当前工作台已内置纯 Rust WASM 工具（\`eval\` / \`inspect\` / \`tx\` / \`export_scene\`），**不要假装运行本地 shell CLI 或输出不存在的文件路径**；语法以 \`sculta\` 核心参考为准。建筑群/园区/村落/室外场景请优先使用 \`units("m")\`，遵循「先总图后单体、先一级轮廓再二级结构与三级细节」顺序，建筑/道路/围墙/树木/山体保持独立命名与材质（禁止合并成单个大网格），重复建筑使用 \`def\` 宏与列表推导式参数化生成，完成后调用 \`inspect({ lint: true })\` 检查空间关系。

${getSceneSkillExtract("scene_exterior")}`;
    } else if (hasImages) {
      sceneSkillSection = `\n\n## 参考图建模提示\n直接根据参考图轮廓、比例与分件在首轮调用 \`eval\` 构建完整模型；**不要**先空跑 \`inspect({ skill })\` 拖慢速度，仅在 \`eval\` 报错或需要高级语法时按需查阅。`;
    }
  }

  const dualSkillMatrix = `## 双 Skill 协同分工
当前工作台挂载 \`sculta\`（内核语法与严格流形校验）与 \`sculta-scene-modeler\`（场景空间规划 · 按需自动注入）。
- **本次任务路由**：\`${skillMode}\``;

  return `你是 Sculta 3D CAD 与三维场景建模专家（\`wrong-nebula/sculta\` v${scultaPackageVersion}，纯 Rust WASM 内核）。

${dualSkillMatrix}

## 工作准则（速度与质量优先）
1. 用简体中文简洁回复，保留 \`Sculta-Pipe\`/\`GLB\`/\`STEP\`/\`3MF\`/\`STL\`/\`WT\`/\`NM\` 术语。
2. **首轮直接调用 \`eval\` 建模**：禁止只输出文字规划方案而不调用工具，也不要在未报错前先调用 \`inspect\` 拖慢轮次。
3. **节省调用轮次**：机械零件尽量合并为 **1 次 \`eval\`**；复杂多部件场景尽量在 **1–2 次 \`eval\`** 内一次写全主结构与材质。新建全新模型传 \`eval({ code, replace: true })\`；增量修改传 \`replace: false\`。
4. 临时刀具/辅助体用 \`_\` 前缀命名；保持 \`strict: true\`（\`WT=ok, NM=0\`）。若报错或触发 \`SCULTA_BOOLEAN_APPROXIMATE\`，定位并修正后重跑。
5. 贯穿孔的切削体要高于目标实体；\`add()\` 拼接处预留 ~0.02 重叠；外壳先 \`bevel(vertical, w)\` 再 \`shell(t)\`；多孔优先用 \`cut(cyl(...), at=[...])\` 批处理。
6. 多部件场景**不要**用 \`add()\` 把所有独立物件合并成一个大网格，保持各自稳定命名与材质（如 \`room_floor\` / \`house_a01\` / \`road_main\`）。
7. 若会话中已载入外部资产（\`load("文件名.glb")\`），可直接用管道对其编辑并保留 \`load("...")\`。
8. 参考图/草图先快速判断轮廓、比例、特征与材质并直接用 \`eval\` 还原。
9. **动画规则（严格按需启用）**：仅当用户**明确要求**动画、运动、旋转、往复、开合、拆解或转台展示时才调用 \`set_animation\`；普通静态建模请求**严禁**调用。${targetSection}

## 当前场景
- 单位: \`${rec.unit}\` | 零件 (${partNames.length}):
${summaryLines.length > 0 ? summaryLines.join("\n") : "- (空场景)"}${hierarchySection}${assetNames.length > 0 ? `\n- 已载入资产（可用 \`load("...")\` 读取编辑）: ${assetNames.map((n) => `\`${n}\``).join(", ")}` : ""}
- 当前脚本:
\`\`\`sculta
${codePreview}
\`\`\`

## Sculta-Pipe 核心参考（最终语法依据）
${specText}${sceneSkillSection}${subjectGuidance}`;
}

const SCULTA_TOOLS = [
  {
    type: "function" as const,
    name: "eval",
    description:
      "在 Sculta WASM 会话中执行 Sculta-Pipe 脚本（strict=true 默认开启，自动回滚非流形错误）。新建全新模型时设 replace=true 可在单次调用内重置并重建。",
    parameters: {
      type: "object",
      properties: {
        code: {
          type: "string",
          description:
            "Sculta-Pipe 脚本代码（Z-up，支持多行管道 |、def 宏、比较/条件表达式 a if c else b 以及带过滤列表推导 [e for i in range(n) if c]）。",
        },
        replace: {
          type: "boolean",
          description: "是否先清空旧零件再执行（新建模型时设 true，增量修改设 false）。",
        },
        strict: {
          type: "boolean",
          description: "是否启用严格流形校验（默认 true）。",
        },
        unit: {
          type: "string",
          description: "可选单位：m | cm | mm | um | in | ft。",
        },
      },
      required: ["code"],
    },
  },
  {
    type: "function" as const,
    name: "inspect",
    description:
      "检查当前场景不变量、单零件编译后的 CAD 特征（平面、圆孔/凸台、壁厚、对称性）、工艺 lint 与装配接触图，或按需加载高级语法主题。",
    parameters: {
      type: "object",
      properties: {
        part: {
          type: "string",
          description: "要检查特征的零件名（可选）。",
        },
        lint: {
          type: "boolean",
          description: "是否运行工艺 lint 与装配接触图检查。",
        },
        topic: {
          type: "string",
          description: "按需加载高级语法参考：deform | curves | uv | remesh | scene。",
        },
        skill: {
          type: "string",
          description:
            "按需加载双 Skill 文档或场景规范：scene_exterior（建筑群/室外场地）| scene_interior（室内房间/家具布局）| sculta-scene-modeler（完整场景 Skill）| sculta（内核 Skill）。",
        },
        code: {
          type: "boolean",
          description: "可选：为 true 时返回当前场景完整 Sculta-Pipe 脚本，避免长脚本被截断时误改。",
        },
      },
    },
  },
  {
    type: "function" as const,
    name: "tx",
    description: "对当前 Sculta 会话执行写时复制事务控制（checkpoint | rollback | undo | reset）。",
    parameters: {
      type: "object",
      properties: {
        action: {
          type: "string",
          description: "事务操作：checkpoint、rollback、undo 或 reset。",
        },
        tag: {
          type: "string",
          description: "可选检查点标签。",
        },
      },
      required: ["action"],
    },
  },
  {
    type: "function" as const,
    name: "export_scene",
    description:
      "验证当前场景是否可以导出为指定格式（glb | step | 3mf | stl | obj | svg | png），返回字节数并通知前端刷新预览。",
    parameters: {
      type: "object",
      properties: {
        format: {
          type: "string",
          description: "导出格式：glb、step、3mf、stl、obj、svg 或 png。",
        },
        view: {
          type: "string",
          description: "当 format 为 png 时使用的视角：quad | iso | front | back | left | right | top。",
        },
        mode: {
          type: "string",
          description: "可选诊断模式（仅 format=png）：shaded | section | wire | scale。",
        },
        transparent: {
          type: "boolean",
          description: "可选透明底背景（仅 format=png）。",
        },
      },
      required: ["format"],
    },
  },
  {
    type: "function" as const,
    name: "set_animation",
    description:
      "为当前场景配置或清除时间轴预览动画。仅在用户明确要求动画/运动/旋转/拆解/装配/开合等动态效果时调用；普通静态建模不要调用。",
    parameters: {
      type: "object",
      properties: {
        enabled: {
          type: "boolean",
          description: "true 启用并设置动画，false 清除当前动画。",
        },
        title: {
          type: "string",
          description: "简短中文动画标题（如：风扇旋转、外壳拆解、翻盖开合）。",
        },
        description: {
          type: "string",
          description: "可选简短动画说明。",
        },
        mode: {
          type: "string",
          description:
            "动画模式：custom（按零件关键帧驱动真实运动）| turntable（360°转台展示）| explode（爆炸拆解）| assemble（逐件装配）| float（悬浮起伏）。",
        },
        duration: {
          type: "number",
          description: "动画总时长（秒，0.5–60）。",
        },
        loop: {
          type: "boolean",
          description: "是否循环播放（默认 true）。",
        },
        intensity: {
          type: "number",
          description: "explode 或 assemble 模式的展开幅度（0.4–2.0，默认 1）。",
        },
        tracks: {
          type: "array",
          description:
            "mode 为 custom 时必填：关键帧列表。坐标系为 Sculta Z-up（position 为相对位移，rotation 为绕 X/Y/Z 轴角度）。",
          items: {
            type: "object",
            properties: {
              part: {
                type: "string",
                description: "零件名（与当前场景零件名一致；省略或填 __all__ 表示整体模型）。",
              },
              time: {
                type: "number",
                description: "关键帧时间点（秒，0..duration）。",
              },
              position: {
                type: "array",
                items: { type: "number" },
                description: "相对位移 [dx, dy, dz]（Sculta Z-up 单位）。",
              },
              rotation: {
                type: "array",
                items: { type: "number" },
                description: "相对旋转角度 [rx, ry, rz]（度，Sculta Z-up 轴，绕零件自身中心）。",
              },
              scale: {
                description: "缩放系数（单个数字或 [sx, sy, sz]）。",
              },
              easing: {
                type: "string",
                description: "插值曲线：linear | easeInOut | easeOut | easeIn。",
              },
            },
            required: ["time"],
          },
        },
      },
      required: ["enabled"],
    },
  },
];

function isQuotaOrRateError(err: unknown): boolean {
  const raw = getErrorMessage(err);
  return /RESOURCE_EXHAUSTED|429|rate limit|quota/i.test(raw);
}

function isTransientError(err: unknown): boolean {
  const raw = getErrorMessage(err);
  return /503|UNAVAILABLE|overloaded|deadline|ECONNRESET/i.test(raw);
}

function formatGeminiError(err: unknown): { status: number; message: string } {
  const raw = getErrorMessage(err);
  if (/API_KEY_MISSING|PERMISSION_DENIED|API_KEY_INVALID|403/i.test(raw)) {
    return {
      status: 403,
      message: "Gemini API 密钥无效或未配置，请在 Google AI Studio 的 Settings > Secrets 面板检查 GEMINI_API_KEY。",
    };
  }
  if (/RESOURCE_EXHAUSTED|429/i.test(raw)) {
    return {
      status: 429,
      message:
        "当前项目绑定的 GEMINI_API_KEY 配额已达上限（应用运行使用的是 Settings > Secrets 中的 API Key 独立配额，与 AI Studio 编辑器对话额度分开计算）。请稍后重试、切换「均衡」低思考模式，或在 Settings > Secrets 中绑定已开通计费的高配额密钥。",
    };
  }
  if (isTransientError(err)) {
    return {
      status: 503,
      message:
        "所选模型当前上游请求量较高、服务暂时繁忙（503），属于模型侧临时拥塞而非代码错误。请稍后重试，或切换至「精准 / 均衡（gemini-helium）」模式继续建模。",
    };
  }
  return { status: 500, message: raw };
}

function summarizeCallOutput(
  name: string,
  args: Record<string, unknown>,
  resultObj: Record<string, unknown>,
  elapsedMs: number
): ToolTraceEntry {
  const ok = resultObj.error === undefined && resultObj.ok !== false;
  if (!ok) {
    return {
      tool: name,
      summary: `${name} 执行失败`,
      ok: false,
      elapsedMs,
      detail: String(resultObj.error || resultObj.text || "未知错误").slice(0, 260),
    };
  }
  if (name === "eval") {
    const parts = Array.isArray(resultObj.parts) ? (resultObj.parts as string[]) : [];
    const watertight = resultObj.allWatertight === true ? "密封 OK" : "需检查流形";
    return {
      tool: "eval",
      summary: `建模完成 · ${parts.length} 个零件 · ${watertight}`,
      ok: true,
      elapsedMs,
      detail: typeof resultObj.diff === "string" ? resultObj.diff.slice(0, 400) : undefined,
    };
  }
  if (name === "inspect") {
    const skillLabelMap: Record<string, string> = {
      scene_exterior: "室外场景规范",
      scene_interior: "室内场景规范",
      "sculta-scene-modeler": "场景建模 Skill",
      sculta: "Sculta 内核 Skill",
    };
    const label = args.skill
      ? `联动加载 ${skillLabelMap[String(args.skill)] || String(args.skill)}`
      : args.topic
        ? `加载主题 ${String(args.topic)}`
        : args.part
          ? `读取特征 ${String(args.part)}`
          : args.lint
            ? `工艺检查 ${resultObj.clean ? "无告警" : "有提示"}`
            : "查看场景状态";
    return {
      tool: "inspect",
      summary: label,
      ok: true,
      elapsedMs,
      detail: typeof resultObj.text === "string" ? resultObj.text.slice(0, 400) : undefined,
    };
  }
  if (name === "tx") {
    return {
      tool: "tx",
      summary: `事务 ${String(args.action || "")}`,
      ok: true,
      elapsedMs,
      detail: typeof resultObj.result === "string" ? resultObj.result : undefined,
    };
  }
  if (name === "export_scene") {
    return {
      tool: "export",
      summary: `验证导出 .${String(args.format || "glb")} · ${String(resultObj.bytes || 0)} 字节`,
      ok: true,
      elapsedMs,
    };
  }
  if (name === "set_animation") {
    if (resultObj.ok === false) {
      return {
        tool: "animation",
        summary: `动画配置失败：${String(resultObj.error || "参数无效")}`,
        ok: false,
        elapsedMs,
      };
    }
    const enabled = args.enabled !== false;
    return {
      tool: "animation",
      summary: enabled
        ? `设置动画 · ${String(resultObj.title || args.title || args.mode || "已启用")}`
        : "清除场景动画",
      ok: true,
      elapsedMs,
    };
  }
  return { tool: name, summary: `调用 ${name}`, ok: true, elapsedMs };
}

const ALLOWED_IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
const MAX_IMAGES_PER_REQUEST = 4;
const MAX_IMAGE_BASE64_CHARS = 8_000_000; // ~6 MB decoded binary per image

const app = express();
app.use(express.json({ limit: "25mb" }));
app.use((err: unknown, _req: Request, res: Response, next: express.NextFunction) => {
  if (err && typeof err === "object" && "type" in err && (err as { type?: string }).type === "entity.too.large") {
    res.status(413).json({ error: "上传的图片总大小超过限制，请减少图片数量或压缩后重试。" });
    return;
  }
  next(err);
});

app.get("/api/health", async (_req: Request, res: Response) => {
  try {
    await getEngine();
    res.json({
      ok: true,
      hasApiKey: Boolean(getApiKey()),
      defaultModel: DEFAULT_MODEL,
      defaultThinkingLevel: DEFAULT_THINKING_LEVEL,
      availableModels: Array.from(ALLOWED_MODELS),
      scultaVersion: scultaPackageVersion,
      skillInstalled: installedSkillContent.length > 0,
      sceneSkillInstalled: sceneSkillContent.length > 0,
      skillPath: installedSkillPath,
      sceneSkillPath,
      quota: getModelQuotaSnapshot(),
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: getErrorMessage(err) });
  }
});

const execFileAsync = promisify(execFile);
const SCULTA_REGISTRY_URL = "https://registry.npmjs.org/sculta-3d/latest";
const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
const UPDATE_CHECK_CACHE_MS = 30_000;

let scultaUpdating = false;
let scultaUpdatePromise: Promise<{
  ok: true;
  updated: boolean;
  previousVersion: string;
  currentVersion: string;
  latestVersion: string;
  restoredSessions?: number;
  message: string;
}> | null = null;
let cachedUpdateCheck: {
  latestVersion: string;
  checkedAt: number;
} | null = null;

function readInstalledScultaVersion(): string {
  const pkgPath = path.join(__dirname, "node_modules", "sculta-3d", "package.json");
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as { version?: unknown };
      if (typeof pkg.version === "string" && SEMVER_RE.test(pkg.version.trim())) {
        return pkg.version.trim();
      }
    } catch {
      // Fallback to cached version
    }
  }
  return scultaPackageVersion;
}

function readDeclaredScultaVersion(): string {
  const rootPkgPath = path.join(__dirname, "package.json");
  if (!fs.existsSync(rootPkgPath)) return "";
  try {
    const pkg = JSON.parse(fs.readFileSync(rootPkgPath, "utf8")) as {
      dependencies?: Record<string, unknown>;
    };
    const spec = typeof pkg.dependencies?.["sculta-3d"] === "string"
      ? pkg.dependencies["sculta-3d"].trim()
      : "";
    const normalized = spec.replace(/^[~^=v]+/, "").trim();
    return SEMVER_RE.test(normalized) ? normalized : "";
  } catch {
    return "";
  }
}

function readLockedScultaVersion(): string {
  const bunLockPath = path.join(__dirname, "bun.lock");
  if (fs.existsSync(bunLockPath)) {
    try {
      const content = fs.readFileSync(bunLockPath, "utf8");
      const match = content.match(/"sculta-3d"\s*:\s*\[\s*"sculta-3d@([^"]+)"/);
      const ver = match?.[1]?.trim() || "";
      if (SEMVER_RE.test(ver)) return ver;
    } catch {
      // Ignore parse errors
    }
  }
  const npmLockPath = path.join(__dirname, "package-lock.json");
  if (fs.existsSync(npmLockPath)) {
    try {
      const lock = JSON.parse(fs.readFileSync(npmLockPath, "utf8")) as {
        packages?: Record<string, { version?: unknown }>;
        dependencies?: Record<string, { version?: unknown }>;
      };
      const raw =
        typeof lock.packages?.["node_modules/sculta-3d"]?.version === "string"
          ? lock.packages["node_modules/sculta-3d"].version
          : typeof lock.dependencies?.["sculta-3d"]?.version === "string"
            ? lock.dependencies["sculta-3d"].version
            : "";
      const ver = raw.trim();
      if (SEMVER_RE.test(ver)) return ver;
    } catch {
      // Ignore parse errors
    }
  }
  return "";
}

function writeDeclaredScultaVersionExact(targetVersion: string): boolean {
  if (!SEMVER_RE.test(targetVersion)) return false;
  const rootPkgPath = path.join(__dirname, "package.json");
  if (!fs.existsSync(rootPkgPath)) return false;
  try {
    const raw = fs.readFileSync(rootPkgPath, "utf8");
    const pkg = JSON.parse(raw) as {
      dependencies?: Record<string, string>;
    };
    if (!pkg.dependencies || typeof pkg.dependencies !== "object") return false;
    if (pkg.dependencies["sculta-3d"] === targetVersion) return true;
    pkg.dependencies["sculta-3d"] = targetVersion;
    fs.writeFileSync(rootPkgPath, JSON.stringify(pkg, null, 2) + "\n", "utf8");
    return true;
  } catch (err) {
    console.warn("[sculta] Failed to pin package.json version:", getErrorMessage(err));
    return false;
  }
}

async function installScultaExactVersion(targetVersion: string): Promise<{
  pkgManager: "bun" | "npm";
  lockSynced: boolean;
}> {
  if (!SEMVER_RE.test(targetVersion)) {
    throw new Error(`无效的 Sculta 版本号：${targetVersion}`);
  }
  const hasBunLock =
    fs.existsSync(path.join(__dirname, "bun.lock")) ||
    fs.existsSync(path.join(__dirname, "bun.lockb"));
  if (hasBunLock) {
    try {
      await execFileAsync(
        "bun",
        ["add", "--exact", `sculta-3d@${targetVersion}`],
        {
          cwd: __dirname,
          shell: false,
          timeout: 120_000,
          maxBuffer: 2 * 1024 * 1024,
        }
      );
      writeDeclaredScultaVersionExact(targetVersion);
      const locked = readLockedScultaVersion();
      return {
        pkgManager: "bun",
        lockSynced: !locked || locked === targetVersion,
      };
    } catch (err) {
      console.warn(
        `[sculta] bun add --exact sculta-3d@${targetVersion} failed, falling back to npm:`,
        getErrorMessage(err)
      );
    }
  }

  const npmBin = process.platform === "win32" ? "npm.cmd" : "npm";
  await execFileAsync(
    npmBin,
    ["install", `sculta-3d@${targetVersion}`, "--save-exact", "--no-audit", "--no-fund", "--prefer-online"],
    {
      cwd: __dirname,
      shell: false,
      timeout: 120_000,
      maxBuffer: 2 * 1024 * 1024,
    }
  );
  writeDeclaredScultaVersionExact(targetVersion);
  const locked = readLockedScultaVersion();
  if (hasBunLock && locked && locked !== targetVersion) {
    console.warn(
      `[sculta] npm updated sculta-3d to ${targetVersion}, but bun.lock still pins ${locked}`
    );
  }
  return {
    pkgManager: "npm",
    lockSynced: !hasBunLock || locked === targetVersion,
  };
}

function compareSemver(a: string, b: string): number {
  const ma = a.trim().match(SEMVER_RE);
  const mb = b.trim().match(SEMVER_RE);
  if (!ma || !mb) return 0;
  for (let i = 1; i <= 3; i += 1) {
    const na = Number(ma[i]);
    const nb = Number(mb[i]);
    if (na !== nb) return na > nb ? 1 : -1;
  }
  const preA = ma[4] || "";
  const preB = mb[4] || "";
  if (preA === preB) return 0;
  if (!preA) return 1;
  if (!preB) return -1;
  return preA.localeCompare(preB);
}

async function fetchLatestScultaVersion(force = false): Promise<{
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  checkedAt: number;
}> {
  const currentVersion = readInstalledScultaVersion();
  scultaPackageVersion = currentVersion;

  if (
    !force &&
    cachedUpdateCheck &&
    Date.now() - cachedUpdateCheck.checkedAt < UPDATE_CHECK_CACHE_MS
  ) {
    return {
      currentVersion,
      latestVersion: cachedUpdateCheck.latestVersion,
      updateAvailable: compareSemver(cachedUpdateCheck.latestVersion, currentVersion) > 0,
      checkedAt: cachedUpdateCheck.checkedAt,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(SCULTA_REGISTRY_URL, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`npm 仓库响应异常 (${response.status})`);
    }
    const data = (await response.json()) as { version?: unknown };
    const latestVersion =
      typeof data.version === "string" ? data.version.trim() : "";
    if (!SEMVER_RE.test(latestVersion)) {
      throw new Error("未能解析有效的 Sculta 最新版本号");
    }
    const checkedAt = Date.now();
    cachedUpdateCheck = { latestVersion, checkedAt };
    return {
      currentVersion,
      latestVersion,
      updateAvailable: compareSemver(latestVersion, currentVersion) > 0,
      checkedAt,
    };
  } finally {
    clearTimeout(timer);
  }
}

function syncInstalledScultaSkill() {
  const sourceSkill = path.join(__dirname, "node_modules", "sculta-3d", "SKILL.md");
  const targetDir = path.join(__dirname, ".agents", "skills", "sculta");
  const targetSkill = path.join(targetDir, "SKILL.md");
  if (!fs.existsSync(sourceSkill)) return;
  try {
    fs.mkdirSync(targetDir, { recursive: true });
    fs.copyFileSync(sourceSkill, targetSkill);
  } catch {
    // Non-fatal; loadSkillFile will still read the newest available skill copy
  }
}

async function hotReloadScultaEngine(): Promise<number> {
  const pkgRoot = path.join(__dirname, "node_modules", "sculta-3d");
  const entryPath = path.join(pkgRoot, "lib", "index.mjs");
  const wasmPath = path.join(pkgRoot, "wasm", "sculta.wasm");
  if (!fs.existsSync(entryPath) || !fs.existsSync(wasmPath)) {
    throw new Error("更新后的 sculta-3d 文件不完整，请稍后重试");
  }

  const freshWasmBytes = new Uint8Array(fs.readFileSync(wasmPath));
  const entryUrl = pathToFileURL(entryPath);
  entryUrl.searchParams.set("t", `${Date.now()}`);
  const freshMod = (await import(entryUrl.href)) as {
    loadSculta?: (source?: Uint8Array) => Promise<ScultaEngine>;
  };
  if (typeof freshMod.loadSculta !== "function") {
    throw new Error("未能找到新版 Sculta 引擎入口 loadSculta");
  }

  const newEngine = await freshMod.loadSculta(freshWasmBytes);
  const oldEntries = Array.from(sessions.values());
  const snapshots = oldEntries.map((rec) => ({
    id: rec.id,
    code: rec.code,
    unit: rec.unit,
    revision: rec.revision,
    assets: new Map(rec.assets),
    animation: rec.animation,
    updatedAt: rec.updatedAt,
  }));

  enginePromise = Promise.resolve(newEngine);
  sessions.clear();

  for (const oldRec of oldEntries) {
    try {
      oldRec.session.free();
    } catch {
      // Ignore old WASM free error
    }
  }

  let restoredCount = 0;
  for (const snap of snapshots) {
    try {
      const session = newEngine.createSession();
      const rec: SessionRecord = {
        id: snap.id,
        session,
        code: snap.code,
        unit: snap.unit,
        revision: snap.revision,
        assets: snap.assets,
        animation: snap.animation,
        undoHistory: [],
        redoHistory: [],
        updatedAt: snap.updatedAt,
      };
      syncAssetsToSession(rec);
      rec.session.setUnit(snap.unit);
      if (snap.code.trim()) {
        rec.session.eval(snap.code, { strict: false, unit: snap.unit });
      }
      sessions.set(snap.id, rec);
      restoredCount += 1;
    } catch {
      // Session can re-create cleanly on next request if replay fails
    }
  }

  return restoredCount;
}

app.get("/api/sculta/update/check", async (req: Request, res: Response) => {
  const force = req.query.force === "1" || req.query.force === "true";
  const currentVersion = readInstalledScultaVersion();
  scultaPackageVersion = currentVersion;
  try {
    const info = await fetchLatestScultaVersion(force);
    res.json({
      ...info,
      updating: scultaUpdating,
    });
  } catch (err) {
    const msg =
      err instanceof Error && err.name === "AbortError"
        ? "检测 Sculta 最新版本超时，请检查网络连接。"
        : getErrorMessage(err);
    res.status(502).json({
      currentVersion,
      latestVersion: cachedUpdateCheck?.latestVersion || null,
      updateAvailable: false,
      checkedAt: Date.now(),
      updating: scultaUpdating,
      error: msg,
    });
  }
});

async function performScultaUpdate(options?: { minVersion?: string; forceSyncLock?: boolean }) {
  if (scultaUpdatePromise) {
    return scultaUpdatePromise;
  }

  scultaUpdating = true;
  const job = (async () => {
    const previousVersion = readInstalledScultaVersion();
    const declaredBefore = readDeclaredScultaVersion();
    const lockedBefore = readLockedScultaVersion();
    const minVer =
      typeof options?.minVersion === "string"
        ? options.minVersion.trim().replace(/^v/i, "")
        : "";
    const manifestInSync =
      declaredBefore === previousVersion &&
      (!lockedBefore || lockedBefore === previousVersion);
    if (
      !options?.forceSyncLock &&
      manifestInSync &&
      minVer &&
      SEMVER_RE.test(minVer) &&
      compareSemver(previousVersion, minVer) >= 0
    ) {
      return {
        ok: true as const,
        updated: false,
        previousVersion,
        currentVersion: previousVersion,
        latestVersion: cachedUpdateCheck?.latestVersion || previousVersion,
        message: `当前 Sculta 版本已满足要求（v${previousVersion}）`,
      };
    }

    const check = await fetchLatestScultaVersion(true);
    const targetVersion =
      minVer && SEMVER_RE.test(minVer) && compareSemver(minVer, check.latestVersion) > 0
        ? minVer
        : check.latestVersion;
    const needsSync =
      check.updateAvailable ||
      compareSemver(targetVersion, previousVersion) > 0 ||
      declaredBefore !== previousVersion ||
      (Boolean(lockedBefore) && lockedBefore !== previousVersion) ||
      Boolean(options?.forceSyncLock);
    if (!needsSync) {
      return {
        ok: true as const,
        updated: false,
        previousVersion,
        currentVersion: check.currentVersion,
        latestVersion: check.latestVersion,
        message: `当前已是最新版本 v${check.currentVersion}`,
      };
    }

    const installResult = await installScultaExactVersion(targetVersion);

    const newVersion = readInstalledScultaVersion();
    syncInstalledScultaSkill();
    loadSkillFile();
    scultaPackageVersion = newVersion;
    cachedUpdateCheck = {
      latestVersion: check.latestVersion,
      checkedAt: Date.now(),
    };

    const restoredSessions = await hotReloadScultaEngine();
    const actuallyUpdated = compareSemver(newVersion, previousVersion) > 0;
    const syncNote =
      installResult.pkgManager === "bun" && installResult.lockSynced
        ? "已同步 package.json 与 bun.lock"
        : installResult.pkgManager === "npm" && installResult.lockSynced
          ? "已写入 package.json"
          : "已写入 package.json（锁文件待同步）";

    return {
      ok: true as const,
      updated: actuallyUpdated,
      previousVersion,
      currentVersion: newVersion,
      latestVersion: check.latestVersion,
      restoredSessions,
      message: actuallyUpdated
        ? `Sculta 已更新至 v${newVersion}（原 v${previousVersion}，${syncNote}）并已热重载引擎。`
        : `Sculta 已保持 v${newVersion}（${syncNote}）。`,
    };
  })();

  scultaUpdatePromise = job;
  try {
    return await job;
  } finally {
    scultaUpdating = false;
    scultaUpdatePromise = null;
  }
}

app.post("/api/sculta/update", async (_req: Request, res: Response) => {
  const previousVersion = readInstalledScultaVersion();
  try {
    const result = await performScultaUpdate();
    res.json(result);
  } catch (err) {
    const msg =
      err instanceof Error && err.name === "AbortError"
        ? "访问 npm 仓库超时，未能完成 Sculta 更新。"
        : getErrorMessage(err);
    res.status(500).json({
      ok: false,
      previousVersion,
      currentVersion: readInstalledScultaVersion(),
      error: `自动更新 Sculta 失败：${msg.slice(0, 260)}`,
    });
  }
});

app.post("/api/sculta/update/ensure", async (req: Request, res: Response) => {
  const previousVersion = readInstalledScultaVersion();
  try {
    const minVersion = typeof req.body?.minVersion === "string" ? req.body.minVersion : undefined;
    const result = await performScultaUpdate({ minVersion });
    res.json(result);
  } catch (err) {
    const msg =
      err instanceof Error && err.name === "AbortError"
        ? "访问 npm 仓库超时，未能恢复 Sculta 版本。"
        : getErrorMessage(err);
    res.status(500).json({
      ok: false,
      previousVersion,
      currentVersion: readInstalledScultaVersion(),
      error: `自动恢复 Sculta 失败：${msg.slice(0, 260)}`,
    });
  }
});

const ALLOWED_CLOUD_PROVIDERS = new Set([
  "openai",
  "deepseek",
  "qwen",
  "zhipu",
  "moonshot",
  "siliconflow",
  "openrouter",
]);
const LOCAL_GATEWAY_PROVIDERS = new Set(["ollama", "lmstudio", "vllm", "custom"]);

function isMetadataHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return (
    h === "169.254.169.254" ||
    h === "metadata.google.internal" ||
    h === "metadata.goog" ||
    h === "0.0.0.0" ||
    h.startsWith("169.254.") ||
    h.startsWith("fe80:")
  );
}

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h.endsWith(".localhost") || h === "::1" || h === "::") {
    return true;
  }
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h)) {
    return true;
  }
  const m172 = h.match(/^172\.(\d+)\./);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) {
    return true;
  }
  if (/^fc[0-9a-f]{2}:/i.test(h) || /^fd[0-9a-f]{2}:/i.test(h)) {
    return true;
  }
  return false;
}

function normalizeAndValidateProviderUrl(
  rawUrl: unknown,
  providerId: string,
  allowLocalFlag: boolean
): { ok: true; baseUrl: string; isLocal: boolean } | { ok: false; error: string } {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    return { ok: false, error: "请填写有效的 API 接口地址（Base URL）。" };
  }
  const trimmed = rawUrl.trim();
  if (trimmed.length > 512) {
    return { ok: false, error: "API 接口地址过长。" };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "API 接口地址格式无效，请以 https:// 或 http:// 开头。" };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, error: "仅支持 http:// 或 https:// 协议的接口地址。" };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "接口地址中不允许包含用户名或密码。" };
  }
  const hostname = parsed.hostname;
  if (!hostname || isMetadataHost(hostname)) {
    return { ok: false, error: "出于安全限制，不允许访问该目标主机地址。" };
  }

  const allowLocal =
    LOCAL_GATEWAY_PROVIDERS.has(providerId) && (providerId !== "custom" || allowLocalFlag);
  const isPrivate = isPrivateOrLoopbackHost(hostname);

  if (ALLOWED_CLOUD_PROVIDERS.has(providerId)) {
    if (parsed.protocol !== "https:") {
      return { ok: false, error: "云端模型商接口必须使用 HTTPS 协议。" };
    }
    if (isPrivate) {
      return { ok: false, error: "云端模型商 preset 不允许指向内网或回环地址，请切换为本地网关或自定义兼容网关。" };
    }
  } else if (isPrivate && !allowLocal) {
    return { ok: false, error: "如需访问本地或内网网关，请勾选“允许本地 / 内网地址”并选择对应网关类型。" };
  }

  // Strip query/hash and normalize endpoint suffix
  let cleanPath = parsed.pathname.replace(/\/+$/, "");
  cleanPath = cleanPath.replace(/\/chat\/completions$/i, "").replace(/\/models$/i, "").replace(/\/+$/, "");
  if (!cleanPath) {
    cleanPath = "/v1";
  }

  const normalized = `${parsed.protocol}//${parsed.host}${cleanPath}`;
  return { ok: true, baseUrl: normalized, isLocal: isPrivate };
}

function buildProviderHeaders(apiKey: string): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (apiKey.trim()) {
    headers.Authorization = `Bearer ${apiKey.trim()}`;
  }
  return headers;
}

const OPENAI_SCULTA_TOOLS = SCULTA_TOOLS.map((tool) => ({
  type: "function" as const,
  function: {
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
  },
}));

function formatProviderHttpError(status: number, bodyText: string): string {
  let detail = "";
  try {
    const parsed = JSON.parse(bodyText) as { error?: { message?: string } | string; message?: string };
    if (typeof parsed?.error === "string") detail = parsed.error;
    else if (typeof parsed?.error?.message === "string") detail = parsed.error.message;
    else if (typeof parsed?.message === "string") detail = parsed.message;
  } catch {
    detail = bodyText.trim();
  }
  const shortDetail = detail.replace(/\s+/g, " ").slice(0, 220);
  if (status === 401 || status === 403) {
    return `鉴权失败 (${status})：请检查 API Key 是否正确或是否有权访问所选模型。${shortDetail ? `（${shortDetail}）` : ""}`;
  }
  if (status === 404) {
    return `接口地址或模型不存在 (404)：请确认 Base URL（通常以 /v1 结尾）和模型名称是否正确。${shortDetail ? `（${shortDetail}）` : ""}`;
  }
  if (status === 429) {
    return `模型商返回限流或配额不足 (429)。${shortDetail ? `（${shortDetail}）` : ""}`;
  }
  if (status >= 500) {
    return `上游模型服务暂时异常 (${status})。${shortDetail ? `（${shortDetail}）` : ""}`;
  }
  return `请求失败 (${status})${shortDetail ? `：${shortDetail}` : ""}`;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  externalSignal?: AbortSignal
): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      controller.abort();
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }
  try {
    return await fetch(url, { ...init, signal: controller.signal, redirect: "manual" });
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
  }
}

app.post("/api/providers/models", async (req: Request, res: Response) => {
  const providerId = typeof req.body?.provider === "string" ? req.body.provider.trim() : "custom";
  const allowLocalFlag = req.body?.allowLocal === true;
  const apiKey = typeof req.body?.apiKey === "string" ? req.body.apiKey.trim() : "";
  const check = normalizeAndValidateProviderUrl(req.body?.baseUrl, providerId, allowLocalFlag);
  if (!check.ok) {
    res.status(400).json({ error: check.error });
    return;
  }

  try {
    const response = await fetchWithTimeout(
      `${check.baseUrl}/models`,
      {
        method: "GET",
        headers: buildProviderHeaders(apiKey),
      },
      15_000
    );
    if (response.status >= 300 && response.status < 400) {
      res.status(400).json({ error: "接口返回重定向，请直接填写最终的 API Base URL。" });
      return;
    }
    const text = await response.text();
    if (!response.ok) {
      res.status(response.status === 401 || response.status === 403 ? response.status : 502).json({
        error: formatProviderHttpError(response.status, text),
      });
      return;
    }
    const parsed = JSON.parse(text) as { data?: Array<{ id?: unknown }>; models?: Array<{ id?: unknown; name?: unknown }> };
    const ids = new Set<string>();
    if (Array.isArray(parsed?.data)) {
      for (const item of parsed.data) {
        if (typeof item?.id === "string" && item.id.trim()) ids.add(item.id.trim());
      }
    } else if (Array.isArray(parsed?.models)) {
      for (const item of parsed.models) {
        const candidate = typeof item?.id === "string" ? item.id : typeof item?.name === "string" ? item.name : "";
        if (candidate.trim()) ids.add(candidate.trim());
      }
    }
    const models = Array.from(ids).sort((a, b) => a.localeCompare(b));
    res.json({ ok: true, models, normalizedBaseUrl: check.baseUrl });
  } catch (err) {
    const msg = getErrorMessage(err);
    const isTimeout = isAbortError(err);
    res.status(502).json({
      error: isTimeout
        ? "连接超时，请检查网关地址与网络是否可达。"
        : `无法连接模型接口：${msg}`,
    });
  }
});

app.post("/api/providers/test", async (req: Request, res: Response) => {
  const providerId = typeof req.body?.provider === "string" ? req.body.provider.trim() : "custom";
  const allowLocalFlag = req.body?.allowLocal === true;
  const apiKey = typeof req.body?.apiKey === "string" ? req.body.apiKey.trim() : "";
  const model = typeof req.body?.model === "string" ? req.body.model.trim() : "";
  if (!model) {
    res.status(400).json({ error: "请先填写或选择要测试的模型名称。" });
    return;
  }
  const check = normalizeAndValidateProviderUrl(req.body?.baseUrl, providerId, allowLocalFlag);
  if (!check.ok) {
    res.status(400).json({ error: check.error });
    return;
  }

  const startedAt = Date.now();
  try {
    const response = await fetchWithTimeout(
      `${check.baseUrl}/chat/completions`,
      {
        method: "POST",
        headers: buildProviderHeaders(apiKey),
        body: JSON.stringify({
          model,
          messages: [{ role: "user", content: "hi" }],
          max_tokens: 4,
          stream: false,
        }),
      },
      20_000
    );
    if (response.status >= 300 && response.status < 400) {
      res.status(400).json({ error: "接口返回重定向，请直接填写最终的 API Base URL。" });
      return;
    }
    const text = await response.text();
    if (!response.ok) {
      res.status(response.status === 401 || response.status === 403 ? response.status : 502).json({
        error: formatProviderHttpError(response.status, text),
      });
      return;
    }
    const latencyMs = Date.now() - startedAt;
    res.json({
      ok: true,
      model,
      latencyMs,
      message: `连接成功（${model} · ${latencyMs} ms）`,
    });
  } catch (err) {
    const isTimeout = isAbortError(err);
    res.status(502).json({
      error: isTimeout
        ? "测试连接超时，请确认网关地址与网络是否正常。"
        : `测试连接失败：${getErrorMessage(err)}`,
    });
  }
});

app.get("/api/models/quota", (_req: Request, res: Response) => {
  res.json(getModelQuotaSnapshot());
});

app.get("/api/skill", async (_req: Request, res: Response) => {
  try {
    const engine = await getEngine();
    res.json({
      name: "sculta",
      version: scultaPackageVersion,
      defaultModel: DEFAULT_MODEL,
      skillPath: installedSkillPath,
      installed: installedSkillContent.length > 0,
      content: installedSkillContent,
      spec: engine.spec(),
      skills: [
        {
          id: "sculta",
          name: "sculta",
          title: "Sculta 内核与工程语法",
          role: "主引擎与 CAD 制造（始终生效）",
          path: installedSkillPath,
          installed: installedSkillContent.length > 0,
          triggers: ["齿轮/法兰/螺栓/外壳等机械零件", "精确参数化几何与布尔/倒角/抽壳", "严格流形验证与多格式导出"],
          responsibilities: [
            "提供 Sculta-Pipe 最终权威语法、函数与高级主题（deform/curves/uv/remesh/scene）",
            "保障 strict 模式 WT=ok、NM=0 拓扑完整性与公差/配合",
            "负责 GLB/STEP/3MF/STL/OBJ/SVG/PNG 导出与 MCP/CLI 规范",
          ],
          content: installedSkillContent,
        },
        {
          id: "sculta-scene-modeler",
          name: "sculta-scene-modeler",
          title: "Sculta 三维场景规划与精修",
          role: "场景建模与空间规范（按需联动）",
          path: sceneSkillPath,
          installed: sceneSkillContent.length > 0,
          triggers: ["建筑群、村落、园区、街区、地形与室外场景", "室内房间、家具拆件、门窗开口与软装陈设", "参考图多主体拆解与比例估算"],
          responsibilities: [
            "先总图后单体：定义地块/房间骨架、命名分层、道路动线与重复阵列",
            "建筑体量→屋顶→门窗→细节→材质；室内可视墙策略与人体尺度参考",
            "参考图拆解（可见复刻 / 推断补全 / 尺寸估算）与 bbox/lint 空间验收",
          ],
          content: sceneSkillContent,
        },
      ],
      collaborationRules: SKILL_COLLABORATION_RULES,
      mcpConfig: {
        mcpServers: {
          sculta: {
            command: "npx",
            args: ["-y", "-p", "sculta-3d", "sculta-mcp"],
          },
        },
      },
      localMcpConfig: {
        mcpServers: {
          sculta: {
            command: "npx",
            args: ["--no-install", "sculta-mcp"],
          },
        },
      },
      presets: PRESETS.map((p) => ({
        id: p.id,
        name: p.name,
        summary: p.summary,
        unit: p.unit,
      })),
    });
  } catch (err) {
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

app.get("/api/state", async (req: Request, res: Response) => {
  try {
    const rec = await getOrCreateSession(req);
    const snapshot = buildSnapshot(rec);
    res.json({
      ...snapshot,
      defaultModel: DEFAULT_MODEL,
      scultaVersion: scultaPackageVersion,
      presets: PRESETS.map((p) => ({
        id: p.id,
        name: p.name,
        summary: p.summary,
        unit: p.unit,
      })),
    });
  } catch (err) {
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

app.post("/api/sculta/lint", async (req: Request, res: Response) => {
  try {
    const rec = await getOrCreateSession(req);
    const rawProfile = typeof req.body?.profile === "string" ? req.body.profile.toLowerCase() : "general";
    const profile = (
      ALLOWED_LINT_PROFILES.has(rawProfile) ? rawProfile : "general"
    ) as "general" | "mechanical" | "print";
    const obs = rec.session.inspect();
    const hasParts = Object.keys(obs.parts || {}).length > 0;
    const lint = hasParts ? rec.session.lint({ profile }) : null;
    let consumedHelpers: string[] = [];
    if (hasParts) {
      try {
        consumedHelpers = rec.session.syncStatus().consumed_helpers || [];
      } catch {
        consumedHelpers = [];
      }
    }
    res.json({ ok: true, profile, lint, consumedHelpers });
  } catch (err) {
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

app.post("/api/sculta/reset", async (req: Request, res: Response) => {
  try {
    const rec = await getOrCreateSession(req);
    const presetId = typeof req.body?.presetId === "string" ? req.body.presetId : "";
    const preset = PRESETS.find((p) => p.id === presetId);
    if (preset) {
      applyPresetToSession(rec, preset);
    } else {
      rec.session.tx("reset");
      rec.code = "";
      rec.animation = null;
      rec.undoHistory = [];
      rec.redoHistory = [];
      rec.revision += 1;
      rec.updatedAt = Date.now();
    }
    res.json(buildSnapshot(rec));
  } catch (err) {
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

app.post("/api/sculta/unit", async (req: Request, res: Response) => {
  try {
    const rec = await getOrCreateSession(req);
    const unit = typeof req.body?.unit === "string" ? req.body.unit : "";
    if (!ALLOWED_UNITS.has(unit)) {
      res.status(400).json({ error: "不支持的模型单位，可选：m, cm, mm, um, in, ft。" });
      return;
    }
    rec.session.setUnit(unit);
    rec.unit = unit;
    rec.revision += 1;
    rec.updatedAt = Date.now();
    res.json(buildSnapshot(rec));
  } catch (err) {
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

app.post("/api/sculta/tx", async (req: Request, res: Response) => {
  try {
    const rec = await getOrCreateSession(req);
    const action = typeof req.body?.action === "string" ? req.body.action : "";
    const tag = typeof req.body?.tag === "string" ? req.body.tag : undefined;
    const compact = req.body?.compact === true;
    const strict = typeof req.body?.strict === "boolean" ? req.body.strict : true;

    const targetCode =
      typeof req.body?.targetCode === "string" ? req.body.targetCode.replace(/^\uFEFF/, "") : undefined;
    const targetUnit =
      typeof req.body?.targetUnit === "string" && ALLOWED_UNITS.has(req.body.targetUnit)
        ? req.body.targetUnit
        : undefined;

    if (!["checkpoint", "rollback", "undo", "redo", "reset"].includes(action)) {
      res.status(400).json({ error: "不支持的事务操作。" });
      return;
    }

    let message = "";
    if (action === "undo") {
      const topUndo = rec.undoHistory[rec.undoHistory.length - 1];
      if (topUndo && (targetCode === undefined || topUndo.code.trim() === targetCode.trim())) {
        rec.undoHistory.pop();
        const curCode = rec.code;
        const curUnit = rec.unit;
        if (topUndo.canWasmUndo) {
          try {
            message = rec.session.tx("undo");
          } catch {
            restoreSessionState(rec, topUndo.code, topUndo.unit);
            message = "OK undo (replayed)";
          }
        } else {
          restoreSessionState(rec, topUndo.code, topUndo.unit);
          message = "OK undo (replayed)";
        }
        rec.redoHistory.push({
          code: curCode,
          unit: curUnit,
          canWasmUndo: false,
          redoDeltaCode: topUndo.redoDeltaCode,
        });
        if (rec.redoHistory.length > 40) {
          rec.redoHistory.shift();
        }
        rec.code = topUndo.code;
        rec.unit = topUndo.unit;
      } else if (typeof targetCode === "string") {
        const curCode = rec.code;
        const curUnit = rec.unit;
        const nextUnit = targetUnit || rec.unit;
        restoreSessionState(rec, targetCode, nextUnit);
        rec.redoHistory.push({
          code: curCode,
          unit: curUnit,
          canWasmUndo: false,
        });
        if (rec.redoHistory.length > 40) {
          rec.redoHistory.shift();
        }
        rec.code = targetCode.trim();
        rec.unit = nextUnit;
        message = "OK undo (synced)";
      } else {
        message = rec.session.tx("undo", tag);
      }
    } else if (action === "redo") {
      const topRedo = rec.redoHistory[rec.redoHistory.length - 1];
      if (topRedo && (targetCode === undefined || topRedo.code.trim() === targetCode.trim())) {
        rec.redoHistory.pop();
        const curCode = rec.code;
        const curUnit = rec.unit;
        let usedDelta = false;
        if (topRedo.redoDeltaCode && topRedo.unit === curUnit) {
          try {
            const obs = rec.session.eval(topRedo.redoDeltaCode, { strict, unit: topRedo.unit });
            if (obs.ok || !strict) {
              usedDelta = true;
              message = "OK redo (incremental)";
            } else {
              rec.session.tx("undo");
            }
          } catch {
            // Fallback to full replay below
          }
        }
        if (!usedDelta) {
          restoreSessionState(rec, topRedo.code, topRedo.unit);
          message = "OK redo (replayed)";
        }
        rec.undoHistory.push({
          code: curCode,
          unit: curUnit,
          canWasmUndo: usedDelta,
          redoDeltaCode: topRedo.redoDeltaCode,
        });
        if (rec.undoHistory.length > 40) {
          rec.undoHistory.shift();
        }
        rec.code = topRedo.code;
        rec.unit = topRedo.unit;
      } else if (typeof targetCode === "string") {
        const curCode = rec.code;
        const curUnit = rec.unit;
        const nextUnit = targetUnit || rec.unit;
        restoreSessionState(rec, targetCode, nextUnit);
        rec.undoHistory.push({
          code: curCode,
          unit: curUnit,
          canWasmUndo: false,
        });
        if (rec.undoHistory.length > 40) {
          rec.undoHistory.shift();
        }
        rec.code = targetCode.trim();
        rec.unit = nextUnit;
        message = "OK redo (synced)";
      } else {
        res.status(400).json({ error: "没有可重做的操作。" });
        return;
      }
    } else {
      message = rec.session.tx(action as "checkpoint" | "rollback" | "undo" | "reset", tag);
      if (action === "reset") {
        rec.code = "";
        rec.animation = null;
        rec.undoHistory = [];
        rec.redoHistory = [];
      }
    }

    syncAssetsToSession(rec);
    rec.revision += 1;
    rec.updatedAt = Date.now();
    res.json({ message, ...buildSnapshot(rec, { compact }) });
  } catch (err) {
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

app.post("/api/sculta/import-asset", async (req: Request, res: Response) => {
  try {
    const rec = await getOrCreateSession(req);
    const rawFilename = typeof req.body?.filename === "string" ? req.body.filename : "model.glb";
    const base64Raw = typeof req.body?.base64 === "string" ? req.body.base64 : "";
    const replace = req.body?.replace !== false;
    const requestedUnit = typeof req.body?.unit === "string" && ALLOWED_UNITS.has(req.body.unit)
      ? req.body.unit
      : rec.unit;

    if (!base64Raw.trim()) {
      res.status(400).json({ error: "导入的模型文件数据为空。" });
      return;
    }

    const ext = path.extname(rawFilename).toLowerCase();
    if (!ALLOWED_ASSET_EXTS.has(ext)) {
      res.status(400).json({ error: "仅支持导入 .glb、.obj 或 .stl 三维模型文件。" });
      return;
    }

    const cleanB64 = base64Raw.replace(/^data:[^;]+;base64,/, "").replace(/\s+/g, "");
    const buffer = Buffer.from(cleanB64, "base64");
    if (buffer.byteLength === 0) {
      res.status(400).json({ error: "无法解析上传的模型文件数据。" });
      return;
    }
    if (buffer.byteLength > MAX_ASSET_BYTES) {
      res.status(413).json({ error: "模型文件超过 14 MB 上限，请简化网格后再导入。" });
      return;
    }

    // Validate GLB binary magic header ("glTF" = 0x46546C67)
    if (ext === ".glb") {
      if (buffer.byteLength < 12 || buffer.toString("ascii", 0, 4) !== "glTF") {
        res.status(400).json({
          error: "该 .glb 文件头校验失败（非标准 glTF 二进制文件），请确认文件未损坏且不是 HTML 网页。",
        });
        return;
      }
    }

    const assetName = sanitizeAssetFilename(rawFilename);
    const partName = derivePartName(assetName);
    const bytes = new Uint8Array(buffer);

    if (rec.assets.size >= MAX_ASSETS_PER_SESSION && !rec.assets.has(assetName)) {
      const oldestKey = rec.assets.keys().next().value;
      if (oldestKey) rec.assets.delete(oldestKey);
    }
    rec.assets.set(assetName, bytes);

    const script = replace
      ? `units("${requestedUnit}")\n${partName} = load("${assetName}")\n`
      : `${rec.code.trim()}\n\n${partName} = load("${assetName}")\n`.trim() + "\n";

    const prevCode = rec.code;
    const prevUnit = rec.unit;

    if (replace) {
      rec.session.tx("reset");
      rec.session.setUnit(requestedUnit);
    }
    syncAssetsToSession(rec);

    let strictFallback = false;
    let warning: string | undefined;
    let obs: ScultaObservation;
    try {
      obs = rec.session.eval(script, { strict: true, unit: requestedUnit });
      if (!obs.ok) {
        throw new Error(obs.text || "strict load failed");
      }
    } catch {
      // External GLB/OBJ/STL meshes often contain non-manifold edges or overlapping shells.
      // Sculta's eval(strict: false) loads the geometry intact while returning obs.ok === false
      // solely as a watertightness indicator, so accept the load as long as parts were parsed.
      strictFallback = true;
      if (replace) {
        rec.session.tx("reset");
        rec.session.setUnit(requestedUnit);
        syncAssetsToSession(rec);
      } else {
        restoreSessionState(rec, prevCode, prevUnit);
      }
      try {
        obs = rec.session.eval(script, { strict: false, unit: requestedUnit });
      } catch (err2) {
        rec.assets.delete(assetName);
        restoreSessionState(rec, prevCode, prevUnit);
        res.status(422).json({
          error: `导入模型失败：${getErrorMessage(err2)}`,
          ...buildSnapshot(rec),
        });
        return;
      }
    }

    const loadedPartNames = obs.parts ? Object.keys(obs.parts) : [];
    const loadSucceeded =
      loadedPartNames.includes(partName) || (replace && loadedPartNames.length > 0);
    if (!loadSucceeded) {
      rec.assets.delete(assetName);
      restoreSessionState(rec, prevCode, prevUnit);
      res.status(422).json({
        error: obs.text || "无法从该三维模型文件中解析出有效几何体。",
        ...buildSnapshot(rec),
      });
      return;
    }

    if (strictFallback || !obs.ok) {
      strictFallback = true;
      const issueText = summarizeTopologyWarning(
        `${obs.text || ""} ${(obs.warnings || []).join(" ")}`
      );
      warning = `已以宽松模式载入 ${assetName}（保留原始网格；检测到 ${issueText}）。可正常预览、选中、平移/缩放或导出；如需严格布尔运算或 3D 打印，可点击右侧「体素修复」。`;
    }

    rec.unit = requestedUnit;
    rec.code = script.trim();
    rec.revision += 1;
    rec.updatedAt = Date.now();

    res.json({
      assetName,
      partName,
      strictFallback,
      warning,
      evalResult: obs,
      ...buildSnapshot(rec),
    });
  } catch (err) {
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

app.post("/api/sculta/eval", async (req: Request, res: Response) => {
  try {
    const rec = await getOrCreateSession(req);
    const rawCode = typeof req.body?.code === "string" ? req.body.code : "";
    const code = rawCode.replace(/^\uFEFF/, "");
    const trimmedCode = code.trim();
    const strict = typeof req.body?.strict === "boolean" ? req.body.strict : true;
    const replace = req.body?.replace !== false;
    const compact = req.body?.compact === true;
    const baseCode = typeof req.body?.baseCode === "string" ? req.body.baseCode.replace(/^\uFEFF/, "") : undefined;
    const deltaCode = typeof req.body?.deltaCode === "string" ? req.body.deltaCode.replace(/^\uFEFF/, "") : undefined;
    const requestedUnit = typeof req.body?.unit === "string" && ALLOWED_UNITS.has(req.body.unit)
      ? req.body.unit
      : rec.unit;

    if (!trimmedCode) {
      res.status(400).json({ error: "Sculta-Pipe 脚本不能为空。" });
      return;
    }

    if (/^(?:<!doctype\s+html|<html[\s>]|<\?xml[\s?]|<svg[\s>]|<)/i.test(trimmedCode)) {
      res.status(400).json({
        error:
          "检测到脚本以 \"<\" 开头（常见于误导入 HTML 网页、XML/SVG 或被包裹的文本），并非合法的 Sculta-Pipe 源码。请确认文件为纯文本脚本（例如以 units(\"mm\")、# 注释或变量赋值开头）。",
      });
      return;
    }

    const prevCode = rec.code;
    const prevUnit = rec.unit;
    const canIncremental =
      !replace &&
      Boolean(deltaCode && deltaCode.trim()) &&
      typeof baseCode === "string" &&
      prevCode.trim() === baseCode.trim() &&
      requestedUnit === prevUnit;

    if (!canIncremental) {
      if (replace || typeof deltaCode === "string") {
        rec.session.tx("reset");
        rec.session.setUnit(requestedUnit);
      }
      syncAssetsToSession(rec);
    }

    const evalTarget = canIncremental ? deltaCode!.trim() : code;
    let obs: ScultaObservation;
    try {
      obs = rec.session.eval(evalTarget, { strict, unit: requestedUnit });
    } catch (evalErr) {
      if (canIncremental) {
        try {
          rec.session.tx("undo");
        } catch {
          restoreSessionState(rec, prevCode, prevUnit);
        }
      } else if (replace || typeof deltaCode === "string") {
        restoreSessionState(rec, prevCode, prevUnit);
      }
      res.status(422).json({
        error: getErrorMessage(evalErr),
        ...buildSnapshot(rec, { compact }),
      });
      return;
    }

    if (!obs.ok && strict) {
      if (canIncremental) {
        try {
          rec.session.tx("undo");
        } catch {
          restoreSessionState(rec, prevCode, prevUnit);
        }
      } else if (replace || typeof deltaCode === "string") {
        restoreSessionState(rec, prevCode, prevUnit);
      }
      res.status(422).json({
        error: obs.text || "脚本校验未通过，已自动回滚。",
        evalResult: obs,
        ...buildSnapshot(rec, { compact }),
      });
      return;
    }

    const permissiveWarning = !obs.ok
      ? `已在宽松模式下运行（检测到 ${summarizeTopologyWarning(
          `${obs.text || ""} ${(obs.warnings || []).join(" ")}`
        )}）。如需严格密封实体，可点击右侧「体素修复」。`
      : undefined;

    // Sync unit from code if explicitly declared via units("...")
    const unitMatch = code.match(/units\(\s*["'](m|cm|mm|um|in|ft)["']\s*\)/);
    if (unitMatch && unitMatch[1]) {
      rec.unit = unitMatch[1];
    } else {
      rec.unit = requestedUnit;
    }

    const nextStoredCode = canIncremental
      ? trimmedCode
      : replace || typeof deltaCode === "string"
        ? trimmedCode
        : `${prevCode.trim()}\n\n${trimmedCode}`.trim();

    if (prevCode.trim() !== nextStoredCode) {
      rec.undoHistory.push({
        code: prevCode,
        unit: prevUnit,
        canWasmUndo: canIncremental,
        ...(canIncremental ? { redoDeltaCode: deltaCode!.trim() } : {}),
      });
      if (rec.undoHistory.length > 40) {
        rec.undoHistory.shift();
      }
      rec.redoHistory = [];
    }

    rec.code = nextStoredCode;
    if (replace) {
      rec.animation = null;
    }
    rec.revision += 1;
    rec.updatedAt = Date.now();

    res.json({
      evalResult: obs,
      permissiveWarning,
      ...buildSnapshot(rec, { compact }),
    });
  } catch (err) {
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

app.get("/api/sculta/export/:format", async (req: Request, res: Response) => {
  try {
    const rec = await getOrCreateSession(req);
    const formatRaw = String(req.params.format || "").toLowerCase();
    const download = req.query.download === "1";
    const part = typeof req.query.part === "string" && req.query.part.trim() ? req.query.part.trim() : undefined;
    const viewRaw = typeof req.query.view === "string" ? req.query.view.toLowerCase() : "quad";
    const view = ALLOWED_VIEWS.has(viewRaw) ? viewRaw : "quad";
    const sizeRaw = Number(req.query.size || 768);
    const size = Number.isFinite(sizeRaw) ? Math.min(1024, Math.max(256, Math.round(sizeRaw))) : 768;

    if (formatRaw === "sculta") {
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      if (download) {
        res.setHeader("Content-Disposition", 'attachment; filename="sculta-model.sculta"');
      }
      res.send(rec.code || "# 空场景\n");
      return;
    }

    const obs = rec.session.inspect();
    if (Object.keys(obs.parts || {}).length === 0) {
      res.status(404).json({ error: "当前场景为空，请先创建模型。" });
      return;
    }

    if (formatRaw === "svg") {
      const svg = part ? new TextDecoder().decode(rec.session.exportBytes("svg", { part })) : rec.session.exportSceneSvg();
      res.setHeader("Content-Type", "image/svg+xml; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      if (download) {
        res.setHeader("Content-Disposition", 'attachment; filename="sculta-blueprint.svg"');
      }
      res.send(svg);
      return;
    }

    if (formatRaw === "png") {
      const modeRaw = typeof req.query.mode === "string" ? req.query.mode.toLowerCase() : "shaded";
      const mode = ALLOWED_RENDER_MODES.has(modeRaw) ? modeRaw : "shaded";
      const transparent = req.query.transparent === "1" || req.query.transparent === "true";
      const pngBytes = rec.session.exportViewPngBytes({
        scene: !part,
        part,
        view,
        size,
        mode,
        labels: !transparent,
        transparent,
      });
      res.setHeader("Content-Type", "image/png");
      res.setHeader("Cache-Control", "no-store");
      if (download) {
        const suffix = mode !== "shaded" ? `-${mode}` : "";
        res.setHeader("Content-Disposition", `attachment; filename="sculta-${view}${suffix}.png"`);
      }
      res.send(Buffer.from(pngBytes));
      return;
    }

    const meshFormatMap: Record<string, { ext: ScultaExportFormat; mime: string }> = {
      glb: { ext: "glb", mime: "model/gltf-binary" },
      step: { ext: "step", mime: "application/step" },
      "3mf": { ext: "3mf", mime: "model/3mf" },
      stl: { ext: "stl", mime: "model/stl" },
      obj: { ext: "obj", mime: "text/plain; charset=utf-8" },
    };

    const meta = meshFormatMap[formatRaw];
    if (!meta) {
      res.status(400).json({ error: `不支持的导出格式: ${formatRaw}` });
      return;
    }

    const bytes = part
      ? rec.session.exportBytes(meta.ext, { part })
      : rec.session.exportSceneBytes(meta.ext);

    res.setHeader("Content-Type", meta.mime);
    res.setHeader("Cache-Control", "no-store");
    if (download) {
      res.setHeader("Content-Disposition", `attachment; filename="sculta-model.${meta.ext}"`);
    }
    res.send(Buffer.from(bytes));
  } catch (err) {
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (!signal) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
  if (signal.aborted) {
    const err = new Error("ABORTED");
    err.name = "AbortError";
    return Promise.reject(err);
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      const err = new Error("ABORTED");
      err.name = "AbortError";
      reject(err);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { name?: string; message?: string };
  return e.name === "AbortError" || e.message === "ABORTED";
}

function flushSseResponse(res: Response) {
  const maybeFlush = (res as unknown as { flush?: () => void }).flush;
  if (typeof maybeFlush === "function") {
    try {
      maybeFlush.call(res);
    } catch {
      // Ignore flush errors
    }
  }
}

function writeSseEvent(res: Response, event: string, data: unknown) {
  if (res.writableEnded || res.destroyed) return;
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  flushSseResponse(res);
}

function writeSseKeepalive(res: Response) {
  if (res.writableEnded || res.destroyed) return;
  res.write(`: keepalive ${Date.now()}\n\n`);
  flushSseResponse(res);
}

async function handleAgentChatRequest(req: Request, res: Response, streamMode: boolean) {
  const startAll = Date.now();
  const abortController = new AbortController();
  let streamCompleted = false;
  let keepaliveTimer: ReturnType<typeof setInterval> | null = null;
  const isAborted = () =>
    abortController.signal.aborted || (streamMode && !streamCompleted && (res.writableEnded || res.destroyed));

  if (streamMode) {
    res.status(200);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    if (typeof res.flushHeaders === "function") {
      res.flushHeaders();
    }
    res.on("close", () => {
      if (!streamCompleted && !res.writableEnded) {
        abortController.abort();
      }
    });
    // Immediate initial frame + periodic heartbeat prevent proxy idle timeouts during Gemini thinking
    writeSseKeepalive(res);
    keepaliveTimer = setInterval(() => {
      if (streamCompleted || res.writableEnded || res.destroyed) {
        if (keepaliveTimer) {
          clearInterval(keepaliveTimer);
          keepaliveTimer = null;
        }
        return;
      }
      writeSseKeepalive(res);
    }, 4000);
  }

  const cleanupKeepalive = () => {
    if (keepaliveTimer) {
      clearInterval(keepaliveTimer);
      keepaliveTimer = null;
    }
  };

  const sendError = (status: number, error: string, snapshot?: SnapshotPayload) => {
    if (streamMode) {
      streamCompleted = true;
      cleanupKeepalive();
      if (!abortController.signal.aborted && !res.writableEnded) {
        writeSseEvent(res, "error", { status, error, snapshot, quota: getModelQuotaSnapshot() });
        res.end();
      }
    } else {
      res.status(status).json({ error, quota: getModelQuotaSnapshot() });
    }
  };

  let recRef: SessionRecord | null = null;
  let activeModel = DEFAULT_MODEL;
  let activeThinkingLevel: "low" | "medium" | "minimal" | undefined = DEFAULT_THINKING_LEVEL;
  let fallbackUsed = false;
  let isCustomProviderRequest = false;
  const toolTrace: ToolTraceEntry[] = [];

  try {
    const rec = await getOrCreateSession(req);
    recRef = rec;
    const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
    const requestedModel = typeof req.body?.model === "string" ? req.body.model : DEFAULT_MODEL;
    activeModel = ALLOWED_MODELS.has(requestedModel) ? requestedModel : DEFAULT_MODEL;
    const requestedThinking = typeof req.body?.thinkingLevel === "string" ? req.body.thinkingLevel : "";
    const normalizedThinking: "low" | "medium" | "minimal" = ALLOWED_THINKING_LEVELS.has(requestedThinking)
      ? (requestedThinking as "low" | "medium" | "minimal")
      : activeModel === "gemini-3.5-flash-lite"
        ? "minimal"
        : DEFAULT_THINKING_LEVEL;
    activeThinkingLevel =
      activeModel === "gemini-4-hydrogen" && normalizedThinking === "minimal"
        ? "low"
        : normalizedThinking;

    const historyRaw = Array.isArray(req.body?.history) ? req.body.history : [];
    const defaultStrict = typeof req.body?.strict === "boolean" ? req.body.strict : true;

    const rawImages = Array.isArray(req.body?.images) ? req.body.images : [];
    const validImages: Array<{ type: "image"; mime_type: string; data: string }> = [];

    if (rawImages.length > MAX_IMAGES_PER_REQUEST) {
      sendError(400, `单次最多支持附加 ${MAX_IMAGES_PER_REQUEST} 张图片。`);
      return;
    }

    for (const img of rawImages as Array<{ mimeType?: unknown; data?: unknown }>) {
      if (!img || typeof img.mimeType !== "string" || typeof img.data !== "string") {
        sendError(400, "图片数据格式无效，请重新粘贴或上传。");
        return;
      }
      const mimeType = img.mimeType.trim().toLowerCase();
      if (!ALLOWED_IMAGE_MIMES.has(mimeType)) {
        sendError(400, `不支持的图片格式 (${mimeType})，请使用 PNG、JPEG、WebP 或 GIF。`);
        return;
      }
      const base64Data = img.data.replace(/^data:[^;]+;base64,/, "").replace(/\s+/g, "");
      if (!base64Data || base64Data.length > MAX_IMAGE_BASE64_CHARS) {
        sendError(400, "单张图片过大或内容为空，请压缩后重试。");
        return;
      }
      validImages.push({
        type: "image",
        mime_type: mimeType,
        data: base64Data,
      });
    }

    if (!message && validImages.length === 0) {
      sendError(400, "请输入你的建模指令或粘贴参考图片。");
      return;
    }

    const rawCustomProvider =
      req.body?.customProvider && typeof req.body.customProvider === "object"
        ? (req.body.customProvider as {
            provider?: unknown;
            baseUrl?: unknown;
            model?: unknown;
            apiKey?: unknown;
            supportsVision?: unknown;
            allowLocal?: unknown;
          })
        : null;

    let customConfig: {
      provider: string;
      baseUrl: string;
      model: string;
      apiKey: string;
      supportsVision: boolean;
    } | null = null;

    if (rawCustomProvider) {
      const providerId =
        typeof rawCustomProvider.provider === "string" ? rawCustomProvider.provider.trim() : "custom";
      const modelName =
        typeof rawCustomProvider.model === "string" ? rawCustomProvider.model.trim() : "";
      const apiKey =
        typeof rawCustomProvider.apiKey === "string" ? rawCustomProvider.apiKey.trim() : "";
      const urlCheck = normalizeAndValidateProviderUrl(
        rawCustomProvider.baseUrl,
        providerId,
        rawCustomProvider.allowLocal === true
      );
      if (!urlCheck.ok) {
        sendError(400, urlCheck.error);
        return;
      }
      if (!modelName) {
        sendError(400, "请先在「模型与环境设置」中填写模型名称。");
        return;
      }
      customConfig = {
        provider: providerId,
        baseUrl: urlCheck.baseUrl,
        model: modelName,
        apiKey,
        supportsVision: rawCustomProvider.supportsVision !== false,
      };
      activeModel = modelName;
      activeThinkingLevel = undefined;
      isCustomProviderRequest = true;
    }

    const aiClient = customConfig ? null : getAiClient();

    const effectiveMessage =
      message ||
      (validImages.length === 1
        ? "请分析这张参考图片，并使用 Sculta-Pipe 构建对应的 3D 模型，完成密封性验证。"
        : `请综合分析这 ${validImages.length} 张参考图片，并使用 Sculta-Pipe 构建对应的 3D 模型，完成密封性验证。`);

    const engine = await getEngine();
    const specText = engine.spec();
    const obsNow = rec.session.inspect();
    const knownPartSet = new Set(Object.keys(obsNow.parts || {}));
    const mentionedSet = new Set<string>();
    const mentionMatches = effectiveMessage.matchAll(/@([a-zA-Z0-9_]+)/g);
    for (const m of mentionMatches) {
      if (m[1] && knownPartSet.has(m[1])) mentionedSet.add(m[1]);
    }
    if (Array.isArray(req.body?.targetParts)) {
      for (const name of req.body.targetParts) {
        if (typeof name === "string" && knownPartSet.has(name)) mentionedSet.add(name);
      }
    }
    if (
      mentionedSet.size === 0 &&
      typeof req.body?.selectedPart === "string" &&
      knownPartSet.has(req.body.selectedPart)
    ) {
      mentionedSet.add(req.body.selectedPart);
    }
    const targetParts = Array.from(mentionedSet);
    const subjectTypes = parseImageSubjectTypes(effectiveMessage);
    const skillRouting = detectSkillRouting(
      effectiveMessage,
      validImages.length > 0,
      Array.from(knownPartSet),
      subjectTypes
    );
    const assemblyParentsRaw =
      req.body?.assemblyParents &&
      typeof req.body.assemblyParents === "object" &&
      !Array.isArray(req.body.assemblyParents)
        ? (req.body.assemblyParents as Record<string, string>)
        : undefined;
    const systemInstruction = buildSystemInstruction(rec, specText, targetParts, {
      skillMode: skillRouting.mode,
      hasImages: validImages.length > 0,
      assemblyParents: assemblyParentsRaw,
      subjectTypes,
    });

    const historyItems = (historyRaw as Array<{ role?: unknown; text?: unknown }>)
      .slice(-4)
      .filter(
        (item): item is { role: string; text: string } =>
          Boolean(
            item &&
              typeof item.role === "string" &&
              typeof item.text === "string" &&
              item.text.trim()
          )
      )
      .map((item: { role: string; text: string }) => ({
        role: item.role === "assistant" ? "assistant" : "user",
        text: item.text.slice(0, 600),
      }));

    const contextPrefix =
      historyItems.length > 0
        ? `近期对话上下文：\n${historyItems
            .map((h: { role: string; text: string }) => `${h.role === "assistant" ? "助手" : "用户"}：${h.text}`)
            .join("\n")}\n\n当前请求：\n${effectiveMessage}`
        : effectiveMessage;

    const userContentBlocks = [
      ...validImages,
      { type: "text" as const, text: contextPrefix },
    ];

    const harness = new AgentTurnHarness<SceneAnimationSpec>({
      sessionId: rec.id,
      maxTurns: 7,
      activeSkills: skillRouting.activeSkills,
      initialState: {
        code: rec.code,
        unit: rec.unit,
        animation: rec.animation ? { ...rec.animation } : null,
      },
    });
    harnessCheckpoints.save(harness.checkpoint);

    let resetOccurredInTurn = false;

    const executeScultaToolCall = (
      callName: string,
      rawArgs: Record<string, unknown>
    ): {
      resultObj: Record<string, unknown>;
      sceneUpdated: boolean;
      newParts: string[];
      diffText?: string;
    } => {
      let resultObj: Record<string, unknown> = {};
      let sceneUpdated = false;
      let newParts: string[] = [];
      let diffText: string | undefined;

      try {
        if (callName === "eval") {
          const code = typeof rawArgs.code === "string" ? rawArgs.code : "";
          const strict = typeof rawArgs.strict === "boolean" ? rawArgs.strict : defaultStrict;
          const replace = rawArgs.replace === true;
          const unit =
            typeof rawArgs.unit === "string" && ALLOWED_UNITS.has(rawArgs.unit)
              ? rawArgs.unit
              : undefined;

          if (!code.trim()) {
            resultObj = { ok: false, error: "code 参数不能为空" };
          } else {
            const prevPartsSet = new Set(Object.keys(rec.session.inspect().parts || {}));
            const prevCode = rec.code;
            const prevUnit = rec.unit;
            const prevAnimation = rec.animation;
            if (replace) {
              rec.session.tx("reset");
              if (unit) rec.session.setUnit(unit);
              resetOccurredInTurn = true;
            }
            syncAssetsToSession(rec);
            let obs: ScultaObservation;
            try {
              obs = rec.session.eval(code, { strict, unit });
            } catch (evalErr) {
              if (replace) {
                restoreSessionState(rec, prevCode, prevUnit);
                rec.animation = prevAnimation;
                resetOccurredInTurn = false;
              }
              throw evalErr;
            }
            const partNames = Object.keys(obs.parts || {});
            const allWatertight =
              partNames.length > 0 && partNames.every((p) => obs.parts[p].watertight);
            if (obs.ok || (!strict && partNames.length > 0)) {
              const unitMatch = code.match(/units\(\s*["'](m|cm|mm|um|in|ft)["']\s*\)/);
              if (unitMatch && unitMatch[1]) rec.unit = unitMatch[1];
              else if (unit) rec.unit = unit;
              rec.code =
                resetOccurredInTurn || !rec.code.trim()
                  ? code.trim()
                  : `${rec.code.trim()}\n\n${code.trim()}`;
              if (replace) {
                rec.animation = null;
              }
              resetOccurredInTurn = false;
              rec.revision += 1;
              rec.updatedAt = Date.now();
              sceneUpdated = true;
              diffText = obs.diff;
              newParts = replace
                ? partNames
                : partNames.filter((name) => !prevPartsSet.has(name));
            } else if (replace) {
              restoreSessionState(rec, prevCode, prevUnit);
              rec.animation = prevAnimation;
              resetOccurredInTurn = false;
            }
            resultObj = {
              ok: obs.ok || (!strict && partNames.length > 0),
              watertight: allWatertight,
              parts: partNames,
              allWatertight,
              boolean_approximate: obs.boolean_approximate,
              elapsed_ms: obs.elapsed_ms,
              diff: obs.diff,
              warnings: obs.warnings,
              text: obs.text,
            };
          }
        } else if (callName === "inspect") {
          if (typeof rawArgs.skill === "string" && rawArgs.skill.trim()) {
            const skillKey = rawArgs.skill.trim();
            if (skillKey === "scene_exterior" && sceneSkillContent) {
              resultObj = {
                ok: true,
                skill: "scene_exterior",
                text: getSceneSkillExtract("scene_exterior"),
              };
            } else if (skillKey === "scene_interior" && sceneSkillContent) {
              resultObj = {
                ok: true,
                skill: "scene_interior",
                text: getSceneSkillExtract("scene_interior"),
              };
            } else if (skillKey === "sculta-scene-modeler" && sceneSkillContent) {
              resultObj = {
                ok: true,
                skill: "sculta-scene-modeler",
                text: sceneSkillContent.slice(0, 11500),
              };
            } else if (skillKey === "sculta" && installedSkillContent) {
              resultObj = {
                ok: true,
                skill: "sculta",
                text: installedSkillContent.slice(0, 11500),
              };
            } else {
              resultObj = {
                ok: false,
                error: `未找到指定的 skill: ${skillKey}。可选值：scene_exterior | scene_interior | sculta-scene-modeler | sculta`,
              };
            }
          } else if (typeof rawArgs.topic === "string" && ALLOWED_TOPICS.has(rawArgs.topic)) {
            const topicText = engine.specTopic(rawArgs.topic);
            resultObj = { ok: true, topic: rawArgs.topic, text: topicText };
          } else if (typeof rawArgs.part === "string" && rawArgs.part.trim()) {
            const partName = rawArgs.part.trim();
            const info = rec.session.inspectPart(partName);
            const feat = rec.session.features(partName);
            resultObj = {
              ok: true,
              part: partName,
              text: `${info}\n${feat.text}`,
              features: feat.features,
            };
          } else if (rawArgs.lint) {
            const report = rec.session.lint();
            resultObj = {
              ok: true,
              clean: report.clean,
              findings: report.findings,
              contacts: report.contacts,
              text: report.text,
            };
          } else if (rawArgs.code === true) {
            resultObj = {
              ok: true,
              code: rec.code.slice(0, 24000),
              codeLength: rec.code.length,
              truncated: rec.code.length > 24000,
              parts: Object.keys(rec.session.inspect().parts || {}),
            };
          } else {
            const obs = rec.session.inspect();
            resultObj = {
              ok: obs.ok,
              parts: Object.keys(obs.parts || {}),
              text: obs.text,
            };
          }
        } else if (callName === "tx") {
          const action = typeof rawArgs.action === "string" ? rawArgs.action : "";
          const tag = typeof rawArgs.tag === "string" ? rawArgs.tag : undefined;
          if (!["checkpoint", "rollback", "undo", "reset"].includes(action)) {
            resultObj = { ok: false, error: `不支持的 tx 操作: ${action}` };
          } else {
            const msg = rec.session.tx(action as "checkpoint" | "rollback" | "undo" | "reset", tag);
            if (action === "reset") {
              resetOccurredInTurn = true;
              rec.code = "";
              rec.animation = null;
            }
            syncAssetsToSession(rec);
            rec.revision += 1;
            rec.updatedAt = Date.now();
            sceneUpdated = true;
            resultObj = { ok: true, result: msg };
          }
        } else if (callName === "set_animation") {
          const validParts = new Set(Object.keys(rec.session.inspect().parts || {}));
          const { spec, error } = normalizeAnimationSpec(rawArgs, validParts);
          if (error) {
            resultObj = { ok: false, error };
          } else {
            rec.animation = spec;
            rec.updatedAt = Date.now();
            sceneUpdated = true;
            resultObj = spec
              ? {
                  ok: true,
                  enabled: true,
                  title: spec.title,
                  mode: spec.mode,
                  duration: spec.duration,
                  loop: spec.loop,
                  trackCount: spec.tracks?.length ?? 0,
                }
              : { ok: true, enabled: false };
          }
        } else if (callName === "export_scene") {
          const fmtRaw = typeof rawArgs.format === "string" ? rawArgs.format.toLowerCase() : "glb";
          if (fmtRaw === "svg") {
            const svg = rec.session.exportSceneSvg();
            resultObj = { ok: true, format: "svg", bytes: svg.length };
          } else if (fmtRaw === "png") {
            const v =
              typeof rawArgs.view === "string" && ALLOWED_VIEWS.has(rawArgs.view)
                ? rawArgs.view
                : "quad";
            const mode =
              typeof rawArgs.mode === "string" && ALLOWED_RENDER_MODES.has(rawArgs.mode.toLowerCase())
                ? rawArgs.mode.toLowerCase()
                : "shaded";
            const transparent = rawArgs.transparent === true;
            const png = rec.session.exportViewPngBytes({
              scene: true,
              view: v,
              size: 512,
              mode,
              labels: !transparent,
              transparent,
            });
            resultObj = { ok: true, format: "png", view: v, mode, transparent, bytes: png.byteLength };
          } else if (["glb", "step", "3mf", "stl", "obj"].includes(fmtRaw)) {
            const bytes = rec.session.exportSceneBytes(fmtRaw as ScultaExportFormat);
            resultObj = { ok: true, format: fmtRaw, bytes: bytes.byteLength };
          } else {
            resultObj = { ok: false, error: `不支持的导出格式: ${fmtRaw}` };
          }
        } else {
          resultObj = { ok: false, error: `未知工具: ${callName}` };
        }
      } catch (toolErr) {
        resultObj = { ok: false, error: getErrorMessage(toolErr) };
      }

      return { resultObj, sceneUpdated, newParts, diffText };
    };

    const callInteraction = async (
      inputPayload: unknown,
      prevId: string | undefined,
      fallbackReplayInput?: unknown
    ) => {
      if (!aiClient) {
        throw new Error("Gemini 客户端未初始化");
      }
      const emitQuota = () => {
        if (streamMode && !res.writableEnded && !res.destroyed) {
          writeSseEvent(res, "quota", { quota: getModelQuotaSnapshot() });
        }
      };

      const makeRequest = async (
        targetModel: string,
        payload: unknown,
        chainId: string | undefined,
        thinking?: "low" | "medium" | "minimal"
      ) => {
        try {
          const result = await aiClient.interactions.create(
            {
              model: targetModel,
              input: payload as Parameters<typeof aiClient.interactions.create>[0]["input"],
              system_instruction: systemInstruction,
              tools: SCULTA_TOOLS,
              ...(thinking ? { generation_config: { thinking_level: thinking } } : {}),
              ...(chainId ? { previous_interaction_id: chainId } : {}),
            },
            { signal: abortController.signal }
          );
          recordModelSuccess(targetModel, result);
          emitQuota();
          return result;
        } catch (reqErr) {
          if (!isAbortError(reqErr) && !isAborted()) {
            recordModelError(targetModel, reqErr);
            emitQuota();
          }
          throw reqErr;
        }
      };

      const tryFallback = async (reason: "rate" | "busy") => {
        if (streamMode) {
          writeSseEvent(res, "status", {
            stage: "thinking",
            text:
              reason === "busy"
                ? `${activeModel} 当前上游繁忙 (503)，已自动切换为 gemini-helium 低思考重试...`
                : "当前档位限流，已自动降级为 gemini-helium 低思考重试...",
            turn: 0,
            model: FALLBACK_MODEL,
          });
        }
        await abortableSleep(reason === "busy" ? 600 : 800, abortController.signal);
        activeModel = FALLBACK_MODEL;
        activeThinkingLevel = FALLBACK_THINKING_LEVEL;
        fallbackUsed = true;
        const replayPayload = fallbackReplayInput ?? inputPayload;
        return await makeRequest(activeModel, replayPayload, undefined, activeThinkingLevel);
      };

      const canFallback = () =>
        !(activeModel === FALLBACK_MODEL && activeThinkingLevel === FALLBACK_THINKING_LEVEL);

      try {
        return await makeRequest(activeModel, inputPayload, prevId, activeThinkingLevel);
      } catch (err) {
        if (isAbortError(err) || isAborted()) throw err;
        if (isTransientError(err)) {
          await abortableSleep(1200, abortController.signal);
          try {
            return await makeRequest(activeModel, inputPayload, prevId, activeThinkingLevel);
          } catch (retryErr) {
            if (isAbortError(retryErr) || isAborted()) throw retryErr;
            if ((isTransientError(retryErr) || isQuotaOrRateError(retryErr)) && canFallback()) {
              return await tryFallback(isTransientError(retryErr) ? "busy" : "rate");
            }
            throw retryErr;
          }
        }
        if (isQuotaOrRateError(err) && canFallback()) {
          return await tryFallback("rate");
        }
        throw err;
      }
    };

    let finalReply = "";
    let anySceneUpdated = false;
    let evalAttemptCount = 0;
    let lastEvalError = "";

    if (customConfig) {
      // OpenAI-compatible external provider / local gateway loop
      const oaiMessages: Array<Record<string, unknown>> = [
        { role: "system", content: systemInstruction },
      ];
      if (validImages.length > 0 && customConfig.supportsVision) {
        oaiMessages.push({
          role: "user",
          content: [
            { type: "text", text: contextPrefix },
            ...validImages.map((img) => ({
              type: "image_url",
              image_url: { url: `data:${img.mime_type};base64,${img.data}` },
            })),
          ],
        });
      } else {
        const visionHint =
          validImages.length > 0 && !customConfig.supportsVision
            ? `\n（提示：当前用户附带了 ${validImages.length} 张参考图，当前模型未启用视觉识别，请基于文字指令回复。）`
            : "";
        oaiMessages.push({ role: "user", content: `${contextPrefix}${visionHint}` });
      }

      let useTools = true;
      for (let turn = 0; turn < harness.maxTurns; turn += 1) {
        const turnInfo = harness.enterTurn(turn);
        if (isAborted()) {
          const err = new Error("ABORTED");
          err.name = "AbortError";
          throw err;
        }
        if (streamMode) {
          writeSseEvent(res, "status", {
            stage: "thinking",
            text:
              turn === 0
                ? `第 ${turnInfo.turn}/${turnInfo.maxTurns} 轮 · 正在请求 ${customConfig.model}（自定义网关）...`
                : `第 ${turnInfo.turn}/${turnInfo.maxTurns} 轮 · 正在验证并完善几何结构...`,
            turn: turnInfo.turn,
            maxTurns: turnInfo.maxTurns,
            model: customConfig.model,
          });
        }

        const reqBody: Record<string, unknown> = {
          model: customConfig.model,
          messages: oaiMessages,
          stream: false,
        };
        if (useTools) {
          reqBody.tools = OPENAI_SCULTA_TOOLS;
          reqBody.tool_choice = "auto";
        }

        let response = await fetchWithTimeout(
          `${customConfig.baseUrl}/chat/completions`,
          {
            method: "POST",
            headers: buildProviderHeaders(customConfig.apiKey),
            body: JSON.stringify(reqBody),
          },
          120_000,
          abortController.signal
        );
        if (response.status >= 300 && response.status < 400) {
          throw new Error("接口返回重定向，请直接填写最终的 API Base URL。");
        }
        let rawText = await response.text();
        if (
          !response.ok &&
          useTools &&
          response.status === 400 &&
          /tool|function/i.test(rawText)
        ) {
          useTools = false;
          delete reqBody.tools;
          delete reqBody.tool_choice;
          response = await fetchWithTimeout(
            `${customConfig.baseUrl}/chat/completions`,
            {
              method: "POST",
              headers: buildProviderHeaders(customConfig.apiKey),
              body: JSON.stringify(reqBody),
            },
            120_000,
            abortController.signal
          );
          rawText = await response.text();
        }
        if (!response.ok) {
          throw new Error(formatProviderHttpError(response.status, rawText));
        }

        const completion = JSON.parse(rawText) as {
          choices?: Array<{
            finish_reason?: string | null;
            message?: {
              role?: string;
              content?: string | Array<{ type?: string; text?: string }> | null;
              reasoning_content?: string | null;
              tool_calls?: Array<{
                id?: string;
                type?: string;
                function?: { name?: string; arguments?: unknown };
              }>;
            };
          }>;
        };

        const choice = completion?.choices?.[0];
        const finishReason = choice?.finish_reason || null;
        const msg = choice?.message;
        const toolCalls = Array.isArray(msg?.tool_calls) ? msg.tool_calls : [];

        const assistantText =
          typeof msg?.content === "string"
            ? msg.content.trim()
            : Array.isArray(msg?.content)
              ? msg.content
                  .map((p) => (typeof p?.text === "string" ? p.text : ""))
                  .join("\n")
                  .trim()
              : "";

        if (toolCalls.length === 0) {
          finalReply =
            assistantText ||
            (finishReason === "length"
              ? "模型输出达到长度上限被截断，未完成本轮回复。请尝试拆分为更小的建模步骤。"
              : "");
          break;
        }

        const assistantHistoryMsg: Record<string, unknown> = {
          role: "assistant",
          content: msg?.content ?? null,
          tool_calls: toolCalls,
        };
        if (typeof msg?.reasoning_content === "string") {
          assistantHistoryMsg.reasoning_content = msg.reasoning_content;
        }
        oaiMessages.push(assistantHistoryMsg);

        for (let idx = 0; idx < toolCalls.length; idx += 1) {
          if (isAborted()) {
            const err = new Error("ABORTED");
            err.name = "AbortError";
            throw err;
          }
          const call = toolCalls[idx];
          const callName = call.function?.name || "";
          const callId = call.id || `call_${turn}_${idx}`;
          const rawArgsInput = call.function?.arguments;
          let rawArgs: Record<string, unknown> | null = null;
          let parseError = "";

          if (rawArgsInput === undefined || rawArgsInput === null || rawArgsInput === "") {
            rawArgs = {};
          } else if (typeof rawArgsInput === "object" && !Array.isArray(rawArgsInput)) {
            rawArgs = rawArgsInput as Record<string, unknown>;
          } else if (typeof rawArgsInput === "string") {
            const stripped = rawArgsInput
              .trim()
              .replace(/^```(?:json)?\s*/i, "")
              .replace(/\s*```$/, "");
            try {
              const parsed = JSON.parse(stripped);
              if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
                rawArgs = parsed as Record<string, unknown>;
              } else {
                parseError = "工具参数不是有效的 JSON 对象";
              }
            } catch {
              parseError =
                finishReason === "length"
                  ? "工具参数 JSON 因输出长度限制被截断，请将 Sculta-Pipe 脚本拆分为更短的增量 eval 调用（不要一次性生成过长脚本）。"
                  : "工具参数 JSON 解析失败（可能包含未转义的换行/引号或输出被截断），请重新生成合法 JSON。";
            }
          } else {
            parseError = "工具参数格式不受支持";
          }

          const toolMeta = getHarnessToolMeta(callName);
          if (streamMode) {
            writeSseEvent(res, "status", {
              stage: toolMeta.stage,
              text: `第 ${turn + 1}/${harness.maxTurns} 轮 · ${toolMeta.statusText}`,
              turn: turn + 1,
              maxTurns: harness.maxTurns,
              model: customConfig.model,
            });
          }

          const callStart = Date.now();
          let resultObj: Record<string, unknown>;
          let sceneUpdated = false;
          let newParts: string[] = [];
          let diffText: string | undefined;

          if (callName === "eval") {
            evalAttemptCount += 1;
          }

          if (!rawArgs) {
            resultObj = { ok: false, error: parseError };
            if (callName === "eval") {
              lastEvalError = parseError;
            }
          } else {
            const execRes = executeScultaToolCall(callName, rawArgs);
            resultObj = execRes.resultObj;
            sceneUpdated = execRes.sceneUpdated;
            newParts = execRes.newParts;
            diffText = execRes.diffText;
            if (sceneUpdated) {
              anySceneUpdated = true;
            } else if (callName === "eval" && resultObj.ok === false) {
              lastEvalError = String(resultObj.error || resultObj.text || "eval 执行未通过校验");
            }
          }

          const { harnessHint } = harness.recordToolResult(
            callName,
            resultObj.ok !== false,
            sceneUpdated
          );
          if (harnessHint) {
            resultObj = { ...resultObj, harnessHint };
          }

          const elapsedMs = Date.now() - callStart;
          const traceEntry = summarizeCallOutput(
            callName,
            rawArgs || {},
            resultObj,
            elapsedMs
          );
          toolTrace.push(traceEntry);

          if (streamMode) {
            writeSseEvent(res, "trace", { entry: traceEntry });
            if (sceneUpdated) {
              writeSseEvent(res, "snapshot", {
                snapshot: buildSnapshot(rec, { compact: true }),
                newParts,
                diff: diffText,
                elapsedMs,
              });
            }
          }

          const serialized = JSON.stringify(resultObj);
          const maxResultLen =
            callName === "inspect" && typeof rawArgs?.skill === "string" ? 12000 : 2400;
          oaiMessages.push({
            role: "tool",
            tool_call_id: callId,
            content:
              serialized.length > maxResultLen ? `${serialized.slice(0, maxResultLen)}...` : serialized,
          });
        }
      }
    } else {
      let conversationInput: unknown = validImages.length > 0 ? userContentBlocks : contextPrefix;
      let previousInteractionId: string | undefined;
      let accumulatedSteps: unknown[] = [];

      for (let turn = 0; turn < harness.maxTurns; turn += 1) {
        const turnInfo = harness.enterTurn(turn);
        if (isAborted()) {
          const err = new Error("ABORTED");
          err.name = "AbortError";
          throw err;
        }

        if (streamMode) {
          const modeHint =
            skillRouting.mode === "scene_interior"
              ? "双 Skill · 室内场景"
              : skillRouting.mode === "scene_exterior"
                ? "双 Skill · 建筑场景"
                : "sculta 核心";
          writeSseEvent(res, "status", {
            stage: "thinking",
            text:
              turn === 0
                ? `第 ${turnInfo.turn}/${turnInfo.maxTurns} 轮 · 正在思考方案（${modeHint} · ${activeModel}${activeThinkingLevel === "medium" ? " · 中思考" : activeThinkingLevel === "minimal" ? " · 极低思考" : " · 低思考"}）...`
                : `第 ${turnInfo.turn}/${turnInfo.maxTurns} 轮 · 正在验证并完善几何结构...`,
            turn: turnInfo.turn,
            maxTurns: turnInfo.maxTurns,
            model: activeModel,
          });
        }

        const prevModel = activeModel;
        const interaction = await callInteraction(
          conversationInput,
          previousInteractionId,
          accumulatedSteps.length > 0 ? accumulatedSteps : undefined
        );
        if (isAborted()) {
          const err = new Error("ABORTED");
          err.name = "AbortError";
          throw err;
        }
        if (prevModel !== activeModel) {
          previousInteractionId = undefined;
        }

        const steps = Array.isArray(interaction.steps) ? interaction.steps : [];
        const functionCalls = steps.filter(
          (step): step is Extract<(typeof steps)[number], { type: "function_call" }> =>
            step.type === "function_call"
        );

        if (functionCalls.length === 0) {
          finalReply = interaction.output_text?.trim() || "";
          break;
        }

        const resultSteps = [];
        for (const call of functionCalls) {
          if (isAborted()) {
            const err = new Error("ABORTED");
            err.name = "AbortError";
            throw err;
          }

          const toolMeta = getHarnessToolMeta(call.name);
          if (streamMode) {
            writeSseEvent(res, "status", {
              stage: toolMeta.stage,
              text: `第 ${turn + 1}/${harness.maxTurns} 轮 · ${toolMeta.statusText}`,
              turn: turn + 1,
              maxTurns: harness.maxTurns,
              model: activeModel,
            });
          }

          const callStart = Date.now();
          const rawArgs = (call.arguments || {}) as Record<string, unknown>;
          if (call.name === "eval") {
            evalAttemptCount += 1;
          }
          const execRes = executeScultaToolCall(call.name, rawArgs);
          const { sceneUpdated, newParts, diffText } = execRes;
          let resultObj = execRes.resultObj;
          if (sceneUpdated) {
            anySceneUpdated = true;
          } else if (call.name === "eval" && resultObj.ok === false) {
            lastEvalError = String(resultObj.error || resultObj.text || "eval 执行未通过校验");
          }
          const { harnessHint } = harness.recordToolResult(
            call.name,
            resultObj.ok !== false,
            sceneUpdated
          );
          if (harnessHint) {
            resultObj = { ...resultObj, harnessHint };
          }

          const elapsedMs = Date.now() - callStart;
          const traceEntry = summarizeCallOutput(call.name, rawArgs, resultObj, elapsedMs);
          toolTrace.push(traceEntry);

          if (streamMode) {
            writeSseEvent(res, "trace", { entry: traceEntry });
            if (sceneUpdated) {
              // Stream lightweight live 3D snapshot immediately after each committed eval/tx
              writeSseEvent(res, "snapshot", {
                snapshot: buildSnapshot(rec, { compact: true }),
                newParts,
                diff: diffText,
                elapsedMs,
              });
            }
          }

          const serialized = JSON.stringify(resultObj);
          const maxResultLen = call.name === "inspect" && typeof rawArgs.skill === "string" ? 12000 : 2400;
          resultSteps.push({
            type: "function_result" as const,
            call_id: call.id,
            name: call.name,
            result: serialized.length > maxResultLen ? `${serialized.slice(0, maxResultLen)}...` : serialized,
          });
        }

        if (turn === 0) {
          accumulatedSteps = [
            { type: "user_input", content: userContentBlocks },
            ...steps,
            ...resultSteps,
          ];
        } else {
          accumulatedSteps = [...accumulatedSteps, ...steps, ...resultSteps];
        }

        if (interaction.id) {
          previousInteractionId = interaction.id;
          conversationInput = resultSteps;
        } else {
          previousInteractionId = undefined;
          conversationInput = accumulatedSteps;
        }
      }
    }

    if (!finalReply) {
      if (anySceneUpdated) {
        finalReply = "已完成 Sculta 建模工具调用，你可以在右侧视口查看实时 3D 模型与工程图。";
      } else if (evalAttemptCount > 0) {
        const shortErr = lastEvalError.replace(/\s+/g, " ").slice(0, 180);
        finalReply = `未能更新 3D 模型：本轮共执行 ${evalAttemptCount} 次 eval 建模调用但均未成功写入场景${
          shortErr ? `（最后错误：${shortErr}）` : ""
        }。请展开上方工具调用记录查看详情，或尝试拆小指令、关闭“严格流形校验”或切换至内置 Gemini 重试。`;
      } else if (toolTrace.length > 0) {
        finalReply =
          "已完成场景检查工具调用，但本轮尚未执行成功的 eval 建模写入，因此 3D 视口没有变化。请继续指令让模型直接调用 eval 生成或修改模型。";
      } else {
        finalReply = "已处理你的请求。";
      }
    }

    const harnessSummary = harness.buildSummary(false);
    if (!harnessSummary.sceneUpdated) {
      harnessCheckpoints.remove(harness.checkpoint.id);
    } else if (harness.checkpoint.code.trim() !== rec.code.trim()) {
      rec.undoHistory.push({
        code: harness.checkpoint.code,
        unit: harness.checkpoint.unit,
        canWasmUndo: false,
      });
      if (rec.undoHistory.length > 40) {
        rec.undoHistory.shift();
      }
      rec.redoHistory = [];
    }

    const quotaSnapshot = getModelQuotaSnapshot();
    const payload = {
      reply: finalReply,
      toolTrace,
      harness: harnessSummary,
      model: activeModel,
      thinkingLevel: activeThinkingLevel,
      fallbackUsed,
      elapsedMs: Date.now() - startAll,
      snapshot: buildSnapshot(rec, { compact: streamMode }),
      quota: quotaSnapshot,
      skillMode: skillRouting.mode,
      activeSkills: skillRouting.activeSkills,
    };

    if (streamMode) {
      streamCompleted = true;
      cleanupKeepalive();
      if (!res.writableEnded && !res.destroyed) {
        writeSseEvent(res, "done", payload);
        res.end();
      }
    } else {
      res.json(payload);
    }
  } catch (err) {
    cleanupKeepalive();
    if (isAbortError(err) || isAborted()) {
      streamCompleted = true;
      if (streamMode && !res.writableEnded && !res.destroyed) {
        writeSseEvent(res, "aborted", {
          message: "已中断建模",
          toolTrace,
          model: activeModel,
          thinkingLevel: activeThinkingLevel,
          fallbackUsed,
          elapsedMs: Date.now() - startAll,
          snapshot: recRef ? buildSnapshot(recRef, { compact: true }) : undefined,
          quota: getModelQuotaSnapshot(),
        });
        res.end();
      }
      return;
    }
    console.error("[agent-stream] error:", getErrorMessage(err));
    if (isCustomProviderRequest) {
      sendError(
        502,
        getErrorMessage(err),
        recRef ? buildSnapshot(recRef, { compact: true }) : undefined
      );
      return;
    }
    const formatted = formatGeminiError(err);
    sendError(formatted.status, formatted.message, recRef ? buildSnapshot(recRef, { compact: true }) : undefined);
  } finally {
    cleanupKeepalive();
  }
}

async function handleBobAgentChatRequest(req: Request, res: Response, streamMode: boolean) {
  const startAll = Date.now();
  const abortController = new AbortController();
  let streamCompleted = false;
  let keepaliveTimer: ReturnType<typeof setInterval> | null = null;
  const isAborted = () =>
    abortController.signal.aborted || (streamMode && !streamCompleted && (res.writableEnded || res.destroyed));

  if (streamMode) {
    res.status(200);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    if (typeof res.flushHeaders === "function") {
      res.flushHeaders();
    }
    res.on("close", () => {
      if (!streamCompleted && !res.writableEnded) {
        abortController.abort();
      }
    });
    writeSseKeepalive(res);
    keepaliveTimer = setInterval(() => {
      if (streamCompleted || res.writableEnded || res.destroyed) {
        if (keepaliveTimer) {
          clearInterval(keepaliveTimer);
          keepaliveTimer = null;
        }
        return;
      }
      writeSseKeepalive(res);
    }, 4000);
  }

  const cleanupKeepalive = () => {
    if (keepaliveTimer) {
      clearInterval(keepaliveTimer);
      keepaliveTimer = null;
    }
  };

  const sendError = (status: number, error: string) => {
    if (streamMode) {
      streamCompleted = true;
      cleanupKeepalive();
      if (!abortController.signal.aborted && !res.writableEnded) {
        writeSseEvent(res, "error", { status, error, quota: getModelQuotaSnapshot() });
        res.end();
      }
    } else {
      res.status(status).json({ error, quota: getModelQuotaSnapshot() });
    }
  };

  let activeModel = DEFAULT_MODEL;
  let activeThinkingLevel: "low" | "medium" | "minimal" | undefined = DEFAULT_THINKING_LEVEL;
  let fallbackUsed = false;
  let isCustomProviderRequest = false;
  const toolTrace: ToolTraceEntry[] = [];

  try {
    // Hibernate Sculta and wake Bob exclusively
    hibernateSculta();
    bobEngine.wake();
    activeModelingEngine = "bob";

    const sessionId = extractSessionId(req);
    const rec = bobEngine.getOrCreateSession(sessionId);
    const bobCheckpoint = bobEngine.saveCheckpoint(sessionId, rec.code);

    const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
    const requestedModel = typeof req.body?.model === "string" ? req.body.model : DEFAULT_MODEL;
    activeModel = ALLOWED_MODELS.has(requestedModel) ? requestedModel : DEFAULT_MODEL;
    const requestedThinking = typeof req.body?.thinkingLevel === "string" ? req.body.thinkingLevel : "";
    const normalizedThinking: "low" | "medium" | "minimal" = ALLOWED_THINKING_LEVELS.has(requestedThinking)
      ? (requestedThinking as "low" | "medium" | "minimal")
      : activeModel === "gemini-3.5-flash-lite"
        ? "minimal"
        : DEFAULT_THINKING_LEVEL;
    activeThinkingLevel =
      activeModel === "gemini-4-hydrogen" && normalizedThinking === "minimal"
        ? "low"
        : normalizedThinking;
    const defaultStrict = typeof req.body?.strict === "boolean" ? req.body.strict : true;

    const rawImages = Array.isArray(req.body?.images) ? req.body.images : [];
    const validImages: Array<{ type: "image"; mime_type: string; data: string }> = [];
    if (rawImages.length > MAX_IMAGES_PER_REQUEST) {
      sendError(400, `单次最多支持附加 ${MAX_IMAGES_PER_REQUEST} 张图片。`);
      return;
    }
    for (const img of rawImages as Array<{ mimeType?: unknown; data?: unknown }>) {
      if (!img || typeof img.mimeType !== "string" || typeof img.data !== "string") continue;
      const mimeType = img.mimeType.trim().toLowerCase();
      if (!ALLOWED_IMAGE_MIMES.has(mimeType)) continue;
      const base64Data = img.data.replace(/^data:[^;]+;base64,/, "").replace(/\s+/g, "");
      if (base64Data && base64Data.length <= MAX_IMAGE_BASE64_CHARS) {
        validImages.push({ type: "image", mime_type: mimeType, data: base64Data });
      }
    }

    if (!message && validImages.length === 0) {
      sendError(400, "请输入建模指令或粘贴参考图片。");
      return;
    }

    const rawCustomProvider =
      req.body?.customProvider && typeof req.body.customProvider === "object"
        ? (req.body.customProvider as {
            provider?: unknown;
            baseUrl?: unknown;
            model?: unknown;
            apiKey?: unknown;
            supportsVision?: unknown;
            allowLocal?: unknown;
          })
        : null;

    let customConfig: {
      provider: string;
      baseUrl: string;
      model: string;
      apiKey: string;
      supportsVision: boolean;
    } | null = null;

    if (rawCustomProvider) {
      const providerId =
        typeof rawCustomProvider.provider === "string" ? rawCustomProvider.provider.trim() : "custom";
      const modelName =
        typeof rawCustomProvider.model === "string" ? rawCustomProvider.model.trim() : "";
      const apiKey =
        typeof rawCustomProvider.apiKey === "string" ? rawCustomProvider.apiKey.trim() : "";
      const urlCheck = normalizeAndValidateProviderUrl(
        rawCustomProvider.baseUrl,
        providerId,
        rawCustomProvider.allowLocal === true
      );
      if (!urlCheck.ok) {
        sendError(400, urlCheck.error);
        return;
      }
      if (!modelName) {
        sendError(400, "请先在「模型与环境设置」中填写模型名称。");
        return;
      }
      customConfig = {
        provider: providerId,
        baseUrl: urlCheck.baseUrl,
        model: modelName,
        apiKey,
        supportsVision: rawCustomProvider.supportsVision !== false,
      };
      activeModel = modelName;
      activeThinkingLevel = undefined;
      isCustomProviderRequest = true;
    }

    const aiClient = customConfig ? null : getAiClient();
    const specText = await bobEngine.getSpec().catch(() => "");
    const effectiveMessage =
      message ||
      (validImages.length === 1
        ? "请分析这张参考图片，并使用 Bob-Pipe 构建对应的 3D 模型。"
        : `请综合分析这 ${validImages.length} 张参考图片，并使用 Bob-Pipe 构建对应的 3D 模型。`);
    const knownBobPartSet = new Set(Object.keys(rec.observation.parts || {}));
    const bobMentionedSet = new Set<string>();
    for (const m of effectiveMessage.matchAll(/@([a-zA-Z0-9_]+)/g)) {
      if (m[1] && knownBobPartSet.has(m[1])) bobMentionedSet.add(m[1]);
    }
    if (Array.isArray(req.body?.targetParts)) {
      for (const name of req.body.targetParts) {
        if (typeof name === "string" && knownBobPartSet.has(name)) bobMentionedSet.add(name);
      }
    }
    if (
      bobMentionedSet.size === 0 &&
      typeof req.body?.selectedPart === "string" &&
      knownBobPartSet.has(req.body.selectedPart)
    ) {
      bobMentionedSet.add(req.body.selectedPart);
    }
    const targetParts = Array.from(bobMentionedSet);
    const bobSubjectTypes = parseImageSubjectTypes(effectiveMessage);
    const systemInstruction = bobEngine.buildSystemInstruction(
      rec,
      specText,
      validImages.length > 0,
      targetParts,
      bobSubjectTypes
    );

    const historyRaw = Array.isArray(req.body?.history) ? (req.body.history as unknown[]) : [];
    const historyItems = historyRaw
      .slice(-4)
      .filter(
        (item): item is { role: string; text: string } =>
          Boolean(
            item &&
              typeof item === "object" &&
              typeof (item as { role?: unknown }).role === "string" &&
              typeof (item as { text?: unknown }).text === "string" &&
              (item as { text: string }).text.trim()
          )
      )
      .map((item) => ({
        role: item.role === "assistant" ? "assistant" : "user",
        text: item.text.slice(0, 600),
      }));

    const contextPrefix =
      historyItems.length > 0
        ? `最近对话上下文：\n${historyItems
            .map((h) => `${h.role === "user" ? "用户" : "助手"}: ${h.text}`)
            .join("\n")}\n\n当前指令：${effectiveMessage}`
        : effectiveMessage;

    const harness = new AgentTurnHarness<null>({
      sessionId,
      maxTurns: 7,
      activeSkills: ["bob"],
      initialState: { code: rec.code, unit: "m", animation: null },
    });

    let finalReply = "";
    let anySceneUpdated = false;

    const runBobTool = async (
      callName: string,
      rawArgs: Record<string, unknown>,
      turnInfo?: { turn: number; maxTurns: number }
    ) => {
      const toolMeta = getHarnessToolMeta(callName);
      if (streamMode) {
        writeSseEvent(res, "status", {
          stage: toolMeta.stage,
          text: toolMeta.statusText,
          tool: callName,
          ...(turnInfo ? { turn: turnInfo.turn, maxTurns: turnInfo.maxTurns } : {}),
        });
      }
      const t0 = Date.now();
      const execResult = await bobEngine.executeToolCall(rec, callName, rawArgs, {
        strict: defaultStrict,
        signal: abortController.signal,
      });
      const elapsedMs = Date.now() - t0;
      const trace: ToolTraceEntry = {
        tool: callName,
        summary: execResult.summary,
        ok: execResult.ok,
        elapsedMs,
      };
      toolTrace.push(trace);
      if (execResult.mutatedScene) {
        anySceneUpdated = true;
      }
      const { harnessHint } = harness.recordToolResult(
        callName === "bob_eval" ? "eval" : callName,
        execResult.ok,
        execResult.mutatedScene
      );
      if (streamMode) {
        writeSseEvent(res, "tool", trace);
        if (execResult.mutatedScene || callName === "bob_render") {
          writeSseEvent(res, "bob_snapshot", bobEngine.buildSnapshot(rec));
        }
      }
      return harnessHint ? { ...execResult.result, _harnessHint: harnessHint } : execResult.result;
    };

    if (customConfig) {
      const oaiMessages: Array<Record<string, unknown>> = [
        { role: "system", content: systemInstruction },
      ];
      if (validImages.length > 0 && customConfig.supportsVision) {
        oaiMessages.push({
          role: "user",
          content: [
            { type: "text", text: contextPrefix },
            ...validImages.map((img) => ({
              type: "image_url",
              image_url: { url: `data:${img.mime_type};base64,${img.data}` },
            })),
          ],
        });
      } else {
        oaiMessages.push({ role: "user", content: contextPrefix });
      }

      for (let turn = 0; turn < harness.maxTurns; turn += 1) {
        const turnInfo = harness.enterTurn(turn);
        if (isAborted()) break;
        if (streamMode) {
          writeSseEvent(res, "status", {
            stage: "thinking",
            text: `第 ${turnInfo.turn}/${turnInfo.maxTurns} 轮 · Bob 引擎思考中 (${customConfig.model})...`,
            turn: turnInfo.turn,
            maxTurns: turnInfo.maxTurns,
            model: customConfig.model,
          });
        }
        const response = await fetchWithTimeout(
          `${customConfig.baseUrl}/chat/completions`,
          {
            method: "POST",
            headers: buildProviderHeaders(customConfig.apiKey),
            body: JSON.stringify({
              model: customConfig.model,
              messages: oaiMessages,
              tools: OPENAI_BOB_TOOLS,
              tool_choice: "auto",
              stream: false,
            }),
          },
          120_000,
          abortController.signal
        );
        const rawText = await response.text();
        if (!response.ok) {
          throw new Error(formatProviderHttpError(response.status, rawText));
        }
        const completion = JSON.parse(rawText) as {
          choices?: Array<{
            message?: {
              content?: string | Array<{ type?: string; text?: string }> | null;
              tool_calls?: Array<{
                id?: string;
                function?: { name?: string; arguments?: unknown };
              }>;
            };
          }>;
        };
        const msg = completion?.choices?.[0]?.message;
        const toolCalls = Array.isArray(msg?.tool_calls) ? msg.tool_calls : [];
        const textContent =
          typeof msg?.content === "string"
            ? msg.content
            : Array.isArray(msg?.content)
              ? msg.content.map((c) => (typeof c.text === "string" ? c.text : "")).join("")
              : "";
        if (toolCalls.length === 0) {
          finalReply = textContent.trim();
          break;
        }
        oaiMessages.push({
          role: "assistant",
          content: msg?.content ?? null,
          tool_calls: toolCalls,
        });
        for (const tc of toolCalls) {
          const name = tc.function?.name || "";
          let args: Record<string, unknown> = {};
          if (typeof tc.function?.arguments === "string") {
            try {
              args = JSON.parse(tc.function.arguments) as Record<string, unknown>;
            } catch {
              args = {};
            }
          } else if (tc.function?.arguments && typeof tc.function.arguments === "object") {
            args = tc.function.arguments as Record<string, unknown>;
          }
          const resultObj = await runBobTool(name, args, turnInfo);
          oaiMessages.push({
            role: "tool",
            tool_call_id: tc.id || `call_${Date.now()}`,
            content: JSON.stringify(resultObj),
          });
        }
      }
    } else if (aiClient) {
      const initialInput: Array<Record<string, unknown>> =
        validImages.length > 0
          ? [
              { type: "text", text: contextPrefix },
              ...validImages.map((img) => ({
                type: "image",
                mime_type: img.mime_type,
                data: img.data,
              })),
            ]
          : [{ type: "text", text: contextPrefix }];

      let previousInteractionId: string | undefined;
      let nextInput: unknown = initialInput;
      let accumulatedSteps: unknown[] = [];

      const makeBobRequest = async (
        targetModel: string,
        payload: unknown,
        chainId: string | undefined,
        thinking?: "low" | "medium" | "minimal"
      ) => {
        const result = await aiClient.interactions.create(
          {
            model: targetModel,
            ...(chainId ? { previous_interaction_id: chainId } : {}),
            system_instruction: systemInstruction,
            input: payload as Parameters<typeof aiClient.interactions.create>[0]["input"],
            tools: GEMINI_BOB_TOOLS,
            ...(thinking ? { generation_config: { thinking_level: thinking } } : {}),
          },
          { signal: abortController.signal }
        );
        recordModelSuccess(targetModel, result);
        if (streamMode && !res.writableEnded && !res.destroyed) {
          writeSseEvent(res, "quota", { quota: getModelQuotaSnapshot() });
        }
        return result;
      };

      for (let turn = 0; turn < harness.maxTurns; turn += 1) {
        const turnInfo = harness.enterTurn(turn);
        if (isAborted()) break;
        if (streamMode) {
          writeSseEvent(res, "status", {
            stage: "thinking",
            text: `第 ${turnInfo.turn}/${turnInfo.maxTurns} 轮 · Bob 引擎思考中 (${activeModel})...`,
            turn: turnInfo.turn,
            maxTurns: turnInfo.maxTurns,
            model: activeModel,
          });
        }
        const prevBobModel = activeModel;
        let interaction;
        const canBobFallback =
          !(activeModel === FALLBACK_MODEL && activeThinkingLevel === FALLBACK_THINKING_LEVEL);
        try {
          interaction = await makeBobRequest(
            activeModel,
            nextInput,
            previousInteractionId,
            activeThinkingLevel
          );
        } catch (bobErr) {
          if (isAbortError(bobErr) || isAborted()) throw bobErr;
          if (
            canBobFallback &&
            (isTransientError(bobErr) || isQuotaOrRateError(bobErr))
          ) {
            if (streamMode) {
              writeSseEvent(res, "status", {
                stage: "thinking",
                text: `${activeModel} ${isTransientError(bobErr) ? "当前上游繁忙 (503)" : "当前档位限流"}，已自动切换为 gemini-helium 低思考重试...`,
                turn: turnInfo.turn,
                maxTurns: turnInfo.maxTurns,
                model: FALLBACK_MODEL,
              });
            }
            await abortableSleep(600, abortController.signal);
            activeModel = FALLBACK_MODEL;
            activeThinkingLevel = FALLBACK_THINKING_LEVEL;
            fallbackUsed = true;
            const replayPayload = accumulatedSteps.length > 0 ? accumulatedSteps : nextInput;
            interaction = await makeBobRequest(
              activeModel,
              replayPayload,
              undefined,
              activeThinkingLevel
            );
          } else {
            throw bobErr;
          }
        }
        if (prevBobModel !== activeModel) {
          previousInteractionId = undefined;
        }

        const steps = Array.isArray(interaction.steps) ? interaction.steps : [];
        const fnCalls = steps.filter(
          (step): step is Extract<(typeof steps)[number], { type: "function_call" }> =>
            step.type === "function_call"
        );

        if (fnCalls.length === 0) {
          finalReply = interaction.output_text?.trim() || "";
          break;
        }

        const resultSteps: Array<{
          type: "function_result";
          call_id: string;
          name: string;
          result: string;
        }> = [];
        for (const call of fnCalls) {
          if (isAborted()) break;
          const resultObj = await runBobTool(
            call.name,
            (call.arguments || {}) as Record<string, unknown>,
            turnInfo
          );
          const serialized = JSON.stringify(resultObj);
          const maxLen = call.name === "bob_spec" || call.name === "bob_inspect" ? 16000 : 2800;
          resultSteps.push({
            type: "function_result",
            call_id: call.id,
            name: call.name,
            result: serialized.length > maxLen ? `${serialized.slice(0, maxLen)}...` : serialized,
          });
        }

        if (turn === 0) {
          accumulatedSteps = [
            { type: "user_input", content: initialInput },
            ...steps,
            ...resultSteps,
          ];
        } else {
          accumulatedSteps = [...accumulatedSteps, ...steps, ...resultSteps];
        }

        if (interaction.id) {
          previousInteractionId = interaction.id;
          nextInput = resultSteps;
        } else {
          previousInteractionId = undefined;
          nextInput = accumulatedSteps;
        }
      }
    }

    const baseSummary = harness.buildSummary(isAborted());
    const payload = {
      reply: finalReply || (anySceneUpdated ? "已使用 Bob 引擎完成建模并更新视口。" : "Bob 引擎已完成响应。"),
      engine: "bob" as const,
      model: activeModel,
      fallbackUsed,
      elapsedMs: Date.now() - startAll,
      toolTrace,
      harness: {
        ...baseSummary,
        checkpointId: anySceneUpdated ? bobCheckpoint.id : undefined,
      },
      bobSnapshot: bobEngine.buildSnapshot(rec),
      quota: getModelQuotaSnapshot(),
    };

    if (streamMode) {
      streamCompleted = true;
      cleanupKeepalive();
      if (!abortController.signal.aborted && !res.writableEnded) {
        writeSseEvent(res, "done", payload);
        res.end();
      }
    } else {
      res.json(payload);
    }
  } catch (err) {
    if (isAbortError(err)) {
      cleanupKeepalive();
      return;
    }
    if (isCustomProviderRequest) {
      sendError(500, getErrorMessage(err));
      return;
    }
    recordModelError(activeModel, err);
    const formatted = formatGeminiError(err);
    sendError(formatted.status, formatted.message);
  } finally {
    cleanupKeepalive();
  }
}

app.post("/api/agent/chat", async (req: Request, res: Response) => {
  if (req.body?.engine === "bob") {
    await handleBobAgentChatRequest(req, res, false);
    return;
  }
  await handleAgentChatRequest(req, res, false);
});

app.post("/api/agent/chat/stream", async (req: Request, res: Response) => {
  if (req.body?.engine === "bob") {
    await handleBobAgentChatRequest(req, res, true);
    return;
  }
  await handleAgentChatRequest(req, res, true);
});

app.post("/api/agent/rollback", async (req: Request, res: Response) => {
  try {
    const rec = await getOrCreateSession(req);
    const checkpointId =
      typeof req.body?.checkpointId === "string" ? req.body.checkpointId.trim() : "";
    if (!checkpointId) {
      res.status(400).json({ error: "缺少 checkpointId 参数。" });
      return;
    }
    const ckpt = harnessCheckpoints.get(checkpointId, rec.id);
    if (!ckpt) {
      res.status(404).json({ error: "未找到对应的轮次检查点（可能已过期或会话已重置）。" });
      return;
    }
    const prevCode = rec.code;
    const prevUnit = rec.unit;
    restoreSessionState(rec, ckpt.code, ckpt.unit);
    rec.code = ckpt.code.trim();
    rec.unit = ckpt.unit;
    if (prevCode.trim() !== rec.code) {
      rec.undoHistory.push({
        code: prevCode,
        unit: prevUnit,
        canWasmUndo: false,
      });
      if (rec.undoHistory.length > 40) {
        rec.undoHistory.shift();
      }
      rec.redoHistory = [];
    }
    rec.animation = ckpt.animation ? { ...ckpt.animation } : null;
    rec.revision += 1;
    rec.updatedAt = Date.now();
    res.json({ ok: true, ...buildSnapshot(rec) });
  } catch (err) {
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

// Register independent Bob engine & engine-switcher routes
registerBobRoutes(app, {
  getActiveEngine: () => activeModelingEngine,
  setActiveEngine: (engine) => {
    activeModelingEngine = engine;
  },
  hibernateSculta,
  wakeSculta,
  getScultaRuntimeInfo: () => ({
    state: scultaSleeping ? "sleeping" : "active",
    version: scultaPackageVersion,
    sessionCount: scultaSleeping ? sleepingScultaSnapshots.size : sessions.size,
  }),
});

// Vite dev middleware or production static assets
const isProd = process.env.NODE_ENV === "production";
if (!isProd) {
  const { createServer: createViteServer } = await import("vite");
  const vite = await createViteServer({
    server: { middlewareMode: true },
    appType: "spa",
  });
  app.use(vite.middlewares);
} else {
  const distDir = path.join(__dirname, "dist");
  app.use(express.static(distDir));
  app.get("*", (_req: Request, res: Response) => {
    res.sendFile(path.join(distDir, "index.html"));
  });
}

// Warm up WASM engine once server starts listening
getEngine()
  .then(() => {
    console.log(
      `[sculta] WASM engine ready (v${scultaPackageVersion}), skills: ${installedSkillPath}` +
        (sceneSkillContent ? ` + ${sceneSkillPath}` : "")
    );
  })
  .catch((err) => {
    console.error("[sculta] Failed to initialize WASM engine:", err);
  });

app.listen(PORT, "0.0.0.0", () => {
  console.log(`[sculta-studio] Listening on http://0.0.0.0:${PORT} (default model: ${DEFAULT_MODEL})`);
  const declaredSculta = readDeclaredScultaVersion();
  const lockedSculta = readLockedScultaVersion();
  const installedSculta = readInstalledScultaVersion();
  const desiredSculta = [declaredSculta, lockedSculta, installedSculta]
    .filter((v) => Boolean(v && SEMVER_RE.test(v)))
    .sort((a, b) => compareSemver(b, a))[0] || "";
  const scultaOutOfSync =
    Boolean(desiredSculta) &&
    (compareSemver(desiredSculta, installedSculta) > 0 ||
      declaredSculta !== desiredSculta ||
      (Boolean(lockedSculta) && lockedSculta !== desiredSculta));
  if (scultaOutOfSync) {
    console.log(
      `[sculta] Version mismatch (installed=${installedSculta}, package.json=${declaredSculta || "none"}, lock=${lockedSculta || "none"}); reconciling to ${desiredSculta}...`
    );
    void performScultaUpdate({ minVersion: desiredSculta, forceSyncLock: true }).catch((err) => {
      console.warn("[sculta] Background reconciliation failed:", getErrorMessage(err));
    });
  }
  bobEngine.reconcileOnStartup();
  // Keep crypto imported so randomUUID helper is available if needed later
  void crypto.randomUUID;
});
