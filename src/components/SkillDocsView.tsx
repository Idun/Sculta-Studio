import { useState } from "react";
import { QiCharCheck, QiCopy, QiCircleCheck } from "qingicon-react";
import { useI18n } from "../lib/i18n";
import type { SkillDocEntry, SkillInfo } from "../types";

interface SkillDocsViewProps {
  skill: SkillInfo | null;
  loading: boolean;
}

function CopySnippet({ label, content }: { label: string; content: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback ignored
    }
  };

  return (
    <div className="border border-[#E5E7EB] rounded-xl overflow-hidden bg-white">
      <div className="px-4 py-2 bg-[#FAFAFB] border-b border-[#E5E7EB] flex items-center justify-between">
        <span className="text-xs font-medium text-[#374151]">{label}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="flex items-center gap-1.5 text-xs font-medium text-[#4B5563] hover:text-[#0F766E] transition-colors whitespace-nowrap"
        >
          {copied ? (
            <>
              <QiCharCheck size={14} optical className="text-[#0F766E] shrink-0" />
              {t("已复制", "Copied")}
            </>
          ) : (
            <>
              <QiCopy size={14} optical className="shrink-0" />
              {t("复制", "Copy")}
            </>
          )}
        </button>
      </div>
      <pre className="p-4 text-xs font-mono text-[#1F2937] overflow-x-auto leading-relaxed">
        <code>{content}</code>
      </pre>
    </div>
  );
}

export function SkillDocsView({ skill, loading }: SkillDocsViewProps) {
  const { isEn, t } = useI18n();
  const [activeDocId, setActiveDocId] = useState<"sculta" | "sculta-scene-modeler">("sculta");

  if (loading && !skill) {
    return (
      <div className="flex-1 flex items-center justify-center bg-[#F4F5F7] text-sm text-[#6B7280]">
        {t("正在读取已安装的 Skill 文档...", "Loading installed Skill documentation...")}
      </div>
    );
  }

  if (!skill) {
    return (
      <div className="flex-1 flex items-center justify-center bg-[#F4F5F7] text-sm text-[#6B7280]">
        {t("未能加载 Skill 文档。", "Unable to load Skill documentation.")}
      </div>
    );
  }

  const skillEntries: SkillDocEntry[] =
    skill.skills && skill.skills.length > 0
      ? skill.skills
      : [
          {
            id: "sculta",
            name: skill.name,
            title: t("Sculta 内核与工程语法", "Sculta Kernel & CAD Syntax"),
            role: t("主引擎与 CAD 制造（始终生效）", "Primary CAD & manufacturing engine (always active)"),
            path: skill.skillPath,
            installed: skill.installed,
            triggers: [],
            responsibilities: [],
            content: skill.content,
          },
        ];

  const activeDoc =
    skillEntries.find((entry) => entry.id === activeDocId) || skillEntries[0];
  const installedCount = skillEntries.filter((s) => s.installed).length;
  const mcpJson = JSON.stringify(skill.mcpConfig, null, 2);
  const localMcpJson = JSON.stringify(skill.localMcpConfig, null, 2);

  return (
    <div className="flex-1 overflow-y-auto bg-[#F4F5F7]">
      <div className="max-w-4xl mx-auto px-6 py-10 space-y-8">
        {/* Header */}
        <header className="border-b border-[#DCE0E6] pb-6">
          <div className="flex items-center gap-2 text-xs text-[#0F766E] font-medium mb-2">
            <QiCircleCheck size={16} optical className="shrink-0" />
            <span>
              {installedCount > 1
                ? t(
                    `双 Skill 已挂载并协同就绪 (${installedCount}/${skillEntries.length})`,
                    `Dual Skills loaded & ready (${installedCount}/${skillEntries.length})`,
                  )
                : t("已安装并就绪", "Installed & ready")}
            </span>
          </div>
          <h1 className="font-display text-2xl font-bold text-[#111827] tracking-tight">
            {t("Sculta 双 Skill 协同文档", "Sculta Dual-Skill Documentation")}
          </h1>
          <p className="text-sm text-[#4B5563] mt-2 leading-relaxed max-w-2xl">
            {isEn ? (
              <>
                Keeps the core <span className="font-mono text-[#111827]">sculta</span> skill alongside{" "}
                <span className="font-mono text-[#111827]">sculta-scene-modeler</span> for scene planning. Prompts and reference images are automatically routed, powered by{" "}
                <span className="font-mono text-[#0F766E]">{skill.defaultModel}</span>.
              </>
            ) : (
              <>
                保留原有 <span className="font-mono text-[#111827]">sculta</span> 内核 Skill 不变，并联挂载{" "}
                <span className="font-mono text-[#111827]">sculta-scene-modeler</span> 场景规划 Skill。AI 会根据你的建模指令与参考图自动分工路由，默认通过{" "}
                <span className="font-mono text-[#0F766E]">{skill.defaultModel}</span> 驱动。
              </>
            )}
          </p>

          <dl className="mt-5 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
            <div>
              <dt className="text-[#6B7280]">{t("Sculta 引擎版本", "Sculta Engine Version")}</dt>
              <dd className="font-mono text-[#111827] mt-1">sculta-3d v{skill.version}</dd>
            </div>
            <div>
              <dt className="text-[#6B7280]">{t("默认模型", "Default Model")}</dt>
              <dd className="font-mono text-[#111827] mt-1">{skill.defaultModel}</dd>
            </div>
            <div>
              <dt className="text-[#6B7280]">{t("已启用 Skill", "Active Skills")}</dt>
              <dd className="font-mono text-[#111827] mt-1">
                {skillEntries.filter((s) => s.installed).map((s) => s.name).join(" + ")}
              </dd>
            </div>
          </dl>
        </header>

        {/* Dual Skill Division of Labor */}
        <section className="space-y-4">
          <h2 className="font-display text-base font-semibold text-[#111827]">
            {t("分工与适用场景", "Responsibilities & Use Cases")}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {skillEntries.map((entry) => (
              <div
                key={entry.id}
                className="bg-white border border-[#E5E7EB] rounded-xl p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-mono text-xs font-semibold text-[#0F766E]">
                        {entry.name}
                      </div>
                      <h3 className="text-sm font-semibold text-[#111827] mt-0.5">
                        {entry.title}
                      </h3>
                    </div>
                    <span className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-[#F3F4F6] text-[#4B5563] whitespace-nowrap">
                      {entry.installed ? t("已就绪", "Ready") : t("未找到", "Missing")}
                    </span>
                  </div>
                  <p className="text-xs text-[#6B7280]">{entry.role}</p>

                  {entry.responsibilities.length > 0 && (
                    <ul className="space-y-1.5 text-xs text-[#374151] leading-relaxed list-disc pl-4">
                      {entry.responsibilities.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  )}

                  {entry.triggers.length > 0 && (
                    <div className="pt-2 border-t border-[#F1F5F9]">
                      <div className="text-[11px] font-medium text-[#6B7280] mb-1">
                        {t("典型触发任务", "Typical triggers")}
                      </div>
                      <p className="text-xs text-[#4B5563] leading-relaxed">
                        {entry.triggers.join(isEn ? ", " : "、")}
                      </p>
                    </div>
                  )}
                </div>

                <div className="pt-2 border-t border-[#F1F5F9] flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-mono text-[#6B7280] truncate">{entry.path}</span>
                  <button
                    type="button"
                    onClick={() => setActiveDocId(entry.id)}
                    className="text-[#0F766E] hover:underline font-medium whitespace-nowrap shrink-0"
                  >
                    {t("查看原文", "View source")}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Live Routing Matrix */}
        {skill.collaborationRules && skill.collaborationRules.length > 0 && (
          <section className="space-y-3">
            <h2 className="font-display text-base font-semibold text-[#111827]">
              {t("AI 自动联动路由规则", "Automatic AI Routing Rules")}
            </h2>
            <div className="bg-white border border-[#E5E7EB] rounded-xl overflow-hidden">
              <div className="divide-y divide-[#EEF0F3]">
                {skill.collaborationRules.map((rule) => (
                  <div
                    key={rule.mode}
                    className="px-5 py-3.5 grid grid-cols-1 md:grid-cols-[180px_190px_1fr] gap-2 md:gap-4 items-start text-xs"
                  >
                    <div className="font-medium text-[#111827]">{rule.label}</div>
                    <div className="font-mono text-[11.5px] text-[#0F766E]">
                      {rule.activeSkills.join(" + ")}
                    </div>
                    <div className="text-[#4B5563] leading-relaxed">{rule.summary}</div>
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}

        {/* MCP & CLI Integration */}
        <section className="space-y-4">
          <h2 className="font-display text-base font-semibold text-[#111827]">
            {t("外部客户端 MCP 配置（可选）", "External MCP Client Setup (Optional)")}
          </h2>
          <p className="text-xs text-[#4B5563] leading-relaxed">
            {t(
              "除本工作台内置的 Google AI Studio 代理外，你也可以在其他支持 MCP 的客户端（Cursor、Claude Code、Codex 等）中直接挂载同一套 Sculta MCP 工具。",
              "You can also mount the same Sculta MCP server in external clients such as Cursor, Claude Code, or Codex.",
            )}
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <CopySnippet label={t("通用 npx 配置", "Standard npx config")} content={mcpJson} />
            <CopySnippet label={t("使用当前已安装依赖", "Use installed package")} content={localMcpJson} />
          </div>
          <CopySnippet
            label={t("本地命令行快速测试", "Quick CLI check")}
            content={`npx --no-install sculta --version\nnpx --no-install sculta spec`}
          />
        </section>

        {/* Installed SKILL.md Content Switcher */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-base font-semibold text-[#111827]">
              {t("已安装的 SKILL.md 原文", "Installed SKILL.md Source")}
            </h2>
            <div className="inline-flex bg-white border border-[#DCE0E6] rounded-lg p-0.5 text-xs">
              {skillEntries.map((entry) => {
                const selected = entry.id === activeDoc.id;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => setActiveDocId(entry.id)}
                    className={`px-3 py-1 rounded-md font-mono text-[11.5px] transition-colors whitespace-nowrap ${
                      selected
                        ? "bg-[#0F766E] text-white"
                        : "text-[#4B5563] hover:text-[#111827]"
                    }`}
                  >
                    {entry.name}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="text-[11px] font-mono text-[#6B7280]">{activeDoc.path}</div>
          <div className="bg-white border border-[#E5E7EB] rounded-xl p-6 overflow-x-auto">
            <pre className="font-mono text-xs leading-relaxed text-[#1F2937] whitespace-pre-wrap break-words">
              {activeDoc.content}
            </pre>
          </div>
        </section>
      </div>
    </div>
  );
}
