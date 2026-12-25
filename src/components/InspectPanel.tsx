import { useEffect, useState } from "react";
import { QiCircleCheck, QiTriangleWarning, QiRefresh } from "qingicon-react";
import { AssemblyTreeView } from "./AssemblyTreeView";
import { runScultaLint } from "../lib/api";
import type { AssemblyParentMap } from "../lib/assemblyHierarchy";
import { useI18n } from "../lib/i18n";
import type { ScultaLintProfile, ScultaLintReport, StudioSnapshot } from "../types";

const LINT_PROFILES: Array<{ id: ScultaLintProfile; label: string; labelEn: string }> = [
  { id: "general", label: "通用", labelEn: "General" },
  { id: "mechanical", label: "机械", labelEn: "Mech" },
  { id: "print", label: "打印", labelEn: "Print" },
];

interface InspectPanelProps {
  snapshot: StudioSnapshot | null;
  onRefresh: () => void;
  busy: boolean;
  selectedPart?: string | null;
  onSelectPart?: (partName: string | null) => void;
  onMentionPart?: (partName: string) => void;
  assemblyParents?: AssemblyParentMap;
  onReparentPart?: (childPart: string, newParent: string | null) => void;
  onAutoGroupAssembly?: () => void;
  onFlattenAssembly?: () => void;
}

const CONTACT_LABELS: Record<string, { zh: string; en: string }> = {
  Intersecting: { zh: "相交", en: "Intersecting" },
  FlushContact: { zh: "贴合接触", en: "Flush" },
  NearGap: { zh: "近距离间隙", en: "Near gap" },
  Disjoint: { zh: "分离", en: "Disjoint" },
};

function fmt(n: number, digits = 3): string {
  if (!Number.isFinite(n)) return "0";
  if (Math.abs(n) >= 1000) return n.toFixed(1);
  if (Math.abs(n) >= 100) return n.toFixed(2);
  return n.toFixed(digits);
}

export function InspectPanel({
  snapshot,
  onRefresh,
  busy,
  selectedPart = null,
  onSelectPart,
  onMentionPart,
  assemblyParents = {},
  onReparentPart,
  onAutoGroupAssembly,
  onFlattenAssembly,
}: InspectPanelProps) {
  const { isEn, t } = useI18n();
  const [lintProfile, setLintProfile] = useState<ScultaLintProfile>("general");
  const [profileLint, setProfileLint] = useState<ScultaLintReport | null>(null);
  const [profileHelpers, setProfileHelpers] = useState<string[] | null>(null);
  const [lintBusy, setLintBusy] = useState(false);

  const parts = snapshot?.observation?.parts || {};
  const partNames = Object.keys(parts);
  const lint = lintProfile === "general" ? snapshot?.lint : (profileLint ?? snapshot?.lint);
  const consumedHelpers = profileHelpers ?? snapshot?.consumedHelpers ?? [];
  const booleanApproximate = Boolean(snapshot?.observation?.boolean_approximate);
  const unit = snapshot?.unit || "m";

  useEffect(() => {
    setProfileLint(null);
    setProfileHelpers(null);
    if (lintProfile === "general" || partNames.length === 0) return;
    let active = true;
    setLintBusy(true);
    void runScultaLint(lintProfile)
      .then((res) => {
        if (!active) return;
        setProfileLint(res.lint);
        setProfileHelpers(res.consumedHelpers);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLintBusy(false);
      });
    return () => {
      active = false;
    };
  }, [lintProfile, snapshot?.revision, partNames.length]);

  const orderedPartNames = selectedPart && parts[selectedPart]
    ? [selectedPart, ...partNames.filter((n) => n !== selectedPart)]
    : partNames;

  return (
    <div className="flex flex-col h-full bg-white">
      <div className="px-5 py-3 border-b border-[#E5E7EB] flex items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-[#111827] leading-tight">
            {t("几何与工艺检查", "Geometry & DFM Inspection")}
          </h2>
          <p className="text-[11.5px] text-[#6B7280] mt-0.5">
            {t(
              "拓扑不变量 · CAD 特征 · 装配接触图",
              "Topology invariants · CAD features · Contact graph",
            )}
          </p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={onRefresh}
          className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6] border border-[#E5E7EB] rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          <QiRefresh size={14} optical className={`shrink-0 ${busy ? "animate-spin" : ""}`} />
          {t("刷新", "Refresh")}
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-6">
        {partNames.length === 0 ? (
          <div className="py-10 text-center">
            <p className="text-sm font-medium text-[#374151] mb-1">
              {t("暂无可检查的零件", "No parts to inspect")}
            </p>
            <p className="text-xs text-[#6B7280]">
              {t(
                "创建模型后此处会显示实时密封性与特征数据。",
                "Build a model to see live watertightness and feature stats.",
              )}
            </p>
          </div>
        ) : (
          <>
            {/* Interactive Assembly Hierarchy Tree */}
            {onReparentPart && (
              <section className="pb-4 border-b border-[#E5E7EB]">
                <h3 className="text-xs font-semibold text-[#111827] mb-2.5">
                  {t("装配体层级树", "Assembly Hierarchy")}
                </h3>
                <AssemblyTreeView
                  parts={parts}
                  assemblyParents={assemblyParents}
                  selectedPart={selectedPart}
                  unit={unit}
                  onSelectPart={onSelectPart}
                  onMentionPart={onMentionPart}
                  onReparentPart={onReparentPart}
                  onAutoGroup={onAutoGroupAssembly}
                  onFlatten={onFlattenAssembly}
                />
              </section>
            )}

            {/* Lint summary */}
            <section>
              <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
                <h3 className="text-xs font-semibold text-[#111827]">
                  {t("整体工艺状态", "Overall DFM Status")}
                </h3>
                <div className="flex items-center gap-2">
                  <div className="inline-flex rounded-md border border-[#E5E7EB] bg-[#F8F9FB] p-0.5">
                    {LINT_PROFILES.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        disabled={lintBusy}
                        onClick={() => setLintProfile(p.id)}
                        className={`px-2 py-0.5 rounded text-[10.5px] font-medium transition-colors ${
                          lintProfile === p.id
                            ? "bg-white text-[#0F766E] shadow-[0_1px_1px_rgba(0,0,0,0.06)]"
                            : "text-[#6B7280] hover:text-[#111827]"
                        }`}
                      >
                        {isEn ? p.labelEn : p.label}
                      </button>
                    ))}
                  </div>
                  {lint?.clean ? (
                    <span className="flex items-center gap-1 text-xs font-medium text-[#0F766E]">
                      <QiCircleCheck size={14} optical className="shrink-0" />
                      {t("检查通过", "Passed")}
                    </span>
                  ) : (
                    <span className="flex items-center gap-1 text-xs font-medium text-[#B45309]">
                      <QiTriangleWarning size={14} optical className="shrink-0" />
                      {t(
                        `${lint?.findings.length || 0} 条提示`,
                        `${lint?.findings.length || 0} finding${(lint?.findings.length || 0) === 1 ? "" : "s"}`,
                      )}
                    </span>
                  )}
                </div>
              </div>

              {booleanApproximate && (
                <div className="mb-2 px-3 py-2 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] flex items-start gap-2 text-[11.5px] text-[#92400E]">
                  <QiTriangleWarning size={13} optical className="shrink-0 mt-0.5" />
                  <span>
                    {t(
                      "当前历史包含近似布尔偏移，建议检查相交缝隙或在需要严格公差时回退调整。",
                      "An approximate shifted Boolean is present in scene history; inspect mating edges."
                    )}
                  </span>
                </div>
              )}

              {consumedHelpers.length > 0 && (
                <div className="mb-2 flex items-center gap-1.5 flex-wrap text-[11px] text-[#6B7280]">
                  <span>{t("已合并辅助件：", "Consumed helpers:")}</span>
                  {consumedHelpers.map((h) => (
                    <span
                      key={h}
                      className="px-1.5 py-0.5 rounded bg-[#F3F4F6] font-mono text-[10.5px] text-[#374151]"
                    >
                      {h}
                    </span>
                  ))}
                </div>
              )}

              {lint && lint.findings.length > 0 ? (
                <ul className="divide-y divide-[#EEF0F3] border-t border-b border-[#E5E7EB]">
                  {lint.findings.map((f, idx) => (
                    <li key={idx} className="py-2.5 text-xs">
                      <div className="flex items-center gap-2 mb-0.5">
                        <span className="font-mono text-[11px] text-[#374151] font-medium">
                          {f.part}
                        </span>
                        <span className="text-[#CBD2D9]">·</span>
                        <span className="font-mono text-[11px] text-[#B45309]">{f.code}</span>
                      </div>
                      <p className="text-[#4B5563] leading-relaxed">{f.message}</p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-[#6B7280] py-2 border-t border-[#E5E7EB]">
                  {t(
                    "所有实体均满足严格流形校验，未发现几何工艺警告。",
                    "All solids pass manifold validation with no DFM warnings.",
                  )}
                </p>
              )}
            </section>

            {/* Assembly contacts */}
            {lint && lint.contacts.length > 0 && (
              <section>
                <h3 className="text-xs font-semibold text-[#111827] mb-2">
                  {t("装配接触关系", "Assembly Contacts")}
                </h3>
                <div className="border-t border-[#E5E7EB] divide-y divide-[#EEF0F3]">
                  {lint.contacts.map((c, idx) => (
                    <div key={idx} className="py-2 flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono text-[#111827] truncate">
                        {c.a} <span className="text-[#9CA3AF]">↔</span> {c.b}
                      </span>
                      <span className="flex items-center gap-2 whitespace-nowrap shrink-0 tabular-nums">
                        <span className="text-[#4B5563]">
                          {CONTACT_LABELS[c.kind]
                            ? isEn
                              ? CONTACT_LABELS[c.kind].en
                              : CONTACT_LABELS[c.kind].zh
                            : c.kind}
                        </span>
                        <span className="text-[#CBD2D9]">·</span>
                        <span className="font-mono text-[11px] text-[#6B7280]">
                          d={fmt(c.min_distance)} {unit}
                        </span>
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Part-by-part invariants and compiled CAD features */}
            <section className="space-y-5">
              <h3 className="text-xs font-semibold text-[#111827]">
                {t(`零件详情（${partNames.length}）`, `Parts (${partNames.length})`)}
              </h3>
              {orderedPartNames.map((name) => {
                const p = parts[name];
                const feat = snapshot?.featuresByPart?.[name]?.features;
                const isSelected = selectedPart === name;
                const parentName = assemblyParents[name] && parts[assemblyParents[name]] ? assemblyParents[name] : null;
                const directChildrenCount = partNames.filter((k) => assemblyParents[k] === name).length;
                return (
                  <div
                    key={name}
                    onClick={() => onSelectPart?.(name)}
                    className={`pt-3 border-t transition-colors cursor-pointer ${
                      isSelected
                        ? "border-[#0F766E] bg-[#F0FDFA]/45 -mx-3 px-3 pb-3 rounded-lg border"
                        : "border-[#E5E7EB]"
                    }`}
                  >
                    <div className="flex items-baseline justify-between gap-2 mb-1">
                      <span className={`font-mono text-sm font-semibold ${isSelected ? "text-[#0F766E]" : "text-[#111827]"}`}>
                        {name}
                      </span>
                      <span
                        className={`text-xs font-medium ${
                          p.watertight ? "text-[#0F766E]" : "text-[#B45309]"
                        }`}
                      >
                        {p.watertight ? t("密封 OK", "Watertight") : t("非流形", "Non-manifold")} · NM={p.non_manifold_edges}
                      </span>
                    </div>
                    {(parentName || directChildrenCount > 0) && (
                      <div className="flex items-center gap-2 mb-2 text-[11px] text-[#6B7280] font-mono">
                        {parentName && (
                          <span>
                            {t("上级：", "Parent: ")}
                            <span className="text-[#374151]">@{parentName}</span>
                          </span>
                        )}
                        {directChildrenCount > 0 && (
                          <span>
                            {t(`子零件：${directChildrenCount}`, `Children: ${directChildrenCount}`)}
                          </span>
                        )}
                      </div>
                    )}

                    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs tabular-nums">
                      <div className="flex justify-between">
                        <dt className="text-[#6B7280]">{t("顶点 / 面", "Verts / Faces")}</dt>
                        <dd className="font-mono text-[#111827]">
                          {p.verts.toLocaleString()} / {p.faces.toLocaleString()}
                        </dd>
                      </div>
                      <div className="flex justify-between">
                        <dt className="text-[#6B7280]">{t("三角面", "Triangles")}</dt>
                        <dd className="font-mono text-[#111827]">{p.tris.toLocaleString()}</dd>
                      </div>
                      <div className="flex justify-between">
                        <dt className="text-[#6B7280]">{t("亏格 (Genus)", "Genus")}</dt>
                        <dd className="font-mono text-[#111827]">{p.genus}</dd>
                      </div>
                      <div className="flex justify-between">
                        <dt className="text-[#6B7280]">{t("体积", "Volume")}</dt>
                        <dd className="font-mono text-[#111827]">
                          {fmt(p.volume, 2)} {unit}³
                        </dd>
                      </div>
                      <div className="col-span-2 flex justify-between">
                        <dt className="text-[#6B7280]">{t("包围尺寸", "Bounds")}</dt>
                        <dd className="font-mono text-[#111827]">
                          {fmt(p.size[0], 2)} × {fmt(p.size[1], 2)} × {fmt(p.size[2], 2)} {unit}
                        </dd>
                      </div>
                      {feat?.wall_thickness && (
                        <div className="col-span-2 flex justify-between">
                          <dt className="text-[#6B7280]">{t("最小 / 中位壁厚", "Min / Median wall")}</dt>
                          <dd className="font-mono text-[#111827]">
                            {fmt(feat.wall_thickness.min, 2)} / {fmt(feat.wall_thickness.median, 2)} {unit}
                          </dd>
                        </div>
                      )}
                      {feat && (
                        <div className="col-span-2 flex justify-between">
                          <dt className="text-[#6B7280]">{t("特征统计", "Features")}</dt>
                          <dd className="font-mono text-[#111827]">
                            {t(
                              `${feat.planes.length} 平面 · ${feat.cylinders.length} 孔/柱`,
                              `${feat.planes.length} planes · ${feat.cylinders.length} cyl/holes`,
                            )}
                          </dd>
                        </div>
                      )}
                    </dl>
                  </div>
                );
              })}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
