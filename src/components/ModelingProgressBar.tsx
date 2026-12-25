import { useEffect, useRef, useState } from "react";
import { QiCircleCheck, QiLoader } from "qingicon-react";
import { useI18n } from "../lib/i18n";
import type { ModelingProgressStage, ModelingProgressState } from "../types";

const STEP_DEFS: Array<{
  id: Exclude<ModelingProgressStage, "connecting" | "done">;
  label: string;
  labelEn: string;
}> = [
  { id: "thinking", label: "规划", labelEn: "Plan" },
  { id: "inspecting", label: "检查", labelEn: "Inspect" },
  { id: "evaluating", label: "构建", labelEn: "Build" },
  { id: "exporting", label: "收尾", labelEn: "Finish" },
];

const STAGE_ORDER: Record<ModelingProgressStage, number> = {
  connecting: 0,
  thinking: 0,
  inspecting: 1,
  evaluating: 2,
  exporting: 3,
  done: 4,
};

export function normalizeProgressStage(raw?: string): ModelingProgressStage {
  switch (raw) {
    case "thinking":
      return "thinking";
    case "inspecting":
      return "inspecting";
    case "evaluating":
      return "evaluating";
    case "exporting":
      return "exporting";
    case "done":
      return "done";
    default:
      return "connecting";
  }
}

export function computeModelingProgressPercent(
  stage: ModelingProgressStage,
  turn: number,
  maxTurns: number,
  previousPercent = 0
): number {
  if (stage === "done") return 100;
  const safeMax = Math.max(1, maxTurns || 7);
  const clampedTurn = Math.max(0, Math.min(safeMax, turn || 0));
  const turnStep = clampedTurn > 0 ? (clampedTurn - 1) / safeMax : 0;

  let target = 10;
  switch (stage) {
    case "connecting":
      target = 10;
      break;
    case "thinking":
      target = 18 + turnStep * 52;
      break;
    case "inspecting":
      target = 36 + turnStep * 40;
      break;
    case "evaluating":
      target = 58 + turnStep * 30;
      break;
    case "exporting":
      target = 80 + turnStep * 14;
      break;
  }

  return Math.min(95, Math.max(previousPercent, Math.round(target)));
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

/**
 * Smoothly interpolates the displayed progress value using rAF cubic ease-out,
 * with a tiny asymptotic drift during long LLM reasoning pauses so the readout
 * and bar stay alive without falsely jumping ahead of real stages.
 */
function useAnimatedProgress(progress: ModelingProgressState): number {
  const clampedTarget = Math.max(0, Math.min(100, progress.percent));
  const [displayValue, setDisplayValue] = useState<number>(clampedTarget);
  const currentRef = useRef<number>(clampedTarget);
  const startedAtRef = useRef<number>(progress.startedAt);
  const lastTargetChangeRef = useRef<number>(Date.now());

  useEffect(() => {
    const isNewRun = progress.startedAt !== startedAtRef.current;
    if (isNewRun) {
      startedAtRef.current = progress.startedAt;
      currentRef.current = clampedTarget;
      lastTargetChangeRef.current = Date.now();
      setDisplayValue(clampedTarget);
      return;
    }

    lastTargetChangeRef.current = Date.now();

    if (prefersReducedMotion()) {
      currentRef.current = clampedTarget;
      setDisplayValue(clampedTarget);
      return;
    }

    const from = currentRef.current;
    const to =
      !progress.completed && from > clampedTarget && from - clampedTarget <= 4.1
        ? from
        : clampedTarget;
    if (Math.abs(to - from) < 0.05) {
      currentRef.current = to;
      setDisplayValue(to);
      return;
    }

    const delta = Math.abs(to - from);
    const durationMs = progress.completed
      ? Math.max(220, Math.min(420, delta * 14))
      : Math.max(320, Math.min(900, 260 + delta * 18));
    const animStart = performance.now();
    let rafId = 0;

    const step = (ts: number) => {
      const t = Math.min(1, (ts - animStart) / durationMs);
      const next = from + (to - from) * easeOutCubic(t);
      currentRef.current = next;
      setDisplayValue(next);
      if (t < 1) {
        rafId = window.requestAnimationFrame(step);
      } else {
        currentRef.current = to;
        setDisplayValue(to);
      }
    };

    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [clampedTarget, progress.completed, progress.startedAt]);

  // Subtle asymptotic drift during long reasoning stalls (capped <= +4% and <= 94%)
  useEffect(() => {
    if (progress.completed || prefersReducedMotion()) return;
    if (clampedTarget < 10 || clampedTarget >= 94) return;

    const ceiling = Math.min(94, clampedTarget + 4);
    const intervalId = window.setInterval(() => {
      const idleMs = Date.now() - lastTargetChangeRef.current;
      if (idleMs < 900) return;
      const cur = currentRef.current;
      if (cur >= ceiling - 0.05) return;
      // Exponential approach: feels responsive early, then smoothly slows down
      const remaining = ceiling - cur;
      const next = Math.min(ceiling, cur + Math.max(0.06, remaining * 0.065));
      currentRef.current = next;
      setDisplayValue(next);
    }, 240);

    return () => window.clearInterval(intervalId);
  }, [clampedTarget, progress.completed, progress.startedAt]);

  return Math.max(0, Math.min(100, displayValue));
}

interface ModelingProgressBarProps {
  progress: ModelingProgressState;
  variant?: "panel" | "compact";
}

export function ModelingProgressBar({
  progress,
  variant = "panel",
}: ModelingProgressBarProps) {
  const { isEn, t } = useI18n();
  const [now, setNow] = useState(() => Date.now());
  const animatedValue = useAnimatedProgress(progress);

  useEffect(() => {
    if (progress.completed) return;
    const id = window.setInterval(() => {
      setNow(Date.now());
    }, 200);
    return () => window.clearInterval(id);
  }, [progress.completed, progress.startedAt]);

  const elapsedMs = progress.completed
    ? (progress.elapsedMs ?? Math.max(0, now - progress.startedAt))
    : Math.max(0, now - progress.startedAt);
  const elapsedLabel = `${(elapsedMs / 1000).toFixed(1)}s`;
  const engineName = progress.engine === "bob" ? "Bob" : "Sculta";
  const pct = Math.max(0, Math.min(100, Math.round(animatedValue)));
  const barWidth = `${animatedValue.toFixed(2)}%`;
  const activeOrder = STAGE_ORDER[progress.stage] ?? 0;

  if (variant === "compact") {
    return (
      <div className="relative overflow-hidden bg-white/95 backdrop-blur-sm border border-[#DCE0E6] rounded-lg shadow-xs max-w-[340px] min-w-[200px]">
        <div className="flex items-center gap-2 px-3 py-1.5 text-xs text-[#374151]">
          {progress.completed ? (
            <QiCircleCheck size={14} optical className="text-[#0F766E] shrink-0" />
          ) : (
            <QiLoader size={14} optical className="animate-spin text-[#0F766E] shrink-0" />
          )}
          <span className="truncate whitespace-nowrap flex-1 min-w-0">
            {progress.text}
          </span>
          <span className="font-mono text-[11px] font-semibold text-[#0F766E] tabular-nums min-w-[32px] text-right shrink-0">
            {pct}%
          </span>
        </div>
        <div className="h-[2.5px] w-full bg-[#E5E7EB] overflow-hidden">
          <div
            className={`h-full bg-[#0F766E] ${
              progress.completed ? "" : "modeling-progress-shimmer"
            }`}
            style={{ width: barWidth }}
          />
        </div>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="rounded-xl border border-[#DCE0E6] bg-white px-3.5 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-2.5"
    >
      {/* Header: engine + active status + round / elapsed / percent */}
      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          {progress.completed ? (
            <QiCircleCheck size={14} optical className="text-[#0F766E] shrink-0" />
          ) : (
            <QiLoader size={14} optical className="animate-spin text-[#0F766E] shrink-0" />
          )}
          <span className="px-1.5 py-0.5 rounded bg-[#F0FDFA] text-[#0F766E] font-mono text-[10.5px] font-semibold shrink-0 border border-[#CCFBF1]">
            {engineName}
          </span>
          <span className="text-[#1F2937] font-medium truncate">
            {progress.text}
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0 tabular-nums font-mono text-[11px]">
          {progress.turn > 0 && progress.maxTurns > 0 && !progress.completed && (
            <span className="text-[#6B7280]">
              {progress.turn}/{progress.maxTurns}
            </span>
          )}
          <span className="text-[#9CA3AF]">{elapsedLabel}</span>
          <span className="font-semibold text-[#0F766E] min-w-[34px] text-right">
            {pct}%
          </span>
        </div>
      </div>

      {/* Progress track */}
      <div
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={t(`${engineName} AI 建模进度`, `${engineName} AI modeling progress`)}
        className="h-1.5 w-full rounded-full bg-[#EEF0F3] overflow-hidden"
      >
        <div
          className={`h-full rounded-full bg-[#0F766E] ${
            progress.completed ? "" : "modeling-progress-shimmer"
          }`}
          style={{ width: barWidth }}
        />
      </div>

      {/* 4-stage milestone indicator */}
      <div className="grid grid-cols-4 gap-1.5 text-[10.5px]">
        {STEP_DEFS.map((step, idx) => {
          const isDone = progress.completed || activeOrder > idx;
          const isCurrent = !progress.completed && activeOrder === idx;
          return (
            <div
              key={step.id}
              className={`flex items-center gap-1.5 truncate ${
                isCurrent
                  ? "text-[#0F766E] font-semibold"
                  : isDone
                    ? "text-[#374151] font-medium"
                    : "text-[#9CA3AF]"
              }`}
            >
              <span
                aria-hidden="true"
                className={`w-1.5 h-1.5 rounded-full shrink-0 transition-colors ${
                  isCurrent
                    ? "bg-[#0F766E] ring-2 ring-[#0F766E]/25"
                    : isDone
                      ? "bg-[#0F766E]"
                      : "bg-[#D1D5DB]"
                }`}
              />
              <span className="truncate">{isEn ? step.labelEn : step.label}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
