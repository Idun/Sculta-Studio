import { useEffect, useRef, useState } from "react";
import {
  QiArrowDownBracket,
  QiArrowUpBracket,
  QiChevronDown,
  QiFileArrowDown,
} from "qingicon-react";
import { buildBobExportUrl, convertBobAsset } from "../lib/bobApi";
import { useI18n } from "../lib/i18n";

const BOB_EXTRA_FORMATS = ["usda", "off", "amf", "x3d", "wrl"] as const;
const BOB_CONVERT_TARGETS = ["glb", "step", "usdz", "3mf", "stl", "obj", "ply", "dae"] as const;
const BOB_CONVERT_UNITS = ["", "mm", "cm", "m", "in", "ft"] as const;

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
    id: "step",
    format: "step",
    scene: true,
    label: "STEP 工程文件 (.step)",
    labelEn: "STEP CAD File (.step)",
    desc: "CAD 通用实体交换格式",
    descEn: "Standard CAD exchange format",
    requiresModel: true,
  },
  {
    id: "usdz",
    format: "usdz",
    scene: true,
    label: "USDZ AR 预览 (.usdz)",
    labelEn: "USDZ AR Package (.usdz)",
    desc: "适用于移动端与 AR 快速预览",
    descEn: "Ready for mobile & AR preview",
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
    id: "ply",
    format: "ply",
    scene: true,
    label: "PLY 网格文件 (.ply)",
    labelEn: "PLY Mesh (.ply)",
    desc: "科研与点云处理常用格式",
    descEn: "Common mesh & scan format",
    requiresModel: true,
  },
  {
    id: "dae",
    format: "dae",
    scene: true,
    label: "DAE 场景交换 (.dae)",
    labelEn: "Collada DAE (.dae)",
    desc: "跨软件层级与材质交换",
    descEn: "Collada scene interchange",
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
  const [showConvert, setShowConvert] = useState(false);
  const [convertTarget, setConvertTarget] = useState<string>("step");
  const [convertFrom, setConvertFrom] = useState<string>("");
  const [convertTo, setConvertTo] = useState<string>("");
  const [convertBusy, setConvertBusy] = useState(false);
  const [convertStatus, setConvertStatus] = useState<string | null>(null);
  const convertInputRef = useRef<HTMLInputElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const handleConvertFile = async (file: File) => {
    setConvertBusy(true);
    setConvertStatus(null);
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error(t("读取文件失败", "Failed to read file")));
        reader.readAsDataURL(file);
      });
      const res = await convertBobAsset({
        filename: file.name,
        contentBase64: base64,
        outputFormat: convertTarget,
        fromUnit: convertFrom || undefined,
        toUnit: convertTo || undefined,
      });
      const binary = atob(res.dataBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      const blob = new Blob([bytes], { type: res.mimeType });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = res.filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setConvertStatus(t(`已转换：${res.filename}`, `Converted: ${res.filename}`));
    } catch (err) {
      setConvertStatus(
        err instanceof Error ? err.message : t("格式转换失败", "Conversion failed")
      );
    } finally {
      setConvertBusy(false);
    }
  };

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

          {!disabled && (
            <div className="px-3.5 py-2 border-t border-[#EEF0F3]">
              <div className="text-[10.5px] text-[#6B7280] mb-1.5">
                {t("其他格式导出", "More formats")}
              </div>
              <div className="flex flex-wrap gap-1">
                {BOB_EXTRA_FORMATS.map((ext) => (
                  <button
                    key={ext}
                    type="button"
                    onClick={() => {
                      const url = buildBobExportUrl(ext, { scene: true, download: true });
                      const link = document.createElement("a");
                      link.href = url;
                      link.download = `bob-model.${ext}`;
                      document.body.appendChild(link);
                      link.click();
                      document.body.removeChild(link);
                      setOpen(false);
                    }}
                    className="px-2 py-0.5 rounded border border-[#DCE0E6] bg-white hover:bg-[#F0FDFA] hover:border-[#0F766E]/40 hover:text-[#0F766E] text-[10.5px] font-mono uppercase text-[#4B5563] transition-colors"
                  >
                    .{ext}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="mt-1 pt-1 border-t border-[#EEF0F3] px-3.5 pb-1.5">
            <button
              type="button"
              onClick={() => setShowConvert((v) => !v)}
              className="w-full py-1.5 text-left text-xs font-medium text-[#374151] hover:text-[#0F766E] flex items-center justify-between transition-colors"
            >
              <span>{t("本地文件格式/单位转换", "Convert Local Mesh / Units")}</span>
              <span className="text-[10.5px] text-[#9CA3AF]">{showConvert ? "−" : "+"}</span>
            </button>
            {showConvert && (
              <div className="mt-1.5 space-y-2 pb-1">
                <input
                  ref={convertInputRef}
                  type="file"
                  accept=".glb,.stl,.obj,.3mf,.ply,.off,.step,.dae"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) void handleConvertFile(file);
                  }}
                />
                <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                  <select
                    value={convertTarget}
                    onChange={(e) => setConvertTarget(e.target.value)}
                    aria-label={t("目标格式", "Target format")}
                    className="rounded border border-[#DCE0E6] px-1.5 py-1 bg-white text-[#111827] font-mono uppercase"
                  >
                    {BOB_CONVERT_TARGETS.map((f) => (
                      <option key={f} value={f}>
                        .{f}
                      </option>
                    ))}
                  </select>
                  <select
                    value={convertFrom}
                    onChange={(e) => setConvertFrom(e.target.value)}
                    aria-label={t("源单位", "From unit")}
                    className="rounded border border-[#DCE0E6] px-1.5 py-1 bg-white text-[#374151]"
                  >
                    {BOB_CONVERT_UNITS.map((u) => (
                      <option key={`from-${u}`} value={u}>
                        {u || t("原单位", "Auto")}
                      </option>
                    ))}
                  </select>
                  <select
                    value={convertTo}
                    onChange={(e) => setConvertTo(e.target.value)}
                    aria-label={t("目标单位", "To unit")}
                    className="rounded border border-[#DCE0E6] px-1.5 py-1 bg-white text-[#374151]"
                  >
                    {BOB_CONVERT_UNITS.map((u) => (
                      <option key={`to-${u}`} value={u}>
                        {u || t("不变", "Keep")}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  disabled={convertBusy}
                  onClick={() => convertInputRef.current?.click()}
                  className="w-full py-1.5 rounded-md border border-[#0F766E]/40 bg-[#F0FDFA] text-[#0F766E] text-[11.5px] font-medium hover:bg-[#CCFBF1]/60 disabled:opacity-50 transition-colors"
                >
                  {convertBusy
                    ? t("转换中...", "Converting...")
                    : t("选择文件并转换下载", "Select File & Convert")}
                </button>
                {convertStatus && (
                  <p className="text-[10.5px] text-[#4B5563] break-all">{convertStatus}</p>
                )}
              </div>
            )}
          </div>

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
