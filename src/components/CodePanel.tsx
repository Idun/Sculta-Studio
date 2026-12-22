import { useRef, useState } from "react";
import {
  QiPlay,
  QiArrowCornerUpLeft,
  QiArrowCornerUpRight,
  QiRotateCcw,
  QiCircleWarning,
  QiCircleCheck,
  QiArrowDownBracket,
  QiArrowUpBracket,
  QiCharCheck,
} from "qingicon-react";
import { useI18n } from "../lib/i18n";
import type { ScultaUnit } from "../types";

interface CodePanelProps {
  code: string;
  onCodeChange: (code: string) => void;
  unit: string;
  onUnitChange: (unit: ScultaUnit) => void;
  strict: boolean;
  onStrictChange: (strict: boolean) => void;
  assets?: string[];
  importNotice?: string | null;
  onImport: (code: string, filename: string) => void;
  onImportAsset: (file: File) => void;
  onRun: () => void;
  onRunPermissive?: () => void;
  onRepairMesh?: () => void;
  onUndo: () => void;
  onRedo?: () => void;
  canRedo?: boolean;
  onReset: () => void;
  busy: boolean;
  lastError: string | null;
  lastElapsedMs: number | null;
}

const UNIT_OPTIONS: ScultaUnit[] = ["mm", "cm", "m", "in", "ft", "um"];
const MAX_SCRIPT_BYTES = 512 * 1024;
const MAX_ASSET_BYTES = 14 * 1024 * 1024;
const ALLOWED_SCRIPT_EXT_RE = /\.(sculta|pipe|txt)$/i;
const ALLOWED_ASSET_EXT_RE = /\.(glb|obj|stl)$/i;

export function CodePanel({
  code,
  onCodeChange,
  unit,
  onUnitChange,
  strict,
  onStrictChange,
  assets = [],
  importNotice,
  onImport,
  onImportAsset,
  onRun,
  onRunPermissive,
  onRepairMesh,
  onUndo,
  onRedo,
  canRedo = false,
  onReset,
  busy,
  lastError,
  lastElapsedMs,
}: CodePanelProps) {
  const { t } = useI18n();
  const [exported, setExported] = useState(false);
  const [importedName, setImportedName] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragCounterRef = useRef(0);

  const handleExportScript = () => {
    const content = code.trim();
    if (!content) return;
    const blob = new Blob([`${content}\n`], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "sculta-model.sculta";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setExported(true);
    window.setTimeout(() => setExported(false), 1600);
  };

  const readScriptFile = (file: File) => {
    setImportError(null);
    if (ALLOWED_ASSET_EXT_RE.test(file.name)) {
      if (file.size > MAX_ASSET_BYTES) {
        setImportError(
          t(
            "模型文件超过 14 MB 上限，请简化网格后再导入。",
            "3D asset exceeds the 14 MB limit. Please decimate the mesh first.",
          ),
        );
        return;
      }
      onImportAsset(file);
      setImportedName(file.name);
      window.setTimeout(() => setImportedName(null), 1800);
      return;
    }
    if (!ALLOWED_SCRIPT_EXT_RE.test(file.name) && file.type && !file.type.startsWith("text/")) {
      setImportError(
        t(
          "仅支持导入 .sculta、.pipe、.txt 脚本或 .glb、.obj、.stl 三维模型文件。",
          "Only .sculta, .pipe, .txt scripts or .glb, .obj, .stl 3D files are supported.",
        ),
      );
      return;
    }
    if (file.size > MAX_SCRIPT_BYTES) {
      setImportError(
        t(
          "脚本文件超过 512 KB 上限，请检查文件是否正确。",
          "Script file exceeds the 512 KB limit. Please verify the file.",
        ),
      );
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const raw = typeof reader.result === "string" ? reader.result : "";
      const content = raw.replace(/^\uFEFF/, "");
      const trimmed = content.trim();
      if (!trimmed) {
        setImportError(t("导入的脚本文件为空。", "The imported script file is empty."));
        return;
      }
      if (/^(?:<!doctype\s+html|<html[\s>]|<\?xml[\s?]|<svg[\s>]|<head[\s>]|<body[\s>]|<)/i.test(trimmed)) {
        setImportError(
          t(
            "导入的文件看起来是 HTML / XML / SVG 内容（以 \"<\" 开头），并非 Sculta-Pipe 脚本源码。若文件来自网页，请下载纯文本 Raw 源码；若来自本工具导出，请使用「导出」按钮重新导出。",
            "This file appears to be HTML/XML/SVG (starts with \"<\"), not a Sculta-Pipe script. Download the raw plain-text file or re-export using Export.",
          )
        );
        return;
      }
      onImport(content, file.name);
      setImportedName(file.name);
      window.setTimeout(() => setImportedName(null), 1800);
    };
    reader.onerror = () => {
      setImportError(t("读取脚本文件失败，请重试。", "Failed to read script file. Please try again."));
    };
    reader.readAsText(file, "utf-8");
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) {
      readScriptFile(file);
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
    const file = e.dataTransfer.files?.[0];
    if (file) {
      readScriptFile(file);
    }
  };

  const visibleError = importError || lastError;

  return (
    <div
      className="relative flex flex-col h-full bg-white"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {isDragging && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-[#0F766E]/8 backdrop-blur-[1px] border-2 border-dashed border-[#0F766E] rounded-lg m-2">
          <div className="px-4 py-2.5 bg-white border border-[#DCE0E6] rounded-lg shadow-sm text-xs font-medium text-[#0F766E]">
            {t(
              "松开以导入脚本或 .glb / .obj / .stl 模型",
              "Drop to import script or .glb / .obj / .stl model",
            )}
          </div>
        </div>
      )}

      {/* Hidden file input for importing scripts or 3D models */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".sculta,.pipe,.txt,.glb,.obj,.stl,text/plain,model/gltf-binary"
        onChange={handleFileChange}
        className="hidden"
      />

      {/* Toolbar */}
      <div className="px-4 py-3 border-b border-[#E5E7EB] flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-[#111827] leading-tight whitespace-nowrap">
            {t("Sculta-Pipe 脚本", "Sculta-Pipe Script")}
          </h2>
          <p className="text-[11.5px] text-[#6B7280] mt-0.5 truncate">
            {t("支持 .sculta 源码与 .glb 模型导入编辑", "Import & edit .sculta scripts or .glb models")}
          </p>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            disabled={busy}
            onClick={() => fileInputRef.current?.click()}
            className={`flex items-center gap-1 px-2 h-7 text-xs font-medium border rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 disabled:cursor-not-allowed ${
              importedName
                ? "text-[#0F766E] bg-[#F0FDFA] border-[#0F766E]/40"
                : "text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6] border-[#E5E7EB]"
            }`}
            title={t(
              "导入 .sculta/.pipe/.txt 脚本或 .glb/.obj/.stl 三维模型",
              "Import .sculta/.pipe/.txt script or .glb/.obj/.stl 3D model",
            )}
          >
            {importedName ? (
              <QiCharCheck size={14} optical className="shrink-0" />
            ) : (
              <QiArrowUpBracket size={14} optical className="shrink-0" />
            )}
            {importedName ? t("已导入", "Imported") : t("导入", "Import")}
          </button>
          <button
            type="button"
            disabled={!code.trim()}
            onClick={handleExportScript}
            className={`flex items-center gap-1 px-2 h-7 text-xs font-medium border rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 disabled:cursor-not-allowed ${
              exported
                ? "text-[#0F766E] bg-[#F0FDFA] border-[#0F766E]/40"
                : "text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6] border-[#E5E7EB]"
            }`}
            title={t(
              "导出当前参数化 Sculta-Pipe 脚本为本地 .sculta 文件",
              "Export current parametric script as .sculta",
            )}
          >
            {exported ? (
              <QiCharCheck size={14} optical className="shrink-0" />
            ) : (
              <QiArrowDownBracket size={14} optical className="shrink-0" />
            )}
            {exported ? t("已导出", "Exported") : t("导出", "Export")}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onUndo}
            className="flex items-center justify-center w-7 h-7 text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6] border border-[#E5E7EB] rounded-md transition-colors shrink-0 disabled:opacity-40"
            title={t("撤销 (Ctrl+Z)", "Undo (Ctrl+Z)")}
            aria-label={t("撤销", "Undo")}
          >
            <QiArrowCornerUpLeft size={14} optical />
          </button>
          {onRedo && (
            <button
              type="button"
              disabled={busy || !canRedo}
              onClick={onRedo}
              className="flex items-center justify-center w-7 h-7 text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6] border border-[#E5E7EB] rounded-md transition-colors shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
              title={t("重做 (Ctrl+Y / Ctrl+Shift+Z)", "Redo (Ctrl+Y / Ctrl+Shift+Z)")}
              aria-label={t("重做", "Redo")}
            >
              <QiArrowCornerUpRight size={14} optical />
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={onReset}
            className="flex items-center justify-center w-7 h-7 text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6] border border-[#E5E7EB] rounded-md transition-colors shrink-0 disabled:opacity-40"
            title={t("清空场景", "Clear scene")}
            aria-label={t("清空场景", "Clear scene")}
          >
            <QiRotateCcw size={14} optical />
          </button>
        </div>
      </div>

      {/* Loaded binary assets strip (only when present) */}
      {assets.length > 0 && (
        <div className="px-4 py-1.5 border-b border-[#E5E7EB] bg-[#F0FDFA] flex items-center gap-2 overflow-x-auto text-[11px] text-[#0F766E]">
          <span className="font-medium whitespace-nowrap shrink-0">
            {t("已载入资产", "Loaded assets")}
          </span>
          <span className="font-mono truncate">{assets.join(" · ")}</span>
        </div>
      )}

      {/* Editor */}
      <div className="flex-1 min-h-0 flex flex-col">
        <textarea
          value={code}
          onChange={(e) => {
            if (importError) setImportError(null);
            onCodeChange(e.target.value);
          }}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
              e.preventDefault();
              onRun();
            }
          }}
          spellCheck={false}
          placeholder={'units("mm")\nbox(20, 20, 8) | bevel(vertical, 2, segs=3) | cut(cyl(4, 16))'}
          className="flex-1 w-full p-5 font-mono text-[12.5px] leading-relaxed text-[#111827] bg-white resize-none focus:outline-none tabular-nums"
        />
      </div>

      {/* Feedback line */}
      {visibleError ? (
        <div className="px-4 py-2.5 bg-[#FEF2F2] border-t border-[#FECACA] flex flex-col gap-2 text-xs text-[#991B1B]">
          <div className="flex items-start gap-2">
            <QiCircleWarning size={16} optical className="shrink-0 mt-0.5" />
            <pre className="font-mono text-[11.5px] whitespace-pre-wrap break-words max-h-24 overflow-y-auto flex-1">
              {visibleError}
            </pre>
          </div>
          {!importError &&
            strict &&
            onRunPermissive &&
            /WT=BAD|WT=false|NM=[1-9]|CW=BAD|invalid solid|non-manifold|overlapping\/self-intersecting/i.test(
              visibleError
            ) && (
              <div className="flex items-center justify-between gap-2 pl-6 pt-1 border-t border-[#FECACA]/70">
                <span className="text-[11px] text-[#7F1D1D]">
                  {t(
                    "导入的外部网格含非流形边或重叠壳体，可切换宽松模式继续编辑。",
                    "External mesh has non-manifold edges or overlapping shells. Switch to permissive mode to continue.",
                  )}
                </span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={onRunPermissive}
                  className="px-2.5 py-1 text-[11px] font-medium text-[#991B1B] bg-white hover:bg-[#FEE2E2] border border-[#FCA5A5] rounded-md whitespace-nowrap shrink-0 transition-colors"
                >
                  {t("关闭严格校验并运行", "Run without strict")}
                </button>
              </div>
            )}
        </div>
      ) : importNotice ? (
        <div className="px-4 py-2 bg-[#FFFBEB] border-t border-[#FDE68A] flex items-center justify-between gap-2 text-[11.5px] text-[#92400E]">
          <div className="flex items-start gap-2 min-w-0 flex-1">
            <QiCircleWarning size={14} optical className="shrink-0 mt-0.5" />
            <span className="leading-snug">{importNotice}</span>
          </div>
          {onRepairMesh && /宽松模式|非流形|重叠|非密封|permissive|non-manifold|overlapping|watertight/i.test(importNotice) && (
            <button
              type="button"
              disabled={busy}
              onClick={onRepairMesh}
              title={t(
                "使用 Surface Nets 体素重建为密封实体（remesh），便于严格布尔运算和 3D 打印；注意会损失原始材质细节",
                "Rebuild as a watertight solid via Surface Nets remesh for booleans and 3D printing (original texture details may be lost)",
              )}
              className="px-2.5 py-1 text-[11px] font-medium text-[#92400E] bg-white hover:bg-[#FEF3C7] border border-[#F59E0B]/50 rounded-md whitespace-nowrap shrink-0 transition-colors disabled:opacity-45"
            >
              {t("体素修复", "Remesh")}
            </button>
          )}
        </div>
      ) : (
        lastElapsedMs !== null && (
          <div className="px-4 py-2 bg-[#F8FAFC] border-t border-[#E5E7EB] flex items-center gap-2 text-[11.5px] text-[#4B5563]">
            <QiCircleCheck size={14} optical className="text-[#0F766E] shrink-0" />
            <span className="tabular-nums">
              {t(
                `求值成功 · 耗时 ${lastElapsedMs.toFixed(1)} ms`,
                `Evaluated in ${lastElapsedMs.toFixed(1)} ms`,
              )}
            </span>
          </div>
        )
      )}

      {/* Footer actions */}
      <div className="px-4 py-3 border-t border-[#E5E7EB] bg-[#FAFAFB] flex items-center justify-between gap-3">
        <div className="flex items-center gap-4 text-xs text-[#4B5563]">
          <label className="flex items-center gap-1.5 whitespace-nowrap">
            <span>{t("单位", "Unit")}</span>
            <select
              value={unit}
              onChange={(e) => onUnitChange(e.target.value as ScultaUnit)}
              className="font-mono text-xs text-[#111827] bg-white border border-[#D5D9E0] rounded-md px-2 py-1 focus:outline-none focus:border-[#0F766E]"
            >
              {UNIT_OPTIONS.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          </label>

          <label className="flex items-center gap-1.5 cursor-pointer whitespace-nowrap select-none">
            <input
              type="checkbox"
              checked={strict}
              onChange={(e) => onStrictChange(e.target.checked)}
              className="rounded border-[#CBD2D9] accent-[#0F766E]"
            />
            <span>{t("严格校验", "Strict")}</span>
          </label>
        </div>

        <button
          type="button"
          disabled={busy || !code.trim()}
          onClick={onRun}
          className="flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#0F766E] hover:bg-[#0D655E] disabled:opacity-45 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <QiPlay size={14} variant="fill-regular" className="shrink-0" />
          {t("运行脚本", "Run Script")}
        </button>
      </div>
    </div>
  );
}
