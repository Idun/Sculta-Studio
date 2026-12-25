import { useEffect, useRef, useState } from "react";
import { QiArrowDownBracket, QiChevronDown, QiFileArrowDown } from "qingicon-react";
import { buildExportUrl } from "../lib/api";
import { useI18n } from "../lib/i18n";
import type { RenderView, ScultaRenderMode } from "../types";

const PNG_MODE_OPTIONS: Array<{ id: ScultaRenderMode; label: string; labelEn: string }> = [
  { id: "shaded", label: "着色", labelEn: "Shaded" },
  { id: "section", label: "剖切", labelEn: "Section" },
  { id: "wire", label: "线框", labelEn: "Wire" },
  { id: "scale", label: "比例尺", labelEn: "Scale" },
];

interface ExportMenuProps {
  disabled: boolean;
  revision: number;
  renderView: RenderView;
  scriptCode?: string;
  onExportBackup?: () => void;
}

const EXPORT_FORMATS = [
  { id: "glb", label: "GLB 场景模型", labelEn: "GLB Scene", desc: "glTF 2.0，含 PBR 材质", descEn: "glTF 2.0 with PBR materials", requiresModel: true },
  { id: "step", label: "STEP 工程文件", labelEn: "STEP CAD File", desc: "AP214 解析 B-Rep 实体", descEn: "AP214 analytic B-Rep solid", requiresModel: true },
  { id: "3mf", label: "3MF 切片文件", labelEn: "3MF Print File", desc: "保留单位，适合 3D 打印", descEn: "Units preserved for 3D printing", requiresModel: true },
  { id: "stl", label: "STL 网格模型", labelEn: "STL Mesh", desc: "通用三角网格格式", descEn: "Standard triangle mesh format", requiresModel: true },
  { id: "obj", label: "OBJ 几何文件", labelEn: "OBJ Geometry", desc: "兼容主流三维软件", descEn: "Compatible with major 3D tools", requiresModel: true },
  { id: "svg", label: "SVG 工程蓝图", labelEn: "SVG Blueprint", desc: "1200×900 标注矢量图", descEn: "1200×900 annotated vector sheet", requiresModel: true },
  { id: "png", label: "PNG 渲染图", labelEn: "PNG Render", desc: "纯 Rust 渲染预览图", descEn: "Pure Rust rendered preview", requiresModel: true },
  { id: "sculta", label: "Sculta-Pipe 源码", labelEn: "Sculta-Pipe Source", desc: ".sculta 参数化脚本", descEn: ".sculta parametric script", requiresModel: false },
];

export function ExportMenu({
  disabled,
  revision,
  renderView,
  scriptCode,
  onExportBackup,
}: ExportMenuProps) {
  const { isEn, t } = useI18n();
  const [open, setOpen] = useState(false);
  const [pngMode, setPngMode] = useState<ScultaRenderMode>("shaded");
  const [pngTransparent, setPngTransparent] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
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
  }, []);

  const triggerDownload = (format: string) => {
    if (format === "sculta" && typeof scriptCode === "string" && scriptCode.trim()) {
      const content = scriptCode.replace(/^\uFEFF/, "").trim();
      const blob = new Blob([`${content}\n`], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "sculta-model.sculta";
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setOpen(false);
      return;
    }
    const url = buildExportUrl(format, {
      revision,
      view: format === "png" ? renderView : undefined,
      size: format === "png" ? 1024 : undefined,
      mode: format === "png" ? pngMode : undefined,
      transparent: format === "png" ? pngTransparent : undefined,
      download: true,
    });
    const link = document.createElement("a");
    link.href = url;
    const modeSuffix = format === "png" && pngMode !== "shaded" ? `-${pngMode}` : "";
    link.download =
      format === "sculta" ? "sculta-model.sculta" : `sculta-model${modeSuffix}.${format}`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setOpen(false);
  };

  const canOpenMenu = !disabled || Boolean(onExportBackup) || Boolean(scriptCode?.trim());

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        disabled={!canOpenMenu}
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#0F766E] hover:bg-[#0D655E] disabled:opacity-45 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap shrink-0"
      >
        <QiArrowDownBracket size={14} optical className="shrink-0" />
        {t("导出模型", "Export")}
        <QiChevronDown size={14} optical className="opacity-80 shrink-0" />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 mt-2 w-64 bg-white border border-[#DCE0E6] rounded-xl shadow-lg py-1.5 z-40"
        >
          {EXPORT_FORMATS.map((fmt) => {
            const itemDisabled =
              fmt.requiresModel ? disabled : disabled && !scriptCode?.trim();
            return (
              <div key={fmt.id}>
                <button
                  type="button"
                  role="menuitem"
                  disabled={itemDisabled}
                  onClick={() => triggerDownload(fmt.id)}
                  className="w-full px-3.5 py-2 text-left hover:bg-[#F3F4F6] disabled:opacity-45 disabled:cursor-not-allowed disabled:hover:bg-transparent transition-colors flex flex-col"
                >
                  <span className="text-xs font-medium text-[#111827]">
                    {isEn ? fmt.labelEn : fmt.label}
                  </span>
                  <span className="text-[11px] text-[#6B7280]">
                    {isEn ? fmt.descEn : fmt.desc}
                  </span>
                </button>
                {fmt.id === "png" && !disabled && (
                  <div className="px-3.5 pb-2 pt-0.5 space-y-1.5 border-b border-[#EEF0F3]/80">
                    <div className="grid grid-cols-4 gap-1">
                      {PNG_MODE_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setPngMode(opt.id)}
                          className={`py-1 rounded text-[10.5px] font-medium border transition-colors ${
                            pngMode === opt.id
                              ? "bg-[#F0FDFA] text-[#0F766E] border-[#0F766E]/40"
                              : "bg-white text-[#6B7280] border-[#E5E7EB] hover:bg-[#F3F4F6]"
                          }`}
                        >
                          {isEn ? opt.labelEn : opt.label}
                        </button>
                      ))}
                    </div>
                    <label className="flex items-center gap-1.5 text-[11px] text-[#4B5563] cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={pngTransparent}
                        onChange={(e) => setPngTransparent(e.target.checked)}
                        className="rounded border-[#D1D5DB] text-[#0F766E] focus:ring-[#0F766E]"
                      />
                      <span>{t("透明背景（无标注文字）", "Transparent background")}</span>
                    </label>
                  </div>
                )}
              </div>
            );
          })}

          {onExportBackup && (
            <div className="mt-1 pt-1 border-t border-[#EEF0F3]">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onExportBackup();
                  setOpen(false);
                }}
                className="w-full px-3.5 py-2 text-left hover:bg-[#F0FDFA] transition-colors flex items-start gap-2.5"
              >
                <QiFileArrowDown size={15} optical className="text-[#0F766E] shrink-0 mt-0.5" />
                <div className="flex flex-col min-w-0">
                  <span className="text-xs font-medium text-[#0F766E]">
                    {t("导出项目配置备份（JSON）", "Export Project Backup (JSON)")}
                  </span>
                  <span className="text-[11px] text-[#6B7280]">
                    {t("对话历史、脚本代码与单位设置", "Chat history, script, and units")}
                  </span>
                </div>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
