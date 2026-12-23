import { useEffect, useMemo, useRef, type PointerEvent as ReactPointerEvent } from "react";
import {
  QiChevronLeft,
  QiChevronRight,
  QiCloudLoop,
  QiDeleteClose,
  QiPause,
  QiPlay,
  QiReplay,
} from "qingicon-react";
import { useI18n } from "../lib/i18n";
import type { SceneAnimationKeyframe, SceneAnimationSpec } from "../types";

export type AnimationSourceId = "spec" | `clip:${number}`;

export interface EmbeddedAnimationClip {
  index: number;
  name: string;
  duration: number;
  keyframeTimes?: number[];
}

const SPEED_OPTIONS = [0.5, 1, 1.5, 2] as const;

interface AnimationPreviewBarProps {
  spec: SceneAnimationSpec | null;
  clips: EmbeddedAnimationClip[];
  activeSource: AnimationSourceId;
  onSourceChange: (source: AnimationSourceId) => void;
  playing: boolean;
  onTogglePlay: () => void;
  onReset: () => void;
  progress: number;
  duration: number;
  onSeek: (progress: number) => void;
  speed: number;
  onSpeedChange: (speed: number) => void;
  loop: boolean;
  onToggleLoop: () => void;
  intensity: number;
  onIntensityChange: (intensity: number) => void;
  partNames: string[];
  onClose: () => void;
}

interface TimelineLane {
  id: string;
  label: string;
  startFrac: number;
  endFrac: number;
  keyframes: Array<{
    time: number;
    frac: number;
    tooltip: string;
  }>;
}

interface KeyframeStopItem {
  id: string;
  time: number;
  frac: number;
  tag: string;
  tooltip: string;
}

function formatTimecode(sec: number): string {
  const safe = Number.isFinite(sec) && sec > 0 ? sec : 0;
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  const mm = String(mins).padStart(2, "0");
  const ss = rem.toFixed(1).padStart(4, "0");
  return `${mm}:${ss}`;
}

function formatTick(sec: number): string {
  if (Math.abs(sec - Math.round(sec)) < 0.01) return `${Math.round(sec)}s`;
  return `${sec.toFixed(1)}s`;
}

function computeRulerTicks(duration: number): number[] {
  const safe = Math.max(duration, 0.5);
  const candidates = [0.25, 0.5, 1, 2, 2.5, 5, 10, 15];
  let step = 1;
  for (const c of candidates) {
    if (safe / c <= 8) {
      step = c;
      break;
    }
  }
  const ticks: number[] = [];
  for (let t = 0; t < safe - step * 0.15; t += step) {
    ticks.push(Number(t.toFixed(2)));
  }
  ticks.push(Number(safe.toFixed(2)));
  return ticks;
}

function describeKeyframe(
  kf: SceneAnimationKeyframe,
  isEn: boolean
): string {
  const parts: string[] = [`${formatTick(kf.time)}`];
  if (kf.position) {
    parts.push(
      `${isEn ? "Pos" : "位移"} [${kf.position.map((v) => Number(v.toFixed(2))).join(", ")}]`
    );
  }
  if (kf.rotation) {
    parts.push(
      `${isEn ? "Rot" : "旋转"} [${kf.rotation.map((v) => Math.round(v)).join("°, ")}°]`
    );
  }
  if (kf.scale !== undefined) {
    const s = Array.isArray(kf.scale)
      ? `[${kf.scale.map((v) => Number(v.toFixed(2))).join(", ")}]`
      : `×${Number(kf.scale.toFixed(2))}`;
    parts.push(`${isEn ? "Scale" : "缩放"} ${s}`);
  }
  return parts.join(" · ");
}

export function AnimationPreviewBar({
  spec,
  clips,
  activeSource,
  onSourceChange,
  playing,
  onTogglePlay,
  onReset,
  progress,
  duration,
  onSeek,
  speed,
  onSpeedChange,
  loop,
  onToggleLoop,
  intensity,
  onIntensityChange,
  partNames,
  onClose,
}: AnimationPreviewBarProps) {
  const { t, locale } = useI18n();
  const isEn = locale === "en";
  const trackAreaRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  // Space toggles play/pause while timeline is open (outside inputs/buttons)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code !== "Space" || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.tagName === "BUTTON" ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      onTogglePlay();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onTogglePlay]);

  const safeDuration = Math.max(duration, 0.1);
  const clampedProgress = Math.max(0, Math.min(1, progress));
  const currentTime = clampedProgress * safeDuration;
  const ticks = useMemo(() => computeRulerTicks(safeDuration), [safeDuration]);

  const sources = useMemo(() => {
    const list: Array<{ id: AnimationSourceId; label: string }> = [];
    if (spec?.enabled) {
      list.push({ id: "spec", label: spec.title || t("场景动画", "Scene animation") });
    }
    for (const c of clips) {
      list.push({ id: `clip:${c.index}`, label: c.name });
    }
    return list;
  }, [spec, clips, t]);

  const modeBadge = useMemo(() => {
    if (activeSource.startsWith("clip:")) {
      return t("GLB 剪辑", "GLB Clip");
    }
    if (!spec) return t("动画", "Animation");
    switch (spec.mode) {
      case "turntable":
        return t("转台", "Turntable");
      case "explode":
        return t("爆炸拆解", "Explode");
      case "assemble":
        return t("逐件装配", "Assemble");
      case "float":
        return t("悬浮", "Float");
      case "custom":
        return t("关键帧", "Keyframes");
    }
  }, [activeSource, spec, t]);

  const showIntensity =
    activeSource === "spec" &&
    spec?.enabled &&
    (spec.mode === "explode" || spec.mode === "assemble");

  const lanes = useMemo<TimelineLane[]>(() => {
    if (activeSource.startsWith("clip:")) {
      const idx = Number(activeSource.slice(5));
      const clip = clips.find((c) => c.index === idx);
      const label = clip?.name || `Clip ${idx + 1}`;
      return [
        {
          id: activeSource,
          label,
          startFrac: 0,
          endFrac: 1,
          keyframes: [
            { time: 0, frac: 0, tooltip: formatTick(0) },
            { time: safeDuration, frac: 1, tooltip: formatTick(safeDuration) },
          ],
        },
      ];
    }

    if (!spec?.enabled) return [];

    if (spec.mode === "custom" && spec.tracks && spec.tracks.length > 0) {
      const grouped = new Map<string, SceneAnimationKeyframe[]>();
      for (const kf of spec.tracks) {
        const key = kf.part && kf.part.trim() ? kf.part.trim() : "__all__";
        const arr = grouped.get(key) || [];
        arr.push(kf);
        grouped.set(key, arr);
      }
      return Array.from(grouped.entries()).map(([key, kfs]) => {
        const sorted = [...kfs].sort((a, b) => a.time - b.time);
        const startFrac = Math.max(0, Math.min(1, sorted[0].time / safeDuration));
        const endFrac = Math.max(
          startFrac,
          Math.min(1, sorted[sorted.length - 1].time / safeDuration)
        );
        return {
          id: key,
          label: key === "__all__" ? t("整体模型", "Model") : key,
          startFrac,
          endFrac,
          keyframes: sorted.map((kf) => ({
            time: kf.time,
            frac: Math.max(0, Math.min(1, kf.time / safeDuration)),
            tooltip: describeKeyframe(kf, isEn),
          })),
        };
      });
    }

    if (spec.mode === "assemble" && partNames.length > 1) {
      const shownParts = partNames.slice(0, 12);
      const total = shownParts.length;
      const windowSize = Math.max(0.32, 1.4 / total);
      const maxStart = Math.max(0, 1 - windowSize);
      return shownParts.map((name, idx) => {
        const startFrac = (idx / Math.max(total - 1, 1)) * maxStart;
        const endFrac = Math.min(1, startFrac + windowSize);
        return {
          id: name,
          label: name,
          startFrac,
          endFrac,
          keyframes: [
            {
              time: startFrac * safeDuration,
              frac: startFrac,
              tooltip: `${name} · ${t("开始", "Start")} ${formatTick(startFrac * safeDuration)}`,
            },
            {
              time: endFrac * safeDuration,
              frac: endFrac,
              tooltip: `${name} · ${t("落位", "Seated")} ${formatTick(endFrac * safeDuration)}`,
            },
          ],
        };
      });
    }

    const singleLabel =
      spec.mode === "turntable"
        ? t("环绕相机", "Orbit Camera")
        : spec.mode === "explode"
          ? t("全部零件", "All Parts")
          : t("整体模型", "Model");

    return [
      {
        id: spec.mode,
        label: singleLabel,
        startFrac: 0,
        endFrac: 1,
        keyframes: [
          { time: 0, frac: 0, tooltip: formatTick(0) },
          { time: safeDuration, frac: 1, tooltip: formatTick(safeDuration) },
        ],
      },
    ];
  }, [activeSource, clips, spec, safeDuration, partNames, t, isEn]);

  const keyframeStops = useMemo<KeyframeStopItem[]>(() => {
    if (activeSource.startsWith("clip:")) {
      const idx = Number(activeSource.slice(5));
      const clip = clips.find((c) => c.index === idx);
      const rawTimes =
        clip?.keyframeTimes && clip.keyframeTimes.length >= 2
          ? clip.keyframeTimes
          : [0, 0.25, 0.5, 0.75, 1].map((f) => Number((f * safeDuration).toFixed(2)));
      const deduped: number[] = [];
      for (const tv of rawTimes) {
        if (deduped.length === 0 || Math.abs(tv - deduped[deduped.length - 1]) > 0.01) {
          deduped.push(tv);
        }
      }
      return deduped.slice(0, 24).map((tv, i) => ({
        id: `clip-kf-${i}`,
        time: tv,
        frac: Math.max(0, Math.min(1, tv / safeDuration)),
        tag: "",
        tooltip: `${t("关键帧", "Keyframe")} ${i + 1} · ${formatTick(tv)}`,
      }));
    }

    if (!spec?.enabled) return [];

    if (spec.mode === "custom" && spec.tracks && spec.tracks.length > 0) {
      return [...spec.tracks]
        .sort((a, b) => a.time - b.time)
        .map((kf, idx) => {
          const partLabel = kf.part && kf.part.trim() ? kf.part.trim() : t("整体", "All");
          const frac = Math.max(0, Math.min(1, kf.time / safeDuration));
          return {
            id: `custom-kf-${idx}`,
            time: kf.time,
            frac,
            tag: partLabel,
            tooltip: `${partLabel} · ${describeKeyframe(kf, isEn)}`,
          };
        });
    }

    if (spec.mode === "assemble" && lanes.length > 1) {
      const items: KeyframeStopItem[] = [];
      for (const lane of lanes) {
        lane.keyframes.forEach((kf, kIdx) => {
          const stage = kIdx === 0 ? t("起", "Start") : t("落", "Seat");
          items.push({
            id: `asm-${lane.id}-${kIdx}`,
            time: kf.time,
            frac: kf.frac,
            tag: `${lane.label}·${stage}`,
            tooltip: kf.tooltip,
          });
        });
      }
      return items.sort((a, b) => a.time - b.time);
    }

    const stageLabels =
      spec.mode === "turntable"
        ? ["0°", "90°", "180°", "270°", "360°"]
        : spec.mode === "explode"
          ? [t("闭合", "Closed"), "25%", "50%", "75%", t("展开", "Exploded")]
          : [t("起始", "Start"), t("波峰", "Peak"), t("中点", "Mid"), t("波谷", "Trough"), t("复位", "Loop")];

    return [0, 0.25, 0.5, 0.75, 1].map((frac, idx) => {
      const tv = Number((frac * safeDuration).toFixed(2));
      return {
        id: `${spec.mode}-stop-${idx}`,
        time: tv,
        frac,
        tag: stageLabels[idx] || "",
        tooltip: `${stageLabels[idx]} · ${formatTick(tv)}`,
      };
    });
  }, [activeSource, clips, spec, lanes, safeDuration, t, isEn]);

  const activeKeyframeIndex = useMemo(() => {
    if (keyframeStops.length === 0) return -1;
    let bestIdx = -1;
    let bestDist = 0.015;
    keyframeStops.forEach((item, idx) => {
      const dist = Math.abs(item.frac - clampedProgress);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = idx;
      }
    });
    return bestIdx;
  }, [keyframeStops, clampedProgress]);

  const jumpToPrevKeyframe = () => {
    if (keyframeStops.length === 0) return;
    if (activeKeyframeIndex > 0) {
      onSeek(keyframeStops[activeKeyframeIndex - 1].frac);
      return;
    }
    for (let i = keyframeStops.length - 1; i >= 0; i--) {
      if (keyframeStops[i].frac < clampedProgress - 0.005) {
        onSeek(keyframeStops[i].frac);
        return;
      }
    }
    onSeek(keyframeStops[0].frac);
  };

  const jumpToNextKeyframe = () => {
    if (keyframeStops.length === 0) return;
    if (activeKeyframeIndex >= 0 && activeKeyframeIndex < keyframeStops.length - 1) {
      onSeek(keyframeStops[activeKeyframeIndex + 1].frac);
      return;
    }
    for (let i = 0; i < keyframeStops.length; i++) {
      if (keyframeStops[i].frac > clampedProgress + 0.005) {
        onSeek(keyframeStops[i].frac);
        return;
      }
    }
    onSeek(keyframeStops[keyframeStops.length - 1].frac);
  };

  const seekFromClientX = (clientX: number) => {
    const el = trackAreaRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const frac = (clientX - rect.left) / rect.width;
    onSeek(Math.max(0, Math.min(1, frac)));
  };

  const handleTrackPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    seekFromClientX(e.clientX);
  };

  const handleTrackPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    seekFromClientX(e.clientX);
  };

  const handleTrackPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const cycleSpeed = () => {
    const idx = SPEED_OPTIONS.indexOf(speed as (typeof SPEED_OPTIONS)[number]);
    const next = SPEED_OPTIONS[(idx + 1) % SPEED_OPTIONS.length];
    onSpeedChange(next);
  };

  return (
    <div
      className="w-[min(640px,calc(100vw-250px))] min-w-[320px] bg-white/95 backdrop-blur-md border border-[#DCE0E6] rounded-xl shadow-[0_12px_32px_rgba(15,23,42,0.12)] overflow-hidden flex flex-col"
      role="region"
      aria-label={t("动画时间轴预览", "Animation timeline preview")}
    >
      {/* Top transport & metadata toolbar */}
      <div className="px-3 py-2 flex items-center justify-between gap-2 border-b border-[#EEF0F3] flex-wrap">
        <div className="flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            onClick={onTogglePlay}
            className="w-7 h-7 shrink-0 inline-flex items-center justify-center rounded-lg bg-[#0F766E] hover:bg-[#0D9488] text-white transition-colors"
            title={
              playing
                ? t("暂停（空格）", "Pause (Space)")
                : t("播放（空格）", "Play (Space)")
            }
            aria-label={playing ? t("暂停", "Pause") : t("播放", "Play")}
          >
            {playing ? (
              <QiPause size={14} optical />
            ) : (
              <QiPlay size={14} optical />
            )}
          </button>

          <button
            type="button"
            onClick={onReset}
            className="w-7 h-7 shrink-0 inline-flex items-center justify-center rounded-lg text-[#4B5563] hover:text-[#111827] hover:bg-[#F3F4F6] transition-colors"
            title={t("回到起始帧", "Reset to start")}
            aria-label={t("回到起始帧", "Reset to start")}
          >
            <QiReplay size={14} optical />
          </button>

          <span className="px-2 py-0.5 rounded-md bg-[#F4F5F7] border border-[#E5E7EB] text-[11px] font-mono text-[#1F2937] tabular-nums whitespace-nowrap shrink-0">
            {formatTimecode(currentTime)}
            <span className="text-[#9CA3AF] mx-1">/</span>
            <span className="text-[#6B7280]">{formatTimecode(safeDuration)}</span>
          </span>

          <span className="text-[11.5px] font-medium text-[#111827] truncate max-w-[160px]" title={spec?.description || spec?.title}>
            {activeSource === "spec"
              ? spec?.title || t("场景动画", "Scene animation")
              : clips.find((c) => `clip:${c.index}` === activeSource)?.name || ""}
          </span>

          <span className="px-1.5 py-0.5 text-[10px] font-medium rounded bg-[#0F766E]/10 text-[#0F766E] whitespace-nowrap shrink-0">
            {modeBadge}
          </span>
        </div>

        <div className="flex items-center gap-1.5 ml-auto shrink-0">
          {sources.length > 1 && (
            <div className="flex items-center gap-0.5 p-0.5 bg-[#F4F5F7] border border-[#E5E7EB] rounded-md mr-1">
              {sources.map((src) => {
                const active = src.id === activeSource;
                return (
                  <button
                    key={src.id}
                    type="button"
                    onClick={() => onSourceChange(src.id)}
                    className={`px-2 py-0.5 text-[10.5px] font-medium rounded transition-colors max-w-[96px] truncate ${
                      active
                        ? "bg-white text-[#0F766E] shadow-[0_1px_2px_rgba(15,23,42,0.08)]"
                        : "text-[#4B5563] hover:text-[#111827]"
                    }`}
                    title={src.label}
                  >
                    {src.label}
                  </button>
                );
              })}
            </div>
          )}

          {showIntensity && (
            <label className="flex items-center gap-1.5 text-[10.5px] text-[#6B7280] select-none mr-1">
              <span className="whitespace-nowrap">{t("幅度", "Spread")}</span>
              <input
                type="range"
                min={0.4}
                max={2}
                step={0.05}
                value={intensity}
                onChange={(e) => onIntensityChange(Number(e.target.value))}
                className="w-14 h-1 accent-[#0F766E] cursor-pointer"
                aria-label={t("拆解幅度", "Explosion spread")}
              />
            </label>
          )}

          <button
            type="button"
            onClick={cycleSpeed}
            className="px-1.5 h-6 shrink-0 inline-flex items-center justify-center rounded-md border border-[#E5E7EB] bg-[#F9FAFB] hover:bg-[#F3F4F6] text-[10.5px] font-mono font-medium text-[#374151] tabular-nums transition-colors"
            title={t("切换播放倍速", "Cycle playback speed")}
            aria-label={t(`播放倍速 ${speed} 倍`, `Playback speed ${speed}x`)}
          >
            {speed}×
          </button>

          <button
            type="button"
            onClick={onToggleLoop}
            className={`w-6 h-6 shrink-0 inline-flex items-center justify-center rounded-md transition-colors ${
              loop
                ? "text-[#0F766E] bg-[#0F766E]/10"
                : "text-[#6B7280] hover:text-[#111827] hover:bg-[#F3F4F6]"
            }`}
            title={
              loop
                ? t("已开启循环播放", "Loop enabled")
                : t("已关闭循环播放", "Loop disabled")
            }
            aria-pressed={loop}
            aria-label={t("循环播放", "Loop playback")}
          >
            <QiCloudLoop size={13} optical />
          </button>

          <button
            type="button"
            onClick={onClose}
            className="w-6 h-6 inline-flex items-center justify-center rounded-md text-[#6B7280] hover:text-[#111827] hover:bg-[#F3F4F6] transition-colors"
            title={t("收起时间轴并还原模型姿态", "Close timeline and restore pose")}
            aria-label={t("关闭动画时间轴", "Close animation timeline")}
          >
            <QiDeleteClose size={13} optical />
          </button>
        </div>
      </div>

      {/* Multi-track timeline body */}
      <div className="flex max-h-[144px] overflow-y-auto bg-[#FAFBFC]">
        {/* Left track label column */}
        <div className="w-[116px] shrink-0 border-r border-[#E5E7EB] bg-white">
          <div className="h-6 px-2.5 flex items-center text-[10px] font-medium text-[#9CA3AF] border-b border-[#EEF0F3] select-none">
            {t("轨道", "Tracks")}
          </div>
          {lanes.map((lane) => (
            <div
              key={lane.id}
              className="h-7 px-2.5 flex items-center gap-1.5 border-b border-[#F1F3F6] last:border-b-0 text-[11px] font-mono text-[#374151] truncate"
              title={lane.label}
            >
              <span
                aria-hidden="true"
                className="w-1.5 h-1.5 rounded-full bg-[#0F766E]/70 shrink-0"
              />
              <span className="truncate">{lane.label}</span>
            </div>
          ))}
        </div>

        {/* Right scrubbable ruler + keyframe lanes */}
        <div
          ref={trackAreaRef}
          onPointerDown={handleTrackPointerDown}
          onPointerMove={handleTrackPointerMove}
          onPointerUp={handleTrackPointerUp}
          onPointerCancel={handleTrackPointerUp}
          className="relative flex-1 min-w-[180px] select-none touch-none cursor-ew-resize"
          role="slider"
          aria-label={t("动画时间轴进度", "Animation timeline progress")}
          aria-valuemin={0}
          aria-valuemax={Number(safeDuration.toFixed(2))}
          aria-valuenow={Number(currentTime.toFixed(2))}
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight") {
              e.preventDefault();
              onSeek(Math.min(1, clampedProgress + 0.02));
            } else if (e.key === "ArrowLeft") {
              e.preventDefault();
              onSeek(Math.max(0, clampedProgress - 0.02));
            }
          }}
        >
          {/* Time ruler header */}
          <div className="relative h-6 border-b border-[#E5E7EB] bg-[#F4F5F7]/80">
            {ticks.map((tick, i) => {
              const leftPct = Math.max(0, Math.min(100, (tick / safeDuration) * 100));
              const alignClass =
                i === 0
                  ? "translate-x-0.5"
                  : i === ticks.length - 1
                    ? "-translate-x-full pr-1"
                    : "-translate-x-1/2";
              return (
                <div
                  key={`${tick}-${i}`}
                  className="absolute top-0 bottom-0 flex flex-col justify-between pointer-events-none"
                  style={{ left: `${leftPct}%` }}
                >
                  <span
                    className={`text-[9.5px] font-mono text-[#6B7280] leading-none pt-1 whitespace-nowrap tabular-nums ${alignClass}`}
                  >
                    {formatTick(tick)}
                  </span>
                  <span className="w-px h-1.5 bg-[#CBD5E1]" />
                </div>
              );
            })}
          </div>

          {/* Vertical grid lines running across all lanes */}
          <div className="absolute top-6 bottom-0 left-0 right-0 pointer-events-none">
            {ticks.map((tick, i) => {
              const leftPct = Math.max(0, Math.min(100, (tick / safeDuration) * 100));
              return (
                <div
                  key={`grid-${tick}-${i}`}
                  className="absolute top-0 bottom-0 w-px bg-[#E5E7EB]/65"
                  style={{ left: `${leftPct}%` }}
                />
              );
            })}
          </div>

          {/* Track lanes */}
          <div className="relative">
            {lanes.map((lane) => {
              const leftPct = lane.startFrac * 100;
              const widthPct = Math.max((lane.endFrac - lane.startFrac) * 100, 0.5);
              return (
                <div
                  key={`lane-${lane.id}`}
                  className="relative h-7 border-b border-[#EEF0F3] last:border-b-0 flex items-center"
                >
                  {/* Active span bar */}
                  <div
                    className="absolute h-3.5 rounded-sm bg-[#0F766E]/12 border border-[#0F766E]/35 pointer-events-none overflow-hidden"
                    style={{
                      left: `${leftPct}%`,
                      width: `${widthPct}%`,
                    }}
                  >
                    <div
                      className="h-full bg-[#0F766E]/25"
                      style={{
                        width: `${Math.max(
                          0,
                          Math.min(
                            100,
                            ((clampedProgress - lane.startFrac) /
                              Math.max(lane.endFrac - lane.startFrac, 0.0001)) *
                              100
                          )
                        )}%`,
                      }}
                    />
                  </div>

                  {/* Diamond keyframe markers */}
                  {lane.keyframes.map((kf, idx) => {
                    const kfPct = kf.frac * 100;
                    const nearPlayhead = Math.abs(kf.frac - clampedProgress) < 0.015;
                    return (
                      <button
                        key={`${lane.id}-kf-${idx}`}
                        type="button"
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          onSeek(kf.frac);
                        }}
                        title={kf.tooltip}
                        aria-label={kf.tooltip}
                        className={`absolute -translate-x-1/2 w-2.5 h-2.5 rotate-45 border transition-colors cursor-pointer z-10 ${
                          nearPlayhead
                            ? "bg-[#0F766E] border-[#0F766E] scale-110"
                            : "bg-white border-[#0F766E] hover:bg-[#0F766E]/20"
                        }`}
                        style={{ left: `${kfPct}%` }}
                      />
                    );
                  })}
                </div>
              );
            })}
          </div>

          {/* Playhead scrubber vertical line */}
          <div
            className="absolute top-0 bottom-0 pointer-events-none z-20"
            style={{ left: `${clampedProgress * 100}%` }}
          >
            <div className="w-2.5 h-2.5 -translate-x-1/2 rounded-b-sm rounded-t-[2px] bg-[#0F766E] shadow-xs" />
            <div className="w-[1.5px] h-full -translate-x-1/2 bg-[#0F766E]" />
          </div>
        </div>
      </div>

      {/* Keyframe timestamp list & prev/next jump bar */}
      {keyframeStops.length > 0 && (
        <div className="px-3 py-1.5 border-t border-[#EEF0F3] bg-white flex items-center gap-2">
          <div className="flex items-center gap-1 shrink-0">
            <span className="text-[10.5px] font-medium text-[#6B7280] mr-0.5 select-none">
              {t("关键帧", "Keyframes")}
            </span>
            <button
              type="button"
              onClick={jumpToPrevKeyframe}
              disabled={keyframeStops.length === 0 || (clampedProgress <= keyframeStops[0].frac + 0.005 && activeKeyframeIndex <= 0)}
              title={t("上一关键帧", "Previous keyframe")}
              aria-label={t("上一关键帧", "Previous keyframe")}
              className="w-6 h-6 inline-flex items-center justify-center rounded-md border border-[#E5E7EB] bg-[#F9FAFB] hover:bg-[#F3F4F6] text-[#374151] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              <QiChevronLeft size={12} optical />
            </button>
            <span className="px-1.5 min-w-[38px] text-center text-[10.5px] font-mono text-[#4B5563] tabular-nums select-none">
              {activeKeyframeIndex >= 0 ? activeKeyframeIndex + 1 : "—"}
              <span className="text-[#9CA3AF]">/{keyframeStops.length}</span>
            </span>
            <button
              type="button"
              onClick={jumpToNextKeyframe}
              disabled={
                keyframeStops.length === 0 ||
                (clampedProgress >= keyframeStops[keyframeStops.length - 1].frac - 0.005 &&
                  activeKeyframeIndex === keyframeStops.length - 1)
              }
              title={t("下一关键帧", "Next keyframe")}
              aria-label={t("下一关键帧", "Next keyframe")}
              className="w-6 h-6 inline-flex items-center justify-center rounded-md border border-[#E5E7EB] bg-[#F9FAFB] hover:bg-[#F3F4F6] text-[#374151] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              <QiChevronRight size={12} optical />
            </button>
          </div>

          <div
            className="flex-1 min-w-0 flex items-center gap-1 overflow-x-auto py-0.5 [scrollbar-width:thin]"
            role="list"
            aria-label={t("关键帧时间点列表", "Keyframe timestamps")}
          >
            {keyframeStops.map((item, idx) => {
              const isActive = idx === activeKeyframeIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="listitem"
                  onClick={() => onSeek(item.frac)}
                  title={item.tooltip}
                  className={`h-6 px-2 rounded-md border text-[10.5px] font-mono whitespace-nowrap shrink-0 flex items-center gap-1 transition-colors ${
                    isActive
                      ? "bg-[#F0FDFA] border-[#0F766E] text-[#0F766E] font-medium"
                      : "bg-[#FAFBFC] border-[#E5E7EB] text-[#4B5563] hover:bg-[#F3F4F6] hover:text-[#111827]"
                  }`}
                >
                  <span className="tabular-nums">{formatTick(item.time)}</span>
                  {item.tag && (
                    <span
                      className={`font-sans text-[10px] max-w-[68px] truncate ${
                        isActive ? "text-[#0F766E]/90" : "text-[#6B7280]"
                      }`}
                    >
                      {item.tag}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
