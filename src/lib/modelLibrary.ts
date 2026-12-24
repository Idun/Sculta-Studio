import type { AssemblyParentMap } from "./assemblyHierarchy";
import { isEnglishLocale } from "./i18n";
import type { ModelingEngine, ScultaUnit } from "../types";

export interface ModelProject {
  id: string;
  title: string;
  engine: ModelingEngine;
  code: string;
  unit: ScultaUnit;
  partCount: number;
  faces: number;
  thumbnail: string | null;
  threadId: string | null;
  assemblyParents: AssemblyParentMap;
  modelingDurationMs?: number;
  createdAt: number;
  updatedAt: number;
}

export type ModelLibraryLayout = "grid" | "list";

const LIBRARY_STORAGE_KEY = "sculta_studio_model_library";
const LIBRARY_OPEN_STORAGE_KEY = "sculta_studio_library_open";
const LIBRARY_ACTIVE_ID_STORAGE_KEY = "sculta_studio_library_active_id";
const LIBRARY_LAYOUT_STORAGE_KEY = "sculta_studio_library_layout";
const MAX_SAVED_PROJECTS = 30;

export function createProjectId(): string {
  return `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function formatModelingDuration(ms?: number): string | null {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return null;
  if (ms < 1000) return `${Math.max(1, Math.round(ms))}ms`;
  const totalSec = ms / 1000;
  if (totalSec < 60) {
    return `${totalSec >= 10 ? totalSec.toFixed(1) : totalSec.toFixed(1)}s`;
  }
  const mins = Math.floor(totalSec / 60);
  const secs = Math.round(totalSec % 60);
  return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
}

export function loadLibraryPanelOpen(): boolean {
  try {
    return window.localStorage.getItem(LIBRARY_OPEN_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveLibraryPanelOpen(open: boolean): void {
  try {
    window.localStorage.setItem(LIBRARY_OPEN_STORAGE_KEY, open ? "1" : "0");
  } catch {
    // Ignore storage errors
  }
}

export function loadLibraryLayout(): ModelLibraryLayout {
  try {
    return window.localStorage.getItem(LIBRARY_LAYOUT_STORAGE_KEY) === "list" ? "list" : "grid";
  } catch {
    return "grid";
  }
}

export function saveLibraryLayout(layout: ModelLibraryLayout): void {
  try {
    window.localStorage.setItem(LIBRARY_LAYOUT_STORAGE_KEY, layout);
  } catch {
    // Ignore storage errors
  }
}

export function loadActiveLibraryProjectId(): string | null {
  try {
    const raw = window.localStorage.getItem(LIBRARY_ACTIVE_ID_STORAGE_KEY);
    return raw && raw.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
}

export function saveActiveLibraryProjectId(id: string | null): void {
  try {
    if (id) {
      window.localStorage.setItem(LIBRARY_ACTIVE_ID_STORAGE_KEY, id);
    } else {
      window.localStorage.removeItem(LIBRARY_ACTIVE_ID_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function loadModelLibrary(): ModelProject[] {
  try {
    const raw = window.localStorage.getItem(LIBRARY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ModelProject =>
        Boolean(
          item &&
            typeof item.id === "string" &&
            typeof item.title === "string" &&
            (item.engine === "sculta" || item.engine === "bob") &&
            typeof item.code === "string" &&
            typeof item.updatedAt === "number"
        )
    );
  } catch {
    return [];
  }
}

export function saveModelLibrary(projects: ModelProject[]): void {
  const trimmed = projects.slice(0, MAX_SAVED_PROJECTS);
  try {
    window.localStorage.setItem(LIBRARY_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Fallback: strip oldest thumbnails to fit within browser localStorage quota
    try {
      const compact = trimmed.map((proj, idx) =>
        idx >= 12 ? { ...proj, thumbnail: null } : proj
      );
      window.localStorage.setItem(LIBRARY_STORAGE_KEY, JSON.stringify(compact));
    } catch {
      try {
        const minimal = trimmed.slice(0, 15).map((proj) => ({ ...proj, thumbnail: null }));
        window.localStorage.setItem(LIBRARY_STORAGE_KEY, JSON.stringify(minimal));
      } catch {
        // Ignore unrecoverable quota errors
      }
    }
  }
}

export function deriveProjectTitle(params: {
  explicitTitle?: string;
  threadTitle?: string;
  code: string;
  partNames: string[];
  engine: ModelingEngine;
}): string {
  const en = isEnglishLocale();
  const explicit = params.explicitTitle?.trim();
  if (explicit) return explicit.slice(0, 48);

  const thread = params.threadTitle?.trim();
  if (thread && thread !== "新对话" && thread !== "New Chat") {
    return thread.length > 26 ? `${thread.slice(0, 26)}...` : thread;
  }

  // Try extracting leading comment title from script
  const commentMatch = params.code.match(/^\s*#\s*(.+)$/m);
  if (commentMatch && commentMatch[1]) {
    const clean = commentMatch[1].trim();
    if (clean.length >= 2 && clean.length <= 36) return clean;
  }

  if (params.partNames.length === 1) {
    return params.partNames[0];
  }
  if (params.partNames.length > 1) {
    const head = params.partNames.slice(0, 2).join(" / ");
    return params.partNames.length > 2
      ? en
        ? `${head} +${params.partNames.length - 2}`
        : `${head} 等${params.partNames.length}件`
      : head;
  }
  return params.engine === "bob"
    ? en
      ? "Bob Scene"
      : "Bob 模型工程"
    : en
      ? "Sculta Scene"
      : "Sculta 模型工程";
}
