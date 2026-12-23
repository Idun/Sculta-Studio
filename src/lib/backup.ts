import type {
  ChatImage,
  ChatMessage,
  ChatThread,
  ModelingEngine,
  ScultaUnit,
  ToolTraceEntry,
} from "../types";
import { isEnglishLocale } from "./i18n";

export const BACKUP_FORMAT = "sculta-studio-backup";
export const BACKUP_VERSION = 1;
export const MAX_BACKUP_BYTES = 25 * 1024 * 1024;
export const MAX_IMPORTED_THREADS = 30;

const VALID_UNITS = new Set<ScultaUnit>(["m", "cm", "mm", "um", "in", "ft"]);
const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;

export interface ProjectBackupPayload {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  exportedAt: string;
  scriptCode: string;
  engine?: ModelingEngine;
  bobCode?: string;
  unit: ScultaUnit;
  strictMode: boolean;
  modelPresetId?: string;
  activeThreadId?: string;
  threads: ChatThread[];
}

export interface ParsedProjectBackup {
  exportedAt?: string;
  engine?: ModelingEngine;
  hasScriptCode: boolean;
  scriptCode: string;
  hasBobCode: boolean;
  bobCode: string;
  unit?: ScultaUnit;
  strictMode?: boolean;
  modelPresetId?: string;
  activeThreadId?: string;
  threads: ChatThread[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeUnit(value: unknown): ScultaUnit | undefined {
  if (typeof value === "string" && VALID_UNITS.has(value as ScultaUnit)) {
    return value as ScultaUnit;
  }
  return undefined;
}

function sanitizeImage(raw: unknown): ChatImage | null {
  if (!isPlainObject(raw)) return null;
  if (
    typeof raw.id !== "string" ||
    typeof raw.name !== "string" ||
    typeof raw.mimeType !== "string" ||
    typeof raw.data !== "string" ||
    typeof raw.previewUrl !== "string"
  ) {
    return null;
  }
  if (!SAFE_DATA_IMAGE_RE.test(raw.previewUrl)) return null;
  if (!/^image\/(?:png|jpeg|jpg|webp|gif)$/i.test(raw.mimeType)) return null;
  return {
    id: raw.id,
    name: raw.name.slice(0, 120),
    mimeType: raw.mimeType,
    data: raw.data,
    previewUrl: raw.previewUrl,
  };
}

function sanitizeToolTrace(raw: unknown): ToolTraceEntry | null {
  if (!isPlainObject(raw)) return null;
  if (typeof raw.tool !== "string" || typeof raw.summary !== "string") return null;
  return {
    tool: raw.tool.slice(0, 80),
    summary: raw.summary.slice(0, 300),
    ok: Boolean(raw.ok),
    elapsedMs: typeof raw.elapsedMs === "number" && Number.isFinite(raw.elapsedMs) ? raw.elapsedMs : 0,
    detail: typeof raw.detail === "string" ? raw.detail.slice(0, 2000) : undefined,
  };
}

function sanitizeMessage(raw: unknown, fallbackIndex: number): ChatMessage | null {
  if (!isPlainObject(raw)) return null;
  const role = raw.role;
  if (role !== "user" && role !== "assistant") return null;
  const text = typeof raw.text === "string" ? raw.text : "";
  const id = typeof raw.id === "string" && raw.id.trim() ? raw.id : `m_${fallbackIndex}`;

  const images = Array.isArray(raw.images)
    ? raw.images.map(sanitizeImage).filter((img): img is ChatImage => img !== null)
    : undefined;

  const toolTrace = Array.isArray(raw.toolTrace)
    ? raw.toolTrace
        .map(sanitizeToolTrace)
        .filter((entry): entry is ToolTraceEntry => entry !== null)
    : undefined;

  return {
    id,
    role,
    text,
    ...(images && images.length > 0 ? { images } : {}),
    ...(toolTrace && toolTrace.length > 0 ? { toolTrace } : {}),
    ...(typeof raw.model === "string" ? { model: raw.model.slice(0, 80) } : {}),
    ...(typeof raw.fallbackUsed === "boolean" ? { fallbackUsed: raw.fallbackUsed } : {}),
    ...(typeof raw.elapsedMs === "number" && Number.isFinite(raw.elapsedMs)
      ? { elapsedMs: raw.elapsedMs }
      : {}),
    ...(typeof raw.error === "boolean" ? { error: raw.error } : {}),
  };
}

function deriveTitle(messages: ChatMessage[]): string {
  const en = isEnglishLocale();
  const firstUser = messages.find((m) => m.role === "user");
  if (!firstUser) return en ? "New Chat" : "新对话";
  const raw = firstUser.text.trim();
  if (!raw) {
    return firstUser.images && firstUser.images.length > 0
      ? en
        ? `Image modeling (${firstUser.images.length})`
        : `图片建模 (${firstUser.images.length} 张)`
      : en
        ? "New Chat"
        : "新对话";
  }
  return raw.length > 22 ? `${raw.slice(0, 22)}...` : raw;
}

function sanitizeThread(raw: unknown, fallbackIndex: number): ChatThread | null {
  if (!isPlainObject(raw) || !Array.isArray(raw.messages)) return null;
  const messages = raw.messages
    .map((m, idx) => sanitizeMessage(m, idx))
    .filter((m): m is ChatMessage => m !== null);
  if (messages.length === 0) return null;

  const id =
    typeof raw.id === "string" && raw.id.trim()
      ? raw.id
      : `t_import_${Date.now().toString(36)}_${fallbackIndex}`;
  const title =
    typeof raw.title === "string" && raw.title.trim()
      ? raw.title.slice(0, 60)
      : deriveTitle(messages);
  const updatedAt =
    typeof raw.updatedAt === "number" && Number.isFinite(raw.updatedAt)
      ? raw.updatedAt
      : Date.now();

  return { id, title, updatedAt, messages };
}

export function createProjectBackup(params: {
  threads: ChatThread[];
  activeThreadId: string;
  activeMessages: ChatMessage[];
  scriptCode: string;
  engine?: ModelingEngine;
  bobCode?: string;
  unit: ScultaUnit;
  strictMode: boolean;
  modelPresetId?: string;
}): ProjectBackupPayload {
  const mergedThreads: ChatThread[] = params.threads.map((t) => ({ ...t }));

  if (params.activeMessages.length > 0) {
    const title = deriveTitle(params.activeMessages);
    const now = Date.now();
    const idx = mergedThreads.findIndex((t) => t.id === params.activeThreadId);
    if (idx === -1) {
      mergedThreads.unshift({
        id: params.activeThreadId,
        title,
        updatedAt: now,
        messages: params.activeMessages,
      });
    } else {
      mergedThreads[idx] = {
        ...mergedThreads[idx],
        title,
        updatedAt: Math.max(mergedThreads[idx].updatedAt, now),
        messages: params.activeMessages,
      };
    }
  }

  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    ...(params.engine ? { engine: params.engine } : {}),
    scriptCode: params.scriptCode,
    ...(typeof params.bobCode === "string" && params.bobCode.trim()
      ? { bobCode: params.bobCode }
      : {}),
    unit: normalizeUnit(params.unit) || "mm",
    strictMode: Boolean(params.strictMode),
    ...(params.modelPresetId ? { modelPresetId: params.modelPresetId } : {}),
    ...(params.activeMessages.length > 0 ? { activeThreadId: params.activeThreadId } : {}),
    threads: mergedThreads.slice(0, MAX_IMPORTED_THREADS),
  };
}

export function downloadProjectBackup(payload: ProjectBackupPayload): string {
  const datePart = payload.exportedAt.slice(0, 10) || new Date().toISOString().slice(0, 10);
  const prefix = payload.engine === "bob" ? "Bob" : "sculta";
  const filename = `${prefix}-project-backup-${datePart}.json`;
  const json = JSON.stringify(payload, null, 2);
  const blob = new Blob([json], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}

export function parseProjectBackup(rawText: string): ParsedProjectBackup {
  const en = isEnglishLocale();
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error(en ? "Backup file is not valid JSON." : "备份文件不是有效的 JSON 格式。");
  }

  if (!isPlainObject(parsed)) {
    throw new Error(
      en
        ? "Invalid backup structure. Select a JSON file exported by Sculta Studio."
        : "备份文件结构无效，请选择 Sculta Studio 导出的 JSON 文件。",
    );
  }

  if (parsed.format !== undefined && parsed.format !== BACKUP_FORMAT) {
    throw new Error(
      en
        ? "Unsupported backup format. Select a backup exported by Sculta Studio."
        : "不支持的备份文件格式，请选择 Sculta Studio 导出的备份文件。",
    );
  }

  const hasThreads = Array.isArray(parsed.threads);
  const hasScriptCode = typeof parsed.scriptCode === "string";
  const hasBobCode = typeof parsed.bobCode === "string";
  const engine: ModelingEngine | undefined =
    parsed.engine === "bob" || parsed.engine === "sculta" ? parsed.engine : undefined;

  if (!hasThreads && !hasScriptCode && !hasBobCode) {
    throw new Error(
      en
        ? "No chat history or modeling script found in the backup file."
        : "备份文件中未找到对话历史或建模脚本数据。",
    );
  }

  const threads = hasThreads
    ? (parsed.threads as unknown[])
        .map((t, idx) => sanitizeThread(t, idx))
        .filter((t): t is ChatThread => t !== null)
        .slice(0, MAX_IMPORTED_THREADS)
    : [];

  return {
    exportedAt: typeof parsed.exportedAt === "string" ? parsed.exportedAt : undefined,
    engine,
    hasScriptCode,
    scriptCode: hasScriptCode ? (parsed.scriptCode as string) : "",
    hasBobCode,
    bobCode: hasBobCode ? (parsed.bobCode as string) : "",
    unit: normalizeUnit(parsed.unit),
    strictMode: typeof parsed.strictMode === "boolean" ? parsed.strictMode : undefined,
    modelPresetId:
      typeof parsed.modelPresetId === "string" ? parsed.modelPresetId : undefined,
    activeThreadId:
      typeof parsed.activeThreadId === "string" ? parsed.activeThreadId : undefined,
    threads,
  };
}
