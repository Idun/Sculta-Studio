import { useEffect, useRef, useState } from "react";
import {
  QiArrowDownBracket,
  QiArrowUpBracket,
  QiCharCheck,
  QiCircleCheck,
  QiDeleteTrash,
  QiImages,
  QiLoader,
  QiPlay,
  QiRotateCw,
  QiTriangleWarning,
} from "qingicon-react";
import { useI18n } from "../lib/i18n";
import type { BobSnapshot } from "../types";

interface BobCodePanelProps {
  code: string;
  snapshot: BobSnapshot | null;
  running: boolean;
  rendering: boolean;
  onCodeChange: (code: string) => void;
  onRun: (params?: Record<string, string>) => void;
  onRender: (quality: "preview" | "high") => void;
  onClear: () => void;
  onImportClick: () => void;
}

export function BobCodePanel({
  code,
  snapshot,
  running,
  rendering,
  onCodeChange,
  onRun,
  onRender,
  onClear,
  onImportClick,
}: BobCodePanelProps) {
  const { t } = useI18n();
  const [exportedNotice, setExportedNotice] = useState(false);
  const [showParams, setShowParams] = useState(false);
  const [paramsText, setParamsText] = useState("");
  const exportTimerRef = useRef<number | null>(null);
  const obs = snapshot?.observation;
  const parts = obs?.parts ? Object.entries(obs.parts) : [];

  const parseOverrideParams = (): Record<string, string> | undefined => {
    const out: Record<string, string> = {};
    for (const seg of paramsText.split(/[;,\n]+/)) {
      const idx = seg.indexOf("=");
      if (idx <= 0) continue;
      const k = seg.slice(0, idx).trim();
      const v = seg.slice(idx + 1).trim();
      if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(k) && v) {
        out[k] = v;
      }
    }
    return Object.keys(out).length > 0 ? out : undefined;
  };

  useEffect(() => {
    return () => {
      if (exportTimerRef.current) {
        window.clearTimeout(exportTimerRef.current);
      }
    };
  }, []);

  const handleExportScript = () => {
    const trimmed = code.replace(/^\uFEFF/, "").trim();
    if (!trimmed) return;
    const blob = new Blob([`${trimmed}\n`], {
      type: "text/plain;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "bob-model.pipe";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setExportedNotice(true);
    if (exportTimerRef.current) {
      window.clearTimeout(exportTimerRef.current);
    }
    exportTimerRef.current = window.setTimeout(() => setExportedNotice(false), 1600);
  };

  return (
    <div className="flex flex-col h-full bg-white">
      <div className="px-4 py-2.5 border-b border-[#EEF0F3] flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-semibold text-[#111827] whitespace-nowrap">
            Bob-Pipe
          </span>
          <span className="text-[11px] font-mono text-[#6B7280] bg-[#F3F4F6] px-1.5 py-0.5 rounded">
            m · Z-up
          </span>
          {snapshot?.bobVersion && (
            <span className="text-[11px] font-mono text-[#0F766E]">
              v{snapshot.bobVersion}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowParams((v) => !v)}
            title={t("注入 --set 参数覆盖脚本变量", "Inject --set parameter overrides")}
            className={`h-7 px-2 text-[11.5px] font-medium border rounded-md transition-colors ${
              showParams || paramsText.trim()
                ? "text-[#0F766E] bg-[#F0FDFA] border-[#0F766E]/40"
                : "text-[#374151] bg-white hover:bg-[#F3F4F6] border-[#DCE0E6]"
            }`}
          >
            {t("参数", "Params")}
          </button>

          <button
            type="button"
            onClick={onImportClick}
            title={t("导入 .pipe / .obj / .stl 文件", "Import .pipe / .obj / .stl")}
            className="h-7 px-2 text-[11.5px] font-medium text-[#374151] bg-white hover:bg-[#F3F4F6] border border-[#DCE0E6] rounded-md flex items-center gap-1 transition-colors"
          >
            <QiArrowUpBracket size={12} optical />
            <span>{t("导入", "Import")}</span>
          </button>

          <button
            type="button"
            onClick={handleExportScript}
            disabled={!code.trim()}
            title={t("导出当前脚本为 .pipe 文件", "Export current script as .pipe")}
            className="h-7 px-2 text-[11.5px] font-medium text-[#374151] bg-white hover:bg-[#F3F4F6] border border-[#DCE0E6] rounded-md flex items-center gap-1 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            {exportedNotice ? (
              <QiCharCheck size={12} optical className="text-[#0F766E]" />
            ) : (
              <QiArrowDownBracket size={12} optical />
            )}
            <span>{exportedNotice ? t("已导出", "Exported") : t("导出", "Export")}</span>
          </button>

          <button
            type="button"
            onClick={onClear}
            disabled={running || !code.trim()}
            title={t("清空脚本", "Clear script")}
            className="h-7 w-7 flex items-center justify-center text-[#6B7280] hover:text-[#DC2626] hover:bg-[#FEF2F2] border border-[#DCE0E6] rounded-md disabled:opacity-40 transition-colors"
          >
            <QiDeleteTrash size={12} optical />
          </button>
        </div>
      </div>

      {showParams && (
        <div className="px-4 py-2 border-b border-[#EEF0F3] bg-[#F8F9FB] flex items-center gap-2">
          <span className="text-[11px] font-mono text-[#6B7280] shrink-0">--set</span>
          <input
            type="text"
            value={paramsText}
            onChange={(e) => setParamsText(e.target.value)}
            placeholder={t("示例：w=0.3; h=0.5", "e.g. w=0.3; h=0.5")}
            className="flex-1 min-w-0 h-7 px-2 text-[11.5px] font-mono text-[#111827] bg-white border border-[#DCE0E6] rounded-md outline-none focus:border-[#0F766E]"
          />
        </div>
      )}

      <div className="flex-1 min-h-0 flex flex-col">
        <textarea
          value={code}
          onChange={(e) => onCodeChange(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
              e.preventDefault();
              onRun(parseOverrideParams());
            }
          }}
          spellCheck={false}
          placeholder={t(
            "# 输入 Bob-Pipe (.pipe) 脚本，按 Ctrl/Cmd + Enter 运行\nbox = box(0.2, 0.2, 0.2, z0=0) | bevel(all, 0.01) | mat(\"ceramic\")",
            "# Write Bob-Pipe (.pipe) script, press Ctrl/Cmd + Enter to run\nbox = box(0.2, 0.2, 0.2, z0=0) | bevel(all, 0.01) | mat(\"ceramic\")"
          )}
          className="flex-1 w-full p-4 font-mono text-[12.5px] leading-relaxed text-[#111827] bg-[#FAFBFC] resize-none outline-none border-none"
        />

        {(obs?.error || (obs?.warnings && obs.warnings.length > 0)) && (
          <div className="px-4 py-2 border-t border-[#EEF0F3] bg-[#FFFBEB] max-h-28 overflow-y-auto space-y-1">
            {obs.error && (
              <div className="flex items-start gap-1.5 text-[11.5px] text-[#B91C1C]">
                <QiTriangleWarning size={13} optical className="shrink-0 mt-0.5" />
                <span className="font-mono break-all">{obs.error}</span>
              </div>
            )}
            {obs.warnings.map((w, idx) => (
              <div key={idx} className="flex items-start gap-1.5 text-[11px] text-[#92400E]">
                <QiTriangleWarning size={12} optical className="shrink-0 mt-0.5" />
                <span>{w}</span>
              </div>
            ))}
          </div>
        )}

        {parts.length > 0 && (
          <div className="px-4 py-2 border-t border-[#EEF0F3] bg-white flex items-center gap-3 overflow-x-auto text-[11px] text-[#4B5563]">
            <span className="inline-flex items-center gap-1 text-[#0F766E] font-medium shrink-0">
              <QiCircleCheck size={12} optical />
              {parts.length} {t("个零件", "parts")}
            </span>
            {parts.slice(0, 6).map(([name, info]) => (
              <span key={name} className="inline-flex items-center gap-1 font-mono shrink-0">
                <span className="text-[#111827]">{name}</span>
                <span className={info.watertight ? "text-[#0F766E]" : "text-[#DC2626]"}>
                  {info.watertight ? "WT" : "OPEN"}
                </span>
                <span className="text-[#9CA3AF]">{info.faces}F</span>
              </span>
            ))}
            {parts.length > 6 && (
              <span className="text-[#9CA3AF] shrink-0">+{parts.length - 6}</span>
            )}
          </div>
        )}
      </div>

      <div className="px-4 py-2.5 border-t border-[#EEF0F3] bg-white flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={rendering || running || !snapshot?.glbAvailable}
            onClick={() => onRender("preview")}
            className="h-8 px-2.5 text-[11.5px] font-medium text-[#374151] bg-white hover:bg-[#F3F4F6] border border-[#DCE0E6] rounded-lg flex items-center gap-1.5 disabled:opacity-45 transition-colors"
          >
            {rendering ? (
              <QiLoader size={12} optical className="animate-spin text-[#0F766E]" />
            ) : (
              <QiImages size={12} optical />
            )}
            <span>{t("快速光追", "Preview Raytrace")}</span>
          </button>
          <button
            type="button"
            disabled={rendering || running || !snapshot?.glbAvailable}
            onClick={() => onRender("high")}
            className="h-8 px-2.5 text-[11.5px] font-medium text-[#374151] bg-white hover:bg-[#F3F4F6] border border-[#DCE0E6] rounded-lg flex items-center gap-1.5 disabled:opacity-45 transition-colors"
          >
            <QiRotateCw size={12} optical />
            <span>{t("高清光追", "HD Raytrace")}</span>
          </button>
        </div>

        <button
          type="button"
          disabled={running || !code.trim()}
          onClick={() => onRun(parseOverrideParams())}
          className="h-8 px-3.5 text-xs font-medium text-white bg-[#0F766E] hover:bg-[#0D655E] rounded-lg flex items-center gap-1.5 disabled:opacity-45 transition-colors"
        >
          {running ? (
            <QiLoader size={13} optical className="animate-spin" />
          ) : (
            <QiPlay size={13} optical />
          )}
          <span>{running ? t("执行中...", "Running...") : t("运行 Bob-Pipe", "Run Bob-Pipe")}</span>
        </button>
      </div>
    </div>
  );
}
