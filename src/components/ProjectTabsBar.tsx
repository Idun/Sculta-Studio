import { useEffect, useRef, useState } from "react";
import { QiAdd, QiDeleteClose, QiLoader } from "qingicon-react";
import { useI18n } from "../lib/i18n";
import type { ProjectTabRecord } from "../lib/projectTabs";

interface ProjectTabsBarProps {
  tabs: ProjectTabRecord[];
  activeTabId: string;
  busy?: boolean;
  busyTabId?: string | null;
  maxTabs?: number;
  onSelectTab: (tabId: string) => void;
  onNewTab: () => void;
  onCloseTab: (tabId: string) => void;
  onRenameTab: (tabId: string, nextTitle: string) => void;
}

export function ProjectTabsBar({
  tabs,
  activeTabId,
  busy = false,
  busyTabId = null,
  maxTabs = 12,
  onSelectTab,
  onNewTab,
  onCloseTab,
  onRenameTab,
}: ProjectTabsBarProps) {
  const { t } = useI18n();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);
  const activeTabRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (editingId && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editingId]);

  useEffect(() => {
    activeTabRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "nearest",
      inline: "nearest",
    });
  }, [activeTabId, tabs.length]);

  const commitRename = () => {
    if (!editingId) return;
    const trimmed = editingValue.trim();
    if (trimmed) {
      onRenameTab(editingId, trimmed.slice(0, 48));
    }
    setEditingId(null);
  };

  return (
    <div
      role="tablist"
      aria-label={t("工程标签页", "Project tabs")}
      className="flex-1 min-w-0 h-full flex items-end gap-1 overflow-x-auto chat-scrollbar-hidden pt-2 px-1"
    >
      {tabs.map((tab) => {
        const active = tab.id === activeTabId;
        const isEditing = editingId === tab.id;
        const isTabBusy = busyTabId === tab.id;
        const canClose = tabs.length > 1;
        const engineTitle = tab.engine === "bob" ? "Bob" : "Sculta";

        return (
          <div
            key={tab.id}
            ref={active ? activeTabRef : undefined}
            role="tab"
            aria-selected={active}
            tabIndex={0}
            title={`${tab.title} (${engineTitle}) · ${t("双击重命名", "Double-click to rename")}`}
            onClick={() => {
              if (!isEditing && !active) {
                onSelectTab(tab.id);
              }
            }}
            onDoubleClick={(e) => {
              e.stopPropagation();
              setEditingId(tab.id);
              setEditingValue(tab.title);
            }}
            onKeyDown={(e) => {
              if (isEditing) return;
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                if (!active) onSelectTab(tab.id);
              } else if (e.key === "F2") {
                e.preventDefault();
                setEditingId(tab.id);
                setEditingValue(tab.title);
              }
            }}
            className={`group relative flex items-center gap-1.5 h-[36px] min-w-[96px] max-w-[180px] px-2.5 rounded-t-lg border border-b-0 text-[12px] cursor-pointer transition-colors shrink-0 ${
              active
                ? "bg-[#F4F5F7] border-[#DCE0E6] text-[#111827] font-semibold z-10 -mb-px pb-px"
                : "bg-white/70 border-transparent text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#1F2937] hover:border-[#E5E7EB]"
            }`}
          >
            {active && (
              <span
                aria-hidden="true"
                className="absolute top-0 left-2 right-2 h-[2px] rounded-b-full bg-[#0F766E]"
              />
            )}

            {isTabBusy ? (
              <QiLoader size={12} optical className="animate-spin text-[#0F766E] shrink-0" />
            ) : (
              <span
                aria-hidden="true"
                title={engineTitle}
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  tab.engine === "bob" ? "bg-[#D97706]" : "bg-[#0F766E]"
                }`}
              />
            )}

            {isEditing ? (
              <input
                ref={inputRef}
                type="text"
                value={editingValue}
                onChange={(e) => setEditingValue(e.target.value)}
                onClick={(e) => e.stopPropagation()}
                onBlur={commitRename}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter") {
                    commitRename();
                  } else if (e.key === "Escape") {
                    setEditingId(null);
                  }
                }}
                maxLength={48}
                className="w-full min-w-[60px] bg-white border border-[#0F766E]/50 rounded px-1 py-0.5 text-[12px] font-medium text-[#111827] outline-none"
              />
            ) : (
              <span className="flex-1 min-w-0 truncate">{tab.title}</span>
            )}

            {canClose && !isEditing && (
              <button
                type="button"
                disabled={busy && isTabBusy}
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseTab(tab.id);
                }}
                title={t("关闭工程标签页", "Close project tab")}
                aria-label={`${t("关闭", "Close")} ${tab.title}`}
                className={`w-4 h-4 rounded flex items-center justify-center shrink-0 transition-opacity ${
                  active
                    ? "text-[#6B7280] hover:text-[#111827] hover:bg-[#DCE0E6]/80 opacity-80 hover:opacity-100"
                    : "text-[#9CA3AF] hover:text-[#111827] hover:bg-[#E5E7EB] opacity-0 group-hover:opacity-100"
                } disabled:opacity-30 disabled:cursor-not-allowed`}
              >
                <QiDeleteClose size={11} optical />
              </button>
            )}
          </div>
        );
      })}

      {/* Browser-style new tab button */}
      <button
        type="button"
        disabled={tabs.length >= maxTabs || busy}
        onClick={onNewTab}
        title={
          tabs.length >= maxTabs
            ? t(`最多同时打开 ${maxTabs} 个工程标签页`, `Maximum ${maxTabs} open tabs`)
            : t("新建独立工程标签页", "New independent project tab")
        }
        aria-label={t("新建工程标签页", "New project tab")}
        className="mb-1.5 ml-0.5 w-7 h-7 rounded-md flex items-center justify-center text-[#6B7280] hover:text-[#111827] hover:bg-[#EEF0F3] transition-colors shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
      >
        <QiAdd size={14} optical />
      </button>
    </div>
  );
}
