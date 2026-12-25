import { getSessionId } from "./api";
import { isEnglishLocale } from "./i18n";
import type {
  AgentHarnessSummary,
  BobSkillInfo,
  BobSnapshot,
  BobUpdateCheckResult,
  BobUpdateResult,
  EnginesStatus,
  ModelQuotaSnapshot,
  ModelingEngine,
  ToolTraceEntry,
} from "../types";

async function bobFetch<T>(path: string, init?: RequestInit): Promise<T> {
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
        (isEnglishLocale()
          ? `Bob request failed (${response.status})`
          : `Bob 请求失败 (${response.status})`)
    );
  }
  return data;
}

export function fetchEnginesStatus(): Promise<EnginesStatus> {
  return bobFetch<EnginesStatus>("/api/engines/status");
}

export function switchModelingEngine(engine: ModelingEngine): Promise<EnginesStatus> {
  return bobFetch<EnginesStatus>("/api/engines/switch", {
    method: "POST",
    body: JSON.stringify({ engine }),
  });
}

export function fetchBobState(): Promise<BobSnapshot> {
  return bobFetch<BobSnapshot>("/api/bob/state");
}

export function fetchBobSkill(): Promise<BobSkillInfo> {
  return bobFetch<BobSkillInfo>("/api/bob/skill");
}

export function evalBobScript(params: {
  code: string;
  strict?: boolean;
  params?: Record<string, string | number | boolean>;
}): Promise<BobSnapshot> {
  return bobFetch<BobSnapshot>("/api/bob/eval", {
    method: "POST",
    body: JSON.stringify(params),
  });
}

export function renderBobScene(params: {
  quality: "preview" | "high";
  spp?: number;
  width?: number;
  height?: number;
}): Promise<{
  ok: boolean;
  quality: "preview" | "high";
  elapsedMs: number;
  snapshot: BobSnapshot;
}> {
  return bobFetch("/api/bob/render", {
    method: "POST",
    body: JSON.stringify(params),
  });
}

export function resetBobScene(presetId?: string): Promise<BobSnapshot> {
  return bobFetch<BobSnapshot>("/api/bob/reset", {
    method: "POST",
    body: JSON.stringify(presetId ? { presetId } : {}),
  });
}

export function importBobFile(params: {
  filename: string;
  contentText?: string;
  contentBase64?: string;
}): Promise<{
  ok: boolean;
  kind: "pipe" | "mesh";
  filename: string;
  snippet?: string;
  diagnostics?: Record<string, unknown>;
  snapshot: BobSnapshot;
}> {
  return bobFetch("/api/bob/import", {
    method: "POST",
    body: JSON.stringify(params),
  });
}

export function inspectBobAsset(filename: string): Promise<{
  ok: boolean;
  filename: string;
  diagnostics: Record<string, unknown>;
}> {
  return bobFetch("/api/bob/inspect-asset", {
    method: "POST",
    body: JSON.stringify({ filename }),
  });
}

export function convertBobAsset(params: {
  filename: string;
  contentBase64: string;
  outputFormat: string;
  fromUnit?: string;
  toUnit?: string;
}): Promise<{
  ok: boolean;
  filename: string;
  mimeType: string;
  bytes: number;
  dataBase64: string;
}> {
  return bobFetch("/api/bob/convert", {
    method: "POST",
    body: JSON.stringify(params),
  });
}

export function rollbackBobCheckpoint(
  checkpointId: string
): Promise<{ ok: boolean } & BobSnapshot> {
  return bobFetch("/api/bob/rollback", {
    method: "POST",
    body: JSON.stringify({ checkpointId }),
  });
}

export function fetchBobVersion(): Promise<{
  installed: boolean;
  version: string;
  state: string;
}> {
  return bobFetch("/api/bob/version");
}

export function checkBobUpdate(force = false): Promise<BobUpdateCheckResult> {
  const qs = force ? "?force=1" : "";
  return bobFetch<BobUpdateCheckResult>(`/api/bob/update/check${qs}`);
}

export function runBobUpdate(): Promise<BobUpdateResult> {
  return bobFetch<BobUpdateResult>("/api/bob/update", {
    method: "POST",
  });
}

export function ensureBobUpdate(minVersion?: string): Promise<BobUpdateResult> {
  return bobFetch<BobUpdateResult>("/api/bob/update/ensure", {
    method: "POST",
    body: JSON.stringify(minVersion ? { minVersion } : {}),
  });
}

export function buildBobGlbUrl(revision: number): string {
  const params = new URLSearchParams();
  params.set("session", getSessionId());
  params.set("scene", "1");
  params.set("r", String(revision));
  return `/api/bob/export/glb?${params.toString()}`;
}

export function buildBobRenderImageUrl(renderRevision: number): string {
  const params = new URLSearchParams();
  params.set("session", getSessionId());
  params.set("r", String(renderRevision));
  return `/api/bob/render-image?${params.toString()}`;
}

export function buildBobViewPngUrl(
  revision: number,
  view: string,
  size = 768
): string {
  const params = new URLSearchParams();
  params.set("session", getSessionId());
  params.set("view", view);
  params.set("size", String(size));
  params.set("r", String(revision));
  return `/api/bob/export/png?${params.toString()}`;
}

export function buildBobBlueprintSvgUrl(revision: number): string {
  const params = new URLSearchParams();
  params.set("session", getSessionId());
  params.set("r", String(revision));
  return `/api/bob/export/svg?${params.toString()}`;
}

export function buildBobExportUrl(
  format: string,
  options: {
    scene?: boolean;
    quality?: "preview" | "high";
    view?: string;
    size?: number;
    frames?: number;
    fps?: number;
    params?: Record<string, string | number | boolean>;
    download?: boolean;
  } = {}
): string {
  const params = new URLSearchParams();
  params.set("session", getSessionId());
  if (options.scene === false) params.set("scene", "0");
  if (options.quality) params.set("quality", options.quality);
  if (options.view) params.set("view", options.view);
  if (options.size) params.set("size", String(options.size));
  if (options.frames) params.set("frames", String(options.frames));
  if (options.fps) params.set("fps", String(options.fps));
  if (options.params) {
    for (const [k, v] of Object.entries(options.params)) {
      params.append("set", `${k}=${String(v)}`);
    }
  }
  if (options.download) params.set("download", "1");
  return `/api/bob/export/${encodeURIComponent(format)}?${params.toString()}`;
}

export interface BobAgentChatResponse {
  reply: string;
  engine: "bob";
  model: string;
  fallbackUsed: boolean;
  elapsedMs: number;
  toolTrace: ToolTraceEntry[];
  harness?: AgentHarnessSummary;
  bobSnapshot: BobSnapshot;
  quota?: ModelQuotaSnapshot;
}

export async function streamBobAgentMessage(
  params: {
    message: string;
    images?: Array<{ mimeType: string; data: string; name?: string }>;
    history: Array<{ role: "user" | "assistant"; text: string }>;
    model: string;
    thinkingLevel?: "low" | "medium" | "minimal";
    strict: boolean;
    selectedPart?: string | null;
    targetParts?: string[];
    customProvider?: {
      provider: string;
      baseUrl: string;
      model: string;
      apiKey?: string;
      supportsVision: boolean;
      allowLocal?: boolean;
    };
  },
  callbacks: {
    signal?: AbortSignal;
    onStatus?: (status: { stage?: string; text: string; turn?: number; maxTurns?: number }) => void;
    onTool?: (trace: ToolTraceEntry) => void;
    onSnapshot?: (snapshot: BobSnapshot) => void;
    onQuota?: (quota: ModelQuotaSnapshot) => void;
  }
): Promise<{
  aborted: boolean;
  response?: BobAgentChatResponse;
  snapshot?: BobSnapshot;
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
    body: JSON.stringify({ ...params, engine: "bob" }),
    signal: callbacks.signal,
  });

  if (!response.ok || !response.body) {
    const errData = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(
      errData?.error ||
        (isEnglishLocale()
          ? `Bob request failed (${response.status})`
          : `Bob 请求失败 (${response.status})`)
    );
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let donePayload: BobAgentChatResponse | undefined;
  let lastSnapshot: BobSnapshot | undefined;
  let latestQuota: ModelQuotaSnapshot | undefined;
  const traces: ToolTraceEntry[] = [];
  let streamError: string | null = null;

  const processBlock = (block: string) => {
    const lines = block.split("\n");
    let eventName = "message";
    const dataLines: string[] = [];
    for (const line of lines) {
      if (!line || line.startsWith(":")) continue;
      if (line.startsWith("event:")) eventName = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
    }
    if (dataLines.length === 0) return;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(dataLines.join("\n")) as Record<string, unknown>;
    } catch {
      return;
    }
    if (parsed.quota && typeof parsed.quota === "object") {
      latestQuota = parsed.quota as ModelQuotaSnapshot;
      callbacks.onQuota?.(latestQuota);
    }
    if (eventName === "status" && typeof parsed.text === "string") {
      callbacks.onStatus?.(
        parsed as { stage?: string; text: string; turn?: number; maxTurns?: number }
      );
    } else if (eventName === "tool") {
      const entry = parsed as unknown as ToolTraceEntry;
      traces.push(entry);
      callbacks.onTool?.(entry);
    } else if (eventName === "bob_snapshot") {
      lastSnapshot = parsed as unknown as BobSnapshot;
      callbacks.onSnapshot?.(lastSnapshot);
    } else if (eventName === "done") {
      donePayload = parsed as unknown as BobAgentChatResponse;
      if (donePayload.bobSnapshot) {
        lastSnapshot = donePayload.bobSnapshot;
      }
    } else if (eventName === "error") {
      streamError =
        typeof parsed.error === "string"
          ? parsed.error
          : isEnglishLocale()
            ? "Bob modeling stream failed."
            : "Bob 建模流式请求失败。";
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const chunks = buffer.split("\n\n");
      buffer = chunks.pop() || "";
      for (const chunk of chunks) {
        processBlock(chunk);
      }
    }
    if (buffer.trim()) processBlock(buffer);
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      return { aborted: true, snapshot: lastSnapshot, toolTrace: traces, quota: latestQuota };
    }
    throw err;
  }

  if (streamError) throw new Error(streamError);
  return {
    aborted: false,
    response: donePayload,
    snapshot: lastSnapshot,
    toolTrace: traces,
    quota: latestQuota,
  };
}
