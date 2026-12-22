import { useEffect, useRef, useState } from "react";
import { QiLoader, QiSidebarLeftOpen } from "qingicon-react";
import { AgentPanel, MODEL_OPTIONS } from "./components/AgentPanel";
import { CodePanel } from "./components/CodePanel";
import { ExportMenu } from "./components/ExportMenu";
import { InspectPanel } from "./components/InspectPanel";
import { ScultaUpdateButton } from "./components/ScultaUpdateButton";
import { SettingsMenu, type SettingsOpenSignal } from "./components/SettingsMenu";
import { ShortcutsButton } from "./components/ShortcutsModal";
import { SkillDocsView } from "./components/SkillDocsView";
import { Viewport3D, type PartTransformPayload } from "./components/Viewport3D";
import {
  evalScript,
  fetchModelQuota,
  fetchSkill,
  fetchState,
  importAssetFile,
  runTx,
  streamAgentMessage,
  setUnit as updateSessionUnit,
} from "./lib/api";
import {
  MAX_BACKUP_BYTES,
  createProjectBackup,
  downloadProjectBackup,
  parseProjectBackup,
} from "./lib/backup";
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
  ChatImage,
  ChatMessage,
  ChatThread,
  CustomApiCard,
  CustomProviderConfig,
  ModelQuotaSnapshot,
  ProviderPresetId,
  RenderView,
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

const NAV_TABS: Array<{ id: ActiveTab; label: string; labelEn: string }> = [
  { id: "chat", label: "AI 建模", labelEn: "AI Modeling" },
  { id: "code", label: "代码编辑", labelEn: "Code" },
  { id: "inspect", label: "几何检查", labelEn: "Inspect" },
  { id: "skill", label: "Skill 文档", labelEn: "Skill Docs" },
];

export default function App() {
  const { isEn, t } = useI18n();
  const [activeTab, setActiveTab] = useState<ActiveTab>("chat");
  const [chatPanelCollapsed, setChatPanelCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(CHAT_COLLAPSED_STORAGE_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [scultaVersion, setScultaVersion] = useState<string>("");
  const [viewportMode, setViewportMode] = useState<ViewportMode>("3d");
  const [renderView, setRenderView] = useState<RenderView>("quad");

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

  const [threads, setThreads] = useState<ChatThread[]>(() => loadStoredThreads());
  const [activeThreadId, setActiveThreadId] = useState<string>(() => createThreadId());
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
  const [sceneHistory, setSceneHistory] = useState<Array<{ code: string; unit: ScultaUnit; strict: boolean }>>([]);
  const [sceneRedoHistory, setSceneRedoHistory] = useState<Array<{ code: string; unit: ScultaUnit; strict: boolean }>>([]);
  const [streamingStatus, setStreamingStatus] = useState<string | null>(null);
  const [liveToolTrace, setLiveToolTrace] = useState<ToolTraceEntry[]>([]);
  const [streamingNewParts, setStreamingNewParts] = useState<string[]>([]);
  const [modelQuota, setModelQuota] = useState<ModelQuotaSnapshot | null>(null);
  const [loadingQuota, setLoadingQuota] = useState(false);
  const noticeTimerRef = useRef<number | null>(null);
  const agentAbortRef = useRef<AbortController | null>(null);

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
      if (agentAbortRef.current) agentAbortRef.current.abort();
    };
  }, []);

  useEffect(() => {
    activeThreadIdRef.current = activeThreadId;
  }, [activeThreadId]);

  useEffect(() => {
    saveStoredThreads(threads);
  }, [threads]);

  const syncThreadMessages = (threadId: string, nextMessages: ChatMessage[]) => {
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
  };

  const applySnapshot = (next: StudioSnapshot) => {
    setSnapshot(next);
    setCodeDraft(next.code);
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
    const targetCode = overrideCode ?? codeDraft;
    const targetStrict = overrideStrict ?? strictMode;
    if (!targetCode.trim() || evalBusy) return;
    setEvalBusy(true);
    setCodeError(null);
    setImportNotice(null);
    try {
      const prevSnap = snapshot
        ? {
            code: snapshot.code,
            unit: (snapshot.unit || "mm") as ScultaUnit,
            strict: strictMode,
          }
        : null;
      const unitMatch = targetCode.match(/units\(\s*["'](m|cm|mm|um|in|ft)["']\s*\)/);
      const targetUnit = (unitMatch?.[1] as ScultaUnit | undefined) || snapshot?.unit || "mm";
      const next = await evalScript({
        code: targetCode,
        strict: targetStrict,
        unit: targetUnit,
        replace: true,
      });
      if (prevSnap && prevSnap.code !== next.code) {
        setSceneHistory((prev) => [...prev.slice(-39), prevSnap]);
        setSceneRedoHistory([]);
      }
      applySnapshot(next);
      if (next.permissiveWarning) {
        setImportNotice(next.permissiveWarning);
      }
      return next;
    } catch (err) {
      setCodeError(err instanceof Error ? err.message : t("脚本执行失败", "Script execution failed"));
      return null;
    } finally {
      setEvalBusy(false);
    }
  };

  const handleImportCode = (content: string) => {
    setCodeDraft(content);
    void handleRunCode(content);
  };

  const handleRepairMesh = () => {
    const trimmed = codeDraft.trim();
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
    try {
      const arrayBuf = await file.arrayBuffer();
      const bytes = new Uint8Array(arrayBuf);
      let binary = "";
      const chunkSize = 0x8000;
      for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
      }
      const base64 = window.btoa(binary);
      const next = await importAssetFile({
        filename: file.name,
        base64,
        unit: snapshot?.unit || "mm",
        replace: true,
      });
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
            `已载入 ${next.assetName}（变量 ${next.partName}），可直接在编辑器追加 | cut(...)、| move(...) 等操作并运行，或在 AI 建模中直接修改。`,
            `Loaded ${next.assetName} as "${next.partName}". Append pipe ops like | cut(...) or | move(...) in Code, or ask AI to edit it.`,
          )
        );
      }
    } catch (err) {
      setCodeError(err instanceof Error ? err.message : t("导入三维模型失败", "Failed to import 3D asset"));
    } finally {
      setEvalBusy(false);
    }
  };

  const applyPartCodeMutation = async (
    nextCode: string,
    options: {
      notice: string;
      selectAfter?: string | null;
    }
  ) => {
    if (evalBusy) return;
    const prevSnapshot = {
      code: snapshot?.code ?? codeDraft,
      unit: (snapshot?.unit || "mm") as ScultaUnit,
      strict: strictMode,
    };
    setEvalBusy(true);
    setCodeError(null);
    try {
      const next = await evalScript({
        code: nextCode,
        strict: strictMode,
        unit: prevSnapshot.unit,
        replace: true,
      });
      setSceneHistory((prev) => [...prev.slice(-39), prevSnapshot]);
      setSceneRedoHistory([]);
      applySnapshot(next);
      if (options.selectAfter !== undefined) {
        setSelectedPart(options.selectAfter);
      }
      if (next.permissiveWarning) {
        setImportNotice(next.permissiveWarning);
      }
      showViewportNotice(options.notice);
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : t("操作失败", "Action failed");
      setCodeError(msg);
      showViewportNotice(t(`操作失败：${msg.slice(0, 60)}`, `Failed: ${msg.slice(0, 60)}`), 6000);
      return false;
    } finally {
      setEvalBusy(false);
    }
  };

  const handleDeletePart = (partName: string) => {
    const base = (snapshot?.code || codeDraft).trim();
    if (!base) return;
    const nextCode = `${base}\ndel("${partName}")\n`;
    void applyPartCodeMutation(nextCode, {
      notice: t(`已删除 @${partName}（代码已同步）`, `Deleted @${partName} (code synced)`),
      selectAfter: selectedPart === partName ? null : undefined,
    });
  };

  const handleDeleteParts = (partNames: string[]) => {
    const unique = Array.from(new Set(partNames.filter(Boolean)));
    if (unique.length === 0) return;
    if (unique.length === 1) {
      handleDeletePart(unique[0]);
      return;
    }
    const base = (snapshot?.code || codeDraft).trim();
    if (!base) return;
    const delLines = unique.map((name) => `del("${name}")`).join("\n");
    const nextCode = `${base}\n${delLines}\n`;
    void applyPartCodeMutation(nextCode, {
      notice: t(
        `已批量删除 ${unique.length} 个零件（代码已同步）`,
        `Deleted ${unique.length} parts (code synced)`,
      ),
      selectAfter: selectedPart && unique.includes(selectedPart) ? null : undefined,
    });
  };

  const handleDuplicatePart = (partName: string, offsetX: number) => {
    const base = (snapshot?.code || codeDraft).trim();
    if (!base) return;
    const partsMap = snapshot?.observation?.parts || {};
    const copyName = makeUniquePartName(partName, partsMap);
    const nextCode = `${base}\n${copyName} = ${partName} | move(${formatScultaNum(offsetX)}, 0, 0)\n`;
    void applyPartCodeMutation(nextCode, {
      notice: t(`已复制为 @${copyName}（代码已同步）`, `Duplicated as @${copyName} (code synced)`),
      selectAfter: copyName,
    });
  };

  const handleRenamePart = (oldName: string, newName: string) => {
    const base = (snapshot?.code || codeDraft).trim();
    if (!base) return;
    const nextCode = `${base}\n${newName} = ${oldName}\ndel("${oldName}")\n`;
    void applyPartCodeMutation(nextCode, {
      notice: t(`已重命名为 @${newName}（代码已同步）`, `Renamed to @${newName} (code synced)`),
      selectAfter: newName,
    });
  };

  const buildTransformPipeLines = (partNames: string[], transform: PartTransformPayload): string[] => {
    const ops: string[] = [];
    const pivot = transform.pivotCenter;
    const hasNonZeroPivot =
      pivot &&
      (Math.abs(pivot[0]) > 1e-4 || Math.abs(pivot[1]) > 1e-4 || Math.abs(pivot[2]) > 1e-4);

    if (transform.move) {
      const [x, y, z] = transform.move;
      if (Math.abs(x) > 1e-5 || Math.abs(y) > 1e-5 || Math.abs(z) > 1e-5) {
        ops.push(`move(${formatScultaNum(x)}, ${formatScultaNum(y)}, ${formatScultaNum(z)})`);
      }
    }
    if (transform.rot) {
      const [rx, ry, rz] = transform.rot;
      if (Math.abs(rx) > 1e-4 || Math.abs(ry) > 1e-4 || Math.abs(rz) > 1e-4) {
        if (hasNonZeroPivot && pivot) {
          ops.push(`move(${formatScultaNum(-pivot[0])}, ${formatScultaNum(-pivot[1])}, ${formatScultaNum(-pivot[2])})`);
          ops.push(`rot(${formatScultaNum(rx)}, ${formatScultaNum(ry)}, ${formatScultaNum(rz)})`);
          ops.push(`move(${formatScultaNum(pivot[0])}, ${formatScultaNum(pivot[1])}, ${formatScultaNum(pivot[2])})`);
        } else {
          ops.push(`rot(${formatScultaNum(rx)}, ${formatScultaNum(ry)}, ${formatScultaNum(rz)})`);
        }
      }
    }
    if (transform.scale) {
      const [sx, sy, sz] = transform.scale;
      if (Math.abs(sx - 1) > 1e-4 || Math.abs(sy - 1) > 1e-4 || Math.abs(sz - 1) > 1e-4) {
        if (hasNonZeroPivot && pivot) {
          ops.push(`move(${formatScultaNum(-pivot[0])}, ${formatScultaNum(-pivot[1])}, ${formatScultaNum(-pivot[2])})`);
          ops.push(`scale(${formatScultaNum(sx)}, ${formatScultaNum(sy)}, ${formatScultaNum(sz)})`);
          ops.push(`move(${formatScultaNum(pivot[0])}, ${formatScultaNum(pivot[1])}, ${formatScultaNum(pivot[2])})`);
        } else {
          ops.push(`scale(${formatScultaNum(sx)}, ${formatScultaNum(sy)}, ${formatScultaNum(sz)})`);
        }
      }
    }
    if (transform.alignZ0) {
      ops.push("align_z0(0)");
    }
    if (transform.centerXY) {
      ops.push("align(x, center, 0)", "align(y, center, 0)");
    }
    if (ops.length === 0) return [];
    return partNames.map((name) => `${name} = ${name} | ${ops.join(" | ")}`);
  };

  const handlePreviewTransformCode = (
    partNames: string[] | null,
    transform: PartTransformPayload | null
  ) => {
    const base = (snapshot?.code || "").trim();
    if (!partNames || !transform || partNames.length === 0) {
      if (snapshot?.code !== undefined) {
        setCodeDraft(snapshot.code);
      }
      return;
    }
    const lines = buildTransformPipeLines(partNames, transform);
    if (lines.length === 0) {
      if (snapshot?.code !== undefined) {
        setCodeDraft(snapshot.code);
      }
      return;
    }
    setCodeDraft(base ? `${base}\n${lines.join("\n")}\n` : `${lines.join("\n")}\n`);
  };

  const handleTransformParts = async (
    partNames: string[],
    transform: PartTransformPayload
  ): Promise<boolean> => {
    const unique = Array.from(new Set(partNames.filter(Boolean)));
    if (unique.length === 0) return false;
    const base = (snapshot?.code || codeDraft).trim();
    if (!base) return false;
    const lines = buildTransformPipeLines(unique, transform);
    if (lines.length === 0) return false;
    const nextCode = `${base}\n${lines.join("\n")}\n`;
    const notice =
      unique.length === 1
        ? t(`已更新 @${unique[0]} 变换（代码已同步）`, `Updated @${unique[0]} transform (code synced)`)
        : t(
            `已更新 ${unique.length} 个零件变换（代码已同步）`,
            `Updated transforms for ${unique.length} parts (code synced)`,
          );
    const ok = await applyPartCodeMutation(nextCode, { notice });
    return Boolean(ok);
  };

  const handleTransformPart = (partName: string, transform: PartTransformPayload) => {
    void handleTransformParts([partName], transform);
  };

  const handleUndo = async () => {
    if (evalBusy) return;
    if (sceneHistory.length > 0) {
      const prev = sceneHistory[sceneHistory.length - 1];
      const currentSnap = {
        code: snapshot?.code ?? codeDraft,
        unit: (snapshot?.unit || "mm") as ScultaUnit,
        strict: strictMode,
      };
      setEvalBusy(true);
      setCodeError(null);
      try {
        const next = await evalScript({
          code: prev.code,
          strict: prev.strict,
          unit: prev.unit,
          replace: true,
        });
        setSceneHistory((hist) => hist.slice(0, -1));
        setSceneRedoHistory((redo) => [...redo.slice(-39), currentSnap]);
        setStrictMode(prev.strict);
        applySnapshot(next);
        showViewportNotice(
          t("已撤销上一步（Ctrl+Y / Ctrl+Shift+Z 可重做）", "Undid last step (Ctrl+Y / Ctrl+Shift+Z to redo)"),
          3500,
        );
      } catch (err) {
        setCodeError(err instanceof Error ? err.message : t("撤销失败", "Undo failed"));
      } finally {
        setEvalBusy(false);
      }
      return;
    }
    setEvalBusy(true);
    setCodeError(null);
    try {
      const next = await runTx("undo");
      applySnapshot(next);
    } catch (err) {
      setCodeError(err instanceof Error ? err.message : t("撤销失败", "Undo failed"));
    } finally {
      setEvalBusy(false);
    }
  };

  const handleRedo = async () => {
    if (evalBusy || sceneRedoHistory.length === 0) return;
    const target = sceneRedoHistory[sceneRedoHistory.length - 1];
    const currentSnap = {
      code: snapshot?.code ?? codeDraft,
      unit: (snapshot?.unit || "mm") as ScultaUnit,
      strict: strictMode,
    };
    setEvalBusy(true);
    setCodeError(null);
    try {
      const next = await evalScript({
        code: target.code,
        strict: target.strict,
        unit: target.unit,
        replace: true,
      });
      setSceneRedoHistory((redo) => redo.slice(0, -1));
      setSceneHistory((hist) => [...hist.slice(-39), currentSnap]);
      setStrictMode(target.strict);
      applySnapshot(next);
      showViewportNotice(t("已重做（代码已同步）", "Redone (code synced)"), 3000);
    } catch (err) {
      setCodeError(err instanceof Error ? err.message : t("重做失败", "Redo failed"));
    } finally {
      setEvalBusy(false);
    }
  };

  const handleReset = async () => {
    setEvalBusy(true);
    setCodeError(null);
    try {
      const next = await runTx("reset");
      setSceneHistory([]);
      setSceneRedoHistory([]);
      setSelectedPart(null);
      applySnapshot(next);
    } catch (err) {
      setCodeError(err instanceof Error ? err.message : t("清空失败", "Reset failed"));
    } finally {
      setEvalBusy(false);
    }
  };

  const handleUnitChange = async (unit: ScultaUnit) => {
    setEvalBusy(true);
    setCodeError(null);
    try {
      const next = await updateSessionUnit(unit);
      applySnapshot(next);
    } catch (err) {
      setCodeError(err instanceof Error ? err.message : t("切换单位失败", "Failed to change unit"));
    } finally {
      setEvalBusy(false);
    }
  };

  const handleExportBackup = () => {
    const payload = createProjectBackup({
      threads,
      activeThreadId,
      activeMessages: messages,
      scriptCode: codeDraft || snapshot?.code || "",
      unit: (snapshot?.unit || "mm") as ScultaUnit,
      strictMode,
      modelPresetId,
    });
    const filename = downloadProjectBackup(payload);
    showViewportNotice(t(`已导出项目配置备份：${filename}`, `Exported backup: ${filename}`), 4500);
  };

  const handleImportBackup = async (file: File): Promise<{ ok: boolean; message: string }> => {
    if (chatLoading || evalBusy) {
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

    setSceneHistory([]);
    setSelectedPart(null);
    setCodeError(null);
    setImportNotice(null);

    const threadCountText =
      parsed.threads.length > 0
        ? t(`已恢复 ${parsed.threads.length} 条对话`, `Restored ${parsed.threads.length} chat(s)`)
        : t("未包含对话历史", "No chat history included");

    if (parsed.scriptCode.trim()) {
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
    setMessages([]);
  };

  const handleSelectThread = (threadId: string) => {
    if (threadId === activeThreadId) return;
    if (messages.length > 0) {
      syncThreadMessages(activeThreadId, messages);
    }
    const found = threads.find((t) => t.id === threadId);
    if (!found) return;
    activeThreadIdRef.current = found.id;
    setActiveThreadId(found.id);
    setMessages(found.messages);
  };

  const handleDeleteThread = (threadId: string) => {
    setThreads((prev) => prev.filter((t) => t.id !== threadId));
    if (threadId === activeThreadId) {
      const nextId = createThreadId();
      activeThreadIdRef.current = nextId;
      setActiveThreadId(nextId);
      setMessages([]);
    }
  };

  const handleClearCurrentChat = () => {
    const currentId = activeThreadId;
    setMessages([]);
    setThreads((prev) => prev.filter((t) => t.id !== currentId));
    const nextId = createThreadId();
    activeThreadIdRef.current = nextId;
    setActiveThreadId(nextId);
  };

  const handleMentionPart = (partName: string) => {
    setSelectedPart(partName);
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

  const handleStopModeling = () => {
    if (agentAbortRef.current) {
      setStreamingStatus(t("正在中断建模...", "Stopping generation..."));
      agentAbortRef.current.abort();
    }
  };

  const handleSendMessage = async (text: string, images: ChatImage[]) => {
    if (agentAbortRef.current) {
      agentAbortRef.current.abort();
      agentAbortRef.current = null;
    }

    const controller = new AbortController();
    agentAbortRef.current = controller;
    const accumulatedTrace: ToolTraceEntry[] = [];
    let settled = false;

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
    setStreamingStatus(t("正在连接 Gemini 与 Sculta 内核...", "Connecting to model & Sculta kernel..."));
    setLiveToolTrace([]);
    setStreamingNewParts([]);
    setCodeError(null);

    try {
      const preAiSnap = snapshot
        ? {
            code: snapshot.code,
            unit: (snapshot.unit || "mm") as ScultaUnit,
            strict: strictMode,
          }
        : null;
      const selectedPreset = MODEL_OPTIONS.find((opt) => opt.id === modelPresetId) || MODEL_OPTIONS[0];
      const partMap = snapshot?.observation?.parts || {};
      const matchedMentions = Array.from(text.matchAll(/@([a-zA-Z0-9_]+)/g))
        .map((m) => m[1])
        .filter((name): name is string => Boolean(name && partMap[name]));

      const activeCard =
        activeModelSource === "custom"
          ? apiCards.find((card) => card.id === activeApiCardId && isValidCustomProviderConfig(card)) || null
          : null;
      const useCustomProvider = Boolean(activeCard);

      const result = await streamAgentMessage(
        {
          message: text,
          images: images.map((img) => ({
            mimeType: img.mimeType,
            data: img.data,
            name: img.name,
          })),
          history: historyPayload,
          model: activeCard ? activeCard.model : selectedPreset.model,
          thinkingLevel: activeCard ? undefined : selectedPreset.thinkingLevel,
          strict: strictMode,
          selectedPart,
          targetParts: Array.from(new Set(matchedMentions)),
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
          },
          onTrace: (entry) => {
            accumulatedTrace.push(entry);
            setLiveToolTrace([...accumulatedTrace]);
          },
          onSnapshot: (payload) => {
            if (payload?.snapshot) {
              setStreamingNewParts(Array.isArray(payload.newParts) ? payload.newParts : []);
              applySnapshot(payload.snapshot);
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
            setSceneHistory((prev) => [...prev.slice(-39), preAiSnap]);
            setSceneRedoHistory([]);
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
      } else if (result.response) {
        const res = result.response;
        if (res.snapshot) {
          if (preAiSnap && preAiSnap.code !== res.snapshot.code) {
            setSceneHistory((prev) => [...prev.slice(-39), preAiSnap]);
            setSceneRedoHistory([]);
          }
          applySnapshot(res.snapshot);
        }
        // Silently hydrate full lint & CAD features omitted from compact SSE frames
        void fetchState()
          .then((full) => applySnapshot(full))
          .catch(() => {});
        const assistantMsg: ChatMessage = {
          id: `a_${Date.now()}`,
          role: "assistant",
          text: res.reply,
          toolTrace: res.toolTrace || accumulatedTrace,
          model: res.model,
          fallbackUsed: res.fallbackUsed,
          elapsedMs: res.elapsedMs,
        };
        const nextMessages = [...messagesWithUser, assistantMsg];
        syncThreadMessages(targetThreadId, nextMessages);
        if (activeThreadIdRef.current === targetThreadId) {
          setMessages(nextMessages);
        }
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
        }
      } else {
        const assistantMsg: ChatMessage = {
          id: `e_${Date.now()}`,
          role: "assistant",
          text: err instanceof Error ? err.message : t("请求失败，请稍后重试。", "Request failed. Please try again."),
          toolTrace: accumulatedTrace.length > 0 ? accumulatedTrace : undefined,
          error: true,
        };
        const nextMessages = [...messagesWithUser, assistantMsg];
        syncThreadMessages(targetThreadId, nextMessages);
        if (activeThreadIdRef.current === targetThreadId) {
          setMessages(nextMessages);
        }
      }
    } finally {
      if (agentAbortRef.current === controller) {
        agentAbortRef.current = null;
      }
      setChatLoading(false);
      setStreamingStatus(null);
      setLiveToolTrace([]);
      setStreamingNewParts([]);
    }
  };

  return (
    <div className="h-screen flex flex-col bg-[#F4F5F7] text-[#111827] overflow-hidden">
      {/* Strict 3-zone Top Bar Contract */}
      <header className="h-14 shrink-0 bg-white border-b border-[#DCE0E6] px-6 flex items-center justify-between gap-8 z-30">
        {/* Zone 1: Single-element brand wordmark */}
        <button
          type="button"
          onClick={() => {
            setActiveTab("chat");
            setChatPanelCollapsed(false);
          }}
          className="font-display text-lg font-bold tracking-tight text-[#111827] whitespace-nowrap shrink-0"
        >
          Sculta Studio
        </button>

        {/* Zone 2: 4 clean single-line text links */}
        <nav className="flex items-center gap-6 h-full overflow-x-auto">
          {NAV_TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  if (tab.id === "chat" && activeTab === "chat" && chatPanelCollapsed) {
                    setChatPanelCollapsed(false);
                  }
                  setActiveTab(tab.id);
                }}
                className={`relative h-full flex items-center text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active ? "text-[#111827]" : "text-[#6B7280] hover:text-[#111827]"
                }`}
              >
                {isEn ? tab.labelEn : tab.label}
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#0F766E]"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Sculta update + Export action + settings gear */}
        <div className="flex items-center gap-2 shrink-0">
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
            backupBusy={evalBusy || chatLoading}
          />
        </div>
      </header>

      {/* Main Content Area */}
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
      ) : activeTab === "skill" ? (
        <main className="flex-1 min-h-0 flex overflow-hidden">
          <SkillDocsView skill={skillInfo} loading={skillLoading} />
        </main>
      ) : (
        <main className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
          {/* Left Workbench Panel */}
          <aside
            className={`relative z-20 shrink-0 border-b lg:border-b-0 lg:border-r border-[#DCE0E6] bg-white transition-[width,height] duration-150 ${
              activeTab === "chat" && chatPanelCollapsed
                ? "w-full h-10 lg:w-10 lg:h-full overflow-hidden"
                : "w-full lg:w-[440px] h-[46%] lg:h-full overflow-hidden lg:overflow-visible"
            }`}
          >
            {activeTab === "chat" && chatPanelCollapsed && (
              <button
                type="button"
                onClick={() => setChatPanelCollapsed(false)}
                className="w-full h-full flex lg:flex-col items-center justify-center lg:justify-start gap-2 lg:gap-3 px-4 lg:px-0 lg:py-3.5 text-[#4B5563] hover:text-[#0F766E] hover:bg-[#F0FDFA]/60 transition-colors"
                title={t("展开 Sculta AI 建模面板", "Expand Sculta AI Modeling panel")}
                aria-label={t("展开 Sculta AI 建模面板", "Expand Sculta AI Modeling panel")}
              >
                <QiSidebarLeftOpen size={16} optical className="shrink-0" />
                {chatLoading && (
                  <QiLoader size={13} optical className="animate-spin text-[#0F766E] shrink-0" />
                )}
                <span className="text-xs font-medium tracking-wide whitespace-nowrap lg:[writing-mode:vertical-rl]">
                  {chatLoading ? t("AI 建模中...", "Generating...") : t("展开 AI 建模", "Expand AI")}
                </span>
              </button>
            )}
            <div className={activeTab === "chat" && !chatPanelCollapsed ? "h-full" : "hidden"}>
              <AgentPanel
                messages={messages}
                threads={threads}
                activeThreadId={activeThreadId}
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
                parts={snapshot?.observation?.parts || {}}
                unit={snapshot?.unit || "mm"}
                selectedPart={selectedPart}
                onSelectPart={setSelectedPart}
                focusComposerTick={focusComposerTick}
                onRecallMessage={handleRecallMessage}
                onStop={handleStopModeling}
                streamingStatus={streamingStatus}
                liveToolTrace={liveToolTrace}
                modelQuota={modelQuota}
                loadingQuota={loadingQuota}
                onRefreshQuota={() => void refreshModelQuota()}
                onCollapse={() => setChatPanelCollapsed(true)}
              />
            </div>
            {activeTab === "code" && (
              <CodePanel
                code={codeDraft}
                onCodeChange={setCodeDraft}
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
                  void handleRunCode(codeDraft, false);
                }}
                onRepairMesh={handleRepairMesh}
                onUndo={handleUndo}
                onRedo={() => void handleRedo()}
                canRedo={sceneRedoHistory.length > 0}
                onReset={handleReset}
                busy={evalBusy || chatLoading}
                lastError={codeError}
                lastElapsedMs={lastElapsedMs}
              />
            )}
            {activeTab === "inspect" && (
              <InspectPanel
                snapshot={snapshot}
                onRefresh={handleRefreshState}
                busy={evalBusy || chatLoading}
              />
            )}
          </aside>

          {/* Right Live 3D / Studio PNG / Blueprint SVG Viewport */}
          <section className="flex-1 min-w-0 min-h-0 flex">
            <Viewport3D
              mode={viewportMode}
              onModeChange={setViewportMode}
              renderView={renderView}
              onRenderViewChange={setRenderView}
              revision={snapshot?.revision ?? 0}
              glbAvailable={snapshot?.glbAvailable ?? false}
              unit={snapshot?.unit || "mm"}
              parts={snapshot?.observation?.parts || {}}
              isBusy={evalBusy || chatLoading}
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
              canUndoAction={sceneHistory.length > 0}
              onRedoLastAction={() => void handleRedo()}
              canRedoAction={sceneRedoHistory.length > 0}
              onDismissNotice={() => setViewportNotice(null)}
              isStreaming={chatLoading}
              streamingStageText={streamingStatus}
              streamingNewParts={streamingNewParts}
            />
          </section>
        </main>
      )}
    </div>
  );
}
