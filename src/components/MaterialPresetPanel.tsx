import { QiDeleteClose, QiRotateCcw } from "qingicon-react";
import { useI18n } from "../lib/i18n";
import type { MaterialStyleMode } from "../lib/stylizedMaterials";

export interface PartMaterialOverride {
  presetId?: string;
  styleMode?: MaterialStyleMode;
  color: string;
  metalness: number;
  roughness: number;
  opacity: number;
}

export interface DepthMapSettings {
  nearOffset: number; // -0.50 .. 0.95 (0 = exact model auto near)
  farOffset: number;  // 0.05 .. 1.50 (1 = exact model auto far)
  invert: boolean;    // false = near white / far black, true = inverted
}

export const DEFAULT_DEPTH_MAP_SETTINGS: DepthMapSettings = {
  nearOffset: 0,
  farOffset: 1,
  invert: false,
};

export interface MaterialPresetDef {
  id: string;
  label: string;
  labelEn: string;
  color: string;
  metalness: number;
  roughness: number;
  opacity: number;
  swatchGradient: string;
  styleMode?: MaterialStyleMode;
}

export const MATERIAL_PRESETS: MaterialPresetDef[] = [
  {
    id: "original_color",
    label: "原色",
    labelEn: "Original",
    color: "#C8CFD6",
    metalness: 0.14,
    roughness: 0.56,
    opacity: 1,
    swatchGradient: "linear-gradient(135deg, #0F766E 0%, #3B82F6 38%, #F59E0B 72%, #EF4444 100%)",
  },
  {
    id: "grayscale_map",
    label: "灰度图",
    labelEn: "Grayscale",
    color: "#94A3B8",
    metalness: 0.04,
    roughness: 0.62,
    opacity: 1,
    swatchGradient: "linear-gradient(135deg, #F8FAFC 0%, #94A3B8 52%, #1E293B 100%)",
    styleMode: "grayscale",
  },
  {
    id: "depth_map",
    label: "深度图",
    labelEn: "Depth",
    color: "#E2E8F0",
    metalness: 0,
    roughness: 1,
    opacity: 1,
    swatchGradient: "linear-gradient(135deg, #FFFFFF 0%, #CBD5E1 35%, #475569 72%, #0B1120 100%)",
    styleMode: "depth",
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

export const STYLIZED_MATERIAL_PRESETS: MaterialPresetDef[] = [
  {
    id: "npr_non_realistic",
    label: "非真实性材质",
    labelEn: "NPR",
    color: "#5EA6A0",
    metalness: 0.02,
    roughness: 0.85,
    opacity: 1,
    swatchGradient: "linear-gradient(135deg, #99F6E4 0%, #99F6E4 38%, #0F766E 38%, #0F766E 74%, #134E4A 74%, #134E4A 100%)",
    styleMode: "npr",
  },
  {
    id: "anime_2d",
    label: "2D动画",
    labelEn: "2D Anime",
    color: "#5CB8F0",
    metalness: 0,
    roughness: 0.88,
    opacity: 1,
    swatchGradient: "linear-gradient(135deg, #F0F9FF 0%, #F0F9FF 45%, #38BDF8 45%, #38BDF8 78%, #0369A1 78%, #0369A1 100%)",
    styleMode: "anime",
  },
  {
    id: "hand_drawn",
    label: "手绘感",
    labelEn: "Hand-Drawn",
    color: "#D8CBB4",
    metalness: 0,
    roughness: 0.96,
    opacity: 1,
    swatchGradient: "repeating-linear-gradient(-45deg, #F7F3EA 0px, #F7F3EA 3px, #5C554C 3px, #5C554C 4px)",
    styleMode: "sketch",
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
  depthSettings: DepthMapSettings;
  depthAutoRange: { near: number; far: number } | null;
  onDepthSettingsChange: (patch: Partial<DepthMapSettings>) => void;
  onAutoFitDepth: () => void;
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
  depthSettings,
  depthAutoRange,
  onDepthSettingsChange,
  onAutoFitDepth,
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
  const isDepthMode = current?.styleMode === "depth";
  const isGrayscaleMode = current?.styleMode === "grayscale";
  const showDepthControls = isDepthMode || isGrayscaleMode;
  const isCustomClip =
    Math.abs(depthSettings.nearOffset) > 0.005 ||
    Math.abs(depthSettings.farOffset - 1) > 0.005;
  const autoSpan = depthAutoRange ? Math.max(depthAutoRange.far - depthAutoRange.near, 0.01) : 1;
  const effectiveNear = depthAutoRange
    ? Math.max(0.01, depthAutoRange.near + depthSettings.nearOffset * autoSpan)
    : null;
  const effectiveFar =
    depthAutoRange && effectiveNear !== null
      ? Math.max(effectiveNear + 0.01, depthAutoRange.near + depthSettings.farOffset * autoSpan)
      : null;
  const formatDist = (val: number | null) =>
    val === null ? "--" : val >= 100 ? val.toFixed(0) : val >= 10 ? val.toFixed(1) : val.toFixed(2);

  return (
    <div className="w-[318px] max-h-[min(calc(100vh-120px),600px)] flex flex-col bg-white border border-[#DCE0E6] rounded-xl shadow-lg overflow-hidden z-30 text-xs select-none">
      {/* Header (pinned above scrollable body) */}
      <div className="shrink-0 flex items-center justify-between gap-2 px-3 pt-3 pb-2.5 border-b border-[#EEF0F3]">
        <div className="min-w-0">
          <div className="text-[12.5px] font-semibold text-[#111827] leading-tight">
            {t("材质与颜色", "Materials & Color")}
          </div>
          <div className="text-[11px] text-[#6B7280] truncate mt-0.5">
            {t(`作用对象：${targetLabel}`, `Target: ${targetLabel}`)}
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            disabled={!hasTargetOverride && overrideCount === 0}
            onClick={() => {
              if (hasTargetOverride) onResetTarget();
              else onResetAll();
            }}
            className="flex items-center gap-1 px-2 h-6 rounded-md border border-[#DCE0E6] bg-[#F8F9FB] hover:bg-[#F0FDFA] hover:border-[#0F766E]/60 hover:text-[#0F766E] text-[10.5px] font-medium text-[#374151] disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
            title={t("恢复默认材质与颜色", "Restore default materials & color")}
            aria-label={t("恢复默认材质与颜色", "Restore default materials & color")}
          >
            <QiRotateCcw size={11} optical className="shrink-0" />
            <span>{t("恢复默认", "Reset")}</span>
          </button>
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
      </div>

      {/* Scrollable body with hidden scrollbar */}
      <div className="flex-1 min-h-0 overflow-y-auto chat-scrollbar-hidden overscroll-contain px-3 py-3 space-y-3">
        {/* PBR & View Material Presets */}
        <div className="space-y-1.5">
        <div className="text-[11px] font-medium text-[#6B7280]">
          {t("常用材质", "Presets")}
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {MATERIAL_PRESETS.map((preset) => {
            const active =
              preset.id === "original_color"
                ? !hasTargetOverride
                : current?.presetId === preset.id ||
                  (Boolean(preset.styleMode) && current?.styleMode === preset.styleMode);
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onApplyPreset(preset)}
                aria-pressed={active}
                className={`flex items-center gap-1.5 px-1.5 py-1.5 rounded-lg border text-left transition-all duration-200 min-w-0 ${
                  active
                    ? "border-[#0F766E] bg-[#F0FDFA] text-[#0F766E] shadow-xs"
                    : "border-[#E5E7EB] bg-[#F8F9FB] text-[#374151] hover:border-[#CBD2D9] hover:bg-white"
                }`}
                title={
                  preset.id === "original_color"
                    ? t("还原模型原始材质与颜色", "Restore model original material & color")
                    : preset.styleMode === "grayscale"
                      ? t("切换至灰度图实时渲染", "Switch to live grayscale map")
                      : preset.styleMode === "depth"
                        ? t("切换至深度图实时渲染（近白远暗）", "Switch to live depth map (near bright, far dark)")
                        : `${isEn ? preset.labelEn : preset.label} · M ${Math.round(preset.metalness * 100)}% / R ${Math.round(preset.roughness * 100)}%`
                }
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

      {/* Depth / Grayscale Dynamic Range & Inversion Controls */}
      {showDepthControls && (
        <div className="rounded-lg border border-[#E5E7EB] bg-[#F8F9FB] p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-semibold text-[#374151] whitespace-nowrap">
              {isDepthMode
                ? t("深度裁剪与反转", "Depth Range & Invert")
                : t("灰度反转控制", "Grayscale Invert")}
            </span>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => onDepthSettingsChange({ invert: !depthSettings.invert })}
                aria-pressed={depthSettings.invert}
                className={`px-1.5 h-5 rounded border text-[10px] font-medium transition-colors whitespace-nowrap ${
                  depthSettings.invert
                    ? "border-[#0F766E] bg-[#0F766E] text-white"
                    : "border-[#DCE0E6] bg-white text-[#374151] hover:border-[#0F766E]/60 hover:text-[#0F766E]"
                }`}
                title={t("反转黑白映射方向", "Invert black/white polarity")}
              >
                {t("黑白反转", "Invert")}
              </button>
              {isDepthMode && (
                <button
                  type="button"
                  disabled={!isCustomClip}
                  onClick={onAutoFitDepth}
                  className="px-1.5 h-5 rounded border border-[#DCE0E6] bg-white hover:border-[#0F766E]/60 hover:text-[#0F766E] text-[10px] font-medium text-[#374151] disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
                  title={t("自动适配模型当前视角深度范围", "Auto-fit near/far clip to model")}
                >
                  {t("自动适配", "Auto Fit")}
                </button>
              )}
            </div>
          </div>

          {/* Live polarity indicator bar */}
          <div className="flex items-center gap-1.5">
            <span className="text-[9.5px] text-[#6B7280] shrink-0">
              {isDepthMode
                ? depthSettings.invert
                  ? t("近黑", "Near")
                  : t("近白", "Near")
                : depthSettings.invert
                  ? t("亮→暗", "Light")
                  : t("暗→亮", "Dark")}
            </span>
            <div
              aria-hidden="true"
              className="flex-1 h-2 rounded-full border border-black/10"
              style={{
                background: depthSettings.invert
                  ? "linear-gradient(90deg, #09090B 0%, #71717A 50%, #FFFFFF 100%)"
                  : "linear-gradient(90deg, #FFFFFF 0%, #71717A 50%, #09090B 100%)",
              }}
            />
            <span className="text-[9.5px] text-[#6B7280] shrink-0">
              {isDepthMode
                ? depthSettings.invert
                  ? t("远白", "Far")
                  : t("远黑", "Far")
                : depthSettings.invert
                  ? t("暗", "Dark")
                  : t("亮", "Light")}
            </span>
          </div>

          {isDepthMode && (
            <div className="space-y-1.5 pt-0.5">
              <label className="block space-y-0.5">
                <div className="flex items-center justify-between text-[10.5px] text-[#4B5563] tabular-nums">
                  <span>{t("近裁剪面 (Near)", "Near clip")}</span>
                  <span className="font-mono text-[#111827]">
                    {formatDist(effectiveNear)}
                    <span className="text-[#9CA3AF] ml-1">
                      ({depthSettings.nearOffset >= 0 ? "+" : ""}
                      {Math.round(depthSettings.nearOffset * 100)}%)
                    </span>
                  </span>
                </div>
                <input
                  type="range"
                  min={-50}
                  max={95}
                  step={1}
                  value={Math.round(depthSettings.nearOffset * 100)}
                  onChange={(e) => {
                    const nextNear = Number(e.target.value) / 100;
                    const clampedNear = Math.min(nextNear, depthSettings.farOffset - 0.05);
                    onDepthSettingsChange({ nearOffset: Number(clampedNear.toFixed(2)) });
                  }}
                  className="w-full h-1.5 accent-[#0F766E] cursor-pointer"
                />
              </label>

              <label className="block space-y-0.5">
                <div className="flex items-center justify-between text-[10.5px] text-[#4B5563] tabular-nums">
                  <span>{t("远裁剪面 (Far)", "Far clip")}</span>
                  <span className="font-mono text-[#111827]">
                    {formatDist(effectiveFar)}
                    <span className="text-[#9CA3AF] ml-1">
                      ({Math.round(depthSettings.farOffset * 100)}%)
                    </span>
                  </span>
                </div>
                <input
                  type="range"
                  min={5}
                  max={150}
                  step={1}
                  value={Math.round(depthSettings.farOffset * 100)}
                  onChange={(e) => {
                    const nextFar = Number(e.target.value) / 100;
                    const clampedFar = Math.max(nextFar, depthSettings.nearOffset + 0.05);
                    onDepthSettingsChange({ farOffset: Number(clampedFar.toFixed(2)) });
                  }}
                  className="w-full h-1.5 accent-[#0F766E] cursor-pointer"
                />
              </label>
            </div>
          )}
        </div>
      )}

      {/* Stylized Material Presets (Live GLSL Shaders) */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-[#6B7280]">
            {t("风格化材质", "Stylized")}
          </span>
          <span className="text-[10px] text-[#0F766E]">
            {t("实时渲染", "Live Shader")}
          </span>
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {STYLIZED_MATERIAL_PRESETS.map((preset) => {
            const active =
              current?.presetId === preset.id ||
              (Boolean(preset.styleMode) && current?.styleMode === preset.styleMode);
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onApplyPreset(preset)}
                aria-pressed={active}
                className={`flex items-center gap-1.5 px-1.5 py-1.5 rounded-lg border text-left transition-all duration-200 min-w-0 ${
                  active
                    ? "border-[#0F766E] bg-[#F0FDFA] text-[#0F766E] shadow-xs"
                    : "border-[#E5E7EB] bg-[#F8F9FB] text-[#374151] hover:border-[#0F766E]/55 hover:bg-white"
                }`}
                title={t(
                  `切换至${preset.label}（点击实时预览）`,
                  `Switch to ${preset.labelEn} (live preview)`,
                )}
              >
                <span
                  aria-hidden="true"
                  className="w-3.5 h-3.5 rounded-full shrink-0 border border-black/15 transition-transform duration-200"
                  style={{
                    background: preset.swatchGradient,
                    transform: active ? "scale(1.1)" : "scale(1)",
                  }}
                />
                <span className="text-[10.5px] font-medium whitespace-nowrap">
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

      {/* Footer actions (top header already holds Reset Default) */}
      {overrideCount > 0 && (
        <div className="flex items-center justify-end gap-2 pt-1.5 border-t border-[#EEF0F3]">
          <button
            type="button"
            onClick={onResetAll}
            className="px-2 py-1 text-[11px] font-medium text-[#B45309] hover:bg-[#FEF3C7] rounded-md transition-colors whitespace-nowrap"
          >
            {t(`全部重置 (${overrideCount})`, `Reset all (${overrideCount})`)}
          </button>
        </div>
      )}
      </div>
    </div>
  );
}
