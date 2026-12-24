import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  QiAdd,
  QiArrowUp,
  QiCharCheck,
  QiCircleCheck,
  QiClockRefreshCcw,
  QiDeleteClose,
  QiDeleteTrash,
  QiLoader,
  QiSidebarLeftClose,
  QiSquareImagePlus,
  QiStop,
  QiTriangleWarning,
} from "qingicon-react";
import { useI18n } from "../lib/i18n";
import {
  MAX_IMAGES,
  ModelSelector,
  extractHtmlDataImage,
  extractImageFiles,
  formatThreadTime,
  normalizeImageFile,
} from "./AgentPanel";
import { LanguageToggle } from "./LanguageToggle";
import { ModelingProgressBar } from "./ModelingProgressBar";
import type {
  ActiveModelSource,
  ChatImage,
  ChatThread,
  CustomApiCard,
  ModelQuotaSnapshot,
  ModelingEngine,
  ModelingProgressState,
} from "../types";

export interface ImageRunOutcome {
  ok: boolean;
  aborted?: boolean;
  error?: string;
  threadId: string;
  partCount?: number;
  ts: number;
}

interface ImageModelingPanelProps {
  engine: ModelingEngine;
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
  modelQuota?: ModelQuotaSnapshot | null;
  modelingProgress?: ModelingProgressState | null;
  existingPartCount?: number;
  selectedPart?: string | null;
  hasThreadMessages?: boolean;
  lastRunOutcome?: ImageRunOutcome | null;
  onGenerate: (prompt: string, images: ChatImage[]) => void;
  onStop?: () => void;
  onOpenTextModeling?: () => void;
  threads?: ChatThread[];
  activeThreadId?: string | null;
  onNewThread?: () => void;
  onSelectThread?: (threadId: string) => void;
  onDeleteThread?: (threadId: string) => void;
  onCollapse?: () => void;
}

export type ImageDetailLevel = "white_model" | "full";

export type ImageSubjectType =
  | "character"
  | "scene"
  | "object"
  | "architecture"
  | "interior"
  | "vehicle_mech";

interface ImageSubjectOption {
  id: ImageSubjectType;
  label: string;
  labelEn: string;
  promptZh: string;
  promptEn: string;
}

const IMAGE_SUBJECT_OPTIONS: ImageSubjectOption[] = [
  {
    id: "character",
    label: "人物/角色",
    labelEn: "Character",
    promptZh: "人物/角色：注重头身比、姿态朝向、四肢/躯干/头部/发饰/服饰独立分件与自然贴合，轮廓圆润柔和。",
    promptEn: "Character/Figure: prioritize head-to-body ratio, pose/facing, separate named parts (head, torso, limbs, hair, outfit/accessories), smooth organic silhouettes, and grounded contact.",
  },
  {
    id: "scene",
    label: "场景/空间",
    labelEn: "Scene",
    promptZh: "场景/空间：明确前中后景层次、统一地平面与相对布局，各元素独立命名分件，禁止合并成单一网格。",
    promptEn: "Scene/Space: preserve foreground/midground/background depth, a unified ground plane, relative spatial layout, and separate named parts without merging into one mesh.",
  },
  {
    id: "object",
    label: "物体/产品",
    labelEn: "Object",
    promptZh: "物体/产品：准确还原外轮廓比例、对称性、壁厚/倒角/圆角、镂空及功能接口结构。",
    promptEn: "Object/Product: accurately capture outer silhouette, proportions, symmetry, wall thickness, bevels/fillets, cutouts, and functional interfaces.",
  },
  {
    id: "architecture",
    label: "建筑/室外",
    labelEn: "Architecture",
    promptZh: "建筑/室外：使用米制比例，先体量总图后屋顶/檐口/立柱/门窗等构件，重复构件参数化且材质区分清晰。",
    promptEn: "Architecture/Exterior: use meter scale, block out massing first then roof/eaves/pillars/doors/windows, parameterize repeating elements, and keep distinct materials.",
  },
  {
    id: "interior",
    label: "室内/家具",
    labelEn: "Interior",
    promptZh: "室内/家具：使用米制比例，采用可观察的墙体/剖切墙策略，按人体工学还原家具尺寸、间距与独立命名。",
    promptEn: "Interior/Furniture: use meter scale, apply open/cutaway wall visibility, size furniture ergonomically with clear spacing, and name each fixture independently.",
  },
  {
    id: "vehicle_mech",
    label: "载具/机械",
    labelEn: "Vehicle / Mech",
    promptZh: "载具/机械：拆解车体/机架、轮轴、传动、支架与外壳组件，保证装配间隙合理且全部零件严格水密。",
    promptEn: "Vehicle/Mech: break down chassis/frame, wheels/axles, gears/joints, brackets, and housings with proper clearances and strictly watertight geometry.",
  },
];

function buildImageModelingPrompt(
  engine: ModelingEngine,
  imageCount: number,
  extraNotes: string,
  isEn: boolean,
  mode: "rebuild" | "refine" = "rebuild",
  existingPartCount = 0,
  selectedPart?: string | null,
  selectedSubjects: ImageSubjectType[] = [],
  detailLevel: ImageDetailLevel = "full",
): string {
  const engineName = engine === "bob" ? "Bob" : "Sculta";
  const evalTool = engine === "bob" ? "bob_eval" : "eval";
  const targetHint =
    mode === "refine" && selectedPart
      ? isEn
        ? ` Focus especially on refining @${selectedPart} while keeping all other existing parts intact.`
        : ` 重点针对 @${selectedPart} 进行优化，同时保持其余既有零件不变。`
      : "";
  const basePrompt =
    mode === "refine" && existingPartCount > 0
      ? isEn
        ? `Keep the current ${existingPartCount} existing scene part(s) and use the uploaded reference image${imageCount > 1 ? "s" : ""} to incrementally refine, detail, or add missing parts in ${engineName}. Use ${evalTool} with replace: false so existing parts are not wiped out.${targetHint}`
        : `请保留当前场景中已有的 ${existingPartCount} 个零件，参考上传的${imageCount > 1 ? `${imageCount} 张` : ""}图片对当前 ${engineName} 场景进行增量优化、细节完善或补充缺失零件。请务必使用 ${evalTool} 的 replace: false 模式，不要清空或丢失未涉及的既有零件。${targetHint}`
      : isEn
        ? `Carefully analyze the uploaded reference image${imageCount > 1 ? "s" : ""} and reconstruct the 3D scene/object structure, proportions, part hierarchy, and spatial relationships as a complete ${engineName} model. Use ${evalTool} with replace: true.`
        : `请参考上传的${imageCount > 1 ? `${imageCount} 张` : ""}图片进行三维场景建模，准确分析并还原其中的主体结构、比例尺寸、零件分层与相对位置关系，使用 ${evalTool}（replace: true）生成完整的 ${engineName} 模型。`;

  const detailBlock =
    detailLevel === "white_model"
      ? isEn
        ? `[Detail level]: White Model (Blockout / Clay). Use clean, simple primary geometric primitives to establish overall proportions, core silhouette, main named parts, and spatial layout. Apply a unified neutral white/light-gray matte look without intricate surface detailing, ornate textures, or multi-color styling, keeping geometry clean and watertight for later refinement.`
        : `【建模精度】：白模（Blockout / 素模）。请使用简洁的基础几何体快速搭建整体比例、核心轮廓、主要分件与空间布局；全部零件统一使用中性纯白/浅灰哑光素模外观（不要添加复杂配色、纹理贴图或过度细碎的装饰细节），保持结构清晰、严格水密，方便后续细化。`
      : "";

  const pickedOptions = IMAGE_SUBJECT_OPTIONS.filter((opt) =>
    selectedSubjects.includes(opt.id),
  );
  const subjectBlock =
    pickedOptions.length > 0
      ? isEn
        ? `[Reference subject focus]: ${pickedOptions.map((o) => o.labelEn).join(", ")}\nKey cues: ${pickedOptions.map((o) => o.promptEn).join(" ")}`
        : `【参考图主体类型】：${pickedOptions.map((o) => o.label).join("、")}\n建模要点：${pickedOptions.map((o) => o.promptZh).join(" ")}`
      : "";

  const fastHint = isEn
    ? `Call ${evalTool} directly on the first turn to build the geometry; do not stop at text-only planning.`
    : `请直接调用 ${evalTool} 执行建模，不要只停留在文字规划阶段。`;

  const trimmedNotes = extraNotes.trim();
  const notesBlock = trimmedNotes
    ? isEn
      ? `Additional requirements: ${trimmedNotes}`
      : `补充要求：${trimmedNotes}`
    : "";

  return [detailBlock, subjectBlock, basePrompt, fastHint, notesBlock].filter(Boolean).join("\n");
}

export function ImageModelingPanel({
  engine,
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
  modelQuota = null,
  modelingProgress = null,
  existingPartCount = 0,
  selectedPart = null,
  hasThreadMessages = false,
  lastRunOutcome = null,
  onGenerate,
  onStop,
  onOpenTextModeling,
  threads = [],
  activeThreadId = null,
  onNewThread,
  onSelectThread,
  onDeleteThread,
  onCollapse,
}: ImageModelingPanelProps) {
  const { isEn, t } = useI18n();
  const [images, setImages] = useState<ChatImage[]>([]);
  const [detailLevel, setDetailLevel] = useState<ImageDetailLevel>("full");
  const [selectedSubjects, setSelectedSubjects] = useState<ImageSubjectType[]>([]);
  const [notes, setNotes] = useState("");
  const [generationMode, setGenerationMode] = useState<"rebuild" | "refine">(() =>
    existingPartCount > 0 ? "refine" : "rebuild",
  );
  const [modeManuallySet, setModeManuallySet] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [previewImage, setPreviewImage] = useState<ChatImage | null>(null);
  const [submittedAt, setSubmittedAt] = useState<number | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [scrollbarVisible, setScrollbarVisible] = useState(false);
  const [thumbMetrics, setThumbMetrics] = useState({ top: 0, height: 0, scrollable: false });
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const historyRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const scrollbarHideTimerRef = useRef<number | null>(null);
  const wheelActiveRef = useRef(false);
  const dragCounterRef = useRef(0);

  const effectiveMode: "rebuild" | "refine" =
    existingPartCount === 0 ? "rebuild" : modeManuallySet ? generationMode : "refine";

  const activeRunOutcome =
    !loading &&
    submittedAt !== null &&
    lastRunOutcome &&
    lastRunOutcome.threadId === activeThreadId &&
    lastRunOutcome.ts >= submittedAt
      ? lastRunOutcome
      : null;

  const sortedThreads = useMemo(
    () => [...threads].sort((a, b) => b.updatedAt - a.updatedAt),
    [threads],
  );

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

  useEffect(() => {
    if (existingPartCount === 0) {
      setModeManuallySet(false);
      setGenerationMode("rebuild");
    }
  }, [existingPartCount]);

  useEffect(() => {
    if (!previewImage) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPreviewImage(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [previewImage]);

  const updateThumbMetrics = useCallback(() => {
    const el = contentRef.current;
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

  const hideScrollbarNow = useCallback(() => {
    if (scrollbarHideTimerRef.current !== null) {
      window.clearTimeout(scrollbarHideTimerRef.current);
      scrollbarHideTimerRef.current = null;
    }
    wheelActiveRef.current = false;
    setScrollbarVisible(false);
  }, []);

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

  const handleContentWheel = useCallback(() => {
    const el = contentRef.current;
    if (!el || el.scrollHeight <= el.clientHeight + 1) return;
    updateThumbMetrics();
    wheelActiveRef.current = true;
    setScrollbarVisible(true);
    scheduleScrollbarHide();
  }, [updateThumbMetrics, scheduleScrollbarHide]);

  const handleContentScroll = useCallback(() => {
    updateThumbMetrics();
    if (wheelActiveRef.current) {
      scheduleScrollbarHide();
    }
  }, [updateThumbMetrics, scheduleScrollbarHide]);

  useEffect(() => {
    updateThumbMetrics();
  }, [
    images.length,
    existingPartCount,
    loading,
    modelingProgress,
    activeRunOutcome,
    updateThumbMetrics,
  ]);

  useEffect(() => {
    const el = contentRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => updateThumbMetrics());
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (scrollbarHideTimerRef.current !== null) {
        window.clearTimeout(scrollbarHideTimerRef.current);
      }
    };
  }, [updateThumbMetrics]);

  const appendFiles = useCallback(
    async (rawFiles: File[]) => {
      if (rawFiles.length === 0) return;
      setUploadError(null);
      setSubmittedAt(null);

      const remaining = MAX_IMAGES - images.length;
      if (remaining <= 0) {
        setUploadError(
          t(
            `最多支持上传 ${MAX_IMAGES} 张参考图片，请先移除部分图片。`,
            `Up to ${MAX_IMAGES} reference images are supported. Remove one first.`,
          ),
        );
        return;
      }

      const slice = rawFiles.slice(0, remaining);
      setProcessing(true);
      try {
        const normalized: ChatImage[] = [];
        for (const file of slice) {
          normalized.push(await normalizeImageFile(file));
        }
        setImages((prev) => [...prev, ...normalized].slice(0, MAX_IMAGES));
        if (rawFiles.length > remaining) {
          setUploadError(
            t(
              `已达上限，仅添加前 ${remaining} 张图片。`,
              `Limit reached; added the first ${remaining} image(s).`,
            ),
          );
        }
      } catch (err) {
        setUploadError(
          err instanceof Error
            ? err.message
            : t("图片处理失败，请重试。", "Failed to process image. Please try again."),
        );
      } finally {
        setProcessing(false);
      }
    },
    [images.length, t],
  );

  const handlePaste = useCallback(
    (e: React.ClipboardEvent<HTMLDivElement>) => {
      const files = extractImageFiles(e.clipboardData);
      if (files.length > 0) {
        e.preventDefault();
        void appendFiles(files);
        return;
      }
      const htmlImg = extractHtmlDataImage(e.clipboardData);
      if (htmlImg) {
        e.preventDefault();
        void appendFiles([htmlImg]);
      }
    },
    [appendFiles],
  );

  const handleDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current += 1;
    if (e.dataTransfer.types.includes("Files")) {
      setIsDragging(true);
    }
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setIsDragging(false);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = 0;
    setIsDragging(false);
    const files = extractImageFiles(e.dataTransfer);
    if (files.length > 0) {
      void appendFiles(files);
      return;
    }
    const htmlImg = extractHtmlDataImage(e.dataTransfer);
    if (htmlImg) {
      void appendFiles([htmlImg]);
    }
  };

  const handleRemoveImage = (id: string) => {
    setImages((prev) => prev.filter((img) => img.id !== id));
    setUploadError(null);
  };

  const handleToggleSubject = (id: ImageSubjectType) => {
    setSelectedSubjects((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleClearAll = () => {
    setImages([]);
    setDetailLevel("full");
    setSelectedSubjects([]);
    setNotes("");
    setUploadError(null);
    setSubmittedAt(null);
    setModeManuallySet(false);
  };

  const handleGenerate = () => {
    if (images.length === 0 || loading || processing) return;
    setUploadError(null);
    setSubmittedAt(Date.now());
    const prompt = buildImageModelingPrompt(
      engine,
      images.length,
      notes,
      isEn,
      effectiveMode,
      existingPartCount,
      selectedPart,
      selectedSubjects,
      detailLevel,
    );
    onGenerate(prompt, images);
  };

  const canGenerate = images.length > 0 && !loading && !processing;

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
      {/* Header matching AgentPanel typography & spacing */}
      <div className="px-5 py-3 border-b border-[#E5E7EB] flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-[#111827] leading-tight">
            {engine === "bob"
              ? t("Bob 图片建模", "Bob Image Modeling")
              : t("Sculta 图片建模", "Sculta Image Modeling")}
          </h2>
          <p className="text-[11.5px] text-[#6B7280] mt-0.5 truncate">
            {t(
              "上传参考图片，一键自动分析并生成三维模型",
              "Upload reference images to reconstruct a 3D model in one click",
            )}
          </p>
        </div>

        <div ref={historyRef} className="relative flex items-center gap-1 shrink-0">
          {onNewThread && (
            <button
              type="button"
              disabled={loading}
              onClick={() => {
                onNewThread();
                handleClearAll();
                setHistoryOpen(false);
              }}
              className="flex items-center justify-center w-7 h-7 text-[#4B5563] hover:text-[#111827] hover:bg-[#F3F4F6] disabled:opacity-40 rounded-md transition-colors shrink-0"
              title={t("新建对话", "New chat")}
              aria-label={t("新建对话", "New chat")}
            >
              <QiAdd size={15} optical />
            </button>
          )}

          {onSelectThread && (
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
          )}

          <LanguageToggle />

          {(images.length > 0 ||
            notes.trim().length > 0 ||
            selectedSubjects.length > 0 ||
            detailLevel !== "full") && (
            <button
              type="button"
              disabled={loading}
              onClick={handleClearAll}
              className="flex items-center justify-center w-7 h-7 text-[#6B7280] hover:text-[#DC2626] hover:bg-[#FEF2F2] disabled:opacity-40 rounded-md transition-colors shrink-0"
              title={t("清空图片与内容", "Clear images & notes")}
              aria-label={t("清空图片与内容", "Clear images & notes")}
            >
              <QiDeleteTrash size={14} optical />
            </button>
          )}

          {onCollapse && (
            <button
              type="button"
              onClick={onCollapse}
              className="flex items-center justify-center w-7 h-7 text-[#6B7280] hover:text-[#111827] hover:bg-[#F3F4F6] rounded-md transition-colors shrink-0"
              title={t("折叠图片建模面板", "Collapse image modeling panel")}
              aria-label={t("折叠图片建模面板", "Collapse image modeling panel")}
            >
              <QiSidebarLeftClose size={15} optical />
            </button>
          )}

          {historyOpen && onSelectThread && (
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
                        {onDeleteThread && (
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
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Main scrollable content area with auto-hiding overlay scrollbar matching AgentPanel */}
      <div
        className="relative flex-1 min-h-0"
        onMouseLeave={hideScrollbarNow}
      >
        <div
          ref={contentRef}
          onWheel={handleContentWheel}
          onScroll={handleContentScroll}
          className="h-full overflow-y-auto chat-scrollbar-hidden px-5 py-4 space-y-4"
        >
        {/* Image Upload Section (Screenshot 2 layout, native studio colors) */}
        <section className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <label className="text-[13px] font-semibold text-[#111827]">
              {t("图片上传", "Image Upload")}
            </label>
            <span className="text-[11px] text-[#6B7280] tabular-nums">
              {images.length}/{MAX_IMAGES}
            </span>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              const files = Array.from(e.target.files || []);
              e.target.value = "";
              if (files.length > 0) void appendFiles(files);
            }}
          />

          <button
            type="button"
            disabled={processing || loading}
            onClick={() => fileInputRef.current?.click()}
            className={`group w-full min-h-[168px] px-4 py-6 rounded-xl border-[1.5px] border-dashed flex flex-col items-center justify-center gap-2.5 text-center transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${
              isDragging
                ? "border-[#0F766E] bg-[#F0FDFA]"
                : "border-[#0F766E]/45 hover:border-[#0F766E] bg-[#F8FAFB] hover:bg-[#F0FDFA]/50"
            }`}
            aria-label={t("拖拽或点击上传图片", "Drag & drop or click to upload image")}
          >
            {processing ? (
              <>
                <QiLoader size={24} optical className="text-[#0F766E] animate-spin" />
                <span className="text-[13px] font-medium text-[#374151]">
                  {t("正在处理图片...", "Processing image...")}
                </span>
              </>
            ) : (
              <>
                <div className="w-10 h-10 rounded-xl bg-[#0F766E]/10 group-hover:bg-[#0F766E]/15 flex items-center justify-center transition-colors">
                  <QiArrowUp size={20} optical className="text-[#0F766E]" />
                </div>
                <div className="space-y-1">
                  <p className="text-[13px] font-medium text-[#111827]">
                    {isDragging
                      ? t("松开即可添加参考图片", "Drop to add reference images")
                      : t("拖拽或点击上传图片", "Drag & drop or click to upload image")}
                  </p>
                  <p className="text-[11px] text-[#6B7280]">
                    {t(
                      "支持粘贴截图 · PNG / JPG / WebP / GIF（≤12MB）",
                      "Paste screenshots supported · PNG / JPG / WebP / GIF (≤12MB)",
                    )}
                  </p>
                </div>
              </>
            )}
          </button>

          {uploadError && (
            <div className="flex items-start gap-2 px-3 py-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-[11.5px] text-[#B91C1C]">
              <QiTriangleWarning size={14} optical className="shrink-0 mt-0.5" />
              <span>{uploadError}</span>
            </div>
          )}

          {/* Uploaded image thumbnails */}
          {images.length > 0 && (
            <div className="grid grid-cols-2 gap-2.5 pt-1">
              {images.map((img) => (
                <div
                  key={img.id}
                  className="group relative rounded-lg border border-[#DCE0E6] bg-[#FAFAFB] overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => setPreviewImage(img)}
                    className="block w-full aspect-[4/3] overflow-hidden bg-[#EEF0F3]"
                    title={t("点击放大预览", "Click to zoom")}
                  >
                    <img
                      src={img.previewUrl}
                      alt={img.name}
                      className="w-full h-full object-cover transition-transform duration-150 group-hover:scale-[1.03]"
                    />
                  </button>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => handleRemoveImage(img.id)}
                    className="absolute top-1.5 right-1.5 w-6 h-6 rounded-md bg-white/92 hover:bg-[#FEF2F2] text-[#4B5563] hover:text-[#DC2626] border border-[#DCE0E6] flex items-center justify-center shadow-xs transition-colors disabled:opacity-40"
                    title={t("移除此图片", "Remove image")}
                    aria-label={t("移除此图片", "Remove image")}
                  >
                    <QiDeleteClose size={12} optical />
                  </button>
                  <div className="px-2 py-1.5 flex items-center gap-1.5 border-t border-[#EEF0F3] bg-white">
                    <QiSquareImagePlus size={12} optical className="text-[#0F766E] shrink-0" />
                    <span className="text-[11px] text-[#374151] truncate" title={img.name}>
                      {img.name}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Detail level selector: White Model (Blockout) vs Full */}
        <section className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-[#374151]">
              {t("模型精度", "Detail level")}
            </span>
            <span className="text-[11px] font-normal text-[#9CA3AF]">
              {detailLevel === "white_model"
                ? t("简洁形体 · 中性素模", "Simple forms · clay look")
                : t("完整细节与材质", "Full detail & materials")}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#F3F4F6] border border-[#E5E7EB]">
            <button
              type="button"
              disabled={loading}
              aria-pressed={detailLevel === "white_model"}
              onClick={() => setDetailLevel("white_model")}
              className={`h-8 px-2.5 rounded-md text-[12px] font-medium transition-colors disabled:opacity-60 ${
                detailLevel === "white_model"
                  ? "bg-white text-[#0F766E] shadow-xs border border-[#DCE0E6]/80"
                  : "text-[#4B5563] hover:text-[#111827]"
              }`}
              title={t(
                "仅用简洁基础几何体搭建整体比例、轮廓与分件，采用中性纯白/浅灰素模外观",
                "Build clean primary geometry, proportions, and parts with a neutral clay look",
              )}
            >
              {t("白模", "White Model")}
            </button>
            <button
              type="button"
              disabled={loading}
              aria-pressed={detailLevel === "full"}
              onClick={() => setDetailLevel("full")}
              className={`h-8 px-2.5 rounded-md text-[12px] font-medium transition-colors disabled:opacity-60 ${
                detailLevel === "full"
                  ? "bg-white text-[#0F766E] shadow-xs border border-[#DCE0E6]/80"
                  : "text-[#4B5563] hover:text-[#111827]"
              }`}
              title={t(
                "按参考图还原完整结构细节、层次与材质区分",
                "Reconstruct full structural details, hierarchy, and materials",
              )}
            >
              {t("完整", "Full")}
            </button>
          </div>
        </section>

        {/* Reference subject type checkboxes */}
        <section className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-[#374151]">
              {t("参考图主体类型（可多选）", "Subject focus (multi-select)")}
            </span>
            <span className="text-[11px] font-normal text-[#9CA3AF] tabular-nums">
              {selectedSubjects.length > 0
                ? t(
                    `已选 ${selectedSubjects.length} 项，将写入提示词`,
                    `${selectedSubjects.length} selected · included in prompt`,
                  )
                : t("勾选后精准引导 AI", "Guides AI more accurately")}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {IMAGE_SUBJECT_OPTIONS.map((opt) => {
              const checked = selectedSubjects.includes(opt.id);
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="checkbox"
                  aria-checked={checked}
                  disabled={loading}
                  onClick={() => handleToggleSubject(opt.id)}
                  className={`flex items-center gap-1.5 h-8 px-2 rounded-lg border text-left transition-all duration-150 disabled:opacity-60 disabled:cursor-not-allowed min-w-0 ${
                    checked
                      ? "border-[#0F766E] bg-[#F0FDFA] text-[#0F766E]"
                      : "border-[#DCE0E6] bg-[#FAFAFB] text-[#374151] hover:border-[#94A3B8] hover:bg-white"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`w-3.5 h-3.5 rounded-[4px] border flex items-center justify-center shrink-0 transition-colors ${
                      checked
                        ? "border-[#0F766E] bg-[#0F766E] text-white"
                        : "border-[#CBD2D9] bg-white"
                    }`}
                  >
                    {checked && <QiCharCheck size={10} optical />}
                  </span>
                  <span className="text-[11.5px] font-medium truncate">
                    {isEn ? opt.labelEn : opt.label}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Optional supplemental prompt notes */}
        <section className="space-y-1.5">
          <label
            htmlFor="image-modeling-notes"
            className="text-[12px] font-medium text-[#374151] flex items-center justify-between"
          >
            <span>{t("补充说明（可选）", "Additional notes (optional)")}</span>
            <span className="text-[11px] font-normal text-[#9CA3AF]">
              {t("留空将自动按图建模", "Auto-reconstructs if empty")}
            </span>
          </label>
          <textarea
            id="image-modeling-notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            disabled={loading}
            rows={3}
            placeholder={t(
              "例如：总体尺寸约 120mm，保留镂空细节，底座加厚...",
              "e.g. Overall width ~120mm, preserve cutouts, thicken base...",
            )}
            className="w-full px-3 py-2 text-[12.5px] leading-relaxed text-[#111827] placeholder:text-[#9CA3AF] bg-[#FAFAFB] focus:bg-white border border-[#DCE0E6] focus:border-[#0F766E] rounded-lg outline-none resize-none transition-colors disabled:opacity-60"
          />
        </section>

        {/* Mode toggle when the current scene already has parts */}
        {existingPartCount > 0 && (
          <section className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-medium text-[#374151]">
                {t("应用方式", "Apply mode")}
              </span>
              <span className="text-[11px] text-[#6B7280] tabular-nums">
                {selectedPart
                  ? t(`已选中 @${selectedPart}`, `Selected @${selectedPart}`)
                  : t(`当前已有 ${existingPartCount} 个零件`, `${existingPartCount} part(s) in scene`)}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#F3F4F6] border border-[#E5E7EB]">
              <button
                type="button"
                disabled={loading}
                onClick={() => {
                  setGenerationMode("refine");
                  setModeManuallySet(true);
                }}
                className={`h-8 px-2.5 rounded-md text-[12px] font-medium transition-colors disabled:opacity-60 ${
                  effectiveMode === "refine"
                    ? "bg-white text-[#0F766E] shadow-xs border border-[#DCE0E6]/80"
                    : "text-[#4B5563] hover:text-[#111827]"
                }`}
              >
                {t("优化当前场景", "Refine scene")}
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => {
                  setGenerationMode("rebuild");
                  setModeManuallySet(true);
                }}
                className={`h-8 px-2.5 rounded-md text-[12px] font-medium transition-colors disabled:opacity-60 ${
                  effectiveMode === "rebuild"
                    ? "bg-white text-[#111827] shadow-xs border border-[#DCE0E6]/80"
                    : "text-[#4B5563] hover:text-[#111827]"
                }`}
              >
                {t("重建整场", "Rebuild all")}
              </button>
            </div>
          </section>
        )}

        {/* Live progress bar or accurate outcome hint */}
        {loading && modelingProgress && (
          <div className="pt-1">
            <ModelingProgressBar progress={modelingProgress} />
          </div>
        )}

        {activeRunOutcome && activeRunOutcome.ok && (
          <div className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg border border-[#99F6E4] bg-[#F0FDFA] text-[12px] text-[#0F766E]">
            <span className="flex items-center gap-1.5 min-w-0">
              <QiCircleCheck size={15} optical className="shrink-0" />
              <span className="truncate font-medium">
                {typeof activeRunOutcome.partCount === "number" && activeRunOutcome.partCount > 0
                  ? t(
                      `已生成/更新 ${activeRunOutcome.partCount} 个零件`,
                      `Updated ${activeRunOutcome.partCount} part(s)`,
                    )
                  : t("模型生成任务已完成", "Model generation completed")}
              </span>
            </span>
            {onOpenTextModeling && (
              <button
                type="button"
                onClick={onOpenTextModeling}
                className="text-[11.5px] font-semibold underline underline-offset-2 hover:text-[#0D655E] whitespace-nowrap shrink-0"
              >
                {t("继续文本优化", "Refine in Text")}
              </button>
            )}
          </div>
        )}

        {activeRunOutcome && !activeRunOutcome.ok && activeRunOutcome.aborted && (
          <div className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] text-[12px] text-[#B45309]">
            <span className="flex items-center gap-1.5 min-w-0">
              <QiTriangleWarning size={15} optical className="shrink-0" />
              <span className="truncate font-medium">
                {t("生成已中断，已保留当前几何", "Generation stopped; geometry kept")}
              </span>
            </span>
            {onOpenTextModeling && (
              <button
                type="button"
                onClick={onOpenTextModeling}
                className="text-[11.5px] font-semibold underline underline-offset-2 hover:text-[#92400E] whitespace-nowrap shrink-0"
              >
                {t("在文本建模中查看", "View in Text")}
              </button>
            )}
          </div>
        )}

        {activeRunOutcome && !activeRunOutcome.ok && !activeRunOutcome.aborted && (
          <div className="px-3 py-2.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-[12px] text-[#B91C1C] space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 min-w-0 font-medium">
                <QiTriangleWarning size={15} optical className="shrink-0" />
                <span className="truncate">
                  {t("模型生成失败", "Model generation failed")}
                </span>
              </span>
              {onOpenTextModeling && (
                <button
                  type="button"
                  onClick={onOpenTextModeling}
                  className="text-[11.5px] font-semibold underline underline-offset-2 hover:text-[#991B1B] whitespace-nowrap shrink-0"
                >
                  {t("前往文本建模查看", "View in Text")}
                </button>
              )}
            </div>
            {activeRunOutcome.error && (
              <p className="text-[11px] leading-relaxed text-[#991B1B]/90 line-clamp-2 break-words">
                {activeRunOutcome.error}
              </p>
            )}
          </div>
        )}

        {/* Always-available continuation link when a scene or conversation already exists */}
        {!activeRunOutcome && !loading && (existingPartCount > 0 || hasThreadMessages) && onOpenTextModeling && (
          <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-[#E5E7EB] bg-[#FAFAFB] text-[11.5px] text-[#4B5563]">
            <span className="truncate">
              {existingPartCount > 0
                ? t(
                    `当前场景已有 ${existingPartCount} 个零件，可随时切到文本精细优化`,
                    `${existingPartCount} part(s) ready — switch to Text for fine edits`,
                  )
                : t(
                    "当前对话已保留上下文，可切回文本继续对话",
                    "Conversation context active — return to Text anytime",
                  )}
            </span>
            <button
              type="button"
              onClick={onOpenTextModeling}
              className="font-semibold text-[#0F766E] hover:text-[#0D655E] whitespace-nowrap shrink-0"
            >
              {t("文本优化", "Text mode")}
            </button>
          </div>
        )}
        </div>

        {/* Auto-hiding overlay scrollbar thumb (visible only while scrolling, hides on mouse leave) */}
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
      </div>

      {/* Bottom sticky action footer with model selector + 生成模型 CTA */}
      <div className="px-5 py-3.5 border-t border-[#E5E7EB] bg-white space-y-2.5 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11.5px] text-[#6B7280] shrink-0">
            {t("识别与建模模型", "Vision model")}
          </span>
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
        </div>

        <div className="flex items-center gap-2">
          {loading && onStop ? (
            <button
              type="button"
              onClick={onStop}
              className="w-full h-10 px-4 rounded-xl bg-[#111827] hover:bg-[#1F2937] text-white text-[13.5px] font-semibold flex items-center justify-center gap-2 transition-colors shadow-xs"
            >
              <QiStop size={15} optical />
              <span>{t("停止生成", "Stop")}</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={!canGenerate}
              onClick={handleGenerate}
              className="w-full h-10 px-4 rounded-xl bg-[#0F766E] hover:bg-[#0D655E] disabled:bg-[#94A3B8]/55 disabled:text-white/90 disabled:cursor-not-allowed text-white text-[13.5px] font-semibold flex items-center justify-center gap-2 transition-colors shadow-xs"
            >
              {loading ? (
                <>
                  <QiLoader size={15} optical className="animate-spin" />
                  <span>{t("生成模型中...", "Generating...")}</span>
                </>
              ) : effectiveMode === "refine" && existingPartCount > 0 ? (
                <span>{t("基于图片优化模型", "Refine Model")}</span>
              ) : (
                <span>{t("生成模型", "Generate Model")}</span>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Fullscreen image preview modal */}
      {previewImage &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t("图片预览", "Image preview")}
            onClick={() => setPreviewImage(null)}
            className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-[2px] flex items-center justify-center p-6"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="relative max-w-4xl max-h-[88vh] bg-white rounded-xl overflow-hidden shadow-2xl border border-[#DCE0E6]"
            >
              <img
                src={previewImage.previewUrl}
                alt={previewImage.name}
                className="max-w-full max-h-[82vh] object-contain block"
              />
              <button
                type="button"
                onClick={() => setPreviewImage(null)}
                className="absolute top-3 right-3 w-8 h-8 rounded-lg bg-white/95 hover:bg-white text-[#111827] border border-[#DCE0E6] flex items-center justify-center shadow-sm transition-colors"
                title={t("关闭预览", "Close preview")}
                aria-label={t("关闭预览", "Close preview")}
              >
                <QiDeleteClose size={16} optical />
              </button>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
