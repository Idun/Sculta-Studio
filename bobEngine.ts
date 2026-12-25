import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { Express, Request, Response } from "express";
import type {
  BobObservation,
  BobPresetSummary,
  BobSkillInfo,
  BobSnapshot,
  BobUpdateCheckResult,
  BobUpdateResult,
  EngineRuntimeState,
  EnginesStatus,
  ModelingEngine,
} from "./src/types.ts";
import {
  ALLOWED_BOB_VIEWS,
  renderBobBlueprintSvg,
  renderBobViewPng,
  type BobViewName,
} from "./bobViewRenderer.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const BOB_DIR = path.resolve(__dirname, "vendor", "bob");
const BOB_BIN_PATH = path.resolve(BOB_DIR, "bob-linux-x86_64");
const BOB_VERSION_FILE = path.resolve(BOB_DIR, "version.json");
const BOB_EXAMPLES_DIR = path.resolve(BOB_DIR, "examples");
const BOB_SKILL_DIR = path.resolve(__dirname, ".agents", "skills", "bob");
const BOB_SKILL_PATH = path.resolve(BOB_SKILL_DIR, "SKILL.md");
const BOB_SCENES_PATH = path.resolve(BOB_SKILL_DIR, "scenes.md");
const BOB_SPEC_PATH = path.resolve(BOB_SKILL_DIR, "spec.txt");
const BOB_SESSIONS_ROOT = path.resolve("/tmp", "bob-studio-sessions");

const BOB_GITHUB_API_LATEST = "https://api.github.com/repos/Bndrwe/bob/releases/latest";
const BOB_ALLOWED_DOWNLOAD_HOSTS = new Set([
  "github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
]);

const ALLOWED_SPEC_TOPICS = new Set([
  "materials",
  "scene",
  "anim",
  "rig",
  "sculta",
  "cli",
  "all",
]);

const ALLOWED_IMPORT_EXTS = new Set([".pipe", ".obj", ".stl"]);
const ALLOWED_CONVERT_INPUT_EXTS = new Set([
  ".glb",
  ".stl",
  ".obj",
  ".3mf",
  ".ply",
  ".off",
  ".step",
  ".dae",
]);
const ALLOWED_BOB_UNITS = new Set(["m", "cm", "mm", "um", "in", "ft"]);
const ALLOWED_EXPORT_FORMATS = new Set([
  "pipe",
  "glb",
  "stl",
  "obj",
  "3mf",
  "step",
  "usdz",
  "usda",
  "ply",
  "off",
  "amf",
  "dae",
  "x3d",
  "wrl",
  "png",
  "svg",
  "gif",
  "y4m",
]);

const BOB_EXPORT_MIME_MAP: Record<string, string> = {
  glb: "model/gltf-binary",
  stl: "model/stl",
  obj: "text/plain; charset=utf-8",
  "3mf": "model/3mf",
  step: "application/step",
  usdz: "model/vnd.usdz+zip",
  usda: "text/plain; charset=utf-8",
  ply: "application/octet-stream",
  off: "text/plain; charset=utf-8",
  amf: "application/xml; charset=utf-8",
  dae: "model/vnd.collada+xml",
  x3d: "model/x3d+xml",
  wrl: "model/vrml",
  svg: "image/svg+xml; charset=utf-8",
};

function sanitizeBobSetParams(raw: unknown): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  if (!raw) return out;
  const pushPair = (k: string, v: unknown) => {
    if (out.length >= 16) return;
    const key = k.trim();
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(key)) return;
    const val = String(v ?? "").trim();
    if (!val || val.length > 48 || !/^-?[a-zA-Z0-9_.,()+*/\s-]+$/.test(val)) return;
    out.push([key, val]);
  };
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === "string") {
        const eq = item.indexOf("=");
        if (eq > 0) pushPair(item.slice(0, eq), item.slice(eq + 1));
      } else if (Array.isArray(item) && item.length === 2) {
        pushPair(String(item[0]), item[1]);
      }
    }
  } else if (typeof raw === "object") {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      pushPair(k, v);
    }
  }
  return out;
}

const MAX_BOB_ASSET_BYTES = 14 * 1024 * 1024;
const MAX_BOB_ASSETS_PER_SESSION = 8;
const MAX_BOB_SESSIONS = 40;
const BOB_SESSION_TTL_MS = 1000 * 60 * 60 * 2;
const BOB_DEFAULT_TIMEOUT_MS = 45_000;
const BOB_RENDER_TIMEOUT_MS = 120_000;

export const BOB_PRESETS: BobPresetSummary[] = [
  {
    id: "teapot",
    name: "经典茶壶",
    nameEn: "Teapot",
    summary: "旋转曲面壶身与渐缩壶嘴的经典陶瓷茶壶",
    summaryEn: "Revolved ceramic teapot with tapered spout and curved handle",
    file: "teapot.pipe",
  },
  {
    id: "table_lamp",
    name: "极简台灯",
    nameEn: "Table Lamp",
    summary: "黄铜底座与灯罩组成的柔和光追台灯场景",
    summaryEn: "Warm path-traced desk lamp with brass base and diffuser shade",
    file: "table_lamp.pipe",
  },
  {
    id: "gear_train",
    name: "渐开线齿轮组",
    nameEn: "Gear Train",
    summary: "精确啮合的渐开线直齿轮机械传动示例",
    summaryEn: "Meshing involute spur gears demonstrating parametric tooth pitch",
    file: "gear_train.pipe",
  },
  {
    id: "animation",
    name: "关键帧动画场景",
    nameEn: "Animation Demo",
    summary: "支持导出带动画轨道 GLB 与 GIF 的 Bob-Pipe 动态示例",
    summaryEn: "Bob-Pipe motion scene exportable as animated GLB or looping GIF",
    file: "animation.pipe",
  },
];

export interface BobSessionRecord {
  id: string;
  code: string;
  revision: number;
  observation: BobObservation;
  assets: Map<string, Buffer>;
  renderRevision: number;
  renderQuality: "preview" | "high" | null;
  glbReady: boolean;
  renderReady: boolean;
  needsReEval: boolean;
  updatedAt: number;
}

export interface BobCheckpointSnapshot {
  id: string;
  sessionId: string;
  code: string;
  createdAt: number;
}

function emptyBobObservation(): BobObservation {
  return {
    ok: true,
    elapsed_ms: 0,
    parts: {},
    warnings: [],
    log: [],
  };
}

function sanitizeSessionId(raw: string): string {
  const trimmed = raw.trim();
  if (/^[a-zA-Z0-9_-]{8,64}$/.test(trimmed)) {
    return trimmed;
  }
  return "default-studio-session";
}

function extractSessionId(req: Request): string {
  const raw =
    req.header("x-sculta-session") ||
    (typeof req.query.session === "string" ? req.query.session : "");
  return sanitizeSessionId(raw);
}

function sanitizeFilename(rawName: string): string {
  const base = path.basename(rawName.trim()).replace(/[^a-zA-Z0-9._-]/g, "_");
  return base.slice(0, 80) || "asset.obj";
}

function ensureInsideDir(baseDir: string, targetPath: string): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  if (
    resolvedTarget !== resolvedBase &&
    !resolvedTarget.startsWith(resolvedBase + path.sep)
  ) {
    throw new Error("文件路径越界，已拒绝访问。");
  }
  return resolvedTarget;
}

const SEMVER_RE = /^v?(\d+)\.(\d+)(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/i;

function compareSemver(a: string, b: string): number {
  const ma = a.trim().match(SEMVER_RE);
  const mb = b.trim().match(SEMVER_RE);
  if (!ma || !mb) {
    const pa = a.replace(/^v/i, "").split(".").map((n) => Number.parseInt(n, 10) || 0);
    const pb = b.replace(/^v/i, "").split(".").map((n) => Number.parseInt(n, 10) || 0);
    const len = Math.max(pa.length, pb.length);
    for (let i = 0; i < len; i += 1) {
      const da = pa[i] ?? 0;
      const db = pb[i] ?? 0;
      if (da > db) return 1;
      if (da < db) return -1;
    }
    return 0;
  }
  for (let i = 1; i <= 3; i += 1) {
    const na = Number(ma[i] ?? 0);
    const nb = Number(mb[i] ?? 0);
    if (na !== nb) return na > nb ? 1 : -1;
  }
  const preA = ma[4] || "";
  const preB = mb[4] || "";
  if (preA === preB) return 0;
  if (!preA) return 1;
  if (!preB) return -1;
  return preA.localeCompare(preB);
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function validateAllowedReleaseUrl(urlStr: string): URL {
  const parsed = new URL(urlStr);
  if (parsed.protocol !== "https:") {
    throw new Error("仅允许通过 HTTPS 下载 Bob 更新包。");
  }
  if (!BOB_ALLOWED_DOWNLOAD_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(`未授权的下载域名：${parsed.hostname}`);
  }
  return parsed;
}

class BobEngineManager {
  private sleeping = true;
  private sessions = new Map<string, BobSessionRecord>();
  private checkpoints = new Map<string, BobCheckpointSnapshot>();
  private activeControllers = new Set<AbortController>();
  private cachedSpec = "";
  private cachedSpecFile = "";
  private cachedSkill = "";
  private cachedScenes = "";
  private installedVersion = "";
  private updating = false;
  private updatePromise: Promise<BobUpdateResult> | null = null;
  private ensurePromise: Promise<boolean> | null = null;
  private cachedUpdateCheck: { ts: number; data: BobUpdateCheckResult } | null = null;
  private reconcileStarted = false;

  constructor() {
    this.ensureExecutableBit();
    this.installedVersion = this.readInstalledVersion();
    this.loadSkillFiles();
  }

  isInstalled(): boolean {
    try {
      return fs.existsSync(BOB_BIN_PATH) && fs.statSync(BOB_BIN_PATH).isFile();
    } catch {
      return false;
    }
  }

  isSleeping(): boolean {
    return this.sleeping;
  }

  getState(): EngineRuntimeState {
    return this.sleeping ? "sleeping" : "active";
  }

  getVersion(): string {
    return this.installedVersion || this.readInstalledVersion();
  }

  getSessionCount(): number {
    return this.sessions.size;
  }

  getActiveProcessCount(): number {
    return this.activeControllers.size;
  }

  private readManifestVersion(): string {
    try {
      if (fs.existsSync(BOB_VERSION_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(BOB_VERSION_FILE, "utf8")) as {
          version?: unknown;
        };
        if (typeof parsed.version === "string" && parsed.version.trim()) {
          return parsed.version.trim().replace(/^v/i, "");
        }
      }
    } catch {
      // Ignore malformed manifest
    }
    return "";
  }

  private writeVersionManifest(version: string): void {
    const clean = version.trim().replace(/^v/i, "");
    if (!clean || !SEMVER_RE.test(clean)) return;
    try {
      fs.mkdirSync(BOB_DIR, { recursive: true });
      fs.writeFileSync(
        BOB_VERSION_FILE,
        JSON.stringify(
          {
            version: clean,
            source: "https://github.com/Bndrwe/bob",
            installedAt: new Date().toISOString(),
          },
          null,
          2
        ) + "\n",
        "utf8"
      );
    } catch {
      // Non-fatal on read-only filesystem
    }
  }

  private probeBinaryVersion(binPath: string = BOB_BIN_PATH): string {
    try {
      if (!fs.existsSync(binPath)) return "";
      if (binPath === BOB_BIN_PATH) {
        this.ensureExecutableBit();
      }
      const out = execFileSync(binPath, ["--version"], {
        timeout: 3_000,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
      const match = String(out || "").match(/bob\s+v?(\d+\.\d+(?:\.\d+)?(?:-[0-9A-Za-z.-]+)?)/i);
      return match?.[1]?.trim() || "";
    } catch {
      return "";
    }
  }

  private readInstalledVersion(): string {
    const probed = this.probeBinaryVersion();
    const manifestVer = this.readManifestVersion();
    if (probed) {
      // Never downgrade version.json when the disk binary is older than the recorded target.
      // Leaving the newer manifest intact lets startup reconciliation restore the binary.
      if (!manifestVer || compareSemver(probed, manifestVer) > 0) {
        this.writeVersionManifest(probed);
      }
      return probed;
    }
    if (manifestVer) return manifestVer;
    return this.isInstalled() ? "1.1.1" : "";
  }

  reconcileOnStartup(): void {
    if (this.reconcileStarted) return;
    this.reconcileStarted = true;
    if (process.platform !== "linux" || process.arch !== "x64") return;
    this.ensureExecutableBit();
    const probed = this.probeBinaryVersion();
    const manifestVer = this.readManifestVersion();
    if (!probed || (manifestVer && compareSemver(manifestVer, probed) > 0)) {
      const targetHint = manifestVer || undefined;
      console.log(
        `[bob] Binary version mismatch (disk=${probed || "missing"}, manifest=${manifestVer || "none"}); reconciling in background...`
      );
      void this.ensureMinVersion(targetHint)
        .then((res) => {
          console.log(`[bob] Startup reconciliation finished: v${res.currentVersion} (updated=${res.updated})`);
        })
        .catch((err) => {
          console.warn("[bob] Background reconciliation failed:", err instanceof Error ? err.message : err);
        });
    } else if (probed && (!manifestVer || compareSemver(probed, manifestVer) > 0)) {
      this.writeVersionManifest(probed);
    }
  }

  private loadSkillFiles() {
    try {
      this.cachedSkill = fs.existsSync(BOB_SKILL_PATH)
        ? fs.readFileSync(BOB_SKILL_PATH, "utf8")
        : "";
    } catch {
      this.cachedSkill = "";
    }
    try {
      this.cachedScenes = fs.existsSync(BOB_SCENES_PATH)
        ? fs.readFileSync(BOB_SCENES_PATH, "utf8")
        : "";
    } catch {
      this.cachedScenes = "";
    }
    try {
      this.cachedSpecFile = fs.existsSync(BOB_SPEC_PATH)
        ? fs.readFileSync(BOB_SPEC_PATH, "utf8")
        : "";
    } catch {
      this.cachedSpecFile = "";
    }
  }

  private getBundledSpecSection(topic?: string): string {
    if (!this.cachedSpecFile) {
      this.loadSkillFiles();
    }
    const raw = this.cachedSpecFile.trim();
    if (!raw) return "";
    const normalized = typeof topic === "string" ? topic.trim().toLowerCase() : "";
    if (normalized === "all") {
      return raw;
    }
    const chunks = raw.split(/\n@(?=[a-z]+)/);
    if (!normalized) {
      return (chunks[0] || "").trim();
    }
    const matched = chunks.find((chunk, idx) => {
      if (idx === 0) return false;
      const firstLine = chunk.split("\n", 1)[0].trim().toLowerCase();
      return firstLine === normalized;
    });
    if (!matched) return "";
    const newlineIdx = matched.indexOf("\n");
    return (newlineIdx >= 0 ? matched.slice(newlineIdx + 1) : matched).trim();
  }

  private getSessionTempDir(sessionId: string): string {
    const safeId = sanitizeSessionId(sessionId);
    const dir = ensureInsideDir(BOB_SESSIONS_ROOT, path.join(BOB_SESSIONS_ROOT, safeId));
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  private syncSessionAssets(rec: BobSessionRecord, dir: string) {
    for (const [name, buf] of rec.assets.entries()) {
      const target = ensureInsideDir(dir, path.join(dir, sanitizeFilename(name)));
      fs.writeFileSync(target, buf);
    }
  }

  private pruneSessions() {
    const now = Date.now();
    for (const [id, rec] of this.sessions.entries()) {
      if (now - rec.updatedAt > BOB_SESSION_TTL_MS) {
        this.sessions.delete(id);
        this.removeSessionTempDir(id);
      }
    }
    if (this.sessions.size > MAX_BOB_SESSIONS) {
      const oldest = Array.from(this.sessions.values()).sort(
        (a, b) => a.updatedAt - b.updatedAt
      );
      while (this.sessions.size > MAX_BOB_SESSIONS && oldest.length > 0) {
        const victim = oldest.shift();
        if (!victim) break;
        this.sessions.delete(victim.id);
        this.removeSessionTempDir(victim.id);
      }
    }
  }

  private removeSessionTempDir(sessionId: string) {
    try {
      const safeId = sanitizeSessionId(sessionId);
      const dir = ensureInsideDir(BOB_SESSIONS_ROOT, path.join(BOB_SESSIONS_ROOT, safeId));
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
  }

  /**
   * Put Bob to sleep: abort all active child processes, wipe temporary disk scratch
   * files, and clear cached spec text so zero background resources remain allocated.
   * Lightweight script/asset metadata stays in memory for seamless wake-up.
   */
  hibernate(): void {
    this.sleeping = true;
    for (const ctrl of Array.from(this.activeControllers)) {
      try {
        ctrl.abort();
      } catch {
        // Ignore abort errors
      }
    }
    this.activeControllers.clear();
    this.cachedSpec = "";

    for (const rec of this.sessions.values()) {
      rec.glbReady = false;
      rec.renderReady = false;
      if (rec.code.trim()) {
        rec.needsReEval = true;
      }
    }

    try {
      fs.rmSync(BOB_SESSIONS_ROOT, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
  }

  wake(): void {
    this.sleeping = false;
    this.loadSkillFiles();
    if (!this.installedVersion) {
      this.installedVersion = this.readInstalledVersion();
    }
  }

  private ensureExecutableBit(): void {
    try {
      if (fs.existsSync(BOB_BIN_PATH)) {
        const mode = fs.statSync(BOB_BIN_PATH).mode;
        if ((mode & 0o111) === 0) {
          fs.chmodSync(BOB_BIN_PATH, 0o755);
        }
      }
    } catch {
      // Ignore chmod failures on read-only filesystems
    }
  }

  async ensureInstalled(): Promise<boolean> {
    if (this.isInstalled()) {
      this.ensureExecutableBit();
      if (!this.installedVersion) {
        this.installedVersion = this.readInstalledVersion();
      }
      return true;
    }
    if (process.platform !== "linux" || process.arch !== "x64") {
      return false;
    }
    if (!this.ensurePromise) {
      this.ensurePromise = this.updateBinaryFromGithub()
        .then(() => {
          this.ensureExecutableBit();
          return this.isInstalled();
        })
        .catch(() => false)
        .finally(() => {
          this.ensurePromise = null;
        });
    }
    return this.ensurePromise;
  }

  private async runBob(
    args: string[],
    options: { cwd?: string; timeoutMs?: number; signal?: AbortSignal } = {}
  ): Promise<{ stdout: string; stderr: string; exitCode: number }> {
    const ready = await this.ensureInstalled();
    if (!ready) {
      throw new Error(
        "未检测到 Bob 二进制文件（vendor/bob/bob-linux-x86_64），且自动下载安装失败。"
      );
    }
    const ctrl = new AbortController();
    this.activeControllers.add(ctrl);
    const onExternalAbort = () => ctrl.abort();
    if (options.signal) {
      if (options.signal.aborted) {
        this.activeControllers.delete(ctrl);
        return Promise.reject(new Error("Bob 任务已取消。"));
      }
      options.signal.addEventListener("abort", onExternalAbort, { once: true });
    }

    return new Promise((resolve, reject) => {
      execFile(
        BOB_BIN_PATH,
        args,
        {
          cwd: options.cwd,
          timeout: options.timeoutMs ?? BOB_DEFAULT_TIMEOUT_MS,
          maxBuffer: 12 * 1024 * 1024,
          signal: ctrl.signal,
          windowsHide: true,
        },
        (error, stdout, stderr) => {
          this.activeControllers.delete(ctrl);
          if (options.signal) {
            options.signal.removeEventListener("abort", onExternalAbort);
          }
          if (error) {
            if (ctrl.signal.aborted) {
              reject(new Error("Bob 执行已中断或超时。"));
              return;
            }
            const exitCode =
              typeof (error as { code?: unknown }).code === "number"
                ? ((error as { code: number }).code)
                : 1;
            // Bob exits 1 on syntax/eval errors while printing JSON error on stdout
            resolve({
              stdout: String(stdout ?? ""),
              stderr: String(stderr ?? ""),
              exitCode,
            });
            return;
          }
          resolve({
            stdout: String(stdout ?? ""),
            stderr: String(stderr ?? ""),
            exitCode: 0,
          });
        }
      );
    });
  }

  getOrCreateSession(sessionId: string): BobSessionRecord {
    this.pruneSessions();
    const id = sanitizeSessionId(sessionId);
    const existing = this.sessions.get(id);
    if (existing) {
      existing.updatedAt = Date.now();
      return existing;
    }
    const rec: BobSessionRecord = {
      id,
      code: "",
      revision: 0,
      observation: emptyBobObservation(),
      assets: new Map(),
      renderRevision: 0,
      renderQuality: null,
      glbReady: false,
      renderReady: false,
      needsReEval: false,
      updatedAt: Date.now(),
    };
    this.sessions.set(id, rec);
    return rec;
  }

  saveCheckpoint(sessionId: string, code: string): BobCheckpointSnapshot {
    const id = `bob_ckpt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    const snap: BobCheckpointSnapshot = {
      id,
      sessionId: sanitizeSessionId(sessionId),
      code,
      createdAt: Date.now(),
    };
    if (this.checkpoints.size >= 48) {
      const oldestKey = this.checkpoints.keys().next().value;
      if (oldestKey) this.checkpoints.delete(oldestKey);
    }
    this.checkpoints.set(id, snap);
    return snap;
  }

  getCheckpoint(checkpointId: string, sessionId: string): BobCheckpointSnapshot | null {
    const found = this.checkpoints.get(checkpointId);
    if (!found || found.sessionId !== sanitizeSessionId(sessionId)) return null;
    return found;
  }

  async getSpec(topic?: string): Promise<string> {
    this.wake();
    const normalized = typeof topic === "string" ? topic.trim().toLowerCase() : "";
    if (normalized && !ALLOWED_SPEC_TOPICS.has(normalized)) {
      throw new Error(
        `不支持的 Bob spec 主题：${normalized}。可选：${Array.from(ALLOWED_SPEC_TOPICS).join(" | ")}`
      );
    }
    if (!normalized && this.cachedSpec && this.isInstalled()) {
      return this.cachedSpec;
    }
    if (this.isInstalled()) {
      try {
        const args = normalized ? ["spec", normalized] : ["spec"];
        const result = await this.runBob(args, { timeoutMs: 15_000 });
        const text = (result.stdout || result.stderr).trim();
        if (result.exitCode === 0 && text) {
          if (!normalized) {
            this.cachedSpec = text;
          }
          return text;
        }
      } catch {
        // Fall through to bundled spec.txt
      }
    }
    return this.getBundledSpecSection(normalized);
  }

  async getSkillInfo(): Promise<BobSkillInfo> {
    this.loadSkillFiles();
    const binaryInstalled = this.isInstalled();
    let spec = "";
    let specSource: "binary" | "bundled" | "none" = "none";

    if (binaryInstalled) {
      try {
        const live = await this.getSpec();
        if (live) {
          spec = live;
          specSource = "binary";
        }
      } catch {
        // Fallback below
      }
    }
    if (!spec) {
      const bundled = this.getBundledSpecSection("all");
      if (bundled) {
        spec = bundled;
        specSource = "bundled";
      }
    }

    return {
      name: "bob",
      version: this.getVersion(),
      installed: binaryInstalled,
      skillLoaded: this.cachedSkill.trim().length > 0,
      skillPath: ".agents/skills/bob/SKILL.md",
      scenesPath: ".agents/skills/bob/scenes.md",
      specPath: ".agents/skills/bob/spec.txt",
      specSource,
      content: this.cachedSkill,
      scenesContent: this.cachedScenes,
      spec,
      presets: BOB_PRESETS,
    };
  }

  readPresetCode(presetId: string): string | null {
    const preset = BOB_PRESETS.find((p) => p.id === presetId);
    if (!preset) return null;
    try {
      const target = ensureInsideDir(BOB_EXAMPLES_DIR, path.join(BOB_EXAMPLES_DIR, preset.file));
      if (!fs.existsSync(target)) return null;
      return fs.readFileSync(target, "utf8");
    } catch {
      return null;
    }
  }

  async evalCode(
    rec: BobSessionRecord,
    code: string,
    options: { strict?: boolean; params?: Record<string, string | number | boolean> | Array<[string, string]>; signal?: AbortSignal } = {}
  ): Promise<{ observation: BobObservation; glbGenerated: boolean }> {
    this.wake();
    const dir = this.getSessionTempDir(rec.id);
    this.syncSessionAssets(rec, dir);

    const scriptPath = ensureInsideDir(dir, path.join(dir, "model.pipe"));
    const glbPath = ensureInsideDir(dir, path.join(dir, "scene.glb"));
    fs.writeFileSync(scriptPath, code, "utf8");

    const args = ["eval", "--json", "--scene"];
    if (options.strict === false) {
      args.push("--no-strict");
    } else {
      args.push("--strict");
    }
    for (const [key, val] of sanitizeBobSetParams(options.params)) {
      args.push("--set", `${key}=${val}`);
    }
    args.push("--out", glbPath, scriptPath);

    const start = Date.now();
    const result = await this.runBob(args, {
      cwd: dir,
      timeoutMs: BOB_DEFAULT_TIMEOUT_MS,
      signal: options.signal,
    });

    const elapsedFallback = Date.now() - start;
    const rawOut = result.stdout.trim();
    const lastLine = rawOut.split(/\r?\n/).filter(Boolean).pop() || "";

    let parsed: Record<string, unknown> | null = null;
    try {
      if (lastLine.startsWith("{")) {
        parsed = JSON.parse(lastLine) as Record<string, unknown>;
      }
    } catch {
      parsed = null;
    }

    if (!parsed) {
      const errMsg = (result.stderr || result.stdout || "Bob 求值失败，未返回有效 JSON。").trim();
      return {
        observation: {
          ok: false,
          elapsed_ms: elapsedFallback,
          parts: {},
          warnings: [],
          log: [],
          error: errMsg.slice(0, 600),
        },
        glbGenerated: false,
      };
    }

    const ok = Boolean(parsed.ok);
    const glbGenerated = ok && fs.existsSync(glbPath) && fs.statSync(glbPath).size > 0;
    const observation: BobObservation = {
      ok,
      elapsed_ms:
        typeof parsed.elapsed_ms === "number" ? parsed.elapsed_ms : elapsedFallback,
      parts:
        parsed.parts && typeof parsed.parts === "object"
          ? (parsed.parts as BobObservation["parts"])
          : {},
      lights: Array.isArray(parsed.lights) ? parsed.lights : undefined,
      warnings: Array.isArray(parsed.warnings)
        ? parsed.warnings.map((w) => String(w))
        : [],
      log: Array.isArray(parsed.log) ? parsed.log.map((l) => String(l)) : [],
      written: Array.isArray(parsed.written)
        ? parsed.written.map((w) => String(w))
        : undefined,
      render: typeof parsed.render === "string" ? parsed.render : undefined,
      error: typeof parsed.error === "string" ? parsed.error : undefined,
    };

    if (ok) {
      rec.code = code.trim();
      rec.observation = observation;
      rec.glbReady = glbGenerated;
      rec.renderReady = false;
      rec.needsReEval = false;
      rec.revision += 1;
      rec.updatedAt = Date.now();
    }

    return { observation, glbGenerated };
  }

  async ensureGlb(rec: BobSessionRecord): Promise<string | null> {
    if (!rec.code.trim()) return null;
    const dir = this.getSessionTempDir(rec.id);
    const glbPath = ensureInsideDir(dir, path.join(dir, "scene.glb"));
    if (rec.needsReEval || !fs.existsSync(glbPath)) {
      const { glbGenerated } = await this.evalCode(rec, rec.code, { strict: false });
      if (!glbGenerated) return null;
    }
    return fs.existsSync(glbPath) ? glbPath : null;
  }

  async renderImage(
    rec: BobSessionRecord,
    options: {
      quality?: "preview" | "high";
      width?: number;
      height?: number;
      spp?: number;
      signal?: AbortSignal;
    } = {}
  ): Promise<{ renderPath: string; quality: "preview" | "high"; elapsedMs: number }> {
    this.wake();
    if (!rec.code.trim()) {
      throw new Error("当前 Bob 场景为空，请先编写或生成 .pipe 脚本。");
    }
    const dir = this.getSessionTempDir(rec.id);
    this.syncSessionAssets(rec, dir);
    const scriptPath = ensureInsideDir(dir, path.join(dir, "model.pipe"));
    const renderPath = ensureInsideDir(dir, path.join(dir, "render.png"));
    fs.writeFileSync(scriptPath, rec.code, "utf8");

    const quality: "preview" | "high" = options.quality === "high" ? "high" : "preview";
    const args = ["eval", "-q"];
    if (quality === "preview") {
      args.push("--preview", "--render", renderPath, scriptPath);
    } else {
      const w = Math.min(Math.max(Math.round(options.width ?? 800), 256), 1600);
      const h = Math.min(Math.max(Math.round(options.height ?? 600), 256), 1600);
      const spp = Math.min(Math.max(Math.round(options.spp ?? 32), 4), 128);
      args.push("--size", `${w}x${h}`, "--spp", String(spp), "--render", renderPath, scriptPath);
    }

    const start = Date.now();
    const res = await this.runBob(args, {
      cwd: dir,
      timeoutMs: BOB_RENDER_TIMEOUT_MS,
      signal: options.signal,
    });
    if (!fs.existsSync(renderPath) || fs.statSync(renderPath).size === 0) {
      const detail = (res.stderr || res.stdout || "路径追踪渲染失败").trim();
      throw new Error(detail.slice(0, 400));
    }
    rec.renderReady = true;
    rec.renderQuality = quality;
    rec.renderRevision += 1;
    rec.updatedAt = Date.now();
    return {
      renderPath,
      quality,
      elapsedMs: Date.now() - start,
    };
  }

  getRenderPathIfReady(rec: BobSessionRecord): string | null {
    try {
      const dir = ensureInsideDir(BOB_SESSIONS_ROOT, path.join(BOB_SESSIONS_ROOT, sanitizeSessionId(rec.id)));
      const renderPath = ensureInsideDir(dir, path.join(dir, "render.png"));
      if (fs.existsSync(renderPath) && fs.statSync(renderPath).size > 0) {
        return renderPath;
      }
      return null;
    } catch {
      return null;
    }
  }

  async exportArtifact(
    rec: BobSessionRecord,
    format: string,
    options: {
      scene?: boolean;
      quality?: "preview" | "high";
      frames?: number;
      fps?: number;
      size?: string;
      spp?: number;
      view?: BobViewName;
      pixelSize?: number;
      params?: Record<string, string | number | boolean> | Array<string | [string, string]>;
    } = {}
  ): Promise<{ filePath?: string; buffer?: Buffer; mimeType: string; filename: string }> {
    const fmt = format.trim().toLowerCase();
    if (!ALLOWED_EXPORT_FORMATS.has(fmt)) {
      throw new Error(`不支持的 Bob 导出格式：${fmt}`);
    }
    if (!rec.code.trim()) {
      throw new Error("当前 Bob 场景为空，无法导出。");
    }

    if (fmt === "pipe") {
      return {
        buffer: Buffer.from(`${rec.code.trim()}\n`, "utf8"),
        mimeType: "text/plain; charset=utf-8",
        filename: "bob-model.pipe",
      };
    }

    this.wake();
    const dir = this.getSessionTempDir(rec.id);
    this.syncSessionAssets(rec, dir);
    const scriptPath = ensureInsideDir(dir, path.join(dir, "model.pipe"));
    fs.writeFileSync(scriptPath, rec.code, "utf8");

    if (fmt === "svg") {
      const glbPath = await this.ensureGlb(rec);
      if (!glbPath) {
        throw new Error("未能生成 Bob GLB 几何体，无法渲染蓝图 SVG。");
      }
      const glbBuf = fs.readFileSync(glbPath);
      const svg = renderBobBlueprintSvg(glbBuf, rec.observation);
      return {
        buffer: Buffer.from(svg, "utf8"),
        mimeType: "image/svg+xml; charset=utf-8",
        filename: "bob-blueprint.svg",
      };
    }

    if (fmt === "png") {
      if (options.view && ALLOWED_BOB_VIEWS.has(options.view)) {
        const glbPath = await this.ensureGlb(rec);
        if (!glbPath) {
          throw new Error("未能生成 Bob GLB 几何体，无法渲染多视图 PNG。");
        }
        const glbBuf = fs.readFileSync(glbPath);
        const pngBuf = renderBobViewPng(glbBuf, {
          view: options.view,
          size: options.pixelSize ?? 768,
        });
        return {
          buffer: pngBuf,
          mimeType: "image/png",
          filename: `bob-${options.view}.png`,
        };
      }
      if (options.quality !== "high") {
        const existing = this.getRenderPathIfReady(rec);
        if (existing && rec.renderReady && !rec.needsReEval) {
          return {
            filePath: existing,
            mimeType: "image/png",
            filename: "bob-render.png",
          };
        }
      }
      const rendered = await this.renderImage(rec, {
        quality: options.quality ?? "high",
        spp: options.spp ?? 32,
      });
      return {
        filePath: rendered.renderPath,
        mimeType: "image/png",
        filename: "bob-render.png",
      };
    }

    if (fmt === "gif" || fmt === "y4m") {
      const outPath = ensureInsideDir(dir, path.join(dir, `export.${fmt}`));
      const frames = Math.min(Math.max(Math.round(options.frames ?? 16), 2), 96);
      const fps = Math.min(Math.max(Math.round(options.fps ?? 12), 1), 60);
      const args = [
        "eval",
        "-q",
        "--preview",
        "--frames",
        String(frames),
        "--fps",
        String(fps),
        "--render",
        outPath,
        scriptPath,
      ];
      const res = await this.runBob(args, {
        cwd: dir,
        timeoutMs: BOB_RENDER_TIMEOUT_MS,
      });
      if (!fs.existsSync(outPath) || fs.statSync(outPath).size === 0) {
        throw new Error((res.stderr || res.stdout || `导出 ${fmt.toUpperCase()} 失败`).slice(0, 400));
      }
      return {
        filePath: outPath,
        mimeType: fmt === "gif" ? "image/gif" : "video/x-yuv4mpeg2",
        filename: `bob-animation.${fmt}`,
      };
    }

    // Mesh / CAD / Scene formats (glb, stl, obj, 3mf, step, usdz, usda, ply, off, amf, dae, x3d, wrl)
    const setParams = sanitizeBobSetParams(options.params);
    const isSceneGlb = fmt === "glb" && options.scene !== false && setParams.length === 0;
    const outPath = ensureInsideDir(
      dir,
      path.join(dir, isSceneGlb ? "scene.glb" : `export.${fmt}`)
    );

    if (isSceneGlb && !rec.needsReEval && fs.existsSync(outPath) && fs.statSync(outPath).size > 0) {
      return {
        filePath: outPath,
        mimeType: "model/gltf-binary",
        filename: "bob-scene.glb",
      };
    }

    const args = ["eval", "-q", "--no-strict"];
    if (options.scene !== false) {
      args.push("--scene");
    }
    for (const [key, val] of setParams) {
      args.push("--set", `${key}=${val}`);
    }
    args.push("--format", fmt, "--out", outPath, scriptPath);
    const res = await this.runBob(args, {
      cwd: dir,
      timeoutMs: BOB_DEFAULT_TIMEOUT_MS,
    });
    if (!fs.existsSync(outPath) || fs.statSync(outPath).size === 0) {
      throw new Error((res.stderr || res.stdout || `导出 ${fmt.toUpperCase()} 失败`).slice(0, 400));
    }

    return {
      filePath: outPath,
      mimeType: BOB_EXPORT_MIME_MAP[fmt] || "application/octet-stream",
      filename: fmt === "glb" && options.scene !== false ? "bob-scene.glb" : `bob-model.${fmt}`,
    };
  }

  async convertMeshFile(
    rec: BobSessionRecord,
    options: {
      filename: string;
      buffer: Buffer;
      outputFormat: string;
      fromUnit?: string;
      toUnit?: string;
    }
  ): Promise<{ buffer: Buffer; mimeType: string; filename: string }> {
    this.wake();
    const safeIn = sanitizeFilename(options.filename);
    const inExt = path.extname(safeIn).toLowerCase();
    if (!ALLOWED_CONVERT_INPUT_EXTS.has(inExt)) {
      throw new Error(`不支持的转换输入格式：${inExt || "未知"}`);
    }
    const outFmt = options.outputFormat.trim().toLowerCase().replace(/^\./, "");
    if (!ALLOWED_EXPORT_FORMATS.has(outFmt) || ["pipe", "png", "gif", "y4m"].includes(outFmt)) {
      throw new Error(`不支持的转换目标格式：${outFmt}`);
    }

    const baseDir = this.getSessionTempDir(rec.id);
    const workDir = fs.mkdtempSync(path.join(baseDir, "convert-"));
    try {
      const inPath = ensureInsideDir(workDir, path.join(workDir, safeIn));
      const baseName = path.basename(safeIn, inExt).replace(/[^a-zA-Z0-9_-]/g, "_") || "model";
      const outName = `${baseName}.${outFmt}`;
      const outPath = ensureInsideDir(workDir, path.join(workDir, outName));
      fs.writeFileSync(inPath, options.buffer);

      const args = ["convert", inPath, outPath];
      if (options.fromUnit && ALLOWED_BOB_UNITS.has(options.fromUnit)) {
        args.push("--from", options.fromUnit);
      }
      if (options.toUnit && ALLOWED_BOB_UNITS.has(options.toUnit)) {
        args.push("--to", options.toUnit);
      }
      const res = await this.runBob(args, { cwd: workDir, timeoutMs: BOB_DEFAULT_TIMEOUT_MS });
      if (!fs.existsSync(outPath) || fs.statSync(outPath).size === 0) {
        throw new Error((res.stderr || res.stdout || "格式转换失败").slice(0, 400));
      }
      return {
        buffer: fs.readFileSync(outPath),
        mimeType: BOB_EXPORT_MIME_MAP[outFmt] || "application/octet-stream",
        filename: outName,
      };
    } finally {
      try {
        fs.rmSync(workDir, { recursive: true, force: true });
      } catch {
        // Ignore cleanup errors
      }
    }
  }

  async inspectAssetMesh(
    rec: BobSessionRecord,
    filename: string
  ): Promise<Record<string, unknown>> {
    this.wake();
    const dir = this.getSessionTempDir(rec.id);
    this.syncSessionAssets(rec, dir);
    const safeName = sanitizeFilename(filename);
    const target = ensureInsideDir(dir, path.join(dir, safeName));
    if (!fs.existsSync(target)) {
      throw new Error(`未找到导入的模型文件：${safeName}`);
    }
    const res = await this.runBob(["inspect", "--json", target], {
      cwd: dir,
      timeoutMs: 20_000,
    });
    const lastLine = res.stdout.trim().split(/\r?\n/).filter(Boolean).pop() || "{}";
    try {
      return JSON.parse(lastLine) as Record<string, unknown>;
    } catch {
      return { ok: false, error: (res.stderr || res.stdout || "inspect 失败").slice(0, 300) };
    }
  }

  buildSnapshot(rec: BobSessionRecord): BobSnapshot {
    return {
      code: rec.code,
      revision: rec.revision,
      observation: rec.observation,
      glbAvailable: Boolean(rec.code.trim()) && (rec.glbReady || rec.observation.ok),
      renderAvailable: rec.renderReady && Boolean(this.getRenderPathIfReady(rec)),
      renderRevision: rec.renderRevision,
      renderQuality: rec.renderQuality,
      assets: Array.from(rec.assets.keys()),
      bobVersion: this.getVersion(),
      presets: BOB_PRESETS,
      sleeping: this.sleeping,
    };
  }

  async checkLatestRelease(force = false): Promise<BobUpdateCheckResult> {
    this.ensureExecutableBit();
    const currentVersion = this.probeBinaryVersion() || this.getVersion();
    this.installedVersion = currentVersion;
    const installed = this.isInstalled();
    if (!force && this.cachedUpdateCheck && Date.now() - this.cachedUpdateCheck.ts < 10 * 60_000) {
      return {
        ...this.cachedUpdateCheck.data,
        installed,
        currentVersion,
        updating: this.updating,
        updateAvailable:
          Boolean(this.cachedUpdateCheck.data.latestVersion) &&
          compareSemver(this.cachedUpdateCheck.data.latestVersion!, currentVersion) > 0,
      };
    }

    try {
      const resp = await fetchWithTimeout(
        BOB_GITHUB_API_LATEST,
        {
          headers: {
            Accept: "application/vnd.github+json",
            "User-Agent": "sculta-studio-bob-updater",
          },
        },
        12_000
      );
      if (!resp.ok) {
        throw new Error(`GitHub Release 查询失败（HTTP ${resp.status}）`);
      }
      const data = (await resp.json()) as {
        tag_name?: string;
        html_url?: string;
        published_at?: string;
      };
      const rawTag = typeof data.tag_name === "string" ? data.tag_name.trim() : "";
      const latestVersion = rawTag.replace(/^v/i, "") || null;
      const result: BobUpdateCheckResult = {
        installed,
        currentVersion,
        latestVersion,
        updating: this.updating,
        updateAvailable:
          Boolean(latestVersion) && (!installed || compareSemver(latestVersion!, currentVersion) > 0),
        releaseUrl: typeof data.html_url === "string" ? data.html_url : undefined,
        publishedAt: typeof data.published_at === "string" ? data.published_at : undefined,
      };
      this.cachedUpdateCheck = { ts: Date.now(), data: result };
      return result;
    } catch (err) {
      return {
        installed,
        currentVersion,
        latestVersion: this.cachedUpdateCheck?.data.latestVersion ?? null,
        updating: this.updating,
        updateAvailable: false,
        error: err instanceof Error ? err.message : "检查 Bob 更新失败",
      };
    }
  }

  async ensureMinVersion(minVersion?: string): Promise<BobUpdateResult> {
    const cleanMin = typeof minVersion === "string" ? minVersion.trim().replace(/^v/i, "") : "";
    this.ensureExecutableBit();
    const probed = this.probeBinaryVersion();
    const currentVersion = probed || this.getVersion();
    if (
      this.isInstalled() &&
      probed &&
      cleanMin &&
      SEMVER_RE.test(cleanMin) &&
      compareSemver(probed, cleanMin) >= 0
    ) {
      this.installedVersion = probed;
      const manifestVer = this.readManifestVersion();
      if (!manifestVer || compareSemver(probed, manifestVer) > 0) {
        this.writeVersionManifest(probed);
      }
      return {
        updated: false,
        previousVersion: probed,
        currentVersion: probed,
        latestVersion: probed,
        message: `当前 Bob 版本已满足要求（v${probed}）`,
      };
    }
    const result = await this.updateBinaryFromGithub();
    if (cleanMin && SEMVER_RE.test(cleanMin) && compareSemver(result.currentVersion, cleanMin) < 0) {
      console.warn(
        `[bob] Requested minVersion v${cleanMin}, but latest GitHub release is v${result.currentVersion}`
      );
    }
    return result;
  }

  async updateBinaryFromGithub(): Promise<BobUpdateResult> {
    if (this.updatePromise) {
      return this.updatePromise;
    }
    this.updating = true;
    const job = (async (): Promise<BobUpdateResult> => {
      this.ensureExecutableBit();
      const probedBefore = this.probeBinaryVersion();
      const previousVersion = probedBefore || this.getVersion();
      const resp = await fetchWithTimeout(
        BOB_GITHUB_API_LATEST,
        {
          headers: {
            Accept: "application/vnd.github+json",
            "User-Agent": "sculta-studio-bob-updater",
          },
        },
        15_000
      );
      if (!resp.ok) {
        throw new Error(`无法获取 Bob 最新版本信息（HTTP ${resp.status}）。`);
      }
      const release = (await resp.json()) as {
        tag_name?: string;
        assets?: Array<{ name?: string; browser_download_url?: string }>;
      };
      const latestVersion = (release.tag_name || "").trim().replace(/^v/i, "");
      if (!latestVersion || !SEMVER_RE.test(latestVersion)) {
        throw new Error("未获取到有效的 Bob 发布版本号。");
      }
      if (this.isInstalled() && probedBefore && compareSemver(latestVersion, probedBefore) <= 0) {
        this.installedVersion = probedBefore;
        const manifestVer = this.readManifestVersion();
        if (!manifestVer || compareSemver(probedBefore, manifestVer) > 0) {
          this.writeVersionManifest(probedBefore);
        }
        return {
          updated: false,
          previousVersion: probedBefore,
          currentVersion: probedBefore,
          latestVersion,
          message: `当前 Bob 已是最新版本 v${probedBefore}`,
        };
      }

      const assets = Array.isArray(release.assets) ? release.assets : [];
      const binAsset = assets.find((a) => a.name === "bob-linux-x86_64");
      const sumAsset = assets.find((a) => a.name === "SHA256SUMS");
      if (!binAsset?.browser_download_url || !sumAsset?.browser_download_url) {
        throw new Error("该 Bob Release 缺少 bob-linux-x86_64 或 SHA256SUMS 资产。");
      }

      const binUrl = validateAllowedReleaseUrl(binAsset.browser_download_url);
      const sumUrl = validateAllowedReleaseUrl(sumAsset.browser_download_url);

      const [binResp, sumResp] = await Promise.all([
        fetchWithTimeout(binUrl.href, { headers: { "User-Agent": "sculta-studio-bob-updater" } }, 60_000),
        fetchWithTimeout(sumUrl.href, { headers: { "User-Agent": "sculta-studio-bob-updater" } }, 15_000),
      ]);
      if (!binResp.ok || !sumResp.ok) {
        throw new Error("下载 Bob 二进制或校验和失败，请稍后重试。");
      }

      const binBuf = Buffer.from(await binResp.arrayBuffer());
      const sumText = await sumResp.text();
      const expectedLine = sumText
        .split(/\r?\n/)
        .find((l) => l.trim().endsWith("bob-linux-x86_64"));
      if (!expectedLine) {
        throw new Error("SHA256SUMS 中未找到 bob-linux-x86_64 的校验值。");
      }
      const expectedHash = expectedLine.trim().split(/\s+/)[0]?.toLowerCase();
      const actualHash = crypto.createHash("sha256").update(binBuf).digest("hex").toLowerCase();
      if (!expectedHash || actualHash !== expectedHash) {
        throw new Error("Bob 安装包 SHA256 校验未通过，已放弃替换。");
      }

      fs.mkdirSync(BOB_DIR, { recursive: true });
      const tmpPath = path.join(BOB_DIR, `.bob-linux-x86_64.${Date.now()}.tmp`);
      try {
        fs.writeFileSync(tmpPath, binBuf, { mode: 0o755 });
        fs.chmodSync(tmpPath, 0o755);

        // Smoke-test downloaded binary before replacing existing executable
        const verifiedVersion = this.probeBinaryVersion(tmpPath);
        if (!verifiedVersion) {
          throw new Error("下载的 Bob 二进制自检失败（无法读取版本号），已放弃替换。");
        }

        // Stop any running Bob processes before swapping binary
        for (const ctrl of Array.from(this.activeControllers)) {
          try {
            ctrl.abort();
          } catch {
            // Ignore
          }
        }

        fs.renameSync(tmpPath, BOB_BIN_PATH);
        fs.writeFileSync(
          path.join(BOB_DIR, "SHA256SUMS"),
          `${expectedHash}  bob-linux-x86_64\n`,
          "utf8"
        );
        const finalVersion = verifiedVersion || latestVersion;
        this.writeVersionManifest(finalVersion);

        this.installedVersion = finalVersion;
        this.cachedSpec = "";
        this.loadSkillFiles();
        this.cachedUpdateCheck = {
          ts: Date.now(),
          data: {
            installed: true,
            currentVersion: finalVersion,
            latestVersion,
            updating: false,
            updateAvailable: compareSemver(latestVersion, finalVersion) > 0,
          },
        };

        return {
          updated: true,
          previousVersion,
          currentVersion: finalVersion,
          latestVersion,
          message: `Bob 已通过 SHA256 校验并更新至 v${finalVersion}`,
        };
      } catch (err) {
        try {
          if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
        } catch {
          // Ignore cleanup errors
        }
        throw err;
      }
    })();

    this.updatePromise = job;
    try {
      return await job;
    } finally {
      this.updating = false;
      this.updatePromise = null;
    }
  }

  buildSystemInstruction(
    rec: BobSessionRecord,
    specText: string,
    hasImages: boolean,
    targetParts: string[] = [],
    subjectTypes: string[] = []
  ): string {
    const partNames = Object.keys(rec.observation.parts || {});
    const partsSummary =
      partNames.length > 0
        ? partNames
            .map((n) => {
              const p = rec.observation.parts[n];
              return `${n}(faces=${p.faces}, wt=${p.watertight ? "ok" : "NO"}, bbox=${JSON.stringify(p.bbox_min)}..${JSON.stringify(p.bbox_max)})`;
            })
            .join("; ")
        : "（当前场景为空）";

    const validTargets = targetParts.filter((name) => Boolean(rec.observation.parts?.[name]));
    const targetSection =
      validTargets.length > 0
        ? [
            "",
            "## 本次 @ 指定的目标零件（请重点只修改这些对象）",
            ...validTargets.map((name) => {
              const p = rec.observation.parts[name];
              return `- @${name}: faces=${p.faces}, wt=${p.watertight ? "ok" : "NO"}, bbox=${JSON.stringify(p.bbox_min)}..${JSON.stringify(p.bbox_max)}`;
            }),
            `> **重要约束**：仅对上述 \`@\` 指定的零件执行修改（例如追加 \`${validTargets[0]} = ${validTargets[0]} | ...\` 并使用 \`replace: false\`）；**严禁使用 \`replace: true\` 清空整场或丢弃其他未提及零件**。`,
          ].join("\n")
        : "";

    const bobSubjectRules: Record<string, string> = {
      character:
        "- 人物/角色：合理头身比与自然姿态，分件命名（`char_head`/`char_torso`/`char_arm_l/r`/`char_leg_l/r`/服饰），圆润轮廓并落地。",
      scene:
        "- 场景/空间：统一地平面 Z=0 与前中后景布局，各景物独立命名着色，不合并成单网格。",
      object:
        "- 物体/产品：准确外轮廓比例、对称性、壁厚/倒角/镂空与接口结构。",
      architecture:
        "- 建筑/室外：米制 Z-up，主体体量+屋顶/檐口/立柱/门窗分件，重复构件参数化。",
      interior:
        "- 室内/家具：米制 Z-up，开放/剖切墙便于观察，家具按人体工学尺度独立分件。",
      vehicle_mech:
        "- 载具/机械：拆解车体/机架、轮轴、传动、支架与外壳，保持装配间隙与水密。",
    };
    const pickedBobRules = subjectTypes
      .map((t) => bobSubjectRules[t])
      .filter((s): s is string => Boolean(s));
    const subjectSection =
      pickedBobRules.length > 0
        ? [
            "",
            "## 本次参考图主体建模重点（用户勾选项）",
            ...pickedBobRules,
          ].join("\n")
        : "";

    const MAX_CODE_PREVIEW = 12000;
    const isCodeTruncated = rec.code.length > MAX_CODE_PREVIEW;
    const codePreview = rec.code.trim()
      ? isCodeTruncated
        ? `当前脚本（共 ${rec.code.length} 字符，已截断前 ${MAX_CODE_PREVIEW} 字符；请勿 replace: true 覆盖整场，增量修改用 replace: false）:\n\`\`\`pipe\n${rec.code.slice(0, MAX_CODE_PREVIEW)}\n# ... (截断)\n\`\`\``
        : `当前脚本:\n\`\`\`pipe\n${rec.code}\n\`\`\``
      : "当前脚本: （空）";

    const assetsList = Array.from(rec.assets.keys());
    const skillBlock = this.cachedSkill
      ? `\n\n## Bob Skill 要点\n${this.cachedSkill.slice(0, 2600)}`
      : "";
    const scenesHint = this.cachedScenes
      ? `\n\n## Scenes 参考摘要\n${this.cachedScenes.slice(0, 1000)}`
      : "";

    return [
      "你是运行在独立 Bob 引擎模式下的 3D 建模工程师，使用 **Bob-Pipe** 语言（米制 m、Z 轴向上、角度制）。用简体中文简明回复。",
      "",
      "## 高效执行规则（严格遵守）",
      "1. **首轮直接调用 `bob_eval` 建模**：禁止只输出文字规划而不调用工具，也不要在未报错前先调用 `bob_spec` 或 `bob_inspect` 拖慢速度。新建整场传 `replace: true`，在已有场景上增量优化/修改传 `replace: false`。",
      "2. 仅在 `bob_eval` 返回语法错误或 watertight=false 时，修复后重跑（必要时再查 `bob_spec`）。",
      "3. **按需渲染**：仅当用户明确要求「光追/路径追踪/写实渲染」时才调用 `bob_render`；普通建模请求**严禁**调用 `bob_render`（避免耗时 CPU 渲染）。",
      hasImages
        ? "4. 参考图建模：直接观察轮廓、比例、分件与材质并在首轮调用 `bob_eval` 写出完整 Bob-Pipe 脚本。"
        : "",
      subjectSection,
      targetSection,
      "",
      "## 当前 Bob 场景状态",
      `版本: Bob v${this.getVersion()}`,
      `已导入文件: ${assetsList.length > 0 ? assetsList.join(", ") : "无"}`,
      `现有零件 (${partNames.length}): ${partsSummary}`,
      codePreview,
      "",
      "## Bob-Pipe 核心语言规范",
      specText || "(请调用 bob_spec 获取最新规范)",
      skillBlock,
      scenesHint,
    ]
      .filter(Boolean)
      .join("\n");
  }

  async executeToolCall(
    rec: BobSessionRecord,
    callName: string,
    rawArgs: Record<string, unknown>,
    options: { strict?: boolean; signal?: AbortSignal } = {}
  ): Promise<{
    result: Record<string, unknown>;
    ok: boolean;
    mutatedScene: boolean;
    summary: string;
  }> {
    if (callName === "bob_eval") {
      const code = typeof rawArgs.code === "string" ? rawArgs.code : "";
      if (!code.trim()) {
        return {
          result: { ok: false, error: "bob_eval 缺少有效的 Bob-Pipe code 参数。" },
          ok: false,
          mutatedScene: false,
          summary: "缺少脚本内容",
        };
      }
      const prevCode = rec.code;
      const replace =
        typeof rawArgs.replace === "boolean" ? rawArgs.replace : !prevCode.trim();
      const nextCode =
        replace || !prevCode.trim() ? code.trim() : `${prevCode.trim()}\n\n${code.trim()}`;
      const { observation, glbGenerated } = await this.evalCode(rec, nextCode, {
        strict: options.strict,
        signal: options.signal,
      });
      const partNames = Object.keys(observation.parts || {});
      const allWt =
        partNames.length > 0 && partNames.every((k) => observation.parts[k]?.watertight !== false);
      return {
        result: {
          ok: observation.ok,
          elapsed_ms: observation.elapsed_ms,
          glbGenerated,
          parts: observation.parts,
          allWatertight: allWt,
          warnings: observation.warnings,
          log: observation.log,
          error: observation.error,
        },
        ok: observation.ok,
        mutatedScene: observation.ok,
        summary: observation.ok
          ? `${partNames.length} 个零件 · ${allWt ? "水密" : "存在漏孔"} · ${observation.elapsed_ms}ms`
          : `求值失败: ${(observation.error || "语法错误").slice(0, 80)}`,
      };
    }

    if (callName === "bob_spec") {
      const topic = typeof rawArgs.topic === "string" ? rawArgs.topic : undefined;
      try {
        const text = await this.getSpec(topic);
        return {
          result: { ok: true, topic: topic || "core", text: text.slice(0, 12000) },
          ok: true,
          mutatedScene: false,
          summary: `查阅规范 ${topic || "core"}`,
        };
      } catch (err) {
        return {
          result: { ok: false, error: err instanceof Error ? err.message : String(err) },
          ok: false,
          mutatedScene: false,
          summary: "规范查询失败",
        };
      }
    }

    if (callName === "bob_inspect") {
      const asset = typeof rawArgs.asset === "string" ? rawArgs.asset.trim() : "";
      if (asset) {
        try {
          const info = await this.inspectAssetMesh(rec, asset);
          return {
            result: info,
            ok: Boolean(info.ok !== false),
            mutatedScene: false,
            summary: `检查导入资产 ${asset}`,
          };
        } catch (err) {
          return {
            result: { ok: false, error: err instanceof Error ? err.message : String(err) },
            ok: false,
            mutatedScene: false,
            summary: "检查资产失败",
          };
        }
      }
      const includeCode = rawArgs.includeCode === true;
      return {
        result: {
          ok: rec.observation.ok,
          parts: rec.observation.parts,
          warnings: rec.observation.warnings,
          log: rec.observation.log,
          assets: Array.from(rec.assets.keys()),
          ...(includeCode
            ? {
                code: rec.code.slice(0, 15000),
                codeLength: rec.code.length,
                truncated: rec.code.length > 15000,
              }
            : {}),
        },
        ok: true,
        mutatedScene: false,
        summary: includeCode
          ? `读取当前 Bob 脚本（${rec.code.length} 字符）`
          : `检查当前场景（${Object.keys(rec.observation.parts || {}).length} 个零件）`,
      };
    }

    if (callName === "bob_render") {
      const quality = rawArgs.quality === "high" ? "high" : "preview";
      const spp = typeof rawArgs.spp === "number" ? rawArgs.spp : quality === "high" ? 32 : 8;
      try {
        const rendered = await this.renderImage(rec, {
          quality,
          spp,
          signal: options.signal,
        });
        return {
          result: {
            ok: true,
            quality: rendered.quality,
            renderRevision: rec.renderRevision,
            elapsed_ms: rendered.elapsedMs,
            note: "路径追踪图像已生成，前端视口可直接切换到光追渲染视图查看。",
          },
          ok: true,
          mutatedScene: false,
          summary: `${quality === "high" ? "高质量" : "快速"}光追渲染完成 · ${rendered.elapsedMs}ms`,
        };
      } catch (err) {
        return {
          result: { ok: false, error: err instanceof Error ? err.message : String(err) },
          ok: false,
          mutatedScene: false,
          summary: "路径追踪渲染失败",
        };
      }
    }

    if (callName === "bob_export") {
      const fmt = typeof rawArgs.format === "string" ? rawArgs.format.toLowerCase() : "glb";
      try {
        const exported = await this.exportArtifact(rec, fmt, { scene: rawArgs.scene !== false });
        return {
          result: {
            ok: true,
            format: fmt,
            filename: exported.filename,
            note: `已验证 ${fmt.toUpperCase()} 可正常导出，用户可在顶部「Bob 导出」菜单下载。`,
          },
          ok: true,
          mutatedScene: false,
          summary: `验证导出 ${fmt.toUpperCase()}`,
        };
      } catch (err) {
        return {
          result: { ok: false, error: err instanceof Error ? err.message : String(err) },
          ok: false,
          mutatedScene: false,
          summary: `导出 ${fmt.toUpperCase()} 失败`,
        };
      }
    }

    if (callName === "bob_reset") {
      rec.code = "";
      rec.observation = emptyBobObservation();
      rec.glbReady = false;
      rec.renderReady = false;
      rec.needsReEval = false;
      rec.revision += 1;
      rec.updatedAt = Date.now();
      this.removeSessionTempDir(rec.id);
      return {
        result: { ok: true, message: "已清空当前 Bob 场景。" },
        ok: true,
        mutatedScene: true,
        summary: "已清空 Bob 场景",
      };
    }

    return {
      result: { ok: false, error: `未知的 Bob 工具：${callName}` },
      ok: false,
      mutatedScene: false,
      summary: `未知工具 ${callName}`,
    };
  }
}

export const GEMINI_BOB_TOOLS = [
  {
    type: "function" as const,
    name: "bob_eval",
    description: "运行 Bob-Pipe (.pipe) 脚本求值并生成 3D 场景与水密诊断 JSON（米制 Z-up）。",
    parameters: {
      type: "object",
      properties: {
        code: {
          type: "string",
          description: "完整的 Bob-Pipe 脚本或要追加的语句。",
        },
        replace: {
          type: "boolean",
          description:
            "为 true 时替换整个脚本（新建整场模型时使用）；为 false 时追加到当前脚本末尾（在已有场景上优化或修改部分零件时强烈推荐；未显式传入且当前场景非空时默认为 false）。",
        },
      },
      required: ["code"],
    },
  },
  {
    type: "function" as const,
    name: "bob_spec",
    description: "查阅 Bob-Pipe 官方语言规范（默认核心语法，也可查询专项主题）。",
    parameters: {
      type: "object",
      properties: {
        topic: {
          type: "string",
          enum: ["materials", "scene", "anim", "rig", "sculta", "cli", "all"],
          description: "规范主题。",
        },
      },
    },
  },
  {
    type: "function" as const,
    name: "bob_inspect",
    description: "检查当前 Bob 场景零件诊断信息，或使用 bob inspect 检查已导入的 STL/OBJ 文件。",
    parameters: {
      type: "object",
      properties: {
        asset: {
          type: "string",
          description: "可选：已导入到当前会话的 STL/OBJ 文件名。",
        },
        includeCode: {
          type: "boolean",
          description: "可选：为 true 时返回当前场景完整 Bob-Pipe 脚本，避免长脚本被截断时误改。",
        },
      },
    },
  },
  {
    type: "function" as const,
    name: "bob_render",
    description: "使用 Bob 内置 CPU 路径追踪器渲染当前场景 PNG。",
    parameters: {
      type: "object",
      properties: {
        quality: {
          type: "string",
          enum: ["preview", "high"],
          description: "preview=400px 8spp 快速预览；high=800x600 高质量光追。",
        },
        spp: {
          type: "number",
          description: "采样数（可选，high 模式默认 32）。",
        },
      },
    },
  },
  {
    type: "function" as const,
    name: "bob_export",
    description: "验证 Bob 当前场景是否可正常导出为指定格式（pipe/glb/stl/obj/3mf/png/gif/y4m）。",
    parameters: {
      type: "object",
      properties: {
        format: {
          type: "string",
          enum: ["pipe", "glb", "stl", "obj", "3mf", "png", "gif", "y4m"],
        },
        scene: {
          type: "boolean",
          description: "导出 GLB 等格式时是否包含全部零件、灯光与相机（默认 true）。",
        },
      },
      required: ["format"],
    },
  },
  {
    type: "function" as const,
    name: "bob_reset",
    description: "清空当前 Bob 场景脚本与临时文件。",
    parameters: {
      type: "object",
      properties: {},
    },
  },
];

export const OPENAI_BOB_TOOLS = GEMINI_BOB_TOOLS.map((tool) => ({
  type: "function" as const,
  function: {
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
  },
}));

export const bobEngine = new BobEngineManager();

export interface EngineCoordinatorDeps {
  getActiveEngine: () => ModelingEngine;
  setActiveEngine: (engine: ModelingEngine) => void;
  hibernateSculta: () => void;
  wakeSculta: () => Promise<void>;
  getScultaRuntimeInfo: () => { state: EngineRuntimeState; version: string; sessionCount: number };
}

export function registerBobRoutes(app: Express, deps: EngineCoordinatorDeps): void {
  const buildStatus = (): EnginesStatus => {
    const scultaInfo = deps.getScultaRuntimeInfo();
    return {
      activeEngine: deps.getActiveEngine(),
      sculta: scultaInfo,
      bob: {
        state: bobEngine.getState(),
        version: bobEngine.getVersion(),
        installed: bobEngine.isInstalled(),
        sessionCount: bobEngine.getSessionCount(),
        activeProcesses: bobEngine.getActiveProcessCount(),
      },
    };
  };

  app.get("/api/engines/status", (_req: Request, res: Response) => {
    res.json(buildStatus());
  });

  app.post("/api/engines/switch", async (req: Request, res: Response) => {
    try {
      const target = req.body?.engine;
      if (target !== "sculta" && target !== "bob") {
        res.status(400).json({ error: "不支持的建模引擎，可选：sculta | bob。" });
        return;
      }
      if (target === "bob") {
        deps.hibernateSculta();
        bobEngine.wake();
        await bobEngine.ensureInstalled();
        deps.setActiveEngine("bob");
      } else {
        bobEngine.hibernate();
        await deps.wakeSculta();
        deps.setActiveEngine("sculta");
      }
      res.json(buildStatus());
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get("/api/bob/state", (req: Request, res: Response) => {
    const rec = bobEngine.getOrCreateSession(extractSessionId(req));
    res.json(bobEngine.buildSnapshot(rec));
  });

  app.get("/api/bob/skill", async (_req: Request, res: Response) => {
    try {
      deps.hibernateSculta();
      deps.setActiveEngine("bob");
      const info = await bobEngine.getSkillInfo();
      res.json(info);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get("/api/bob/version", (_req: Request, res: Response) => {
    res.json({
      installed: bobEngine.isInstalled(),
      version: bobEngine.getVersion(),
      state: bobEngine.getState(),
    });
  });

  app.get("/api/bob/update/check", async (req: Request, res: Response) => {
    try {
      const force = req.query.force === "1" || req.query.force === "true";
      const result = await bobEngine.checkLatestRelease(force);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/bob/update", async (_req: Request, res: Response) => {
    try {
      const result = await bobEngine.updateBinaryFromGithub();
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/bob/update/ensure", async (req: Request, res: Response) => {
    try {
      const minVersion = typeof req.body?.minVersion === "string" ? req.body.minVersion : undefined;
      const result = await bobEngine.ensureMinVersion(minVersion);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/bob/eval", async (req: Request, res: Response) => {
    try {
      deps.hibernateSculta();
      deps.setActiveEngine("bob");
      const rec = bobEngine.getOrCreateSession(extractSessionId(req));
      const code = typeof req.body?.code === "string" ? req.body.code : "";
      const strict = typeof req.body?.strict === "boolean" ? req.body.strict : true;
      const params = req.body?.params;
      if (!code.trim()) {
        res.status(400).json({ error: "请输入 Bob-Pipe 脚本代码。" });
        return;
      }
      const { observation } = await bobEngine.evalCode(rec, code, { strict, params });
      const snapshot = bobEngine.buildSnapshot(rec);
      res.json({ ...snapshot, observation });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/bob/render", async (req: Request, res: Response) => {
    try {
      deps.hibernateSculta();
      deps.setActiveEngine("bob");
      const rec = bobEngine.getOrCreateSession(extractSessionId(req));
      const quality = req.body?.quality === "high" ? "high" : "preview";
      const spp = typeof req.body?.spp === "number" ? req.body.spp : undefined;
      const width = typeof req.body?.width === "number" ? req.body.width : undefined;
      const height = typeof req.body?.height === "number" ? req.body.height : undefined;
      const rendered = await bobEngine.renderImage(rec, { quality, spp, width, height });
      res.json({
        ok: true,
        quality: rendered.quality,
        elapsedMs: rendered.elapsedMs,
        snapshot: bobEngine.buildSnapshot(rec),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get("/api/bob/render-image", async (req: Request, res: Response) => {
    try {
      const rec = bobEngine.getOrCreateSession(extractSessionId(req));
      let renderPath = bobEngine.getRenderPathIfReady(rec);
      if (!renderPath && rec.code.trim()) {
        deps.hibernateSculta();
        deps.setActiveEngine("bob");
        const rendered = await bobEngine.renderImage(rec, { quality: "preview" });
        renderPath = rendered.renderPath;
      }
      if (!renderPath) {
        res.status(404).json({ error: "尚无渲染图像。" });
        return;
      }
      res.setHeader("Content-Type", "image/png");
      res.setHeader("Cache-Control", "no-store");
      res.sendFile(renderPath);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/bob/reset", async (req: Request, res: Response) => {
    try {
      deps.hibernateSculta();
      deps.setActiveEngine("bob");
      const rec = bobEngine.getOrCreateSession(extractSessionId(req));
      const presetId = typeof req.body?.presetId === "string" ? req.body.presetId : "";
      if (presetId) {
        const presetCode = bobEngine.readPresetCode(presetId);
        if (!presetCode) {
          res.status(404).json({ error: `未找到 Bob 预设：${presetId}` });
          return;
        }
        await bobEngine.evalCode(rec, presetCode, { strict: false });
      } else {
        rec.code = "";
        rec.observation = { ok: true, elapsed_ms: 0, parts: {}, warnings: [], log: [] };
        rec.glbReady = false;
        rec.renderReady = false;
        rec.needsReEval = false;
        rec.revision += 1;
        rec.updatedAt = Date.now();
      }
      res.json(bobEngine.buildSnapshot(rec));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/bob/import", async (req: Request, res: Response) => {
    try {
      deps.hibernateSculta();
      deps.setActiveEngine("bob");
      const rec = bobEngine.getOrCreateSession(extractSessionId(req));
      const rawName = typeof req.body?.filename === "string" ? req.body.filename : "";
      const contentBase64 =
        typeof req.body?.contentBase64 === "string" ? req.body.contentBase64 : "";
      const contentText =
        typeof req.body?.contentText === "string" ? req.body.contentText : "";
      const safeName = sanitizeFilename(rawName);
      const ext = path.extname(safeName).toLowerCase();

      if (!ALLOWED_IMPORT_EXTS.has(ext)) {
        res.status(400).json({
          error: "Bob 仅支持导入 .pipe 脚本以及 .obj / .stl 三维网格文件。",
        });
        return;
      }

      if (ext === ".pipe") {
        const text =
          contentText ||
          (contentBase64 ? Buffer.from(contentBase64, "base64").toString("utf8") : "");
        if (!text.trim()) {
          res.status(400).json({ error: "导入的 .pipe 脚本内容为空。" });
          return;
        }
        await bobEngine.evalCode(rec, text, { strict: false });
        res.json({
          ok: true,
          kind: "pipe",
          filename: safeName,
          snapshot: bobEngine.buildSnapshot(rec),
        });
        return;
      }

      if (!contentBase64) {
        res.status(400).json({ error: "缺少二进制文件数据。" });
        return;
      }
      const buf = Buffer.from(contentBase64.replace(/^data:[^;]+;base64,/, ""), "base64");
      if (buf.length === 0 || buf.length > MAX_BOB_ASSET_BYTES) {
        res.status(400).json({ error: "导入文件为空或超过 14MB 上限。" });
        return;
      }
      if (!rec.assets.has(safeName) && rec.assets.size >= MAX_BOB_ASSETS_PER_SESSION) {
        res.status(400).json({
          error: `单会话最多导入 ${MAX_BOB_ASSETS_PER_SESSION} 个外部网格文件。`,
        });
        return;
      }
      rec.assets.set(safeName, buf);
      rec.updatedAt = Date.now();
      const diagnostics = await bobEngine.inspectAssetMesh(rec, safeName);
      const snippet = `${safeName.replace(/\.[^.]+$/, "").replace(/[^a-zA-Z0-9_]/g, "_")} = load("${safeName}")`;
      res.json({
        ok: true,
        kind: "mesh",
        filename: safeName,
        diagnostics,
        snippet,
        snapshot: bobEngine.buildSnapshot(rec),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get("/api/bob/export/:format", async (req: Request, res: Response) => {
    try {
      const rec = bobEngine.getOrCreateSession(extractSessionId(req));
      const format = String(req.params.format || "").toLowerCase();
      const scene = req.query.scene !== "0" && req.query.scene !== "false";
      const quality = req.query.quality === "high" ? "high" : "preview";
      const download = req.query.download === "1" || req.query.download === "true";
      const frames = typeof req.query.frames === "string" ? Number(req.query.frames) : undefined;
      const fps = typeof req.query.fps === "string" ? Number(req.query.fps) : undefined;
      const viewRaw =
        typeof req.query.view === "string" ? req.query.view.trim().toLowerCase() : "";
      const view = ALLOWED_BOB_VIEWS.has(viewRaw as BobViewName)
        ? (viewRaw as BobViewName)
        : undefined;
      const sizeNum = typeof req.query.size === "string" ? Number(req.query.size) : undefined;
      const pixelSize =
        typeof sizeNum === "number" && Number.isFinite(sizeNum)
          ? Math.min(1024, Math.max(256, Math.round(sizeNum)))
          : undefined;

      const rawSet = req.query.set;
      const setParams = Array.isArray(rawSet)
        ? rawSet.map((v) => String(v))
        : typeof rawSet === "string"
          ? [rawSet]
          : undefined;

      if (format !== "pipe") {
        deps.hibernateSculta();
        deps.setActiveEngine("bob");
      }

      const exported = await bobEngine.exportArtifact(rec, format, {
        scene,
        quality,
        frames,
        fps,
        view,
        pixelSize,
        params: setParams,
      });
      res.setHeader("Content-Type", exported.mimeType);
      res.setHeader("Cache-Control", "no-store");
      if (download) {
        res.setHeader("Content-Disposition", `attachment; filename="${exported.filename}"`);
      }
      if (exported.buffer) {
        res.send(exported.buffer);
      } else if (exported.filePath) {
        res.sendFile(exported.filePath);
      } else {
        res.status(500).json({ error: "导出产物为空。" });
      }
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/bob/inspect-asset", async (req: Request, res: Response) => {
    try {
      const rec = bobEngine.getOrCreateSession(extractSessionId(req));
      const filename = typeof req.body?.filename === "string" ? req.body.filename.trim() : "";
      if (!filename) {
        res.status(400).json({ error: "请提供需要检查的资产文件名。" });
        return;
      }
      const diagnostics = await bobEngine.inspectAssetMesh(rec, filename);
      res.json({ ok: true, filename, diagnostics });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/bob/convert", async (req: Request, res: Response) => {
    try {
      const rec = bobEngine.getOrCreateSession(extractSessionId(req));
      const filename = typeof req.body?.filename === "string" ? req.body.filename.trim() : "";
      const contentBase64 =
        typeof req.body?.contentBase64 === "string" ? req.body.contentBase64 : "";
      const outputFormat =
        typeof req.body?.outputFormat === "string" ? req.body.outputFormat.trim() : "";
      const fromUnit =
        typeof req.body?.fromUnit === "string" ? req.body.fromUnit.trim().toLowerCase() : undefined;
      const toUnit =
        typeof req.body?.toUnit === "string" ? req.body.toUnit.trim().toLowerCase() : undefined;
      if (!filename || !contentBase64 || !outputFormat) {
        res.status(400).json({ error: "缺少待转换文件或目标格式。" });
        return;
      }
      const buf = Buffer.from(contentBase64.replace(/^data:[^;]+;base64,/, ""), "base64");
      if (buf.length === 0 || buf.length > MAX_BOB_ASSET_BYTES) {
        res.status(400).json({ error: "文件为空或超过 14MB 上限。" });
        return;
      }
      const converted = await bobEngine.convertMeshFile(rec, {
        filename,
        buffer: buf,
        outputFormat,
        fromUnit,
        toUnit,
      });
      res.json({
        ok: true,
        filename: converted.filename,
        mimeType: converted.mimeType,
        bytes: converted.buffer.length,
        dataBase64: converted.buffer.toString("base64"),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post("/api/bob/rollback", async (req: Request, res: Response) => {
    try {
      const rec = bobEngine.getOrCreateSession(extractSessionId(req));
      const checkpointId =
        typeof req.body?.checkpointId === "string" ? req.body.checkpointId.trim() : "";
      if (!checkpointId) {
        res.status(400).json({ error: "缺少 checkpointId 参数。" });
        return;
      }
      const ckpt = bobEngine.getCheckpoint(checkpointId, rec.id);
      if (!ckpt) {
        res.status(404).json({ error: "未找到对应的 Bob 检查点。" });
        return;
      }
      deps.hibernateSculta();
      deps.setActiveEngine("bob");
      if (ckpt.code.trim()) {
        await bobEngine.evalCode(rec, ckpt.code, { strict: false });
      } else {
        rec.code = "";
        rec.observation = emptyBobObservation();
        rec.glbReady = false;
        rec.renderReady = false;
        rec.revision += 1;
      }
      res.json({ ok: true, ...bobEngine.buildSnapshot(rec) });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });
}
