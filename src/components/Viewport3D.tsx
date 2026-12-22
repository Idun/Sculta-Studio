import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { TransformControls } from "three/examples/jsm/controls/TransformControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import {
  QiHexagonCube,
  QiGrid,
  QiLayer,
  QiRotateCcw,
  QiRotateCw,
  QiExpand,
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
} from "qingicon-react";
import { buildExportUrl } from "../lib/api";
import { isEnglishLocale, useI18n } from "../lib/i18n";
import {
  GIZMO_VIEW_DIRECTIONS,
  OrientationGizmo,
  type GizmoViewId,
} from "./OrientationGizmo";
import type { RenderView, ScultaInvariants, ViewportMode } from "../types";

export interface PartTransformPayload {
  move?: [number, number, number];
  rot?: [number, number, number];
  scale?: [number, number, number];
  pivotCenter?: [number, number, number];
  alignZ0?: boolean;
  centerXY?: boolean;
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
  viewportNotice?: string | null;
  onUndoLastAction?: () => void;
  canUndoAction?: boolean;
  onRedoLastAction?: () => void;
  canRedoAction?: boolean;
  onDismissNotice?: () => void;
  isStreaming?: boolean;
  streamingStageText?: string | null;
  streamingNewParts?: string[];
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

interface MeshMaterialEntry {
  mesh: THREE.Mesh;
  partName: string | null;
  origMats: THREE.Material[];
  cadMats: THREE.Material[];
  isArray: boolean;
  hasDefaultMat: boolean;
}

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
  viewportNotice = null,
  onUndoLastAction,
  canUndoAction = false,
  onRedoLastAction,
  canRedoAction = false,
  onDismissNotice,
  isStreaming = false,
  streamingStageText = null,
  streamingNewParts = [],
}: Viewport3DProps) {
  const { isEn, t } = useI18n();
  const isEnRef = useRef(isEn);
  isEnRef.current = isEn;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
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

  const [wireframe, setWireframe] = useState(false);
  const [showEdges, setShowEdges] = useState(true);
  const [partColorMode, setPartColorMode] = useState(false);
  const [showGrid, setShowGrid] = useState(true);
  const [showAxes, setShowAxes] = useState(false);
  const [alignBottom, setAlignBottom] = useState(true);
  const [centerOrigin, setCenterOrigin] = useState(true);
  const [snapToGrid, setSnapToGrid] = useState(false);
  const [gridStepOverride, setGridStepOverride] = useState<number | null>(null);
  const [customStepInput, setCustomStepInput] = useState("");
  const [alignOpen, setAlignOpen] = useState(false);
  const [stepOpen, setStepOpen] = useState(false);
  const [partsOpen, setPartsOpen] = useState(false);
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

  // Close popovers on outside click / Escape
  useEffect(() => {
    if (!alignOpen && !stepOpen && !partsOpen && !transformOpen) return;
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
      if (transformOpen && transformPopoverRef.current && !transformPopoverRef.current.contains(target)) {
        setTransformOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setAlignOpen(false);
        setStepOpen(false);
        setPartsOpen(false);
        setTransformOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [alignOpen, stepOpen, partsOpen, transformOpen]);

  const fitCamera = () => {
    const bounds = frameBoundsRef.current;
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!bounds || !camera || !controls) return;
    const fovRad = (camera.fov * Math.PI) / 180;
    const distance = Math.max(bounds.radius / Math.sin(fovRad / 2), 0.05) * 1.45;
    const dir = new THREE.Vector3(0.82, 0.58, 0.92).normalize();
    camera.position.copy(bounds.center).addScaledVector(dir, distance);
    camera.near = THREE.MathUtils.clamp(distance * 0.01, 0.002, 0.08);
    camera.far = Math.max(distance * 60, 300);
    camera.updateProjectionMatrix();
    controls.target.copy(bounds.center);
    controls.maxDistance = distance * 14;
    // Allow zooming right up to fine CAD features (holes, threads, chamfers)
    controls.minDistance = Math.max(bounds.radius * 0.008, 0.005);
    controls.update();
  };

  const animateCameraToView = (view: GizmoViewId) => {
    const camera = cameraRef.current;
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
    const fallbackDist = bounds
      ? Math.max(bounds.radius / Math.sin(((camera.fov * Math.PI) / 180) / 2), 0.05) * 1.45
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
    const fovRad = (camera.fov * Math.PI) / 180;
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
    camera.near = THREE.MathUtils.clamp(distance * 0.01, 0.002, 0.08);
    camera.updateProjectionMatrix();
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

      if (e.key === "Escape" && !alignOpen && !stepOpen && !partsOpen && !transformOpen) {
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
  }, [mode, alignOpen, stepOpen, partsOpen, transformOpen, isBusy, glbAvailable]);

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

    const camera = new THREE.PerspectiveCamera(36, width / height, 0.01, 200);
    camera.position.set(4, 3, 5);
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
    controls.target.set(0, 0, 0);
    const handleControlsStart = () => {
      if (cameraAnimCancelRef.current) {
        cameraAnimCancelRef.current();
        cameraAnimCancelRef.current = null;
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

        const finished = dragState;
        dragState = null;
        if (!finished) return;

        if (finished.hasDelta && finished.lastPayload && onTransformPartsRef.current) {
          const payload = finished.lastPayload;
          const names = finished.partNames;
          const targets = finished.targets;
          void onTransformPartsRef.current(names, payload).then((ok) => {
            if (!ok) {
              restoreDragTargets(targets);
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
      onPreviewTransformCodeRef.current?.(
        hasDelta ? dragState.partNames : null,
        hasDelta ? payload : null
      );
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
      raycaster.setFromCamera(pointer, camera);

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
      controls.update();
      // Dynamically adjust near plane based on distance to avoid clipping close-ups while keeping depth precision
      const camDist = camera.position.distanceTo(controls.target);
      const nextNear = THREE.MathUtils.clamp(camDist * 0.01, 0.001, 0.08);
      if (Math.abs(nextNear - camera.near) / Math.max(camera.near, 1e-6) > 0.15) {
        camera.near = nextNear;
        camera.updateProjectionMatrix();
      }
      renderer.render(scene, camera);
    };
    renderLoop();

    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = entry.contentRect.width;
      const h = entry.contentRect.height;
      if (w < 10 || h < 10) return;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(container);

    return () => {
      window.cancelAnimationFrame(animId);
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
      cameraRef.current = null;
      controlsRef.current = null;
      transformControlsRef.current = null;
      transformPivotRef.current = null;
      modelGroupRef.current = null;
      gridGroupRef.current = null;
      axesRef.current = null;
      metricsRef.current = null;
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
    applyAlignmentToModel();
  }, [alignBottom, centerOrigin, snapToGrid, effectiveGridStep, modelLoadTick]);

  // Switch between original materials and distinct CAD part coloring mode
  useEffect(() => {
    for (const entry of meshMaterialEntriesRef.current) {
      const targetMats = partColorMode || entry.hasDefaultMat ? entry.cadMats : entry.origMats;
      for (const m of targetMats) {
        if ("wireframe" in m) {
          (m as THREE.MeshStandardMaterial).wireframe = wireframe;
          m.needsUpdate = true;
        }
      }
      entry.mesh.material = entry.isArray ? targetMats : targetMats[0];
    }
  }, [partColorMode, wireframe, modelLoadTick]);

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

  // Load real GLB exported by Sculta with zero-flash swap and streaming reveal animation
  useEffect(() => {
    const group = modelGroupRef.current;
    const scene = sceneRef.current;
    if (!group || !scene) return;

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

    const url = buildExportUrl("glb", { revision });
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
        setModelLoadTick((n) => n + 1);
        applyAlignmentToModel();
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
  }, [revision, glbAvailable]);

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
  }, [multiSelectedParts, partColorMode, wireframe, modelLoadTick]);

  const applyCustomStep = () => {
    const val = Number(customStepInput.trim());
    if (Number.isFinite(val) && val > 0) {
      setGridStepOverride(val);
      setShowGrid(true);
      setStepOpen(false);
    }
  };

  const getSelectedPartPivotCenter = (partName: string): [number, number, number] | undefined => {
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

  const handleApplyMove = () => {
    if (!selectedPart || !onTransformPart) return;
    const vals: [number, number, number] = [
      Number(moveInputs[0]) || 0,
      Number(moveInputs[1]) || 0,
      Number(moveInputs[2]) || 0,
    ];
    if (vals[0] === 0 && vals[1] === 0 && vals[2] === 0) return;
    onTransformPart(selectedPart, { move: vals });
    setMoveInputs(["0", "0", "0"]);
  };

  const handleApplyRot = () => {
    if (!selectedPart || !onTransformPart) return;
    const vals: [number, number, number] = [
      Number(rotInputs[0]) || 0,
      Number(rotInputs[1]) || 0,
      Number(rotInputs[2]) || 0,
    ];
    if (vals[0] === 0 && vals[1] === 0 && vals[2] === 0) return;
    onTransformPart(selectedPart, {
      rot: vals,
      pivotCenter: getSelectedPartPivotCenter(selectedPart),
    });
    setRotInputs(["0", "0", "0"]);
  };

  const handleApplyScale = () => {
    if (!selectedPart || !onTransformPart) return;
    const s = Number(scaleInput);
    if (!Number.isFinite(s) || s <= 0 || s === 1) return;
    onTransformPart(selectedPart, {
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

  const pngUrl = glbAvailable
    ? buildExportUrl("png", { revision, view: renderView, size: 768 })
    : "";
  const svgUrl = glbAvailable ? buildExportUrl("svg", { revision }) : "";

  return (
    <div className="relative flex-1 min-w-0 h-full bg-[#DFE4EC] overflow-hidden select-none">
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
              "可切换至 Sculta 内置纯 Rust 渲染的四视图 PNG 或工程蓝图 SVG 查看模型。",
              "Switch to Sculta's built-in Rust quad-view PNG or blueprint SVG to inspect the model."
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

      {/* Sculta Built-in Pure-Rust Studio PNG Render */}
      {mode === "png" && (
        <div className="absolute inset-0 flex flex-col items-center justify-center p-6 pt-16 pb-16 bg-[#E6E9EE]">
          {glbAvailable ? (
            <img
              key={`${revision}-${renderView}`}
              src={pngUrl}
              alt={`Sculta ${renderView} studio render`}
              referrerPolicy="no-referrer"
              className="max-w-full max-h-full object-contain rounded-lg border border-[#D4D9E1] bg-white shadow-sm"
            />
          ) : (
            <EmptyCanvasNotice />
          )}
        </div>
      )}

      {/* Sculta Built-in Vector Blueprint SVG */}
      {mode === "svg" && (
        <div className="absolute inset-0 flex flex-col items-center justify-center p-6 pt-16 pb-16 bg-[#E6E9EE]">
          {glbAvailable ? (
            <img
              key={`svg-${revision}`}
              src={svgUrl}
              alt="Sculta dimensioned engineering blueprint"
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

      {/* Top-left floating viewport mode switcher + part telemetry bar */}
      <div className="absolute top-4 left-4 z-10 flex items-center gap-2 flex-wrap max-w-[calc(100%-260px)]">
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
        </div>

        {glbAvailable && (
          <div className="px-3 py-1.5 bg-white/88 backdrop-blur-sm border border-[#DCE0E6] rounded-lg text-xs text-[#4B5563] tabular-nums flex items-center gap-2 whitespace-nowrap shadow-xs shrink-0">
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
      </div>

      {/* Loading / streaming progress indicator */}
      {(loadingModel || isBusy) && (
        <div className="absolute top-4 right-4 z-10 flex items-center gap-2 px-3 py-1.5 bg-white/95 backdrop-blur-sm border border-[#DCE0E6] rounded-lg text-xs text-[#374151] shadow-xs max-w-[320px]">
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

      {/* Bottom-center contextual dock (reference, transform gizmo modes, actions, undo/redo) */}
      {mode === "3d" && glbAvailable && (selectedList.length > 0 || canUndoAction || canRedoAction || dragHudText) && (
        <div
          ref={transformPopoverRef}
          className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-2 max-w-[calc(100%-240px)]"
        >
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
                    title={t("复制零件并同步 Sculta 代码", "Duplicate part & sync Sculta code")}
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
                        : t("删除零件并同步 Sculta 代码 (Delete)", "Delete part & sync Sculta code (Delete)")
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
        </div>
      )}

      {/* Compact sync notice toast */}
      {(viewportNotice || localNotice) && mode === "3d" && (
        <div
          className={`absolute top-16 z-20 flex flex-col items-start gap-1.5 ${
            glbAvailable ? (isEn ? "left-32" : "left-28") : "left-4"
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
          className={`absolute top-16 z-10 flex items-center gap-2 px-3 py-2 bg-white border border-[#FCA5A5] rounded-lg text-xs text-[#991B1B] shadow-xs ${
            glbAvailable ? (isEn ? "left-32" : "left-28") : "left-4"
          }`}
        >
          <QiCircleWarning size={16} optical className="shrink-0" />
          <span>{loadError}</span>
        </div>
      )}

      {/* Left-side vertical contextual viewport toolbar */}
      {mode === "3d" && glbAvailable && (
        <div
          className={`absolute left-4 top-16 z-20 flex flex-col items-stretch gap-1 p-1.5 ${
            isEn ? "w-[104px]" : "w-[88px]"
          } bg-white/92 backdrop-blur-sm border border-[#DCE0E6] rounded-xl shadow-xs`}
        >
          <button
            type="button"
            onClick={fitCamera}
            className="flex items-center justify-center gap-1.5 px-2 py-1.5 text-xs font-medium text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6] rounded-md transition-colors whitespace-nowrap"
            title={t("重置视角", "Reset camera")}
          >
            <QiRotateCcw size={14} optical className="shrink-0" />
            <span>{t("重置", "Reset")}</span>
          </button>
          <button
            type="button"
            onClick={() => setWireframe((v) => !v)}
            className={`flex items-center justify-center gap-1.5 px-2 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              wireframe
                ? "bg-[#0F766E] text-white"
                : "text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6]"
            }`}
            title={t("切换线框显示", "Toggle wireframe")}
          >
            <Qi3dSphere size={14} optical className="shrink-0" />
            <span>{t("线框", "Wireframe")}</span>
          </button>
          <button
            type="button"
            onClick={() => setShowEdges((v) => !v)}
            className={`flex items-center justify-center gap-1.5 px-2 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              showEdges
                ? "text-[#0F766E] bg-[#0F766E]/10"
                : "text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6]"
            }`}
            title={t("显示或隐藏零件轮廓棱边", "Show or hide feature edges")}
          >
            <QiBooleanOutline size={14} optical className="shrink-0" />
            <span>{t("轮廓", "Edges")}</span>
          </button>
          <button
            type="button"
            onClick={() => setPartColorMode((v) => !v)}
            className={`flex items-center justify-center gap-1.5 px-2 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              partColorMode
                ? "bg-[#0F766E] text-white"
                : "text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6]"
            }`}
            title={t(
              "将所有零件按工业色板分色显示，便于区分组件",
              "Colorize parts using an industrial palette for clarity"
            )}
          >
            <QiPalette size={14} optical className="shrink-0" />
            <span>{t("分色", "Colorize")}</span>
          </button>
          <button
            type="button"
            onClick={() => setShowGrid((v) => !v)}
            className={`flex items-center justify-center gap-1.5 px-2 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              showGrid
                ? "text-[#0F766E] bg-[#0F766E]/10"
                : "text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6]"
            }`}
            title={t("显示或隐藏测量网格", "Show or hide measurement grid")}
          >
            <QiGrid size={14} optical className="shrink-0" />
            <span>{t("网格", "Grid")}</span>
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
              }}
              className={`w-full flex items-center justify-between gap-1 px-2 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap tabular-nums ${
                stepOpen || gridStepOverride !== null
                  ? "text-[#0F766E] bg-[#0F766E]/10"
                  : "text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6]"
              }`}
              title={t(
                `调整网格步进尺寸（当前 ${formatStepLabel(effectiveGridStep)} ${unit}）`,
                `Adjust grid step size (current ${formatStepLabel(effectiveGridStep)} ${unit})`
              )}
              aria-expanded={stepOpen}
            >
              <span>{t("步进", "Step")}</span>
              <QiChevronDown size={12} optical className="shrink-0 opacity-75 -rotate-90" />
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
              }}
              className={`w-full flex items-center justify-center gap-1.5 px-2 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                alignOpen || snapToGrid || showAxes
                  ? "text-[#0F766E] bg-[#0F766E]/10"
                  : "text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6]"
              }`}
              title={t("网格对齐与坐标轴设置", "Grid alignment and axes settings")}
              aria-expanded={alignOpen}
            >
              <QiAlignBottomSimple size={14} optical className="shrink-0" />
              <span>{t("对齐", "Align")}</span>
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
                setTransformOpen(false);
              }}
              className={`w-full flex items-center justify-center gap-1 px-2 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap tabular-nums ${
                partsOpen || hiddenParts.size > 0 || selectedList.length > 0
                  ? "text-[#0F766E] bg-[#0F766E]/10"
                  : "text-[#374151] hover:text-[#111827] hover:bg-[#F3F4F6]"
              }`}
              title={t(
                "场景零件列表（选中、多选、隐藏、聚焦、删除）",
                "Scene parts (select, multi-select, hide, focus, delete)"
              )}
              aria-expanded={partsOpen}
            >
              <QiLayer size={14} optical className="shrink-0" />
              <span>{t(`零件 ${partNames.length}`, `Parts ${partNames.length}`)}</span>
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
                            title={t("删除并同步 Sculta 代码", "Delete & sync Sculta code")}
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
              className="w-full flex items-center justify-center gap-1 px-2 py-1.5 text-xs font-medium rounded-md text-[#B45309] bg-[#FEF3C7] hover:bg-[#FDE68A] transition-colors whitespace-nowrap tabular-nums"
              title={t("显示所有临时隐藏的零件 (Shift+H)", "Show all hidden parts (Shift+H)")}
            >
              <QiEye size={13} optical className="shrink-0" />
              <span>{t(`显全 ${hiddenParts.size}`, `Show ${hiddenParts.size}`)}</span>
            </button>
          )}
        </div>
      )}

      {mode === "png" && glbAvailable && (
        <div className="absolute bottom-4 left-4 z-10 flex items-center gap-0.5 p-1 bg-white/90 backdrop-blur-sm border border-[#DCE0E6] rounded-lg overflow-x-auto max-w-[calc(100%-220px)]">
          {VIEW_LABELS.map((v) => (
            <button
              key={v.id}
              type="button"
              onClick={() => onRenderViewChange(v.id)}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                renderView === v.id
                  ? "bg-[#111827] text-white"
                  : "text-[#4B5563] hover:text-[#111827] hover:bg-[#F3F4F6]"
              }`}
            >
              {isEn ? v.labelEn : v.label}
            </button>
          ))}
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
