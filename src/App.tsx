import { useEffect, useRef, useState } from "react";
import { QiLoader, QiSidebarLeftOpen } from "qingicon-react";
import { AgentPanel, MODEL_OPTIONS } from "./components/AgentPanel";
import { BobCodePanel } from "./components/BobCodePanel";
import { BobExportMenu } from "./components/BobExportMenu";
import { BobInspectPanel } from "./components/BobInspectPanel";
import { BobSkillPanel } from "./components/BobSkillPanel";
import { BobUpdateButton } from "./components/BobUpdateButton";
import { CodePanel } from "./components/CodePanel";
import { EngineSwitcher } from "./components/EngineSwitcher";
import { ExportMenu } from "./components/ExportMenu";
import { ImageModelingPanel, type ImageRunOutcome } from "./components/ImageModelingPanel";
import { InspectPanel } from "./components/InspectPanel";
import { ModelLibraryPanel } from "./components/ModelLibraryPanel";
import {
  computeModelingProgressPercent,
  normalizeProgressStage,
} from "./components/ModelingProgressBar";
import { ProjectTabsBar } from "./components/ProjectTabsBar";
import { ScultaUpdateButton } from "./components/ScultaUpdateButton";
import { SettingsMenu, type SettingsOpenSignal } from "./components/SettingsMenu";
import { ShortcutsButton } from "./components/ShortcutsModal";
import { SkillDocsView } from "./components/SkillDocsView";
import {
  Viewport3D,
  type PartTransformPayload,
  type ViewportActions,
} from "./components/Viewport3D";
import { WorkspaceHubOverlay, WorkspaceToolBar } from "./components/WorkspaceSidebar";
import {
  evalScript,
  fetchModelQuota,
  fetchSkill,
  fetchState,
  getSessionId,
  importAssetFile,
  rollbackAgentCheckpoint,
  runTx,
  setActiveSessionId,
  streamAgentMessage,
  setUnit as updateSessionUnit,
} from "./lib/api";
import {
  createProjectTab,
  createProjectThreadId,
  loadActiveProjectTabId,
  loadStoredProjectTabs,
  saveActiveProjectTabId,
  saveStoredProjectTabs,
  type ProjectTabRecord,
} from "./lib/projectTabs";
import {
  buildTransformScriptSync,
  invertAffineTransform,
  isPureAffineTransform,
} from "./lib/transformSync";
import {
  buildBobBlueprintSvgUrl,
  buildBobGlbUrl,
  buildBobRenderImageUrl,
  buildBobViewPngUrl,
  evalBobScript,
  fetchBobState,
  fetchEnginesStatus,
  importBobFile,
  renderBobScene,
  resetBobScene,
  rollbackBobCheckpoint,
  streamBobAgentMessage,
  switchModelingEngine,
} from "./lib/bobApi";
import {
  MAX_BACKUP_BYTES,
  createProjectBackup,
  downloadProjectBackup,
  parseProjectBackup,
} from "./lib/backup";
import {
  inferAssemblyParents,
  loadAssemblyParents,
  reconcileAssemblyParents,
  renamePartInHierarchy,
  reparentPart,
  saveAssemblyParents,
  type AssemblyParentMap,
} from "./lib/assemblyHierarchy";
import {
  createProjectId,
  deriveProjectTitle,
  loadActiveLibraryProjectId,
  loadLibraryPanelOpen,
  loadModelLibrary,
  saveActiveLibraryProjectId,
  saveLibraryPanelOpen,
  saveModelLibrary,
  type ModelProject,
} from "./lib/modelLibrary";
import { isEnglishLocale, useI18n } from "./lib/i18n";
import {
  createApiCardId,
  getProviderPreset,
  isValidCustomProviderConfig,
  normalizeCardModels,
  PROVIDER_PRESETS,
} from "./lib/providers";
import type {
  ActiveModelSource,
  ActiveTab,
  BobSnapshot,
  ChatImage,
  ChatMessage,
  ChatThread,
  CustomApiCard,
  CustomProviderConfig,
  EnginesStatus,
  ModelQuotaSnapshot,
  ModelingEngine,
  ModelingProgressState,
  ProviderPresetId,
  RenderView,
  ScultaInvariants,
  ScultaUnit,
  SkillInfo,
  StudioSnapshot,
  ToolTraceEntry,
  ViewportMode,
} from "./types";

const THREADS_STORAGE_KEY = "sculta_studio_chat_threads";
const LEGACY_PROVIDER_PREFS_STORAGE_KEY = "sculta_studio_provider_prefs";
const API_CARDS_STORAGE_KEY = "sculta_studio_api_cards";
const CHAT_COLLAPSED_STORAGE_KEY = "sculta_studio_chat_collapsed";
const ACTIVE_ENGINE_STORAGE_KEY = "sculta_studio_active_engine";
const MAX_SAVED_THREADS = 30;
const VALID_PROVIDER_IDS = new Set<string>(PROVIDER_PRESETS.map((p) => p.id));

function sanitizeStoredCard(raw: unknown): CustomApiCard | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Partial<CustomApiCard>;
  const provider: ProviderPresetId =
    typeof item.provider === "string" && VALID_PROVIDER_IDS.has(item.provider)
      ? (item.provider as ProviderPresetId)
      : "custom";
  const preset = getProviderPreset(provider);
  const baseUrl = typeof item.baseUrl === "string" ? item.baseUrl.trim() : "";
  const model = typeof item.model === "string" ? item.model.trim() : "";
  if (!baseUrl || !model) return null;
  return {
    id: typeof item.id === "string" && item.id.trim() ? item.id.trim() : createApiCardId(),
    name: typeof item.name === "string" && item.name.trim() ? item.name.trim() : preset.label,
    provider,
    baseUrl,
    model,
    models: normalizeCardModels(model, Array.isArray(item.models) ? item.models : []),
    supportsVision:
      typeof item.supportsVision === "boolean" ? item.supportsVision : preset.defaultVision,
    allowLocal:
      typeof item.allowLocal === "boolean" ? item.allowLocal : preset.category === "local",
    createdAt: typeof item.createdAt === "number" && Number.isFinite(item.createdAt)
      ? item.createdAt
      : Date.now(),
  };
}

function loadStoredApiCards(): {
  source: ActiveModelSource;
  cards: CustomApiCard[];
  activeCardId: string | null;
} {
  try {
    const rawCards = window.localStorage.getItem(API_CARDS_STORAGE_KEY);
    if (rawCards) {
      const parsed = JSON.parse(rawCards) as {
        source?: unknown;
        cards?: unknown;
        activeCardId?: unknown;
      };
      const cards = Array.isArray(parsed?.cards)
        ? parsed.cards.map(sanitizeStoredCard).filter((c): c is CustomApiCard => c !== null)
        : [];
      const activeCardId =
        typeof parsed?.activeCardId === "string" && cards.some((c) => c.id === parsed.activeCardId)
          ? parsed.activeCardId
          : cards[0]?.id ?? null;
      const source: ActiveModelSource =
        parsed?.source === "custom" && activeCardId ? "custom" : "gemini";
      return { source, cards, activeCardId };
    }

    // One-time seamless migration from legacy single-provider storage
    const rawLegacy = window.localStorage.getItem(LEGACY_PROVIDER_PREFS_STORAGE_KEY);
    if (rawLegacy) {
      const parsed = JSON.parse(rawLegacy) as {
        source?: unknown;
        config?: Partial<CustomProviderConfig>;
      };
      const cfg = parsed?.config;
      const migrated = cfg
        ? sanitizeStoredCard({
            id: createApiCardId(),
            name:
              typeof cfg.provider === "string" && VALID_PROVIDER_IDS.has(cfg.provider)
                ? getProviderPreset(cfg.provider as ProviderPresetId).label
                : isEnglishLocale()
                  ? "Custom Gateway"
                  : "自定义网关",
            ...cfg,
            models: typeof cfg.model === "string" && cfg.model.trim() ? [cfg.model.trim()] : [],
            createdAt: Date.now(),
          })
        : null;
      if (migrated) {
        return {
          source: parsed?.source === "custom" ? "custom" : "gemini",
          cards: [migrated],
          activeCardId: migrated.id,
        };
      }
    }
  } catch {
    // Ignore storage read errors
  }
  return { source: "gemini", cards: [], activeCardId: null };
}

function loadStoredThreads(): ChatThread[] {
  try {
    const raw = window.localStorage.getItem(THREADS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ChatThread =>
        Boolean(
          item &&
            typeof item.id === "string" &&
            typeof item.title === "string" &&
            typeof item.updatedAt === "number" &&
            Array.isArray(item.messages)
        )
    );
  } catch {
    return [];
  }
}

function saveStoredThreads(threads: ChatThread[]) {
  try {
    // Strip heavy inline base64 blobs before persisting to localStorage to stay within quota
    const compact = threads.slice(0, MAX_SAVED_THREADS).map((t) => ({
      ...t,
      messages: t.messages.map((m) =>
        m.images && m.images.length > 0
          ? {
              ...m,
              images: undefined,
              text: m.text
                ? m.text
                : isEnglishLocale()
                  ? `[${m.images.length} image(s)]`
                  : `[附图 ${m.images.length} 张]`,
            }
          : m
      ),
    }));
    window.localStorage.setItem(THREADS_STORAGE_KEY, JSON.stringify(compact));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

function deriveThreadTitle(messages: ChatMessage[]): string {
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

function createThreadId(): string {
  return `t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function formatScultaNum(val: number): string {
  if (!Number.isFinite(val)) return "0";
  const rounded = Math.abs(val) < 1e-6 ? 0 : Number(val.toFixed(4));
  return String(rounded === 0 ? 0 : rounded);
}

function makeUniquePartName(base: string, existing: Record<string, unknown>): string {
  const safeBase = base.replace(/[^a-zA-Z0-9_]/g, "_") || "part";
  const candidate = `${safeBase}_copy`;
  if (!existing[candidate]) return candidate;
  let i = 2;
  while (existing[`${candidate}${i}`]) i += 1;
  return `${candidate}${i}`;
}

interface SceneAffineOp {
  partNames: string[];
  transform: PartTransformPayload;
  inverseTransform: PartTransformPayload;
  deltaCode?: string;
}

interface SceneHistoryEntry {
  code: string;
  unit: ScultaUnit;
  strict: boolean;
  op?: SceneAffineOp;
}

interface BobHistoryEntry {
  code: string;
  strict: boolean;
  op?: SceneAffineOp;
}

interface ProjectRuntimeCache {
  snapshot: StudioSnapshot | null;
  codeDraft: string;
  bobSnapshot: BobSnapshot | null;
  bobCodeDraft: string;
  sceneHistory: SceneHistoryEntry[];
  sceneRedoHistory: SceneHistoryEntry[];
  bobHistory: BobHistoryEntry[];
  bobRedoHistory: BobHistoryEntry[];
  messages: ChatMessage[];
  chatInput: string;
  chatAttachments: ChatImage[];
  assemblyParentsByEngine: {
    sculta: AssemblyParentMap;
    bob: AssemblyParentMap;
  };
  viewportMode: ViewportMode;
  renderView: RenderView;
  bobPngSource: "views" | "raytrace";
  selectedPart: string | null;
  strictMode: boolean;
  codeError: string | null;
  importNotice: string | null;
  lastElapsedMs: number | null;
  activeLibraryProjectId: string | null;
  activeThreadId: string;
  activeTab: ActiveTab;
}

export default function App() {
  const { t } = useI18n();
  const initialThreadsRef = useRef<ChatThread[] | null>(null);
  if (initialThreadsRef.current === null) {
    initialThreadsRef.current = loadStoredThreads();
  }
  const initialBootRef = useRef<{
    tabs: ProjectTabRecord[];
    activeId: string;
    activeTabRecord: ProjectTabRecord;
  } | null>(null);
  if (initialBootRef.current === null) {
    const legacyEngine: ModelingEngine = (() => {
      try {
        return window.localStorage.getItem(ACTIVE_ENGINE_STORAGE_KEY) === "bob" ? "bob" : "sculta";
      } catch {
        return "sculta";
      }
    })();
    const loadedTabs = loadStoredProjectTabs({
      sessionId: getSessionId(),
      engine: legacyEngine,
      libraryProjectId: loadActiveLibraryProjectId(),
      threadIds: initialThreadsRef.current.map((th) => th.id),
    });
    const activeId = loadActiveProjectTabId(loadedTabs);
    const activeTabRecord = loadedTabs.find((tab) => tab.id === activeId) || loadedTabs[0];
    setActiveSessionId(activeTabRecord.sessionId);
    initialBootRef.current = {
      tabs: loadedTabs,
      activeId: activeTabRecord.id,
      activeTabRecord,
    };
  }

  const [projectTabs, setProjectTabs] = useState<ProjectTabRecord[]>(initialBootRef.current.tabs);
  const [activeProjectId, setActiveProjectId] = useState<string>(initialBootRef.current.activeId);
  const projectTabsRef = useRef<ProjectTabRecord[]>(projectTabs);
  const activeProjectIdRef = useRef<string>(activeProjectId);
  const projectCachesRef = useRef<Map<string, ProjectRuntimeCache>>(new Map());
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<ActiveTab>("chat");
  const [chatPanelCollapsed, setChatPanelCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(CHAT_COLLAPSED_STORAGE_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [scultaVersion, setScultaVersion] = useState<string>("");
  const [activeEngine, setActiveEngine] = useState<ModelingEngine>(
    initialBootRef.current.activeTabRecord.engine
  );
  const [enginesStatus, setEnginesStatus] = useState<EnginesStatus | null>(null);
  const [switchingEngine, setSwitchingEngine] = useState(false);
  const [bobSnapshot, setBobSnapshot] = useState<BobSnapshot | null>(null);
  const [bobCodeDraft, setBobCodeDraft] = useState("");
  const [bobVersion, setBobVersion] = useState("");
  const [bobEvalBusy, setBobEvalBusy] = useState(false);
  const [bobRenderBusy, setBobRenderBusy] = useState(false);
  const [bobHistory, setBobHistory] = useState<BobHistoryEntry[]>([]);
  const [bobRedoHistory, setBobRedoHistory] = useState<BobHistoryEntry[]>([]);
  const bobFileInputRef = useRef<HTMLInputElement | null>(null);
  const bobSnapshotRef = useRef<BobSnapshot | null>(null);
  const latestBobCodeRef = useRef("");
  const bobHistoryRef = useRef<BobHistoryEntry[]>([]);
  const bobRedoHistoryRef = useRef<BobHistoryEntry[]>([]);
  const bobQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const bobNonAffineInFlightRef = useRef(0);
  const [viewportMode, setViewportMode] = useState<ViewportMode>("3d");
  const [renderView, setRenderView] = useState<RenderView>("quad");
  const [bobPngSource, setBobPngSource] = useState<"views" | "raytrace">("views");

  const setBobUndoStack = (
    updater: BobHistoryEntry[] | ((prev: BobHistoryEntry[]) => BobHistoryEntry[])
  ) => {
    const next = typeof updater === "function" ? updater(bobHistoryRef.current) : updater;
    bobHistoryRef.current = next;
    setBobHistory(next);
  };

  const setBobRedoStack = (
    updater: BobHistoryEntry[] | ((prev: BobHistoryEntry[]) => BobHistoryEntry[])
  ) => {
    const next = typeof updater === "function" ? updater(bobRedoHistoryRef.current) : updater;
    bobRedoHistoryRef.current = next;
    setBobRedoHistory(next);
  };

  const applyBobSnapshot = (
    next: BobSnapshot,
    options?: { preserveCodeDraft?: boolean }
  ) => {
    bobSnapshotRef.current = next;
    setBobSnapshot(next);
    if (!options?.preserveCodeDraft) {
      latestBobCodeRef.current = next.code;
      setBobCodeDraft(next.code);
    }
    if (next.bobVersion) {
      setBobVersion(next.bobVersion);
    }
    const partMap = next.observation?.parts || {};
    setSelectedPart((curr) => (curr && partMap[curr] ? curr : null));
  };

  const enqueueBobMutation = <T,>(task: () => Promise<T>): Promise<T> => {
    const next = bobQueueRef.current.then(task, task);
    bobQueueRef.current = next.catch(() => undefined);
    return next;
  };

  useEffect(() => {
    try {
      window.localStorage.setItem(ACTIVE_ENGINE_STORAGE_KEY, activeEngine);
    } catch {
      // Ignore storage errors
    }
  }, [activeEngine]);

  useEffect(() => {
    fetchEnginesStatus()
      .then((status) => {
        setEnginesStatus(status);
        if (status.bob.version) setBobVersion(status.bob.version);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (activeEngine === "bob") {
      fetchBobState()
        .then((snap) => {
          applyBobSnapshot(snap);
        })
        .catch(() => {});
    }
  }, [activeEngine]);

  const handleSwitchEngine = async (nextEngine: ModelingEngine) => {
    if (nextEngine === activeEngine || switchingEngine || chatLoading) return;
    setSwitchingEngine(true);
    try {
      const status = await switchModelingEngine(nextEngine);
      setEnginesStatus(status);
      setActiveEngine(nextEngine);
      updateActiveProjectTabMeta({ engine: nextEngine });
      setSelectedPart(null);
      setViewportMode("3d");
      if (nextEngine === "bob") {
        const snap = await fetchBobState();
        applyBobSnapshot(snap);
        showViewportNotice(
          t("已切换至 Bob 引擎（Sculta 已休眠释放资源）。", "Switched to Bob (Sculta is now sleeping)."),
          3500
        );
      } else {
        const snap = await fetchState();
        applySnapshot(snap);
        showViewportNotice(
          t("已切换至 Sculta 引擎（Bob 已休眠释放资源）。", "Switched to Sculta (Bob is now sleeping)."),
          3500
        );
      }
    } catch (err) {
      showViewportNotice(
        err instanceof Error ? err.message : t("切换引擎失败", "Failed to switch engine"),
        4500
      );
    } finally {
      setSwitchingEngine(false);
    }
  };

  const handleRunBobCode = async (overrideCode?: string, params?: Record<string, string>) => {
    const code = overrideCode ?? latestBobCodeRef.current ?? bobCodeDraft;
    if (!code.trim() || bobEvalBusy) return;
    const prevEntry: BobHistoryEntry | null = bobSnapshotRef.current
      ? { code: bobSnapshotRef.current.code, strict: strictMode }
      : null;
    setBobEvalBusy(true);
    bobNonAffineInFlightRef.current += 1;
    const evalStartedAt = Date.now();
    try {
      const next = await enqueueBobMutation(() =>
        evalBobScript({ code, strict: strictMode, params })
      );
      if (prevEntry && prevEntry.code !== next.code && next.observation.ok) {
        setBobUndoStack((prev) => [...prev.slice(-39), prevEntry]);
        setBobRedoStack([]);
      }
      applyBobSnapshot(next, { preserveCodeDraft: !next.observation.ok });
      fetchEnginesStatus().then(setEnginesStatus).catch(() => {});
      if (next.observation.ok && next.code.trim() && Object.keys(next.observation.parts || {}).length > 0) {
        recordModelProject({
          engine: "bob",
          code: next.code,
          unit: "m",
          parts: next.observation.parts,
          modelingDurationMs: Date.now() - evalStartedAt,
          silent: true,
        });
      }
    } catch (err) {
      showViewportNotice(
        err instanceof Error ? err.message : t("Bob 执行失败", "Bob eval failed"),
        4500
      );
    } finally {
      bobNonAffineInFlightRef.current = Math.max(0, bobNonAffineInFlightRef.current - 1);
      setBobEvalBusy(false);
    }
  };

  const handleRenderBob = async (quality: "preview" | "high") => {
    if (bobRenderBusy || bobEvalBusy) return;
    setBobRenderBusy(true);
    try {
      const res = await renderBobScene({ quality });
      applyBobSnapshot(res.snapshot, {
        preserveCodeDraft: latestBobCodeRef.current !== res.snapshot.code,
      });
      setBobPngSource("raytrace");
      setViewportMode("png");
      showViewportNotice(
        t(
          `Bob ${quality === "high" ? "高清" : "快速"}路径追踪渲染完成（${res.elapsedMs}ms）。`,
          `Bob ${quality} raytrace finished (${res.elapsedMs}ms).`
        ),
        4000
      );
    } catch (err) {
      showViewportNotice(
        err instanceof Error ? err.message : t("Bob 渲染失败", "Bob render failed"),
        4500
      );
    } finally {
      setBobRenderBusy(false);
    }
  };

  const handleBobImportFile = async (file: File) => {
    const ext = file.name.split(".").pop()?.toLowerCase() || "";
    const prevEntry: BobHistoryEntry | null = bobSnapshotRef.current
      ? { code: bobSnapshotRef.current.code, strict: strictMode }
      : null;
    bobNonAffineInFlightRef.current += 1;
    try {
      if (ext === "pipe") {
        const text = await file.text();
        const res = await enqueueBobMutation(() =>
          importBobFile({ filename: file.name, contentText: text })
        );
        if (prevEntry && prevEntry.code !== res.snapshot.code) {
          setBobUndoStack((prev) => [...prev.slice(-39), prevEntry]);
          setBobRedoStack([]);
        }
        applyBobSnapshot(res.snapshot);
        setViewportMode("3d");
        showViewportNotice(t(`已导入 Bob 脚本 ${res.filename}`, `Imported ${res.filename}`), 3500);
      } else {
        const buffer = await file.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        let binary = "";
        for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
        const res = await enqueueBobMutation(() =>
          importBobFile({ filename: file.name, contentBase64: btoa(binary) })
        );
        applyBobSnapshot(res.snapshot);
        if (res.snippet) {
          const nextDraft = latestBobCodeRef.current.trim()
            ? `${latestBobCodeRef.current.trim()}\n${res.snippet}`
            : res.snippet;
          latestBobCodeRef.current = nextDraft;
          setBobCodeDraft(nextDraft);
        }
        showViewportNotice(t(`已导入资产 ${res.filename}`, `Imported asset ${res.filename}`), 4000);
      }
      fetchEnginesStatus().then(setEnginesStatus).catch(() => {});
      if (ext === "pipe") {
        // Triggered from Bob .pipe import — record saved project
        const latestBob = bobSnapshotRef.current;
        if (latestBob?.observation?.ok && latestBob.code.trim() && Object.keys(latestBob.observation.parts || {}).length > 0) {
          recordModelProject({
            asNew: true,
            explicitTitle: file.name.replace(/\.pipe$/i, ""),
            engine: "bob",
            code: latestBob.code,
            unit: "m",
            parts: latestBob.observation.parts,
            silent: true,
          });
        }
      }
    } catch (err) {
      showViewportNotice(
        err instanceof Error ? err.message : t("Bob 文件导入失败", "Bob import failed"),
        4500
      );
    } finally {
      bobNonAffineInFlightRef.current = Math.max(0, bobNonAffineInFlightRef.current - 1);
    }
  };

  const bobViewportParts: Record<string, ScultaInvariants> = (() => {
    const map: Record<string, ScultaInvariants> = {};
    const src = bobSnapshot?.observation?.parts || {};
    for (const [name, p] of Object.entries(src)) {
      const bmin = p.bbox_min || [0, 0, 0];
      const bmax = p.bbox_max || [0, 0, 0];
      map[name] = {
        verts: 0,
        edges: 0,
        faces: p.faces || 0,
        tris: p.faces || 0,
        watertight: Boolean(p.watertight),
        non_manifold_edges: p.non_manifold_edges ?? 0,
        boundary_edges: p.boundary_edges ?? 0,
        euler: 0,
        genus: p.genus ?? 0,
        consistent_winding: true,
        degenerate_faces: 0,
        nan_verts: 0,
        components: p.components ?? 1,
        signed_volume: p.volume ?? 0,
        volume: p.volume ?? 0,
        surface_area: 0,
        bbox_min: bmin,
        bbox_max: bmax,
        size: [bmax[0] - bmin[0], bmax[1] - bmin[1], bmax[2] - bmin[2]],
        tags: {},
      };
    }
    return map;
  })();

  useEffect(() => {
    try {
      window.localStorage.setItem(CHAT_COLLAPSED_STORAGE_KEY, chatPanelCollapsed ? "1" : "0");
    } catch {
      // Ignore storage errors
    }
    const raf = window.requestAnimationFrame(() => {
      window.dispatchEvent(new Event("resize"));
    });
    return () => window.cancelAnimationFrame(raf);
  }, [chatPanelCollapsed]);

  const [snapshot, setSnapshot] = useState<StudioSnapshot | null>(null);
  const [codeDraft, setCodeDraft] = useState("");
  const [strictMode, setStrictMode] = useState(true);
  const [modelPresetId, setModelPresetId] = useState("helium-medium");
  const initialApiCards = useRef(loadStoredApiCards());
  const [activeModelSource, setActiveModelSource] = useState<ActiveModelSource>(
    initialApiCards.current.source
  );
  const [apiCards, setApiCards] = useState<CustomApiCard[]>(initialApiCards.current.cards);
  const [activeApiCardId, setActiveApiCardId] = useState<string | null>(
    initialApiCards.current.activeCardId
  );
  // Keep third-party / gateway API keys strictly in React memory (never persisted to localStorage or backups)
  const [apiCardKeys, setApiCardKeys] = useState<Record<string, string>>({});
  const [settingsOpenSignal, setSettingsOpenSignal] = useState<SettingsOpenSignal | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        API_CARDS_STORAGE_KEY,
        JSON.stringify({
          source: activeModelSource,
          cards: apiCards,
          activeCardId: activeApiCardId,
        })
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [activeModelSource, apiCards, activeApiCardId]);

  const handleSaveApiCard = (card: CustomApiCard, apiKey: string, activate: boolean) => {
    setApiCards((prev) => {
      const idx = prev.findIndex((c) => c.id === card.id);
      if (idx === -1) return [card, ...prev];
      const next = [...prev];
      next[idx] = card;
      return next;
    });
    setApiCardKeys((prev) => ({ ...prev, [card.id]: apiKey }));
    if (activate) {
      setActiveApiCardId(card.id);
      setActiveModelSource("custom");
    }
  };

  const handleDeleteApiCard = (cardId: string) => {
    setApiCards((prev) => {
      const next = prev.filter((c) => c.id !== cardId);
      if (activeApiCardId === cardId) {
        const fallbackCard = next[0] ?? null;
        setActiveApiCardId(fallbackCard ? fallbackCard.id : null);
        if (!fallbackCard) {
          setActiveModelSource("gemini");
        }
      }
      return next;
    });
    setApiCardKeys((prev) => {
      const next = { ...prev };
      delete next[cardId];
      return next;
    });
  };

  const handleSelectApiCard = (cardId: string, model?: string) => {
    const trimmedModel = model?.trim();
    if (trimmedModel) {
      setApiCards((prev) =>
        prev.map((card) =>
          card.id === cardId
            ? {
                ...card,
                model: trimmedModel,
                models: normalizeCardModels(trimmedModel, card.models),
              }
            : card
        )
      );
    }
    setActiveApiCardId(cardId);
    setActiveModelSource("custom");
  };

  const handleOpenApiCardManager = (editCardId?: string) => {
    setSettingsOpenSignal((prev) => ({
      tick: (prev?.tick || 0) + 1,
      tab: "custom",
      editCardId,
    }));
  };

  const [skillInfo, setSkillInfo] = useState<SkillInfo | null>(null);
  const [skillLoading, setSkillLoading] = useState(false);

  const [threads, setThreads] = useState<ChatThread[]>(initialThreadsRef.current || []);
  const [activeThreadId, setActiveThreadId] = useState<string>(
    initialBootRef.current.activeTabRecord.activeThreadId
  );
  const activeThreadIdRef = useRef<string>(activeThreadId);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [chatAttachments, setChatAttachments] = useState<ChatImage[]>([]);
  const [chatLoading, setChatLoading] = useState(false);
  const [evalBusy, setEvalBusy] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [lastElapsedMs, setLastElapsedMs] = useState<number | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [selectedPart, setSelectedPart] = useState<string | null>(null);
  const [focusComposerTick, setFocusComposerTick] = useState(0);
  const [viewportNotice, setViewportNotice] = useState<string | null>(null);
  const [sceneHistory, setSceneHistory] = useState<SceneHistoryEntry[]>([]);
  const [sceneRedoHistory, setSceneRedoHistory] = useState<SceneHistoryEntry[]>([]);
  const sceneHistoryRef = useRef<SceneHistoryEntry[]>([]);
  const sceneRedoHistoryRef = useRef<SceneHistoryEntry[]>([]);
  const snapshotRef = useRef<StudioSnapshot | null>(null);
  const latestScultaCodeRef = useRef("");
  const latestScultaUnitRef = useRef<ScultaUnit>("mm");
  const activeTabRef = useRef<ActiveTab>(activeTab);
  const viewportActionsRef = useRef<ViewportActions | null>(null);
  const scultaQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const scultaNonAffineInFlightRef = useRef(0);
  const [streamingStatus, setStreamingStatus] = useState<string | null>(null);
  const [modelingProgress, setModelingProgress] = useState<ModelingProgressState | null>(null);
  const [liveToolTrace, setLiveToolTrace] = useState<ToolTraceEntry[]>([]);
  const [streamingNewParts, setStreamingNewParts] = useState<string[]>([]);
  const [lastAgentOutcome, setLastAgentOutcome] = useState<ImageRunOutcome | null>(null);
  const [modelQuota, setModelQuota] = useState<ModelQuotaSnapshot | null>(null);
  const [loadingQuota, setLoadingQuota] = useState(false);
  const noticeTimerRef = useRef<number | null>(null);
  const progressClearTimerRef = useRef<number | null>(null);
  const agentAbortRef = useRef<AbortController | null>(null);

  const [modelLibrary, setModelLibrary] = useState<ModelProject[]>(() => loadModelLibrary());
  const [libraryOpen, setLibraryOpen] = useState<boolean>(() => loadLibraryPanelOpen());
  const [activeLibraryProjectId, setActiveLibraryProjectId] = useState<string | null>(
    initialBootRef.current.activeTabRecord.activeLibraryProjectId
  );
  const [loadingProjectId, setLoadingProjectId] = useState<string | null>(null);
  const modelLibraryRef = useRef<ModelProject[]>(modelLibrary);
  const activeLibraryProjectIdRef = useRef<string | null>(activeLibraryProjectId);
  const thumbnailTimerRef = useRef<number | null>(null);

  const activePartsMap =
    activeEngine === "bob" ? bobViewportParts : snapshot?.observation?.parts || {};
  const activePartNames = Object.keys(activePartsMap);
  const activePartCount = activePartNames.length;
  const activePartNamesKey = activePartNames.join("\u0000");

  const [assemblyParentsByEngine, setAssemblyParentsByEngine] = useState<{
    sculta: AssemblyParentMap;
    bob: AssemblyParentMap;
  }>(() => ({
    sculta: loadAssemblyParents("sculta"),
    bob: loadAssemblyParents("bob"),
  }));
  const activeAssemblyParents = assemblyParentsByEngine[activeEngine];

  useEffect(() => {
    const names = activePartNamesKey ? activePartNamesKey.split("\u0000") : [];
    if (names.length === 0) return;
    setAssemblyParentsByEngine((prev) => {
      const curr = prev[activeEngine];
      const next = reconcileAssemblyParents(curr, names);
      const currKeys = Object.keys(curr);
      const nextKeys = Object.keys(next);
      const unchanged =
        currKeys.length === nextKeys.length &&
        currKeys.every((k) => curr[k] === next[k]);
      if (unchanged) return prev;
      saveAssemblyParents(next, activeEngine);
      return { ...prev, [activeEngine]: next };
    });
  }, [activeEngine, activePartNamesKey]);

  const handleReparentPart = (childPart: string, newParent: string | null) => {
    const names = Object.keys(
      activeEngine === "bob"
        ? bobSnapshotRef.current?.observation?.parts || {}
        : snapshotRef.current?.observation?.parts || {},
    );
    const res = reparentPart(assemblyParentsByEngine[activeEngine], childPart, newParent, names);
    if (!res.changed) {
      if (res.reason === "cycle") {
        showViewportNotice(
          t("无法将父零件嵌套到自身子零件下", "Cannot nest a parent inside its own child"),
          3200,
        );
      }
      return;
    }
    saveAssemblyParents(res.next, activeEngine);
    setAssemblyParentsByEngine((prev) => ({ ...prev, [activeEngine]: res.next }));
    showViewportNotice(
      newParent
        ? t(`已将 @${childPart} 嵌套至 @${newParent} 下`, `Nested @${childPart} under @${newParent}`)
        : t(`已将 @${childPart} 移至根层级`, `Moved @${childPart} to root level`),
      3000,
    );
  };

  const handleAutoGroupAssembly = () => {
    const names = Object.keys(
      activeEngine === "bob"
        ? bobSnapshotRef.current?.observation?.parts || {}
        : snapshotRef.current?.observation?.parts || {},
    );
    const inferred = inferAssemblyParents(names);
    const count = Object.keys(inferred).length;
    saveAssemblyParents(inferred, activeEngine);
    setAssemblyParentsByEngine((prev) => ({ ...prev, [activeEngine]: inferred }));
    showViewportNotice(
      count > 0
        ? t(`已按名称前缀自动建立 ${count} 组嵌套关系`, `Auto-nested ${count} part(s) by prefix`)
        : t("未检测到可自动归类的前缀父子关系", "No matching prefix hierarchy detected"),
      3200,
    );
  };

  const handleFlattenAssembly = () => {
    saveAssemblyParents({}, activeEngine);
    setAssemblyParentsByEngine((prev) => ({ ...prev, [activeEngine]: {} }));
    showViewportNotice(t("已清除所有父子嵌套关系", "Flattened assembly hierarchy"), 2800);
  };

  const latestThreadReferenceImages = (() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i];
      if (m.role !== "user" || !m.images || m.images.length === 0) continue;
      const valid = m.images.filter((img) => Boolean(img && img.data && img.previewUrl));
      if (valid.length > 0) return valid;
    }
    return [] as ChatImage[];
  })();

  const setSceneUndoStack = (
    updater: SceneHistoryEntry[] | ((prev: SceneHistoryEntry[]) => SceneHistoryEntry[])
  ) => {
    const next = typeof updater === "function" ? updater(sceneHistoryRef.current) : updater;
    sceneHistoryRef.current = next;
    setSceneHistory(next);
  };

  const setSceneRedoStack = (
    updater: SceneHistoryEntry[] | ((prev: SceneHistoryEntry[]) => SceneHistoryEntry[])
  ) => {
    const next = typeof updater === "function" ? updater(sceneRedoHistoryRef.current) : updater;
    sceneRedoHistoryRef.current = next;
    setSceneRedoHistory(next);
  };

  const enqueueScultaMutation = <T,>(task: () => Promise<T>): Promise<T> => {
    const next = scultaQueueRef.current.then(task, task);
    scultaQueueRef.current = next.catch(() => undefined);
    return next;
  };

  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);

  useEffect(() => {
    projectTabsRef.current = projectTabs;
    saveStoredProjectTabs(projectTabs);
  }, [projectTabs]);

  useEffect(() => {
    activeProjectIdRef.current = activeProjectId;
    saveActiveProjectTabId(activeProjectId);
  }, [activeProjectId]);


  const activeProjectRecord =
    projectTabs.find((tab) => tab.id === activeProjectId) || projectTabs[0];
  const activeProjectThreadIdSet = new Set(activeProjectRecord?.threadIds || []);
  const visibleThreads = threads.filter((th) => activeProjectThreadIdSet.has(th.id));

  const updateActiveProjectTabMeta = (
    patch: Partial<Omit<ProjectTabRecord, "id" | "sessionId" | "createdAt">>,
    targetTabId?: string
  ) => {
    const id = targetTabId || activeProjectIdRef.current;
    setProjectTabs((prev) =>
      prev.map((tab) =>
        tab.id === id ? { ...tab, ...patch, updatedAt: Date.now() } : tab
      )
    );
  };

  const captureCurrentProjectCache = (): ProjectRuntimeCache => ({
    snapshot: snapshotRef.current,
    codeDraft: latestScultaCodeRef.current,
    bobSnapshot: bobSnapshotRef.current,
    bobCodeDraft: latestBobCodeRef.current,
    sceneHistory: [...sceneHistoryRef.current],
    sceneRedoHistory: [...sceneRedoHistoryRef.current],
    bobHistory: [...bobHistoryRef.current],
    bobRedoHistory: [...bobRedoHistoryRef.current],
    messages: [...messages],
    chatInput,
    chatAttachments: [...chatAttachments],
    assemblyParentsByEngine: {
      sculta: { ...assemblyParentsByEngine.sculta },
      bob: { ...assemblyParentsByEngine.bob },
    },
    viewportMode,
    renderView,
    bobPngSource,
    selectedPart,
    strictMode,
    codeError,
    importNotice,
    lastElapsedMs,
    activeLibraryProjectId: activeLibraryProjectIdRef.current,
    activeThreadId: activeThreadIdRef.current,
    activeTab: activeTabRef.current,
  });

  const applyProjectCacheToState = (tab: ProjectTabRecord, cached?: ProjectRuntimeCache) => {
    const nextSnapshot = cached?.snapshot ?? null;
    const nextCode = cached?.codeDraft ?? nextSnapshot?.code ?? "";
    snapshotRef.current = nextSnapshot;
    latestScultaCodeRef.current = nextCode;
    latestScultaUnitRef.current = (nextSnapshot?.unit || tab.unit || "mm") as ScultaUnit;
    setSnapshot(nextSnapshot);
    setCodeDraft(nextCode);

    const nextBobSnapshot = cached?.bobSnapshot ?? null;
    const nextBobCode = cached?.bobCodeDraft ?? nextBobSnapshot?.code ?? "";
    bobSnapshotRef.current = nextBobSnapshot;
    latestBobCodeRef.current = nextBobCode;
    setBobSnapshot(nextBobSnapshot);
    setBobCodeDraft(nextBobCode);

    setSceneUndoStack(cached?.sceneHistory ?? []);
    setSceneRedoStack(cached?.sceneRedoHistory ?? []);
    setBobUndoStack(cached?.bobHistory ?? []);
    setBobRedoStack(cached?.bobRedoHistory ?? []);

    const nextThreadId = cached?.activeThreadId || tab.activeThreadId || createProjectThreadId();
    activeThreadIdRef.current = nextThreadId;
    setActiveThreadId(nextThreadId);
    setMessages(cached?.messages ?? []);
    setChatInput(cached?.chatInput ?? "");
    setChatAttachments(cached?.chatAttachments ?? []);

    const nextAssembly = cached?.assemblyParentsByEngine ?? { sculta: {}, bob: {} };
    setAssemblyParentsByEngine(nextAssembly);

    setViewportMode(cached?.viewportMode ?? "3d");
    setRenderView(cached?.renderView ?? "quad");
    setBobPngSource(cached?.bobPngSource ?? "views");
    setSelectedPart(cached?.selectedPart ?? null);
    setStrictMode(cached?.strictMode ?? true);
    setCodeError(cached?.codeError ?? null);
    setImportNotice(cached?.importNotice ?? null);
    setLastElapsedMs(cached?.lastElapsedMs ?? null);
    setLastAgentOutcome(null);
    setModelingProgress(null);
    setStreamingStatus(null);
    setLiveToolTrace([]);
    setStreamingNewParts([]);

    const nextLibId = cached?.activeLibraryProjectId ?? tab.activeLibraryProjectId ?? null;
    activeLibraryProjectIdRef.current = nextLibId;
    setActiveLibraryProjectId(nextLibId);

    setActiveEngine(tab.engine);
    if (cached?.activeTab) {
      setActiveTab(cached.activeTab);
    }
  };

  const hydrateProjectTabFromBackend = (tab: ProjectTabRecord) => {
    const reqTabId = tab.id;
    const reqSessionId = tab.sessionId;
    if (tab.engine === "bob") {
      void fetchBobState()
        .then((snap) => {
          if (activeProjectIdRef.current !== reqTabId || getSessionId() !== reqSessionId) return;
          applyBobSnapshot(snap);
        })
        .catch(() => {});
    } else {
      void fetchState()
        .then((snap) => {
          if (activeProjectIdRef.current !== reqTabId || getSessionId() !== reqSessionId) return;
          applySnapshot(snap);
        })
        .catch(() => {});
    }
  };

  const handleSwitchProjectTab = (targetTabId: string) => {
    if (targetTabId === activeProjectIdRef.current) return;
    if (chatLoading || evalBusy || bobEvalBusy || switchingEngine || loadingProjectId) {
      showViewportNotice(
        t("当前工程正在运行中，请先停止或等待完成后切换标签页。", "Current project is busy. Stop or wait before switching tabs."),
        3500
      );
      return;
    }
    const targetTab = projectTabsRef.current.find((tab) => tab.id === targetTabId);
    if (!targetTab) return;

    // Save outgoing tab snapshot & editor state cleanly in its own isolated slot
    projectCachesRef.current.set(activeProjectIdRef.current, captureCurrentProjectCache());

    // Switch backend session ID synchronously before triggering any reads/renders
    setActiveSessionId(targetTab.sessionId);
    activeProjectIdRef.current = targetTab.id;
    setActiveProjectId(targetTab.id);

    const cached = projectCachesRef.current.get(targetTab.id);
    applyProjectCacheToState(targetTab, cached);
    if (!cached || (!cached.snapshot && targetTab.engine === "sculta") || (!cached.bobSnapshot && targetTab.engine === "bob")) {
      hydrateProjectTabFromBackend(targetTab);
    }
  };

  const handleCreateProjectTab = () => {
    if (chatLoading || evalBusy || bobEvalBusy || switchingEngine || loadingProjectId) {
      showViewportNotice(
        t("当前工程正在运行中，请先停止或等待完成后新建标签页。", "Current project is busy. Wait before opening a new tab."),
        3500
      );
      return;
    }
    if (projectTabsRef.current.length >= 12) {
      showViewportNotice(t("最多同时打开 12 个工程标签页。", "Maximum 12 open project tabs."), 3000);
      return;
    }
    projectCachesRef.current.set(activeProjectIdRef.current, captureCurrentProjectCache());
    const newTab = createProjectTab({
      engine: activeEngine,
      existingTabs: projectTabsRef.current,
      threadIds: [],
    });
    const nextTabs = [...projectTabsRef.current, newTab];
    projectTabsRef.current = nextTabs;
    setProjectTabs(nextTabs);

    setActiveSessionId(newTab.sessionId);
    activeProjectIdRef.current = newTab.id;
    setActiveProjectId(newTab.id);
    applyProjectCacheToState(newTab, undefined);
    hydrateProjectTabFromBackend(newTab);
  };

  const handleCloseProjectTab = (tabId: string) => {
    if (projectTabsRef.current.length <= 1) return;
    if (tabId === activeProjectIdRef.current && (chatLoading || evalBusy || bobEvalBusy || switchingEngine || loadingProjectId)) {
      showViewportNotice(
        t("当前工程正在运行中，请先停止后再关闭该标签页。", "Stop the active task before closing this tab."),
        3500
      );
      return;
    }
    const idx = projectTabsRef.current.findIndex((tab) => tab.id === tabId);
    if (idx === -1) return;
    const nextTabs = projectTabsRef.current.filter((tab) => tab.id !== tabId);
    projectCachesRef.current.delete(tabId);
    projectTabsRef.current = nextTabs;
    setProjectTabs(nextTabs);

    if (tabId === activeProjectIdRef.current) {
      const neighbor = nextTabs[Math.min(idx, nextTabs.length - 1)] || nextTabs[0];
      setActiveSessionId(neighbor.sessionId);
      activeProjectIdRef.current = neighbor.id;
      setActiveProjectId(neighbor.id);
      const cached = projectCachesRef.current.get(neighbor.id);
      applyProjectCacheToState(neighbor, cached);
      if (!cached) {
        hydrateProjectTabFromBackend(neighbor);
      }
    }
  };

  const handleRenameProjectTab = (tabId: string, nextTitle: string) => {
    const trimmed = nextTitle.trim();
    if (!trimmed) return;
    setProjectTabs((prev) =>
      prev.map((tab) =>
        tab.id === tabId ? { ...tab, title: trimmed.slice(0, 48), updatedAt: Date.now() } : tab
      )
    );
  };

  const refreshModelQuota = async () => {
    setLoadingQuota(true);
    try {
      const q = await fetchModelQuota();
      setModelQuota(q);
    } catch {
      // Ignore transient quota poll error
    } finally {
      setLoadingQuota(false);
    }
  };

  const showViewportNotice = (msg: string, durationMs = 5000) => {
    setViewportNotice(msg);
    if (noticeTimerRef.current) {
      window.clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = null;
    }
    if (durationMs > 0) {
      noticeTimerRef.current = window.setTimeout(() => {
        setViewportNotice(null);
        noticeTimerRef.current = null;
      }, durationMs);
    }
  };

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
      if (thumbnailTimerRef.current) window.clearTimeout(thumbnailTimerRef.current);
      if (agentAbortRef.current) agentAbortRef.current.abort();
    };
  }, []);

  useEffect(() => {
    modelLibraryRef.current = modelLibrary;
    saveModelLibrary(modelLibrary);
  }, [modelLibrary]);

  useEffect(() => {
    saveLibraryPanelOpen(libraryOpen);
    const raf = window.requestAnimationFrame(() => {
      window.dispatchEvent(new Event("resize"));
    });
    return () => window.cancelAnimationFrame(raf);
  }, [libraryOpen]);

  useEffect(() => {
    activeLibraryProjectIdRef.current = activeLibraryProjectId;
    saveActiveLibraryProjectId(activeLibraryProjectId);
  }, [activeLibraryProjectId]);

  const scheduleThumbnailCapture = (projectId: string) => {
    if (thumbnailTimerRef.current) {
      window.clearTimeout(thumbnailTimerRef.current);
      thumbnailTimerRef.current = null;
    }
    thumbnailTimerRef.current = window.setTimeout(() => {
      thumbnailTimerRef.current = null;
      const thumb = viewportActionsRef.current?.captureThumbnail() ?? null;
      if (!thumb) return;
      setModelLibrary((prev) =>
        prev.map((proj) => (proj.id === projectId ? { ...proj, thumbnail: thumb } : proj))
      );
    }, 1100);
  };

  const recordModelProject = (options?: {
    asNew?: boolean;
    explicitTitle?: string;
    engine?: ModelingEngine;
    code?: string;
    unit?: ScultaUnit;
    parts?: Record<string, { faces?: number }>;
    threadId?: string | null;
    modelingDurationMs?: number;
    silent?: boolean;
  }): ModelProject | null => {
    const engine: ModelingEngine = options?.engine ?? activeEngine;
    const rawCode =
      options?.code ??
      (engine === "bob"
        ? bobSnapshotRef.current?.code || latestBobCodeRef.current
        : snapshotRef.current?.code || latestScultaCodeRef.current);
    const code = (rawCode || "").trim();
    if (!code) {
      if (!options?.silent) {
        showViewportNotice(t("当前场景为空，无法保存至模型库。", "Current scene is empty."), 3200);
      }
      return null;
    }

    const partsObj: Record<string, { faces?: number }> =
      options?.parts ??
      (engine === "bob"
        ? bobSnapshotRef.current?.observation?.parts || {}
        : snapshotRef.current?.observation?.parts || {});
    const partNames = Object.keys(partsObj);
    const partCount = partNames.length;
    const faces = partNames.reduce((sum, name) => sum + (partsObj[name]?.faces || 0), 0);
    const unit: ScultaUnit =
      options?.unit ??
      (engine === "bob" ? "m" : ((snapshotRef.current?.unit || "mm") as ScultaUnit));
    const targetThreadId =
      options?.threadId !== undefined
        ? options.threadId
        : messages.length > 0
          ? activeThreadIdRef.current
          : null;
    const linkedThread = targetThreadId
      ? threads.find((tr) => tr.id === targetThreadId)
      : undefined;
    const threadTitle =
      linkedThread?.title ||
      (targetThreadId === activeThreadIdRef.current && messages.length > 0
        ? deriveThreadTitle(messages)
        : undefined);
    const assemblyParents = { ...(assemblyParentsByEngine[engine] || {}) };
    const capturedThumb = viewportActionsRef.current?.captureThumbnail() ?? null;
    const now = Date.now();

    const currentActiveId = activeLibraryProjectIdRef.current;
    const existing =
      !options?.asNew && currentActiveId
        ? modelLibraryRef.current.find((p) => p.id === currentActiveId) ?? null
        : null;
    const shouldUpdateExisting = Boolean(
      existing &&
        existing.engine === engine &&
        (!options?.silent ||
          !targetThreadId ||
          !existing.threadId ||
          existing.threadId === targetThreadId)
    );

    const validDurationMs =
      typeof options?.modelingDurationMs === "number" &&
      Number.isFinite(options.modelingDurationMs) &&
      options.modelingDurationMs >= 0
        ? Math.round(options.modelingDurationMs)
        : undefined;

    let saved: ModelProject;
    if (shouldUpdateExisting && existing) {
      saved = {
        ...existing,
        title: options?.explicitTitle?.trim() || existing.title,
        code: rawCode || code,
        unit,
        partCount,
        faces,
        thumbnail: capturedThumb ?? existing.thumbnail,
        threadId: targetThreadId ?? existing.threadId,
        assemblyParents,
        modelingDurationMs: validDurationMs ?? existing.modelingDurationMs,
        updatedAt: now,
      };
      // Update in-place to preserve the user's custom drag-and-drop card order
      setModelLibrary((prev) =>
        prev.map((p) => (p.id === saved.id ? saved : p)).slice(0, 30)
      );
    } else {
      saved = {
        id: createProjectId(),
        title: deriveProjectTitle({
          explicitTitle: options?.explicitTitle,
          threadTitle,
          code: rawCode || code,
          partNames,
          engine,
        }),
        engine,
        code: rawCode || code,
        unit,
        partCount,
        faces,
        thumbnail: capturedThumb,
        threadId: targetThreadId,
        assemblyParents,
        ...(validDurationMs !== undefined ? { modelingDurationMs: validDurationMs } : {}),
        createdAt: now,
        updatedAt: now,
      };
      setModelLibrary((prev) => [saved, ...prev].slice(0, 30));
    }

    activeLibraryProjectIdRef.current = saved.id;
    setActiveLibraryProjectId(saved.id);
    updateActiveProjectTabMeta({
      activeLibraryProjectId: saved.id,
      ...(options?.explicitTitle?.trim() ? { title: saved.title } : {}),
    });
    // Capture a fresh frame shortly after Three.js finishes rendering any newly loaded GLB
    scheduleThumbnailCapture(saved.id);

    if (!options?.silent) {
      showViewportNotice(
        shouldUpdateExisting
          ? t(`已更新模型库工程「${saved.title}」`, `Updated project "${saved.title}"`)
          : t(`已保存至模型库「${saved.title}」`, `Saved to library as "${saved.title}"`),
        3200
      );
    }
    return saved;
  };

  const handleOpenLibraryProject = async (project: ModelProject) => {
    if (chatLoading || evalBusy || bobEvalBusy || switchingEngine || loadingProjectId) return;

    // If this library project is already open in a tab, switch straight to it
    const existingTab = projectTabsRef.current.find(
      (tab) => tab.activeLibraryProjectId === project.id
    );
    if (existingTab) {
      if (existingTab.id !== activeProjectIdRef.current) {
        handleSwitchProjectTab(existingTab.id);
      }
      showViewportNotice(
        t(`已切换至已打开的工程标签「${existingTab.title}」`, `Switched to open tab "${existingTab.title}"`),
        2600
      );
      return;
    }

    // Open in a brand-new independent tab if the current tab already has content
    const currentHasContent = Boolean(
      (snapshotRef.current?.code || latestScultaCodeRef.current || "").trim() ||
        (bobSnapshotRef.current?.code || latestBobCodeRef.current || "").trim() ||
        messages.length > 0
    );
    let targetTabId = activeProjectIdRef.current;
    if (currentHasContent && projectTabsRef.current.length < 12) {
      projectCachesRef.current.set(activeProjectIdRef.current, captureCurrentProjectCache());
      const newTab = createProjectTab({
        title: project.title,
        engine: project.engine,
        unit: project.unit || (project.engine === "bob" ? "m" : "mm"),
        activeLibraryProjectId: project.id,
        existingTabs: projectTabsRef.current,
        threadIds: project.threadId ? [project.threadId] : [],
      });
      const nextTabs = [...projectTabsRef.current, newTab];
      projectTabsRef.current = nextTabs;
      setProjectTabs(nextTabs);
      setActiveSessionId(newTab.sessionId);
      activeProjectIdRef.current = newTab.id;
      setActiveProjectId(newTab.id);
      targetTabId = newTab.id;
      applyProjectCacheToState(newTab, undefined);
    } else {
      updateActiveProjectTabMeta({
        title: project.title,
        engine: project.engine,
        unit: project.unit || (project.engine === "bob" ? "m" : "mm"),
        activeLibraryProjectId: project.id,
        ...(project.threadId ? { threadIds: Array.from(new Set([...(activeProjectRecord?.threadIds || []), project.threadId])) } : {}),
      });
    }

    setLoadingProjectId(project.id);
    setCodeError(null);
    setImportNotice(null);
    try {
      if (project.engine !== activeEngine || currentHasContent) {
        setSwitchingEngine(true);
        try {
          const status = await switchModelingEngine(project.engine);
          setEnginesStatus(status);
          setActiveEngine(project.engine);
        } finally {
          setSwitchingEngine(false);
        }
      }

      const nextParents = project.assemblyParents || {};
      saveAssemblyParents(nextParents, project.engine);
      setAssemblyParentsByEngine((prev) => ({ ...prev, [project.engine]: nextParents }));

      if (project.threadId) {
        const foundThread = threads.find((tr) => tr.id === project.threadId);
        if (foundThread) {
          activeThreadIdRef.current = foundThread.id;
          setActiveThreadId(foundThread.id);
          setMessages(foundThread.messages);
          updateActiveProjectTabMeta({ activeThreadId: foundThread.id }, targetTabId);
        }
      }

      setSelectedPart(null);
      setViewportMode("3d");
      activeLibraryProjectIdRef.current = project.id;
      setActiveLibraryProjectId(project.id);

      if (project.engine === "bob") {
        setBobUndoStack([]);
        setBobRedoStack([]);
        latestBobCodeRef.current = project.code;
        setBobCodeDraft(project.code);
        setBobEvalBusy(true);
        bobNonAffineInFlightRef.current += 1;
        try {
          const next = await enqueueBobMutation(() =>
            evalBobScript({ code: project.code, strict: strictMode })
          );
          applyBobSnapshot(next, { preserveCodeDraft: !next.observation.ok });
          fetchEnginesStatus().then(setEnginesStatus).catch(() => {});
        } finally {
          bobNonAffineInFlightRef.current = Math.max(0, bobNonAffineInFlightRef.current - 1);
          setBobEvalBusy(false);
        }
      } else {
        setSceneUndoStack([]);
        setSceneRedoStack([]);
        latestScultaCodeRef.current = project.code;
        latestScultaUnitRef.current = project.unit || "mm";
        setCodeDraft(project.code);
        setEvalBusy(true);
        scultaNonAffineInFlightRef.current += 1;
        try {
          const next = await enqueueScultaMutation(() =>
            evalScript({
              code: project.code,
              strict: strictMode,
              unit: project.unit || "mm",
              replace: true,
            })
          );
          applySnapshot(next);
          if (next.permissiveWarning) {
            setImportNotice(next.permissiveWarning);
          }
        } finally {
          scultaNonAffineInFlightRef.current = Math.max(0, scultaNonAffineInFlightRef.current - 1);
          setEvalBusy(false);
        }
      }

      if (!project.thumbnail) {
        scheduleThumbnailCapture(project.id);
      }
      showViewportNotice(t(`已打开工程「${project.title}」`, `Opened project "${project.title}"`), 3200);
    } catch (err) {
      const msg = err instanceof Error ? err.message : t("打开模型工程失败", "Failed to open project");
      showViewportNotice(msg, 4500);
    } finally {
      setLoadingProjectId(null);
    }
  };

  const handleRenameLibraryProject = (projectId: string, nextTitle: string) => {
    const trimmed = nextTitle.trim();
    if (!trimmed) return;
    setModelLibrary((prev) =>
      prev.map((proj) =>
        proj.id === projectId ? { ...proj, title: trimmed.slice(0, 48), updatedAt: Date.now() } : proj
      )
    );
  };

  const handleDeleteLibraryProject = (projectId: string) => {
    setModelLibrary((prev) => prev.filter((proj) => proj.id !== projectId));
    if (activeLibraryProjectIdRef.current === projectId) {
      activeLibraryProjectIdRef.current = null;
      setActiveLibraryProjectId(null);
    }
    showViewportNotice(t("已从模型库移除该工程", "Removed project from library"), 2800);
  };

  const handleRefreshLibraryThumbnail = (projectId: string) => {
    const thumb = viewportActionsRef.current?.captureThumbnail() ?? null;
    if (!thumb) {
      showViewportNotice(t("请先切换到 3D 视口以更新缩略图", "Switch to 3D viewport to refresh thumbnail"), 3200);
      return;
    }
    setModelLibrary((prev) =>
      prev.map((proj) => (proj.id === projectId ? { ...proj, thumbnail: thumb, updatedAt: Date.now() } : proj))
    );
    showViewportNotice(t("已更新工程缩略图", "Thumbnail updated"), 2400);
  };

  const handleReorderLibraryProjects = (sourceId: string, targetId: string) => {
    if (!sourceId || !targetId || sourceId === targetId) return;
    setModelLibrary((prev) => {
      const fromIdx = prev.findIndex((p) => p.id === sourceId);
      const toIdx = prev.findIndex((p) => p.id === targetId);
      if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return prev;
      const next = [...prev];
      const [moved] = next.splice(fromIdx, 1);
      if (!moved) return prev;
      next.splice(toIdx, 0, moved);
      return next;
    });
  };

  useEffect(() => {
    activeThreadIdRef.current = activeThreadId;
  }, [activeThreadId]);

  useEffect(() => {
    saveStoredThreads(threads);
  }, [threads]);

  const syncThreadMessages = (
    threadId: string,
    nextMessages: ChatMessage[],
    ownerTabId?: string
  ) => {
    if (nextMessages.length === 0) return;
    const now = Date.now();
    const title = deriveThreadTitle(nextMessages);
    setThreads((prev) => {
      const idx = prev.findIndex((t) => t.id === threadId);
      if (idx === -1) {
        return [{ id: threadId, title, updatedAt: now, messages: nextMessages }, ...prev].slice(
          0,
          MAX_SAVED_THREADS
        );
      }
      const updated = [...prev];
      updated[idx] = { ...updated[idx], title, updatedAt: now, messages: nextMessages };
      return updated;
    });
    const tabId = ownerTabId || activeProjectIdRef.current;
    setProjectTabs((prev) =>
      prev.map((tab) =>
        tab.id === tabId
          ? {
              ...tab,
              activeThreadId: threadId,
              threadIds: tab.threadIds.includes(threadId)
                ? tab.threadIds
                : [threadId, ...tab.threadIds],
              updatedAt: now,
            }
          : tab
      )
    );
  };

  const applySnapshot = (
    next: StudioSnapshot,
    options?: { preserveCodeDraft?: boolean }
  ) => {
    snapshotRef.current = next;
    setSnapshot(next);
    if (!options?.preserveCodeDraft) {
      latestScultaCodeRef.current = next.code;
      setCodeDraft(next.code);
    }
    latestScultaUnitRef.current = (next.unit || "mm") as ScultaUnit;
    if (next.scultaVersion) {
      setScultaVersion(next.scultaVersion);
    }
    if (next.observation && typeof next.observation.elapsed_ms === "number") {
      setLastElapsedMs(next.observation.elapsed_ms);
    }
    const partMap = next.observation?.parts || {};
    setSelectedPart((curr) => (curr && partMap[curr] ? curr : null));
  };

  useEffect(() => {
    let mounted = true;
    fetchState()
      .then((data) => {
        if (!mounted) return;
        applySnapshot(data);
        if (data.defaultModel === "gemini-4-hydrogen") {
          setModelPresetId("hydrogen-medium");
        }
      })
      .catch((err) => {
        if (!mounted) return;
        setBootError(
          err instanceof Error
            ? err.message
            : t("初始化 Sculta 工作台失败", "Failed to initialize Sculta Studio"),
        );
      });
    fetchModelQuota()
      .then((q) => {
        if (mounted) setModelQuota(q);
      })
      .catch(() => {
        // Non-blocking
      });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (activeTab !== "skill" || skillInfo) return;
    setSkillLoading(true);
    fetchSkill()
      .then((info) => setSkillInfo(info))
      .catch(() => {
        // Handled by empty state
      })
      .finally(() => setSkillLoading(false));
  }, [activeTab, skillInfo]);

  // Silently hydrate full lint & CAD features omitted from compact transform/undo responses when user opens Inspect tab
  useEffect(() => {
    if (
      activeTab === "inspect" &&
      activeEngine === "sculta" &&
      snapshot?.glbAvailable &&
      !snapshot?.lint
    ) {
      void fetchState()
        .then((full) => {
          if (snapshotRef.current && full.revision < snapshotRef.current.revision) return;
          applySnapshot(full, {
            preserveCodeDraft: latestScultaCodeRef.current !== full.code,
          });
        })
        .catch(() => {});
    }
  }, [activeTab, activeEngine, snapshot?.revision, snapshot?.glbAvailable, snapshot?.lint]);

  const handleRefreshState = async () => {
    setEvalBusy(true);
    try {
      const next = await fetchState();
      applySnapshot(next);
      setCodeError(null);
    } catch (err) {
      setCodeError(err instanceof Error ? err.message : t("刷新失败", "Refresh failed"));
    } finally {
      setEvalBusy(false);
    }
  };

  const handleRunCode = async (overrideCode?: string, overrideStrict?: boolean) => {
    const targetCode = overrideCode ?? latestScultaCodeRef.current ?? codeDraft;
    const targetStrict = overrideStrict ?? strictMode;
    if (!targetCode.trim() || evalBusy) return;
    setEvalBusy(true);
    setCodeError(null);
    setImportNotice(null);
    scultaNonAffineInFlightRef.current += 1;
    const evalStartedAt = Date.now();
    try {
      const prevSnap: SceneHistoryEntry | null = snapshotRef.current
        ? {
            code: snapshotRef.current.code,
            unit: (snapshotRef.current.unit || "mm") as ScultaUnit,
            strict: strictMode,
          }
        : null;
      const unitMatch = targetCode.match(/units\(\s*["'](m|cm|mm|um|in|ft)["']\s*\)/);
      const targetUnit =
        (unitMatch?.[1] as ScultaUnit | undefined) || snapshotRef.current?.unit || "mm";
      const next = await enqueueScultaMutation(() =>
        evalScript({
          code: targetCode,
          strict: targetStrict,
          unit: targetUnit,
          replace: true,
        })
      );
      if (prevSnap && prevSnap.code !== next.code) {
        setSceneUndoStack((prev) => [...prev.slice(-39), prevSnap]);
        setSceneRedoStack([]);
      }
      applySnapshot(next);
      if (next.permissiveWarning) {
        setImportNotice(next.permissiveWarning);
      }
      if (next.observation?.ok && next.code.trim() && Object.keys(next.observation.parts || {}).length > 0) {
        recordModelProject({
          engine: "sculta",
          code: next.code,
          unit: (next.unit || targetUnit) as ScultaUnit,
          parts: next.observation.parts,
          modelingDurationMs: Date.now() - evalStartedAt,
          silent: true,
        });
      }
      return next;
    } catch (err) {
      setCodeError(err instanceof Error ? err.message : t("脚本执行失败", "Script execution failed"));
      return null;
    } finally {
      scultaNonAffineInFlightRef.current = Math.max(0, scultaNonAffineInFlightRef.current - 1);
      setEvalBusy(false);
    }
  };

  const handleImportCode = (content: string) => {
    latestScultaCodeRef.current = content;
    setCodeDraft(content);
    void handleRunCode(content);
  };

  const handleRepairMesh = () => {
    const trimmed = (latestScultaCodeRef.current || codeDraft).trim();
    if (!trimmed || evalBusy) return;
    const partNames = Object.keys(snapshot?.observation?.parts || {});
    const targetPart =
      selectedPart && partNames.includes(selectedPart)
        ? selectedPart
        : partNames[partNames.length - 1];
    if (!targetPart) return;
    const loadLineRe = new RegExp(`^(${targetPart}\\s*=\\s*load\\([^\\n]+\\))$`, "m");
    const repaired = /remesh\s*\(/.test(trimmed)
      ? trimmed
      : loadLineRe.test(trimmed) && !trimmed.includes(`${targetPart} = ${targetPart}`)
        ? `${trimmed.replace(loadLineRe, "$1 | remesh(voxel_size=0.0)")}\n`
        : `${trimmed}\n${targetPart} = ${targetPart} | remesh(voxel_size=0.0)\n`;
    latestScultaCodeRef.current = repaired;
    setCodeDraft(repaired);
    void handleRunCode(repaired, false).then((next) => {
      if (next?.observation?.ok) {
        setStrictMode(true);
      }
    });
  };

  const handleImportAsset = async (file: File) => {
    if (evalBusy) return;
    setEvalBusy(true);
    setCodeError(null);
    setImportNotice(null);
    scultaNonAffineInFlightRef.current += 1;
    try {
      const arrayBuf = await file.arrayBuffer();
      const bytes = new Uint8Array(arrayBuf);
      let binary = "";
      const chunkSize = 0x8000;
      for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
      }
      const base64 = window.btoa(binary);
      const next = await enqueueScultaMutation(() =>
        importAssetFile({
          filename: file.name,
          base64,
          unit: snapshotRef.current?.unit || "mm",
          replace: true,
        })
      );
      applySnapshot(next);
      if (next.strictFallback) {
        setStrictMode(false);
        setImportNotice(
          next.warning ||
            t(
              `已自动关闭「严格校验」并以宽松模式载入 ${next.assetName}，可直接预览、变换或导出。`,
              `Strict check was disabled and ${next.assetName} loaded in permissive mode for preview, transforms, or export.`,
            )
        );
      } else if (next.warning) {
        setImportNotice(next.warning);
      } else {
        setImportNotice(
          t(
            `已载入 ${next.assetName}（变量 ${next.partName}），可直接在编辑器追加 | cut(...)、| move(...) 等操作并运行，或在文本建模中直接修改。`,
            `Loaded ${next.assetName} as "${next.partName}". Append pipe ops like | cut(...) or | move(...) in Code, or ask AI to edit it.`,
          )
        );
      }
      if (next.code.trim() && Object.keys(next.observation?.parts || {}).length > 0) {
        recordModelProject({
          asNew: true,
          explicitTitle: file.name.replace(/\.[^.]+$/, ""),
          engine: "sculta",
          code: next.code,
          unit: (next.unit || "mm") as ScultaUnit,
          parts: next.observation?.parts || {},
          silent: true,
        });
      }
    } catch (err) {
      setCodeError(err instanceof Error ? err.message : t("导入三维模型失败", "Failed to import 3D asset"));
    } finally {
      scultaNonAffineInFlightRef.current = Math.max(0, scultaNonAffineInFlightRef.current - 1);
      setEvalBusy(false);
    }
  };

  const applyBobNonAffineMutation = async (
    nextCode: string,
    options: {
      notice: string;
      selectAfter?: string | null;
      deltaCode?: string;
    }
  ): Promise<boolean> => {
    const baseCode = latestBobCodeRef.current;
    const prevEntry: BobHistoryEntry = {
      code: baseCode,
      strict: strictMode,
      ...(options.deltaCode
        ? {
            op: {
              partNames: [],
              transform: {},
              inverseTransform: {},
              deltaCode: options.deltaCode,
            },
          }
        : {}),
    };

    setBobUndoStack((prev) => [...prev.slice(-39), prevEntry]);
    setBobRedoStack([]);
    latestBobCodeRef.current = nextCode;
    setBobCodeDraft(nextCode);
    if (options.selectAfter !== undefined) {
      setSelectedPart(options.selectAfter);
    }
    showViewportNotice(options.notice);

    bobNonAffineInFlightRef.current += 1;
    try {
      const next = await enqueueBobMutation(() =>
        evalBobScript({ code: nextCode, strict: prevEntry.strict })
      );
      if (!next.observation.ok && prevEntry.strict) {
        throw new Error(next.observation.error || t("Bob 操作未通过校验", "Bob check failed"));
      }
      applyBobSnapshot(next, {
        preserveCodeDraft: latestBobCodeRef.current !== next.code,
      });
      fetchEnginesStatus().then(setEnginesStatus).catch(() => {});
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : t("操作失败", "Action failed");
      if (latestBobCodeRef.current === nextCode) {
        setBobUndoStack((prev) => prev.slice(0, -1));
        latestBobCodeRef.current = prevEntry.code;
        setBobCodeDraft(prevEntry.code);
      }
      showViewportNotice(t(`操作失败：${msg.slice(0, 60)}`, `Failed: ${msg.slice(0, 60)}`), 5500);
      return false;
    } finally {
      bobNonAffineInFlightRef.current = Math.max(0, bobNonAffineInFlightRef.current - 1);
    }
  };

  const applyPartCodeMutation = async (
    nextCode: string,
    options: {
      notice: string;
      selectAfter?: string | null;
      deltaCode?: string;
    }
  ): Promise<boolean> => {
    const baseCode = latestScultaCodeRef.current;
    const prevUnit = latestScultaUnitRef.current;
    const prevStrict = strictMode;
    const prevSnapshot: SceneHistoryEntry = {
      code: baseCode,
      unit: prevUnit,
      strict: prevStrict,
    };

    setSceneUndoStack((prev) => [...prev.slice(-39), prevSnapshot]);
    setSceneRedoStack([]);
    latestScultaCodeRef.current = nextCode;
    setCodeDraft(nextCode);
    setCodeError(null);
    if (options.selectAfter !== undefined) {
      setSelectedPart(options.selectAfter);
    }
    showViewportNotice(options.notice);

    scultaNonAffineInFlightRef.current += 1;
    try {
      const next = await enqueueScultaMutation(() =>
        evalScript({
          code: nextCode,
          baseCode,
          deltaCode: options.deltaCode,
          strict: prevStrict,
          unit: prevUnit,
          replace: false,
          compact: true,
        })
      );
      applySnapshot(next, {
        preserveCodeDraft: latestScultaCodeRef.current !== next.code,
      });
      if (next.permissiveWarning) {
        setImportNotice(next.permissiveWarning);
      }
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : t("操作失败", "Action failed");
      setCodeError(msg);
      if (latestScultaCodeRef.current === nextCode) {
        setSceneUndoStack((prev) => prev.slice(0, -1));
        latestScultaCodeRef.current = prevSnapshot.code;
        setCodeDraft(prevSnapshot.code);
      }
      showViewportNotice(t(`操作失败：${msg.slice(0, 60)}`, `Failed: ${msg.slice(0, 60)}`), 6000);
      return false;
    } finally {
      scultaNonAffineInFlightRef.current = Math.max(0, scultaNonAffineInFlightRef.current - 1);
    }
  };

  const handleDeletePart = (partName: string) => {
    const base = (
      activeEngine === "bob" ? latestBobCodeRef.current : latestScultaCodeRef.current
    ).trim();
    if (!base) return;
    const delta = `del("${partName}")`;
    const nextCode = `${base}\n${delta}\n`;
    const notice = t(`已删除 @${partName}（代码已同步）`, `Deleted @${partName} (code synced)`);
    const selectAfter = selectedPart === partName ? null : undefined;
    if (activeEngine === "bob") {
      void applyBobNonAffineMutation(nextCode, { notice, selectAfter, deltaCode: delta });
      return;
    }
    void applyPartCodeMutation(nextCode, { notice, selectAfter, deltaCode: delta });
  };

  const handleDeleteParts = (partNames: string[]) => {
    const unique = Array.from(new Set(partNames.filter(Boolean)));
    if (unique.length === 0) return;
    if (unique.length === 1) {
      handleDeletePart(unique[0]);
      return;
    }
    const base = (
      activeEngine === "bob" ? latestBobCodeRef.current : latestScultaCodeRef.current
    ).trim();
    if (!base) return;
    const delLines = unique.map((name) => `del("${name}")`).join("\n");
    const nextCode = `${base}\n${delLines}\n`;
    const notice = t(
      `已批量删除 ${unique.length} 个零件（代码已同步）`,
      `Deleted ${unique.length} parts (code synced)`,
    );
    const selectAfter = selectedPart && unique.includes(selectedPart) ? null : undefined;
    if (activeEngine === "bob") {
      void applyBobNonAffineMutation(nextCode, { notice, selectAfter, deltaCode: delLines });
      return;
    }
    void applyPartCodeMutation(nextCode, { notice, selectAfter, deltaCode: delLines });
  };

  const handleDuplicatePart = (partName: string, offsetX: number) => {
    const base = (
      activeEngine === "bob" ? latestBobCodeRef.current : latestScultaCodeRef.current
    ).trim();
    if (!base) return;
    const partsMap =
      activeEngine === "bob"
        ? bobSnapshotRef.current?.observation?.parts || {}
        : snapshotRef.current?.observation?.parts || {};
    const copyName = makeUniquePartName(partName, partsMap);
    const delta = `${copyName} = ${partName} | move(${formatScultaNum(offsetX)}, 0, 0)`;
    const nextCode = `${base}\n${delta}\n`;
    const notice = t(`已复制为 @${copyName}（代码已同步）`, `Duplicated as @${copyName} (code synced)`);
    if (activeEngine === "bob") {
      void applyBobNonAffineMutation(nextCode, { notice, selectAfter: copyName, deltaCode: delta });
      return;
    }
    void applyPartCodeMutation(nextCode, { notice, selectAfter: copyName, deltaCode: delta });
  };

  const handleRenamePart = (oldName: string, newName: string) => {
    const base = (
      activeEngine === "bob" ? latestBobCodeRef.current : latestScultaCodeRef.current
    ).trim();
    if (!base) return;
    const delta = `${newName} = ${oldName}\ndel("${oldName}")`;
    const nextCode = `${base}\n${delta}\n`;
    const notice = t(`已重命名为 @${newName}（代码已同步）`, `Renamed to @${newName} (code synced)`);
    setAssemblyParentsByEngine((prev) => {
      const updated = renamePartInHierarchy(prev[activeEngine], oldName, newName);
      if (updated === prev[activeEngine]) return prev;
      saveAssemblyParents(updated, activeEngine);
      return { ...prev, [activeEngine]: updated };
    });
    if (activeEngine === "bob") {
      void applyBobNonAffineMutation(nextCode, { notice, selectAfter: newName, deltaCode: delta });
      return;
    }
    void applyPartCodeMutation(nextCode, { notice, selectAfter: newName, deltaCode: delta });
  };

  const handlePreviewTransformCode = (
    partNames: string[] | null,
    transform: PartTransformPayload | null
  ) => {
    if (activeTabRef.current !== "code") return;
    if (activeEngine === "bob") {
      const base = latestBobCodeRef.current;
      if (!partNames || !transform || partNames.length === 0) {
        setBobCodeDraft(base);
        return;
      }
      const syncRes = buildTransformScriptSync(base, partNames, transform);
      setBobCodeDraft(syncRes ? syncRes.nextCode : base);
      return;
    }
    const base = latestScultaCodeRef.current;
    if (!partNames || !transform || partNames.length === 0) {
      setCodeDraft(base);
      return;
    }
    const syncRes = buildTransformScriptSync(base, partNames, transform);
    setCodeDraft(syncRes ? syncRes.nextCode : base);
  };

  const handleBobTransformParts = async (
    partNames: string[],
    transform: PartTransformPayload
  ): Promise<boolean> => {
    const unique = Array.from(new Set(partNames.filter(Boolean)));
    if (unique.length === 0) return false;
    const baseCode = latestBobCodeRef.current;
    if (!baseCode.trim()) return false;
    const syncRes = buildTransformScriptSync(baseCode, unique, transform);
    if (!syncRes) return false;

    const pureAffine = isPureAffineTransform(transform);
    const invTransform = pureAffine ? invertAffineTransform(transform) : null;
    const prevEntry: BobHistoryEntry = {
      code: baseCode,
      strict: strictMode,
      ...(pureAffine && invTransform
        ? {
            op: {
              partNames: unique,
              transform,
              inverseTransform: invTransform,
              deltaCode: syncRes.deltaCode,
            },
          }
        : {}),
    };

    const notice =
      unique.length === 1
        ? t(`已更新 @${unique[0]} 变换（代码已同步）`, `Updated @${unique[0]} transform (code synced)`)
        : t(
            `已更新 ${unique.length} 个零件变换（代码已同步）`,
            `Updated transforms for ${unique.length} parts (code synced)`,
          );

    setBobUndoStack((prev) => [...prev.slice(-39), prevEntry]);
    setBobRedoStack([]);
    latestBobCodeRef.current = syncRes.nextCode;
    setBobCodeDraft(syncRes.nextCode);
    showViewportNotice(notice);

    if (!pureAffine) {
      bobNonAffineInFlightRef.current += 1;
    }
    try {
      const hadPendingNonAffine = bobNonAffineInFlightRef.current > 0;
      const next = await enqueueBobMutation(() =>
        evalBobScript({ code: syncRes.nextCode, strict: prevEntry.strict })
      );
      if (!next.observation.ok && prevEntry.strict) {
        throw new Error(next.observation.error || t("Bob 变换未通过校验", "Bob transform failed"));
      }
      if (pureAffine && !hadPendingNonAffine) {
        viewportActionsRef.current?.skipGlbReloadForRevision(next.revision);
      }
      applyBobSnapshot(next, {
        preserveCodeDraft: latestBobCodeRef.current !== next.code,
      });
      fetchEnginesStatus().then(setEnginesStatus).catch(() => {});
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : t("操作失败", "Action failed");
      if (latestBobCodeRef.current === syncRes.nextCode) {
        setBobUndoStack((prev) => prev.slice(0, -1));
        latestBobCodeRef.current = prevEntry.code;
        setBobCodeDraft(prevEntry.code);
      }
      showViewportNotice(t(`操作失败：${msg.slice(0, 60)}`, `Failed: ${msg.slice(0, 60)}`), 5500);
      return false;
    } finally {
      if (!pureAffine) {
        bobNonAffineInFlightRef.current = Math.max(0, bobNonAffineInFlightRef.current - 1);
      }
    }
  };

  const handleTransformParts = async (
    partNames: string[],
    transform: PartTransformPayload
  ): Promise<boolean> => {
    if (activeEngine === "bob") {
      return handleBobTransformParts(partNames, transform);
    }
    const unique = Array.from(new Set(partNames.filter(Boolean)));
    if (unique.length === 0) return false;
    const baseCode = latestScultaCodeRef.current;
    if (!baseCode.trim()) return false;
    const syncRes = buildTransformScriptSync(baseCode, unique, transform);
    if (!syncRes) return false;

    const pureAffine = isPureAffineTransform(transform);
    const invTransform = pureAffine ? invertAffineTransform(transform) : null;
    const prevUnit = latestScultaUnitRef.current;
    const prevStrict = strictMode;
    const prevEntry: SceneHistoryEntry = {
      code: baseCode,
      unit: prevUnit,
      strict: prevStrict,
      ...(pureAffine && invTransform
        ? {
            op: {
              partNames: unique,
              transform,
              inverseTransform: invTransform,
              deltaCode: syncRes.deltaCode,
            },
          }
        : {}),
    };

    const notice =
      unique.length === 1
        ? t(`已更新 @${unique[0]} 变换（代码已同步）`, `Updated @${unique[0]} transform (code synced)`)
        : t(
            `已更新 ${unique.length} 个零件变换（代码已同步）`,
            `Updated transforms for ${unique.length} parts (code synced)`,
          );

    setSceneUndoStack((prev) => [...prev.slice(-39), prevEntry]);
    setSceneRedoStack([]);
    latestScultaCodeRef.current = syncRes.nextCode;
    setCodeDraft(syncRes.nextCode);
    setCodeError(null);
    showViewportNotice(notice);

    if (!pureAffine) {
      scultaNonAffineInFlightRef.current += 1;
    }
    try {
      const hadPendingNonAffine = scultaNonAffineInFlightRef.current > 0;
      const next = await enqueueScultaMutation(() =>
        evalScript({
          code: syncRes.nextCode,
          baseCode,
          deltaCode: syncRes.deltaCode,
          strict: prevStrict,
          unit: prevUnit,
          replace: false,
          compact: true,
        })
      );
      if (pureAffine && !hadPendingNonAffine) {
        viewportActionsRef.current?.skipGlbReloadForRevision(next.revision);
      }
      applySnapshot(next, {
        preserveCodeDraft: latestScultaCodeRef.current !== next.code,
      });
      if (next.permissiveWarning) {
        setImportNotice(next.permissiveWarning);
      }
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : t("操作失败", "Action failed");
      setCodeError(msg);
      if (latestScultaCodeRef.current === syncRes.nextCode) {
        setSceneUndoStack((prev) => prev.slice(0, -1));
        latestScultaCodeRef.current = prevEntry.code;
        setCodeDraft(prevEntry.code);
      }
      showViewportNotice(t(`操作失败：${msg.slice(0, 60)}`, `Failed: ${msg.slice(0, 60)}`), 6000);
      return false;
    } finally {
      if (!pureAffine) {
        scultaNonAffineInFlightRef.current = Math.max(0, scultaNonAffineInFlightRef.current - 1);
      }
    }
  };

  const handleTransformPart = (partName: string, transform: PartTransformPayload) => {
    void handleTransformParts([partName], transform);
  };

  const handleBobUndo = async () => {
    const stack = bobHistoryRef.current;
    if (stack.length === 0) return;
    const prev = stack[stack.length - 1];
    const currentEntry: BobHistoryEntry = {
      code: latestBobCodeRef.current,
      strict: strictMode,
      op: prev.op,
    };

    setBobUndoStack(stack.slice(0, -1));
    setBobRedoStack((redo) => [...redo.slice(-39), currentEntry]);

    const appliedLocal = Boolean(
      prev.op &&
        prev.op.partNames.length > 0 &&
        viewportActionsRef.current?.applyLocalTransform(prev.op.partNames, prev.op.inverseTransform)
    );
    latestBobCodeRef.current = prev.code;
    setBobCodeDraft(prev.code);
    setStrictMode(prev.strict);
    showViewportNotice(
      t("已撤销上一步（Ctrl+Y / Ctrl+Shift+Z 可重做）", "Undid last step (Ctrl+Y / Ctrl+Shift+Z to redo)"),
      3200
    );

    if (!appliedLocal) {
      bobNonAffineInFlightRef.current += 1;
    }
    try {
      const hadPendingNonAffine = bobNonAffineInFlightRef.current > 0;
      const next = await enqueueBobMutation(() =>
        prev.code.trim() ? evalBobScript({ code: prev.code, strict: prev.strict }) : resetBobScene()
      );
      if (appliedLocal && !hadPendingNonAffine) {
        viewportActionsRef.current?.skipGlbReloadForRevision(next.revision);
      }
      applyBobSnapshot(next, {
        preserveCodeDraft: latestBobCodeRef.current !== next.code,
      });
    } catch (err) {
      showViewportNotice(err instanceof Error ? err.message : t("撤销失败", "Undo failed"), 4500);
    } finally {
      if (!appliedLocal) {
        bobNonAffineInFlightRef.current = Math.max(0, bobNonAffineInFlightRef.current - 1);
      }
    }
  };

  const handleBobRedo = async () => {
    const stack = bobRedoHistoryRef.current;
    if (stack.length === 0) return;
    const target = stack[stack.length - 1];
    const currentEntry: BobHistoryEntry = {
      code: latestBobCodeRef.current,
      strict: strictMode,
      op: target.op,
    };

    setBobRedoStack(stack.slice(0, -1));
    setBobUndoStack((hist) => [...hist.slice(-39), currentEntry]);

    const appliedLocal = Boolean(
      target.op &&
        target.op.partNames.length > 0 &&
        viewportActionsRef.current?.applyLocalTransform(target.op.partNames, target.op.transform)
    );
    latestBobCodeRef.current = target.code;
    setBobCodeDraft(target.code);
    setStrictMode(target.strict);
    showViewportNotice(t("已重做（代码已同步）", "Redone (code synced)"), 2800);

    if (!appliedLocal) {
      bobNonAffineInFlightRef.current += 1;
    }
    try {
      const hadPendingNonAffine = bobNonAffineInFlightRef.current > 0;
      const next = await enqueueBobMutation(() =>
        target.code.trim() ? evalBobScript({ code: target.code, strict: target.strict }) : resetBobScene()
      );
      if (appliedLocal && !hadPendingNonAffine) {
        viewportActionsRef.current?.skipGlbReloadForRevision(next.revision);
      }
      applyBobSnapshot(next, {
        preserveCodeDraft: latestBobCodeRef.current !== next.code,
      });
    } catch (err) {
      showViewportNotice(err instanceof Error ? err.message : t("重做失败", "Redo failed"), 4500);
    } finally {
      if (!appliedLocal) {
        bobNonAffineInFlightRef.current = Math.max(0, bobNonAffineInFlightRef.current - 1);
      }
    }
  };

  const handleUndo = async () => {
    if (activeEngine === "bob") {
      await handleBobUndo();
      return;
    }
    const stack = sceneHistoryRef.current;
    if (stack.length > 0) {
      const prev = stack[stack.length - 1];
      const currentEntry: SceneHistoryEntry = {
        code: latestScultaCodeRef.current,
        unit: latestScultaUnitRef.current,
        strict: strictMode,
        op: prev.op,
      };

      setSceneUndoStack(stack.slice(0, -1));
      setSceneRedoStack((redo) => [...redo.slice(-39), currentEntry]);
      setCodeError(null);

      const appliedLocal = Boolean(
        prev.op &&
          prev.op.partNames.length > 0 &&
          viewportActionsRef.current?.applyLocalTransform(prev.op.partNames, prev.op.inverseTransform)
      );
      latestScultaCodeRef.current = prev.code;
      latestScultaUnitRef.current = prev.unit;
      setCodeDraft(prev.code);
      setStrictMode(prev.strict);
      showViewportNotice(
        t("已撤销上一步（Ctrl+Y / Ctrl+Shift+Z 可重做）", "Undid last step (Ctrl+Y / Ctrl+Shift+Z to redo)"),
        3200,
      );

      if (!appliedLocal) {
        scultaNonAffineInFlightRef.current += 1;
      }
      try {
        const hadPendingNonAffine = scultaNonAffineInFlightRef.current > 0;
        const next = await enqueueScultaMutation(() =>
          runTx("undo", undefined, {
            strict: prev.strict,
            compact: true,
            targetCode: prev.code,
            targetUnit: prev.unit,
          })
        );
        if (appliedLocal && !hadPendingNonAffine) {
          viewportActionsRef.current?.skipGlbReloadForRevision(next.revision);
        }
        applySnapshot(next, {
          preserveCodeDraft: latestScultaCodeRef.current !== next.code,
        });
      } catch (err) {
        setCodeError(err instanceof Error ? err.message : t("撤销失败", "Undo failed"));
      } finally {
        if (!appliedLocal) {
          scultaNonAffineInFlightRef.current = Math.max(0, scultaNonAffineInFlightRef.current - 1);
        }
      }
      return;
    }

    setCodeError(null);
    scultaNonAffineInFlightRef.current += 1;
    try {
      const next = await enqueueScultaMutation(() => runTx("undo", undefined, { compact: true }));
      applySnapshot(next);
    } catch (err) {
      setCodeError(err instanceof Error ? err.message : t("撤销失败", "Undo failed"));
    } finally {
      scultaNonAffineInFlightRef.current = Math.max(0, scultaNonAffineInFlightRef.current - 1);
    }
  };

  const handleRedo = async () => {
    if (activeEngine === "bob") {
      await handleBobRedo();
      return;
    }
    const stack = sceneRedoHistoryRef.current;
    if (stack.length === 0) return;
    const target = stack[stack.length - 1];
    const currentEntry: SceneHistoryEntry = {
      code: latestScultaCodeRef.current,
      unit: latestScultaUnitRef.current,
      strict: strictMode,
      op: target.op,
    };

    setSceneRedoStack(stack.slice(0, -1));
    setSceneUndoStack((hist) => [...hist.slice(-39), currentEntry]);
    setCodeError(null);

    const appliedLocal = Boolean(
      target.op &&
        target.op.partNames.length > 0 &&
        viewportActionsRef.current?.applyLocalTransform(target.op.partNames, target.op.transform)
    );
    latestScultaCodeRef.current = target.code;
    latestScultaUnitRef.current = target.unit;
    setCodeDraft(target.code);
    setStrictMode(target.strict);
    showViewportNotice(t("已重做（代码已同步）", "Redone (code synced)"), 2800);

    if (!appliedLocal) {
      scultaNonAffineInFlightRef.current += 1;
    }
    try {
      const hadPendingNonAffine = scultaNonAffineInFlightRef.current > 0;
      const next = await enqueueScultaMutation(() =>
        runTx("redo", undefined, {
          strict: target.strict,
          compact: true,
          targetCode: target.code,
          targetUnit: target.unit,
        })
      );
      if (appliedLocal && !hadPendingNonAffine) {
        viewportActionsRef.current?.skipGlbReloadForRevision(next.revision);
      }
      applySnapshot(next, {
        preserveCodeDraft: latestScultaCodeRef.current !== next.code,
      });
    } catch (err) {
      setCodeError(err instanceof Error ? err.message : t("重做失败", "Redo failed"));
    } finally {
      if (!appliedLocal) {
        scultaNonAffineInFlightRef.current = Math.max(0, scultaNonAffineInFlightRef.current - 1);
      }
    }
  };

  const handleReset = async () => {
    setEvalBusy(true);
    setCodeError(null);
    scultaNonAffineInFlightRef.current += 1;
    try {
      const next = await enqueueScultaMutation(() => runTx("reset"));
      setSceneUndoStack([]);
      setSceneRedoStack([]);
      setSelectedPart(null);
      applySnapshot(next);
    } catch (err) {
      setCodeError(err instanceof Error ? err.message : t("清空失败", "Reset failed"));
    } finally {
      scultaNonAffineInFlightRef.current = Math.max(0, scultaNonAffineInFlightRef.current - 1);
      setEvalBusy(false);
    }
  };

  const handleUnitChange = async (unit: ScultaUnit) => {
    setEvalBusy(true);
    setCodeError(null);
    scultaNonAffineInFlightRef.current += 1;
    try {
      const next = await enqueueScultaMutation(() => updateSessionUnit(unit));
      applySnapshot(next);
    } catch (err) {
      setCodeError(err instanceof Error ? err.message : t("切换单位失败", "Failed to change unit"));
    } finally {
      scultaNonAffineInFlightRef.current = Math.max(0, scultaNonAffineInFlightRef.current - 1);
      setEvalBusy(false);
    }
  };

  const handleExportBackup = () => {
    const activeScultaCode = codeDraft || snapshot?.code || "";
    const activeBobCode = bobCodeDraft || bobSnapshot?.code || "";
    const payload = createProjectBackup({
      threads,
      activeThreadId,
      activeMessages: messages,
      engine: activeEngine,
      scriptCode: activeEngine === "bob" ? activeBobCode : activeScultaCode,
      bobCode: activeBobCode,
      unit: (snapshot?.unit || "mm") as ScultaUnit,
      strictMode,
      modelPresetId,
    });
    const filename = downloadProjectBackup(payload);
    showViewportNotice(t(`已导出项目配置备份：${filename}`, `Exported backup: ${filename}`), 4500);
  };

  const handleImportBackup = async (file: File): Promise<{ ok: boolean; message: string }> => {
    if (chatLoading || evalBusy || bobEvalBusy || switchingEngine) {
      return {
        ok: false,
        message: t("当前正在执行建模任务，请稍后再导入备份。", "A modeling task is running. Try importing again shortly."),
      };
    }
    if (file.size > MAX_BACKUP_BYTES) {
      return {
        ok: false,
        message: t("备份文件超过 25 MB 上限，无法导入。", "Backup file exceeds the 25 MB limit."),
      };
    }

    const rawText = await file.text();
    const parsed = parseProjectBackup(rawText);

    const nextUnit = (parsed.unit || snapshot?.unit || "mm") as ScultaUnit;
    const nextStrict = typeof parsed.strictMode === "boolean" ? parsed.strictMode : strictMode;
    const hasValidModelPreset =
      parsed.modelPresetId && MODEL_OPTIONS.some((opt) => opt.id === parsed.modelPresetId);

    setStrictMode(nextStrict);
    if (hasValidModelPreset && parsed.modelPresetId) {
      setModelPresetId(parsed.modelPresetId);
    }

    // Restore chat threads & active thread
    setThreads(parsed.threads);
    if (parsed.threads.length > 0) {
      const targetThread =
        (parsed.activeThreadId &&
          parsed.threads.find((t) => t.id === parsed.activeThreadId)) ||
        parsed.threads[0];
      activeThreadIdRef.current = targetThread.id;
      setActiveThreadId(targetThread.id);
      setMessages(targetThread.messages);
    } else {
      const freshId = createThreadId();
      activeThreadIdRef.current = freshId;
      setActiveThreadId(freshId);
      setMessages([]);
    }

    setSceneUndoStack([]);
    setSceneRedoStack([]);
    setBobUndoStack([]);
    setBobRedoStack([]);
    setSelectedPart(null);
    setCodeError(null);
    setImportNotice(null);

    const threadCountText =
      parsed.threads.length > 0
        ? t(`已恢复 ${parsed.threads.length} 条对话`, `Restored ${parsed.threads.length} chat(s)`)
        : t("未包含对话历史", "No chat history included");

    const targetEngine: ModelingEngine =
      parsed.engine === "bob" || (!parsed.engine && parsed.hasBobCode && !parsed.hasScriptCode)
        ? "bob"
        : "sculta";

    if (targetEngine !== activeEngine) {
      setSwitchingEngine(true);
      try {
        const status = await switchModelingEngine(targetEngine);
        setEnginesStatus(status);
        setActiveEngine(targetEngine);
        setViewportMode("3d");
      } catch (err) {
        setSwitchingEngine(false);
        const errMsg = err instanceof Error ? err.message : t("切换引擎失败", "Failed to switch engine");
        return { ok: false, message: errMsg };
      } finally {
        setSwitchingEngine(false);
      }
    }

    if (targetEngine === "bob") {
      const bobScript = parsed.bobCode.trim() ? parsed.bobCode : parsed.scriptCode;
      if (bobScript.trim()) {
        latestBobCodeRef.current = bobScript;
        setBobCodeDraft(bobScript);
        setBobEvalBusy(true);
        try {
          const next = await evalBobScript({ code: bobScript, strict: nextStrict });
          applyBobSnapshot(next, { preserveCodeDraft: !next.observation.ok });
          setViewportMode("3d");
          fetchEnginesStatus().then(setEnginesStatus).catch(() => {});
          const msg = t(
            `${threadCountText}与 Bob-Pipe 脚本。`,
            `${threadCountText} and Bob-Pipe script.`,
          );
          showViewportNotice(t(`备份已恢复：${msg}`, `Backup restored: ${msg}`), 5500);
          return { ok: true, message: msg };
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : t("Bob 脚本执行失败", "Bob script execution failed");
          const msg = t(
            `${threadCountText}与 Bob 脚本，但重建模型失败：${errMsg.slice(0, 80)}`,
            `${threadCountText} and Bob script, but rebuild failed: ${errMsg.slice(0, 80)}`,
          );
          showViewportNotice(msg, 6500);
          return { ok: false, message: msg };
        } finally {
          setBobEvalBusy(false);
        }
      }

      const msg = t(
        `${threadCountText}（已切换至 Bob，备份中未包含脚本）。`,
        `${threadCountText} (switched to Bob, no script in backup).`,
      );
      showViewportNotice(t(`备份已恢复：${msg}`, `Backup restored: ${msg}`), 5000);
      return { ok: true, message: msg };
    }

    if (parsed.hasBobCode && parsed.bobCode.trim()) {
      latestBobCodeRef.current = parsed.bobCode;
      setBobCodeDraft(parsed.bobCode);
    }

    if (parsed.scriptCode.trim()) {
      latestScultaCodeRef.current = parsed.scriptCode;
      setCodeDraft(parsed.scriptCode);
      setEvalBusy(true);
      try {
        const next = await evalScript({
          code: parsed.scriptCode,
          strict: nextStrict,
          unit: nextUnit,
          replace: true,
        });
        applySnapshot(next);
        if (next.permissiveWarning) {
          setImportNotice(next.permissiveWarning);
        }
        const msg = t(
          `${threadCountText}与 Sculta 脚本（单位 ${nextUnit}）。`,
          `${threadCountText} and Sculta script (unit ${nextUnit}).`,
        );
        showViewportNotice(t(`备份已恢复：${msg}`, `Backup restored: ${msg}`), 5500);
        return { ok: true, message: msg };
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : t("脚本执行失败", "Script execution failed");
        setCodeError(errMsg);
        const msg = t(
          `${threadCountText}与脚本代码，但重建模型失败：${errMsg.slice(0, 80)}`,
          `${threadCountText} and script, but rebuild failed: ${errMsg.slice(0, 80)}`,
        );
        showViewportNotice(msg, 6500);
        return { ok: false, message: msg };
      } finally {
        setEvalBusy(false);
      }
    }

    if (parsed.unit && parsed.unit !== snapshot?.unit) {
      setEvalBusy(true);
      try {
        const next = await updateSessionUnit(nextUnit);
        applySnapshot(next);
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : t("切换单位失败", "Failed to change unit");
        setCodeError(errMsg);
        return {
          ok: false,
          message: t(`${threadCountText}，但切换单位失败：${errMsg}`, `${threadCountText}, but unit change failed: ${errMsg}`),
        };
      } finally {
        setEvalBusy(false);
      }
    }

    const msg = t(
      `${threadCountText}（单位 ${nextUnit}，备份中未包含脚本）。`,
      `${threadCountText} (unit ${nextUnit}, no script in backup).`,
    );
    showViewportNotice(t(`备份已恢复：${msg}`, `Backup restored: ${msg}`), 5000);
    return { ok: true, message: msg };
  };

  const handleNewThread = () => {
    if (messages.length > 0) {
      syncThreadMessages(activeThreadId, messages);
    }
    const nextId = createThreadId();
    activeThreadIdRef.current = nextId;
    setActiveThreadId(nextId);
    updateActiveProjectTabMeta({ activeThreadId: nextId });
    setMessages([]);
  };

  const handleSelectThread = (threadId: string) => {
    if (threadId === activeThreadId) return;
    if (messages.length > 0) {
      syncThreadMessages(activeThreadId, messages);
    }
    const found = visibleThreads.find((t) => t.id === threadId);
    if (!found) return;
    activeThreadIdRef.current = found.id;
    setActiveThreadId(found.id);
    updateActiveProjectTabMeta({ activeThreadId: found.id });
    setMessages(found.messages);
  };

  const handleDeleteThread = (threadId: string) => {
    setThreads((prev) => prev.filter((t) => t.id !== threadId));
    setProjectTabs((prev) =>
      prev.map((tab) => ({
        ...tab,
        threadIds: tab.threadIds.filter((id) => id !== threadId),
      }))
    );
    if (threadId === activeThreadId) {
      const nextId = createThreadId();
      activeThreadIdRef.current = nextId;
      setActiveThreadId(nextId);
      updateActiveProjectTabMeta({ activeThreadId: nextId });
      setMessages([]);
    }
  };

  const handleClearCurrentChat = () => {
    const currentId = activeThreadId;
    setMessages([]);
    setThreads((prev) => prev.filter((t) => t.id !== currentId));
    setProjectTabs((prev) =>
      prev.map((tab) =>
        tab.id === activeProjectIdRef.current
          ? { ...tab, threadIds: tab.threadIds.filter((id) => id !== currentId) }
          : tab
      )
    );
    const nextId = createThreadId();
    activeThreadIdRef.current = nextId;
    setActiveThreadId(nextId);
    updateActiveProjectTabMeta({ activeThreadId: nextId });
  };

  const handleMentionPart = (partName: string) => {
    setSelectedPart(partName);
    setChatPanelCollapsed(false);
    setWorkspaceMenuOpen(false);
    setActiveTab("chat");
    setChatInput((prev) => {
      if (prev.includes(`@${partName}`)) return prev;
      const prefix = prev && !/\s$/.test(prev) ? " " : "";
      return `${prev}${prefix}@${partName} `;
    });
    setFocusComposerTick((n) => n + 1);
  };

  const handleRecallMessage = (messageId: string) => {
    if (chatLoading) return;
    const idx = messages.findIndex((m) => m.id === messageId && m.role === "user");
    if (idx === -1) return;
    const target = messages[idx];
    const remaining = messages.slice(0, idx);
    const currentId = activeThreadId;

    setMessages(remaining);
    if (remaining.length === 0) {
      setThreads((prev) => prev.filter((t) => t.id !== currentId));
      const nextId = createThreadId();
      activeThreadIdRef.current = nextId;
      setActiveThreadId(nextId);
    } else {
      syncThreadMessages(currentId, remaining);
    }

    setChatInput(target.text || "");
    const restorableImages = (target.images || []).filter(
      (img) => Boolean(img && img.data && img.previewUrl)
    );
    setChatAttachments(restorableImages);
    setFocusComposerTick((n) => n + 1);
  };

  const clearProgressTimer = () => {
    if (progressClearTimerRef.current !== null) {
      window.clearTimeout(progressClearTimerRef.current);
      progressClearTimerRef.current = null;
    }
  };

  const advanceModelingProgress = (
    engine: ModelingEngine,
    rawStage: string | undefined,
    text: string | undefined,
    turn?: number,
    maxTurns?: number
  ) => {
    setModelingProgress((prev) => {
      const stage = normalizeProgressStage(rawStage);
      const nextTurn = typeof turn === "number" && turn >= 0 ? turn : prev?.turn ?? 0;
      const nextMaxTurns =
        typeof maxTurns === "number" && maxTurns > 0 ? maxTurns : prev?.maxTurns ?? 7;
      const startedAt = prev?.startedAt ?? Date.now();
      return {
        engine,
        stage,
        text: text || prev?.text || "",
        turn: nextTurn,
        maxTurns: nextMaxTurns,
        percent: computeModelingProgressPercent(stage, nextTurn, nextMaxTurns, prev?.percent ?? 0),
        startedAt,
      };
    });
  };

  const bumpModelingProgress = (delta: number) => {
    setModelingProgress((prev) => {
      if (!prev || prev.completed) return prev;
      return {
        ...prev,
        percent: Math.min(95, Math.max(prev.percent, Math.round(prev.percent + delta))),
      };
    });
  };

  const handleStopModeling = () => {
    if (agentAbortRef.current) {
      const stopText = t("正在中断建模...", "Stopping generation...");
      setStreamingStatus(stopText);
      setModelingProgress((prev) => (prev ? { ...prev, text: stopText } : prev));
      agentAbortRef.current.abort();
    }
  };

  const handleSendMessage = async (text: string, images: ChatImage[]) => {
    if (agentAbortRef.current) {
      agentAbortRef.current.abort();
      agentAbortRef.current = null;
    }
    clearProgressTimer();

    const controller = new AbortController();
    agentAbortRef.current = controller;
    const accumulatedTrace: ToolTraceEntry[] = [];
    let settled = false;
    let completedSuccessfully = false;
    const runStartedAt = Date.now();

    const targetThreadId = activeThreadId;
    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: "user",
      text,
      images: images.length > 0 ? images : undefined,
    };
    const historyPayload = messages
      .filter((m) => !m.error)
      .slice(-8)
      .map((m) => ({
        role: m.role,
        text:
          m.images && m.images.length > 0
            ? `${t(`[附图 ${m.images.length} 张]`, `[${m.images.length} image(s)]`)} ${m.text}`.trim()
            : m.text,
      }));

    const messagesWithUser = [...messages, userMsg];
    setMessages(messagesWithUser);
    syncThreadMessages(targetThreadId, messagesWithUser);
    setChatLoading(true);
    const initialConnectText =
      activeEngine === "bob"
        ? t("正在连接 Bob 引擎...", "Connecting to Bob engine...")
        : t("正在连接模型与 Sculta 内核...", "Connecting to model & Sculta kernel...");
    setStreamingStatus(initialConnectText);
    setModelingProgress({
      engine: activeEngine,
      stage: "connecting",
      text: initialConnectText,
      turn: 0,
      maxTurns: 7,
      percent: 8,
      startedAt: runStartedAt,
    });
    setLiveToolTrace([]);
    setStreamingNewParts([]);
    setCodeError(null);

    try {
      const preAiSnap: SceneHistoryEntry | null = snapshotRef.current
        ? {
            code: snapshotRef.current.code,
            unit: (snapshotRef.current.unit || "mm") as ScultaUnit,
            strict: strictMode,
          }
        : null;
      const preBobSnap: BobHistoryEntry | null = bobSnapshotRef.current
        ? {
            code: bobSnapshotRef.current.code,
            strict: strictMode,
          }
        : null;
      const selectedPreset = MODEL_OPTIONS.find((opt) => opt.id === modelPresetId) || MODEL_OPTIONS[0];
      const activePartSource =
        activeEngine === "bob"
          ? bobSnapshotRef.current?.observation?.parts || {}
          : snapshotRef.current?.observation?.parts || {};
      const matchedMentions = Array.from(text.matchAll(/@([a-zA-Z0-9_]+)/g))
        .map((m) => m[1])
        .filter((name): name is string => Boolean(name && activePartSource[name]));
      const targetPartsPayload = Array.from(new Set(matchedMentions));
      const referencesPreviousImage =
        images.length === 0 &&
        latestThreadReferenceImages.length > 0 &&
        /(?:原图|参考图|这张图|刚才的图|图片|草图|照片|截图|image|photo|reference|sketch|picture)/i.test(
          text
        );
      const effectiveImages = referencesPreviousImage ? latestThreadReferenceImages : images;

      const activeCard =
        activeModelSource === "custom"
          ? apiCards.find((card) => card.id === activeApiCardId && isValidCustomProviderConfig(card)) || null
          : null;
      const useCustomProvider = Boolean(activeCard);

      if (activeEngine === "bob") {
        setStreamingStatus(t("正在连接 Bob 引擎...", "Connecting to Bob engine..."));
        const bobResult = await streamBobAgentMessage(
          {
            message: text,
            images: effectiveImages.map((img) => ({
              mimeType: img.mimeType,
              data: img.data,
              name: img.name,
            })),
            history: historyPayload,
            model: activeCard ? activeCard.model : selectedPreset.model,
            thinkingLevel: activeCard ? undefined : selectedPreset.thinkingLevel,
            strict: strictMode,
            selectedPart,
            targetParts: targetPartsPayload,
            ...(useCustomProvider && activeCard
              ? {
                  customProvider: {
                    provider: activeCard.provider,
                    baseUrl: activeCard.baseUrl,
                    model: activeCard.model,
                    supportsVision: activeCard.supportsVision,
                    allowLocal: activeCard.allowLocal,
                    apiKey: apiCardKeys[activeCard.id] || "",
                  },
                }
              : {}),
          },
          {
            signal: controller.signal,
            onStatus: (payload) => {
              if (payload?.text) setStreamingStatus(payload.text);
              advanceModelingProgress(
                "bob",
                payload?.stage,
                payload?.text,
                payload?.turn,
                payload?.maxTurns
              );
            },
            onTool: (entry) => {
              accumulatedTrace.push(entry);
              setLiveToolTrace([...accumulatedTrace]);
              bumpModelingProgress(3);
            },
            onSnapshot: (nextBob) => {
              applyBobSnapshot(nextBob);
              bumpModelingProgress(4);
            },
            onQuota: (q) => setModelQuota(q),
          }
        );
        settled = true;
        if (bobResult.quota) setModelQuota(bobResult.quota);
        const finalBobSnap = bobResult.response?.bobSnapshot || bobResult.snapshot;
        if (finalBobSnap) {
          if (preBobSnap && preBobSnap.code !== finalBobSnap.code) {
            setBobUndoStack((prev) => [...prev.slice(-39), preBobSnap]);
            setBobRedoStack([]);
          }
          applyBobSnapshot(finalBobSnap);
        }
        fetchEnginesStatus().then(setEnginesStatus).catch(() => {});
        if (bobResult.aborted) {
          const assistantMsg: ChatMessage = {
            id: `a_bob_abort_${Date.now()}`,
            role: "assistant",
            text: t("已中断 Bob 建模任务。", "Bob modeling stopped."),
            toolTrace: accumulatedTrace.length > 0 ? accumulatedTrace : undefined,
          };
          const nextMessages = [...messagesWithUser, assistantMsg];
          syncThreadMessages(targetThreadId, nextMessages);
          if (activeThreadIdRef.current === targetThreadId) setMessages(nextMessages);
          setLastAgentOutcome({
            ok: false,
            aborted: true,
            threadId: targetThreadId,
            ts: Date.now(),
          });
        } else if (bobResult.response) {
          const res = bobResult.response;
          const assistantMsg: ChatMessage = {
            id: `a_bob_${Date.now()}`,
            role: "assistant",
            text: res.reply,
            toolTrace: res.toolTrace || accumulatedTrace,
            harness: res.harness,
            model: res.model,
            fallbackUsed: res.fallbackUsed,
            elapsedMs: res.elapsedMs,
          };
          const nextMessages = [...messagesWithUser, assistantMsg];
          syncThreadMessages(targetThreadId, nextMessages);
          if (activeThreadIdRef.current === targetThreadId) setMessages(nextMessages);
          completedSuccessfully = true;
          const finalElapsedMs =
            typeof res.elapsedMs === "number" ? res.elapsedMs : Date.now() - runStartedAt;
          const bobPartsCount = Object.keys(finalBobSnap?.observation?.parts || {}).length;
          if (finalBobSnap?.code?.trim() && bobPartsCount > 0) {
            recordModelProject({
              engine: "bob",
              code: finalBobSnap.code,
              unit: "m",
              parts: finalBobSnap.observation?.parts || {},
              threadId: targetThreadId,
              modelingDurationMs: finalElapsedMs,
              silent: true,
            });
          }
          setLastAgentOutcome({
            ok: true,
            threadId: targetThreadId,
            partCount: bobPartsCount,
            ts: Date.now(),
          });
          setModelingProgress((prev) => ({
            engine: "bob",
            stage: "done",
            text: t("Bob 建模完成", "Bob modeling complete"),
            turn: prev?.turn ?? 0,
            maxTurns: prev?.maxTurns ?? 7,
            percent: 100,
            startedAt: prev?.startedAt ?? runStartedAt,
            completed: true,
            elapsedMs: finalElapsedMs,
          }));
          progressClearTimerRef.current = window.setTimeout(() => {
            setModelingProgress(null);
            progressClearTimerRef.current = null;
          }, 1800);
        }
        return;
      }

      const result = await streamAgentMessage(
        {
          message: text,
          images: effectiveImages.map((img) => ({
            mimeType: img.mimeType,
            data: img.data,
            name: img.name,
          })),
          history: historyPayload,
          model: activeCard ? activeCard.model : selectedPreset.model,
          thinkingLevel: activeCard ? undefined : selectedPreset.thinkingLevel,
          strict: strictMode,
          selectedPart,
          targetParts: targetPartsPayload,
          assemblyParents: assemblyParentsByEngine.sculta,
          ...(useCustomProvider && activeCard
            ? {
                customProvider: {
                  provider: activeCard.provider,
                  baseUrl: activeCard.baseUrl,
                  model: activeCard.model,
                  supportsVision: activeCard.supportsVision,
                  allowLocal: activeCard.allowLocal,
                  apiKey: apiCardKeys[activeCard.id] || "",
                },
              }
            : {}),
        },
        {
          signal: controller.signal,
          onStatus: (payload) => {
            if (payload?.text) setStreamingStatus(payload.text);
            advanceModelingProgress(
              "sculta",
              payload?.stage,
              payload?.text,
              payload?.turn,
              payload?.maxTurns
            );
          },
          onTrace: (entry) => {
            accumulatedTrace.push(entry);
            setLiveToolTrace([...accumulatedTrace]);
            bumpModelingProgress(3);
          },
          onSnapshot: (payload) => {
            if (payload?.snapshot) {
              setStreamingNewParts(Array.isArray(payload.newParts) ? payload.newParts : []);
              applySnapshot(payload.snapshot);
              bumpModelingProgress(4);
            }
          },
          onQuota: (q) => {
            setModelQuota(q);
          },
        }
      );

      settled = true;
      if (result.quota) {
        setModelQuota(result.quota);
      }
      if (result.aborted) {
        if (result.snapshot) {
          if (preAiSnap && preAiSnap.code !== result.snapshot.code) {
            setSceneUndoStack((prev) => [...prev.slice(-39), preAiSnap]);
            setSceneRedoStack([]);
          }
          applySnapshot(result.snapshot);
        }
        const assistantMsg: ChatMessage = {
          id: `a_abort_${Date.now()}`,
          role: "assistant",
          text: t("已中断建模，已保留当前已生成的几何体。", "Generation stopped. Current geometry has been preserved."),
          toolTrace:
            result.toolTrace && result.toolTrace.length > 0
              ? result.toolTrace
              : accumulatedTrace.length > 0
              ? accumulatedTrace
              : undefined,
        };
        const nextMessages = [...messagesWithUser, assistantMsg];
        syncThreadMessages(targetThreadId, nextMessages);
        if (activeThreadIdRef.current === targetThreadId) {
          setMessages(nextMessages);
        }
        setLastAgentOutcome({
          ok: false,
          aborted: true,
          threadId: targetThreadId,
          ts: Date.now(),
        });
      } else if (result.response) {
        const res = result.response;
        if (res.snapshot) {
          if (preAiSnap && preAiSnap.code !== res.snapshot.code) {
            setSceneUndoStack((prev) => [...prev.slice(-39), preAiSnap]);
            setSceneRedoStack([]);
          }
          applySnapshot(res.snapshot);
        }
        // Silently hydrate full lint & CAD features omitted from compact SSE frames
        void fetchState()
          .then((full) => {
            if (snapshotRef.current && full.revision < snapshotRef.current.revision) return;
            applySnapshot(full, {
              preserveCodeDraft: latestScultaCodeRef.current !== full.code,
            });
          })
          .catch(() => {});
        const assistantMsg: ChatMessage = {
          id: `a_${Date.now()}`,
          role: "assistant",
          text: res.reply,
          toolTrace: res.toolTrace || accumulatedTrace,
          harness: res.harness,
          model: res.model,
          fallbackUsed: res.fallbackUsed,
          elapsedMs: res.elapsedMs,
        };
        const nextMessages = [...messagesWithUser, assistantMsg];
        syncThreadMessages(targetThreadId, nextMessages);
        if (activeThreadIdRef.current === targetThreadId) {
          setMessages(nextMessages);
        }
        completedSuccessfully = true;
        const finalElapsedMs =
          typeof res.elapsedMs === "number" ? res.elapsedMs : Date.now() - runStartedAt;
        const effectiveScultaSnap = res.snapshot || snapshotRef.current;
        const scultaPartsCount = Object.keys(effectiveScultaSnap?.observation?.parts || {}).length;
        if (effectiveScultaSnap?.code?.trim() && scultaPartsCount > 0) {
          recordModelProject({
            engine: "sculta",
            code: effectiveScultaSnap.code,
            unit: (effectiveScultaSnap.unit || "mm") as ScultaUnit,
            parts: effectiveScultaSnap.observation?.parts || {},
            threadId: targetThreadId,
            modelingDurationMs: finalElapsedMs,
            silent: true,
          });
        }
        setLastAgentOutcome({
          ok: true,
          threadId: targetThreadId,
          partCount: scultaPartsCount,
          ts: Date.now(),
        });
        setModelingProgress((prev) => ({
          engine: "sculta",
          stage: "done",
          text: t("Sculta 建模完成", "Sculta modeling complete"),
          turn: prev?.turn ?? 0,
          maxTurns: prev?.maxTurns ?? 7,
          percent: 100,
          startedAt: prev?.startedAt ?? runStartedAt,
          completed: true,
          elapsedMs: finalElapsedMs,
        }));
        progressClearTimerRef.current = window.setTimeout(() => {
          setModelingProgress(null);
          progressClearTimerRef.current = null;
        }, 1800);
      }
    } catch (err) {
      if (controller.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) {
        if (!settled) {
          const assistantMsg: ChatMessage = {
            id: `a_abort_${Date.now()}`,
            role: "assistant",
            text: t("已中断建模，已保留当前已生成的几何体。", "Generation stopped. Current geometry has been preserved."),
            toolTrace: accumulatedTrace.length > 0 ? accumulatedTrace : undefined,
          };
          const nextMessages = [...messagesWithUser, assistantMsg];
          syncThreadMessages(targetThreadId, nextMessages);
          if (activeThreadIdRef.current === targetThreadId) {
            setMessages(nextMessages);
          }
          setLastAgentOutcome({
            ok: false,
            aborted: true,
            threadId: targetThreadId,
            ts: Date.now(),
          });
        }
      } else {
        const errMsg =
          err instanceof Error ? err.message : t("请求失败，请稍后重试。", "Request failed. Please try again.");
        const assistantMsg: ChatMessage = {
          id: `e_${Date.now()}`,
          role: "assistant",
          text: errMsg,
          toolTrace: accumulatedTrace.length > 0 ? accumulatedTrace : undefined,
          error: true,
        };
        const nextMessages = [...messagesWithUser, assistantMsg];
        syncThreadMessages(targetThreadId, nextMessages);
        if (activeThreadIdRef.current === targetThreadId) {
          setMessages(nextMessages);
        }
        setLastAgentOutcome({
          ok: false,
          error: errMsg,
          threadId: targetThreadId,
          ts: Date.now(),
        });
      }
    } finally {
      if (agentAbortRef.current === controller) {
        agentAbortRef.current = null;
      }
      setChatLoading(false);
      setStreamingStatus(null);
      setLiveToolTrace([]);
      setStreamingNewParts([]);
      if (!completedSuccessfully) {
        clearProgressTimer();
        setModelingProgress(null);
      }
    }
  };

  return (
    <div className="h-screen flex flex-col bg-[#F4F5F7] text-[#111827] overflow-hidden">
      {/* Strict 3-zone Top Bar Contract: Brand/Engine | Browser-style Project Tabs | Actions */}
      <header className="h-14 shrink-0 bg-white border-b border-[#DCE0E6] px-4 lg:px-5 flex items-center justify-between gap-4 z-30">
        {/* Zone 1: Brand wordmark + independent engine switcher */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => {
              setActiveTab("chat");
              setChatPanelCollapsed(false);
              setWorkspaceMenuOpen(false);
            }}
            className="font-display text-lg font-bold tracking-tight text-[#111827] whitespace-nowrap shrink-0"
          >
            Sculta Studio
          </button>
          <EngineSwitcher
            activeEngine={activeEngine}
            status={enginesStatus}
            switching={switchingEngine}
            disabled={chatLoading || evalBusy || bobEvalBusy}
            onSwitch={(engine) => void handleSwitchEngine(engine)}
          />
          <input
            ref={bobFileInputRef}
            type="file"
            accept=".pipe,.obj,.stl"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void handleBobImportFile(file);
            }}
          />
        </div>

        {/* Zone 2: Browser-style independent multi-project tabs */}
        <ProjectTabsBar
          tabs={projectTabs}
          activeTabId={activeProjectId}
          busy={chatLoading || evalBusy || bobEvalBusy || switchingEngine || Boolean(loadingProjectId)}
          busyTabId={chatLoading || evalBusy || bobEvalBusy ? activeProjectId : null}
          onSelectTab={handleSwitchProjectTab}
          onNewTab={handleCreateProjectTab}
          onCloseTab={handleCloseProjectTab}
          onRenameTab={handleRenameProjectTab}
        />

        {/* Zone 3: Engine update + Export action + settings gear */}
        <div className="flex items-center gap-2 shrink-0">
          {activeEngine === "bob" ? (
            <>
              <BobUpdateButton
                currentVersion={bobVersion || bobSnapshot?.bobVersion || ""}
                disabled={chatLoading || bobEvalBusy || bobRenderBusy}
                onVersionChange={(v) => setBobVersion(v)}
                onUpdated={(result) => {
                  setBobVersion(result.currentVersion);
                  showViewportNotice(result.message, 5500);
                  fetchEnginesStatus().then(setEnginesStatus).catch(() => {});
                }}
              />
              <BobExportMenu
                disabled={!bobSnapshot?.glbAvailable}
                scriptCode={bobCodeDraft}
                onImportClick={() => bobFileInputRef.current?.click()}
                onExportBackup={handleExportBackup}
              />
            </>
          ) : (
            <>
              <ScultaUpdateButton
                currentVersion={scultaVersion || snapshot?.scultaVersion || ""}
                disabled={chatLoading || evalBusy}
                onVersionChange={setScultaVersion}
                onUpdated={(result) => {
                  setScultaVersion(result.currentVersion);
                  showViewportNotice(result.message, 5500);
                  void fetchState()
                    .then((next) => applySnapshot(next))
                    .catch(() => {});
                  setSkillInfo(null);
                }}
              />
              <ExportMenu
                disabled={!snapshot?.glbAvailable}
                revision={snapshot?.revision ?? 0}
                renderView={renderView}
                scriptCode={codeDraft}
                onExportBackup={handleExportBackup}
              />
            </>
          )}
          <ShortcutsButton />
          <SettingsMenu
            unit={(snapshot?.unit || "mm") as ScultaUnit}
            onUnitChange={handleUnitChange}
            strictMode={strictMode}
            onStrictModeChange={setStrictMode}
            modelPresetId={modelPresetId}
            onModelPresetChange={setModelPresetId}
            modelOptions={MODEL_OPTIONS}
            activeModelSource={activeModelSource}
            onActiveModelSourceChange={setActiveModelSource}
            apiCards={apiCards}
            activeApiCardId={activeApiCardId}
            apiCardKeys={apiCardKeys}
            onSaveApiCard={handleSaveApiCard}
            onDeleteApiCard={handleDeleteApiCard}
            onSelectApiCard={handleSelectApiCard}
            openSignal={settingsOpenSignal}
            onExportBackup={handleExportBackup}
            onImportBackup={handleImportBackup}
            backupBusy={evalBusy || bobEvalBusy || switchingEngine || chatLoading}
          />
        </div>
      </header>

      {/* Main Content Area: Merged Left Workbench Panel + Viewport */}
      {bootError ? (
        <main className="flex-1 flex flex-col items-center justify-center p-8 text-center">
          <p className="text-sm font-medium text-[#991B1B] mb-2">{bootError}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-4 py-2 text-xs font-medium text-white bg-[#0F766E] rounded-lg hover:bg-[#0D655E] transition-colors"
          >
            {t("重新加载", "Reload")}
          </button>
        </main>
      ) : (
        <main className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
          {activeTab === "skill" ? (
            <div className="relative flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
              <WorkspaceToolBar
                activeTab={activeTab}
                menuOpen={workspaceMenuOpen}
                onToggleMenu={() => setWorkspaceMenuOpen((prev) => !prev)}
                onSelectTab={(tabId) => {
                  setWorkspaceMenuOpen(false);
                  if (tabId !== "skill") setChatPanelCollapsed(false);
                  setActiveTab(tabId);
                }}
              />
              <div className="relative flex-1 min-h-0 flex overflow-hidden">
                {activeEngine === "bob" ? (
                  <div className="flex-1 min-h-0 overflow-hidden">
                    <BobSkillPanel />
                  </div>
                ) : (
                  <SkillDocsView skill={skillInfo} loading={skillLoading} />
                )}
                {workspaceMenuOpen && (
                  <>
                    <button
                      type="button"
                      aria-label={t("关闭建模工作区", "Close workspace menu")}
                      onClick={() => setWorkspaceMenuOpen(false)}
                      className="absolute inset-0 z-40 bg-black/15 cursor-default"
                    />
                    <WorkspaceHubOverlay
                      activeTab={activeTab}
                      onClose={() => setWorkspaceMenuOpen(false)}
                      onSelectTab={(tabId) => {
                        setWorkspaceMenuOpen(false);
                        if (tabId !== "skill") setChatPanelCollapsed(false);
                        setActiveTab(tabId);
                      }}
                      className="absolute top-0 bottom-0 left-0 z-50 w-full sm:w-[360px] lg:w-[420px] border-r border-[#DCE0E6] shadow-xl"
                    />
                  </>
                )}
              </div>
            </div>
          ) : (
            <div className="flex-1 min-w-0 min-h-0 flex flex-col lg:flex-row overflow-hidden">
              {/* Merged Tool Workbench Panel (Hub Overlay + Top Icon Switcher + Active Panel) */}
              <aside
                className={`relative z-20 shrink-0 flex flex-col border-b lg:border-b-0 lg:border-r border-[#DCE0E6] bg-white transition-[width,height] duration-150 ${
                  chatPanelCollapsed
                    ? "w-full h-10 lg:w-10 lg:h-full overflow-hidden"
                    : "w-full lg:w-[420px] h-[46%] lg:h-full overflow-hidden lg:overflow-visible"
                }`}
              >
            {chatPanelCollapsed ? (
              <button
                type="button"
                onClick={() => setChatPanelCollapsed(false)}
                className="w-full h-full flex lg:flex-col items-center justify-center lg:justify-start gap-2 lg:gap-3 px-4 lg:px-0 lg:py-3.5 text-[#4B5563] hover:text-[#0F766E] hover:bg-[#F0FDFA]/60 transition-colors"
                title={t("展开工作面板", "Expand workbench panel")}
                aria-label={t("展开工作面板", "Expand workbench panel")}
              >
                <QiSidebarLeftOpen size={16} optical className="shrink-0" />
                {chatLoading && (
                  <QiLoader size={13} optical className="animate-spin text-[#0F766E] shrink-0" />
                )}
                <span className="text-xs font-medium tracking-wide whitespace-nowrap lg:[writing-mode:vertical-rl]">
                  {chatLoading
                    ? t("建模中...", "Generating...")
                    : activeTab === "image"
                      ? t("展开图片建模", "Expand Image")
                      : activeTab === "code"
                        ? t("展开代码编辑", "Expand Code")
                        : activeTab === "inspect"
                          ? t("展开几何检查", "Expand Inspect")
                          : t("展开文本建模", "Expand Text")}
                </span>
              </button>
            ) : (
              <>
                <WorkspaceToolBar
                  activeTab={activeTab}
                  menuOpen={workspaceMenuOpen}
                  onToggleMenu={() => setWorkspaceMenuOpen((prev) => !prev)}
                  onSelectTab={(tabId) => {
                    setWorkspaceMenuOpen(false);
                    setActiveTab(tabId);
                  }}
                  onCollapse={() => {
                    setWorkspaceMenuOpen(false);
                    setChatPanelCollapsed(true);
                  }}
                />
                {workspaceMenuOpen && (
                  <WorkspaceHubOverlay
                    activeTab={activeTab}
                    onClose={() => setWorkspaceMenuOpen(false)}
                    onSelectTab={(tabId) => {
                      setWorkspaceMenuOpen(false);
                      setActiveTab(tabId);
                    }}
                    onCollapse={() => {
                      setWorkspaceMenuOpen(false);
                      setChatPanelCollapsed(true);
                    }}
                  />
                )}
              </>
            )}
            <div className={chatPanelCollapsed ? "hidden" : "relative flex-1 min-h-0 overflow-hidden lg:overflow-visible"}>
            <div className={activeTab === "image" ? "h-full" : "hidden"}>
              <ImageModelingPanel
                engine={activeEngine}
                loading={chatLoading}
                model={modelPresetId}
                onModelChange={setModelPresetId}
                activeModelSource={activeModelSource}
                onActiveModelSourceChange={setActiveModelSource}
                apiCards={apiCards}
                activeApiCardId={activeApiCardId}
                apiCardKeys={apiCardKeys}
                onSelectApiCard={handleSelectApiCard}
                onOpenApiCardManager={handleOpenApiCardManager}
                modelQuota={modelQuota}
                modelingProgress={modelingProgress}
                existingPartCount={activePartCount}
                selectedPart={selectedPart}
                hasThreadMessages={messages.length > 0}
                lastRunOutcome={lastAgentOutcome}
                threads={visibleThreads}
                activeThreadId={activeThreadId}
                onNewThread={() => {
                  setLastAgentOutcome(null);
                  handleNewThread();
                }}
                onSelectThread={(threadId) => {
                  setLastAgentOutcome(null);
                  handleSelectThread(threadId);
                  setWorkspaceMenuOpen(false);
                  setChatPanelCollapsed(false);
                  setActiveTab("chat");
                }}
                onDeleteThread={handleDeleteThread}
                onGenerate={(prompt, images) => void handleSendMessage(prompt, images)}
                onStop={handleStopModeling}
                onOpenTextModeling={() => {
                  setWorkspaceMenuOpen(false);
                  setChatPanelCollapsed(false);
                  setActiveTab("chat");
                  setFocusComposerTick((n) => n + 1);
                }}
              />
            </div>
            <div className={activeTab === "chat" ? "h-full" : "hidden"}>
              <AgentPanel
                messages={messages}
                threads={visibleThreads}
                activeThreadId={activeThreadId}
                threadReferenceImages={latestThreadReferenceImages}
                input={chatInput}
                onInputChange={setChatInput}
                attachments={chatAttachments}
                onAttachmentsChange={setChatAttachments}
                loading={chatLoading}
                model={modelPresetId}
                onModelChange={setModelPresetId}
                activeModelSource={activeModelSource}
                onActiveModelSourceChange={setActiveModelSource}
                apiCards={apiCards}
                activeApiCardId={activeApiCardId}
                apiCardKeys={apiCardKeys}
                onSelectApiCard={handleSelectApiCard}
                onOpenApiCardManager={handleOpenApiCardManager}
                onSend={handleSendMessage}
                onNewThread={handleNewThread}
                onSelectThread={handleSelectThread}
                onDeleteThread={handleDeleteThread}
                onClearChat={handleClearCurrentChat}
                engine={activeEngine}
                parts={activeEngine === "bob" ? bobViewportParts : snapshot?.observation?.parts || {}}
                unit={activeEngine === "bob" ? "m" : snapshot?.unit || "mm"}
                selectedPart={selectedPart}
                onSelectPart={setSelectedPart}
                assemblyParents={activeAssemblyParents}
                onReparentPart={handleReparentPart}
                onAutoGroupAssembly={handleAutoGroupAssembly}
                onFlattenAssembly={handleFlattenAssembly}
                focusComposerTick={focusComposerTick}
                onRecallMessage={handleRecallMessage}
                onStop={handleStopModeling}
                streamingStatus={streamingStatus}
                modelingProgress={modelingProgress}
                liveToolTrace={liveToolTrace}
                modelQuota={modelQuota}
                loadingQuota={loadingQuota}
                onRefreshQuota={() => void refreshModelQuota()}
                onRollbackCheckpoint={async (checkpointId) => {
                  if (chatLoading || evalBusy || bobEvalBusy) return;
                  if (activeEngine === "bob") {
                    setBobEvalBusy(true);
                    bobNonAffineInFlightRef.current += 1;
                    try {
                      const prevBob: BobHistoryEntry | null = bobSnapshotRef.current
                        ? { code: bobSnapshotRef.current.code, strict: strictMode }
                        : null;
                      const next = await enqueueBobMutation(() =>
                        rollbackBobCheckpoint(checkpointId)
                      );
                      if (prevBob && prevBob.code !== next.code) {
                        setBobUndoStack((prev) => [...prev.slice(-39), prevBob]);
                        setBobRedoStack([]);
                      }
                      applyBobSnapshot(next);
                      showViewportNotice(
                        t("已回滚到该轮 Bob 建模前的检查点。", "Reverted to the pre-turn Bob checkpoint."),
                        4200
                      );
                    } catch (err) {
                      showViewportNotice(
                        err instanceof Error ? err.message : t("回滚检查点失败", "Checkpoint rollback failed"),
                        5000
                      );
                    } finally {
                      bobNonAffineInFlightRef.current = Math.max(0, bobNonAffineInFlightRef.current - 1);
                      setBobEvalBusy(false);
                    }
                    return;
                  }
                  setEvalBusy(true);
                  scultaNonAffineInFlightRef.current += 1;
                  try {
                    const prevSnap: SceneHistoryEntry | null = snapshotRef.current
                      ? {
                          code: snapshotRef.current.code,
                          unit: snapshotRef.current.unit as ScultaUnit,
                          strict: strictMode,
                        }
                      : null;
                    const next = await enqueueScultaMutation(() =>
                      rollbackAgentCheckpoint(checkpointId)
                    );
                    if (prevSnap && prevSnap.code !== next.code) {
                      setSceneUndoStack((prev) => [...prev.slice(-39), prevSnap]);
                      setSceneRedoStack([]);
                    }
                    applySnapshot(next);
                    showViewportNotice(
                      t("已回滚到该轮建模前的安全检查点。", "Reverted to the pre-turn safety checkpoint."),
                      4200
                    );
                  } catch (err) {
                    const msg =
                      err instanceof Error
                        ? err.message
                        : t("回滚检查点失败", "Checkpoint rollback failed");
                    showViewportNotice(msg, 5000);
                  } finally {
                    scultaNonAffineInFlightRef.current = Math.max(0, scultaNonAffineInFlightRef.current - 1);
                    setEvalBusy(false);
                  }
                }}
              />
            </div>
            {activeTab === "code" &&
              (activeEngine === "bob" ? (
                <BobCodePanel
                  code={bobCodeDraft}
                  snapshot={bobSnapshot}
                  running={bobEvalBusy || chatLoading}
                  rendering={bobRenderBusy}
                  onCodeChange={(val) => {
                    latestBobCodeRef.current = val;
                    setBobCodeDraft(val);
                  }}
                  onRun={(params) => void handleRunBobCode(undefined, params)}
                  onRender={(q) => void handleRenderBob(q)}
                  onClear={() => {
                    const prevEntry: BobHistoryEntry | null =
                      latestBobCodeRef.current.trim()
                        ? { code: latestBobCodeRef.current, strict: strictMode }
                        : null;
                    if (prevEntry) {
                      setBobUndoStack((prev) => [...prev.slice(-39), prevEntry]);
                      setBobRedoStack([]);
                    }
                    latestBobCodeRef.current = "";
                    setBobCodeDraft("");
                    bobNonAffineInFlightRef.current += 1;
                    void enqueueBobMutation(() => resetBobScene())
                      .then((next) => applyBobSnapshot(next))
                      .catch(() => {})
                      .finally(() => {
                        bobNonAffineInFlightRef.current = Math.max(0, bobNonAffineInFlightRef.current - 1);
                      });
                  }}
                  onImportClick={() => bobFileInputRef.current?.click()}
                />
              ) : (
                <CodePanel
                  code={codeDraft}
                  onCodeChange={(val) => {
                    latestScultaCodeRef.current = val;
                    setCodeDraft(val);
                  }}
                  unit={snapshot?.unit || "mm"}
                  onUnitChange={handleUnitChange}
                  strict={strictMode}
                  onStrictChange={setStrictMode}
                  assets={snapshot?.assets || []}
                  importNotice={importNotice}
                  onImport={handleImportCode}
                  onImportAsset={(file) => void handleImportAsset(file)}
                  onRun={() => void handleRunCode()}
                  onRunPermissive={() => {
                    setStrictMode(false);
                    void handleRunCode(latestScultaCodeRef.current, false);
                  }}
                  onRepairMesh={handleRepairMesh}
                  onUndo={() => void handleUndo()}
                  onRedo={() => void handleRedo()}
                  canRedo={sceneRedoHistory.length > 0}
                  onReset={handleReset}
                  busy={evalBusy || chatLoading}
                  lastError={codeError}
                  lastElapsedMs={lastElapsedMs}
                />
              ))}
            {activeTab === "inspect" &&
              (activeEngine === "bob" ? (
                <BobInspectPanel
                  snapshot={bobSnapshot}
                  busy={bobEvalBusy || bobRenderBusy || chatLoading}
                  onRefresh={() => {
                    void fetchBobState()
                      .then((snap) => applyBobSnapshot(snap))
                      .catch(() => {});
                  }}
                />
              ) : (
                <InspectPanel
                  snapshot={snapshot}
                  onRefresh={handleRefreshState}
                  busy={evalBusy || chatLoading}
                  selectedPart={selectedPart}
                  onSelectPart={setSelectedPart}
                  onMentionPart={handleMentionPart}
                  assemblyParents={assemblyParentsByEngine.sculta}
                  onReparentPart={handleReparentPart}
                  onAutoGroupAssembly={handleAutoGroupAssembly}
                  onFlattenAssembly={handleFlattenAssembly}
                />
              ))}
            </div>
          </aside>

          {/* Right Live 3D / Studio PNG / Blueprint SVG Viewport + Persistent Model Library */}
          <div className="flex-1 min-w-0 min-h-0 flex flex-row relative overflow-hidden">
            <section className="flex-1 min-w-0 min-h-0 flex">
              <Viewport3D
                projectKey={activeProjectId}
                actionsRef={viewportActionsRef}
                mode={viewportMode}
                onModeChange={(nextMode) => {
                  if (nextMode === "png" && activeEngine === "bob") {
                    setBobPngSource("views");
                  }
                  setViewportMode(nextMode);
                }}
                renderView={renderView}
                onRenderViewChange={(nextView) => {
                  if (activeEngine === "bob") {
                    setBobPngSource("views");
                  }
                  setRenderView(nextView);
                }}
                revision={
                  activeEngine === "bob"
                    ? bobSnapshot?.revision ?? 0
                    : snapshot?.revision ?? 0
                }
                glbAvailable={
                  activeEngine === "bob"
                    ? bobSnapshot?.glbAvailable ?? false
                    : snapshot?.glbAvailable ?? false
                }
                unit={activeEngine === "bob" ? "m" : snapshot?.unit || "mm"}
                parts={
                  activeEngine === "bob"
                    ? bobViewportParts
                    : snapshot?.observation?.parts || {}
                }
                isBusy={evalBusy || bobEvalBusy || bobRenderBusy || chatLoading}
                selectedPart={selectedPart}
                onSelectPart={setSelectedPart}
                onMentionPart={handleMentionPart}
                onDeletePart={handleDeletePart}
                onDeleteParts={handleDeleteParts}
                onDuplicatePart={handleDuplicatePart}
                onRenamePart={handleRenamePart}
                onTransformPart={handleTransformPart}
                onTransformParts={handleTransformParts}
                onPreviewTransformCode={handlePreviewTransformCode}
                viewportNotice={viewportNotice}
                onUndoLastAction={() => void handleUndo()}
                canUndoAction={
                  activeEngine === "bob" ? bobHistory.length > 0 : sceneHistory.length > 0
                }
                onRedoLastAction={() => void handleRedo()}
                canRedoAction={
                  activeEngine === "bob" ? bobRedoHistory.length > 0 : sceneRedoHistory.length > 0
                }
                onDismissNotice={() => setViewportNotice(null)}
                isStreaming={chatLoading}
                streamingStageText={streamingStatus}
                modelingProgress={modelingProgress}
                streamingNewParts={streamingNewParts}
                animation={activeEngine === "bob" ? null : snapshot?.animation ?? null}
                engineLabel={activeEngine === "bob" ? "Bob" : "Sculta"}
                glbUrlOverride={
                  activeEngine === "bob" && bobSnapshot?.glbAvailable
                    ? buildBobGlbUrl(bobSnapshot.revision)
                    : undefined
                }
                pngUrlOverride={
                  activeEngine === "bob"
                    ? bobSnapshot?.glbAvailable
                      ? bobPngSource === "raytrace" && bobSnapshot.renderAvailable
                        ? buildBobRenderImageUrl(bobSnapshot.renderRevision)
                        : buildBobViewPngUrl(bobSnapshot.revision, renderView, 768)
                      : ""
                    : undefined
                }
                svgUrlOverride={
                  activeEngine === "bob"
                    ? bobSnapshot?.glbAvailable
                      ? buildBobBlueprintSvgUrl(bobSnapshot.revision)
                      : ""
                    : undefined
                }
                raytraceToggle={
                  activeEngine === "bob"
                    ? {
                        active: bobPngSource === "raytrace" && Boolean(bobSnapshot?.renderAvailable),
                        available: Boolean(bobSnapshot?.renderAvailable),
                        onSelect: () => setBobPngSource("raytrace"),
                      }
                    : undefined
                }
              />
            </section>
            <ModelLibraryPanel
              open={libraryOpen}
              onToggleOpen={setLibraryOpen}
              projects={modelLibrary}
              activeProjectId={activeLibraryProjectId}
              activeEngine={activeEngine}
              canSaveCurrent={Boolean(
                (activeEngine === "bob"
                  ? bobSnapshot?.code || bobCodeDraft
                  : snapshot?.code || codeDraft
                ).trim()
              )}
              savingBusy={evalBusy || bobEvalBusy || chatLoading}
              loadingProjectId={loadingProjectId}
              onSaveCurrent={() => {
                recordModelProject({ asNew: false, silent: false });
              }}
              onOpenProject={(proj) => void handleOpenLibraryProject(proj)}
              onRenameProject={handleRenameLibraryProject}
              onDeleteProject={handleDeleteLibraryProject}
              onReorderProjects={handleReorderLibraryProjects}
              onRefreshThumbnail={handleRefreshLibraryThumbnail}
            />
          </div>
          </div>
          )}
        </main>
      )}
    </div>
  );
}
