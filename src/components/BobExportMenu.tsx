import { useEffect, useRef, useState } from "react";
import {
  QiArrowDownBracket,
  QiArrowUpBracket,
  QiChevronDown,
  QiFileArrowDown,
} from "qingicon-react";
import { buildBobExportUrl } from "../lib/bobApi";
import { useI18n } from "../lib/i18n";

interface BobExportMenuProps {
  disabled: boolean;
  scriptCode?: string;
  onImportClick?: () => void;
  onExportBackup?: () => void;
}

const BOB_EXPORT_FORMATS: Array<{
  id: string;
  format: string;
  label: string;
  labelEn: string;
  desc: string;
  descEn: string;
  scene?: boolean;
  quality?: "preview" | "high";
  view?: string;
  size?: number;
  requiresModel: boolean;
}> = [
  {
    id: "pipe",
    format: "pipe",
    label: "Bob-Pipe 源码 (.pipe)",
    labelEn: "Bob-Pipe Source (.pipe)",
    desc: "Bob 原生参数化建模脚本",
    descEn: "Native Bob parametric script",
    requiresModel: false,
  },
  {
    id: "glb-scene",
    format: "glb",
    scene: true,
    label: "GLB 完整场景 (.glb)",
    labelEn: "GLB Full Scene (.glb)",
    desc: "含全部零件、材质、灯光、相机与动画",
    descEn: "All parts, materials, lights, camera & clips",
    requiresModel: true,
  },
  {
    id: "glb-part",
    format: "glb",
    scene: false,
    label: "GLB 末尾零件 (.glb)",
    labelEn: "GLB Last Part (.glb)",
    desc: "仅导出最后一个零件或绑定骨骼模型",
    descEn: "Last part or rigged assembly only",
    requiresModel: true,
  },
  {
    id: "3mf",
    format: "3mf",
    scene: true,
    label: "3MF 切片文件 (.3mf)",
    labelEn: "3MF Print File (.3mf)",
    desc: "水密实体（mm），保留零件名与颜色",
    descEn: "Watertight mm parts with names & colors",
    requiresModel: true,
  },
  {
    id: "stl",
    format: "stl",
    scene: true,
    label: "STL 网格模型 (.stl)",
    labelEn: "STL Mesh (.stl)",
    desc: "通用三角网格导出",
    descEn: "Standard triangle mesh export",
    requiresModel: true,
  },
  {
    id: "obj",
    format: "obj",
    scene: true,
    label: "OBJ 几何文件 (.obj)",
    labelEn: "OBJ Geometry (.obj)",
    desc: "兼容主流三维工具",
    descEn: "Compatible with major 3D software",
    requiresModel: true,
  },
  {
    id: "svg",
    format: "svg",
    label: "SVG 工程蓝图 (.svg)",
    labelEn: "SVG Blueprint (.svg)",
    desc: "1200×900 四视图尺寸标注矢量图",
    descEn: "1200×900 dimensioned 4-view vector sheet",
    requiresModel: true,
  },
  {
    id: "png-quad",
    format: "png",
    view: "quad",
    size: 768,
    label: "四视图 PNG (.png)",
    labelEn: "Quad View PNG (.png)",
    desc: "等轴测 / 俯视 / 正视 / 右视组合图",
    descEn: "Iso, Top, Front & Right orthographic sheet",
    requiresModel: true,
  },
  {
    id: "png-high",
    format: "png",
    quality: "high",
    label: "PNG 光追渲染 (.png)",
    labelEn: "PNG Path-Traced Render (.png)",
    desc: "Bob 内置 CPU 路径追踪高清图",
    descEn: "High-quality CPU path-traced image",
    requiresModel: true,
  },
  {
    id: "gif",
    format: "gif",
    label: "GIF 动画渲染 (.gif)",
    labelEn: "GIF Animation (.gif)",
    desc: "将 Bob 动画脚本渲染为循环动图",
    descEn: "Looping path-traced animation GIF",
    requiresModel: true,
  },
  {
    id: "y4m",
    format: "y4m",
    label: "Y4M 原始视频 (.y4m)",
    labelEn: "Y4M Raw Video (.y4m)",
    desc: "无损视频流（可用 ffmpeg 转 MP4）",
    descEn: "Raw video stream for ffmpeg encoding",
    requiresModel: true,
  },
];

export function BobExportMenu({
  disabled,
  scriptCode,
  onImportClick,
  onExportBackup,
}: BobExportMenuProps) {
  const { isEn, t } = useI18n();
  const [open, setOpen] = useState(false);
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

  const triggerDownload = (item: (typeof BOB_EXPORT_FORMATS)[number]) => {
    if (item.format === "pipe" && typeof scriptCode === "string" && scriptCode.trim()) {
      const blob = new Blob([`${scriptCode.trim()}\n`], {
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
      setOpen(false);
      return;
    }
    const url = buildBobExportUrl(item.format, {
      scene: item.scene,
      quality: item.quality,
      view: item.view,
      size: item.size,
      download: true,
    });
    const link = document.createElement("a");
    link.href = url;
    link.download =
      item.id === "glb-scene"
        ? "bob-scene.glb"
        : item.id === "svg"
          ? "bob-blueprint.svg"
          : item.id === "png-quad"
            ? "bob-quad.png"
            : `bob-model.${item.format}`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setOpen(false);
  };

  const canOpenMenu =
    !disabled ||
    Boolean(onExportBackup) ||
    Boolean(onImportClick) ||
    Boolean(scriptCode?.trim());

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        disabled={!canOpenMenu}
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#0F766E] hover:bg-[#0D655E] disabled:opacity-45 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap shrink-0"
      >
        <QiArrowDownBracket size={14} optical className="shrink-0" />
        {t("Bob 导出", "Bob Export")}
        <QiChevronDown size={14} optical className="opacity-80 shrink-0" />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 mt-2 w-72 max-h-[75vh] overflow-y-auto bg-white border border-[#DCE0E6] rounded-xl shadow-lg py-1.5 z-40"
        >
          {onImportClick && (
            <div className="mb-1 pb-1 border-b border-[#EEF0F3]">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onImportClick();
                }}
                className="w-full px-3.5 py-2 text-left hover:bg-[#F0FDFA] transition-colors flex items-start gap-2.5"
              >
                <QiArrowUpBracket size={14} optical className="text-[#0F766E] shrink-0 mt-0.5" />
                <div className="flex flex-col min-w-0">
                  <span className="text-xs font-medium text-[#0F766E]">
                    {t("导入 .pipe / .obj / .stl", "Import .pipe / .obj / .stl")}
                  </span>
                  <span className="text-[11px] text-[#6B7280]">
                    {t("载入 Bob 脚本或外部三维网格资产", "Load Bob script or external mesh")}
                  </span>
                </div>
              </button>
            </div>
          )}

          {BOB_EXPORT_FORMATS.map((fmt) => {
            const itemDisabled = fmt.requiresModel ? disabled : disabled && !scriptCode?.trim();
            return (
              <button
                key={fmt.id}
                type="button"
                role="menuitem"
                disabled={itemDisabled}
                onClick={() => triggerDownload(fmt)}
                className="w-full px-3.5 py-2 text-left hover:bg-[#F3F4F6] disabled:opacity-45 disabled:cursor-not-allowed disabled:hover:bg-transparent transition-colors flex flex-col"
              >
                <span className="text-xs font-medium text-[#111827]">
                  {isEn ? fmt.labelEn : fmt.label}
                </span>
                <span className="text-[11px] text-[#6B7280]">
                  {isEn ? fmt.descEn : fmt.desc}
                </span>
              </button>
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
                    {t("对话历史、脚本代码与设置", "Chat history, script & settings")}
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
