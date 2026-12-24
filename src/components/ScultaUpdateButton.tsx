import { useEffect, useRef, useState } from "react";
import { QiCircleCheck, QiDeleteClose, QiLoader, QiRotateCw, QiTriangleWarning } from "qingicon-react";
import {
  checkScultaUpdate,
  compareSemver,
  ensureScultaUpdate,
  fetchHealth,
  runScultaUpdate,
  type ScultaUpdateResult,
} from "../lib/api";
import { useI18n } from "../lib/i18n";

const SCULTA_TARGET_VERSION_KEY = "sculta_studio_sculta_target_version";

function readSavedScultaTarget(): string {
  try {
    return window.localStorage.getItem(SCULTA_TARGET_VERSION_KEY)?.trim() || "";
  } catch {
    return "";
  }
}

function saveScultaTarget(version: string) {
  const clean = version.trim().replace(/^v/i, "");
  if (!clean) return;
  try {
    const prev = readSavedScultaTarget();
    if (!prev || compareSemver(clean, prev) > 0) {
      window.localStorage.setItem(SCULTA_TARGET_VERSION_KEY, clean);
    }
  } catch {
    // Ignore storage quota errors
  }
}

interface ScultaUpdateButtonProps {
  currentVersion: string;
  disabled?: boolean;
  onVersionChange?: (version: string) => void;
  onUpdated?: (result: ScultaUpdateResult) => void;
}

type FeedbackState = {
  kind: "info" | "success" | "error";
  text: string;
};

export function ScultaUpdateButton({
  currentVersion,
  disabled = false,
  onVersionChange,
  onUpdated,
}: ScultaUpdateButtonProps) {
  const { t } = useI18n();
  const [displayVersion, setDisplayVersion] = useState(currentVersion || "");
  const [latestVersion, setLatestVersion] = useState<string | null>(null);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [checking, setChecking] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [feedback, setFeedback] = useState<FeedbackState | null>(null);
  const dismissTimerRef = useRef<number | null>(null);
  const autoRestoreAttemptedRef = useRef(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (currentVersion) {
      setDisplayVersion(currentVersion);
    }
  }, [currentVersion]);

  const showFeedback = (next: FeedbackState, durationMs = 4500) => {
    setFeedback(next);
    if (dismissTimerRef.current) {
      window.clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = null;
    }
    if (durationMs > 0) {
      dismissTimerRef.current = window.setTimeout(() => {
        setFeedback(null);
        dismissTimerRef.current = null;
      }, durationMs);
    }
  };

  useEffect(() => {
    return () => {
      if (dismissTimerRef.current) {
        window.clearTimeout(dismissTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!feedback) return;
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setFeedback(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFeedback(null);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [feedback]);

  // Silently check npm registry on mount and auto-restore if sandbox rolled back a previously updated version
  useEffect(() => {
    let mounted = true;

    const maybeAutoRestore = (observedVersion: string) => {
      const savedTarget = readSavedScultaTarget();
      if (
        !autoRestoreAttemptedRef.current &&
        savedTarget &&
        (!observedVersion || compareSemver(savedTarget, observedVersion) > 0)
      ) {
        autoRestoreAttemptedRef.current = true;
        setUpdating(true);
        showFeedback(
          {
            kind: "info",
            text: t(
              `检测到重启后 Sculta 版本回退（当前 v${observedVersion || "--"}），正在自动恢复至 v${savedTarget}...`,
              `Sculta rolled back after restart (v${observedVersion || "--"}). Restoring to v${savedTarget}...`
            ),
          },
          0
        );
        void ensureScultaUpdate(savedTarget)
          .then((result) => {
            if (!mounted) return;
            saveScultaTarget(result.currentVersion);
            setDisplayVersion(result.currentVersion);
            setLatestVersion(result.latestVersion);
            setUpdateAvailable(
              Boolean(result.latestVersion && compareSemver(result.latestVersion, result.currentVersion) > 0)
            );
            onVersionChange?.(result.currentVersion);
            onUpdated?.(result);
            showFeedback(
              {
                kind: "success",
                text: t(
                  `已自动恢复 Sculta 至 v${result.currentVersion}`,
                  `Automatically restored Sculta to v${result.currentVersion}`
                ),
              },
              5500
            );
          })
          .catch((err) => {
            if (!mounted) return;
            showFeedback(
              {
                kind: "error",
                text:
                  err instanceof Error
                    ? err.message
                    : t("自动恢复 Sculta 版本失败，请手动点击更新。", "Failed to auto-restore Sculta version."),
              },
              6500
            );
          })
          .finally(() => {
            if (mounted) setUpdating(false);
          });
      } else if (observedVersion) {
        saveScultaTarget(observedVersion);
      }
    };

    checkScultaUpdate(false)
      .then((info) => {
        if (!mounted) return;
        if (info.currentVersion) {
          setDisplayVersion(info.currentVersion);
          onVersionChange?.(info.currentVersion);
        }
        setLatestVersion(info.latestVersion);
        setUpdateAvailable(Boolean(info.updateAvailable));
        maybeAutoRestore(info.currentVersion || "");
      })
      .catch(() => {
        // Fallback to local health endpoint so auto-restore works even if registry check fails
        void fetchHealth()
          .then((health) => {
            if (!mounted) return;
            const localVer = health.scultaVersion || "";
            if (localVer) {
              setDisplayVersion(localVer);
              onVersionChange?.(localVer);
            }
            maybeAutoRestore(localVer);
          })
          .catch(() => {
            // Silent failure on background boot check
          });
      });
    return () => {
      mounted = false;
    };
  }, []);

  const handleClick = async () => {
    if (checking || updating || disabled) return;
    setChecking(true);
    setFeedback(null);
    try {
      const check = await checkScultaUpdate(true);
      if (check.currentVersion) {
        setDisplayVersion(check.currentVersion);
        onVersionChange?.(check.currentVersion);
      }
      setLatestVersion(check.latestVersion);
      setUpdateAvailable(Boolean(check.updateAvailable));

      if (!check.updateAvailable) {
        showFeedback({
          kind: "info",
          text: t(
            `当前已是最新版本 v${check.currentVersion}`,
            `Sculta is already up to date (v${check.currentVersion})`,
          ),
        });
        return;
      }

      setChecking(false);
      setUpdating(true);
      showFeedback(
        {
          kind: "info",
          text: t(
            `发现新版本 v${check.latestVersion}，正在自动更新 Sculta...`,
            `New version v${check.latestVersion} found. Updating Sculta...`,
          ),
        },
        0
      );

      const result = await runScultaUpdate();
      saveScultaTarget(result.currentVersion);
      setDisplayVersion(result.currentVersion);
      setLatestVersion(result.latestVersion);
      setUpdateAvailable(false);
      onVersionChange?.(result.currentVersion);
      onUpdated?.(result);
      showFeedback(
        {
          kind: "success",
          text: t(
            result.message || `Sculta 已更新至 v${result.currentVersion}`,
            `Sculta updated to v${result.currentVersion}`,
          ),
        },
        6000
      );
    } catch (err) {
      showFeedback(
        {
          kind: "error",
          text:
            err instanceof Error
              ? err.message
              : t("检查或更新 Sculta 失败，请稍后重试。", "Failed to check or update Sculta. Please retry."),
        },
        6500
      );
    } finally {
      setChecking(false);
      setUpdating(false);
    }
  };

  const busy = checking || updating;
  const versionLabel = displayVersion ? `v${displayVersion}` : "v--";
  const tooltip = updating
    ? t("正在自动更新 Sculta...", "Updating Sculta...")
    : checking
      ? t("正在检查 Sculta 最新版本...", "Checking latest Sculta version...")
      : updateAvailable && latestVersion
        ? t(
            `当前 ${versionLabel}，发现新版本 v${latestVersion}，点击自动更新`,
            `Current ${versionLabel} · Update v${latestVersion} available — click to update`,
          )
        : t(
            `当前 Sculta ${versionLabel}，点击检查并自动更新`,
            `Sculta ${versionLabel} — click to check & update`,
          );

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        disabled={disabled || busy}
        onClick={() => void handleClick()}
        title={tooltip}
        aria-label={tooltip}
        className={`flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 disabled:opacity-55 disabled:cursor-not-allowed ${
          updateAvailable && !busy
            ? "text-[#0F766E] bg-[#F0FDFA] hover:bg-[#CCFBF1]/70 border-[#0F766E]/40"
            : "text-[#374151] bg-white hover:bg-[#F3F4F6] hover:text-[#111827] border-[#DCE0E6]"
        }`}
      >
        {busy ? (
          <QiLoader size={13} optical className="animate-spin text-[#0F766E] shrink-0" />
        ) : (
          <QiRotateCw
            size={13}
            optical
            className={`shrink-0 ${updateAvailable ? "text-[#0F766E]" : "text-[#6B7280]"}`}
          />
        )}
        <span>
          {updating
            ? t("更新中...", "Updating...")
            : checking
              ? t("检测中...", "Checking...")
              : t("更新Sculta", "Update Sculta")}
        </span>
        <span
          className={`font-mono text-[11px] tabular-nums pl-1.5 border-l ${
            updateAvailable && !busy
              ? "text-[#0F766E] border-[#0F766E]/25"
              : "text-[#6B7280] border-[#E5E7EB]"
          }`}
        >
          {versionLabel}
        </span>
        {updateAvailable && !busy && (
          <span
            aria-hidden="true"
            className="w-1.5 h-1.5 rounded-full bg-[#0F766E] shrink-0"
          />
        )}
      </button>

      {feedback && (
        <div
          role="status"
          className={`absolute right-0 mt-2 w-72 max-w-[calc(100vw-2rem)] rounded-xl border shadow-lg px-3 py-2.5 text-[11.5px] leading-relaxed z-40 flex items-start gap-2 ${
            feedback.kind === "success"
              ? "bg-[#F0FDFA] border-[#0F766E]/30 text-[#0F766E]"
              : feedback.kind === "error"
                ? "bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]"
                : "bg-white border-[#DCE0E6] text-[#374151]"
          }`}
        >
          {feedback.kind === "success" ? (
            <QiCircleCheck size={14} optical className="text-[#0F766E] shrink-0 mt-0.5" />
          ) : feedback.kind === "error" ? (
            <QiTriangleWarning size={14} optical className="text-[#DC2626] shrink-0 mt-0.5" />
          ) : updating ? (
            <QiLoader size={14} optical className="animate-spin text-[#0F766E] shrink-0 mt-0.5" />
          ) : (
            <QiCircleCheck size={14} optical className="text-[#0F766E] shrink-0 mt-0.5" />
          )}
          <div className="flex-1 min-w-0 break-words">{feedback.text}</div>
          {!updating && (
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="text-current opacity-55 hover:opacity-100 shrink-0"
              aria-label={t("关闭提示", "Dismiss")}
            >
              <QiDeleteClose size={13} optical />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
