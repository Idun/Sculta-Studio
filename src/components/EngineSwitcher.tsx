import { QiLoader } from "qingicon-react";
import { useI18n } from "../lib/i18n";
import type { EnginesStatus, ModelingEngine } from "../types";

interface EngineSwitcherProps {
  activeEngine: ModelingEngine;
  status: EnginesStatus | null;
  switching?: boolean;
  disabled?: boolean;
  onSwitch: (engine: ModelingEngine) => void;
}

export function EngineSwitcher({
  activeEngine,
  status,
  switching = false,
  disabled = false,
  onSwitch,
}: EngineSwitcherProps) {
  const { t } = useI18n();

  const scultaState = status?.sculta.state ?? (activeEngine === "sculta" ? "active" : "sleeping");
  const bobState = status?.bob.state ?? (activeEngine === "bob" ? "active" : "sleeping");
  const scultaVer = status?.sculta.version ? `v${status.sculta.version}` : "";
  const bobVer = status?.bob.version ? `v${status.bob.version}` : "";

  const isDisabled = disabled || switching;

  return (
    <div
      role="group"
      aria-label={t("建模引擎切换", "Modeling engine switcher")}
      className="inline-flex items-center p-0.5 rounded-lg bg-[#F1F3F5] border border-[#DCE0E6] shrink-0"
    >
      <button
        type="button"
        disabled={isDisabled}
        onClick={() => {
          if (activeEngine !== "sculta") onSwitch("sculta");
        }}
        title={t(
          `Sculta 引擎 ${scultaVer}（${scultaState === "active" ? "运行中" : "已休眠"}）— 切换后自动休眠 Bob`,
          `Sculta ${scultaVer} (${scultaState}) — hibernates Bob when selected`
        )}
        className={`relative flex items-center gap-1.5 px-2.5 py-1 text-[11.5px] font-medium rounded-md transition-all whitespace-nowrap shrink-0 disabled:cursor-not-allowed ${
          activeEngine === "sculta"
            ? "bg-white text-[#0F766E] shadow-sm ring-1 ring-[#DCE0E6]/80"
            : "text-[#6B7280] hover:text-[#111827]"
        }`}
      >
        <span
          aria-hidden="true"
          className={`w-1.5 h-1.5 rounded-full transition-colors ${
            scultaState === "active" ? "bg-[#0F766E]" : "bg-[#CBD5E1]"
          }`}
        />
        <span>Sculta</span>
        {switching && activeEngine !== "sculta" && (
          <QiLoader size={11} optical className="animate-spin text-[#0F766E]" />
        )}
      </button>

      <button
        type="button"
        disabled={isDisabled}
        onClick={() => {
          if (activeEngine !== "bob") onSwitch("bob");
        }}
        title={t(
          `Bob 引擎 ${bobVer}（${bobState === "active" ? "运行中" : "已休眠"}）— 切换后自动休眠 Sculta`,
          `Bob ${bobVer} (${bobState}) — hibernates Sculta when selected`
        )}
        className={`relative flex items-center gap-1.5 px-2.5 py-1 text-[11.5px] font-medium rounded-md transition-all whitespace-nowrap shrink-0 disabled:cursor-not-allowed ${
          activeEngine === "bob"
            ? "bg-white text-[#0F766E] shadow-sm ring-1 ring-[#DCE0E6]/80"
            : "text-[#6B7280] hover:text-[#111827]"
        }`}
      >
        <span
          aria-hidden="true"
          className={`w-1.5 h-1.5 rounded-full transition-colors ${
            bobState === "active" ? "bg-[#0F766E]" : "bg-[#CBD5E1]"
          }`}
        />
        <span>Bob</span>
        {switching && activeEngine !== "bob" && (
          <QiLoader size={11} optical className="animate-spin text-[#0F766E]" />
        )}
      </button>
    </div>
  );
}
