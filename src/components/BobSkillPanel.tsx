import { useEffect, useState } from "react";
import { QiCharCheck, QiCircleCheck, QiCopy, QiLoader } from "qingicon-react";
import { fetchBobSkill } from "../lib/bobApi";
import { useI18n } from "../lib/i18n";
import type { BobSkillInfo } from "../types";

export function BobSkillPanel() {
  const { t } = useI18n();
  const [info, setInfo] = useState<BobSkillInfo | null>(null);
  const [section, setSection] = useState<"skill" | "scenes" | "spec">("skill");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    fetchBobSkill()
      .then((data) => {
        if (!mounted) return;
        setInfo(data);
        setError(null);
      })
      .catch((err) => {
        if (!mounted) return;
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  if (loading) {
    return (
      <div className="h-full flex items-center justify-center gap-2 text-xs text-[#6B7280] bg-[#F4F5F7]">
        <QiLoader size={14} optical className="animate-spin text-[#0F766E]" />
        <span>{t("正在加载 Bob-Pipe 规范...", "Loading Bob-Pipe specification...")}</span>
      </div>
    );
  }

  if (error || !info) {
    return (
      <div className="h-full p-6 text-xs text-[#DC2626] bg-[#F4F5F7]">
        {error || t("未能读取 Bob Skill 文档。", "Failed to load Bob Skill documentation.")}
      </div>
    );
  }

  const content =
    section === "skill" ? info.content : section === "scenes" ? info.scenesContent : info.spec;
  const activePath =
    section === "skill"
      ? info.skillPath
      : section === "scenes"
        ? info.scenesPath
        : info.specPath || "bob spec all";

  const handleCopy = async () => {
    if (!content) return;
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard errors
    }
  };

  return (
    <div className="flex flex-col h-full bg-[#F4F5F7]">
      <div className="px-6 py-4 bg-white border-b border-[#E5E7EB] flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="font-display text-base font-semibold text-[#111827]">
              Bob-Pipe Skill
            </span>
            {info.version ? (
              <span className="text-[11px] font-mono text-[#0F766E]">v{info.version}</span>
            ) : null}
            <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-md bg-[#F0FDFA] text-[#0F766E] border border-[#CCFBF1]">
              <QiCircleCheck size={12} optical className="shrink-0" />
              {info.skillLoaded
                ? info.installed
                  ? t("Skill 与引擎已就绪", "Skill & engine ready")
                  : t("Skill 规范已挂载（未安装二进制）", "Skill loaded (binary missing)")
                : t("Skill 文件缺失", "Skill file missing")}
            </span>
          </div>
          <div className="text-[11px] text-[#6B7280] font-mono">
            {activePath}
            {section === "spec" && info.specSource === "bundled"
              ? ` · ${t("内置规范", "Bundled spec")}`
              : ""}
            {section === "spec" && info.specSource === "binary"
              ? ` · ${t("引擎实时输出", "Live binary spec")}`
              : ""}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCopy}
            disabled={!content}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11.5px] font-medium text-[#4B5563] bg-white border border-[#DCE0E6] rounded-md hover:text-[#0F766E] hover:border-[#0F766E]/40 transition-colors disabled:opacity-40 whitespace-nowrap"
          >
            {copied ? (
              <>
                <QiCharCheck size={13} optical className="text-[#0F766E] shrink-0" />
                {t("已复制", "Copied")}
              </>
            ) : (
              <>
                <QiCopy size={13} optical className="shrink-0" />
                {t("复制", "Copy")}
              </>
            )}
          </button>

          <div className="inline-flex p-0.5 rounded-md bg-[#F3F4F6] border border-[#E5E7EB]">
            {(
              [
                ["skill", t("核心指南", "SKILL")],
                ["scenes", t("场景参考", "Scenes")],
                ["spec", t("语言规范", "Spec")],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setSection(key)}
                className={`px-2.5 py-1 text-[11.5px] font-medium rounded transition-colors whitespace-nowrap ${
                  section === key
                    ? "bg-white text-[#0F766E] shadow-sm"
                    : "text-[#6B7280] hover:text-[#111827]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-6">
        <div className="max-w-5xl mx-auto bg-white border border-[#E5E7EB] rounded-xl p-6">
          <pre className="text-[12px] leading-relaxed font-mono text-[#1F2937] whitespace-pre-wrap break-words">
            {content || t("暂无内容。", "No content available.")}
          </pre>
        </div>
      </div>
    </div>
  );
}
