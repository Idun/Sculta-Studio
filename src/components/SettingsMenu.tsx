import { useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  QiAdd,
  QiCharCheck,
  QiDeleteClose,
  QiDeleteTrash,
  QiEye,
  QiEyeOff,
  QiFileArrowDown,
  QiFileArrowUp,
  QiGear,
  QiPencil,
  QiRotateCcw,
  QiShieldLock,
} from "qingicon-react";
import {
  fetchHealth,
  fetchProviderModels,
  testProviderConnection,
  type HealthInfo,
} from "../lib/api";
import { useI18n } from "../lib/i18n";
import {
  createEmptyApiCard,
  formatCardHost,
  getProviderPreset,
  getProviderPresetText,
  isValidCustomProviderConfig,
  normalizeCardModels,
  PROVIDER_PRESETS,
} from "../lib/providers";
import type {
  ActiveModelSource,
  CustomApiCard,
  ProviderPresetId,
  ScultaUnit,
} from "../types";

export interface SettingsOpenSignal {
  tick: number;
  tab?: ActiveModelSource;
  editCardId?: string;
}

interface SettingsMenuProps {
  unit: ScultaUnit;
  onUnitChange: (unit: ScultaUnit) => void;
  strictMode: boolean;
  onStrictModeChange: (strict: boolean) => void;
  modelPresetId: string;
  onModelPresetChange: (presetId: string) => void;
  modelOptions: Array<{
    id: string;
    label: string;
    labelEn?: string;
    modelName: string;
    modelNameEn?: string;
    desc?: string;
    descEn?: string;
  }>;
  activeModelSource: ActiveModelSource;
  onActiveModelSourceChange: (source: ActiveModelSource) => void;
  apiCards: CustomApiCard[];
  activeApiCardId: string | null;
  apiCardKeys: Record<string, string>;
  onSaveApiCard: (card: CustomApiCard, apiKey: string, activate: boolean) => void;
  onDeleteApiCard: (cardId: string) => void;
  onSelectApiCard: (cardId: string, model?: string) => void;
  openSignal?: SettingsOpenSignal | null;
  onExportBackup: () => void;
  onImportBackup: (file: File) => Promise<{ ok: boolean; message: string }>;
  backupBusy?: boolean;
}

const UNIT_OPTIONS: ScultaUnit[] = ["mm", "cm", "m", "in", "ft", "um"];

export function SettingsMenu({
  unit,
  onUnitChange,
  strictMode,
  onStrictModeChange,
  modelPresetId,
  onModelPresetChange,
  modelOptions,
  activeModelSource,
  onActiveModelSourceChange,
  apiCards,
  activeApiCardId,
  apiCardKeys,
  onSaveApiCard,
  onDeleteApiCard,
  onSelectApiCard,
  openSignal = null,
  onExportBackup,
  onImportBackup,
  backupBusy = false,
}: SettingsMenuProps) {
  const { isEn, t } = useI18n();
  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<ActiveModelSource>(activeModelSource);
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [backupFeedback, setBackupFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  // Card editor state (null = list view)
  const [editingCard, setEditingCard] = useState<CustomApiCard | null>(null);
  const [editingKey, setEditingKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [isCreatingNew, setIsCreatingNew] = useState(false);
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [providerFeedback, setProviderFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastSignalTickRef = useRef<number>(0);

  const loadHealth = async () => {
    setLoading(true);
    try {
      const info = await fetchHealth();
      setHealth(info);
    } catch {
      setHealth(null);
    } finally {
      setLoading(false);
    }
  };

  // Allow external triggers (e.g. "管理卡片" / "待填密钥" inside chat panel) to open Settings
  useEffect(() => {
    if (!openSignal || openSignal.tick <= 0 || openSignal.tick === lastSignalTickRef.current) {
      return;
    }
    lastSignalTickRef.current = openSignal.tick;
    setOpen(true);
    setActiveTab(openSignal.tab || "custom");
    setBackupFeedback(null);
    setProviderFeedback(null);
    void loadHealth();

    if (openSignal.editCardId) {
      const found = apiCards.find((c) => c.id === openSignal.editCardId);
      if (found) {
        setEditingCard({ ...found, models: [...(found.models || [])] });
        setEditingKey(apiCardKeys[found.id] || "");
        setIsCreatingNew(false);
        setShowKey(false);
        setFetchedModels([]);
        return;
      }
    }
    setEditingCard(null);
    setIsCreatingNew(false);
  }, [openSignal, apiCards, apiCardKeys]);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const toggleOpen = () => {
    const next = !open;
    setOpen(next);
    if (next) {
      setActiveTab(activeModelSource);
      setBackupFeedback(null);
      setProviderFeedback(null);
      setEditingCard(null);
      setIsCreatingNew(false);
      void loadHealth();
    }
  };

  const openNewCardEditor = () => {
    const fresh = createEmptyApiCard("deepseek");
    setEditingCard(fresh);
    setEditingKey("");
    setShowKey(false);
    setIsCreatingNew(true);
    setFetchedModels([]);
    setProviderFeedback(null);
  };

  const openEditCardEditor = (card: CustomApiCard) => {
    setEditingCard({
      ...card,
      models: normalizeCardModels(card.model, card.models),
    });
    setEditingKey(apiCardKeys[card.id] || "");
    setShowKey(false);
    setIsCreatingNew(false);
    setFetchedModels([]);
    setProviderFeedback(null);
  };

  const closeCardEditor = () => {
    setEditingCard(null);
    setEditingKey("");
    setIsCreatingNew(false);
    setFetchedModels([]);
    setProviderFeedback(null);
  };

  const handlePresetChange = (nextId: ProviderPresetId) => {
    if (!editingCard) return;
    const oldPreset = getProviderPreset(editingCard.provider);
    const nextPreset = getProviderPreset(nextId);
    const keepName =
      editingCard.name.trim() && editingCard.name.trim() !== oldPreset.label
        ? editingCard.name
        : nextPreset.label;
    setFetchedModels([]);
    setProviderFeedback(null);
    setEditingCard({
      ...editingCard,
      name: keepName,
      provider: nextId,
      baseUrl: nextPreset.defaultBaseUrl,
      model: nextPreset.defaultModel,
      models: nextPreset.defaultModel ? [nextPreset.defaultModel] : [],
      supportsVision: nextPreset.defaultVision,
      allowLocal: nextPreset.category === "local",
    });
  };

  const handleFetchModels = async () => {
    if (!editingCard) return;
    if (!editingCard.baseUrl.trim()) {
      setProviderFeedback({
        ok: false,
        message: t("请先填写 API 接口地址（Base URL）。", "Please enter the API Base URL first."),
      });
      return;
    }
    setFetchingModels(true);
    setProviderFeedback(null);
    try {
      const res = await fetchProviderModels({
        provider: editingCard.provider,
        baseUrl: editingCard.baseUrl,
        apiKey: editingKey,
        allowLocal: editingCard.allowLocal,
      });
      setFetchedModels(res.models);
      const nextPrimary = editingCard.model.trim() || res.models[0] || "";
      setEditingCard({
        ...editingCard,
        baseUrl: res.normalizedBaseUrl,
        model: nextPrimary,
        models: normalizeCardModels(nextPrimary, editingCard.models),
      });
      setProviderFeedback({
        ok: true,
        message:
          res.models.length > 0
            ? t(
                `已获取 ${res.models.length} 个可用模型，可点选加入卡片。`,
                `Loaded ${res.models.length} model(s). Click to add them to this card.`,
              )
            : t(
                "接口连通，但未返回模型列表，可手动输入模型名。",
                "Endpoint reachable, but no models returned. Enter a model name manually.",
              ),
      });
    } catch (err) {
      setProviderFeedback({
        ok: false,
        message: err instanceof Error ? err.message : t("获取模型列表失败。", "Failed to fetch models."),
      });
    } finally {
      setFetchingModels(false);
    }
  };

  const handleTestConnection = async () => {
    if (!editingCard || !isValidCustomProviderConfig(editingCard)) {
      setProviderFeedback({
        ok: false,
        message: t("请先填写完整的接口地址与模型名称。", "Please enter both Base URL and model name."),
      });
      return;
    }
    setTestingConn(true);
    setProviderFeedback(null);
    try {
      const res = await testProviderConnection({
        provider: editingCard.provider,
        baseUrl: editingCard.baseUrl,
        model: editingCard.model,
        apiKey: editingKey,
        supportsVision: editingCard.supportsVision,
        allowLocal: editingCard.allowLocal,
      });
      setProviderFeedback({ ok: true, message: res.message });
    } catch (err) {
      setProviderFeedback({
        ok: false,
        message: err instanceof Error ? err.message : t("测试连接失败。", "Connection test failed."),
      });
    } finally {
      setTestingConn(false);
    }
  };

  const handleToggleCardModel = (modelId: string) => {
    if (!editingCard) return;
    const currentList = normalizeCardModels(editingCard.model, editingCard.models);
    const exists = currentList.includes(modelId);
    if (exists) {
      if (currentList.length <= 1) return;
      const nextList = currentList.filter((m) => m !== modelId);
      setEditingCard({
        ...editingCard,
        model: editingCard.model === modelId ? nextList[0] : editingCard.model,
        models: nextList,
      });
    } else {
      const nextList = [...currentList, modelId];
      setEditingCard({
        ...editingCard,
        model: editingCard.model.trim() || modelId,
        models: nextList,
      });
    }
  };

  const handleSaveCard = (activate: boolean) => {
    if (!editingCard) return;
    if (!isValidCustomProviderConfig(editingCard)) {
      setProviderFeedback({
        ok: false,
        message: t("请先填写有效的接口地址和模型名称。", "Please enter a valid Base URL and model name."),
      });
      return;
    }
    const preset = getProviderPreset(editingCard.provider);
    const trimmedModel = editingCard.model.trim();
    const cleanedCard: CustomApiCard = {
      ...editingCard,
      name: editingCard.name.trim() || preset.label,
      baseUrl: editingCard.baseUrl.trim(),
      model: trimmedModel,
      models: normalizeCardModels(trimmedModel, editingCard.models),
    };
    onSaveApiCard(cleanedCard, editingKey, activate);
    closeCardEditor();
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setImporting(true);
    setBackupFeedback(null);
    try {
      const result = await onImportBackup(file);
      setBackupFeedback(result);
    } catch (err) {
      setBackupFeedback({
        ok: false,
        message: err instanceof Error ? err.message : t("导入备份失败。", "Failed to import backup."),
      });
    } finally {
      setImporting(false);
    }
  };

  const handleExportClick = () => {
    setBackupFeedback(null);
    onExportBackup();
    setBackupFeedback({
      ok: true,
      message: t("已开始下载 JSON 项目配置备份。", "Started downloading JSON project backup."),
    });
  };

  const cloudPresets = PROVIDER_PRESETS.filter((p) => p.category === "cloud");
  const localPresets = PROVIDER_PRESETS.filter((p) => p.category !== "cloud");

  const editPreset = editingCard ? getProviderPreset(editingCard.provider) : null;
  const editPresetText = editPreset ? getProviderPresetText(editPreset, isEn) : null;
  const editModelChoices = editPreset
    ? Array.from(new Set([...fetchedModels, ...editPreset.suggestedModels].filter(Boolean)))
    : [];
  const editCanSave = editingCard ? isValidCustomProviderConfig(editingCard) : false;

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        onClick={toggleOpen}
        className={`flex items-center justify-center w-8 h-8 border rounded-lg transition-colors shrink-0 ${
          open
            ? "text-[#0F766E] bg-[#F0FDFA] border-[#0F766E]/40"
            : "text-[#4B5563] hover:text-[#111827] hover:bg-[#F3F4F6] border-[#DCE0E6] bg-white"
        }`}
        title={t("模型与环境设置", "Model & Workspace Settings")}
        aria-label={t("模型与环境设置", "Model & Workspace Settings")}
        aria-expanded={open}
      >
        <QiGear size={16} optical />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={t("模型与环境设置", "Model & Workspace Settings")}
          className="absolute right-0 mt-2 w-[420px] max-w-[calc(100vw-2rem)] max-h-[84vh] overflow-y-auto bg-white border border-[#DCE0E6] rounded-xl shadow-lg p-4 z-40 space-y-3.5 text-xs"
        >
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-semibold text-[#111827]">
              {t("模型与环境设置", "Model & Workspace Settings")}
            </span>
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadHealth()}
              className="flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#4B5563] hover:text-[#111827] hover:bg-[#F3F4F6] rounded-md transition-colors disabled:opacity-45 whitespace-nowrap"
            >
              <QiRotateCcw size={12} optical className={loading ? "animate-spin" : ""} />
              {t("刷新", "Refresh")}
            </button>
          </div>

          {/* Model source switcher */}
          <div className="grid grid-cols-2 gap-1 p-1 bg-[#F3F4F6] rounded-lg">
            <button
              type="button"
              onClick={() => {
                setActiveTab("gemini");
                closeCardEditor();
              }}
              className={`py-1.5 text-[11.5px] font-medium rounded-md transition-colors whitespace-nowrap ${
                activeTab === "gemini"
                  ? "bg-white text-[#111827] shadow-2xs"
                  : "text-[#64748B] hover:text-[#111827]"
              }`}
            >
              {t("内置 Gemini", "Built-in Gemini")}
              {activeModelSource === "gemini" && (
                <span className="ml-1 inline-block w-1.5 h-1.5 rounded-full bg-[#0F766E] align-middle" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("custom")}
              className={`py-1.5 text-[11.5px] font-medium rounded-md transition-colors whitespace-nowrap ${
                activeTab === "custom"
                  ? "bg-white text-[#111827] shadow-2xs"
                  : "text-[#64748B] hover:text-[#111827]"
              }`}
            >
              {t("第三方与本地网关", "Custom & Local")}
              {apiCards.length > 0 && (
                <span className="ml-1 text-[10.5px] text-[#64748B] tabular-nums">
                  {apiCards.length}
                </span>
              )}
              {activeModelSource === "custom" && (
                <span className="ml-1 inline-block w-1.5 h-1.5 rounded-full bg-[#0F766E] align-middle" />
              )}
            </button>
          </div>

          {activeTab === "gemini" ? (
            <div className="space-y-3">
              {/* Built-in Gemini model selection */}
              <div className="space-y-1.5">
                <label className="block text-[11.5px] font-medium text-[#4B5563]">
                  {t("默认 AI 建模模型（免费可用额度）", "Default AI Model (Free Tier)")}
                </label>
                <select
                  value={modelPresetId}
                  onChange={(e) => onModelPresetChange(e.target.value)}
                  className="w-full px-2.5 py-1.5 font-mono text-xs text-[#111827] bg-white border border-[#D5D9E0] rounded-lg focus:outline-none focus:border-[#0F766E]"
                >
                  {modelOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {isEn ? `${opt.labelEn || opt.label} — ${opt.modelNameEn || opt.modelName}` : `${opt.label} — ${opt.modelName}`}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-[#64748B] leading-relaxed">
                  {isEn ? (
                    <>
                      Available free-tier models: <span className="font-mono text-[#334155]">gemini-helium</span> (default),{" "}
                      <span className="font-mono text-[#334155]">gemini-4-hydrogen</span>, and{" "}
                      <span className="font-mono text-[#334155]">gemini-3.5-flash-lite</span>.
                    </>
                  ) : (
                    <>
                      当前内置免费额度可选模型：<span className="font-mono text-[#334155]">gemini-helium</span>（默认）、
                      <span className="font-mono text-[#334155]">gemini-4-hydrogen</span>、
                      <span className="font-mono text-[#334155]">gemini-3.5-flash-lite</span>。
                    </>
                  )}
                </p>
              </div>

              {activeModelSource === "custom" && (
                <button
                  type="button"
                  onClick={() => onActiveModelSourceChange("gemini")}
                  className="w-full py-1.5 text-[11.5px] font-medium text-[#0F766E] bg-[#F0FDFA] hover:bg-[#CCFBF1]/70 border border-[#0F766E]/25 rounded-lg transition-colors"
                >
                  {t("切回内置 Gemini 调用", "Switch back to built-in Gemini")}
                </button>
              )}

              {/* Secure server-side Gemini key configuration guidance (no client key input UI) */}
              <div className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg space-y-1.5">
                <div className="flex items-center gap-1.5 font-medium text-[#111827]">
                  <QiShieldLock size={14} optical className="text-[#0F766E] shrink-0" />
                  <span>{t("Google Gemini 密钥管理", "Google Gemini Key Management")}</span>
                </div>
                <p className="text-[11.5px] leading-relaxed text-[#475569]">
                  {t("当前密钥配置：", "Key status: ")}
                  <span className="font-medium text-[#111827]">
                    {loading
                      ? t("检测中...", "Checking...")
                      : health?.hasApiKey
                        ? t("已从服务端环境变量读取", "Loaded from server environment")
                        : t("未检测到 GEMINI_API_KEY", "GEMINI_API_KEY not found")}
                  </span>
                </p>
                <p className="text-[11px] leading-relaxed text-[#64748B]">
                  {isEn ? (
                    <>
                      Built-in Gemini uses server-side environment variables; <span className="font-mono text-[#0F766E]">GEMINI_API_KEY</span> is never stored in the browser. Update it in{" "}
                      <span className="font-medium text-[#334155]">Settings → Secrets</span>, then click Refresh.
                    </>
                  ) : (
                    <>
                      内置 Gemini 保持服务端环境变量管理，前端不收集或保存{" "}
                      <span className="font-mono text-[#0F766E]">GEMINI_API_KEY</span>。如需更换密钥，请在{" "}
                      <span className="font-medium text-[#334155]">Settings → Secrets</span> 中更新后点击「刷新」。
                    </>
                  )}
                </p>
              </div>
            </div>
          ) : editingCard && editPreset && editPresetText ? (
            /* Card Create / Edit Form */
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#111827]">
                  {isCreatingNew ? t("新建 API 卡片", "New API Card") : t("编辑 API 卡片", "Edit API Card")}
                </span>
                <button
                  type="button"
                  onClick={closeCardEditor}
                  className="p-1 text-[#64748B] hover:text-[#111827] hover:bg-[#F3F4F6] rounded-md transition-colors"
                  aria-label={t("返回卡片列表", "Back to card list")}
                >
                  <QiDeleteClose size={14} optical />
                </button>
              </div>

              {/* Card Name */}
              <div className="space-y-1">
                <label className="block text-[11.5px] font-medium text-[#4B5563]">
                  {t("卡片名称", "Card Name")}
                </label>
                <input
                  type="text"
                  value={editingCard.name}
                  onChange={(e) => setEditingCard({ ...editingCard, name: e.target.value })}
                  placeholder={t(`例如：${editPresetText.label} 主力`, `e.g. ${editPresetText.label} Primary`)}
                  maxLength={40}
                  className="w-full px-2.5 py-1.5 text-xs text-[#111827] bg-white border border-[#D5D9E0] rounded-lg focus:outline-none focus:border-[#0F766E]"
                />
              </div>

              {/* Provider preset */}
              <div className="space-y-1">
                <label className="block text-[11.5px] font-medium text-[#4B5563]">
                  {t("服务商 / 网关预设", "Provider / Gateway Preset")}
                </label>
                <select
                  value={editingCard.provider}
                  onChange={(e) => handlePresetChange(e.target.value as ProviderPresetId)}
                  className="w-full px-2.5 py-1.5 text-xs text-[#111827] bg-white border border-[#D5D9E0] rounded-lg focus:outline-none focus:border-[#0F766E]"
                >
                  <optgroup label={t("主流云端模型商（OpenAI 兼容）", "Cloud Providers (OpenAI-compatible)")}>
                    {cloudPresets.map((p) => (
                      <option key={p.id} value={p.id}>
                        {getProviderPresetText(p, isEn).label}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label={t("本地网关与自定义兼容接口", "Local Gateways & Custom Endpoints")}>
                    {localPresets.map((p) => (
                      <option key={p.id} value={p.id}>
                        {getProviderPresetText(p, isEn).label}
                      </option>
                    ))}
                  </optgroup>
                </select>
                <p className="text-[10.5px] text-[#64748B] leading-relaxed">{editPresetText.hint}</p>
              </div>

              {/* Base URL */}
              <div className="space-y-1">
                <label className="block text-[11.5px] font-medium text-[#4B5563]">
                  {t("接口地址（Base URL）", "Endpoint (Base URL)")}
                </label>
                <input
                  type="url"
                  value={editingCard.baseUrl}
                  onChange={(e) => {
                    setProviderFeedback(null);
                    setEditingCard({ ...editingCard, baseUrl: e.target.value });
                  }}
                  placeholder={editPreset.defaultBaseUrl || "https://your-gateway.example.com/v1"}
                  className="w-full px-2.5 py-1.5 font-mono text-[11.5px] text-[#111827] bg-white border border-[#D5D9E0] rounded-lg focus:outline-none focus:border-[#0F766E]"
                />
              </div>

              {/* API Key */}
              <div className="space-y-1">
                <label className="block text-[11.5px] font-medium text-[#4B5563]">
                  {t("API Key / 访问令牌", "API Key / Token")}
                  {!editPreset.requiresApiKey && (
                    <span className="ml-1 text-[10.5px] font-normal text-[#94A3B8]">
                      {t("可选", "Optional")}
                    </span>
                  )}
                </label>
                <div className="relative">
                  <input
                    type={showKey ? "text" : "password"}
                    value={editingKey}
                    onChange={(e) => {
                      setProviderFeedback(null);
                      setEditingKey(e.target.value);
                    }}
                    placeholder={editPresetText.placeholderKey}
                    autoComplete="off"
                    spellCheck={false}
                    className="w-full pl-2.5 pr-8 py-1.5 font-mono text-[11.5px] text-[#111827] bg-white border border-[#D5D9E0] rounded-lg focus:outline-none focus:border-[#0F766E]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((v) => !v)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#111827]"
                    aria-label={showKey ? t("隐藏 API Key", "Hide API Key") : t("显示 API Key", "Show API Key")}
                  >
                    {showKey ? <QiEyeOff size={14} optical /> : <QiEye size={14} optical />}
                  </button>
                </div>
                <p className="text-[10.5px] text-[#64748B] leading-relaxed">
                  {t(
                    "第三方密钥仅保留在当前页面内存中，不写入本地存储或备份文件。",
                    "Third-party keys stay in page memory only and are never saved to localStorage or backups.",
                  )}
                </p>
              </div>

              {/* Primary Model + Multi-model quick selector */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-[11.5px] font-medium text-[#4B5563]">
                    {t("默认模型名称", "Default Model")}
                  </label>
                  <button
                    type="button"
                    disabled={fetchingModels || !editingCard.baseUrl.trim()}
                    onClick={() => void handleFetchModels()}
                    className="text-[11px] font-medium text-[#0F766E] hover:underline disabled:opacity-45 disabled:no-underline"
                  >
                    {fetchingModels ? t("拉取中...", "Fetching...") : t("拉取模型列表", "Fetch models")}
                  </button>
                </div>
                <input
                  type="text"
                  list="sculta-card-model-list"
                  value={editingCard.model}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setProviderFeedback(null);
                    setEditingCard({
                      ...editingCard,
                      model: nextVal,
                    });
                  }}
                  placeholder={editPreset.defaultModel || t("例如 gpt-4.1 或 deepseek-chat", "e.g. gpt-4.1 or deepseek-chat")}
                  className="w-full px-2.5 py-1.5 font-mono text-[11.5px] text-[#111827] bg-white border border-[#D5D9E0] rounded-lg focus:outline-none focus:border-[#0F766E]"
                />
                <datalist id="sculta-card-model-list">
                  {editModelChoices.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>

                {editModelChoices.length > 0 && (
                  <div className="space-y-1">
                    <span className="block text-[10.5px] text-[#64748B]">
                      {t(
                        "点选添加到本卡片（可在对话框内快速切换多个模型）：",
                        "Click to add models to this card for quick switching in chat:",
                      )}
                    </span>
                    <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto p-1.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg">
                      {editModelChoices.map((m) => {
                        const selected =
                          editingCard.model === m || (editingCard.models || []).includes(m);
                        return (
                          <button
                            key={m}
                            type="button"
                            onClick={() => handleToggleCardModel(m)}
                            className={`px-1.5 py-0.5 rounded font-mono text-[10.5px] border transition-colors truncate max-w-full ${
                              selected
                                ? "bg-[#0F766E] text-white border-[#0F766E]"
                                : "bg-white text-[#475569] border-[#DCE0E6] hover:border-[#0F766E] hover:text-[#0F766E]"
                            }`}
                            title={
                              selected
                                ? t("点击从卡片移除（至少保留一个）", "Click to remove (at least one required)")
                                : t("点击加入卡片", "Click to add to card")
                            }
                          >
                            {m}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Capability options */}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-0.5 text-[11.5px] text-[#374151]">
                <label className="flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={editingCard.supportsVision}
                    onChange={(e) =>
                      setEditingCard({ ...editingCard, supportsVision: e.target.checked })
                    }
                    className="rounded border-[#CBD2D9] accent-[#0F766E]"
                  />
                  <span>{t("支持图片输入", "Supports vision")}</span>
                </label>

                {editPreset.category !== "cloud" && (
                  <label className="flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={editingCard.allowLocal}
                      onChange={(e) =>
                        setEditingCard({ ...editingCard, allowLocal: e.target.checked })
                      }
                      className="rounded border-[#CBD2D9] accent-[#0F766E]"
                    />
                    <span>{t("允许本地 / 内网地址", "Allow local / LAN URL")}</span>
                  </label>
                )}
              </div>

              {/* Editor actions */}
              <div className="flex items-center gap-1.5 pt-1">
                <button
                  type="button"
                  disabled={testingConn || !editCanSave}
                  onClick={() => void handleTestConnection()}
                  className="px-2.5 py-1.5 text-[11.5px] font-medium text-[#374151] bg-white hover:bg-[#F3F4F6] border border-[#D5D9E0] rounded-lg transition-colors disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
                >
                  {testingConn ? t("测试中...", "Testing...") : t("测试连接", "Test")}
                </button>
                <div className="flex-1" />
                <button
                  type="button"
                  onClick={closeCardEditor}
                  className="px-2.5 py-1.5 text-[11.5px] font-medium text-[#4B5563] hover:text-[#111827] hover:bg-[#F3F4F6] rounded-lg transition-colors whitespace-nowrap"
                >
                  {t("取消", "Cancel")}
                </button>
                <button
                  type="button"
                  disabled={!editCanSave}
                  onClick={() => handleSaveCard(false)}
                  className="px-2.5 py-1.5 text-[11.5px] font-medium text-[#0F766E] bg-[#F0FDFA] hover:bg-[#CCFBF1]/70 border border-[#0F766E]/25 rounded-lg transition-colors disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
                >
                  {t("保存", "Save")}
                </button>
                <button
                  type="button"
                  disabled={!editCanSave}
                  onClick={() => handleSaveCard(true)}
                  className="px-3 py-1.5 text-[11.5px] font-medium text-white bg-[#0F766E] hover:bg-[#0D655E] rounded-lg transition-colors disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
                >
                  {t("保存并启用", "Save & Use")}
                </button>
              </div>

              {providerFeedback && (
                <p
                  className={`text-[11px] leading-relaxed px-2.5 py-1.5 rounded-lg border ${
                    providerFeedback.ok
                      ? "text-[#0F766E] bg-[#F0FDFA] border-[#0F766E]/20"
                      : "text-[#991B1B] bg-[#FEF2F2] border-[#FECACA]"
                  }`}
                >
                  {providerFeedback.message}
                </p>
              )}
            </div>
          ) : (
            /* Card List View */
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] text-[#64748B] leading-snug">
                  {t(
                    "为不同提供商或本地网关建立独立卡片，在对话栏即可随时切换。",
                    "Create separate cards for each provider or local gateway and switch directly in chat.",
                  )}
                </p>
                <button
                  type="button"
                  onClick={openNewCardEditor}
                  className="flex items-center gap-1 px-2.5 py-1.5 text-[11.5px] font-medium text-white bg-[#0F766E] hover:bg-[#0D655E] rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <QiAdd size={13} optical />
                  {t("新建卡片", "New Card")}
                </button>
              </div>

              {apiCards.length === 0 ? (
                <button
                  type="button"
                  onClick={openNewCardEditor}
                  className="w-full py-6 px-4 border border-dashed border-[#CBD2D9] hover:border-[#0F766E] rounded-xl bg-[#FAFAFB] hover:bg-[#F0FDFA]/40 transition-colors text-center space-y-1"
                >
                  <div className="text-xs font-medium text-[#374151]">
                    {t("尚未创建第三方 API 卡片", "No custom API cards yet")}
                  </div>
                  <div className="text-[11px] text-[#6B7280]">
                    {t(
                      "点击新建 OpenAI、DeepSeek、通义千问或 Ollama 本地网关卡片",
                      "Add cards for OpenAI, DeepSeek, Qwen, or local Ollama gateways",
                    )}
                  </div>
                </button>
              ) : (
                <div className="space-y-2 max-h-64 overflow-y-auto pr-0.5">
                  {apiCards.map((card) => {
                    const preset = getProviderPreset(card.provider);
                    const presetText = getProviderPresetText(preset, isEn);
                    const isActive =
                      activeModelSource === "custom" && activeApiCardId === card.id;
                    const hasKey = Boolean((apiCardKeys[card.id] || "").trim());
                    const needsKey = preset.requiresApiKey && !hasKey;
                    const modelCount = (card.models || []).length;

                    return (
                      <div
                        key={card.id}
                        className={`p-3 rounded-xl border transition-colors ${
                          isActive
                            ? "border-[#0F766E] bg-[#F0FDFA]/50"
                            : "border-[#E5E7EB] bg-white hover:border-[#CBD2D9]"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="text-xs font-semibold text-[#111827] truncate">
                                {card.name || presetText.label}
                              </span>
                              <span className="text-[10.5px] text-[#64748B] shrink-0">
                                {presetText.label}
                              </span>
                            </div>
                            <div className="mt-1 flex items-center gap-2 text-[11px] flex-wrap">
                              <span className="font-mono text-[#0F766E] truncate max-w-[200px]">
                                {card.model}
                              </span>
                              {modelCount > 1 && (
                                <span className="text-[10.5px] text-[#6B7280] tabular-nums">
                                  {t(`共 ${modelCount} 个模型`, `${modelCount} models`)}
                                </span>
                              )}
                            </div>
                            <div className="mt-1 flex items-center gap-2 text-[10.5px]">
                              <span className="font-mono text-[#94A3B8] truncate max-w-[180px]">
                                {formatCardHost(card.baseUrl)}
                              </span>
                              <span className="text-[#CBD2D9]" aria-hidden="true">·</span>
                              {needsKey ? (
                                <span className="text-[#B45309] font-medium whitespace-nowrap">
                                  {t("待填密钥", "Key needed")}
                                </span>
                              ) : preset.requiresApiKey ? (
                                <span className="text-[#0F766E] font-medium whitespace-nowrap">
                                  {t("已填密钥", "Key set")}
                                </span>
                              ) : (
                                <span className="text-[#64748B] whitespace-nowrap">
                                  {t("免密网关", "No key required")}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => onSelectApiCard(card.id, card.model)}
                              className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap flex items-center gap-0.5 ${
                                isActive
                                  ? "text-[#0F766E] bg-[#CCFBF1]/60"
                                  : "text-[#374151] bg-[#F3F4F6] hover:bg-[#E5E7EB]"
                              }`}
                            >
                              {isActive && <QiCharCheck size={12} optical className="shrink-0" />}
                              <span>{isActive ? t("使用中", "Active") : t("启用", "Use")}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditCardEditor(card)}
                              className="p-1.5 text-[#64748B] hover:text-[#111827] hover:bg-[#F3F4F6] rounded-md transition-colors"
                              title={t("编辑卡片", "Edit card")}
                              aria-label={t("编辑卡片", "Edit card")}
                            >
                              <QiPencil size={13} optical />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteApiCard(card.id)}
                              className="p-1.5 text-[#94A3B8] hover:text-[#DC2626] hover:bg-[#FEF2F2] rounded-md transition-colors"
                              title={t("删除卡片", "Delete card")}
                              aria-label={t("删除卡片", "Delete card")}
                            >
                              <QiDeleteTrash size={13} optical />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <p className="text-[10.5px] text-[#64748B] leading-relaxed">
                {t(
                  "卡片地址与模型列表保存在本地浏览器，API Key 仅保留在当前页面内存中。刷新页面后请点击卡片「编辑」重新填入密钥。",
                  "Endpoints and model lists are saved locally; API keys stay in memory only. Re-enter keys after refreshing the page.",
                )}
              </p>
            </div>
          )}

          {/* Safe non-secret workspace defaults */}
          <div className="grid grid-cols-2 gap-2.5 pt-2.5 border-t border-[#EEF0F3]">
            <label className="space-y-1">
              <span className="block text-[11.5px] font-medium text-[#4B5563]">
                {t("建模单位", "Modeling Unit")}
              </span>
              <select
                value={unit}
                onChange={(e) => onUnitChange(e.target.value as ScultaUnit)}
                className="w-full px-2 py-1.5 font-mono text-xs text-[#111827] bg-white border border-[#D5D9E0] rounded-lg focus:outline-none focus:border-[#0F766E]"
              >
                {UNIT_OPTIONS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </label>

            <div className="flex flex-col justify-end pb-1.5">
              <label className="flex items-center gap-2 cursor-pointer select-none text-[#374151]">
                <input
                  type="checkbox"
                  checked={strictMode}
                  onChange={(e) => onStrictModeChange(e.target.checked)}
                  className="rounded border-[#CBD2D9] accent-[#0F766E]"
                />
                <span className="whitespace-nowrap">
                  {t("严格流形校验", "Strict manifold check")}
                </span>
              </label>
            </div>
          </div>

          {/* Project configuration backup export/import */}
          <div className="pt-2.5 border-t border-[#EEF0F3] space-y-2">
            <div>
              <span className="block text-[11.5px] font-medium text-[#4B5563]">
                {t("项目配置备份", "Project Backup")}
              </span>
              <p className="text-[11px] text-[#64748B] mt-0.5 leading-relaxed">
                {t(
                  "导出或恢复对话历史、Sculta 脚本代码与单位设置，便于跨账户迁移。",
                  "Export or restore chat history, Sculta script code, and unit settings.",
                )}
              </p>
            </div>
            <div className="flex flex-col gap-1.5">
              <button
                type="button"
                onClick={handleExportClick}
                className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 text-[11.5px] font-medium text-[#0F766E] bg-[#F0FDFA] hover:bg-[#CCFBF1]/70 border border-[#0F766E]/25 rounded-lg transition-colors whitespace-nowrap"
              >
                <QiFileArrowDown size={14} optical className="shrink-0" />
                {t("导出项目配置备份（JSON）", "Export Project Backup (JSON)")}
              </button>
              <button
                type="button"
                disabled={importing || backupBusy}
                onClick={() => fileInputRef.current?.click()}
                className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 text-[11.5px] font-medium text-[#374151] bg-white hover:bg-[#F3F4F6] border border-[#D5D9E0] rounded-lg transition-colors disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
              >
                <QiFileArrowUp size={14} optical className="shrink-0" />
                {importing ? t("正在导入备份...", "Importing backup...") : t("导入项目配置备份", "Import Project Backup")}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                onChange={(e) => void handleFileChange(e)}
                className="hidden"
                aria-label={t("选择项目配置备份 JSON 文件", "Choose project backup JSON file")}
              />
            </div>
            {backupFeedback && (
              <p
                className={`text-[11px] leading-relaxed px-2.5 py-1.5 rounded-lg border ${
                  backupFeedback.ok
                    ? "text-[#0F766E] bg-[#F0FDFA] border-[#0F766E]/20"
                    : "text-[#991B1B] bg-[#FEF2F2] border-[#FECACA]"
                }`}
              >
                {backupFeedback.message}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
