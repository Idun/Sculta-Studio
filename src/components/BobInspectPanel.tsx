import { useState } from "react";
import { QiCircleCheck, QiRotateCw, QiTriangleWarning } from "qingicon-react";
import { inspectBobAsset } from "../lib/bobApi";
import { useI18n } from "../lib/i18n";
import type { BobSnapshot } from "../types";

interface BobInspectPanelProps {
  snapshot: BobSnapshot | null;
  busy: boolean;
  onRefresh: () => void;
}

export function BobInspectPanel({ snapshot, busy, onRefresh }: BobInspectPanelProps) {
  const { t } = useI18n();
  const [inspectingAsset, setInspectingAsset] = useState<string | null>(null);
  const [assetDiagnostics, setAssetDiagnostics] = useState<{
    filename: string;
    data: Record<string, unknown>;
  } | null>(null);
  const obs = snapshot?.observation;
  const parts = obs?.parts ? Object.entries(obs.parts) : [];

  const handleInspectAsset = async (asset: string) => {
    setInspectingAsset(asset);
    try {
      const res = await inspectBobAsset(asset);
      setAssetDiagnostics({ filename: res.filename, data: res.diagnostics });
    } catch (err) {
      setAssetDiagnostics({
        filename: asset,
        data: { error: err instanceof Error ? err.message : t("检查失败", "Inspection failed") },
      });
    } finally {
      setInspectingAsset(null);
    }
  };

  return (
    <div className="flex flex-col h-full bg-white">
      <div className="px-4 py-2.5 border-b border-[#EEF0F3] flex items-center justify-between">
        <div>
          <h3 className="text-xs font-semibold text-[#111827]">
            {t("Bob 几何体检", "Bob Geometry Inspect")}
          </h3>
          <p className="text-[11px] text-[#6B7280] mt-0.5">
            {obs ? `${obs.elapsed_ms} ms · ${parts.length} ${t("个零件", "parts")}` : t("暂无模型", "No model")}
          </p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={onRefresh}
          className="h-7 px-2.5 text-[11.5px] font-medium text-[#374151] bg-white hover:bg-[#F3F4F6] border border-[#DCE0E6] rounded-md flex items-center gap-1 disabled:opacity-45"
        >
          <QiRotateCw size={12} optical className={busy ? "animate-spin" : ""} />
          <span>{t("刷新", "Refresh")}</span>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {obs?.error && (
          <div className="p-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-[11.5px] text-[#991B1B] font-mono break-all">
            {obs.error}
          </div>
        )}

        {obs?.warnings && obs.warnings.length > 0 && (
          <div className="p-3 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] space-y-1">
            {obs.warnings.map((w, i) => (
              <div key={i} className="flex items-start gap-1.5 text-[11.5px] text-[#92400E]">
                <QiTriangleWarning size={13} optical className="shrink-0 mt-0.5" />
                <span>{w}</span>
              </div>
            ))}
          </div>
        )}

        {parts.length === 0 ? (
          <div className="py-12 text-center text-xs text-[#6B7280]">
            {t("当前 Bob 场景为空，请先运行脚本或通过 AI 建模。", "Bob scene is empty.")}
          </div>
        ) : (
          parts.map(([name, info]) => {
            const sizeX = (info.bbox_max[0] - info.bbox_min[0]).toFixed(3);
            const sizeY = (info.bbox_max[1] - info.bbox_min[1]).toFixed(3);
            const sizeZ = (info.bbox_max[2] - info.bbox_min[2]).toFixed(3);
            return (
              <div
                key={name}
                className="p-3 rounded-xl border border-[#DCE0E6] bg-[#FAFBFC] space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-mono font-semibold text-[#111827] truncate">
                    {name}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 text-[11px] font-medium ${
                      info.watertight ? "text-[#0F766E]" : "text-[#DC2626]"
                    }`}
                  >
                    {info.watertight ? (
                      <QiCircleCheck size={12} optical />
                    ) : (
                      <QiTriangleWarning size={12} optical />
                    )}
                    {info.watertight ? t("水密", "Watertight") : t("漏孔", "Open")}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-[#4B5563] font-mono">
                  <div>{t("面数", "Faces")}: {info.faces}</div>
                  <div>{t("体积", "Vol")}: {info.volume.toFixed(4)}</div>
                  <div className="col-span-2">
                    {t("尺寸 (m)", "Size (m)")}: {sizeX} × {sizeY} × {sizeZ}
                  </div>
                  {info.material && (
                    <div className="col-span-2 text-[#6B7280]">
                      {t("材质", "Material")}: {info.material}
                    </div>
                  )}
                  {info.genus !== undefined && info.genus !== 0 && (
                    <div>genus: {info.genus}</div>
                  )}
                  {info.components !== undefined && info.components !== 1 && (
                    <div>parts: {info.components}</div>
                  )}
                </div>
              </div>
            );
          })
        )}

        {snapshot?.assets && snapshot.assets.length > 0 && (
          <div className="pt-2 border-t border-[#EEF0F3] space-y-2">
            <div className="text-[11px] font-medium text-[#6B7280]">
              {t("已导入外部网格资产（点击体检）", "Imported Mesh Assets (click to inspect)")}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {snapshot.assets.map((asset) => {
                const selected = assetDiagnostics?.filename === asset;
                return (
                  <button
                    key={asset}
                    type="button"
                    disabled={inspectingAsset === asset}
                    onClick={() => void handleInspectAsset(asset)}
                    className={`px-2 py-0.5 rounded border text-[11px] font-mono transition-colors ${
                      selected
                        ? "bg-[#F0FDFA] border-[#0F766E]/40 text-[#0F766E]"
                        : "bg-[#F3F4F6] border-transparent text-[#374151] hover:border-[#DCE0E6]"
                    }`}
                  >
                    {inspectingAsset === asset ? `${asset} ...` : asset}
                  </button>
                );
              })}
            </div>
            {assetDiagnostics && (
              <pre className="p-2.5 rounded-lg bg-[#FAFBFC] border border-[#DCE0E6] text-[10.5px] font-mono text-[#374151] overflow-x-auto max-h-40 whitespace-pre-wrap break-all">
                {JSON.stringify(assetDiagnostics.data, null, 2)}
              </pre>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
