export type ScultaUnit = "m" | "cm" | "mm" | "um" | "in" | "ft";

export interface ScultaInvariants {
  verts: number;
  edges: number;
  faces: number;
  tris: number;
  watertight: boolean;
  non_manifold_edges: number;
  boundary_edges: number;
  euler: number;
  genus: number;
  consistent_winding: boolean;
  degenerate_faces: number;
  nan_verts: number;
  components: number;
  signed_volume: number;
  volume: number;
  surface_area: number;
  bbox_min: [number, number, number];
  bbox_max: [number, number, number];
  size: [number, number, number];
  tags: Record<string, number>;
}

export interface ScultaObservation {
  ok: boolean;
  boolean_approximate: boolean;
  elapsed_ms: number;
  parts: Record<string, ScultaInvariants>;
  diff: string;
  warnings: string[];
  text: string;
}

export interface ScultaLintFinding {
  severity: "warn" | "info";
  code: string;
  part: string;
  message: string;
}

export interface ScultaPartContact {
  a: string;
  b: string;
  kind: "Intersecting" | "FlushContact" | "NearGap" | "Disjoint";
  min_distance: number;
}

export interface ScultaLintReport {
  clean: boolean;
  findings: ScultaLintFinding[];
  contacts: ScultaPartContact[];
  text: string;
  critique: string | null;
}

export interface ScultaPlanarRegion {
  orientation: string;
  normal: [number, number, number];
  offset: number;
  area: number;
  centroid: [number, number, number];
  bbox_min: [number, number, number];
  bbox_max: [number, number, number];
  span: [number, number, number];
  face_count: number;
}

export interface ScultaCylindricalFeature {
  kind: string;
  axis_label: string;
  axis: [number, number, number];
  center: [number, number, number];
  radius: number;
  diameter: number;
  height: number;
  arc_deg: number;
  face_count: number;
}

export interface ScultaFeaturesResult {
  part: string;
  unit: string;
  text: string;
  features: {
    bbox_min: [number, number, number];
    bbox_max: [number, number, number];
    size: [number, number, number];
    center: [number, number, number];
    surface_area: number;
    symmetry: [boolean, boolean, boolean];
    wall_thickness: { min: number; median: number; samples: number } | null;
    planes: ScultaPlanarRegion[];
    cylinders: ScultaCylindricalFeature[];
  };
}

export interface PresetSummary {
  id: string;
  name: string;
  summary: string;
  unit: ScultaUnit;
}

export interface StudioSnapshot {
  code: string;
  unit: string;
  revision: number;
  observation: ScultaObservation;
  lint: ScultaLintReport | null;
  featuresByPart: Record<string, ScultaFeaturesResult>;
  glbAvailable: boolean;
  assets?: string[];
  defaultModel?: string;
  scultaVersion?: string;
  presets?: PresetSummary[];
}

export interface ToolTraceEntry {
  tool: string;
  summary: string;
  ok: boolean;
  elapsedMs: number;
  detail?: string;
}

export interface ChatImage {
  id: string;
  name: string;
  mimeType: string;
  data: string;
  previewUrl: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  images?: ChatImage[];
  toolTrace?: ToolTraceEntry[];
  model?: string;
  fallbackUsed?: boolean;
  elapsedMs?: number;
  error?: boolean;
}

export interface ChatThread {
  id: string;
  title: string;
  updatedAt: number;
  messages: ChatMessage[];
}

export interface SkillDocEntry {
  id: "sculta" | "sculta-scene-modeler";
  name: string;
  title: string;
  role: string;
  path: string;
  installed: boolean;
  triggers: string[];
  responsibilities: string[];
  content: string;
}

export interface SkillCollaborationRule {
  mode: "part" | "scene_exterior" | "scene_interior";
  label: string;
  activeSkills: string[];
  summary: string;
}

export interface SkillInfo {
  name: string;
  version: string;
  defaultModel: string;
  skillPath: string;
  installed: boolean;
  content: string;
  spec: string;
  mcpConfig: Record<string, unknown>;
  localMcpConfig: Record<string, unknown>;
  presets: PresetSummary[];
  skills?: SkillDocEntry[];
  collaborationRules?: SkillCollaborationRule[];
}

export type ActiveTab = "chat" | "code" | "inspect" | "skill";
export type ViewportMode = "3d" | "png" | "svg";
export type RenderView = "quad" | "iso" | "front" | "back" | "left" | "right" | "top";

export interface ModelQuotaInfo {
  model: string;
  status: "available" | "cooldown" | "unavailable" | "no_key";
  requestsLastMinute: number;
  requestsToday: number;
  lastSuccessAt: number | null;
  lastErrorAt: number | null;
  lastErrorCode: number | null;
  lastErrorMessage: string | null;
  cooldownUntil: number | null;
  lastTokens: {
    input?: number;
    output?: number;
    total?: number;
  } | null;
}

export interface ModelQuotaSnapshot {
  hasApiKey: boolean;
  updatedAt: number;
  models: Record<string, ModelQuotaInfo>;
}

export type ActiveModelSource = "gemini" | "custom";

export type ProviderPresetId =
  | "openai"
  | "deepseek"
  | "qwen"
  | "zhipu"
  | "moonshot"
  | "siliconflow"
  | "openrouter"
  | "ollama"
  | "lmstudio"
  | "vllm"
  | "custom";

export interface CustomProviderConfig {
  provider: ProviderPresetId;
  baseUrl: string;
  model: string;
  supportsVision: boolean;
  allowLocal: boolean;
}

export interface CustomApiCard extends CustomProviderConfig {
  id: string;
  name: string;
  models: string[];
  createdAt: number;
}
