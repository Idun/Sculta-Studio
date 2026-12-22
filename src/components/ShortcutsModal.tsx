import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { QiDeleteClose, QiRectangleKeyboard } from "qingicon-react";
import { useI18n } from "../lib/i18n";

interface ShortcutItem {
  keys: string[][];
  labelZh: string;
  labelEn: string;
}

interface ShortcutGroup {
  id: string;
  titleZh: string;
  titleEn: string;
  items: ShortcutItem[];
}

const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    id: "general",
    titleZh: "通用与代码编辑",
    titleEn: "General & Code",
    items: [
      {
        keys: [["Ctrl", "Z"]],
        labelZh: "撤销上一步场景操作",
        labelEn: "Undo last scene action",
      },
      {
        keys: [["Ctrl", "Y"], ["Ctrl", "Shift", "Z"]],
        labelZh: "重做场景操作",
        labelEn: "Redo scene action",
      },
      {
        keys: [["Ctrl", "Enter"]],
        labelZh: "运行当前 Sculta-Pipe 脚本",
        labelEn: "Run Sculta-Pipe script",
      },
      {
        keys: [["Esc"]],
        labelZh: "关闭弹窗、退出工具轴或取消选中",
        labelEn: "Close dialog, exit gizmo, or deselect",
      },
      {
        keys: [["?"]],
        labelZh: "打开或关闭此快捷键说明",
        labelEn: "Toggle shortcuts guide",
      },
    ],
  },
  {
    id: "viewport-select",
    titleZh: "3D 视口选择与隐藏",
    titleEn: "3D Selection & Visibility",
    items: [
      {
        keys: [["Ctrl", "Click"]],
        labelZh: "多选或取消多选零件",
        labelEn: "Multi-select or deselect part",
      },
      {
        keys: [["Ctrl", "A"]],
        labelZh: "全选当前可见零件",
        labelEn: "Select all visible parts",
      },
      {
        keys: [["F"]],
        labelZh: "聚焦选中零件（未选中时重置视角）",
        labelEn: "Focus selected part, or fit camera",
      },
      {
        keys: [["H"]],
        labelZh: "临时隐藏或显示选中零件（不改代码）",
        labelEn: "Temporarily hide or show selected",
      },
      {
        keys: [["Shift", "H"], ["Alt", "H"]],
        labelZh: "显示全部隐藏零件",
        labelEn: "Show all hidden parts",
      },
      {
        keys: [["Delete"], ["Backspace"]],
        labelZh: "删除选中零件并同步代码",
        labelEn: "Delete selected part & sync code",
      },
    ],
  },
  {
    id: "viewport-transform",
    titleZh: "3D 变换与精确微调",
    titleEn: "3D Transform & Nudge",
    items: [
      {
        keys: [["W"], ["G"]],
        labelZh: "切换移动工具轴",
        labelEn: "Toggle move gizmo",
      },
      {
        keys: [["E"], ["R"]],
        labelZh: "切换旋转工具轴",
        labelEn: "Toggle rotate gizmo",
      },
      {
        keys: [["S"]],
        labelZh: "切换缩放工具轴",
        labelEn: "Toggle scale gizmo",
      },
      {
        keys: [["Shift"]],
        labelZh: "拖动工具轴或微调时按整数步进",
        labelEn: "Snap or nudge by integer step",
      },
      {
        keys: [["↑"], ["↓"]],
        labelZh: "数值框内微调平移、旋转或缩放",
        labelEn: "Nudge value in transform inputs",
      },
    ],
  },
  {
    id: "chat",
    titleZh: "AI 建模对话",
    titleEn: "AI Chat",
    items: [
      {
        keys: [["Enter"]],
        labelZh: "发送建模指令",
        labelEn: "Send modeling prompt",
      },
      {
        keys: [["Shift", "Enter"]],
        labelZh: "输入框内换行",
        labelEn: "Insert new line",
      },
      {
        keys: [["@"]],
        labelZh: "唤起场景零件引用菜单",
        labelEn: "Open scene part mention menu",
      },
      {
        keys: [["↑", "↓"], ["Enter"]],
        labelZh: "在引用菜单中选择并插入零件",
        labelEn: "Pick & insert mentioned part",
      },
    ],
  },
];

function KeyCap({ label }: { label: string }) {
  return (
    <kbd className="inline-flex items-center justify-center min-w-[22px] px-1.5 py-0.5 font-mono text-[10.5px] font-medium leading-none text-[#374151] bg-[#F8F9FB] border border-[#D5D9E0] border-b-[2px] rounded-[5px] shadow-[0_1px_0_rgba(15,23,42,0.04)] whitespace-nowrap">
      {label}
    </kbd>
  );
}

export function ShortcutsButton() {
  const { isEn, t } = useI18n();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && open) {
        e.preventDefault();
        setOpen(false);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key !== "?") return;
      const el = document.activeElement;
      const isEditing =
        el instanceof HTMLInputElement ||
        el instanceof HTMLTextAreaElement ||
        el instanceof HTMLSelectElement ||
        (el instanceof HTMLElement && el.isContentEditable);
      if (isEditing) return;
      e.preventDefault();
      setOpen((prev) => !prev);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`flex items-center justify-center w-8 h-8 border rounded-lg transition-colors shrink-0 ${
          open
            ? "text-[#0F766E] bg-[#F0FDFA] border-[#0F766E]/40"
            : "text-[#4B5563] hover:text-[#111827] hover:bg-[#F3F4F6] border-[#DCE0E6] bg-white"
        }`}
        title={t("常用键盘快捷键 (?)", "Keyboard shortcuts (?)")}
        aria-label={t("常用键盘快捷键", "Keyboard shortcuts")}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <QiRectangleKeyboard size={16} optical />
      </button>

      {open &&
        createPortal(
          <div
            className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-[#0F172A]/25 backdrop-blur-[2px]"
            onClick={() => setOpen(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label={t("键盘快捷键说明", "Keyboard shortcuts reference")}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-2xl max-h-[84vh] flex flex-col bg-white border border-[#DCE0E6] rounded-2xl shadow-[0_12px_28px_-6px_rgba(15,23,42,0.14),0_28px_64px_-12px_rgba(15,23,42,0.2)] overflow-hidden"
            >
              {/* Modal Header */}
              <div className="px-5 py-3.5 border-b border-[#E5E7EB] flex items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="flex items-center justify-center w-7 h-7 rounded-lg bg-[#F0FDFA] text-[#0F766E] border border-[#0F766E]/15 shrink-0">
                    <QiRectangleKeyboard size={15} optical />
                  </span>
                  <div className="min-w-0">
                    <h2 className="text-sm font-semibold text-[#111827] leading-tight">
                      {t("键盘快捷键", "Keyboard Shortcuts")}
                    </h2>
                    <p className="text-[11px] text-[#6B7280] mt-0.5 truncate">
                      {t(
                        "快速查阅 Sculta Studio 工作台常用操作（Mac 请使用 ⌘ 替代 Ctrl）",
                        "Quick reference for Sculta Studio (use ⌘ instead of Ctrl on macOS)",
                      )}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="flex items-center justify-center w-7 h-7 rounded-md text-[#6B7280] hover:text-[#111827] hover:bg-[#F3F4F6] transition-colors shrink-0"
                  aria-label={t("关闭快捷键说明", "Close shortcuts dialog")}
                >
                  <QiDeleteClose size={16} optical />
                </button>
              </div>

              {/* Shortcut Groups Grid */}
              <div className="p-5 overflow-y-auto grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-5">
                {SHORTCUT_GROUPS.map((group) => (
                  <section key={group.id} className="min-w-0">
                    <h3 className="text-[11px] font-semibold text-[#6B7280] tracking-wide mb-2 pb-1.5 border-b border-[#EEF0F3]">
                      {isEn ? group.titleEn : group.titleZh}
                    </h3>
                    <ul className="space-y-1.5">
                      {group.items.map((item) => (
                        <li
                          key={item.labelEn}
                          className="flex items-center justify-between gap-3 py-1 text-xs"
                        >
                          <span className="text-[#374151] leading-snug min-w-0">
                            {isEn ? item.labelEn : item.labelZh}
                          </span>
                          <span className="flex items-center gap-1 shrink-0 flex-wrap justify-end">
                            {item.keys.map((combo, comboIdx) => (
                              <span
                                key={combo.join("+")}
                                className="inline-flex items-center gap-1"
                              >
                                {comboIdx > 0 && (
                                  <span className="text-[10px] text-[#9CA3AF]">/</span>
                                )}
                                <span className="inline-flex items-center gap-0.5">
                                  {combo.map((k, kIdx) => (
                                    <span
                                      key={`${k}-${kIdx}`}
                                      className="inline-flex items-center gap-0.5"
                                    >
                                      {kIdx > 0 && (
                                        <span className="text-[10px] text-[#9CA3AF]">+</span>
                                      )}
                                      <KeyCap label={k} />
                                    </span>
                                  ))}
                                </span>
                              </span>
                            ))}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>

              {/* Footer */}
              <div className="px-5 py-2.5 border-t border-[#EEF0F3] bg-[#FAFAFB] flex items-center justify-between gap-3 text-[11px] text-[#6B7280] shrink-0">
                <span className="inline-flex items-center gap-1.5">
                  {t("按", "Press")} <KeyCap label="?" /> {t("随时呼出或隐藏", "anytime to toggle")}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <KeyCap label="Esc" /> {t("关闭", "to close")}
                </span>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
