import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { TransformControls } from "three/examples/jsm/controls/TransformControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { invertAffineTransform, isPureAffineTransform } from "../lib/transformSync";
import {
  QiHexagonCube,
  QiGrid,
  QiLayer,
  QiRotateCcw,
  QiRotateCw,
  QiExpand,
  QiExpandDiagonal,
  QiCollapseDiagonal,
  QiColorSwatch,
  QiCircleWarning,
  QiLoader,
  QiAlignBottomSimple,
  QiChevronDown,
  QiCharCheck,
  QiCrosshair,
  QiCharAt,
  QiDeleteClose,
  QiDeleteTrash,
  QiCopyPlus,
  QiSquareFocus,
  QiEye,
  QiEyeOff,
  QiAxis3dMove,
  Qi3dSphere,
  QiBooleanOutline,
  QiPalette,
  QiScale,
  QiArrowCornerUpLeft,
  QiArrowCornerUpRight,
  QiMotion,
  QiMagnet,
  QiRuler,
} from "qingicon-react";
import { buildExportUrl } from "../lib/api";
import { isEnglishLocale, useI18n } from "../lib/i18n";
import {
  AnimationPreviewBar,
  type AnimationSourceId,
  type EmbeddedAnimationClip,
} from "./AnimationPreviewBar";
import {
  GIZMO_VIEW_DIRECTIONS,
  OrientationGizmo,
  type GizmoViewId,
} from "./OrientationGizmo";
import { ModelingProgressBar } from "./ModelingProgressBar";
import {
  DEFAULT_DEPTH_MAP_SETTINGS,
  MaterialPresetPanel,
  type DepthMapSettings,
  type MaterialPresetDef,
  type PartMaterialOverride,
} from "./MaterialPresetPanel";
import {
  applyStylizedShader,
  getEdgeStyleForMode,
  getExtraStyleWeights,
  getStyleWeights,
  getSweepColorForMode,
  type StylizedUniforms,
} from "../lib/stylizedMaterials";
import type {
  ModelingProgressState,
  RenderView,
  SceneAnimationEasing,
  SceneAnimationKeyframe,
  SceneAnimationSpec,
  ScultaInvariants,
  ViewportMode,
} from "../types";

export interface PartTransformPayload {
  move?: [number, number, number];
  rot?: [number, number, number];
  scale?: [number, number, number];
  pivotCenter?: [number, number, number];
  alignZ0?: boolean;
  centerXY?: boolean;
}

export interface ViewportActions {
  applyLocalTransform: (partNames: string[], transform: PartTransformPayload) => boolean;
  skipGlbReloadForRevision: (revision: number) => void;
  captureThumbnail: () => string | null;
}

type GizmoTransformMode = "translate" | "rotate" | "scale";

interface Viewport3DProps {
  mode: ViewportMode;
  onModeChange: (mode: ViewportMode) => void;
  renderView: RenderView;
  onRenderViewChange: (view: RenderView) => void;
  revision: number;
  glbAvailable: boolean;
  unit: string;
  parts: Record<string, ScultaInvariants>;
  isBusy: boolean;
  selectedPart?: string | null;
  onSelectPart?: (name: string | null) => void;
  onMentionPart?: (name: string) => void;
  onDeletePart?: (name: string) => void;
  onDeleteParts?: (names: string[]) => void;
  onDuplicatePart?: (name: string, suggestedOffsetX: number) => void;
  onRenamePart?: (oldName: string, newName: string) => void;
  onTransformPart?: (name: string, transform: PartTransformPayload) => void;
  onTransformParts?: (names: string[], transform: PartTransformPayload) => Promise<boolean>;
  onPreviewTransformCode?: (names: string[] | null, transform: PartTransformPayload | null) => void;
  actionsRef?: MutableRefObject<ViewportActions | null>;
  viewportNotice?: string | null;
  onUndoLastAction?: () => void;
  canUndoAction?: boolean;
  onRedoLastAction?: () => void;
  canRedoAction?: boolean;
  onDismissNotice?: () => void;
  isStreaming?: boolean;
  streamingStageText?: string | null;
  modelingProgress?: ModelingProgressState | null;
  streamingNewParts?: string[];
  animation?: SceneAnimationSpec | null;
  glbUrlOverride?: string;
  pngUrlOverride?: string;
  svgUrlOverride?: string;
  engineLabel?: string;
  projectKey?: string;
  raytraceToggle?: {
    active: boolean;
    available: boolean;
    onSelect: () => void;
  };
}

const VIEW_LABELS: Array<{ id: RenderView; label: string; labelEn: string }> = [
  { id: "quad", label: "四视图", labelEn: "Quad" },
  { id: "iso", label: "等轴测", labelEn: "Iso" },
  { id: "front", label: "正视", labelEn: "Front" },
  { id: "right", label: "右视", labelEn: "Right" },
  { id: "top", label: "俯视", labelEn: "Top" },
  { id: "back", label: "后视", labelEn: "Back" },
  { id: "left", label: "左视", labelEn: "Left" },
];

const QUICK_CAMERA_VIEWS: Array<{
  id: GizmoViewId;
  label: string;
  labelEn: string;
  title: string;
  titleEn: string;
}> = [
  { id: "iso", label: "透视", labelEn: "Persp", title: "透视视图", titleEn: "Perspective view" },
  { id: "front", label: "正视", labelEn: "Front", title: "正视图", titleEn: "Front view" },
  { id: "back", label: "后视", labelEn: "Back", title: "后视图", titleEn: "Back view" },
  { id: "left", label: "左视", labelEn: "Left", title: "左视图", titleEn: "Left view" },
  { id: "right", label: "右视", labelEn: "Right", title: "右视图", titleEn: "Right view" },
  { id: "top", label: "俯视", labelEn: "Top", title: "俯视图", titleEn: "Top view" },
  { id: "bottom", label: "仰视", labelEn: "Bottom", title: "仰视图", titleEn: "Bottom view" },
];

const STEP_PRESETS_BY_UNIT: Record<string, number[]> = {
  mm: [0.1, 0.5, 1, 2, 5, 10, 50, 100, 500, 1000],
  cm: [0.05, 0.1, 0.5, 1, 2, 5, 10, 50],
  m: [0.01, 0.05, 0.1, 0.2, 0.5, 1, 2, 5],
  in: [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10],
  ft: [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10],
  um: [1, 5, 10, 50, 100, 500],
};

function formatNumber(val: number): string {
  if (!Number.isFinite(val)) return "0";
  if (Math.abs(val) >= 100) return val.toFixed(1);
  if (Math.abs(val) >= 10) return val.toFixed(2);
  return val.toFixed(3);
}

function formatStepLabel(val: number): string {
  if (!Number.isFinite(val)) return "1";
  if (val >= 1) return Number.isInteger(val) ? String(val) : val.toFixed(2).replace(/\.?0+$/, "");
  return val.toFixed(4).replace(/\.?0+$/, "");
}

function computeAutoGridStep(maxSpan: number): number {
  const raw = Math.max(maxSpan, 0.001) / 16;
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const frac = raw / pow;
  if (frac <= 1.2) return pow;
  if (frac <= 2.8) return 2 * pow;
  if (frac <= 6.5) return 5 * pow;
  return 10 * pow;
}

function snapValue(val: number, step: number): number {
  if (!Number.isFinite(step) || step <= 0) return val;
  return Math.round(val / step) * step;
}

const DEFAULT_CAD_PALETTE = [
  "#7C93AA", // Steel blue-slate
  "#9B8873", // Warm stone-taupe
  "#6D9589", // Muted sage-teal
  "#8D88A3", // Cool slate-violet
  "#B0866B", // Muted terracotta-sand
  "#6F859B", // Harbor slate
  "#8C9A7C", // Olive sage
  "#9B828E", // Dusty mauve-slate
];

function isDefaultUncoloredMaterial(mat: THREE.Material): boolean {
  const name = (mat.name || "").trim();
  return name === "" || /^default$/i.test(name);
}

interface MaterialTransitionState {
  active: boolean;
  reverting: boolean;
  targetKey: string;
  currColor: THREE.Color;
  targetColor: THREE.Color;
  currMetalness: number;
  targetMetalness: number;
  currRoughness: number;
  targetRoughness: number;
  currOpacity: number;
  targetOpacity: number;
  currEnvIntensity: number;
  targetEnvIntensity: number;
  currStyle: THREE.Vector3;
  targetStyle: THREE.Vector3;
  currExtraStyle: THREE.Vector2;
  targetExtraStyle: THREE.Vector2;
  currEdgeColor: THREE.Color;
  targetEdgeColor: THREE.Color;
  currEdgeOpacity: number;
  targetEdgeOpacity: number;
  sweepProgress: number;
  sweepActive: boolean;
  sweepColor: THREE.Color;
  boundsMinY: number;
  boundsSpanY: number;
}

interface MeshMaterialEntry {
  mesh: THREE.Mesh;
  partName: string | null;
  origMats: THREE.Material[];
  cadMats: THREE.Material[];
  customMats?: THREE.Material[];
  customKey?: string;
  transition?: MaterialTransitionState;
  isArray: boolean;
  hasDefaultMat: boolean;
}

const _STUDIO_KEY_LIGHT_DIR = new THREE.Vector3(8, 12, 7).normalize();
const _tmpMatKeyDirView = new THREE.Vector3();
const _tmpDepthBox = new THREE.Box3();
const _tmpDepthCorner = new THREE.Vector3();
const _tmpDepthMV = new THREE.Matrix4();
const _tmpMatWorldBox = new THREE.Box3();
const _DEFAULT_EDGE_COLOR = new THREE.Color("#475569");

interface LoadedModelMetrics {
  root: THREE.Object3D;
  visualScale: number;
  rawSizeMax: number;
  scaledCenter: THREE.Vector3;
  scaledMinY: number;
  // Raw world-space GLB center/minY before visual normalization
  rawCenter: THREE.Vector3;
  rawMinY: number;
}

export function Viewport3D({
  mode,
  onModeChange,
  renderView,
  onRenderViewChange,
  revision,
  glbAvailable,
  unit,
  parts,
  isBusy,
  selectedPart = null,
  onSelectPart,
  onMentionPart,
  onDeletePart,
  onDeleteParts,
  onDuplicatePart,
  onRenamePart,
  onTransformPart,
  onTransformParts,
  onPreviewTransformCode,
  actionsRef,
  viewportNotice = null,
  onUndoLastAction,
  canUndoAction = false,
  onRedoLastAction,
  canRedoAction = false,
  onDismissNotice,
  isStreaming = false,
  streamingStageText = null,
  modelingProgress = null,
  streamingNewParts = [],
  animation = null,
  glbUrlOverride,
  pngUrlOverride,
  svgUrlOverride,
  engineLabel = "Sculta",
  projectKey = "default",
  raytraceToggle,
}: Viewport3DProps) {
  const { isEn, t } = useI18n();
  const isEnRef = useRef(isEn);
  isEnRef.current = isEn;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const perspCameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const orthoCameraRef = useRef<THREE.OrthographicCamera | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | THREE.OrthographicCamera | null>(null);
  const projectionModeRef = useRef<"perspective" | "orthographic">("perspective");
  const controlsRef = useRef<OrbitControls | null>(null);
  const transformControlsRef = useRef<TransformControls | null>(null);
  const transformPivotRef = useRef<THREE.Object3D | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const modelGroupRef = useRef<THREE.Group | null>(null);
  const gridGroupRef = useRef<THREE.Group | null>(null);
  const axesRef = useRef<THREE.AxesHelper | null>(null);
  const metricsRef = useRef<LoadedModelMetrics | null>(null);
  const frameBoundsRef = useRef<{ center: THREE.Vector3; radius: number } | null>(null);
  const outlineObjectsRef = useRef<THREE.Object3D[]>([]);
  const featureEdgesRef = useRef<THREE.LineSegments[]>([]);
  const meshMaterialEntriesRef = useRef<MeshMaterialEntry[]>([]);
  const tintedMatsRef = useRef<
    Array<{ mat: THREE.MeshStandardMaterial; color: THREE.Color; intensity: number }>
  >([]);
  const onSelectPartRef = useRef(onSelectPart);
  const onDeletePartRef = useRef(onDeletePart);
  const onDeletePartsRef = useRef(onDeleteParts);
  const onTransformPartsRef = useRef(onTransformParts);
  const onTransformPartRef = useRef(onTransformPart);
  const onPreviewTransformCodeRef = useRef(onPreviewTransformCode);
  const onUndoLastActionRef = useRef(onUndoLastAction);
  const onRedoLastActionRef = useRef(onRedoLastAction);
  const canUndoActionRef = useRef(canUndoAction);
  const canRedoActionRef = useRef(canRedoAction);
  const isBusyRef = useRef(isBusy);
  const partsRef = useRef(parts);
  const unitRef = useRef(unit);
  const hiddenPartsRef = useRef<Set<string>>(new Set());
  const selectedSetRef = useRef<Set<string>>(new Set());
  const partsKeysRef = useRef<string[]>([]);
  const alignPopoverRef = useRef<HTMLDivElement | null>(null);
  const stepPopoverRef = useRef<HTMLDivElement | null>(null);
  const partsPopoverRef = useRef<HTMLDivElement | null>(null);
  const materialPopoverRef = useRef<HTMLDivElement | null>(null);
  const materialDockBtnRef = useRef<HTMLButtonElement | null>(null);
  const transformPopoverRef = useRef<HTMLDivElement | null>(null);
  const isStreamingRef = useRef(isStreaming);
  const streamingNewPartsRef = useRef<string[]>(streamingNewParts);
  const renderedPartNamesRef = useRef<Set<string>>(new Set());
  const revealCleanupRef = useRef<(() => void) | null>(null);
  const cameraAnimCancelRef = useRef<(() => void) | null>(null);
  const localNoticeTimerRef = useRef<number | null>(null);
  const isDraggingGizmoRef = useRef(false);
  const dragJustEndedRef = useRef(false);
  const transformModeRef = useRef<GizmoTransformMode | null>(null);
  const skipGlbReloadRevisionsRef = useRef<Set<number>>(new Set());
  const prevGlbSourceKeyRef = useRef<string | null>(null);
  const prevProjectKeyRef = useRef<string>(projectKey);
  const partColorModeRef = useRef(false);
  const lastMatFrameMsRef = useRef<number>(performance.now());
  const previewThrottleTimerRef = useRef<number | null>(null);
  const pendingPreviewArgsRef = useRef<{
    names: string[] | null;
    payload: PartTransformPayload | null;
  } | null>(null);

  const [wireframe, setWireframe] = useState(false);
  const [showEdges, setShowEdges] = useState(true);
  const [partColorMode, setPartColorMode] = useState(false);
  partColorModeRef.current = partColorMode;
  const [showGrid, setShowGrid] = useState(true);
  const [showAxes, setShowAxes] = useState(false);
  const [projectionMode, setProjectionMode] = useState<"perspective" | "orthographic">("perspective");
  const [activeCameraView, setActiveCameraView] = useState<GizmoViewId | null>("iso");
  const [animOpen, setAnimOpen] = useState(false);
  const [animSource, setAnimSource] = useState<AnimationSourceId>("spec");
  const [animPlaying, setAnimPlaying] = useState(false);
  const [animProgress, setAnimProgress] = useState(0);
  const [animSpeed, setAnimSpeed] = useState(1);
  const [animLoop, setAnimLoop] = useState(true);
  const [animIntensity, setAnimIntensity] = useState(1);
  const [animClips, setAnimClips] = useState<EmbeddedAnimationClip[]>([]);
  const [alignBottom, setAlignBottom] = useState(true);
  const [centerOrigin, setCenterOrigin] = useState(true);
  const [snapToGrid, setSnapToGrid] = useState(false);
  const [gridStepOverride, setGridStepOverride] = useState<number | null>(null);
  const [customStepInput, setCustomStepInput] = useState("");
  const [alignOpen, setAlignOpen] = useState(false);
  const [stepOpen, setStepOpen] = useState(false);
  const [partsOpen, setPartsOpen] = useState(false);
  const [materialOpen, setMaterialOpen] = useState(false);
  const [leftRailHovered, setLeftRailHovered] = useState(false);
  const leftRailLeaveTimerRef = useRef<number | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    return () => {
      if (leftRailLeaveTimerRef.current !== null) {
        window.clearTimeout(leftRailLeaveTimerRef.current);
      }
    };
  }, []);

  const handleLeftRailEnter = () => {
    if (leftRailLeaveTimerRef.current !== null) {
      window.clearTimeout(leftRailLeaveTimerRef.current);
      leftRailLeaveTimerRef.current = null;
    }
    setLeftRailHovered(true);
  };

  const handleLeftRailLeave = () => {
    if (leftRailLeaveTimerRef.current !== null) {
      window.clearTimeout(leftRailLeaveTimerRef.current);
    }
    leftRailLeaveTimerRef.current = window.setTimeout(() => {
      setLeftRailHovered(false);
      leftRailLeaveTimerRef.current = null;
    }, 140);
  };

  const leftRailExpanded =
    leftRailHovered || materialOpen || stepOpen || alignOpen || partsOpen;
  const [partMaterialOverrides, setPartMaterialOverrides] = useState<
    Record<string, PartMaterialOverride>
  >({});
  const [depthSettings, setDepthSettings] = useState<DepthMapSettings>(DEFAULT_DEPTH_MAP_SETTINGS);
  const [depthAutoRange, setDepthAutoRange] = useState<{ near: number; far: number } | null>(null);
  const depthSettingsRef = useRef<DepthMapSettings>(DEFAULT_DEPTH_MAP_SETTINGS);
  const depthAutoRangeRef = useRef<{ near: number; far: number } | null>(null);
  const lastDepthRangeSyncMsRef = useRef(0);
  useEffect(() => {
    depthSettingsRef.current = depthSettings;
  }, [depthSettings]);
  const [transformOpen, setTransformOpen] = useState(false);
  const [transformMode, setTransformMode] = useState<GizmoTransformMode | null>(null);
  const [dragHudText, setDragHudText] = useState<string | null>(null);
  const [hiddenParts, setHiddenParts] = useState<Set<string>>(() => new Set());
  const [multiSelectedParts, setMultiSelectedParts] = useState<Set<string>>(() =>
    selectedPart ? new Set([selectedPart]) : new Set()
  );
  const [localNotice, setLocalNotice] = useState<string | null>(null);

  // Transform popover inputs
  const [moveInputs, setMoveInputs] = useState<[string, string, string]>(["0", "0", "0"]);
  const [rotInputs, setRotInputs] = useState<[string, string, string]>(["0", "0", "0"]);
  const [scaleInput, setScaleInput] = useState("1");
  const [renameInput, setRenameInput] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);

  const [loadingModel, setLoadingModel] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [webglLost, setWebglLost] = useState(false);
  const [modelLoadTick, setModelLoadTick] = useState(0);

  const partNames = Object.keys(parts);
  partsKeysRef.current = partNames;
  partsRef.current = parts;
  unitRef.current = unit;
  onSelectPartRef.current = onSelectPart;
  onDeletePartRef.current = onDeletePart;
  onDeletePartsRef.current = onDeleteParts;
  onTransformPartsRef.current = onTransformParts;
  onTransformPartRef.current = onTransformPart;
  onPreviewTransformCodeRef.current = onPreviewTransformCode;
  onUndoLastActionRef.current = onUndoLastAction;
  onRedoLastActionRef.current = onRedoLastAction;
  canUndoActionRef.current = canUndoAction;
  canRedoActionRef.current = canRedoAction;
  isBusyRef.current = isBusy;
  hiddenPartsRef.current = hiddenParts;
  selectedSetRef.current = multiSelectedParts;
  transformModeRef.current = transformMode;
  isStreamingRef.current = isStreaming;
  streamingNewPartsRef.current = streamingNewParts;

  // Animation preview refs (kept outside React render cycle for smooth 60fps)
  const animMixerRef = useRef<THREE.AnimationMixer | null>(null);
  const animActionRef = useRef<THREE.AnimationAction | null>(null);
  const animClipsRef = useRef<THREE.AnimationClip[]>([]);
  const animSpecRef = useRef<SceneAnimationSpec | null>(null);
  const lastSeenAnimCreatedAtRef = useRef<number | null>(null);
  const animSnapshotRef = useRef<{
    root: THREE.Object3D;
    origRootPos: THREE.Vector3;
    origRootQuat: THREE.Quaternion;
    origRootScale: THREE.Vector3;
    origRootWorldMat: THREE.Matrix4;
    rootParentWorldInv: THREE.Matrix4;
    visualScale: number;
    assemblyCenter: THREE.Vector3;
    assemblyRadius: number;
    partCount: number;
    parts: Array<{
      mesh: THREE.Mesh;
      partName: string;
      origLocalPos: THREE.Vector3;
      origLocalQuat: THREE.Quaternion;
      origLocalScale: THREE.Vector3;
      origWorldMat: THREE.Matrix4;
      parentWorldInv: THREE.Matrix4;
      partWorldCenter: THREE.Vector3;
      localUnitDisp: THREE.Vector3;
      partIndex: number;
      partCount: number;
    }>;
  } | null>(null);
  const animTurntableOffsetRef = useRef<THREE.Vector3 | null>(null);
  const animTurntableTargetRef = useRef<THREE.Vector3 | null>(null);
  const animStateRef = useRef<{
    open: boolean;
    playing: boolean;
    source: AnimationSourceId;
    progress: number;
    speed: number;
    loop: boolean;
    intensity: number;
    duration: number;
    pingPongDir: 1 | -1;
    lastFrameMs: number;
    lastUiSyncMs: number;
    viewportMode: ViewportMode;
  }>({
    open: false,
    playing: false,
    source: "spec",
    progress: 0,
    speed: 1,
    loop: true,
    intensity: 1,
    duration: 4,
    pingPongDir: 1,
    lastFrameMs: 0,
    lastUiSyncMs: 0,
    viewportMode: mode,
  });

  const hasSpecAnimation = Boolean(animation && animation.enabled);
  const hasEmbeddedAnimation = animClips.length > 0;
  const hasAnimation = hasSpecAnimation || hasEmbeddedAnimation;

  const getEffectiveSource = (
    preferred: AnimationSourceId,
    specVal: SceneAnimationSpec | null,
    clipsCount: number
  ): AnimationSourceId => {
    if (preferred === "spec" && specVal?.enabled) return "spec";
    if (preferred.startsWith("clip:")) {
      const idx = Number(preferred.slice(5));
      if (Number.isFinite(idx) && idx >= 0 && idx < clipsCount) return preferred;
    }
    if (specVal?.enabled) return "spec";
    if (clipsCount > 0) return "clip:0";
    return "spec";
  };

  const effectiveAnimSource = getEffectiveSource(animSource, animation, animClips.length);

  const getAnimationDuration = (sourceId: AnimationSourceId): number => {
    if (sourceId.startsWith("clip:")) {
      const idx = Number(sourceId.slice(5));
      const clip = animClipsRef.current[idx];
      if (clip && clip.duration > 0.01) return clip.duration;
      return 4;
    }
    const specVal = animSpecRef.current;
    if (specVal?.enabled && Number.isFinite(specVal.duration) && specVal.duration > 0.05) {
      return specVal.duration;
    }
    return 4;
  };

  const animDuration = useMemo(() => {
    if (effectiveAnimSource.startsWith("clip:")) {
      const idx = Number(effectiveAnimSource.slice(5));
      const clip = animClips.find((c) => c.index === idx);
      if (clip && clip.duration > 0.01) return clip.duration;
      return 4;
    }
    if (animation?.enabled && Number.isFinite(animation.duration) && animation.duration > 0.05) {
      return animation.duration;
    }
    return 4;
  }, [effectiveAnimSource, animClips, animation]);

  animSpecRef.current = animation?.enabled ? animation : null;
  animStateRef.current.open = animOpen && hasAnimation;
  animStateRef.current.playing = animPlaying && hasAnimation;
  animStateRef.current.source = effectiveAnimSource;
  animStateRef.current.speed = animSpeed;
  animStateRef.current.loop = animLoop;
  animStateRef.current.intensity = animIntensity;
  animStateRef.current.duration = animDuration;
  animStateRef.current.viewportMode = mode;

  const restoreAnimationTransforms = () => {
    const snap = animSnapshotRef.current;
    if (snap) {
      snap.root.position.copy(snap.origRootPos);
      snap.root.quaternion.copy(snap.origRootQuat);
      snap.root.scale.copy(snap.origRootScale);
      for (const item of snap.parts) {
        item.mesh.position.copy(item.origLocalPos);
        item.mesh.quaternion.copy(item.origLocalQuat);
        item.mesh.scale.copy(item.origLocalScale);
      }
      snap.root.updateMatrixWorld(true);
    }
    if (animActionRef.current) {
      animActionRef.current.stop();
      animActionRef.current = null;
    }
    if (animMixerRef.current) {
      animMixerRef.current.stopAllAction();
      animMixerRef.current.update(0);
    }
  };

  const captureAnimationSnapshot = () => {
    const group = modelGroupRef.current;
    const root = metricsRef.current?.root;
    if (!group || !root) {
      animSnapshotRef.current = null;
      return;
    }
    root.updateMatrixWorld(true);

    const meshesByPart = new Map<string, THREE.Mesh[]>();
    const assemblyBox = new THREE.Box3();
    let hasMesh = false;

    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh && !obj.userData.isSelectionOutline) {
        const key =
          typeof obj.userData.scultaPartName === "string" && obj.userData.scultaPartName
            ? obj.userData.scultaPartName
            : obj.uuid;
        const list = meshesByPart.get(key) || [];
        list.push(obj);
        meshesByPart.set(key, list);
        assemblyBox.expandByObject(obj);
        hasMesh = true;
      }
    });

    if (!hasMesh || assemblyBox.isEmpty()) {
      animSnapshotRef.current = null;
      return;
    }

    const assemblyCenter = assemblyBox.getCenter(new THREE.Vector3());
    const sphere = new THREE.Sphere();
    assemblyBox.getBoundingSphere(sphere);
    const assemblyRadius = Math.max(sphere.radius, 0.25);

    const partEntries = Array.from(meshesByPart.entries());
    const partCount = partEntries.length;
    const tmpA = new THREE.Vector3();
    const tmpB = new THREE.Vector3();
    const partsSnap: NonNullable<typeof animSnapshotRef.current>["parts"] = [];

    partEntries.forEach(([partName, meshes], partIndex) => {
      const pBox = new THREE.Box3();
      for (const m of meshes) {
        pBox.expandByObject(m);
      }
      const partWorldCenter = pBox.getCenter(new THREE.Vector3());
      const worldDir = partWorldCenter.clone().sub(assemblyCenter);
      if (worldDir.length() < assemblyRadius * 0.03) {
        if (partCount === 1) {
          worldDir.set(0, 1, 0);
        } else {
          const angle = (partIndex / partCount) * Math.PI * 2;
          const elev = ((partIndex % 3) - 1) * 0.45;
          worldDir.set(Math.cos(angle), elev + 0.35, Math.sin(angle));
        }
      }
      worldDir.normalize();

      for (const mesh of meshes) {
        const parent = mesh.parent || root;
        parent.updateMatrixWorld(true);
        mesh.updateMatrixWorld(true);
        tmpA.copy(assemblyCenter);
        tmpB.copy(assemblyCenter).add(worldDir);
        const localOrigin = parent.worldToLocal(tmpA);
        const localTip = parent.worldToLocal(tmpB);
        const localUnitDisp = localTip.sub(localOrigin);

        partsSnap.push({
          mesh,
          partName,
          origLocalPos: mesh.position.clone(),
          origLocalQuat: mesh.quaternion.clone(),
          origLocalScale: mesh.scale.clone(),
          origWorldMat: mesh.matrixWorld.clone(),
          parentWorldInv: parent.matrixWorld.clone().invert(),
          partWorldCenter: partWorldCenter.clone(),
          localUnitDisp,
          partIndex,
          partCount,
        });
      }
    });

    const rootParent = root.parent || group;
    rootParent.updateMatrixWorld(true);

    animSnapshotRef.current = {
      root,
      origRootPos: root.position.clone(),
      origRootQuat: root.quaternion.clone(),
      origRootScale: root.scale.clone(),
      origRootWorldMat: root.matrixWorld.clone(),
      rootParentWorldInv: rootParent.matrixWorld.clone().invert(),
      visualScale: metricsRef.current?.visualScale ?? 1,
      assemblyCenter,
      assemblyRadius,
      partCount,
      parts: partsSnap,
    };
  };

  const applyAnimationFrame = (
    sourceId: AnimationSourceId,
    progressVal: number,
    intensityVal: number
  ) => {
    const p = THREE.MathUtils.clamp(progressVal, 0, 1);

    if (sourceId.startsWith("clip:")) {
      const mixer = animMixerRef.current;
      const idx = Number(sourceId.slice(5));
      const clip = animClipsRef.current[idx];
      if (!mixer || !clip) return;
      let action = animActionRef.current;
      if (!action || action.getClip() !== clip) {
        mixer.stopAllAction();
        action = mixer.clipAction(clip);
        action.setLoop(THREE.LoopRepeat, Infinity);
        action.clampWhenFinished = true;
        action.play();
        animActionRef.current = action;
      }
      action.paused = true;
      action.time = Math.min(Math.max(p * clip.duration, 0), clip.duration);
      mixer.update(0);
      return;
    }

    const spec = animSpecRef.current;
    if (!spec || !spec.enabled) return;

    const targetMode = spec.mode;

    if (targetMode === "turntable") {
      const activeCam = cameraRef.current;
      const controls = controlsRef.current;
      if (!activeCam || !controls) return;
      if (!animTurntableOffsetRef.current || !animTurntableTargetRef.current) {
        animTurntableTargetRef.current = controls.target.clone();
        animTurntableOffsetRef.current = activeCam.position
          .clone()
          .sub(controls.target);
      }
      const angle = p * Math.PI * 2;
      const rotated = animTurntableOffsetRef.current
        .clone()
        .applyAxisAngle(new THREE.Vector3(0, 1, 0), angle);
      controls.target.copy(animTurntableTargetRef.current);
      activeCam.position.copy(animTurntableTargetRef.current).add(rotated);
      activeCam.lookAt(animTurntableTargetRef.current);
      return;
    }

    const snap = animSnapshotRef.current;
    if (!snap) return;

    if (targetMode === "explode") {
      const eased =
        p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
      const dist = eased * snap.assemblyRadius * 0.85 * intensityVal;
      for (const item of snap.parts) {
        item.mesh.position
          .copy(item.origLocalPos)
          .addScaledVector(item.localUnitDisp, dist);
        item.mesh.quaternion.copy(item.origLocalQuat);
        item.mesh.scale.copy(item.origLocalScale);
      }
      snap.root.updateMatrixWorld(true);
      return;
    }

    if (targetMode === "assemble") {
      const total = Math.max(snap.partCount, 1);
      const windowSize = total === 1 ? 1 : Math.max(0.32, 1.4 / total);
      const maxStart = Math.max(0, 1 - windowSize);
      const maxDist = snap.assemblyRadius * 0.95 * intensityVal;

      for (const item of snap.parts) {
        const start =
          total === 1 ? 0 : (item.partIndex / Math.max(total - 1, 1)) * maxStart;
        const localT = THREE.MathUtils.clamp((p - start) / windowSize, 0, 1);
        const eased = 1 - Math.pow(1 - localT, 3);
        const dist = (1 - eased) * maxDist;
        item.mesh.position
          .copy(item.origLocalPos)
          .addScaledVector(item.localUnitDisp, dist);
        item.mesh.quaternion.copy(item.origLocalQuat);
        const scaleFactor = 0.72 + 0.28 * eased;
        item.mesh.scale.copy(item.origLocalScale).multiplyScalar(scaleFactor);
      }
      snap.root.updateMatrixWorld(true);
      return;
    }

    if (targetMode === "float") {
      const yaw = Math.sin(p * Math.PI * 2) * 0.28;
      const bob = Math.sin(p * Math.PI * 4) * snap.assemblyRadius * 0.08;
      const qYaw = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(0, 1, 0),
        yaw
      );
      const offsetFromRoot = snap.assemblyCenter
        .clone()
        .sub(snap.origRootPos)
        .applyQuaternion(qYaw);
      snap.root.quaternion.copy(snap.origRootQuat).premultiply(qYaw);
      snap.root.position.copy(snap.assemblyCenter).sub(offsetFromRoot);
      snap.root.position.y += bob;
      snap.root.updateMatrixWorld(true);
      return;
    }

    if (targetMode === "custom" && spec.tracks && spec.tracks.length > 0) {
      const curTime = p * Math.max(spec.duration, 0.01);

      const easeFn = (u: number, easing?: SceneAnimationEasing): number => {
        const t = THREE.MathUtils.clamp(u, 0, 1);
        if (easing === "linear") return t;
        if (easing === "easeIn") return t * t * t;
        if (easing === "easeOut") return 1 - Math.pow(1 - t, 3);
        // default easeInOut
        return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      };

      const sampleVec3 = (
        kfs: Array<{ time: number; value: [number, number, number]; easing?: SceneAnimationEasing }>,
        fallback: [number, number, number]
      ): [number, number, number] => {
        if (kfs.length === 0) return fallback;
        if (curTime <= kfs[0].time) return kfs[0].value;
        const last = kfs[kfs.length - 1];
        if (curTime >= last.time) return last.value;
        for (let i = 0; i < kfs.length - 1; i += 1) {
          const a = kfs[i];
          const b = kfs[i + 1];
          if (curTime >= a.time && curTime <= b.time) {
            const span = Math.max(b.time - a.time, 1e-6);
            const e = easeFn((curTime - a.time) / span, b.easing);
            return [
              a.value[0] + (b.value[0] - a.value[0]) * e,
              a.value[1] + (b.value[1] - a.value[1]) * e,
              a.value[2] + (b.value[2] - a.value[2]) * e,
            ];
          }
        }
        return last.value;
      };

      const grouped = new Map<string, SceneAnimationKeyframe[]>();
      for (const kf of spec.tracks) {
        const key = kf.part && kf.part.trim() ? kf.part.trim() : "__all__";
        const list = grouped.get(key) || [];
        list.push(kf);
        grouped.set(key, list);
      }

      const axisX = new THREE.Vector3(1, 0, 0);
      const axisY = new THREE.Vector3(0, 0, -1); // Sculta Y -> Three -Z
      const axisZ = new THREE.Vector3(0, 1, 0); // Sculta Z -> Three +Y
      const qX = new THREE.Quaternion();
      const qY = new THREE.Quaternion();
      const qZ = new THREE.Quaternion();
      const qDelta = new THREE.Quaternion();
      const matToOrigin = new THREE.Matrix4();
      const matRotScale = new THREE.Matrix4();
      const matFromOrigin = new THREE.Matrix4();
      const matDelta = new THREE.Matrix4();
      const matWorld = new THREE.Matrix4();
      const matLocal = new THREE.Matrix4();
      const scaleVec = new THREE.Vector3();
      const dispVec = new THREE.Vector3();

      const buildPivotDelta = (
        pivot: THREE.Vector3,
        posSculta: [number, number, number],
        rotScultaDeg: [number, number, number],
        scaleTuple: [number, number, number]
      ) => {
        const vs = snap.visualScale;
        dispVec.set(posSculta[0] * vs, posSculta[2] * vs, -posSculta[1] * vs);
        qX.setFromAxisAngle(axisX, THREE.MathUtils.degToRad(rotScultaDeg[0]));
        qY.setFromAxisAngle(axisY, THREE.MathUtils.degToRad(rotScultaDeg[1]));
        qZ.setFromAxisAngle(axisZ, THREE.MathUtils.degToRad(rotScultaDeg[2]));
        qDelta.copy(qZ).multiply(qY).multiply(qX);
        scaleVec.set(scaleTuple[0], scaleTuple[1], scaleTuple[2]);

        matToOrigin.makeTranslation(-pivot.x, -pivot.y, -pivot.z);
        matRotScale.compose(new THREE.Vector3(0, 0, 0), qDelta, scaleVec);
        matFromOrigin.makeTranslation(
          pivot.x + dispVec.x,
          pivot.y + dispVec.y,
          pivot.z + dispVec.z
        );
        matDelta.copy(matFromOrigin).multiply(matRotScale).multiply(matToOrigin);
      };

      const sampleTrackTransform = (kfs: SceneAnimationKeyframe[]) => {
        const sorted = [...kfs].sort((a, b) => a.time - b.time);
        const posKfs: Array<{ time: number; value: [number, number, number]; easing?: SceneAnimationEasing }> = [];
        const rotKfs: Array<{ time: number; value: [number, number, number]; easing?: SceneAnimationEasing }> = [];
        const sclKfs: Array<{ time: number; value: [number, number, number]; easing?: SceneAnimationEasing }> = [];
        for (const kf of sorted) {
          if (kf.position) posKfs.push({ time: kf.time, value: kf.position, easing: kf.easing });
          if (kf.rotation) rotKfs.push({ time: kf.time, value: kf.rotation, easing: kf.easing });
          if (kf.scale !== undefined) {
            const s: [number, number, number] = Array.isArray(kf.scale)
              ? kf.scale
              : [kf.scale, kf.scale, kf.scale];
            sclKfs.push({ time: kf.time, value: s, easing: kf.easing });
          }
        }
        return {
          pos: sampleVec3(posKfs, [0, 0, 0]),
          rot: sampleVec3(rotKfs, [0, 0, 0]),
          scl: sampleVec3(sclKfs, [1, 1, 1]),
        };
      };

      // Reset to rest before applying this frame's tracks
      snap.root.position.copy(snap.origRootPos);
      snap.root.quaternion.copy(snap.origRootQuat);
      snap.root.scale.copy(snap.origRootScale);
      for (const item of snap.parts) {
        item.mesh.position.copy(item.origLocalPos);
        item.mesh.quaternion.copy(item.origLocalQuat);
        item.mesh.scale.copy(item.origLocalScale);
      }

      const allKfs = grouped.get("__all__");
      if (allKfs) {
        const { pos, rot, scl } = sampleTrackTransform(allKfs);
        buildPivotDelta(snap.assemblyCenter, pos, rot, scl);
        matWorld.copy(matDelta).multiply(snap.origRootWorldMat);
        matLocal.copy(snap.rootParentWorldInv).multiply(matWorld);
        matLocal.decompose(snap.root.position, snap.root.quaternion, snap.root.scale);
      }

      for (const item of snap.parts) {
        const partKfs = grouped.get(item.partName);
        if (!partKfs) continue;
        const { pos, rot, scl } = sampleTrackTransform(partKfs);
        buildPivotDelta(item.partWorldCenter, pos, rot, scl);
        matWorld.copy(matDelta).multiply(item.origWorldMat);
        matLocal.copy(item.parentWorldInv).multiply(matWorld);
        matLocal.decompose(item.mesh.position, item.mesh.quaternion, item.mesh.scale);
      }
      snap.root.updateMatrixWorld(true);
    }
  };

  const captureTurntableBase = () => {
    const activeCam = cameraRef.current;
    const controls = controlsRef.current;
    if (!activeCam || !controls) return;
    animTurntableTargetRef.current = controls.target.clone();
    animTurntableOffsetRef.current = activeCam.position
      .clone()
      .sub(controls.target);
  };

  const handleOpenAnimation = () => {
    if (!hasAnimation) return;
    if (animOpen) {
      handleCloseAnimation();
      return;
    }
    setAlignOpen(false);
    setStepOpen(false);
    setPartsOpen(false);
    setMaterialOpen(false);
    setTransformOpen(false);
    setTransformMode(null);
    if (cameraAnimCancelRef.current) {
      cameraAnimCancelRef.current();
      cameraAnimCancelRef.current = null;
    }
    captureAnimationSnapshot();
    const src = getEffectiveSource(animSource, animation, animClips.length);
    setAnimSource(src);
    const shouldLoop =
      src === "spec" && animation ? animation.loop : true;
    setAnimLoop(shouldLoop);
    animStateRef.current.loop = shouldLoop;
    animStateRef.current.source = src;
    animStateRef.current.duration = getAnimationDuration(src);
    if (src === "spec" && animation?.intensity !== undefined) {
      setAnimIntensity(animation.intensity);
      animStateRef.current.intensity = animation.intensity;
    }
    if (src === "spec" && animation?.mode === "turntable") {
      captureTurntableBase();
    }
    animStateRef.current.progress = 0;
    animStateRef.current.pingPongDir = 1;
    animStateRef.current.lastFrameMs = performance.now();
    animStateRef.current.lastUiSyncMs = performance.now();
    setAnimProgress(0);
    setAnimOpen(true);
    setAnimPlaying(true);
  };

  const handleCloseAnimation = () => {
    setAnimPlaying(false);
    setAnimOpen(false);
    animStateRef.current.progress = 0;
    animStateRef.current.pingPongDir = 1;
    animTurntableOffsetRef.current = null;
    animTurntableTargetRef.current = null;
    setAnimProgress(0);
    restoreAnimationTransforms();
  };

  const handleAnimSourceChange = (nextSource: AnimationSourceId) => {
    restoreAnimationTransforms();
    setAnimSource(nextSource);
    animStateRef.current.source = nextSource;
    animStateRef.current.progress = 0;
    animStateRef.current.pingPongDir = 1;
    animStateRef.current.duration = getAnimationDuration(nextSource);
    animStateRef.current.lastFrameMs = performance.now();
    setAnimProgress(0);
    if (nextSource === "spec" && animation?.mode === "turntable") {
      captureTurntableBase();
    } else {
      animTurntableOffsetRef.current = null;
      animTurntableTargetRef.current = null;
    }
    applyAnimationFrame(nextSource, 0, animIntensity);
  };

  const handleAnimTogglePlay = () => {
    if (!hasAnimation) return;
    setAnimPlaying((prev) => {
      const next = !prev;
      if (next) {
        if (animStateRef.current.progress >= 0.999 && animStateRef.current.pingPongDir === 1) {
          animStateRef.current.progress = 0;
          setAnimProgress(0);
        }
        if (
          effectiveAnimSource === "spec" &&
          animation?.mode === "turntable" &&
          !animTurntableOffsetRef.current
        ) {
          captureTurntableBase();
        }
        animStateRef.current.lastFrameMs = performance.now();
        animStateRef.current.lastUiSyncMs = performance.now();
      }
      return next;
    });
  };

  const handleAnimReset = () => {
    animStateRef.current.progress = 0;
    animStateRef.current.pingPongDir = 1;
    animStateRef.current.lastFrameMs = performance.now();
    setAnimProgress(0);
    if (effectiveAnimSource === "spec" && animation?.mode === "turntable") {
      applyAnimationFrame(effectiveAnimSource, 0, animIntensity);
    } else {
      restoreAnimationTransforms();
      applyAnimationFrame(effectiveAnimSource, 0, animIntensity);
    }
  };

  const handleAnimSeek = (nextProgress: number) => {
    if (!hasAnimation) return;
    const clamped = THREE.MathUtils.clamp(nextProgress, 0, 1);
    animStateRef.current.progress = clamped;
    animStateRef.current.lastFrameMs = performance.now();
    setAnimProgress(clamped);
    applyAnimationFrame(effectiveAnimSource, clamped, animIntensity);
  };

  const handleAnimIntensityChange = (nextVal: number) => {
    setAnimIntensity(nextVal);
    animStateRef.current.intensity = nextVal;
    if (
      animOpen &&
      effectiveAnimSource === "spec" &&
      (animation?.mode === "explode" || animation?.mode === "assemble")
    ) {
      applyAnimationFrame(effectiveAnimSource, animStateRef.current.progress, nextVal);
    }
  };

  // Strictly close & reset when model has no animation, and auto-open timeline when AI attaches a new animation
  useEffect(() => {
    if (!hasAnimation) {
      if (animOpen || animPlaying) {
        setAnimPlaying(false);
        setAnimOpen(false);
        animStateRef.current.progress = 0;
        animStateRef.current.pingPongDir = 1;
        animTurntableOffsetRef.current = null;
        animTurntableTargetRef.current = null;
        setAnimProgress(0);
        restoreAnimationTransforms();
      }
      if (!animation) {
        lastSeenAnimCreatedAtRef.current = null;
      }
      return;
    }

    if (
      animation?.enabled &&
      animation.createdAt !== lastSeenAnimCreatedAtRef.current &&
      glbAvailable
    ) {
      lastSeenAnimCreatedAtRef.current = animation.createdAt;
      restoreAnimationTransforms();
      captureAnimationSnapshot();
      setAnimSource("spec");
      setAnimLoop(animation.loop);
      setAnimIntensity(animation.intensity ?? 1);
      animStateRef.current.source = "spec";
      animStateRef.current.loop = animation.loop;
      animStateRef.current.intensity = animation.intensity ?? 1;
      animStateRef.current.duration = Math.max(animation.duration || 4, 0.1);
      animStateRef.current.progress = 0;
      animStateRef.current.pingPongDir = 1;
      animStateRef.current.lastFrameMs = performance.now();
      animStateRef.current.lastUiSyncMs = performance.now();
      if (animation.mode === "turntable") {
        captureTurntableBase();
      } else {
        animTurntableOffsetRef.current = null;
        animTurntableTargetRef.current = null;
      }
      setTransformMode(null);
      setAnimProgress(0);
      setAnimOpen(true);
      setAnimPlaying(true);
    }
  }, [hasAnimation, animation, glbAvailable, modelLoadTick]);

  // Pause playback automatically when leaving 3D mode
  useEffect(() => {
    if (mode !== "3d" && animPlaying) {
      setAnimPlaying(false);
    }
  }, [mode, animPlaying]);

  const selectedList = useMemo(() => Array.from(multiSelectedParts), [multiSelectedParts]);
  const allSelectedHidden =
    selectedList.length > 0 && selectedList.every((n) => hiddenParts.has(n));
  const totalFaces = partNames.reduce((acc, name) => acc + (parts[name]?.faces ?? 0), 0);
  const allWatertight =
    partNames.length > 0 && partNames.every((name) => parts[name]?.watertight);
  const combinedSize = useMemo(() => {
    if (partNames.length === 0) return null;
    let minX = Infinity,
      minY = Infinity,
      minZ = Infinity;
    let maxX = -Infinity,
      maxY = -Infinity,
      maxZ = -Infinity;
    for (const name of partNames) {
      const p = parts[name];
      if (!p) continue;
      minX = Math.min(minX, p.bbox_min[0]);
      minY = Math.min(minY, p.bbox_min[1]);
      minZ = Math.min(minZ, p.bbox_min[2]);
      maxX = Math.max(maxX, p.bbox_max[0]);
      maxY = Math.max(maxY, p.bbox_max[1]);
      maxZ = Math.max(maxZ, p.bbox_max[2]);
    }
    if (!Number.isFinite(minX)) return null;
    return [maxX - minX, maxY - minY, maxZ - minZ] as [number, number, number];
  }, [parts, partNames]);

  const maxModelSpan = combinedSize
    ? Math.max(combinedSize[0], combinedSize[1], combinedSize[2], 0.001)
    : 10;
  const autoGridStep = useMemo(() => computeAutoGridStep(maxModelSpan), [maxModelSpan]);
  const effectiveGridStep = gridStepOverride ?? autoGridStep;
  const stepPresets = STEP_PRESETS_BY_UNIT[unit] || STEP_PRESETS_BY_UNIT.mm;

  // Sync multi-selection when parent changes selectedPart externally (rename/duplicate/delete/clear)
  useEffect(() => {
    if (!selectedPart) {
      setMultiSelectedParts((prev) => (prev.size === 0 ? prev : new Set()));
      return;
    }
    setMultiSelectedParts((prev) => {
      if (prev.has(selectedPart)) return prev;
      return new Set([selectedPart]);
    });
  }, [selectedPart]);

  // Keep transform rename input synced with selected part
  useEffect(() => {
    setRenameInput(selectedPart || "");
    setRenameError(null);
    if (!selectedPart || selectedList.length !== 1) {
      setTransformOpen(false);
    }
  }, [selectedPart, selectedList.length]);

  // Prune hidden and selected parts that no longer exist in scene
  useEffect(() => {
    setHiddenParts((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<string>();
      for (const name of prev) {
        if (parts[name]) next.add(name);
        else changed = true;
      }
      return changed ? next : prev;
    });
    setMultiSelectedParts((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<string>();
      for (const name of prev) {
        if (parts[name]) next.add(name);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [parts]);

  // Reset per-engine material overrides when switching between Sculta and Bob
  useEffect(() => {
    setPartMaterialOverrides({});
    setMaterialOpen(false);
  }, [engineLabel]);

  // Trigger a clean layout/renderer resize whenever studio fullscreen toggles
  useEffect(() => {
    const raf = window.requestAnimationFrame(() => {
      window.dispatchEvent(new Event("resize"));
    });
    return () => window.cancelAnimationFrame(raf);
  }, [isFullscreen]);

  // Allow Escape to exit fullscreen even when viewing Quad PNG or Blueprint SVG
  useEffect(() => {
    if (!isFullscreen || mode === "3d") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsFullscreen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isFullscreen, mode]);

  // Close popovers on outside click / Escape
  useEffect(() => {
    if (!alignOpen && !stepOpen && !partsOpen && !materialOpen && !transformOpen) return;
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (alignOpen && alignPopoverRef.current && !alignPopoverRef.current.contains(target)) {
        setAlignOpen(false);
      }
      if (stepOpen && stepPopoverRef.current && !stepPopoverRef.current.contains(target)) {
        setStepOpen(false);
      }
      if (partsOpen && partsPopoverRef.current && !partsPopoverRef.current.contains(target)) {
        setPartsOpen(false);
      }
      if (
        materialOpen &&
        materialPopoverRef.current &&
        !materialPopoverRef.current.contains(target) &&
        !(materialDockBtnRef.current && materialDockBtnRef.current.contains(target))
      ) {
        setMaterialOpen(false);
      }
      if (transformOpen && transformPopoverRef.current && !transformPopoverRef.current.contains(target)) {
        setTransformOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setAlignOpen(false);
        setStepOpen(false);
        setPartsOpen(false);
        setMaterialOpen(false);
        setTransformOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [alignOpen, stepOpen, partsOpen, materialOpen, transformOpen]);

  const getViewportAspect = () => {
    const el = containerRef.current;
    if (!el || el.clientWidth <= 0 || el.clientHeight <= 0) return 16 / 9;
    return el.clientWidth / el.clientHeight;
  };

  const applyOrthoFrustum = (
    ortho: THREE.OrthographicCamera,
    halfHeight: number,
    aspect: number,
    distance: number
  ) => {
    const safeHalfH = Math.max(halfHeight, 0.05);
    const safeAspect = Math.max(aspect, 0.1);
    ortho.left = -safeHalfH * safeAspect;
    ortho.right = safeHalfH * safeAspect;
    ortho.top = safeHalfH;
    ortho.bottom = -safeHalfH;
    ortho.zoom = 1;
    ortho.near = -Math.max(distance * 20, 200);
    ortho.far = Math.max(distance * 40, 400);
    ortho.updateProjectionMatrix();
  };

  const switchProjectionMode = (nextMode: "perspective" | "orthographic") => {
    if (projectionModeRef.current === nextMode) return;
    const persp = perspCameraRef.current;
    const ortho = orthoCameraRef.current;
    const controls = controlsRef.current;
    const tc = transformControlsRef.current;
    if (!persp || !ortho || !controls) {
      projectionModeRef.current = nextMode;
      setProjectionMode(nextMode);
      return;
    }

    if (cameraAnimCancelRef.current) {
      cameraAnimCancelRef.current();
      cameraAnimCancelRef.current = null;
    }

    const target = controls.target;
    const aspect = getViewportAspect();
    const fovRad = THREE.MathUtils.degToRad(persp.fov * 0.5);

    if (nextMode === "orthographic") {
      const dist = Math.max(persp.position.distanceTo(target), 0.05);
      const halfH = Math.tan(fovRad) * dist;
      ortho.position.copy(persp.position);
      ortho.quaternion.copy(persp.quaternion);
      ortho.up.copy(persp.up);
      applyOrthoFrustum(ortho, halfH, aspect, dist);
      cameraRef.current = ortho;
      controls.object = ortho;
      if (tc) tc.camera = ortho;
    } else {
      const visibleHalfH =
        ((ortho.top - ortho.bottom) * 0.5) / Math.max(ortho.zoom, 1e-4);
      const dist = Math.max(visibleHalfH / Math.tan(fovRad), 0.05);
      const dir = ortho.position.clone().sub(target);
      if (dir.lengthSq() < 1e-6) dir.set(0.82, 0.58, 0.92);
      dir.normalize();
      persp.aspect = aspect;
      persp.position.copy(target).addScaledVector(dir, dist);
      persp.up.copy(ortho.up);
      persp.near = THREE.MathUtils.clamp(dist * 0.01, 0.002, 0.08);
      persp.far = Math.max(dist * 60, 300);
      persp.updateProjectionMatrix();
      cameraRef.current = persp;
      controls.object = persp;
      if (tc) tc.camera = persp;
    }

    const prevDamping = controls.enableDamping;
    controls.enableDamping = false;
    controls.update();
    controls.enableDamping = prevDamping;

    projectionModeRef.current = nextMode;
    setProjectionMode(nextMode);
  };

  const fitCamera = () => {
    const bounds = frameBoundsRef.current;
    const camera = cameraRef.current;
    const persp = perspCameraRef.current;
    const controls = controlsRef.current;
    if (!bounds || !camera || !controls) return;
    const fov = persp?.fov ?? 36;
    const fovRad = (fov * Math.PI) / 180;
    const distance = Math.max(bounds.radius / Math.sin(fovRad / 2), 0.05) * 1.45;
    const dir = new THREE.Vector3(0.82, 0.58, 0.92).normalize();
    controls.target.copy(bounds.center);
    if (camera instanceof THREE.OrthographicCamera) {
      const aspect = getViewportAspect();
      const halfH = Math.max(bounds.radius * 1.18, (bounds.radius * 1.18) / Math.max(aspect, 0.25));
      camera.position.copy(bounds.center).addScaledVector(dir, distance);
      applyOrthoFrustum(camera, halfH, aspect, distance);
    } else {
      camera.position.copy(bounds.center).addScaledVector(dir, distance);
      camera.near = THREE.MathUtils.clamp(distance * 0.01, 0.002, 0.08);
      camera.far = Math.max(distance * 60, 300);
      camera.updateProjectionMatrix();
    }
    controls.maxDistance = distance * 14;
    // Allow zooming right up to fine CAD features (holes, threads, chamfers)
    controls.minDistance = Math.max(bounds.radius * 0.008, 0.005);
    controls.update();
  };

  const animateCameraToView = (view: GizmoViewId) => {
    setActiveCameraView(view);
    const camera = cameraRef.current;
    const persp = perspCameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls) return;

    if (cameraAnimCancelRef.current) {
      cameraAnimCancelRef.current();
      cameraAnimCancelRef.current = null;
    }

    const targetDir = GIZMO_VIEW_DIRECTIONS[view].clone().normalize();
    const target = controls.target.clone();
    const currentOffset = camera.position.clone().sub(target);
    const bounds = frameBoundsRef.current;
    const fov = persp?.fov ?? 36;
    const fallbackDist = bounds
      ? Math.max(bounds.radius / Math.sin(((fov * Math.PI) / 180) / 2), 0.05) * 1.45
      : 6.5;
    const distance =
      currentOffset.length() > 0.02 ? currentOffset.length() : fallbackDist;

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    const applyDirection = (dir: THREE.Vector3) => {
      camera.position.copy(target).addScaledVector(dir, distance);
      camera.lookAt(target);
      const prevDamping = controls.enableDamping;
      controls.enableDamping = false;
      controls.update();
      controls.enableDamping = prevDamping;
    };

    if (prefersReducedMotion || currentOffset.lengthSq() < 1e-6) {
      applyDirection(targetDir);
      return;
    }

    const startSph = new THREE.Spherical().setFromVector3(currentOffset.clone().normalize());
    const endSph = new THREE.Spherical().setFromVector3(targetDir);
    // Take shortest horizontal orbit path around vertical axis
    const deltaTheta =
      ((endSph.theta - startSph.theta + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    const deltaPhi = endSph.phi - startSph.phi;

    const durationMs = 280;
    const startTime = performance.now();
    let rafId = 0;
    let cancelled = false;
    const tmpSph = new THREE.Spherical();
    const tmpVec = new THREE.Vector3();

    const cancel = () => {
      if (cancelled) return;
      cancelled = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      if (cameraAnimCancelRef.current === cancel) {
        cameraAnimCancelRef.current = null;
      }
    };
    cameraAnimCancelRef.current = cancel;

    const step = (now: number) => {
      if (cancelled) return;
      const rawT = Math.min(1, (now - startTime) / durationMs);
      const eased = 1 - Math.pow(1 - rawT, 3);
      tmpSph.set(
        1,
        Math.max(0.001, Math.min(Math.PI - 0.001, startSph.phi + deltaPhi * eased)),
        startSph.theta + deltaTheta * eased
      );
      tmpVec.setFromSpherical(tmpSph).normalize();
      applyDirection(tmpVec);

      if (rawT < 1) {
        rafId = window.requestAnimationFrame(step);
      } else {
        applyDirection(targetDir);
        cancel();
      }
    };

    rafId = window.requestAnimationFrame(step);
  };

  const focusParts = (targetNames: string[]) => {
    const group = modelGroupRef.current;
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!group || !camera || !controls || targetNames.length === 0) return;
    const targetSet = new Set(targetNames);
    const box = new THREE.Box3();
    let found = false;
    group.traverse((obj) => {
      if (
        obj instanceof THREE.Mesh &&
        !obj.userData.isSelectionOutline &&
        typeof obj.userData.scultaPartName === "string" &&
        targetSet.has(obj.userData.scultaPartName)
      ) {
        box.expandByObject(obj);
        found = true;
      }
    });
    if (!found || box.isEmpty()) return;
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const fov = perspCameraRef.current?.fov ?? 36;
    const fovRad = (fov * Math.PI) / 180;
    const radius = Math.max(sphere.radius, 0.12);
    const distance = (radius / Math.sin(fovRad / 2)) * 1.65;
    const currentDir = camera.position.clone().sub(controls.target);
    if (currentDir.lengthSq() < 0.0001) {
      currentDir.set(0.82, 0.58, 0.92);
    }
    currentDir.normalize();
    camera.position.copy(sphere.center).addScaledVector(currentDir, distance);
    controls.target.copy(sphere.center);
    controls.minDistance = Math.min(controls.minDistance, Math.max(radius * 0.015, 0.005));
    controls.maxDistance = Math.max(controls.maxDistance, distance * 14);
    if (camera instanceof THREE.OrthographicCamera) {
      const aspect = getViewportAspect();
      const halfH = Math.max(radius * 1.3, (radius * 1.3) / Math.max(aspect, 0.25));
      applyOrthoFrustum(camera, halfH, aspect, distance);
    } else {
      camera.near = THREE.MathUtils.clamp(distance * 0.01, 0.002, 0.08);
      camera.updateProjectionMatrix();
    }
    controls.update();
  };

  const focusPart = (partName: string) => {
    focusParts([partName]);
  };

  const selectSinglePart = (partName: string | null) => {
    const next = partName ? new Set([partName]) : new Set<string>();
    selectedSetRef.current = next;
    setMultiSelectedParts(next);
    onSelectPartRef.current?.(partName);
  };

  const toggleMultiSelectPart = (partName: string) => {
    const next = new Set(selectedSetRef.current);
    if (next.has(partName)) {
      next.delete(partName);
    } else {
      next.add(partName);
    }
    selectedSetRef.current = next;
    setMultiSelectedParts(next);
    const primary = next.has(partName)
      ? partName
      : Array.from(next).pop() ?? null;
    onSelectPartRef.current?.(primary);
  };

  const selectAllParts = () => {
    const all = partsKeysRef.current;
    if (all.length === 0) return;
    const visible = all.filter((n) => !hiddenPartsRef.current.has(n));
    const targets = visible.length > 0 ? visible : all;
    const next = new Set(targets);
    selectedSetRef.current = next;
    setMultiSelectedParts(next);
    onSelectPartRef.current?.(targets[targets.length - 1] ?? null);
    showLocalNotice(
      isEnRef.current
        ? visible.length > 0 && visible.length < all.length
          ? `Selected ${targets.length} visible part${targets.length === 1 ? "" : "s"}`
          : `Selected all ${targets.length} part${targets.length === 1 ? "" : "s"}`
        : visible.length > 0 && visible.length < all.length
        ? `已全选 ${targets.length} 个可见零件`
        : `已全选 ${targets.length} 个零件`
    );
  };

  const showLocalNotice = (msg: string) => {
    if (localNoticeTimerRef.current !== null) {
      window.clearTimeout(localNoticeTimerRef.current);
      localNoticeTimerRef.current = null;
    }
    setLocalNotice(msg);
    localNoticeTimerRef.current = window.setTimeout(() => {
      setLocalNotice(null);
      localNoticeTimerRef.current = null;
    }, 2600);
  };

  useEffect(() => {
    return () => {
      if (localNoticeTimerRef.current !== null) {
        window.clearTimeout(localNoticeTimerRef.current);
        localNoticeTimerRef.current = null;
      }
    };
  }, []);

  const toggleHidePart = (partName: string) => {
    setHiddenParts((prev) => {
      const next = new Set(prev);
      if (next.has(partName)) next.delete(partName);
      else next.add(partName);
      return next;
    });
  };

  const toggleHideSelectedParts = () => {
    const valid = Array.from(selectedSetRef.current).filter((n) =>
      partsKeysRef.current.includes(n)
    );
    if (valid.length === 0) return false;
    const shouldHide = valid.some((n) => !hiddenPartsRef.current.has(n));
    setHiddenParts((prev) => {
      const next = new Set(prev);
      for (const n of valid) {
        if (shouldHide) next.add(n);
        else next.delete(n);
      }
      return next;
    });
    if (valid.length === 1) {
      showLocalNotice(
        isEnRef.current
          ? shouldHide
            ? `Temporarily hid @${valid[0]} (Shift+H to show all)`
            : `Shown @${valid[0]}`
          : shouldHide
          ? `已临时隐藏 @${valid[0]}（按 Shift+H 全部显示）`
          : `已显示 @${valid[0]}`
      );
    } else {
      showLocalNotice(
        isEnRef.current
          ? shouldHide
            ? `Temporarily hid ${valid.length} parts (Shift+H to show all)`
            : `Shown ${valid.length} parts`
          : shouldHide
          ? `已临时隐藏 ${valid.length} 个零件（按 Shift+H 全部显示）`
          : `已显示 ${valid.length} 个零件`
      );
    }
    return true;
  };

  const repositionTransformPivot = () => {
    const tc = transformControlsRef.current;
    const pivot = transformPivotRef.current;
    const group = modelGroupRef.current;
    if (!tc || !pivot || !group || isDraggingGizmoRef.current) return;

    const currentMode = transformModeRef.current;
    const currentSelected = Array.from(selectedSetRef.current).filter(
      (n) => partsKeysRef.current.includes(n) && !hiddenPartsRef.current.has(n)
    );
    if (!currentMode || currentSelected.length === 0 || mode !== "3d" || !glbAvailable) {
      tc.detach();
      return;
    }

    const selSet = new Set(currentSelected);
    const box = new THREE.Box3();
    let found = false;
    group.traverse((obj) => {
      if (
        obj instanceof THREE.Mesh &&
        !obj.userData.isSelectionOutline &&
        obj.visible &&
        typeof obj.userData.scultaPartName === "string" &&
        selSet.has(obj.userData.scultaPartName)
      ) {
        box.expandByObject(obj);
        found = true;
      }
    });
    if (!found || box.isEmpty()) {
      tc.detach();
      return;
    }

    const center = box.getCenter(new THREE.Vector3());
    pivot.position.copy(center);
    pivot.quaternion.identity();
    pivot.scale.set(1, 1, 1);
    pivot.updateMatrixWorld(true);
    tc.setMode(currentMode);
    tc.enabled = !isBusyRef.current;
    if (tc.object !== pivot) {
      tc.attach(pivot);
    }
  };

  const applyLocalAffineTransform = (
    targetPartNames: string[],
    transform: PartTransformPayload
  ): boolean => {
    const metrics = metricsRef.current;
    const group = modelGroupRef.current;
    if (!metrics || !group || !isPureAffineTransform(transform) || targetPartNames.length === 0) {
      return false;
    }

    const nameSet = new Set(targetPartNames);
    const targetMeshes: THREE.Mesh[] = [];
    group.traverse((obj) => {
      if (
        obj instanceof THREE.Mesh &&
        !obj.userData.isSelectionOutline &&
        typeof obj.userData.scultaPartName === "string" &&
        nameSet.has(obj.userData.scultaPartName)
      ) {
        targetMeshes.push(obj);
      }
    });
    if (targetMeshes.length === 0) return false;

    metrics.root.updateMatrixWorld(true);
    const deltaWorld = new THREE.Matrix4();
    const vs = metrics.visualScale;

    const getWorldPivot = (pc?: [number, number, number]): THREE.Vector3 => {
      if (pc) {
        return metrics.root.localToWorld(new THREE.Vector3(pc[0], pc[2], -pc[1]));
      }
      const b = new THREE.Box3();
      for (const m of targetMeshes) b.expandByObject(m);
      return b.getCenter(new THREE.Vector3());
    };

    if (transform.move) {
      const [dx, dy, dz] = transform.move;
      if (Math.abs(dx) > 1e-6 || Math.abs(dy) > 1e-6 || Math.abs(dz) > 1e-6) {
        const tMat = new THREE.Matrix4().makeTranslation(dx * vs, dz * vs, -dy * vs);
        deltaWorld.premultiply(tMat);
      }
    }

    if (transform.rot) {
      const [rx, ry, rz] = transform.rot;
      if (Math.abs(rx) > 1e-6 || Math.abs(ry) > 1e-6 || Math.abs(rz) > 1e-6) {
        const qSculta = new THREE.Quaternion().setFromEuler(
          new THREE.Euler(
            THREE.MathUtils.degToRad(rx),
            THREE.MathUtils.degToRad(ry),
            THREE.MathUtils.degToRad(rz),
            "ZYX"
          )
        );
        const qThree = new THREE.Quaternion(qSculta.x, qSculta.z, -qSculta.y, qSculta.w).normalize();
        const pw = getWorldPivot(transform.pivotCenter);
        const toOrig = new THREE.Matrix4().makeTranslation(-pw.x, -pw.y, -pw.z);
        const rotMat = new THREE.Matrix4().makeRotationFromQuaternion(qThree);
        const back = new THREE.Matrix4().makeTranslation(pw.x, pw.y, pw.z);
        const step = new THREE.Matrix4().multiplyMatrices(back, rotMat).multiply(toOrig);
        deltaWorld.premultiply(step);
      }
    }

    if (transform.scale) {
      const [sx, sy, sz] = transform.scale;
      if (Math.abs(sx - 1) > 1e-6 || Math.abs(sy - 1) > 1e-6 || Math.abs(sz - 1) > 1e-6) {
        const pw = getWorldPivot(transform.pivotCenter);
        const toOrig = new THREE.Matrix4().makeTranslation(-pw.x, -pw.y, -pw.z);
        const scaleMat = new THREE.Matrix4().makeScale(sx, sz, sy);
        const back = new THREE.Matrix4().makeTranslation(pw.x, pw.y, pw.z);
        const step = new THREE.Matrix4().multiplyMatrices(back, scaleMat).multiply(toOrig);
        deltaWorld.premultiply(step);
      }
    }

    const nextWorld = new THREE.Matrix4();
    const nextLocal = new THREE.Matrix4();
    const parentWorldInv = new THREE.Matrix4();

    for (const mesh of targetMeshes) {
      mesh.updateMatrixWorld(true);
      if (mesh.parent) {
        parentWorldInv.copy(mesh.parent.matrixWorld).invert();
      } else {
        parentWorldInv.identity();
      }
      nextWorld.multiplyMatrices(deltaWorld, mesh.matrixWorld);
      nextLocal.multiplyMatrices(parentWorldInv, nextWorld);
      nextLocal.decompose(mesh.position, mesh.quaternion, mesh.scale);
      mesh.updateMatrixWorld(true);
    }

    const finalBox = new THREE.Box3().setFromObject(group);
    if (!finalBox.isEmpty()) {
      const sphere = finalBox.getBoundingSphere(new THREE.Sphere());
      frameBoundsRef.current = {
        center: sphere.center.clone(),
        radius: Math.max(sphere.radius, 0.5),
      };
    }

    repositionTransformPivot();
    captureAnimationSnapshot();
    return true;
  };

  useEffect(() => {
    if (!actionsRef) return;
    actionsRef.current = {
      applyLocalTransform: applyLocalAffineTransform,
      skipGlbReloadForRevision: (rev: number) => {
        if (rev > 0) {
          skipGlbReloadRevisionsRef.current.add(rev);
          if (skipGlbReloadRevisionsRef.current.size > 24) {
            const first = skipGlbReloadRevisionsRef.current.values().next().value;
            if (typeof first === "number") skipGlbReloadRevisionsRef.current.delete(first);
          }
        }
      },
      captureThumbnail: () => {
        const renderer = rendererRef.current;
        const scene = sceneRef.current;
        const camera = cameraRef.current;
        const group = modelGroupRef.current;
        if (!renderer || !scene || !camera || !group || group.children.length === 0) {
          return null;
        }
        try {
          renderer.render(scene, camera);
          const srcCanvas = renderer.domElement;
          if (!srcCanvas.width || !srcCanvas.height) return null;
          const outW = 320;
          const outH = 200;
          const off = document.createElement("canvas");
          off.width = outW;
          off.height = outH;
          const ctx = off.getContext("2d");
          if (!ctx) return null;
          ctx.fillStyle = "#EEF1F5";
          ctx.fillRect(0, 0, outW, outH);
          const srcRatio = srcCanvas.width / srcCanvas.height;
          const dstRatio = outW / outH;
          let sx = 0;
          let sy = 0;
          let sw = srcCanvas.width;
          let sh = srcCanvas.height;
          if (srcRatio > dstRatio) {
            sw = srcCanvas.height * dstRatio;
            sx = (srcCanvas.width - sw) * 0.5;
          } else {
            sh = srcCanvas.width / dstRatio;
            sy = (srcCanvas.height - sh) * 0.5;
          }
          ctx.drawImage(srcCanvas, sx, sy, sw, sh, 0, 0, outW, outH);
          return off.toDataURL("image/jpeg", 0.78);
        } catch {
          return null;
        }
      },
    };
    return () => {
      if (actionsRef) actionsRef.current = null;
    };
  });

  useEffect(() => {
    repositionTransformPivot();
  }, [
    transformMode,
    multiSelectedParts,
    hiddenParts,
    mode,
    glbAvailable,
    isBusy,
    modelLoadTick,
    alignBottom,
    centerOrigin,
    snapToGrid,
    effectiveGridStep,
  ]);

  // Keyboard shortcuts in 3D view (Ctrl/Cmd+A, W/G, E/R, S, Delete/Backspace, F, H, Shift+H/Alt+H, Escape, Ctrl/Cmd+Z, Ctrl/Cmd+Y/Ctrl+Shift+Z)
  useEffect(() => {
    if (mode !== "3d") return;
    const onKeyDown = (e: KeyboardEvent) => {
      const activeEl = document.activeElement;
      const isEditingText =
        activeEl instanceof HTMLInputElement ||
        activeEl instanceof HTMLTextAreaElement ||
        activeEl instanceof HTMLSelectElement ||
        (activeEl instanceof HTMLElement && activeEl.isContentEditable);
      if (isEditingText) return;

      const isMod = e.metaKey || e.ctrlKey;
      const keyLower = e.key.toLowerCase();

      // Undo / Redo
      if (isMod && (keyLower === "y" || (keyLower === "z" && e.shiftKey)) && !e.altKey) {
        if (canRedoActionRef.current && !isBusyRef.current) {
          e.preventDefault();
          onRedoLastActionRef.current?.();
        }
        return;
      }
      if (isMod && keyLower === "z" && !e.shiftKey && !e.altKey) {
        if (canUndoActionRef.current && !isBusyRef.current) {
          e.preventDefault();
          onUndoLastActionRef.current?.();
        }
        return;
      }

      const isKeyA = e.code === "KeyA" || keyLower === "a";
      if (isMod && isKeyA && !e.shiftKey && !e.altKey) {
        if (glbAvailable && partsKeysRef.current.length > 0) {
          e.preventDefault();
          selectAllParts();
        }
        return;
      }

      if (
        e.key === "Escape" &&
        !alignOpen &&
        !stepOpen &&
        !partsOpen &&
        !materialOpen &&
        !transformOpen
      ) {
        if (isFullscreen) {
          setIsFullscreen(false);
          return;
        }
        if (transformModeRef.current) {
          setTransformMode(null);
          return;
        }
        if (selectedSetRef.current.size > 0) {
          selectSinglePart(null);
          return;
        }
      }

      // Transform gizmo mode shortcuts when parts are selected
      if (!isMod && !e.altKey && selectedSetRef.current.size > 0 && glbAvailable) {
        if (keyLower === "w" || keyLower === "g") {
          e.preventDefault();
          setTransformMode((curr) => (curr === "translate" ? null : "translate"));
          return;
        }
        if (keyLower === "e" || keyLower === "r") {
          e.preventDefault();
          setTransformMode((curr) => (curr === "rotate" ? null : "rotate"));
          return;
        }
        if (keyLower === "s") {
          e.preventDefault();
          setTransformMode((curr) => (curr === "scale" ? null : "scale"));
          return;
        }
      }

      if ((e.key === "Delete" || e.key === "Backspace") && !isBusy) {
        const currentSelected = Array.from(selectedSetRef.current).filter((n) =>
          partsKeysRef.current.includes(n)
        );
        if (currentSelected.length > 1 && onDeletePartsRef.current) {
          e.preventDefault();
          onDeletePartsRef.current(currentSelected);
          return;
        }
        if (currentSelected.length === 1 && onDeletePartRef.current) {
          e.preventDefault();
          onDeletePartRef.current(currentSelected[0]);
          return;
        }
      }
      if ((e.key === "f" || e.key === "F") && !isMod && !e.altKey) {
        const currentSelected = Array.from(selectedSetRef.current);
        if (currentSelected.length > 0) {
          e.preventDefault();
          focusParts(currentSelected);
        } else if (glbAvailable) {
          e.preventDefault();
          fitCamera();
        }
        return;
      }
      const isKeyH = e.code === "KeyH" || keyLower === "h";
      if (isKeyH && !isMod) {
        if (e.shiftKey || e.altKey) {
          e.preventDefault();
          const hiddenCount = hiddenPartsRef.current.size;
          if (hiddenCount > 0) {
            setHiddenParts(new Set());
            showLocalNotice(
              isEnRef.current
                ? `Shown all ${hiddenCount} hidden part${hiddenCount === 1 ? "" : "s"}`
                : `已显示全部 ${hiddenCount} 个隐藏零件`
            );
          } else {
            showLocalNotice(isEnRef.current ? "No hidden parts" : "当前没有隐藏的零件");
          }
          return;
        }
        if (toggleHideSelectedParts()) {
          e.preventDefault();
          return;
        }
        if (glbAvailable && partsKeysRef.current.length > 0) {
          e.preventDefault();
          showLocalNotice(
            isEnRef.current ? "Select a part first, then press H to hide" : "请先选中零件，再按 H 临时隐藏"
          );
          return;
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mode, alignOpen, stepOpen, partsOpen, materialOpen, transformOpen, isFullscreen, isBusy, glbAvailable]);

  // Reset manual step override when unit changes so step remains sensible
  useEffect(() => {
    setGridStepOverride(null);
    setCustomStepInput("");
  }, [unit]);

  const applyAlignmentToModel = () => {
    const m = metricsRef.current;
    const group = modelGroupRef.current;
    if (!m || !group) return;

    const { root, visualScale, scaledCenter, scaledMinY, rawCenter, rawMinY } = m;
    let posX = 0;
    let posY = 0;
    let posZ = 0;

    if (centerOrigin) {
      posX = -scaledCenter.x;
      posZ = -scaledCenter.z;
    } else if (snapToGrid) {
      const snappedX = snapValue(rawCenter.x, effectiveGridStep);
      const snappedZ = snapValue(rawCenter.z, effectiveGridStep);
      posX = (snappedX - rawCenter.x) * visualScale;
      posZ = (snappedZ - rawCenter.z) * visualScale;
    } else {
      posX = 0;
      posZ = 0;
    }

    if (alignBottom) {
      posY = -scaledMinY;
    } else if (snapToGrid) {
      const snappedY = snapValue(rawMinY, effectiveGridStep);
      posY = (snappedY - rawMinY) * visualScale;
    } else {
      posY = 0;
    }

    root.position.set(posX, posY, posZ);
    root.updateMatrixWorld(true);

    const finalBox = new THREE.Box3().setFromObject(group);
    const sphere = finalBox.getBoundingSphere(new THREE.Sphere());
    frameBoundsRef.current = {
      center: sphere.center.clone(),
      radius: Math.max(sphere.radius, 0.5),
    };
  };

  const rebuildGrid = () => {
    const gridGroup = gridGroupRef.current;
    if (!gridGroup) return;

    while (gridGroup.children.length > 0) {
      const child = gridGroup.children[0];
      gridGroup.remove(child);
      if (child instanceof THREE.GridHelper) {
        child.geometry.dispose();
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (const m of mats) m.dispose();
      }
    }

    // Match visual scale to normalized 4.0-unit scene span
    const visualScale = metricsRef.current?.visualScale ?? 4.0 / Math.max(maxModelSpan, 0.001);
    const cellVisual = effectiveGridStep * visualScale;
    const minGridSize = 10;
    const rawDivisions = Math.ceil(minGridSize / Math.max(cellVisual, 0.0001));
    // Clamp divisions safely so tiny step sizes never stall WebGL
    const divisions = Math.max(4, Math.min(120, rawDivisions % 2 === 0 ? rawDivisions : rawDivisions + 1));
    const gridSize = divisions * cellVisual;

    const minorGrid = new THREE.GridHelper(gridSize, divisions, "#8B9BB0", "#C6CFD9");
    minorGrid.position.y = 0;
    gridGroup.add(minorGrid);

    // Subtle major grid every 5 cells for quick precision counting
    if (divisions >= 10 && divisions % 5 === 0) {
      const majorDiv = divisions / 5;
      const majorGrid = new THREE.GridHelper(gridSize, majorDiv, "#5B6B80", "#9BA8B8");
      majorGrid.position.y = 0.001;
      gridGroup.add(majorGrid);
    }

    gridGroup.visible = showGrid;
  };

  // Initialize Three.js scene once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const width = container.clientWidth || 800;
    const height = container.clientHeight || 600;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#DFE4EC");
    scene.fog = new THREE.Fog("#DFE4EC", 22, 68);
    sceneRef.current = scene;

    const aspect = width / height;
    const camera = new THREE.PerspectiveCamera(36, aspect, 0.01, 200);
    camera.position.set(4, 3, 5);
    const orthoHalfH = 2.4;
    const orthoCamera = new THREE.OrthographicCamera(
      -orthoHalfH * aspect,
      orthoHalfH * aspect,
      orthoHalfH,
      -orthoHalfH,
      -200,
      400
    );
    orthoCamera.position.copy(camera.position);
    perspCameraRef.current = camera;
    orthoCameraRef.current = orthoCamera;
    cameraRef.current = camera;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: "high-performance",
      });
    } catch {
      setWebglLost(true);
      return;
    }

    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.98;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    rendererRef.current = renderer;

    container.appendChild(renderer.domElement);

    const handleLost = (e: Event) => {
      e.preventDefault();
      setWebglLost(true);
    };
    const handleRestored = () => {
      setWebglLost(false);
    };
    renderer.domElement.addEventListener("webglcontextlost", handleLost);
    renderer.domElement.addEventListener("webglcontextrestored", handleRestored);

    // Neutral cool studio lighting for crisp CAD part separation
    const hemi = new THREE.HemisphereLight("#F1F5F9", "#94A3B8", 0.62);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight("#FFFFFF", 1.85);
    keyLight.position.set(8, 12, 7);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.left = -6;
    keyLight.shadow.camera.right = 6;
    keyLight.shadow.camera.top = 6;
    keyLight.shadow.camera.bottom = -6;
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 36;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight("#BBD0EA", 0.65);
    fillLight.position.set(-9, 4, -5);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight("#E2E8F0", 0.72);
    rimLight.position.set(0, 6, -10);
    scene.add(rimLight);

    // Cool neutral procedural studio environment for metallic reflections
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color("#CBD5E1");
    const panelA = new THREE.Mesh(
      new THREE.PlaneGeometry(16, 16),
      new THREE.MeshBasicMaterial({ color: "#FFFFFF", side: THREE.DoubleSide })
    );
    panelA.position.set(0, 10, 6);
    panelA.rotation.x = Math.PI / 2.6;
    envScene.add(panelA);
    const panelB = new THREE.Mesh(
      new THREE.PlaneGeometry(14, 10),
      new THREE.MeshBasicMaterial({ color: "#A8B9CE", side: THREE.DoubleSide })
    );
    panelB.position.set(-10, 2, -4);
    panelB.lookAt(0, 0, 0);
    envScene.add(panelB);
    const panelC = new THREE.Mesh(
      new THREE.PlaneGeometry(12, 8),
      new THREE.MeshBasicMaterial({ color: "#D1DAE6", side: THREE.DoubleSide })
    );
    panelC.position.set(10, 4, -2);
    panelC.lookAt(0, 0, 0);
    envScene.add(panelC);
    const envRT = pmrem.fromScene(envScene);
    scene.environment = envRT.texture;
    pmrem.dispose();

    const gridGroup = new THREE.Group();
    scene.add(gridGroup);
    gridGroupRef.current = gridGroup;

    const axes = new THREE.AxesHelper(2.6);
    axes.position.y = 0.002;
    axes.visible = false;
    scene.add(axes);
    axesRef.current = axes;

    const modelGroup = new THREE.Group();
    scene.add(modelGroup);
    modelGroupRef.current = modelGroup;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.zoomSpeed = 1.15;
    controls.minDistance = 0.005;
    controls.maxDistance = 160;
    controls.minZoom = 0.05;
    controls.maxZoom = 40;
    controls.target.set(0, 0, 0);
    const handleControlsStart = () => {
      if (cameraAnimCancelRef.current) {
        cameraAnimCancelRef.current();
        cameraAnimCancelRef.current = null;
      }
      // Yield turntable camera control immediately when the user orbits manually
      if (
        animStateRef.current.open &&
        animStateRef.current.source === "spec" &&
        animSpecRef.current?.mode === "turntable"
      ) {
        animTurntableOffsetRef.current = null;
        animTurntableTargetRef.current = null;
        if (animStateRef.current.playing) {
          animStateRef.current.playing = false;
          setAnimPlaying(false);
        }
      }
    };
    controls.addEventListener("start", handleControlsStart);
    controlsRef.current = controls;

    // Interactive TransformControls gizmo (Move / Rotate / Scale) attached to an invisible pivot
    const transformPivot = new THREE.Object3D();
    scene.add(transformPivot);
    transformPivotRef.current = transformPivot;

    const transformControls = new TransformControls(camera, renderer.domElement);
    transformControls.setSize(0.88);
    const tcHelper = transformControls.getHelper();
    scene.add(tcHelper);
    transformControlsRef.current = transformControls;

    interface DragTargetSnapshot {
      mesh: THREE.Mesh;
      origWorldMat: THREE.Matrix4;
      origLocalPos: THREE.Vector3;
      origLocalQuat: THREE.Quaternion;
      origLocalScale: THREE.Vector3;
      parentWorldInv: THREE.Matrix4;
    }

    let dragState: {
      mode: GizmoTransformMode;
      partNames: string[];
      scultaPivotCenter: [number, number, number];
      visualScale: number;
      pivotStartPos: THREE.Vector3;
      pivotStartQuat: THREE.Quaternion;
      pivotWorldInv: THREE.Matrix4;
      targets: DragTargetSnapshot[];
      lastPayload: PartTransformPayload | null;
      hasDelta: boolean;
    } | null = null;

    const tmpDeltaWorld = new THREE.Matrix4();
    const tmpLocalMat = new THREE.Matrix4();
    const tmpWorldMat = new THREE.Matrix4();
    const tmpPos = new THREE.Vector3();
    const tmpQuat = new THREE.Quaternion();
    const tmpScale = new THREE.Vector3();
    const tmpDeltaQuat = new THREE.Quaternion();
    const tmpAxisThree = new THREE.Vector3();
    const tmpAxisSculta = new THREE.Vector3();
    const tmpQuatSculta = new THREE.Quaternion();
    const tmpEulerSculta = new THREE.Euler(0, 0, 0, "ZYX");

    const restoreDragTargets = (targets: DragTargetSnapshot[]) => {
      for (const t of targets) {
        t.mesh.position.copy(t.origLocalPos);
        t.mesh.quaternion.copy(t.origLocalQuat);
        t.mesh.scale.copy(t.origLocalScale);
        t.mesh.updateMatrixWorld(true);
      }
    };

    let shiftHeld = false;

    const applyGizmoSnap = (snapInteger: boolean) => {
      if (snapInteger) {
        const vs = metricsRef.current?.visualScale ?? 1;
        transformControls.setTranslationSnap(Math.max(vs, 1e-5));
        transformControls.setRotationSnap(THREE.MathUtils.degToRad(1));
        transformControls.setScaleSnap(1);
      } else {
        transformControls.setTranslationSnap(null);
        transformControls.setRotationSnap(null);
        transformControls.setScaleSnap(null);
      }
    };

    const handleShiftKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Shift" && !shiftHeld) {
        shiftHeld = true;
        applyGizmoSnap(true);
      }
    };
    const handleShiftKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Shift" && shiftHeld) {
        shiftHeld = false;
        applyGizmoSnap(false);
      }
    };
    const handleShiftBlur = () => {
      if (shiftHeld) {
        shiftHeld = false;
        applyGizmoSnap(false);
      }
    };
    window.addEventListener("keydown", handleShiftKeyDown);
    window.addEventListener("keyup", handleShiftKeyUp);
    window.addEventListener("blur", handleShiftBlur);

    const computeScultaDragPayload = (
      state: NonNullable<typeof dragState>
    ): { payload: PartTransformPayload; hasDelta: boolean; hud: string } => {
      const u = unitRef.current;
      const snapSuffix = shiftHeld ? (isEnRef.current ? "   ·   Shift snap" : "   ·   Shift 整数") : "";
      const fmtSigned = (v: number, digits = 2) => {
        const rounded = Math.abs(v) < Math.pow(10, -digits) * 0.5 ? 0 : v;
        const s = rounded.toFixed(digits).replace(/\.?0+$/, "");
        return rounded > 0 ? `+${s}` : s === "-0" ? "0" : s;
      };

      if (state.mode === "translate") {
        const dxT = transformPivot.position.x - state.pivotStartPos.x;
        const dyT = transformPivot.position.y - state.pivotStartPos.y;
        const dzT = transformPivot.position.z - state.pivotStartPos.z;
        const invScale = 1 / Math.max(state.visualScale, 1e-6);
        // Exact inverse of Sculta Z-up -> GLB Y-up: (sx, sy, sz) = (tx, -tz, ty)
        let sx = dxT * invScale;
        let sy = -dzT * invScale;
        let sz = dyT * invScale;
        if (shiftHeld) {
          sx = Math.round(sx);
          sy = Math.round(sy);
          sz = Math.round(sz);
        }
        const hasDelta = Math.abs(sx) > 1e-3 || Math.abs(sy) > 1e-3 || Math.abs(sz) > 1e-3;
        return {
          payload: { move: [sx, sy, sz] },
          hasDelta,
          hud: isEnRef.current
            ? `Move Δ   X ${fmtSigned(sx)}   Y ${fmtSigned(sy)}   Z ${fmtSigned(sz)} ${u}${snapSuffix}`
            : `平移 Δ   X ${fmtSigned(sx)}   Y ${fmtSigned(sy)}   Z ${fmtSigned(sz)} ${u}${snapSuffix}`,
        };
      }

      if (state.mode === "rotate") {
        tmpDeltaQuat
          .copy(transformPivot.quaternion)
          .multiply(state.pivotStartQuat.clone().invert())
          .normalize();
        const clampedW = Math.max(-1, Math.min(1, tmpDeltaQuat.w));
        const angle = 2 * Math.acos(clampedW);
        const s = Math.sqrt(Math.max(0, 1 - clampedW * clampedW));
        if (s > 1e-5 && angle > 1e-5) {
          tmpAxisThree.set(tmpDeltaQuat.x / s, tmpDeltaQuat.y / s, tmpDeltaQuat.z / s).normalize();
        } else {
          tmpAxisThree.set(0, 1, 0);
        }
        tmpAxisSculta.set(tmpAxisThree.x, -tmpAxisThree.z, tmpAxisThree.y).normalize();
        tmpQuatSculta.setFromAxisAngle(tmpAxisSculta, angle);
        tmpEulerSculta.setFromQuaternion(tmpQuatSculta, "ZYX");
        let rx = THREE.MathUtils.radToDeg(tmpEulerSculta.x);
        let ry = THREE.MathUtils.radToDeg(tmpEulerSculta.y);
        let rz = THREE.MathUtils.radToDeg(tmpEulerSculta.z);
        if (shiftHeld) {
          rx = Math.round(rx);
          ry = Math.round(ry);
          rz = Math.round(rz);
        }
        const hasDelta = Math.abs(rx) > 0.05 || Math.abs(ry) > 0.05 || Math.abs(rz) > 0.05;
        return {
          payload: { rot: [rx, ry, rz], pivotCenter: state.scultaPivotCenter },
          hasDelta,
          hud: isEnRef.current
            ? `Rotate Δ   X ${fmtSigned(rx, 1)}°   Y ${fmtSigned(ry, 1)}°   Z ${fmtSigned(rz, 1)}°${snapSuffix}`
            : `旋转 Δ   X ${fmtSigned(rx, 1)}°   Y ${fmtSigned(ry, 1)}°   Z ${fmtSigned(rz, 1)}°${snapSuffix}`,
        };
      }

      // Scale: Three.js X->Sculta X, Three.js Y->Sculta Z, Three.js Z->Sculta Y
      let sx = Math.max(0.05, transformPivot.scale.x);
      let sy = Math.max(0.05, transformPivot.scale.z);
      let sz = Math.max(0.05, transformPivot.scale.y);
      if (shiftHeld) {
        sx = Math.max(1, Math.round(sx));
        sy = Math.max(1, Math.round(sy));
        sz = Math.max(1, Math.round(sz));
      }
      const hasDelta =
        Math.abs(sx - 1) > 0.005 || Math.abs(sy - 1) > 0.005 || Math.abs(sz - 1) > 0.005;
      const fmtScale = (v: number) => v.toFixed(2).replace(/\.?0+$/, "");
      return {
        payload: { scale: [sx, sy, sz], pivotCenter: state.scultaPivotCenter },
        hasDelta,
        hud: isEnRef.current
          ? `Scale   X ×${fmtScale(sx)}   Y ×${fmtScale(sy)}   Z ×${fmtScale(sz)}${snapSuffix}`
          : `缩放   X ×${fmtScale(sx)}   Y ×${fmtScale(sy)}   Z ×${fmtScale(sz)}${snapSuffix}`,
      };
    };

    const handleTcDraggingChanged = (event: { value: unknown }) => {
      const dragging = Boolean(event.value);
      controls.enabled = !dragging;
      if (dragging) {
        if (animStateRef.current.open) {
          animStateRef.current.playing = false;
          setAnimPlaying(false);
          restoreAnimationTransforms();
        }
        isDraggingGizmoRef.current = true;
        const activeMode = transformModeRef.current || "translate";
        const activeParts = Array.from(selectedSetRef.current).filter((n) =>
          partsKeysRef.current.includes(n)
        );
        const group = modelGroupRef.current;
        if (!group || activeParts.length === 0) {
          dragState = null;
          return;
        }
        const activeSet = new Set(activeParts);
        transformPivot.updateMatrixWorld(true);

        // Compute combined Sculta bbox center so rotate/scale stay in place
        let minX = Infinity,
          minY = Infinity,
          minZ = Infinity;
        let maxX = -Infinity,
          maxY = -Infinity,
          maxZ = -Infinity;
        for (const name of activeParts) {
          const info = partsRef.current[name];
          if (!info) continue;
          minX = Math.min(minX, info.bbox_min[0]);
          minY = Math.min(minY, info.bbox_min[1]);
          minZ = Math.min(minZ, info.bbox_min[2]);
          maxX = Math.max(maxX, info.bbox_max[0]);
          maxY = Math.max(maxY, info.bbox_max[1]);
          maxZ = Math.max(maxZ, info.bbox_max[2]);
        }
        const scultaPivotCenter: [number, number, number] = Number.isFinite(minX)
          ? [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5]
          : [0, 0, 0];

        const targets: DragTargetSnapshot[] = [];
        group.traverse((obj) => {
          if (
            obj instanceof THREE.Mesh &&
            !obj.userData.isSelectionOutline &&
            typeof obj.userData.scultaPartName === "string" &&
            activeSet.has(obj.userData.scultaPartName)
          ) {
            obj.updateMatrixWorld(true);
            const parentWorldInv = obj.parent
              ? obj.parent.matrixWorld.clone().invert()
              : new THREE.Matrix4();
            targets.push({
              mesh: obj,
              origWorldMat: obj.matrixWorld.clone(),
              origLocalPos: obj.position.clone(),
              origLocalQuat: obj.quaternion.clone(),
              origLocalScale: obj.scale.clone(),
              parentWorldInv,
            });
          }
        });

        dragState = {
          mode: activeMode,
          partNames: activeParts,
          scultaPivotCenter,
          visualScale: metricsRef.current?.visualScale ?? 1,
          pivotStartPos: transformPivot.position.clone(),
          pivotStartQuat: transformPivot.quaternion.clone(),
          pivotWorldInv: transformPivot.matrixWorld.clone().invert(),
          targets,
          lastPayload: null,
          hasDelta: false,
        };
      } else {
        isDraggingGizmoRef.current = false;
        dragJustEndedRef.current = true;
        window.setTimeout(() => {
          dragJustEndedRef.current = false;
        }, 0);
        setDragHudText(null);

        if (previewThrottleTimerRef.current !== null) {
          window.clearTimeout(previewThrottleTimerRef.current);
          previewThrottleTimerRef.current = null;
        }
        pendingPreviewArgsRef.current = null;

        const finished = dragState;
        dragState = null;
        if (!finished) return;

        if (finished.hasDelta && finished.lastPayload && onTransformPartsRef.current) {
          const payload = finished.lastPayload;
          const names = finished.partNames;
          const targets = finished.targets;
          if (modelGroupRef.current) {
            const finalBox = new THREE.Box3().setFromObject(modelGroupRef.current);
            if (!finalBox.isEmpty()) {
              const sphere = finalBox.getBoundingSphere(new THREE.Sphere());
              frameBoundsRef.current = {
                center: sphere.center.clone(),
                radius: Math.max(sphere.radius, 0.5),
              };
            }
          }
          captureAnimationSnapshot();
          repositionTransformPivot();
          void onTransformPartsRef.current(names, payload).then((ok) => {
            if (!ok) {
              restoreDragTargets(targets);
              captureAnimationSnapshot();
              onPreviewTransformCodeRef.current?.(null, null);
              repositionTransformPivot();
            }
          });
        } else if (finished.hasDelta && finished.lastPayload && onTransformPartRef.current && finished.partNames[0]) {
          onTransformPartRef.current(finished.partNames[0], finished.lastPayload);
        } else {
          restoreDragTargets(finished.targets);
          onPreviewTransformCodeRef.current?.(null, null);
          repositionTransformPivot();
        }
      }
    };

    const handleTcObjectChange = () => {
      if (!dragState || !isDraggingGizmoRef.current) return;
      transformPivot.updateMatrixWorld(true);
      tmpDeltaWorld.multiplyMatrices(transformPivot.matrixWorld, dragState.pivotWorldInv);

      for (const t of dragState.targets) {
        tmpWorldMat.multiplyMatrices(tmpDeltaWorld, t.origWorldMat);
        tmpLocalMat.multiplyMatrices(t.parentWorldInv, tmpWorldMat);
        tmpLocalMat.decompose(tmpPos, tmpQuat, tmpScale);
        t.mesh.position.copy(tmpPos);
        t.mesh.quaternion.copy(tmpQuat);
        t.mesh.scale.copy(tmpScale);
        t.mesh.updateMatrixWorld(true);
      }

      const { payload, hasDelta, hud } = computeScultaDragPayload(dragState);
      dragState.lastPayload = payload;
      dragState.hasDelta = hasDelta;
      setDragHudText(hud);

      if (onPreviewTransformCodeRef.current) {
        pendingPreviewArgsRef.current = {
          names: hasDelta ? dragState.partNames : null,
          payload: hasDelta ? payload : null,
        };
        if (previewThrottleTimerRef.current === null) {
          previewThrottleTimerRef.current = window.setTimeout(() => {
            previewThrottleTimerRef.current = null;
            const latest = pendingPreviewArgsRef.current;
            pendingPreviewArgsRef.current = null;
            if (latest && isDraggingGizmoRef.current) {
              onPreviewTransformCodeRef.current?.(latest.names, latest.payload);
            }
          }, 70);
        }
      }
    };

    transformControls.addEventListener("dragging-changed", handleTcDraggingChanged);
    transformControls.addEventListener("objectChange", handleTcObjectChange);

    // Click selection via raycasting (distinguish clicks from orbit drags)
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downX = 0;
    let downY = 0;
    let isPointerDown = false;

    const hitPart = (clientX: number, clientY: number): string | null => {
      const group = modelGroupRef.current;
      if (!group || group.children.length === 0) return null;
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, cameraRef.current || camera);

      const candidates: THREE.Mesh[] = [];
      group.traverse((node) => {
        if (
          node instanceof THREE.Mesh &&
          !node.userData.isSelectionOutline &&
          node.visible &&
          !hiddenPartsRef.current.has(String(node.userData.scultaPartName || ""))
        ) {
          candidates.push(node);
        }
      });
      if (candidates.length === 0) return null;
      const hits = raycaster.intersectObjects(candidates, false);
      if (hits.length === 0) return null;
      const hitObj = hits[0].object;
      return typeof hitObj.userData.scultaPartName === "string"
        ? hitObj.userData.scultaPartName
        : null;
    };

    const handlePointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      if (transformControls.axis !== null || isDraggingGizmoRef.current) return;
      isPointerDown = true;
      downX = e.clientX;
      downY = e.clientY;
    };

    const handlePointerUp = (e: PointerEvent) => {
      if (e.button !== 0 || !isPointerDown) return;
      isPointerDown = false;
      if (isDraggingGizmoRef.current || dragJustEndedRef.current) return;
      const dx = e.clientX - downX;
      const dy = e.clientY - downY;
      if (dx * dx + dy * dy > 25) return; // User dragged to orbit
      const partName = hitPart(e.clientX, e.clientY);
      const isMulti = e.ctrlKey || e.metaKey;
      if (isMulti) {
        if (partName) {
          toggleMultiSelectPart(partName);
        }
        return;
      }
      selectSinglePart(partName);
    };

    const handleContextMenu = (e: MouseEvent) => {
      if (e.ctrlKey) {
        e.preventDefault();
      }
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (isDraggingGizmoRef.current || transformControls.axis !== null) {
        renderer.domElement.style.cursor = "grabbing";
        return;
      }
      if (isPointerDown) {
        renderer.domElement.style.cursor = "grabbing";
        return;
      }
      const partName = hitPart(e.clientX, e.clientY);
      renderer.domElement.style.cursor = partName ? "pointer" : "grab";
    };

    renderer.domElement.style.cursor = "grab";
    renderer.domElement.addEventListener("pointerdown", handlePointerDown);
    renderer.domElement.addEventListener("pointerup", handlePointerUp);
    renderer.domElement.addEventListener("pointermove", handlePointerMove);
    renderer.domElement.addEventListener("contextmenu", handleContextMenu);

    let animId = 0;
    const renderLoop = () => {
      animId = window.requestAnimationFrame(renderLoop);
      const aState = animStateRef.current;
      if (aState.open && aState.playing && aState.viewportMode === "3d") {
        const now = performance.now();
        const dt = Math.min(Math.max((now - aState.lastFrameMs) / 1000, 0), 0.05);
        aState.lastFrameMs = now;
        const dur = Math.max(aState.duration, 0.1);
        const step = (dt * aState.speed) / dur;
        let nextP = aState.progress + step * aState.pingPongDir;
        let ended = false;

        const isExplodeSpec =
          aState.source === "spec" && animSpecRef.current?.mode === "explode";
        if (isExplodeSpec && aState.loop) {
          if (nextP >= 1) {
            nextP = 1;
            aState.pingPongDir = -1;
          } else if (nextP <= 0) {
            nextP = 0;
            aState.pingPongDir = 1;
          }
        } else if (nextP >= 1) {
          if (aState.loop) {
            nextP = nextP % 1;
          } else {
            nextP = 1;
            ended = true;
          }
        } else if (nextP < 0) {
          nextP = 0;
          aState.pingPongDir = 1;
        }

        aState.progress = nextP;
        applyAnimationFrame(aState.source, nextP, aState.intensity);

        if (ended) {
          aState.playing = false;
          setAnimProgress(1);
          setAnimPlaying(false);
        } else if (now - aState.lastUiSyncMs >= 65) {
          aState.lastUiSyncMs = now;
          setAnimProgress(nextP);
        }
      }
      controls.update();
      const activeCam = cameraRef.current || camera;
      // Dynamically adjust near plane based on distance in perspective mode to avoid clipping close-ups
      if (activeCam instanceof THREE.PerspectiveCamera) {
        const camDist = activeCam.position.distanceTo(controls.target);
        const nextNear = THREE.MathUtils.clamp(camDist * 0.01, 0.001, 0.08);
        if (Math.abs(nextNear - activeCam.near) / Math.max(activeCam.near, 1e-6) > 0.15) {
          activeCam.near = nextNear;
          activeCam.updateProjectionMatrix();
        }
      }

      // Advance smooth material & stylized NPR / 2D Anime / Hand-Drawn transitions
      const matNow = performance.now();
      const matDt = Math.min(Math.max((matNow - lastMatFrameMsRef.current) / 1000, 0.001), 0.05);
      lastMatFrameMsRef.current = matNow;
      const matAlpha = 1 - Math.exp(-8.5 * matDt);
      activeCam.updateMatrixWorld();
      _tmpMatKeyDirView
        .copy(_STUDIO_KEY_LIGHT_DIR)
        .transformDirection(activeCam.matrixWorldInverse)
        .normalize();

      const entries = meshMaterialEntriesRef.current;
      if (entries.length > 0) {
        const useCadFallback = partColorModeRef.current;

        // Compute tight camera-relative depth bounds from every visible mesh's bounding box corners
        let needsDepthBounds = false;
        for (let i = 0; i < entries.length; i += 1) {
          const trCheck = entries[i].transition;
          if (trCheck && (trCheck.currExtraStyle.y > 0.001 || trCheck.targetExtraStyle.y > 0.001)) {
            needsDepthBounds = true;
            break;
          }
        }
        let depthNear = 0.5;
        let depthFar = 10;
        if (needsDepthBounds && modelGroupRef.current && modelGroupRef.current.children.length > 0) {
          modelGroupRef.current.updateWorldMatrix(true, true);
          let minD = Infinity;
          let maxD = -Infinity;
          for (let i = 0; i < entries.length; i += 1) {
            const mesh = entries[i].mesh;
            if (!mesh.visible) continue;
            const geom = mesh.geometry;
            if (!geom.boundingBox) geom.computeBoundingBox();
            const bb = geom.boundingBox;
            if (!bb) continue;
            _tmpDepthMV.multiplyMatrices(activeCam.matrixWorldInverse, mesh.matrixWorld);
            const xs = [bb.min.x, bb.max.x];
            const ys = [bb.min.y, bb.max.y];
            const zs = [bb.min.z, bb.max.z];
            for (let ix = 0; ix < 2; ix += 1) {
              for (let iy = 0; iy < 2; iy += 1) {
                for (let iz = 0; iz < 2; iz += 1) {
                  _tmpDepthCorner.set(xs[ix], ys[iy], zs[iz]).applyMatrix4(_tmpDepthMV);
                  const d = -_tmpDepthCorner.z;
                  if (d < minD) minD = d;
                  if (d > maxD) maxD = d;
                }
              }
            }
          }
          if (Number.isFinite(minD) && Number.isFinite(maxD) && maxD > minD) {
            depthNear = Math.max(0.01, minD);
            depthFar = Math.max(depthNear + 0.01, maxD);
          } else {
            _tmpDepthBox.setFromObject(modelGroupRef.current);
            if (!_tmpDepthBox.isEmpty()) {
              const xs = [_tmpDepthBox.min.x, _tmpDepthBox.max.x];
              const ys = [_tmpDepthBox.min.y, _tmpDepthBox.max.y];
              const zs = [_tmpDepthBox.min.z, _tmpDepthBox.max.z];
              minD = Infinity;
              maxD = -Infinity;
              for (let ix = 0; ix < 2; ix += 1) {
                for (let iy = 0; iy < 2; iy += 1) {
                  for (let iz = 0; iz < 2; iz += 1) {
                    _tmpDepthCorner.set(xs[ix], ys[iy], zs[iz]).applyMatrix4(activeCam.matrixWorldInverse);
                    const d = -_tmpDepthCorner.z;
                    if (d < minD) minD = d;
                    if (d > maxD) maxD = d;
                  }
                }
              }
              if (Number.isFinite(minD) && Number.isFinite(maxD) && maxD > minD) {
                depthNear = Math.max(0.01, minD);
                depthFar = Math.max(depthNear + 0.01, maxD);
              }
            }
          }
          // Save raw tight auto-fit bounds and apply user's Near/Far clip offsets
          const autoNear = depthNear;
          const autoFar = depthFar;
          const prevAuto = depthAutoRangeRef.current;
          if (
            !prevAuto ||
            Math.abs(prevAuto.near - autoNear) > 0.005 ||
            Math.abs(prevAuto.far - autoFar) > 0.005
          ) {
            depthAutoRangeRef.current = { near: autoNear, far: autoFar };
            if (matNow - lastDepthRangeSyncMsRef.current > 180) {
              lastDepthRangeSyncMsRef.current = matNow;
              setDepthAutoRange({ near: autoNear, far: autoFar });
            }
          }
          const ds = depthSettingsRef.current;
          const autoSpan = Math.max(autoFar - autoNear, 0.01);
          depthNear = Math.max(0.01, autoNear + ds.nearOffset * autoSpan);
          depthFar = Math.max(depthNear + 0.01, autoNear + ds.farOffset * autoSpan);
        }

        const invertTarget = depthSettingsRef.current.invert ? 1 : 0;
        const invertAlpha = Math.min(1, matDt * 12);

        for (let i = 0; i < entries.length; i += 1) {
          const entry = entries[i];
          const customMats = entry.customMats;
          if (!customMats) continue;

          const tr = entry.transition;
          const styleWeightSum = tr
            ? tr.currStyle.x +
              tr.currStyle.y +
              tr.currStyle.z +
              tr.currExtraStyle.x +
              tr.currExtraStyle.y
            : 0;

          if (!tr || !tr.active) {
            if (styleWeightSum > 0.001) {
              for (let j = 0; j < customMats.length; j += 1) {
                const u = customMats[j].userData.stylizedUniforms as StylizedUniforms | undefined;
                if (u) {
                  u.uKeyDirView.value.copy(_tmpMatKeyDirView);
                  if (Math.abs(u.uToneInvert.value - invertTarget) > 0.002) {
                    u.uToneInvert.value = THREE.MathUtils.lerp(
                      u.uToneInvert.value,
                      invertTarget,
                      invertAlpha,
                    );
                  } else {
                    u.uToneInvert.value = invertTarget;
                  }
                  if (needsDepthBounds) {
                    u.uDepthNear.value = depthNear;
                    u.uDepthFar.value = depthFar;
                  }
                }
              }
            }
            continue;
          }

          tr.currColor.lerp(tr.targetColor, matAlpha);
          tr.currMetalness = THREE.MathUtils.lerp(tr.currMetalness, tr.targetMetalness, matAlpha);
          tr.currRoughness = THREE.MathUtils.lerp(tr.currRoughness, tr.targetRoughness, matAlpha);
          tr.currOpacity = THREE.MathUtils.lerp(tr.currOpacity, tr.targetOpacity, matAlpha);
          tr.currEnvIntensity = THREE.MathUtils.lerp(
            tr.currEnvIntensity,
            tr.targetEnvIntensity,
            matAlpha,
          );
          tr.currStyle.lerp(tr.targetStyle, matAlpha);
          tr.currExtraStyle.lerp(tr.targetExtraStyle, matAlpha);
          tr.currEdgeColor.lerp(tr.targetEdgeColor, matAlpha);
          tr.currEdgeOpacity = THREE.MathUtils.lerp(
            tr.currEdgeOpacity,
            tr.targetEdgeOpacity,
            matAlpha,
          );

          if (tr.sweepActive) {
            tr.sweepProgress = Math.min(1, tr.sweepProgress + matDt / 0.56);
            if (tr.sweepProgress >= 1) {
              tr.sweepActive = false;
            }
          }

          const colorDist =
            Math.abs(tr.currColor.r - tr.targetColor.r) +
            Math.abs(tr.currColor.g - tr.targetColor.g) +
            Math.abs(tr.currColor.b - tr.targetColor.b);
          const styleDist =
            Math.abs(tr.currStyle.x - tr.targetStyle.x) +
            Math.abs(tr.currStyle.y - tr.targetStyle.y) +
            Math.abs(tr.currStyle.z - tr.targetStyle.z) +
            Math.abs(tr.currExtraStyle.x - tr.targetExtraStyle.x) +
            Math.abs(tr.currExtraStyle.y - tr.targetExtraStyle.y);
          const scalarDist =
            Math.abs(tr.currMetalness - tr.targetMetalness) +
            Math.abs(tr.currRoughness - tr.targetRoughness) +
            Math.abs(tr.currOpacity - tr.targetOpacity);

          const settled =
            colorDist < 0.004 &&
            styleDist < 0.004 &&
            scalarDist < 0.004 &&
            !tr.sweepActive;

          if (settled) {
            tr.currColor.copy(tr.targetColor);
            tr.currMetalness = tr.targetMetalness;
            tr.currRoughness = tr.targetRoughness;
            tr.currOpacity = tr.targetOpacity;
            tr.currEnvIntensity = tr.targetEnvIntensity;
            tr.currStyle.copy(tr.targetStyle);
            tr.currExtraStyle.copy(tr.targetExtraStyle);
            tr.currEdgeColor.copy(tr.targetEdgeColor);
            tr.currEdgeOpacity = tr.targetEdgeOpacity;
            tr.active = false;
          }

          const wantsTransparent = tr.currOpacity < 0.992;
          for (let j = 0; j < customMats.length; j += 1) {
            const m = customMats[j];
            if (m instanceof THREE.MeshStandardMaterial) {
              m.color.copy(tr.currColor);
              m.metalness = tr.currMetalness;
              m.roughness = tr.currRoughness;
              m.opacity = tr.currOpacity;
              m.envMapIntensity = tr.currEnvIntensity;
              if (m.transparent !== wantsTransparent) {
                m.transparent = wantsTransparent;
                m.depthWrite = !wantsTransparent;
                m.needsUpdate = true;
              }
              const u = m.userData.stylizedUniforms as StylizedUniforms | undefined;
              if (u) {
                u.uStyleWeights.value.copy(tr.currStyle);
                u.uExtraStyleWeights.value.copy(tr.currExtraStyle);
                u.uDepthNear.value = depthNear;
                u.uDepthFar.value = depthFar;
                u.uToneInvert.value = THREE.MathUtils.lerp(
                  u.uToneInvert.value,
                  invertTarget,
                  invertAlpha,
                );
                u.uBaseColor.value.copy(tr.currColor);
                u.uKeyDirView.value.copy(_tmpMatKeyDirView);
                u.uSweepProgress.value = tr.sweepProgress;
                u.uSweepActive.value = tr.sweepActive ? 1 : 0;
                u.uSweepColor.value.copy(tr.sweepColor);
                u.uModelBoundsMinY.value = tr.boundsMinY;
                u.uModelBoundsSpanY.value = tr.boundsSpanY;
              }
            }
          }

          // Smoothly blend crease edge lines to match PBR / NPR / 2D Anime / Sketch ink
          if (entry.partName) {
            const edges = featureEdgesRef.current;
            for (let k = 0; k < edges.length; k += 1) {
              const edge = edges[k];
              if (edge.userData.scultaPartName !== entry.partName) continue;
              const lineMat = edge.material;
              if (lineMat instanceof THREE.LineBasicMaterial) {
                lineMat.color.copy(tr.currEdgeColor);
                lineMat.opacity = tr.currEdgeOpacity;
                lineMat.transparent = true;
              }
            }
          }

          if (settled && tr.reverting) {
            const fallbackMats =
              useCadFallback || entry.hasDefaultMat ? entry.cadMats : entry.origMats;
            entry.mesh.material = entry.isArray ? fallbackMats : fallbackMats[0];
            for (let j = 0; j < customMats.length; j += 1) {
              customMats[j].dispose();
            }
            entry.customMats = undefined;
            entry.customKey = undefined;
            entry.transition = undefined;
            if (entry.partName) {
              const edges = featureEdgesRef.current;
              for (let k = 0; k < edges.length; k += 1) {
                const edge = edges[k];
                if (edge.userData.scultaPartName !== entry.partName) continue;
                const lineMat = edge.material;
                if (lineMat instanceof THREE.LineBasicMaterial) {
                  lineMat.color.copy(
                    (edge.userData.baseColor as THREE.Color | undefined) ?? _DEFAULT_EDGE_COLOR,
                  );
                  lineMat.opacity =
                    typeof edge.userData.baseOpacity === "number"
                      ? edge.userData.baseOpacity
                      : 0.34;
                }
              }
            }
          }
        }
      }

      renderer.render(scene, activeCam);
    };
    renderLoop();

    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = entry.contentRect.width;
      const h = entry.contentRect.height;
      if (w < 10 || h < 10) return;
      const nextAspect = w / h;
      camera.aspect = nextAspect;
      camera.updateProjectionMatrix();
      const halfH = (orthoCamera.top - orthoCamera.bottom) * 0.5;
      orthoCamera.left = -halfH * nextAspect;
      orthoCamera.right = halfH * nextAspect;
      orthoCamera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(container);

    return () => {
      window.cancelAnimationFrame(animId);
      if (previewThrottleTimerRef.current !== null) {
        window.clearTimeout(previewThrottleTimerRef.current);
        previewThrottleTimerRef.current = null;
      }
      if (cameraAnimCancelRef.current) {
        cameraAnimCancelRef.current();
        cameraAnimCancelRef.current = null;
      }
      ro.disconnect();
      window.removeEventListener("keydown", handleShiftKeyDown);
      window.removeEventListener("keyup", handleShiftKeyUp);
      window.removeEventListener("blur", handleShiftBlur);
      transformControls.removeEventListener("dragging-changed", handleTcDraggingChanged);
      transformControls.removeEventListener("objectChange", handleTcObjectChange);
      transformControls.detach();
      transformControls.dispose();
      scene.remove(tcHelper);
      scene.remove(transformPivot);
      controls.removeEventListener("start", handleControlsStart);
      renderer.domElement.removeEventListener("pointerdown", handlePointerDown);
      renderer.domElement.removeEventListener("pointerup", handlePointerUp);
      renderer.domElement.removeEventListener("pointermove", handlePointerMove);
      renderer.domElement.removeEventListener("contextmenu", handleContextMenu);
      renderer.domElement.removeEventListener("webglcontextlost", handleLost);
      renderer.domElement.removeEventListener("webglcontextrestored", handleRestored);
      controls.dispose();
      envRT.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      rendererRef.current = null;
      sceneRef.current = null;
      perspCameraRef.current = null;
      orthoCameraRef.current = null;
      cameraRef.current = null;
      controlsRef.current = null;
      transformControlsRef.current = null;
      transformPivotRef.current = null;
      modelGroupRef.current = null;
      gridGroupRef.current = null;
      axesRef.current = null;
      metricsRef.current = null;
      if (animActionRef.current) {
        animActionRef.current.stop();
        animActionRef.current = null;
      }
      if (animMixerRef.current) {
        animMixerRef.current.stopAllAction();
        animMixerRef.current = null;
      }
      animClipsRef.current = [];
      animSnapshotRef.current = null;
      outlineObjectsRef.current = [];
      featureEdgesRef.current = [];
      meshMaterialEntriesRef.current = [];
      tintedMatsRef.current = [];
    };
  }, []);

  // Update grid visibility & axes visibility
  useEffect(() => {
    if (gridGroupRef.current) {
      gridGroupRef.current.visible = showGrid;
    }
  }, [showGrid]);

  useEffect(() => {
    if (axesRef.current) {
      axesRef.current.visible = showAxes;
    }
  }, [showAxes]);

  // Rebuild grid when step size, model span, or loaded model changes
  useEffect(() => {
    rebuildGrid();
  }, [effectiveGridStep, maxModelSpan, showGrid, modelLoadTick]);

  // Re-apply model alignment immediately when alignment toggles or loaded model change
  useEffect(() => {
    const isTurntableSpec =
      animStateRef.current.source === "spec" && animSpecRef.current?.mode === "turntable";
    const wasPlaying = animStateRef.current.open && animStateRef.current.playing;
    if (animStateRef.current.open && !isTurntableSpec) {
      restoreAnimationTransforms();
    }
    applyAlignmentToModel();
    captureAnimationSnapshot();
    if (animStateRef.current.open && !isTurntableSpec) {
      applyAnimationFrame(
        animStateRef.current.source,
        animStateRef.current.progress,
        animStateRef.current.intensity
      );
      if (wasPlaying) {
        animStateRef.current.lastFrameMs = performance.now();
      }
    }
  }, [alignBottom, centerOrigin, snapToGrid, effectiveGridStep, modelLoadTick]);

  // Switch between custom material overrides (PBR + NPR/Anime/Sketch), original materials, and CAD part coloring mode
  useEffect(() => {
    const group = modelGroupRef.current;
    let modelMinY = 0;
    let modelSpanY = 1;
    if (group && group.children.length > 0) {
      _tmpMatWorldBox.setFromObject(group);
      if (!_tmpMatWorldBox.isEmpty()) {
        modelMinY = _tmpMatWorldBox.min.y;
        modelSpanY = Math.max(_tmpMatWorldBox.max.y - _tmpMatWorldBox.min.y, 0.01);
      }
    }

    for (const entry of meshMaterialEntriesRef.current) {
      const override = entry.partName ? partMaterialOverrides[entry.partName] : undefined;
      const baseFallbackMats =
        partColorMode || entry.hasDefaultMat ? entry.cadMats : entry.origMats;
      const firstBase = baseFallbackMats[0] as THREE.MeshStandardMaterial | undefined;

      // Capture original edge line color/opacity once per edge
      if (entry.partName) {
        for (const edge of featureEdgesRef.current) {
          if (edge.userData.scultaPartName !== entry.partName) continue;
          if (edge.material instanceof THREE.LineBasicMaterial && !edge.userData.baseColor) {
            edge.userData.baseColor = edge.material.color.clone();
            edge.userData.baseOpacity = edge.material.opacity;
          }
        }
      }

      if (override) {
        const styleMode = override.styleMode ?? "pbr";
        const isGrayscale = styleMode === "grayscale";
        const nextKey = `${styleMode}|${override.color}|${override.metalness}|${override.roughness}|${override.opacity}`;
        const [swX, swY, swZ] = getStyleWeights(styleMode);
        const [ewX, ewY] = getExtraStyleWeights(styleMode);
        const edgeStyle = getEdgeStyleForMode(styleMode);
        const sweepHex = getSweepColorForMode(styleMode);
        // Preserve each part's real albedo & PBR shading in grayscale mode so tonal contrast stays accurate
        const targetColor = isGrayscale
          ? firstBase?.color?.clone() ?? new THREE.Color("#C8CFD6")
          : new THREE.Color(override.color);
        const targetMetal = isGrayscale ? (firstBase?.metalness ?? 0.14) : override.metalness;
        const targetRough = isGrayscale ? (firstBase?.roughness ?? 0.56) : override.roughness;
        const targetOpacity = isGrayscale ? (firstBase?.opacity ?? 1) : override.opacity;
        const targetEnv = isGrayscale
          ? (firstBase?.envMapIntensity ?? 0.72)
          : styleMode !== "pbr"
            ? 0.14
            : override.metalness > 0.5
              ? 1.0
              : 0.72;

        // Allocate patched MeshStandardMaterial pool ONCE per mesh so switching
        // presets never causes shader recompilation hitches or hard pops.
        if (!entry.customMats) {
          const startColor = firstBase?.color?.clone() ?? new THREE.Color("#C8CFD6");
          const startMetal = firstBase?.metalness ?? 0.14;
          const startRough = firstBase?.roughness ?? 0.56;
          const startOpacity = firstBase?.opacity ?? 1;
          const startEnv = firstBase?.envMapIntensity ?? 0.72;
          const startEdge = _DEFAULT_EDGE_COLOR.clone();
          let startEdgeOpacity = 0.34;
          if (entry.partName) {
            const matchEdge = featureEdgesRef.current.find(
              (ed) => ed.userData.scultaPartName === entry.partName,
            );
            if (matchEdge && matchEdge.material instanceof THREE.LineBasicMaterial) {
              startEdge.copy(matchEdge.material.color);
              startEdgeOpacity = matchEdge.material.opacity;
            }
          }

          entry.customMats = entry.origMats.map((m) => {
            if (m instanceof THREE.MeshStandardMaterial) {
              const cloned = m.clone();
              cloned.color.copy(startColor);
              cloned.metalness = startMetal;
              cloned.roughness = startRough;
              cloned.opacity = startOpacity;
              cloned.transparent = startOpacity < 0.992;
              cloned.depthWrite = startOpacity >= 0.992;
              cloned.envMapIntensity = startEnv;
              cloned.wireframe = wireframe;
              const u = applyStylizedShader(cloned);
              u.uBaseColor.value.copy(startColor);
              u.uModelBoundsMinY.value = modelMinY;
              u.uModelBoundsSpanY.value = modelSpanY;
              return cloned;
            }
            return m.clone();
          });

          entry.transition = {
            active: true,
            reverting: false,
            targetKey: nextKey,
            currColor: startColor,
            targetColor,
            currMetalness: startMetal,
            targetMetalness: targetMetal,
            currRoughness: startRough,
            targetRoughness: targetRough,
            currOpacity: startOpacity,
            targetOpacity,
            currEnvIntensity: startEnv,
            targetEnvIntensity: targetEnv,
            currStyle: new THREE.Vector3(0, 0, 0),
            targetStyle: new THREE.Vector3(swX, swY, swZ),
            currExtraStyle: new THREE.Vector2(0, 0),
            targetExtraStyle: new THREE.Vector2(ewX, ewY),
            currEdgeColor: startEdge,
            targetEdgeColor: new THREE.Color(edgeStyle.color),
            currEdgeOpacity: startEdgeOpacity,
            targetEdgeOpacity: edgeStyle.opacity,
            sweepProgress: 0,
            sweepActive: true,
            sweepColor: new THREE.Color(sweepHex),
            boundsMinY: modelMinY,
            boundsSpanY: modelSpanY,
          };
          entry.customKey = nextKey;
          entry.mesh.material = entry.isArray ? entry.customMats : entry.customMats[0];
        } else if (entry.customKey !== nextKey && entry.transition) {
          const prevStyleSum =
            entry.transition.targetStyle.x +
            entry.transition.targetStyle.y +
            entry.transition.targetStyle.z +
            entry.transition.targetExtraStyle.x +
            entry.transition.targetExtraStyle.y;
          const nextStyleSum = swX + swY + swZ + ewX + ewY;
          const styleChanged =
            Math.abs(entry.transition.targetStyle.x - swX) > 0.01 ||
            Math.abs(entry.transition.targetStyle.y - swY) > 0.01 ||
            Math.abs(entry.transition.targetStyle.z - swZ) > 0.01 ||
            Math.abs(entry.transition.targetExtraStyle.x - ewX) > 0.01 ||
            Math.abs(entry.transition.targetExtraStyle.y - ewY) > 0.01;
          const triggerSweep = styleChanged || prevStyleSum !== nextStyleSum || entry.transition.reverting;

          entry.transition.active = true;
          entry.transition.reverting = false;
          entry.transition.targetKey = nextKey;
          entry.transition.targetColor.copy(targetColor);
          entry.transition.targetMetalness = targetMetal;
          entry.transition.targetRoughness = targetRough;
          entry.transition.targetOpacity = targetOpacity;
          entry.transition.targetEnvIntensity = targetEnv;
          entry.transition.targetStyle.set(swX, swY, swZ);
          entry.transition.targetExtraStyle.set(ewX, ewY);
          entry.transition.targetEdgeColor.set(edgeStyle.color);
          entry.transition.targetEdgeOpacity = edgeStyle.opacity;
          entry.transition.boundsMinY = modelMinY;
          entry.transition.boundsSpanY = modelSpanY;
          if (triggerSweep) {
            entry.transition.sweepProgress = 0;
            entry.transition.sweepActive = true;
            entry.transition.sweepColor.set(sweepHex);
          }
          entry.customKey = nextKey;
          entry.mesh.material = entry.isArray ? entry.customMats : entry.customMats[0];
        }

        for (const m of entry.customMats) {
          if ("wireframe" in m) {
            (m as THREE.MeshStandardMaterial).wireframe = wireframe;
          }
        }
      } else if (entry.customMats && entry.transition) {
        // Smoothly fade back to the base PBR/CAD material before disposing customMats
        const matchEdge = entry.partName
          ? featureEdgesRef.current.find((ed) => ed.userData.scultaPartName === entry.partName)
          : undefined;
        const baseEdgeCol =
          (matchEdge?.userData.baseColor as THREE.Color | undefined) ?? _DEFAULT_EDGE_COLOR;
        const baseEdgeOpacity =
          typeof matchEdge?.userData.baseOpacity === "number"
            ? matchEdge.userData.baseOpacity
            : 0.34;
        entry.transition.active = true;
        entry.transition.reverting = true;
        entry.transition.targetKey = "__default__";
        entry.transition.targetColor.copy(firstBase?.color ?? new THREE.Color("#C8CFD6"));
        entry.transition.targetMetalness = firstBase?.metalness ?? 0.14;
        entry.transition.targetRoughness = firstBase?.roughness ?? 0.56;
        entry.transition.targetOpacity = firstBase?.opacity ?? 1;
        entry.transition.targetEnvIntensity = firstBase?.envMapIntensity ?? 0.72;
        entry.transition.targetStyle.set(0, 0, 0);
        entry.transition.targetExtraStyle.set(0, 0);
        entry.transition.targetEdgeColor.copy(baseEdgeCol);
        entry.transition.targetEdgeOpacity = baseEdgeOpacity;
        entry.transition.sweepProgress = 0;
        entry.transition.sweepActive = true;
        entry.transition.sweepColor.set("#E2E8F0");
        entry.transition.boundsMinY = modelMinY;
        entry.transition.boundsSpanY = modelSpanY;
        entry.customKey = "__default__";
      } else {
        for (const m of baseFallbackMats) {
          if ("wireframe" in m) {
            (m as THREE.MeshStandardMaterial).wireframe = wireframe;
            m.needsUpdate = true;
          }
        }
        entry.mesh.material = entry.isArray ? baseFallbackMats : baseFallbackMats[0];
      }
    }
    lastMatFrameMsRef.current = performance.now();
  }, [partColorMode, wireframe, partMaterialOverrides, modelLoadTick]);

  // Apply local viewport hide/show visibility on meshes & CAD feature edge lines
  useEffect(() => {
    const group = modelGroupRef.current;
    if (!group) return;
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh && !obj.userData.isSelectionOutline) {
        const pName = obj.userData.scultaPartName;
        obj.visible = !(typeof pName === "string" && hiddenParts.has(pName));
      }
    });
    for (const edge of featureEdgesRef.current) {
      const pName = edge.userData.scultaPartName;
      const isHidden = typeof pName === "string" && hiddenParts.has(pName);
      const isSelected = typeof pName === "string" && multiSelectedParts.has(pName);
      edge.visible = showEdges && !wireframe && !isHidden && !isSelected;
    }
  }, [hiddenParts, showEdges, wireframe, multiSelectedParts, modelLoadTick]);

  // Cleanup any in-flight reveal animation on unmount
  useEffect(() => {
    return () => {
      if (revealCleanupRef.current) {
        revealCleanupRef.current();
        revealCleanupRef.current = null;
      }
    };
  }, []);

  // Reset transient per-viewport overrides when switching to a different project tab
  useEffect(() => {
    if (prevProjectKeyRef.current === projectKey) return;
    prevProjectKeyRef.current = projectKey;
    skipGlbReloadRevisionsRef.current.clear();
    setHiddenParts(new Set());
    setPartMaterialOverrides({});
    setMultiSelectedParts(new Set());
  }, [projectKey]);

  // Load real GLB exported by Sculta with zero-flash swap and streaming reveal animation
  useEffect(() => {
    const group = modelGroupRef.current;
    const scene = sceneRef.current;
    if (!group || !scene) return;

    const currentGlbSourceKey = `${projectKey}:${glbUrlOverride ? "bob" : "sculta"}`;
    if (
      glbAvailable &&
      revision > 0 &&
      prevGlbSourceKeyRef.current === currentGlbSourceKey &&
      skipGlbReloadRevisionsRef.current.has(revision) &&
      group.children.length > 0 &&
      metricsRef.current !== null
    ) {
      skipGlbReloadRevisionsRef.current.delete(revision);
      return;
    }
    prevGlbSourceKeyRef.current = currentGlbSourceKey;

    const clearOutlinesAndTints = () => {
      for (const outlineObj of outlineObjectsRef.current) {
        outlineObj.parent?.remove(outlineObj);
        if (outlineObj instanceof THREE.LineSegments) {
          outlineObj.geometry.dispose();
          const m = outlineObj.material;
          if (Array.isArray(m)) m.forEach((x) => x.dispose());
          else m.dispose();
        }
      }
      outlineObjectsRef.current = [];
      for (const edgeObj of featureEdgesRef.current) {
        edgeObj.parent?.remove(edgeObj);
        edgeObj.geometry.dispose();
        const m = edgeObj.material;
        if (Array.isArray(m)) m.forEach((x) => x.dispose());
        else m.dispose();
      }
      featureEdgesRef.current = [];
      for (const entry of tintedMatsRef.current) {
        entry.mat.emissive.copy(entry.color);
        entry.mat.emissiveIntensity = entry.intensity;
      }
      tintedMatsRef.current = [];
    };

    const disposeMaterialSet = (mats: Set<THREE.Material>) => {
      for (const m of mats) {
        m.dispose();
      }
    };

    const disposeGroupChildren = () => {
      const disposedMats = new Set<THREE.Material>();
      for (const entry of meshMaterialEntriesRef.current) {
        for (const m of entry.origMats) disposedMats.add(m);
        for (const m of entry.cadMats) disposedMats.add(m);
        if (entry.customMats) {
          for (const m of entry.customMats) disposedMats.add(m);
        }
      }
      meshMaterialEntriesRef.current = [];
      while (group.children.length > 0) {
        const child = group.children[0];
        group.remove(child);
        child.traverse((node) => {
          if (node instanceof THREE.Mesh || node instanceof THREE.LineSegments) {
            node.geometry?.dispose();
            const mats = Array.isArray(node.material) ? node.material : [node.material];
            for (const m of mats) disposedMats.add(m);
          }
        });
      }
      disposeMaterialSet(disposedMats);
    };

    const disposeObjectTree = (obj: THREE.Object3D) => {
      const disposedMats = new Set<THREE.Material>();
      obj.traverse((node) => {
        if (node instanceof THREE.Mesh || node instanceof THREE.LineSegments) {
          node.geometry?.dispose();
          const mats = Array.isArray(node.material) ? node.material : [node.material];
          for (const m of mats) disposedMats.add(m);
        }
      });
      disposeMaterialSet(disposedMats);
    };

    if (!glbAvailable || revision === 0) {
      if (revealCleanupRef.current) {
        revealCleanupRef.current();
        revealCleanupRef.current = null;
      }
      if (animActionRef.current) {
        animActionRef.current.stop();
        animActionRef.current = null;
      }
      if (animMixerRef.current) {
        animMixerRef.current.stopAllAction();
        animMixerRef.current = null;
      }
      animClipsRef.current = [];
      animSnapshotRef.current = null;
      setAnimClips([]);
      setAnimPlaying(false);
      setAnimOpen(false);
      clearOutlinesAndTints();
      disposeGroupChildren();
      metricsRef.current = null;
      renderedPartNamesRef.current = new Set();
      setLoadError(null);
      setLoadingModel(false);
      return;
    }

    let cancelled = false;
    setLoadingModel(true);
    setLoadError(null);

    const url = glbUrlOverride || buildExportUrl("glb", { revision });
    const loader = new GLTFLoader();
    loader.load(
      url,
      (gltf) => {
        const root = gltf.scene;
        if (cancelled) {
          disposeObjectTree(root);
          return;
        }

        const knownParts = new Set(partsKeysRef.current);
        const resolvePartName = (obj: THREE.Object3D): string | null => {
          let cur: THREE.Object3D | null = obj;
          while (cur && cur !== root) {
            if (cur.name && knownParts.has(cur.name)) {
              return cur.name;
            }
            cur = cur.parent;
          }
          cur = obj;
          while (cur && cur.parent && cur.parent !== root) {
            cur = cur.parent;
          }
          if (cur && cur.name) {
            const cleaned = cur.name.replace(/_\d+$/, "");
            if (knownParts.has(cleaned)) return cleaned;
            return cur.name;
          }
          return partsKeysRef.current[0] || null;
        };

        const loadedPartNames = new Set<string>();
        const meshesByPart = new Map<string, THREE.Mesh[]>();
        const partColorIndex = new Map<string, number>();
        const newMaterialEntries: MeshMaterialEntry[] = [];
        const newFeatureEdges: THREE.LineSegments[] = [];
        let colorCursor = 0;

        root.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.castShadow = true;
            obj.receiveShadow = true;
            const partName = resolvePartName(obj);
            obj.userData.scultaPartName = partName;
            if (partName) {
              loadedPartNames.add(partName);
              const list = meshesByPart.get(partName) || [];
              list.push(obj);
              meshesByPart.set(partName, list);
            }

            const colorKey = partName || obj.uuid;
            if (!partColorIndex.has(colorKey)) {
              partColorIndex.set(colorKey, colorCursor % DEFAULT_CAD_PALETTE.length);
              colorCursor += 1;
            }
            const paletteHex = DEFAULT_CAD_PALETTE[partColorIndex.get(colorKey) ?? 0];

            const isArray = Array.isArray(obj.material);
            const rawMats: THREE.Material[] = isArray ? obj.material : [obj.material];
            const hasDefaultMat = rawMats.some((m: THREE.Material) => isDefaultUncoloredMaterial(m));
            const origMats = rawMats.map((m: THREE.Material) => {
              if (m instanceof THREE.MeshStandardMaterial) {
                m.wireframe = wireframe;
                m.envMapIntensity = 0.65;
              }
              return m;
            });
            // Clone distinct industrial CAD material per part so shared GLTFLoader defaults never collapse
            const cadMats = rawMats.map((m: THREE.Material) => {
              if (m instanceof THREE.MeshStandardMaterial) {
                const cloned = m.clone();
                cloned.color.set(paletteHex);
                cloned.roughness = 0.56;
                cloned.metalness = 0.14;
                cloned.envMapIntensity = 0.65;
                cloned.wireframe = wireframe;
                return cloned;
              }
              return m;
            });

            newMaterialEntries.push({
              mesh: obj,
              partName,
              origMats,
              cadMats,
              isArray,
              hasDefaultMat,
            });
            const activeMats = partColorMode || hasDefaultMat ? cadMats : origMats;
            obj.material = isArray ? activeMats : activeMats[0];

            // Subtle dark-slate CAD feature crease lines to separate adjacent solids cleanly
            const indexCount = obj.geometry.index
              ? obj.geometry.index.count
              : obj.geometry.attributes.position?.count || 0;
            const triEstimate = indexCount / 3;
            const thresholdAngle = triEstimate > 25000 ? 42 : 26;
            const edgeGeo = new THREE.EdgesGeometry(obj.geometry, thresholdAngle);
            const edgeMat = new THREE.LineBasicMaterial({
              color: "#1E293B",
              transparent: true,
              opacity: 0.34,
              depthTest: true,
            });
            const edgeLine = new THREE.LineSegments(edgeGeo, edgeMat);
            edgeLine.userData.isFeatureEdge = true;
            edgeLine.userData.scultaPartName = partName;
            edgeLine.renderOrder = 2;
            edgeLine.visible = showEdges && !wireframe;
            obj.add(edgeLine);
            newFeatureEdges.push(edgeLine);
          }
        });

        const rawBox = new THREE.Box3().setFromObject(root);
        const rawSize = rawBox.getSize(new THREE.Vector3());
        const rawCenter = rawBox.getCenter(new THREE.Vector3());
        const maxDim = Math.max(rawSize.x, rawSize.y, rawSize.z, 0.0001);
        const targetSpan = 4.0;
        const visualScale = targetSpan / maxDim;
        root.scale.setScalar(visualScale);
        root.updateMatrixWorld(true);

        const scaledBox = new THREE.Box3().setFromObject(root);
        const scaledCenter = scaledBox.getCenter(new THREE.Vector3());

        // Capture previous scene metrics before zero-flash swap
        const hadPrevModel = group.children.length > 0 && metricsRef.current !== null;
        const prevRadius = frameBoundsRef.current?.radius ?? 0;
        const prevParts = renderedPartNamesRef.current;

        // Determine newly added parts for progressive build-in reveal animation
        const explicitNew = new Set(streamingNewPartsRef.current);
        const newPartsToReveal: string[] = [];
        if (isStreamingRef.current) {
          for (const name of loadedPartNames) {
            if (explicitNew.has(name) || !prevParts.has(name)) {
              newPartsToReveal.push(name);
            }
          }
        }

        // Cancel previous reveal animation & perform atomic zero-flash swap
        if (revealCleanupRef.current) {
          revealCleanupRef.current();
          revealCleanupRef.current = null;
        }
        if (animActionRef.current) {
          animActionRef.current.stop();
          animActionRef.current = null;
        }
        if (animMixerRef.current) {
          animMixerRef.current.stopAllAction();
          animMixerRef.current = null;
        }
        clearOutlinesAndTints();
        disposeGroupChildren();

        meshMaterialEntriesRef.current = newMaterialEntries;
        featureEdgesRef.current = newFeatureEdges;

        metricsRef.current = {
          root,
          visualScale,
          rawSizeMax: maxDim,
          scaledCenter,
          scaledMinY: scaledBox.min.y,
          rawCenter,
          rawMinY: rawBox.min.y,
        };

        group.add(root);
        renderedPartNamesRef.current = loadedPartNames;

        // Capture embedded GLB animation clips if present
        const embeddedClips = Array.isArray(gltf.animations) ? gltf.animations : [];
        animClipsRef.current = embeddedClips;
        if (embeddedClips.length > 0) {
          animMixerRef.current = new THREE.AnimationMixer(root);
          setAnimClips(
            embeddedClips.map((c, idx) => {
              const rawTimes = new Set<number>();
              for (const track of c.tracks || []) {
                const times = track?.times;
                if (!times) continue;
                for (let ti = 0; ti < times.length; ti++) {
                  const tv = Number(times[ti]);
                  if (Number.isFinite(tv) && tv >= 0) {
                    rawTimes.add(Number(tv.toFixed(3)));
                  }
                }
              }
              const keyframeTimes = Array.from(rawTimes)
                .sort((a, b) => a - b)
                .slice(0, 48);
              return {
                index: idx,
                name: c.name || `Clip ${idx + 1}`,
                duration: c.duration || 0,
                keyframeTimes,
              };
            })
          );
        } else {
          setAnimClips([]);
          setAnimSource((prev) => (prev.startsWith("clip:") ? "spec" : prev));
        }

        setModelLoadTick((n) => n + 1);
        applyAlignmentToModel();
        captureAnimationSnapshot();
        rebuildGrid();
        scene.fog = new THREE.Fog("#DFE4EC", 22, 68);

        const newRadius = frameBoundsRef.current?.radius ?? 0;
        const radiusChangedDrastically =
          prevRadius <= 0 ||
          newRadius > prevRadius * 2.5 ||
          newRadius < prevRadius * 0.4;
        if (!hadPrevModel || radiusChangedDrastically) {
          fitCamera();
        }

        // Progressive build-in reveal animation on newly added parts during streaming
        if (newPartsToReveal.length > 0) {
          interface RevealItem {
            mesh: THREE.Mesh;
            origScale: THREE.Vector3;
            edgeLine: THREE.LineSegments;
            edgeMat: THREE.LineBasicMaterial;
            delayMs: number;
          }
          const items: RevealItem[] = [];
          const maxPartsAnimated = Math.min(newPartsToReveal.length, 16);
          const staggerStep =
            maxPartsAnimated > 1 ? Math.min(160, 960 / maxPartsAnimated) : 0;

          for (let pIdx = 0; pIdx < maxPartsAnimated; pIdx++) {
            const pName = newPartsToReveal[pIdx];
            const meshes = meshesByPart.get(pName);
            if (!meshes) continue;
            const delayMs = pIdx * staggerStep;
            for (const mesh of meshes) {
              const indexCount = mesh.geometry.index
                ? mesh.geometry.index.count
                : mesh.geometry.attributes.position?.count || 0;
              const triEstimate = indexCount / 3;
              const thresholdAngle = triEstimate > 20000 ? 40 : 24;
              const edgeGeo = new THREE.EdgesGeometry(mesh.geometry, thresholdAngle);
              const edgeMat = new THREE.LineBasicMaterial({
                color: "#0D9488",
                transparent: true,
                opacity: 0.85,
                depthTest: true,
              });
              const edgeLine = new THREE.LineSegments(edgeGeo, edgeMat);
              edgeLine.userData.isSelectionOutline = true;
              edgeLine.renderOrder = 15;
              mesh.add(edgeLine);

              const origScale = mesh.scale.clone();
              mesh.scale.copy(origScale).multiplyScalar(0.86);
              items.push({ mesh, origScale, edgeLine, edgeMat, delayMs });
            }
          }

          if (items.length > 0) {
            const durationMs = 380;
            const startTime = performance.now();
            let rafId = 0;
            let cleaned = false;

            const cleanupReveal = () => {
              if (cleaned) return;
              cleaned = true;
              if (rafId) window.cancelAnimationFrame(rafId);
              for (const item of items) {
                item.mesh.scale.copy(item.origScale);
                item.edgeLine.parent?.remove(item.edgeLine);
                item.edgeLine.geometry.dispose();
                item.edgeMat.dispose();
              }
            };

            revealCleanupRef.current = cleanupReveal;

            const tick = (now: number) => {
              if (cleaned) return;
              const elapsed = now - startTime;
              let allDone = true;

              for (const item of items) {
                const localT = (elapsed - item.delayMs) / durationMs;
                if (localT < 0) {
                  allDone = false;
                  item.mesh.scale.copy(item.origScale).multiplyScalar(0.86);
                  item.edgeMat.opacity = 0.85;
                } else if (localT >= 1) {
                  item.mesh.scale.copy(item.origScale);
                  item.edgeMat.opacity = 0;
                } else {
                  allDone = false;
                  const eased = 1 - Math.pow(1 - localT, 3);
                  const factor = 0.86 + 0.14 * eased;
                  item.mesh.scale.copy(item.origScale).multiplyScalar(factor);
                  item.edgeMat.opacity = 0.85 * (1 - eased);
                }
              }

              if (allDone) {
                cleanupReveal();
                if (revealCleanupRef.current === cleanupReveal) {
                  revealCleanupRef.current = null;
                }
              } else {
                rafId = window.requestAnimationFrame(tick);
              }
            };

            rafId = window.requestAnimationFrame(tick);
          }
        }

        setLoadingModel(false);
      },
      undefined,
      (err) => {
        if (cancelled) return;
        setLoadError(
          err instanceof Error
            ? err.message
            : isEnglishLocale()
            ? "Failed to load GLB model"
            : "GLB 模型加载失败"
        );
        setLoadingModel(false);
      }
    );

    return () => {
      cancelled = true;
    };
  }, [revision, glbAvailable, glbUrlOverride, projectKey]);

  // Apply crisp dual-layer CAD selection outline + subtle emissive highlight
  useEffect(() => {
    // Cleanup previous outline helpers and restore original emissive colors
    for (const outlineObj of outlineObjectsRef.current) {
      outlineObj.parent?.remove(outlineObj);
      if (outlineObj instanceof THREE.LineSegments) {
        outlineObj.geometry.dispose();
        const m = outlineObj.material;
        if (Array.isArray(m)) m.forEach((x) => x.dispose());
        else m.dispose();
      }
    }
    outlineObjectsRef.current = [];

    for (const entry of tintedMatsRef.current) {
      entry.mat.emissive.copy(entry.color);
      entry.mat.emissiveIntensity = entry.intensity;
    }
    tintedMatsRef.current = [];

    const group = modelGroupRef.current;
    if (!group || multiSelectedParts.size === 0) return;

    const visitedMats = new Set<THREE.MeshStandardMaterial>();
    group.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || obj.userData.isSelectionOutline) return;
      const pName = obj.userData.scultaPartName;
      if (typeof pName !== "string" || !multiSelectedParts.has(pName)) return;

      // Subtle material tint so selected solid reads unmistakably
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m instanceof THREE.MeshStandardMaterial && !visitedMats.has(m)) {
          visitedMats.add(m);
          tintedMatsRef.current.push({
            mat: m,
            color: m.emissive.clone(),
            intensity: m.emissiveIntensity,
          });
          m.emissive.set("#0F766E");
          m.emissiveIntensity = Math.max(m.emissiveIntensity, 0.16);
        }
      }

      // Use higher crease angle on ultra-dense imported meshes to keep outlines fast and clean
      const indexCount = obj.geometry.index
        ? obj.geometry.index.count
        : obj.geometry.attributes.position?.count || 0;
      const triEstimate = indexCount / 3;
      const thresholdAngle = triEstimate > 20000 ? 38 : 22;

      const edgesGeo = new THREE.EdgesGeometry(obj.geometry, thresholdAngle);
      const frontMat = new THREE.LineBasicMaterial({
        color: "#0D9488",
        transparent: true,
        opacity: 0.96,
        depthTest: true,
      });
      const frontLines = new THREE.LineSegments(edgesGeo, frontMat);
      frontLines.userData.isSelectionOutline = true;
      frontLines.renderOrder = 10;
      obj.add(frontLines);
      outlineObjectsRef.current.push(frontLines);

      const xrayGeo = edgesGeo.clone();
      const xrayMat = new THREE.LineBasicMaterial({
        color: "#14B8A6",
        transparent: true,
        opacity: 0.28,
        depthTest: false,
      });
      const xrayLines = new THREE.LineSegments(xrayGeo, xrayMat);
      xrayLines.userData.isSelectionOutline = true;
      xrayLines.renderOrder = 999;
      obj.add(xrayLines);
      outlineObjectsRef.current.push(xrayLines);
    });
  }, [multiSelectedParts, partColorMode, wireframe, partMaterialOverrides, modelLoadTick]);

  const applyCustomStep = () => {
    const val = Number(customStepInput.trim());
    if (Number.isFinite(val) && val > 0) {
      setGridStepOverride(val);
      setShowGrid(true);
      setStepOpen(false);
    }
  };

  const getSelectedPartPivotCenter = (partName: string): [number, number, number] | undefined => {
    const group = modelGroupRef.current;
    const root = metricsRef.current?.root;
    if (group && root) {
      const box = new THREE.Box3();
      let found = false;
      group.traverse((obj) => {
        if (
          obj instanceof THREE.Mesh &&
          !obj.userData.isSelectionOutline &&
          obj.userData.scultaPartName === partName
        ) {
          box.expandByObject(obj);
          found = true;
        }
      });
      if (found && !box.isEmpty()) {
        root.updateMatrixWorld(true);
        const worldCenter = box.getCenter(new THREE.Vector3());
        const localCenter = root.worldToLocal(worldCenter);
        return [localCenter.x, -localCenter.z, localCenter.y];
      }
    }
    const info = parts[partName];
    if (!info) return undefined;
    return [
      (info.bbox_min[0] + info.bbox_max[0]) * 0.5,
      (info.bbox_min[1] + info.bbox_max[1]) * 0.5,
      (info.bbox_min[2] + info.bbox_max[2]) * 0.5,
    ];
  };

  const formatTunedValue = (val: number, maxDigits = 3): string => {
    if (!Number.isFinite(val)) return "0";
    const cleaned = Math.abs(val) < 1e-6 ? 0 : Number(val.toFixed(maxDigits));
    return String(cleaned === 0 ? 0 : cleaned);
  };

  const nudgeTriplet = (
    values: [string, string, string],
    setter: (next: [string, string, string]) => void,
    idx: number,
    direction: 1 | -1,
    fineStep: number,
    shiftInteger: boolean
  ) => {
    const current = Number(values[idx]) || 0;
    const rawNext = shiftInteger
      ? Math.round(current) + direction
      : current + direction * fineStep;
    const next: [string, string, string] = [...values];
    next[idx] = formatTunedValue(rawNext, shiftInteger ? 0 : 2);
    setter(next);
  };

  const nudgeScale = (direction: 1 | -1, shiftInteger: boolean) => {
    const current = Number(scaleInput);
    const base = Number.isFinite(current) && current > 0 ? current : 1;
    const rawNext = shiftInteger
      ? Math.max(1, Math.round(base) + direction)
      : Math.max(0.05, base + direction * 0.05);
    setScaleInput(formatTunedValue(rawNext, shiftInteger ? 0 : 2));
  };

  const dispatchOptimisticNumericTransform = (
    partName: string,
    payload: PartTransformPayload
  ) => {
    if (onTransformPartsRef.current) {
      const applied = applyLocalAffineTransform([partName], payload);
      const inv = applied ? invertAffineTransform(payload) : null;
      void onTransformPartsRef.current([partName], payload).then((ok) => {
        if (!ok && inv) {
          applyLocalAffineTransform([partName], inv);
        }
      });
      return;
    }
    onTransformPartRef.current?.(partName, payload);
  };

  const handleApplyMove = () => {
    if (!selectedPart || (!onTransformPart && !onTransformParts)) return;
    const vals: [number, number, number] = [
      Number(moveInputs[0]) || 0,
      Number(moveInputs[1]) || 0,
      Number(moveInputs[2]) || 0,
    ];
    if (vals[0] === 0 && vals[1] === 0 && vals[2] === 0) return;
    dispatchOptimisticNumericTransform(selectedPart, { move: vals });
    setMoveInputs(["0", "0", "0"]);
  };

  const handleApplyRot = () => {
    if (!selectedPart || (!onTransformPart && !onTransformParts)) return;
    const vals: [number, number, number] = [
      Number(rotInputs[0]) || 0,
      Number(rotInputs[1]) || 0,
      Number(rotInputs[2]) || 0,
    ];
    if (vals[0] === 0 && vals[1] === 0 && vals[2] === 0) return;
    dispatchOptimisticNumericTransform(selectedPart, {
      rot: vals,
      pivotCenter: getSelectedPartPivotCenter(selectedPart),
    });
    setRotInputs(["0", "0", "0"]);
  };

  const handleApplyScale = () => {
    if (!selectedPart || (!onTransformPart && !onTransformParts)) return;
    const s = Number(scaleInput);
    if (!Number.isFinite(s) || s <= 0 || s === 1) return;
    dispatchOptimisticNumericTransform(selectedPart, {
      scale: [s, s, s],
      pivotCenter: getSelectedPartPivotCenter(selectedPart),
    });
    setScaleInput("1");
  };

  const handleApplyRename = () => {
    if (!selectedPart || !onRenamePart) return;
    const nextName = renameInput.trim();
    if (!nextName || nextName === selectedPart) return;
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(nextName)) {
      setRenameError(
        t(
          "名称需以字母或下划线开头，仅含字母/数字/_",
          "Name must start with a letter or underscore and use letters, digits, or _"
        )
      );
      return;
    }
    if (parts[nextName]) {
      setRenameError(t(`零件 ${nextName} 已存在`, `Part ${nextName} already exists`));
      return;
    }
    setRenameError(null);
    onRenamePart(selectedPart, nextName);
    setTransformOpen(false);
  };

  const handleDuplicateSelected = () => {
    if (!selectedPart || !onDuplicatePart) return;
    const p = parts[selectedPart];
    const offset = p ? Math.max(p.size[0] * 1.15, effectiveGridStep) : effectiveGridStep;
    onDuplicatePart(selectedPart, offset);
  };

  const pngUrl =
    pngUrlOverride !== undefined
      ? pngUrlOverride
      : glbAvailable
        ? buildExportUrl("png", { revision, view: renderView, size: 768 })
        : "";
  const svgUrl =
    svgUrlOverride !== undefined
      ? svgUrlOverride
      : glbAvailable
        ? buildExportUrl("svg", { revision })
        : "";

  const materialTargetParts = selectedList.length > 0 ? selectedList : partNames;
  const materialTargetLabel =
    selectedList.length === 1
      ? selectedList[0]
      : selectedList.length > 1
        ? t(`已选 ${selectedList.length} 个零件`, `${selectedList.length} selected`)
        : t(`全部零件 (${partNames.length})`, `All parts (${partNames.length})`);
  const primaryMaterialOverride: PartMaterialOverride | null =
    (selectedList.length > 0 ? partMaterialOverrides[selectedList[0]] : undefined) ??
    (materialTargetParts.length > 0
      ? partMaterialOverrides[materialTargetParts[0]] ?? null
      : null);
  const hasTargetMaterialOverride = materialTargetParts.some(
    (name) => Boolean(partMaterialOverrides[name])
  );
  const materialOverrideCount = Object.keys(partMaterialOverrides).length;

  const handleApplyMaterialPreset = (preset: MaterialPresetDef) => {
    if (materialTargetParts.length === 0) return;
    if (preset.id === "original_color") {
      handleResetTargetMaterial();
      return;
    }
    setPartMaterialOverrides((prev) => {
      const next = { ...prev };
      for (const name of materialTargetParts) {
        next[name] = {
          presetId: preset.id,
          styleMode: preset.styleMode ?? "pbr",
          color: preset.color,
          metalness: preset.metalness,
          roughness: preset.roughness,
          opacity: preset.opacity,
        };
      }
      return next;
    });
  };

  const handleApplyMaterialPatch = (patch: Partial<PartMaterialOverride>) => {
    if (materialTargetParts.length === 0) return;
    setPartMaterialOverrides((prev) => {
      const next = { ...prev };
      for (const name of materialTargetParts) {
        const base: PartMaterialOverride = prev[name] ?? {
          color: "#C8CFD6",
          metalness: 0.14,
          roughness: 0.56,
          opacity: 1,
        };
        next[name] = { ...base, ...patch };
      }
      return next;
    });
  };

  const handleResetTargetMaterial = () => {
    if (materialTargetParts.length === 0) return;
    const remainingKeys = Object.keys(partMaterialOverrides).filter(
      (k) => !materialTargetParts.includes(k),
    );
    setPartMaterialOverrides((prev) => {
      const next = { ...prev };
      for (const name of materialTargetParts) {
        delete next[name];
      }
      return next;
    });
    if (remainingKeys.length === 0) {
      setDepthSettings(DEFAULT_DEPTH_MAP_SETTINGS);
    }
  };

  const handleResetAllMaterials = () => {
    setPartMaterialOverrides({});
    setDepthSettings(DEFAULT_DEPTH_MAP_SETTINGS);
  };

  const handleDepthSettingsChange = (patch: Partial<DepthMapSettings>) => {
    setDepthSettings((prev) => {
      const next = { ...prev, ...patch };
      if (next.nearOffset > next.farOffset - 0.05) {
        next.nearOffset = Number((next.farOffset - 0.05).toFixed(2));
      }
      return next;
    });
  };

  const handleAutoFitDepth = () => {
    setDepthSettings((prev) => ({
      ...prev,
      nearOffset: 0,
      farOffset: 1,
    }));
    if (depthAutoRangeRef.current) {
      setDepthAutoRange({ ...depthAutoRangeRef.current });
    }
  };

  return (
    <div
      className={
        isFullscreen
          ? "fixed inset-0 z-50 bg-[#DFE4EC] overflow-hidden select-none"
          : "relative flex-1 min-w-0 h-full bg-[#DFE4EC] overflow-hidden select-none"
      }
    >
      {/* Three.js Canvas (kept mounted so camera state persists smoothly) */}
      <div
        ref={containerRef}
        className={`w-full h-full ${mode === "3d" && !webglLost ? "block" : "hidden"}`}
      />

      {/* WebGL fallback notice */}
      {mode === "3d" && webglLost && (
        <div className="absolute inset-0 flex flex-col items-center justify-center p-8 text-center bg-[#DFE4EC]">
          <QiCircleWarning size={32} optical className="text-[#64748B] mb-3" />
          <p className="text-sm font-medium text-[#1F2937] mb-1">
            {t("WebGL 视图暂不可用", "WebGL viewport unavailable")}
          </p>
          <p className="text-xs text-[#64748B] mb-4 max-w-xs">
            {t(
              `可切换至 ${engineLabel} 四视图 PNG 或工程蓝图 SVG 查看模型。`,
              `Switch to ${engineLabel} quad-view PNG or blueprint SVG to inspect the model.`
            )}
          </p>
          <button
            type="button"
            onClick={() => onModeChange("png")}
            className="px-4 py-2 text-xs font-medium text-white bg-[#0F766E] rounded-lg hover:bg-[#0D655E] transition-colors whitespace-nowrap"
          >
            {t("切换到四视图渲染", "Switch to Quad PNG")}
          </button>
        </div>
      )}

      {/* Built-in Studio / Multi-view PNG Render */}
      {mode === "png" && (
        <div className="absolute inset-0 flex flex-col items-center justify-center p-6 pt-16 pb-16 bg-[#E6E9EE]">
          {glbAvailable && pngUrl ? (
            <img
              key={pngUrl}
              src={pngUrl}
              alt={`${engineLabel} ${raytraceToggle?.active ? "path-traced render" : `${renderView} view`}`}
              referrerPolicy="no-referrer"
              className="max-w-full max-h-full object-contain rounded-lg border border-[#D4D9E1] bg-white shadow-sm"
            />
          ) : (
            <EmptyCanvasNotice />
          )}
        </div>
      )}

      {/* Built-in Vector Blueprint SVG */}
      {mode === "svg" && (
        <div className="absolute inset-0 flex flex-col items-center justify-center p-6 pt-16 pb-16 bg-[#E6E9EE]">
          {glbAvailable && svgUrl ? (
            <img
              key={svgUrl}
              src={svgUrl}
              alt={`${engineLabel} dimensioned engineering blueprint`}
              referrerPolicy="no-referrer"
              className="max-w-full max-h-full object-contain rounded-lg border border-[#D4D9E1] bg-white shadow-sm"
            />
          ) : (
            <EmptyCanvasNotice />
          )}
        </div>
      )}

      {/* Empty state overlay for 3D mode */}
      {mode === "3d" && !glbAvailable && !loadingModel && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <EmptyCanvasNotice />
        </div>
      )}

      {/* Top-left floating viewport mode switcher + camera quick views + fullscreen + part telemetry bar */}
      <div
        className={`absolute top-4 left-4 z-10 flex items-center gap-2 flex-wrap ${
          modelingProgress || loadingModel || isBusy
            ? "max-w-[calc(100%-260px)]"
            : "max-w-[calc(100%-32px)]"
        }`}
      >
        <div className="flex items-center gap-1 p-1 bg-white/90 backdrop-blur-sm border border-[#DCE0E6] rounded-lg shadow-xs shrink-0">
          {(
            [
              { id: "3d", label: t("3D 预览", "3D View"), icon: QiHexagonCube },
              { id: "png", label: t("四视图 PNG", "Quad PNG"), icon: QiLayer },
              { id: "svg", label: t("蓝图 SVG", "Blueprint SVG"), icon: QiExpand },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = mode === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onModeChange(item.id)}
                className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? "bg-[#111827] text-white"
                    : "text-[#4B5563] hover:text-[#111827] hover:bg-[#F3F4F6]"
                }`}
              >
                <Icon size={14} optical className="shrink-0" />
                {item.label}
              </button>
            );
          })}
          {(mode !== "3d" || webglLost) && (
            <>
              <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-[#DCE0E6] shrink-0" />
              <button
                type="button"
                onClick={() => setIsFullscreen((v) => !v)}
                className={`flex items-center gap-1 px-2 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  isFullscreen
                    ? "text-[#0F766E] bg-[#F0FDFA] hover:bg-[#CCFBF1]/80"
                    : "text-[#4B5563] hover:text-[#111827] hover:bg-[#F3F4F6]"
                }`}
                title={
                  isFullscreen
                    ? t("退出全屏 (Esc)", "Exit fullscreen (Esc)")
                    : t("全屏展开视口", "Expand viewport fullscreen")
                }
                aria-pressed={isFullscreen}
                aria-label={isFullscreen ? t("退出全屏", "Exit fullscreen") : t("全屏展开", "Fullscreen")}
              >
                {isFullscreen ? (
                  <QiCollapseDiagonal size={14} optical className="shrink-0" />
                ) : (
                  <QiExpandDiagonal size={14} optical className="shrink-0" />
                )}
                <span className="hidden sm:inline">
                  {isFullscreen ? t("退出全屏", "Exit") : t("全屏", "Fullscreen")}
                </span>
              </button>
            </>
          )}
        </div>

        {mode === "3d" && !webglLost && (
          <div
            role="toolbar"
            aria-label={t("快捷视角与全屏", "Quick camera views & fullscreen")}
            className="flex items-center gap-0.5 p-1 bg-white/90 backdrop-blur-sm border border-[#DCE0E6] rounded-lg shadow-xs shrink-0"
          >
            {QUICK_CAMERA_VIEWS.map((view) => {
              const isFaceView = view.id !== "iso";
              const isActive = isFaceView
                ? activeCameraView === view.id
                : projectionMode === "perspective" &&
                  (activeCameraView === "iso" || activeCameraView === null);
              return (
                <button
                  key={view.id}
                  type="button"
                  onClick={() => {
                    if (view.id === "iso") {
                      switchProjectionMode("perspective");
                    }
                    animateCameraToView(view.id);
                  }}
                  title={isEn ? view.titleEn : view.title}
                  aria-pressed={isActive}
                  className={`px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    isActive
                      ? "bg-[#0F766E] text-white"
                      : "text-[#4B5563] hover:text-[#111827] hover:bg-[#F3F4F6]"
                  }`}
                >
                  {isEn ? view.labelEn : view.label}
                </button>
              );
            })}
            <span aria-hidden="true" className="mx-1 h-4 w-px bg-[#DCE0E6] shrink-0" />
            <button
              type="button"
              onClick={fitCamera}
              title={t("适应窗口 (F)", "Fit to view (F)")}
              className="px-2 py-1 text-xs font-medium text-[#4B5563] hover:text-[#111827] hover:bg-[#F3F4F6] rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              {t("适应", "Fit")}
            </button>
            <span aria-hidden="true" className="mx-1 h-4 w-px bg-[#DCE0E6] shrink-0" />
            <button
              type="button"
              onClick={() => setIsFullscreen((v) => !v)}
              className={`flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                isFullscreen
                  ? "text-[#0F766E] bg-[#F0FDFA] hover:bg-[#CCFBF1]/80"
                  : "text-[#4B5563] hover:text-[#111827] hover:bg-[#F3F4F6]"
              }`}
              title={
                isFullscreen
                  ? t("退出全屏 (Esc)", "Exit fullscreen (Esc)")
                  : t("全屏展开视口", "Expand viewport fullscreen")
              }
              aria-pressed={isFullscreen}
              aria-label={isFullscreen ? t("退出全屏", "Exit fullscreen") : t("全屏展开", "Fullscreen")}
            >
              {isFullscreen ? (
                <QiCollapseDiagonal size={14} optical className="shrink-0" />
              ) : (
                <QiExpandDiagonal size={14} optical className="shrink-0" />
              )}
              <span className="hidden sm:inline">
                {isFullscreen ? t("退出全屏", "Exit") : t("全屏", "Fullscreen")}
              </span>
            </button>
          </div>
        )}

        {mode === "3d" && !webglLost && (
          <div
            role="toolbar"
            aria-label={t("网格吸附与对齐快捷开关", "Grid snap & alignment quick toggles")}
            className="flex items-center gap-0.5 p-1 bg-white/90 backdrop-blur-sm border border-[#DCE0E6] rounded-lg shadow-xs shrink-0"
          >
            <button
              type="button"
              onClick={() => setSnapToGrid((v) => !v)}
              title={t(
                `网格吸附（步进 ${formatStepLabel(effectiveGridStep)} ${unit}）`,
                `Snap to grid (step ${formatStepLabel(effectiveGridStep)} ${unit})`
              )}
              aria-pressed={snapToGrid}
              className={`flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                snapToGrid
                  ? "bg-[#0F766E] text-white"
                  : "text-[#4B5563] hover:text-[#111827] hover:bg-[#F3F4F6]"
              }`}
            >
              <QiMagnet size={14} optical className="shrink-0" />
              <span className="hidden md:inline">{t("吸附", "Snap")}</span>
            </button>
            <button
              type="button"
              onClick={() => setAlignBottom((v) => !v)}
              title={t("底面贴合网格", "Align bottom to grid")}
              aria-pressed={alignBottom}
              className={`flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                alignBottom
                  ? "text-[#0F766E] bg-[#0F766E]/10 hover:bg-[#0F766E]/15"
                  : "text-[#4B5563] hover:text-[#111827] hover:bg-[#F3F4F6]"
              }`}
            >
              <QiAlignBottomSimple size={14} optical className="shrink-0" />
              <span className="hidden md:inline">{t("贴地", "Ground")}</span>
            </button>
            <button
              type="button"
              onClick={() => setCenterOrigin((v) => !v)}
              title={t("水平居中原点", "Center horizontally on origin")}
              aria-pressed={centerOrigin}
              className={`flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                centerOrigin
                  ? "text-[#0F766E] bg-[#0F766E]/10 hover:bg-[#0F766E]/15"
                  : "text-[#4B5563] hover:text-[#111827] hover:bg-[#F3F4F6]"
              }`}
            >
              <QiCrosshair size={14} optical className="shrink-0" />
              <span className="hidden md:inline">{t("居中", "Center")}</span>
            </button>
          </div>
        )}

      </div>

      {/* Bottom-left part telemetry pill */}
      {glbAvailable && (
        <div
          className={`absolute left-4 z-10 px-3 py-1.5 bg-white/88 backdrop-blur-sm border border-[#DCE0E6] rounded-lg text-xs text-[#4B5563] tabular-nums flex items-center gap-2 whitespace-nowrap shadow-xs ${
            mode === "png" ? "bottom-16" : "bottom-4"
          }`}
        >
          <span>{isEn ? `${partNames.length} part${partNames.length === 1 ? "" : "s"}` : `${partNames.length} 零件`}</span>
          <span aria-hidden="true" className="text-[#CBD2D9]">·</span>
          <span>{isEn ? `${totalFaces.toLocaleString()} faces` : `${totalFaces.toLocaleString()} 面`}</span>
          <span aria-hidden="true" className="text-[#CBD2D9]">·</span>
          <span className={allWatertight ? "text-[#0F766E] font-medium" : "text-[#B45309] font-medium"}>
            {allWatertight ? t("密封", "Watertight") : t("待检查", "Check")}
          </span>
          {combinedSize && (
            <>
              <span aria-hidden="true" className="text-[#CBD2D9] hidden 2xl:inline">·</span>
              <span className="font-mono text-[11px] text-[#374151] hidden 2xl:inline">
                {formatNumber(combinedSize[0])}×{formatNumber(combinedSize[1])}×{formatNumber(combinedSize[2])} {unit}
              </span>
            </>
          )}
        </div>
      )}

      {/* Loading / streaming progress indicator */}
      {(modelingProgress || loadingModel || isBusy) && (
        <div className="absolute top-4 right-4 z-10">
          {modelingProgress ? (
            <ModelingProgressBar progress={modelingProgress} variant="compact" />
          ) : (
            <div className="flex items-center gap-2 px-3 py-1.5 bg-white/95 backdrop-blur-sm border border-[#DCE0E6] rounded-lg text-xs text-[#374151] shadow-xs max-w-[320px]">
              <QiLoader size={14} optical className="animate-spin text-[#0F766E] shrink-0" />
              <span className="truncate whitespace-nowrap">
                {isStreaming && streamingStageText
                  ? streamingStageText
                  : isBusy
                  ? t("正在生成几何体...", "Generating geometry...")
                  : t("更新模型...", "Updating model...")}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Bottom-center contextual dock + optional AnimationPreviewBar stacked without overlap */}
      {mode === "3d" &&
        glbAvailable &&
        (animOpen ||
          selectedList.length > 0 ||
          canUndoAction ||
          canRedoAction ||
          dragHudText) && (
          <div
            ref={transformPopoverRef}
            className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-2 max-w-[calc(100%-240px)]"
          >
            {(selectedList.length > 0 || canUndoAction || canRedoAction || dragHudText) && (
              <>
          {/* Live numeric readout while dragging transform gizmo */}
          {dragHudText && (
            <div className="px-3 py-1 bg-[#111827]/92 text-white font-mono text-[11.5px] rounded-lg shadow-sm whitespace-nowrap tabular-nums">
              {dragHudText}
            </div>
          )}

          {/* Numeric transform & rename popover anchored above bottom dock */}
          {transformOpen && selectedList.length === 1 && selectedPart && parts[selectedPart] && (
            <div className="w-[348px] max-w-[calc(100vw-2rem)] bg-white border border-[#DCE0E6] rounded-xl shadow-lg p-3 text-xs space-y-3">
              {onTransformPart && (
                <>
                  <div className="flex items-center justify-between text-[10.5px] text-[#64748B] pb-1 border-b border-[#EEF0F3]">
                    <span>{t("点 −/+ 或 ↑↓ 微调", "Click −/+ or ↑↓ to nudge")}</span>
                    <span>{t("按住 Shift 整数微调", "Hold Shift for integer")}</span>
                  </div>

                  {/* Move */}
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-[11px] font-medium text-[#6B7280]">
                        {t(`平移 (${unit}) · 微调 0.1 / Shift 1`, `Move (${unit}) · step 0.1 / Shift 1`)}
                      </span>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={handleApplyMove}
                        className="text-[11px] font-medium text-[#0F766E] hover:underline disabled:opacity-40"
                      >
                        {t("应用", "Apply")}
                      </button>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(["X", "Y", "Z"] as const).map((axis, idx) => (
                        <div
                          key={axis}
                          className="flex items-center border border-[#D5D9E0] rounded-md bg-[#FAFAFB] overflow-hidden"
                        >
                          <span className="pl-1.5 pr-0.5 text-[10px] font-mono text-[#6B7280] shrink-0">
                            {axis}
                          </span>
                          <input
                            type="number"
                            step="any"
                            value={moveInputs[idx]}
                            onChange={(e) => {
                              const next: [string, string, string] = [...moveInputs];
                              next[idx] = e.target.value;
                              setMoveInputs(next);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") handleApplyMove();
                              if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                                e.preventDefault();
                                nudgeTriplet(
                                  moveInputs,
                                  setMoveInputs,
                                  idx,
                                  e.key === "ArrowUp" ? 1 : -1,
                                  0.1,
                                  e.shiftKey
                                );
                              }
                            }}
                            className="w-full min-w-0 px-0.5 py-1 bg-transparent font-mono text-[11px] text-[#111827] focus:outline-none tabular-nums"
                          />
                          <div className="flex flex-col border-l border-[#E5E7EB] shrink-0">
                            <button
                              type="button"
                              onClick={(e) =>
                                nudgeTriplet(moveInputs, setMoveInputs, idx, 1, 0.1, e.shiftKey)
                              }
                              title={t("增加 0.1（按住 Shift +1）", "Increase 0.1 (Shift +1)")}
                              aria-label={t(`增加平移 ${axis}`, `Increase move ${axis}`)}
                              className="px-1 leading-[10px] text-[9px] text-[#4B5563] hover:bg-[#E5E7EB] hover:text-[#111827]"
                            >
                              +
                            </button>
                            <button
                              type="button"
                              onClick={(e) =>
                                nudgeTriplet(moveInputs, setMoveInputs, idx, -1, 0.1, e.shiftKey)
                              }
                              title={t("减少 0.1（按住 Shift -1）", "Decrease 0.1 (Shift -1)")}
                              aria-label={t(`减少平移 ${axis}`, `Decrease move ${axis}`)}
                              className="px-1 leading-[10px] text-[9px] text-[#4B5563] hover:bg-[#E5E7EB] hover:text-[#111827] border-t border-[#E5E7EB]"
                            >
                              −
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Rotate */}
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-[11px] font-medium text-[#6B7280]">
                        {t("旋转 (°) · 微调 0.5 / Shift 1", "Rotate (°) · step 0.5 / Shift 1")}
                      </span>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={handleApplyRot}
                        className="text-[11px] font-medium text-[#0F766E] hover:underline disabled:opacity-40"
                      >
                        {t("应用", "Apply")}
                      </button>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(["X", "Y", "Z"] as const).map((axis, idx) => (
                        <div
                          key={axis}
                          className="flex items-center border border-[#D5D9E0] rounded-md bg-[#FAFAFB] overflow-hidden"
                        >
                          <span className="pl-1.5 pr-0.5 text-[10px] font-mono text-[#6B7280] shrink-0">
                            {axis}
                          </span>
                          <input
                            type="number"
                            step="any"
                            value={rotInputs[idx]}
                            onChange={(e) => {
                              const next: [string, string, string] = [...rotInputs];
                              next[idx] = e.target.value;
                              setRotInputs(next);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") handleApplyRot();
                              if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                                e.preventDefault();
                                nudgeTriplet(
                                  rotInputs,
                                  setRotInputs,
                                  idx,
                                  e.key === "ArrowUp" ? 1 : -1,
                                  0.5,
                                  e.shiftKey
                                );
                              }
                            }}
                            className="w-full min-w-0 px-0.5 py-1 bg-transparent font-mono text-[11px] text-[#111827] focus:outline-none tabular-nums"
                          />
                          <div className="flex flex-col border-l border-[#E5E7EB] shrink-0">
                            <button
                              type="button"
                              onClick={(e) =>
                                nudgeTriplet(rotInputs, setRotInputs, idx, 1, 0.5, e.shiftKey)
                              }
                              title={t("增加 0.5°（按住 Shift +1°）", "Increase 0.5° (Shift +1°)")}
                              aria-label={t(`增加旋转 ${axis}`, `Increase rotate ${axis}`)}
                              className="px-1 leading-[10px] text-[9px] text-[#4B5563] hover:bg-[#E5E7EB] hover:text-[#111827]"
                            >
                              +
                            </button>
                            <button
                              type="button"
                              onClick={(e) =>
                                nudgeTriplet(rotInputs, setRotInputs, idx, -1, 0.5, e.shiftKey)
                              }
                              title={t("减少 0.5°（按住 Shift -1°）", "Decrease 0.5° (Shift -1°)")}
                              aria-label={t(`减少旋转 ${axis}`, `Decrease rotate ${axis}`)}
                              className="px-1 leading-[10px] text-[9px] text-[#4B5563] hover:bg-[#E5E7EB] hover:text-[#111827] border-t border-[#E5E7EB]"
                            >
                              −
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Uniform scale + quick align */}
                  <div className="flex items-center gap-1.5">
                    <div className="flex items-center flex-1 border border-[#D5D9E0] rounded-md bg-[#FAFAFB] overflow-hidden">
                      <span className="pl-2 pr-1 text-[10.5px] text-[#6B7280] whitespace-nowrap shrink-0">
                        {t("缩放", "Scale")}
                      </span>
                      <input
                        type="number"
                        min="0.01"
                        step="any"
                        value={scaleInput}
                        onChange={(e) => setScaleInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") handleApplyScale();
                          if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                            e.preventDefault();
                            nudgeScale(e.key === "ArrowUp" ? 1 : -1, e.shiftKey);
                          }
                        }}
                        className="w-full min-w-0 px-1 py-1 bg-transparent font-mono text-[11px] text-[#111827] focus:outline-none tabular-nums"
                      />
                      <button
                        type="button"
                        onClick={(e) => nudgeScale(-1, e.shiftKey)}
                        title={t("减少 0.05（按住 Shift -1）", "Decrease 0.05 (Shift -1)")}
                        aria-label={t("减少缩放比例", "Decrease scale")}
                        className="px-2 py-1 text-[11px] text-[#4B5563] hover:bg-[#E5E7EB] hover:text-[#111827] border-l border-[#E5E7EB] shrink-0"
                      >
                        −
                      </button>
                      <button
                        type="button"
                        onClick={(e) => nudgeScale(1, e.shiftKey)}
                        title={t("增加 0.05（按住 Shift +1）", "Increase 0.05 (Shift +1)")}
                        aria-label={t("增加缩放比例", "Increase scale")}
                        className="px-2 py-1 text-[11px] text-[#4B5563] hover:bg-[#E5E7EB] hover:text-[#111827] border-l border-[#E5E7EB] shrink-0"
                      >
                        +
                      </button>
                    </div>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={handleApplyScale}
                      className="px-2.5 py-1 text-[11px] font-medium text-[#0F766E] border border-[#0F766E]/40 bg-[#F0FDFA] hover:bg-[#CCFBF1] rounded-md whitespace-nowrap shrink-0 disabled:opacity-40"
                    >
                      {t("应用", "Apply")}
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-[#EEF0F3]">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => onTransformPart(selectedPart, { alignZ0: true })}
                      className="px-2 py-1.5 text-[11px] font-medium text-[#374151] hover:text-[#111827] bg-[#F8F9FB] hover:bg-[#EEF0F3] border border-[#E5E7EB] rounded-md transition-colors whitespace-nowrap disabled:opacity-40"
                    >
                      {t("底面贴地 Z=0", "Ground Z=0")}
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => onTransformPart(selectedPart, { centerXY: true })}
                      className="px-2 py-1.5 text-[11px] font-medium text-[#374151] hover:text-[#111827] bg-[#F8F9FB] hover:bg-[#EEF0F3] border border-[#E5E7EB] rounded-md transition-colors whitespace-nowrap disabled:opacity-40"
                    >
                      {t("居中 XY 原点", "Center XY")}
                    </button>
                  </div>
                </>
              )}

              {onRenamePart && (
                <div className="pt-2 border-t border-[#EEF0F3]">
                  <div className="text-[11px] font-medium text-[#6B7280] mb-1.5">
                    {t("重命名零件", "Rename part")}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={renameInput}
                      onChange={(e) => {
                        setRenameInput(e.target.value);
                        if (renameError) setRenameError(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") handleApplyRename();
                      }}
                      className="flex-1 min-w-0 px-2 py-1 font-mono text-[11px] text-[#111827] border border-[#D5D9E0] rounded-md focus:outline-none focus:border-[#0F766E]"
                    />
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={handleApplyRename}
                      className="px-2.5 py-1 text-[11px] font-medium text-white bg-[#0F766E] hover:bg-[#0D655E] rounded-md whitespace-nowrap shrink-0 disabled:opacity-40"
                    >
                      {t("确定", "OK")}
                    </button>
                  </div>
                  {renameError && (
                    <p className="mt-1 text-[10.5px] text-[#DC2626]">{renameError}</p>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Main horizontal bottom dock */}
          <div className="flex items-center gap-1 pl-2.5 pr-1.5 py-1.5 bg-white/95 backdrop-blur-sm border border-[#DCE0E6] rounded-xl shadow-md overflow-x-auto max-w-full">
            {selectedList.length === 1 && selectedPart && parts[selectedPart] && (
              <>
                <span className="text-xs font-mono font-semibold text-[#0F766E] whitespace-nowrap truncate max-w-[120px]">
                  @{selectedPart}
                </span>
                <span className="text-[11px] font-mono text-[#6B7280] tabular-nums hidden xl:inline whitespace-nowrap ml-0.5">
                  {parts[selectedPart].size.map((v) => formatNumber(v)).join("×")} {unit}
                </span>
                <span aria-hidden="true" className="h-4 w-px bg-[#E5E7EB] mx-0.5 shrink-0" />
                {onMentionPart && (
                  <button
                    type="button"
                    onClick={() => onMentionPart(selectedPart)}
                    className="flex items-center gap-1 px-2 h-7 text-[11.5px] font-medium text-white bg-[#0F766E] hover:bg-[#0D655E] rounded-md transition-colors whitespace-nowrap shrink-0"
                    title={t(
                      `在 AI 建模对话框中引用 @${selectedPart}`,
                      `Mention @${selectedPart} in AI chat`
                    )}
                  >
                    <QiCharAt size={13} optical className="shrink-0" />
                    <span>{t("引用", "Mention")}</span>
                  </button>
                )}
              </>
            )}

            {selectedList.length > 1 && (
              <>
                <span className="text-xs font-medium text-[#0F766E] whitespace-nowrap tabular-nums">
                  {t(`已选 ${selectedList.length} 项`, `${selectedList.length} selected`)}
                </span>
                <span aria-hidden="true" className="h-4 w-px bg-[#E5E7EB] mx-0.5 shrink-0" />
              </>
            )}

            {/* Transform Gizmo Axis buttons (Move / Rotate / Scale) */}
            {selectedList.length > 0 && (
              <>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => setTransformMode((curr) => (curr === "translate" ? null : "translate"))}
                  className={`flex items-center gap-1 px-2 h-7 text-[11.5px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 ${
                    transformMode === "translate"
                      ? "bg-[#0F766E] text-white"
                      : "text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6]"
                  }`}
                  title={t("移动工具轴 (W / G)", "Move gizmo (W / G)")}
                  aria-label={t("移动工具轴", "Move gizmo")}
                >
                  <QiAxis3dMove size={14} optical className="shrink-0" />
                  <span className="hidden sm:inline">{t("移动", "Move")}</span>
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => setTransformMode((curr) => (curr === "rotate" ? null : "rotate"))}
                  className={`flex items-center gap-1 px-2 h-7 text-[11.5px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 ${
                    transformMode === "rotate"
                      ? "bg-[#0F766E] text-white"
                      : "text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6]"
                  }`}
                  title={t("旋转工具轴 (E / R)", "Rotate gizmo (E / R)")}
                  aria-label={t("旋转工具轴", "Rotate gizmo")}
                >
                  <QiRotateCw size={14} optical className="shrink-0" />
                  <span className="hidden sm:inline">{t("旋转", "Rotate")}</span>
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => setTransformMode((curr) => (curr === "scale" ? null : "scale"))}
                  className={`flex items-center gap-1 px-2 h-7 text-[11.5px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 ${
                    transformMode === "scale"
                      ? "bg-[#0F766E] text-white"
                      : "text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6]"
                  }`}
                  title={t("缩放工具轴 (S)", "Scale gizmo (S)")}
                  aria-label={t("缩放工具轴", "Scale gizmo")}
                >
                  <QiScale size={14} optical className="shrink-0" />
                  <span className="hidden sm:inline">{t("缩放", "Scale")}</span>
                </button>

                <span aria-hidden="true" className="h-4 w-px bg-[#E5E7EB] mx-0.5 shrink-0" />

                {selectedList.length === 1 && selectedPart && (onTransformPart || onRenamePart) && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      setTransformOpen((v) => !v);
                      setAlignOpen(false);
                      setStepOpen(false);
                      setPartsOpen(false);
                      setMaterialOpen(false);
                    }}
                    className={`flex items-center justify-center px-2 h-7 text-[11.5px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 ${
                      transformOpen
                        ? "text-[#0F766E] bg-[#0F766E]/10"
                        : "text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6]"
                    }`}
                    title={t(
                      "精确数值变换与重命名（平移/旋转/缩放/贴地/居中）",
                      "Exact numeric transform & rename (move/rotate/scale/ground/center)"
                    )}
                    aria-label={t("精确数值变换", "Numeric transform")}
                  >
                    {t("数值", "Exact")}
                  </button>
                )}

                <button
                  ref={materialDockBtnRef}
                  type="button"
                  onClick={() => {
                    setMaterialOpen((v) => !v);
                    setTransformOpen(false);
                    setAlignOpen(false);
                    setStepOpen(false);
                    setPartsOpen(false);
                  }}
                  className={`flex items-center justify-center w-7 h-7 rounded-md transition-colors shrink-0 ${
                    materialOpen
                      ? "text-[#0F766E] bg-[#0F766E]/10"
                      : "text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6]"
                  }`}
                  title={t("切换选中零件材质与颜色", "Change selected part material & color")}
                  aria-label={t("材质与颜色", "Material & color")}
                  aria-pressed={materialOpen}
                >
                  <QiColorSwatch size={14} optical />
                </button>

                <button
                  type="button"
                  onClick={() => focusParts(selectedList)}
                  className="flex items-center justify-center w-7 h-7 text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6] rounded-md transition-colors shrink-0"
                  title={t("聚焦选中零件 (F)", "Focus selected part(s) (F)")}
                  aria-label={t("聚焦选中零件", "Focus selected")}
                >
                  <QiSquareFocus size={14} optical />
                </button>

                {selectedList.length === 1 && selectedPart && onDuplicatePart && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={handleDuplicateSelected}
                    className="flex items-center justify-center w-7 h-7 text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6] rounded-md transition-colors shrink-0 disabled:opacity-40"
                    title={t(`复制零件并同步 ${engineLabel} 代码`, `Duplicate part & sync ${engineLabel} code`)}
                    aria-label={t("复制零件", "Duplicate part")}
                  >
                    <QiCopyPlus size={14} optical />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => toggleHideSelectedParts()}
                  className={`flex items-center justify-center w-7 h-7 rounded-md transition-colors shrink-0 ${
                    allSelectedHidden
                      ? "text-[#B45309] bg-[#FEF3C7]"
                      : "text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6]"
                  }`}
                  title={
                    allSelectedHidden
                      ? t("显示选中零件 (H)", "Show selected part(s) (H)")
                      : t("临时隐藏选中零件，不改代码 (H)", "Temporarily hide selected (H)")
                  }
                  aria-label={
                    allSelectedHidden
                      ? t("显示选中零件", "Show selected")
                      : t("隐藏选中零件", "Hide selected")
                  }
                >
                  {allSelectedHidden ? <QiEyeOff size={14} optical /> : <QiEye size={14} optical />}
                </button>

                {(onDeleteParts || onDeletePart) && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      if (selectedList.length > 1 && onDeleteParts) {
                        onDeleteParts(selectedList);
                      } else if (selectedPart && onDeletePart) {
                        onDeletePart(selectedPart);
                      }
                    }}
                    className="flex items-center justify-center w-7 h-7 text-[#6B7280] hover:text-[#DC2626] hover:bg-[#FEE2E2] rounded-md transition-colors shrink-0 disabled:opacity-40"
                    title={
                      selectedList.length > 1
                        ? t("批量删除选中零件 (Delete)", "Delete selected parts (Delete)")
                        : t(`删除零件并同步 ${engineLabel} 代码 (Delete)`, `Delete part & sync ${engineLabel} code (Delete)`)
                    }
                    aria-label={t("删除零件", "Delete part")}
                  >
                    <QiDeleteTrash size={14} optical />
                  </button>
                )}

                <span aria-hidden="true" className="h-4 w-px bg-[#E5E7EB] mx-0.5 shrink-0" />
              </>
            )}

            {/* Undo & Redo controls always accessible in the bottom dock */}
            {onUndoLastAction && (
              <button
                type="button"
                disabled={isBusy || !canUndoAction}
                onClick={onUndoLastAction}
                className="flex items-center justify-center w-7 h-7 text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6] rounded-md transition-colors shrink-0 disabled:opacity-35 disabled:cursor-not-allowed"
                title={t("撤销 (Ctrl+Z)", "Undo (Ctrl+Z)")}
                aria-label={t("撤销", "Undo")}
              >
                <QiArrowCornerUpLeft size={14} optical />
              </button>
            )}
            {onRedoLastAction && (
              <button
                type="button"
                disabled={isBusy || !canRedoAction}
                onClick={onRedoLastAction}
                className="flex items-center justify-center w-7 h-7 text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6] rounded-md transition-colors shrink-0 disabled:opacity-35 disabled:cursor-not-allowed"
                title={t("重做 (Ctrl+Y / Ctrl+Shift+Z)", "Redo (Ctrl+Y / Ctrl+Shift+Z)")}
                aria-label={t("重做", "Redo")}
              >
                <QiArrowCornerUpRight size={14} optical />
              </button>
            )}

            {selectedList.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setTransformMode(null);
                  selectSinglePart(null);
                }}
                className="flex items-center justify-center w-6 h-6 text-[#6B7280] hover:text-[#111827] hover:bg-[#F3F4F6] rounded-md transition-colors shrink-0"
                title={t("取消选中 (Esc)", "Clear selection (Esc)")}
                aria-label={t("取消选中", "Clear selection")}
              >
                <QiDeleteClose size={13} optical />
              </button>
            )}
          </div>
              </>
            )}

            {animOpen && hasAnimation && (
              <AnimationPreviewBar
                spec={animation?.enabled ? animation : null}
                clips={animClips}
                activeSource={effectiveAnimSource}
                onSourceChange={handleAnimSourceChange}
                playing={animPlaying}
                onTogglePlay={handleAnimTogglePlay}
                onReset={handleAnimReset}
                progress={animProgress}
                duration={animDuration}
                onSeek={handleAnimSeek}
                speed={animSpeed}
                onSpeedChange={(s) => {
                  setAnimSpeed(s);
                  animStateRef.current.speed = s;
                }}
                loop={animLoop}
                onToggleLoop={() =>
                  setAnimLoop((prev) => {
                    const next = !prev;
                    animStateRef.current.loop = next;
                    return next;
                  })
                }
                intensity={animIntensity}
                onIntensityChange={handleAnimIntensityChange}
                partNames={partNames}
                onClose={handleCloseAnimation}
              />
            )}
          </div>
        )}

      {/* Compact sync notice toast */}
      {(viewportNotice || localNotice) && mode === "3d" && (
        <div
          className={`absolute top-16 z-20 flex flex-col items-start gap-1.5 transition-[left] duration-200 ease-out ${
            glbAvailable
              ? leftRailExpanded
                ? isEn
                  ? "left-[114px]"
                  : "left-[98px]"
                : "left-12"
              : "left-4"
          }`}
        >
          {viewportNotice && (
            <div className="flex items-center gap-2 pl-3 pr-2 py-1.5 bg-[#111827]/92 text-white backdrop-blur-sm rounded-lg text-xs shadow-sm">
              <span>{viewportNotice}</span>
              {canUndoAction && onUndoLastAction && (
                <button
                  type="button"
                  onClick={onUndoLastAction}
                  className="px-1.5 py-0.5 text-[11px] font-medium text-[#5EEAD4] hover:bg-white/10 rounded transition-colors whitespace-nowrap"
                >
                  {t("撤销", "Undo")}
                </button>
              )}
              {onDismissNotice && (
                <button
                  type="button"
                  onClick={onDismissNotice}
                  className="flex items-center justify-center w-5 h-5 text-white/70 hover:text-white rounded transition-colors"
                  aria-label={t("关闭提示", "Dismiss notice")}
                >
                  <QiDeleteClose size={12} optical />
                </button>
              )}
            </div>
          )}
          {localNotice && (
            <div className="px-3 py-1.5 bg-[#111827]/88 text-white rounded-lg text-xs shadow-sm whitespace-nowrap">
              {localNotice}
            </div>
          )}
        </div>
      )}

      {/* Error banner */}
      {loadError && mode === "3d" && (
        <div
          className={`absolute top-16 z-10 flex items-center gap-2 px-3 py-2 bg-white border border-[#FCA5A5] rounded-lg text-xs text-[#991B1B] shadow-xs transition-[left] duration-200 ease-out ${
            glbAvailable
              ? leftRailExpanded
                ? isEn
                  ? "left-[114px]"
                  : "left-[98px]"
                : "left-12"
              : "left-4"
          }`}
        >
          <QiCircleWarning size={16} optical className="shrink-0" />
          <span>{loadError}</span>
        </div>
      )}

      {/* Left-side vertical contextual viewport toolbar (flush & auto-expand on hover) */}
      {mode === "3d" && glbAvailable && (
        <div
          onMouseEnter={handleLeftRailEnter}
          onMouseLeave={handleLeftRailLeave}
          className={`absolute left-0 top-16 z-20 ${leftRailExpanded ? "" : "pr-3"}`}
        >
          <div
            className={`flex flex-col items-stretch gap-1 py-1.5 bg-white/92 backdrop-blur-sm border-y border-r border-l-0 border-[#DCE0E6] rounded-l-none rounded-r-xl shadow-xs transition-[width,padding] duration-200 ease-out ${
              leftRailExpanded
                ? isEn
                  ? "w-[104px] px-1.5"
                  : "w-[88px] px-1.5"
                : "w-[40px] px-1"
            }`}
          >
          <button
            type="button"
            onClick={fitCamera}
            className={`flex items-center justify-center py-1.5 text-xs font-medium text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6] rounded-md transition-colors whitespace-nowrap ${
              leftRailExpanded ? "px-2" : "px-0"
            }`}
            title={t("重置视角", "Reset camera")}
            aria-label={t("重置视角", "Reset camera")}
          >
            <QiRotateCcw size={14} optical className="shrink-0" />
            <span
              className={`transition-[max-width,opacity,margin] duration-150 ease-out overflow-hidden ${
                leftRailExpanded ? "max-w-[68px] opacity-100 ml-1.5" : "max-w-0 opacity-0 ml-0"
              }`}
            >
              {t("重置", "Reset")}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setWireframe((v) => !v)}
            className={`flex items-center justify-center py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              leftRailExpanded ? "px-2" : "px-0"
            } ${
              wireframe
                ? "bg-[#0F766E] text-white"
                : "text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6]"
            }`}
            title={t("切换线框显示", "Toggle wireframe")}
            aria-label={t("切换线框显示", "Toggle wireframe")}
          >
            <Qi3dSphere size={14} optical className="shrink-0" />
            <span
              className={`transition-[max-width,opacity,margin] duration-150 ease-out overflow-hidden ${
                leftRailExpanded ? "max-w-[68px] opacity-100 ml-1.5" : "max-w-0 opacity-0 ml-0"
              }`}
            >
              {t("线框", "Wireframe")}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setShowEdges((v) => !v)}
            className={`flex items-center justify-center py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              leftRailExpanded ? "px-2" : "px-0"
            } ${
              showEdges
                ? "text-[#0F766E] bg-[#0F766E]/10"
                : "text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6]"
            }`}
            title={t("显示或隐藏零件轮廓棱边", "Show or hide feature edges")}
            aria-label={t("显示或隐藏零件轮廓棱边", "Show or hide feature edges")}
          >
            <QiBooleanOutline size={14} optical className="shrink-0" />
            <span
              className={`transition-[max-width,opacity,margin] duration-150 ease-out overflow-hidden ${
                leftRailExpanded ? "max-w-[68px] opacity-100 ml-1.5" : "max-w-0 opacity-0 ml-0"
              }`}
            >
              {t("轮廓", "Edges")}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setPartColorMode((v) => !v)}
            className={`flex items-center justify-center py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              leftRailExpanded ? "px-2" : "px-0"
            } ${
              partColorMode
                ? "bg-[#0F766E] text-white"
                : "text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6]"
            }`}
            title={t(
              "将所有零件按工业色板分色显示，便于区分组件",
              "Colorize parts using an industrial palette for clarity"
            )}
            aria-label={t("按工业色板分色显示", "Colorize parts")}
          >
            <QiPalette size={14} optical className="shrink-0" />
            <span
              className={`transition-[max-width,opacity,margin] duration-150 ease-out overflow-hidden ${
                leftRailExpanded ? "max-w-[68px] opacity-100 ml-1.5" : "max-w-0 opacity-0 ml-0"
              }`}
            >
              {t("分色", "Colorize")}
            </span>
          </button>

          {/* Shared PBR material & color preset panel */}
          <div ref={materialPopoverRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setMaterialOpen((v) => !v);
                setAlignOpen(false);
                setStepOpen(false);
                setPartsOpen(false);
                setTransformOpen(false);
              }}
              className={`w-full flex items-center justify-center py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                leftRailExpanded ? "px-2" : "px-0"
              } ${
                materialOpen || materialOverrideCount > 0
                  ? "text-[#0F766E] bg-[#0F766E]/10"
                  : "text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6]"
              }`}
              title={t(
                "材质与颜色预设（实时切换选中零件或全部零件外观）",
                "Material & color presets (live preview on selected or all parts)"
              )}
              aria-label={t("材质与颜色预设", "Material & color presets")}
              aria-expanded={materialOpen}
            >
              <QiColorSwatch size={14} optical className="shrink-0" />
              <span
                className={`transition-[max-width,opacity,margin] duration-150 ease-out overflow-hidden ${
                  leftRailExpanded ? "max-w-[68px] opacity-100 ml-1.5" : "max-w-0 opacity-0 ml-0"
                }`}
              >
                {t("材质", "Material")}
              </span>
            </button>

            {materialOpen && (
              <div className="absolute left-full top-0 ml-2 z-30">
                <MaterialPresetPanel
                  targetLabel={materialTargetLabel}
                  current={primaryMaterialOverride}
                  hasTargetOverride={hasTargetMaterialOverride}
                  overrideCount={materialOverrideCount}
                  depthSettings={depthSettings}
                  depthAutoRange={depthAutoRange}
                  onDepthSettingsChange={handleDepthSettingsChange}
                  onAutoFitDepth={handleAutoFitDepth}
                  onApplyPreset={handleApplyMaterialPreset}
                  onApplyPatch={handleApplyMaterialPatch}
                  onResetTarget={handleResetTargetMaterial}
                  onResetAll={handleResetAllMaterials}
                  onClose={() => setMaterialOpen(false)}
                />
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => setShowGrid((v) => !v)}
            className={`flex items-center justify-center py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              leftRailExpanded ? "px-2" : "px-0"
            } ${
              showGrid
                ? "text-[#0F766E] bg-[#0F766E]/10"
                : "text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6]"
            }`}
            title={t("显示或隐藏测量网格", "Show or hide measurement grid")}
            aria-label={t("显示或隐藏测量网格", "Toggle measurement grid")}
          >
            <QiGrid size={14} optical className="shrink-0" />
            <span
              className={`transition-[max-width,opacity,margin] duration-150 ease-out overflow-hidden ${
                leftRailExpanded ? "max-w-[68px] opacity-100 ml-1.5" : "max-w-0 opacity-0 ml-0"
              }`}
            >
              {t("网格", "Grid")}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setShowAxes((v) => !v)}
            className={`flex items-center justify-center py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              leftRailExpanded ? "px-2" : "px-0"
            } ${
              showAxes
                ? "text-[#0F766E] bg-[#0F766E]/10"
                : "text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6]"
            }`}
            title={t("显示或隐藏原点坐标轴", "Show or hide origin axes")}
            aria-label={t("显示或隐藏原点坐标轴", "Toggle origin axes")}
            aria-pressed={showAxes}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="shrink-0"
              aria-hidden="true"
            >
              <path d="M5 4v15h15" />
              <path d="M5 19l4.2-4.2" />
              <path d="M12.2 11.8l2.2-2.2" />
            </svg>
            <span
              className={`transition-[max-width,opacity,margin] duration-150 ease-out overflow-hidden ${
                leftRailExpanded ? "max-w-[68px] opacity-100 ml-1.5" : "max-w-0 opacity-0 ml-0"
              }`}
            >
              {t("坐标轴", "Axes")}
            </span>
          </button>

          <span aria-hidden="true" className="h-px w-full bg-[#E5E7EB] my-0.5 shrink-0" />

          <button
            type="button"
            onClick={() => switchProjectionMode("perspective")}
            className={`flex items-center justify-center py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              leftRailExpanded ? "px-2" : "px-0"
            } ${
              projectionMode === "perspective"
                ? "text-[#0F766E] bg-[#0F766E]/10"
                : "text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6]"
            }`}
            title={t("透视投影视角（近大远小）", "Perspective projection")}
            aria-label={t("透视投影视角", "Perspective projection")}
            aria-pressed={projectionMode === "perspective"}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="shrink-0"
              aria-hidden="true"
            >
              <path d="M4.5 10.5L7.5 6h9l3 4.5" />
              <rect x="4.5" y="10.5" width="15" height="8" rx="1.6" />
            </svg>
            <span
              className={`transition-[max-width,opacity,margin] duration-150 ease-out overflow-hidden ${
                leftRailExpanded ? "max-w-[68px] opacity-100 ml-1.5" : "max-w-0 opacity-0 ml-0"
              }`}
            >
              {t("透视", "Persp")}
            </span>
          </button>
          <button
            type="button"
            onClick={() => switchProjectionMode("orthographic")}
            className={`flex items-center justify-center py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              leftRailExpanded ? "px-2" : "px-0"
            } ${
              projectionMode === "orthographic"
                ? "text-[#0F766E] bg-[#0F766E]/10"
                : "text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6]"
            }`}
            title={t("正交投影视角（平行投影，无透视畸变）", "Orthographic projection (no foreshortening)")}
            aria-label={t("正交投影视角", "Orthographic projection")}
            aria-pressed={projectionMode === "orthographic"}
          >
            <QiHexagonCube size={14} optical className="shrink-0" />
            <span
              className={`transition-[max-width,opacity,margin] duration-150 ease-out overflow-hidden ${
                leftRailExpanded ? "max-w-[68px] opacity-100 ml-1.5" : "max-w-0 opacity-0 ml-0"
              }`}
            >
              {t("正交", "Ortho")}
            </span>
          </button>

          <span aria-hidden="true" className="h-px w-full bg-[#E5E7EB] my-0.5 shrink-0" />

          <button
            type="button"
            onClick={handleOpenAnimation}
            disabled={!hasAnimation}
            className={`relative flex items-center justify-center py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              leftRailExpanded ? "px-2" : "px-0"
            } ${
              !hasAnimation
                ? "text-[#9CA3AF] opacity-55 cursor-not-allowed"
                : animOpen
                  ? "text-[#0F766E] bg-[#0F766E]/10"
                  : "text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6]"
            }`}
            title={
              !hasAnimation
                ? t(
                    "当前模型暂无动画。可在文本建模对话中要求添加动画效果（如旋转、开合、拆解或装配）。",
                    "No animation in this model. Ask the modeling agent to add animation (e.g., spin, open/close, explode, or assemble)."
                  )
                : animOpen
                  ? t("收起动画时间轴", "Close animation timeline")
                  : t("打开动画时间轴预览", "Open animation timeline preview")
            }
            aria-label={t("动画时间轴", "Animation timeline")}
            aria-pressed={hasAnimation ? animOpen : undefined}
            aria-disabled={!hasAnimation}
          >
            <QiMotion size={14} optical className="shrink-0" />
            <span
              className={`transition-[max-width,opacity,margin] duration-150 ease-out overflow-hidden ${
                leftRailExpanded ? "max-w-[68px] opacity-100 ml-1.5" : "max-w-0 opacity-0 ml-0"
              }`}
            >
              {t("动画", "Animate")}
            </span>
            {hasAnimation && !animOpen && (
              <span
                aria-hidden="true"
                className={`w-1.5 h-1.5 rounded-full bg-[#0F766E] shrink-0 ${
                  leftRailExpanded ? "ml-1" : "absolute top-1 right-1"
                }`}
              />
            )}
          </button>

          <span aria-hidden="true" className="h-px w-full bg-[#E5E7EB] my-0.5 shrink-0" />

          {/* Grid Step Size selector */}
          <div ref={stepPopoverRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setStepOpen((v) => !v);
                setAlignOpen(false);
                setPartsOpen(false);
                setMaterialOpen(false);
              }}
              className={`w-full flex items-center justify-center py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap tabular-nums ${
                leftRailExpanded ? "px-2" : "px-0"
              } ${
                stepOpen || gridStepOverride !== null
                  ? "text-[#0F766E] bg-[#0F766E]/10"
                  : "text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6]"
              }`}
              title={t(
                `调整网格步进尺寸（当前 ${formatStepLabel(effectiveGridStep)} ${unit}）`,
                `Adjust grid step size (current ${formatStepLabel(effectiveGridStep)} ${unit})`
              )}
              aria-label={t("调整网格步进尺寸", "Adjust grid step size")}
              aria-expanded={stepOpen}
            >
              <QiRuler size={14} optical className="shrink-0" />
              <span
                className={`transition-[max-width,opacity,margin] duration-150 ease-out overflow-hidden ${
                  leftRailExpanded ? "max-w-[52px] opacity-100 ml-1.5" : "max-w-0 opacity-0 ml-0"
                }`}
              >
                {t("步进", "Step")}
              </span>
              {leftRailExpanded && (
                <QiChevronDown size={12} optical className="shrink-0 ml-auto opacity-75 -rotate-90" />
              )}
            </button>

            {stepOpen && (
              <div className="absolute left-full top-0 ml-2 w-52 bg-white border border-[#DCE0E6] rounded-xl shadow-lg p-1.5 z-30">
                <div className="px-2 py-1 text-[11px] font-medium text-[#6B7280] tabular-nums">
                  {t(
                    `网格步进 · 当前 ${formatStepLabel(effectiveGridStep)} ${unit}`,
                    `Grid step · ${formatStepLabel(effectiveGridStep)} ${unit}`
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setGridStepOverride(null);
                    setStepOpen(false);
                  }}
                  className="w-full px-2.5 py-1.5 text-xs rounded-md hover:bg-[#F3F4F6] flex items-center justify-between gap-2 text-[#111827]"
                >
                  <span className="tabular-nums">
                    {t(
                      `自动（${formatStepLabel(autoGridStep)} ${unit}）`,
                      `Auto (${formatStepLabel(autoGridStep)} ${unit})`
                    )}
                  </span>
                  {gridStepOverride === null && <QiCharCheck size={13} optical className="text-[#0F766E]" />}
                </button>
                <div className="my-1 border-t border-[#EEF0F3]" />
                <div className="grid grid-cols-3 gap-1 px-1 pb-1.5">
                  {stepPresets.map((preset) => {
                    const active = gridStepOverride === preset;
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => {
                          setGridStepOverride(preset);
                          setShowGrid(true);
                          setStepOpen(false);
                        }}
                        className={`py-1 text-[11.5px] font-mono rounded-md border transition-colors tabular-nums ${
                          active
                            ? "border-[#0F766E] bg-[#F0FDFA] text-[#0F766E] font-medium"
                            : "border-[#E5E7EB] text-[#374151] hover:border-[#CBD2D9] hover:bg-[#F8F9FB]"
                        }`}
                      >
                        {formatStepLabel(preset)}
                      </button>
                    );
                  })}
                </div>
                <div className="flex items-center gap-1 px-1 pt-1 border-t border-[#EEF0F3]">
                  <input
                    type="number"
                    min="0.001"
                    step="any"
                    value={customStepInput}
                    onChange={(e) => setCustomStepInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") applyCustomStep();
                    }}
                    placeholder={t("自定义", "Custom")}
                    className="flex-1 min-w-0 px-2 py-1 text-[11.5px] font-mono border border-[#D5D9E0] rounded-md focus:outline-none focus:border-[#0F766E] tabular-nums"
                  />
                  <button
                    type="button"
                    onClick={applyCustomStep}
                    className="px-2 py-1 text-[11.5px] font-medium text-white bg-[#0F766E] hover:bg-[#0D655E] rounded-md whitespace-nowrap shrink-0"
                  >
                    {t("应用", "Apply")}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Grid Alignment popover */}
          <div ref={alignPopoverRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setAlignOpen((v) => !v);
                setStepOpen(false);
                setPartsOpen(false);
                setMaterialOpen(false);
              }}
              className={`w-full flex items-center justify-center py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                leftRailExpanded ? "px-2" : "px-0"
              } ${
                alignOpen || snapToGrid || showAxes
                  ? "text-[#0F766E] bg-[#0F766E]/10"
                  : "text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6]"
              }`}
              title={t("网格对齐与坐标轴设置", "Grid alignment and axes settings")}
              aria-label={t("网格对齐与坐标轴设置", "Grid alignment and axes settings")}
              aria-expanded={alignOpen}
            >
              <QiAlignBottomSimple size={14} optical className="shrink-0" />
              <span
                className={`transition-[max-width,opacity,margin] duration-150 ease-out overflow-hidden ${
                  leftRailExpanded ? "max-w-[68px] opacity-100 ml-1.5" : "max-w-0 opacity-0 ml-0"
                }`}
              >
                {t("对齐", "Align")}
              </span>
            </button>

            {alignOpen && (
              <div className="absolute left-full top-0 ml-2 w-56 bg-white border border-[#DCE0E6] rounded-xl shadow-lg p-1.5 z-30">
                <div className="px-2 py-1 text-[11px] font-medium text-[#6B7280]">
                  {t("视口对齐基准", "Viewport alignment")}
                </div>
                <button
                  type="button"
                  onClick={() => setAlignBottom((v) => !v)}
                  className="w-full px-2.5 py-1.5 text-xs rounded-md hover:bg-[#F3F4F6] flex items-center justify-between gap-2 text-[#111827]"
                >
                  <span>{t("底面贴合网格", "Align bottom to grid")}</span>
                  {alignBottom && <QiCharCheck size={13} optical className="text-[#0F766E]" />}
                </button>
                <button
                  type="button"
                  onClick={() => setCenterOrigin((v) => !v)}
                  className="w-full px-2.5 py-1.5 text-xs rounded-md hover:bg-[#F3F4F6] flex items-center justify-between gap-2 text-[#111827]"
                >
                  <span>{t("水平居中原点", "Center horizontally")}</span>
                  {centerOrigin && <QiCharCheck size={13} optical className="text-[#0F766E]" />}
                </button>
                <button
                  type="button"
                  onClick={() => setSnapToGrid((v) => !v)}
                  className="w-full px-2.5 py-1.5 text-xs rounded-md hover:bg-[#F3F4F6] flex items-center justify-between gap-2 text-[#111827]"
                >
                  <span>{t("按步进网格吸附", "Snap to grid step")}</span>
                  {snapToGrid && <QiCharCheck size={13} optical className="text-[#0F766E]" />}
                </button>
                <div className="my-1 border-t border-[#EEF0F3]" />
                <button
                  type="button"
                  onClick={() => setShowAxes((v) => !v)}
                  className="w-full px-2.5 py-1.5 text-xs rounded-md hover:bg-[#F3F4F6] flex items-center justify-between gap-2 text-[#111827]"
                >
                  <span className="flex items-center gap-1.5">
                    <QiCrosshair size={13} optical className="text-[#6B7280]" />
                    {t("显示原点坐标轴", "Show origin axes")}
                  </span>
                  {showAxes && <QiCharCheck size={13} optical className="text-[#0F766E]" />}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAlignBottom(true);
                    setCenterOrigin(true);
                    setSnapToGrid(false);
                    setTimeout(fitCamera, 0);
                    setAlignOpen(false);
                  }}
                  className="w-full mt-1 px-2.5 py-1.5 text-xs font-medium rounded-md text-[#0F766E] hover:bg-[#F0FDFA] text-left transition-colors"
                >
                  {t("恢复默认对齐并居中视角", "Reset alignment & recenter")}
                </button>
              </div>
            )}
          </div>

          <span aria-hidden="true" className="h-px w-full bg-[#E5E7EB] my-0.5 shrink-0" />

          {/* Scene parts outliner popover */}
          <div ref={partsPopoverRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setPartsOpen((v) => !v);
                setAlignOpen(false);
                setStepOpen(false);
                setMaterialOpen(false);
                setTransformOpen(false);
              }}
              className={`w-full flex items-center justify-center py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap tabular-nums ${
                leftRailExpanded ? "px-2" : "px-0"
              } ${
                partsOpen || hiddenParts.size > 0 || selectedList.length > 0
                  ? "text-[#0F766E] bg-[#0F766E]/10"
                  : "text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6]"
              }`}
              title={t(
                `场景零件列表（共 ${partNames.length} 个 · 选中、多选、隐藏、聚焦、删除）`,
                `Scene parts (${partNames.length} · select, multi-select, hide, focus, delete)`
              )}
              aria-label={t(`场景零件列表 (${partNames.length})`, `Scene parts (${partNames.length})`)}
              aria-expanded={partsOpen}
            >
              <QiLayer size={14} optical className="shrink-0" />
              <span
                className={`transition-[max-width,opacity,margin] duration-150 ease-out overflow-hidden ${
                  leftRailExpanded ? "max-w-[68px] opacity-100 ml-1" : "max-w-0 opacity-0 ml-0"
                }`}
              >
                {t(`零件 ${partNames.length}`, `Parts ${partNames.length}`)}
              </span>
            </button>

            {partsOpen && (
              <div className="absolute left-full bottom-0 ml-2 w-64 bg-white border border-[#DCE0E6] rounded-xl shadow-lg p-1.5 z-30">
                <div className="px-2 py-1 flex items-center justify-between gap-2 text-[11px] font-medium text-[#6B7280]">
                  <span>{t(`场景零件 (${partNames.length})`, `Scene parts (${partNames.length})`)}</span>
                  <div className="flex items-center gap-2">
                    {partNames.length > 0 && (
                      <button
                        type="button"
                        onClick={selectAllParts}
                        className="text-[#0F766E] hover:underline whitespace-nowrap"
                        title={t("全选可见零件 (Ctrl+A)", "Select all visible parts (Ctrl+A)")}
                      >
                        {t("全选", "Select all")}
                      </button>
                    )}
                    {hiddenParts.size > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          const count = hiddenParts.size;
                          setHiddenParts(new Set());
                          showLocalNotice(
                            t(
                              `已显示全部 ${count} 个隐藏零件`,
                              `Shown all ${count} hidden part${count === 1 ? "" : "s"}`
                            )
                          );
                        }}
                        className="text-[#B45309] hover:underline whitespace-nowrap"
                        title={t("全部显示 (Shift+H)", "Show all (Shift+H)")}
                      >
                        {t("全部显示", "Show all")}
                      </button>
                    )}
                  </div>
                </div>
                <div className="max-h-56 overflow-y-auto space-y-0.5">
                  {partNames.map((name) => {
                    const isSelected = multiSelectedParts.has(name);
                    const isHidden = hiddenParts.has(name);
                    return (
                      <div
                        key={name}
                        className={`group flex items-center gap-1 px-2 py-1.5 rounded-md transition-colors ${
                          isSelected ? "bg-[#F0FDFA]" : "hover:bg-[#F3F4F6]"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={(e) => {
                            if (e.ctrlKey || e.metaKey) {
                              toggleMultiSelectPart(name);
                            } else {
                              selectSinglePart(name);
                            }
                          }}
                          className="flex-1 min-w-0 text-left flex items-center gap-1.5"
                          title={t("点击选中，Ctrl+点选多选", "Click to select, Ctrl+click to multi-select")}
                        >
                          <span
                            className={`text-xs font-mono truncate ${
                              isHidden
                                ? "text-[#9CA3AF] line-through"
                                : isSelected
                                  ? "text-[#0F766E] font-semibold"
                                  : "text-[#111827]"
                            }`}
                          >
                            {name}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleHidePart(name)}
                          className={`flex items-center justify-center w-6 h-6 rounded transition-colors shrink-0 ${
                            isHidden
                              ? "text-[#B45309] bg-[#FEF3C7]"
                              : "text-[#6B7280] hover:text-[#111827] hover:bg-white"
                          }`}
                          title={isHidden ? t("显示 (H)", "Show (H)") : t("临时隐藏 (H)", "Hide temporarily (H)")}
                          aria-label={isHidden ? t(`显示 ${name}`, `Show ${name}`) : t(`隐藏 ${name}`, `Hide ${name}`)}
                        >
                          {isHidden ? <QiEyeOff size={13} optical /> : <QiEye size={13} optical />}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            selectSinglePart(name);
                            focusPart(name);
                          }}
                          className="flex items-center justify-center w-6 h-6 text-[#6B7280] hover:text-[#111827] hover:bg-white rounded transition-colors shrink-0"
                          title={t("聚焦 (F)", "Focus (F)")}
                          aria-label={t(`聚焦 ${name}`, `Focus ${name}`)}
                        >
                          <QiSquareFocus size={13} optical />
                        </button>
                        {onDeletePart && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => onDeletePart(name)}
                            className="flex items-center justify-center w-6 h-6 text-[#6B7280] hover:text-[#DC2626] hover:bg-[#FEE2E2] rounded transition-colors shrink-0 disabled:opacity-40"
                            title={t(`删除并同步 ${engineLabel} 代码`, `Delete & sync ${engineLabel} code`)}
                            aria-label={t(`删除 ${name}`, `Delete ${name}`)}
                          >
                            <QiDeleteTrash size={13} optical />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
                <div className="mt-1 pt-1.5 px-2 border-t border-[#EEF0F3] text-[10.5px] text-[#6B7280] leading-relaxed">
                  {t(
                    "Ctrl+点选 多选 · Ctrl+A 全选 · H 隐藏 · Shift+H 显全 · F 聚焦",
                    "Ctrl+click multi · Ctrl+A all · H hide · Shift+H show all · F focus"
                  )}
                </div>
              </div>
            )}
          </div>

          {hiddenParts.size > 0 && (
            <button
              type="button"
              onClick={() => {
                const count = hiddenParts.size;
                setHiddenParts(new Set());
                showLocalNotice(
                  t(
                    `已显示全部 ${count} 个隐藏零件`,
                    `Shown all ${count} hidden part${count === 1 ? "" : "s"}`
                  )
                );
              }}
              className={`w-full flex items-center justify-center py-1.5 text-xs font-medium rounded-md text-[#B45309] bg-[#FEF3C7] hover:bg-[#FDE68A] transition-colors whitespace-nowrap tabular-nums ${
                leftRailExpanded ? "px-2" : "px-0"
              }`}
              title={t(
                `显示所有临时隐藏的零件 (${hiddenParts.size} · Shift+H)`,
                `Show all hidden parts (${hiddenParts.size} · Shift+H)`
              )}
              aria-label={t(`显示所有隐藏零件 (${hiddenParts.size})`, `Show all hidden parts (${hiddenParts.size})`)}
            >
              <QiEye size={13} optical className="shrink-0" />
              <span
                className={`transition-[max-width,opacity,margin] duration-150 ease-out overflow-hidden ${
                  leftRailExpanded ? "max-w-[68px] opacity-100 ml-1" : "max-w-0 opacity-0 ml-0"
                }`}
              >
                {t(`显全 ${hiddenParts.size}`, `Show ${hiddenParts.size}`)}
              </span>
            </button>
          )}
          </div>
        </div>
      )}

      {mode === "png" && glbAvailable && (
        <div className="absolute bottom-4 left-4 z-10 flex items-center gap-0.5 p-1 bg-white/90 backdrop-blur-sm border border-[#DCE0E6] rounded-lg overflow-x-auto max-w-[calc(100%-220px)]">
          {VIEW_LABELS.map((v) => {
            const active = !raytraceToggle?.active && renderView === v.id;
            return (
              <button
                key={v.id}
                type="button"
                onClick={() => onRenderViewChange(v.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? "bg-[#111827] text-white"
                    : "text-[#4B5563] hover:text-[#111827] hover:bg-[#F3F4F6]"
                }`}
              >
                {isEn ? v.labelEn : v.label}
              </button>
            );
          })}
          {raytraceToggle?.available && (
            <>
              <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-[#DCE0E6] shrink-0" />
              <button
                type="button"
                onClick={raytraceToggle.onSelect}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  raytraceToggle.active
                    ? "bg-[#0F766E] text-white"
                    : "text-[#0F766E] hover:bg-[#F0FDFA]"
                }`}
              >
                {t("光追渲染", "Path Trace")}
              </button>
            </>
          )}
        </div>
      )}

      {/* Interactive 3D View Cube / Orientation Gizmo */}
      {mode === "3d" && !webglLost && (
        <div className="absolute right-4 bottom-4 z-10">
          <OrientationGizmo
            cameraRef={cameraRef}
            controlsRef={controlsRef}
            hasModel={glbAvailable}
            onSelectView={animateCameraToView}
            onActiveViewChange={setActiveCameraView}
          />
        </div>
      )}
    </div>
  );
}

function EmptyCanvasNotice() {
  const { t } = useI18n();
  return (
    <div className="text-center px-6 py-8">
      <p className="text-sm font-medium text-[#374151] mb-1">
        {t("当前画布为空", "Canvas is empty")}
      </p>
      <p className="text-xs text-[#6B7280]">
        {t(
          "在左侧对话描述模型，或切换至代码编辑运行 Sculta-Pipe 脚本。",
          "Describe a model in the chat panel, or switch to Code Editor to run a Sculta-Pipe script."
        )}
      </p>
    </div>
  );
}
