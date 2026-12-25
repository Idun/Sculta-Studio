import { isEnglishLocale } from "./i18n";
import type { ModelingEngine, ScultaUnit } from "../types";

export interface ProjectTabRecord {
  id: string;
  sessionId: string;
  title: string;
  engine: ModelingEngine;
  unit: ScultaUnit;
  activeLibraryProjectId: string | null;
  activeThreadId: string;
  threadIds: string[];
  createdAt: number;
  updatedAt: number;
}

const PROJECT_TABS_STORAGE_KEY = "sculta_studio_project_tabs";
const ACTIVE_PROJECT_ID_STORAGE_KEY = "sculta_studio_active_project_id";
const SIDEBAR_COLLAPSED_STORAGE_KEY = "sculta_studio_sidebar_collapsed";
const MAX_OPEN_TABS = 12;

export function createProjectTabId(): string {
  return `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function createProjectSessionId(): string {
  return `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

export function createProjectThreadId(): string {
  return `t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function getNextProjectTitle(existing: ProjectTabRecord[]): string {
  const en = isEnglishLocale();
  const basePrefix = en ? "Project" : "工程";
  const used = new Set(existing.map((tab) => tab.title.trim()));
  let idx = 1;
  while (used.has(`${basePrefix} ${idx}`)) {
    idx += 1;
  }
  return `${basePrefix} ${idx}`;
}

export function createProjectTab(options?: {
  sessionId?: string;
  title?: string;
  engine?: ModelingEngine;
  unit?: ScultaUnit;
  activeLibraryProjectId?: string | null;
  activeThreadId?: string;
  threadIds?: string[];
  existingTabs?: ProjectTabRecord[];
}): ProjectTabRecord {
  const now = Date.now();
  const threadId = options?.activeThreadId || createProjectThreadId();
  const title =
    options?.title?.trim() || getNextProjectTitle(options?.existingTabs || []);
  const threadIds = options?.threadIds
    ? Array.from(new Set(options.threadIds.filter(Boolean)))
    : [];
  return {
    id: createProjectTabId(),
    sessionId: options?.sessionId || createProjectSessionId(),
    title: title.slice(0, 48),
    engine: options?.engine === "bob" ? "bob" : "sculta",
    unit: options?.unit || (options?.engine === "bob" ? "m" : "mm"),
    activeLibraryProjectId: options?.activeLibraryProjectId ?? null,
    activeThreadId: threadId,
    threadIds,
    createdAt: now,
    updatedAt: now,
  };
}

function sanitizeTabRecord(raw: unknown): ProjectTabRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Partial<ProjectTabRecord>;
  if (typeof item.id !== "string" || !item.id.trim()) return null;
  if (
    typeof item.sessionId !== "string" ||
    !/^[a-zA-Z0-9_-]{8,64}$/.test(item.sessionId.trim())
  ) {
    return null;
  }
  const title =
    typeof item.title === "string" && item.title.trim()
      ? item.title.trim().slice(0, 48)
      : isEnglishLocale()
        ? "Project 1"
        : "工程 1";
  const engine: ModelingEngine = item.engine === "bob" ? "bob" : "sculta";
  const validUnits: ScultaUnit[] = ["m", "cm", "mm", "um", "in", "ft"];
  const unit: ScultaUnit =
    typeof item.unit === "string" && validUnits.includes(item.unit as ScultaUnit)
      ? (item.unit as ScultaUnit)
      : engine === "bob"
        ? "m"
        : "mm";
  const activeThreadId =
    typeof item.activeThreadId === "string" && item.activeThreadId.trim()
      ? item.activeThreadId.trim()
      : createProjectThreadId();
  const threadIds = Array.isArray(item.threadIds)
    ? Array.from(
        new Set(
          item.threadIds.filter((tid): tid is string => typeof tid === "string" && tid.trim().length > 0)
        )
      )
    : [];
  const now = Date.now();
  return {
    id: item.id.trim(),
    sessionId: item.sessionId.trim(),
    title,
    engine,
    unit,
    activeLibraryProjectId:
      typeof item.activeLibraryProjectId === "string" && item.activeLibraryProjectId.trim()
        ? item.activeLibraryProjectId.trim()
        : null,
    activeThreadId,
    threadIds,
    createdAt: typeof item.createdAt === "number" && Number.isFinite(item.createdAt) ? item.createdAt : now,
    updatedAt: typeof item.updatedAt === "number" && Number.isFinite(item.updatedAt) ? item.updatedAt : now,
  };
}

export function loadStoredProjectTabs(fallback: {
  sessionId: string;
  engine: ModelingEngine;
  libraryProjectId: string | null;
  threadIds: string[];
}): ProjectTabRecord[] {
  try {
    const raw = window.localStorage.getItem(PROJECT_TABS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const clean = parsed
          .map(sanitizeTabRecord)
          .filter((tab): tab is ProjectTabRecord => tab !== null)
          .slice(0, MAX_OPEN_TABS);
        if (clean.length > 0) {
          // Ensure every tab has a unique backend sessionId
          const seenSessions = new Set<string>();
          return clean.map((tab) => {
            if (seenSessions.has(tab.sessionId)) {
              return { ...tab, sessionId: createProjectSessionId() };
            }
            seenSessions.add(tab.sessionId);
            return tab;
          });
        }
      }
    }
  } catch {
    // Ignore storage read errors and fall back to a migrated primary tab
  }

  return [
    createProjectTab({
      sessionId: fallback.sessionId,
      engine: fallback.engine,
      activeLibraryProjectId: fallback.libraryProjectId,
      threadIds: fallback.threadIds,
      existingTabs: [],
    }),
  ];
}

export function saveStoredProjectTabs(tabs: ProjectTabRecord[]): void {
  try {
    window.localStorage.setItem(
      PROJECT_TABS_STORAGE_KEY,
      JSON.stringify(tabs.slice(0, MAX_OPEN_TABS))
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function loadActiveProjectTabId(tabs: ProjectTabRecord[]): string {
  try {
    const saved = window.localStorage.getItem(ACTIVE_PROJECT_ID_STORAGE_KEY)?.trim();
    if (saved && tabs.some((tab) => tab.id === saved)) {
      return saved;
    }
  } catch {
    // Ignore storage read errors
  }
  return tabs[0]?.id || "";
}

export function saveActiveProjectTabId(tabId: string): void {
  try {
    window.localStorage.setItem(ACTIVE_PROJECT_ID_STORAGE_KEY, tabId);
  } catch {
    // Ignore storage errors
  }
}

export function loadSidebarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveSidebarCollapsed(collapsed: boolean): void {
  try {
    window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, collapsed ? "1" : "0");
  } catch {
    // Ignore storage errors
  }
}
