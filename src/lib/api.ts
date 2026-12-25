import { isEnglishLocale } from "./i18n";
import type {
  AgentHarnessSummary,
  ModelQuotaSnapshot,
  ProviderPresetId,
  RenderView,
  ScultaLintProfile,
  ScultaLintReport,
  ScultaRenderMode,
  ScultaUnit,
  SkillInfo,
  StudioSnapshot,
  ToolTraceEntry,
} from "../types";

const SESSION_KEY = "sculta_studio_session_id";
let activeSessionOverride: string | null = null;

function isValidSessionId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{8,64}$/.test(id);
}

export function setActiveSessionId(sessionId: string): void {
  const clean = sessionId.trim();
  if (!isValidSessionId(clean)) return;
  activeSessionOverride = clean;
  try {
    window.localStorage.setItem(SESSION_KEY, clean);
  } catch {
    // Ignore storage errors
  }
}

export function getSessionId(): string {
  if (activeSessionOverride && isValidSessionId(activeSessionOverride)) {
    return activeSessionOverride;
  }
  try {
    let existing = window.localStorage.getItem(SESSION_KEY);
    if (!existing || !isValidSessionId(existing)) {
      existing = `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
      window.localStorage.setItem(SESSION_KEY, existing);
    }
    return existing;
  } catch {
    return "default-studio-session";
  }
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers || {});
  headers.set("x-sculta-session", getSessionId());
  if (init?.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const response = await fetch(path, { ...init, headers });
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) {
    throw new Error(
      data?.error ||
        (isEnglishLocale() ? `Request failed (${response.status})` : `请求失败 (${response.status})`),
    );
  }
  return data;
}

export interface HealthInfo {
  ok: boolean;
  hasApiKey: boolean;
  defaultModel: string;
  availableModels: string[];
  scultaVersion?: string;
  skillInstalled?: boolean;
  sceneSkillInstalled?: boolean;
  quota?: ModelQuotaSnapshot;
}

export function fetchHealth(): Promise<HealthInfo> {
  return apiFetch<HealthInfo>("/api/health");
}

export function fetchModelQuota(): Promise<ModelQuotaSnapshot> {
  return apiFetch<ModelQuotaSnapshot>("/api/models/quota");
}

export function fetchState(): Promise<StudioSnapshot> {
  return apiFetch<StudioSnapshot>("/api/state");
}

export function fetchSkill(): Promise<SkillInfo> {
  return apiFetch<SkillInfo>("/api/skill");
}

export interface ScultaUpdateCheckInfo {
  currentVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  checkedAt: number;
  updating: boolean;
  error?: string;
}

export interface ScultaUpdateResult {
  ok: boolean;
  updated: boolean;
  previousVersion: string;
  currentVersion: string;
  latestVersion: string;
  restoredSessions?: number;
  message: string;
}

export function checkScultaUpdate(force = false): Promise<ScultaUpdateCheckInfo> {
  const qs = force ? "?force=1" : "";
  return apiFetch<ScultaUpdateCheckInfo>(`/api/sculta/update/check${qs}`);
}

export function runScultaUpdate(): Promise<ScultaUpdateResult> {
  return apiFetch<ScultaUpdateResult>("/api/sculta/update", {
    method: "POST",
  });
}

export function ensureScultaUpdate(minVersion?: string): Promise<ScultaUpdateResult> {
  return apiFetch<ScultaUpdateResult>("/api/sculta/update/ensure", {
    method: "POST",
    body: JSON.stringify(minVersion ? { minVersion } : {}),
  });
}

const SEMVER_RE = /^v?(\d+)\.(\d+)(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/i;

export function compareSemver(a: string, b: string): number {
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

export function evalScript(params: {
  code: string;
  strict?: boolean;
  unit?: ScultaUnit | string;
  replace?: boolean;
  baseCode?: string;
  deltaCode?: string;
  compact?: boolean;
}): Promise<StudioSnapshot & { permissiveWarning?: string }> {
  return apiFetch<StudioSnapshot & { permissiveWarning?: string }>("/api/sculta/eval", {
    method: "POST",
    body: JSON.stringify(params),
  });
}

export function runTx(
  action: "checkpoint" | "rollback" | "undo" | "redo" | "reset",
  tag?: string,
  options?: { strict?: boolean; compact?: boolean; targetCode?: string; targetUnit?: string }
): Promise<StudioSnapshot & { message: string }> {
  return apiFetch<StudioSnapshot & { message: string }>("/api/sculta/tx", {
    method: "POST",
    body: JSON.stringify({
      action,
      tag,
      ...(options?.strict !== undefined ? { strict: options.strict } : {}),
      ...(options?.compact !== undefined ? { compact: options.compact } : {}),
      ...(typeof options?.targetCode === "string" ? { targetCode: options.targetCode } : {}),
      ...(typeof options?.targetUnit === "string" ? { targetUnit: options.targetUnit } : {}),
    }),
  });
}

export function setUnit(unit: ScultaUnit): Promise<StudioSnapshot> {
  return apiFetch<StudioSnapshot>("/api/sculta/unit", {
    method: "POST",
    body: JSON.stringify({ unit }),
  });
}

export function runScultaLint(
  profile: ScultaLintProfile = "general"
): Promise<{
  ok: boolean;
  profile: ScultaLintProfile;
  lint: ScultaLintReport | null;
  consumedHelpers: string[];
}> {
  return apiFetch("/api/sculta/lint", {
    method: "POST",
    body: JSON.stringify({ profile }),
  });
}

export interface ImportAssetResponse extends StudioSnapshot {
  assetName: string;
  partName: string;
  strictFallback: boolean;
  warning?: string;
}

export function importAssetFile(params: {
  filename: string;
  base64: string;
  unit?: ScultaUnit | string;
  replace?: boolean;
}): Promise<ImportAssetResponse> {
  return apiFetch<ImportAssetResponse>("/api/sculta/import-asset", {
    method: "POST",
    body: JSON.stringify(params),
  });
}

export interface CustomProviderRequestPayload {
  provider: ProviderPresetId;
  baseUrl: string;
  model: string;
  apiKey?: string;
  supportsVision?: boolean;
  allowLocal?: boolean;
}

export function fetchProviderModels(params: {
  provider: ProviderPresetId;
  baseUrl: string;
  apiKey?: string;
  allowLocal?: boolean;
}): Promise<{ ok: boolean; models: string[]; normalizedBaseUrl: string }> {
  return apiFetch("/api/providers/models", {
    method: "POST",
    body: JSON.stringify(params),
  });
}

export function testProviderConnection(
  params: CustomProviderRequestPayload
): Promise<{ ok: boolean; model: string; latencyMs: number; message: string }> {
  return apiFetch("/api/providers/test", {
    method: "POST",
    body: JSON.stringify(params),
  });
}

export interface AgentChatResponse {
  reply: string;
  toolTrace: ToolTraceEntry[];
  harness?: AgentHarnessSummary;
  model: string;
  fallbackUsed?: boolean;
  elapsedMs: number;
  snapshot: StudioSnapshot;
  quota?: ModelQuotaSnapshot;
  skillMode?: string;
  activeSkills?: string[];
}

export function rollbackAgentCheckpoint(checkpointId: string): Promise<StudioSnapshot & { ok: boolean }> {
  return apiFetch<StudioSnapshot & { ok: boolean }>("/api/agent/rollback", {
    method: "POST",
    body: JSON.stringify({ checkpointId }),
  });
}

export interface StreamAgentCallbacks {
  signal?: AbortSignal;
  onStatus?: (payload: {
    stage: string;
    text: string;
    turn: number;
    maxTurns?: number;
    model: string;
  }) => void;
  onTrace?: (entry: ToolTraceEntry) => void;
  onSnapshot?: (payload: {
    snapshot: StudioSnapshot;
    newParts?: string[];
    diff?: string;
    elapsedMs?: number;
  }) => void;
  onQuota?: (quota: ModelQuotaSnapshot) => void;
}

export async function streamAgentMessage(
  params: {
    message: string;
    images?: Array<{ mimeType: string; data: string; name?: string }>;
    history: Array<{ role: "user" | "assistant"; text: string }>;
    model: string;
    thinkingLevel?: "low" | "medium" | "minimal";
    strict: boolean;
    selectedPart?: string | null;
    targetParts?: string[];
    assemblyParents?: Record<string, string>;
    customProvider?: CustomProviderRequestPayload;
  },
  callbacks: StreamAgentCallbacks
): Promise<{
  aborted: boolean;
  response?: AgentChatResponse;
  snapshot?: StudioSnapshot;
  toolTrace?: ToolTraceEntry[];
  quota?: ModelQuotaSnapshot;
}> {
  const response = await fetch("/api/agent/chat/stream", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      "Cache-Control": "no-cache",
      "x-sculta-session": getSessionId(),
    },
    body: JSON.stringify(params),
    signal: callbacks.signal,
  });

  if (!response.ok || !response.body) {
    const errData = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(
      errData?.error ||
        (isEnglishLocale() ? `Request failed (${response.status})` : `请求失败 (${response.status})`),
    );
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let donePayload: AgentChatResponse | undefined;
  let wasAborted = false;
  let abortedSnapshot: StudioSnapshot | undefined;
  let abortedTrace: ToolTraceEntry[] | undefined;
  let latestQuota: ModelQuotaSnapshot | undefined;
  let lastSnapshot: StudioSnapshot | undefined;
  let streamError: string | null = null;

  const processBlock = (block: string) => {
    const lines = block.split("\n");
    let eventName = "message";
    const dataLines: string[] = [];
    for (const line of lines) {
      if (!line || line.startsWith(":")) continue; // Ignore SSE comments / keepalive heartbeats
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) return;
    const rawData = dataLines.join("\n");
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawData) as Record<string, unknown>;
    } catch {
      return;
    }

    if (parsed.quota && typeof parsed.quota === "object") {
      latestQuota = parsed.quota as ModelQuotaSnapshot;
      callbacks.onQuota?.(latestQuota);
    }

    if (eventName === "status") {
      callbacks.onStatus?.(
        parsed as { stage: string; text: string; turn: number; maxTurns?: number; model: string }
      );
    } else if (eventName === "trace" && parsed.entry) {
      callbacks.onTrace?.(parsed.entry as ToolTraceEntry);
    } else if (eventName === "snapshot" && parsed.snapshot) {
      lastSnapshot = parsed.snapshot as StudioSnapshot;
      callbacks.onSnapshot?.(
        parsed as { snapshot: StudioSnapshot; newParts?: string[]; diff?: string; elapsedMs?: number }
      );
    } else if (eventName === "quota" && parsed.quota) {
      // Already handled above
    } else if (eventName === "done") {
      donePayload = parsed as unknown as AgentChatResponse;
    } else if (eventName === "aborted") {
      wasAborted = true;
      abortedSnapshot = parsed.snapshot as StudioSnapshot | undefined;
      abortedTrace = parsed.toolTrace as ToolTraceEntry[] | undefined;
    } else if (eventName === "error") {
      streamError = String(
        parsed.error || (isEnglishLocale() ? "Modeling request failed" : "建模请求失败"),
      );
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    // Normalize CRLF/CR across chunk boundaries (keep trailing \r until next chunk)
    const normalized = buffer.replace(/\r\n/g, "\n").replace(/\r(?=\n|$)/g, (m, offset, str) =>
      offset === str.length - 1 ? m : "\n"
    );
    buffer = normalized;
    let sepIdx = buffer.indexOf("\n\n");
    while (sepIdx !== -1) {
      const block = buffer.slice(0, sepIdx);
      buffer = buffer.slice(sepIdx + 2);
      if (block.trim()) processBlock(block);
      sepIdx = buffer.indexOf("\n\n");
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) {
    const tail = buffer.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    for (const part of tail.split("\n\n")) {
      if (part.trim()) processBlock(part);
    }
  }

  if (streamError) {
    throw new Error(streamError);
  }
  if (wasAborted) {
    return {
      aborted: true,
      snapshot: abortedSnapshot ?? lastSnapshot,
      toolTrace: abortedTrace,
      quota: latestQuota,
    };
  }
  if (!donePayload) {
    const en = isEnglishLocale();
    throw new Error(
      lastSnapshot
        ? en
          ? "Connection dropped before the summary returned. The generated 3D model was preserved—retry to continue."
          : "连接在返回总结前中断，已保留刚才生成的 3D 模型，可重试继续。"
        : en
          ? "Modeling stream interrupted unexpectedly (network timeout or proxy disconnect). Please retry."
          : "建模流意外中断（未收到完成响应），可能是网络超时或代理断开，请重试。"
    );
  }
  return { aborted: false, response: donePayload, quota: latestQuota };
}

export function buildExportUrl(
  format: string,
  options?: {
    revision?: number;
    view?: RenderView;
    size?: number;
    mode?: ScultaRenderMode;
    transparent?: boolean;
    download?: boolean;
  }
): string {
  const params = new URLSearchParams();
  params.set("session", getSessionId());
  if (typeof options?.revision === "number") params.set("rev", String(options.revision));
  if (options?.view) params.set("view", options.view);
  if (options?.size) params.set("size", String(options.size));
  if (options?.mode && options.mode !== "shaded") params.set("mode", options.mode);
  if (options?.transparent) params.set("transparent", "1");
  if (options?.download) params.set("download", "1");
  return `/api/sculta/export/${encodeURIComponent(format)}?${params.toString()}`;
}
