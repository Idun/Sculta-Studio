import type { CustomApiCard, CustomProviderConfig, ProviderPresetId } from "../types";

export interface ProviderPresetMeta {
  id: ProviderPresetId;
  label: string;
  labelEn?: string;
  category: "cloud" | "local" | "custom";
  defaultBaseUrl: string;
  defaultModel: string;
  suggestedModels: string[];
  requiresApiKey: boolean;
  defaultVision: boolean;
  placeholderKey: string;
  placeholderKeyEn?: string;
  hint: string;
  hintEn: string;
}

export const PROVIDER_PRESETS: ProviderPresetMeta[] = [
  {
    id: "openai",
    label: "OpenAI",
    category: "cloud",
    defaultBaseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4.1",
    suggestedModels: ["gpt-4.1", "gpt-4.1-mini", "gpt-4o", "o4-mini"],
    requiresApiKey: true,
    defaultVision: true,
    placeholderKey: "sk-...",
    hint: "官方 OpenAI 兼容接口（需 HTTPS）",
    hintEn: "Official OpenAI-compatible endpoint (HTTPS required)",
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    category: "cloud",
    defaultBaseUrl: "https://api.deepseek.com/v1",
    defaultModel: "deepseek-chat",
    suggestedModels: ["deepseek-chat", "deepseek-reasoner"],
    requiresApiKey: true,
    defaultVision: false,
    placeholderKey: "sk-...",
    hint: "支持 DeepSeek-V3 / R1 推理接口",
    hintEn: "Supports DeepSeek-V3 / R1 reasoning endpoints",
  },
  {
    id: "qwen",
    label: "通义千问 (DashScope)",
    labelEn: "Qwen (DashScope)",
    category: "cloud",
    defaultBaseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    defaultModel: "qwen-plus",
    suggestedModels: [
      "qwen-plus",
      "qwen-max",
      "qwen2.5-coder-32b-instruct",
      "qwen-vl-max",
    ],
    requiresApiKey: true,
    defaultVision: false,
    placeholderKey: "sk-...",
    hint: "阿里云百炼 OpenAI 兼容模式",
    hintEn: "Alibaba Cloud DashScope OpenAI-compatible mode",
  },
  {
    id: "zhipu",
    label: "智谱 GLM",
    labelEn: "Zhipu GLM",
    category: "cloud",
    defaultBaseUrl: "https://open.bigmodel.cn/api/paas/v4",
    defaultModel: "glm-4-plus",
    suggestedModels: ["glm-4-plus", "glm-4-air", "glm-4-flash"],
    requiresApiKey: true,
    defaultVision: false,
    placeholderKey: "请输入智谱 API Key",
    placeholderKeyEn: "Enter Zhipu API Key",
    hint: "智谱开放平台 V4 接口",
    hintEn: "Zhipu Open Platform V4 API",
  },
  {
    id: "moonshot",
    label: "Moonshot / Kimi",
    category: "cloud",
    defaultBaseUrl: "https://api.moonshot.cn/v1",
    defaultModel: "moonshot-v1-32k",
    suggestedModels: ["moonshot-v1-8k", "moonshot-v1-32k", "moonshot-v1-128k"],
    requiresApiKey: true,
    defaultVision: false,
    placeholderKey: "sk-...",
    hint: "月之暗面 Kimi 开放平台接口",
    hintEn: "Moonshot Kimi Open Platform API",
  },
  {
    id: "siliconflow",
    label: "硅基流动 (SiliconFlow)",
    labelEn: "SiliconFlow",
    category: "cloud",
    defaultBaseUrl: "https://api.siliconflow.cn/v1",
    defaultModel: "Qwen/Qwen2.5-Coder-32B-Instruct",
    suggestedModels: [
      "Qwen/Qwen2.5-Coder-32B-Instruct",
      "deepseek-ai/DeepSeek-V3",
      "deepseek-ai/DeepSeek-R1",
    ],
    requiresApiKey: true,
    defaultVision: false,
    placeholderKey: "sk-...",
    hint: "聚合开源代码与通用大模型",
    hintEn: "Aggregated open-source coding & general models",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    category: "cloud",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "openai/gpt-4.1",
    suggestedModels: [
      "openai/gpt-4.1",
      "anthropic/claude-sonnet-4",
      "deepseek/deepseek-chat-v3-0324",
    ],
    requiresApiKey: true,
    defaultVision: true,
    placeholderKey: "sk-or-...",
    hint: "统一多模型路由网关",
    hintEn: "Unified multi-model routing gateway",
  },
  {
    id: "ollama",
    label: "Ollama 本地网关",
    labelEn: "Ollama Local",
    category: "local",
    defaultBaseUrl: "http://127.0.0.1:11434/v1",
    defaultModel: "qwen2.5-coder:14b",
    suggestedModels: ["qwen2.5-coder:14b", "qwen2.5-coder:7b", "llama3.1:8b"],
    requiresApiKey: false,
    defaultVision: false,
    placeholderKey: "本地默认留空",
    placeholderKeyEn: "Leave blank for local default",
    hint: "本地服务需允许当前服务端访问该端口",
    hintEn: "Local server must allow access on this port",
  },
  {
    id: "lmstudio",
    label: "LM Studio 本地网关",
    labelEn: "LM Studio Local",
    category: "local",
    defaultBaseUrl: "http://127.0.0.1:1234/v1",
    defaultModel: "local-model",
    suggestedModels: ["local-model"],
    requiresApiKey: false,
    defaultVision: false,
    placeholderKey: "本地默认留空",
    placeholderKeyEn: "Leave blank for local default",
    hint: "请先在 LM Studio 中开启 Local Server",
    hintEn: "Enable Local Server in LM Studio first",
  },
  {
    id: "vllm",
    label: "vLLM / SGLang 本地",
    labelEn: "vLLM / SGLang Local",
    category: "local",
    defaultBaseUrl: "http://127.0.0.1:8000/v1",
    defaultModel: "",
    suggestedModels: [],
    requiresApiKey: false,
    defaultVision: false,
    placeholderKey: "如已启用 --api-key 请填写",
    placeholderKeyEn: "Required only if --api-key is enabled",
    hint: "适用于自托管推理引擎与内网服务",
    hintEn: "For self-hosted inference engines & intranet services",
  },
  {
    id: "custom",
    label: "自定义兼容网关",
    labelEn: "Custom Compatible",
    category: "custom",
    defaultBaseUrl: "",
    defaultModel: "",
    suggestedModels: [],
    requiresApiKey: false,
    defaultVision: false,
    placeholderKey: "可选，按网关要求填写",
    placeholderKeyEn: "Optional, as required by gateway",
    hint: "兼容 OneAPI / NewAPI / LiteLLM 等标准 /v1 接口",
    hintEn: "Compatible with OneAPI / NewAPI / LiteLLM /v1 APIs",
  },
];

export function getProviderPreset(id: ProviderPresetId): ProviderPresetMeta {
  return PROVIDER_PRESETS.find((item) => item.id === id) || PROVIDER_PRESETS[0];
}

export function getProviderPresetText(preset: ProviderPresetMeta, isEn: boolean) {
  return {
    label: isEn ? preset.labelEn || preset.label : preset.label,
    hint: isEn ? preset.hintEn : preset.hint,
    placeholderKey: isEn ? preset.placeholderKeyEn || preset.placeholderKey : preset.placeholderKey,
  };
}

export const DEFAULT_CUSTOM_PROVIDER_CONFIG: CustomProviderConfig = {
  provider: "openai",
  baseUrl: "https://api.openai.com/v1",
  model: "gpt-4.1",
  supportsVision: true,
  allowLocal: false,
};

export function isValidCustomProviderConfig(config: CustomProviderConfig): boolean {
  return Boolean(config.baseUrl.trim() && config.model.trim());
}

export function createApiCardId(): string {
  return `card_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function normalizeCardModels(primary: string, extra?: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (m: string) => {
    const trimmed = m.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    out.push(trimmed);
  };
  add(primary);
  if (Array.isArray(extra)) {
    for (const item of extra) {
      if (typeof item === "string") add(item);
    }
  }
  return out;
}

export function createEmptyApiCard(provider: ProviderPresetId = "deepseek"): CustomApiCard {
  const preset = getProviderPreset(provider);
  return {
    id: createApiCardId(),
    name: preset.label,
    provider,
    baseUrl: preset.defaultBaseUrl,
    model: preset.defaultModel,
    models: preset.defaultModel ? [preset.defaultModel] : [],
    supportsVision: preset.defaultVision,
    allowLocal: preset.category === "local",
    createdAt: Date.now(),
  };
}

export function formatCardHost(baseUrl: string): string {
  try {
    const parsed = new URL(baseUrl);
    return parsed.host;
  } catch {
    return baseUrl;
  }
}

