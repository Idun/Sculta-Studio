import type { ReactNode } from "react";
import {
  QiBookOpen,
  QiCode,
  QiDeleteClose,
  QiGrid,
  QiMessageSquareTextAi,
  QiSearchCheck,
  QiSidebarLeftClose,
  QiSquareImageAi,
} from "qingicon-react";
import { useI18n } from "../lib/i18n";
import type { ActiveTab } from "../types";

export interface WorkspaceNavItem {
  id: ActiveTab;
  label: string;
  labelEn: string;
  desc: string;
  descEn: string;
  renderIcon: (active: boolean, size?: number) => ReactNode;
}

export const WORKSPACE_NAV_ITEMS: WorkspaceNavItem[] = [
  {
    id: "image",
    label: "图片建模",
    labelEn: "Image Modeling",
    desc: "参考图与白模生成",
    descEn: "Reference & blockout",
    renderIcon: (active, size = 18) => (
      <QiSquareImageAi
        size={size}
        optical
        className={`shrink-0 transition-colors ${active ? "text-[#0F766E]" : "text-[#6B7280] group-hover:text-[#1F2937]"}`}
      />
    ),
  },
  {
    id: "chat",
    label: "文本建模",
    labelEn: "Text Modeling",
    desc: "对话式参数化构建",
    descEn: "Conversational CAD",
    renderIcon: (active, size = 18) => (
      <QiMessageSquareTextAi
        size={size}
        optical
        className={`shrink-0 transition-colors ${active ? "text-[#0F766E]" : "text-[#6B7280] group-hover:text-[#1F2937]"}`}
      />
    ),
  },
  {
    id: "code",
    label: "代码编辑",
    labelEn: "Code Editor",
    desc: "脚本直编与资产导入",
    descEn: "Scripts & asset import",
    renderIcon: (active, size = 18) => (
      <QiCode
        size={size}
        optical
        className={`shrink-0 transition-colors ${active ? "text-[#0F766E]" : "text-[#6B7280] group-hover:text-[#1F2937]"}`}
      />
    ),
  },
  {
    id: "inspect",
    label: "几何检查",
    labelEn: "Geometry Inspect",
    desc: "拓扑校验与装配树",
    descEn: "Topology & assembly",
    renderIcon: (active, size = 18) => (
      <QiSearchCheck
        size={size}
        optical
        className={`shrink-0 transition-colors ${active ? "text-[#0F766E]" : "text-[#6B7280] group-hover:text-[#1F2937]"}`}
      />
    ),
  },
  {
    id: "skill",
    label: "Skill 文档",
    labelEn: "Skill Docs",
    desc: "引擎规范与建模指南",
    descEn: "Specs & modeling rules",
    renderIcon: (active, size = 18) => (
      <QiBookOpen
        size={size}
        optical
        className={`shrink-0 transition-colors ${active ? "text-[#0F766E]" : "text-[#6B7280] group-hover:text-[#1F2937]"}`}
      />
    ),
  },
];

interface WorkspaceToolBarProps {
  activeTab: ActiveTab;
  menuOpen: boolean;
  onToggleMenu: () => void;
  onSelectTab: (tab: ActiveTab) => void;
  onCollapse?: () => void;
}

export function WorkspaceToolBar({
  activeTab,
  menuOpen,
  onToggleMenu,
  onSelectTab,
  onCollapse,
}: WorkspaceToolBarProps) {
  const { isEn, t } = useI18n();
  const activeItem = WORKSPACE_NAV_ITEMS.find((item) => item.id === activeTab);
  const activeLabel = activeItem ? (isEn ? activeItem.labelEn : activeItem.label) : "";

  return (
    <div
      role="navigation"
      aria-label={t("工作区切换", "Workspace switcher")}
      className="h-10 shrink-0 px-2.5 bg-[#F8F9FB] border-b border-[#E5E7EB] flex items-center justify-between gap-2 select-none"
    >
      <div className="flex items-center gap-1 min-w-0">
        {/* Open / toggle the overlaid Workspace card menu */}
        <button
          type="button"
          onClick={onToggleMenu}
          title={
            menuOpen
              ? t("关闭建模工作区", "Close workspace menu")
              : t("展开建模工作区", "Open workspace menu")
          }
          aria-label={
            menuOpen
              ? t("关闭建模工作区", "Close workspace menu")
              : t("展开建模工作区", "Open workspace menu")
          }
          aria-expanded={menuOpen}
          className={`w-7 h-7 rounded-lg flex items-center justify-center border transition-colors shrink-0 ${
            menuOpen
              ? "bg-[#0F766E] border-[#0F766E] text-white"
              : "bg-white border-[#DCE0E6] text-[#4B5563] hover:text-[#0F766E] hover:border-[#0F766E]/40 hover:bg-[#F0FDFA]"
          }`}
        >
          <QiGrid size={14} optical />
        </button>

        <span aria-hidden="true" className="w-px h-4 bg-[#DCE0E6] mx-1 shrink-0" />

        {/* Compact icon-only switcher for the 5 workspace tools */}
        <div className="flex items-center gap-0.5 min-w-0">
          {WORKSPACE_NAV_ITEMS.map((item) => {
            const active = activeTab === item.id;
            const title = isEn ? item.labelEn : item.label;
            const desc = isEn ? item.descEn : item.desc;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                title={`${title} · ${desc}`}
                aria-label={title}
                aria-current={active ? "page" : undefined}
                className={`group relative w-7 h-7 rounded-lg flex items-center justify-center border transition-all shrink-0 ${
                  active
                    ? "bg-[#0F766E]/[0.11] border-[#0F766E]/35 shadow-[0_1px_2px_rgba(15,118,110,0.08)]"
                    : "bg-transparent border-transparent hover:bg-[#ECEFF3]"
                }`}
              >
                {item.renderIcon(active, 15)}
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute left-1.5 right-1.5 bottom-[1.5px] h-[2px] rounded-full bg-[#0F766E]"
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        {activeLabel && (
          <span className="hidden sm:inline text-[11.5px] font-medium text-[#6B7280] tracking-tight truncate max-w-[92px]">
            {activeLabel}
          </span>
        )}
        {onCollapse && (
          <button
            type="button"
            onClick={onCollapse}
            title={t("收起面板", "Collapse panel")}
            aria-label={t("收起面板", "Collapse panel")}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-[#6B7280] hover:text-[#111827] hover:bg-[#ECEFF3] transition-colors shrink-0"
          >
            <QiSidebarLeftClose size={14} optical />
          </button>
        )}
      </div>
    </div>
  );
}

interface WorkspaceHubOverlayProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  onClose: () => void;
  onCollapse?: () => void;
  className?: string;
}

export function WorkspaceHubOverlay({
  activeTab,
  onSelectTab,
  onClose,
  onCollapse,
  className = "absolute inset-0 z-50",
}: WorkspaceHubOverlayProps) {
  const { isEn, t } = useI18n();

  return (
    <div
      role="dialog"
      aria-label={t("建模工作区", "Workspace")}
      className={`${className} bg-[#F8F9FB] flex flex-col select-none`}
    >
      {/* Header row mirroring reference layout */}
      <div className="h-10 shrink-0 pl-3.5 pr-2.5 border-b border-[#E5E7EB] flex items-center justify-between gap-2">
        <span className="text-[12.5px] font-semibold tracking-tight text-[#1F2937] truncate">
          {t("建模工作区", "Workspace")}
        </span>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onClose}
            title={t("返回当前面板", "Return to active tool")}
            aria-label={t("返回当前面板", "Return to active tool")}
            className="w-7 h-7 flex items-center justify-center rounded-md border border-[#DCE0E6] bg-white text-[#4B5563] hover:text-[#111827] hover:bg-[#F3F4F6] transition-colors shrink-0"
          >
            <QiDeleteClose size={13} optical />
          </button>
          {onCollapse && (
            <button
              type="button"
              onClick={onCollapse}
              title={t("收起面板", "Collapse panel")}
              aria-label={t("收起面板", "Collapse panel")}
              className="w-7 h-7 rounded-lg flex items-center justify-center text-[#6B7280] hover:text-[#111827] hover:bg-[#ECEFF3] transition-colors shrink-0"
            >
              <QiSidebarLeftClose size={14} optical />
            </button>
          )}
        </div>
      </div>

      {/* Stacked workspace cards */}
      <div className="flex-1 min-h-0 overflow-y-auto chat-scrollbar-hidden p-3 space-y-2">
        {WORKSPACE_NAV_ITEMS.map((item) => {
          const active = activeTab === item.id;
          const title = isEn ? item.labelEn : item.label;
          const desc = isEn ? item.descEn : item.desc;

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              aria-current={active ? "page" : undefined}
              className={`group relative w-full flex items-center gap-3.5 px-4 py-3.5 rounded-xl border text-left transition-all ${
                active
                  ? "bg-gradient-to-r from-[#0F766E]/[0.11] via-[#0F766E]/[0.05] to-white border-[#0F766E]/35 shadow-[0_1px_3px_rgba(15,118,110,0.08)]"
                  : "bg-white/60 border-transparent hover:bg-white hover:border-[#DCE0E6]"
              }`}
            >
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute left-0 top-2.5 bottom-2.5 w-[3.5px] rounded-r-full bg-[#0F766E] shadow-[0_0_8px_rgba(15,118,110,0.45)]"
                />
              )}

              <span className="shrink-0 flex items-center justify-center w-6 h-6">
                {item.renderIcon(active, 19)}
              </span>

              <span className="flex flex-col min-w-0 leading-tight">
                <span
                  className={`text-[13.5px] font-semibold tracking-tight truncate ${
                    active
                      ? "text-[#111827]"
                      : "text-[#374151] group-hover:text-[#111827]"
                  }`}
                >
                  {title}
                </span>
                <span
                  className={`text-[11.5px] mt-1 truncate ${
                    active ? "text-[#0F766E]/85" : "text-[#6B7280]"
                  }`}
                >
                  {desc}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
