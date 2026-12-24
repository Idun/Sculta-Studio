import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  QiSendRight,
  QiChevronDown,
  QiChevronRight,
  QiCircleCheck,
  QiTriangleWarning,
  QiLoader,
  QiDeleteTrash,
  QiSquareImagePlus,
  QiDeleteClose,
  QiCharCheck,
  QiClockRefreshCcw,
  QiAdd,
  QiCharAt,
  QiArrowCornerUpLeft,
  QiStop,
  QiRotateCcw,
  QiSidebarLeftClose,
  Qi4CirclesTree,
} from "qingicon-react";
import { formatCardHost, getProviderPreset, getProviderPresetText, isValidCustomProviderConfig } from "../lib/providers";
import { isEnglishLocale, useI18n } from "../lib/i18n";
import type { AssemblyParentMap } from "../lib/assemblyHierarchy";
import { AssemblyTreeView } from "./AssemblyTreeView";
import { LanguageToggle } from "./LanguageToggle";
import { MarkdownMessage } from "./MarkdownMessage";
import { ModelingProgressBar } from "./ModelingProgressBar";
import type {
  ActiveModelSource,
  AgentHarnessSummary,
  ChatImage,
  ChatMessage,
  ChatThread,
  CustomApiCard,
  ModelQuotaInfo,
  ModelQuotaSnapshot,
  ModelingProgressState,
  ScultaInvariants,
  ToolTraceEntry,
} from "../types";

interface AgentPanelProps {
  messages: ChatMessage[];
  threads: ChatThread[];
  activeThreadId: string;
  input: string;
  onInputChange: (value: string) => void;
  attachments: ChatImage[];
  onAttachmentsChange: React.Dispatch<React.SetStateAction<ChatImage[]>>;
  loading: boolean;
  model: string;
  onModelChange: (model: string) => void;
  activeModelSource?: ActiveModelSource;
  onActiveModelSourceChange?: (source: ActiveModelSource) => void;
  apiCards?: CustomApiCard[];
  activeApiCardId?: string | null;
  apiCardKeys?: Record<string, string>;
  onSelectApiCard?: (cardId: string, model?: string) => void;
  onOpenApiCardManager?: (editCardId?: string) => void;
  onSend: (text: string, images: ChatImage[]) => void;
  onNewThread: () => void;
  onSelectThread: (threadId: string) => void;
  onDeleteThread: (threadId: string) => void;
  onClearChat: () => void;
  parts?: Record<string, ScultaInvariants>;
  unit?: string;
  selectedPart?: string | null;
  onSelectPart?: (name: string | null) => void;
  focusComposerTick?: number;
  onRecallMessage?: (messageId: string) => void;
  onStop?: () => void;
  streamingStatus?: string | null;
  modelingProgress?: ModelingProgressState | null;
  liveToolTrace?: ToolTraceEntry[];
  modelQuota?: ModelQuotaSnapshot | null;
  loadingQuota?: boolean;
  onRefreshQuota?: () => void;
  onRollbackCheckpoint?: (checkpointId: string) => void;
  onCollapse?: () => void;
  engine?: "sculta" | "bob";
  threadReferenceImages?: ChatImage[];
  assemblyParents?: AssemblyParentMap;
  onReparentPart?: (childPart: string, newParent: string | null) => void;
  onAutoGroupAssembly?: () => void;
  onFlattenAssembly?: () => void;
}

export function formatThreadTime(ts: number, isEn: boolean): string {
  const diff = Date.now() - ts;
  if (diff < 60_000) return isEn ? "Just now" : "刚刚";
  if (diff < 3_600_000) {
    const mins = Math.floor(diff / 60_000);
    return isEn ? `${mins}m ago` : `${mins} 分钟前`;
  }
  const d = new Date(ts);
  const now = new Date();
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  if (d.toDateString() === now.toDateString()) return `${hh}:${mm}`;
  return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
}

export const MAX_IMAGES = 4;
const MAX_RAW_FILE_BYTES = 12 * 1024 * 1024;
const MAX_IMAGE_DIM = 1600;
const SUPPORTED_MIMES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|avif)$/i;

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error(isEnglishLocale() ? "Unable to read image content." : "无法读取图片内容"));
    };
    reader.onerror = () => reject(new Error(isEnglishLocale() ? "Failed to read image." : "读取图片失败"));
    reader.readAsDataURL(blob);
  });
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(isEnglishLocale() ? "Unable to decode image." : "无法解码图片"));
    img.src = src;
  });
}

export async function normalizeImageFile(file: File): Promise<ChatImage> {
  const en = isEnglishLocale();
  if (file.size > MAX_RAW_FILE_BYTES) {
    throw new Error(
      en
        ? `Image "${file.name || "clipboard image"}" exceeds 12 MB. Please compress or crop it first.`
        : `图片「${file.name || "剪贴板图片"}」超过 12 MB，请先压缩或截取局部区域。`,
    );
  }

  const rawDataUrl = await readBlobAsDataUrl(file);
  const declaredMime = (file.type || "").toLowerCase();
  const dataUrlMimeMatch = rawDataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,/i);
  const resolvedMime = (SUPPORTED_MIMES.has(declaredMime)
    ? declaredMime
    : dataUrlMimeMatch?.[1]?.toLowerCase() || declaredMime
  ).replace("image/jpg", "image/jpeg");

  // Always preserve GIF directly when valid and reasonably small
  if (resolvedMime === "image/gif" && file.size <= 3 * 1024 * 1024) {
    const base64 = rawDataUrl.replace(/^data:[^;]+;base64,/, "");
    return {
      id: `img_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      name: file.name || "pasted-image.gif",
      mimeType: "image/gif",
      data: base64,
      previewUrl: rawDataUrl,
    };
  }

  const needsConversion = !SUPPORTED_MIMES.has(resolvedMime);
  const needsSizeCheck = file.size > 1.8 * 1024 * 1024;

  let finalDataUrl = rawDataUrl;
  let finalMime = SUPPORTED_MIMES.has(resolvedMime) ? resolvedMime : "image/png";

  try {
    const imgEl = await loadHtmlImage(rawDataUrl);
    const maxEdge = Math.max(imgEl.naturalWidth, imgEl.naturalHeight);
    if (needsConversion || needsSizeCheck || maxEdge > MAX_IMAGE_DIM) {
      const scale = maxEdge > MAX_IMAGE_DIM ? MAX_IMAGE_DIM / maxEdge : 1;
      const targetW = Math.max(1, Math.round(imgEl.naturalWidth * scale));
      const targetH = Math.max(1, Math.round(imgEl.naturalHeight * scale));
      const canvas = document.createElement("canvas");
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(imgEl, 0, 0, targetW, targetH);
        if (finalMime === "image/png" && file.size > 2.2 * 1024 * 1024) {
          finalMime = "image/jpeg";
          finalDataUrl = canvas.toDataURL("image/jpeg", 0.88);
        } else if (finalMime === "image/jpeg") {
          finalDataUrl = canvas.toDataURL("image/jpeg", 0.88);
        } else if (finalMime === "image/webp") {
          finalDataUrl = canvas.toDataURL("image/webp", 0.88);
        } else {
          finalMime = "image/png";
          finalDataUrl = canvas.toDataURL("image/png");
        }
      }
    }
  } catch {
    if (needsConversion) {
      throw new Error(
        en
          ? `Unsupported image format (${declaredMime || "unknown"}). Please convert to PNG or JPG.`
          : `暂不支持该图片格式 (${declaredMime || "未知"})，请转为 PNG 或 JPG。`,
      );
    }
  }

  const base64 = finalDataUrl.replace(/^data:[^;]+;base64,/, "");
  if (!base64) {
    throw new Error(
      en
        ? "Image data is empty. Please paste or select a file again."
        : "图片编码为空，请重新粘贴或选择文件。",
    );
  }

  const ext = finalMime.split("/")[1]?.replace("jpeg", "jpg") || "png";
  return {
    id: `img_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    name: file.name || `image.${ext}`,
    mimeType: finalMime,
    data: base64,
    previewUrl: finalDataUrl,
  };
}

export const MODEL_OPTIONS: Array<{
  id: string;
  label: string;
  modelName: string;
  model: string;
  thinkingLevel: "low" | "medium" | "minimal";
  desc: string;
  labelEn: string;
  modelNameEn: string;
  descEn: string;
}> = [
  {
    id: "helium-medium",
    label: "精准",
    labelEn: "Precise",
    modelName: "gemini-helium · 中思考",
    modelNameEn: "gemini-helium · Medium",
    model: "gemini-helium",
    thinkingLevel: "medium",
    desc: "默认 · 复杂装配与识图",
    descEn: "Default · Complex assemblies & vision",
  },
  {
    id: "helium-low",
    label: "均衡",
    labelEn: "Balanced",
    modelName: "gemini-helium · 低思考",
    modelNameEn: "gemini-helium · Low",
    model: "gemini-helium",
    thinkingLevel: "low",
    desc: "省额度 · 快速建模",
    descEn: "Quota-saving · Fast modeling",
  },
  {
    id: "helium-minimal",
    label: "极速",
    labelEn: "Turbo",
    modelName: "gemini-helium · 极低思考",
    modelNameEn: "gemini-helium · Minimal",
    model: "gemini-helium",
    thinkingLevel: "minimal",
    desc: "低延迟 · 常规简单修改",
    descEn: "Low latency · Routine edits",
  },
  {
    id: "hydrogen-medium",
    label: "Hydrogen 精准",
    labelEn: "Hydrogen High",
    modelName: "gemini-4-hydrogen · 中思考",
    modelNameEn: "gemini-4-hydrogen · Medium",
    model: "gemini-4-hydrogen",
    thinkingLevel: "medium",
    desc: "更强推理 · 复杂结构",
    descEn: "Stronger reasoning · Complex geometry",
  },
  {
    id: "hydrogen-low",
    label: "Hydrogen 均衡",
    labelEn: "Hydrogen Low",
    modelName: "gemini-4-hydrogen · 低思考",
    modelNameEn: "gemini-4-hydrogen · Low",
    model: "gemini-4-hydrogen",
    thinkingLevel: "low",
    desc: "高能力 · 较低消耗",
    descEn: "High capability · Lower usage",
  },
  {
    id: "flash-lite-minimal",
    label: "Flash Lite",
    labelEn: "Flash Lite",
    modelName: "gemini-3.5-flash-lite · 无思考",
    modelNameEn: "gemini-3.5-flash-lite · None",
    model: "gemini-3.5-flash-lite",
    thinkingLevel: "minimal",
    desc: "轻量高速 · 省额度首选",
    descEn: "Lightweight · Best for quota",
  },
];

function getQuotaRemainingSec(info?: ModelQuotaInfo, nowMs = Date.now()): number {
  if (!info?.cooldownUntil) return 0;
  return Math.max(0, Math.ceil((info.cooldownUntil - nowMs) / 1000));
}

export function ModelSelector({
  value,
  onChange,
  modelQuota,
  activeModelSource = "gemini",
  onActiveModelSourceChange,
  apiCards = [],
  activeApiCardId = null,
  apiCardKeys = {},
  onSelectApiCard,
  onOpenApiCardManager,
}: {
  value: string;
  onChange: (presetId: string) => void;
  modelQuota?: ModelQuotaSnapshot | null;
  activeModelSource?: ActiveModelSource;
  onActiveModelSourceChange?: (source: ActiveModelSource) => void;
  apiCards?: CustomApiCard[];
  activeApiCardId?: string | null;
  apiCardKeys?: Record<string, string>;
  onSelectApiCard?: (cardId: string, model?: string) => void;
  onOpenApiCardManager?: (editCardId?: string) => void;
}) {
  const { isEn, t } = useI18n();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const current = MODEL_OPTIONS.find((opt) => opt.id === value) || MODEL_OPTIONS[0];
  const validCards = apiCards.filter((card) => isValidCustomProviderConfig(card));
  const activeCard =
    activeModelSource === "custom"
      ? validCards.find((card) => card.id === activeApiCardId) || null
      : null;
  const activeCardPreset = activeCard ? getProviderPreset(activeCard.provider) : null;
  const activeCardPresetText = activeCardPreset ? getProviderPresetText(activeCardPreset, isEn) : null;

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1 px-2 py-1 text-[13px] font-medium text-[#52525B] hover:text-[#111827] hover:bg-[#F3F4F6] rounded-md transition-colors whitespace-nowrap shrink-0 max-w-[176px]"
        title={
          activeCard
            ? t(
                `当前模型：${activeCard.name || activeCardPresetText?.label || "自定义"} · ${activeCard.model}`,
                `Model: ${activeCard.name || activeCardPresetText?.label || "Custom"} · ${activeCard.model}`,
              )
            : t(`当前模型：${current.modelName}`, `Model: ${current.modelNameEn}`)
        }
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className="truncate">
          {activeCard ? activeCard.model : isEn ? current.labelEn : current.label}
        </span>
        <QiChevronDown
          size={14}
          optical
          className={`text-[#71717A] transition-transform shrink-0 ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          className="absolute left-0 bottom-full mb-2 w-80 max-w-[calc(100vw-32px)] max-h-[68vh] overflow-y-auto bg-white border border-[#E5E7EB] rounded-xl shadow-lg py-1.5 z-30"
        >
          <div className="px-3 py-1 text-[10.5px] font-semibold text-[#6B7280] tracking-wide">
            {t("内置 Gemini（免费可用额度）", "Built-in Gemini (Free Tier)")}
          </div>
          {MODEL_OPTIONS.map((opt) => {
            const active = !activeCard && opt.id === current.id;
            const q = modelQuota?.models?.[opt.model];
            const cooldownSec = getQuotaRemainingSec(q);
            const statusText = !modelQuota
              ? null
              : !modelQuota.hasApiKey || q?.status === "no_key"
                ? { label: t("未配密钥", "No key"), cls: "text-[#DC2626]" }
                : cooldownSec > 0
                  ? {
                      label: `${q?.lastErrorCode === 503 ? t("繁忙", "Busy") : t("限流", "Limit")} ${cooldownSec}s`,
                      cls: "text-[#B45309]",
                    }
                  : q?.status === "unavailable"
                    ? { label: t("受限", "Limited"), cls: "text-[#DC2626]" }
                    : { label: t("可用", "Ready"), cls: "text-[#0F766E]" };
            return (
              <button
                key={opt.id}
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => {
                  onActiveModelSourceChange?.("gemini");
                  onChange(opt.id);
                  setOpen(false);
                }}
                className={`w-full px-3 py-2 text-left transition-colors flex items-center justify-between gap-2 ${
                  active ? "bg-[#F0FDFA]/70" : "hover:bg-[#F3F4F6]"
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-baseline gap-1.5 flex-wrap">
                    <span className="text-xs font-medium text-[#111827]">
                      {isEn ? opt.labelEn : opt.label}
                    </span>
                    <span className="text-[11px] font-mono text-[#0F766E] truncate">
                      {isEn ? opt.modelNameEn : opt.modelName}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 mt-0.5 text-[11px]">
                    <span className="text-[#6B7280] truncate">{isEn ? opt.descEn : opt.desc}</span>
                    {statusText && (
                      <span className={`${statusText.cls} font-medium whitespace-nowrap shrink-0`}>
                        {statusText.label}
                      </span>
                    )}
                  </div>
                </div>
                {active && <QiCharCheck size={14} optical className="text-[#0F766E] shrink-0" />}
              </button>
            );
          })}

          <div className="my-1.5 border-t border-[#EEF0F3]" />
          <div className="px-3 py-1 flex items-center justify-between gap-2">
            <span className="text-[10.5px] font-semibold text-[#6B7280] tracking-wide">
              {t("第三方与本地网关卡片", "Custom & Local Gateway Cards")}
            </span>
            {onOpenApiCardManager && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onOpenApiCardManager();
                }}
                className="text-[11px] font-medium text-[#0F766E] hover:underline whitespace-nowrap"
              >
                {t("管理卡片", "Manage")}
              </button>
            )}
          </div>

          {validCards.length === 0 ? (
            <div className="px-3 py-2 text-[11.5px] text-[#6B7280] flex items-center justify-between gap-2">
              <span>{t("暂未创建 API 卡片", "No API cards yet")}</span>
              {onOpenApiCardManager && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onOpenApiCardManager();
                  }}
                  className="text-[11px] font-medium text-[#0F766E] hover:underline whitespace-nowrap"
                >
                  {t("新建卡片", "Add card")}
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-0.5">
              {validCards.map((card) => {
                const preset = getProviderPreset(card.provider);
                const presetText = getProviderPresetText(preset, isEn);
                const isCardActive = Boolean(activeCard && activeCard.id === card.id);
                const hasKey = Boolean((apiCardKeys[card.id] || "").trim());
                const needsKey = preset.requiresApiKey && !hasKey;
                const extraModels = (card.models || []).filter(Boolean);
                return (
                  <div
                    key={card.id}
                    className={`px-3 py-2 transition-colors ${
                      isCardActive ? "bg-[#F0FDFA]/70" : "hover:bg-[#F3F4F6]"
                    }`}
                  >
                    <button
                      type="button"
                      role="option"
                      aria-selected={isCardActive}
                      onClick={() => {
                        onSelectApiCard?.(card.id, card.model);
                        setOpen(false);
                      }}
                      className="w-full text-left flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-xs font-medium text-[#111827] truncate">
                            {card.name || presetText.label}
                          </span>
                          <span className="text-[10.5px] text-[#6B7280] shrink-0">
                            {presetText.label}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 mt-0.5 text-[11px]">
                          <span className="font-mono text-[#0F766E] truncate">
                            {card.model}
                          </span>
                          {needsKey ? (
                            <span className="text-[#B45309] font-medium whitespace-nowrap shrink-0">
                              {t("待填密钥", "Key needed")}
                            </span>
                          ) : (
                            <span className="text-[#9CA3AF] font-mono truncate">
                              {formatCardHost(card.baseUrl)}
                            </span>
                          )}
                        </div>
                      </div>
                      {isCardActive && (
                        <QiCharCheck size={14} optical className="text-[#0F766E] shrink-0" />
                      )}
                    </button>
                    {extraModels.length > 1 && (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {extraModels.slice(0, 6).map((m) => {
                          const modelActive = isCardActive && card.model === m;
                          return (
                            <button
                              key={m}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelectApiCard?.(card.id, m);
                                setOpen(false);
                              }}
                              className={`px-1.5 py-0.5 rounded font-mono text-[10.5px] border transition-colors truncate max-w-[180px] ${
                                modelActive
                                  ? "bg-[#0F766E] text-white border-[#0F766E]"
                                  : "bg-white text-[#475569] border-[#DCE0E6] hover:border-[#0F766E] hover:text-[#0F766E]"
                              }`}
                              title={m}
                            >
                              {m}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ModelQuotaBadge({
  modelPresetId,
  modelQuota,
  loadingQuota = false,
  onRefreshQuota,
}: {
  modelPresetId: string;
  modelQuota?: ModelQuotaSnapshot | null;
  loadingQuota?: boolean;
  onRefreshQuota?: () => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const rootRef = useRef<HTMLDivElement | null>(null);
  const currentPreset = MODEL_OPTIONS.find((opt) => opt.id === modelPresetId) || MODEL_OPTIONS[0];
  const info = modelQuota?.models?.[currentPreset.model];
  const cooldownSec = getQuotaRemainingSec(info, nowMs);

  // Tick every second only while an active cooldown countdown is running
  useEffect(() => {
    if (!info?.cooldownUntil || info.cooldownUntil <= Date.now()) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [info?.cooldownUntil]);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (!modelQuota && !loadingQuota) return null;

  const isNoKey = modelQuota ? !modelQuota.hasApiKey || info?.status === "no_key" : false;
  const isUnavailable = info?.status === "unavailable";
  const isCooldown = cooldownSec > 0;

  const dotClass = isNoKey || isUnavailable
    ? "bg-[#DC2626]"
    : isCooldown
      ? "bg-[#D97706]"
      : "bg-[#0F766E]";

  const textClass = isNoKey || isUnavailable
    ? "text-[#B91C1C]"
    : isCooldown
      ? "text-[#B45309]"
      : "text-[#6B7280] hover:text-[#111827]";

  const label = !modelQuota
    ? t("检测额度...", "Checking...")
    : isNoKey
      ? t("未配密钥", "No key")
      : isCooldown
        ? t(`限流 ${cooldownSec}s`, `Limit ${cooldownSec}s`)
        : isUnavailable
          ? t("密钥受限", "Limited")
          : info && info.requestsToday > 0
            ? t(`可用 · ${info.requestsToday}次`, `Ready · ${info.requestsToday}`)
            : t("可用", "Ready");

  const statusDetail = isNoKey
    ? t("未检测到 GEMINI_API_KEY", "GEMINI_API_KEY not detected")
    : isCooldown
      ? t(`触发 429 限流，约 ${cooldownSec} 秒后可重试`, `Rate limited (429), retry in ~${cooldownSec}s`)
      : isUnavailable
        ? info?.lastErrorMessage || t("API 密钥受限 (403)", "API key restricted (403)")
        : t("密钥已就绪，可正常调用", "Key is ready");

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) onRefreshQuota?.();
        }}
        className={`flex items-center gap-1.5 px-1.5 py-1 text-[11.5px] font-medium hover:bg-[#F3F4F6] rounded-md transition-colors whitespace-nowrap tabular-nums shrink-0 ${textClass}`}
        title={t(
          `${currentPreset.model}：${statusDetail}（点击查看详情）`,
          `${currentPreset.model}: ${statusDetail} (click for details)`,
        )}
        aria-expanded={open}
      >
        <span aria-hidden="true" className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotClass}`} />
        <span>{label}</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={t("模型可用状态与额度", "Model availability & quota")}
          className="absolute left-0 bottom-full mb-2 w-72 max-w-[calc(100vw-32px)] bg-white border border-[#DCE0E6] rounded-xl shadow-lg p-3.5 z-40 text-xs space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-[#111827] truncate font-mono text-[12px]">
              {currentPreset.model}
            </span>
            <button
              type="button"
              disabled={loadingQuota}
              onClick={() => onRefreshQuota?.()}
              className="flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-medium text-[#4B5563] hover:text-[#111827] hover:bg-[#F3F4F6] rounded transition-colors disabled:opacity-45 shrink-0"
            >
              <QiRotateCcw size={12} optical className={loadingQuota ? "animate-spin" : ""} />
              {t("刷新", "Refresh")}
            </button>
          </div>

          <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11.5px] py-2 border-y border-[#EEF0F3]">
            <span className="text-[#6B7280]">{t("当前状态", "Status")}</span>
            <span className={`font-medium text-right ${isNoKey || isUnavailable ? "text-[#B91C1C]" : isCooldown ? "text-[#B45309]" : "text-[#0F766E]"}`}>
              {isNoKey
                ? t("未配密钥", "No key")
                : isCooldown
                  ? t(`限流冷却 ${cooldownSec}s`, `Cooldown ${cooldownSec}s`)
                  : isUnavailable
                    ? t("受限 (403)", "Restricted (403)")
                    : t("可用", "Ready")}
            </span>
            <span className="text-[#6B7280]">{t("今日已调用", "Calls today")}</span>
            <span className="font-mono text-[#111827] text-right tabular-nums">
              {info?.requestsToday ?? 0} {t("次", "")}
            </span>
            <span className="text-[#6B7280]">{t("近 1 分钟", "Last 1 min")}</span>
            <span className="font-mono text-[#111827] text-right tabular-nums">
              {info?.requestsLastMinute ?? 0} {t("次", "")}
            </span>
            {info?.lastTokens?.total !== undefined && (
              <>
                <span className="text-[#6B7280]">{t("上次消耗", "Last tokens")}</span>
                <span className="font-mono text-[#111827] text-right tabular-nums">
                  {info.lastTokens.total.toLocaleString()} tok
                </span>
              </>
            )}
          </div>

          {info?.lastErrorMessage && (
            <p className="text-[11px] leading-relaxed text-[#B45309]">
              {t("最近异常：", "Last error: ")}
              {info.lastErrorMessage}
            </p>
          )}

          <p className="text-[11px] leading-relaxed text-[#6B7280]">
            {t(
              "Google Gemini API 不对外返回账户剩余配额总数，此处实时统计服务端调用次数、Token 消耗及 429 限流冷却状态。",
              "The Gemini API does not expose remaining account quota. This tracks server-side request counts, token usage, and 429 cooldown status.",
            )}
          </p>
        </div>
      )}
    </div>
  );
}

export function extractImageFiles(dataTransfer: DataTransfer | null): File[] {
  if (!dataTransfer) return [];

  const isImageFile = (file: File | null): file is File => {
    if (!file) return false;
    return (
      file.type.toLowerCase().startsWith("image/") ||
      (!file.type && IMAGE_EXT_RE.test(file.name || ""))
    );
  };

  // Prefer dataTransfer.items exclusively when it provides image files,
  // because browsers expose the same pasted screenshot in both `items` and `files`
  // with separate File instances (different lastModified timestamps).
  if (dataTransfer.items && dataTransfer.items.length > 0) {
    const fromItems: File[] = [];
    for (let i = 0; i < dataTransfer.items.length; i += 1) {
      const item = dataTransfer.items[i];
      if (item.kind === "file") {
        const file = item.getAsFile();
        if (isImageFile(file)) {
          fromItems.push(file);
        }
      }
    }
    if (fromItems.length > 0) {
      return fromItems;
    }
  }

  // Fallback to files list only when `items` yielded no image files
  const fromFiles: File[] = [];
  if (dataTransfer.files && dataTransfer.files.length > 0) {
    for (let i = 0; i < dataTransfer.files.length; i += 1) {
      const file = dataTransfer.files[i];
      if (isImageFile(file)) {
        fromFiles.push(file);
      }
    }
  }

  return fromFiles;
}

export function extractHtmlDataImage(dataTransfer: DataTransfer | null): File | null {
  if (!dataTransfer) return null;
  const html = dataTransfer.getData("text/html");
  if (!html) return null;
  const match = html.match(/<img[^>]+src=["'](data:image\/(?:png|jpeg|jpg|webp|gif);base64,[^"']+)["']/i);
  if (!match || !match[1]) return null;
  const dataUrl = match[1];
  const [header, b64] = dataUrl.split(",");
  if (!header || !b64) return null;
  const mimeMatch = header.match(/data:(image\/[a-zA-Z0-9.+-]+);base64/i);
  const mime = (mimeMatch?.[1] || "image/png").toLowerCase().replace("image/jpg", "image/jpeg");
  try {
    const binary = window.atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const ext = mime.split("/")[1]?.replace("jpeg", "jpg") || "png";
    return new File([bytes], `pasted-image.${ext}`, { type: mime });
  } catch {
    return null;
  }
}

function renderUserMessageText(text: string, partSet: Set<string>) {
  const parts = text.split(/(@[a-zA-Z0-9_]+)/g);
  return parts.map((chunk, idx) => {
    if (chunk.startsWith("@") && partSet.has(chunk.slice(1))) {
      return (
        <span
          key={idx}
          className="font-mono font-semibold text-[#0F766E] underline decoration-[#0F766E]/45 underline-offset-2"
        >
          {chunk}
        </span>
      );
    }
    return <span key={idx}>{chunk}</span>;
  });
}

function extractPromptMentions(text: string): string[] {
  if (!text) return [];
  const seen = new Set<string>();
  const re = /(?:^|[^\w])@([a-zA-Z0-9_]+)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const token = match[1];
    if (token) seen.add(token);
  }
  return Array.from(seen);
}

function ToolTraceList({
  trace,
  harness,
  onRollbackCheckpoint,
  rollbackDisabled = false,
  defaultExpanded = false,
  engine,
}: {
  trace: ToolTraceEntry[];
  harness?: AgentHarnessSummary;
  onRollbackCheckpoint?: (checkpointId: string) => void;
  rollbackDisabled?: boolean;
  defaultExpanded?: boolean;
  engine?: "sculta" | "bob";
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(defaultExpanded);
  if (!trace || trace.length === 0) return null;
  const totalMs = trace.reduce((sum, entry) => sum + entry.elapsedMs, 0);
  const allOk = trace.every((entry) => entry.ok);
  const toolEngineLabel =
    trace.some((entry) => entry.tool.startsWith("bob_")) || engine === "bob"
      ? "Bob"
      : "Sculta";

  return (
    <div className="mt-2 border border-[#E5E7EB] rounded-lg bg-[#FAFAFB] overflow-hidden">
      <div className="flex items-center justify-between gap-1 px-3 py-2">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex-1 flex items-center justify-between gap-2 text-[11.5px] text-[#4B5563] hover:text-[#111827] transition-colors min-w-0 text-left"
        >
          <span className="flex items-center gap-1.5 min-w-0">
            {expanded ? (
              <QiChevronDown size={14} optical className="shrink-0" />
            ) : (
              <QiChevronRight size={14} optical className="shrink-0" />
            )}
            {allOk ? (
              <QiCircleCheck size={14} optical className="text-[#0F766E] shrink-0" />
            ) : (
              <QiTriangleWarning size={14} optical className="text-[#B45309] shrink-0" />
            )}
            <span className="truncate font-medium">
              {t(
                `执行了 ${trace.length} 次 ${toolEngineLabel} 工具调用`,
                `Ran ${trace.length} ${toolEngineLabel} tool call${trace.length === 1 ? "" : "s"}`,
              )}
            </span>
            {harness && (
              <span className="px-1.5 py-0.5 rounded bg-[#EEF0F3] text-[10px] font-mono text-[#4B5563] shrink-0 tabular-nums">
                {t(`${harness.turnsUsed} 轮`, `${harness.turnsUsed}T`)}
              </span>
            )}
            {harness?.autoRecovered && (
              <span className="px-1.5 py-0.5 rounded bg-[#0F766E]/10 text-[10px] font-medium text-[#0F766E] shrink-0">
                {t("自修复", "Recovered")}
              </span>
            )}
          </span>
          <span className="font-mono text-[11px] text-[#6B7280] tabular-nums whitespace-nowrap shrink-0">
            {totalMs} ms
          </span>
        </button>
        {harness?.checkpointId && onRollbackCheckpoint && (
          <button
            type="button"
            disabled={rollbackDisabled}
            onClick={() => onRollbackCheckpoint(harness.checkpointId!)}
            className="ml-1.5 px-1.5 py-0.5 rounded border border-[#E5E7EB] bg-white hover:bg-[#F3F4F6] text-[10.5px] font-medium text-[#4B5563] hover:text-[#111827] transition-colors inline-flex items-center gap-1 shrink-0 disabled:opacity-45 disabled:cursor-not-allowed"
            title={t("回滚到此轮建模前的检查点", "Revert to the checkpoint before this turn")}
          >
            <QiRotateCcw size={11} optical />
            <span>{t("回滚", "Revert")}</span>
          </button>
        )}
      </div>

      {expanded && (
        <div className="border-t border-[#E5E7EB] divide-y divide-[#EEF0F3]">
          {trace.map((entry, idx) => (
            <div key={idx} className="px-3 py-2 text-[11.5px]">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 min-w-0">
                  <span className="font-mono text-[#0F766E] font-medium">{entry.tool}</span>
                  <span className="text-[#374151] truncate">{entry.summary}</span>
                </span>
                <span className="font-mono text-[11px] text-[#6B7280] tabular-nums shrink-0">
                  {entry.elapsedMs} ms
                </span>
              </div>
              {entry.detail && (
                <pre className="mt-1.5 p-2 bg-white border border-[#E5E7EB] rounded text-[11px] font-mono text-[#4B5563] whitespace-pre-wrap break-words max-h-28 overflow-y-auto">
                  {entry.detail}
                </pre>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function AgentPanel({
  messages,
  threads,
  activeThreadId,
  input,
  onInputChange,
  attachments,
  onAttachmentsChange,
  loading,
  model,
  onModelChange,
  activeModelSource = "gemini",
  onActiveModelSourceChange,
  apiCards = [],
  activeApiCardId = null,
  apiCardKeys = {},
  onSelectApiCard,
  onOpenApiCardManager,
  onSend,
  onNewThread,
  onSelectThread,
  onDeleteThread,
  onClearChat,
  parts = {},
  unit = "mm",
  selectedPart = null,
  onSelectPart,
  focusComposerTick = 0,
  onRecallMessage,
  onStop,
  streamingStatus = null,
  modelingProgress = null,
  liveToolTrace = [],
  modelQuota = null,
  loadingQuota = false,
  onRefreshQuota,
  onRollbackCheckpoint,
  onCollapse,
  engine = "sculta",
  threadReferenceImages = [],
  assemblyParents = {},
  onReparentPart,
  onAutoGroupAssembly,
  onFlattenAssembly,
}: AgentPanelProps) {
  const { isEn, t } = useI18n();
  const [attachError, setAttachError] = useState<string | null>(null);
  const [processingImage, setProcessingImage] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [previewModal, setPreviewModal] = useState<ChatImage | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [assemblyTreeOpen, setAssemblyTreeOpen] = useState(false);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionRange, setMentionRange] = useState<{ start: number; end: number } | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);

  // Auto-hiding overlay scrollbar state (shown only during mouse wheel scrolling)
  const [scrollbarVisible, setScrollbarVisible] = useState(false);
  const [thumbMetrics, setThumbMetrics] = useState({ top: 0, height: 0, scrollable: false });

  // Left-edge prompt navigation rail & hover preview state
  const [railVisible, setRailVisible] = useState(false);
  const [hoveredPromptId, setHoveredPromptId] = useState<string | null>(null);
  const [hoveredPromptPos, setHoveredPromptPos] = useState<{ top: number; left: number }>({
    top: 0,
    left: 0,
  });
  const [renderedPromptId, setRenderedPromptId] = useState<string | null>(null);
  const [previewShown, setPreviewShown] = useState(false);
  const [previewGlide, setPreviewGlide] = useState(false);
  const [activePromptId, setActivePromptId] = useState<string | null>(null);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);

  const endRef = useRef<HTMLDivElement | null>(null);
  const streamWrapperRef = useRef<HTMLDivElement | null>(null);
  const streamRef = useRef<HTMLDivElement | null>(null);
  const railRef = useRef<HTMLDivElement | null>(null);
  const messageElsRef = useRef<Record<string, HTMLDivElement | null>>({});
  const scrollbarHideTimerRef = useRef<number | null>(null);
  const wheelActiveRef = useRef(false);
  const highlightTimerRef = useRef<number | null>(null);
  const previewExitTimerRef = useRef<number | null>(null);
  const previewRafRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const historyRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const dragCounterRef = useRef(0);

  const partNames = Object.keys(parts);
  const partNameSet = useMemo(() => new Set(Object.keys(parts)), [parts]);
  const userPrompts = useMemo(
    () => messages.filter((msg) => msg.role === "user"),
    [messages],
  );
  const filteredMentionParts =
    mentionQuery === null
      ? []
      : partNames.filter((name) => name.toLowerCase().includes(mentionQuery.toLowerCase()));

  const updateThumbMetrics = useCallback(() => {
    const el = streamRef.current;
    if (!el) return;
    const { scrollTop, scrollHeight, clientHeight } = el;
    if (scrollHeight <= clientHeight + 1) {
      setThumbMetrics((prev) =>
        prev.scrollable ? { top: 0, height: 0, scrollable: false } : prev,
      );
      return;
    }
    const trackPad = 4;
    const trackHeight = Math.max(0, clientHeight - trackPad * 2);
    const height = Math.max(28, (clientHeight / scrollHeight) * trackHeight);
    const maxScroll = scrollHeight - clientHeight;
    const ratio = maxScroll > 0 ? Math.min(1, Math.max(0, scrollTop / maxScroll)) : 0;
    const top = trackPad + ratio * Math.max(0, trackHeight - height);
    setThumbMetrics({ top, height, scrollable: true });
  }, []);

  const updateActivePrompt = useCallback(() => {
    const el = streamRef.current;
    if (!el || userPrompts.length === 0) {
      setActivePromptId(null);
      return;
    }
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distanceFromBottom < 24) {
      setActivePromptId(userPrompts[userPrompts.length - 1].id);
      return;
    }
    const containerRect = el.getBoundingClientRect();
    const anchorY = containerRect.top + el.clientHeight * 0.35;
    let bestId = userPrompts[0].id;
    let bestDist = Infinity;
    for (const prompt of userPrompts) {
      const node = messageElsRef.current[prompt.id];
      if (!node) continue;
      const rect = node.getBoundingClientRect();
      const dist = Math.abs(rect.top - anchorY);
      if (dist < bestDist) {
        bestDist = dist;
        bestId = prompt.id;
      }
    }
    setActivePromptId(bestId);
  }, [userPrompts]);

  const scheduleScrollbarHide = useCallback(() => {
    if (scrollbarHideTimerRef.current !== null) {
      window.clearTimeout(scrollbarHideTimerRef.current);
    }
    scrollbarHideTimerRef.current = window.setTimeout(() => {
      setScrollbarVisible(false);
      wheelActiveRef.current = false;
      scrollbarHideTimerRef.current = null;
    }, 850);
  }, []);

  const handleStreamWheel = useCallback(() => {
    const el = streamRef.current;
    if (!el) return;
    if (el.scrollHeight <= el.clientHeight + 1) return;
    updateThumbMetrics();
    wheelActiveRef.current = true;
    setScrollbarVisible(true);
    scheduleScrollbarHide();
  }, [updateThumbMetrics, scheduleScrollbarHide]);

  const handleStreamScroll = useCallback(() => {
    updateThumbMetrics();
    updateActivePrompt();
    if (wheelActiveRef.current) {
      scheduleScrollbarHide();
    }
  }, [updateThumbMetrics, updateActivePrompt, scheduleScrollbarHide]);

  const handleStreamMouseMove = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (userPrompts.length === 0) {
        if (railVisible) setRailVisible(false);
        return;
      }
      const wrapper = streamWrapperRef.current;
      if (!wrapper) return;
      const rect = wrapper.getBoundingClientRect();
      const distX = e.clientX - rect.left;
      const insideRail = Boolean(railRef.current && railRef.current.contains(e.target as Node));
      if ((distX >= -4 && distX <= 28) || insideRail) {
        if (!railVisible) setRailVisible(true);
      } else if (railVisible) {
        setRailVisible(false);
        setHoveredPromptId(null);
      }
    },
    [userPrompts.length, railVisible],
  );

  const handleStreamMouseLeave = useCallback(() => {
    setRailVisible(false);
    setHoveredPromptId(null);
  }, []);

  const scrollToPrompt = useCallback((msgId: string) => {
    const container = streamRef.current;
    const target = messageElsRef.current[msgId];
    if (!container || !target) return;
    const containerRect = container.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const offsetWithinStream = targetRect.top - containerRect.top + container.scrollTop;
    const desiredScrollTop = Math.max(
      0,
      offsetWithinStream - Math.max(20, (container.clientHeight - targetRect.height) * 0.25),
    );
    container.scrollTo({ top: desiredScrollTop, behavior: "smooth" });
    setActivePromptId(msgId);
    setHighlightedMsgId(msgId);
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedMsgId(null);
      highlightTimerRef.current = null;
    }, 1600);
  }, []);

  useEffect(() => {
    const isOpen = railVisible && Boolean(hoveredPromptId);
    if (isOpen && hoveredPromptId) {
      if (previewExitTimerRef.current !== null) {
        window.clearTimeout(previewExitTimerRef.current);
        previewExitTimerRef.current = null;
      }
      const alreadyMounted = renderedPromptId !== null && previewShown;
      setRenderedPromptId(hoveredPromptId);
      setPreviewGlide(alreadyMounted);
      if (previewRafRef.current !== null) {
        window.cancelAnimationFrame(previewRafRef.current);
      }
      previewRafRef.current = window.requestAnimationFrame(() => {
        setPreviewShown(true);
        previewRafRef.current = null;
      });
    } else if (renderedPromptId !== null) {
      setPreviewShown(false);
      setPreviewGlide(false);
      if (previewExitTimerRef.current !== null) {
        window.clearTimeout(previewExitTimerRef.current);
      }
      previewExitTimerRef.current = window.setTimeout(() => {
        setRenderedPromptId(null);
        previewExitTimerRef.current = null;
      }, 190);
    }
  }, [railVisible, hoveredPromptId]);

  useEffect(() => {
    return () => {
      if (scrollbarHideTimerRef.current !== null) {
        window.clearTimeout(scrollbarHideTimerRef.current);
      }
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
      if (previewExitTimerRef.current !== null) {
        window.clearTimeout(previewExitTimerRef.current);
      }
      if (previewRafRef.current !== null) {
        window.cancelAnimationFrame(previewRafRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (userPrompts.length === 0) {
      setRailVisible(false);
      setHoveredPromptId(null);
      setActivePromptId(null);
    }
  }, [userPrompts.length]);

  useEffect(() => {
    const el = streamRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      updateThumbMetrics();
      updateActivePrompt();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [updateThumbMetrics, updateActivePrompt]);

  useEffect(() => {
    if (focusComposerTick > 0) {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        const len = el.value.length;
        el.setSelectionRange(len, len);
      }
    }
  }, [focusComposerTick]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
    const raf = window.requestAnimationFrame(() => {
      updateThumbMetrics();
      updateActivePrompt();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [messages, loading, updateThumbMetrics, updateActivePrompt]);

  useEffect(() => {
    if (!previewModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPreviewModal(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [previewModal]);

  useEffect(() => {
    if (!historyOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (historyRef.current && !historyRef.current.contains(e.target as Node)) {
        setHistoryOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setHistoryOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [historyOpen]);

  const addImageFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setAttachError(null);

    const remaining = MAX_IMAGES - attachments.length;
    if (remaining <= 0) {
      setAttachError(
        t(`每条消息最多附加 ${MAX_IMAGES} 张图片。`, `Maximum ${MAX_IMAGES} images per message.`),
      );
      return;
    }

    const accepted = files.slice(0, remaining);
    if (files.length > remaining) {
      setAttachError(
        t(
          `已选取前 ${remaining} 张图片（单条消息上限 ${MAX_IMAGES} 张）。`,
          `Selected the first ${remaining} image(s) (limit ${MAX_IMAGES} per message).`,
        ),
      );
    }

    setProcessingImage(true);
    try {
      const normalized: ChatImage[] = [];
      const batchSignatures = new Set<string>();
      for (const file of accepted) {
        const img = await normalizeImageFile(file);
        const signature = `${img.mimeType}:${img.data.length}:${img.data}`;
        if (batchSignatures.has(signature)) continue;
        batchSignatures.add(signature);
        normalized.push(img);
      }
      if (normalized.length > 0) {
        onAttachmentsChange((prev) => [...prev, ...normalized].slice(0, MAX_IMAGES));
      }
    } catch (err) {
      setAttachError(
        err instanceof Error ? err.message : t("处理图片失败，请重试。", "Failed to process image. Please try again."),
      );
    } finally {
      setProcessingImage(false);
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLElement>) => {
    const dt = e.clipboardData;
    const imageFiles = extractImageFiles(dt);
    if (imageFiles.length === 0) {
      const htmlFile = extractHtmlDataImage(dt);
      if (htmlFile) imageFiles.push(htmlFile);
    }
    if (imageFiles.length === 0) return;

    e.stopPropagation();
    const plainText = dt.getData("text/plain");
    // Only prevent default when clipboard does not carry plain text the user intends to paste
    if (!plainText || !plainText.trim()) {
      e.preventDefault();
    }
    void addImageFiles(imageFiles);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = "";
    if (fileList.length > 0) {
      void addImageFiles(fileList);
    }
  };

  const handleDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    dragCounterRef.current += 1;
    setIsDragging(true);
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    dragCounterRef.current -= 1;
    if (dragCounterRef.current <= 0) {
      dragCounterRef.current = 0;
      setIsDragging(false);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragCounterRef.current = 0;
    setIsDragging(false);
    const files = extractImageFiles(e.dataTransfer);
    if (files.length === 0) {
      setAttachError(
        t(
          "仅支持拖入 PNG、JPG、WebP、GIF 等图片文件。",
          "Only PNG, JPG, WebP, and GIF image files are supported.",
        ),
      );
      return;
    }
    void addImageFiles(files);
  };

  const removeAttachment = (id: string) => {
    onAttachmentsChange((prev) => prev.filter((item) => item.id !== id));
    setAttachError(null);
  };

  const detectMention = (value: string, cursorPos: number | null) => {
    if (cursorPos === null || partNames.length === 0) {
      setMentionQuery(null);
      setMentionRange(null);
      return;
    }
    const before = value.slice(0, cursorPos);
    const match = before.match(/(?:^|[\s\n])@([a-zA-Z0-9_]*)$/);
    if (!match) {
      setMentionQuery(null);
      setMentionRange(null);
      return;
    }
    const query = match[1] ?? "";
    const start = cursorPos - query.length - 1;
    setMentionQuery(query);
    setMentionRange({ start, end: cursorPos });
    setMentionIndex(0);
  };

  const insertMentionPart = (partName: string) => {
    const el = textareaRef.current;
    const range = mentionRange;
    let nextValue: string;
    let nextCursor: number;
    if (range) {
      const before = input.slice(0, range.start);
      const after = input.slice(range.end);
      const token = `@${partName} `;
      nextValue = `${before}${token}${after}`;
      nextCursor = before.length + token.length;
    } else {
      const prefix = input && !/\s$/.test(input) ? " " : "";
      const token = `${prefix}@${partName} `;
      nextValue = `${input}${token}`;
      nextCursor = nextValue.length;
    }
    onInputChange(nextValue);
    setMentionQuery(null);
    setMentionRange(null);
    onSelectPart?.(partName);
    window.requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(nextCursor, nextCursor);
    });
  };

  const submit = () => {
    const trimmed = input.trim();
    if ((!trimmed && attachments.length === 0) || loading || processingImage) return;
    setMentionQuery(null);
    setMentionRange(null);
    onSend(trimmed, attachments);
    onInputChange("");
    onAttachmentsChange([]);
    setAttachError(null);
  };

  const canSend = (input.trim().length > 0 || attachments.length > 0) && !loading && !processingImage;
  const sortedThreads = [...threads].sort((a, b) => b.updatedAt - a.updatedAt);

  return (
    <div
      className="relative flex flex-col h-full bg-white outline-none"
      tabIndex={-1}
      onPaste={handlePaste}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Drag-and-drop overlay */}
      {isDragging && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-[#0F766E]/8 backdrop-blur-[1px] border-2 border-dashed border-[#0F766E] rounded-lg m-2">
          <div className="px-4 py-2.5 bg-white border border-[#DCE0E6] rounded-lg shadow-sm text-xs font-medium text-[#0F766E]">
            {t("松开以添加参考图片", "Drop to attach reference images")}
          </div>
        </div>
      )}

      {/* Subtle sub-header */}
      <div className="relative px-5 py-3 border-b border-[#E5E7EB] flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-[#111827] leading-tight">
            {engine === "bob"
              ? t("Bob 文本建模", "Bob Text Modeling")
              : t("Sculta 文本建模", "Sculta Text Modeling")}
          </h2>
          <p className="text-[11.5px] text-[#6B7280] mt-0.5 truncate">
            {engine === "bob"
              ? t(
                  "已挂载 Bob-Pipe 规范 · 独立运行（Sculta 已休眠）",
                  "Bob-Pipe Skill loaded · Standalone (Sculta sleeping)",
                )
              : t(
                  "已挂载 SKILL.md · 支持粘贴或上传参考图片",
                  "SKILL.md loaded · Paste or upload reference images",
                )}
          </p>
        </div>

        <div ref={historyRef} className="relative flex items-center gap-1 shrink-0">
          <button
            type="button"
            disabled={loading}
            onClick={() => {
              onNewThread();
              setHistoryOpen(false);
            }}
            className="flex items-center justify-center w-7 h-7 text-[#4B5563] hover:text-[#111827] hover:bg-[#F3F4F6] disabled:opacity-40 rounded-md transition-colors shrink-0"
            title={t("新建对话", "New chat")}
            aria-label={t("新建对话", "New chat")}
          >
            <QiAdd size={15} optical />
          </button>

          <button
            type="button"
            onClick={() => setHistoryOpen((v) => !v)}
            className={`flex items-center gap-1 px-2 h-7 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              historyOpen
                ? "text-[#0F766E] bg-[#F0FDFA]"
                : "text-[#4B5563] hover:text-[#111827] hover:bg-[#F3F4F6]"
            }`}
            title={t("对话历史", "History")}
            aria-label={t("对话历史", "History")}
            aria-expanded={historyOpen}
          >
            <QiClockRefreshCcw size={14} optical className="shrink-0" />
            <span>{t("历史", "History")}</span>
          </button>

          <LanguageToggle />

          {messages.length > 0 && (
            <button
              type="button"
              disabled={loading}
              onClick={onClearChat}
              className="flex items-center justify-center w-7 h-7 text-[#6B7280] hover:text-[#DC2626] hover:bg-[#FEF2F2] disabled:opacity-40 rounded-md transition-colors shrink-0"
              title={t("清空当前对话", "Clear chat")}
              aria-label={t("清空当前对话", "Clear chat")}
            >
              <QiDeleteTrash size={14} optical />
            </button>
          )}

          {onCollapse && (
            <button
              type="button"
              onClick={onCollapse}
              className="flex items-center justify-center w-7 h-7 text-[#6B7280] hover:text-[#111827] hover:bg-[#F3F4F6] rounded-md transition-colors shrink-0"
              title={t("折叠文本建模面板", "Collapse text modeling panel")}
              aria-label={t("折叠文本建模面板", "Collapse text modeling panel")}
            >
              <QiSidebarLeftClose size={15} optical />
            </button>
          )}

          {historyOpen && (
            <div className="absolute right-0 top-full mt-2 w-72 max-h-80 bg-white border border-[#DCE0E6] rounded-xl shadow-lg overflow-hidden z-30 flex flex-col">
              <div className="px-3.5 py-2.5 border-b border-[#E5E7EB] flex items-center justify-between">
                <span className="text-xs font-semibold text-[#111827]">
                  {t("对话历史", "Chat History")}
                </span>
                <span className="text-[11px] text-[#6B7280] tabular-nums">
                  {t(`${sortedThreads.length} 条`, `${sortedThreads.length} chats`)}
                </span>
              </div>

              <div className="overflow-y-auto divide-y divide-[#EEF0F3]">
                {sortedThreads.length === 0 ? (
                  <p className="px-4 py-6 text-center text-xs text-[#6B7280]">
                    {t("暂无历史对话", "No chat history yet")}
                  </p>
                ) : (
                  sortedThreads.map((thread) => {
                    const isActive = thread.id === activeThreadId;
                    return (
                      <div
                        key={thread.id}
                        className={`group flex items-center gap-2 px-3.5 py-2.5 transition-colors ${
                          isActive ? "bg-[#F0FDFA]" : "hover:bg-[#F8F9FB]"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            onSelectThread(thread.id);
                            setHistoryOpen(false);
                          }}
                          className="flex-1 min-w-0 text-left"
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            {isActive && (
                              <QiCharCheck size={13} optical className="text-[#0F766E] shrink-0" />
                            )}
                            <span
                              className={`text-xs truncate ${
                                isActive ? "font-semibold text-[#0F766E]" : "font-medium text-[#111827]"
                              }`}
                            >
                              {isEn && thread.title === "新对话" ? "New Chat" : thread.title}
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-[#6B7280] tabular-nums flex items-center gap-1.5">
                            <span>
                              {t(
                                `${thread.messages.length} 条消息`,
                                `${thread.messages.length} message${thread.messages.length === 1 ? "" : "s"}`,
                              )}
                            </span>
                            <span aria-hidden="true" className="text-[#CBD2D9]">·</span>
                            <span>{formatThreadTime(thread.updatedAt, isEn)}</span>
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteThread(thread.id);
                          }}
                          className="p-1 text-[#9CA3AF] hover:text-[#DC2626] hover:bg-[#FEF2F2] rounded transition-colors shrink-0"
                          title={t("删除此对话", "Delete chat")}
                          aria-label={t("删除此对话", "Delete chat")}
                        >
                          <QiDeleteTrash size={13} optical />
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Collapsible Assembly Hierarchy Tree drawer */}
      {partNames.length > 0 && onReparentPart && (
        <div className="border-b border-[#E5E7EB] bg-[#FAFAFB] shrink-0">
          <button
            type="button"
            onClick={() => setAssemblyTreeOpen((v) => !v)}
            className="w-full px-5 h-8 flex items-center justify-between gap-2 text-[11.5px] font-medium text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6]/80 transition-colors"
            aria-expanded={assemblyTreeOpen}
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <Qi4CirclesTree size={13} optical className="text-[#0F766E] shrink-0" />
              <span className="truncate">{t("装配体层级树", "Assembly Hierarchy")}</span>
              <span className="text-[11px] font-mono text-[#6B7280] tabular-nums shrink-0">
                {partNames.length}
              </span>
            </span>
            <span className="flex items-center gap-1.5 text-[11px] text-[#6B7280] shrink-0">
              {Object.keys(assemblyParents).filter((k) => Boolean(parts[k] && parts[assemblyParents[k]])).length > 0 && (
                <span className="tabular-nums text-[#0F766E]">
                  {t(
                    `${Object.keys(assemblyParents).filter((k) => Boolean(parts[k] && parts[assemblyParents[k]])).length} 嵌套`,
                    `${Object.keys(assemblyParents).filter((k) => Boolean(parts[k] && parts[assemblyParents[k]])).length} nested`,
                  )}
                </span>
              )}
              {assemblyTreeOpen ? (
                <QiChevronDown size={13} optical />
              ) : (
                <QiChevronRight size={13} optical />
              )}
            </span>
          </button>

          {assemblyTreeOpen && (
            <div className="px-4 pb-3 pt-1 border-t border-[#EEF0F3] bg-white">
              <AssemblyTreeView
                parts={parts}
                assemblyParents={assemblyParents}
                selectedPart={selectedPart}
                unit={unit}
                compact
                onSelectPart={onSelectPart}
                onMentionPart={(partName) => insertMentionPart(partName)}
                onReparentPart={onReparentPart}
                onAutoGroup={onAutoGroupAssembly}
                onFlatten={onFlattenAssembly}
              />
            </div>
          )}
        </div>
      )}

      {/* Message stream wrapper with auto-hiding overlay scrollbar & left-edge prompt rail */}
      <div
        ref={streamWrapperRef}
        className="relative flex-1 min-h-0"
        onMouseMove={handleStreamMouseMove}
        onMouseLeave={handleStreamMouseLeave}
      >
        <div
          ref={streamRef}
          onWheel={handleStreamWheel}
          onScroll={handleStreamScroll}
          className="h-full overflow-y-auto chat-scrollbar-hidden px-5 py-4 space-y-5"
        >
          {messages.map((msg) => {
            const isHighlighted = highlightedMsgId === msg.id;
            return (
              <div
                key={msg.id}
                ref={(el) => {
                  messageElsRef.current[msg.id] = el;
                }}
                className={
                  msg.role === "user"
                    ? "group flex flex-col items-end gap-2"
                    : "flex flex-col items-start"
                }
              >
                {msg.role === "user" ? (
                  <div className="flex flex-col items-end gap-2 w-full">
                    {msg.images && msg.images.length > 0 && (
                      <div className="flex items-center justify-end gap-1.5 w-full">
                        {!msg.text && onRecallMessage && (
                          <button
                            type="button"
                            disabled={loading}
                            onClick={() => onRecallMessage(msg.id)}
                            className="flex items-center justify-center w-6 h-6 rounded-md text-[#9CA3AF] hover:text-[#0F766E] hover:bg-[#F0FDFA] opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition-all shrink-0 disabled:opacity-30 disabled:cursor-not-allowed"
                            title={t("撤回此条及后续回复，并回填到输入框", "Recall this message and edit")}
                            aria-label={t("撤回消息", "Recall message")}
                          >
                            <QiArrowCornerUpLeft size={14} optical />
                          </button>
                        )}
                        <div
                          className={`flex flex-wrap justify-end gap-2 max-w-[86%] rounded-xl transition-all duration-300 ${
                            isHighlighted && !msg.text
                              ? "p-1 ring-2 ring-[#0F766E]/45 bg-[#F0FDFA]/70"
                              : ""
                          }`}
                        >
                          {msg.images.map((img) => (
                            <button
                              key={img.id}
                              type="button"
                              onClick={() => setPreviewModal(img)}
                              className="block rounded-lg overflow-hidden border border-[#DCE0E6] bg-[#F8F9FB] hover:border-[#0F766E] transition-colors"
                              title={t("点击放大查看", "Click to enlarge")}
                            >
                              <img
                                src={img.previewUrl}
                                alt={img.name}
                                referrerPolicy="no-referrer"
                                className="w-24 h-24 object-cover block"
                              />
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    {msg.text && (
                      <div className="flex items-center justify-end gap-1.5 w-full">
                        {onRecallMessage && (
                          <button
                            type="button"
                            disabled={loading}
                            onClick={() => onRecallMessage(msg.id)}
                            className="flex items-center justify-center w-6 h-6 rounded-md text-[#9CA3AF] hover:text-[#0F766E] hover:bg-[#F0FDFA] opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition-all shrink-0 disabled:opacity-30 disabled:cursor-not-allowed"
                            title={t("撤回此条及后续回复，并回填到输入框", "Recall this message and edit")}
                            aria-label={t("撤回消息", "Recall message")}
                          >
                            <QiArrowCornerUpLeft size={14} optical />
                          </button>
                        )}
                        <div
                          className={`max-w-[86%] px-3.5 py-2.5 rounded-xl border text-[#111827] shadow-[0_1px_2px_rgba(15,23,42,0.03)] text-[13px] leading-relaxed whitespace-pre-wrap transition-all duration-300 ${
                            isHighlighted
                              ? "bg-[#F0FDFA] border-[#0F766E] ring-2 ring-[#0F766E]/30"
                              : "bg-white border-[#DCE0E6]"
                          }`}
                        >
                          {renderUserMessageText(msg.text, partNameSet)}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="w-full">
                    <div
                      className={`w-full min-w-0 text-[13px] ${
                        msg.error
                          ? "px-3.5 py-2.5 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B]"
                          : "text-[#1F2937]"
                      }`}
                    >
                      <MarkdownMessage content={msg.text} isError={msg.error} />
                    </div>
                    {msg.toolTrace && (
                      <ToolTraceList
                        trace={msg.toolTrace}
                        harness={msg.harness}
                        onRollbackCheckpoint={onRollbackCheckpoint}
                        rollbackDisabled={loading}
                        engine={engine}
                      />
                    )}
                    {(msg.model || typeof msg.elapsedMs === "number") && (
                      <p className="mt-1.5 text-[11px] text-[#9CA3AF] tabular-nums">
                        {msg.model && <span className="font-mono">{msg.model}</span>}
                        {msg.fallbackUsed && (
                          <span className="ml-1.5">
                            {t("（已自动降级为低思考）", "(auto-downgraded to low thinking)")}
                          </span>
                        )}
                        {msg.model && typeof msg.elapsedMs === "number" && <span className="mx-1.5">·</span>}
                        {typeof msg.elapsedMs === "number" && <span>{(msg.elapsedMs / 1000).toFixed(1)} s</span>}
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {(loading || modelingProgress?.completed) && (
            <div className="py-2 space-y-1.5">
              {modelingProgress ? (
                <ModelingProgressBar progress={modelingProgress} variant="panel" />
              ) : (
                <div className="flex items-center gap-2 text-xs text-[#374151]">
                  <QiLoader size={14} optical className="animate-spin text-[#0F766E] shrink-0" />
                  <span className="leading-snug">
                    {streamingStatus ||
                      (engine === "bob"
                        ? t(
                            "正在调用模型与 Bob 引擎构建场景...",
                            "Building scene with model & Bob engine..."
                          )
                        : t(
                            "正在调用模型与 Sculta 内核构建并校验几何体...",
                            "Building and validating geometry with model & Sculta..."
                          ))}
                  </span>
                </div>
              )}
              {loading && liveToolTrace.length > 0 && (
                <ToolTraceList trace={liveToolTrace} defaultExpanded engine={engine} />
              )}
            </div>
          )}

          <div ref={endRef} />
        </div>

        {/* Auto-hiding overlay scrollbar thumb (visible only on wheel scroll, fades out ~0.85s after stop) */}
        {thumbMetrics.scrollable && (
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute top-0 bottom-0 right-1 w-[5px] z-10 transition-opacity ${
              scrollbarVisible ? "opacity-100 duration-150" : "opacity-0 duration-300"
            }`}
          >
            <div
              className="absolute left-0 right-0 rounded-full bg-[#CBD2D9]"
              style={{
                top: `${thumbMetrics.top}px`,
                height: `${thumbMetrics.height}px`,
              }}
            />
          </div>
        )}

        {/* Left-edge minimal prompt navigation rail (appears only when cursor approaches left edge) */}
        {userPrompts.length > 0 && (
          <div
            ref={railRef}
            aria-label={t("提问导航", "Prompt navigation")}
            className={`absolute left-0 top-1/2 -translate-y-1/2 z-20 flex flex-col max-h-[calc(100%-24px)] overflow-y-auto chat-scrollbar-hidden py-1.5 transition-[opacity,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              userPrompts.length > 14 ? "gap-0.5" : "gap-1"
            } ${
              railVisible
                ? "opacity-100 translate-x-0 pointer-events-auto"
                : "opacity-0 -translate-x-1 pointer-events-none"
            }`}
            onMouseEnter={() => setRailVisible(true)}
            onMouseLeave={() => {
              setHoveredPromptId(null);
            }}
          >
            {userPrompts.map((prompt, idx) => {
              const isHovered = hoveredPromptId === prompt.id;
              const isActive =
                activePromptId === prompt.id ||
                (!activePromptId && idx === userPrompts.length - 1);
              return (
                <button
                  key={prompt.id}
                  type="button"
                  onMouseEnter={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    setHoveredPromptId(prompt.id);
                    setHoveredPromptPos({
                      top: rect.top + rect.height * 0.5,
                      left: rect.right + 2,
                    });
                  }}
                  onFocus={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    setRailVisible(true);
                    setHoveredPromptId(prompt.id);
                    setHoveredPromptPos({
                      top: rect.top + rect.height * 0.5,
                      left: rect.right + 2,
                    });
                  }}
                  onBlur={() => setHoveredPromptId(null)}
                  onClick={() => scrollToPrompt(prompt.id)}
                  className="group/dash flex items-center justify-start pl-1.5 pr-1 h-3 shrink-0 focus:outline-none"
                  aria-label={t(
                    `跳转到第 ${idx + 1} 条提问`,
                    `Jump to prompt ${idx + 1}`,
                  )}
                >
                  <span
                    className={`block rounded-full origin-left transition-[width,height,background-color,box-shadow,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                      isHovered
                        ? "w-3.5 h-[3px] bg-[#374151] shadow-[0_1px_4px_rgba(15,23,42,0.28)]"
                        : isActive
                          ? "w-2.5 h-[2.5px] bg-[#6B7280] shadow-[0_1px_2px_rgba(15,23,42,0.14)]"
                          : "w-2.5 h-[2.5px] bg-[#D1D5DB] group-hover/dash:w-3 group-hover/dash:bg-[#9CA3AF]"
                    }`}
                  />
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Floating preview popover card for hovered prompt dash */}
      {renderedPromptId &&
        (() => {
          const promptIdx = userPrompts.findIndex((p) => p.id === renderedPromptId);
          if (promptIdx === -1) return null;
          const prompt = userPrompts[promptIdx];
          const mentions = extractPromptMentions(prompt.text);
          const imageCount = prompt.images?.length ?? 0;
          const maxLeft = Math.max(8, window.innerWidth - 232);
          const clampedLeft = Math.min(Math.max(8, hoveredPromptPos.left), maxLeft);
          const clampedTop = Math.min(
            Math.max(64, hoveredPromptPos.top - 22),
            Math.max(64, window.innerHeight - 116),
          );
          return createPortal(
            <div
              role="tooltip"
              style={{
                top: `${clampedTop}px`,
                left: `${clampedLeft}px`,
                transitionProperty: previewGlide ? "opacity, transform, top" : "opacity, transform",
                transitionDuration: previewGlide ? "190ms" : "180ms",
                transitionTimingFunction: "cubic-bezier(0.22, 1, 0.36, 1)",
              }}
              className={`pointer-events-none fixed z-[70] w-56 max-w-[calc(100vw-24px)] bg-white/95 backdrop-blur-md border border-[#DCE0E6]/90 ring-1 ring-[#0F172A]/[0.03] rounded-xl shadow-[0_4px_12px_-2px_rgba(15,23,42,0.08),0_14px_32px_-6px_rgba(15,23,42,0.16),0_0_0_1px_rgba(255,255,255,0.7)_inset] px-2.5 py-2 will-change-[opacity,transform,top] ${
                previewShown
                  ? "opacity-100 translate-x-0 scale-100"
                  : "opacity-0 -translate-x-1.5 scale-[0.97]"
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-0.5">
                <span className="text-[10px] font-medium text-[#9CA3AF] tabular-nums">
                  {t(
                    `提问 ${promptIdx + 1}/${userPrompts.length}`,
                    `${promptIdx + 1}/${userPrompts.length}`,
                  )}
                </span>
                <span className="text-[10px] text-[#9CA3AF]">
                  {t("点击定位", "Jump")}
                </span>
              </div>
              {prompt.text ? (
                <p className="text-[11.5px] leading-snug text-[#1F2937] line-clamp-2 break-words">
                  {renderUserMessageText(prompt.text, partNameSet)}
                </p>
              ) : (
                <p className="text-[11px] text-[#6B7280] italic">
                  {t("仅发送参考图片", "Image-only prompt")}
                </p>
              )}
              {(mentions.length > 0 || imageCount > 0) && (
                <div className="mt-1.5 pt-1 border-t border-[#EEF0F3] flex items-center flex-wrap gap-1">
                  {mentions.slice(0, 3).map((name) => {
                    const isKnown = partNameSet.has(name);
                    return (
                      <span
                        key={name}
                        className={`font-mono text-[10px] px-1 py-0.5 rounded leading-tight ${
                          isKnown
                            ? "text-[#0F766E] bg-[#F0FDFA]"
                            : "text-[#64748B] bg-[#F3F4F6]"
                        }`}
                      >
                        @{name}
                      </span>
                    );
                  })}
                  {mentions.length > 3 && (
                    <span className="text-[10px] text-[#9CA3AF] tabular-nums">
                      +{mentions.length - 3}
                    </span>
                  )}
                  {imageCount > 0 && (
                    <span className="ml-auto inline-flex items-center gap-0.5 text-[10px] text-[#6B7280] tabular-nums shrink-0">
                      <QiSquareImagePlus size={11} optical className="shrink-0" />
                      {t(
                        `${imageCount} 张`,
                        `${imageCount}`,
                      )}
                    </span>
                  )}
                </div>
              )}
            </div>,
            document.body,
          );
        })()}

      {/* Composer */}
      <div className="p-4 border-t border-[#E5E7EB] bg-[#FAFAFB]">
        {attachError && (
          <div className="mb-2 px-3 py-1.5 bg-[#FEF2F2] border border-[#FECACA] rounded-lg flex items-center justify-between gap-2 text-[11.5px] text-[#991B1B]">
            <span>{attachError}</span>
            <button
              type="button"
              onClick={() => setAttachError(null)}
              className="shrink-0 hover:opacity-70"
              aria-label={t("关闭提示", "Dismiss")}
            >
              <QiDeleteClose size={14} optical />
            </button>
          </div>
        )}

        <div className="relative border border-[#D5D9E0] focus-within:border-[#0F766E] focus-within:ring-2 focus-within:ring-[#0F766E]/10 bg-white rounded-xl transition-all">
          {/* @part autocomplete popover */}
          {mentionQuery !== null && filteredMentionParts.length > 0 && (
            <div
              role="listbox"
              className="absolute left-2 right-2 bottom-full mb-2 max-h-52 overflow-y-auto bg-white border border-[#DCE0E6] rounded-xl shadow-lg py-1 z-30"
            >
              <div className="px-3 py-1 text-[11px] font-medium text-[#6B7280] flex items-center justify-between">
                <span>{t("引用场景零件以针对性修改", "Reference a part to edit it")}</span>
                <span className="text-[10.5px] text-[#9CA3AF]">{t("Enter 插入", "Enter to insert")}</span>
              </div>
              {filteredMentionParts.map((name, idx) => {
                const info = parts[name];
                const active = idx === mentionIndex;
                return (
                  <button
                    key={name}
                    type="button"
                    role="option"
                    aria-selected={active}
                    onMouseEnter={() => setMentionIndex(idx)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      insertMentionPart(name);
                    }}
                    className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 transition-colors ${
                      active ? "bg-[#F0FDFA] text-[#0F766E]" : "text-[#111827] hover:bg-[#F3F4F6]"
                    }`}
                  >
                    <div className="min-w-0 flex items-center gap-1.5">
                      <span className="font-mono text-xs font-semibold truncate">@{name}</span>
                      {info && (
                        <span className="text-[11px] font-mono text-[#6B7280] tabular-nums truncate">
                          {info.size.map((v) => Number(v.toFixed(1))).join("×")} {unit}
                        </span>
                      )}
                    </div>
                    {info && (
                      <span
                        className={`text-[10.5px] shrink-0 ${
                          info.watertight ? "text-[#0F766E]" : "text-[#B45309]"
                        }`}
                      >
                        {info.watertight ? "WT" : "NM"}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {/* Subtle selected-part and thread reference-image context hints */}
          {((selectedPart && parts[selectedPart] && !input.includes(`@${selectedPart}`)) ||
            (attachments.length === 0 && threadReferenceImages.length > 0)) && (
            <div className="px-3 pt-2.5 flex items-center justify-between gap-2 text-[11.5px] flex-wrap">
              <div className="flex items-center gap-2 min-w-0">
                {selectedPart && parts[selectedPart] && !input.includes(`@${selectedPart}`) && (
                  <span className="text-[#4B5563] truncate">
                    {t("当前 3D 选中", "Selected part")}{" "}
                    <span className="font-mono font-semibold text-[#0F766E]">@{selectedPart}</span>
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1 shrink-0 ml-auto">
                {attachments.length === 0 && threadReferenceImages.length > 0 && (
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => {
                      onAttachmentsChange(threadReferenceImages.slice(0, MAX_IMAGES));
                      textareaRef.current?.focus();
                    }}
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-[#0F766E] hover:bg-[#F0FDFA] rounded transition-colors whitespace-nowrap disabled:opacity-40"
                    title={t(
                      "将本对话上次上传的参考图片再次附带到当前指令",
                      "Re-attach the latest reference image(s) from this chat",
                    )}
                  >
                    <QiSquareImagePlus size={12} optical className="shrink-0" />
                    <span>
                      {t(
                        `引用原图 (${threadReferenceImages.length})`,
                        `Ref img (${threadReferenceImages.length})`,
                      )}
                    </span>
                  </button>
                )}
                {selectedPart && parts[selectedPart] && !input.includes(`@${selectedPart}`) && (
                  <>
                    <button
                      type="button"
                      onClick={() => insertMentionPart(selectedPart)}
                      className="px-2 py-0.5 text-[11px] font-medium text-[#0F766E] hover:bg-[#F0FDFA] rounded transition-colors whitespace-nowrap"
                    >
                      {t("插入引用", "Mention")}
                    </button>
                    {onSelectPart && (
                      <button
                        type="button"
                        onClick={() => onSelectPart(null)}
                        className="p-0.5 text-[#9CA3AF] hover:text-[#4B5563] rounded transition-colors"
                        aria-label={t("取消选中", "Deselect")}
                        title={t("取消选中", "Deselect")}
                      >
                        <QiDeleteClose size={12} optical />
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          )}

          {/* Attached image thumbnails */}
          {(attachments.length > 0 || processingImage) && (
            <div className="flex flex-wrap items-center gap-2 px-3 pt-3 pb-1">
              {attachments.map((img) => (
                <div key={img.id} className="relative group">
                  <button
                    type="button"
                    onClick={() => setPreviewModal(img)}
                    className="block w-16 h-16 rounded-lg overflow-hidden border border-[#DCE0E6] bg-[#F3F4F6] hover:border-[#0F766E] transition-colors"
                    title={t("点击放大查看", "Click to enlarge")}
                  >
                    <img
                      src={img.previewUrl}
                      alt={img.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => removeAttachment(img.id)}
                    className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-[#111827] text-white flex items-center justify-center hover:bg-[#DC2626] transition-colors shadow-xs"
                    title={t("移除图片", "Remove image")}
                    aria-label={t("移除图片", "Remove image")}
                  >
                    <QiDeleteClose size={12} optical />
                  </button>
                </div>
              ))}
              {processingImage && (
                <div className="w-16 h-16 rounded-lg border border-dashed border-[#CBD2D9] flex items-center justify-center text-[#6B7280]">
                  <QiLoader size={16} optical className="animate-spin text-[#0F766E]" />
                </div>
              )}
            </div>
          )}

          <textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => {
              onInputChange(e.target.value);
              detectMention(e.target.value, e.target.selectionStart);
            }}
            onClick={(e) => detectMention(input, e.currentTarget.selectionStart)}
            onKeyDown={(e) => {
              if (mentionQuery !== null && filteredMentionParts.length > 0) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setMentionIndex((i) => (i + 1) % filteredMentionParts.length);
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setMentionIndex((i) => (i - 1 + filteredMentionParts.length) % filteredMentionParts.length);
                  return;
                }
                if (e.key === "Enter" || e.key === "Tab") {
                  e.preventDefault();
                  insertMentionPart(filteredMentionParts[mentionIndex] || filteredMentionParts[0]);
                  return;
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  setMentionQuery(null);
                  setMentionRange(null);
                  return;
                }
              }
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            rows={2}
            placeholder={t(
              "输入 @ 引用场景零件，或直接粘贴参考图片...",
              "Type @ to reference parts, or paste reference images...",
            )}
            className="w-full px-3.5 pt-3 pb-1.5 text-[13px] text-[#111827] placeholder:text-[#9CA3AF] bg-transparent resize-none focus:outline-none leading-relaxed"
          />
          <div className="flex items-center justify-between gap-2 px-3 pb-2.5 pt-1">
            <div className="flex items-center gap-1 min-w-0">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                multiple
                onChange={handleFileChange}
                className="hidden"
              />
              <button
                type="button"
                disabled={loading || attachments.length >= MAX_IMAGES}
                onClick={() => fileInputRef.current?.click()}
                className="flex items-center justify-center w-8 h-8 text-[#4B5563] hover:text-[#0F766E] hover:bg-[#F3F4F6] disabled:opacity-40 disabled:cursor-not-allowed rounded-lg transition-colors shrink-0"
                title={t("上传参考图片（也可直接粘贴或拖入）", "Upload reference images (paste or drag & drop supported)")}
                aria-label={t("上传参考图片", "Upload reference images")}
              >
                <QiSquareImagePlus size={18} optical />
              </button>

              {partNames.length > 0 && (
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => {
                    const el = textareaRef.current;
                    const needsSpace = input.length > 0 && !/\s$/.test(input);
                    const nextVal = `${input}${needsSpace ? " " : ""}@`;
                    onInputChange(nextVal);
                    setMentionQuery("");
                    setMentionRange({ start: nextVal.length - 1, end: nextVal.length });
                    setMentionIndex(0);
                    window.requestAnimationFrame(() => {
                      el?.focus();
                      el?.setSelectionRange(nextVal.length, nextVal.length);
                    });
                  }}
                  className="flex items-center justify-center w-8 h-8 text-[#4B5563] hover:text-[#0F766E] hover:bg-[#F3F4F6] disabled:opacity-40 rounded-lg transition-colors shrink-0"
                  title={t("引用场景中的 3D 零件 (@)", "Reference a 3D part (@)")}
                  aria-label={t("引用场景零件", "Reference part")}
                >
                  <QiCharAt size={17} optical />
                </button>
              )}

              <ModelSelector
                value={model}
                onChange={onModelChange}
                modelQuota={modelQuota}
                activeModelSource={activeModelSource}
                onActiveModelSourceChange={onActiveModelSourceChange}
                apiCards={apiCards}
                activeApiCardId={activeApiCardId}
                apiCardKeys={apiCardKeys}
                onSelectApiCard={onSelectApiCard}
                onOpenApiCardManager={onOpenApiCardManager}
              />
              {activeModelSource !== "custom" ? (
                <ModelQuotaBadge
                  modelPresetId={model}
                  modelQuota={modelQuota}
                  loadingQuota={loadingQuota}
                  onRefreshQuota={onRefreshQuota}
                />
              ) : (() => {
                const activeCard = apiCards.find((c) => c.id === activeApiCardId);
                if (!activeCard) return null;
                const preset = getProviderPreset(activeCard.provider);
                const missingKey = preset.requiresApiKey && !(apiCardKeys[activeCard.id] || "").trim();
                if (!missingKey) return null;
                return (
                  <button
                    type="button"
                    onClick={() => onOpenApiCardManager?.(activeCard.id)}
                    className="flex items-center gap-1 px-1.5 py-1 text-[11.5px] font-medium text-[#B45309] hover:bg-[#FEF3C7]/60 rounded-md transition-colors whitespace-nowrap shrink-0"
                    title={t("点击补充该卡片的 API Key", "Click to enter API Key for this card")}
                  >
                    <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-[#D97706] shrink-0" />
                    <span>{t("待填密钥", "Key needed")}</span>
                  </button>
                );
              })()}
            </div>

            {loading ? (
              <button
                type="button"
                onClick={() => onStop?.()}
                className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-[#DC2626] hover:bg-[#B91C1C] rounded-lg transition-colors whitespace-nowrap shrink-0"
                title={t("中断建模", "Stop")}
                aria-label={t("中断建模", "Stop")}
              >
                <QiStop size={14} optical className="shrink-0" />
                {t("中断", "Stop")}
              </button>
            ) : (
              <button
                type="button"
                disabled={!canSend}
                onClick={submit}
                className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-[#0F766E] hover:bg-[#0D655E] disabled:opacity-40 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <QiSendRight size={14} optical className="shrink-0" />
                {t("发送", "Send")}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Image lightbox preview modal */}
      {previewModal &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-xs flex items-center justify-center p-6"
            onClick={() => setPreviewModal(null)}
          >
            <div
              className="relative max-w-[90vw] max-h-[90vh] flex flex-col items-center"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => setPreviewModal(null)}
                className="absolute -top-3 -right-3 z-10 w-8 h-8 rounded-full bg-white text-[#111827] shadow-md flex items-center justify-center hover:bg-[#F3F4F6] transition-colors"
                aria-label={t("关闭预览", "Close preview")}
              >
                <QiDeleteClose size={16} optical />
              </button>
              <img
                src={previewModal.previewUrl}
                alt={previewModal.name}
                referrerPolicy="no-referrer"
                className="max-w-full max-h-[82vh] object-contain rounded-lg bg-white shadow-xl"
              />
              <span className="mt-2 text-xs text-white/85 truncate max-w-md">{previewModal.name}</span>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
