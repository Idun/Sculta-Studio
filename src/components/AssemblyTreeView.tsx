import { useMemo, useState } from "react";
import {
  Qi4CirclesTree,
  QiArrowCornerUpLeft,
  QiBox,
  QiCharAt,
  QiChevronDown,
  QiChevronRight,
  QiDeleteClose,
  QiDrag,
  QiFolder,
} from "qingicon-react";
import {
  buildAssemblyTree,
  getMaxTreeDepth,
  isInSubtree,
  type AssemblyParentMap,
  type AssemblyTreeNode,
} from "../lib/assemblyHierarchy";
import { useI18n } from "../lib/i18n";
import type { ScultaInvariants } from "../types";

interface AssemblyTreeViewProps {
  parts: Record<string, ScultaInvariants>;
  assemblyParents: AssemblyParentMap;
  selectedPart?: string | null;
  unit?: string;
  compact?: boolean;
  onSelectPart?: (partName: string | null) => void;
  onMentionPart?: (partName: string) => void;
  onReparentPart: (childPart: string, newParent: string | null) => void;
  onAutoGroup?: () => void;
  onFlatten?: () => void;
}

function formatShortSize(size: [number, number, number]): string {
  return size
    .map((v) => {
      if (!Number.isFinite(v)) return "0";
      if (Math.abs(v) >= 100) return v.toFixed(0);
      return Number(v.toFixed(1)).toString();
    })
    .join("×");
}

function filterTreeNodes(nodes: AssemblyTreeNode[], query: string): AssemblyTreeNode[] {
  const q = query.trim().toLowerCase();
  if (!q) return nodes;
  const out: AssemblyTreeNode[] = [];
  for (const node of nodes) {
    const filteredChildren = filterTreeNodes(node.children, q);
    if (node.name.toLowerCase().includes(q) || filteredChildren.length > 0) {
      out.push({
        ...node,
        children: filteredChildren,
      });
    }
  }
  return out;
}

export function AssemblyTreeView({
  parts,
  assemblyParents,
  selectedPart = null,
  unit = "mm",
  compact = false,
  onSelectPart,
  onMentionPart,
  onReparentPart,
  onAutoGroup,
  onFlatten,
}: AssemblyTreeViewProps) {
  const { t } = useI18n();
  const [collapsedMap, setCollapsedMap] = useState<Record<string, boolean>>({});
  const [searchQuery, setSearchQuery] = useState("");
  const [draggingPart, setDraggingPart] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | "__ROOT__" | null>(null);

  const partNames = useMemo(() => Object.keys(parts), [parts]);
  const tree = useMemo(
    () => buildAssemblyTree(partNames, assemblyParents),
    [partNames, assemblyParents],
  );
  const visibleTree = useMemo(
    () => filterTreeNodes(tree, searchQuery),
    [tree, searchQuery],
  );
  const maxDepth = useMemo(() => getMaxTreeDepth(tree), [tree]);
  const nestedCount = useMemo(
    () => Object.keys(assemblyParents).filter((k) => Boolean(parts[k] && parts[assemblyParents[k]])).length,
    [assemblyParents, parts],
  );

  const allParentNames = useMemo(() => {
    const list: string[] = [];
    const walk = (nodes: AssemblyTreeNode[]) => {
      for (const node of nodes) {
        if (node.children.length > 0) {
          list.push(node.name);
          walk(node.children);
        }
      }
    };
    walk(tree);
    return list;
  }, [tree]);

  const anyExpanded = allParentNames.some((name) => !collapsedMap[name]);

  const toggleCollapse = (name: string) => {
    setCollapsedMap((prev) => ({ ...prev, [name]: !prev[name] }));
  };

  const toggleExpandAll = () => {
    if (anyExpanded) {
      const next: Record<string, boolean> = {};
      for (const name of allParentNames) next[name] = true;
      setCollapsedMap(next);
    } else {
      setCollapsedMap({});
    }
  };

  const canDropOn = (dragged: string | null, target: string): boolean => {
    if (!dragged) return false;
    if (dragged === target) return false;
    if (assemblyParents[dragged] === target) return false;
    return !isInSubtree(assemblyParents, dragged, target);
  };

  const handleDragStart = (e: React.DragEvent<HTMLDivElement>, partName: string) => {
    setDraggingPart(partName);
    e.dataTransfer.effectAllowed = "move";
    try {
      e.dataTransfer.setData("text/plain", partName);
      e.dataTransfer.setData("application/x-sculta-part", partName);
    } catch {
      // Ignore restricted dataTransfer environments
    }
  };

  const readDraggedPart = (e: React.DragEvent): string | null => {
    if (draggingPart) return draggingPart;
    try {
      return (
        e.dataTransfer.getData("application/x-sculta-part") ||
        e.dataTransfer.getData("text/plain") ||
        null
      );
    } catch {
      return null;
    }
  };

  const handleDragEnd = () => {
    setDraggingPart(null);
    setDropTarget(null);
  };

  const handleDropOnNode = (e: React.DragEvent<HTMLDivElement>, targetName: string) => {
    e.preventDefault();
    e.stopPropagation();
    const dragged = readDraggedPart(e);
    setDraggingPart(null);
    setDropTarget(null);
    if (!dragged || !canDropOn(dragged, targetName)) return;
    setCollapsedMap((prev) => ({ ...prev, [targetName]: false }));
    onReparentPart(dragged, targetName);
  };

  const handleDropOnRoot = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const dragged = readDraggedPart(e);
    setDraggingPart(null);
    setDropTarget(null);
    if (!dragged || !assemblyParents[dragged]) return;
    onReparentPart(dragged, null);
  };

  const renderNode = (node: AssemblyTreeNode) => {
    const info = parts[node.name];
    const hasChildren = node.children.length > 0;
    const isCollapsed = Boolean(collapsedMap[node.name]) && !searchQuery.trim();
    const isSelected = selectedPart === node.name;
    const isDragged = draggingPart === node.name;
    const isHoveredDrop = dropTarget === node.name;
    const isValidDrop = isHoveredDrop && canDropOn(draggingPart, node.name);
    const isInvalidDrop =
      isHoveredDrop &&
      Boolean(draggingPart) &&
      draggingPart !== node.name &&
      assemblyParents[draggingPart!] !== node.name &&
      !canDropOn(draggingPart, node.name);

    return (
      <div key={node.name} className="select-none">
        <div
          draggable
          role="treeitem"
          aria-selected={isSelected}
          aria-expanded={hasChildren ? !isCollapsed : undefined}
          onDragStart={(e) => handleDragStart(e, node.name)}
          onDragEnd={handleDragEnd}
          onDragOver={(e) => {
            if (!draggingPart) return;
            e.preventDefault();
            e.stopPropagation();
            const valid = canDropOn(draggingPart, node.name);
            e.dataTransfer.dropEffect = valid ? "move" : "none";
            if (dropTarget !== node.name) setDropTarget(node.name);
          }}
          onDragLeave={(e) => {
            e.stopPropagation();
            if (!e.currentTarget.contains(e.relatedTarget as Node | null) && dropTarget === node.name) {
              setDropTarget(null);
            }
          }}
          onDrop={(e) => handleDropOnNode(e, node.name)}
          onClick={() => onSelectPart?.(node.name)}
          style={{ paddingLeft: `${6 + node.depth * (compact ? 14 : 16)}px` }}
          className={`group relative flex items-center gap-1 pr-1.5 rounded-lg cursor-grab active:cursor-grabbing transition-all ${
            compact ? "h-7 text-[11.5px]" : "h-8 text-[12px]"
          } ${
            isDragged
              ? "opacity-45 bg-[#F3F4F6]"
              : isValidDrop
                ? "bg-[#F0FDFA] ring-2 ring-[#0F766E] text-[#0F766E]"
                : isInvalidDrop
                  ? "bg-[#FEF2F2] ring-1 ring-[#FCA5A5] text-[#991B1B]"
                  : isSelected
                    ? "bg-[#F0FDFA] text-[#0F766E] ring-1 ring-[#99F6E4]"
                    : "text-[#1F2937] hover:bg-[#F3F4F6]/85"
          }`}
          title={t(
            `点击选中 @${node.name} · 拖拽到其他零件上可设为子零件`,
            `Click to select @${node.name} · Drag onto another part to nest`,
          )}
        >
          {/* Subtle drag grip */}
          <QiDrag
            size={compact ? 11 : 12}
            optical
            className="text-[#CBD2D9] group-hover:text-[#6B7280] shrink-0 transition-colors"
          />

          {/* Expand / collapse caret */}
          {hasChildren ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                toggleCollapse(node.name);
              }}
              className="w-4 h-4 flex items-center justify-center rounded hover:bg-black/5 text-[#6B7280] shrink-0"
              aria-label={isCollapsed ? t("展开子零件", "Expand") : t("折叠子零件", "Collapse")}
            >
              {isCollapsed ? (
                <QiChevronRight size={12} optical />
              ) : (
                <QiChevronDown size={12} optical />
              )}
            </button>
          ) : (
            <span className="w-4 h-4 shrink-0" aria-hidden="true" />
          )}

          {/* Node icon: Folder for sub-assembly parent, Box for leaf part */}
          {hasChildren ? (
            <QiFolder
              size={compact ? 12 : 13}
              optical
              className={`shrink-0 ${isSelected || isValidDrop ? "text-[#0F766E]" : "text-[#4B5563]"}`}
            />
          ) : (
            <QiBox
              size={compact ? 12 : 13}
              optical
              className={`shrink-0 ${isSelected || isValidDrop ? "text-[#0F766E]" : "text-[#6B7280]"}`}
            />
          )}

          {/* Part name */}
          <span
            className={`font-mono truncate min-w-0 flex-1 ${
              isSelected || hasChildren ? "font-semibold" : "font-medium"
            }`}
          >
            {node.name}
          </span>

          {/* Drop intent badge */}
          {isValidDrop && (
            <span className="text-[10px] font-medium text-[#0F766E] whitespace-nowrap shrink-0">
              {t("嵌套至此", "Nest here")}
            </span>
          )}
          {isInvalidDrop && (
            <span className="text-[10px] font-medium text-[#B91C1C] whitespace-nowrap shrink-0">
              {t("不可循环", "Invalid")}
            </span>
          )}

          {/* Inline metadata when not hovering drop */}
          {!isHoveredDrop && (
            <div className="flex items-center gap-1.5 shrink-0">
              {hasChildren && (
                <span className="text-[10px] font-mono text-[#6B7280] bg-[#EEF0F3] px-1 rounded tabular-nums">
                  {node.descendantCount}
                </span>
              )}
              {!compact && info && (
                <span className="hidden sm:inline font-mono text-[10.5px] text-[#9CA3AF] tabular-nums">
                  {formatShortSize(info.size)} {unit}
                </span>
              )}
              {info && (
                <span
                  className={`text-[10px] font-mono shrink-0 ${
                    info.watertight ? "text-[#0F766E]" : "text-[#B45309]"
                  }`}
                  title={info.watertight ? t("水密流形", "Watertight") : t("非流形", "Non-manifold")}
                >
                  {info.watertight ? "WT" : "NM"}
                </span>
              )}

              {/* Hover quick actions */}
              <div className="hidden group-hover:flex items-center gap-0.5 pl-0.5">
                {node.parent && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onReparentPart(node.name, null);
                    }}
                    className="w-5 h-5 flex items-center justify-center rounded text-[#6B7280] hover:text-[#111827] hover:bg-white transition-colors"
                    title={t("移至根层级（解除嵌套）", "Move to root level")}
                    aria-label={t("移至根层级", "Move to root")}
                  >
                    <QiArrowCornerUpLeft size={11} optical />
                  </button>
                )}
                {onMentionPart && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onMentionPart(node.name);
                    }}
                    className="w-5 h-5 flex items-center justify-center rounded text-[#6B7280] hover:text-[#0F766E] hover:bg-white transition-colors"
                    title={t(
                      `在文本建模中引用 @${node.name}${hasChildren ? "（含子零件说明）" : ""}`,
                      `Mention @${node.name} in Text Modeling`,
                    )}
                    aria-label={t(`引用 @${node.name}`, `Mention @${node.name}`)}
                  >
                    <QiCharAt size={11} optical />
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Nested children with crisp tree guide line */}
        {hasChildren && !isCollapsed && (
          <div
            role="group"
            className="relative space-y-0.5 mt-0.5"
          >
            <span
              aria-hidden="true"
              style={{ left: `${14 + node.depth * (compact ? 14 : 16)}px` }}
              className="pointer-events-none absolute top-0 bottom-2 w-px bg-[#E5E7EB]"
            />
            {node.children.map((child) => renderNode(child))}
          </div>
        )}
      </div>
    );
  };

  if (partNames.length === 0) {
    return (
      <div className="py-6 text-center text-xs text-[#6B7280]">
        {t("暂无场景零件", "No parts in scene")}
      </div>
    );
  }

  const draggingIsNested = Boolean(draggingPart && assemblyParents[draggingPart]);

  return (
    <div className="space-y-2">
      {/* Compact toolbar */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 text-[11px] text-[#6B7280] tabular-nums min-w-0">
          <Qi4CirclesTree size={13} optical className="text-[#0F766E] shrink-0" />
          <span className="truncate">
            {t(
              `${partNames.length} 零件 · ${maxDepth} 层 · ${nestedCount} 嵌套`,
              `${partNames.length} parts · ${maxDepth} lvl · ${nestedCount} nested`,
            )}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {onAutoGroup && partNames.length > 1 && (
            <button
              type="button"
              onClick={onAutoGroup}
              className="px-1.5 py-0.5 rounded text-[11px] font-medium text-[#0F766E] hover:bg-[#F0FDFA] transition-colors whitespace-nowrap"
              title={t("按零件名前缀自动建立父子嵌套关系", "Auto-nest parts by matching name prefix")}
            >
              {t("自动归类", "Auto-nest")}
            </button>
          )}
          {allParentNames.length > 0 && (
            <button
              type="button"
              onClick={toggleExpandAll}
              className="px-1.5 py-0.5 rounded text-[11px] font-medium text-[#4B5563] hover:text-[#111827] hover:bg-[#F3F4F6] transition-colors whitespace-nowrap"
            >
              {anyExpanded ? t("折叠", "Collapse") : t("展开", "Expand")}
            </button>
          )}
          {onFlatten && nestedCount > 0 && (
            <button
              type="button"
              onClick={onFlatten}
              className="px-1.5 py-0.5 rounded text-[11px] font-medium text-[#6B7280] hover:text-[#B91C1C] hover:bg-[#FEF2F2] transition-colors whitespace-nowrap"
              title={t("清除所有父子嵌套，恢复扁平列表", "Clear all nesting back to root level")}
            >
              {t("展平", "Flatten")}
            </button>
          )}
        </div>
      </div>

      {/* Optional search filter for larger assemblies */}
      {partNames.length >= 8 && (
        <div className="relative">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t("筛选零件名...", "Filter parts...")}
            className="w-full h-7 px-2.5 pr-6 rounded-md border border-[#E5E7EB] bg-[#FAFAFB] focus:bg-white focus:border-[#0F766E] outline-none text-[11.5px] font-mono text-[#111827] placeholder:text-[#9CA3AF] placeholder:font-sans transition-colors"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[#9CA3AF] hover:text-[#4B5563]"
              aria-label={t("清空筛选", "Clear filter")}
            >
              <QiDeleteClose size={12} optical />
            </button>
          )}
        </div>
      )}

      {/* Root drop zone (prominent when dragging a nested part) */}
      {draggingIsNested && (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            if (dropTarget !== "__ROOT__") setDropTarget("__ROOT__");
          }}
          onDragLeave={() => {
            if (dropTarget === "__ROOT__") setDropTarget(null);
          }}
          onDrop={handleDropOnRoot}
          className={`h-7 px-2.5 rounded-lg border border-dashed flex items-center justify-center gap-1.5 text-[11px] font-medium transition-colors ${
            dropTarget === "__ROOT__"
              ? "border-[#0F766E] bg-[#F0FDFA] text-[#0F766E]"
              : "border-[#CBD2D9] bg-[#FAFAFB] text-[#6B7280]"
          }`}
        >
          <QiArrowCornerUpLeft size={11} optical />
          <span>{t("拖放至此移到根层级（解除嵌套）", "Drop here to move to root level")}</span>
        </div>
      )}

      {/* Tree container */}
      <div
        role="tree"
        aria-label={t("装配体层级树", "Assembly hierarchy tree")}
        className={`space-y-0.5 overflow-y-auto pr-0.5 ${
          compact ? "max-h-48" : "max-h-72"
        }`}
      >
        {visibleTree.length === 0 ? (
          <p className="py-4 text-center text-[11.5px] text-[#6B7280]">
            {t("未找到匹配的零件", "No matching parts")}
          </p>
        ) : (
          visibleTree.map((node) => renderNode(node))
        )}
      </div>

      {/* Subtle usage hint */}
      {!draggingPart && (
        <p className="text-[10.5px] text-[#9CA3AF] leading-snug">
          {t(
            "拖拽零件到另一零件上可建立父子嵌套，悬停可移至根层级或 @ 引用至文本建模。",
            "Drag a part onto another to nest it. Hover to un-nest or @mention in Text Modeling.",
          )}
        </p>
      )}
    </div>
  );
}
