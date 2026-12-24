import { useEffect, useMemo, useState } from "react";
import {
  QiAdd,
  QiArchive,
  QiBox,
  QiCharCheck,
  QiClock,
  QiDeleteClose,
  QiDeleteTrash,
  QiDrag,
  QiFloppyDisk,
  QiGrid,
  QiListUnordered,
  QiLoader,
  QiPencilSimpleLine,
  QiSidebarRightClose,
  QiSidebarRightOpen,
} from "qingicon-react";
import { formatThreadTime } from "./AgentPanel";
import { useI18n } from "../lib/i18n";
import {
  formatModelingDuration,
  loadLibraryLayout,
  saveLibraryLayout,
  type ModelLibraryLayout,
  type ModelProject,
} from "../lib/modelLibrary";
import type { ModelingEngine } from "../types";

interface ModelLibraryPanelProps {
  open: boolean;
  onToggleOpen: (open: boolean) => void;
  projects: ModelProject[];
  activeProjectId: string | null;
  activeEngine: ModelingEngine;
  canSaveCurrent: boolean;
  savingBusy?: boolean;
  loadingProjectId?: string | null;
  onSaveCurrent: () => void;
  onOpenProject: (project: ModelProject) => void;
  onRenameProject: (projectId: string, nextTitle: string) => void;
  onDeleteProject: (projectId: string) => void;
  onReorderProjects?: (sourceId: string, targetId: string) => void;
  onRefreshThumbnail?: (projectId: string) => void;
}

export function ModelLibraryPanel({
  open,
  onToggleOpen,
  projects,
  activeProjectId,
  activeEngine,
  canSaveCurrent,
  savingBusy = false,
  loadingProjectId = null,
  onSaveCurrent,
  onOpenProject,
  onRenameProject,
  onDeleteProject,
  onReorderProjects,
  onRefreshThumbnail,
}: ModelLibraryPanelProps) {
  const { isEn, t } = useI18n();
  const [filterEngine, setFilterEngine] = useState<"all" | ModelingEngine>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [layout, setLayout] = useState<ModelLibraryLayout>(() => loadLibraryLayout());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  useEffect(() => {
    saveLibraryLayout(layout);
  }, [layout]);

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    // Preserve exact user-defined card order for drag-and-drop reordering
    return projects.filter((p) => {
      if (filterEngine !== "all" && p.engine !== filterEngine) return false;
      if (q && !p.title.toLowerCase().includes(q) && !p.code.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [projects, filterEngine, searchQuery]);

  const handleCardDragStart = (e: React.DragEvent<HTMLDivElement>, projectId: string) => {
    if (!onReorderProjects || editingId || loadingProjectId) {
      e.preventDefault();
      return;
    }
    setDraggedId(projectId);
    setDragOverId(null);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", projectId);
  };

  const handleCardDragOver = (e: React.DragEvent<HTMLDivElement>, targetId: string) => {
    if (!onReorderProjects) return;
    const activeDrag = draggedId || e.dataTransfer.getData("text/plain");
    if (!activeDrag || activeDrag === targetId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (dragOverId !== targetId) {
      setDragOverId(targetId);
    }
  };

  const handleCardDragLeave = (targetId: string) => {
    if (dragOverId === targetId) {
      setDragOverId(null);
    }
  };

  const handleCardDrop = (e: React.DragEvent<HTMLDivElement>, targetId: string) => {
    if (!onReorderProjects) return;
    e.preventDefault();
    const sourceId = draggedId || e.dataTransfer.getData("text/plain");
    setDraggedId(null);
    setDragOverId(null);
    if (sourceId && sourceId !== targetId) {
      onReorderProjects(sourceId, targetId);
    }
  };

  const handleCardDragEnd = () => {
    setDraggedId(null);
    setDragOverId(null);
  };

  const startRename = (proj: ModelProject) => {
    setEditingId(proj.id);
    setEditingTitle(proj.title);
  };

  const commitRename = () => {
    if (!editingId) return;
    const trimmed = editingTitle.trim();
    if (trimmed) {
      onRenameProject(editingId, trimmed.slice(0, 48));
    }
    setEditingId(null);
    setEditingTitle("");
  };

  const renderActionButtons = (proj: ModelProject, isActive: boolean, compact?: boolean) => (
    <div
      className={`flex items-center gap-0.5 shrink-0 ${
        compact
          ? "bg-white/92 backdrop-blur-xs border border-[#DCE0E6]/80 rounded-md px-0.5 py-0.5 shadow-2xs"
          : ""
      }`}
    >
      {isActive && proj.engine === activeEngine && onRefreshThumbnail && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onRefreshThumbnail(proj.id);
          }}
          className="w-5 h-5 flex items-center justify-center rounded text-[#6B7280] hover:text-[#0F766E] hover:bg-[#F0FDFA] transition-colors"
          title={t("用当前视角更新缩略图", "Refresh thumbnail from view")}
          aria-label={t("更新缩略图", "Refresh thumbnail")}
        >
          <QiFloppyDisk size={11} optical />
        </button>
      )}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          startRename(proj);
        }}
        className="w-5 h-5 flex items-center justify-center rounded text-[#6B7280] hover:text-[#111827] hover:bg-[#F3F4F6] transition-colors"
        title={t("重命名工程", "Rename project")}
        aria-label={t("重命名工程", "Rename project")}
      >
        <QiPencilSimpleLine size={11} optical />
      </button>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onDeleteProject(proj.id);
        }}
        className="w-5 h-5 flex items-center justify-center rounded text-[#6B7280] hover:text-[#DC2626] hover:bg-[#FEF2F2] transition-colors"
        title={t("删除工程", "Delete project")}
        aria-label={t("删除工程", "Delete project")}
      >
        <QiDeleteTrash size={11} optical />
      </button>
    </div>
  );

  if (!open) {
    return (
      <aside
        className="relative z-20 shrink-0 w-10 h-full border-l border-[#DCE0E6] bg-white flex flex-col items-center"
        aria-label={t("模型库折叠栏", "Model library rail")}
      >
        <button
          type="button"
          onClick={() => onToggleOpen(true)}
          className="w-full h-full flex flex-col items-center justify-start gap-2.5 py-3.5 text-[#4B5563] hover:text-[#0F766E] hover:bg-[#F0FDFA]/60 transition-colors"
          title={t("展开模型库", "Expand Model Library")}
          aria-label={t("展开模型库", "Expand Model Library")}
        >
          <QiSidebarRightOpen size={16} optical className="shrink-0" />
          {projects.length > 0 && (
            <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#F0FDFA] text-[#0F766E] border border-[#99F6E4]/80 text-[10px] font-semibold flex items-center justify-center tabular-nums leading-none">
              {projects.length > 99 ? "99+" : projects.length}
            </span>
          )}
          <span className="text-xs font-medium tracking-wide whitespace-nowrap [writing-mode:vertical-rl]">
            {t("模型库", "Library")}
          </span>
        </button>
      </aside>
    );
  }

  return (
    <aside
      className="relative lg:static max-lg:fixed max-lg:right-0 max-lg:top-14 max-lg:bottom-0 max-lg:shadow-2xl z-30 shrink-0 w-[304px] h-full border-l border-[#DCE0E6] bg-white flex flex-col"
      aria-label={t("模型库面板", "Model library panel")}
    >
      {/* Header: Collapse button mirrors left panel on the viewport-facing (outer) edge */}
      <div className="px-3 py-3 border-b border-[#E5E7EB] flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0 flex items-center gap-2">
          <button
            type="button"
            onClick={() => onToggleOpen(false)}
            className="flex items-center justify-center w-7 h-7 text-[#6B7280] hover:text-[#111827] hover:bg-[#F3F4F6] rounded-md transition-colors shrink-0"
            title={t("折叠模型库面板", "Collapse Model Library")}
            aria-label={t("折叠模型库面板", "Collapse Model Library")}
          >
            <QiSidebarRightClose size={15} optical />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <QiArchive size={14} optical className="text-[#0F766E] shrink-0" />
              <h2 className="text-sm font-semibold text-[#111827] leading-tight truncate">
                {t("模型库", "Model Library")}
              </h2>
            </div>
            <p className="text-[11px] text-[#6B7280] leading-tight mt-0.5 tabular-nums truncate">
              {t(
                `${projects.length} 个工程${projects.length > 1 ? " · 可拖拽排序" : ""}`,
                `${projects.length} project${projects.length === 1 ? "" : "s"}${projects.length > 1 ? " · Drag to sort" : ""}`,
              )}
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={!canSaveCurrent || savingBusy}
          onClick={onSaveCurrent}
          className="flex items-center gap-1 px-2 h-7 text-[11.5px] font-medium text-[#0F766E] bg-[#F0FDFA] hover:bg-[#CCFBF1]/70 disabled:opacity-40 disabled:cursor-not-allowed border border-[#99F6E4]/80 rounded-md transition-colors whitespace-nowrap shrink-0"
          title={t("将当前场景保存为模型库工程", "Save current scene as a library project")}
          aria-label={t("保存当前模型", "Save current model")}
        >
          <QiFloppyDisk size={13} optical className="shrink-0" />
          <span>{t("保存", "Save")}</span>
        </button>
      </div>

      {/* Filter, layout switcher & search controls */}
      <div className="px-3 py-2.5 border-b border-[#EEF0F3] bg-[#FAFAFB] space-y-2 shrink-0">
        <div className="flex items-center gap-1.5">
          <div className="flex-1 min-w-0 grid grid-cols-3 gap-0.5 p-0.5 rounded-lg bg-[#EEF0F3]">
            {(
              [
                { id: "all", label: t("全部", "All") },
                { id: "sculta", label: "Sculta" },
                { id: "bob", label: "Bob" },
              ] as const
            ).map((opt) => {
              const active = filterEngine === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setFilterEngine(opt.id)}
                  className={`h-6 rounded-md text-[11px] font-medium transition-colors ${
                    active
                      ? "bg-white text-[#111827] shadow-2xs"
                      : "text-[#6B7280] hover:text-[#111827]"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div
            className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[#EEF0F3] shrink-0"
            role="group"
            aria-label={t("排版方式", "Layout mode")}
          >
            <button
              type="button"
              onClick={() => setLayout("grid")}
              aria-pressed={layout === "grid"}
              title={t("双列视图", "Two-column grid")}
              aria-label={t("双列视图", "Two-column grid")}
              className={`w-6 h-6 rounded-md flex items-center justify-center transition-colors ${
                layout === "grid"
                  ? "bg-white text-[#0F766E] shadow-2xs"
                  : "text-[#6B7280] hover:text-[#111827]"
              }`}
            >
              <QiGrid size={13} optical />
            </button>
            <button
              type="button"
              onClick={() => setLayout("list")}
              aria-pressed={layout === "list"}
              title={t("单列紧凑视图", "Compact single column")}
              aria-label={t("单列紧凑视图", "Compact single column")}
              className={`w-6 h-6 rounded-md flex items-center justify-center transition-colors ${
                layout === "list"
                  ? "bg-white text-[#0F766E] shadow-2xs"
                  : "text-[#6B7280] hover:text-[#111827]"
              }`}
            >
              <QiListUnordered size={13} optical />
            </button>
          </div>
        </div>

        {projects.length >= 4 && (
          <div className="relative">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t("搜索工程名称...", "Search projects...")}
              className="w-full h-7 px-2.5 pr-6 rounded-md border border-[#E5E7EB] bg-white focus:border-[#0F766E] outline-none text-[11.5px] text-[#111827] placeholder:text-[#9CA3AF] transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[#9CA3AF] hover:text-[#4B5563]"
                aria-label={t("清空搜索", "Clear search")}
              >
                <QiDeleteClose size={12} optical />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Project list */}
      <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2.5">
        {filteredProjects.length === 0 ? (
          <div className="h-full min-h-[220px] flex flex-col items-center justify-center text-center px-3">
            <div className="w-11 h-11 rounded-xl bg-[#F3F4F6] flex items-center justify-center mb-3 text-[#9CA3AF]">
              <QiBox size={22} optical />
            </div>
            <p className="text-[12.5px] font-medium text-[#374151] mb-1">
              {projects.length === 0
                ? t("暂无已保存的模型工程", "No saved projects yet")
                : t("未找到匹配的工程", "No matching projects")}
            </p>
            <p className="text-[11px] text-[#6B7280] leading-relaxed mb-3">
              {projects.length === 0
                ? t(
                    "通过文本/图片建模生成模型后会自动记录缩略图，也可点击上方保存当前场景。",
                    "Generated models are recorded automatically with thumbnails, or click Save above.",
                  )
                : t("尝试切换筛选条件或清空搜索关键词。", "Try another filter or clear search.")}
            </p>
            {projects.length === 0 && canSaveCurrent && (
              <button
                type="button"
                onClick={onSaveCurrent}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#0F766E] hover:bg-[#0D655E] text-white text-xs font-medium transition-colors"
              >
                <QiAdd size={13} optical />
                <span>{t("保存当前场景", "Save current scene")}</span>
              </button>
            )}
          </div>
        ) : layout === "grid" ? (
          /* Two-column Grid Layout (default) */
          <div className="grid grid-cols-2 gap-2">
            {filteredProjects.map((proj) => {
              const isActive = proj.id === activeProjectId;
              const isLoading = proj.id === loadingProjectId;
              const isEditing = editingId === proj.id;
              const isDragging = draggedId === proj.id;
              const isDragOver = dragOverId === proj.id && draggedId !== proj.id;
              const durationLabel = formatModelingDuration(proj.modelingDurationMs);
              const canDrag = Boolean(onReorderProjects) && !isEditing && !isLoading;
              return (
                <div
                  key={proj.id}
                  draggable={canDrag}
                  onDragStart={(e) => handleCardDragStart(e, proj.id)}
                  onDragOver={(e) => handleCardDragOver(e, proj.id)}
                  onDragLeave={() => handleCardDragLeave(proj.id)}
                  onDrop={(e) => handleCardDrop(e, proj.id)}
                  onDragEnd={handleCardDragEnd}
                  className={`group rounded-lg border overflow-hidden transition-all duration-150 flex flex-col ${
                    canDrag ? "cursor-grab active:cursor-grabbing" : ""
                  } ${
                    isDragging
                      ? "opacity-45 scale-[0.97] border-dashed border-[#0F766E] bg-[#F0FDFA]/30"
                      : isDragOver
                        ? "border-[#0F766E] bg-[#F0FDFA]/60 ring-2 ring-[#0F766E]/60 shadow-sm scale-[1.01]"
                        : isActive
                          ? "border-[#0F766E] bg-[#F0FDFA]/40 ring-1 ring-[#99F6E4]"
                          : "border-[#DCE0E6] bg-white hover:border-[#94A3B8] hover:shadow-xs"
                  }`}
                >
                  <div className="relative w-full aspect-[4/3] bg-[#EEF1F5] overflow-hidden">
                    <button
                      type="button"
                      disabled={isLoading}
                      onClick={() => onOpenProject(proj)}
                      className="block w-full h-full text-left focus:outline-none"
                      title={t(
                        `打开工程「${proj.title}」（可按住拖拽调整顺序）`,
                        `Open "${proj.title}" (drag card to reorder)`,
                      )}
                    >
                      {proj.thumbnail ? (
                        <img
                          src={proj.thumbnail}
                          alt={proj.title}
                          draggable={false}
                          className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.04]"
                        />
                      ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center gap-0.5 text-[#94A3B8] bg-gradient-to-br from-[#F4F6F9] to-[#E8ECF2]">
                          <QiBox size={18} optical />
                          <span className="text-[9px] font-mono">
                            {proj.engine === "bob" ? "BOB" : "SCULTA"}
                          </span>
                        </div>
                      )}
                    </button>

                    {/* Engine badge */}
                    <span
                      className={`pointer-events-none absolute top-1 left-1 px-1 py-0.5 rounded text-[9px] leading-none font-semibold tracking-tight backdrop-blur-xs border ${
                        proj.engine === "bob"
                          ? "bg-white/90 text-[#374151] border-[#DCE0E6]"
                          : "bg-[#0F766E]/90 text-white border-[#0F766E]"
                      }`}
                    >
                      {proj.engine === "bob" ? "Bob" : "Sculta"}
                    </span>

                    {/* Drag handle hint on hover (or active checkmark) */}
                    {isActive ? (
                      <span className="pointer-events-none absolute top-1 right-1 w-4 h-4 rounded-full bg-[#0F766E] text-white flex items-center justify-center shadow-xs">
                        <QiCharCheck size={10} optical />
                      </span>
                    ) : canDrag ? (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute top-1 right-1 w-4 h-4 rounded bg-white/88 text-[#6B7280] border border-[#DCE0E6]/80 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                      >
                        <QiDrag size={10} optical />
                      </span>
                    ) : null}

                    {/* Modeling duration badge */}
                    {durationLabel && (
                      <span
                        className="pointer-events-none absolute left-1 bottom-1 inline-flex items-center gap-0.5 px-1 py-0.5 rounded bg-black/62 backdrop-blur-xs text-white text-[9px] leading-none font-mono tabular-nums group-hover:opacity-0 transition-opacity"
                        title={t(`建模耗时 ${durationLabel}`, `Modeling time: ${durationLabel}`)}
                      >
                        <QiClock size={9} optical className="shrink-0" />
                        <span>{durationLabel}</span>
                      </span>
                    )}

                    {/* Quick actions overlay on hover */}
                    {!isLoading && !isEditing && (
                      <div className="absolute right-1 bottom-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                        {renderActionButtons(proj, isActive, true)}
                      </div>
                    )}

                    {isLoading && (
                      <div className="absolute inset-0 bg-white/70 backdrop-blur-[1px] flex items-center justify-center">
                        <QiLoader size={16} optical className="animate-spin text-[#0F766E]" />
                      </div>
                    )}
                  </div>

                  <div className="px-2 py-1.5 space-y-0.5 min-w-0">
                    {isEditing ? (
                      <input
                        type="text"
                        autoFocus
                        value={editingTitle}
                        onChange={(e) => setEditingTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") commitRename();
                          if (e.key === "Escape") {
                            setEditingId(null);
                            setEditingTitle("");
                          }
                        }}
                        onBlur={commitRename}
                        className="w-full h-5 px-1 rounded border border-[#0F766E] bg-white text-[11px] font-medium text-[#111827] outline-none"
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={() => onOpenProject(proj)}
                        className={`block w-full text-[11px] font-semibold truncate text-left ${
                          isActive ? "text-[#0F766E]" : "text-[#111827] hover:text-[#0F766E]"
                        }`}
                        title={proj.title}
                      >
                        {proj.title}
                      </button>
                    )}

                    <div className="flex items-center justify-between gap-1 text-[9.5px] text-[#6B7280] tabular-nums">
                      <span className="truncate">
                        {t(`${proj.partCount}件`, `${proj.partCount}p`)}
                        {proj.faces > 0 ? ` · ${proj.faces.toLocaleString()}` : ""}
                      </span>
                      <span className="shrink-0">
                        {formatThreadTime(proj.updatedAt, isEn)}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          /* Compact Single-column List Layout */
          <div className="space-y-1.5">
            {filteredProjects.map((proj) => {
              const isActive = proj.id === activeProjectId;
              const isLoading = proj.id === loadingProjectId;
              const isEditing = editingId === proj.id;
              const isDragging = draggedId === proj.id;
              const isDragOver = dragOverId === proj.id && draggedId !== proj.id;
              const durationLabel = formatModelingDuration(proj.modelingDurationMs);
              const canDrag = Boolean(onReorderProjects) && !isEditing && !isLoading;
              return (
                <div
                  key={proj.id}
                  draggable={canDrag}
                  onDragStart={(e) => handleCardDragStart(e, proj.id)}
                  onDragOver={(e) => handleCardDragOver(e, proj.id)}
                  onDragLeave={() => handleCardDragLeave(proj.id)}
                  onDrop={(e) => handleCardDrop(e, proj.id)}
                  onDragEnd={handleCardDragEnd}
                  className={`group flex items-center gap-2 p-1.5 rounded-lg border transition-all duration-150 ${
                    canDrag ? "cursor-grab active:cursor-grabbing" : ""
                  } ${
                    isDragging
                      ? "opacity-45 scale-[0.98] border-dashed border-[#0F766E] bg-[#F0FDFA]/30"
                      : isDragOver
                        ? "border-[#0F766E] bg-[#F0FDFA]/60 ring-2 ring-[#0F766E]/60 shadow-sm"
                        : isActive
                          ? "border-[#0F766E] bg-[#F0FDFA]/45 ring-1 ring-[#99F6E4]"
                          : "border-[#DCE0E6] bg-white hover:border-[#94A3B8] hover:shadow-2xs"
                  }`}
                >
                  {canDrag && (
                    <span
                      aria-hidden="true"
                      className="text-[#9CA3AF] group-hover:text-[#0F766E] transition-colors shrink-0 -ml-0.5"
                      title={t("按住拖拽调整顺序", "Drag to reorder")}
                    >
                      <QiDrag size={12} optical />
                    </span>
                  )}

                  <button
                    type="button"
                    disabled={isLoading}
                    onClick={() => onOpenProject(proj)}
                    className="relative w-[72px] h-[48px] shrink-0 rounded-md overflow-hidden bg-[#EEF1F5] focus:outline-none"
                    title={t(
                      `打开工程「${proj.title}」（可按住拖拽调整顺序）`,
                      `Open "${proj.title}" (drag card to reorder)`,
                    )}
                  >
                    {proj.thumbnail ? (
                      <img
                        src={proj.thumbnail}
                        alt={proj.title}
                        draggable={false}
                        className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.04]"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-[#94A3B8] bg-gradient-to-br from-[#F4F6F9] to-[#E8ECF2]">
                        <QiBox size={16} optical />
                      </div>
                    )}

                    {isActive && (
                      <span className="absolute top-0.5 right-0.5 w-3.5 h-3.5 rounded-full bg-[#0F766E] text-white flex items-center justify-center shadow-xs">
                        <QiCharCheck size={9} optical />
                      </span>
                    )}

                    {isLoading && (
                      <div className="absolute inset-0 bg-white/70 backdrop-blur-[1px] flex items-center justify-center">
                        <QiLoader size={14} optical className="animate-spin text-[#0F766E]" />
                      </div>
                    )}
                  </button>

                  <div className="flex-1 min-w-0 flex flex-col justify-between gap-1">
                    {isEditing ? (
                      <input
                        type="text"
                        autoFocus
                        value={editingTitle}
                        onChange={(e) => setEditingTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") commitRename();
                          if (e.key === "Escape") {
                            setEditingId(null);
                            setEditingTitle("");
                          }
                        }}
                        onBlur={commitRename}
                        className="w-full h-5 px-1.5 rounded border border-[#0F766E] bg-white text-[11.5px] font-medium text-[#111827] outline-none"
                      />
                    ) : (
                      <div className="flex items-center justify-between gap-1">
                        <button
                          type="button"
                          onClick={() => onOpenProject(proj)}
                          className={`text-[12px] font-semibold truncate text-left min-w-0 flex-1 ${
                            isActive ? "text-[#0F766E]" : "text-[#111827] hover:text-[#0F766E]"
                          }`}
                          title={proj.title}
                        >
                          {proj.title}
                        </button>
                        <div className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0">
                          {renderActionButtons(proj, isActive)}
                        </div>
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-1.5 text-[10px] text-[#6B7280] tabular-nums">
                      <div className="flex items-center gap-1 min-w-0">
                        <span
                          className={`shrink-0 px-1 py-0.5 rounded text-[9px] leading-none font-semibold border ${
                            proj.engine === "bob"
                              ? "bg-[#F3F4F6] text-[#374151] border-[#E5E7EB]"
                              : "bg-[#F0FDFA] text-[#0F766E] border-[#99F6E4]/80"
                          }`}
                        >
                          {proj.engine === "bob" ? "Bob" : "Sculta"}
                        </span>
                        <span className="truncate">
                          {t(`${proj.partCount}件`, `${proj.partCount}p`)}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {durationLabel && (
                          <span
                            className="inline-flex items-center gap-0.5 text-[#0F766E] font-mono"
                            title={t(`建模耗时 ${durationLabel}`, `Modeling time: ${durationLabel}`)}
                          >
                            <QiClock size={10} optical className="shrink-0" />
                            <span>{durationLabel}</span>
                          </span>
                        )}
                        <span>{formatThreadTime(proj.updatedAt, isEn)}</span>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
}
