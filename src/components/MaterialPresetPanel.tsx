import { QiDeleteClose, QiRotateCcw } from "qingicon-react";
import { useI18n } from "../lib/i18n";

export interface PartMaterialOverride {
  presetId?: string;
  color: string;
  metalness: number;
  roughness: number;
  opacity: number;
}

export interface MaterialPresetDef {
  id: string;
  label: string;
  labelEn: string;
  color: string;
  metalness: number;
  roughness: number;
  opacity: number;
  swatchGradient: string;
}

export const MATERIAL_PRESETS: MaterialPresetDef[] = [
  {
    id: "brushed_aluminum",
    label: "拉丝铝",
    labelEn: "Aluminum",
    color: "#C8CFD6",
    metalness: 0.9,
    roughness: 0.28,
    opacity: 1,
    swatchGradient: "linear-gradient(135deg, #EEF2F5 0%, #B8C2CC 48%, #8F9AA6 100%)",
  },
  {
    id: "anodized_black",
    label: "阳极黑",
    labelEn: "Anodized",
    color: "#252A32",
    metalness: 0.78,
    roughness: 0.32,
    opacity: 1,
    swatchGradient: "linear-gradient(135deg, #4B5563 0%, #252A32 52%, #111827 100%)",
  },
  {
    id: "polished_steel",
    label: "抛光钢",
    labelEn: "Steel",
    color: "#D7DCE2",
    metalness: 0.96,
    roughness: 0.14,
    opacity: 1,
    swatchGradient: "linear-gradient(135deg, #FFFFFF 0%, #D1D8E0 45%, #7B8794 100%)",
  },
  {
    id: "brass",
    label: "黄铜",
    labelEn: "Brass",
    color: "#C9A24B",
    metalness: 0.92,
    roughness: 0.24,
    opacity: 1,
    swatchGradient: "linear-gradient(135deg, #F3DC96 0%, #C9A24B 52%, #8C6A1D 100%)",
  },
  {
    id: "copper",
    label: "红铜",
    labelEn: "Copper",
    color: "#C57551",
    metalness: 0.9,
    roughness: 0.26,
    opacity: 1,
    swatchGradient: "linear-gradient(135deg, #F0B697 0%, #C57551 50%, #864328 100%)",
  },
  {
    id: "titanium",
    label: "钛灰",
    labelEn: "Titanium",
    color: "#7D858E",
    metalness: 0.85,
    roughness: 0.3,
    opacity: 1,
    swatchGradient: "linear-gradient(135deg, #B5BDC6 0%, #7D858E 52%, #4D555E 100%)",
  },
  {
    id: "matte_abs",
    label: "哑光 ABS",
    labelEn: "Matte ABS",
    color: "#E5E7EB",
    metalness: 0.04,
    roughness: 0.62,
    opacity: 1,
    swatchGradient: "linear-gradient(135deg, #F3F4F6 0%, #D1D5DB 100%)",
  },
  {
    id: "gloss_white",
    label: "烤漆白",
    labelEn: "Gloss White",
    color: "#F5F6F7",
    metalness: 0.06,
    roughness: 0.18,
    opacity: 1,
    swatchGradient: "linear-gradient(135deg, #FFFFFF 0%, #F1F5F9 55%, #D8E0E8 100%)",
  },
  {
    id: "rubber",
    label: "橡胶",
    labelEn: "Rubber",
    color: "#2E3136",
    metalness: 0.02,
    roughness: 0.88,
    opacity: 1,
    swatchGradient: "linear-gradient(135deg, #43474E 0%, #24272B 100%)",
  },
  {
    id: "ceramic",
    label: "陶瓷",
    labelEn: "Ceramic",
    color: "#EEEAE2",
    metalness: 0.02,
    roughness: 0.16,
    opacity: 1,
    swatchGradient: "linear-gradient(135deg, #FFFDF9 0%, #EAE4D8 58%, #D6CEC0 100%)",
  },
  {
    id: "oak_wood",
    label: "原木",
    labelEn: "Oak Wood",
    color: "#B58A5E",
    metalness: 0,
    roughness: 0.72,
    opacity: 1,
    swatchGradient: "linear-gradient(135deg, #CFA87E 0%, #B58A5E 55%, #8B643E 100%)",
  },
  {
    id: "clear_glass",
    label: "透明玻璃",
    labelEn: "Glass",
    color: "#CDEBF2",
    metalness: 0.08,
    roughness: 0.08,
    opacity: 0.42,
    swatchGradient: "linear-gradient(135deg, rgba(255,255,255,0.92) 0%, rgba(165,221,235,0.68) 55%, rgba(110,185,205,0.5) 100%)",
  },
];

export const COLOR_SWATCHES: Array<{ hex: string; label: string; labelEn: string }> = [
  { hex: "#F5F6F7", label: "雾白", labelEn: "Mist White" },
  { hex: "#C8CFD6", label: "银灰", labelEn: "Silver" },
  { hex: "#64748B", label: "石板灰", labelEn: "Slate" },
  { hex: "#252A32", label: "曜石黑", labelEn: "Charcoal" },
  { hex: "#0F766E", label: "青黛绿", labelEn: "Teal" },
  { hex: "#3B6E9C", label: "钢蓝", labelEn: "Steel Blue" },
  { hex: "#4F5D8C", label: "靛蓝", labelEn: "Indigo" },
  { hex: "#5B8A72", label: "鼠尾草绿", labelEn: "Sage" },
  { hex: "#C9A24B", label: "琥珀金", labelEn: "Gold" },
  { hex: "#C26D4E", label: "陶土橙", labelEn: "Terracotta" },
  { hex: "#B84242", label: "砖红", labelEn: "Crimson" },
  { hex: "#8B643E", label: "胡桃棕", labelEn: "Walnut" },
];

interface MaterialPresetPanelProps {
  targetLabel: string;
  current: PartMaterialOverride | null;
  hasTargetOverride: boolean;
  overrideCount: number;
  onApplyPreset: (preset: MaterialPresetDef) => void;
  onApplyPatch: (patch: Partial<PartMaterialOverride>) => void;
  onResetTarget: () => void;
  onResetAll: () => void;
  onClose?: () => void;
}

export function MaterialPresetPanel({
  targetLabel,
  current,
  hasTargetOverride,
  overrideCount,
  onApplyPreset,
  onApplyPatch,
  onResetTarget,
  onResetAll,
  onClose,
}: MaterialPresetPanelProps) {
  const { isEn, t } = useI18n();
  const activeColor = (current?.color || "#C8CFD6").toUpperCase();
  const activeMetalness = current?.metalness ?? 0.14;
  const activeRoughness = current?.roughness ?? 0.56;
  const activeOpacity = current?.opacity ?? 1;

  return (
    <div className="w-[264px] bg-white border border-[#DCE0E6] rounded-xl shadow-lg p-3 z-30 space-y-3 text-xs select-none">
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[12.5px] font-semibold text-[#111827] leading-tight">
            {t("材质与颜色", "Materials & Color")}
          </div>
          <div className="text-[11px] text-[#6B7280] truncate mt-0.5">
            {t(`作用对象：${targetLabel}`, `Target: ${targetLabel}`)}
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="flex items-center justify-center w-6 h-6 rounded-md text-[#6B7280] hover:text-[#111827] hover:bg-[#F3F4F6] transition-colors shrink-0"
            aria-label={t("关闭材质面板", "Close materials panel")}
          >
            <QiDeleteClose size={14} optical />
          </button>
        )}
      </div>

      {/* PBR Material Presets */}
      <div className="space-y-1.5">
        <div className="text-[11px] font-medium text-[#6B7280]">
          {t("常用材质", "Presets")}
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {MATERIAL_PRESETS.map((preset) => {
            const active = current?.presetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onApplyPreset(preset)}
                className={`flex items-center gap-1.5 px-1.5 py-1.5 rounded-lg border text-left transition-colors min-w-0 ${
                  active
                    ? "border-[#0F766E] bg-[#F0FDFA] text-[#0F766E]"
                    : "border-[#E5E7EB] bg-[#F8F9FB] text-[#374151] hover:border-[#CBD2D9] hover:bg-white"
                }`}
                title={`${isEn ? preset.labelEn : preset.label} · M ${Math.round(preset.metalness * 100)}% / R ${Math.round(preset.roughness * 100)}%`}
              >
                <span
                  aria-hidden="true"
                  className="w-4 h-4 rounded-full shrink-0 border border-black/15 shadow-inner"
                  style={{ background: preset.swatchGradient }}
                />
                <span className="text-[10.5px] font-medium truncate">
                  {isEn ? preset.labelEn : preset.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Color Swatches */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-[#6B7280]">
            {t("颜色色板", "Colors")}
          </span>
          <label
            className="flex items-center gap-1.5 text-[10.5px] font-mono text-[#4B5563] cursor-pointer hover:text-[#111827]"
            title={t("自定义颜色", "Custom color")}
          >
            <span>{activeColor}</span>
            <input
              type="color"
              value={activeColor.length === 7 ? activeColor : "#C8CFD6"}
              onChange={(e) =>
                onApplyPatch({ color: e.target.value.toUpperCase(), presetId: undefined })
              }
              className="w-4 h-4 p-0 border border-[#CBD2D9] rounded cursor-pointer bg-transparent"
              aria-label={t("选择自定义颜色", "Pick custom color")}
            />
          </label>
        </div>
        <div className="grid grid-cols-6 gap-1.5">
          {COLOR_SWATCHES.map((swatch) => {
            const active = activeColor === swatch.hex.toUpperCase();
            return (
              <button
                key={swatch.hex}
                type="button"
                onClick={() => onApplyPatch({ color: swatch.hex, presetId: undefined })}
                title={isEn ? swatch.labelEn : swatch.label}
                aria-label={isEn ? swatch.labelEn : swatch.label}
                className={`h-6 w-full rounded-md border transition-transform hover:scale-105 ${
                  active
                    ? "border-[#0F766E] ring-2 ring-[#0F766E]/30"
                    : "border-black/15"
                }`}
                style={{ backgroundColor: swatch.hex }}
              />
            );
          })}
        </div>
      </div>

      {/* Surface Sliders */}
      <div className="space-y-2 pt-1 border-t border-[#EEF0F3]">
        <label className="block space-y-1">
          <div className="flex items-center justify-between text-[11px] text-[#4B5563] tabular-nums">
            <span>{t("金属度", "Metalness")}</span>
            <span className="font-mono text-[#111827]">{Math.round(activeMetalness * 100)}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(activeMetalness * 100)}
            onChange={(e) =>
              onApplyPatch({ metalness: Number(e.target.value) / 100, presetId: undefined })
            }
            className="w-full h-1.5 accent-[#0F766E] cursor-pointer"
          />
        </label>

        <label className="block space-y-1">
          <div className="flex items-center justify-between text-[11px] text-[#4B5563] tabular-nums">
            <span>{t("粗糙度", "Roughness")}</span>
            <span className="font-mono text-[#111827]">{Math.round(activeRoughness * 100)}%</span>
          </div>
          <input
            type="range"
            min={4}
            max={100}
            value={Math.round(activeRoughness * 100)}
            onChange={(e) =>
              onApplyPatch({ roughness: Number(e.target.value) / 100, presetId: undefined })
            }
            className="w-full h-1.5 accent-[#0F766E] cursor-pointer"
          />
        </label>

        <label className="block space-y-1">
          <div className="flex items-center justify-between text-[11px] text-[#4B5563] tabular-nums">
            <span>{t("不透明度", "Opacity")}</span>
            <span className="font-mono text-[#111827]">{Math.round(activeOpacity * 100)}%</span>
          </div>
          <input
            type="range"
            min={15}
            max={100}
            value={Math.round(activeOpacity * 100)}
            onChange={(e) =>
              onApplyPatch({ opacity: Number(e.target.value) / 100, presetId: undefined })
            }
            className="w-full h-1.5 accent-[#0F766E] cursor-pointer"
          />
        </label>
      </div>

      {/* Footer actions */}
      <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[#EEF0F3]">
        <button
          type="button"
          disabled={!hasTargetOverride}
          onClick={onResetTarget}
          className="flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6] rounded-md transition-colors disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
        >
          <QiRotateCcw size={12} optical className="shrink-0" />
          <span>{t("恢复默认", "Reset target")}</span>
        </button>
        {overrideCount > 0 && (
          <button
            type="button"
            onClick={onResetAll}
            className="px-2 py-1 text-[11px] font-medium text-[#B45309] hover:bg-[#FEF3C7] rounded-md transition-colors whitespace-nowrap"
          >
            {t(`全部重置 (${overrideCount})`, `Reset all (${overrideCount})`)}
          </button>
        )}
      </div>
    </div>
  );
}
